import type { OrbSignalFrame, OrbState } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawSoftGlowSpot,
  drawSpiritActingProgress,
  drawSpiritEye,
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

interface WhalePalette {
  bodyDark: Rgb;
  backBlue: Rgb;
  bellyMist: Rgb;
  rim: Rgb;
  bubble: Rgb;
}

const WHALE_PALETTES: Record<OrbState, WhalePalette> = {
  idle: {
    bodyDark: rgb(14, 34, 62),
    backBlue: rgb(68, 194, 242),
    bellyMist: rgb(198, 242, 255),
    rim: rgb(188, 244, 255),
    bubble: rgb(228, 252, 255),
  },
  listening: {
    bodyDark: rgb(12, 44, 60),
    backBlue: rgb(56, 234, 218),
    bellyMist: rgb(196, 255, 246),
    rim: rgb(172, 255, 242),
    bubble: rgb(228, 255, 250),
  },
  thinking: {
    bodyDark: rgb(28, 26, 68),
    backBlue: rgb(134, 156, 252),
    bellyMist: rgb(218, 222, 255),
    rim: rgb(208, 202, 255),
    bubble: rgb(238, 232, 255),
  },
  acting: {
    bodyDark: rgb(14, 36, 70),
    backBlue: rgb(54, 212, 255),
    bellyMist: rgb(206, 246, 255),
    rim: rgb(174, 242, 255),
    bubble: rgb(228, 252, 255),
  },
  waiting_approval: {
    bodyDark: rgb(48, 32, 22),
    backBlue: rgb(244, 184, 88),
    bellyMist: rgb(255, 238, 192),
    rim: rgb(255, 228, 158),
    bubble: rgb(255, 248, 214),
  },
  privacy_locked: {
    bodyDark: rgb(20, 28, 42),
    backBlue: rgb(96, 122, 148),
    bellyMist: rgb(150, 168, 186),
    rim: rgb(144, 164, 188),
    bubble: rgb(162, 178, 198),
  },
};

const GALAXY_SPECKS: ReadonlyArray<{ x: number; y: number; r: number; ph: number }> = [
  { x: -0.44, y: -0.14, r: 0.9, ph: 0.3 },
  { x: -0.26, y: -0.17, r: 1.15, ph: 1.2 },
  { x: -0.12, y: -0.1, r: 0.85, ph: 2.1 },
  { x: 0.04, y: -0.06, r: 1.2, ph: 3.0 },
  { x: 0.18, y: -0.01, r: 0.9, ph: 4.1 },
  { x: 0.34, y: -0.04, r: 1.05, ph: 5.0 },
  { x: 0.48, y: -0.12, r: 0.85, ph: 1.7 },
  { x: -0.02, y: 0.04, r: 0.75, ph: 2.8 },
  { x: 0.24, y: 0.07, r: 0.8, ph: 3.7 },
  { x: 0.62, y: -0.26, r: 0.95, ph: 0.8 },
];

/**
 * 28. Sky Whale — High-craft frameless translucent celestial baby whale spirit
 * with glassy Fresnel silhouette, pleated pearlescent belly mist, twinkling
 * dorsal constellation dust, layered pectoral fins, and glossy light bubbles.
 */
export class SkyWhaleTheme implements OrbThemePlugin {
  readonly id = "sky-whale";
  readonly name = "Sky Whale";
  readonly chineseName = "星光鲸";
  readonly description =
    "Frameless glassy celestial baby whale spirit with Fresnel glow, starry back mist, and voice-reactive bubbles";
  readonly badge = "Whale";
  readonly category = "creature" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private swimPhase = 0.4;
  private blinkTimer = 3.8;
  private blinkAmount = 0;
  private pal: WhalePalette = {
    bodyDark: { ...WHALE_PALETTES.idle.bodyDark },
    backBlue: { ...WHALE_PALETTES.idle.backBlue },
    bellyMist: { ...WHALE_PALETTES.idle.bellyMist },
    rim: { ...WHALE_PALETTES.idle.rim },
    bubble: { ...WHALE_PALETTES.idle.bubble },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private pitch = 0;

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
    const tp = WHALE_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bodyDark = lerpRgb(this.pal.bodyDark, tp.bodyDark, k);
    this.pal.backBlue = lerpRgb(this.pal.backBlue, tp.backBlue, k);
    this.pal.bellyMist = lerpRgb(this.pal.bellyMist, tp.bellyMist, k);
    this.pal.rim = lerpRgb(this.pal.rim, tp.rim, k);
    this.pal.bubble = lerpRgb(this.pal.bubble, tp.bubble, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 12));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 5));
    this.pitch = lerp(
      this.pitch,
      clamp(pointerY * 0.14 + dragY * 0.2, -0.32, 0.32),
      Math.min(1, dt * 6),
    );

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (1.55 + this.smoothAmp * 1.9 + (signal.state === "acting" ? 1.1 : 0)) *
      (1 - this.sleepBlend * 0.72);
    this.swimPhase += dt * rate;

    if (!asleep && !reduceMotion) {
      this.blinkTimer -= dt;
      if (this.blinkTimer <= 0) {
        this.blinkTimer = 3.5 + (ts % 2800) / 1000;
      }
      this.blinkAmount = this.blinkTimer < 0.15 ? Math.sin((this.blinkTimer / 0.15) * Math.PI) : 0;
    } else {
      this.blinkAmount = 0;
    }

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const alive = 1 - this.sleepBlend * 0.52;
    const bobY = reduceMotion ? 0 : Math.sin(this.swimPhase) * dim * 0.026;
    const cx = w * 0.49 + pointerX * dim * 0.03 + dragX * dim * 0.026;
    const cy = h * 0.57 + bobY + pointerY * dim * 0.02 + dragY * dim * 0.022;
    const s = dim * 0.46;
    const tailBeat = reduceMotion ? 0 : Math.sin(this.swimPhase - 0.7) * s * 0.085;

    // Soft open celestial glow behind whale (no orb shell)
    drawSoftGlowSpot(ctx, cx, cy - s * 0.04, dim * 0.42, this.pal.backBlue, 0.15 * alive, false);

    // --- 1. Glossy rising luminous blowhole bubbles ---
    const bubbleCount = signal.state === "listening" ? 5 : 3;
    for (let i = 0; i < bubbleCount; i += 1) {
      const life = reduceMotion ? (i + 0.35) / bubbleCount : (ts * 0.0004 + i * (1 / bubbleCount)) % 1;
      const bx = cx - s * 0.24 + Math.sin(life * 5.0 + i * 2.2) * s * 0.08 + pointerX * dim * 0.014;
      const by = cy - s * 0.26 - life * s * (0.58 + this.smoothAmp * 0.2);
      const br = Math.max(1.2, dim * (0.013 + (i % 3) * 0.007 + this.smoothAmp * 0.01) * (0.65 + life * 0.5));
      const ba = Math.sin(life * Math.PI) * (0.72 + this.smoothAmp * 0.25) * alive;
      if (ba > 0.03) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        const bg = ctx.createRadialGradient(bx - br * 0.3, by - br * 0.3, br * 0.1, bx, by, br);
        bg.addColorStop(0, `rgba(255, 255, 255, ${(ba * 0.7).toFixed(3)})`);
        bg.addColorStop(0.55, rgba(this.pal.bubble, ba * 0.18));
        bg.addColorStop(1, rgba(this.pal.rim, ba * 0.65));
        ctx.fillStyle = bg;
        ctx.fill();
        ctx.strokeStyle = rgba(this.pal.bubble, ba * 0.85);
        ctx.lineWidth = Math.max(0.7, dim * 0.007);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.pitch);

    // --- 2. Far-side pectoral fin (darker translucent depth) ---
    const finStroke = reduceMotion ? 0 : Math.sin(this.swimPhase + 0.5) * 0.14;
    ctx.save();
    ctx.translate(-s * 0.32, s * 0.22);
    ctx.rotate(0.24 - finStroke);
    const buildFarFin = () => {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(-s * 0.1, s * 0.14, -s * 0.12, s * 0.28, -s * 0.02, s * 0.3);
      ctx.bezierCurveTo(s * 0.08, s * 0.24, s * 0.12, s * 0.1, s * 0.12, 0);
      ctx.closePath();
    };
    renderFresnelWisp(ctx, buildFarFin, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.45,
      innerFill: rgba(this.pal.backBlue, 0.26 * alive),
      fresnelColor: this.pal.backBlue,
      rimColor: this.pal.rim,
      dim,
      alive: alive * 0.75,
      glowScale: 0.55,
    });
    ctx.restore();

    // --- 3. Sculpted Glassy Fresnel Baby Whale Silhouette ---
    const buildWhalePath = () => {
      ctx.beginPath();
      // Rounded snout left
      ctx.moveTo(-s * 0.92, -s * 0.02);
      // Graceful arched forehead & smooth dorsal sweep
      ctx.bezierCurveTo(-s * 0.88, -s * 0.36, -s * 0.32, -s * 0.36, s * 0.04, -s * 0.15);
      // Tiny dorsal ridge sweeping up into slender arched tail peduncle
      ctx.bezierCurveTo(s * 0.28, -s * 0.04, s * 0.5, -s * 0.16 + tailBeat * 0.6, s * 0.64, -s * 0.38 + tailBeat);
      // Left-upper tail fluke
      ctx.bezierCurveTo(s * 0.54, -s * 0.54 + tailBeat, s * 0.48, -s * 0.68 + tailBeat, s * 0.6, -s * 0.72 + tailBeat);
      ctx.bezierCurveTo(s * 0.72, -s * 0.56 + tailBeat, s * 0.76, -s * 0.44 + tailBeat, s * 0.8, -s * 0.46 + tailBeat);
      // Right-outer tail fluke
      ctx.bezierCurveTo(s * 0.9, -s * 0.58 + tailBeat, s * 1.02, -s * 0.6 + tailBeat, s * 1.02, -s * 0.46 + tailBeat);
      ctx.bezierCurveTo(s * 0.94, -s * 0.24 + tailBeat * 0.85, s * 0.8, -s * 0.15 + tailBeat * 0.7, s * 0.72, -s * 0.02 + tailBeat * 0.5);
      // Smooth streamlined underbelly back to snout
      ctx.bezierCurveTo(s * 0.48, s * 0.32, -s * 0.24, s * 0.42, -s * 0.76, s * 0.19);
      ctx.bezierCurveTo(-s * 0.88, s * 0.13, -s * 0.94, s * 0.06, -s * 0.92, -s * 0.02);
      ctx.closePath();
    };

    const whaleFill = ctx.createLinearGradient(-s * 0.4, -s * 0.38, -s * 0.1, s * 0.4);
    whaleFill.addColorStop(0, rgba(this.pal.backBlue, 0.48 * alive));
    whaleFill.addColorStop(0.45, rgba(this.pal.bodyDark, 0.32));
    whaleFill.addColorStop(0.82, rgba(this.pal.backBlue, 0.28 * alive));
    whaleFill.addColorStop(1, rgba(this.pal.bellyMist, 0.42 * alive));

    renderFresnelWisp(ctx, buildWhalePath, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.36,
      innerFill: whaleFill,
      fresnelColor: this.pal.backBlue,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.9,
    });

    // --- 4. Clipped interior artistry: pearlescent pleated belly + starry mist + forehead sheen ---
    ctx.save();
    buildWhalePath();
    ctx.clip();

    // Soft glowing pearlescent lower jaw & pleated belly
    ctx.beginPath();
    ctx.moveTo(-s * 0.92, s * 0.02);
    ctx.bezierCurveTo(-s * 0.54, s * 0.06, -s * 0.18, s * 0.16, s * 0.16, s * 0.25);
    ctx.lineTo(s * 0.18, s * 0.48);
    ctx.lineTo(-s * 0.96, s * 0.48);
    ctx.closePath();
    const bellyG = ctx.createLinearGradient(-s * 0.4, s * 0.04, -s * 0.3, s * 0.38);
    bellyG.addColorStop(0, rgba(this.pal.bellyMist, 0.38 * alive));
    bellyG.addColorStop(0.55, rgba(this.pal.bellyMist, 0.22 * alive));
    bellyG.addColorStop(1, rgba(this.pal.rim, 0.42 * alive));
    ctx.fillStyle = bellyG;
    ctx.fill();

    // Gentle mouth curve + 3 delicate translucent belly pleats
    ctx.globalCompositeOperation = "lighter";
    ctx.strokeStyle = rgba(this.pal.rim, 0.52 * alive);
    ctx.lineWidth = Math.max(0.75, dim * 0.0085);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-s * 0.9, s * 0.02);
    ctx.quadraticCurveTo(-s * 0.56, s * 0.05, -s * 0.3, s * 0.14);
    ctx.stroke();

    ctx.strokeStyle = rgba(this.pal.bellyMist, 0.28 * alive);
    ctx.lineWidth = Math.max(0.6, dim * 0.0065);
    for (let g = 0; g < 3; g += 1) {
      const off = (g + 1) * s * 0.058;
      ctx.beginPath();
      ctx.moveTo(-s * 0.84 + g * s * 0.05, s * 0.06 + off);
      ctx.quadraticCurveTo(-s * 0.44, s * 0.14 + off * 0.95, -s * 0.02, s * 0.24 + off * 0.55);
      ctx.stroke();
    }

    // Subtle constellation filament connecting dorsal star specks
    ctx.strokeStyle = rgba(this.pal.bubble, 0.18 * alive);
    ctx.lineWidth = Math.max(0.5, dim * 0.005);
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const st = GALAXY_SPECKS[i];
      if (!st) continue;
      if (i === 0) ctx.moveTo(st.x * s, st.y * s);
      else ctx.lineTo(st.x * s, st.y * s);
    }
    ctx.stroke();

    // Twinkling galaxy dust across dorsal arch
    for (const st of GALAXY_SPECKS) {
      const tw = 0.4 + 0.6 * (Math.sin(this.swimPhase * 1.9 + st.ph) * 0.5 + 0.5);
      ctx.fillStyle = rgba(this.pal.bubble, clamp(tw * 0.9 * alive, 0, 1));
      ctx.beginPath();
      ctx.arc(st.x * s, st.y * s, Math.max(0.65, dim * 0.0095 * st.r), 0, Math.PI * 2);
      ctx.fill();
    }

    // Glossy forehead crescent shimmer
    drawSoftGlowSpot(ctx, -s * 0.48, -s * 0.2, s * 0.32, this.pal.rim, 0.34 * alive, true);
    ctx.restore();

    // --- 5. Near-side sweeping luminous pectoral fin (independent Fresnel layer) ---
    ctx.save();
    ctx.translate(-s * 0.06, s * 0.17);
    ctx.rotate(finStroke);
    const buildNearFin = () => {
      ctx.beginPath();
      ctx.moveTo(-s * 0.04, 0);
      ctx.bezierCurveTo(s * 0.12, s * 0.06, s * 0.26, s * 0.2, s * 0.36, s * 0.27);
      ctx.bezierCurveTo(s * 0.18, s * 0.32, s * 0.0, s * 0.2, -s * 0.08, s * 0.06);
      ctx.closePath();
    };
    const finFill = ctx.createLinearGradient(0, 0, s * 0.34, s * 0.26);
    finFill.addColorStop(0, rgba(this.pal.backBlue, 0.48 * alive));
    finFill.addColorStop(1, rgba(this.pal.bellyMist, 0.58 * alive));
    renderFresnelWisp(ctx, buildNearFin, {
      darkBase: this.pal.bodyDark,
      darkAlpha: 0.32,
      innerFill: finFill,
      fresnelColor: this.pal.backBlue,
      rimColor: this.pal.rim,
      dim,
      alive,
      glowScale: 0.62,
    });
    ctx.restore();

    // --- 6. Pure luminous gentle eye ---
    drawSpiritEye(
      ctx,
      -s * 0.42 + pointerX * dim * 0.009,
      -s * 0.02 + pointerY * dim * 0.007,
      dim * 0.021,
      dim * 0.021,
      this.pal.bubble,
      this.pal.rim,
      this.blinkAmount,
      asleep,
      alive,
    );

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
