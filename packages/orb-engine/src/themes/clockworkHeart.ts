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

const BALANCE_GLOW: Record<OrbState, Rgb> = {
  idle: rgb(56, 206, 255),
  listening: rgb(45, 232, 204),
  thinking: rgb(168, 136, 255),
  acting: rgb(34, 224, 252),
  waiting_approval: rgb(251, 186, 46),
  privacy_locked: rgb(100, 116, 139),
};

/**
 * 23. Clockwork Heart — Swiss luxury steampunk tourbillon watch movement under
 * sapphire glass, featuring precisely meshing brass & steel gears, ruby jewel
 * bearings, and an oscillating luminous cyan tourbillon balance wheel.
 */
export class ClockworkHeartTheme implements OrbThemePlugin {
  readonly id = "clockwork-heart";
  readonly name = "Clockwork Heart";
  readonly chineseName = "陀飞轮表芯";
  readonly description =
    "Precision Swiss tourbillon watch movement with meshing brass & steel gears, rubies, and balance wheel";
  readonly badge = "Mech";
  readonly category = "western" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private gearPhase = 0;
  private escapementPhase = 0;
  private balanceCol: Rgb = { ...BALANCE_GLOW.idle };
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

  private drawGear(
    ctx: CanvasRenderingContext2D,
    gx: number,
    gy: number,
    outerR: number,
    teeth: number,
    rotation: number,
    metal: "brass" | "steel",
    spokes = 5,
  ): void {
    const innerR = outerR * 0.82;
    const rimInner = outerR * 0.64;
    const hubR = outerR * 0.26;

    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(rotation);

    // Build toothed gear perimeter
    ctx.beginPath();
    const step = (Math.PI * 2) / teeth;
    for (let i = 0; i < teeth; i += 1) {
      const a0 = i * step;
      const a1 = a0 + step * 0.22;
      const a2 = a0 + step * 0.52;
      const a3 = a0 + step * 0.74;
      const p0x = Math.cos(a0) * innerR;
      const p0y = Math.sin(a0) * innerR;
      if (i === 0) ctx.moveTo(p0x, p0y);
      else ctx.lineTo(p0x, p0y);
      ctx.lineTo(Math.cos(a1) * outerR, Math.sin(a1) * outerR);
      ctx.lineTo(Math.cos(a2) * outerR, Math.sin(a2) * outerR);
      ctx.lineTo(Math.cos(a3) * innerR, Math.sin(a3) * innerR);
    }
    ctx.closePath();

    // Carve inner cutout with evenodd rule for skeletonized watchmaking look
    ctx.moveTo(rimInner, 0);
    ctx.arc(0, 0, rimInner, 0, Math.PI * 2, true);

    const g = ctx.createLinearGradient(-outerR, -outerR, outerR, outerR);
    if (metal === "brass") {
      g.addColorStop(0, "#f5d790");
      g.addColorStop(0.5, "#b98d44");
      g.addColorStop(1, "#6f4e1c");
    } else {
      g.addColorStop(0, "#f1f5f9");
      g.addColorStop(0.5, "#94a3b8");
      g.addColorStop(1, "#475569");
    }
    ctx.fillStyle = g;
    ctx.fill("evenodd");

    ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
    ctx.lineWidth = Math.max(0.7, outerR * 0.045);
    ctx.stroke();

    // Skeletonized spokes
    ctx.strokeStyle = metal === "brass" ? "#d6af64" : "#cbd5e1";
    ctx.lineWidth = Math.max(1.2, outerR * 0.11);
    for (let i = 0; i < spokes; i += 1) {
      const a = (i / spokes) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * hubR * 0.7, Math.sin(a) * hubR * 0.7);
      ctx.lineTo(Math.cos(a) * rimInner * 1.04, Math.sin(a) * rimInner * 1.04);
      ctx.stroke();
    }

    // Center metallic hub + jewel ruby bearing
    ctx.fillStyle = metal === "brass" ? "#e4c27c" : "#e2e8f0";
    ctx.beginPath();
    ctx.arc(0, 0, hubR, 0, Math.PI * 2);
    ctx.fill();

    const rubyG = ctx.createRadialGradient(
      -hubR * 0.25,
      -hubR * 0.25,
      0,
      0,
      0,
      hubR * 0.58,
    );
    rubyG.addColorStop(0, "#fda4af");
    rubyG.addColorStop(0.5, "#e11d48");
    rubyG.addColorStop(1, "#881337");
    ctx.fillStyle = rubyG;
    ctx.beginPath();
    ctx.arc(0, 0, hubR * 0.56, 0, Math.PI * 2);
    ctx.fill();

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
    this.balanceCol = lerpRgb(
      this.balanceCol,
      BALANCE_GLOW[targetState],
      Math.min(1, dt * 7),
    );
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );

    const speed =
      (reduceMotion ? 0.15 : 1) *
      (0.55 + this.thinkBlend * 1.9 + this.smoothAmp * 1.6) *
      (1 - this.sleepBlend * 0.96);
    this.gearPhase += dt * speed * 0.72;
    this.escapementPhase += dt * speed * 7.2;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.024;
    const cy = h / 2 + dragY * dim * 0.024;
    const caseR = dim * 0.36;
    const dialR = caseR * 0.87;
    const alive = 1 - this.sleepBlend * 0.7;

    // Warm antique-gold + cyan tourbillon underglow
    const aura = ctx.createRadialGradient(cx, cy, dialR * 0.35, cx, cy, caseR * 1.38);
    aura.addColorStop(0, rgba(this.balanceCol, (0.2 + this.smoothAmp * 0.18) * alive));
    aura.addColorStop(0.55, "rgba(185, 141, 68, 0.14)");
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, caseR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Luxury brushed-gold watch case bezel ---
    const bezelG = ctx.createLinearGradient(
      cx - caseR,
      cy - caseR,
      cx + caseR,
      cy + caseR,
    );
    bezelG.addColorStop(0, "#fae5b2");
    bezelG.addColorStop(0.28, "#b98d44");
    bezelG.addColorStop(0.55, "#593e18");
    bezelG.addColorStop(0.82, "#d8b268");
    bezelG.addColorStop(1, "#4a3212");
    ctx.fillStyle = bezelG;
    ctx.beginPath();
    ctx.arc(cx, cy, caseR, 0, Math.PI * 2);
    ctx.fill();

    // Inner recessed movement cavity
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, dialR, 0, Math.PI * 2);
    ctx.clip();

    const plateG = ctx.createRadialGradient(cx, cy, dialR * 0.1, cx, cy, dialR);
    plateG.addColorStop(0, "#1c202a");
    plateG.addColorStop(0.75, "#11141c");
    plateG.addColorStop(1, "#090b10");
    ctx.fillStyle = plateG;
    ctx.fillRect(cx - dialR, cy - dialR, dialR * 2, dialR * 2);

    // Subtle circular Geneva-stripe plate grooves
    ctx.strokeStyle = "rgba(255, 255, 255, 0.045)";
    ctx.lineWidth = Math.max(0.8, dim * 0.008);
    for (const s of [0.35, 0.58, 0.78]) {
      ctx.beginPath();
      ctx.arc(cx, cy, dialR * s, 0, Math.PI * 2);
      ctx.stroke();
    }

    // --- 2. Precisely meshing steel & brass gears ---
    // Large upper-right brushed steel mainspring barrel gear
    this.drawGear(
      ctx,
      cx + dialR * 0.28,
      cy - dialR * 0.24,
      dialR * 0.44,
      14,
      this.gearPhase,
      "steel",
      6,
    );
    // Mid-left brass center drive wheel (meshing counter-clockwise)
    this.drawGear(
      ctx,
      cx - dialR * 0.34,
      cy - dialR * 0.06,
      dialR * 0.38,
      12,
      -this.gearPhase * (14 / 12) + 0.18,
      "brass",
      5,
    );
    // Upper-left small steel pinion gear
    this.drawGear(
      ctx,
      cx - dialR * 0.14,
      cy - dialR * 0.52,
      dialR * 0.23,
      9,
      this.gearPhase * (12 / 9),
      "steel",
      4,
    );
    // Right-lower brass fourth wheel
    this.drawGear(
      ctx,
      cx + dialR * 0.46,
      cy + dialR * 0.32,
      dialR * 0.25,
      10,
      -this.gearPhase * 1.4,
      "brass",
      5,
    );

    // --- 3. Glowing cyan Tourbillon Balance Wheel at 6 o'clock ---
    const tbX = cx + dialR * 0.02;
    const tbY = cy + dialR * 0.36;
    const tbR = dialR * 0.34;
    const balanceSwing = Math.sin(this.escapementPhase) * 0.95;

    ctx.save();
    ctx.translate(tbX, tbY);

    // Luminous hairspring cyan glow
    const hairGlow = ctx.createRadialGradient(0, 0, 0, 0, 0, tbR * 1.25);
    hairGlow.addColorStop(0, rgba(this.balanceCol, (0.65 + this.smoothAmp * 0.3) * alive));
    hairGlow.addColorStop(0.55, rgba(this.balanceCol, 0.22 * alive));
    hairGlow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = hairGlow;
    ctx.beginPath();
    ctx.arc(0, 0, tbR * 1.25, 0, Math.PI * 2);
    ctx.fill();

    // Spiral luminous hairspring coil
    ctx.save();
    ctx.rotate(balanceSwing);
    ctx.strokeStyle = rgba(this.balanceCol, 0.92 * alive);
    ctx.lineWidth = Math.max(0.9, dim * 0.009);
    ctx.beginPath();
    for (let i = 0; i <= 42; i += 1) {
      const a = (i / 42) * Math.PI * 5.2;
      const sr = tbR * 0.14 + (i / 42) * tbR * 0.56;
      const sx = Math.cos(a) * sr;
      const sy = Math.sin(a) * sr;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.stroke();

    // Outer oscillating tourbillon balance wheel rim & crossbar
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = Math.max(1.5, dim * 0.018);
    ctx.beginPath();
    ctx.arc(0, 0, tbR * 0.88, 0, Math.PI * 2);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-tbR * 0.86, 0);
    ctx.lineTo(tbR * 0.86, 0);
    ctx.stroke();

    // Center ruby jewel cap on tourbillon
    ctx.fillStyle = "#e11d48";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.8, tbR * 0.2), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.restore();

    // --- 4. Skeletonized brass watch bridge & delicate hands ---
    const bridgeG = ctx.createLinearGradient(cx - dialR, cy, cx + dialR, cy);
    bridgeG.addColorStop(0, "#7c5b28");
    bridgeG.addColorStop(0.5, "#f0d38c");
    bridgeG.addColorStop(1, "#7c5b28");
    ctx.strokeStyle = bridgeG;
    ctx.lineWidth = Math.max(1.8, dim * 0.022);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(cx - dialR * 0.78, cy + dialR * 0.08);
    ctx.quadraticCurveTo(cx, cy - dialR * 0.08, cx + dialR * 0.78, cy + dialR * 0.12);
    ctx.stroke();

    // Subtle pointer-guided luminous golden watch hand
    const handAngle =
      Math.hypot(pointerX, pointerY) > 0.1
        ? Math.atan2(-pointerY, pointerX)
        : this.gearPhase * 0.45 - Math.PI / 3;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(handAngle);
    ctx.strokeStyle = "#fef3c7";
    ctx.lineWidth = Math.max(1.4, dim * 0.014);
    ctx.beginPath();
    ctx.moveTo(-dialR * 0.16, 0);
    ctx.lineTo(dialR * 0.62, 0);
    ctx.stroke();
    ctx.fillStyle = "#f5d790";
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(2, dim * 0.026), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Sapphire watch crystal anti-reflective dome glare
    const crystal = ctx.createRadialGradient(
      cx - dialR * 0.34,
      cy - dialR * 0.38,
      dialR * 0.02,
      cx - dialR * 0.3,
      cy - dialR * 0.34,
      dialR * 0.58,
    );
    crystal.addColorStop(0, "rgba(255, 255, 255, 0.44)");
    crystal.addColorStop(0.45, "rgba(186, 230, 253, 0.1)");
    crystal.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = crystal;
    ctx.beginPath();
    ctx.ellipse(cx - dialR * 0.3, cy - dialR * 0.36, dialR * 0.44, dialR * 0.2, -0.58, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end dial clip

    // Outer chamfer highlight
    ctx.strokeStyle = "rgba(255, 248, 220, 0.48)";
    ctx.lineWidth = Math.max(1, dim * 0.011);
    ctx.beginPath();
    ctx.arc(cx, cy, caseR - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        caseR * 1.12,
        signal.progress,
        this.balanceCol,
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
