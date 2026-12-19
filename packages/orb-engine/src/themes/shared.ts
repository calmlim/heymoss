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

/**
 * Renders a soft additive luminous glow spot without creating any circular
 * hard border — ideal for internal spirit hearts, eye halos, and starlight.
 */
export function drawSoftGlowSpot(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  color: Rgb,
  alpha: number,
  additive = true,
): void {
  const r = Math.max(1, radius);
  const a = clamp(alpha, 0, 1);
  if (a <= 0.005) return;
  ctx.save();
  if (additive) ctx.globalCompositeOperation = "lighter";
  const g = ctx.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, rgba(color, a));
  g.addColorStop(0.42, rgba(color, a * 0.42));
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface FresnelWispStyle {
  /** Subtle dark translucent volume base so the spirit reads on light desktops. */
  darkBase: Rgb;
  darkAlpha?: number;
  /** Translucent interior gradient or solid color. */
  innerFill: string | CanvasGradient;
  /** Inner Fresnel glow tint (broad soft luminous halo bleeding inward). */
  fresnelColor: Rgb;
  /** Crisp luminous outer edge tint. */
  rimColor: Rgb;
  /** Reference size (usually min(w, h)) for proportional glow widths. */
  dim: number;
  /** Intensity multiplier (0..1), fades gently while asleep. */
  alive: number;
  /** Scale factor for glow thickness (smaller parts use ~0.65). */
  glowScale?: number;
}

/**
 * Renders a 3D translucent ghost-wisp form with true inner Fresnel rim lighting:
 * hollow glassy interior + clipped multi-pass additive inward bloom + delicate
 * soft outer rim glow (eliminates flat solid stickers and harsh thick outlines).
 */
export function renderFresnelWisp(
  ctx: CanvasRenderingContext2D,
  buildPath: () => void,
  style: FresnelWispStyle,
): void {
  const {
    darkBase,
    darkAlpha = 0.34,
    innerFill,
    fresnelColor,
    rimColor,
    dim,
    alive,
    glowScale = 1,
  } = style;
  const gScale = Math.max(0.35, glowScale);

  // 1. Subtle dark translucent volume underlay for desktop legibility
  buildPath();
  ctx.fillStyle = rgba(darkBase, clamp(darkAlpha, 0, 1));
  ctx.fill();

  // 2. Translucent interior mist fill
  buildPath();
  ctx.fillStyle = innerFill;
  ctx.fill();

  // 3. Clipped multi-pass inward Fresnel luminescence (edges glow softly inward)
  ctx.save();
  buildPath();
  ctx.clip();
  ctx.globalCompositeOperation = "lighter";
  ctx.lineJoin = "round";
  ctx.lineCap = "round";

  // Broad velvety inward mist rim
  buildPath();
  ctx.strokeStyle = rgba(fresnelColor, clamp(0.2 * alive, 0, 1));
  ctx.lineWidth = Math.max(2, dim * 0.082 * gScale);
  ctx.stroke();

  // Mid Fresnel energy band
  buildPath();
  ctx.strokeStyle = rgba(fresnelColor, clamp(0.34 * alive, 0, 1));
  ctx.lineWidth = Math.max(1.2, dim * 0.036 * gScale);
  ctx.stroke();

  // Tight crystal inner highlight
  buildPath();
  ctx.strokeStyle = rgba(rimColor, clamp(0.62 * alive, 0, 1));
  ctx.lineWidth = Math.max(0.7, dim * 0.013 * gScale);
  ctx.stroke();
  ctx.restore();

  // 4. Whisper-delicate outer bloom edge (never a heavy flat cartoon outline)
  ctx.save();
  buildPath();
  ctx.strokeStyle = rgba(rimColor, clamp(0.72 * alive, 0, 1));
  ctx.lineWidth = Math.max(0.65, dim * 0.0085 * gScale);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.shadowColor = rgba(fresnelColor, clamp(0.82 * alive, 0, 1));
  ctx.shadowBlur = Math.max(2, dim * 0.055 * gScale);
  ctx.stroke();
  ctx.restore();
}

/**
 * Strokes the currently constructed path with an ethereal bioluminescent rim
 * glow — keeping frameless spirit silhouettes crisp on both dark & light
 * desktops without any circular orb shell.
 */
export function drawWispRimStroke(
  ctx: CanvasRenderingContext2D,
  rimColor: Rgb,
  lineWidth: number,
  alpha = 0.85,
  glowBlur = 8,
): void {
  ctx.save();
  ctx.strokeStyle = rgba(rimColor, alpha);
  ctx.lineWidth = Math.max(0.8, lineWidth);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.shadowColor = rgba(rimColor, clamp(alpha * 0.95, 0, 1));
  ctx.shadowBlur = Math.max(1, glowBlur);
  ctx.stroke();
  ctx.restore();
}

/**
 * Minimalist luminous spirit eye with soft outer halo, crisp bright core,
 * smooth blink squint, and gentle curved sleeping-lid fallback.
 */
export function drawSpiritEye(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  rx: number,
  ry: number,
  coreColor: Rgb,
  glowColor: Rgb,
  blinkAmount: number,
  asleep: boolean,
  alpha = 1,
): void {
  const safeRx = Math.max(1, rx);
  const safeRy = Math.max(1, ry);
  const a = clamp(alpha, 0, 1);
  if (asleep || blinkAmount > 0.88) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x - safeRx * 1.05, y + safeRy * 0.08);
    ctx.quadraticCurveTo(x, y + safeRy * 0.55, x + safeRx * 1.05, y + safeRy * 0.08);
    ctx.strokeStyle = rgba(glowColor, 0.78 * a);
    ctx.lineWidth = Math.max(1.1, safeRx * 0.34);
    ctx.lineCap = "round";
    ctx.shadowColor = rgba(glowColor, 0.7 * a);
    ctx.shadowBlur = Math.max(2, safeRx * 1.2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  const openY = Math.max(0.8, safeRy * (1 - clamp(blinkAmount, 0, 0.88)));

  ctx.save();
  // Soft luminous eye halo
  const haloR = Math.max(safeRx, safeRy) * 2.35;
  const halo = ctx.createRadialGradient(x, y, safeRx * 0.15, x, y, haloR);
  halo.addColorStop(0, rgba(glowColor, 0.62 * a));
  halo.addColorStop(0.5, rgba(glowColor, 0.2 * a));
  halo.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(x, y, haloR, 0, Math.PI * 2);
  ctx.fill();

  // Bright core eye oval
  ctx.beginPath();
  ctx.ellipse(x, y, safeRx, openY, 0, 0, Math.PI * 2);
  ctx.fillStyle = rgba(coreColor, 0.96 * a);
  ctx.shadowColor = rgba(glowColor, 0.9 * a);
  ctx.shadowBlur = Math.max(2, safeRx * 1.4);
  ctx.fill();

  // Pure white inner gleam
  ctx.shadowBlur = 0;
  ctx.beginPath();
  ctx.ellipse(
    x - safeRx * 0.18,
    y - openY * 0.2,
    safeRx * 0.38,
    Math.max(0.4, openY * 0.36),
    0,
    0,
    Math.PI * 2,
  );
  ctx.fillStyle = `rgba(255, 255, 255, ${(0.88 * a).toFixed(3)})`;
  ctx.fill();
  ctx.restore();
}

/**
 * Tiny drifting starlight specks around frameless spirits (no circular frame).
 */
export function drawSpiritMotes(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  span: number,
  phase: number,
  color: Rgb,
  count: number,
  alive: number,
): void {
  if (alive <= 0.05) return;
  ctx.save();
  for (let i = 0; i < count; i += 1) {
    const seed = i * 2.39996;
    const drift = (phase * (0.28 + (i % 3) * 0.08) + i * 0.23) % 1;
    const angle = seed + Math.sin(phase * 0.6 + i) * 0.35;
    const dist = span * (0.3 + 0.16 * Math.sin(seed * 1.7 + phase * 0.8));
    const mx = cx + Math.cos(angle) * dist;
    const my = cy + Math.sin(angle) * dist * 0.88 - drift * span * 0.14;
    const twinkle = Math.sin(drift * Math.PI) * (0.45 + 0.55 * Math.sin(phase * 3.1 + i * 1.9) * 0.5 + 0.25);
    const r = Math.max(0.7, span * (0.011 + (i % 3) * 0.004));
    ctx.fillStyle = rgba(color, clamp(twinkle * 0.72 * alive, 0, 1));
    ctx.beginPath();
    ctx.arc(mx, my, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Frameless subtle horizontal shimmer bar below the spirit while `acting`,
 * communicating progress without ever drawing a circular orb outline.
 */
export function drawSpiritActingProgress(
  ctx: CanvasRenderingContext2D,
  cx: number,
  y: number,
  width: number,
  progress: number,
  color: Rgb,
  lineWidth: number,
): void {
  const p = clamp(progress, 0, 1);
  if (p <= 0.005) return;
  const half = width * 0.5;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1.2, lineWidth);
  // Whisper-faint track
  ctx.strokeStyle = rgba(color, 0.2);
  ctx.beginPath();
  ctx.moveTo(cx - half, y);
  ctx.lineTo(cx + half, y);
  ctx.stroke();

  // Luminous progress filament
  ctx.strokeStyle = rgba(color, 0.92);
  ctx.shadowColor = rgba(color, 0.88);
  ctx.shadowBlur = Math.max(4, lineWidth * 3.5);
  ctx.beginPath();
  ctx.moveTo(cx - half, y);
  ctx.lineTo(cx - half + width * p, y);
  ctx.stroke();
  ctx.restore();
}
