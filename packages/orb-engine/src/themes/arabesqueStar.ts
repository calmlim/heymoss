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

interface ArabesquePalette {
  lapis: Rgb;
  turquoise: Rgb;
  gold: Rgb;
  highlight: Rgb;
}

const ARABESQUE_PALETTES: Record<OrbState, ArabesquePalette> = {
  idle: {
    lapis: rgb(26, 62, 148),
    turquoise: rgb(42, 168, 178),
    gold: rgb(232, 190, 102),
    highlight: rgb(252, 236, 178),
  },
  listening: {
    lapis: rgb(22, 74, 158),
    turquoise: rgb(45, 212, 198),
    gold: rgb(246, 206, 114),
    highlight: rgb(255, 246, 202),
  },
  thinking: {
    lapis: rgb(58, 44, 152),
    turquoise: rgb(110, 162, 236),
    gold: rgb(242, 194, 96),
    highlight: rgb(245, 230, 255),
  },
  acting: {
    lapis: rgb(18, 72, 142),
    turquoise: rgb(34, 211, 238),
    gold: rgb(236, 202, 124),
    highlight: rgb(224, 250, 255),
  },
  waiting_approval: {
    lapis: rgb(104, 54, 28),
    turquoise: rgb(217, 138, 42),
    gold: rgb(252, 212, 102),
    highlight: rgb(255, 248, 212),
  },
  privacy_locked: {
    lapis: rgb(38, 48, 72),
    turquoise: rgb(68, 92, 106),
    gold: rgb(138, 132, 118),
    highlight: rgb(176, 182, 190),
  },
};

/**
 * 21. Arabesque Star — Luxury Middle Eastern Islamic geometric mosaic orb
 * inspired by Persian domes and the Alhambra: symmetrical 12-point Girih star
 * tessellation crafted in lapis-lazuli cobalt, turquoise enamel, and burnished gold.
 */
export class ArabesqueStarTheme implements OrbThemePlugin {
  readonly id = "arabesque-star";
  readonly name = "Arabesque Star";
  readonly chineseName = "波斯星芒";
  readonly description =
    "Persian lapis-lazuli, turquoise enamel, and burnished gold 12-point Islamic geometric star mosaic";
  readonly badge = "Girih";
  readonly category = "middle-eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private outerSpin = 0;
  private innerSpin = 0;
  private pal: ArabesquePalette = {
    lapis: { ...ARABESQUE_PALETTES.idle.lapis },
    turquoise: { ...ARABESQUE_PALETTES.idle.turquoise },
    gold: { ...ARABESQUE_PALETTES.idle.gold },
    highlight: { ...ARABESQUE_PALETTES.idle.highlight },
  };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private thinkBlend = 0;
  private lightX = 0;
  private lightY = 0;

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

  private drawStarPolygon(
    ctx: CanvasRenderingContext2D,
    points: number,
    outerR: number,
    innerR: number,
    rot: number,
  ): void {
    ctx.beginPath();
    for (let i = 0; i < points * 2; i += 1) {
      const a = rot + (i * Math.PI) / points;
      const rad = i % 2 === 0 ? outerR : innerR;
      const x = Math.cos(a) * rad;
      const y = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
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
    const tp = ARABESQUE_PALETTES[targetState];
    const k = Math.min(1, dt * 6.5);
    this.pal.lapis = lerpRgb(this.pal.lapis, tp.lapis, k);
    this.pal.turquoise = lerpRgb(this.pal.turquoise, tp.turquoise, k);
    this.pal.gold = lerpRgb(this.pal.gold, tp.gold, k);
    this.pal.highlight = lerpRgb(this.pal.highlight, tp.highlight, k);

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
    this.lightX = lerp(this.lightX, pointerX, Math.min(1, dt * 8));
    this.lightY = lerp(this.lightY, -pointerY, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.06 : 1) *
      (0.14 + this.thinkBlend * 0.72 + this.smoothAmp * 0.45) *
      (1 - this.sleepBlend * 0.88);
    this.outerSpin += dt * speed * 0.4;
    this.innerSpin -= dt * speed * 0.65;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const r = dim * 0.355;
    const alive = 1 - this.sleepBlend * 0.65;
    const goldStroke = Math.max(1, dim * 0.011);

    // Subtle lapis-gold regal aura
    const aura = ctx.createRadialGradient(cx, cy, r * 0.45, cx, cy, r * 1.4);
    aura.addColorStop(0, rgba(this.pal.gold, (0.24 + this.smoothAmp * 0.16) * alive));
    aura.addColorStop(0.55, rgba(this.pal.turquoise, 0.12 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Clip mosaic tessellation cleanly into a glazed ceramic sphere
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    // Deep glazed lapis-lazuli dome base
    const lapisG = ctx.createRadialGradient(
      cx - r * 0.25,
      cy - r * 0.3,
      r * 0.08,
      cx,
      cy,
      r * 1.1,
    );
    lapisG.addColorStop(0, rgba(this.pal.turquoise, 0.88));
    lapisG.addColorStop(0.45, rgba(this.pal.lapis, 0.98));
    lapisG.addColorStop(1, "rgba(12, 22, 54, 1)");
    ctx.fillStyle = lapisG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    ctx.save();
    ctx.translate(cx, cy);

    // --- 1. Outer Girih 12-petal lapis & gold rosette ring ---
    ctx.save();
    ctx.rotate(this.outerSpin);
    const petals = 12;

    for (let i = 0; i < petals; i += 1) {
      const a = (i / petals) * Math.PI * 2;
      const bandE = this.smoothBands[i % 3] ?? 0;

      // Turquoise kite diamond tiles between outer rays
      ctx.save();
      ctx.rotate(a);
      const rIn = r * 0.42;
      const rMid = r * (0.68 + bandE * 0.05);
      const rOut = r * 0.96;
      const halfSpan = r * 0.145;

      // Outer deep lapis shield tile
      ctx.beginPath();
      ctx.moveTo(0, -rIn);
      ctx.lineTo(halfSpan, -rMid);
      ctx.lineTo(0, -rOut);
      ctx.lineTo(-halfSpan, -rMid);
      ctx.closePath();
      ctx.fillStyle = rgba(this.pal.lapis, 0.92);
      ctx.fill();
      ctx.strokeStyle = rgba(this.pal.gold, 0.92 * alive);
      ctx.lineWidth = goldStroke;
      ctx.stroke();

      // Secondary turquoise diamond between petals
      ctx.rotate(Math.PI / petals);
      const tIn = r * 0.48;
      const tMid = r * (0.72 + bandE * 0.04);
      const tOut = r * 0.93;
      const tSpan = r * 0.11;
      ctx.beginPath();
      ctx.moveTo(0, -tIn);
      ctx.lineTo(tSpan, -tMid);
      ctx.lineTo(0, -tOut);
      ctx.lineTo(-tSpan, -tMid);
      ctx.closePath();
      ctx.fillStyle = rgba(this.pal.turquoise, clamp(0.84 + bandE * 0.25, 0.5, 1));
      ctx.fill();
      ctx.strokeStyle = rgba(this.pal.gold, 0.92 * alive);
      ctx.lineWidth = goldStroke * 0.9;
      ctx.stroke();

      // Tiny inlaid golden 6-point rosette star at the outer turquoise vertex
      ctx.save();
      ctx.translate(0, -tMid);
      this.drawStarPolygon(ctx, 6, r * 0.068, r * 0.032, 0);
      ctx.fillStyle = rgba(this.pal.highlight, 0.9 * alive);
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }
    ctx.restore();

    // --- 2. Inner counter-rotating 12-point Islamic Girih star core ---
    ctx.save();
    ctx.rotate(this.innerSpin);
    const starExpand = 1 + this.smoothAmp * 0.08;

    // Outer turquoise 12-point star collar
    this.drawStarPolygon(ctx, 12, r * 0.52 * starExpand, r * 0.34 * starExpand, 0);
    ctx.fillStyle = rgba(this.pal.turquoise, 0.95);
    ctx.fill();
    ctx.strokeStyle = rgba(this.pal.highlight, 0.96 * alive);
    ctx.lineWidth = goldStroke * 1.15;
    ctx.stroke();

    // Inner deep cobalt lapis 12-point star medallion
    this.drawStarPolygon(
      ctx,
      12,
      r * 0.36 * starExpand,
      r * 0.2 * starExpand,
      Math.PI / 12,
    );
    ctx.fillStyle = rgba(this.pal.lapis, 0.98);
    ctx.fill();
    ctx.strokeStyle = rgba(this.pal.gold, 0.96 * alive);
    ctx.lineWidth = goldStroke;
    ctx.stroke();

    // Luminous central golden-turquoise rosette gem
    this.drawStarPolygon(ctx, 12, r * 0.16 * starExpand, r * 0.095 * starExpand, 0);
    ctx.fillStyle = rgba(this.pal.highlight, 0.94 * alive);
    ctx.fill();
    ctx.strokeStyle = rgba(this.pal.gold, 0.96);
    ctx.lineWidth = goldStroke * 0.7;
    ctx.stroke();

    ctx.restore(); // end inner star
    ctx.restore(); // end translate(cx, cy)

    // --- 3. 3D Spherical ceramic glaze lighting & rim shading ---
    const lx = cx - r * (0.3 - this.lightX * 0.2);
    const ly = cy - r * (0.34 - this.lightY * 0.2);
    const glazeG = ctx.createRadialGradient(lx, ly, r * 0.04, cx, cy, r * 1.05);
    glazeG.addColorStop(0, "rgba(255, 250, 232, 0.42)");
    glazeG.addColorStop(0.38, "rgba(255, 255, 255, 0.06)");
    glazeG.addColorStop(0.74, "rgba(8, 16, 40, 0.16)");
    glazeG.addColorStop(1, "rgba(4, 10, 28, 0.56)");
    ctx.fillStyle = glazeG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    ctx.restore(); // end sphere clip

    // Burnished gold circular rim frame
    ctx.strokeStyle = rgba(this.pal.gold, 0.85 * alive);
    ctx.lineWidth = Math.max(1.3, dim * 0.015);
    ctx.beginPath();
    ctx.arc(cx, cy, r - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.13,
        signal.progress,
        this.pal.highlight,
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
