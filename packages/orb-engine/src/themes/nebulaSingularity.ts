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

interface NebulaPalette {
  core: Rgb;
  ringA: Rgb;
  ringB: Rgb;
  star: Rgb;
}

const NEBULA_PALETTES: Record<OrbState, NebulaPalette> = {
  idle: {
    core: rgb(99, 102, 241),
    ringA: rgb(56, 189, 248),
    ringB: rgb(192, 132, 252),
    star: rgb(224, 242, 254),
  },
  listening: {
    core: rgb(45, 212, 191),
    ringA: rgb(56, 224, 248),
    ringB: rgb(167, 139, 250),
    star: rgb(204, 251, 241),
  },
  thinking: {
    core: rgb(139, 92, 246),
    ringA: rgb(232, 121, 249),
    ringB: rgb(96, 165, 250),
    star: rgb(245, 208, 254),
  },
  acting: {
    core: rgb(14, 165, 233),
    ringA: rgb(34, 211, 238),
    ringB: rgb(129, 140, 248),
    star: rgb(186, 230, 253),
  },
  waiting_approval: {
    core: rgb(217, 119, 6),
    ringA: rgb(251, 191, 36),
    ringB: rgb(244, 114, 182),
    star: rgb(254, 243, 199),
  },
  privacy_locked: {
    core: rgb(51, 65, 85),
    ringA: rgb(100, 116, 139),
    ringB: rgb(71, 85, 105),
    star: rgb(148, 163, 184),
  },
};

const CORE_STARS: ReadonlyArray<{ x: number; y: number; size: number; phase: number }> = [
  { x: -0.45, y: -0.32, size: 1.0, phase: 0.4 },
  { x: 0.34, y: -0.42, size: 0.85, phase: 1.7 },
  { x: 0.12, y: 0.08, size: 1.35, phase: 2.3 },
  { x: -0.22, y: 0.36, size: 0.9, phase: 3.1 },
  { x: 0.48, y: 0.24, size: 0.75, phase: 4.4 },
  { x: -0.58, y: 0.06, size: 0.7, phase: 5.2 },
  { x: -0.05, y: -0.55, size: 0.8, phase: 0.9 },
  { x: 0.25, y: 0.48, size: 0.7, phase: 2.8 },
];

const ORBIT_SPARKLES: ReadonlyArray<{ angle: number; radiusScale: number; speed: number; size: number }> = [
  { angle: 0.4, radiusScale: 1.56, speed: 0.55, size: 1.0 },
  { angle: 2.3, radiusScale: 1.42, speed: -0.42, size: 0.8 },
  { angle: 4.1, radiusScale: 1.66, speed: 0.36, size: 1.15 },
  { angle: 5.5, radiusScale: 1.32, speed: 0.68, size: 0.75 },
];

/**
 * 4. Nebula Singularity — Dreamy sci-fi cosmic singularity sphere surrounded
 * by 3D-perspective tilted iridescent stardust rings with proper back/front
 * occlusion, parallax tilt, and orbiting starlight sparkles.
 */
export class NebulaSingularityTheme implements OrbThemePlugin {
  readonly id = "nebula-singularity";
  readonly name = "Nebula Singularity";
  readonly chineseName = "梦幻星云核";
  readonly description =
    "Dreamy sci-fi cosmic orb with 3D-tilted iridescent stardust rings and orbiting starlight";
  readonly badge = "Sci-Fi";
  readonly category = "sci-fi" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private spin = 0;
  private pal: NebulaPalette = {
    core: { ...NEBULA_PALETTES.idle.core },
    ringA: { ...NEBULA_PALETTES.idle.ringA },
    ringB: { ...NEBULA_PALETTES.idle.ringB },
    star: { ...NEBULA_PALETTES.idle.star },
  };
  private tiltAngle = -0.36;
  private tiltSquash = 0.34;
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
    const tp = NEBULA_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.core = lerpRgb(this.pal.core, tp.core, k);
    this.pal.ringA = lerpRgb(this.pal.ringA, tp.ringA, k);
    this.pal.ringB = lerpRgb(this.pal.ringB, tp.ringB, k);
    this.pal.star = lerpRgb(this.pal.star, tp.star, k);

    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 12));

    // Parallax 3D ring orientation following cursor & sleep eclipse flattening
    const targetAngle =
      lerp(-0.38, -0.06, this.sleepBlend) + pointerX * 0.24 + dragX * 0.22;
    const targetSquash = clamp(
      lerp(0.34, 0.14, this.sleepBlend) - pointerY * 0.12 + this.smoothAmp * 0.06,
      0.12,
      0.52,
    );
    this.tiltAngle = lerp(this.tiltAngle, targetAngle, Math.min(1, dt * 7));
    this.tiltSquash = lerp(this.tiltSquash, targetSquash, Math.min(1, dt * 7));

    const spinRate =
      (reduceMotion ? 0.25 : 1.0) *
      (1 + this.thinkBlend * 2.4 + this.smoothAmp * 1.6 - this.sleepBlend * 0.7);
    this.spin += dt * spinRate;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const coreR = dim * 0.245 * (1 + this.smoothAmp * 0.045);

    // Deep cosmic nebula outer glow
    const bgGlow = ctx.createRadialGradient(cx, cy, coreR * 0.4, cx, cy, dim * 0.48);
    bgGlow.addColorStop(0, rgba(this.pal.ringB, 0.28 + this.smoothAmp * 0.18));
    bgGlow.addColorStop(0.55, rgba(this.pal.ringA, 0.1));
    bgGlow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = bgGlow;
    ctx.beginPath();
    ctx.arc(cx, cy, dim * 0.48, 0, Math.PI * 2);
    ctx.fill();

    // Helper to draw back or front half of the 3D stardust rings
    const drawRingsHalf = (half: "back" | "front") => {
      const startA = half === "back" ? Math.PI : 0;
      const endA = half === "back" ? Math.PI * 2 : Math.PI;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(this.tiltAngle);
      ctx.globalCompositeOperation = "lighter";

      const ringSpecs: Array<{
        rxScale: number;
        color: Rgb;
        widthScale: number;
        alpha: number;
      }> = [
        { rxScale: 1.72 + this.smoothAmp * 0.12, color: this.pal.ringA, widthScale: 0.068, alpha: 0.42 },
        { rxScale: 1.54 + this.smoothAmp * 0.09, color: this.pal.ringB, widthScale: 0.052, alpha: 0.62 },
        { rxScale: 1.38 + this.smoothAmp * 0.06, color: this.pal.star, widthScale: 0.022, alpha: 0.72 },
      ];

      for (const rs of ringSpecs) {
        const rx = coreR * rs.rxScale;
        const ry = rx * this.tiltSquash;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, startA, endA);
        ctx.strokeStyle = rgba(
          rs.color,
          rs.alpha * (half === "front" ? 1 : 0.62) * (1 - this.sleepBlend * 0.55),
        );
        ctx.lineWidth = Math.max(1.2, coreR * rs.widthScale);
        ctx.shadowColor = rgba(rs.color, 0.8);
        ctx.shadowBlur = dim * 0.04;
        ctx.stroke();
        ctx.restore();
      }

      // Orbiting starlight sparkles & 4-point star flares
      for (const sp of ORBIT_SPARKLES) {
        const ang = sp.angle + this.spin * sp.speed;
        const sinA = Math.sin(ang);
        const isFront = sinA >= 0;
        if ((half === "front") !== isFront) continue;
        const rx = coreR * (sp.radiusScale + this.smoothAmp * 0.1);
        const ry = rx * this.tiltSquash;
        const px = Math.cos(ang) * rx;
        const py = sinA * ry;
        const twinkle = 0.65 + 0.35 * Math.sin(ts * 0.006 + sp.angle * 3);
        const sr = Math.max(1.2, dim * 0.015 * sp.size * twinkle);

        ctx.fillStyle = rgba(this.pal.star, 0.92 * twinkle * (1 - this.sleepBlend * 0.6));
        ctx.beginPath();
        ctx.arc(px, py, sr, 0, Math.PI * 2);
        ctx.fill();

        // Delicate 4-point starlight cross on larger sparkles
        if (sp.size >= 1.0 && this.sleepBlend < 0.5) {
          ctx.strokeStyle = rgba(this.pal.star, 0.75 * twinkle);
          ctx.lineWidth = Math.max(0.8, dim * 0.006);
          const arm = sr * 2.8;
          ctx.beginPath();
          ctx.moveTo(px - arm, py);
          ctx.lineTo(px + arm, py);
          ctx.moveTo(px, py - arm);
          ctx.lineTo(px, py + arm);
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    // 1) Draw BACK half of rings behind sphere
    drawRingsHalf("back");

    // 2) Draw central cosmic singularity sphere
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.clip();

    const sphereG = ctx.createRadialGradient(
      cx - coreR * 0.25,
      cy - coreR * 0.3,
      coreR * 0.06,
      cx,
      cy,
      coreR * 1.06,
    );
    sphereG.addColorStop(0, rgba(this.pal.ringA, 0.78));
    sphereG.addColorStop(0.35, rgba(this.pal.core, 0.94));
    sphereG.addColorStop(0.75, "rgba(18, 22, 54, 0.98)");
    sphereG.addColorStop(1, "rgba(6, 8, 22, 1)");
    ctx.fillStyle = sphereG;
    ctx.fillRect(cx - coreR, cy - coreR, coreR * 2, coreR * 2);

    // Swirling internal nebula clouds
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const nebX = cx + Math.cos(this.spin * 0.6) * coreR * 0.26;
    const nebY = cy + Math.sin(this.spin * 0.6) * coreR * 0.22;
    const nebG = ctx.createRadialGradient(nebX, nebY, 0, nebX, nebY, coreR * 0.85);
    nebG.addColorStop(0, rgba(this.pal.ringB, 0.52 * (1 - this.sleepBlend * 0.6)));
    nebG.addColorStop(0.6, rgba(this.pal.ringA, 0.18));
    nebG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = nebG;
    ctx.fillRect(cx - coreR, cy - coreR, coreR * 2, coreR * 2);

    // Twinkling stars embedded inside the cosmic core
    for (const st of CORE_STARS) {
      const rot = this.spin * 0.25;
      const sx = cx + (st.x * Math.cos(rot) - st.y * Math.sin(rot)) * coreR * 0.88;
      const sy = cy + (st.x * Math.sin(rot) + st.y * Math.cos(rot)) * coreR * 0.88;
      const tw = 0.45 + 0.55 * Math.sin(ts * 0.005 + st.phase);
      ctx.fillStyle = rgba(this.pal.star, tw * (1 - this.sleepBlend * 0.6));
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.8, coreR * 0.042 * st.size), 0, Math.PI * 2);
      ctx.fill();
    }

    // Luminous center star core (brightens when thinking)
    const centerPulse = 0.22 + this.thinkBlend * 0.22 + this.smoothAmp * 0.14;
    const centerG = ctx.createRadialGradient(cx, cy, 0, cx, cy, coreR * centerPulse * 2);
    centerG.addColorStop(0, rgba(this.pal.star, 0.9 * (1 - this.sleepBlend * 0.7)));
    centerG.addColorStop(0.4, rgba(this.pal.ringA, 0.35));
    centerG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = centerG;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * centerPulse * 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Subtle glass rim reflection on top-left of sphere
    ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
    ctx.beginPath();
    ctx.ellipse(
      cx - coreR * 0.34,
      cy - coreR * 0.36,
      coreR * 0.32,
      coreR * 0.16,
      -0.7,
      0,
      Math.PI * 2,
    );
    ctx.fill();

    ctx.restore(); // end core clip

    // Luminous atmospheric rim
    ctx.strokeStyle = rgba(this.pal.ringA, 0.55 * (1 - this.sleepBlend * 0.5));
    ctx.lineWidth = Math.max(1, dim * 0.012);
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.stroke();

    // 3) Draw FRONT half of rings cleanly crossing in front of sphere
    drawRingsHalf("front");

    // Listening gravitational ripple pulse
    if (signal.state === "listening" && this.smoothAmp > 0.08 && !reduceMotion) {
      const ripplePhase = (ts * 0.0018) % 1;
      const rr = coreR * (1.08 + ripplePhase * 0.75);
      ctx.strokeStyle = rgba(this.pal.ringA, (1 - ripplePhase) * 0.42 * this.smoothAmp);
      ctx.lineWidth = Math.max(1, dim * 0.01);
      ctx.beginPath();
      ctx.arc(cx, cy, rr, 0, Math.PI * 2);
      ctx.stroke();
    }

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        coreR * 1.56,
        signal.progress,
        this.pal.ringA,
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
