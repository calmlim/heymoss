import type { LlmCompletionRequest, LlmMessage, LlmStreamChunk } from "../types.js";
import {
  parseSseStream,
  parseToolArgumentsJson,
  trimTrailingSlash,
} from "./common.js";
import {
  buildThinkingCandidates,
  type ThinkingBodyPatch,
} from "./thinking.js";

const resolvedResponsesEndpointCache = new Map<string, string>();

export function clearResponsesEndpointCache(): void {
  resolvedResponsesEndpointCache.clear();
}

function buildOpenAiMessages(messages: LlmMessage[]): unknown[] {
  return messages.map((msg) => {
    if (msg.role === "tool") {
      return {
        role: "tool",
        tool_call_id: msg.toolCallId || "call_0",
        content: msg.content,
      };
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      return {
        role: "assistant",
        content: msg.content.length > 0 ? msg.content : null,
        tool_calls: msg.toolCalls.map((tc) => ({
          id: tc.id,
          type: "function",
          function: {
            name: tc.name,
            arguments: JSON.stringify(tc.arguments),
          },
        })),
      };
    }
    if (!msg.attachments || msg.attachments.length === 0) {
      return { role: msg.role, content: msg.content };
    }
    const parts: unknown[] = [{ type: "text", text: msg.content }];
    for (const img of msg.attachments) {
      parts.push({
        type: "image_url",
        image_url: {
          url: `data:${img.mimeType};base64,${img.base64Data}`,
        },
      });
    }
    return { role: msg.role, content: parts };
  });
}

export async function* streamOpenAiCompatible(
  req: LlmCompletionRequest,
  baseUrl: string,
  thinkingPatch?: ThinkingBodyPatch | null,
): AsyncGenerator<LlmStreamChunk> {
  const endpoint = `${trimTrailingSlash(baseUrl)}/chat/completions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (req.apiKey && req.apiKey.trim().length > 0) {
    headers["Authorization"] = `Bearer ${req.apiKey.trim()}`;
  }

  const body: Record<string, unknown> = {
    model: req.profile.model,
    messages: buildOpenAiMessages(req.messages),
    stream: true,
    temperature: req.temperature ?? 0.3,
  };
  if (req.tools && req.tools.length > 0) {
    body["tools"] = req.tools.map((t) => ({
      type: "function",
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));
    body["tool_choice"] = req.toolChoice ?? "auto";
  }
  if (req.maxTokens) {
    body["max_tokens"] = req.maxTokens;
  }
  if (
    req.profile.providerId !== "ollama" &&
    req.profile.providerId !== "custom_openai"
  ) {
    body["stream_options"] = { include_usage: true };
  }
  const effectiveThinkingPatch =
    thinkingPatch === undefined
      ? (buildThinkingCandidates("openai_compatible", req, baseUrl)[0]?.patch ??
        null)
      : thinkingPatch;
  if (effectiveThinkingPatch) {
    Object.assign(body, effectiveThinkingPatch);
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`LLM request failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  if (!res.body) {
    throw new Error("Empty response stream from OpenAI-compatible provider");
  }

  const pendingToolCalls = new Map<
    number,
    { id: string; name: string; argsRaw: string }
  >();

  const flushToolCalls = function* (): Generator<LlmStreamChunk> {
    const ordered = Array.from(pendingToolCalls.entries()).sort(
      ([a], [b]) => a - b,
    );
    pendingToolCalls.clear();
    for (const [idx, entry] of ordered) {
      if (!entry.name.trim()) continue;
      yield {
        type: "tool_call",
        call: {
          id: entry.id || `call_${idx}_${Date.now()}`,
          name: entry.name.trim(),
          arguments: parseToolArgumentsJson(entry.argsRaw),
        },
      };
    }
  };

  for await (const payload of parseSseStream(res.body)) {
    if (payload === "[DONE]") {
      yield* flushToolCalls();
      yield { type: "done" };
      return;
    }
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      continue;
    }

    const choices = parsed["choices"] as
      | Array<{
          delta?: {
            content?: string;
            tool_calls?: Array<{
              index?: number;
              id?: string;
              function?: { name?: string; arguments?: string };
            }>;
          };
        }>
      | undefined;
    const delta = choices?.[0]?.delta;
    const text = delta?.content;
    if (typeof text === "string" && text.length > 0) {
      yield { type: "delta", text };
    }
    if (Array.isArray(delta?.tool_calls)) {
      for (let i = 0; i < delta.tool_calls.length; i += 1) {
        const tc = delta.tool_calls[i];
        if (!tc) continue;
        const idx = typeof tc.index === "number" ? tc.index : i;
        const cur = pendingToolCalls.get(idx) ?? {
          id: "",
          name: "",
          argsRaw: "",
        };
        if (typeof tc.id === "string" && tc.id.length > 0) {
          cur.id = tc.id;
        }
        if (typeof tc.function?.name === "string" && tc.function.name.length > 0) {
          cur.name += tc.function.name;
        }
        if (typeof tc.function?.arguments === "string") {
          cur.argsRaw += tc.function.arguments;
        }
        pendingToolCalls.set(idx, cur);
      }
    }

    const usage = parsed["usage"] as
      | {
          prompt_tokens?: number;
          completion_tokens?: number;
          prompt_tokens_details?: { cached_tokens?: number };
          prompt_cache_hit_tokens?: number;
        }
      | undefined;
    if (usage && typeof usage.prompt_tokens === "number") {
      yield {
        type: "usage",
        inputTokens: usage.prompt_tokens,
        outputTokens: usage.completion_tokens ?? 0,
        cachedInputTokens:
          usage.prompt_tokens_details?.cached_tokens ??
          usage.prompt_cache_hit_tokens ??
          0,
      };
    }
  }
  yield* flushToolCalls();
  yield { type: "done" };
}

export async function* streamOpenAiResponses(
  req: LlmCompletionRequest,
  baseUrl: string,
  thinkingPatch?: ThinkingBodyPatch | null,
): AsyncGenerator<LlmStreamChunk> {
  const cleanBase = trimTrailingSlash(baseUrl);
  const defaultEndpoints = [`${cleanBase}/responses`];
  if (!/\/v\d+$/.test(cleanBase)) {
    defaultEndpoints.push(`${cleanBase}/v1/responses`);
  }
  const cachedEndpoint = resolvedResponsesEndpointCache.get(cleanBase);
  const endpointsToTry = cachedEndpoint
    ? [
        cachedEndpoint,
        ...defaultEndpoints.filter((ep) => ep !== cachedEndpoint),
      ]
    : defaultEndpoints;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (req.apiKey && req.apiKey.trim().length > 0) {
    headers["Authorization"] = `Bearer ${req.apiKey.trim()}`;
  }

  const instructions = req.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const input: unknown[] = [];
  for (const msg of req.messages) {
    if (msg.role === "system") continue;
    if (msg.role === "tool") {
      input.push({
        type: "function_call_output",
        call_id: msg.toolCallId || "call_0",
        output: msg.content,
      });
      continue;
    }
    if (msg.role === "assistant" && msg.toolCalls && msg.toolCalls.length > 0) {
      if (msg.content.trim().length > 0) {
        input.push({
          role: "assistant",
          content: [{ type: "output_text", text: msg.content }],
        });
      }
      for (const tc of msg.toolCalls) {
        input.push({
          type: "function_call",
          call_id: tc.id,
          name: tc.name,
          arguments: JSON.stringify(tc.arguments),
        });
      }
      continue;
    }
    if (!msg.attachments || msg.attachments.length === 0) {
      input.push({
        role: msg.role,
        content: [
          {
            type: msg.role === "assistant" ? "output_text" : "input_text",
            text: msg.content,
          },
        ],
      });
      continue;
    }
    const parts: unknown[] = [{ type: "input_text", text: msg.content }];
    for (const img of msg.attachments) {
      parts.push({
        type: "input_image",
        image_url: `data:${img.mimeType};base64,${img.base64Data}`,
      });
    }
    input.push({ role: msg.role, content: parts });
  }

  const body: Record<string, unknown> = {
    model: req.profile.model,
    input,
    stream: true,
  };
  if (req.tools && req.tools.length > 0) {
    body["tools"] = req.tools.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));
    body["tool_choice"] = req.toolChoice ?? "auto";
  }
  if (instructions.length > 0) {
    body["instructions"] = instructions;
  }
  if (typeof req.temperature === "number") {
    body["temperature"] = req.temperature;
  }
  if (req.maxTokens) {
    body["max_output_tokens"] = req.maxTokens;
  }
  const effectiveThinkingPatch =
    thinkingPatch === undefined
      ? (buildThinkingCandidates("openai_responses", req, baseUrl)[0]?.patch ??
        null)
      : thinkingPatch;
  if (effectiveThinkingPatch) {
    Object.assign(body, effectiveThinkingPatch);
  }

  let res: Response | null = null;
  let lastErrText = "";
  for (let i = 0; i < endpointsToTry.length; i += 1) {
    const candidate = endpointsToTry[i]!;
    const attempt = await fetch(candidate, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (attempt.ok) {
      resolvedResponsesEndpointCache.set(cleanBase, candidate);
      res = attempt;
      break;
    }
    lastErrText = await attempt.text().catch(() => attempt.statusText);
    if (attempt.status === 404 && i + 1 < endpointsToTry.length) {
      if (cachedEndpoint === candidate) {
        resolvedResponsesEndpointCache.delete(cleanBase);
      }
      continue;
    }
    throw new Error(
      `Responses API request failed (${attempt.status}): ${lastErrText.slice(0, 300)}`,
    );
  }

  if (!res || !res.body) {
    throw new Error("Empty response stream from Responses API");
  }

  let emittedDelta = false;
  const emittedCallIds = new Set<string>();
  const pendingFnCalls = new Map<
    string,
    { callId: string; name: string; argsRaw: string }
  >();

  for await (const payload of parseSseStream(res.body)) {
    if (payload === "[DONE]") {
      yield { type: "done" };
      return;
    }
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(payload) as Record<string, unknown>;
    } catch {
      continue;
    }

    const evtType = evt["type"];
    if (evtType === "response.output_text.delta") {
      const delta = evt["delta"];
      if (typeof delta === "string" && delta.length > 0) {
        emittedDelta = true;
        yield { type: "delta", text: delta };
      }
    } else if (evtType === "response.output_text.done") {
      const text = evt["text"];
      if (!emittedDelta && typeof text === "string" && text.length > 0) {
        emittedDelta = true;
        yield { type: "delta", text };
      }
    } else if (evtType === "response.content_part.done") {
      const part = evt["part"] as { type?: string; text?: string } | undefined;
      if (
        !emittedDelta &&
        part &&
        part.type === "output_text" &&
        typeof part.text === "string" &&
        part.text.length > 0
      ) {
        emittedDelta = true;
        yield { type: "delta", text: part.text };
      }
    } else if (evtType === "response.output_item.added") {
      const item = evt["item"] as
        | { id?: string; type?: string; call_id?: string; name?: string; arguments?: string }
        | undefined;
      if (item?.type === "function_call" && item.name) {
        const key = item.id ?? item.call_id ?? `fn_${pendingFnCalls.size}`;
        pendingFnCalls.set(key, {
          callId: item.call_id ?? key,
          name: item.name,
          argsRaw: item.arguments ?? "",
        });
      }
    } else if (evtType === "response.function_call_arguments.delta") {
      const itemId = String(evt["item_id"] ?? "");
      const delta = typeof evt["delta"] === "string" ? evt["delta"] : "";
      const cur = pendingFnCalls.get(itemId);
      if (cur) cur.argsRaw += delta;
    } else if (evtType === "response.function_call_arguments.done") {
      const itemId = String(evt["item_id"] ?? "");
      const cur = pendingFnCalls.get(itemId);
      const argsStr =
        typeof evt["arguments"] === "string"
          ? evt["arguments"]
          : (cur?.argsRaw ?? "");
      if (cur && !emittedCallIds.has(cur.callId)) {
        emittedCallIds.add(cur.callId);
        yield {
          type: "tool_call",
          call: {
            id: cur.callId,
            name: cur.name,
            arguments: parseToolArgumentsJson(argsStr),
          },
        };
      }
    } else if (evtType === "response.output_item.done") {
      const item = evt["item"] as
        | { id?: string; type?: string; call_id?: string; name?: string; arguments?: string }
        | undefined;
      if (item?.type === "function_call" && item.name) {
        const key = item.id ?? item.call_id ?? "";
        const pending = key ? pendingFnCalls.get(key) : undefined;
        const callId = item.call_id ?? pending?.callId ?? item.id ?? `call_${Date.now()}`;
        const argsStr =
          typeof item.arguments === "string" && item.arguments.length > 0
            ? item.arguments
            : (pending?.argsRaw ?? "");
        if (!emittedCallIds.has(callId)) {
          emittedCallIds.add(callId);
          yield {
            type: "tool_call",
            call: {
              id: callId,
              name: item.name,
              arguments: parseToolArgumentsJson(argsStr),
            },
          };
        }
      }
    } else if (evtType === "response.completed") {
      const resp = evt["response"] as
        | {
            output_text?: string;
            output?: Array<{
              type?: string;
              call_id?: string;
              id?: string;
              name?: string;
              arguments?: string;
              content?: Array<{ type?: string; text?: string }>;
            }>;
            usage?: {
              input_tokens?: number;
              output_tokens?: number;
              input_tokens_details?: { cached_tokens?: number };
            };
          }
        | undefined;
      if (resp && Array.isArray(resp.output)) {
        for (const item of resp.output) {
          if (item.type === "function_call" && item.name) {
            const callId = item.call_id ?? item.id ?? `call_${Date.now()}`;
            if (!emittedCallIds.has(callId)) {
              emittedCallIds.add(callId);
              yield {
                type: "tool_call",
                call: {
                  id: callId,
                  name: item.name,
                  arguments: parseToolArgumentsJson(item.arguments ?? ""),
                },
              };
            }
          }
        }
      }
      if (!emittedDelta && resp) {
        let fallbackText =
          typeof resp.output_text === "string" ? resp.output_text : "";
        if (!fallbackText && Array.isArray(resp.output)) {
          fallbackText = resp.output
            .filter((item) => item.type === "message")
            .flatMap((item) => item.content ?? [])
            .filter((part) => part.type === "output_text")
            .map((part) => (typeof part.text === "string" ? part.text : ""))
            .join("");
        }
        if (fallbackText.length > 0) {
          emittedDelta = true;
          yield { type: "delta", text: fallbackText };
        }
      }
      if (resp?.usage && typeof resp.usage.input_tokens === "number") {
        yield {
          type: "usage",
          inputTokens: resp.usage.input_tokens,
          outputTokens: resp.usage.output_tokens ?? 0,
          cachedInputTokens: resp.usage.input_tokens_details?.cached_tokens ?? 0,
        };
      }
      yield { type: "done" };
      return;
    } else if (evtType === "response.failed" || evtType === "error") {
      const errObj = (evt["error"] ??
        (evt["response"] as { error?: { message?: string } } | undefined)
          ?.error) as { message?: string } | undefined;
      throw new Error(errObj?.message || "Responses API stream error");
    }
  }
  yield { type: "done" };
}

