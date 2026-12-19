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

interface SigilPalette {
  fireBright: Rgb;
  fireCore: Rgb;
  ember: Rgb;
}

const SIGIL_PALETTES: Record<OrbState, SigilPalette> = {
  idle: {
    fireBright: rgb(255, 236, 158),
    fireCore: rgb(251, 166, 42),
    ember: rgb(234, 88, 12),
  },
  listening: {
    fireBright: rgb(255, 246, 186),
    fireCore: rgb(252, 186, 52),
    ember: rgb(249, 115, 22),
  },
  thinking: {
    fireBright: rgb(242, 214, 255),
    fireCore: rgb(192, 124, 252),
    ember: rgb(126, 34, 206),
  },
  acting: {
    fireBright: rgb(214, 250, 255),
    fireCore: rgb(56, 212, 248),
    ember: rgb(14, 116, 204),
  },
  waiting_approval: {
    fireBright: rgb(255, 244, 178),
    fireCore: rgb(245, 130, 32),
    ember: rgb(220, 38, 38),
  },
  privacy_locked: {
    fireBright: rgb(156, 146, 134),
    fireCore: rgb(104, 96, 88),
    ember: rgb(62, 58, 54),
  },
};

/**
 * 19. Arcane Sigil — Doctor Strange-inspired western mystical alchemy magic
 * circle with counter-rotating sacred geometric rings, interlocking hexagram
 * stars, arcane rune glyphs, and drifting fiery sparks.
 */
export class ArcaneSigilTheme implements OrbThemePlugin {
  readonly id = "arcane-sigil";
  readonly name = "Arcane Sigil";
  readonly chineseName = "奥术法阵";
  readonly description =
    "Fiery-gold western mystical alchemy circle with counter-rotating hexagrams, runes, and sparks";
  readonly badge = "Arcane";
  readonly category = "western" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private outerRot = 0;
  private midRot = 0;
  private innerRot = 0;
  private pal: SigilPalette = {
    fireBright: { ...SIGIL_PALETTES.idle.fireBright },
    fireCore: { ...SIGIL_PALETTES.idle.fireCore },
    ember: { ...SIGIL_PALETTES.idle.ember },
  };
  private smoothAmp = 0;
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

  private strokePolygon(
    ctx: CanvasRenderingContext2D,
    sides: number,
    radius: number,
    rotOffset: number,
  ): void {
    ctx.beginPath();
    for (let i = 0; i <= sides; i += 1) {
      const a = rotOffset + (i / sides) * Math.PI * 2;
      const x = Math.cos(a) * radius;
      const y = Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }

  private drawRuneGlyph(
    ctx: CanvasRenderingContext2D,
    size: number,
    variant: number,
  ): void {
    const s = size * 0.5;
    ctx.beginPath();
    switch (variant % 6) {
      case 0: // Rune triangle + vertical staff
        ctx.moveTo(0, -s);
        ctx.lineTo(0, s);
        ctx.moveTo(-s * 0.7, 0);
        ctx.lineTo(0, -s * 0.65);
        ctx.lineTo(s * 0.7, 0);
        break;
      case 1: // Diamond glyph
        ctx.moveTo(0, -s);
        ctx.lineTo(s * 0.65, 0);
        ctx.lineTo(0, s);
        ctx.lineTo(-s * 0.65, 0);
        ctx.closePath();
        break;
      case 2: // Forked rune
        ctx.moveTo(-s * 0.55, -s);
        ctx.lineTo(0, 0);
        ctx.lineTo(s * 0.55, -s);
        ctx.moveTo(0, 0);
        ctx.lineTo(0, s);
        break;
      case 3: // Crescent + bar
        ctx.arc(0, 0, s * 0.65, -Math.PI * 0.7, Math.PI * 0.7);
        ctx.moveTo(-s * 0.7, 0);
        ctx.lineTo(s * 0.7, 0);
        break;
      case 4: // Crossed lightning rune
        ctx.moveTo(-s * 0.5, -s);
        ctx.lineTo(s * 0.5, 0);
        ctx.lineTo(-s * 0.5, s);
        ctx.moveTo(s * 0.5, -s);
        ctx.lineTo(-s * 0.5, 0);
        break;
      default: // Triple chevron rune
        ctx.moveTo(-s * 0.65, -s * 0.5);
        ctx.lineTo(0, -s);
        ctx.lineTo(s * 0.65, -s * 0.5);
        ctx.moveTo(-s * 0.65, s * 0.5);
        ctx.lineTo(0, 0);
        ctx.lineTo(s * 0.65, s * 0.5);
        break;
    }
    ctx.stroke();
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
    const tp = SIGIL_PALETTES[targetState];
    const k = Math.min(1, dt * 6.5);
    this.pal.fireBright = lerpRgb(this.pal.fireBright, tp.fireBright, k);
    this.pal.fireCore = lerpRgb(this.pal.fireCore, tp.fireCore, k);
    this.pal.ember = lerpRgb(this.pal.ember, tp.ember, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 14));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );

    const speed =
      (reduceMotion ? 0.12 : 1) *
      (0.32 + this.thinkBlend * 1.9 + this.smoothAmp * 1.35) *
      (1 - this.sleepBlend * 0.88);
    this.outerRot += dt * speed * 0.45;
    this.midRot -= dt * speed * 0.72;
    this.innerRot += dt * speed * 1.15;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.026 + pointerX * dim * 0.012;
    const cy = h / 2 + dragY * dim * 0.026 - pointerY * dim * 0.012;
    const r = dim * 0.365 * (1 + this.smoothAmp * 0.045);
    const alive = 1 - this.sleepBlend * 0.72;

    // Fiery translucent arcane aura backdrop
    const aura = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r * 1.36);
    aura.addColorStop(0, rgba(this.pal.fireCore, (0.28 + this.smoothAmp * 0.22) * alive));
    aura.addColorStop(0.65, rgba(this.pal.ember, (0.22 + this.smoothAmp * 0.14) * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.36, 0, Math.PI * 2);
    ctx.fill();

    // Subtle dark smoky magic-circle disc so runes remain crisp on light wallpapers too
    const disc = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r);
    disc.addColorStop(0, "rgba(24, 14, 8, 0.56)");
    disc.addColorStop(0.85, "rgba(22, 12, 6, 0.42)");
    disc.addColorStop(1, "rgba(22, 12, 6, 0)");
    ctx.fillStyle = disc;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = "lighter";
    ctx.shadowColor = rgba(this.pal.ember, 0.92 * alive);
    ctx.shadowBlur = dim * (0.045 + this.smoothAmp * 0.035);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // --- 1. Outer double magic circle + 12 arcane rune glyphs ---
    ctx.save();
    ctx.rotate(this.outerRot);

    ctx.strokeStyle = rgba(this.pal.fireCore, 0.92 * alive);
    ctx.lineWidth = Math.max(1.3, dim * 0.015);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.97, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = rgba(this.pal.fireBright, 0.72 * alive);
    ctx.lineWidth = Math.max(0.9, dim * 0.009);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.8, 0, Math.PI * 2);
    ctx.stroke();

    // 12 evenly spaced arcane rune medallions around outer annulus
    const runeCount = 12;
    const runeTrackR = r * 0.885;
    for (let i = 0; i < runeCount; i += 1) {
      const a = (i / runeCount) * Math.PI * 2;
      const flicker = reduceMotion
        ? 1
        : 0.78 + 0.22 * Math.sin(ts * 0.008 + i * 1.3);
      ctx.save();
      ctx.rotate(a);
      ctx.translate(0, -runeTrackR);
      ctx.strokeStyle = rgba(this.pal.fireBright, 0.88 * flicker * alive);
      ctx.lineWidth = Math.max(0.9, dim * 0.0085);
      this.drawRuneGlyph(ctx, r * 0.115, i);
      ctx.restore();
    }
    ctx.restore();

    // --- 2. Middle counter-rotating hexagram star & interlocking squares ---
    ctx.save();
    ctx.rotate(this.midRot);

    ctx.strokeStyle = rgba(this.pal.fireBright, 0.9 * alive);
    ctx.lineWidth = Math.max(1.1, dim * 0.012);
    this.strokePolygon(ctx, 3, r * 0.78, -Math.PI / 2);
    this.strokePolygon(ctx, 3, r * 0.78, Math.PI / 2);

    ctx.strokeStyle = rgba(this.pal.fireCore, 0.65 * alive);
    ctx.lineWidth = Math.max(0.9, dim * 0.009);
    this.strokePolygon(ctx, 4, r * 0.76, Math.PI / 4);

    // 6 small glowing seal circles at the hexagram tips
    for (let i = 0; i < 6; i += 1) {
      const a = -Math.PI / 2 + (i * Math.PI) / 3;
      const sx = Math.cos(a) * r * 0.78;
      const sy = Math.sin(a) * r * 0.78;
      ctx.fillStyle = rgba(this.pal.fireBright, 0.9 * alive);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1.3, dim * 0.014), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // --- 3. Inner rotating core seal & radiant center eye ---
    ctx.save();
    ctx.rotate(this.innerRot);
    ctx.strokeStyle = rgba(this.pal.fireBright, 0.92 * alive);
    ctx.lineWidth = Math.max(1.1, dim * 0.012);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.42, 0, Math.PI * 2);
    ctx.stroke();
    this.strokePolygon(ctx, 6, r * 0.36, 0);
    ctx.restore();

    // Central pulsing arcane core light
    const coreR = r * (0.24 + this.smoothAmp * 0.09);
    const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, coreR);
    cg.addColorStop(0, rgba(this.pal.fireBright, 0.9 * alive));
    cg.addColorStop(0.45, rgba(this.pal.fireCore, 0.48 * alive));
    cg.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(0, 0, coreR, 0, Math.PI * 2);
    ctx.fill();

    // Drifting fiery sparks around perimeter
    if (!reduceMotion && alive > 0.3) {
      for (let i = 0; i < 8; i += 1) {
        const life = (ts * 0.0008 + i * 0.13) % 1;
        const a = i * 0.79 + this.outerRot * 1.2 + life * 0.4;
        const sr = r * (0.94 + life * 0.28);
        const alpha = Math.sin(life * Math.PI) * 0.9 * alive;
        ctx.fillStyle = rgba(this.pal.fireBright, alpha);
        ctx.beginPath();
        ctx.arc(
          Math.cos(a) * sr,
          Math.sin(a) * sr,
          Math.max(1, dim * 0.011 * (1 - life * 0.5)),
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    }

    ctx.restore();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.12,
        signal.progress,
        this.pal.fireBright,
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
