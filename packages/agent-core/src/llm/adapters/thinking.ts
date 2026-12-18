import type { LlmProtocol } from "@heymoss/shared";
import type { LlmCompletionRequest } from "../types.js";
import {
  resolveThinkingLevel,
  trimTrailingSlash,
  type ActiveThinkingLevel,
} from "./common.js";

export type ThinkingBodyPatch = Record<string, unknown>;

export interface ThinkingVariant {
  /** Human-readable strategy tag for diagnostics & tests. */
  id: string;
  /** Fields merged into the top-level JSON request body (or protocol-specific block). */
  patch: ThinkingBodyPatch;
}

const resolvedThinkingVariantCache = new Map<string, number>();

export function clearThinkingVariantCache(): void {
  resolvedThinkingVariantCache.clear();
}

export function makeThinkingCacheKey(
  protocol: LlmProtocol,
  baseUrl: string,
  model: string,
  level: ActiveThinkingLevel,
): string {
  return `${protocol}|${trimTrailingSlash(baseUrl).toLowerCase()}|${model.trim().toLowerCase()}|${level}`;
}

export function getCachedThinkingVariantIndex(key: string): number | undefined {
  return resolvedThinkingVariantCache.get(key);
}

export function setCachedThinkingVariantIndex(key: string, idx: number): void {
  resolvedThinkingVariantCache.set(key, idx);
}

function parseHostnameAndPort(baseUrl: string): { host: string; port: string } {
  try {
    const parsed = new URL(baseUrl);
    return {
      host: parsed.hostname.toLowerCase(),
      port: parsed.port,
    };
  } catch {
    return { host: baseUrl.toLowerCase(), port: "" };
  }
}

function thinkingBudgetForLevel(
  level: ActiveThinkingLevel,
  anthropicCap = false,
): number {
  if (level === "off") return 0;
  if (level === "low") return 1024;
  if (level === "medium") return 4096;
  return anthropicCap ? 10240 : 12288;
}

function buildOpenAiCompatibleCandidates(
  req: LlmCompletionRequest,
  baseUrl: string,
  level: ActiveThinkingLevel,
): ThinkingVariant[] {
  const providerId = req.profile.providerId;
  const model = req.profile.model.trim().toLowerCase();
  const urlLower = baseUrl.toLowerCase();
  const { host, port } = parseHostnameAndPort(baseUrl);

  const effortValue = level === "off" ? "none" : level;
  const thinkingObj: ThinkingVariant = {
    id: "thinking_type",
    patch: { thinking: { type: level === "off" ? "disabled" : "enabled" } },
  };
  const reasoningEffort: ThinkingVariant = {
    id: "reasoning_effort",
    patch: { reasoning_effort: effortValue },
  };
  const reasoningEffortMinimal: ThinkingVariant = {
    id: "reasoning_effort_minimal",
    patch: { reasoning_effort: "minimal" },
  };
  const enableThinkingOnly: ThinkingVariant = {
    id: "enable_thinking",
    patch: { enable_thinking: level !== "off" },
  };
  const enableThinkingWithBudget: ThinkingVariant = {
    id: "enable_thinking_budget",
    patch:
      level === "off"
        ? { enable_thinking: false }
        : {
            enable_thinking: true,
            thinking_budget: thinkingBudgetForLevel(level),
          },
  };
  const chatTemplateKwargs: ThinkingVariant = {
    id: "chat_template_kwargs",
    patch: { chat_template_kwargs: { enable_thinking: level !== "off" } },
  };
  const reasoningObj: ThinkingVariant = {
    id: "reasoning_object",
    patch: { reasoning: { effort: effortValue } },
  };

  // -------------------------------------------------------------------------
  // Tier 1: Aggregator & Managed Gateways (gateway format takes precedence
  // over underlying model family names like `deepseek/...` or `qwen/...`).
  // -------------------------------------------------------------------------

  // OpenRouter unified reasoning object (`reasoning.effort`)
  if (providerId === "openrouter" || host.includes("openrouter.ai")) {
    return level === "off"
      ? [
          reasoningObj,
          { id: "openrouter_reasoning_disabled", patch: { reasoning: { enabled: false } } },
          reasoningEffort,
        ]
      : [reasoningObj, reasoningEffort];
  }

  // SiliconFlow unified `enable_thinking` (+ `thinking_budget`) across DeepSeek/Qwen/Kimi/GLM
  if (
    providerId === "siliconflow" ||
    host.includes("siliconflow.cn") ||
    host.includes("siliconflow.com")
  ) {
    return [enableThinkingWithBudget, enableThinkingOnly, reasoningEffort];
  }

  // Alibaba Cloud DashScope (Bailian / Model Studio)
  if (
    providerId === "qwen" ||
    host.includes("dashscope.aliyuncs.com") ||
    host.includes("dashscope-intl.aliyuncs.com")
  ) {
    return [enableThinkingWithBudget, enableThinkingOnly];
  }

  // Baidu Qianfan (`qianfan.baidubce.com` / `aip.baidubce.com`)
  if (host.includes("baidubce.com")) {
    return [enableThinkingOnly, thinkingObj, reasoningEffort];
  }

  // VolcEngine Ark / Doubao (`ark.*.volces.com` / `volcengine.com`)
  if (host.includes("volces.com") || host.includes("volcengine.com")) {
    return level === "off"
      ? [thinkingObj, reasoningEffort]
      : [
          {
            id: "volc_thinking_and_effort",
            patch: {
              thinking: { type: "enabled" },
              reasoning_effort: level,
            },
          },
          thinkingObj,
          reasoningEffort,
        ];
  }

  // DeepSeek official API (`api.deepseek.com`)
  if (providerId === "deepseek" || host.includes("deepseek.com")) {
    return [thinkingObj, reasoningEffort];
  }

  // Zhipu GLM (`open.bigmodel.cn` / `api.z.ai` / `zhipuai.cn`)
  if (
    providerId === "glm" ||
    host.includes("bigmodel.cn") ||
    host.includes("zhipuai.cn") ||
    host === "api.z.ai"
  ) {
    return [thinkingObj, reasoningEffort];
  }

  // Moonshot Kimi (`api.moonshot.cn` / `api.moonshot.ai`)
  if (
    providerId === "kimi" ||
    host.includes("moonshot.cn") ||
    host.includes("moonshot.ai")
  ) {
    return [thinkingObj, reasoningEffort];
  }

  // Tencent Cloud Hunyuan / TokenHub (`hunyuan.cloud.tencent.com` / `lkeap.cloud.tencent.com`)
  if (host.includes("cloud.tencent.com")) {
    return level === "off"
      ? [thinkingObj, enableThinkingOnly, reasoningEffort]
      : [
          {
            id: "tencent_thinking_and_effort",
            patch: { thinking: { type: "enabled" }, reasoning_effort: level },
          },
          thinkingObj,
          reasoningEffort,
        ];
  }

  // MiniMax (`api.minimax.chat` / `api.minimaxi.com` / `api.minimax.io`)
  if (host.includes("minimax.chat") || host.includes("minimaxi.com") || host.includes("minimax.io")) {
    return [thinkingObj];
  }

  // Together AI (`api.together.xyz`)
  if (host.includes("together.xyz")) {
    return level === "off"
      ? [
          { id: "together_reasoning_disabled", patch: { reasoning: { enabled: false } } },
          reasoningEffort,
        ]
      : [reasoningEffort];
  }

  // Groq / Fireworks / xAI Grok / OpenAI / Azure OpenAI / Cerebras / Google OpenAI-compat
  if (
    providerId === "openai" ||
    host.includes("api.openai.com") ||
    host.includes("openai.azure.com") ||
    host.includes("services.ai.azure.com") ||
    host.includes("api.groq.com") ||
    host.includes("api.fireworks.ai") ||
    host.includes("api.x.ai") ||
    host.includes("api.cerebras.ai") ||
    host.includes("generativelanguage.googleapis.com")
  ) {
    return level === "off"
      ? [reasoningEffort, reasoningEffortMinimal]
      : [reasoningEffort];
  }

  // NVIDIA NIM (`integrate.api.nvidia.com`)
  if (host.includes("nvidia.com")) {
    return [chatTemplateKwargs, enableThinkingOnly, reasoningEffort];
  }

  // Local Ollama (`providerId === "ollama"` or port 11434)
  if (providerId === "ollama" || port === "11434") {
    return [
      { id: "ollama_think", patch: { think: level !== "off" } },
      chatTemplateKwargs,
      reasoningEffort,
    ];
  }

  // Local / Self-hosted vLLM or SGLang endpoints (common ports 8000 / 30000 or URL hint)
  const isLocalHost =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host.endsWith(".local");
  if (
    urlLower.includes("vllm") ||
    urlLower.includes("sglang") ||
    (isLocalHost && (port === "8000" || port === "30000"))
  ) {
    return [chatTemplateKwargs, enableThinkingOnly, reasoningEffort];
  }

  // -------------------------------------------------------------------------
  // Tier 2: Custom Proxies / Relays (OneAPI, NewAPI, LiteLLM, private reverse
  // proxies). Pick best primary schema by model family, then fall back cleanly
  // to standard OpenAI `reasoning_effort` (and `minimal`) on HTTP 400/422.
  // -------------------------------------------------------------------------

  // Doubao / Ark endpoint IDs (`doubao-*`, `ep-*`), DeepSeek, GLM, Kimi, Hunyuan, MiniMax
  if (
    /(?:^|\/)(?:doubao|ep-\d{8}|deepseek|glm|kimi|hunyuan|minimax)/i.test(model)
  ) {
    return level === "off"
      ? [thinkingObj, reasoningEffort, reasoningEffortMinimal]
      : [thinkingObj, reasoningEffort];
  }

  // Qwen / QwQ / StepFun hybrid models on custom relays or self-hosted vLLM
  if (/(?:^|\/)(?:qwen|qwq)/i.test(model)) {
    return level === "off"
      ? [enableThinkingOnly, chatTemplateKwargs, reasoningEffort, reasoningEffortMinimal]
      : [enableThinkingOnly, chatTemplateKwargs, reasoningEffort];
  }

  // Default for OpenAI / Claude / Gemini / Grok / Mistral / unknown custom relays
  // (NewAPI / OneAPI / LiteLLM translate standard `reasoning_effort` across providers).
  return level === "off"
    ? [reasoningEffort, reasoningEffortMinimal]
    : [reasoningEffort];
}

function buildOpenAiResponsesCandidates(
  req: LlmCompletionRequest,
  baseUrl: string,
  level: ActiveThinkingLevel,
): ThinkingVariant[] {
  const providerId = req.profile.providerId;
  const model = req.profile.model.trim().toLowerCase();
  const { host } = parseHostnameAndPort(baseUrl);
  const effortValue = level === "off" ? "none" : level;

  const reasoningNoneOrLevel: ThinkingVariant = {
    id: "responses_reasoning_effort",
    patch: { reasoning: { effort: effortValue } },
  };
  const reasoningMinimal: ThinkingVariant = {
    id: "responses_reasoning_minimal",
    patch: { reasoning: { effort: "minimal" } },
  };
  const thinkingObj: ThinkingVariant = {
    id: "responses_thinking_type",
    patch: { thinking: { type: level === "off" ? "disabled" : "enabled" } },
  };

  // VolcEngine Ark Responses API (`/api/v3/responses`) uses `thinking: { type }`
  if (
    host.includes("volces.com") ||
    host.includes("volcengine.com") ||
    /(?:^|\/)(?:doubao|ep-\d{8})/i.test(model)
  ) {
    return level === "off"
      ? [thinkingObj, reasoningNoneOrLevel, reasoningMinimal]
      : [
          {
            id: "responses_volc_thinking_and_reasoning",
            patch: {
              thinking: { type: "enabled" },
              reasoning: { effort: level },
            },
          },
          thinkingObj,
          reasoningNoneOrLevel,
        ];
  }

  // DeepSeek Responses API / relays wrapping DeepSeek
  if (
    providerId === "deepseek" ||
    host.includes("deepseek.com") ||
    /(?:^|\/)deepseek/i.test(model)
  ) {
    return level === "off"
      ? [reasoningNoneOrLevel, thinkingObj, reasoningMinimal]
      : [reasoningNoneOrLevel, thinkingObj];
  }

  // Standard OpenAI / Azure / OpenRouter / xAI / NewAPI / LiteLLM Responses API
  return level === "off"
    ? [reasoningNoneOrLevel, reasoningMinimal]
    : [reasoningNoneOrLevel];
}

function buildAnthropicCandidates(level: ActiveThinkingLevel): ThinkingVariant[] {
  if (level === "off") {
    return [
      {
        id: "anthropic_thinking_disabled",
        patch: { thinking: { type: "disabled" } },
      },
    ];
  }
  const budgetTokens = thinkingBudgetForLevel(level, true);
  return [
    {
      id: "anthropic_thinking_enabled",
      patch: {
        thinking: {
          type: "enabled",
          budget_tokens: budgetTokens,
        },
        _anthropicBudgetTokens: budgetTokens,
      },
    },
  ];
}

function buildGeminiCandidates(level: ActiveThinkingLevel): ThinkingVariant[] {
  return [
    {
      id: "gemini_thinking_budget",
      patch: {
        thinkingBudget: thinkingBudgetForLevel(level),
      },
    },
  ];
}

function buildGoogleInteractionsCandidates(
  level: ActiveThinkingLevel,
): ThinkingVariant[] {
  return [
    {
      id: "google_interactions_thinking_level",
      patch: {
        thinking_level: level === "off" ? "minimal" : level,
      },
    },
  ];
}

/**
 * Returns the ordered thinking-parameter candidate variants to try for a given
 * protocol + gateway + model + thinkingLevel. Returns an empty array when
 * `thinkingLevel === "auto"` (no thinking parameter injected).
 */
export function buildThinkingCandidates(
  protocol: LlmProtocol,
  req: LlmCompletionRequest,
  baseUrl: string,
): ThinkingVariant[] {
  const level = resolveThinkingLevel(req);
  if (!level) return [];

  switch (protocol) {
    case "openai_compatible":
      return buildOpenAiCompatibleCandidates(req, baseUrl, level);
    case "openai_responses":
      return buildOpenAiResponsesCandidates(req, baseUrl, level);
    case "anthropic":
      return buildAnthropicCandidates(level);
    case "gemini":
      return buildGeminiCandidates(level);
    case "google_interactions":
      return buildGoogleInteractionsCandidates(level);
  }
}
