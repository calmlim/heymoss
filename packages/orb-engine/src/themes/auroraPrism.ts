import type { OrbSignalFrame } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawOrbitProgressArc,
  isEffectiveSleep,
  lerp,
  mountCanvas2D,
  readSignalMotion,
  resizeCanvas2D,
  rgb,
  rgba,
  STANDARD_STATE_ACCENTS,
  type Rgb,
} from "./shared.js";

const SPECTRUM_BANDS: ReadonlyArray<Rgb> = [
  rgb(244, 63, 94),   // Red-Rose
  rgb(251, 146, 60),  // Amber-Orange
  rgb(250, 204, 21),  // Gold-Yellow
  rgb(52, 211, 153),  // Emerald-Mint
  rgb(34, 211, 238),  // Cyan
  rgb(96, 165, 250),  // Sapphire Blue
  rgb(192, 132, 252), // Violet
];

/**
 * 18. Aurora Prism — Optical glass dispersion sphere containing a faceted
 * floating diamond crystal that splits an incoming laser beam into a vivid
 * 7-band rainbow aurora spectrum fan tilted interactively by the cursor.
 */
export class AuroraPrismTheme implements OrbThemePlugin {
  readonly id = "aurora-prism";
  readonly name = "Aurora Prism";
  readonly chineseName = "极光棱镜";
  readonly description =
    "Optical crystal diamond prism dispersing a laser beam into a cursor-steered rainbow aurora fan";
  readonly badge = "Prism";
  readonly category = "light" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0;
  private beamTilt = 0;
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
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

    const targetTilt = pointerY * 0.45 + dragY * 0.35;
    this.beamTilt = lerp(this.beamTilt, targetTilt, Math.min(1, dt * 8));
    this.phase +=
      dt *
      (reduceMotion ? 0.2 : 1) *
      (0.8 + this.thinkBlend * 1.8 + this.smoothAmp * 1.5) *
      (1 - this.sleepBlend * 0.8);

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const r = dim * 0.34;
    const alive = 1 - this.sleepBlend * 0.72;

    // --- 1. Incoming white laser + dispersed 7-band rainbow aurora spectrum rays (extend slightly past sphere) ---
    if (alive > 0.2) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const inAngle = Math.PI + 0.44 - this.beamTilt * 0.6;
      const inX = cx + Math.cos(inAngle) * dim * 0.48;
      const inY = cy + Math.sin(inAngle) * dim * 0.48;

      // Incoming crisp white-ice laser beam
      const laserG = ctx.createLinearGradient(inX, inY, cx, cy);
      laserG.addColorStop(0, "rgba(255, 255, 255, 0)");
      laserG.addColorStop(0.55, `rgba(224, 242, 254, ${(0.55 * alive).toFixed(3)})`);
      laserG.addColorStop(1, `rgba(255, 255, 255, ${(0.95 * alive).toFixed(3)})`);
      ctx.strokeStyle = laserG;
      ctx.lineWidth = Math.max(1.4, dim * (0.016 + this.smoothAmp * 0.01));
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(inX, inY);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      // Dispersed 7-band rainbow fan exiting right side (two symmetrical spectral fans like the concept!)
      const fanSpread = 0.52 + this.smoothAmp * 0.28 + this.thinkBlend * 0.14;
      const baseOutAngle = 0.12 + this.beamTilt * 0.7 + Math.sin(this.phase * 0.7) * 0.05;
      const fanLen = dim * (0.48 + this.smoothAmp * 0.06);

      for (let i = 0; i < SPECTRUM_BANDS.length; i += 1) {
        const col = SPECTRUM_BANDS[i]!;
        const t = i / (SPECTRUM_BANDS.length - 1) - 0.5; // -0.5..0.5
        const bandE = this.smoothBands[i % 3] ?? 0;
        const a0 = baseOutAngle + (t - 0.085) * fanSpread;
        const a1 = baseOutAngle + (t + 0.085) * fanSpread;
        const midA = (a0 + a1) * 0.5;
        const tipX = cx + Math.cos(midA) * fanLen;
        const tipY = cy + Math.sin(midA) * fanLen;

        const sg = ctx.createLinearGradient(cx, cy, tipX, tipY);
        sg.addColorStop(0, rgba(col, (0.45 + bandE * 0.35) * alive));
        sg.addColorStop(0.68, rgba(col, (0.34 + bandE * 0.3) * alive));
        sg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(a0) * fanLen, cy + Math.sin(a0) * fanLen);
        ctx.lineTo(cx + Math.cos(a1) * fanLen, cy + Math.sin(a1) * fanLen);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // --- 2. Crystal optical glass sphere shell ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    const sphereBg = ctx.createRadialGradient(
      cx - r * 0.3,
      cy - r * 0.34,
      r * 0.06,
      cx,
      cy,
      r * 1.1,
    );
    sphereBg.addColorStop(0, "rgba(88, 114, 152, 0.58)");
    sphereBg.addColorStop(0.55, "rgba(24, 34, 58, 0.72)");
    sphereBg.addColorStop(1, "rgba(12, 18, 34, 0.88)");
    ctx.fillStyle = sphereBg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // Subtle iridescent internal caustics along glass wall
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const caustG = ctx.createRadialGradient(
      cx + r * 0.35,
      cy + r * 0.25,
      0,
      cx + r * 0.35,
      cy + r * 0.25,
      r * 0.78,
    );
    caustG.addColorStop(0, `rgba(56, 212, 248, ${(0.28 * alive).toFixed(3)})`);
    caustG.addColorStop(0.5, `rgba(192, 132, 252, ${(0.2 * alive).toFixed(3)})`);
    caustG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = caustG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();

    // --- 3. Faceted floating diamond crystal prism at center ---
    const dSize = r * (0.48 + this.smoothAmp * 0.05);
    const sway = reduceMotion
      ? 0
      : Math.sin(this.phase * 0.85) * 0.08 + pointerX * 0.14;
    ctx.save();
    ctx.translate(cx, cy + (reduceMotion ? 0 : Math.sin(this.phase) * r * 0.03));
    ctx.rotate(sway);

    // Diamond vertices (classic brilliant-cut side profile)
    const topL = { x: -dSize * 0.62, y: -dSize * 0.5 };
    const topR = { x: dSize * 0.62, y: -dSize * 0.5 };
    const midL = { x: -dSize * 0.96, y: -dSize * 0.12 };
    const midR = { x: dSize * 0.96, y: -dSize * 0.12 };
    const bot = { x: 0, y: dSize * 0.88 };
    const crownMidL = { x: -dSize * 0.34, y: -dSize * 0.12 };
    const crownMidR = { x: dSize * 0.34, y: -dSize * 0.12 };

    const fillFacet = (
      pts: Array<{ x: number; y: number }>,
      col: string,
    ) => {
      ctx.beginPath();
      ctx.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i]!.x, pts[i]!.y);
      }
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.55)";
      ctx.lineWidth = Math.max(0.7, dim * 0.006);
      ctx.stroke();
    };

    // Crown facets
    fillFacet([topL, topR, crownMidR, crownMidL], "rgba(248, 252, 255, 0.92)");
    fillFacet([topL, crownMidL, midL], "rgba(186, 230, 253, 0.84)");
    fillFacet([topR, midR, crownMidR], "rgba(221, 214, 254, 0.84)");
    // Pavilion facets with subtle spectral fire tint
    fillFacet([midL, crownMidL, bot], "rgba(125, 211, 252, 0.78)");
    fillFacet([crownMidL, crownMidR, bot], "rgba(240, 249, 255, 0.88)");
    fillFacet([crownMidR, midR, bot], "rgba(196, 181, 253, 0.78)");

    // Sparkling internal refraction star point
    if (alive > 0.3) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.9 * alive).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(-dSize * 0.18, -dSize * 0.24, Math.max(1.2, dSize * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Top-left crystal sphere glare
    const glare = ctx.createRadialGradient(
      cx - r * 0.34,
      cy - r * 0.38,
      r * 0.02,
      cx - r * 0.3,
      cy - r * 0.34,
      r * 0.54,
    );
    glare.addColorStop(0, "rgba(255, 255, 255, 0.72)");
    glare.addColorStop(0.45, "rgba(255, 255, 255, 0.16)");
    glare.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.3, cy - r * 0.35, r * 0.4, r * 0.2, -0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end sphere clip

    // Iridescent glass sphere rim
    const rimG = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    rimG.addColorStop(0, "rgba(255, 255, 255, 0.76)");
    rimG.addColorStop(0.45, `rgba(103, 232, 249, ${(0.55 * alive).toFixed(3)})`);
    rimG.addColorStop(0.75, `rgba(244, 114, 182, ${(0.5 * alive).toFixed(3)})`);
    rimG.addColorStop(1, "rgba(224, 242, 254, 0.65)");
    ctx.strokeStyle = rimG;
    ctx.lineWidth = Math.max(1.2, dim * 0.014);
    ctx.beginPath();
    ctx.arc(cx, cy, r - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.15,
        signal.progress,
        STANDARD_STATE_ACCENTS[signal.state],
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
