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

interface MiragePalette {
  skyMid: Rgb;
  goldLight: Rgb;
  goldDeep: Rgb;
  starGlow: Rgb;
}

const MIRAGE_PALETTES: Record<OrbState, MiragePalette> = {
  idle: {
    skyMid: rgb(32, 34, 82),
    goldLight: rgb(255, 232, 152),
    goldDeep: rgb(208, 150, 56),
    starGlow: rgb(254, 240, 178),
  },
  listening: {
    skyMid: rgb(24, 48, 92),
    goldLight: rgb(255, 240, 168),
    goldDeep: rgb(224, 166, 62),
    starGlow: rgb(164, 244, 232),
  },
  thinking: {
    skyMid: rgb(48, 30, 96),
    goldLight: rgb(252, 224, 162),
    goldDeep: rgb(198, 134, 82),
    starGlow: rgb(224, 194, 255),
  },
  acting: {
    skyMid: rgb(22, 46, 88),
    goldLight: rgb(236, 248, 255),
    goldDeep: rgb(96, 190, 236),
    starGlow: rgb(125, 226, 252),
  },
  waiting_approval: {
    skyMid: rgb(62, 34, 42),
    goldLight: rgb(255, 238, 148),
    goldDeep: rgb(238, 142, 36),
    starGlow: rgb(253, 224, 71),
  },
  privacy_locked: {
    skyMid: rgb(22, 26, 42),
    goldLight: rgb(168, 162, 150),
    goldDeep: rgb(96, 94, 90),
    starGlow: rgb(148, 160, 178),
  },
};

const DUST_SEEDS: ReadonlyArray<{ u: number; offset: number; size: number; speed: number }> =
  Array.from({ length: 18 }, (_, i) => ({
    u: i / 18,
    offset: Math.sin(i * 2.7) * 0.14,
    size: 0.65 + (i % 4) * 0.28,
    speed: 0.75 + (i % 3) * 0.25,
  }));

/**
 * 22. Mirage Crescent — Arabian Nights starry midnight-indigo glass orb
 * holding an ornate filigree golden crescent moon, an 8-point morning star,
 * and swirling shimmering desert gold stardust trails.
 */
export class MirageCrescentTheme implements OrbThemePlugin {
  readonly id = "mirage-crescent";
  readonly name = "Mirage Crescent";
  readonly chineseName = "流沙金月";
  readonly description =
    "Arabian Nights midnight-indigo glass orb with filigree golden crescent, star, and flowing stardust";
  readonly badge = "Arabian";
  readonly category = "middle-eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private driftPhase = 0;
  private pal: MiragePalette = {
    skyMid: { ...MIRAGE_PALETTES.idle.skyMid },
    goldLight: { ...MIRAGE_PALETTES.idle.goldLight },
    goldDeep: { ...MIRAGE_PALETTES.idle.goldDeep },
    starGlow: { ...MIRAGE_PALETTES.idle.starGlow },
  };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private thinkBlend = 0;
  private sandDragX = 0;
  private sandDragY = 0;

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

  private drawEightPointStar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    outerR: number,
    innerR: number,
    rot: number,
  ): void {
    ctx.beginPath();
    for (let i = 0; i < 16; i += 1) {
      const a = rot + (i * Math.PI) / 8;
      const rad = i % 2 === 0 ? (i % 4 === 0 ? outerR : outerR * 0.62) : innerR;
      const px = x + Math.cos(a) * rad;
      const py = y + Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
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
    const tp = MIRAGE_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.skyMid = lerpRgb(this.pal.skyMid, tp.skyMid, k);
    this.pal.goldLight = lerpRgb(this.pal.goldLight, tp.goldLight, k);
    this.pal.goldDeep = lerpRgb(this.pal.goldDeep, tp.goldDeep, k);
    this.pal.starGlow = lerpRgb(this.pal.starGlow, tp.starGlow, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.sandDragX = lerp(this.sandDragX, dragX * 0.4 + pointerX * 0.16, Math.min(1, dt * 6));
    this.sandDragY = lerp(this.sandDragY, dragY * 0.4 - pointerY * 0.16, Math.min(1, dt * 6));

    const speed =
      (reduceMotion ? 0.15 : 1) *
      (0.45 + this.smoothAmp * 1.65 + this.thinkBlend * 1.2) *
      (1 - this.sleepBlend * 0.78);
    this.driftPhase += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.026;
    const cy = h / 2 + dragY * dim * 0.026;
    const r = dim * 0.35;
    const alive = 1 - this.sleepBlend * 0.6;

    // Dreamy midnight-gold outer aura
    const aura = ctx.createRadialGradient(cx, cy, r * 0.45, cx, cy, r * 1.42);
    aura.addColorStop(0, rgba(this.pal.goldLight, (0.2 + this.smoothAmp * 0.18) * alive));
    aura.addColorStop(0.55, rgba(this.pal.skyMid, 0.25));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.42, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    // Midnight Arabian indigo starry dome background
    const skyG = ctx.createRadialGradient(
      cx - r * 0.2,
      cy - r * 0.26,
      r * 0.08,
      cx,
      cy,
      r * 1.08,
    );
    skyG.addColorStop(0, rgba(this.pal.skyMid, 0.94));
    skyG.addColorStop(0.65, "rgba(18, 20, 52, 0.97)");
    skyG.addColorStop(1, "rgba(10, 12, 32, 0.99)");
    ctx.fillStyle = skyG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // --- 1. Swirling golden desert stardust ribbon across night sky ---
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const ribbonPts = 32;
    ctx.beginPath();
    for (let i = 0; i <= ribbonPts; i += 1) {
      const u = i / ribbonPts;
      const sx = cx + (u * 1.75 - 0.88 + this.sandDragX * 0.35) * r;
      const sy =
        cy +
        (0.45 - u * 0.72 + Math.sin(u * Math.PI * 2.1 + this.driftPhase * 1.4) * (0.14 + this.smoothAmp * 0.09) + this.sandDragY * 0.35) *
          r;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.strokeStyle = rgba(this.pal.goldLight, (0.28 + this.smoothAmp * 0.22) * alive);
    ctx.lineWidth = Math.max(2, r * 0.12);
    ctx.lineCap = "round";
    ctx.stroke();

    // Shimmering individual desert gold stardust grains flowing along curve
    for (const d of DUST_SEEDS) {
      const u = (d.u + this.driftPhase * 0.14 * d.speed) % 1;
      const sx = cx + (u * 1.75 - 0.88 + this.sandDragX * 0.4) * r;
      const sy =
        cy +
        (0.45 -
          u * 0.72 +
          Math.sin(u * Math.PI * 2.1 + this.driftPhase * 1.4) *
            (0.14 + this.smoothAmp * 0.09) +
          d.offset +
          this.sandDragY * 0.4) *
          r;
      const twinkle = 0.45 + 0.55 * Math.sin(ts * 0.006 + d.u * 19);
      ctx.fillStyle = rgba(this.pal.goldLight, twinkle * 0.9 * alive);
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.8, dim * 0.0085 * d.size), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // --- 2. Ornate filigree golden crescent moon ---
    const moonX = cx - r * 0.06 + pointerX * r * 0.05;
    const moonY = cy + r * 0.02 - pointerY * r * 0.05;
    const moonR = r * 0.58;
    const moonTilt = -0.25 + (reduceMotion ? 0 : Math.sin(this.driftPhase * 0.6) * 0.04);

    ctx.save();
    ctx.translate(moonX, moonY);
    ctx.rotate(moonTilt);

    // Draw authentic geometric crescent using two intersecting arcs
    ctx.save();
    ctx.shadowColor = rgba(this.pal.goldLight, 0.72 * alive);
    ctx.shadowBlur = dim * 0.045;
    ctx.beginPath();
    ctx.arc(0, 0, moonR, 0.36 * Math.PI, 1.64 * Math.PI, false);
    ctx.arc(moonR * 0.44, 0, moonR * 0.8, 1.54 * Math.PI, 0.46 * Math.PI, true);
    ctx.closePath();

    const moonG = ctx.createLinearGradient(-moonR, -moonR, moonR * 0.4, moonR);
    moonG.addColorStop(0, rgba(this.pal.goldLight, 0.98));
    moonG.addColorStop(0.55, rgba(this.pal.goldDeep, 0.96));
    moonG.addColorStop(1, rgba(this.pal.goldLight, 0.92));
    ctx.fillStyle = moonG;
    ctx.fill();

    // Delicate inner filigree scroll accent beads along crescent spine
    ctx.strokeStyle = "rgba(76, 42, 14, 0.55)";
    ctx.lineWidth = Math.max(0.9, dim * 0.0085);
    ctx.beginPath();
    ctx.arc(-moonR * 0.06, 0, moonR * 0.78, 0.55 * Math.PI, 1.45 * Math.PI, false);
    ctx.stroke();

    for (let i = 0; i < 5; i += 1) {
      const a = 0.68 * Math.PI + (i / 4) * 0.64 * Math.PI;
      ctx.fillStyle = rgba(this.pal.goldLight, 0.9);
      ctx.beginPath();
      ctx.arc(
        Math.cos(a) * moonR * 0.82,
        Math.sin(a) * moonR * 0.82,
        Math.max(1, dim * 0.011),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
    ctx.restore();

    // --- 3. Radiant 8-point morning star nestled inside the crescent ---
    const starX = cx + r * 0.24 - pointerX * r * 0.04;
    const starY = cy - r * 0.2 + pointerY * r * 0.04;
    const starPulse = 1 + this.smoothAmp * 0.32 + (reduceMotion ? 0 : Math.sin(ts * 0.0048) * 0.08);
    const starOuter = r * 0.25 * starPulse;

    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const starHalo = ctx.createRadialGradient(starX, starY, 0, starX, starY, starOuter * 2.1);
    starHalo.addColorStop(0, "rgba(255, 255, 255, 0.96)");
    starHalo.addColorStop(0.32, rgba(this.pal.starGlow, 0.78 * alive));
    starHalo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = starHalo;
    ctx.beginPath();
    ctx.arc(starX, starY, starOuter * 2.1, 0, Math.PI * 2);
    ctx.fill();

    this.drawEightPointStar(
      ctx,
      starX,
      starY,
      starOuter,
      starOuter * 0.22,
      this.thinkBlend * this.driftPhase * 0.9,
    );
    ctx.fillStyle = rgba(this.pal.goldLight, 0.98 * alive);
    ctx.fill();
    ctx.restore();

    // Top-left crystal lantern dome specular reflection
    const glare = ctx.createRadialGradient(
      cx - r * 0.34,
      cy - r * 0.36,
      r * 0.02,
      cx - r * 0.3,
      cy - r * 0.32,
      r * 0.56,
    );
    glare.addColorStop(0, "rgba(255, 255, 255, 0.56)");
    glare.addColorStop(0.45, "rgba(255, 240, 200, 0.14)");
    glare.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.3, cy - r * 0.34, r * 0.4, r * 0.21, -0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end sphere clip

    // Translucent violet-gold lantern glass rim
    const rimG = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    rimG.addColorStop(0, "rgba(224, 231, 255, 0.65)");
    rimG.addColorStop(0.5, rgba(this.pal.goldLight, 0.55 * alive));
    rimG.addColorStop(1, "rgba(167, 139, 250, 0.55)");
    ctx.strokeStyle = rimG;
    ctx.lineWidth = Math.max(1.2, dim * 0.014);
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
        this.pal.goldLight,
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
