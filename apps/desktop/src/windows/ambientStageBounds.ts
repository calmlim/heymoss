export interface AmbientStageMeasureInput {
  anchorWidth: number;
  anchorHeight: number;
  anchorScrollWidth: number;
  anchorScrollHeight: number;
  innerScrollHeight?: number;
  innerClientHeight?: number;
  isClickThroughMode: boolean;
  pendingApproval: boolean;
  visualStyle: "pill" | "canvas_text" | "editorial" | "toast";
  maxWidthPx?: number;
  screenAvailHeight?: number;
}

export interface AmbientStageTargetBounds {
  desiredW: number;
  desiredH: number;
  maxStageH: number;
}

/**
 * Computes the native Tauri window bounds needed to display the full ambient stage
 * content without clipping or `vh` shrink-feedback deadlocks.
 *
 * Crucially adds any hidden overflow inside an inner scrollable sheet/canvas
 * (`innerScrollHeight - innerClientHeight`) so even if the native window started
 * compact (e.g. a 76px pill or 180px initial stream), a single measurement jumps
 * directly to the true natural height up to the screen-safe ceiling.
 */
export function computeAmbientStageTargetBounds(
  input: AmbientStageMeasureInput,
): AmbientStageTargetBounds | null {
  const naturalW = Math.max(input.anchorWidth, input.anchorScrollWidth);
  const baseH = Math.max(input.anchorHeight, input.anchorScrollHeight);
  if (naturalW <= 4 || baseH <= 4) {
    return null;
  }

  const extraScrollH =
    input.innerScrollHeight !== undefined && input.innerClientHeight !== undefined
      ? Math.max(0, input.innerScrollHeight - input.innerClientHeight)
      : 0;
  const naturalH = baseH + extraScrollH;

  const padW = input.isClickThroughMode ? 28 : 32;
  const padH = input.isClickThroughMode ? 24 : 32;

  const preferredMinW = input.pendingApproval
    ? 640
    : input.visualStyle === "editorial"
      ? Math.min(920, input.maxWidthPx ?? 640)
      : input.visualStyle === "canvas_text"
        ? Math.min(920, input.maxWidthPx ?? 560)
        : 260;

  const availH =
    input.screenAvailHeight && input.screenAvailHeight > 0
      ? input.screenAvailHeight
      : 900;
  const maxStageH = Math.max(
    480,
    Math.min(1120, Math.round(availH * 0.84)),
  );

  const minStageH = input.pendingApproval
    ? 280
    : input.visualStyle === "editorial"
      ? 140
      : 62;

  const desiredW = Math.max(
    preferredMinW,
    Math.min(1240, Math.ceil(naturalW) + padW),
  );
  const desiredH = Math.max(
    minStageH,
    Math.min(maxStageH, Math.ceil(naturalH) + padH),
  );

  return { desiredW, desiredH, maxStageH };
}
