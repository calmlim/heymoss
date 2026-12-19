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

interface PlasmaPalette {
  arcMain: Rgb;
  arcGlow: Rgb;
  core: Rgb;
}

const PLASMA_PALETTES: Record<OrbState, PlasmaPalette> = {
  idle: {
    arcMain: rgb(110, 226, 255),
    arcGlow: rgb(192, 92, 255),
    core: rgb(168, 128, 255),
  },
  listening: {
    arcMain: rgb(88, 248, 224),
    arcGlow: rgb(138, 130, 255),
    core: rgb(64, 228, 214),
  },
  thinking: {
    arcMain: rgb(224, 148, 255),
    arcGlow: rgb(96, 165, 250),
    core: rgb(192, 96, 255),
  },
  acting: {
    arcMain: rgb(72, 232, 255),
    arcGlow: rgb(59, 130, 246),
    core: rgb(56, 189, 248),
  },
  waiting_approval: {
    arcMain: rgb(254, 226, 118),
    arcGlow: rgb(249, 115, 22),
    core: rgb(251, 146, 60),
  },
  privacy_locked: {
    arcMain: rgb(110, 124, 148),
    arcGlow: rgb(74, 88, 112),
    core: rgb(148, 92, 116),
  },
};

function hashNoise(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * 11. Tesla Plasma — High-voltage vacuum glass plasma globe shooting live
 * fractal branching cyan/violet lightning arcs from a central electrode to
 * the glass shell. Hovering pulls lightning toward the cursor like real static!
 */
export class TeslaPlasmaTheme implements OrbThemePlugin {
  readonly id = "tesla-plasma";
  readonly name = "Tesla Plasma";
  readonly chineseName = "离子闪电球";
  readonly description =
    "High-voltage glass plasma globe with fractal lightning arcs attracted electrostatically to your cursor";
  readonly badge = "Plasma";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private pal: PlasmaPalette = {
    arcMain: { ...PLASMA_PALETTES.idle.arcMain },
    arcGlow: { ...PLASMA_PALETTES.idle.arcGlow },
    core: { ...PLASMA_PALETTES.idle.core },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private thinkBlend = 0;
  private cursorX = 0;
  private cursorY = 0;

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

  private strokeLightningBolt(
    ctx: CanvasRenderingContext2D,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    seed: number,
    jitterScale: number,
    widthPx: number,
    alpha: number,
    allowBranch: boolean,
  ): void {
    const segs = 10;
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1) return;
    const nx = -dy / len;
    const ny = dx / len;

    const pts: Array<{ x: number; y: number }> = [{ x: x0, y: y0 }];
    for (let i = 1; i < segs; i += 1) {
      const u = i / segs;
      const env = Math.sin(u * Math.PI);
      const disp = (hashNoise(seed + i * 13.7) * 2 - 1) * jitterScale * env;
      pts.push({
        x: x0 + dx * u + nx * disp,
        y: y0 + dy * u + ny * disp,
      });
    }
    pts.push({ x: x1, y: y1 });

    // Outer violet-magenta plasma glow stroke
    ctx.beginPath();
    ctx.moveTo(pts[0]!.x, pts[0]!.y);
    for (let i = 1; i < pts.length; i += 1) {
      ctx.lineTo(pts[i]!.x, pts[i]!.y);
    }
    ctx.strokeStyle = rgba(this.pal.arcGlow, alpha * 0.72);
    ctx.lineWidth = Math.max(1.8, widthPx * 2.7);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();

    // Crisp electric cyan-white core filament
    ctx.strokeStyle = rgba(this.pal.arcMain, alpha * 0.96);
    ctx.lineWidth = Math.max(0.9, widthPx);
    ctx.stroke();

    // Inner blinding white filament on stronger bolts
    if (alpha > 0.55) {
      ctx.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.85).toFixed(3)})`;
      ctx.lineWidth = Math.max(0.6, widthPx * 0.45);
      ctx.stroke();
    }

    // Secondary forked branch midway
    if (allowBranch) {
      const branchIdx = 4 + Math.floor(hashNoise(seed + 71) * 3);
      const bp = pts[clamp(branchIdx, 2, segs - 2)]!;
      const forkAngle =
        Math.atan2(dy, dx) + (hashNoise(seed + 91) > 0.5 ? 0.52 : -0.52);
      const forkLen = len * (0.34 + hashNoise(seed + 109) * 0.22);
      const fx = bp.x + Math.cos(forkAngle) * forkLen;
      const fy = bp.y + Math.sin(forkAngle) * forkLen;
      this.strokeLightningBolt(
        ctx,
        bp.x,
        bp.y,
        fx,
        fy,
        seed + 41.3,
        jitterScale * 0.52,
        widthPx * 0.62,
        alpha * 0.74,
        false,
      );
    }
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
    const tp = PLASMA_PALETTES[targetState];
    const k = Math.min(1, dt * 7);
    this.pal.arcMain = lerpRgb(this.pal.arcMain, tp.arcMain, k);
    this.pal.arcGlow = lerpRgb(this.pal.arcGlow, tp.arcGlow, k);
    this.pal.core = lerpRgb(this.pal.core, tp.core, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 15));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.cursorX = lerp(this.cursorX, pointerX, Math.min(1, dt * 10));
    this.cursorY = lerp(this.cursorY, -pointerY, Math.min(1, dt * 10));

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const r = dim * 0.35;
    const alive = 1 - this.sleepBlend * 0.88;

    // Outer violet-cyan vacuum aura
    const aura = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.44);
    aura.addColorStop(0, rgba(this.pal.arcGlow, (0.28 + this.smoothAmp * 0.24) * alive));
    aura.addColorStop(0.55, rgba(this.pal.arcMain, 0.12 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.44, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Crystal vacuum glass globe interior ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    const bg = ctx.createRadialGradient(cx, cy, r * 0.06, cx, cy, r * 1.06);
    bg.addColorStop(0, rgba(this.pal.arcGlow, 0.28 * alive));
    bg.addColorStop(0.55, "rgba(18, 16, 40, 0.95)");
    bg.addColorStop(1, "rgba(9, 10, 24, 0.99)");
    ctx.fillStyle = bg;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // Subtle glass electrode insulator stem at bottom
    const stemW = r * 0.13;
    const stemG = ctx.createLinearGradient(cx - stemW, 0, cx + stemW, 0);
    stemG.addColorStop(0, "rgba(100, 116, 180, 0.22)");
    stemG.addColorStop(0.5, "rgba(216, 228, 255, 0.52)");
    stemG.addColorStop(1, "rgba(71, 85, 130, 0.22)");
    ctx.fillStyle = stemG;
    ctx.fillRect(cx - stemW * 0.5, cy + r * 0.16, stemW, r * 0.9);

    // --- 2. Branching high-voltage lightning arcs ---
    if (alive > 0.14) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";

      const tickRate = reduceMotion
        ? 450
        : Math.max(45, 95 - this.smoothAmp * 45 - this.thinkBlend * 28);
      const frameBucket = Math.floor(ts / tickRate);
      const boltCount =
        6 + (this.smoothAmp > 0.25 ? 2 : 0) + (this.thinkBlend > 0.4 ? 2 : 0);

      const cursorMag = Math.hypot(this.cursorX, this.cursorY);
      const cursorAngle = Math.atan2(this.cursorY, this.cursorX);
      const attractWeight = clamp(cursorMag * 0.95, 0, 0.85);

      for (let i = 0; i < boltCount; i += 1) {
        const baseA =
          (i / boltCount) * Math.PI * 2 +
          (reduceMotion ? 0 : ts * 0.00055 * (i % 2 === 0 ? 1 : -0.7));
        const jitterA = (hashNoise(frameBucket * 17 + i * 31) - 0.5) * 0.48;
        let ang = baseA + jitterA;

        // Pull first 2 arcs strongly toward hovered cursor (real Tesla globe touch physics!)
        const isAttracted = attractWeight > 0.2 && i < 2;
        if (isAttracted) {
          let diff = cursorAngle - ang;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          ang += diff * attractWeight;
        }

        const tx = cx + Math.cos(ang) * r * 0.95;
        const ty = cy + Math.sin(ang) * r * 0.95;

        this.strokeLightningBolt(
          ctx,
          cx,
          cy,
          tx,
          ty,
          frameBucket * 23 + i * 53,
          r * (0.14 + this.smoothAmp * 0.09),
          dim * (isAttracted ? 0.014 : 0.0105),
          (isAttracted ? 0.96 : 0.78) * alive,
          true,
        );

        // Glowing contact spark where bolt strikes inner glass wall
        const sparkR = r * (isAttracted ? 0.16 : 0.1) * (1 + this.smoothAmp * 0.45);
        const sg = ctx.createRadialGradient(tx, ty, 0, tx, ty, sparkR);
        sg.addColorStop(0, `rgba(255, 255, 255, ${(0.9 * alive).toFixed(3)})`);
        sg.addColorStop(0.45, rgba(this.pal.arcGlow, 0.65 * alive));
        sg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(tx, ty, sparkR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // --- 3. Central high-voltage plasma electrode sphere ---
    const coreR = r * (0.19 + this.smoothAmp * 0.045);
    const coreGlow = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * 2.2);
    coreGlow.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * (0.35 + alive * 0.65)).toFixed(3)})`);
    coreGlow.addColorStop(0.32, rgba(this.pal.core, 0.9));
    coreGlow.addColorStop(0.68, rgba(this.pal.arcGlow, 0.35 * alive));
    coreGlow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = coreGlow;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Specular electrode highlight
    const elecG = ctx.createRadialGradient(
      cx - coreR * 0.3,
      cy - coreR * 0.3,
      coreR * 0.08,
      cx,
      cy,
      coreR,
    );
    elecG.addColorStop(0, "#ffffff");
    elecG.addColorStop(0.48, rgba(this.pal.core, 0.92));
    elecG.addColorStop(1, "rgba(42, 24, 78, 0.95)");
    ctx.fillStyle = elecG;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    // --- 4. Glass vacuum dome glare & rim reflection ---
    const domeGlare = ctx.createRadialGradient(
      cx - r * 0.34,
      cy - r * 0.38,
      r * 0.02,
      cx - r * 0.3,
      cy - r * 0.34,
      r * 0.56,
    );
    domeGlare.addColorStop(0, "rgba(255, 255, 255, 0.66)");
    domeGlare.addColorStop(0.42, "rgba(220, 238, 255, 0.16)");
    domeGlare.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = domeGlare;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.3, cy - r * 0.34, r * 0.4, r * 0.21, -0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end glass clip

    // Glass shell outer edge rim
    const rimG = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    rimG.addColorStop(0, "rgba(255, 255, 255, 0.62)");
    rimG.addColorStop(0.5, rgba(this.pal.arcMain, 0.46));
    rimG.addColorStop(1, rgba(this.pal.arcGlow, 0.68));
    ctx.strokeStyle = rimG;
    ctx.lineWidth = Math.max(1.2, dim * 0.015);
    ctx.beginPath();
    ctx.arc(cx, cy, r - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.14,
        signal.progress,
        this.pal.arcMain,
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
