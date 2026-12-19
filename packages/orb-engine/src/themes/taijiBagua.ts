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

const BAGUA_GOLD: Record<OrbState, Rgb> = {
  idle: rgb(236, 200, 126),
  listening: rgb(118, 232, 206),
  thinking: rgb(248, 212, 118),
  acting: rgb(96, 214, 245),
  waiting_approval: rgb(251, 168, 52),
  privacy_locked: rgb(128, 136, 150),
};

// Authentic Earlier Heaven (先天八卦) trigrams clockwise from North (top):
// Each tuple is [inner, middle, outer] where true = Yang (solid), false = Yin (broken).
const XIANTIAN_BAGUA: ReadonlyArray<readonly [boolean, boolean, boolean]> = [
  [true, true, true],    // 乾 Qian (South/Top)
  [true, true, false],   // 巽 Xun
  [false, true, false],  // 坎 Kan
  [false, false, true],  // 艮 Gen
  [false, false, false], // 坤 Kun (North/Bottom)
  [true, false, false],  // 震 Zhen
  [true, false, true],   // 离 Li
  [false, true, true],   // 兑 Dui
];

/**
 * 13. Taiji Bagua — Glossy obsidian black jade & luminous milk-white Hetian
 * jade Yin-Yang orb encircled by an authentic glowing warm-gold Earlier Heaven
 * Bagua eight-trigram ring.
 */
export class TaijiBaguaTheme implements OrbThemePlugin {
  readonly id = "taiji-bagua";
  readonly name = "Taiji Bagua";
  readonly chineseName = "太极八卦仪";
  readonly description =
    "Obsidian & Hetian white-jade Yin-Yang sphere encircled by a glowing gold Bagua trigram ring";
  readonly badge = "Dao";
  readonly category = "eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private taijiAngle = 0;
  private baguaAngle = 0;
  private goldCol: Rgb = { ...BAGUA_GOLD.idle };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private thinkBlend = 0;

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
    const { pointerX, pointerY, dragX, dragY, amp, b0, b1, b2 } =
      readSignalMotion(signal);

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    this.goldCol = lerpRgb(this.goldCol, BAGUA_GOLD[targetState], Math.min(1, dt * 6.5));
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 13));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 13));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );

    const speed =
      (reduceMotion ? 0.15 : 1) *
      (0.32 + this.thinkBlend * 1.9 + this.smoothAmp * 1.15) *
      (1 - this.sleepBlend * 0.88);
    this.taijiAngle += dt * speed * 0.85;
    this.baguaAngle -= dt * speed * 0.25;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const outerR = dim * 0.37;
    const taijiR = outerR * 0.56;
    const alive = 1 - this.sleepBlend * 0.65;

    // Warm golden ambient chi glow
    const halo = ctx.createRadialGradient(cx, cy, taijiR * 0.5, cx, cy, outerR * 1.38);
    halo.addColorStop(0, rgba(this.goldCol, (0.24 + this.smoothAmp * 0.2) * alive));
    halo.addColorStop(0.6, rgba(this.goldCol, 0.08 * alive));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // Subtle dark translucent compass backdrop under Bagua ring
    const ringDisk = ctx.createRadialGradient(cx, cy, taijiR * 0.95, cx, cy, outerR * 1.02);
    ringDisk.addColorStop(0, "rgba(12, 16, 24, 0.72)");
    ringDisk.addColorStop(0.82, "rgba(14, 18, 28, 0.52)");
    ringDisk.addColorStop(1, "rgba(14, 18, 28, 0)");
    ctx.fillStyle = ringDisk;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 1.02, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Outer glowing gold Bagua eight-trigram ring ---
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.baguaAngle + pointerX * 0.08);

    // Outer & inner hairline gold ring borders
    ctx.strokeStyle = rgba(this.goldCol, 0.55 * alive);
    ctx.lineWidth = Math.max(1.1, dim * 0.011);
    ctx.beginPath();
    ctx.arc(0, 0, outerR * 0.98, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = rgba(this.goldCol, 0.32 * alive);
    ctx.lineWidth = Math.max(0.8, dim * 0.008);
    ctx.beginPath();
    ctx.arc(0, 0, taijiR * 1.09, 0, Math.PI * 2);
    ctx.stroke();

    const barSpan = outerR * 0.34;
    const barThick = Math.max(1.4, dim * 0.017);
    const barGap = outerR * 0.075;
    const baseRad = taijiR * 1.24;

    for (let i = 0; i < 8; i += 1) {
      const trigram = XIANTIAN_BAGUA[i]!;
      const sectorA = -Math.PI / 2 + (i * Math.PI) / 4;
      const bandE = this.smoothBands[i % 3] ?? 0;
      const thinkWave =
        this.thinkBlend > 0.1
          ? 0.5 + 0.5 * Math.sin(ts * 0.007 - i * 0.78)
          : 0;
      const glowAlpha = clamp(
        (0.72 + bandE * 0.45 + thinkWave * 0.32 * this.thinkBlend) * alive,
        0.2,
        1,
      );

      ctx.save();
      ctx.rotate(sectorA + Math.PI / 2); // orient bars tangent to circle at top
      ctx.strokeStyle = rgba(this.goldCol, glowAlpha);
      ctx.lineWidth = barThick;
      ctx.lineCap = "round";
      if (glowAlpha > 0.78) {
        ctx.shadowColor = rgba(this.goldCol, 0.85);
        ctx.shadowBlur = dim * 0.03;
      }

      for (let lineIdx = 0; lineIdx < 3; lineIdx += 1) {
        const isYang = trigram[lineIdx]!;
        const y = -(baseRad + lineIdx * barGap);
        if (isYang) {
          ctx.beginPath();
          ctx.moveTo(-barSpan * 0.5, y);
          ctx.lineTo(barSpan * 0.5, y);
          ctx.stroke();
        } else {
          const splitGap = barSpan * 0.16;
          ctx.beginPath();
          ctx.moveTo(-barSpan * 0.5, y);
          ctx.lineTo(-splitGap * 0.5, y);
          ctx.moveTo(splitGap * 0.5, y);
          ctx.lineTo(barSpan * 0.5, y);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    ctx.restore();

    // --- 2. Central 3D Obsidian & Hetian Jade Taiji Yin-Yang Sphere ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, taijiR, 0, Math.PI * 2);
    ctx.clip();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.taijiAngle);

    // Base white Hetian jade half
    const whiteG = ctx.createRadialGradient(
      -taijiR * 0.25,
      -taijiR * 0.3,
      taijiR * 0.05,
      0,
      0,
      taijiR * 1.1,
    );
    whiteG.addColorStop(0, "#ffffff");
    whiteG.addColorStop(0.6, "#eef2f6");
    whiteG.addColorStop(1, "#cbd5e1");
    ctx.fillStyle = whiteG;
    ctx.beginPath();
    ctx.arc(0, 0, taijiR, 0, Math.PI * 2);
    ctx.fill();

    // Flowing obsidian black jade Yin S-curve half
    const blackG = ctx.createRadialGradient(
      -taijiR * 0.35,
      -taijiR * 0.25,
      taijiR * 0.05,
      0,
      0,
      taijiR * 1.15,
    );
    blackG.addColorStop(0, "#334155");
    blackG.addColorStop(0.42, "#121722");
    blackG.addColorStop(1, "#05070c");
    ctx.fillStyle = blackG;
    ctx.beginPath();
    ctx.arc(0, 0, taijiR, Math.PI / 2, (Math.PI * 3) / 2); // left semicircle
    ctx.arc(0, -taijiR * 0.5, taijiR * 0.5, (Math.PI * 3) / 2, Math.PI / 2, false); // upper black bulge
    ctx.arc(0, taijiR * 0.5, taijiR * 0.5, (Math.PI * 3) / 2, Math.PI / 2, true); // lower white recess
    ctx.closePath();
    ctx.fill();

    // Opposite Yin-Yang jade fish eyes
    const eyeR = taijiR * 0.165;
    // White jade eye inside upper black lobe
    ctx.fillStyle = "#f8fafc";
    ctx.beginPath();
    ctx.arc(0, -taijiR * 0.5, eyeR, 0, Math.PI * 2);
    ctx.fill();
    // Obsidian eye inside lower white lobe
    ctx.fillStyle = "#0b0f18";
    ctx.beginPath();
    ctx.arc(0, taijiR * 0.5, eyeR, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end rotation

    // Spherical glossy jade top-left specular highlight (fixed to light source, parallax with cursor)
    const specX = cx - taijiR * (0.32 - pointerX * 0.1);
    const specY = cy - taijiR * (0.36 + pointerY * 0.1);
    const specG = ctx.createRadialGradient(specX, specY, 0, specX, specY, taijiR * 0.65);
    specG.addColorStop(0, "rgba(255, 255, 255, 0.56)");
    specG.addColorStop(0.45, "rgba(255, 255, 255, 0.12)");
    specG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = specG;
    ctx.beginPath();
    ctx.ellipse(specX, specY, taijiR * 0.44, taijiR * 0.24, -0.58, 0, Math.PI * 2);
    ctx.fill();

    // Inner spherical depth rim shadow
    const innerShade = ctx.createRadialGradient(cx, cy, taijiR * 0.68, cx, cy, taijiR);
    innerShade.addColorStop(0, "rgba(0,0,0,0)");
    innerShade.addColorStop(1, "rgba(0,0,0,0.42)");
    ctx.fillStyle = innerShade;
    ctx.fillRect(cx - taijiR, cy - taijiR, taijiR * 2, taijiR * 2);

    ctx.restore(); // end taiji sphere clip

    // Fine gold bezel around central Taiji sphere
    ctx.strokeStyle = rgba(this.goldCol, 0.72 * alive);
    ctx.lineWidth = Math.max(1.1, dim * 0.012);
    ctx.beginPath();
    ctx.arc(cx, cy, taijiR, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        outerR * 1.1,
        signal.progress,
        this.goldCol,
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
