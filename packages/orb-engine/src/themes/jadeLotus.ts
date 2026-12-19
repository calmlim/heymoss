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

interface LotusPalette {
  jadeBase: Rgb;
  jadeMid: Rgb;
  tipTint: Rgb;
  heartCore: Rgb;
  heartGlow: Rgb;
}

const LOTUS_PALETTES: Record<OrbState, LotusPalette> = {
  idle: {
    jadeBase: rgb(116, 174, 158),
    jadeMid: rgb(206, 238, 228),
    tipTint: rgb(248, 224, 228),
    heartCore: rgb(255, 246, 214),
    heartGlow: rgb(248, 194, 102),
  },
  listening: {
    jadeBase: rgb(72, 186, 168),
    jadeMid: rgb(192, 248, 236),
    tipTint: rgb(246, 226, 240),
    heartCore: rgb(255, 252, 228),
    heartGlow: rgb(252, 212, 108),
  },
  thinking: {
    jadeBase: rgb(124, 146, 198),
    jadeMid: rgb(214, 224, 250),
    tipTint: rgb(242, 214, 248),
    heartCore: rgb(250, 242, 255),
    heartGlow: rgb(192, 152, 252),
  },
  acting: {
    jadeBase: rgb(76, 176, 196),
    jadeMid: rgb(196, 242, 250),
    tipTint: rgb(232, 248, 255),
    heartCore: rgb(255, 250, 224),
    heartGlow: rgb(104, 224, 248),
  },
  waiting_approval: {
    jadeBase: rgb(168, 148, 114),
    jadeMid: rgb(242, 232, 204),
    tipTint: rgb(254, 226, 186),
    heartCore: rgb(255, 248, 210),
    heartGlow: rgb(251, 176, 48),
  },
  privacy_locked: {
    jadeBase: rgb(88, 108, 112),
    jadeMid: rgb(146, 164, 168),
    tipTint: rgb(186, 194, 202),
    heartCore: rgb(198, 208, 214),
    heartGlow: rgb(118, 134, 146),
  },
};

/**
 * 15. Jade Lotus — Serene top-down floating translucent celadon-jade & frosted
 * glass lotus blossom with 2 overlapping 8-petal whorls and a warm amber-gold
 * inner lantern pearl. Gracefully closes into a sleeping jade bud when idle-asleep.
 */
export class JadeLotusTheme implements OrbThemePlugin {
  readonly id = "jade-lotus";
  readonly name = "Jade Lotus";
  readonly chineseName = "琉璃玄莲";
  readonly description =
    "Translucent celadon-jade lotus blossom with warm amber heart pearl that blooms to voice and folds when asleep";
  readonly badge = "Lotus";
  readonly category = "eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private outerRot = 0;
  private innerRot = 0;
  private bloomOpen = 0.86;
  private pal: LotusPalette = {
    jadeBase: { ...LOTUS_PALETTES.idle.jadeBase },
    jadeMid: { ...LOTUS_PALETTES.idle.jadeMid },
    tipTint: { ...LOTUS_PALETTES.idle.tipTint },
    heartCore: { ...LOTUS_PALETTES.idle.heartCore },
    heartGlow: { ...LOTUS_PALETTES.idle.heartGlow },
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

  private drawPetalLayer(
    ctx: CanvasRenderingContext2D,
    count: number,
    baseOffset: number,
    petalLen: number,
    petalHalfW: number,
    rotation: number,
    alpha: number,
    alive: number,
  ): void {
    for (let i = 0; i < count; i += 1) {
      const a = rotation + (i / count) * Math.PI * 2;
      ctx.save();
      ctx.rotate(a);

      // Pointed lotus petal silhouette from inner base to delicate tip
      const drawPetalPath = () => {
        ctx.beginPath();
        ctx.moveTo(0, -baseOffset);
        ctx.bezierCurveTo(
          petalHalfW * 1.12,
          -baseOffset - petalLen * 0.34,
          petalHalfW * 0.92,
          -baseOffset - petalLen * 0.78,
          0,
          -baseOffset - petalLen,
        );
        ctx.bezierCurveTo(
          -petalHalfW * 0.92,
          -baseOffset - petalLen * 0.78,
          -petalHalfW * 1.12,
          -baseOffset - petalLen * 0.34,
          0,
          -baseOffset,
        );
        ctx.closePath();
      };

      const pg = ctx.createLinearGradient(0, -baseOffset, 0, -baseOffset - petalLen);
      pg.addColorStop(0, rgba(this.pal.jadeBase, alpha * 0.95));
      pg.addColorStop(0.55, rgba(this.pal.jadeMid, alpha * 0.94));
      pg.addColorStop(0.88, rgba(this.pal.tipTint, alpha * 0.96));
      pg.addColorStop(1, `rgba(255, 246, 248, ${(alpha * 0.98).toFixed(3)})`);

      drawPetalPath();
      ctx.fillStyle = pg;
      ctx.fill();

      // Delicate translucent petal rim highlight
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.45 * alpha * alive).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.8, petalHalfW * 0.065);
      ctx.stroke();

      // Subtle central jade glass vein ridge
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.24 * alpha).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.7, petalHalfW * 0.05);
      ctx.beginPath();
      ctx.moveTo(0, -baseOffset - petalLen * 0.12);
      ctx.lineTo(0, -baseOffset - petalLen * 0.82);
      ctx.stroke();

      ctx.restore();
    }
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
    const tp = LOTUS_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.jadeBase = lerpRgb(this.pal.jadeBase, tp.jadeBase, k);
    this.pal.jadeMid = lerpRgb(this.pal.jadeMid, tp.jadeMid, k);
    this.pal.tipTint = lerpRgb(this.pal.tipTint, tp.tipTint, k);
    this.pal.heartCore = lerpRgb(this.pal.heartCore, tp.heartCore, k);
    this.pal.heartGlow = lerpRgb(this.pal.heartGlow, tp.heartGlow, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 12));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );

    // Bloom expansion: closes into a serene jade bud when asleep, opens wide when listening
    const breath = reduceMotion ? 0 : Math.sin(ts * 0.0024) * 0.035;
    const targetBloom = asleep
      ? 0.44
      : clamp(0.86 + breath + this.smoothAmp * 0.22, 0.42, 1.08);
    this.bloomOpen = lerp(this.bloomOpen, targetBloom, Math.min(1, dt * 6.5));

    const spinRate =
      (reduceMotion ? 0.08 : 1) *
      (0.12 + this.thinkBlend * 0.85 + this.smoothAmp * 0.45) *
      (1 - this.sleepBlend * 0.85);
    this.outerRot += dt * spinRate * 0.35;
    this.innerRot -= dt * spinRate * 0.55;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.028 + pointerX * dim * 0.014;
    const cy = h / 2 + dragY * dim * 0.028 - pointerY * dim * 0.014;
    const r = dim * 0.37;
    const alive = 1 - this.sleepBlend * 0.6;

    // Soft jade-mist & golden heart aura
    const aura = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r * 1.38);
    aura.addColorStop(0, rgba(this.pal.heartGlow, (0.32 + this.smoothAmp * 0.2) * alive));
    aura.addColorStop(0.55, rgba(this.pal.jadeBase, 0.16 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.38, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);

    // Layer 1: Outer 8 lush jade petals
    this.drawPetalLayer(
      ctx,
      8,
      r * 0.12 * this.bloomOpen,
      r * 0.94 * this.bloomOpen,
      r * 0.31 * (0.72 + this.bloomOpen * 0.28),
      this.outerRot + pointerX * 0.12,
      0.92,
      alive,
    );

    // Layer 2: Middle 8 staggered luminous petals
    this.drawPetalLayer(
      ctx,
      8,
      r * 0.08 * this.bloomOpen,
      r * 0.68 * this.bloomOpen,
      r * 0.24 * (0.72 + this.bloomOpen * 0.28),
      this.innerRot + Math.PI / 8 - pointerX * 0.08,
      0.96,
      alive,
    );

    // Layer 3: Inner 6 delicate crown petals cradling the pearl
    this.drawPetalLayer(
      ctx,
      6,
      r * 0.05 * this.bloomOpen,
      r * 0.42 * this.bloomOpen,
      r * 0.165,
      this.outerRot * 1.3,
      0.95,
      alive,
    );

    // Glowing warm amber-gold inner heart lantern pearl
    const pearlR = r * (0.21 + this.smoothAmp * 0.05) * (0.75 + this.bloomOpen * 0.25);
    const heartHalo = ctx.createRadialGradient(0, 0, pearlR * 0.1, 0, 0, pearlR * 2.2);
    heartHalo.addColorStop(0, rgba(this.pal.heartGlow, 0.85 * alive));
    heartHalo.addColorStop(0.55, rgba(this.pal.heartGlow, 0.24 * alive));
    heartHalo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = heartHalo;
    ctx.beginPath();
    ctx.arc(0, 0, pearlR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    const pearlG = ctx.createRadialGradient(
      -pearlR * 0.28,
      -pearlR * 0.3,
      pearlR * 0.05,
      0,
      0,
      pearlR,
    );
    pearlG.addColorStop(0, "#ffffff");
    pearlG.addColorStop(0.42, rgba(this.pal.heartCore, 0.98));
    pearlG.addColorStop(0.85, rgba(this.pal.heartGlow, 0.94));
    pearlG.addColorStop(1, rgba(this.pal.jadeBase, 0.6));
    ctx.fillStyle = pearlG;
    ctx.beginPath();
    ctx.arc(0, 0, pearlR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle floating golden pollen motes when listening or thinking
    if ((signal.state === "listening" || signal.state === "thinking") && !reduceMotion) {
      for (let i = 0; i < 6; i += 1) {
        const ma = ts * 0.0018 + i * (Math.PI / 3);
        const mr = pearlR * (1.35 + ((ts * 0.0008 + i * 0.17) % 1) * 1.45);
        const mx = Math.cos(ma) * mr;
        const my = Math.sin(ma) * mr;
        ctx.fillStyle = rgba(this.pal.heartCore, 0.78 * alive);
        ctx.beginPath();
        ctx.arc(mx, my, Math.max(1, dim * 0.011), 0, Math.PI * 2);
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
        this.pal.heartGlow,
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
