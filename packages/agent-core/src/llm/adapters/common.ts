import type { ThinkingLevel } from "@heymoss/shared";
import type { LlmCompletionRequest } from "../types.js";

export type ActiveThinkingLevel = Exclude<ThinkingLevel, "auto">;

export function resolveThinkingLevel(
  req: LlmCompletionRequest,
): ActiveThinkingLevel | null {
  const level = req.profile.thinkingLevel ?? "off";
  if (level === "auto") return null;
  return level;
}

export function isUnsupportedThinkingParamError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const isClientRejection = /\((?:400|422)\)|\bHTTP\s*(?:400|422)\b/i.test(msg);
  if (!isClientRejection) return false;
  // Never steal image-rejection or tools-rejection errors handled by AutonomousAgentLoop
  if (
    /image_url|input_image|vision|multimodal|\btools\b|tool_choice|function[_ ]?call/i.test(
      msg,
    )
  ) {
    return false;
  }
  return (
    /thinking|reasoning|enable_thinking|thinking_budget|thinking_level|thinkingconfig|budget_tokens|\beffort\b/i.test(
      msg,
    ) ||
    /unknown\s+(?:parameter|field|property)|unrecognized\s+(?:request\s+)?(?:argument|parameter|field)|extra_forbidden|extra\s+inputs\s+are\s+not\s+permitted|additional\s+properties\s+are\s+not\s+allowed/i.test(
      msg,
    )
  );
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

export function extractModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const obj = payload as Record<string, unknown>;
  const rawList = Array.isArray(payload)
    ? payload
    : Array.isArray(obj["data"])
      ? obj["data"]
      : Array.isArray(obj["models"])
        ? obj["models"]
        : [];

  const ids = new Set<string>();
  for (const item of rawList) {
    if (typeof item === "string" && item.trim()) {
      ids.add(item.trim());
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    // Gemini models return `name: "models/gemini-..."` + `supportedGenerationMethods`
    if (typeof rec["name"] === "string" && rec["name"].trim()) {
      const methods = rec["supportedGenerationMethods"];
      if (
        Array.isArray(methods) &&
        methods.length > 0 &&
        !methods.includes("generateContent")
      ) {
        continue;
      }
      ids.add(rec["name"].trim().replace(/^models\//, ""));
      continue;
    }
    if (typeof rec["id"] === "string" && rec["id"].trim()) {
      ids.add(rec["id"].trim());
    }
  }
  return Array.from(ids).sort((a, b) => a.localeCompare(b));
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const rawLine = buffer.slice(0, newlineIdx).replace(/\r$/, "");
        buffer = buffer.slice(newlineIdx + 1);
        if (rawLine.startsWith("data:")) {
          const payload = rawLine.slice(5).trim();
          if (payload.length > 0) {
            yield payload;
          }
        }
        newlineIdx = buffer.indexOf("\n");
      }
    }
    const trailing = buffer.trim();
    if (trailing.startsWith("data:")) {
      const payload = trailing.slice(5).trim();
      if (payload.length > 0) {
        yield payload;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export function parseToolArgumentsJson(raw: string): Record<string, unknown> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return {};
  }
}

