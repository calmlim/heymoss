import type {
  HeyMossConfig,
  OrbState,
  QuickDockPlacement,
} from "@heymoss/shared";
import type { OrbOverlayKind } from "../../bridge";
import type { CompactSystemNotice } from "./orbHelpers";

export interface OrbCanvasMetrics {
  orbSizePx: number;
  canvasSize: number;
  pillPullPx: number;
  idlePillWidthPx: number;
}

export function computeOrbCanvasMetrics(
  rawOrbSizePx: number | undefined,
  quickDockPlacement: QuickDockPlacement,
  popoverPlacement: "above" | "below",
): OrbCanvasMetrics {
  const orbSizePx = Math.max(28, Math.min(180, rawOrbSizePx || 76));
  const canvasSize = Math.round(Math.max(64, Math.min(368, orbSizePx * 2.05)));
  const sameSideQuickDock =
    (popoverPlacement === "above" && quickDockPlacement === "top") ||
    (popoverPlacement === "below" && quickDockPlacement === "bottom");
  const pillPullPx = sameSideQuickDock
    ? 0
    : Math.round(
        Math.max(
          10,
          (canvasSize - orbSizePx) * (popoverPlacement === "above" ? 0.42 : 0.34),
        ),
      );
  const idlePillWidthPx = Math.round(
    Math.max(60, Math.min(84, orbSizePx * 0.96)),
  );
  return { orbSizePx, canvasSize, pillPullPx, idlePillWidthPx };
}

export interface OrbOverlayViewState {
  showListeningCapsule: boolean;
  overlayKind: OrbOverlayKind;
  hasExpandedOverlay: boolean;
  showingVoiceOrTickerPill: boolean;
  showStateChip: boolean;
}

export function resolveOrbOverlayState(input: {
  orbState: OrbState;
  orbSizePx: number;
  ambientQuietArmed: boolean;
  liveSpeechText: string;
  systemNotice: CompactSystemNotice | null;
  processLine: string;
  traceExpanded: boolean;
  hasContextMenu: boolean;
  idleAsleep: boolean;
}): OrbOverlayViewState {
  const isListening = input.orbState === "listening";
  const hasLiveSpeech = Boolean(input.liveSpeechText.trim());
  const showListeningCapsule =
    isListening && (!input.ambientQuietArmed || hasLiveSpeech);
  const hasActionableNotice = Boolean(
    input.systemNotice && !input.systemNotice.transient,
  );
  const hasTransientNotice = Boolean(
    input.systemNotice && input.systemNotice.transient,
  );

  const overlayKind: OrbOverlayKind = input.hasContextMenu
    ? "menu"
    : input.traceExpanded || hasActionableNotice
      ? "hud"
      : showListeningCapsule || input.processLine || hasTransientNotice
        ? "capsule"
        : "none";

  const showingVoiceOrTickerPill =
    !input.systemNotice &&
    !input.traceExpanded &&
    (showListeningCapsule || Boolean(input.processLine));

  const showStateChip =
    input.orbSizePx >= 50 &&
    !showingVoiceOrTickerPill &&
    !input.systemNotice &&
    !input.ambientQuietArmed &&
    (input.orbState !== "idle" || input.idleAsleep);

  return {
    showListeningCapsule,
    overlayKind,
    hasExpandedOverlay: overlayKind !== "none",
    showingVoiceOrTickerPill,
    showStateChip,
  };
}

export function shouldGateAmbientWakeWord(input: {
  config: HeyMossConfig;
  userPausedAutoListen: boolean;
  isTaskBusy: boolean;
  wasSteering?: boolean;
  nowMs: number;
  wakeWordActiveUntilMs: number;
}): boolean {
  if (input.config.voiceEngine.startupMode !== "auto_listen") return false;
  if (input.userPausedAutoListen) return false;
  if (!input.config.voiceEngine.requireWakeWord) return false;
  if (input.isTaskBusy || input.wasSteering) return false;
  return input.nowMs > input.wakeWordActiveUntilMs;
}

export interface Tier0SideEffectPlan {
  updatedConfig?: HeyMossConfig;
  stopTts?: boolean;
  oneShotSpeak?: boolean;
  launchAppName?: string;
  endVoiceSession?: boolean;
}

export function planTier0SideEffects(
  ruleId: string,
  actionLabel: string,
  appName: string | undefined,
  cfg: HeyMossConfig,
): Tier0SideEffectPlan {
  switch (ruleId) {
    case "tier0.output.silent":
      return {
        stopTts: true,
        updatedConfig: { ...cfg, outputMode: "silent_hud" },
      };
    case "tier0.output.voice_first":
      return {
        oneShotSpeak: true,
        updatedConfig: { ...cfg, outputMode: "voice_first" },
      };
    case "tier0.output.smart_follow":
      return { updatedConfig: { ...cfg, outputMode: "smart_follow" } };
    case "tier0.verbosity.action_silent":
      return { updatedConfig: { ...cfg, replyVerbosity: "action_silent" } };
    case "tier0.verbosity.concise":
      return { updatedConfig: { ...cfg, replyVerbosity: "concise" } };
    case "tier0.verbosity.detailed":
      return { updatedConfig: { ...cfg, replyVerbosity: "detailed" } };
    case "tier0.exec.virtual":
      return { updatedConfig: { ...cfg, executionMode: "virtual_stage" } };
    case "tier0.exec.host":
      return { updatedConfig: { ...cfg, executionMode: "host_native" } };
    case "tier0.exec.auto":
      return { updatedConfig: { ...cfg, executionMode: "auto" } };
    case "tier0.app.open": {
      const target = (
        appName || actionLabel.replace(/^(?:open_app:|启动本地应用\s*)/, "")
      ).trim();
      return target ? { launchAppName: target } : {};
    }
    case "tier0.voice.end_session":
      return { endVoiceSession: true };
    default:
      return {};
  }
}
