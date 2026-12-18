import {
  getProviderPreset,
  type LlmProtocol,
  type ModelProfile,
} from "@heymoss/shared";
import {
  extractModelIds,
  trimTrailingSlash,
} from "./adapters/common.js";
import {
  streamOpenAiCompatible,
  streamOpenAiResponses,
} from "./adapters/openai.js";
import { streamAnthropic } from "./adapters/anthropic.js";
import {
  streamGemini,
  streamGoogleInteractions,
} from "./adapters/gemini.js";
import type {
  ConnectionTestResult,
  LlmCompletionRequest,
  LlmStreamChunk,
  LlmToolCall,
  ModelListResult,
} from "./types.js";

export * from "./types.js";

export class UnifiedLlmClient {
  async *streamCompletion(
    req: LlmCompletionRequest,
  ): AsyncGenerator<LlmStreamChunk> {
    const preset = getProviderPreset(req.profile.providerId);
    const baseUrl = req.profile.baseUrl ?? preset.defaultBaseUrl;

    if (preset.requiresApiKey && (!req.apiKey || req.apiKey.trim().length === 0)) {
      throw new Error(`API key is required for provider "${preset.name}"`);
    }

    const protocol: LlmProtocol = req.profile.protocol ?? preset.protocol;
    switch (protocol) {
      case "openai_compatible":
        yield* streamOpenAiCompatible(req, baseUrl);
        return;
      case "openai_responses":
        yield* streamOpenAiResponses(req, baseUrl);
        return;
      case "anthropic":
        yield* streamAnthropic(req, baseUrl);
        return;
      case "google_interactions":
        yield* streamGoogleInteractions(req, baseUrl);
        return;
      case "gemini":
        yield* streamGemini(req, baseUrl);
        return;
    }
  }

  async completeText(
    req: LlmCompletionRequest,
    callbacks?: {
      onDelta?: (text: string) => void;
      onToolCall?: (call: LlmToolCall) => void;
    },
  ): Promise<{
    text: string;
    toolCalls: LlmToolCall[];
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
  }> {
    let text = "";
    const toolCalls: LlmToolCall[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedInputTokens = 0;
    for await (const chunk of this.streamCompletion(req)) {
      if (chunk.type === "delta") {
        text += chunk.text;
        callbacks?.onDelta?.(chunk.text);
      } else if (chunk.type === "tool_call") {
        toolCalls.push(chunk.call);
        callbacks?.onToolCall?.(chunk.call);
      } else if (chunk.type === "usage") {
        inputTokens = chunk.inputTokens;
        outputTokens = chunk.outputTokens;
        cachedInputTokens = chunk.cachedInputTokens;
      }
    }
    return { text, toolCalls, inputTokens, outputTokens, cachedInputTokens };
  }

  async listModels(
    profile: Pick<ModelProfile, "providerId" | "baseUrl" | "protocol">,
    apiKey?: string,
  ): Promise<ModelListResult> {
    const started = performance.now();
    try {
      const preset = getProviderPreset(profile.providerId);
      const baseUrl = trimTrailingSlash(profile.baseUrl || preset.defaultBaseUrl);
      const protocol: LlmProtocol = profile.protocol ?? preset.protocol;
      const trimmedKey = apiKey?.trim() ?? "";

      const headers: Record<string, string> = {
        Accept: "application/json",
      };
      const urlsToTry: string[] = [];

      if (protocol === "anthropic") {
        if (trimmedKey) headers["x-api-key"] = trimmedKey;
        headers["anthropic-version"] = "2023-06-01";
        urlsToTry.push(
          baseUrl.endsWith("/v1") ? `${baseUrl}/models` : `${baseUrl}/v1/models`,
        );
      } else if (protocol === "gemini" || protocol === "google_interactions") {
        if (trimmedKey) headers["x-goog-api-key"] = trimmedKey;
        const suffix = trimmedKey
          ? `?key=${encodeURIComponent(trimmedKey)}`
          : "";
        urlsToTry.push(
          /\/v1(beta)?$/.test(baseUrl)
            ? `${baseUrl}/models${suffix}`
            : `${baseUrl}/v1beta/models${suffix}`,
        );
      } else {
        if (trimmedKey) headers["Authorization"] = `Bearer ${trimmedKey}`;
        urlsToTry.push(`${baseUrl}/models`);
        if (!/\/v\d+$/.test(baseUrl)) {
          urlsToTry.push(`${baseUrl}/v1/models`);
        }
      }

      let lastErr = "Failed to fetch models";
      for (const endpoint of urlsToTry) {
        const res = await fetch(endpoint, { method: "GET", headers });
        if (!res.ok) {
          const errText = await res.text().catch(() => res.statusText);
          lastErr = `HTTP ${res.status}: ${errText.slice(0, 240)}`;
          if (res.status === 404 && urlsToTry.length > 1) {
            continue;
          }
          break;
        }
        const json = (await res.json()) as unknown;
        const models = extractModelIds(json);
        return {
          ok: true,
          latencyMs: Math.round(performance.now() - started),
          models,
          message: `Found ${models.length} models`,
        };
      }

      return {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        models: [],
        message: lastErr,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        models: [],
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async testConnection(
    profile: ModelProfile,
    apiKey?: string,
  ): Promise<ConnectionTestResult> {
    const started = performance.now();
    try {
      const res = await this.completeText({
        profile,
        apiKey,
        messages: [
          { role: "system", content: "Reply with OK only." },
          { role: "user", content: "ping" },
        ],
        maxTokens: 64,
        temperature: 0,
      });
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        providerId: profile.providerId,
        model: profile.model,
        message: `Connected (${res.text.trim().slice(0, 40) || "OK"})`,
      };
    } catch (err) {
      return {
        ok: false,
        latencyMs: Math.round(performance.now() - started),
        providerId: profile.providerId,
        model: profile.model,
        message: err instanceof Error ? err.message : String(err),
      };
    }
  }
}
