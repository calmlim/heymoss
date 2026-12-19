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

interface EclipsePalette {
  coronaInner: Rgb;
  coronaOuter: Rgb;
  flare: Rgb;
}

const ECLIPSE_PALETTES: Record<OrbState, EclipsePalette> = {
  idle: {
    coronaInner: rgb(255, 218, 128),
    coronaOuter: rgb(234, 102, 24),
    flare: rgb(255, 248, 224),
  },
  listening: {
    coronaInner: rgb(255, 232, 148),
    coronaOuter: rgb(249, 115, 22),
    flare: rgb(255, 252, 236),
  },
  thinking: {
    coronaInner: rgb(232, 186, 255),
    coronaOuter: rgb(168, 85, 247),
    flare: rgb(250, 242, 255),
  },
  acting: {
    coronaInner: rgb(148, 236, 255),
    coronaOuter: rgb(34, 178, 246),
    flare: rgb(240, 252, 255),
  },
  waiting_approval: {
    coronaInner: rgb(254, 232, 124),
    coronaOuter: rgb(239, 68, 68),
    flare: rgb(255, 248, 214),
  },
  privacy_locked: {
    coronaInner: rgb(148, 134, 118),
    coronaOuter: rgb(74, 62, 54),
    flare: rgb(172, 162, 152),
  },
};

/**
 * 17. Solar Eclipse — Interstellar-inspired black-hole solar eclipse with
 * molten golden-amber turbulent corona flames and a dazzling diamond-ring
 * starlight flare sliding smoothly along the event horizon rim.
 */
export class SolarEclipseTheme implements OrbThemePlugin {
  readonly id = "solar-eclipse";
  readonly name = "Solar Eclipse";
  readonly chineseName = "黑洞日蚀";
  readonly description =
    "Pitch-black event horizon encircled by molten golden corona flames and a diamond-ring flare";
  readonly badge = "Eclipse";
  readonly category = "light" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0;
  private flareAngle = -0.68;
  private pal: EclipsePalette = {
    coronaInner: { ...ECLIPSE_PALETTES.idle.coronaInner },
    coronaOuter: { ...ECLIPSE_PALETTES.idle.coronaOuter },
    flare: { ...ECLIPSE_PALETTES.idle.flare },
  };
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

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    const tp = ECLIPSE_PALETTES[targetState];
    const k = Math.min(1, dt * 6.5);
    this.pal.coronaInner = lerpRgb(this.pal.coronaInner, tp.coronaInner, k);
    this.pal.coronaOuter = lerpRgb(this.pal.coronaOuter, tp.coronaOuter, k);
    this.pal.flare = lerpRgb(this.pal.flare, tp.flare, k);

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

    const speed =
      (reduceMotion ? 0.2 : 1) *
      (1 + this.smoothAmp * 2.1 + this.thinkBlend * 1.9) *
      (1 - this.sleepBlend * 0.8);
    this.phase += dt * speed * 1.35;

    // Diamond-ring flare tracks cursor angle smoothly if pointer moves, else sits at classic upper-right
    const pMag = Math.hypot(pointerX, pointerY);
    const targetFlareA =
      pMag > 0.12
        ? Math.atan2(-pointerY, pointerX)
        : -0.68 + (reduceMotion ? 0 : Math.sin(this.phase * 0.35) * 0.14);
    let diff = targetFlareA - this.flareAngle;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    this.flareAngle += diff * Math.min(1, dt * 6.5);

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const holeR = dim * 0.255;
    const alive = 1 - this.sleepBlend * 0.72;

    // --- 1. Wide molten corona glow backdrop ---
    const outerGlow = ctx.createRadialGradient(
      cx,
      cy,
      holeR * 0.88,
      cx,
      cy,
      dim * 0.49,
    );
    outerGlow.addColorStop(0, rgba(this.pal.coronaInner, (0.72 + this.smoothAmp * 0.22) * alive));
    outerGlow.addColorStop(0.32, rgba(this.pal.coronaOuter, (0.42 + this.smoothAmp * 0.2) * alive));
    outerGlow.addColorStop(0.7, rgba(this.pal.coronaOuter, 0.1 * alive));
    outerGlow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = outerGlow;
    ctx.beginPath();
    ctx.arc(cx, cy, dim * 0.49, 0, Math.PI * 2);
    ctx.fill();

    // --- 2. Multi-layered undulating solar corona flame envelopes ---
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const flameLayers = [
      {
        radiusScale: 1.24 + this.smoothAmp * 0.2,
        ampScale: 0.16 + this.smoothBands[0] * 0.18,
        speedMul: 1.0,
        color: this.pal.coronaOuter,
        alpha: 0.56 * alive,
      },
      {
        radiusScale: 1.15 + this.smoothAmp * 0.14,
        ampScale: 0.11 + this.smoothBands[1] * 0.14,
        speedMul: -1.35,
        color: this.pal.coronaInner,
        alpha: 0.68 * alive,
      },
      {
        radiusScale: 1.08 + this.smoothAmp * 0.08,
        ampScale: 0.06 + this.smoothBands[2] * 0.1,
        speedMul: 1.8,
        color: this.pal.flare,
        alpha: 0.58 * alive,
      },
    ];

    const segs = 80;
    for (let li = 0; li < flameLayers.length; li += 1) {
      const fl = flameLayers[li]!;
      ctx.beginPath();
      for (let i = 0; i <= segs; i += 1) {
        const a = (i / segs) * Math.PI * 2;
        const w1 = Math.sin(a * 5 + this.phase * fl.speedMul + li * 1.4);
        const w2 = Math.cos(a * 9 - this.phase * fl.speedMul * 1.3 + li * 2.1) * 0.55;
        const w3 = Math.sin(a * 13 + this.phase * 1.7) * 0.28;
        const flameR =
          holeR *
          (fl.radiusScale +
            (w1 + w2 + w3) * fl.ampScale * (1 - this.sleepBlend * 0.8));
        const px = cx + Math.cos(a) * flameR;
        const py = cy + Math.sin(a) * flameR;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();

      const fg = ctx.createRadialGradient(
        cx,
        cy,
        holeR * 0.92,
        cx,
        cy,
        holeR * (fl.radiusScale + fl.ampScale * 1.6),
      );
      fg.addColorStop(0, rgba(fl.color, fl.alpha));
      fg.addColorStop(0.65, rgba(fl.color, fl.alpha * 0.42));
      fg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = fg;
      ctx.fill();
    }
    ctx.restore();

    // --- 3. Pitch-black event horizon disc with crisp incandescent photon ring ---
    ctx.fillStyle = "#020306";
    ctx.beginPath();
    ctx.arc(cx, cy, holeR, 0, Math.PI * 2);
    ctx.fill();

    // Razor-sharp inner photon ring
    ctx.save();
    ctx.strokeStyle = rgba(this.pal.coronaInner, 0.92 * alive);
    ctx.lineWidth = Math.max(1.4, dim * 0.016);
    ctx.shadowColor = rgba(this.pal.coronaOuter, 0.95 * alive);
    ctx.shadowBlur = dim * 0.06;
    ctx.beginPath();
    ctx.arc(cx, cy, holeR + dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // --- 4. Signature Diamond-Ring Baily's Bead Starlight Flare ---
    if (alive > 0.25) {
      const fx = cx + Math.cos(this.flareAngle) * (holeR + dim * 0.006);
      const fy = cy + Math.sin(this.flareAngle) * (holeR + dim * 0.006);
      const flareScale = (1 + this.smoothAmp * 0.42) * alive;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      // Soft diamond glow orb
      const dg = ctx.createRadialGradient(fx, fy, 0, fx, fy, holeR * 0.56 * flareScale);
      dg.addColorStop(0, "rgba(255, 255, 255, 0.98)");
      dg.addColorStop(0.24, rgba(this.pal.coronaInner, 0.85));
      dg.addColorStop(0.6, rgba(this.pal.coronaOuter, 0.28));
      dg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(fx, fy, holeR * 0.56 * flareScale, 0, Math.PI * 2);
      ctx.fill();

      // 4 primary + 4 secondary razor-sharp diffraction star spikes
      ctx.translate(fx, fy);
      ctx.rotate(this.flareAngle * 0.25);
      for (let i = 0; i < 8; i += 1) {
        const a = (i / 8) * Math.PI * 2;
        const primary = i % 2 === 0;
        const rayLen = holeR * (primary ? 0.72 : 0.36) * flareScale;
        const rayW = Math.max(1, dim * (primary ? 0.014 : 0.008));

        ctx.save();
        ctx.rotate(a);
        const rg = ctx.createLinearGradient(0, 0, rayLen, 0);
        rg.addColorStop(0, rgba(this.pal.flare, 0.96));
        rg.addColorStop(0.45, rgba(this.pal.coronaInner, 0.55));
        rg.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.moveTo(0, -rayW);
        ctx.lineTo(rayLen, 0);
        ctx.lineTo(0, rayW);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        holeR * 1.48,
        signal.progress,
        this.pal.coronaInner,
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
