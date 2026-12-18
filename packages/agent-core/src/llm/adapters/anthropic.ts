import type { LlmCompletionRequest, LlmStreamChunk } from "../types.js";
import {
  parseSseStream,
  parseToolArgumentsJson,
  trimTrailingSlash,
} from "./common.js";
import {
  buildThinkingCandidates,
  type ThinkingBodyPatch,
} from "./thinking.js";

export async function* streamAnthropic(
  req: LlmCompletionRequest,
  baseUrl: string,
  thinkingPatch?: ThinkingBodyPatch | null,
): AsyncGenerator<LlmStreamChunk> {
  const cleanBase = trimTrailingSlash(baseUrl);
  const endpoint = cleanBase.endsWith("/v1")
    ? `${cleanBase}/messages`
    : `${cleanBase}/v1/messages`;
  const systemText = req.messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n\n");

  const nonSystem: Array<{ role: "user" | "assistant"; content: unknown }> = [];
  for (const m of req.messages) {
    if (m.role === "system") continue;
    if (m.role === "tool") {
      const block = {
        type: "tool_result",
        tool_use_id: m.toolCallId || "call_0",
        content: m.content,
      };
      const prev = nonSystem[nonSystem.length - 1];
      if (prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push(block);
      } else {
        nonSystem.push({ role: "user", content: [block] });
      }
      continue;
    }
    if (m.role === "assistant" && m.toolCalls && m.toolCalls.length > 0) {
      const blocks: unknown[] = [];
      if (m.content.trim().length > 0) {
        blocks.push({ type: "text", text: m.content });
      }
      for (const tc of m.toolCalls) {
        blocks.push({
          type: "tool_use",
          id: tc.id,
          name: tc.name,
          input: tc.arguments,
        });
      }
      nonSystem.push({ role: "assistant", content: blocks });
      continue;
    }
    if (!m.attachments || m.attachments.length === 0) {
      const prev = nonSystem[nonSystem.length - 1];
      if (m.role === "user" && prev && prev.role === "user" && Array.isArray(prev.content)) {
        prev.content.push({ type: "text", text: m.content });
      } else {
        nonSystem.push({ role: m.role, content: m.content });
      }
      continue;
    }
    const blocks: unknown[] = [{ type: "text", text: m.content }];
    for (const img of m.attachments) {
      blocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: img.mimeType,
          data: img.base64Data,
        },
      });
    }
    const prev = nonSystem[nonSystem.length - 1];
    if (m.role === "user" && prev && prev.role === "user" && Array.isArray(prev.content)) {
      prev.content.push(...blocks);
    } else {
      nonSystem.push({ role: m.role, content: blocks });
    }
  }

  const payload: Record<string, unknown> = {
    model: req.profile.model,
    max_tokens: req.maxTokens ?? 2048,
    temperature: req.temperature ?? 0.3,
    stream: true,
    messages: nonSystem,
  };

  const effectiveThinkingPatch =
    thinkingPatch === undefined
      ? (buildThinkingCandidates("anthropic", req, baseUrl)[0]?.patch ?? null)
      : thinkingPatch;
  if (effectiveThinkingPatch && "thinking" in effectiveThinkingPatch) {
    payload["thinking"] = effectiveThinkingPatch["thinking"];
    const budgetTokens = effectiveThinkingPatch["_anthropicBudgetTokens"];
    if (typeof budgetTokens === "number" && budgetTokens > 0) {
      payload["max_tokens"] = Math.max(
        req.maxTokens ?? 2048,
        budgetTokens + 1024,
      );
      delete payload["temperature"];
    }
  }

  if (req.tools && req.tools.length > 0) {
    payload["tools"] = req.tools.map((t, idx) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
      ...(req.enablePromptCaching && idx === req.tools!.length - 1
        ? { cache_control: { type: "ephemeral" } }
        : {}),
    }));
  }

  if (systemText.length > 0) {
    payload["system"] = req.enablePromptCaching
      ? [
          {
            type: "text",
            text: systemText,
            cache_control: { type: "ephemeral" },
          },
        ]
      : systemText;
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "anthropic-version": "2023-06-01",
  };
  if (req.apiKey && req.apiKey.trim().length > 0) {
    headers["x-api-key"] = req.apiKey.trim();
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: req.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => res.statusText);
    throw new Error(`Anthropic request failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  if (!res.body) {
    throw new Error("Empty response stream from Anthropic");
  }

  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  const activeToolBlocks = new Map<
    number,
    { id: string; name: string; inputJson: string }
  >();

  for await (const raw of parseSseStream(res.body)) {
    let evt: Record<string, unknown>;
    try {
      evt = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      continue;
    }

    const evtType = evt["type"];
    if (evtType === "message_start") {
      const msg = evt["message"] as
        | { usage?: { input_tokens?: number; cache_read_input_tokens?: number } }
        | undefined;
      inputTokens = msg?.usage?.input_tokens ?? 0;
      cachedInputTokens = msg?.usage?.cache_read_input_tokens ?? 0;
    } else if (evtType === "content_block_start") {
      const idx = typeof evt["index"] === "number" ? evt["index"] : 0;
      const block = evt["content_block"] as
        | { type?: string; id?: string; name?: string; input?: Record<string, unknown> }
        | undefined;
      if (block?.type === "tool_use" && block.name) {
        activeToolBlocks.set(idx, {
          id: block.id ?? `toolu_${idx}_${Date.now()}`,
          name: block.name,
          inputJson:
            block.input && Object.keys(block.input).length > 0
              ? JSON.stringify(block.input)
              : "",
        });
      }
    } else if (evtType === "content_block_delta") {
      const idx = typeof evt["index"] === "number" ? evt["index"] : 0;
      const delta = evt["delta"] as
        | { type?: string; text?: string; partial_json?: string }
        | undefined;
      if (
        delta?.type !== "thinking_delta" &&
        typeof delta?.text === "string" &&
        delta.text.length > 0
      ) {
        yield { type: "delta", text: delta.text };
      } else if (
        delta?.type === "input_json_delta" &&
        typeof delta.partial_json === "string"
      ) {
        const cur = activeToolBlocks.get(idx);
        if (cur) cur.inputJson += delta.partial_json;
      }
    } else if (evtType === "content_block_stop") {
      const idx = typeof evt["index"] === "number" ? evt["index"] : 0;
      const doneBlock = activeToolBlocks.get(idx);
      if (doneBlock) {
        activeToolBlocks.delete(idx);
        yield {
          type: "tool_call",
          call: {
            id: doneBlock.id,
            name: doneBlock.name,
            arguments: parseToolArgumentsJson(doneBlock.inputJson),
          },
        };
      }
    } else if (evtType === "message_delta") {
      const usage = evt["usage"] as { output_tokens?: number } | undefined;
      outputTokens = usage?.output_tokens ?? outputTokens;
    } else if (evtType === "message_stop") {
      yield {
        type: "usage",
        inputTokens,
        outputTokens,
        cachedInputTokens,
      };
      yield { type: "done" };
      return;
    }
  }
  yield { type: "done" };
}

