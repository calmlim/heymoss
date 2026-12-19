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

interface ArmillaryPalette {
  bronzeLight: Rgb;
  bronzeDark: Rgb;
  pearlCore: Rgb;
  pearlGlow: Rgb;
}

const ARMILLARY_PALETTES: Record<OrbState, ArmillaryPalette> = {
  idle: {
    bronzeLight: rgb(214, 178, 114),
    bronzeDark: rgb(118, 92, 52),
    pearlCore: rgb(212, 250, 244),
    pearlGlow: rgb(104, 224, 206),
  },
  listening: {
    bronzeLight: rgb(224, 192, 126),
    bronzeDark: rgb(124, 98, 58),
    pearlCore: rgb(228, 255, 250),
    pearlGlow: rgb(45, 232, 204),
  },
  thinking: {
    bronzeLight: rgb(238, 200, 120),
    bronzeDark: rgb(134, 98, 46),
    pearlCore: rgb(234, 238, 255),
    pearlGlow: rgb(148, 162, 255),
  },
  acting: {
    bronzeLight: rgb(220, 194, 134),
    bronzeDark: rgb(110, 92, 60),
    pearlCore: rgb(224, 252, 255),
    pearlGlow: rgb(56, 212, 248),
  },
  waiting_approval: {
    bronzeLight: rgb(246, 196, 102),
    bronzeDark: rgb(146, 92, 32),
    pearlCore: rgb(255, 246, 214),
    pearlGlow: rgb(251, 178, 46),
  },
  privacy_locked: {
    bronzeLight: rgb(134, 126, 116),
    bronzeDark: rgb(68, 66, 64),
    pearlCore: rgb(164, 178, 188),
    pearlGlow: rgb(92, 108, 122),
  },
};

interface ArmPoint {
  x: number;
  y: number;
  z: number;
  angle: number;
}

function sampleCelestialRing(
  radius: number,
  rotX: number,
  rotY: number,
  rotZ: number,
  samples: number,
): ArmPoint[] {
  const cx = Math.cos(rotX);
  const sx = Math.sin(rotX);
  const cy = Math.cos(rotY);
  const sy = Math.sin(rotY);
  const cz = Math.cos(rotZ);
  const sz = Math.sin(rotZ);

  const pts: ArmPoint[] = [];
  for (let i = 0; i <= samples; i += 1) {
    const a = (i / samples) * Math.PI * 2;
    const x0 = Math.cos(a) * radius;
    const y0 = Math.sin(a) * radius;
    const y1 = y0 * cx;
    const z1 = y0 * sx;
    const x2 = x0 * cy + z1 * sy;
    const z2 = -x0 * sy + z1 * cy;
    const x3 = x2 * cz - y1 * sz;
    const y3 = x2 * sz + y1 * cz;
    pts.push({ x: x3, y: y3, z: z2, angle: a });
  }
  return pts;
}

/**
 * 14. Armillary Sphere — Exquisite ancient Chinese gilded-bronze celestial
 * armillary sphere with interlocking equatorial, ecliptic, and meridian rings
 * engraved with astronomical star ticks orbiting a luminous celadon night-pearl.
 */
export class ArmillarySphereTheme implements OrbThemePlugin {
  readonly id = "armillary-sphere";
  readonly name = "Armillary Sphere";
  readonly chineseName = "鎏金浑天仪";
  readonly description =
    "Ancient Chinese burnished-bronze celestial armillary sphere orbiting a glowing jade moon-pearl";
  readonly badge = "Celestial";
  readonly category = "eastern" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private spin = 0;
  private pal: ArmillaryPalette = {
    bronzeLight: { ...ARMILLARY_PALETTES.idle.bronzeLight },
    bronzeDark: { ...ARMILLARY_PALETTES.idle.bronzeDark },
    pearlCore: { ...ARMILLARY_PALETTES.idle.pearlCore },
    pearlGlow: { ...ARMILLARY_PALETTES.idle.pearlGlow },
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

  private drawBronzeRing(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    pts: ArmPoint[],
    bandWidth: number,
    pass: "back" | "front",
    showTicks: boolean,
    alive: number,
  ): void {
    const isFront = pass === "front";
    const shade = isFront ? 1 : 0.56;

    const strokeHalf = (color: string, widthPx: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(0.8, widthPx);
      ctx.lineCap = "round";
      ctx.beginPath();
      let active = false;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i]!;
        if (isFront ? p.z >= 0 : p.z < 0) {
          if (!active) {
            ctx.moveTo(cx + p.x, cy + p.y);
            active = true;
          } else {
            ctx.lineTo(cx + p.x, cy + p.y);
          }
        } else {
          active = false;
        }
      }
      ctx.stroke();
    };

    // Antique dark-bronze shadow edge
    strokeHalf(rgba(this.pal.bronzeDark, 0.96 * shade), bandWidth * 1.2);
    // Burnished gilded bronze face
    strokeHalf(rgba(this.pal.bronzeLight, 0.92 * shade), bandWidth * 0.72);
    // Fine inner engraved gold pinstripe
    strokeHalf(
      `rgba(255, 242, 206, ${(0.45 * shade * alive).toFixed(3)})`,
      bandWidth * 0.2,
    );

    // Subtle engraved star constellation dots along front half of ring
    if (showTicks && isFront) {
      ctx.fillStyle = `rgba(255, 246, 214, ${(0.68 * alive).toFixed(3)})`;
      for (let i = 0; i < pts.length - 1; i += 4) {
        const p = pts[i]!;
        if (p.z < 0) continue;
        ctx.beginPath();
        ctx.arc(cx + p.x, cy + p.y, Math.max(0.8, bandWidth * 0.19), 0, Math.PI * 2);
        ctx.fill();
      }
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
    const tp = ARMILLARY_PALETTES[targetState];
    const k = Math.min(1, dt * 6);
    this.pal.bronzeLight = lerpRgb(this.pal.bronzeLight, tp.bronzeLight, k);
    this.pal.bronzeDark = lerpRgb(this.pal.bronzeDark, tp.bronzeDark, k);
    this.pal.pearlCore = lerpRgb(this.pal.pearlCore, tp.pearlCore, k);
    this.pal.pearlGlow = lerpRgb(this.pal.pearlGlow, tp.pearlGlow, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 13));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.tiltX = lerp(this.tiltX, pointerX * 0.34 + dragX * 0.42, Math.min(1, dt * 7));
    this.tiltY = lerp(this.tiltY, -pointerY * 0.3 + dragY * 0.38, Math.min(1, dt * 7));

    const speed =
      (reduceMotion ? 0.16 : 1) *
      (0.35 + this.thinkBlend * 1.8 + this.smoothAmp * 1.2) *
      (1 - this.sleepBlend * 0.88);
    this.spin += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.025;
    const cy = h / 2 + dragY * dim * 0.025;
    const outerR = dim * 0.375;
    const alive = 1 - this.sleepBlend * 0.68;

    // Celadon moonlight + warm bronze glow behind sphere
    const aura = ctx.createRadialGradient(cx, cy, outerR * 0.1, cx, cy, outerR * 1.38);
    aura.addColorStop(0, rgba(this.pal.pearlGlow, (0.34 + this.smoothAmp * 0.22) * alive));
    aura.addColorStop(0.55, rgba(this.pal.bronzeLight, 0.12 * alive));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, outerR * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // 4 astronomical rings: Outer Meridian, Horizon Band, Equatorial Ring, Ecliptic Ring
    const rings = [
      // Outer meridian vertical framing ring
      {
        pts: sampleCelestialRing(
          outerR * 0.96,
          0.14 + this.tiltY * 0.6,
          0.22 + this.tiltX * 0.6,
          0,
          56,
        ),
        width: dim * 0.032,
        ticks: true,
      },
      // Horizontal horizon ring (flat equatorial collar)
      {
        pts: sampleCelestialRing(
          outerR * 1.0,
          1.26 + this.tiltY * 0.4,
          this.tiltX * 0.4,
          0.08,
          56,
        ),
        width: dim * 0.038,
        ticks: true,
      },
      // Inner rotating equatorial ring
      {
        pts: sampleCelestialRing(
          outerR * 0.8,
          0.62 + this.tiltY * 0.5,
          0.68 + this.spin * 0.55 + this.tiltX * 0.5,
          0.35,
          48,
        ),
        width: dim * 0.028,
        ticks: true,
      },
      // Inner counter-rotating ecliptic ring
      {
        pts: sampleCelestialRing(
          outerR * 0.68,
          -0.78 + this.tiltY * 0.5,
          -0.45 - this.spin * 0.72 + this.tiltX * 0.5,
          -0.42,
          48,
        ),
        width: dim * 0.024,
        ticks: false,
      },
    ];

    // 1) Draw BACK halves of all bronze rings
    for (const rg of rings) {
      this.drawBronzeRing(ctx, cx, cy, rg.pts, rg.width, "back", rg.ticks, alive);
    }

    // 2) Draw central luminous cyan-jade moon pearl star core
    const pearlR = outerR * (0.28 + this.smoothAmp * 0.055);
    const pearlHalo = ctx.createRadialGradient(cx, cy, pearlR * 0.2, cx, cy, pearlR * 2.1);
    pearlHalo.addColorStop(0, rgba(this.pal.pearlGlow, 0.72 * alive));
    pearlHalo.addColorStop(0.5, rgba(this.pal.pearlGlow, 0.2 * alive));
    pearlHalo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = pearlHalo;
    ctx.beginPath();
    ctx.arc(cx, cy, pearlR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    const pearlG = ctx.createRadialGradient(
      cx - pearlR * 0.3,
      cy - pearlR * 0.32,
      pearlR * 0.06,
      cx,
      cy,
      pearlR,
    );
    pearlG.addColorStop(0, "#ffffff");
    pearlG.addColorStop(0.45, rgba(this.pal.pearlCore, 0.96));
    pearlG.addColorStop(0.85, rgba(this.pal.pearlGlow, 0.92));
    pearlG.addColorStop(1, rgba(this.pal.bronzeDark, 0.7));
    ctx.fillStyle = pearlG;
    ctx.beginPath();
    ctx.arc(cx, cy, pearlR, 0, Math.PI * 2);
    ctx.fill();

    // 3) Draw FRONT halves of all bronze rings cleanly crossing in front
    for (const rg of rings) {
      this.drawBronzeRing(ctx, cx, cy, rg.pts, rg.width, "front", rg.ticks, alive);
    }

    // Top north-pole bronze finial knob
    const topY = cy - outerR * 0.98;
    ctx.fillStyle = rgba(this.pal.bronzeLight, 0.95);
    ctx.beginPath();
    ctx.arc(cx, topY, Math.max(1.5, dim * 0.018), 0, Math.PI * 2);
    ctx.fill();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        outerR * 1.12,
        signal.progress,
        this.pal.pearlGlow,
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
