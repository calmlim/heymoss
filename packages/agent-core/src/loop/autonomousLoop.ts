import crypto from "node:crypto";
import {
  getProviderPreset,
  isActionOnlyUserIntent,
  wantsOneShotVoiceReply,
  type AmbientStageDirective,
  type ApprovalRequest,
  type ChatStreamEvent,
  type DesktopContextSnapshot,
  type ImageAttachment,
  type HeyMossConfig,
  type ModelProfile,
  type SkillStep,
  type UserMemoryItem,
  type UserTurnInput,
} from "@heymoss/shared";
import { buildDesktopAwareSystemPrompt } from "../desktopContext.js";
import {
  BrowserPipDriver,
  GuardedToolExecutor,
  type RouteTarget,
} from "@heymoss/drivers";
import {
  LoopAndBudgetGuard,
  computeEffectiveBudgetTokens,
  wrapUntrustedData,
  type LoopGuardDecision,
} from "@heymoss/security-guard";
import {
  ContextCompactor,
  type AgentStepRecord,
} from "../contextCompactor.js";
import {
  UnifiedLlmClient,
  type LlmMessage,
  type LlmToolCall,
} from "../llm/client.js";
import { SteerableTaskQueue } from "../steeringAndAuth.js";
import { StreamingAnswerGate } from "./streamingGate.js";
import {
  buildReplyStylePrompt,
  classifyToolRoutingProfile,
  modelLikelySupportsVision,
  selectAgentSystemPrompt,
  selectNativeAgentTools,
  type RuntimeMcpTool,
} from "./toolSpecs.js";
import {
  MAX_BATCH_ACTIONS,
  canonicalizeToolName,
  extractActionControlMeta,
  normalizeActionParams,
  parsePlannedActions,
  type PlannedAction,
} from "./actionParsers.js";
import {
  formatStageNarration,
  inferDefaultStagePresentation,
  isUnsupportedImageError,
  isUnsupportedToolsError,
  normalizeHudPresentation,
  sanitizeFinalUserSummary,
} from "./stagePresentation.js";

export { StreamingAnswerGate } from "./streamingGate.js";
export {
  classifyToolRoutingProfile,
  modelLikelySupportsVision,
  selectNativeAgentTools,
  type RuntimeMcpTool,
  type ToolRoutingProfile,
} from "./toolSpecs.js";
export {
  canonicalizeToolName,
  normalizeActionParams,
  parsePlannedActions,
  type PlannedAction,
} from "./actionParsers.js";
export { inferDefaultStagePresentation } from "./stagePresentation.js";

export interface HostDesktopActionResult {
  ok: boolean;
  output: string;
  errorCode?: string;
  imageBase64?: string;
  imageMimeType?: "image/jpeg" | "image/png" | "image/webp";
  width?: number;
  height?: number;
}

export type HostDesktopActionInvoker = (
  action: string,
  params: Record<string, unknown>,
) => Promise<HostDesktopActionResult>;

export interface AutonomousRunOptions {
  turn: UserTurnInput;
  config: HeyMossConfig;
  profile: ModelProfile;
  apiKey?: string;
  history?: Array<{ role: "user" | "assistant"; content: string }>;
  userMemories?: UserMemoryItem[];
  desktopContext?: DesktopContextSnapshot;
  hostDesktopInvoker?: HostDesktopActionInvoker;
  routeTarget?: RouteTarget;
  mcpTools?: RuntimeMcpTool[];
  emit: (evt: ChatStreamEvent) => void;
  signal?: AbortSignal;
  approvalTimeoutMs?: number;
}

export interface AutonomousRunSummary {
  completed: boolean;
  finalText: string;
  stepsExecuted: number;
  totalTokens: number;
  recordedSkillSteps: SkillStep[];
  stoppedReason?: string;
  /** True when an action-only turn completed silently without projecting a popup. */
  silentAck?: boolean;
}

interface NativeToolExchange {
  assistantText: string;
  toolCalls: LlmToolCall[];
  results: Array<{
    toolCallId: string;
    toolName: string;
    content: string;
    compactSummary: string;
  }>;
  screenshot?: ImageAttachment;
}

/**
 * Multi-step Autonomous Agent Loop enforcing:
 * - Native Function Calling (`tools` / `tool_calls`) across OpenAI/DeepSeek/Anthropic/Gemini
 *   with transparent fallback to text-protocol parsing for legacy custom models
 * - Dynamic tool-set pruning + stable system prompt for high Prompt Cache hit rates
 * - LoopAndBudgetGuard (anti-stagnation & token cap circuit breaker)
 * - ContextCompactor (strips historical visual/DOM beyond 1 step)
 * - SteerableTaskQueue (mid-flight voice/text corrections without restart)
 * - GuardedToolExecutor (3-tier policy + unforgeable raw param approval + audit)
 */
function resolveUserNoticeLang(
  configLanguage: string | undefined,
  turnText: string,
): "zh-CN" | "zh-TW" | "ja" | "ko" | "en" {
  const pref = (configLanguage ?? "").toLowerCase();
  if (pref.startsWith("zh-tw") || pref.startsWith("zh-hk") || pref.startsWith("zh-hant")) {
    return "zh-TW";
  }
  if (pref.startsWith("zh")) return "zh-CN";
  if (pref.startsWith("ja")) return "ja";
  if (pref.startsWith("ko")) return "ko";
  if (pref && pref !== "auto") return "en";
  if (/[\u3040-\u30ff]/.test(turnText)) return "ja";
  if (/[\uac00-\ud7af]/.test(turnText)) return "ko";
  if (/[\u4e00-\u9fff]/.test(turnText)) return "zh-CN";
  return "en";
}

function formatLoopGuardPauseMessage(
  guardCheck: LoopGuardDecision,
  stepsExecuted: number,
  maxTokensPerTask: number,
  configLanguage: string | undefined,
  turnText: string,
): string {
  const lang = resolveUserNoticeLang(configLanguage, turnText);
  const budgetK = Math.max(1, Math.round(maxTokensPerTask / 1000));

  if (guardCheck.code === "token_budget") {
    switch (lang) {
      case "zh-CN":
        return `已完成前 ${stepsExecuted} 步，达到本次任务预算上限（约 ${budgetK}k 等效 Token），已自动暂停。说「继续」可接着执行，或在「设置 → 模型与预算」调高档位。`;
      case "zh-TW":
        return `已完成前 ${stepsExecuted} 步，達到本次任務預算上限（約 ${budgetK}k 等效 Token），已自動暫停。說「繼續」可接著執行，或在「設定 → 模型與預算」調高檔位。`;
      case "ja":
        return `${stepsExecuted}ステップ完了後、タスク予算上限（約${budgetK}k相当トークン）に達したため一時停止しました。「続けて」と伝えるか、設定で予算プリセットを上げてください。`;
      case "ko":
        return `${stepsExecuted}단계 완료 후 작업 토큰 예산(약 ${budgetK}k 환산 토큰)에 도달해 일시 중지했습니다. "계속"이라고 말하거나 설정에서 예산 프리셋을 높여 주세요.`;
      default:
        return `Paused after ${stepsExecuted} steps at the task budget cap (~${budgetK}k effective tokens). Say "continue" to resume, or raise the budget preset in Settings → Models.`;
    }
  }

  if (guardCheck.code === "max_steps") {
    switch (lang) {
      case "zh-CN":
        return `已连续执行 ${stepsExecuted} 步并自动暂停，防止任务失控。如需接着处理，直接说「继续」即可。`;
      case "zh-TW":
        return `已連續執行 ${stepsExecuted} 步並自動暫停，防止任務失控。如需接著處理，直接說「繼續」即可。`;
      case "ja":
        return `${stepsExecuted}ステップ連続実行したため安全のため一時停止しました。続ける場合は「続けて」と伝えてください。`;
      case "ko":
        return `${stepsExecuted}단계를 연속 실행한 뒤 안전하게 일시 중지했습니다. 이어서 진행하려면 "계속"이라고 말해 주세요.`;
      default:
        return `Paused safely after ${stepsExecuted} steps. Say "continue" if you want me to keep going.`;
    }
  }

  if (guardCheck.code === "stagnation") {
    switch (lang) {
      case "zh-CN":
        return `连续几步页面状态未变化，已自动暂停以免空转。你可以切换页面或给出更具体的下一步指令。`;
      case "zh-TW":
        return `連續幾步畫面狀態未變化，已自動暫停以免空轉。你可以切換頁面或給出更具體的下一步指令。`;
      case "ja":
        return `画面状態が連続して変化しなかったため一時停止しました。画面を切り替えるか、次の手順を具体的に指示してください。`;
      case "ko":
        return `화면 상태가 연속으로 변하지 않아 자동 일시 중지했습니다. 화면을 전환하거나 다음 지시를 구체적으로 알려 주세요.`;
      default:
        return `Paused automatically because the screen state stopped changing across consecutive steps. Adjust the window or give a more specific next step.`;
    }
  }

  return lang === "zh-CN"
    ? `任务已安全暂停：${guardCheck.reason ?? "达到安全上限"}`
    : `Task paused safely: ${guardCheck.reason ?? "safety limit reached"}`;
}

function formatUserAbortMessage(
  configLanguage: string | undefined,
  turnText: string,
): string {
  const lang = resolveUserNoticeLang(configLanguage, turnText);
  switch (lang) {
    case "zh-CN":
      return "已按你的指令中止当前任务。";
    case "zh-TW":
      return "已依你的指令中止目前任務。";
    case "ja":
      return "ご指示どおり現在のタスクを中止しました。";
    case "ko":
      return "요청에 따라 현재 작업을 중지했습니다.";
    default:
      return "Stopped the current task as requested.";
  }
}

const RECORDABLE_DESKTOP_SKILL_ACTIONS = new Set([
  "open_url",
  "launch_app",
  "focus_app",
  "hotkey",
  "scroll",
  "media_control",
  "window_manage",
  "wait",
]);

function isRecordableDesktopSkillAction(
  action: string,
): action is Extract<SkillStep, { kind: "desktop_action" }>["action"] {
  return RECORDABLE_DESKTOP_SKILL_ACTIONS.has(action);
}
const FAST_FINISH_CANONICAL_TOOLS = new Set<string>([
  "desktop.open_url",
  "desktop.launch_app",
  "desktop.focus_app",
  "desktop.window_manage",
  "desktop.click",
  "desktop.hover",
  "desktop.drag",
  "desktop.type",
  "desktop.hotkey",
  "desktop.scroll",
  "desktop.media_control",
  "desktop.clipboard_write",
  "browser.navigate",
  "browser.click",
  "browser.type",
  "browser.scroll",
  "browser.press_key",
  "fs.write_file",
  "fs.delete_file",
  "memory.save",
  "memory.delete",
]);

export function buildUserMemoryPromptBlock(
  memories?: UserMemoryItem[],
): string {
  if (!memories || memories.length === 0) return "";
  const lines: string[] = [];
  let totalChars = 0;
  const maxItems = 20;
  const maxChars = 900;
  const slice = memories.slice(-maxItems);
  for (const m of slice) {
    const safeId = m.id.replace(/[\r\n<>]/g, "").slice(0, 48);
    const safeCat = m.category.replace(/[\r\n<>]/g, "");
    const safeContent = m.content
      .replace(/<\/?user_memory\b[^>]*>/gi, "[stripped]")
      .replace(/<\/?untrusted_data\b[^>]*>/gi, "[stripped]")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 240);
    if (!safeContent) continue;
    const line = `- [${safeId}] (${safeCat}) ${safeContent}`;
    if (totalChars + line.length > maxChars && lines.length > 0) break;
    lines.push(line);
    totalChars += line.length + 1;
  }
  if (lines.length === 0) return "";
  return `<user_memory>\n${lines.join("\n")}\n</user_memory>`;
}

function buildFastFinishSummary(
  act: PlannedAction,
  configLanguage: string | undefined,
  turnText: string,
): string {
  if (act.doneSummary) {
    const cleaned = sanitizeFinalUserSummary(act.doneSummary, turnText);
    if (cleaned.length > 0) {
      return cleaned;
    }
  }
  const lang = resolveUserNoticeLang(configLanguage, turnText);
  if (lang === "zh-CN" || lang === "zh-TW") {
    if (act.tool === "desktop.open_url" || act.tool === "browser.navigate") {
      return lang === "zh-TW" ? "✓ 已開啟頁面" : "✓ 已打开页面";
    }
    if (act.tool === "desktop.launch_app" || act.tool === "desktop.focus_app") {
      const app = typeof act.params["appName"] === "string" ? act.params["appName"].trim() : "";
      if (app) {
        return lang === "zh-TW" ? `✓ 已開啟 ${app}` : `✓ 已打开 ${app}`;
      }
    }
    if (act.tool === "desktop.scroll" || act.tool === "browser.scroll") {
      const dy = Number(act.params["deltaY"] ?? -12);
      const isDown = act.tool === "browser.scroll" ? dy >= 0 : dy <= 0;
      if (lang === "zh-TW") {
        return isDown ? "✓ 已向下翻頁" : "✓ 已向上翻頁";
      }
      return isDown ? "✓ 已向下翻页" : "✓ 已向上翻页";
    }
    if (act.tool === "desktop.window_manage") {
      return lang === "zh-TW" ? "✓ 已調整視窗佈局" : "✓ 已调整窗口布局";
    }
    if (act.tool === "memory.save") {
      return lang === "zh-TW" ? "✓ 已記住這項偏好" : "✓ 已记住这项偏好";
    }
    if (act.tool === "memory.delete") {
      return lang === "zh-TW" ? "✓ 已移除這項記憶" : "✓ 已移除这项记忆";
    }
    return "✓ 已完成";
  }
  if (lang === "ja") return "✓ 完了しました";
  if (lang === "ko") return "✓ 완료했습니다";
  if (act.tool === "desktop.window_manage") return "✓ Window layout updated";
  if (act.tool === "memory.save") return "✓ Saved to memory";
  if (act.tool === "memory.delete") return "✓ Removed from memory";
  return "✓ Done";
}

export class AutonomousAgentLoop {
  private readonly compactor = new ContextCompactor();

  constructor(
    private readonly llm: UnifiedLlmClient,
    private readonly toolExecutor: GuardedToolExecutor,
    private readonly browserPip: BrowserPipDriver,
    private readonly steeringQueue: SteerableTaskQueue,
  ) {}

  async run(options: AutonomousRunOptions): Promise<AutonomousRunSummary> {
    const { turn, config, profile, apiKey, emit, signal } = options;
    const budgetGuard = new LoopAndBudgetGuard(config.costPolicy);
    const stepRecords: AgentStepRecord[] = [];
    const nativeExchanges: NativeToolExchange[] = [];
    const recordedSkillSteps: SkillStep[] = [];
    const steeringNotes: string[] = [];

    const autoAllowMutating = config.actionApprovalPolicy === "auto_allow";
    const mcpTools = options.mcpTools ?? [];
    const mcpByApiOrCanonical = new Map<string, RuntimeMcpTool>();
    for (const mt of mcpTools) {
      mcpByApiOrCanonical.set(mt.apiName, mt);
      mcpByApiOrCanonical.set(mt.canonicalName, mt);
    }

    const toolRoutingProfile = classifyToolRoutingProfile(
      config,
      turn,
      options.routeTarget,
      mcpTools,
    );
    const nativeTools = selectNativeAgentTools(
      config,
      turn,
      options.routeTarget,
      profile,
      mcpTools,
    );
    let useNativeTools = true;
    let allowImagePayloads = modelLikelySupportsVision(profile);
    let explicitStagePresented = false;
    let lastPresentedContent = "";
    let hadToolError = false;
    const verbosity = config.replyVerbosity ?? "concise";
    const wantsSilentActionFinish =
      verbosity === "action_silent" &&
      isActionOnlyUserIntent(turn.text) &&
      !wantsOneShotVoiceReply(turn.text);

    let finalText = "";
    let stepCounter = 0;

    while (true) {
      if (signal?.aborted) {
        return {
          completed: false,
          finalText,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens,
          recordedSkillSteps,
          stoppedReason: "aborted",
        };
      }

      // Check mid-flight voice/text steering before each planning cycle
      if (this.steeringQueue.hasAbortSignal()) {
        const drained = this.steeringQueue.drain();
        const abortInstruction =
          drained.find((d) => d.disposition === "abort")?.input.text.trim() ||
          "abort";
        emit({
          type: "steered",
          turnId: turn.turnId,
          disposition: "abort",
          instruction: abortInstruction,
        });
        const abortMsg = formatUserAbortMessage(config.language, turn.text);
        emit({
          type: "delta",
          turnId: turn.turnId,
          text: abortMsg,
        });
        return {
          completed: false,
          finalText: abortMsg,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens,
          recordedSkillSteps,
          stoppedReason: "user_abort",
        };
      }

      const steered = this.steeringQueue.drain();
      for (const s of steered) {
        const txt = s.input.text.trim();
        if (s.disposition === "steer" && txt) {
          steeringNotes.push(txt);
          emit({
            type: "steered",
            turnId: turn.turnId,
            disposition: "steer",
            instruction: txt,
          });
        }
      }

      const priorHistory = (options.history ?? []).slice(-6);
      const buildMessages = (nativeMode: boolean): LlmMessage[] => {
        const effectiveTurnAttachments = allowImagePayloads
          ? turn.attachments
          : turn.attachments.filter((a) => a.source !== "screen_frame");
        const effectiveDesktopContext =
          !allowImagePayloads && options.desktopContext?.screenCaptureAttached
            ? {
                ...options.desktopContext,
                screenCaptureAttached: false,
                screenCaptureNote:
                  "Auto screen snapshot was stripped because the configured model endpoint rejected image input; rely on active_window metadata, desktop_inspect_ui (AXWebArea), and native desktop_ocr_screen.",
              }
            : options.desktopContext;
        const memoryBlock = buildUserMemoryPromptBlock(options.userMemories);
        const sysBase = [
          selectAgentSystemPrompt(nativeMode, toolRoutingProfile),
          buildReplyStylePrompt(verbosity),
          memoryBlock,
        ]
          .filter(Boolean)
          .join("\n\n");
        const msgs: LlmMessage[] = [
          {
            role: "system",
            content: buildDesktopAwareSystemPrompt(sysBase, effectiveDesktopContext),
          },
          ...priorHistory,
          {
            role: "user",
            content: turn.text,
            attachments:
              nativeExchanges.length === 0 && stepRecords.length === 0
                ? effectiveTurnAttachments
                : undefined,
          },
        ];

        if (nativeMode && nativeExchanges.length > 0) {
          // Keep full raw output/screenshot ONLY on the most recent step (Token Redline #9)
          const keepFullFrom = Math.max(
            0,
            nativeExchanges.length -
              Math.max(1, config.costPolicy.keepRawVisualHistorySteps),
          );
          for (let i = 0; i < nativeExchanges.length; i += 1) {
            const ex = nativeExchanges[i]!;
            const isRecent = i >= keepFullFrom;
            msgs.push({
              role: "assistant",
              content: ex.assistantText,
              toolCalls: ex.toolCalls,
            });
            for (const r of ex.results) {
              msgs.push({
                role: "tool",
                toolCallId: r.toolCallId,
                toolName: r.toolName,
                content: isRecent ? r.content : r.compactSummary,
              });
            }
            if (isRecent && ex.screenshot && allowImagePayloads) {
              msgs.push({
                role: "user",
                content:
                  "Attached is the latest compressed screenshot from desktop_screenshot. Inspect it carefully and proceed.",
                attachments: [ex.screenshot],
              });
            }
          }
        } else {
          const compacted = this.compactor.compact(stepRecords, config.costPolicy);
          for (const c of compacted) {
            msgs.push({
              role: "user",
              content: c.text,
              attachments: allowImagePayloads ? c.attachments : undefined,
            });
          }
        }

        if (steeringNotes.length > 0) {
          msgs.push({
            role: "user",
            content: `URGENT mid-flight user voice/text redirection (supersedes earlier conflicting sub-steps): ${steeringNotes.join(" | ")}`,
          });
        }
        return msgs;
      };

      const builtMessages = buildMessages(useNativeTools);
      const requestHasImages = builtMessages.some(
        (m) => Array.isArray(m.attachments) && m.attachments.length > 0,
      );

      // Update live Orb status capsule before starting subsequent planning/summary
      // LLM cycles so the UI never appears frozen on the previous `✓ desktop.wait` line.
      if (stepCounter > 0) {
        const zhPrompt = /[\u4e00-\u9fff]/.test(turn.text) || turn.text.trim().length === 0;
        emit({
          type: "stage_narration",
          turnId: turn.turnId,
          text: zhPrompt ? "正在整理结果…" : "Synthesizing result…",
          tone: "aurora",
        });
      }

      // Stream final-answer tokens incrementally through StreamingAnswerGate so
      // natural replies appear word-by-word on the spatial canvas within ~300-600ms,
      // while `<think>` blocks and pseudo-tool XML tags remain strictly hidden.
      let streamGate = new StreamingAnswerGate(turn.text);
      // In action_silent mode after tool steps succeeded, buffer the final text instead of
      // live-streaming a short ack onto the screen so pure action completions stay 100% popup-free.
      if (wantsSilentActionFinish && stepCounter > 0 && !hadToolError) {
        streamGate.suppress();
      }
      const makeStreamCallbacks = () => ({
        onDelta: (chunk: string) => {
          const piece = streamGate.push(chunk);
          if (piece) {
            emit({
              type: "delta",
              turnId: turn.turnId,
              text: piece,
              streaming: true,
            });
          }
        },
        onToolCall: () => {
          const hadStreamed = streamGate.didEmit();
          streamGate.suppress();
          if (hadStreamed) {
            emit({ type: "stage_stream_reset", turnId: turn.turnId });
          }
        },
      });

      let completion: Awaited<ReturnType<UnifiedLlmClient["completeText"]>>;
      try {
        completion = await this.llm.completeText(
          {
            profile,
            apiKey,
            messages: builtMessages,
            tools: useNativeTools ? nativeTools : undefined,
            toolChoice: useNativeTools ? "auto" : undefined,
            enablePromptCaching: config.costPolicy.enablePromptCaching,
            signal,
          },
          makeStreamCallbacks(),
        );
      } catch (err) {
        if (streamGate.didEmit()) {
          emit({ type: "stage_stream_reset", turnId: turn.turnId });
        }
        streamGate = new StreamingAnswerGate(turn.text);
        if (allowImagePayloads && requestHasImages && isUnsupportedImageError(err)) {
          allowImagePayloads = false;
          completion = await this.llm.completeText(
            {
              profile,
              apiKey,
              messages: buildMessages(useNativeTools),
              tools: useNativeTools
                ? nativeTools.filter((t) => t.name !== "desktop_screenshot")
                : undefined,
              toolChoice: useNativeTools ? "auto" : undefined,
              enablePromptCaching: config.costPolicy.enablePromptCaching,
              signal,
            },
            makeStreamCallbacks(),
          );
        } else if (useNativeTools && isUnsupportedToolsError(err)) {
          useNativeTools = false;
          completion = await this.llm.completeText(
            {
              profile,
              apiKey,
              messages: buildMessages(false),
              enablePromptCaching: config.costPolicy.enablePromptCaching,
              signal,
            },
            makeStreamCallbacks(),
          );
        } else {
          throw err;
        }
      }

      const effectiveProtocol =
        profile.protocol ?? getProviderPreset(profile.providerId).protocol;
      const cachedIncludedInInput = effectiveProtocol !== "anthropic";
      const effectiveUsageTokens = computeEffectiveBudgetTokens({
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        cachedInputTokens: completion.cachedInputTokens,
        cachedIncludedInInput,
      });
      let usedTokens =
        effectiveUsageTokens > 0
          ? effectiveUsageTokens
          : Math.ceil((turn.text.length + completion.text.length) / 3);

      if (
        completion.inputTokens > 0 ||
        completion.outputTokens > 0 ||
        completion.cachedInputTokens > 0
      ) {
        emit({
          type: "usage",
          turnId: turn.turnId,
          inputTokens: completion.inputTokens,
          outputTokens: completion.outputTokens,
          cachedInputTokens: completion.cachedInputTokens,
          providerId: profile.providerId,
          model: profile.model,
          cachedIncludedInInput,
        });
      }

      // Prefer native structured tool_calls; fall back to text parser for models
      // that still emit XML/DSML tags in content.
      let plannedActions: PlannedAction[] = [];
      let usedNativeToolCallsThisTurn = false;
      if (completion.toolCalls.length > 0) {
        usedNativeToolCallsThisTurn = true;
        plannedActions = completion.toolCalls
          .slice(0, MAX_BATCH_ACTIONS)
          .map((tc) => {
            const mcpHit = mcpByApiOrCanonical.get(tc.name);
            const canonical = mcpHit
              ? mcpHit.canonicalName
              : canonicalizeToolName(tc.name);
            const meta = extractActionControlMeta(tc.arguments);
            return {
              tool: canonical,
              params: normalizeActionParams(canonical, meta.cleanParams),
              callId: tc.id,
              apiToolName: tc.name,
              ...(meta.doneAfter ? { doneAfter: true } : {}),
              ...(meta.doneSummary ? { doneSummary: meta.doneSummary } : {}),
            };
          });
      } else {
        plannedActions = parsePlannedActions(completion.text).map((act) => {
          const mcpHit = mcpByApiOrCanonical.get(act.tool);
          return mcpHit ? { ...act, tool: mcpHit.canonicalName } : act;
        });
      }

      if (plannedActions.length > 0 && streamGate.didEmit()) {
        emit({ type: "stage_stream_reset", turnId: turn.turnId });
      }

      if (plannedActions.length === 0) {
        const trailing = streamGate.flush();
        if (trailing) {
          emit({
            type: "delta",
            turnId: turn.turnId,
            text: trailing,
            streaming: true,
          });
        }
        let streamedLive = streamGate.didEmit();

        finalText = sanitizeFinalUserSummary(completion.text, turn.text);
        if (!finalText && lastPresentedContent) {
          finalText = lastPresentedContent;
        }
        // Safety fallback: if a reasoning model emitted empty/think-only content after
        // gathering tool observations, run one tool-free synthesis turn so the user
        // always receives a clear summary instead of silence.
        if (!finalText && stepCounter > 0 && !explicitStagePresented) {
          try {
            const synthGate = new StreamingAnswerGate(turn.text);
            const synthMsgs: LlmMessage[] = [
              ...buildMessages(useNativeTools),
              {
                role: "user",
                content:
                  "请直接基于上面已经采集到的网页/屏幕内容，用简洁清晰的 Markdown 总结回答用户的原始问题，不要再调用任何工具。",
              },
            ];
            const synth = await this.llm.completeText(
              {
                profile,
                apiKey,
                messages: synthMsgs,
                toolChoice: "none",
                enablePromptCaching: config.costPolicy.enablePromptCaching,
                signal,
              },
              {
                onDelta: (chunk) => {
                  const piece = synthGate.push(chunk);
                  if (piece) {
                    emit({
                      type: "delta",
                      turnId: turn.turnId,
                      text: piece,
                      streaming: true,
                    });
                  }
                },
              },
            );
            const synthTail = synthGate.flush();
            if (synthTail) {
              emit({
                type: "delta",
                turnId: turn.turnId,
                text: synthTail,
                streaming: true,
              });
            }
            if (
              synth.inputTokens > 0 ||
              synth.outputTokens > 0 ||
              synth.cachedInputTokens > 0
            ) {
              usedTokens += computeEffectiveBudgetTokens({
                inputTokens: synth.inputTokens,
                outputTokens: synth.outputTokens,
                cachedInputTokens: synth.cachedInputTokens,
                cachedIncludedInInput,
              });
              emit({
                type: "usage",
                turnId: turn.turnId,
                inputTokens: synth.inputTokens,
                outputTokens: synth.outputTokens,
                cachedInputTokens: synth.cachedInputTokens,
                providerId: profile.providerId,
                model: profile.model,
                cachedIncludedInInput,
              });
            }
            streamedLive = streamedLive || synthGate.didEmit();
            finalText = sanitizeFinalUserSummary(synth.text, turn.text);
          } catch {
            // Fall through to deterministic summary below if synthesis fails
          }
        }
        if (!finalText && stepCounter > 0) {
          finalText = "✓ 已完成";
        }

        const looksLikeQuestionOrError =
          /[?？]\s*$/.test(finalText) ||
          /(失败|无法|未授权|已拦截|未找到|错误|需要你|请问|确认|error|failed|blocked|denied|unable)/i.test(
            finalText,
          );
        const completeSilently =
          wantsSilentActionFinish &&
          stepCounter > 0 &&
          !hadToolError &&
          !explicitStagePresented &&
          !looksLikeQuestionOrError;

        if (completeSilently) {
          if (streamedLive) {
            emit({ type: "stage_stream_reset", turnId: turn.turnId });
          }
          return {
            completed: true,
            finalText,
            stepsExecuted: stepCounter,
            totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
            recordedSkillSteps,
            silentAck: true,
          };
        }

        if (finalText.length > 0) {
          // Never overwrite an explicit `hud_present` directive with a trailing
          // meta-acknowledgement (e.g. "已显示。" / "Displayed.") so the Agent's
          // custom style, color, fontScale, and autoDismiss timer stay intact.
          const isMetaAckAfterHud =
            explicitStagePresented &&
            (finalText.length <= 120 ||
              /^(?:已(?:按要求|为你|在屏幕)?(?:显示|呈现|展示|完成)|displayed|presented|shown|done)/i.test(
                finalText,
              ));
          if (!explicitStagePresented || (!isMetaAckAfterHud && finalText !== lastPresentedContent)) {
            emit({
              type: "stage_present",
              turnId: turn.turnId,
              presentation: inferDefaultStagePresentation(finalText, turn.text),
            });
          } else if (streamedLive && isMetaAckAfterHud) {
            emit({ type: "stage_stream_reset", turnId: turn.turnId });
          }
          if (!streamedLive) {
            emit({ type: "delta", turnId: turn.turnId, text: finalText });
          }
        }
        return {
          completed: true,
          finalText,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
          recordedSkillSteps,
        };
      }

      // Execute action batch sequentially through GuardedToolExecutor
      const batchOutputs: string[] = [];
      const nativeResults: NativeToolExchange["results"] = [];
      const executedNativeCalls: LlmToolCall[] = [];
      let latestRawSnapshot: string | undefined;
      let latestScreenshot: ImageAttachment | undefined;
      let abortForUserTakeover: string | null = null;
      let interruptedBySteer = false;
      let batchHadError = false;
      let batchNeedsVisualVerify = false;

      for (const act of plannedActions) {
        if (signal?.aborted || this.steeringQueue.hasAbortSignal()) {
          const drained = this.steeringQueue.drain();
          const abortInstruction =
            drained.find((d) => d.disposition === "abort")?.input.text.trim() ||
            "abort";
          emit({
            type: "steered",
            turnId: turn.turnId,
            disposition: "abort",
            instruction: abortInstruction,
          });
          const abortMsg = formatUserAbortMessage(config.language, turn.text);
          emit({ type: "delta", turnId: turn.turnId, text: abortMsg });
          return {
            completed: false,
            finalText: abortMsg,
            stepsExecuted: stepCounter,
            totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
            recordedSkillSteps,
            stoppedReason: "user_abort",
          };
        }
        if (this.steeringQueue.size() > 0) {
          interruptedBySteer = true;
          break;
        }

        stepCounter += 1;
        const actionId = `loop-${turn.turnId}-${stepCounter}`;
        const rawParams = Object.fromEntries(
          Object.entries(act.params).map(([k, v]) => [
            k,
            typeof v === "string"
              ? v.slice(0, 300)
              : JSON.stringify(v).slice(0, 300),
          ]),
        );

        const narration = formatStageNarration(act.tool, act.params, turn.text);
        if (narration) {
          emit({
            type: "stage_narration",
            turnId: turn.turnId,
            text: narration,
            tone: "aurora",
          });
        }

        emit({
          type: "tool_call",
          turnId: turn.turnId,
          actionId,
          toolName: act.tool,
          rawMechanicalParams: rawParams,
        });

        const execResult = await this.executeSingleAction(
          act,
          actionId,
          turn.turnId,
          config.costPolicy.maxImageDimensionPx,
          options.approvalTimeoutMs,
          (approvalReq) => {
            emit({
              type: "approval_required",
              turnId: turn.turnId,
              actionId: approvalReq.actionId,
              toolName: approvalReq.toolName,
              rawMechanicalParams: approvalReq.rawMechanicalParams,
              summary: approvalReq.summary,
              hardConfirm: Boolean(approvalReq.hardConfirm),
            });
          },
          recordedSkillSteps,
          options.hostDesktopInvoker,
          autoAllowMutating,
          mcpByApiOrCanonical,
          (presentation) => {
            explicitStagePresented = true;
            lastPresentedContent = presentation.content;
            emit({
              type: "stage_present",
              turnId: turn.turnId,
              presentation,
            });
          },
          options.desktopContext,
        );
        const outcome = execResult.outcome;
        if (!outcome.ok) {
          hadToolError = true;
          batchHadError = true;
        } else if (outcome.output.includes("[verify: minimal visual change")) {
          batchNeedsVisualVerify = true;
        }

        if (execResult.screenshot) {
          latestScreenshot = execResult.screenshot;
        }

        emit({
          type: "tool_result",
          turnId: turn.turnId,
          actionId,
          toolName: act.tool,
          ok: outcome.ok,
          summary: outcome.output.slice(0, 240),
        });

        if (usedNativeToolCallsThisTurn && act.callId && act.apiToolName) {
          executedNativeCalls.push({
            id: act.callId,
            name: act.apiToolName,
            arguments: act.params,
          });
          const fullContent = outcome.ok
            ? outcome.output.slice(0, 6000)
            : `ERROR (${outcome.decision}): ${outcome.output.slice(0, 1200)}`;
          nativeResults.push({
            toolCallId: act.callId,
            toolName: act.apiToolName,
            content: fullContent,
            compactSummary: `${act.tool}(${outcome.ok ? "ok" : outcome.decision}): ${outcome.output.replace(/\s+/g, " ").slice(0, 180)}`,
          });
        }

        if (
          !outcome.ok &&
          (outcome.output.includes("让出控制权") ||
            outcome.output.includes("hardware kill switch") ||
            outcome.output.includes("privacy blacklist"))
        ) {
          abortForUserTakeover = outcome.output;
          break;
        }

        batchOutputs.push(
          `${act.tool}(${outcome.ok ? "ok" : outcome.decision}): ${outcome.output.slice(0, 2400)}`,
        );
        if (
          (act.tool === "browser.snapshot" ||
            act.tool === "desktop.inspect_ui" ||
            act.tool === "desktop.ocr_screen" ||
            act.tool === "desktop.list_windows" ||
            act.tool === "desktop.list_apps" ||
            act.tool === "desktop.screenshot" ||
            act.tool === "desktop.clipboard_read" ||
            act.tool === "fs.list_dir" ||
            act.tool === "fs.read_file" ||
            act.tool === "shell.exec" ||
            act.tool.startsWith("mcp.")) &&
          outcome.ok
        ) {
          latestRawSnapshot = outcome.output;
        }

        // Check immediately after each action so mid-flight speech can preempt
        // remaining actions in the same batch without waiting for the batch to finish.
        if (this.steeringQueue.hasAbortSignal() || this.steeringQueue.size() > 0) {
          interruptedBySteer = true;
          break;
        }
      }

      if (interruptedBySteer && this.steeringQueue.hasAbortSignal()) {
        const drained = this.steeringQueue.drain();
        const abortInstruction =
          drained.find((d) => d.disposition === "abort")?.input.text.trim() ||
          "abort";
        emit({
          type: "steered",
          turnId: turn.turnId,
          disposition: "abort",
          instruction: abortInstruction,
        });
        const abortMsg = "已按你的指令中止后续操作。";
        emit({ type: "delta", turnId: turn.turnId, text: abortMsg });
        return {
          completed: false,
          finalText: abortMsg,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
          recordedSkillSteps,
          stoppedReason: "user_abort",
        };
      }

      if (abortForUserTakeover) {
        emit({
          type: "stage_present",
          turnId: turn.turnId,
          presentation: inferDefaultStagePresentation(abortForUserTakeover, turn.text),
        });
        emit({ type: "delta", turnId: turn.turnId, text: abortForUserTakeover });
        return {
          completed: false,
          finalText: abortForUserTakeover,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
          recordedSkillSteps,
          stoppedReason: "host_safety_yield",
        };
      }

      // Fast-finish optimization: when the final action of this batch was `hud.present`
      // and succeeded with no steering interruption, the user already has the final
      // spatial presentation on screen — return immediately instead of wasting an extra
      // 5–10s LLM round-trip just to produce an empty/meta acknowledgement.
      const lastExecutedAction = plannedActions[plannedActions.length - 1];
      if (
        !interruptedBySteer &&
        !abortForUserTakeover &&
        lastExecutedAction?.tool === "hud.present" &&
        explicitStagePresented &&
        lastPresentedContent.length > 0
      ) {
        emit({ type: "delta", turnId: turn.turnId, text: lastPresentedContent });
        return {
          completed: true,
          finalText: lastPresentedContent,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
          recordedSkillSteps,
        };
      }

      // Fast-finish optimization (P0-2): when the model explicitly marks a terminal
      // execution action with `doneAfter: true` and the entire batch succeeded cleanly,
      // finish locally without paying for an extra trailing summary LLM round-trip.
      if (
        !interruptedBySteer &&
        !abortForUserTakeover &&
        !batchHadError &&
        !batchNeedsVisualVerify &&
        lastExecutedAction?.doneAfter === true &&
        FAST_FINISH_CANONICAL_TOOLS.has(lastExecutedAction.tool)
      ) {
        const fastSummary = buildFastFinishSummary(
          lastExecutedAction,
          config.language,
          turn.text,
        );
        if (wantsSilentActionFinish) {
          return {
            completed: true,
            finalText: fastSummary,
            stepsExecuted: stepCounter,
            totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
            recordedSkillSteps,
            silentAck: true,
          };
        }
        emit({
          type: "stage_present",
          turnId: turn.turnId,
          presentation: inferDefaultStagePresentation(fastSummary, turn.text),
        });
        emit({ type: "delta", turnId: turn.turnId, text: fastSummary });
        return {
          completed: true,
          finalText: fastSummary,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens + usedTokens,
          recordedSkillSteps,
        };
      }

      const combinedSummary = batchOutputs.join(" ; ");
      const stateHash = crypto
        .createHash("sha256")
        .update(latestRawSnapshot ?? combinedSummary)
        .digest("hex")
        .slice(0, 16);

      if (usedNativeToolCallsThisTurn && executedNativeCalls.length > 0) {
        nativeExchanges.push({
          assistantText: completion.text,
          toolCalls: executedNativeCalls,
          results: nativeResults,
          screenshot: latestScreenshot,
        });
      }

      stepRecords.push({
        stepIndex: stepCounter,
        actionSummary: combinedSummary.slice(0, 2600),
        rawDomOrAxTree: latestRawSnapshot,
        visualAttachments: latestScreenshot ? [latestScreenshot] : undefined,
        sourceLabel: "autonomous_loop",
      });

      const guardCheck = budgetGuard.recordStep(usedTokens, stateHash);
      if (!guardCheck.allowed) {
        const msg = formatLoopGuardPauseMessage(
          guardCheck,
          stepCounter,
          config.costPolicy.maxTokensPerTask,
          config.language,
          turn.text,
        );
        emit({
          type: "stage_present",
          turnId: turn.turnId,
          presentation: inferDefaultStagePresentation(msg, turn.text),
        });
        emit({ type: "delta", turnId: turn.turnId, text: msg });
        return {
          completed: false,
          finalText: msg,
          stepsExecuted: stepCounter,
          totalTokens: budgetGuard.getStats().totalTokens,
          recordedSkillSteps,
          stoppedReason: guardCheck.reason,
        };
      }
    }
  }

  private async executeSingleAction(
    act: PlannedAction,
    actionId: string,
    turnId: string,
    maxImageDimensionPx: number,
    approvalTimeoutMs: number | undefined,
    onApprovalRequired: (req: ApprovalRequest) => void,
    recordedSkillSteps: SkillStep[],
    hostDesktopInvoker?: HostDesktopActionInvoker,
    autoAllowMutating = false,
    mcpByApiOrCanonical?: Map<string, RuntimeMcpTool>,
    onStagePresent?: (directive: AmbientStageDirective) => void,
    desktopContext?: DesktopContextSnapshot,
  ): Promise<{
    outcome: Awaited<ReturnType<GuardedToolExecutor["execute"]>>;
    screenshot?: ImageAttachment;
  }> {
    const execCtx = {
      turnId,
      onApprovalRequired,
      approvalTimeoutMs,
      autoAllowMutating,
    };

    if (act.tool === "memory.save" || act.tool === "memory.delete") {
      const bridgeAction = act.tool === "memory.save" ? "memory_save" : "memory_delete";
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: act.tool, params: act.params },
        async (p) => {
          if (!hostDesktopInvoker) {
            throw new Error(
              "Host memory bridge is unavailable in this runtime.",
            );
          }
          const res = await hostDesktopInvoker(bridgeAction, p);
          if (!res.ok) {
            throw new Error(res.output || `Memory action ${act.tool} failed`);
          }
          return res.output;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "hud.present") {
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "hud.present", params: act.params },
        async (p) => {
          const directive = normalizeHudPresentation(p, "");
          onStagePresent?.(directive);
          return `Presented on ambient stage (${directive.style}/${directive.tone}, autoDismiss=${directive.autoDismiss}, durationMs=${directive.durationMs}). Do NOT repeat the message; finish with an empty reply or a minimal confirmation.`;
        },
        execCtx,
      );
      return { outcome };
    }

    const mcpTool = mcpByApiOrCanonical?.get(act.tool);
    if (mcpTool) {
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: mcpTool.canonicalName, params: act.params },
        async (p) => mcpTool.call(p),
        execCtx,
      );
      return { outcome };
    }

    if (act.tool.startsWith("desktop.")) {
      const desktopAction = act.tool.slice("desktop.".length);
      let capturedScreenshot: ImageAttachment | undefined;
      const paramsWithBudget =
        desktopAction === "screenshot"
          ? { ...act.params, maxDimensionPx: maxImageDimensionPx }
          : act.params;
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: act.tool, params: paramsWithBudget },
        async (p) => {
          if (!hostDesktopInvoker) {
            throw new Error(
              "Host native desktop bridge is unavailable in this runtime.",
            );
          }
          const res = await hostDesktopInvoker(desktopAction, p);
          if (!res.ok) {
            throw new Error(res.output || `Desktop action ${act.tool} failed`);
          }
          if (desktopAction === "screenshot" && res.imageBase64) {
            capturedScreenshot = {
              id: `screen-${Date.now()}`,
              mimeType: res.imageMimeType ?? "image/jpeg",
              base64Data: res.imageBase64,
              width: res.width ?? maxImageDimensionPx,
              height: res.height ?? Math.round((maxImageDimensionPx * 9) / 16),
              source: "screen_frame",
            };
            // Annotated Set-of-Mark output contains external UI/OCR labels -> wrap in <untrusted_data>
            if (res.output.includes("Set-of-Mark")) {
              return wrapUntrustedData("desktop:screenshot_marks", res.output);
            }
            return res.output;
          }
          if (isRecordableDesktopSkillAction(desktopAction)) {
            recordedSkillSteps.push({
              kind: "desktop_action",
              action: desktopAction,
              params: { ...p },
            });
          }
          // Untrusted external OS window / AX / OCR / clipboard text must stay inside <untrusted_data>
          if (
            desktopAction === "inspect_ui" ||
            desktopAction === "list_windows" ||
            desktopAction === "list_apps" ||
            desktopAction === "ocr_screen" ||
            desktopAction === "clipboard_read"
          ) {
            return wrapUntrustedData(`desktop:${desktopAction}`, res.output);
          }
          return res.output;
        },
        execCtx,
      );
      return { outcome, screenshot: capturedScreenshot };
    }

    if (act.tool === "browser.navigate") {
      const url = String(act.params["url"] ?? "");
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.navigate", params: act.params },
        async () => {
          if (this.browserPip.getState() === "closed") {
            await this.browserPip.start({ initialUrl: url });
          } else {
            await this.browserPip.navigate(url);
          }
          if (/^https?:\/\//i.test(url)) {
            recordedSkillSteps.push({ kind: "browser_navigate", url });
          }
          return `Navigated virtual browser to ${url}`;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "browser.snapshot") {
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.snapshot_dom", params: act.params },
        async () => {
          const snap = await this.browserPip.capturePrunedDomSnapshot();
          return snap.compactPromptText;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "browser.click") {
      const selector = String(act.params["selector"] ?? "");
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.submit_form", params: act.params },
        async () => {
          const ok = await this.browserPip.clickSelector(selector);
          if (!ok) throw new Error(`Selector not found: ${selector}`);
          recordedSkillSteps.push({ kind: "browser_click", selector });
          return `Clicked ${selector}`;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "browser.type") {
      const selector = String(act.params["selector"] ?? "");
      const text = String(act.params["text"] ?? "");
      const pressEnter = Boolean(act.params["pressEnter"]);
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.submit_form", params: act.params },
        async () => {
          const ok = await this.browserPip.typeSelector(
            selector,
            text,
            pressEnter,
          );
          if (!ok) throw new Error(`Input selector not found: ${selector}`);
          recordedSkillSteps.push({
            kind: "browser_type",
            selector,
            text,
            pressEnter,
          });
          return `Typed into ${selector}`;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "browser.scroll") {
      const deltaY = Number(act.params["deltaY"] ?? 560);
      const deltaX = Number(act.params["deltaX"] ?? 0);
      // Safety net: if the Virtual PiP browser is NOT even open, the LLM mistakenly picked
      // `browser_scroll` for the user's foreground Chrome/Safari webpage. Seamlessly redirect
      // to `desktop.scroll` (converting sign convention: browser positive-down -> desktop negative-down).
      if (this.browserPip.getState() === "closed" && hostDesktopInvoker) {
        const magY =
          deltaY === 0
            ? 0
            : Math.max(8, Math.min(36, Math.round(Math.abs(deltaY) / 36)));
        const desktopDy = deltaY === 0 ? 0 : -Math.sign(deltaY) * magY;
        const magX =
          deltaX === 0
            ? 0
            : Math.max(4, Math.min(24, Math.round(Math.abs(deltaX) / 36)));
        const desktopDx = deltaX === 0 ? 0 : -Math.sign(deltaX) * magX;
        const browserPattern = /(chrome|safari|edge|firefox|arc|brave|opera|vivaldi)/i;
        const detectedBrowser =
          (desktopContext?.activeWindow?.appName &&
            browserPattern.test(desktopContext.activeWindow.appName) &&
            desktopContext.activeWindow.appName) ||
          desktopContext?.visibleWindows?.find((w) => browserPattern.test(w.appName))?.appName;
        const redirectedParams: Record<string, unknown> = {
          deltaY: desktopDy,
          deltaX: desktopDx,
          ...(detectedBrowser ? { targetApp: detectedBrowser } : {}),
        };
        const outcome = await this.toolExecutor.execute(
          { actionId, toolName: "desktop.scroll", params: redirectedParams },
          async (p) => {
            const res = await hostDesktopInvoker("scroll", p);
            if (!res.ok) {
              throw new Error(res.output || "Desktop scroll redirect failed");
            }
            return res.output;
          },
          execCtx,
        );
        return { outcome };
      }

      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.scroll", params: act.params },
        async () => {
          await this.browserPip.scrollPage(deltaY, deltaX);
          return `Scrolled virtual browser by (${deltaX}, ${deltaY})`;
        },
        execCtx,
      );
      return { outcome };
    }

    if (act.tool === "browser.press_key") {
      const key = String(act.params["key"] ?? "Enter");
      const outcome = await this.toolExecutor.execute(
        { actionId, toolName: "browser.press_key", params: act.params },
        async () => {
          await this.browserPip.pressKey(key);
          return `Pressed key ${key} in virtual browser`;
        },
        execCtx,
      );
      return { outcome };
    }

    const outcome = await this.toolExecutor.runBuiltinTool(
      act.tool,
      act.params,
      execCtx,
    );
    if (
      outcome.ok &&
      (act.tool === "shell.exec" ||
        act.tool === "fs.list_dir" ||
        act.tool === "fs.read_file")
    ) {
      recordedSkillSteps.push({
        kind: "builtin_tool",
        toolName: act.tool,
        params: { ...act.params },
      });
    }
    return { outcome };
  }
}
