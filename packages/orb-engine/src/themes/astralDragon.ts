import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawSoftGlowSpot,
  drawSpiritActingProgress,
  drawSpiritEye,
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

interface DragonPalette {
  bodyDark: Rgb;
  indigo: Rgb;
  aurora: Rgb;
  hornGold: Rgb;
  rim: Rgb;
  eyeCore: Rgb;
}

const DRAGON_PALETTES: Record<OrbState, DragonPalette> = {
  idle: {
    bodyDark: rgb(24, 20, 56),
    indigo: rgb(126, 114, 242),
    aurora: rgb(82, 232, 246),
    hornGold: rgb(255, 224, 138),
    rim: rgb(198, 218, 255),
    eyeCore: rgb(255, 252, 218),
  },
  listening: {
    bodyDark: rgb(16, 36, 62),
    indigo: rgb(104, 156, 252),
    aurora: rgb(72, 252, 226),
    hornGold: rgb(255, 240, 156),
    rim: rgb(176, 255, 244),
    eyeCore: rgb(255, 255, 228),
  },
  thinking: {
    bodyDark: rgb(34, 20, 66),
    indigo: rgb(168, 122, 255),
    aurora: rgb(206, 162, 255),
    hornGold: rgb(255, 226, 174),
    rim: rgb(228, 204, 255),
    eyeCore: rgb(255, 248, 255),
  },
  acting: {
    bodyDark: rgb(16, 32, 66),
    indigo: rgb(92, 152, 255),
    aurora: rgb(62, 228, 255),
    hornGold: rgb(255, 242, 178),
    rim: rgb(182, 246, 255),
    eyeCore: rgb(248, 254, 255),
  },
  waiting_approval: {
    bodyDark: rgb(52, 28, 22),
    indigo: rgb(232, 128, 98),
    aurora: rgb(255, 212, 108),
    hornGold: rgb(255, 244, 182),
    rim: rgb(255, 230, 156),
    eyeCore: rgb(255, 254, 228),
  },
  privacy_locked: {
    bodyDark: rgb(22, 26, 42),
    indigo: rgb(102, 108, 144),
    aurora: rgb(108, 136, 158),
    hornGold: rgb(168, 164, 158),
    rim: rgb(146, 160, 186),
    eyeCore: rgb(178, 188, 202),
  },
};

/**
 * 32. Astral Dragon — High-craft seamless 3/4-profile celestial baby dragon
 * spirit (36th grand-finale theme) with a single continuous S-curved dragon
 * silhouette (snout, graceful arched neck, chest, sinuous curling aurora tail),
 * swept-back gilded horns, sweeping starlit nebula wings, and glowing eye.
 */
export class AstralDragonTheme implements OrbThemePlugin {
  readonly id = "astral-dragon";
  readonly name = "Astral Dragon";
  readonly chineseName = "星光小龙";
  readonly description =
    "Frameless celestial indigo-aurora baby dragon spirit with starlit Fresnel wings, swept gilded horns, and curling tail";
  readonly badge = "Astral";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private phase = 0.25;
  private blinkTimer = 3.6;
  private blinkAmount = 0;
  private pal: DragonPalette = {
    bodyDark: { ...DRAGON_PALETTES.idle.bodyDark },
    indigo: { ...DRAGON_PALETTES.idle.indigo },
    aurora: { ...DRAGON_PALETTES.idle.aurora },
    hornGold: { ...DRAGON_PALETTES.idle.hornGold },
    rim: { ...DRAGON_PALETTES.idle.rim },
    eyeCore: { ...DRAGON_PALETTES.idle.eyeCore },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private gazeX = 0;
  private gazeY = 0;
  private tailTrail = 0;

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

  private drawNebulaWing(
    ctx: CanvasRenderingContext2D,
    side: 1 | -1,
    ox: number,
    oy: number,
    flap: number,
    fold: number,
    scale: number,
    s: number,
    dim: number,
    alive: number,
  ): void {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(side * scale, scale);
    ctx.rotate(lerp(flap, 0.72, fold));
    ctx.scale(lerp(1, 0.56, fold), lerp(1, 0.8, fold));

    const buildWing = () => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(s * 0.2, -s * 0.24, s * 0.56, -s * 0.52, s * 0.94, -s * 0.44);
      ctx.bezierCurveTo(s * 0.78, -s * 0.22, s * 0.72, -s * 0.08, s * 0.76, s * 0.04);
      ctx.bezierCurveTo(s * 0.54, -s * 0.04, s * 0.44, s * 0.06, s * 0.46, s * 0.22);
      ctx.bezierCurveTo(s * 0.26, s * 0.12, s * 0.12, s * 0.16, -s * 0.02, s * 0.2);
      ctx.closePath();
    };

    const wingFill = ctx.createLinearGradient(0, 0, s * 0.92, -s * 0.36);
    wingFill.addColorStop(0, rgba(this.pal.indigo, 0.46 * alive));
    wingFill.addColorStop(0.52, rgba(this.pal.aurora, (0.46 + this.smoothAmp * 0.14) * alive));
    wingFill.addColorStop(1, rgba(this.pal.indigo, 0.34 * alive));

    renderFresnelWisp(ctx, buildWing, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.3,
      innerFill: wingFill,
      fresnelColor: this.pal.aurora,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.72,
    });

    ctx.save();
    buildWing();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    drawSoftGlowSpot(ctx, s * 0.52, -s * 0.16, s * 0.46, this.pal.aurora, 0.42 * alive, true);

    ctx.strokeStyle = rgba(this.pal.rim, 0.44 * alive);
    ctx.lineWidth = Math.max(0.7, dim * 0.008);
    ctx.beginPath();
    ctx.moveTo(s * 0.04, -s * 0.02);
    ctx.quadraticCurveTo(s * 0.44, -s * 0.24, s * 0.9, -s * 0.42);
    ctx.moveTo(s * 0.24, -s * 0.14);
    ctx.quadraticCurveTo(s * 0.5, -s * 0.08, s * 0.74, s * 0.02);
    ctx.moveTo(s * 0.18, -s * 0.06);
    ctx.quadraticCurveTo(s * 0.32, s * 0.06, s * 0.44, s * 0.2);
    ctx.stroke();

    ctx.fillStyle = rgba(this.pal.eyeCore, 0.86 * alive);
    for (const [sx, sy, sr] of [
      [0.34, -0.14, 1.0],
      [0.54, -0.24, 1.15],
      [0.7, -0.32, 0.85],
      [0.44, -0.02, 0.8],
      [0.28, 0.06, 0.9],
    ] as const) {
      ctx.beginPath();
      ctx.arc(s * sx, s * sy, Math.max(0.65, dim * 0.009 * sr), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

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
    const tp = DRAGON_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.indigo = lerpRgb(this.pal.indigo, tp.indigo, k);
    this.pal.aurora = lerpRgb(this.pal.aurora, tp.aurora, k);
    this.pal.hornGold = lerpRgb(this.pal.hornGold, tp.hornGold, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.eyeCore = lerpRgb(this.pal.eyeCore, tp.eyeCore, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5));
    this.gazeX = lerp(this.gazeX, pointerX, Math.min(1, dt * 11));
    this.gazeY = lerp(this.gazeY, pointerY, Math.min(1, dt * 11));
    this.tailTrail = lerp(this.tailTrail, -dragX * 0.85, Math.min(1, dt * 6.5));

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (2.1 + this.smoothAmp * 2.7 + (signal.state === "acting" ? 1.7 : 0)) *
      (1 - this.sleepBlend * 0.78);
    this.phase += dt * rate;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 3.2 + (ts % 2500) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.14 ? Math.sin((this.blinkTimer / 0.14) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const flap = reduceMotion ? -0.04 : Math.sin(this.phase) * (0.22 + this.smoothAmp * 0.1) - 0.04;
    const hoverY = reduceMotion ? 0 : -Math.cos(this.phase) * dim * 0.025 * (1 - this.sleepBlend * 0.75);
    const cx = w * 0.52 + pointerX * dim * 0.028 + dragX * dim * 0.024;
    const cy = h * 0.5 + hoverY + pointerY * dim * 0.018 + dragY * dim * 0.022;
    const s = dim * 0.43;

    drawSoftGlowSpot(ctx, cx, cy, dim * 0.42, this.pal.indigo, 0.16 * alive, false);

    if (!reduceMotion) {
      drawSpiritMotes(ctx, cx, cy, dim * 0.88, this.phase * 0.48, this.pal.aurora, 8, alive);
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(clamp(pointerX * 0.1 + dragX * 0.18, -0.25, 0.25));

    // --- 1. Both sweeping starlit nebula wings layered cleanly behind dragon spine ---
    this.drawNebulaWing(ctx, -1, -s * 0.06, -s * 0.06, flap + 0.06, this.sleepBlend, 0.9, s, dim, alive * 0.88);
    this.drawNebulaWing(ctx, 1, s * 0.14, -s * 0.04, flap, this.sleepBlend, 1.0, s, dim, alive);

    // --- 2. Graceful swept-back gilded dragon horns (curving elegantly rearward & outward!) ---
    for (const [bx, by, cx1, cy1, tx, ty] of [
      [-0.14, -0.46, -0.1, -0.66, 0.02, -0.74],
      [0.02, -0.46, 0.16, -0.62, 0.34, -0.68],
    ] as const) {
      const buildHorn = () => {
        ctx.beginPath();
        ctx.moveTo(s * (bx - 0.045), s * by);
        ctx.quadraticCurveTo(s * cx1, s * cy1, s * tx, s * ty);
        ctx.quadraticCurveTo(s * (cx1 + 0.04), s * (cy1 + 0.07), s * (bx + 0.055), s * (by + 0.04));
        ctx.closePath();
      };
      const hornG = ctx.createLinearGradient(s * bx, s * by, s * tx, s * ty);
      hornG.addColorStop(0, rgba(this.pal.indigo, 0.5 * alive));
      hornG.addColorStop(0.5, rgba(this.pal.hornGold, 0.88 * alive));
      hornG.addColorStop(1, rgba(this.pal.eyeCore, 0.98 * alive));
      renderFresnelWisp(ctx, buildHorn, {
        darkBase: this.pal.bodyDark,
        darkAlpha: 0.24,
        innerFill: hornG,
        fresnelColor: this.pal.hornGold,
        rimColor: this.pal.eyeCore,
        dim,
        alive,
        glowScale: 0.45,
      });
    }

    // --- 3. Seamless 3/4-profile dragon silhouette: sculpted snout + arched neck + chest + curling aurora tail ---
    const tailSway =
      (reduceMotion ? 0 : Math.sin(this.phase * 1.3 - 0.8) * s * 0.09) +
      this.tailTrail * s * 0.2;

    const buildDragonBody = () => {
      ctx.beginPath();
      // Cute sculpted left-facing baby dragon snout tip
      ctx.moveTo(-s * 0.44, -s * 0.22);
      // Nose bridge rising smoothly into cute rounded dragon forehead
      ctx.bezierCurveTo(-s * 0.36, -s * 0.32, -s * 0.26, -s * 0.48, -s * 0.08, -s * 0.48);
      // Back of head with delicate swept cheek crest
      ctx.bezierCurveTo(s * 0.1, -s * 0.48, s * 0.2, -s * 0.36, s * 0.12, -s * 0.22);
      // Graceful S-curve back of dragon neck sweeping into arched back
      ctx.bezierCurveTo(s * 0.06, -s * 0.08, s * 0.26, s * 0.1, s * 0.28, s * 0.34);
      // Flowing seamlessly into long curling aurora dragon tail
      ctx.bezierCurveTo(s * 0.42, s * 0.54, s * 0.34 + tailSway, s * 0.82, -s * 0.14 + tailSway, s * 0.78);
      // Luminous pointed ribbon tail tip
      ctx.bezierCurveTo(-s * 0.28 + tailSway, s * 0.76, -s * 0.36 + tailSway, s * 0.78, -s * 0.44 + tailSway, s * 0.7);
      ctx.bezierCurveTo(-s * 0.28 + tailSway, s * 0.64, -s * 0.18 + tailSway, s * 0.68, -s * 0.06 + tailSway, s * 0.68);
      // Inner curve of tail returning into rounded dragon belly & tucked leg contour
      ctx.bezierCurveTo(s * 0.22 + tailSway * 0.6, s * 0.68, s * 0.22, s * 0.54, s * 0.06, s * 0.5);
      // Tucked hind leg bulge + cute soft belly
      ctx.bezierCurveTo(-s * 0.14, s * 0.5, -s * 0.26, s * 0.36, -s * 0.22, s * 0.16);
      // Cute tiny hovering forepaw silhouette protruding delicately at chest
      ctx.bezierCurveTo(-s * 0.32, s * 0.18, -s * 0.34, s * 0.08, -s * 0.22, s * 0.02);
      // Graceful front of neck rising to sculpted dragon chin & jaw
      ctx.bezierCurveTo(-s * 0.18, -s * 0.08, -s * 0.18, -s * 0.16, -s * 0.32, -s * 0.14);
      ctx.bezierCurveTo(-s * 0.42, -s * 0.14, -s * 0.46, -s * 0.18, -s * 0.44, -s * 0.22);
      ctx.closePath();
    };

    const dragonFill = ctx.createRadialGradient(-s * 0.08, -s * 0.02, s * 0.04, 0, s * 0.14, s * 0.78);
    dragonFill.addColorStop(0, rgba(this.pal.aurora, 0.56 * alive));
    dragonFill.addColorStop(0.48, rgba(this.pal.indigo, 0.46 * alive));
    dragonFill.addColorStop(0.82, rgba(this.pal.bodyDark, 0.44));
    dragonFill.addColorStop(1, rgba(this.pal.aurora, 0.54 * alive));

    renderFresnelWisp(ctx, buildDragonBody, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.38,
      innerFill: dragonFill,
      fresnelColor: this.pal.indigo,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.78,
    });

    // Clipped internal artistry: luminous aurora chest scales, subtle jaw & thigh contour arcs (zero overlap seams!)
    ctx.save();
    buildDragonBody();
    ctx.clip();
    ctx.globalCompositeOperation = "lighter";
    // Luminous pale-aurora chest & throat sheen
    ctx.beginPath();
    ctx.ellipse(-s * 0.12, s * 0.16, s * 0.1, s * 0.28, -0.14, 0, Math.PI * 2);
    ctx.fillStyle = rgba(this.pal.aurora, 0.36 * alive);
    ctx.fill();

    // Soft forehead glow & nose highlight
    drawSoftGlowSpot(ctx, -s * 0.2, -s * 0.32, s * 0.22, this.pal.aurora, 0.36 * alive, true);

    // 3 whisper chest-scale arcs + gentle haunch flow arc
    ctx.strokeStyle = rgba(this.pal.rim, 0.38 * alive);
    ctx.lineWidth = Math.max(0.65, dim * 0.0075);
    ctx.lineCap = "round";
    for (const py of [0.04, 0.15, 0.26] as const) {
      ctx.beginPath();
      ctx.moveTo(-s * 0.2, s * py);
      ctx.quadraticCurveTo(-s * 0.11, s * (py + 0.032), -s * 0.02, s * py);
      ctx.stroke();
    }
    // Delicate jawline & cheek curve defining the 3/4 dragon head cleanly
    ctx.beginPath();
    ctx.moveTo(-s * 0.28, -s * 0.14);
    ctx.quadraticCurveTo(-s * 0.06, -s * 0.16, s * 0.04, -s * 0.24);
    ctx.stroke();

    // Subtle starry shimmer freckles along flank & tail
    ctx.fillStyle = rgba(this.pal.eyeCore, 0.75 * alive);
    for (const [dx, dy] of [
      [0.06, 0.18],
      [0.14, 0.3],
      [0.24, 0.56],
      [-0.08, 0.72],
    ] as const) {
      ctx.beginPath();
      ctx.arc(s * dx, s * dy, Math.max(0.6, dim * 0.0085), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // --- 4. Bright expressive 3/4-profile glowing golden-white dragon eye + tiny far-eye glint ---
    const gx = this.gazeX * s * 0.045;
    const gy = this.gazeY * s * 0.035;
    drawSpiritEye(
      ctx,
      -s * 0.16 + gx,
      -s * 0.29 + gy,
      s * 0.064,
      s * 0.072,
      this.pal.eyeCore,
      this.pal.hornGold,
      this.blinkAmount,
      asleep,
      alive,
    );
    // Tiny far eye glint near snout bridge (true 3/4 perspective)
    drawSpiritEye(
      ctx,
      -s * 0.32 + gx * 0.6,
      -s * 0.28 + gy * 0.8,
      s * 0.028,
      s * 0.042,
      this.pal.eyeCore,
      this.pal.hornGold,
      this.blinkAmount,
      asleep,
      alive * 0.85,
    );

    ctx.restore();

    if (signal.state === "acting" && typeof signal.progress === "number") {
      drawSpiritActingProgress(
        ctx,
        w * 0.5,
        h * 0.92,
        dim * 0.44,
        signal.progress,
        this.pal.aurora,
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
