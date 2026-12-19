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

interface MechaDogPalette {
  bodyDark: Rgb;
  amberMist: Rgb;
  fresnelGold: Rgb;
  rim: Rgb;
  eyeCore: Rgb;
  collar: Rgb;
}

const MECHA_DOG_PALETTES: Record<OrbState, MechaDogPalette> = {
  idle: {
    bodyDark: rgb(52, 30, 14),
    amberMist: rgb(228, 152, 66),
    fresnelGold: rgb(255, 198, 96),
    rim: rgb(255, 236, 178),
    eyeCore: rgb(255, 254, 238),
    collar: rgb(255, 244, 196),
  },
  listening: {
    bodyDark: rgb(42, 40, 18),
    amberMist: rgb(242, 186, 78),
    fresnelGold: rgb(255, 224, 108),
    rim: rgb(255, 248, 192),
    eyeCore: rgb(255, 255, 244),
    collar: rgb(164, 254, 228),
  },
  thinking: {
    bodyDark: rgb(44, 26, 56),
    amberMist: rgb(196, 144, 228),
    fresnelGold: rgb(226, 172, 255),
    rim: rgb(242, 220, 255),
    eyeCore: rgb(255, 248, 255),
    collar: rgb(255, 232, 176),
  },
  acting: {
    bodyDark: rgb(22, 40, 56),
    amberMist: rgb(104, 196, 238),
    fresnelGold: rgb(128, 226, 255),
    rim: rgb(206, 248, 255),
    eyeCore: rgb(248, 255, 255),
    collar: rgb(255, 232, 162),
  },
  waiting_approval: {
    bodyDark: rgb(58, 28, 18),
    amberMist: rgb(248, 138, 62),
    fresnelGold: rgb(255, 182, 74),
    rim: rgb(255, 224, 154),
    eyeCore: rgb(255, 252, 232),
    collar: rgb(255, 242, 168),
  },
  privacy_locked: {
    bodyDark: rgb(28, 26, 36),
    amberMist: rgb(118, 114, 130),
    fresnelGold: rgb(146, 142, 160),
    rim: rgb(170, 168, 182),
    eyeCore: rgb(192, 190, 204),
    collar: rgb(156, 154, 168),
  },
};

/**
 * 31. Mecha Dog — Seamless sculpted warm amber-gold glowing ghost puppy
 * with unified bounding Fresnel torso & legs (zero capsule overlap seams!),
 * recessed far legs for depth, soft drooping translucent ears, glowing collar
 * pendant, and a joyfully wagging upright light tail.
 */
export class MechaDogTheme implements OrbThemePlugin {
  readonly id = "mecha-dog";
  readonly name = "Mecha Dog";
  readonly chineseName = "赛博光犬";
  readonly description =
    "Frameless warm amber-gold glowing ghost puppy with seamless Fresnel silhouette, floppy ears, and wagging light tail";
  readonly badge = "Pup";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0.35;
  private blinkTimer = 2.9;
  private blinkAmount = 0;
  private pal: MechaDogPalette = {
    bodyDark: { ...MECHA_DOG_PALETTES.idle.bodyDark },
    amberMist: { ...MECHA_DOG_PALETTES.idle.amberMist },
    fresnelGold: { ...MECHA_DOG_PALETTES.idle.fresnelGold },
    rim: { ...MECHA_DOG_PALETTES.idle.rim },
    eyeCore: { ...MECHA_DOG_PALETTES.idle.eyeCore },
    collar: { ...MECHA_DOG_PALETTES.idle.collar },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private gazeX = 0;
  private gazeY = 0;
  private headTilt = 0;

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
    const { pointerX, pointerY, dragX, dragY, amp } = readSignalMotion(signal);

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    const tp = MECHA_DOG_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.amberMist = lerpRgb(this.pal.amberMist, tp.amberMist, k);
    this.pal.fresnelGold = lerpRgb(this.pal.fresnelGold, tp.fresnelGold, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.eyeCore = lerpRgb(this.pal.eyeCore, tp.eyeCore, k);
    this.pal.collar = lerpRgb(this.pal.collar, tp.collar, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5.5));
    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 12));
    this.gazeY = lerp(this.gazeY, pointerY, Math.min(1, dt * 12));
    const thinkTilt = signal.state === "thinking" ? 0.16 : 0;
    this.headTilt = lerp(
      this.headTilt,
      clamp(pointerX * 0.12 + dragX * 0.18 + thinkTilt, -0.26, 0.26),
      Math.min(1, dt * 7),
    );

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (2.4 + this.smoothAmp * 3.6 + (signal.state === "listening" ? 1.8 : 0)) *
      (1 - this.sleepBlend * 0.78);
    this.phase += dt * rate;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 2.6 + (ts % 2400) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.13 ? Math.sin((this.blinkTimer / 0.13) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const bounceY = reduceMotion ? 0 : Math.sin(this.phase * 1.1) * dim * 0.022 * (1 - this.sleepBlend * 0.75);
    const cx = w * 0.5 + pointerX * dim * 0.028 + dragX * dim * 0.024;
    const cy = h * 0.53 + bounceY + pointerY * dim * 0.018 + dragY * dim * 0.022;
    const s = dim * 0.43;

    drawSoftGlowSpot(ctx, cx, cy, dim * 0.42, this.pal.fresnelGold, 0.16 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.84, this.phase * 0.48, this.pal.fresnelGold, 5, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);

    const runStep = reduceMotion ? 0 : Math.sin(this.phase * 1.45) * s * 0.045 * (1 - this.sleepBlend * 0.8);

    // --- 1. Happily wagging upright curved light tail ---
    const tailWag = reduceMotion ? 0 : Math.sin(this.phase * 2.9) * (0.24 + this.smoothAmp * 0.22);
    ctx.save();
    ctx.translate(s * 0.44, s * 0.16);
    ctx.rotate(tailWag);
    const buildTail = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.04, s * 0.04);
      ctx.bezierCurveTo(s * 0.14, -s * 0.04, s * 0.25, -s * 0.2, s * 0.24, -s * 0.36);
      ctx.bezierCurveTo(s * 0.14, -s * 0.26, s * 0.05, -s * 0.12, -s * 0.05, -s * 0.04);
      ctx.closePath();
    };
    const tailG = ctx.createLinearGradient(0, 0, s * 0.24, -s * 0.34);
    tailG.addColorStop(0, rgba(this.pal.amberMist, 0.42 * alive));
    tailG.addColorStop(1, rgba(this.pal.rim, 0.72 * alive));
    renderFresnelWisp(ctx, buildTail, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.3,
      innerFill: tailG,
      fresnelColor: this.pal.fresnelGold,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.55,
    });
    ctx.restore();

    // --- 2. Subtle recessed far-side legs (peeking cleanly behind seamless body) ---
    const drawFarPaw = (x0: number, y0: number, x1: number, y1: number) => {
      const build = () => {
        ctx.beginPath();
        ctx.moveTo(x0 - s * 0.06, y0);
        ctx.quadraticCurveTo(x1 - s * 0.09, y1 + s * 0.04, x1, y1 + s * 0.08);
        ctx.quadraticCurveTo(x1 + s * 0.09, y1 + s * 0.04, x0 + s * 0.06, y0);
        ctx.closePath();
      };
      renderFresnelWisp(ctx, build, {
        darkBase: this.pal.bodyDark,
        darkAlpha: 0.42,
        innerFill: rgba(this.pal.amberMist, 0.28 * alive),
        fresnelColor: this.pal.fresnelGold,
        rimColor: this.pal.rim,
        dim,
        alive: alive * 0.72,
        glowScale: 0.45,
      });
    };
    drawFarPaw(-s * 0.24, s * 0.3, -s * 0.42 - runStep, s * 0.5);
    drawFarPaw(s * 0.34, s * 0.36, s * 0.48 + runStep, s * 0.52);

    // --- 3. Seamless unified playful bounding puppy body + near legs (zero overlap seams!) ---
    const buildBody = () => {
      ctx.beginPath();
      // Left shoulder below collar
      ctx.moveTo(-s * 0.28, s * 0.14);
      // Smoothly flowing into leaping front-left paw
      ctx.bezierCurveTo(-s * 0.36, s * 0.28, -s * 0.3, s * 0.46, -s * 0.24 + runStep, s * 0.6);
      ctx.bezierCurveTo(-s * 0.18 + runStep, s * 0.7, -s * 0.06 + runStep, s * 0.66, -s * 0.06 + runStep * 0.4, s * 0.52);
      // Graceful curved puppy underbelly
      ctx.bezierCurveTo(s * 0.04, s * 0.46, s * 0.22, s * 0.44, s * 0.3, s * 0.48);
      // Flowing seamlessly into springy near hind leg
      ctx.bezierCurveTo(s * 0.36, s * 0.64 - runStep * 0.5, s * 0.54, s * 0.66 - runStep * 0.5, s * 0.54, s * 0.48 - runStep * 0.3);
      // Rounded puppy rump & back sweeping cleanly up to neck
      ctx.bezierCurveTo(s * 0.56, s * 0.22, s * 0.44, s * 0.08, s * 0.2, s * 0.08);
      ctx.quadraticCurveTo(-s * 0.04, s * 0.08, -s * 0.28, s * 0.14);
      ctx.closePath();
    };

    const bodyFill = ctx.createRadialGradient(s * 0.08, s * 0.28, s * 0.04, s * 0.08, s * 0.32, s * 0.56);
    bodyFill.addColorStop(0, rgba(this.pal.amberMist, 0.46 * alive));
    bodyFill.addColorStop(0.68, rgba(this.pal.bodyDark, 0.42));
    bodyFill.addColorStop(1, rgba(this.pal.fresnelGold, 0.44 * alive));

    renderFresnelWisp(ctx, buildBody, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.5,
      innerFill: bodyFill,
      fresnelColor: this.pal.fresnelGold,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.76,
    });

    // Subtle open-ended contour glow inside body suggesting thigh & chest volume (zero closed seams!)
    ctx.save();
    buildBody();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, -s * 0.08, s * 0.26, s * 0.24, this.pal.fresnelGold, 0.28 * alive, true);
    ctx.strokeStyle = rgba(this.pal.rim, 0.34 * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.0085);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(s * 0.28, s * 0.22);
    ctx.quadraticCurveTo(s * 0.24, s * 0.36, s * 0.32, s * 0.46);
    ctx.stroke();
    ctx.restore();

    // --- 4. Delicate luminous collar line + tiny glowing round tag ---
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.beginPath();
    ctx.moveTo(-s * 0.26, s * 0.14);
    ctx.quadraticCurveTo(-s * 0.08, s * 0.24, s * 0.16, s * 0.12);
    ctx.strokeStyle = rgba(this.pal.collar, 0.84 * alive);
    ctx.lineWidth = Math.max(1.0, dim * 0.015);
    ctx.lineCap = "round";
    ctx.shadowColor = rgba(this.pal.collar, 0.8 * alive);
    ctx.shadowBlur = Math.max(2, dim * 0.032);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-s * 0.14, s * 0.24, Math.max(1.5, dim * 0.025), 0, Math.PI * 2);
    ctx.fillStyle = rgba(this.pal.eyeCore, 0.94 * alive);
    ctx.fill();
    ctx.restore();

    // --- 5. Endearing sculpted puppy head + long soft drooping translucent ears ---
    ctx.save();
    ctx.translate(-s * 0.1, -s * 0.18);
    ctx.rotate(this.headTilt);

    const earBounce = reduceMotion ? 0 : Math.sin(this.phase * 1.65) * (0.07 + this.smoothAmp * 0.09);

    // Pair of soft, expressive drooping translucent puppy ears
    for (const sgn of [-1, 1] as const) {
      ctx.save();
      ctx.translate(sgn * s * 0.24, -s * 0.2);
      ctx.rotate(sgn * (0.14 - earBounce));
      const buildEar = () => {
        ctx.beginPath();
        ctx.moveTo(-sgn * s * 0.04, 0);
        ctx.bezierCurveTo(sgn * s * 0.22, -s * 0.08, sgn * s * 0.34, s * 0.14, sgn * s * 0.28, s * 0.36);
        ctx.bezierCurveTo(sgn * s * 0.22, s * 0.44, sgn * s * 0.12, s * 0.4, sgn * s * 0.08, s * 0.26);
        ctx.bezierCurveTo(sgn * s * 0.05, s * 0.14, sgn * s * 0.0, s * 0.06, -sgn * s * 0.04, 0);
        ctx.closePath();
      };
      const earFill = ctx.createLinearGradient(0, 0, sgn * s * 0.26, s * 0.36);
      earFill.addColorStop(0, rgba(this.pal.amberMist, 0.46 * alive));
      earFill.addColorStop(0.65, rgba(this.pal.bodyDark, 0.38));
      earFill.addColorStop(1, rgba(this.pal.fresnelGold, 0.56 * alive));
      renderFresnelWisp(ctx, buildEar, {
        darkBase: this.pal.bodyDark,
        darkAlpha: 0.34,
        innerFill: earFill,
        fresnelColor: this.pal.fresnelGold,
        rimColor: this.pal.rim,
        dim,
        alive,
        glowScale: 0.58,
      });
      ctx.restore();
    }

    // Soft sculpted puppy head (rounded crown + gentle tapered dog cheeks)
    const buildHead = () => {
      ctx.beginPath();
      ctx.moveTo(0, -s * 0.32);
      ctx.bezierCurveTo(s * 0.27, -s * 0.32, s * 0.35, -s * 0.1, s * 0.33, s * 0.08);
      ctx.bezierCurveTo(s * 0.3, s * 0.24, s * 0.15, s * 0.31, -s * 0.02, s * 0.31);
      ctx.bezierCurveTo(-s * 0.22, s * 0.31, -s * 0.36, s * 0.22, -s * 0.35, s * 0.06);
      ctx.bezierCurveTo(-s * 0.34, -s * 0.12, -s * 0.26, -s * 0.32, 0, -s * 0.32);
      ctx.closePath();
    };
    const headFill = ctx.createRadialGradient(-s * 0.04, -s * 0.06, s * 0.04, 0, 0, s * 0.38);
    headFill.addColorStop(0, rgba(this.pal.fresnelGold, 0.44 * alive));
    headFill.addColorStop(0.58, rgba(this.pal.amberMist, 0.4 * alive));
    headFill.addColorStop(1, rgba(this.pal.bodyDark, 0.46));

    renderFresnelWisp(ctx, buildHead, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.38,
      innerFill: headFill,
      fresnelColor: this.pal.fresnelGold,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.72,
    });

    // Soft warm muzzle cushion sheen
    drawSoftGlowSpot(ctx, -s * 0.04, s * 0.11, s * 0.17, this.pal.rim, 0.3 * alive, true);

    // Bright joyful golden-white eyes
    const gx = this.gazeX * s * 0.06;
    const gy = this.gazeY * s * 0.04;
    const eyeY = -s * 0.03 + gy;

    drawSpiritEye(
      ctx,
      -s * 0.165 + gx,
      eyeY,
      s * 0.058,
      s * 0.068,
      this.pal.eyeCore,
      this.pal.fresnelGold,
      this.blinkAmount,
      asleep,
      alive,
    );
    drawSpiritEye(
      ctx,
      s * 0.105 + gx,
      eyeY,
      s * 0.062,
      s * 0.072,
      this.pal.eyeCore,
      this.pal.fresnelGold,
      this.blinkAmount,
      asleep,
      alive,
    );

    // Cute shiny puppy nose + cheerful open smile
    const nx = -s * 0.035 + gx * 0.7;
    const ny = s * 0.07 + gy * 0.5;
    ctx.save();
    ctx.fillStyle = rgba(this.pal.eyeCore, 0.94 * alive);
    ctx.shadowColor = rgba(this.pal.fresnelGold, 0.85 * alive);
    ctx.shadowBlur = Math.max(2, dim * 0.025);
    ctx.beginPath();
    ctx.ellipse(nx, ny, s * 0.054, s * 0.036, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = rgba(this.pal.eyeCore, 0.9 * alive);
    ctx.lineWidth = Math.max(1.0, dim * 0.0115);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(nx - s * 0.095, ny + s * 0.042);
    ctx.quadraticCurveTo(nx - s * 0.04, ny + s * 0.105, nx, ny + s * 0.07);
    ctx.quadraticCurveTo(nx + s * 0.04, ny + s * 0.105, nx + s * 0.095, ny + s * 0.042);
    ctx.stroke();

    // Cheerful subtle glowing tongue curve
    ctx.beginPath();
    ctx.ellipse(nx, ny + s * 0.11, s * 0.032, s * 0.028, 0, 0, Math.PI * 2);
    ctx.fillStyle = rgba(this.pal.rim, 0.62 * alive);
    ctx.fill();
    ctx.restore();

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
