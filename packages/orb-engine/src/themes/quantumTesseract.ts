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

interface TesseractPalette {
  edgeOuter: Rgb;
  edgeInner: Rgb;
  node: Rgb;
  field: Rgb;
}

const TESSERACT_PALETTES: Record<OrbState, TesseractPalette> = {
  idle: {
    edgeOuter: rgb(96, 185, 255),
    edgeInner: rgb(168, 130, 255),
    node: rgb(224, 248, 255),
    field: rgb(72, 118, 255),
  },
  listening: {
    edgeOuter: rgb(45, 232, 212),
    edgeInner: rgb(96, 175, 255),
    node: rgb(220, 255, 250),
    field: rgb(45, 212, 191),
  },
  thinking: {
    edgeOuter: rgb(192, 132, 252),
    edgeInner: rgb(56, 212, 255),
    node: rgb(245, 230, 255),
    field: rgb(147, 51, 234),
  },
  acting: {
    edgeOuter: rgb(34, 211, 238),
    edgeInner: rgb(99, 102, 241),
    node: rgb(224, 250, 255),
    field: rgb(14, 165, 233),
  },
  waiting_approval: {
    edgeOuter: rgb(251, 191, 36),
    edgeInner: rgb(244, 114, 182),
    node: rgb(254, 249, 195),
    field: rgb(245, 158, 11),
  },
  privacy_locked: {
    edgeOuter: rgb(110, 128, 152),
    edgeInner: rgb(82, 96, 118),
    node: rgb(164, 178, 196),
    field: rgb(71, 85, 105),
  },
};

// All 16 vertices of a 4D hypercube (tesseract): (±1, ±1, ±1, ±1)
const HYPERCUBE_VERTS: ReadonlyArray<readonly [number, number, number, number]> =
  Array.from({ length: 16 }, (_, idx) => [
    idx & 1 ? 1 : -1,
    idx & 2 ? 1 : -1,
    idx & 4 ? 1 : -1,
    idx & 8 ? 1 : -1,
  ]);

// All 32 edges connecting vertices differing by exactly 1 bit
const HYPERCUBE_EDGES: ReadonlyArray<readonly [number, number, boolean]> = (() => {
  const edges: Array<readonly [number, number, boolean]> = [];
  for (let i = 0; i < 16; i += 1) {
    for (let bit = 0; bit < 4; bit += 1) {
      const j = i ^ (1 << bit);
      if (i < j) {
        // bit === 3 connects the inner and outer 3D cubes along W
        edges.push([i, j, bit === 3]);
      }
    }
  }
  return edges;
})();

/**
 * 10. Quantum Tesseract — True 4D hypercube mathematically projected into 3D/2D
 * inside a translucent sapphire force-field glass sphere, with parallax tilt,
 * voice-reactive inner hypercube breathing, and 4D XW inversion during thinking.
 */
export class QuantumTesseractTheme implements OrbThemePlugin {
  readonly id = "quantum-tesseract";
  readonly name = "Quantum Tesseract";
  readonly chineseName = "量子超立方";
  readonly description =
    "True 4D rotating wireframe hypercube inside a translucent sapphire quantum force-field";
  readonly badge = "4D";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private angleY = 0.68;
  private angleX = 0.45;
  private angleXW = 0;
  private pal: TesseractPalette = {
    edgeOuter: { ...TESSERACT_PALETTES.idle.edgeOuter },
    edgeInner: { ...TESSERACT_PALETTES.idle.edgeInner },
    node: { ...TESSERACT_PALETTES.idle.node },
    field: { ...TESSERACT_PALETTES.idle.field },
  };
  private smoothAmp = 0;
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
    const { pointerX, pointerY, dragX, dragY, amp } = readSignalMotion(signal);

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    const tp = TESSERACT_PALETTES[targetState];
    const k = Math.min(1, dt * 6.5);
    this.pal.edgeOuter = lerpRgb(this.pal.edgeOuter, tp.edgeOuter, k);
    this.pal.edgeInner = lerpRgb(this.pal.edgeInner, tp.edgeInner, k);
    this.pal.node = lerpRgb(this.pal.node, tp.node, k);
    this.pal.field = lerpRgb(this.pal.field, tp.field, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 14));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.tiltX = lerp(this.tiltX, pointerX * 0.55 + dragX * 0.65, Math.min(1, dt * 8));
    this.tiltY = lerp(this.tiltY, -pointerY * 0.45 + dragY * 0.55, Math.min(1, dt * 8));

    const speed = (reduceMotion ? 0.2 : 1) * (1 - this.sleepBlend * 0.85);
    this.angleY += dt * speed * (0.48 + this.smoothAmp * 0.9 + Math.abs(dragX) * 1.4);
    this.angleX += dt * speed * (0.18 + this.thinkBlend * 0.35);
    // True 4D XW rotation accelerates smoothly during thinking, gently oscillates otherwise
    if (this.thinkBlend > 0.15) {
      this.angleXW += dt * speed * (0.95 + this.thinkBlend * 0.9);
    } else if (!reduceMotion) {
      this.angleXW = lerp(
        this.angleXW,
        Math.sin(ts * 0.0008) * 0.28,
        Math.min(1, dt * 2.5),
      );
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const sphereR = dim * 0.35;
    const alive = 1 - this.sleepBlend * 0.65;

    // Outer quantum aura
    const aura = ctx.createRadialGradient(cx, cy, sphereR * 0.5, cx, cy, sphereR * 1.44);
    aura.addColorStop(0, rgba(this.pal.field, (0.28 + this.smoothAmp * 0.2) * alive));
    aura.addColorStop(0.55, rgba(this.pal.edgeInner, 0.1 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, sphereR * 1.44, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Translucent sapphire glass force-field sphere ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, sphereR, 0, Math.PI * 2);
    ctx.clip();

    const bg = ctx.createRadialGradient(
      cx - sphereR * 0.25,
      cy - sphereR * 0.28,
      sphereR * 0.06,
      cx,
      cy,
      sphereR * 1.08,
    );
    bg.addColorStop(0, "rgba(44, 62, 112, 0.84)");
    bg.addColorStop(0.55, "rgba(16, 24, 52, 0.94)");
    bg.addColorStop(1, "rgba(8, 12, 28, 0.98)");
    ctx.fillStyle = bg;
    ctx.fillRect(cx - sphereR, cy - sphereR, sphereR * 2, sphereR * 2);

    // Internal quantum core fog
    const fog = ctx.createRadialGradient(cx, cy, 0, cx, cy, sphereR * 0.72);
    fog.addColorStop(0, rgba(this.pal.edgeInner, 0.38 * alive));
    fog.addColorStop(0.5, rgba(this.pal.edgeOuter, 0.16 * alive));
    fog.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = fog;
    ctx.fillRect(cx - sphereR, cy - sphereR, sphereR * 2, sphereR * 2);

    // --- 2. Project 16 4D hypercube vertices to 2D ---
    const cosXW = Math.cos(this.angleXW);
    const sinXW = Math.sin(this.angleXW);
    const ry = this.angleY + this.tiltX;
    const rx = this.angleX + this.tiltY;
    const cosY = Math.cos(ry);
    const sinY = Math.sin(ry);
    const cosX = Math.cos(rx);
    const sinX = Math.sin(rx);
    const wDist = 2.75 - this.smoothAmp * 0.22;
    const zDist = 3.8;
    const scale = sphereR * 1.62;

    const projected = HYPERCUBE_VERTS.map(([vx, vy, vz, vw]) => {
      // 4D rotation in XW plane
      const x4 = vx * cosXW - vw * sinXW;
      const w4 = vx * sinXW + vw * cosXW;
      // 4D -> 3D perspective projection
      const p4 = 1 / Math.max(0.6, wDist - w4);
      const x3 = x4 * p4;
      const y3 = vy * p4;
      const z3 = vz * p4;

      // 3D rotation around Y then X
      const rx1 = x3 * cosY - z3 * sinY;
      const rz1 = x3 * sinY + z3 * cosY;
      const ry2 = y3 * cosX - rz1 * sinX;
      const rz2 = y3 * sinX + rz1 * cosX;

      const p3 = 1 / Math.max(0.8, zDist - rz2);
      return {
        x: cx + rx1 * p3 * scale,
        y: cy + ry2 * p3 * scale,
        depth: rz2,
        wDepth: w4,
      };
    });

    // Draw edges with additive neon laser glow
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (const [i, j, isConnector] of HYPERCUBE_EDGES) {
      const a = projected[i]!;
      const b = projected[j]!;
      const avgW = (a.wDepth + b.wDepth) * 0.5;
      const depthAlpha = clamp(0.45 + ((a.depth + b.depth) * 0.5 + 0.8) * 0.32, 0.25, 1);
      const col = isConnector || avgW < 0 ? this.pal.edgeInner : this.pal.edgeOuter;

      ctx.strokeStyle = rgba(col, depthAlpha * 0.88 * alive);
      ctx.lineWidth = Math.max(
        1,
        dim * (isConnector ? 0.01 : 0.0135) * (0.75 + depthAlpha * 0.35),
      );
      ctx.shadowColor = rgba(col, 0.85 * alive);
      ctx.shadowBlur = dim * 0.035;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }

    // Glowing vertex quantum nodes
    for (const p of projected) {
      const nr = Math.max(
        1.4,
        dim * (0.016 + (p.depth + 0.9) * 0.004 + this.smoothAmp * 0.008),
      );
      const ng = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, nr * 2.4);
      ng.addColorStop(0, rgba(this.pal.node, 0.96 * alive));
      ng.addColorStop(0.42, rgba(this.pal.edgeOuter, 0.65 * alive));
      ng.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = ng;
      ctx.beginPath();
      ctx.arc(p.x, p.y, nr * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Force-field dome top-left crystal glare
    const glare = ctx.createRadialGradient(
      cx - sphereR * 0.34,
      cy - sphereR * 0.36,
      sphereR * 0.02,
      cx - sphereR * 0.3,
      cy - sphereR * 0.32,
      sphereR * 0.56,
    );
    glare.addColorStop(0, "rgba(255, 255, 255, 0.58)");
    glare.addColorStop(0.45, "rgba(186, 230, 253, 0.14)");
    glare.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare;
    ctx.beginPath();
    ctx.ellipse(
      cx - sphereR * 0.3,
      cy - sphereR * 0.34,
      sphereR * 0.42,
      sphereR * 0.22,
      -0.62,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.restore(); // end sphere clip

    // Crisp sapphire-violet glass outer rim
    const rimG = ctx.createLinearGradient(
      cx - sphereR,
      cy - sphereR,
      cx + sphereR,
      cy + sphereR,
    );
    rimG.addColorStop(0, "rgba(224, 242, 254, 0.7)");
    rimG.addColorStop(0.5, rgba(this.pal.edgeOuter, 0.45));
    rimG.addColorStop(1, rgba(this.pal.edgeInner, 0.65));
    ctx.strokeStyle = rimG;
    ctx.lineWidth = Math.max(1.2, dim * 0.014);
    ctx.beginPath();
    ctx.arc(cx, cy, sphereR - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        sphereR * 1.14,
        signal.progress,
        this.pal.edgeOuter,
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
