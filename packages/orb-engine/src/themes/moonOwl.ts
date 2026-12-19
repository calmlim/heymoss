import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawSoftGlowSpot,
  drawSpiritActingProgress,
  drawSpiritEye,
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

interface OwlPalette {
  bodyDark: Rgb;
  plumageMist: Rgb;
  chestSilver: Rgb;
  rim: Rgb;
  eyeCore: Rgb;
  eyeGlow: Rgb;
}

const OWL_PALETTES: Record<OrbState, OwlPalette> = {
  idle: {
    bodyDark: rgb(24, 34, 58),
    plumageMist: rgb(118, 166, 218),
    chestSilver: rgb(228, 240, 255),
    rim: rgb(216, 238, 255),
    eyeCore: rgb(255, 252, 224),
    eyeGlow: rgb(255, 198, 86),
  },
  listening: {
    bodyDark: rgb(18, 42, 60),
    plumageMist: rgb(96, 196, 218),
    chestSilver: rgb(218, 252, 254),
    rim: rgb(184, 255, 248),
    eyeCore: rgb(255, 254, 228),
    eyeGlow: rgb(255, 218, 104),
  },
  thinking: {
    bodyDark: rgb(32, 28, 66),
    plumageMist: rgb(148, 144, 224),
    chestSilver: rgb(234, 226, 255),
    rim: rgb(224, 214, 255),
    eyeCore: rgb(255, 248, 224),
    eyeGlow: rgb(248, 194, 124),
  },
  acting: {
    bodyDark: rgb(18, 36, 66),
    plumageMist: rgb(98, 182, 242),
    chestSilver: rgb(226, 246, 255),
    rim: rgb(188, 246, 255),
    eyeCore: rgb(255, 254, 232),
    eyeGlow: rgb(255, 214, 114),
  },
  waiting_approval: {
    bodyDark: rgb(48, 34, 22),
    plumageMist: rgb(214, 170, 106),
    chestSilver: rgb(255, 242, 206),
    rim: rgb(255, 234, 172),
    eyeCore: rgb(255, 254, 234),
    eyeGlow: rgb(255, 178, 52),
  },
  privacy_locked: {
    bodyDark: rgb(22, 28, 42),
    plumageMist: rgb(96, 114, 140),
    chestSilver: rgb(154, 168, 188),
    rim: rgb(148, 166, 190),
    eyeCore: rgb(178, 186, 200),
    eyeGlow: rgb(142, 152, 170),
  },
};

/**
 * 29. Moon Owl — Seamless luminous silver-blue ghost owl hovering in mid-flight
 * with unified softly-scalloped feathery luminous wings (no detached finger
 * gaps), fluffy rounded owl head & brow crest, and warm golden spirit eyes.
 */
export class MoonOwlTheme implements OrbThemePlugin {
  readonly id = "moon-owl";
  readonly name = "Moon Owl";
  readonly chineseName = "月光鸮";
  readonly description =
    "Frameless silver-blue glowing ghost owl with seamless scalloped luminous wings and warm golden eye-tracking";
  readonly badge = "Owl";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private flapPhase = 0.25;
  private blinkTimer = 3.4;
  private blinkAmount = 0;
  private pal: OwlPalette = {
    bodyDark: { ...OWL_PALETTES.idle.bodyDark },
    plumageMist: { ...OWL_PALETTES.idle.plumageMist },
    chestSilver: { ...OWL_PALETTES.idle.chestSilver },
    rim: { ...OWL_PALETTES.idle.rim },
    eyeCore: { ...OWL_PALETTES.idle.eyeCore },
    eyeGlow: { ...OWL_PALETTES.idle.eyeGlow },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private headTilt = 0;
  private gazeX = 0;
  private gazeY = 0;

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

  /**
   * Unified organic feathered ghost wing: seamless scalloped outer silhouette
   * with soft additive internal feather-flow highlights (zero rigid finger gaps).
   */
  private drawGhostWing(
    ctx: CanvasRenderingContext2D,
    side: 1 | -1,
    flapAngle: number,
    fold: number,
    s: number,
    dim: number,
    alive: number,
  ): void {
    ctx.save();
    ctx.translate(side * s * 0.2, s * 0.04);
    ctx.scale(side, 1);
    ctx.rotate(lerp(flapAngle, 0.88, fold));
    ctx.scale(lerp(1, 0.5, fold), lerp(1, 0.78, fold));

    const buildWing = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.02, -s * 0.04);
      // Sweeping graceful arched wing shoulder up to primary feather tip
      ctx.bezierCurveTo(s * 0.24, -s * 0.26, s * 0.56, -s * 0.44, s * 0.86, -s * 0.36);
      // 4 softly scalloped feather tips along the trailing edge (continuous silky silhouette)
      ctx.bezierCurveTo(s * 0.86, -s * 0.22, s * 0.76, -s * 0.14, s * 0.68, -s * 0.13);
      ctx.bezierCurveTo(s * 0.76, -s * 0.04, s * 0.7, s * 0.06, s * 0.58, s * 0.06);
      ctx.bezierCurveTo(s * 0.62, s * 0.16, s * 0.52, s * 0.24, s * 0.4, s * 0.2);
      ctx.bezierCurveTo(s * 0.36, s * 0.3, s * 0.22, s * 0.34, s * 0.1, s * 0.26);
      ctx.quadraticCurveTo(s * 0.02, s * 0.22, -s * 0.02, s * 0.16);
      ctx.closePath();
    };

    const wingFill = ctx.createLinearGradient(0, -s * 0.1, s * 0.84, -s * 0.18);
    wingFill.addColorStop(0, rgba(this.pal.bodyDark, 0.34));
    wingFill.addColorStop(0.5, rgba(this.pal.plumageMist, 0.38 * alive));
    wingFill.addColorStop(1, rgba(this.pal.chestSilver, 0.52 * alive));

    renderFresnelWisp(ctx, buildWing, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.32,
      innerFill: wingFill,
      fresnelColor: this.pal.plumageMist,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.78,
    });

    // Subtle additive feather flow strokes clipped cleanly inside the wing
    ctx.save();
    buildWing();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, s * 0.62, -s * 0.16, s * 0.44, this.pal.chestSilver, 0.34 * alive, true);
    ctx.strokeStyle = rgba(this.pal.chestSilver, 0.34 * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.008);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.06, -s * 0.02);
    ctx.quadraticCurveTo(s * 0.44, -s * 0.2, s * 0.78, -s * 0.28);
    ctx.moveTo(s * 0.06, s * 0.02);
    ctx.quadraticCurveTo(s * 0.4, -s * 0.04, s * 0.66, -s * 0.03);
    ctx.moveTo(s * 0.05, s * 0.08);
    ctx.quadraticCurveTo(s * 0.3, s * 0.12, s * 0.48, s * 0.16);
    ctx.moveTo(s * 0.04, s * 0.12);
    ctx.quadraticCurveTo(s * 0.18, s * 0.2, s * 0.28, s * 0.24);
    ctx.stroke();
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
    const tp = OWL_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.plumageMist = lerpRgb(this.pal.plumageMist, tp.plumageMist, k);
    this.pal.chestSilver = lerpRgb(this.pal.chestSilver, tp.chestSilver, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.eyeCore = lerpRgb(this.pal.eyeCore, tp.eyeCore, k);
    this.pal.eyeGlow = lerpRgb(this.pal.eyeGlow, tp.eyeGlow, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5));
    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 11));
    this.gazeY = lerp(this.gazeY, pointerY, Math.min(1, dt * 11));

    const thinkTilt = signal.state === "thinking" ? 0.14 * Math.sin(ts * 0.0022) + 0.08 : 0;
    this.headTilt = lerp(
      this.headTilt,
      clamp(pointerX * 0.12 + dragX * 0.2 + thinkTilt, -0.28, 0.28),
      Math.min(1, dt * 7),
    );

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (2.2 + this.smoothAmp * 2.8 + (signal.state === "acting" ? 1.6 : 0)) *
      (1 - this.sleepBlend * 0.8);
    this.flapPhase += dt * rate;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 3.0 + (ts % 2600) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.14 ? Math.sin((this.blinkTimer / 0.14) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const flapAngle = reduceMotion ? -0.06 : Math.sin(this.flapPhase) * (0.22 + this.smoothAmp * 0.1) - 0.05;
    const hoverY = reduceMotion ? 0 : -Math.cos(this.flapPhase) * dim * 0.024 * (1 - this.sleepBlend * 0.75);
    const cx = w * 0.5 + pointerX * dim * 0.028 + dragX * dim * 0.024;
    const cy = h * 0.54 + hoverY + pointerY * dim * 0.018 + dragY * dim * 0.022;
    const s = dim * 0.43;

    drawSoftGlowSpot(ctx, cx, cy, dim * 0.42, this.pal.plumageMist, 0.15 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.86, this.flapPhase * 0.45, this.pal.rim, 6, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.headTilt * 0.35);

    // --- 1. Outstretched seamless translucent luminous wings ---
    this.drawGhostWing(ctx, -1, flapAngle, this.sleepBlend, s, dim, alive);
    this.drawGhostWing(ctx, 1, flapAngle, this.sleepBlend, s, dim, alive);

    // --- 2. Unified plump ghost-owl silhouette (soft rounded head + sweeping tufts + plump belly + tail mist) ---
    // Seamless single luminous volume eliminates hard neck/tuft seams
    const buildOwlForm = () => {
      ctx.beginPath();
      // Left graceful swept owl ear tuft
      ctx.moveTo(-s * 0.36, -s * 0.44);
      // Softly domed owl forehead crown between tufts (rounder & gentler)
      ctx.bezierCurveTo(-s * 0.22, -s * 0.46, -s * 0.14, -s * 0.54, 0, -s * 0.54);
      ctx.bezierCurveTo(s * 0.14, -s * 0.54, s * 0.22, -s * 0.46, s * 0.36, -s * 0.44);
      // Right outer ear tuft curving into round plush owl cheek
      ctx.bezierCurveTo(s * 0.38, -s * 0.3, s * 0.43, -s * 0.12, s * 0.3, s * 0.02);
      // Subtle gentle waist curving into plush rounded owl belly
      ctx.bezierCurveTo(s * 0.35, s * 0.2, s * 0.28, s * 0.46, s * 0.13, s * 0.54);
      // Soft wispy tail fan bottom
      ctx.bezierCurveTo(s * 0.05, s * 0.62, -s * 0.05, s * 0.62, -s * 0.13, s * 0.54);
      // Left plush belly & cheek up to left tuft
      ctx.bezierCurveTo(-s * 0.28, s * 0.46, -s * 0.35, s * 0.2, -s * 0.3, s * 0.02);
      ctx.bezierCurveTo(-s * 0.43, -s * 0.12, -s * 0.38, -s * 0.3, -s * 0.36, -s * 0.44);
      ctx.closePath();
    };

    const owlFill = ctx.createRadialGradient(0, -s * 0.1, s * 0.04, 0, s * 0.06, s * 0.64);
    owlFill.addColorStop(0, rgba(this.pal.chestSilver, (0.64 + this.smoothAmp * 0.12) * alive));
    owlFill.addColorStop(0.54, rgba(this.pal.plumageMist, 0.4 * alive));
    owlFill.addColorStop(1, rgba(this.pal.bodyDark, 0.44));

    renderFresnelWisp(ctx, buildOwlForm, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.36,
      innerFill: owlFill,
      fresnelColor: this.pal.plumageMist,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.84,
    });

    // Soft additive internal luminance: gentle heart-shaped facial glow + fluffy chest highlight
    ctx.save();
    buildOwlForm();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, 0, -s * 0.2, s * 0.32, this.pal.chestSilver, 0.38 * alive, true);
    drawSoftGlowSpot(ctx, 0, s * 0.22, s * 0.28, this.pal.chestSilver, 0.32 * alive, true);
    // Whisper brow crest arcs emphasizing cute owl expression
    ctx.strokeStyle = rgba(this.pal.chestSilver, 0.46 * alive);
    ctx.lineWidth = Math.max(0.8, dim * 0.01);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-s * 0.32, -s * 0.4);
    ctx.quadraticCurveTo(-s * 0.14, -s * 0.34, 0, -s * 0.2);
    ctx.quadraticCurveTo(s * 0.14, -s * 0.34, s * 0.32, -s * 0.4);
    ctx.stroke();
    ctx.restore();

    // --- 3. Expressive wide-set luminous golden owl eyes + delicate beak ---
    ctx.save();
    ctx.rotate(this.headTilt * 0.5);
    const eyeShiftX = this.gazeX * s * 0.055;
    const eyeShiftY = this.gazeY * s * 0.04;
    const eyeY = -s * 0.21 + eyeShiftY;
    const eyeSep = s * 0.162;
    const eyeR = s * (0.086 + this.smoothAmp * 0.01);

    drawSpiritEye(
      ctx,
      -eyeSep + eyeShiftX,
      eyeY,
      eyeR,
      eyeR * 1.04,
      this.pal.eyeCore,
      this.pal.eyeGlow,
      this.blinkAmount,
      asleep,
      alive,
    );
    drawSpiritEye(
      ctx,
      eyeSep + eyeShiftX,
      eyeY,
      eyeR,
      eyeR * 1.04,
      this.pal.eyeCore,
      this.pal.eyeGlow,
      this.blinkAmount,
      asleep,
      alive,
    );

    // Delicate glowing tiny owl beak
    const bx = eyeShiftX * 0.55;
    const by = -s * 0.1 + eyeShiftY * 0.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - s * 0.032);
    ctx.lineTo(bx + s * 0.036, by + s * 0.006);
    ctx.lineTo(bx, by + s * 0.052);
    ctx.lineTo(bx - s * 0.036, by + s * 0.006);
    ctx.closePath();
    ctx.fillStyle = rgba(this.pal.eyeGlow, 0.86 * alive);
    ctx.fill();
    ctx.restore();

    ctx.restore();

    if (signal.state === "acting" && typeof signal.progress === "number") {
      drawSpiritActingProgress(
        ctx,
        w * 0.5,
        h * 0.92,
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
