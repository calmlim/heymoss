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

interface JellyPalette {
  bellOuter: Rgb;
  bellCore: Rgb;
  tentacle: Rgb;
}

const JELLY_PALETTES: Record<OrbState, JellyPalette> = {
  idle: {
    bellOuter: rgb(56, 218, 248),
    bellCore: rgb(251, 134, 152),
    tentacle: rgb(118, 224, 255),
  },
  listening: {
    bellOuter: rgb(45, 240, 212),
    bellCore: rgb(255, 148, 178),
    tentacle: rgb(94, 246, 228),
  },
  thinking: {
    bellOuter: rgb(168, 134, 255),
    bellCore: rgb(96, 206, 255),
    tentacle: rgb(196, 162, 255),
  },
  acting: {
    bellOuter: rgb(34, 218, 252),
    bellCore: rgb(129, 140, 248),
    tentacle: rgb(104, 232, 255),
  },
  waiting_approval: {
    bellOuter: rgb(251, 191, 36),
    bellCore: rgb(249, 115, 22),
    tentacle: rgb(253, 224, 118),
  },
  privacy_locked: {
    bellOuter: rgb(96, 128, 152),
    bellCore: rgb(124, 118, 138),
    tentacle: rgb(92, 112, 134),
  },
};

/**
 * 24. Biolum Jelly — Dreamy deep-sea translucent bioluminescent jellyfish
 * floating inside an abyssal glass bubble with pulsing cyan/coral bell
 * propulsion and 6 silky fluid-trailed glowing tentacles reacting to drag.
 */
export class BiolumJellyTheme implements OrbThemePlugin {
  readonly id = "biolum-jelly";
  readonly name = "Biolum Jelly";
  readonly chineseName = "荧光水母";
  readonly description =
    "Deep-sea bioluminescent jellyfish inside an abyssal glass bubble with fluid-trailed tentacles";
  readonly badge = "Bio";
  readonly category = "light" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private swimPhase = 0;
  private pal: JellyPalette = {
    bellOuter: { ...JELLY_PALETTES.idle.bellOuter },
    bellCore: { ...JELLY_PALETTES.idle.bellCore },
    tentacle: { ...JELLY_PALETTES.idle.tentacle },
  };
  private smoothAmp = 0;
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
    const { pointerX, pointerY, dragX, dragY, amp } = readSignalMotion(signal);

    const targetState: OrbState = asleep ? "privacy_locked" : signal.state;
    const tp = JELLY_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bellOuter = lerpRgb(this.pal.bellOuter, tp.bellOuter, k);
    this.pal.bellCore = lerpRgb(this.pal.bellCore, tp.bellCore, k);
    this.pal.tentacle = lerpRgb(this.pal.tentacle, tp.tentacle, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.trailX = lerp(this.trailX, -dragX * 0.9 - pointerX * 0.22, Math.min(1, dt * 6.5));
    this.trailY = lerp(this.trailY, -dragY * 0.6, Math.min(1, dt * 6.5));
    this.tilt = lerp(this.tilt, clamp(pointerX * 0.24 + dragX * 0.35, -0.45, 0.45), Math.min(1, dt * 7));

    const rate =
      (reduceMotion ? 0.2 : 1) *
      (1.8 + this.smoothAmp * 2.4 + (signal.state === "thinking" ? 1.2 : 0)) *
      (1 - this.sleepBlend * 0.72);
    this.swimPhase += dt * rate;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const r = dim * 0.35;
    const alive = 1 - this.sleepBlend * 0.6;

    // Deep-sea bioluminescent cyan outer glow
    const aura = ctx.createRadialGradient(cx, cy, r * 0.45, cx, cy, r * 1.42);
    aura.addColorStop(0, rgba(this.pal.bellOuter, (0.26 + this.smoothAmp * 0.2) * alive));
    aura.addColorStop(0.55, rgba(this.pal.bellCore, 0.1 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.42, 0, Math.PI * 2);
    ctx.fill();

    // --- 1. Abyssal ocean glass bubble ---
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    const seaG = ctx.createRadialGradient(
      cx - r * 0.22,
      cy - r * 0.28,
      r * 0.06,
      cx,
      cy,
      r * 1.08,
    );
    seaG.addColorStop(0, "rgba(24, 62, 92, 0.88)");
    seaG.addColorStop(0.58, "rgba(10, 26, 48, 0.96)");
    seaG.addColorStop(1, "rgba(4, 10, 24, 0.99)");
    ctx.fillStyle = seaG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // Subtle rising deep-sea plankton micro-bubbles
    if (!reduceMotion) {
      for (let i = 0; i < 6; i += 1) {
        const life = (ts * 0.00035 + i * 0.17) % 1;
        const bx = cx + Math.sin(i * 2.4 + ts * 0.001) * r * 0.65;
        const by = cy + r * (0.85 - life * 1.7);
        ctx.fillStyle = rgba(this.pal.bellOuter, Math.sin(life * Math.PI) * 0.42 * alive);
        ctx.beginPath();
        ctx.arc(bx, by, Math.max(0.8, dim * 0.008), 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // --- 2. Pulsing bioluminescent jellyfish ---
    const propulsion = reduceMotion ? 0 : Math.sin(this.swimPhase);
    const bobY = -propulsion * r * 0.08 - this.smoothAmp * r * 0.06;
    const bellSquashX = 1 - propulsion * 0.11 + this.smoothAmp * 0.12;
    const bellSquashY = 1 + propulsion * 0.1 - this.smoothAmp * 0.06;

    const jx = cx + pointerX * r * 0.08;
    const jy = cy - r * 0.14 + bobY - pointerY * r * 0.06;
    const bellW = r * 0.46 * bellSquashX;
    const bellH = r * 0.36 * bellSquashY;

    ctx.save();
    ctx.translate(jx, jy);
    ctx.rotate(this.tilt);

    // 6 silky glowing trailing tentacles (drawn first so bell hood sits cleanly in front)
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const tentacleCount = 6;
    for (let i = 0; i < tentacleCount; i += 1) {
      const u = i / (tentacleCount - 1) - 0.5; // -0.5..0.5
      const anchorX = u * bellW * 1.15;
      const anchorY = bellH * 0.25;
      const len = r * (0.68 + (1 - Math.abs(u)) * 0.32 + this.smoothAmp * 0.1);
      const isOralArm = Math.abs(u) < 0.22;

      ctx.beginPath();
      const segs = 16;
      for (let s = 0; s <= segs; s += 1) {
        const t = s / segs;
        const wave =
          Math.sin(t * 5.2 - this.swimPhase * 1.45 + i * 1.1) *
          r *
          (0.06 + t * 0.11);
        const px = anchorX + wave + this.trailX * t * t * r * 0.42;
        const py = anchorY + t * len + this.trailY * t * r * 0.16;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }

      const tg = ctx.createLinearGradient(anchorX, anchorY, anchorX, anchorY + len);
      const col = isOralArm ? this.pal.bellCore : this.pal.tentacle;
      tg.addColorStop(0, rgba(col, (isOralArm ? 0.78 : 0.62) * alive));
      tg.addColorStop(0.65, rgba(this.pal.tentacle, 0.4 * alive));
      tg.addColorStop(1, "rgba(0,0,0,0)");
      ctx.strokeStyle = tg;
      ctx.lineWidth = Math.max(
        1,
        dim * (isOralArm ? 0.016 : 0.009) * (1 + this.smoothAmp * 0.2),
      );
      ctx.lineCap = "round";
      ctx.stroke();
    }

    // Glowing coral-pink inner bell core organ (bioluminescent nucleus)
    const nucG = ctx.createRadialGradient(0, -bellH * 0.1, 0, 0, -bellH * 0.06, bellW * 0.85);
    nucG.addColorStop(0, `rgba(255, 245, 248, ${(0.88 * alive).toFixed(3)})`);
    nucG.addColorStop(0.38, rgba(this.pal.bellCore, 0.82 * alive));
    nucG.addColorStop(0.75, rgba(this.pal.bellOuter, 0.34 * alive));
    nucG.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = nucG;
    ctx.beginPath();
    ctx.ellipse(0, -bellH * 0.08, bellW * 0.78, bellH * 0.78, 0, 0, Math.PI * 2);
    ctx.fill();

    // Translucent arched jellyfish dome bell with scalloped lower margin
    ctx.beginPath();
    ctx.moveTo(-bellW, bellH * 0.26);
    ctx.bezierCurveTo(
      -bellW * 1.05,
      -bellH * 0.95,
      bellW * 1.05,
      -bellH * 0.95,
      bellW,
      bellH * 0.26,
    );
    // Scalloped luminous lower frill
    ctx.quadraticCurveTo(bellW * 0.52, bellH * 0.45, 0, bellH * 0.3);
    ctx.quadraticCurveTo(-bellW * 0.52, bellH * 0.45, -bellW, bellH * 0.26);
    ctx.closePath();

    const bellG = ctx.createRadialGradient(
      -bellW * 0.22,
      -bellH * 0.45,
      bellW * 0.05,
      0,
      0,
      bellW * 1.15,
    );
    bellG.addColorStop(0, `rgba(236, 254, 255, ${(0.76 * alive).toFixed(3)})`);
    bellG.addColorStop(0.45, rgba(this.pal.bellOuter, 0.52 * alive));
    bellG.addColorStop(0.85, rgba(this.pal.bellCore, 0.45 * alive));
    bellG.addColorStop(1, rgba(this.pal.bellOuter, 0.78 * alive));
    ctx.fillStyle = bellG;
    ctx.fill();

    // Luminous cyan bell contour rim & fine radial canopy ribs
    ctx.strokeStyle = rgba(this.pal.bellOuter, 0.88 * alive);
    ctx.lineWidth = Math.max(1, dim * 0.011);
    ctx.stroke();

    ctx.strokeStyle = `rgba(224, 252, 255, ${(0.35 * alive).toFixed(3)})`;
    ctx.lineWidth = Math.max(0.7, dim * 0.006);
    for (const frac of [-0.55, 0, 0.55]) {
      ctx.beginPath();
      ctx.moveTo(0, -bellH * 0.68);
      ctx.quadraticCurveTo(bellW * frac * 0.85, -bellH * 0.2, bellW * frac, bellH * 0.28);
      ctx.stroke();
    }

    ctx.restore(); // end lighter
    ctx.restore(); // end jellyfish transform

    // Glass bubble specular arc glare
    const glare = ctx.createRadialGradient(
      cx - r * 0.35,
      cy - r * 0.38,
      r * 0.02,
      cx - r * 0.3,
      cy - r * 0.34,
      r * 0.56,
    );
    glare.addColorStop(0, "rgba(255, 255, 255, 0.56)");
    glare.addColorStop(0.42, "rgba(186, 230, 253, 0.14)");
    glare.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = glare;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.3, cy - r * 0.35, r * 0.4, r * 0.2, -0.62, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore(); // end bubble clip

    // Abyssal cyan glass bubble edge rim
    const rimG = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    rimG.addColorStop(0, "rgba(224, 248, 255, 0.66)");
    rimG.addColorStop(0.55, rgba(this.pal.bellOuter, 0.52 * alive));
    rimG.addColorStop(1, rgba(this.pal.bellCore, 0.42 * alive));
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
        this.pal.bellOuter,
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
