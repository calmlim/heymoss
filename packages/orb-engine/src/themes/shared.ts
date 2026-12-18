import type { OrbSignalFrame, OrbState } from "@heymoss/shared";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export const rgb = (r: number, g: number, b: number): Rgb => ({ r, g, b });

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

export function finiteOr(v: number | undefined, fallback: number): number {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}

export function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: lerp(a.r, b.r, t),
    g: lerp(a.g, b.g, t),
    b: lerp(a.b, b.b, t),
  };
}

export function rgba(c: Rgb, alpha: number): string {
  const a = clamp(alpha, 0, 1);
  return `rgba(${Math.round(clamp(c.r, 0, 255))}, ${Math.round(clamp(c.g, 0, 255))}, ${Math.round(clamp(c.b, 0, 255))}, ${a.toFixed(3)})`;
}

export function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

export function mountCanvas2D(container: HTMLElement): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D | null;
} {
  const canvas = document.createElement("canvas");
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.display = "block";
  container.innerHTML = "";
  container.appendChild(canvas);
  return { canvas, ctx: canvas.getContext("2d") };
}

export function resizeCanvas2D(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  dpr: number,
): void {
  if (!canvas) return;
  const safeDpr = clamp(dpr, 1, 4);
  canvas.width = Math.max(1, Math.round(Math.max(1, width) * safeDpr));
  canvas.height = Math.max(1, Math.round(Math.max(1, height) * safeDpr));
}

export function isEffectiveSleep(signal: OrbSignalFrame): boolean {
  return (
    signal.state === "privacy_locked" ||
    (signal.state === "idle" && Boolean(signal.idleAsleep))
  );
}

export function readSignalMotion(signal: OrbSignalFrame): {
  pointerX: number;
  pointerY: number;
  dragX: number;
  dragY: number;
  amp: number;
  b0: number;
  b1: number;
  b2: number;
} {
  const eyeOn = signal.eyeTrackingEnabled ?? true;
  const audioOn = signal.audioResonanceEnabled ?? true;
  const pointerX = eyeOn ? clamp(finiteOr(signal.pointerOffset?.[0], 0), -1, 1) : 0;
  const pointerY = eyeOn ? clamp(finiteOr(signal.pointerOffset?.[1], 0), -1, 1) : 0;
  const dragX = clamp(finiteOr(signal.dragOffset?.[0], 0), -1, 1);
  const dragY = clamp(finiteOr(signal.dragOffset?.[1], 0), -1, 1);
  const amp = audioOn ? clamp(finiteOr(signal.audioAmplitude, 0), 0, 1) : 0;
  const b0 = audioOn ? clamp(finiteOr(signal.bands?.[0], amp), 0, 1) : 0;
  const b1 = audioOn ? clamp(finiteOr(signal.bands?.[1], amp * 0.8), 0, 1) : 0;
  const b2 = audioOn ? clamp(finiteOr(signal.bands?.[2], amp * 0.65), 0, 1) : 0;
  return { pointerX, pointerY, dragX, dragY, amp, b0, b1, b2 };
}

export const STANDARD_STATE_ACCENTS: Record<OrbState, Rgb> = {
  idle: rgb(56, 189, 248),
  listening: rgb(45, 212, 191),
  thinking: rgb(167, 139, 250),
  acting: rgb(34, 211, 238),
  waiting_approval: rgb(245, 158, 11),
  privacy_locked: rgb(100, 116, 139),
};

export function drawOrbitProgressArc(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  progress: number,
  color: Rgb,
  lineWidth: number,
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.005) return;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
  ctx.strokeStyle = rgba(color, 0.92);
  ctx.lineWidth = Math.max(1.5, lineWidth);
  ctx.lineCap = "round";
  ctx.shadowColor = rgba(color, 0.85);
  ctx.shadowBlur = Math.max(4, lineWidth * 3.5);
  ctx.stroke();
  ctx.restore();
}
