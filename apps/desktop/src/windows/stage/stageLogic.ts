import type {
  AmbientHudPosition,
  AmbientHudStyle,
  AmbientHudTone,
  AmbientStageDirective,
} from "@heymoss/shared";
import { isTauriRuntime } from "../../bridge";

export interface PendingStageApproval {
  actionId: string;
  toolName: string;
  rawMechanicalParams: Record<string, string>;
  summary: string;
  hardConfirm: boolean;
}

export const TONE_ACCENT_MAP: Record<AmbientHudTone, string> = {
  neutral: "#e2e8f0",
  aurora: "#38bdf8",
  emerald: "#34d399",
  amber: "#f59e0b",
  rose: "#fb7185",
};

export function stripThinkingTags(raw: string): string {
  return raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/<\/?think(?:ing)?>/gi, "")
    .trim();
}

export type NormalizedStageVisualStyle =
  | "pill"
  | "canvas_text"
  | "editorial"
  | "toast";

export function normalizeVisualStyle(
  style: AmbientHudStyle,
  content?: string,
  _explicitSurfaceOpacity?: number,
): NormalizedStageVisualStyle {
  const txt = (content ?? "").trim();
  const lineCount = txt ? txt.split("\n").length : 0;
  const isRichOrLong =
    lineCount >= 3 ||
    txt.includes("\n") ||
    /^#{1,4}\s/m.test(txt) ||
    /^\s*[-*•\d]+[.)]?\s/m.test(txt) ||
    txt.includes("```") ||
    txt.length > 100;
  if (
    isRichOrLong &&
    (style === "canvas_text" ||
      style === "subtitle" ||
      style === "pill" ||
      style === "toast")
  ) {
    return "editorial";
  }
  if (style === "subtitle") return "canvas_text";
  if (style === "spotlight") return "editorial";
  return style;
}

export function resolvePreviewDemoScene(): string | null {
  if (!import.meta.env.DEV || isTauriRuntime() || typeof window === "undefined") {
    return null;
  }
  return new URLSearchParams(window.location.search).get("demo") ?? "pill";
}

export interface DerivedStageViewState {
  effectivePosition: AmbientHudPosition;
  visualStyle: NormalizedStageVisualStyle;
  effectiveSurfaceOpacity: number;
  isFramelessSurface: boolean;
  effectiveAlwaysOnTop: boolean;
  isClickThroughMode: boolean;
  pauseTimer: boolean;
  progressRatio: number;
  revealChrome: boolean;
}

export function deriveStageViewState(input: {
  presentation: AmbientStageDirective | null;
  pendingApproval: PendingStageApproval | null;
  freezePreviewTimer: boolean;
  isStreaming: boolean;
  isReadingAloud: boolean;
  pinned: boolean;
  manualTopOverride: boolean | null;
  hovered: boolean;
  replyOpen: boolean;
  inputFocused: boolean;
  traceOpen: boolean;
  isErrorStage: boolean;
  followUpText: string;
  remainingMs: number;
}): DerivedStageViewState {
  const { presentation, pendingApproval } = input;
  const effectivePosition: AmbientHudPosition = pendingApproval
    ? "center"
    : (presentation?.backdropDim ?? 0) > 0.01
      ? "full_canvas"
      : (presentation?.position ?? "center");

  const visualStyle = presentation
    ? normalizeVisualStyle(
        presentation.style,
        presentation.content,
        presentation.surfaceOpacity,
      )
    : "editorial";

  const rawSurfaceOpacity =
    presentation?.surfaceOpacity !== undefined
      ? Math.max(0, Math.min(0.94, presentation.surfaceOpacity))
      : visualStyle === "canvas_text"
        ? 0
        : visualStyle === "editorial"
          ? 0.88
          : 0.86;

  const effectiveSurfaceOpacity =
    rawSurfaceOpacity <= 0.02
      ? 0
      : visualStyle === "canvas_text"
        ? rawSurfaceOpacity
        : Math.max(0.84, rawSurfaceOpacity);

  const isFramelessSurface = effectiveSurfaceOpacity <= 0.02;

  const effectiveAlwaysOnTop = pendingApproval
    ? true
    : input.manualTopOverride !== null
      ? input.manualTopOverride
      : input.pinned
        ? true
        : (presentation?.alwaysOnTop ?? true);

  const isClickThroughMode =
    !pendingApproval &&
    (effectivePosition === "full_canvas" ||
      visualStyle === "pill" ||
      visualStyle === "canvas_text" ||
      visualStyle === "toast");

  const pauseTimer =
    input.freezePreviewTimer ||
    input.isStreaming ||
    input.isReadingAloud ||
    input.pinned ||
    input.hovered ||
    input.replyOpen ||
    input.inputFocused ||
    input.traceOpen ||
    input.followUpText.trim().length > 0 ||
    Boolean(pendingApproval) ||
    !presentation ||
    !presentation.autoDismiss ||
    presentation.durationMs <= 0;

  const progressRatio =
    presentation && presentation.autoDismiss && presentation.durationMs > 0
      ? Math.max(0, Math.min(1, input.remainingMs / presentation.durationMs))
      : 0;

  const revealChrome =
    input.hovered ||
    input.replyOpen ||
    input.inputFocused ||
    input.traceOpen ||
    input.isErrorStage;

  return {
    effectivePosition,
    visualStyle,
    effectiveSurfaceOpacity,
    isFramelessSurface,
    effectiveAlwaysOnTop,
    isClickThroughMode,
    pauseTimer,
    progressRatio,
    revealChrome,
  };
}
