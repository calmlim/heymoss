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

const REACTOR_COLORS: Record<OrbState, Rgb> = {
  idle: rgb(56, 212, 255),
  listening: rgb(45, 240, 216),
  thinking: rgb(138, 164, 255),
  acting: rgb(110, 236, 255),
  waiting_approval: rgb(251, 178, 36),
  privacy_locked: rgb(88, 108, 134),
};

/**
 * 9. Arc Reactor — Iron Man JARVIS-inspired holographic reactor orb with
 * dual counter-rotating HUD reticle rings, 10 radial plasma energy coils
 * reactive to 3-band voice frequencies, and a radiant triangular core.
 */
export class ArcReactorTheme implements OrbThemePlugin {
  readonly id = "arc-reactor";
  readonly name = "Arc Reactor";
  readonly chineseName = "全息方舟核";
  readonly description =
    "Holographic arc reactor with counter-rotating HUD reticles, 10 radial coils, and plasma heart";
  readonly badge = "HUD";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private outerSpin = 0;
  private innerSpin = 0;
  private energyCol: Rgb = { ...REACTOR_COLORS.idle };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private thinkBlend = 0;
  private actBlend = 0;
  private parallaxX = 0;
  private parallaxY = 0;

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

  private drawRoundedTriangle(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number,
    rot: number,
  ): void {
    ctx.beginPath();
    for (let i = 0; i < 3; i += 1) {
      const a = rot + Math.PI / 2 + (i * Math.PI * 2) / 3;
      const aNext = rot + Math.PI / 2 + ((i + 1) * Math.PI * 2) / 3;
      const x1 = cx + Math.cos(a) * r;
      const y1 = cy + Math.sin(a) * r;
      const x2 = cx + Math.cos(aNext) * r;
      const y2 = cy + Math.sin(aNext) * r;
      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5;
      if (i === 0) {
        const aPrev = rot + Math.PI / 2 - (Math.PI * 2) / 3;
        const x0 = cx + Math.cos(aPrev) * r;
        const y0 = cy + Math.sin(aPrev) * r;
        ctx.moveTo((x0 + x1) * 0.5, (y0 + y1) * 0.5);
      }
      ctx.quadraticCurveTo(x1, y1, mx, my);
    }
    ctx.closePath();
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
    this.energyCol = lerpRgb(
      this.energyCol,
      REACTOR_COLORS[targetState],
      Math.min(1, dt * 7),
    );
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 14));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 14));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 14));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 14));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.actBlend = lerp(
      this.actBlend,
      signal.state === "acting" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.parallaxX = lerp(this.parallaxX, pointerX, Math.min(1, dt * 9));
    this.parallaxY = lerp(this.parallaxY, -pointerY, Math.min(1, dt * 9));

    const speed =
      (reduceMotion ? 0.15 : 1) *
      (0.35 + this.thinkBlend * 1.85 + this.actBlend * 1.1 + this.smoothAmp * 1.2) *
      (1 - this.sleepBlend * 0.85);
    this.outerSpin += dt * speed * 0.55;
    this.innerSpin -= dt * speed * 0.95;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const r = dim * 0.36;
    const alivePower = 1 - this.sleepBlend * 0.72;

    // Cyan holographic ambient aura
    const aura = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.42);
    aura.addColorStop(0, rgba(this.energyCol, (0.34 + this.smoothAmp * 0.24) * alivePower));
    aura.addColorStop(0.55, rgba(this.energyCol, 0.12 * alivePower));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.42, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Dark machined reactor titanium chassis ---
    const chassisG = ctx.createRadialGradient(
      cx - r * 0.22,
      cy - r * 0.25,
      r * 0.1,
      cx,
      cy,
      r,
    );
    chassisG.addColorStop(0, "#101b2d");
    chassisG.addColorStop(0.75, "#0a101b");
    chassisG.addColorStop(0.92, "#24344c");
    chassisG.addColorStop(1, "#0b111c");
    ctx.fillStyle = chassisG;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // --- 2. Outer HUD reticle bezel ticks & rotating segmented arcs ---
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.outerSpin);

    const tickCount = 40;
    for (let i = 0; i < tickCount; i += 1) {
      const a = (i / tickCount) * Math.PI * 2;
      const major = i % 4 === 0;
      const r0 = r * (major ? 0.87 : 0.9);
      const r1 = r * 0.96;
      ctx.strokeStyle = rgba(
        this.energyCol,
        (major ? 0.65 : 0.26) * alivePower,
      );
      ctx.lineWidth = Math.max(0.8, dim * (major ? 0.0085 : 0.005));
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
      ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
      ctx.stroke();
    }

    // 4 curved outer HUD bracket arcs
    for (let i = 0; i < 4; i += 1) {
      const a0 = (i * Math.PI) / 2 + 0.14;
      const a1 = a0 + Math.PI * 0.34;
      ctx.strokeStyle = rgba(this.energyCol, 0.52 * alivePower);
      ctx.lineWidth = Math.max(1.2, dim * 0.012);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.99, a0, a1);
      ctx.stroke();
    }
    ctx.restore();

    // --- 3. 10 radial glowing plasma energy coils ---
    const coilCount = 10;
    const coilInner = r * 0.52;
    const coilOuter = r * 0.81;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.innerSpin * 0.22);

    // Metallic coil ring track underneath
    ctx.strokeStyle = "rgba(30, 48, 72, 0.88)";
    ctx.lineWidth = coilOuter - coilInner;
    ctx.beginPath();
    ctx.arc(0, 0, (coilInner + coilOuter) * 0.5, 0, Math.PI * 2);
    ctx.stroke();

    for (let i = 0; i < coilCount; i += 1) {
      const a = (i / coilCount) * Math.PI * 2;
      const bandEnergy = this.smoothBands[i % 3] ?? 0;
      const wavePulse = reduceMotion
        ? 0
        : Math.sin(ts * 0.005 + i * 0.63) * 0.12;
      const intensity = clamp(
        (0.68 + bandEnergy * 0.65 + wavePulse + this.actBlend * 0.25) * alivePower,
        0.12,
        1,
      );

      ctx.save();
      ctx.rotate(a);
      const cw = r * 0.145;
      const ch = (coilOuter - coilInner) * (0.86 + bandEnergy * 0.14);
      const cyMid = (coilInner + coilOuter) * 0.5;

      // Dark copper/titanium coil clamp collar
      ctx.fillStyle = "#1c283b";
      roundedRectPath(ctx, -cw * 0.62, cyMid - ch * 0.54, cw * 1.24, ch * 1.08, cw * 0.22);
      ctx.fill();

      // Glowing plasma tube bar
      ctx.save();
      ctx.shadowColor = rgba(this.energyCol, 0.95 * intensity);
      ctx.shadowBlur = dim * (0.045 + bandEnergy * 0.04);
      const tubeG = ctx.createLinearGradient(-cw * 0.45, 0, cw * 0.45, 0);
      tubeG.addColorStop(0, rgba(this.energyCol, 0.85 * intensity));
      tubeG.addColorStop(0.5, `rgba(240, 252, 255, ${(0.96 * intensity).toFixed(3)})`);
      tubeG.addColorStop(1, rgba(this.energyCol, 0.85 * intensity));
      ctx.fillStyle = tubeG;
      roundedRectPath(ctx, -cw * 0.44, cyMid - ch * 0.46, cw * 0.88, ch * 0.92, cw * 0.22);
      ctx.fill();
      ctx.restore();

      ctx.restore();
    }
    ctx.restore();

    // --- 4. Counter-rotating inner tactical HUD ring ---
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.innerSpin);
    ctx.strokeStyle = rgba(this.energyCol, 0.65 * alivePower);
    ctx.lineWidth = Math.max(1, dim * 0.01);
    for (let i = 0; i < 6; i += 1) {
      const a0 = (i * Math.PI) / 3 + 0.08;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.46, a0, a0 + 0.34);
      ctx.stroke();
    }
    ctx.restore();

    // --- 5. Central radiant triangular plasma heart (slight parallax shift) ---
    const coreX = cx + this.parallaxX * r * 0.06;
    const coreY = cy + this.parallaxY * r * 0.06;
    const triR = r * (0.33 + this.smoothAmp * 0.045);

    ctx.save();
    ctx.shadowColor = rgba(this.energyCol, 0.95 * alivePower);
    ctx.shadowBlur = dim * (0.08 + this.smoothAmp * 0.05);

    // Outer glowing triangle frame
    this.drawRoundedTriangle(ctx, coreX, coreY, triR, 0);
    const triFill = ctx.createRadialGradient(coreX, coreY, 0, coreX, coreY, triR);
    triFill.addColorStop(0, `rgba(255, 255, 255, ${(0.96 * alivePower).toFixed(3)})`);
    triFill.addColorStop(0.45, rgba(this.energyCol, 0.88 * alivePower));
    triFill.addColorStop(1, rgba(this.energyCol, 0.25 * alivePower));
    ctx.fillStyle = triFill;
    ctx.fill();

    ctx.strokeStyle = `rgba(235, 252, 255, ${(0.92 * alivePower).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.4, dim * 0.016);
    ctx.stroke();

    // Inner inverted plasma triangle
    this.drawRoundedTriangle(ctx, coreX, coreY, triR * 0.56, 0);
    ctx.fillStyle = `rgba(255, 255, 255, ${(0.9 * alivePower).toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.12,
        signal.progress,
        this.energyCol,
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
