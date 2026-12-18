import type { LlmCompletionRequest, LlmStreamChunk } from "../types.js";
import { parseSseStream, trimTrailingSlash } from "./common.js";
import {
  buildThinkingCandidates,
  type ThinkingBodyPatch,
} from "./thinking.js";

export async function* streamGemini(
  req: LlmCompletionRequest,
  baseUrl: string,
  thinkingPatch?: ThinkingBodyPatch | null,
): AsyncGenerator<LlmStreamChunk> {
  const key = req.apiKey?.trim() ?? "";
  const query = key.length > 0 ? `alt=sse&key=${encodeURIComponent(key)}` : "alt=sse";
  const endpoint = `${trimTrailingSlash(baseUrl)}/v1beta/models/${encodeURIComponent(req.profile.model)}:streamGenerateContent?${query}`;

  const systemText = req.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const contents: unknown[] = [];
  for (const m of req.messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      contents.push({
        role: "user",
        parts: [
          {
            functionResponse: {
              name: m.toolName || "tool",
              response: { result: m.content },
            },
          },
        ],
      });
      continue;
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      const parts: unknown[] = [];
      if (m.content.trim().length > 0) {
        parts.push({ text: m.content });
      }
      for (const tc of m.toolCalls) {
        parts.push({
          functionCall: {
            name: tc.name,
            args: tc.arguments,
          },
        });
      }
      contents.push({ role: "model", parts });
      continue;
    }
    const parts: unknown[] = [{ text: m.content }];
    for (const img of m.attachments ?? []) {
      parts.push({
        inlineData: {
          mimeType: img.mimeType,
          data: img.base64Data,
        },
      });
    }
    contents.push({
      role: m.role === "assistant" ? "model" : "user",
      parts,
    });
  }

  const effectiveThinkingPatch =
    thinkingPatch === undefined
      ? (buildThinkingCandidates("gemini", req, baseUrl)[0]?.patch ?? null)
      : thinkingPatch;
  const generationConfig: Record<string, unknown> = {
    temperature: req.temperature ?? 0.3,
    ...(req.maxTokens ? { maxOutputTokens: req.maxTokens } : {}),
  };
  if (effectiveThinkingPatch) {
    generationConfig["thinkingConfig"] = effectiveThinkingPatch;
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };

  if (req.tools && req.tools.length > 0) {
    body["tools"] = [
      {
        functionDeclarations: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          parameters: t.parameters,
        })),
      },
    ];
  }

  if (systemText.length > 0) {
    body["systemInstruction"] = {
      parts: [{ text: systemText }],
    };
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: req.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Gemini request failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  if (!res.body) {
    throw new Error("Empty response stream from Gemini");
  }

  let latestUsage: { input: number; output: number; cached: number } | null = null;

  for await (const raw of parseSseStream(res.body)) {
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }

    const candidates = evt["candidates"] as
      | Array<{
          content?: {
            parts?: Array<{
              text?: string;
              thought?: boolean;
              functionCall?: {
                name?: string;
                args?: Record<string, unknown>;
              };
            }>;
          };
        }>
      | undefined;
    const parts = candidates?.[0]?.content?.parts ?? [];
    for (let pi = 0; pi < parts.length; pi += 1) {
      const part = parts[pi];
      if (!part) continue;
      if (
        part.thought !== true &&
        typeof part.text === "string" &&
        part.text.length > 0
      ) {
        yield { type: "delta", text: part.text };
      }
      if (part.functionCall?.name) {
        yield {
          type: "tool_call",
          call: {
            id: `gem_call_${Date.now()}_${pi}`,
            name: part.functionCall.name,
            arguments:
              part.functionCall.args &&
              typeof part.functionCall.args === "object" &&
              !Array.isArray(part.functionCall.args)
                ? part.functionCall.args
                : {},
          },
        };
      }
    }

    const meta = evt["usageMetadata"] as
      | {
          promptTokenCount?: number;
          candidatesTokenCount?: number;
          cachedContentTokenCount?: number;
        }
      | undefined;
    if (meta && typeof meta.promptTokenCount === "number") {
      latestUsage = {
        input: meta.promptTokenCount,
        output: meta.candidatesTokenCount ?? 0,
        cached: meta.cachedContentTokenCount ?? 0,
      };
    }
  }

  if (latestUsage) {
    yield {
      type: "usage",
      inputTokens: latestUsage.input,
      outputTokens: latestUsage.output,
      cachedInputTokens: latestUsage.cached,
    };
  }
  yield { type: "done" };
}

export async function* streamGoogleInteractions(
  req: LlmCompletionRequest,
  baseUrl: string,
  thinkingPatch?: ThinkingBodyPatch | null,
): AsyncGenerator<LlmStreamChunk> {
  const cleanBase = trimTrailingSlash(baseUrl);
  const endpoint = /\/v1(beta)?$/.test(cleanBase)
    ? `${cleanBase}/interactions`
    : `${cleanBase}/v1beta/interactions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  };
  if (req.apiKey && req.apiKey.trim().length > 0) {
    headers["x-goog-api-key"] = req.apiKey.trim();
  }

  const systemText = req.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const input = req.messages
    .filter((m) => m.role !== "system")
    .map((m) => {
      const content: unknown[] = [{ type: "text", text: m.content }];
      for (const img of m.attachments ?? []) {
        content.push({
          type: "image",
          data: img.base64Data,
          mime_type: img.mimeType,
        });
      }
      return {
        type: m.role === "assistant" ? "model_output" : "user_input",
        content,
      };
    });

  const body: Record<string, unknown> = {
    model: req.profile.model,
    stream: true,
    input,
  };
  if (systemText.length > 0) {
    body["system_instruction"] = systemText;
  }
  const effectiveThinkingPatch =
    thinkingPatch === undefined
      ? (buildThinkingCandidates("google_interactions", req, baseUrl)[0]
          ?.patch ?? null)
      : thinkingPatch;
  if (
    typeof req.temperature === "number" ||
    req.maxTokens ||
    effectiveThinkingPatch
  ) {
    body["generation_config"] = {
      ...(typeof req.temperature === "number"
        ? { temperature: req.temperature }
        : {}),
      ...(req.maxTokens ? { max_output_tokens: req.maxTokens } : {}),
      ...(effectiveThinkingPatch ?? {}),
    };
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: req.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(
      `Google Interactions request failed (${res.status}): ${errText.slice(0, 300)}`,
    );
  }
  if (!res.body) {
    throw new Error("Empty response stream from Google Interactions API");
  }

  for await (const raw of parseSseStream(res.body)) {
    if (raw === "[DONE]") {
      yield { type: "done" };
      return;
    }
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }

    const evtType = evt["event_type"] ?? evt["type"];
    if (evtType === "step.delta" || evtType === "content.delta") {
      const delta = evt["delta"] as { type?: string; text?: string } | undefined;
      if (delta?.type === "text" && typeof delta.text === "string" && delta.text.length > 0) {
        yield { type: "delta", text: delta.text };
      }
    } else if (evtType === "interaction.completed") {
      const usage = (evt["usage"] ??
        (evt["interaction"] as
          | {
              usage?: {
                total_input_tokens?: number;
                total_output_tokens?: number;
                total_cached_tokens?: number;
              };
            }
          | undefined)?.usage) as
        | {
            total_input_tokens?: number;
            total_output_tokens?: number;
            total_cached_tokens?: number;
          }
        | undefined;
      if (usage && typeof usage.total_input_tokens === "number") {
        yield {
          type: "usage",
          inputTokens: usage.total_input_tokens,
          outputTokens: usage.total_output_tokens ?? 0,
          cachedInputTokens: usage.total_cached_tokens ?? 0,
        };
      }
      yield { type: "done" };
      return;
    } else if (evtType === "error") {
      const errObj = evt["error"] as { message?: string } | undefined;
      throw new Error(errObj?.message || "Google Interactions stream error");
    }
  }
  yield { type: "done" };
}

