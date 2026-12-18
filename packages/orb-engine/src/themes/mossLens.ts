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

const LENS_IRIS_COLORS: Record<OrbState, Rgb> = {
  idle: rgb(239, 68, 68), // Signature MOSS crimson optic
  listening: rgb(45, 212, 191),
  thinking: rgb(129, 140, 248),
  acting: rgb(34, 211, 238),
  waiting_approval: rgb(245, 158, 11),
  privacy_locked: rgb(71, 85, 105),
};

/**
 * 5. MOSS Lens — Precision sci-fi supercomputer optical lens with machined
 * dark-titanium housing, 6 articulating mechanical iris aperture blades
 * (closing completely into a shutter during privacy sleep), multi-coated glass
 * reflections, and a tracking crimson/cyan laser pupil.
 */
export class MossLensTheme implements OrbThemePlugin {
  readonly id = "moss-lens";
  readonly name = "MOSS Lens";
  readonly chineseName = "机械光圈瞳";
  readonly description =
    "Machined titanium AI optical camera lens with 6 articulating iris blades and crimson core";
  readonly badge = "Optic";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private irisCol: Rgb = { ...LENS_IRIS_COLORS.idle };
  private apertureOpen = 0.62;
  private barrelSpin = 0;
  private focusX = 0;
  private focusY = 0;
  private smoothAmp = 0;
  private listenBlend = 0;
  private sleepBlend = 0;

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
    this.irisCol = lerpRgb(
      this.irisCol,
      LENS_IRIS_COLORS[targetState],
      Math.min(1, dt * 7),
    );
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.listenBlend = lerp(
      this.listenBlend,
      signal.state === "listening" ? 1 : 0,
      Math.min(1, dt * 7),
    );
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.focusX = lerp(this.focusX, pointerX, Math.min(1, dt * 10));
    this.focusY = lerp(this.focusY, -pointerY, Math.min(1, dt * 10));

    // Mechanical aperture opening by state (0 = completely shuttered, 1 = wide open)
    let targetOpen = 0.62;
    if (asleep) {
      targetOpen = 0.02;
    } else if (signal.state === "listening") {
      targetOpen = clamp(0.7 + this.smoothAmp * 0.28, 0.55, 0.96);
    } else if (signal.state === "thinking") {
      targetOpen =
        0.52 + (reduceMotion ? 0 : Math.sin(ts * 0.0055) * 0.18);
    } else if (signal.state === "acting") {
      targetOpen = 0.78;
    } else if (signal.state === "waiting_approval") {
      targetOpen = 0.58 + (reduceMotion ? 0 : Math.sin(ts * 0.009) * 0.08);
    }
    this.apertureOpen = lerp(this.apertureOpen, targetOpen, Math.min(1, dt * 8));

    const spinRate =
      asleep || reduceMotion
        ? 0
        : signal.state === "thinking"
          ? 1.25
          : signal.state === "acting"
            ? 0.75
            : 0.12;
    this.barrelSpin += dt * spinRate;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.024;
    const cy = h / 2 + dragY * dim * 0.024;
    const outerR = dim * 0.355;

    // Subtle crimson/state glow behind metal housing
    const halo = ctx.createRadialGradient(cx, cy, outerR * 0.65, cx, cy, outerR * 1.38);
    halo.addColorStop(0, rgba(this.irisCol, 0.22 * (1 - this.sleepBlend * 0.75) + this.smoothAmp * 0.14));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Machined dark-titanium outer lens barrel ---
    const barrelG = ctx.createLinearGradient(
      cx - outerR,
      cy - outerR,
      cx + outerR,
      cy + outerR,
    );
    barrelG.addColorStop(0, "#94a3b8");
    barrelG.addColorStop(0.22, "#334155");
    barrelG.addColorStop(0.52, "#151923");
    barrelG.addColorStop(0.82, "#475569");
    barrelG.addColorStop(1, "#0f172a");
    ctx.fillStyle = barrelG;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR, 0, Math.PI * 2);
    ctx.fill();

    // Fine precision knurling / tick marks on outer metal bezel
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.barrelSpin * 0.35);
    const tickCount = 36;
    for (let i = 0; i < tickCount; i += 1) {
      const a = (i / tickCount) * Math.PI * 2;
      const major = i % 6 === 0;
      const r0 = outerR * (major ? 0.87 : 0.9);
      const r1 = outerR * 0.96;
      ctx.strokeStyle = major
        ? "rgba(226, 232, 240, 0.48)"
        : "rgba(148, 163, 184, 0.22)";
      ctx.lineWidth = Math.max(0.8, dim * (major ? 0.008 : 0.005));
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();

    // Specular chamfer highlight ring
    ctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
    ctx.lineWidth = Math.max(1, dim * 0.01);
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 0.985, 0, Math.PI * 2);
    ctx.stroke();

    // Recessed inner housing ring
    const housingR = outerR * 0.83;
    const recessG = ctx.createRadialGradient(cx, cy, housingR * 0.3, cx, cy, housingR);
    recessG.addColorStop(0, "#05070c");
    recessG.addColorStop(0.8, "#10141f");
    recessG.addColorStop(1, "#273142");
    ctx.fillStyle = recessG;
    ctx.beginPath();
    ctx.arc(cx, cy, housingR, 0, Math.PI * 2);
    ctx.fill();

    // --- 2. Optical glass cavity & crimson/cyan AI laser pupil ---
    const glassR = outerR * 0.66;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, housingR * 0.98, 0, Math.PI * 2);
    ctx.clip();

    // Deep multi-coated optical glass interior
    const px = cx + this.focusX * glassR * 0.22;
    const py = cy + this.focusY * glassR * 0.22;

    const cavityG = ctx.createRadialGradient(px, py, glassR * 0.05, cx, cy, glassR * 1.1);
    cavityG.addColorStop(0, rgba(this.irisCol, 0.45 * (1 - this.sleepBlend)));
    cavityG.addColorStop(0.45, "rgba(18, 28, 48, 0.96)");
    cavityG.addColorStop(1, "rgba(4, 6, 12, 1)");
    ctx.fillStyle = cavityG;
    ctx.beginPath();
    ctx.arc(cx, cy, housingR, 0, Math.PI * 2);
    ctx.fill();

    // Concentric optical lens reflection rings
    for (const ringScale of [0.76, 0.56, 0.38]) {
      ctx.strokeStyle = rgba(
        ringScale > 0.6 ? rgb(56, 189, 248) : this.irisCol,
        (ringScale > 0.6 ? 0.22 : 0.32) * (1 - this.sleepBlend * 0.8),
      );
      ctx.lineWidth = Math.max(1, dim * 0.008);
      ctx.beginPath();
      ctx.arc(
        cx + this.focusX * glassR * (0.26 - ringScale * 0.2),
        cy + this.focusY * glassR * (0.26 - ringScale * 0.2),
        glassR * ringScale,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    }

    // Glowing MOSS core laser eye
    if (this.apertureOpen > 0.06) {
      const coreR = glassR * (0.24 + this.smoothAmp * 0.08);
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      const glowG = ctx.createRadialGradient(px, py, 0, px, py, coreR * 2.2);
      glowG.addColorStop(0, "rgba(255, 245, 245, 0.96)");
      glowG.addColorStop(0.28, rgba(this.irisCol, 0.92));
      glowG.addColorStop(0.65, rgba(this.irisCol, 0.28));
      glowG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glowG;
      ctx.beginPath();
      ctx.arc(px, py, coreR * 2.2, 0, Math.PI * 2);
      ctx.fill();

      // Secondary cyan anti-reflective optical lens flare opposite to cursor
      const flareX = cx - this.focusX * glassR * 0.24 - glassR * 0.16;
      const flareY = cy - this.focusY * glassR * 0.24 - glassR * 0.16;
      const flareG = ctx.createRadialGradient(
        flareX,
        flareY,
        0,
        flareX,
        flareY,
        glassR * 0.32,
      );
      flareG.addColorStop(0, "rgba(103, 232, 249, 0.45)");
      flareG.addColorStop(1, "rgba(103, 232, 249, 0)");
      ctx.fillStyle = flareG;
      ctx.beginPath();
      ctx.arc(flareX, flareY, glassR * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // --- 3. Six articulating mechanical iris aperture blades ---
    const bladeCount = 6;
    const holeR = glassR * clamp(this.apertureOpen * 0.92, 0.01, 0.94);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.barrelSpin * 0.55 + (1 - this.apertureOpen) * 0.55);

    for (let i = 0; i < bladeCount; i += 1) {
      const a0 = (i / bladeCount) * Math.PI * 2;
      const a1 = ((i + 1) / bladeCount) * Math.PI * 2;
      const aMid = a0 + (Math.PI * 2) / bladeCount * 1.15;

      // Inner vertex sits on the iris hole circle; outer edge sweeps around housing
      const ix0 = Math.cos(a0) * holeR;
      const iy0 = Math.sin(a0) * holeR;
      const ix1 = Math.cos(a1) * holeR;
      const iy1 = Math.sin(a1) * holeR;
      const ox1 = Math.cos(a1 + 0.35) * housingR * 1.12;
      const oy1 = Math.sin(a1 + 0.35) * housingR * 1.12;
      const ox2 = Math.cos(aMid + 0.45) * housingR * 1.12;
      const oy2 = Math.sin(aMid + 0.45) * housingR * 1.12;

      const bladeG = ctx.createLinearGradient(ix0, iy0, ox2, oy2);
      bladeG.addColorStop(0, i % 2 === 0 ? "#242b38" : "#1d2430");
      bladeG.addColorStop(0.55, "#151a24");
      bladeG.addColorStop(1, "#333d4f");

      ctx.fillStyle = bladeG;
      ctx.strokeStyle = "rgba(148, 163, 184, 0.28)";
      ctx.lineWidth = Math.max(0.8, dim * 0.007);

      ctx.beginPath();
      ctx.moveTo(ix0, iy0);
      ctx.lineTo(ix1, iy1);
      ctx.lineTo(ox1, oy1);
      ctx.lineTo(ox2, oy2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();

    // Listening audio-meter ring around housing edge
    if (this.listenBlend > 0.05 && !asleep) {
      const segs = 18;
      const bands = [b0, b1, b2];
      ctx.save();
      ctx.translate(cx, cy);
      for (let i = 0; i < segs; i += 1) {
        const a = (i / segs) * Math.PI * 2 - Math.PI / 2;
        const energy = bands[i % 3] ?? 0.1;
        const len = housingR * (0.04 + energy * 0.1) * this.listenBlend;
        ctx.strokeStyle = rgba(this.irisCol, (0.45 + energy * 0.5) * this.listenBlend);
        ctx.lineWidth = Math.max(1.2, dim * 0.012);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * (housingR - len), Math.sin(a) * (housingR - len));
        ctx.lineTo(Math.cos(a) * (housingR * 0.97), Math.sin(a) * (housingR * 0.97));
        ctx.stroke();
      }
      ctx.restore();
    }

    // Outer curved front crystal lens glare crescent
    ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
    ctx.beginPath();
    ctx.ellipse(
      cx - housingR * 0.34,
      cy - housingR * 0.38,
      housingR * 0.42,
      housingR * 0.18,
      -0.68,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.restore(); // end inner cavity clip

    // Crisp inner metal bezel ring
    ctx.strokeStyle = "rgba(203, 213, 225, 0.32)";
    ctx.lineWidth = Math.max(1, dim * 0.011);
    ctx.beginPath();
    ctx.arc(cx, cy, housingR, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        outerR * 1.12,
        signal.progress,
        this.irisCol,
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
