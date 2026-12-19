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

interface BettaPalette {
  bodyDark: Rgb;
  bodyCyan: Rgb;
  finAccent: Rgb;
  rim: Rgb;
  eye: Rgb;
}

const BETTA_PALETTES: Record<OrbState, BettaPalette> = {
  idle: {
    bodyDark: rgb(14, 38, 62),
    bodyCyan: rgb(74, 232, 246),
    finAccent: rgb(232, 134, 234),
    rim: rgb(186, 248, 255),
    eye: rgb(248, 255, 255),
  },
  listening: {
    bodyDark: rgb(12, 48, 58),
    bodyCyan: rgb(58, 248, 218),
    finAccent: rgb(172, 158, 255),
    rim: rgb(174, 255, 240),
    eye: rgb(250, 255, 254),
  },
  thinking: {
    bodyDark: rgb(30, 24, 68),
    bodyCyan: rgb(144, 178, 255),
    finAccent: rgb(242, 144, 252),
    rim: rgb(222, 204, 255),
    eye: rgb(252, 244, 255),
  },
  acting: {
    bodyDark: rgb(14, 38, 70),
    bodyCyan: rgb(56, 220, 255),
    finAccent: rgb(126, 182, 255),
    rim: rgb(182, 246, 255),
    eye: rgb(244, 254, 255),
  },
  waiting_approval: {
    bodyDark: rgb(50, 32, 22),
    bodyCyan: rgb(255, 204, 102),
    finAccent: rgb(252, 126, 120),
    rim: rgb(255, 234, 166),
    eye: rgb(255, 252, 234),
  },
  privacy_locked: {
    bodyDark: rgb(20, 28, 42),
    bodyCyan: rgb(106, 134, 158),
    finAccent: rgb(126, 118, 148),
    rim: rgb(148, 168, 190),
    eye: rgb(178, 190, 204),
  },
};

/**
 * 27. Silk Betta — High-craft frameless ethereal glowing ribbon-fish spirit
 * with translucent Fresnel body and layered additive aurora-silk veil fins.
 */
export class SilkBettaTheme implements OrbThemePlugin {
  readonly id = "silk-betta";
  readonly name = "Silk Betta";
  readonly chineseName = "流光斗鱼";
  readonly description =
    "Frameless ethereal glowing betta fish spirit with layered cyan-magenta aurora silk-veil fins";
  readonly badge = "Silk";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private swimPhase = 0.5;
  private blinkTimer = 3.2;
  private blinkAmount = 0;
  private pal: BettaPalette = {
    bodyDark: { ...BETTA_PALETTES.idle.bodyDark },
    bodyCyan: { ...BETTA_PALETTES.idle.bodyCyan },
    finAccent: { ...BETTA_PALETTES.idle.finAccent },
    rim: { ...BETTA_PALETTES.idle.rim },
    eye: { ...BETTA_PALETTES.idle.eye },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private tailTrail = 0;
  private heading = -0.22;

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
    const tp = BETTA_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.bodyCyan = lerpRgb(this.pal.bodyCyan, tp.bodyCyan, k);
    this.pal.finAccent = lerpRgb(this.pal.finAccent, tp.finAccent, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.eye = lerpRgb(this.pal.eye, tp.eye, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5.5));
    this.tailTrail = lerp(this.tailTrail, dragY * 0.85 - pointerY * 0.25, Math.min(1, dt * 6));
    this.heading = lerp(
      this.heading,
      clamp(-0.22 + pointerY * 0.2 + dragY * 0.24, -0.52, 0.22),
      Math.min(1, dt * 6),
    );

    const swimSpeed =
      (reduceMotion ? 0.2 : 1) *
      (2.1 + this.smoothAmp * 2.6 + (signal.state === "acting" ? 1.6 : 0)) *
      (1 - this.sleepBlend * 0.72);
    this.swimPhase += dt * swimSpeed;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 3.2 + (ts % 2300) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.14 ? Math.sin((this.blinkTimer / 0.14) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const bobY = reduceMotion ? 0 : Math.sin(this.swimPhase * 0.9) * dim * 0.024;
    const cx = w * 0.48 + pointerX * dim * 0.03 + dragX * dim * 0.026;
    const cy = h * 0.52 + bobY + pointerY * dim * 0.02 + dragY * dim * 0.024;

    drawSoftGlowSpot(ctx, cx, cy, dim * 0.38, this.pal.bodyCyan, 0.14 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.86, this.swimPhase * 0.48, this.pal.bodyCyan, 6, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.heading);

    const s = dim * 0.44;
    const sway1 = reduceMotion ? 0 : Math.sin(this.swimPhase) * s * (0.12 + this.smoothAmp * 0.07);
    const sway2 = reduceMotion ? 0 : Math.sin(this.swimPhase - 1.15) * s * (0.19 + this.smoothAmp * 0.09);
    const driftY = this.tailTrail * s * 0.22;

    // Helper for translucent silk veil ribbons with additive glowing edge ribs
    const drawSilkFin = (
      buildPath: () => void,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      ribPts: Array<[number, number, number, number]>,
      accentBoost = 0.52,
    ) => {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      buildPath();
      const g = ctx.createLinearGradient(x0, y0, x1, y1);
      g.addColorStop(0, rgba(this.pal.bodyCyan, 0.52 * alive));
      g.addColorStop(0.5, rgba(this.pal.bodyCyan, 0.32 * alive));
      g.addColorStop(0.82, rgba(this.pal.finAccent, (accentBoost + this.smoothAmp * 0.16) * alive));
      g.addColorStop(1, rgba(this.pal.finAccent, 0.06 * alive));
      ctx.fillStyle = g;
      ctx.fill();

      // Gossamer silk edge shimmer
      ctx.strokeStyle = rgba(this.pal.finAccent, 0.46 * alive);
      ctx.lineWidth = Math.max(0.65, dim * 0.008);
      ctx.stroke();

      // Delicate internal silk veil striations
      ctx.strokeStyle = rgba(this.pal.rim, 0.3 * alive);
      ctx.lineWidth = Math.max(0.55, dim * 0.0065);
      for (const [cx1, cy1, tx, ty] of ribPts) {
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.quadraticCurveTo(cx1, cy1, tx, ty);
        ctx.stroke();
      }
      ctx.restore();
    };

    // --- 1. Sweeping dorsal silk veil ---
    drawSilkFin(
      () => {
        ctx.beginPath();
        ctx.moveTo(-s * 0.24, -s * 0.14);
        ctx.bezierCurveTo(-s * 0.06, -s * 0.62 + sway1 * 0.4, s * 0.3, -s * 0.72 + sway2 * 0.5, s * 0.56, -s * 0.52 + sway2 * 0.75 + driftY * 0.4);
        ctx.bezierCurveTo(s * 0.34, -s * 0.26 + sway1 * 0.35, s * 0.14, -s * 0.1, s * 0.06, -s * 0.04);
        ctx.closePath();
      },
      -s * 0.14,
      -s * 0.1,
      s * 0.54,
      -s * 0.54 + sway2 * 0.6,
      [
        [s * 0.08, -s * 0.42, s * 0.44, -s * 0.48 + sway2 * 0.6],
        [s * 0.14, -s * 0.3, s * 0.38, -s * 0.32 + sway1 * 0.5],
      ],
      0.56,
    );

    // --- 2. Flowing ventral silk fin ---
    drawSilkFin(
      () => {
        ctx.beginPath();
        ctx.moveTo(-s * 0.32, s * 0.14);
        ctx.bezierCurveTo(-s * 0.18, s * 0.54 - sway1 * 0.35, s * 0.14, s * 0.6 - sway2 * 0.4, s * 0.36, s * 0.38 - sway2 * 0.45 + driftY * 0.3);
        ctx.bezierCurveTo(s * 0.14, s * 0.22, -s * 0.04, s * 0.14, -s * 0.08, s * 0.1);
        ctx.closePath();
      },
      -s * 0.2,
      s * 0.12,
      s * 0.34,
      s * 0.44,
      [[s * 0.02, s * 0.38, s * 0.26, s * 0.38]],
      0.46,
    );

    // --- 3. Three overlapping billowing luminous silk-veil tail plumes ---
    drawSilkFin(
      () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.02, -s * 0.02);
        ctx.bezierCurveTo(s * 0.32, -s * 0.32 + sway1 * 0.7, s * 0.68, -s * 0.72 + sway2 * 0.85 + driftY * 0.5, s * 1.04, -s * 0.56 + sway2 + driftY);
        ctx.bezierCurveTo(s * 0.96, -s * 0.28 + sway2 * 0.8 + driftY * 0.45, s * 0.78, -s * 0.14 + sway2 * 0.65, s * 0.86, -s * 0.04 + sway2 * 0.75 + driftY * 0.4);
        ctx.bezierCurveTo(s * 0.56, -s * 0.04 + sway1 * 0.5, s * 0.3, s * 0.02, s * 0.06, s * 0.02);
        ctx.closePath();
      },
      s * 0.04,
      0,
      s * 1.02,
      -s * 0.54 + sway2 + driftY,
      [
        [s * 0.46, -s * 0.36 + sway1, s * 0.94, -s * 0.48 + sway2 + driftY],
        [s * 0.46, -s * 0.22 + sway1, s * 0.84, -s * 0.22 + sway2 * 0.8 + driftY * 0.6],
      ],
      0.64,
    );

    drawSilkFin(
      () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.04, 0.01);
        ctx.bezierCurveTo(s * 0.42, -s * 0.22 + sway1, s * 0.74, -s * 0.16 + sway2 + driftY * 0.7, s * 1.0, s * 0.02 + sway2 * 1.05 + driftY);
        ctx.bezierCurveTo(s * 0.88, s * 0.22 + sway2 * 0.85 + driftY * 0.65, s * 0.64, s * 0.28 + sway2 * 0.6 + driftY * 0.5, s * 0.34, s * 0.16 + sway1 * 0.4);
        ctx.quadraticCurveTo(s * 0.18, s * 0.1, s * 0.04, s * 0.05);
        ctx.closePath();
      },
      s * 0.04,
      0,
      s * 0.98,
      s * 0.04 + sway2 + driftY,
      [[s * 0.5, s * 0.02 + sway1, s * 0.9, s * 0.04 + sway2 + driftY]],
      0.52,
    );

    drawSilkFin(
      () => {
        ctx.beginPath();
        ctx.moveTo(s * 0.02, s * 0.03);
        ctx.bezierCurveTo(s * 0.32, s * 0.32 + sway1 * 0.6, s * 0.62, s * 0.66 + sway2 * 0.8 + driftY * 0.5, s * 0.94, s * 0.48 + sway2 + driftY);
        ctx.bezierCurveTo(s * 0.84, s * 0.24 + sway2 * 0.65, s * 0.6, s * 0.14 + sway1 * 0.5, s * 0.04, s * 0.05);
        ctx.closePath();
      },
      s * 0.04,
      s * 0.02,
      s * 0.92,
      s * 0.46 + sway2 + driftY,
      [[s * 0.46, s * 0.34 + sway1, s * 0.84, s * 0.4 + sway2 + driftY]],
      0.58,
    );

    // --- 4. Glassy Fresnel scale-free spirit fish body ---
    const buildBody = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.8, s * 0.06);
      ctx.bezierCurveTo(-s * 0.66, -s * 0.22, -s * 0.2, -s * 0.25, s * 0.14, 0);
      ctx.bezierCurveTo(-s * 0.12, s * 0.23, -s * 0.58, s * 0.25, -s * 0.8, s * 0.06);
      ctx.closePath();
    };

    const bodyFill = ctx.createRadialGradient(-s * 0.38, -s * 0.04, s * 0.04, -s * 0.3, s * 0.02, s * 0.58);
    bodyFill.addColorStop(0, rgba(this.pal.rim, (0.68 + this.smoothAmp * 0.14) * alive));
    bodyFill.addColorStop(0.5, rgba(this.pal.bodyCyan, 0.48 * alive));
    bodyFill.addColorStop(1, rgba(this.pal.bodyDark, 0.45));

    renderFresnelWisp(ctx, buildBody, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.38,
      innerFill: bodyFill,
      fresnelColor: this.pal.bodyCyan,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.78,
    });

    // Translucent fluttering pectoral fin
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.translate(-s * 0.36, s * 0.08);
    ctx.rotate(Math.sin(this.swimPhase * 1.45) * 0.22);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(s * 0.22, s * 0.02, s * 0.28, s * 0.2);
    ctx.quadraticCurveTo(s * 0.08, s * 0.18, 0, 0);
    ctx.fillStyle = rgba(this.pal.rim, 0.42 * alive);
    ctx.fill();
    ctx.restore();

    // Pure luminous dot eye
    drawSpiritEye(
      ctx,
      -s * 0.58 + pointerX * dim * 0.008,
      s * 0.02 + pointerY * dim * 0.006,
      dim * 0.022,
      dim * 0.022,
      this.pal.eye,
      this.pal.rim,
      this.blinkAmount,
      asleep,
      alive,
    );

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
