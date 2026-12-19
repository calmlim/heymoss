import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawOrbitProgressArc,
  isEffectiveSleep,
  lerp,
  lerpRgb,
  mountCanvas2D,
  readSignalMotion,
  resizeCanvas2D,
  rgb,
  rgba,
  type Rgb,
} from "./shared.js";

interface JadeBiPalette {
  jadeLight: Rgb;
  jadeMid: Rgb;
  jadeDeep: Rgb;
  silkA: Rgb;
  silkB: Rgb;
}

const JADE_BI_PALETTES: Record<OrbState, JadeBiPalette> = {
  idle: {
    jadeLight: rgb(216, 242, 232),
    jadeMid: rgb(146, 198, 178),
    jadeDeep: rgb(74, 122, 108),
    silkA: rgb(232, 66, 42), // Traditional cinnabar vermilion
    silkB: rgb(252, 138, 86),
  },
  listening: {
    jadeLight: rgb(212, 248, 240),
    jadeMid: rgb(124, 208, 192),
    jadeDeep: rgb(56, 124, 114),
    silkA: rgb(244, 78, 52),
    silkB: rgb(255, 168, 96),
  },
  thinking: {
    jadeLight: rgb(224, 238, 248),
    jadeMid: rgb(146, 186, 206),
    jadeDeep: rgb(74, 108, 134),
    silkA: rgb(246, 142, 68),
    silkB: rgb(248, 206, 112),
  },
  acting: {
    jadeLight: rgb(214, 246, 248),
    jadeMid: rgb(118, 198, 208),
    jadeDeep: rgb(52, 118, 134),
    silkA: rgb(240, 74, 48),
    silkB: rgb(104, 224, 242),
  },
  waiting_approval: {
    jadeLight: rgb(246, 238, 214),
    jadeMid: rgb(198, 182, 136),
    jadeDeep: rgb(126, 108, 68),
    silkA: rgb(245, 158, 11),
    silkB: rgb(253, 224, 71),
  },
  privacy_locked: {
    jadeLight: rgb(172, 186, 184),
    jadeMid: rgb(112, 126, 128),
    jadeDeep: rgb(58, 68, 72),
    silkA: rgb(138, 96, 94),
    silkB: rgb(118, 104, 104),
  },
};

/**
 * 16. Jade Bi Seal — Translucent icy-celadon ancient Chinese Jade Bi disc with
 * carved cloud-scroll relief and cursor-reactive jade refraction, framing a
 * flowing vermilion cinnabar silk energy ribbon and radiant ember core.
 */
export class JadeBiSealTheme implements OrbThemePlugin {
  readonly id = "jade-bi-seal";
  readonly name = "Jade Bi Seal";
  readonly chineseName = "丹砂古玉璧";
  readonly description =
    "Translucent icy-celadon Jade Bi disc with cloud-scroll relief and flowing cinnabar silk spirit";
  readonly badge = "Jade";
  readonly category = "eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private flowPhase = 0;
  private pal: JadeBiPalette = {
    jadeLight: { ...JADE_BI_PALETTES.idle.jadeLight },
    jadeMid: { ...JADE_BI_PALETTES.idle.jadeMid },
    jadeDeep: { ...JADE_BI_PALETTES.idle.jadeDeep },
    silkA: { ...JADE_BI_PALETTES.idle.silkA },
    silkB: { ...JADE_BI_PALETTES.idle.silkB },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private thinkBlend = 0;
  private gleamX = 0;
  private gleamY = 0;

  mount(container: HTMLElement, config?: OrbThemeConfig): void {
    this.config = config ?? {};
    const mounted = mountCanvas2D(container);
    this.canvas = mounted.canvas;
    this.ctx = mounted.ctx;
    this.lastTs = 0;
  }

  resize(width: number, height: number, dpr: number): void {
    resizeCanvas2D(this.canvas, width, height, dpr);
  }

  private drawCinnabarSilk(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    phaseOffset: number,
    alive: number,
  ): void {
    const segs = 38;
    const pts: Array<{ x: number; y: number; w: number }> = [];
    for (let i = 0; i <= segs; i += 1) {
      const u = i / segs; // 0..1 along ribbon length
      const t = u * 2 - 1; // -1..1 crossing center aperture smoothly
      const angle = this.flowPhase * 0.55 + phaseOffset;
      const sway =
        Math.sin(u * Math.PI * 2.4 + this.flowPhase * 2.2 + phaseOffset) *
        r *
        (0.2 + this.smoothAmp * 0.16);
      const lx = t * r * 0.84;
      const ly = sway * (0.4 + Math.abs(t) * 0.8);

      const rx = lx * Math.cos(angle) - ly * Math.sin(angle);
      const ry = lx * Math.sin(angle) + ly * Math.cos(angle);
      const taper = Math.sin(u * Math.PI);
      pts.push({
        x: cx + rx,
        y: cy + ry,
        w: r * (0.045 + taper * 0.085) * (1 + this.smoothAmp * 0.25),
      });
    }

    // Build smooth tapered silk polygon
    const left: Array<{ x: number; y: number }> = [];
    const right: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < pts.length; i += 1) {
      const cur = pts[i]!;
      const prev = pts[Math.max(0, i - 1)]!;
      const next = pts[Math.min(pts.length - 1, i + 1)]!;
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      left.push({ x: cur.x + nx * cur.w, y: cur.y + ny * cur.w });
      right.push({ x: cur.x - nx * cur.w, y: cur.y - ny * cur.w });
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left[0]!.x, left[0]!.y);
    for (let i = 1; i < left.length; i += 1) {
      ctx.lineTo(left[i]!.x, left[i]!.y);
    }
    for (let i = right.length - 1; i >= 0; i -= 1) {
      ctx.lineTo(right[i]!.x, right[i]!.y);
    }
    ctx.closePath();

    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    const silkG = ctx.createLinearGradient(first.x, first.y, last.x, last.y);
    silkG.addColorStop(0, rgba(this.pal.silkA, 0.06 * alive));
    silkG.addColorStop(0.28, rgba(this.pal.silkA, 0.78 * alive));
    silkG.addColorStop(0.5, rgba(this.pal.silkB, 0.94 * alive));
    silkG.addColorStop(0.72, rgba(this.pal.silkA, 0.78 * alive));
    silkG.addColorStop(1, rgba(this.pal.silkA, 0.06 * alive));
    ctx.fillStyle = silkG;
    ctx.shadowColor = rgba(this.pal.silkA, 0.65 * alive);
    ctx.shadowBlur = r * 0.14;
    ctx.fill();
    ctx.restore();
  }

  update(signal: OrbSignalFrame): void {
    if (!this.ctx || !this.canvas) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ts = signal.timestamp;
    const dt =
      this.lastTs === 0 ? 0.016 : clamp((ts - this.lastTs) / 1000, 0.004, 0.05);
    this.lastTs = ts;

    const reduceMotion = Boolean(this.config.reduceMotion);
    const asleep = isEffectiveSleep(signal);
    const { pointerX, pointerY, dragX, dragY, amp } = readSignalMotion(signal);

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    const tp = JADE_BI_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.jadeLight = lerpRgb(this.pal.jadeLight, tp.jadeLight, k);
    this.pal.jadeMid = lerpRgb(this.pal.jadeMid, tp.jadeMid, k);
    this.pal.jadeDeep = lerpRgb(this.pal.jadeDeep, tp.jadeDeep, k);
    this.pal.silkA = lerpRgb(this.pal.silkA, tp.silkA, k);
    this.pal.silkB = lerpRgb(this.pal.silkB, tp.silkB, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.gleamX = lerp(this.gleamX, pointerX, Math.min(1, dt * 8));
    this.gleamY = lerp(this.gleamY, -pointerY, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.2 : 1) *
      (0.75 + this.smoothAmp * 1.9 + this.thinkBlend * 1.45) *
      (1 - this.sleepBlend * 0.78);
    this.flowPhase += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.026;
    const cy = h / 2 + dragY * dim * 0.026;
    const outerR = dim * 0.355;
    const holeR = outerR * 0.36;
    const alive = 1 - this.sleepBlend * 0.65;

    // Soft icy-celadon + cinnabar outer aura
    const aura = ctx.createRadialGradient(cx, cy, holeR, cx, cy, outerR * 1.4);
    aura.addColorStop(0, rgba(this.pal.silkA, 0.22 * alive));
    aura.addColorStop(0.55, rgba(this.pal.jadeMid, 0.16 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 1.4, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Translucent icy-celadon Jade Bi disc (annulus with evenodd clip) ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.arc(cx, cy, holeR, 0, Math.PI * 2, true);
    ctx.clip("evenodd");

    // Icy translucent jade subsurface radial gradient (shifts subtly with cursor light)
    const lx = cx - outerR * (0.3 - this.gleamX * 0.24);
    const ly = cy - outerR * (0.34 - this.gleamY * 0.24);
    const jadeG = ctx.createRadialGradient(lx, ly, outerR * 0.08, cx, cy, outerR * 1.15);
    jadeG.addColorStop(0, rgba(this.pal.jadeLight, 0.96));
    jadeG.addColorStop(0.52, rgba(this.pal.jadeMid, 0.94));
    jadeG.addColorStop(0.88, rgba(this.pal.jadeDeep, 0.96));
    jadeG.addColorStop(1, rgba(this.pal.jadeLight, 0.88));
    ctx.fillStyle = jadeG;
    ctx.fillRect(cx - outerR, cy - outerR, outerR * 2, outerR * 2);

    // Subtle carved cloud-scroll relief spirals (云雷纹) along the jade ring body
    const scrollMidR = (outerR + holeR) * 0.5;
    const scrollCount = 6;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.flowPhase * 0.06);
    for (let i = 0; i < scrollCount; i += 1) {
      const a = (i / scrollCount) * Math.PI * 2;
      const sx = Math.cos(a) * scrollMidR;
      const sy = Math.sin(a) * scrollMidR;
      const cr = (outerR - holeR) * 0.27;

      // Dark carved recess + light specular bevel
      ctx.strokeStyle = rgba(this.pal.jadeDeep, 0.36 + this.thinkBlend * 0.25);
      ctx.lineWidth = Math.max(1, dim * 0.011);
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(sx, sy, cr, a, a + Math.PI * 1.45);
      ctx.stroke();

      ctx.strokeStyle = rgba(this.pal.jadeLight, 0.42 + this.thinkBlend * 0.3);
      ctx.lineWidth = Math.max(0.8, dim * 0.008);
      ctx.beginPath();
      ctx.arc(sx - dim * 0.004, sy - dim * 0.004, cr * 0.62, a + 0.4, a + Math.PI * 1.65);
      ctx.stroke();
    }
    ctx.restore();

    // Inner bevel depth shadow around aperture & outer translucent rim sheen
    const innerRimShade = ctx.createRadialGradient(cx, cy, holeR, cx, cy, holeR * 1.38);
    innerRimShade.addColorStop(0, "rgba(18, 42, 38, 0.45)");
    innerRimShade.addColorStop(1, "rgba(18, 42, 38, 0)");
    ctx.fillStyle = innerRimShade;
    ctx.beginPath();
    ctx.arc(cx, cy, holeR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // Glossy jade top-left specular crescent
    ctx.fillStyle = "rgba(255, 255, 255, 0.42)";
    ctx.beginPath();
    ctx.ellipse(
      cx - outerR * (0.34 - this.gleamX * 0.14),
      cy - outerR * (0.44 - this.gleamY * 0.14),
      outerR * 0.44,
      outerR * 0.17,
      -0.55,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.restore(); // end jade annulus clip

    // Outer & inner jade rim bevel highlights
    ctx.strokeStyle = "rgba(255, 255, 255, 0.62)";
    ctx.lineWidth = Math.max(1.1, dim * 0.012);
    ctx.beginPath();
    ctx.arc(cx, cy, outerR - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(240, 255, 250, 0.48)";
    ctx.lineWidth = Math.max(0.9, dim * 0.009);
    ctx.beginPath();
    ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
    ctx.stroke();

    // --- 2. Central aperture dark void + radiant cinnabar ember core ---
    const voidG = ctx.createRadialGradient(cx, cy, 0, cx, cy, holeR);
    voidG.addColorStop(0, rgba(this.pal.silkA, 0.42 * alive));
    voidG.addColorStop(0.75, "rgba(16, 20, 28, 0.72)");
    voidG.addColorStop(1, "rgba(12, 16, 24, 0.88)");
    ctx.fillStyle = voidG;
    ctx.beginPath();
    ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
    ctx.fill();

    // --- 3. Flowing cinnabar-vermilion silk energy ribbon weaving across jade ---
    this.drawCinnabarSilk(ctx, cx, cy, outerR, -0.55, alive);
    this.drawCinnabarSilk(ctx, cx, cy, outerR * 0.76, 1.35, alive * 0.68);

    // Radiant cinnabar ember core floating inside the Jade Bi aperture
    const emberR = holeR * (0.34 + this.smoothAmp * 0.14);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const emberG = ctx.createRadialGradient(cx, cy, 0, cx, cy, emberR * 2.4);
    emberG.addColorStop(0, `rgba(255, 244, 224, ${(0.96 * alive).toFixed(3)})`);
    emberG.addColorStop(0.32, rgba(this.pal.silkB, 0.9 * alive));
    emberG.addColorStop(0.65, rgba(this.pal.silkA, 0.45 * alive));
    emberG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = emberG;
    ctx.beginPath();
    ctx.arc(cx, cy, emberR * 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        outerR * 1.13,
        signal.progress,
        this.pal.silkA,
        dim * 0.018,
      );
    }
  }

  unmount(): void {
    this.ctx = null;
    this.canvas?.remove();
    this.canvas = null;
  }
}
