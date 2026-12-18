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

interface RibbonPalette {
  r1: Rgb;
  r2: Rgb;
  r3: Rgb;
  r4: Rgb;
  rim: Rgb;
}

const PRISM_PALETTES: Record<OrbState, RibbonPalette> = {
  idle: {
    r1: rgb(34, 211, 238),
    r2: rgb(96, 165, 250),
    r3: rgb(168, 85, 247),
    r4: rgb(244, 114, 182),
    rim: rgb(186, 230, 253),
  },
  listening: {
    r1: rgb(45, 212, 191),
    r2: rgb(56, 189, 248),
    r3: rgb(192, 132, 252),
    r4: rgb(251, 113, 133),
    rim: rgb(153, 246, 228),
  },
  thinking: {
    r1: rgb(129, 140, 248),
    r2: rgb(56, 189, 248),
    r3: rgb(217, 70, 239),
    r4: rgb(165, 180, 252),
    rim: rgb(221, 214, 254),
  },
  acting: {
    r1: rgb(34, 211, 238),
    r2: rgb(59, 130, 246),
    r3: rgb(14, 165, 233),
    r4: rgb(168, 85, 247),
    rim: rgb(125, 211, 252),
  },
  waiting_approval: {
    r1: rgb(251, 191, 36),
    r2: rgb(245, 158, 11),
    r3: rgb(244, 114, 182),
    r4: rgb(253, 224, 71),
    rim: rgb(254, 240, 138),
  },
  privacy_locked: {
    r1: rgb(100, 116, 139),
    r2: rgb(148, 163, 184),
    r3: rgb(71, 85, 105),
    r4: rgb(120, 132, 152),
    rim: rgb(148, 163, 184),
  },
};

/**
 * 2. Prism Siri — Liquid-glass translucent crystal sphere with luminous
 * silk-like neon waves driven directly by 3-band voice frequencies and smooth
 * iridescent edge refraction. Zero eyes.
 */
export class PrismSiriTheme implements OrbThemePlugin {
  readonly id = "prism-siri";
  readonly name = "Prism Siri";
  readonly chineseName = "流体霓虹球";
  readonly description =
    "Apple-inspired liquid-glass sphere with luminous multi-band neon silk waves";
  readonly badge = "Fluid";
  readonly category = "minimal" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0;
  private pal: RibbonPalette = {
    r1: { ...PRISM_PALETTES.idle.r1 },
    r2: { ...PRISM_PALETTES.idle.r2 },
    r3: { ...PRISM_PALETTES.idle.r3 },
    r4: { ...PRISM_PALETTES.idle.r4 },
    rim: { ...PRISM_PALETTES.idle.rim },
  };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private thinkBlend = 0;
  private tiltX = 0;
  private tiltY = 0;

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
    const targetPal = PRISM_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.r1 = lerpRgb(this.pal.r1, targetPal.r1, k);
    this.pal.r2 = lerpRgb(this.pal.r2, targetPal.r2, k);
    this.pal.r3 = lerpRgb(this.pal.r3, targetPal.r3, k);
    this.pal.r4 = lerpRgb(this.pal.r4, targetPal.r4, k);
    this.pal.rim = lerpRgb(this.pal.rim, targetPal.rim, k);

    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 14));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 14));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 14));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 14));
    this.tiltX = lerp(this.tiltX, pointerX * 0.4 + dragX * 0.5, Math.min(1, dt * 8));
    this.tiltY = lerp(this.tiltY, -pointerY * 0.4 + dragY * 0.5, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.35 : 1.0) *
      (1 + this.smoothAmp * 2.2 + this.thinkBlend * 1.4 - this.sleepBlend * 0.65);
    this.phase += dt * speed * 1.65;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.028;
    const cy = h / 2 + dragY * dim * 0.028;
    const pulse = reduceMotion
      ? 0
      : Math.sin(this.phase * 0.8) * 0.018 + this.smoothAmp * 0.055;
    const radius = dim * 0.345 * (1 + pulse);

    // Outer iridescent soft halo
    const halo = ctx.createRadialGradient(cx, cy, radius * 0.72, cx, cy, radius * 1.45);
    halo.addColorStop(0, rgba(this.pal.r3, 0.24 + this.smoothAmp * 0.18));
    halo.addColorStop(0.5, rgba(this.pal.r1, 0.11 + this.smoothAmp * 0.1));
    halo.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, radius * 1.45, 0, Math.PI * 2);
    ctx.fill();

    // Base obsidian crystal sphere
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.clip();

    const glassBg = ctx.createRadialGradient(
      cx - radius * (0.28 - this.tiltX * 0.15),
      cy - radius * (0.3 - this.tiltY * 0.15),
      radius * 0.08,
      cx,
      cy,
      radius * 1.08,
    );
    glassBg.addColorStop(0, "rgba(52, 62, 92, 0.92)");
    glassBg.addColorStop(0.55, "rgba(22, 26, 46, 0.95)");
    glassBg.addColorStop(1, "rgba(11, 14, 28, 0.98)");
    ctx.fillStyle = glassBg;
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);

    // Soft color mist pools inside glass
    const poolAngle = this.phase * 0.55;
    const drawMist = (ox: number, oy: number, col: Rgb, alpha: number, radScale: number) => {
      const mx = cx + ox * radius;
      const my = cy + oy * radius;
      const g = ctx.createRadialGradient(mx, my, 0, mx, my, radius * radScale);
      g.addColorStop(0, rgba(col, alpha));
      g.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    };

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    drawMist(
      Math.cos(poolAngle) * 0.36,
      Math.sin(poolAngle) * 0.32,
      this.pal.r1,
      0.34 * (1 - this.sleepBlend * 0.55),
      0.85,
    );
    drawMist(
      -Math.cos(poolAngle * 0.85) * 0.38,
      Math.sin(poolAngle * 1.1) * 0.34,
      this.pal.r3,
      0.38 * (1 - this.sleepBlend * 0.55),
      0.9,
    );
    drawMist(
      Math.sin(poolAngle * 0.65) * 0.25,
      -Math.cos(poolAngle * 0.9) * 0.35,
      this.pal.r4,
      0.24 * (1 - this.sleepBlend * 0.6),
      0.75,
    );

    // Multi-layered silk wave ribbons (Signature Siri translucent mesh look)
    const ribbons: Array<{
      color: Rgb;
      freq: number;
      ampScale: number;
      phaseShift: number;
      thickness: number;
      tilt: number;
      energy: number;
    }> = [
      {
        color: this.pal.r1,
        freq: 2.1,
        ampScale: 0.26,
        phaseShift: 0,
        thickness: 0.24,
        tilt: -0.18 + this.tiltY * 0.18,
        energy: this.smoothBands[0],
      },
      {
        color: this.pal.r3,
        freq: 2.5,
        ampScale: 0.28,
        phaseShift: 1.9,
        thickness: 0.26,
        tilt: 0.22 - this.tiltX * 0.16,
        energy: this.smoothBands[1],
      },
      {
        color: this.pal.r4,
        freq: 1.85,
        ampScale: 0.24,
        phaseShift: 3.7,
        thickness: 0.2,
        tilt: -0.06 + this.tiltX * 0.14,
        energy: this.smoothBands[2],
      },
      {
        color: this.pal.r2,
        freq: 3.0,
        ampScale: 0.19,
        phaseShift: 5.1,
        thickness: 0.14,
        tilt: 0.32 + this.thinkBlend * 0.45,
        energy: (this.smoothBands[0] + this.smoothBands[2]) * 0.5,
      },
    ];

    const steps = 40;
    for (const rb of ribbons) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rb.tilt + this.thinkBlend * Math.sin(this.phase * 0.9) * 0.4);

      const waveAmp =
        radius *
        (rb.ampScale + rb.energy * 0.34 + this.thinkBlend * 0.08) *
        (1 - this.sleepBlend * 0.55);
      const bandHalf = radius * rb.thickness * (0.75 + rb.energy * 0.45);

      // Filled silk ribbon envelope
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const u = i / steps; // 0..1
        const x = (u * 2 - 1) * radius * 1.12;
        const env = Math.sin(u * Math.PI); // taper neatly at sphere edges
        const y =
          Math.sin(u * Math.PI * rb.freq + this.phase + rb.phaseShift) *
            waveAmp *
            env -
          bandHalf * env;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let i = steps; i >= 0; i -= 1) {
        const u = i / steps;
        const x = (u * 2 - 1) * radius * 1.12;
        const env = Math.sin(u * Math.PI);
        const y =
          Math.sin(u * Math.PI * rb.freq + this.phase + rb.phaseShift + 0.55) *
            waveAmp *
            env +
          bandHalf * env;
        ctx.lineTo(x, y);
      }
      ctx.closePath();

      const fillG = ctx.createLinearGradient(-radius, 0, radius, 0);
      fillG.addColorStop(0, rgba(rb.color, 0.02));
      fillG.addColorStop(0.28, rgba(rb.color, 0.36 * (1 - this.sleepBlend * 0.5)));
      fillG.addColorStop(0.5, rgba(rb.color, 0.54 * (1 - this.sleepBlend * 0.45)));
      fillG.addColorStop(0.72, rgba(rb.color, 0.36 * (1 - this.sleepBlend * 0.5)));
      fillG.addColorStop(1, rgba(rb.color, 0.02));
      ctx.fillStyle = fillG;
      ctx.fill();

      // Fine silk filament highlights (3 parallel luminous strands)
      for (let s = -1; s <= 1; s += 1) {
        ctx.beginPath();
        for (let i = 0; i <= steps; i += 1) {
          const u = i / steps;
          const x = (u * 2 - 1) * radius * 1.12;
          const env = Math.sin(u * Math.PI);
          const y =
            Math.sin(u * Math.PI * rb.freq + this.phase + rb.phaseShift + s * 0.18) *
              waveAmp *
              env +
            s * bandHalf * 0.38 * env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = rgba(
          s === 0 ? rgb(245, 250, 255) : rb.color,
          (s === 0 ? 0.58 : 0.44) * (1 - this.sleepBlend * 0.5),
        );
        ctx.lineWidth = Math.max(0.9, dim * (s === 0 ? 0.0085 : 0.0065));
        ctx.stroke();
      }
      ctx.restore();
    }

    // Center star-pulse core when thinking
    if (this.thinkBlend > 0.04) {
      const coreG = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius * 0.42);
      coreG.addColorStop(0, `rgba(255, 255, 255, ${(0.75 * this.thinkBlend).toFixed(3)})`);
      coreG.addColorStop(0.45, rgba(this.pal.r1, 0.36 * this.thinkBlend));
      coreG.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = coreG;
      ctx.beginPath();
      ctx.arc(cx, cy, radius * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore(); // end lighter

    // Top-left crystal specular reflection
    const specG = ctx.createRadialGradient(
      cx - radius * (0.34 - this.tiltX * 0.12),
      cy - radius * (0.38 - this.tiltY * 0.12),
      radius * 0.02,
      cx - radius * 0.3,
      cy - radius * 0.34,
      radius * 0.55,
    );
    specG.addColorStop(0, "rgba(255, 255, 255, 0.72)");
    specG.addColorStop(0.35, "rgba(255, 255, 255, 0.2)");
    specG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = specG;
    ctx.beginPath();
    ctx.ellipse(
      cx - radius * 0.32,
      cy - radius * 0.35,
      radius * 0.42,
      radius * 0.24,
      -0.65,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Bottom iridescent caustic bounce
    const bounceG = ctx.createRadialGradient(
      cx + radius * 0.26,
      cy + radius * 0.45,
      radius * 0.04,
      cx + radius * 0.22,
      cy + radius * 0.42,
      radius * 0.56,
    );
    bounceG.addColorStop(0, rgba(this.pal.r4, 0.42));
    bounceG.addColorStop(0.55, rgba(this.pal.r1, 0.18));
    bounceG.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = bounceG;
    ctx.beginPath();
    ctx.arc(cx + radius * 0.22, cy + radius * 0.42, radius * 0.56, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end sphere clip

    // Crisp crystal glass outer refraction rim
    const rimGrad = ctx.createLinearGradient(
      cx - radius,
      cy - radius,
      cx + radius,
      cy + radius,
    );
    rimGrad.addColorStop(0, "rgba(255, 255, 255, 0.65)");
    rimGrad.addColorStop(0.45, rgba(this.pal.r1, 0.42));
    rimGrad.addColorStop(0.75, rgba(this.pal.r4, 0.46));
    rimGrad.addColorStop(1, rgba(this.pal.rim, 0.55));
    ctx.strokeStyle = rimGrad;
    ctx.lineWidth = Math.max(1.2, dim * 0.015);
    ctx.beginPath();
    ctx.arc(cx, cy, radius - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        radius * 1.15,
        signal.progress,
        this.pal.r1,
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
