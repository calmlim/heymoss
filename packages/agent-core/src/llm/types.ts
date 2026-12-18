import type { ImageAttachment, ModelProfile } from "@heymoss/shared";

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  attachments?: ImageAttachment[];
  toolCalls?: LlmToolCall[];
  toolCallId?: string;
  toolName?: string;
}

export interface LlmCompletionRequest {
  profile: ModelProfile;
  apiKey?: string;
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  toolChoice?: "auto" | "none";
  temperature?: number;
  maxTokens?: number;
  enablePromptCaching?: boolean;
  signal?: AbortSignal;
}

export type LlmStreamChunk =
  | { type: "delta"; text: string }
  | { type: "tool_call"; call: LlmToolCall }
  | {
      type: "usage";
      inputTokens: number;
      outputTokens: number;
      cachedInputTokens: number;
    }
  | { type: "done" };

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  providerId: ModelProfile["providerId"];
  model: string;
  message: string;
}

export interface ModelListResult {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}

