import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawSoftGlowSpot,
  drawSpiritActingProgress,
  drawSpiritMotes,
  isEffectiveSleep,
  lerp,
  lerpRgb,
  mountCanvas2D,
  readSignalMotion,
  renderFresnelWisp,
  resizeCanvas2D,
  rgb,
  rgba,
  type Rgb,
} from "./shared.js";

interface ButterflyPalette {
  bodyDark: Rgb;
  wingCyan: Rgb;
  wingViolet: Rgb;
  veinCore: Rgb;
  rim: Rgb;
}

const BUTTERFLY_PALETTES: Record<OrbState, ButterflyPalette> = {
  idle: {
    bodyDark: rgb(22, 26, 60),
    wingCyan: rgb(88, 232, 255),
    wingViolet: rgb(162, 124, 255),
    veinCore: rgb(224, 252, 255),
    rim: rgb(202, 214, 255),
  },
  listening: {
    bodyDark: rgb(16, 42, 62),
    wingCyan: rgb(72, 250, 224),
    wingViolet: rgb(124, 168, 255),
    veinCore: rgb(232, 255, 248),
    rim: rgb(174, 255, 242),
  },
  thinking: {
    bodyDark: rgb(34, 24, 70),
    wingCyan: rgb(162, 152, 255),
    wingViolet: rgb(226, 134, 255),
    veinCore: rgb(246, 234, 255),
    rim: rgb(232, 198, 255),
  },
  acting: {
    bodyDark: rgb(16, 36, 70),
    wingCyan: rgb(62, 224, 255),
    wingViolet: rgb(104, 152, 255),
    veinCore: rgb(232, 252, 255),
    rim: rgb(176, 244, 255),
  },
  waiting_approval: {
    bodyDark: rgb(52, 34, 24),
    wingCyan: rgb(255, 214, 114),
    wingViolet: rgb(248, 136, 98),
    veinCore: rgb(255, 248, 214),
    rim: rgb(255, 232, 166),
  },
  privacy_locked: {
    bodyDark: rgb(22, 28, 44),
    wingCyan: rgb(108, 132, 162),
    wingViolet: rgb(110, 114, 148),
    veinCore: rgb(164, 178, 198),
    rim: rgb(148, 164, 188),
  },
};

/**
 * 26. Morpho Butterfly — High-craft frameless translucent spirit butterfly
 * with wide, lush cyan-to-violet Fresnel wings, graceful swallowtail tips,
 * glowing radial wing veins, and smooth 3D flight wingbeats.
 */
export class MorphoButterflyTheme implements OrbThemePlugin {
  readonly id = "morpho-butterfly";
  readonly name = "Morpho Butterfly";
  readonly chineseName = "灵光蝶";
  readonly description =
    "Frameless iridescent cyan-violet glowing spirit butterfly with lush Fresnel wings and drifting starlight";
  readonly badge = "Wing";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  // Start at 0 so static resting card frame always displays full majestic wingspan
  private wingPhase = 0;
  private pal: ButterflyPalette = {
    bodyDark: { ...BUTTERFLY_PALETTES.idle.bodyDark },
    wingCyan: { ...BUTTERFLY_PALETTES.idle.wingCyan },
    wingViolet: { ...BUTTERFLY_PALETTES.idle.wingViolet },
    veinCore: { ...BUTTERFLY_PALETTES.idle.veinCore },
    rim: { ...BUTTERFLY_PALETTES.idle.rim },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private tilt = 0.14;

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

  private drawWingSide(
    ctx: CanvasRenderingContext2D,
    side: 1 | -1,
    scaleX: number,
    s: number,
    dim: number,
    alive: number,
  ): void {
    ctx.save();
    ctx.scale(side * scaleX, 1);

    // --- 1. Lower Hindwing (rounded scalloped with delicate swallowtail curl) ---
    const buildHind = () => {
      ctx.beginPath();
      ctx.moveTo(s * 0.02, s * 0.04);
      ctx.bezierCurveTo(s * 0.42, s * 0.0, s * 0.8, s * 0.16, s * 0.78, s * 0.44);
      ctx.bezierCurveTo(s * 0.76, s * 0.62, s * 0.56, s * 0.66, s * 0.48, s * 0.74);
      // Graceful curved swallowtail tip
      ctx.bezierCurveTo(s * 0.44, s * 0.86, s * 0.4, s * 0.96, s * 0.3, s * 0.9);
      ctx.bezierCurveTo(s * 0.24, s * 0.82, s * 0.24, s * 0.7, s * 0.14, s * 0.64);
      ctx.bezierCurveTo(s * 0.04, s * 0.56, s * 0.0, s * 0.34, s * 0.02, s * 0.04);
      ctx.closePath();
    };

    const hindFill = ctx.createRadialGradient(
      s * 0.16,
      s * 0.24,
      s * 0.03,
      s * 0.38,
      s * 0.44,
      s * 0.72,
    );
    hindFill.addColorStop(0, rgba(this.pal.wingCyan, (0.58 + this.smoothAmp * 0.14) * alive));
    hindFill.addColorStop(0.54, rgba(this.pal.wingViolet, 0.38 * alive));
    hindFill.addColorStop(1, rgba(this.pal.wingViolet, 0.16 * alive));

    renderFresnelWisp(ctx, buildHind, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.3,
      innerFill: hindFill,
      fresnelColor: this.pal.wingViolet,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.78,
    });

    // Hindwing delicate additive veins
    ctx.save();
    buildHind();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, s * 0.22, s * 0.3, s * 0.42, this.pal.wingCyan, 0.42 * alive, true);
    ctx.strokeStyle = rgba(this.pal.veinCore, (0.36 + this.smoothAmp * 0.22) * alive);
    ctx.lineWidth = Math.max(0.65, dim * 0.0075);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.05, s * 0.12);
    ctx.quadraticCurveTo(s * 0.38, s * 0.22, s * 0.68, s * 0.38);
    ctx.moveTo(s * 0.05, s * 0.18);
    ctx.quadraticCurveTo(s * 0.3, s * 0.4, s * 0.48, s * 0.62);
    ctx.moveTo(s * 0.04, s * 0.24);
    ctx.quadraticCurveTo(s * 0.2, s * 0.52, s * 0.32, s * 0.8);
    ctx.stroke();
    ctx.restore();

    // --- 2. Upper Forewing (wide sweeping Morpho wing) ---
    const buildFore = () => {
      ctx.beginPath();
      ctx.moveTo(s * 0.02, -s * 0.12);
      // Sweeping upper costal edge stretching wide and high
      ctx.bezierCurveTo(s * 0.26, -s * 0.78, s * 0.78, -s * 0.96, s * 1.02, -s * 0.68);
      // Graceful gently curved outer margin
      ctx.bezierCurveTo(s * 1.12, -s * 0.52, s * 1.0, -s * 0.24, s * 0.82, -s * 0.04);
      // Inner lower margin returning softly to thorax
      ctx.bezierCurveTo(s * 0.6, s * 0.14, s * 0.28, s * 0.18, s * 0.04, s * 0.08);
      ctx.closePath();
    };

    const foreFill = ctx.createRadialGradient(
      s * 0.24,
      -s * 0.16,
      s * 0.04,
      s * 0.56,
      -s * 0.38,
      s * 0.96,
    );
    foreFill.addColorStop(0, rgba(this.pal.veinCore, (0.58 + this.smoothAmp * 0.14) * alive));
    foreFill.addColorStop(0.38, rgba(this.pal.wingCyan, 0.5 * alive));
    foreFill.addColorStop(0.78, rgba(this.pal.wingViolet, 0.36 * alive));
    foreFill.addColorStop(1, rgba(this.pal.wingViolet, 0.18 * alive));

    renderFresnelWisp(ctx, buildFore, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.32,
      innerFill: foreFill,
      fresnelColor: this.pal.wingCyan,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.85,
    });

    // Forewing luminous cyan inner core + branching gossamer veins + tip sparkle
    ctx.save();
    buildFore();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, s * 0.32, -s * 0.22, s * 0.56, this.pal.wingCyan, (0.48 + this.smoothAmp * 0.18) * alive, true);
    drawSoftGlowSpot(ctx, s * 0.88, -s * 0.64, s * 0.36, this.pal.wingViolet, 0.45 * alive, true);

    ctx.strokeStyle = rgba(this.pal.veinCore, (0.44 + this.smoothAmp * 0.24) * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.008);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.06, -s * 0.08);
    ctx.quadraticCurveTo(s * 0.46, -s * 0.54, s * 0.94, -s * 0.62);
    ctx.moveTo(s * 0.08, -s * 0.05);
    ctx.quadraticCurveTo(s * 0.52, -s * 0.36, s * 0.96, -s * 0.38);
    ctx.moveTo(s * 0.08, -s * 0.02);
    ctx.quadraticCurveTo(s * 0.48, -s * 0.16, s * 0.84, -s * 0.14);
    ctx.moveTo(s * 0.08, s * 0.02);
    ctx.quadraticCurveTo(s * 0.38, s * 0.06, s * 0.66, s * 0.02);
    ctx.stroke();

    // Tiny luminous edge star dots near wingtip
    ctx.fillStyle = rgba(this.pal.veinCore, 0.72 * alive);
    for (const [dx, dy] of [
      [0.86, -0.58],
      [0.9, -0.44],
      [0.82, -0.28],
    ] as const) {
      ctx.beginPath();
      ctx.arc(s * dx, s * dy, Math.max(0.7, dim * 0.009), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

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
    const tp = BUTTERFLY_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.wingCyan = lerpRgb(this.pal.wingCyan, tp.wingCyan, k);
    this.pal.wingViolet = lerpRgb(this.pal.wingViolet, tp.wingViolet, k);
    this.pal.veinCore = lerpRgb(this.pal.veinCore, tp.veinCore, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5));
    this.tilt = lerp(
      this.tilt,
      clamp(0.16 + pointerX * 0.24 + dragX * 0.32, -0.45, 0.58),
      Math.min(1, dt * 7),
    );

    const flapRate =
      (reduceMotion ? 0.2 : 1) *
      (2.7 +
        this.smoothAmp * 4.2 +
        (signal.state === "thinking" ? 2.1 : 0) +
        (signal.state === "acting" ? 3.0 : 0)) *
      (1 - this.sleepBlend * 0.85);
    this.wingPhase += dt * flapRate;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    // Keep wide majestic span even mid-flap (0.64..1.0); gracefully folds only during sleep
    const flapWave = reduceMotion ? 0.96 : 0.82 + 0.18 * Math.cos(this.wingPhase);
    const wingSpan = lerp(flapWave, 0.42, this.sleepBlend);
    const hoverY = reduceMotion ? 0 : -Math.cos(this.wingPhase) * dim * 0.028 * (1 - this.sleepBlend * 0.8);

    const cx = w * 0.5 + pointerX * dim * 0.036 + dragX * dim * 0.028;
    const cy = h * 0.5 + hoverY + pointerY * dim * 0.025 + dragY * dim * 0.025;
    const s = dim * 0.42;

    // Soft open ambient mist behind butterfly (no circle shell)
    drawSoftGlowSpot(ctx, cx, cy, dim * 0.4, this.pal.wingCyan, 0.14 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.86, this.wingPhase * 0.42, this.pal.wingCyan, 7, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.tilt);

    // Subtle 3/4 depth perspective: left forewing slightly wider than right
    const leftScale = clamp(wingSpan * (1.03 - pointerX * 0.07), 0.34, 1.06);
    const rightScale = clamp(wingSpan * (0.9 + pointerX * 0.07), 0.32, 1.04);

    this.drawWingSide(ctx, -1, leftScale, s, dim, alive);
    this.drawWingSide(ctx, 1, rightScale, s, dim, alive);

    // Luminous slender spirit body
    const buildBody = () => {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.24);
      ctx.bezierCurveTo(s * 0.065, -s * 0.14, s * 0.055, s * 0.18, 0, s * 0.42);
      ctx.bezierCurveTo(-s * 0.055, s * 0.18, -s * 0.065, -s * 0.14, 0, -s * 0.24);
      ctx.closePath();
    };
    const bodyG = ctx.createLinearGradient(0, -s * 0.24, 0, s * 0.42);
    bodyG.addColorStop(0, rgba(this.pal.veinCore, 0.9 * alive));
    bodyG.addColorStop(0.5, rgba(this.pal.wingCyan, 0.72 * alive));
    bodyG.addColorStop(1, rgba(this.pal.wingViolet, 0.4 * alive));
    renderFresnelWisp(ctx, buildBody, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.55,
      innerFill: bodyG,
      fresnelColor: this.pal.wingCyan,
      rimColor: this.pal.veinCore,
      dim,
      alive,
      glowScale: 0.45,
    });

    // Delicate glowing antennae with luminous tips
    ctx.save();
    ctx.strokeStyle = rgba(this.pal.rim, 0.85 * alive);
    ctx.lineWidth = Math.max(0.85, dim * 0.0095);
    ctx.lineCap = "round";
    ctx.shadowColor = rgba(this.pal.wingCyan, 0.8 * alive);
    ctx.shadowBlur = Math.max(2, dim * 0.03);
    const antSway = reduceMotion ? 0 : Math.sin(this.wingPhase * 0.8) * s * 0.03;
    for (const sgn of [-1, 1] as const) {
      const tx = sgn * s * 0.2 + antSway;
      const ty = -s * 0.54;
      ctx.beginPath();
      ctx.moveTo(sgn * s * 0.02, -s * 0.22);
      ctx.quadraticCurveTo(sgn * s * 0.07, -s * 0.44, tx, ty);
      ctx.stroke();

      ctx.fillStyle = rgba(this.pal.veinCore, 0.95 * alive);
      ctx.beginPath();
      ctx.arc(tx, ty, Math.max(0.9, dim * 0.011), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    ctx.restore();

    if (signal.state === "acting" && typeof signal.progress === "number") {
      drawSpiritActingProgress(
        ctx,
        w * 0.5,
        h * 0.91,
        dim * 0.44,
        signal.progress,
        this.pal.rim,
        dim * 0.017,
      );
    }
  }

  unmount(): void {
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
  }
}
