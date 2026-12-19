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

interface MechaCatPalette {
  bodyDark: Rgb;
  holoBody: Rgb;
  visor: Rgb;
  rim: Rgb;
  eyeCore: Rgb;
  eyeGlow: Rgb;
}

const MECHA_CAT_PALETTES: Record<OrbState, MechaCatPalette> = {
  idle: {
    bodyDark: rgb(14, 30, 54),
    holoBody: rgb(62, 206, 246),
    visor: rgb(10, 22, 40),
    rim: rgb(176, 246, 255),
    eyeCore: rgb(236, 254, 255),
    eyeGlow: rgb(56, 230, 255),
  },
  listening: {
    bodyDark: rgb(12, 42, 54),
    holoBody: rgb(54, 242, 218),
    visor: rgb(10, 28, 38),
    rim: rgb(168, 255, 242),
    eyeCore: rgb(242, 255, 252),
    eyeGlow: rgb(48, 250, 220),
  },
  thinking: {
    bodyDark: rgb(26, 24, 62),
    holoBody: rgb(138, 156, 255),
    visor: rgb(16, 16, 44),
    rim: rgb(210, 206, 255),
    eyeCore: rgb(246, 240, 255),
    eyeGlow: rgb(172, 144, 255),
  },
  acting: {
    bodyDark: rgb(12, 36, 66),
    holoBody: rgb(54, 218, 255),
    visor: rgb(10, 24, 46),
    rim: rgb(180, 248, 255),
    eyeCore: rgb(242, 254, 255),
    eyeGlow: rgb(42, 222, 255),
  },
  waiting_approval: {
    bodyDark: rgb(46, 32, 20),
    holoBody: rgb(246, 188, 86),
    visor: rgb(34, 22, 14),
    rim: rgb(255, 232, 162),
    eyeCore: rgb(255, 252, 224),
    eyeGlow: rgb(255, 190, 56),
  },
  privacy_locked: {
    bodyDark: rgb(20, 26, 40),
    holoBody: rgb(96, 118, 146),
    visor: rgb(16, 20, 32),
    rim: rgb(146, 166, 190),
    eyeCore: rgb(174, 186, 202),
    eyeGlow: rgb(130, 150, 176),
  },
};

/**
 * 30. Mecha Cat — Seamless sculpted holographic icy-cyan cyber-cat spirit
 * with unified Fresnel body-and-limb silhouette (zero overlapping capsule
 * seams), subtle internal cyber joint accents, reactive holo-ears, dark visor
 * with neon eyes, and a graceful swaying light tail.
 */
export class MechaCatTheme implements OrbThemePlugin {
  readonly id = "mecha-cat";
  readonly name = "Mecha Cat";
  readonly chineseName = "赛博光猫";
  readonly description =
    "Frameless holographic icy-cyan cyber-cat spirit with seamless Fresnel silhouette, holo-ears, and eye-tracking visor";
  readonly badge = "Cyber";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0.4;
  private blinkTimer = 3.1;
  private blinkAmount = 0;
  private pal: MechaCatPalette = {
    bodyDark: { ...MECHA_CAT_PALETTES.idle.bodyDark },
    holoBody: { ...MECHA_CAT_PALETTES.idle.holoBody },
    visor: { ...MECHA_CAT_PALETTES.idle.visor },
    rim: { ...MECHA_CAT_PALETTES.idle.rim },
    eyeCore: { ...MECHA_CAT_PALETTES.idle.eyeCore },
    eyeGlow: { ...MECHA_CAT_PALETTES.idle.eyeGlow },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private gazeX = 0;
  private gazeY = 0;
  private tailTrail = 0;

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
    const tp = MECHA_CAT_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.holoBody = lerpRgb(this.pal.holoBody, tp.holoBody, k);
    this.pal.visor = lerpRgb(this.pal.visor, tp.visor, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.eyeCore = lerpRgb(this.pal.eyeCore, tp.eyeCore, k);
    this.pal.eyeGlow = lerpRgb(this.pal.eyeGlow, tp.eyeGlow, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5.5));
    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 12));
    this.gazeY = lerp(this.gazeY, pointerY, Math.min(1, dt * 12));
    this.tailTrail = lerp(this.tailTrail, -dragX * 0.85, Math.min(1, dt * 6.5));

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (2.0 + this.smoothAmp * 2.6 + (signal.state === "acting" ? 1.4 : 0)) *
      (1 - this.sleepBlend * 0.72);
    this.phase += dt * rate;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 2.8 + (ts % 2500) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.13 ? Math.sin((this.blinkTimer / 0.13) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const hoverY = reduceMotion ? 0 : Math.sin(this.phase) * dim * 0.024;
    const cx = w * 0.53 + pointerX * dim * 0.028 + dragX * dim * 0.024;
    const cy = h * 0.52 + hoverY + pointerY * dim * 0.018 + dragY * dim * 0.022;
    const s = dim * 0.43;

    drawSoftGlowSpot(ctx, cx, cy, dim * 0.38, this.pal.holoBody, 0.15 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.84, this.phase * 0.48, this.pal.eyeGlow, 5, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(clamp(pointerX * 0.1 + dragX * 0.18, -0.24, 0.24));

    // --- 1. Graceful swaying holographic S-curve cat tail ---
    const tailWag =
      (reduceMotion ? 0 : Math.sin(this.phase * 1.45) * s * (0.12 + this.smoothAmp * 0.07)) +
      this.tailTrail * s * 0.2;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-s * 0.24, s * 0.36);
    ctx.bezierCurveTo(
      -s * 0.62,
      s * 0.42,
      -s * 0.72 + tailWag * 0.5,
      s * 0.06,
      -s * 0.76 + tailWag,
      -s * 0.16,
    );
    ctx.strokeStyle = rgba(this.pal.holoBody, 0.38 * alive);
    ctx.lineWidth = Math.max(2.6, dim * 0.056);
    ctx.lineCap = "round";
    ctx.stroke();

    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba(this.pal.rim, 0.84 * alive);
    ctx.lineWidth = Math.max(0.8, dim * 0.012);
    ctx.shadowColor = rgba(this.pal.eyeGlow, 0.85 * alive);
    ctx.shadowBlur = Math.max(2, dim * 0.045);
    ctx.stroke();

    ctx.fillStyle = rgba(this.pal.eyeCore, 0.92 * alive);
    ctx.beginPath();
    ctx.arc(-s * 0.76 + tailWag, -s * 0.16, Math.max(1.2, dim * 0.018), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // --- 2. Unified seamless sculpted floating cat body + tucked paws (zero capsule seams!) ---
    const pawBob = reduceMotion ? 0 : Math.sin(this.phase + 0.6) * s * 0.018;
    const buildBody = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.22, s * 0.1);
      // Left hip down to left hind paw
      ctx.bezierCurveTo(-s * 0.36, s * 0.26, -s * 0.34, s * 0.54, -s * 0.24, s * 0.68);
      ctx.bezierCurveTo(-s * 0.16, s * 0.76, -s * 0.06, s * 0.7, -s * 0.06, s * 0.58);
      // Gentle arch between hind paws
      ctx.quadraticCurveTo(s * 0.02, s * 0.54, s * 0.08, s * 0.58);
      // Right hind paw
      ctx.bezierCurveTo(s * 0.1, s * 0.72, s * 0.24, s * 0.72, s * 0.28, s * 0.56);
      // Right tucked hovering forepaw silhouette bulging smoothly out
      ctx.bezierCurveTo(s * 0.4, s * 0.48 + pawBob, s * 0.38, s * 0.26, s * 0.22, s * 0.1);
      ctx.closePath();
    };

    const bodyFill = ctx.createRadialGradient(0, s * 0.32, s * 0.04, 0, s * 0.38, s * 0.48);
    bodyFill.addColorStop(0, rgba(this.pal.holoBody, 0.44 * alive));
    bodyFill.addColorStop(0.7, rgba(this.pal.bodyDark, 0.46));
    bodyFill.addColorStop(1, rgba(this.pal.rim, 0.36 * alive));

    renderFresnelWisp(ctx, buildBody, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.36,
      innerFill: bodyFill,
      fresnelColor: this.pal.holoBody,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.76,
    });

    // Subtle open-ended holographic cyber-joint contour lines & tucked paw curve (no closed seams!)
    ctx.save();
    buildBody();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, 0, s * 0.27, s * 0.18, this.pal.eyeGlow, (0.48 + this.smoothAmp * 0.22) * alive, true);
    // Crisp chest energy core
    ctx.beginPath();
    ctx.moveTo(0, s * 0.2);
    ctx.lineTo(s * 0.065, s * 0.27);
    ctx.lineTo(0, s * 0.33);
    ctx.lineTo(-s * 0.065, s * 0.27);
    ctx.closePath();
    ctx.fillStyle = rgba(this.pal.eyeCore, (0.8 + this.smoothAmp * 0.18) * alive);
    ctx.fill();

    // Minimalist open holographic shoulder/hip accent arcs & tiny glowing joint dots
    ctx.strokeStyle = rgba(this.pal.rim, 0.46 * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.0085);
    ctx.lineCap = "round";
    ctx.beginPath();
    // Cute tucked front paw suggestion arcs
    ctx.moveTo(-s * 0.14, s * 0.34);
    ctx.quadraticCurveTo(-s * 0.06, s * 0.46 + pawBob, -s * 0.02, s * 0.42 + pawBob);
    ctx.moveTo(s * 0.16, s * 0.34);
    ctx.quadraticCurveTo(s * 0.24, s * 0.46 - pawBob, s * 0.28, s * 0.4 - pawBob);
    ctx.stroke();

    // Subtle glowing hip/shoulder cyber-dot nodes
    ctx.fillStyle = rgba(this.pal.rim, 0.62 * alive);
    for (const [jx, jy] of [
      [-0.2, 0.44],
      [0.2, 0.44],
    ] as const) {
      ctx.beginPath();
      ctx.arc(s * jx, s * jy, Math.max(0.9, dim * 0.011), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // --- 3. Holographic cat head + reactive pointed ears ---
    const earTwitch = reduceMotion ? 0 : Math.sin(this.phase * 2.1) * s * (0.018 + this.smoothAmp * 0.032);
    const buildHead = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.42, -s * 0.68 - earTwitch);
      ctx.quadraticCurveTo(-s * 0.2, -s * 0.52, -s * 0.12, -s * 0.48);
      ctx.quadraticCurveTo(0, -s * 0.52, s * 0.12, -s * 0.48);
      ctx.quadraticCurveTo(s * 0.2, -s * 0.52, s * 0.42, -s * 0.68 + earTwitch * 0.6);
      ctx.bezierCurveTo(s * 0.52, -s * 0.36, s * 0.52, s * 0.02, s * 0.32, s * 0.16);
      ctx.quadraticCurveTo(0, s * 0.25, -s * 0.32, s * 0.16);
      ctx.bezierCurveTo(-s * 0.52, s * 0.02, -s * 0.52, -s * 0.36, -s * 0.42, -s * 0.68 - earTwitch);
      ctx.closePath();
    };
    const headFill = ctx.createRadialGradient(0, -s * 0.22, s * 0.06, 0, -s * 0.18, s * 0.62);
    headFill.addColorStop(0, rgba(this.pal.holoBody, 0.4 * alive));
    headFill.addColorStop(0.7, rgba(this.pal.bodyDark, 0.5));
    headFill.addColorStop(1, rgba(this.pal.rim, 0.42 * alive));

    renderFresnelWisp(ctx, buildHead, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.44,
      innerFill: headFill,
      fresnelColor: this.pal.holoBody,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.82,
    });

    // Inner glowing holo ear triangles
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const sgn of [-1, 1] as const) {
      const tw = sgn < 0 ? -earTwitch : earTwitch * 0.6;
      ctx.beginPath();
      ctx.moveTo(sgn * s * 0.36, -s * 0.56 + tw);
      ctx.lineTo(sgn * s * 0.21, -s * 0.42);
      ctx.lineTo(sgn * s * 0.36, -s * 0.34);
      ctx.closePath();
      ctx.fillStyle = rgba(this.pal.eyeGlow, (0.48 + this.smoothAmp * 0.28) * alive);
      ctx.fill();
    }
    ctx.restore();

    // Sleek glossy dark glass visor mask
    ctx.beginPath();
    ctx.moveTo(-s * 0.34, -s * 0.28);
    ctx.quadraticCurveTo(-s * 0.14, -s * 0.36, 0, -s * 0.28);
    ctx.quadraticCurveTo(s * 0.14, -s * 0.36, s * 0.34, -s * 0.28);
    ctx.bezierCurveTo(s * 0.43, -s * 0.12, s * 0.38, s * 0.08, s * 0.22, s * 0.12);
    ctx.quadraticCurveTo(0, s * 0.18, -s * 0.22, s * 0.12);
    ctx.bezierCurveTo(-s * 0.38, s * 0.08, -s * 0.43, -s * 0.12, -s * 0.34, -s * 0.28);
    ctx.closePath();
    ctx.fillStyle = rgba(this.pal.visor, 0.78);
    ctx.fill();
    ctx.strokeStyle = rgba(this.pal.rim, 0.52 * alive);
    ctx.lineWidth = Math.max(0.75, dim * 0.009);
    ctx.stroke();

    // Neon glowing cat eyes + cute 'w' smile + delicate holo whiskers
    const eyeShiftX = this.gazeX * s * 0.068;
    const eyeShiftY = this.gazeY * s * 0.048;
    const eyeY = -s * 0.12 + eyeShiftY;
    const eyeSep = s * 0.17;
    const eyeRx = s * 0.092;
    const eyeRy = s * (signal.state === "thinking" ? 0.058 : 0.078);

    drawSpiritEye(
      ctx,
      -eyeSep + eyeShiftX,
      eyeY,
      eyeRx,
      eyeRy,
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
      eyeRx,
      eyeRy,
      this.pal.eyeCore,
      this.pal.eyeGlow,
      this.blinkAmount,
      asleep,
      alive,
    );

    const mx = eyeShiftX * 0.65;
    const my = s * 0.02 + eyeShiftY * 0.5;
    ctx.save();
    ctx.strokeStyle = rgba(this.pal.eyeCore, 0.88 * alive);
    ctx.lineWidth = Math.max(1.0, dim * 0.012);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.shadowColor = rgba(this.pal.eyeGlow, 0.85 * alive);
    ctx.shadowBlur = Math.max(2, dim * 0.03);
    ctx.beginPath();
    ctx.moveTo(mx - s * 0.072, my);
    ctx.quadraticCurveTo(mx - s * 0.036, my + s * 0.052, mx, my + s * 0.008);
    ctx.quadraticCurveTo(mx + s * 0.036, my + s * 0.052, mx + s * 0.072, my);
    ctx.stroke();

    ctx.lineWidth = Math.max(0.7, dim * 0.008);
    ctx.strokeStyle = rgba(this.pal.rim, 0.58 * alive);
    for (const sgn of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(sgn * s * 0.41, -s * 0.04);
      ctx.lineTo(sgn * s * 0.56, -s * 0.07);
      ctx.moveTo(sgn * s * 0.41, s * 0.03);
      ctx.lineTo(sgn * s * 0.54, s * 0.04);
      ctx.stroke();
    }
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
