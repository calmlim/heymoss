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

interface DysonPalette {
  starCore: Rgb;
  starCorona: Rgb;
  conduit: Rgb;
  metalGold: Rgb;
}

const DYSON_PALETTES: Record<OrbState, DysonPalette> = {
  idle: {
    starCore: rgb(255, 246, 200),
    starCorona: rgb(251, 168, 52),
    conduit: rgb(56, 212, 248),
    metalGold: rgb(206, 174, 114),
  },
  listening: {
    starCore: rgb(232, 255, 248),
    starCorona: rgb(45, 224, 198),
    conduit: rgb(94, 242, 224),
    metalGold: rgb(190, 172, 132),
  },
  thinking: {
    starCore: rgb(246, 236, 255),
    starCorona: rgb(168, 128, 255),
    conduit: rgb(96, 190, 255),
    metalGold: rgb(202, 168, 124),
  },
  acting: {
    starCore: rgb(236, 252, 255),
    starCorona: rgb(56, 204, 255),
    conduit: rgb(34, 224, 252),
    metalGold: rgb(186, 172, 144),
  },
  waiting_approval: {
    starCore: rgb(255, 248, 212),
    starCorona: rgb(245, 132, 24),
    conduit: rgb(251, 191, 36),
    metalGold: rgb(224, 174, 92),
  },
  privacy_locked: {
    starCore: rgb(186, 198, 214),
    starCorona: rgb(96, 112, 134),
    conduit: rgb(100, 118, 140),
    metalGold: rgb(118, 114, 108),
  },
};

interface RingPoint3D {
  x: number;
  y: number;
  z: number;
}

function projectRing3D(
  radius: number,
  rotX: number,
  rotY: number,
  rotZ: number,
  samples: number,
): RingPoint3D[] {
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const cz = Math.cos(rotZ);
  const sz = Math.sin(rotZ);

  const pts: RingPoint3D[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const a = (i / samples) * Math.PI * 2;
    const x0 = Math.cos(a) * radius;
    const y0 = Math.sin(a) * radius;
    const z0 = 0;

    // Rotate X -> Y -> Z
    const y1 = y0 * cx - z0 * sx;
    const z1 = y0 * sx + z0 * cx;
    const x2 = x0 * cy + z1 * sy;
    const z2 = -x0 * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz;
    const y3 = x2 * sz + y1 * cz;

    pts.push({ x: x3, y: y3, z: z2 });
  }
  return pts;
}

/**
 * 12. Dyson Gyro — Space-opera 3-axis interlocking gold & ice-cyan metallic
 * gimbal rings with genuine 3D depth-sorted back/front occlusion spinning
 * around a blazing miniature star core.
 */
export class DysonGyroTheme implements OrbThemePlugin {
  readonly id = "dyson-gyro";
  readonly name = "Dyson Gyro";
  readonly chineseName = "戴森星门仪";
  readonly description =
    "Three interlocking 3D gold-and-cyan gimbal energy rings orbiting a blazing miniature star";
  readonly badge = "Star";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private spin = 0;
  private pal: DysonPalette = {
    starCore: { ...DYSON_PALETTES.idle.starCore },
    starCorona: { ...DYSON_PALETTES.idle.starCorona },
    conduit: { ...DYSON_PALETTES.idle.conduit },
    metalGold: { ...DYSON_PALETTES.idle.metalGold },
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

  private drawRingPass(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    pts: RingPoint3D[],
    bandWidth: number,
    pass: "back" | "front",
    useCyanConduit: boolean,
    alive: number,
  ): void {
    const dimShade = pass === "front" ? 1 : 0.58;
    const isFront = pass === "front";

    const strokeSegments = (strokeStyle: string, widthPx: number, glow?: string) => {
      ctx.save();
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = Math.max(1, widthPx);
      ctx.lineCap = "round";
      if (glow) {
        ctx.shadowColor = glow;
        ctx.shadowBlur = widthPx * 2.2;
      }
      ctx.beginPath();
      let drawing = false;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!;
        const inPass = isFront ? p.z >= 0 : p.z < 0;
        if (inPass) {
          if (!drawing) {
            ctx.moveTo(cx + p.x, cy + p.y);
            drawing = true;
          } else {
            ctx.lineTo(cx + p.x, cy + p.y);
          }
        } else {
          drawing = false;
        }
      }
      ctx.stroke();
      ctx.restore();
    };

    // Dark gunmetal outer chassis edge
    strokeSegments(
      `rgba(22, 30, 44, ${(0.95 * dimShade).toFixed(3)})`,
      bandWidth * 1.24,
    );
    // Burnished brushed gold / titanium body
    strokeSegments(
      rgba(this.pal.metalGold, 0.92 * dimShade),
      bandWidth * 0.88,
    );
    // Glowing recessed energy conduit strip
    if (useCyanConduit) {
      strokeSegments(
        rgba(this.pal.conduit, 0.92 * dimShade * alive),
        bandWidth * 0.34,
        rgba(this.pal.conduit, 0.8 * alive),
      );
    } else {
      strokeSegments(
        rgba(this.pal.starCore, 0.65 * dimShade * alive),
        bandWidth * 0.24,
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
    const tp = DYSON_PALETTES[targetState];
    const k = Math.min(1, dt * 6.5);
    this.pal.starCore = lerpRgb(this.pal.starCore, tp.starCore, k);
    this.pal.starCorona = lerpRgb(this.pal.starCorona, tp.starCorona, k);
    this.pal.conduit = lerpRgb(this.pal.conduit, tp.conduit, k);
    this.pal.metalGold = lerpRgb(this.pal.metalGold, tp.metalGold, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.tiltX = lerp(this.tiltX, pointerX * 0.35 + dragX * 0.45, Math.min(1, dt * 8));
    this.tiltY = lerp(this.tiltY, -pointerY * 0.35 + dragY * 0.45, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.2 : 1) *
      (0.55 + this.thinkBlend * 1.9 + this.smoothAmp * 1.4) *
      (1 - this.sleepBlend * 0.85);
    this.spin += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const maxR = dim * 0.375;
    const alive = 1 - this.sleepBlend * 0.72;

    // Warm solar + cyan energy halo
    const aura = ctx.createRadialGradient(cx, cy, maxR * 0.12, cx, cy, maxR * 1.38);
    aura.addColorStop(0, rgba(this.pal.starCorona, (0.4 + this.smoothAmp * 0.22) * alive));
    aura.addColorStop(0.55, rgba(this.pal.conduit, 0.14 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, maxR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // Build 3 interlocking 3D gimbal rings
    const alignFactor = this.sleepBlend * 0.65;
    const rings = [
      {
        pts: projectRing3D(
          maxR * (0.98 + this.smoothAmp * 0.03),
          1.22 - alignFactor * 0.3 + this.tiltY,
          0.12 + this.tiltX,
          this.spin * 0.42,
          56,
        ),
        width: dim * 0.044,
        cyan: true,
      },
      {
        pts: projectRing3D(
          maxR * 0.84,
          0.68 + this.spin * 0.52 + this.tiltY * 0.7,
          0.85 + this.spin * 0.36 + this.tiltX * 0.7,
          0.3,
          52,
        ),
        width: dim * 0.042,
        cyan: false,
      },
      {
        pts: projectRing3D(
          maxR * 0.68,
          -0.88 - this.spin * 0.68 + this.tiltY * 0.5,
          -0.62 + this.spin * 0.55 + this.tiltX * 0.5,
          0.8,
          48,
        ),
        width: dim * 0.038,
        cyan: true,
      },
    ];

    // 1) Render BACK halves of all 3 rings behind the miniature star
    for (const rg of rings) {
      this.drawRingPass(ctx, cx, cy, rg.pts, rg.width, "back", rg.cyan, alive);
    }

    // 2) Render central blazing miniature star core
    const starR = maxR * (0.28 + this.smoothAmp * 0.085 - this.sleepBlend * 0.07);
    ctx.save();
    ctx.globalCompositeOperation = "lighter";

    // Solar corona flare rays
    const coronaG = ctx.createRadialGradient(cx, cy, starR * 0.15, cx, cy, starR * 2.4);
    coronaG.addColorStop(0, rgba(this.pal.starCore, 0.98 * alive));
    coronaG.addColorStop(0.28, rgba(this.pal.starCorona, 0.85 * alive));
    coronaG.addColorStop(0.65, rgba(this.pal.starCorona, 0.22 * alive));
    coronaG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = coronaG;
    ctx.beginPath();
    ctx.arc(cx, cy, starR * 2.4, 0, Math.PI * 2);
    ctx.fill();

    // Solid incandescent star body
    const starG = ctx.createRadialGradient(
      cx - starR * 0.2,
      cy - starR * 0.2,
      0,
      cx,
      cy,
      starR,
    );
    starG.addColorStop(0, "#ffffff");
    starG.addColorStop(0.5, rgba(this.pal.starCore, 0.98));
    starG.addColorStop(1, rgba(this.pal.starCorona, 0.95));
    ctx.fillStyle = starG;
    ctx.beginPath();
    ctx.arc(cx, cy, starR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 3) Render FRONT halves of all 3 rings crossing cleanly over the star
    for (const rg of rings) {
      this.drawRingPass(ctx, cx, cy, rg.pts, rg.width, "front", rg.cyan, alive);
    }

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        maxR * 1.12,
        signal.progress,
        this.pal.conduit,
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
