import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawSoftGlowSpot,
  drawSpiritActingProgress,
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

interface DriftJellyPalette {
  bodyDark: Rgb;
  bellCyan: Rgb;
  bellViolet: Rgb;
  coreWarm: Rgb;
  rim: Rgb;
}

const JELLY_PALETTES: Record<OrbState, DriftJellyPalette> = {
  idle: {
    bodyDark: rgb(20, 32, 62),
    bellCyan: rgb(110, 232, 255),
    bellViolet: rgb(214, 152, 255),
    coreWarm: rgb(255, 206, 188),
    rim: rgb(206, 246, 255),
  },
  listening: {
    bodyDark: rgb(16, 44, 62),
    bellCyan: rgb(88, 250, 226),
    bellViolet: rgb(174, 178, 255),
    coreWarm: rgb(255, 228, 198),
    rim: rgb(186, 255, 244),
  },
  thinking: {
    bodyDark: rgb(32, 26, 70),
    bellCyan: rgb(156, 178, 255),
    bellViolet: rgb(234, 158, 255),
    coreWarm: rgb(248, 218, 255),
    rim: rgb(228, 208, 255),
  },
  acting: {
    bodyDark: rgb(14, 40, 68),
    bellCyan: rgb(78, 228, 255),
    bellViolet: rgb(148, 188, 255),
    coreWarm: rgb(228, 252, 255),
    rim: rgb(192, 248, 255),
  },
  waiting_approval: {
    bodyDark: rgb(52, 34, 24),
    bellCyan: rgb(255, 212, 118),
    bellViolet: rgb(252, 154, 128),
    coreWarm: rgb(255, 242, 192),
    rim: rgb(255, 236, 176),
  },
  privacy_locked: {
    bodyDark: rgb(22, 28, 42),
    bellCyan: rgb(110, 134, 162),
    bellViolet: rgb(128, 124, 156),
    coreWarm: rgb(158, 166, 184),
    rim: rgb(154, 174, 196),
  },
};

/**
 * 25. Drift Jelly — High-craft frameless ethereal glowing ghost jellyfish
 * angled in a graceful diagonal swim with multi-layer translucent Fresnel bell,
 * warm inner coral-mist core, intertwined undulating silk oral ribbons, and
 * staggered starlit trailing filaments.
 */
export class DriftJellyTheme implements OrbThemePlugin {
  readonly id = "drift-jelly";
  readonly name = "Drift Jelly";
  readonly chineseName = "幽光水母";
  readonly description =
    "Frameless ethereal glowing jellyfish spirit with translucent Fresnel bell and flowing silk oral ribbons";
  readonly badge = "Wisp";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private swimPhase = 0.65;
  private pal: DriftJellyPalette = {
    bodyDark: { ...JELLY_PALETTES.idle.bodyDark },
    bellCyan: { ...JELLY_PALETTES.idle.bellCyan },
    bellViolet: { ...JELLY_PALETTES.idle.bellViolet },
    coreWarm: { ...JELLY_PALETTES.idle.coreWarm },
    rim: { ...JELLY_PALETTES.idle.rim },
  };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private trailX = 0;
  private trailY = 0;
  private tilt = 0;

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
    const tp = JELLY_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.bellCyan = lerpRgb(this.pal.bellCyan, tp.bellCyan, k);
    this.pal.bellViolet = lerpRgb(this.pal.bellViolet, tp.bellViolet, k);
    this.pal.coreWarm = lerpRgb(this.pal.coreWarm, tp.coreWarm, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 12));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 13));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 13));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5.5));
    this.trailX = lerp(
      this.trailX,
      -dragX * 0.9 - pointerX * 0.22,
      Math.min(1, dt * 6),
    );
    this.trailY = lerp(this.trailY, -dragY * 0.45, Math.min(1, dt * 6));
    this.tilt = lerp(
      this.tilt,
      clamp(pointerX * 0.18 + dragX * 0.3, -0.35, 0.35),
      Math.min(1, dt * 6.5),
    );

    const speed =
      (reduceMotion ? 0.18 : 1) *
      (1.65 + this.smoothAmp * 2.3 + (signal.state === "thinking" ? 1.0 : 0)) *
      (1 - this.sleepBlend * 0.72);
    this.swimPhase += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const pulse = reduceMotion ? 0.25 : Math.sin(this.swimPhase);
    const bobY = reduceMotion ? 0 : Math.sin(this.swimPhase - 0.6) * dim * 0.028;
    const cx = w * 0.54 + pointerX * dim * 0.03 + dragX * dim * 0.025;
    const cy = h * 0.34 + bobY + pointerY * dim * 0.02 + dragY * dim * 0.02;
    const alive = 1 - this.sleepBlend * 0.52;

    // Soft open ambient glow behind the bell (no circular shell)
    drawSoftGlowSpot(ctx, cx, cy, dim * 0.36, this.pal.bellCyan, 0.16 * alive, false);
    drawSoftGlowSpot(ctx, cx - dim * 0.04, cy + dim * 0.14, dim * 0.3, this.pal.bellViolet, 0.12 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx - dim * 0.06, cy + dim * 0.18, dim * 0.85, this.swimPhase * 0.6, this.pal.bellCyan, 9, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    // Signature graceful diagonal drift angle (top-right leaning, trails sweeping bottom-left)
    ctx.rotate(0.26 + this.tilt);

    const bellW = dim * (0.28 + pulse * 0.018 + this.smoothAmp * 0.018);
    const bellH = dim * (0.275 - pulse * 0.015 + this.smoothAmp * 0.012);

    // --- 1. Back translucent bell inner cavity rim (gives true 3D hollow bell depth) ---
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, bellH * 0.24, bellW * 0.88, bellH * 0.26, 0, 0, Math.PI * 2);
    const cavG = ctx.createRadialGradient(0, bellH * 0.2, bellW * 0.08, 0, bellH * 0.24, bellW * 0.92);
    cavG.addColorStop(0, rgba(this.pal.coreWarm, 0.42 * alive));
    cavG.addColorStop(0.55, rgba(this.pal.bellViolet, 0.32 * alive));
    cavG.addColorStop(1, rgba(this.pal.bellCyan, 0.12 * alive));
    ctx.fillStyle = cavG;
    ctx.fill();
    ctx.restore();

    // --- 2. 4 Intertwined flowing silk oral arms (translucent additive ribbons) ---
    const ribbonSpecs = [
      { ox: -bellW * 0.34, len: dim * 0.52, ph: 0.2, wBase: dim * 0.046, sweep: -0.26, band: this.smoothBands[0], col: this.pal.bellViolet },
      { ox: -bellW * 0.06, len: dim * 0.56, ph: 1.45, wBase: dim * 0.056, sweep: -0.18, band: this.smoothBands[1], col: this.pal.coreWarm },
      { ox: bellW * 0.18, len: dim * 0.48, ph: 2.7, wBase: dim * 0.044, sweep: -0.22, band: this.smoothBands[2], col: this.pal.bellViolet },
      { ox: bellW * 0.4, len: dim * 0.39, ph: 3.9, wBase: dim * 0.032, sweep: -0.15, band: this.smoothBands[0], col: this.pal.bellCyan },
    ];

    for (const rSpec of ribbonSpecs) {
      const segs = 16;
      const leftPts: Array<[number, number]> = [];
      const rightPts: Array<[number, number]> = [];
      const spinePts: Array<[number, number]> = [];
      for (let i = 0; i <= segs; i += 1) {
        const u = i / segs;
        const sCurve =
          Math.sin(this.swimPhase * 1.45 - u * 5.2 + rSpec.ph) *
            dim *
            (0.052 + rSpec.band * 0.025) *
            Math.pow(u, 0.85) +
          rSpec.sweep * dim * Math.pow(u, 1.35) +
          this.trailX * dim * 0.16 * u * u;
        const px = rSpec.ox + sCurve;
        const py = bellH * 0.18 + u * rSpec.len + this.trailY * dim * 0.06 * u;
        // Organic ruffled ribbon width modulation
        const ruffle = 0.55 + 0.45 * Math.sin(u * 13.5 - this.swimPhase * 2.2 + rSpec.ph);
        const halfW = rSpec.wBase * (1 - u * 0.78) * ruffle;
        spinePts.push([px, py]);
        leftPts.push([px - halfW, py]);
        rightPts.push([px + halfW, py]);
      }

      const first = leftPts[0];
      if (!first) continue;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (let i = 1; i < leftPts.length; i += 1) {
        const pt = leftPts[i];
        if (pt) ctx.lineTo(pt[0], pt[1]);
      }
      for (let i = rightPts.length - 1; i >= 0; i -= 1) {
        const pt = rightPts[i];
        if (pt) ctx.lineTo(pt[0], pt[1]);
      }
      ctx.closePath();

      const lastPt = spinePts[spinePts.length - 1] ?? first;
      const ribG = ctx.createLinearGradient(first[0], first[1], lastPt[0], lastPt[1]);
      ribG.addColorStop(0, rgba(this.pal.coreWarm, 0.36 * alive));
      ribG.addColorStop(0.35, rgba(rSpec.col, (0.34 + rSpec.band * 0.18) * alive));
      ribG.addColorStop(0.76, rgba(this.pal.bellCyan, 0.2 * alive));
      ribG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = ribG;
      ctx.fill();

      // Delicate glowing inner silk ridge along spine
      const sp0 = spinePts[0];
      if (sp0) {
        ctx.beginPath();
        ctx.moveTo(sp0[0], sp0[1]);
        for (let i = 1; i < spinePts.length; i += 1) {
          const pt = spinePts[i];
          if (pt) ctx.lineTo(pt[0], pt[1]);
        }
        const spG = ctx.createLinearGradient(sp0[0], sp0[1], lastPt[0], lastPt[1]);
        spG.addColorStop(0, rgba(this.pal.rim, 0.56 * alive));
        spG.addColorStop(0.55, rgba(rSpec.col, 0.44 * alive));
        spG.addColorStop(1, "rgba(0,0,0,0)");
        ctx.strokeStyle = spG;
        ctx.lineWidth = Math.max(0.8, dim * 0.0085);
        ctx.lineCap = "round";
        ctx.stroke();
      }
      ctx.restore();
    }

    // --- 3. 7 Staggered wispy bioluminescent outer filaments ---
    const filamentSpecs = [
      { frac: -0.82, len: 0.44, ph: 0.3, sweep: -0.34 },
      { frac: -0.58, len: 0.58, ph: 1.5, sweep: -0.28 },
      { frac: -0.3, len: 0.49, ph: 2.6, sweep: -0.24 },
      { frac: -0.02, len: 0.62, ph: 0.9, sweep: -0.2 },
      { frac: 0.26, len: 0.52, ph: 3.4, sweep: -0.18 },
      { frac: 0.56, len: 0.44, ph: 2.1, sweep: -0.14 },
      { frac: 0.82, len: 0.34, ph: 4.3, sweep: -0.1 },
    ];
    for (let f = 0; f < filamentSpecs.length; f += 1) {
      const spec = filamentSpecs[f];
      if (!spec) continue;
      const sx = spec.frac * bellW * 0.92;
      const sy = bellH * (0.28 - Math.abs(spec.frac) * 0.06);
      const length = dim * spec.len;
      const bandVal = this.smoothBands[f % 3] ?? 0;

      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      let ex = sx;
      let ey = sy + length;
      const steps = 12;
      for (let s = 1; s <= steps; s += 1) {
        const u = s / steps;
        const wave =
          Math.sin(this.swimPhase * 1.7 - u * 5.8 + spec.ph) *
            dim *
            (0.044 + bandVal * 0.028) *
            u +
          spec.sweep * dim * Math.pow(u, 1.45) +
          this.trailX * dim * 0.18 * u * u;
        ex = sx + wave;
        ey = sy + u * length + this.trailY * dim * 0.05 * u;
        ctx.lineTo(ex, ey);
      }

      const fGrad = ctx.createLinearGradient(sx, sy, ex, ey);
      fGrad.addColorStop(0, rgba(this.pal.rim, (0.64 + bandVal * 0.25) * alive));
      fGrad.addColorStop(0.42, rgba(this.pal.bellCyan, (0.48 + bandVal * 0.2) * alive));
      fGrad.addColorStop(0.78, rgba(this.pal.bellViolet, 0.28 * alive));
      fGrad.addColorStop(1, "rgba(0,0,0,0)");
      ctx.strokeStyle = fGrad;
      ctx.lineWidth = Math.max(0.7, dim * (0.008 + (f % 2) * 0.003));
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.restore();
    }

    // --- 4. Multi-layer Glassy Fresnel Ghost Bell Dome ---
    const buildOuterBell = () => {
      const rw = Math.sin(this.swimPhase * 1.4) * bellH * 0.05;
      ctx.beginPath();
      ctx.moveTo(-bellW, bellH * 0.2);
      ctx.bezierCurveTo(
        -bellW * 1.04,
        -bellH * 0.96,
        bellW * 1.04,
        -bellH * 0.96,
        bellW,
        bellH * 0.2,
      );
      // 4 delicate translucent bell margin scallops
      ctx.bezierCurveTo(bellW * 0.82, bellH * 0.44 + rw, bellW * 0.56, bellH * 0.4 - rw, bellW * 0.36, bellH * 0.24);
      ctx.bezierCurveTo(bellW * 0.18, bellH * 0.42 - rw, -bellW * 0.18, bellH * 0.42 + rw, -bellW * 0.36, bellH * 0.24);
      ctx.bezierCurveTo(-bellW * 0.56, bellH * 0.4 - rw, -bellW * 0.82, bellH * 0.44 + rw, -bellW, bellH * 0.2);
      ctx.closePath();
    };

    const bellFill = ctx.createRadialGradient(
      -bellW * 0.15,
      -bellH * 0.28,
      bellW * 0.06,
      0,
      -bellH * 0.02,
      bellW * 1.12,
    );
    bellFill.addColorStop(0, rgba(this.pal.coreWarm, 0.36 * alive));
    bellFill.addColorStop(0.45, rgba(this.pal.bellViolet, 0.22 * alive));
    bellFill.addColorStop(0.82, rgba(this.pal.bellCyan, 0.3 * alive));
    bellFill.addColorStop(1, rgba(this.pal.rim, 0.48 * alive));

    renderFresnelWisp(ctx, buildOuterBell, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.32,
      innerFill: bellFill,
      fresnelColor: this.pal.bellCyan,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.92,
    });

    // Translucent internal dome membrane arcs + warm luminous coral-peach heart
    ctx.save();
    buildOuterBell();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";

    // Warm radiant heart core inside the bell (2 layered soft blooms)
    drawSoftGlowSpot(
      ctx,
      bellW * 0.04,
      -bellH * 0.1,
      bellW * (0.64 + this.smoothAmp * 0.14),
      this.pal.coreWarm,
      (0.58 + this.smoothAmp * 0.2) * alive,
      true,
    );
    drawSoftGlowSpot(
      ctx,
      bellW * 0.02,
      -bellH * 0.12,
      bellW * 0.3,
      rgb(255, 250, 244),
      (0.68 + this.smoothAmp * 0.15) * alive,
      true,
    );
    // Violet-magenta lower bell blush
    drawSoftGlowSpot(
      ctx,
      bellW * 0.34,
      bellH * 0.18,
      bellW * 0.56,
      this.pal.bellViolet,
      0.42 * alive,
      true,
    );

    // 3 whisper-delicate internal meridian ribs inside translucent dome
    ctx.strokeStyle = rgba(this.pal.rim, 0.24 * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.008);
    for (const rx of [-0.42, 0, 0.42] as const) {
      ctx.beginPath();
      ctx.moveTo(0, -bellH * 0.68);
      ctx.quadraticCurveTo(bellW * rx * 1.1, -bellH * 0.15, bellW * rx, bellH * 0.3);
      ctx.stroke();
    }

    // Smooth curved glass-dome top highlight arc
    ctx.beginPath();
    ctx.ellipse(-bellW * 0.26, -bellH * 0.44, bellW * 0.34, bellH * 0.13, -0.34, 0, Math.PI * 2);
    const glG = ctx.createRadialGradient(-bellW * 0.26, -bellH * 0.44, 0, -bellW * 0.26, -bellH * 0.44, bellW * 0.35);
    glG.addColorStop(0, `rgba(255, 255, 255, ${(0.52 * alive).toFixed(3)})`);
    glG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glG;
    ctx.fill();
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
