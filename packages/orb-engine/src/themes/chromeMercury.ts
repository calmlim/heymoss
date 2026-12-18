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

interface ChromePalette {
  sky: Rgb;
  tintA: Rgb;
  tintB: Rgb;
  deep: Rgb;
}

const CHROME_PALETTES: Record<OrbState, ChromePalette> = {
  idle: {
    sky: rgb(245, 250, 255),
    tintA: rgb(147, 197, 253),
    tintB: rgb(196, 181, 253),
    deep: rgb(28, 36, 52),
  },
  listening: {
    sky: rgb(240, 255, 252),
    tintA: rgb(94, 234, 212),
    tintB: rgb(125, 211, 252),
    deep: rgb(18, 42, 54),
  },
  thinking: {
    sky: rgb(245, 243, 255),
    tintA: rgb(167, 139, 250),
    tintB: rgb(96, 165, 250),
    deep: rgb(30, 24, 58),
  },
  acting: {
    sky: rgb(236, 252, 255),
    tintA: rgb(56, 189, 248),
    tintB: rgb(129, 140, 248),
    deep: rgb(14, 34, 58),
  },
  waiting_approval: {
    sky: rgb(255, 251, 235),
    tintA: rgb(253, 224, 71),
    tintB: rgb(251, 146, 60),
    deep: rgb(66, 38, 16),
  },
  privacy_locked: {
    sky: rgb(186, 196, 210),
    tintA: rgb(120, 134, 152),
    tintB: rgb(92, 104, 120),
    deep: rgb(20, 24, 32),
  },
};

/**
 * 8. Chrome Mercury — Futuristic Y2K liquid-metal mercury droplet with
 * harmonic surface-tension deformation, glossy studio chrome horizon
 * reflections, iridescent specular highlights, and fluid drag inertia.
 */
export class ChromeMercuryTheme implements OrbThemePlugin {
  readonly id = "chrome-mercury";
  readonly name = "Chrome Mercury";
  readonly chineseName = "液态水银珠";
  readonly description =
    "Futuristic Y2K liquid-chrome mercury orb with mirror reflections and organic surface-tension flow";
  readonly badge = "Chrome";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0;
  private pal: ChromePalette = {
    sky: { ...CHROME_PALETTES.idle.sky },
    tintA: { ...CHROME_PALETTES.idle.tintA },
    tintB: { ...CHROME_PALETTES.idle.tintB },
    deep: { ...CHROME_PALETTES.idle.deep },
  };
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
  private sleepBlend = 0;
  private thinkBlend = 0;
  private envX = 0;
  private envY = 0;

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
    const tp = CHROME_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.sky = lerpRgb(this.pal.sky, tp.sky, k);
    this.pal.tintA = lerpRgb(this.pal.tintA, tp.tintA, k);
    this.pal.tintB = lerpRgb(this.pal.tintB, tp.tintB, k);
    this.pal.deep = lerpRgb(this.pal.deep, tp.deep, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 13));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 13));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.envX = lerp(this.envX, pointerX * 0.65 + dragX * 0.45, Math.min(1, dt * 8));
    this.envY = lerp(this.envY, -pointerY * 0.65 + dragY * 0.45, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.25 : 1.0) *
      (1 + this.smoothAmp * 2.2 + this.thinkBlend * 1.5 - this.sleepBlend * 0.75);
    this.phase += dt * speed * 1.4;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.03;
    const cy = h / 2 + dragY * dim * 0.03;
    const baseR = dim * 0.34;

    // Subtle cool silver/aurora ambient shadow halo
    const halo = ctx.createRadialGradient(cx, cy, baseR * 0.65, cx, cy, baseR * 1.42);
    halo.addColorStop(0, rgba(this.pal.tintA, 0.22 + this.smoothAmp * 0.16));
    halo.addColorStop(0.55, rgba(this.pal.tintB, 0.09));
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, baseR * 1.42, 0, Math.PI * 2);
    ctx.fill();

    // Build smooth organic surface-tension contour via harmonic Fourier series
    const wobbleStrength =
      (reduceMotion ? 0.01 : 0.034 + this.smoothAmp * 0.068 + this.thinkBlend * 0.022) *
      (1 - this.sleepBlend * 0.85);
    const samples = 96;
    const buildMercuryPath = () => {
      ctx.beginPath();
      for (let i = 0; i <= samples; i += 1) {
        const a = (i / samples) * Math.PI * 2;
        const h2 =
          Math.sin(a * 2 + this.phase * 1.1) *
          (wobbleStrength * (0.7 + this.smoothBands[0] * 0.6));
        const h3 =
          Math.cos(a * 3 - this.phase * 1.45) *
          (wobbleStrength * (0.55 + this.smoothBands[1] * 0.65));
        const h4 =
          Math.sin(a * 4 + this.phase * 1.9) *
          (wobbleStrength * (0.35 + this.smoothBands[2] * 0.55));
        const dragPull =
          (Math.cos(a) * dragX + Math.sin(a) * dragY) * 0.075;
        const rr = baseR * (1 + h2 + h3 + h4 + dragPull);
        const px = cx + Math.cos(a) * rr;
        const py = cy + Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    ctx.save();
    buildMercuryPath();
    ctx.clip();

    // --- 1. Studio liquid-chrome metallic environment reflection map ---
    const metalG = ctx.createLinearGradient(
      cx - baseR * (0.6 - this.envX * 0.35),
      cy - baseR * (1.0 - this.envY * 0.25),
      cx + baseR * (0.55 + this.envX * 0.35),
      cy + baseR * (1.0 + this.envY * 0.25),
    );
    metalG.addColorStop(0.0, rgba(this.pal.sky, 1));
    metalG.addColorStop(0.24, rgba(this.pal.tintA, 0.92));
    metalG.addColorStop(0.46, rgba(this.pal.deep, 0.98)); // Sharp dark chrome horizon band
    metalG.addColorStop(0.62, rgba(this.pal.sky, 0.95));
    metalG.addColorStop(0.8, rgba(this.pal.tintB, 0.9));
    metalG.addColorStop(1.0, rgba(this.pal.deep, 1));
    ctx.fillStyle = metalG;
    ctx.fillRect(cx - baseR * 1.3, cy - baseR * 1.3, baseR * 2.6, baseR * 2.6);

    // --- 2. Curved liquid-mercury organic dimple reflections (Y2K metaball luster) ---
    const dimples: Array<{ ox: number; oy: number; rx: number; ry: number; rot: number; dark: boolean }> = [
      {
        ox: -0.26 + this.envX * 0.14 + Math.cos(this.phase * 0.7) * 0.06,
        oy: -0.24 + this.envY * 0.14 + Math.sin(this.phase * 0.6) * 0.05,
        rx: 0.44,
        ry: 0.3,
        rot: -0.55,
        dark: false,
      },
      {
        ox: 0.28 - this.envX * 0.12 + Math.sin(this.phase * 0.85) * 0.07,
        oy: 0.06 + this.envY * 0.12 + Math.cos(this.phase * 0.75) * 0.06,
        rx: 0.36,
        ry: 0.24,
        rot: 0.65,
        dark: true,
      },
      {
        ox: -0.18 - this.envX * 0.1 + Math.sin(this.phase * 0.95) * 0.06,
        oy: 0.36 - this.envY * 0.1,
        rx: 0.38,
        ry: 0.22,
        rot: 0.35,
        dark: false,
      },
    ];

    for (const d of dimples) {
      const dx = cx + d.ox * baseR;
      const dy = cy + d.oy * baseR;
      const rad = baseR * Math.max(d.rx, d.ry);
      const dg = ctx.createRadialGradient(dx, dy, rad * 0.08, dx, dy, rad);
      if (d.dark) {
        dg.addColorStop(0, rgba(this.pal.deep, 0.72));
        dg.addColorStop(0.55, rgba(this.pal.tintB, 0.32));
        dg.addColorStop(1, "rgba(0,0,0,0)");
      } else {
        dg.addColorStop(0, "rgba(255, 255, 255, 0.92)");
        dg.addColorStop(0.45, rgba(this.pal.tintA, 0.42));
        dg.addColorStop(1, "rgba(255, 255, 255, 0)");
      }
      ctx.save();
      ctx.translate(dx, dy);
      ctx.rotate(d.rot);
      ctx.scale(d.rx / Math.max(d.rx, d.ry), d.ry / Math.max(d.rx, d.ry));
      ctx.fillStyle = dg;
      ctx.beginPath();
      ctx.arc(0, 0, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Crisp mirrored window softbox highlight on upper-left crown
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.beginPath();
    ctx.ellipse(
      cx - baseR * (0.34 - this.envX * 0.1),
      cy - baseR * (0.38 - this.envY * 0.1),
      baseR * 0.28,
      baseR * 0.13,
      -0.68,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    // Iridescent Fresnel inner rim shadow
    const fresnel = ctx.createRadialGradient(cx, cy, baseR * 0.62, cx, cy, baseR * 1.08);
    fresnel.addColorStop(0, "rgba(0,0,0,0)");
    fresnel.addColorStop(0.75, rgba(this.pal.deep, 0.26));
    fresnel.addColorStop(0.95, rgba(this.pal.tintA, 0.55));
    fresnel.addColorStop(1, "rgba(255,255,255,0.85)");
    ctx.fillStyle = fresnel;
    ctx.fillRect(cx - baseR * 1.2, cy - baseR * 1.2, baseR * 2.4, baseR * 2.4);

    ctx.restore(); // end mercury clip

    // Specular silver outer silhouette edge
    const edgeG = ctx.createLinearGradient(
      cx - baseR,
      cy - baseR,
      cx + baseR,
      cy + baseR,
    );
    edgeG.addColorStop(0, "rgba(255, 255, 255, 0.88)");
    edgeG.addColorStop(0.5, rgba(this.pal.tintA, 0.55));
    edgeG.addColorStop(1, rgba(this.pal.tintB, 0.72));
    ctx.strokeStyle = edgeG;
    ctx.lineWidth = Math.max(1.2, dim * 0.014);
    buildMercuryPath();
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        baseR * 1.18,
        signal.progress,
        this.pal.tintA,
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
