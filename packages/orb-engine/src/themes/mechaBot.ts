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
  roundedRectPath,
  type Rgb,
} from "./shared.js";

const MECHA_LED_COLORS: Record<OrbState, Rgb> = {
  idle: rgb(56, 224, 248),
  listening: rgb(45, 240, 210),
  thinking: rgb(164, 150, 255),
  acting: rgb(34, 211, 238),
  waiting_approval: rgb(251, 191, 36),
  privacy_locked: rgb(110, 128, 148),
};

/**
 * 1. Mecha Bot — Cute-futuristic matte-titanium capsule robot head with a
 * glossy dark visor, glowing cyan LED eyes, spring-physics antenna, and
 * 3-band voice equalizer.
 */
export class MechaBotTheme implements OrbThemePlugin {
  readonly id = "mecha-bot";
  readonly name = "Mecha Bot";
  readonly chineseName = "桌面小机甲";
  readonly description =
    "Matte-titanium capsule robot with glowing LED visor eyes and spring-physics antenna";
  readonly badge = "Bot";
  readonly category = "character" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private ledColor: Rgb = { ...MECHA_LED_COLORS.idle };
  private gazeX = 0;
  private gazeY = 0;
  private antennaAngle = 0;
  private antennaVel = 0;
  private sleepBlend = 0;
  private listenBlend = 0;
  private thinkBlend = 0;
  private actBlend = 0;
  private blinkAmount = 0;
  private nextBlinkAt = 2400;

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
    const colorStep = Math.min(1, dt * 7);
    this.ledColor = lerpRgb(this.ledColor, MECHA_LED_COLORS[targetState], colorStep);

    const blendStep = Math.min(1, dt * 8);
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, blendStep);
    this.listenBlend = lerp(
      this.listenBlend,
      signal.state === "listening" ? 1 : 0,
      blendStep,
    );
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      blendStep,
    );
    this.actBlend = lerp(
      this.actBlend,
      signal.state === "acting" ? 1 : 0,
      blendStep,
    );

    // Smooth eye gaze + subtle natural blinking
    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 11));
    this.gazeY = lerp(this.gazeY, -pointerY, Math.min(1, dt * 11));

    if (!asleep && !reduceMotion && ts >= this.nextBlinkAt) {
      this.nextBlinkAt = ts + 2600 + ((ts * 17) % 2800);
      this.blinkAmount = 1;
    }
    this.blinkAmount = Math.max(0, this.blinkAmount - dt * 9.5);

    // Spring-damper physics on top antenna driven by drag inertia & sound
    const targetAntenna =
      -dragX * 0.65 +
      (reduceMotion ? 0 : Math.sin(ts * 0.0032) * (0.06 + amp * 0.24));
    const springAcc = (targetAntenna - this.antennaAngle) * 42 - this.antennaVel * 6.5;
    this.antennaVel += springAcc * dt;
    this.antennaAngle = clamp(this.antennaAngle + this.antennaVel * dt, -0.75, 0.75);

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.03;
    const bob = reduceMotion
      ? 0
      : Math.sin(ts * 0.0028) * dim * 0.014 * (1 - this.sleepBlend * 0.6);
    const cy = h / 2 + dim * 0.045 + bob + dragY * dim * 0.025;
    const headRx = dim * 0.305 * (1 + amp * 0.035);
    const headRy = dim * 0.275 * (1 - amp * 0.02);

    // Soft cyan ambient underglow
    const aura = ctx.createRadialGradient(
      cx,
      cy + headRy * 0.15,
      headRx * 0.2,
      cx,
      cy + headRy * 0.15,
      headRx * 1.48,
    );
    aura.addColorStop(0, rgba(this.ledColor, 0.24 + amp * 0.2));
    aura.addColorStop(0.55, rgba(this.ledColor, 0.08));
    aura.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy + headRy * 0.12, headRx * 1.48, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(clamp(dragX * 0.1 + this.gazeX * 0.04, -0.16, 0.16));

    // --- 1. Top spring antenna ---
    const antBaseY = -headRy * 0.94;
    const antLen = dim * 0.125;
    ctx.save();
    ctx.translate(0, antBaseY);
    ctx.rotate(this.antennaAngle);

    // Antenna socket collar
    ctx.fillStyle = "#64748b";
    roundedRectPath(ctx, -dim * 0.032, -dim * 0.015, dim * 0.064, dim * 0.028, dim * 0.01);
    ctx.fill();

    // Metallic stem
    const stemGrad = ctx.createLinearGradient(-dim * 0.012, 0, dim * 0.012, 0);
    stemGrad.addColorStop(0, "#64748b");
    stemGrad.addColorStop(0.5, "#e2e8f0");
    stemGrad.addColorStop(1, "#475569");
    ctx.strokeStyle = stemGrad;
    ctx.lineWidth = Math.max(1.8, dim * 0.02);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(0, -dim * 0.008);
    ctx.lineTo(0, -antLen);
    ctx.stroke();

    // Glowing orb tip
    const tipR = dim * (0.034 + amp * 0.012 + this.listenBlend * 0.008);
    ctx.save();
    ctx.shadowColor = rgba(this.ledColor, 0.95);
    ctx.shadowBlur = dim * (0.08 + amp * 0.06);
    const tipGrad = ctx.createRadialGradient(
      -tipR * 0.3,
      -antLen - tipR * 0.35,
      tipR * 0.1,
      0,
      -antLen,
      tipR,
    );
    tipGrad.addColorStop(0, "#ffffff");
    tipGrad.addColorStop(0.45, rgba(this.ledColor, 0.98));
    tipGrad.addColorStop(1, rgba(this.ledColor, 0.72));
    ctx.fillStyle = tipGrad;
    ctx.beginPath();
    ctx.arc(0, -antLen, tipR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // --- 2. Side ear pods with glowing trim ---
    for (const side of [-1, 1] as const) {
      const earW = headRx * 0.19;
      const earH = headRy * 0.62;
      const earX = side < 0 ? -headRx - earW * 0.55 : headRx - earW * 0.45;
      const earY = -earH * 0.45;

      const earGrad = ctx.createLinearGradient(0, earY, 0, earY + earH);
      earGrad.addColorStop(0, "#94a3b8");
      earGrad.addColorStop(0.5, "#475569");
      earGrad.addColorStop(1, "#1e293b");
      ctx.fillStyle = earGrad;
      roundedRectPath(ctx, earX, earY, earW, earH, earW * 0.45);
      ctx.fill();

      // Glowing outer ear accent strip
      const stripW = earW * 0.34;
      const stripX = side < 0 ? earX + earW * 0.12 : earX + earW - stripW - earW * 0.12;
      ctx.save();
      ctx.fillStyle = rgba(this.ledColor, 0.72 + amp * 0.25);
      ctx.shadowColor = rgba(this.ledColor, 0.75);
      ctx.shadowBlur = dim * 0.035;
      roundedRectPath(
        ctx,
        stripX,
        earY + earH * 0.2,
        stripW,
        earH * 0.6,
        stripW * 0.5,
      );
      ctx.fill();
      ctx.restore();
    }

    // --- 3. Matte-titanium rounded capsule head shell ---
    const shellGrad = ctx.createRadialGradient(
      -headRx * 0.28,
      -headRy * 0.55,
      headRx * 0.12,
      0,
      headRy * 0.1,
      headRx * 1.18,
    );
    shellGrad.addColorStop(0, "#f8fafc");
    shellGrad.addColorStop(0.36, "#dce5ef");
    shellGrad.addColorStop(0.76, "#8fa0b5");
    shellGrad.addColorStop(1, "#445266");

    ctx.fillStyle = shellGrad;
    ctx.beginPath();
    ctx.ellipse(0, 0, headRx, headRy, 0, 0, Math.PI * 2);
    ctx.fill();

    // Subtle specular rim & top crest seam
    ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
    ctx.lineWidth = Math.max(1, dim * 0.012);
    ctx.beginPath();
    ctx.ellipse(0, 0, headRx - dim * 0.006, headRy - dim * 0.006, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Forehead panel seam curve
    ctx.strokeStyle = "rgba(30, 41, 59, 0.22)";
    ctx.lineWidth = Math.max(1, dim * 0.009);
    ctx.beginPath();
    ctx.arc(0, headRy * 0.18, headRx * 0.86, -Math.PI * 0.78, -Math.PI * 0.22);
    ctx.stroke();

    // --- 4. Curved obsidian LED visor screen ---
    const visorW = headRx * 1.54;
    const visorH = headRy * 1.12;
    const visorX = -visorW / 2;
    const visorY = -visorH * 0.48;
    const visorR = visorH * 0.46;

    // Outer recessed bezel
    ctx.fillStyle = "#1e293b";
    roundedRectPath(
      ctx,
      visorX - dim * 0.012,
      visorY - dim * 0.012,
      visorW + dim * 0.024,
      visorH + dim * 0.024,
      visorR + dim * 0.012,
    );
    ctx.fill();

    const visorGrad = ctx.createLinearGradient(0, visorY, 0, visorY + visorH);
    visorGrad.addColorStop(0, "#0b111c");
    visorGrad.addColorStop(0.55, "#0f172a");
    visorGrad.addColorStop(1, "#060b14");
    ctx.fillStyle = visorGrad;
    roundedRectPath(ctx, visorX, visorY, visorW, visorH, visorR);
    ctx.fill();

    // Inner visor cyan rim reflection
    ctx.strokeStyle = rgba(this.ledColor, 0.26 + this.actBlend * 0.25);
    ctx.lineWidth = Math.max(1, dim * 0.009);
    roundedRectPath(ctx, visorX, visorY, visorW, visorH, visorR);
    ctx.stroke();

    // Clip LED facial graphics inside visor
    ctx.save();
    roundedRectPath(ctx, visorX, visorY, visorW, visorH, visorR);
    ctx.clip();

    const eyeShiftX = this.gazeX * visorW * 0.085;
    const eyeShiftY = this.gazeY * visorH * 0.095;
    const eyeGap = visorW * 0.22;
    const eyeBaseY = visorY + visorH * (0.49 - this.listenBlend * 0.07) + eyeShiftY;
    const eyeW = visorW * 0.175;
    const blinkScale = clamp(1 - this.blinkAmount * 0.9, 0.1, 1);
    const sleepSquint = clamp(1 - this.sleepBlend * 0.86, 0.14, 1);
    const actFocus = 1 - this.actBlend * 0.16;
    const eyeH = visorH * 0.34 * blinkScale * sleepSquint * actFocus;

    ctx.save();
    ctx.shadowColor = rgba(this.ledColor, 0.95);
    ctx.shadowBlur = dim * 0.065;
    ctx.fillStyle = rgba(this.ledColor, 0.96 - this.sleepBlend * 0.35);

    if (this.thinkBlend > 0.35 && !asleep) {
      // Thinking mode: rotating segmented optical rings
      for (const side of [-1, 1] as const) {
        const ex = side * eyeGap + eyeShiftX;
        const r = visorH * 0.15;
        ctx.strokeStyle = rgba(this.ledColor, 0.92);
        ctx.lineWidth = Math.max(1.8, dim * 0.022);
        ctx.lineCap = "round";
        const spin = ts * 0.006 * side;
        ctx.beginPath();
        ctx.arc(ex, eyeBaseY, r, spin, spin + Math.PI * 1.35);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(ex, eyeBaseY, r * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Standard / listening / acting / sleeping glowing capsule LED eyes
      for (const side of [-1, 1] as const) {
        const ex = side * eyeGap + eyeShiftX;
        roundedRectPath(
          ctx,
          ex - eyeW / 2,
          eyeBaseY - eyeH / 2,
          eyeW,
          Math.max(2, eyeH),
          Math.min(eyeW, Math.max(2, eyeH)) * 0.48,
        );
        ctx.fill();

        // Crisp inner white core shine when awake
        if (this.sleepBlend < 0.5 && eyeH > dim * 0.03) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
          ctx.beginPath();
          ctx.arc(
            ex - eyeW * 0.16,
            eyeBaseY - eyeH * 0.18,
            Math.max(1, eyeW * 0.14),
            0,
            Math.PI * 2,
          );
          ctx.fill();
          ctx.fillStyle = rgba(this.ledColor, 0.96 - this.sleepBlend * 0.35);
        }
      }
    }

    // Listening mode: 3-band animated LED voice equalizer bar at visor bottom
    if (this.listenBlend > 0.06 && !asleep) {
      const bars = [b0, b1, b2, b1, b0];
      const barW = visorW * 0.055;
      const barGap = visorW * 0.032;
      const totalW = bars.length * barW + (bars.length - 1) * barGap;
      const startX = -totalW / 2 + eyeShiftX * 0.3;
      const barCenterY = visorY + visorH * 0.8;
      ctx.fillStyle = rgba(this.ledColor, 0.92 * this.listenBlend);
      for (let i = 0; i < bars.length; i += 1) {
        const energy = clamp(bars[i] ?? 0.1, 0.08, 1);
        const bh = visorH * (0.06 + energy * 0.2) * this.listenBlend;
        roundedRectPath(
          ctx,
          startX + i * (barW + barGap),
          barCenterY - bh / 2,
          barW,
          bh,
          barW * 0.5,
        );
        ctx.fill();
      }
    }
    ctx.restore();

    // Curved glass glare highlight across top-left of visor
    const glareGrad = ctx.createLinearGradient(visorX, visorY, visorX, visorY + visorH * 0.55);
    glareGrad.addColorStop(0, "rgba(255, 255, 255, 0.24)");
    glareGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.04)");
    glareGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glareGrad;
    ctx.beginPath();
    ctx.ellipse(
      -visorW * 0.12,
      visorY + visorH * 0.1,
      visorW * 0.52,
      visorH * 0.34,
      -0.12,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.restore(); // end visor clip

    // Subtle chin reflection dot
    ctx.fillStyle = "rgba(15, 23, 42, 0.32)";
    ctx.beginPath();
    ctx.arc(headRx * 0.56, headRy * 0.58, Math.max(1.2, dim * 0.015), 0, Math.PI * 2);
    ctx.fill();

    // Sleep Z indicator
    if (this.sleepBlend > 0.45) {
      ctx.save();
      const floatOff = reduceMotion ? 0 : Math.sin(ts * 0.0024) * dim * 0.018;
      ctx.fillStyle = rgba(this.ledColor, 0.65 * this.sleepBlend);
      ctx.font = `600 ${Math.max(8, Math.round(dim * 0.085))}px ui-monospace, monospace`;
      ctx.fillText("z", headRx * 0.66, -headRy * 0.72 + floatOff);
      ctx.restore();
    }

    ctx.restore();

    // Outer execution progress ring
    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        Math.max(headRx, headRy) * 1.24,
        signal.progress,
        this.ledColor,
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
