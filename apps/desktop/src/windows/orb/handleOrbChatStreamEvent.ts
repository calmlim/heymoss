import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { ChatStreamEvent, HeyMossConfig, OrbState } from "@heymoss/shared";
import {
  launchLocalApp,
  openDesktopWindow,
  saveAppConfig,
} from "../../bridge";
import type { UiMessages } from "../../i18n";
import { playMicStopCue } from "../../voice/soundCues";
import type { StreamingSpeechPlayer } from "../../voice/voiceEngine";
import { shouldAutoSpeakReply, splitThinkingAndAnswer } from "./orbHelpers";
import { planTier0SideEffects } from "./orbStateMachine";

export interface OrbChatStreamDeps {
  configRef: MutableRefObject<HeyMossConfig>;
  msgRef: MutableRefObject<UiMessages>;
  ttsRef: MutableRefObject<StreamingSpeechPlayer | null>;
  activeTurnIdRef: MutableRefObject<string | null>;
  rawAnswerStreamRef: MutableRefObject<string>;
  spokenAnswerLenRef: MutableRefObject<number>;
  lastToolOutcomeRef: MutableRefObject<string>;
  lastTurnChannelRef: MutableRefObject<"voice" | "text">;
  lastSpokenPromptRef: MutableRefObject<string>;
  oneShotSpeakThisTurnRef: MutableRefObject<boolean>;
  isTaskBusyRef: MutableRefObject<boolean>;
  liveVoiceSessionRef: MutableRefObject<boolean>;
  silentAckPulseUntilRef: MutableRefObject<number>;
  wakeCompanion: () => void;
  endLiveVoiceSession: (noticeText?: string) => void;
  scheduleLiveVoiceResume: (delayMs?: number, quietStart?: boolean) => void;
  setOrbState: Dispatch<SetStateAction<OrbState>>;
  setProcessLine: Dispatch<SetStateAction<string>>;
  setTraceLines: Dispatch<SetStateAction<string[]>>;
  setTraceExpanded: Dispatch<SetStateAction<boolean>>;
}

/**
 * Handles all incoming SSE ChatStreamEvent frames for the floating companion orb:
 * updates orb phase, process capsule, trace lines, TTS streaming, and Tier-0 side effects.
 */
export function handleOrbChatStreamEvent(
  evt: ChatStreamEvent,
  deps: OrbChatStreamDeps,
): void {
  deps.wakeCompanion();
  const cfg = deps.configRef.current;
  const shouldSpeak =
    deps.oneShotSpeakThisTurnRef.current ||
    shouldAutoSpeakReply(cfg, deps.lastTurnChannelRef.current);

  if (evt.type === "tier0_hit") {
    deps.activeTurnIdRef.current = evt.turnId;
    deps.rawAnswerStreamRef.current = "";
    deps.spokenAnswerLenRef.current = 0;
    deps.lastToolOutcomeRef.current = "";
    deps.oneShotSpeakThisTurnRef.current = false;
    deps.setProcessLine("");
    deps.setTraceLines([`⚡ ${evt.actionLabel} (${evt.latencyMs}ms)`]);
    deps.setTraceExpanded(false);

    const plan = planTier0SideEffects(
      evt.ruleId,
      evt.actionLabel,
      evt.appName,
      cfg,
    );
    if (plan.stopTts) {
      deps.ttsRef.current?.stop();
    }
    if (plan.oneShotSpeak) {
      deps.oneShotSpeakThisTurnRef.current = true;
    }
    if (plan.updatedConfig) {
      deps.configRef.current = plan.updatedConfig;
      void saveAppConfig(plan.updatedConfig);
    }
    if (plan.launchAppName) {
      void launchLocalApp(plan.launchAppName);
    }
    if (plan.endVoiceSession) {
      deps.endLiveVoiceSession();
    }
    return;
  }

  if (evt.type === "stage_stream_reset") {
    deps.rawAnswerStreamRef.current = "";
    deps.spokenAnswerLenRef.current = 0;
    deps.ttsRef.current?.stop();
    return;
  }

  if (evt.type === "approval_required") {
    deps.setOrbState("waiting_approval");
    return;
  }

  if (evt.type === "stage_narration") {
    if (
      evt.text.includes("正在整理结果") ||
      evt.text.includes("Synthesizing")
    ) {
      deps.setOrbState("thinking");
    }
    const keepVoiceTranscriptOnly =
      deps.lastTurnChannelRef.current === "voice" &&
      Boolean(deps.lastSpokenPromptRef.current);
    if (!keepVoiceTranscriptOnly) {
      deps.setProcessLine(evt.text);
    }
    deps.setTraceLines((prev) => [...prev.slice(-14), `⋯ ${evt.text}`]);
    return;
  }

  if (evt.type === "stage_present") {
    deps.setProcessLine("");
    return;
  }

  if (evt.type === "tool_call") {
    deps.setOrbState("acting");
    deps.rawAnswerStreamRef.current = "";
    deps.spokenAnswerLenRef.current = 0;
    deps.ttsRef.current?.stop();
    const paramPreview = Object.entries(evt.rawMechanicalParams)
      .slice(0, 2)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    const entry = `⚡ ${evt.toolName}${paramPreview ? ` (${paramPreview})` : ""}`;
    const keepVoiceTranscriptOnly =
      deps.lastTurnChannelRef.current === "voice" &&
      Boolean(deps.lastSpokenPromptRef.current);
    if (!keepVoiceTranscriptOnly) {
      deps.setProcessLine(entry);
    }
    deps.setTraceLines((prev) => [...prev.slice(-14), entry]);
    if (evt.toolName.startsWith("browser.")) {
      void openDesktopWindow("pip-stage");
    }
    return;
  }

  if (evt.type === "steered") {
    const curT = deps.msgRef.current.orb;
    if (evt.disposition === "abort") {
      deps.setProcessLine(curT.abortedLabel);
      deps.setTraceLines((prev) => [...prev.slice(-14), `⏹ ${evt.instruction}`]);
    } else {
      deps.setProcessLine(curT.steeredLabel(evt.instruction.slice(0, 48)));
      deps.setTraceLines((prev) => [...prev.slice(-14), `↪ ${evt.instruction}`]);
    }
    return;
  }

  if (evt.type === "tool_result") {
    const prefix = evt.ok ? "✓" : "✕";
    const oneLine = evt.summary.replace(/\s+/g, " ").trim().slice(0, 96);
    deps.lastToolOutcomeRef.current = `${prefix} ${evt.toolName}: ${evt.summary.slice(0, 220)}`;
    const keepVoiceTranscriptOnly =
      deps.lastTurnChannelRef.current === "voice" &&
      Boolean(deps.lastSpokenPromptRef.current);
    if (!keepVoiceTranscriptOnly) {
      deps.setProcessLine(`${prefix} ${evt.toolName} · ${oneLine}`);
    }
    deps.setTraceLines((prev) => [
      ...prev.slice(-14),
      `${prefix} ${evt.toolName}: ${evt.summary.slice(0, 200)}`,
    ]);
    return;
  }

  if (evt.type === "route") {
    deps.activeTurnIdRef.current = evt.turnId;
    deps.rawAnswerStreamRef.current = "";
    deps.spokenAnswerLenRef.current = 0;
    deps.lastToolOutcomeRef.current = "";
    deps.oneShotSpeakThisTurnRef.current = Boolean(evt.forceSpeak);
    deps.ttsRef.current?.stop();
    deps.setTraceExpanded(false);
    const spoken =
      deps.lastTurnChannelRef.current === "voice"
        ? deps.lastSpokenPromptRef.current
        : "";
    if (spoken) {
      deps.setTraceLines([`🎤 ${spoken}`, `→ ${evt.modelUsed} (${evt.target})`]);
      deps.setProcessLine(`🎤 ${spoken}`);
    } else {
      deps.setTraceLines([`→ ${evt.modelUsed} (${evt.target})`]);
      deps.setProcessLine(deps.msgRef.current.orb.thinkingLabel);
    }
    if (evt.target === "virtual_browser") {
      void openDesktopWindow("pip-stage");
    }
    return;
  }

  if (evt.type === "delta") {
    if (
      deps.activeTurnIdRef.current &&
      evt.turnId &&
      evt.turnId !== deps.activeTurnIdRef.current
    ) {
      deps.activeTurnIdRef.current = evt.turnId;
      deps.rawAnswerStreamRef.current = evt.text;
      deps.spokenAnswerLenRef.current = 0;
      deps.lastToolOutcomeRef.current = "";
    } else {
      if (!deps.activeTurnIdRef.current && evt.turnId) {
        deps.activeTurnIdRef.current = evt.turnId;
      }
      deps.rawAnswerStreamRef.current += evt.text;
    }

    const { thinking, answer } = splitThinkingAndAnswer(
      deps.rawAnswerStreamRef.current,
    );
    if (thinking) {
      deps.setTraceLines((prev) => {
        const withoutOldThink = prev.filter((l) => !l.startsWith("💭 "));
        return [...withoutOldThink.slice(-12), `💭 ${thinking.slice(0, 600)}`];
      });
    }

    if (answer.length > 0) {
      deps.setProcessLine("");
      if (shouldSpeak && answer.length > deps.spokenAnswerLenRef.current) {
        const freshSpeech = answer.slice(deps.spokenAnswerLenRef.current);
        deps.spokenAnswerLenRef.current = answer.length;
        deps.ttsRef.current?.pushDelta(freshSpeech, cfg.voiceEngine);
      }
    }
    return;
  }

  if (evt.type === "done") {
    deps.isTaskBusyRef.current = false;
    deps.setProcessLine("");
    const wasOneShot = deps.oneShotSpeakThisTurnRef.current;
    deps.oneShotSpeakThisTurnRef.current = false;
    if (evt.silentAck) {
      deps.silentAckPulseUntilRef.current = performance.now() + 650;
      playMicStopCue(cfg.outputMode === "silent_hud");
      deps.setOrbState("idle");
      if (deps.liveVoiceSessionRef.current && !deps.ttsRef.current?.isSpeaking()) {
        deps.scheduleLiveVoiceResume(420);
      }
      return;
    }
    const speakDone =
      wasOneShot || shouldAutoSpeakReply(cfg, deps.lastTurnChannelRef.current);
    const finalClean = splitThinkingAndAnswer(
      deps.rawAnswerStreamRef.current,
    ).answer;
    if (!finalClean && deps.lastToolOutcomeRef.current && speakDone) {
      deps.ttsRef.current?.pushDelta(
        deps.lastToolOutcomeRef.current,
        cfg.voiceEngine,
      );
    }
    if (speakDone) {
      deps.ttsRef.current?.flush(cfg.voiceEngine);
    }
    if (deps.liveVoiceSessionRef.current && !deps.ttsRef.current?.isSpeaking()) {
      deps.scheduleLiveVoiceResume(420);
    }
    return;
  }

  if (evt.type === "error") {
    deps.isTaskBusyRef.current = false;
    deps.oneShotSpeakThisTurnRef.current = false;
    deps.setOrbState("idle");
    deps.setProcessLine("");
  }
}
