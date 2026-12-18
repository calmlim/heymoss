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

const MOCHI_GLOW: Record<OrbState, Rgb> = {
  idle: rgb(255, 206, 186),
  listening: rgb(255, 168, 182),
  thinking: rgb(196, 181, 253),
  acting: rgb(125, 211, 252),
  waiting_approval: rgb(253, 212, 118),
  privacy_locked: rgb(168, 178, 194),
};

/**
 * 3. Mochi Face — Soft, squishy kawaii cream-peach mochi jelly companion with
 * bouncy drag deformation, rosy blush cheeks, and expressive emotions across
 * idle, listening, thinking, acting, and sleeping states.
 */
export class MochiFaceTheme implements OrbThemePlugin {
  readonly id = "mochi-face";
  readonly name = "Mochi Face";
  readonly chineseName = "软萌麻薯团";
  readonly description =
    "Squishy cream-peach kawaii mochi companion with bouncy physics and expressive cartoon faces";
  readonly badge = "Kawaii";
  readonly category = "character" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private glowCol: Rgb = { ...MOCHI_GLOW.idle };
  private gazeX = 0;
  private gazeY = 0;
  private squashX = 1;
  private squashY = 1;
  private squashVelX = 0;
  private sleepBlend = 0;
  private listenBlend = 0;
  private thinkBlend = 0;
  private actBlend = 0;
  private warnBlend = 0;
  private blinkAmount = 0;
  private nextBlinkAt = 2900;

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
    this.glowCol = lerpRgb(this.glowCol, MOCHI_GLOW[targetState], Math.min(1, dt * 6.5));

    const bStep = Math.min(1, dt * 7.5);
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, bStep);
    this.listenBlend = lerp(this.listenBlend, signal.state === "listening" ? 1 : 0, bStep);
    this.thinkBlend = lerp(this.thinkBlend, signal.state === "thinking" ? 1 : 0, bStep);
    this.actBlend = lerp(this.actBlend, signal.state === "acting" ? 1 : 0, bStep);
    this.warnBlend = lerp(
      this.warnBlend,
      signal.state === "waiting_approval" ? 1 : 0,
      bStep,
    );

    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 10));
    this.gazeY = lerp(this.gazeY, -pointerY, Math.min(1, dt * 10));

    if (!asleep && !reduceMotion && ts >= this.nextBlinkAt) {
      this.nextBlinkAt = ts + 2500 + ((ts * 23) % 3100);
      this.blinkAmount = 1;
    }
    this.blinkAmount = Math.max(0, this.blinkAmount - dt * 10);

    // Bouncy mochi jello spring deformation
    const breathSq = reduceMotion ? 0 : Math.sin(ts * 0.0036) * 0.025;
    const targetSqX =
      1 +
      Math.abs(dragX) * 0.14 -
      Math.abs(dragY) * 0.08 +
      amp * 0.09 +
      breathSq +
      this.sleepBlend * 0.06;
    const acc = (targetSqX - this.squashX) * 58 - this.squashVelX * 7.5;
    this.squashVelX += acc * dt;
    this.squashX = clamp(this.squashX + this.squashVelX * dt, 0.84, 1.2);
    // Preserve volume: squashY is inverse of squashX
    this.squashY = clamp(1 / this.squashX, 0.84, 1.2);

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const bounceY = reduceMotion
      ? 0
      : Math.sin(ts * 0.0036) * dim * 0.015 * (1 - this.sleepBlend * 0.6) -
        amp * dim * 0.032;
    const cx = w / 2 + dragX * dim * 0.032;
    const cy = h / 2 + dim * 0.03 + bounceY + dragY * dim * 0.026;
    const r = dim * 0.315;

    // Warm peach subsurface outer glow
    const halo = ctx.createRadialGradient(cx, cy, r * 0.25, cx, cy, r * 1.48);
    halo.addColorStop(0, rgba(this.glowCol, 0.28 + amp * 0.18));
    halo.addColorStop(0.6, rgba(this.glowCol, 0.09));
    halo.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(clamp(dragX * 0.12, -0.18, 0.18));
    ctx.scale(this.squashX, this.squashY);

    // Mochi bun silhouette (slightly wider & flatter bottom like real mochi)
    const drawMochiPath = () => {
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.96);
      ctx.bezierCurveTo(
        r * 0.72,
        -r * 0.96,
        r * 1.12,
        -r * 0.28,
        r * 1.08,
        r * 0.36,
      );
      ctx.bezierCurveTo(
        r * 1.04,
        r * 0.88,
        r * 0.56,
        r * 0.96,
        0,
        r * 0.96,
      );
      ctx.bezierCurveTo(
        -r * 0.56,
        r * 0.96,
        -r * 1.04,
        r * 0.88,
        -r * 1.08,
        r * 0.36,
      );
      ctx.bezierCurveTo(
        -r * 1.12,
        -r * 0.28,
        -r * 0.72,
        -r * 0.96,
        0,
        -r * 0.96,
      );
      ctx.closePath();
    };

    // Cream-white to warm pastel-peach subsurface gradient
    const bodyG = ctx.createRadialGradient(
      -r * 0.22,
      -r * 0.44,
      r * 0.08,
      0,
      r * 0.12,
      r * 1.2,
    );
    if (this.sleepBlend > 0.65) {
      bodyG.addColorStop(0, "#f1f5f9");
      bodyG.addColorStop(0.55, "#e2d8dc");
      bodyG.addColorStop(1, "#c9bbc2");
    } else {
      bodyG.addColorStop(0, "#fffdf9");
      bodyG.addColorStop(0.55, "#fff2e6");
      bodyG.addColorStop(0.84, "#fddcc8");
      bodyG.addColorStop(1, "#f5bfa9");
    }
    drawMochiPath();
    ctx.fillStyle = bodyG;
    ctx.fill();

    // Soft translucent jelly gloss near top-left
    const gloss = ctx.createRadialGradient(
      -r * 0.36,
      -r * 0.52,
      r * 0.02,
      -r * 0.32,
      -r * 0.48,
      r * 0.36,
    );
    gloss.addColorStop(0, "rgba(255, 255, 255, 0.82)");
    gloss.addColorStop(0.5, "rgba(255, 255, 255, 0.25)");
    gloss.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = gloss;
    ctx.beginPath();
    ctx.ellipse(-r * 0.34, -r * 0.5, r * 0.28, r * 0.14, -0.5, 0, Math.PI * 2);
    ctx.fill();

    // Subtle rim light
    ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
    ctx.lineWidth = Math.max(1, dim * 0.01);
    drawMochiPath();
    ctx.stroke();

    // --- Facial features ---
    const faceX = this.gazeX * r * 0.16;
    const faceY = this.gazeY * r * 0.12 + r * 0.08;
    const ink = "#432820";

    // Rosy pastel blush cheeks
    const blushAlpha = 0.42 + this.listenBlend * 0.22 + amp * 0.16;
    for (const side of [-1, 1] as const) {
      const bx = faceX + side * r * 0.56;
      const by = faceY + r * 0.22;
      const bg = ctx.createRadialGradient(bx, by, 0, bx, by, r * 0.26);
      bg.addColorStop(0, `rgba(255, 130, 146, ${blushAlpha.toFixed(3)})`);
      bg.addColorStop(1, "rgba(255, 130, 146, 0)");
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(bx, by, r * 0.26, 0, Math.PI * 2);
      ctx.fill();
    }

    const eyeGap = r * 0.39;
    const eyeY = faceY + r * 0.02;
    const eyeR = r * 0.12;

    ctx.strokeStyle = ink;
    ctx.fillStyle = ink;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (this.sleepBlend > 0.55) {
      // Sleeping: gentle downward happy crescent eyes
      ctx.lineWidth = Math.max(1.8, r * 0.08);
      for (const side of [-1, 1] as const) {
        ctx.beginPath();
        ctx.arc(
          faceX + side * eyeGap,
          eyeY - r * 0.02,
          eyeR * 1.05,
          0.18 * Math.PI,
          0.82 * Math.PI,
        );
        ctx.stroke();
      }
    } else if (this.actBlend > 0.45) {
      // Acting: energetic "> <" determined expression
      ctx.lineWidth = Math.max(1.8, r * 0.085);
      for (const side of [-1, 1] as const) {
        const ex = faceX + side * eyeGap;
        ctx.beginPath();
        ctx.moveTo(ex - side * eyeR * 0.9, eyeY - eyeR * 0.72);
        ctx.lineTo(ex + side * eyeR * 0.6, eyeY);
        ctx.lineTo(ex - side * eyeR * 0.9, eyeY + eyeR * 0.72);
        ctx.stroke();
      }
    } else {
      // Cute dark glossy round bean eyes
      const openScale = clamp(1 - this.blinkAmount * 0.92, 0.1, 1);
      for (const side of [-1, 1] as const) {
        const ex = faceX + side * eyeGap;
        const eyOffset = this.thinkBlend > 0.35 && side === 1 ? -r * 0.04 : 0;
        const ey = eyeY + eyOffset;
        ctx.save();
        ctx.translate(ex, ey);
        ctx.scale(1, openScale);
        ctx.beginPath();
        ctx.ellipse(0, 0, eyeR * 0.95, eyeR * 1.12, 0, 0, Math.PI * 2);
        ctx.fill();

        // Catchlight sparkles
        if (openScale > 0.35) {
          ctx.fillStyle = "#ffffff";
          ctx.beginPath();
          ctx.arc(-eyeR * 0.28, -eyeR * 0.32, eyeR * 0.36, 0, Math.PI * 2);
          ctx.fill();
          if (this.listenBlend > 0.35) {
            // Secondary starry sparkle when listening
            ctx.beginPath();
            ctx.arc(eyeR * 0.3, eyeR * 0.3, eyeR * 0.2, 0, Math.PI * 2);
            ctx.fill();
          }
          ctx.fillStyle = ink;
        }
        ctx.restore();
      }
    }

    // Mouth expression
    const mouthY = faceY + r * 0.22;
    ctx.lineWidth = Math.max(1.6, r * 0.075);
    if (this.sleepBlend > 0.55) {
      // Tiny calm sleeping mouth + inflating sleep bubble
      ctx.beginPath();
      ctx.arc(faceX, mouthY, r * 0.06, 0, Math.PI * 2);
      ctx.fill();
      const bubScale = reduceMotion ? 0.7 : 0.65 + 0.35 * Math.sin(ts * 0.0028);
      const bubR = r * 0.22 * bubScale;
      ctx.save();
      ctx.fillStyle = "rgba(224, 242, 254, 0.42)";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.72)";
      ctx.lineWidth = Math.max(1, dim * 0.01);
      ctx.beginPath();
      ctx.arc(faceX + r * 0.24, mouthY + r * 0.02, bubR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    } else if (this.listenBlend > 0.35) {
      // Curious open "o" mouth responding to voice amplitude
      const mrX = r * (0.095 + amp * 0.05);
      const mrY = r * (0.085 + amp * 0.11);
      ctx.fillStyle = "#f4728c";
      ctx.beginPath();
      ctx.ellipse(faceX, mouthY + r * 0.03, mrX, mrY, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (this.thinkBlend > 0.35) {
      // Squiggly pondering mouth
      ctx.beginPath();
      ctx.moveTo(faceX - r * 0.14, mouthY + r * 0.03);
      ctx.quadraticCurveTo(faceX - r * 0.05, mouthY - r * 0.06, faceX, mouthY + r * 0.02);
      ctx.quadraticCurveTo(faceX + r * 0.06, mouthY + r * 0.08, faceX + r * 0.14, mouthY);
      ctx.stroke();
    } else {
      // Warm gentle happy smile
      ctx.beginPath();
      ctx.arc(faceX, mouthY - r * 0.06, r * 0.15, 0.18 * Math.PI, 0.82 * Math.PI);
      ctx.stroke();
    }

    ctx.restore(); // end mochi squash transform

    // Floating thinking bubbles or warning badge
    if (this.thinkBlend > 0.35 && !asleep) {
      const floatWave = reduceMotion ? 0 : Math.sin(ts * 0.005) * dim * 0.015;
      const dots: Array<[number, number, number]> = [
        [r * 0.82, -r * 0.65, r * 0.075],
        [r * 1.0, -r * 0.88 + floatWave * 0.6, r * 0.11],
        [r * 1.18, -r * 1.12 + floatWave, r * 0.145],
      ];
      for (const [dx, dy, dr] of dots) {
        ctx.fillStyle = `rgba(255, 252, 248, ${(0.88 * this.thinkBlend).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, dr, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (this.warnBlend > 0.35 && !asleep) {
      ctx.save();
      ctx.fillStyle = `rgba(251, 191, 36, ${this.warnBlend.toFixed(3)})`;
      ctx.font = `700 ${Math.max(10, Math.round(dim * 0.14))}px sans-serif`;
      ctx.fillText("?", cx + r * 0.82, cy - r * 0.72);
      ctx.restore();
    }

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.24,
        signal.progress,
        this.glowCol,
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
