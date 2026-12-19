import type { OrbSignalFrame } from "@heymoss/shared";
import type { OrbThemeConfig, OrbThemePlugin } from "../types.js";
import {
  clamp,
  drawOrbitProgressArc,
  isEffectiveSleep,
  lerp,
  mountCanvas2D,
  readSignalMotion,
  resizeCanvas2D,
  rgb,
  rgba,
  STANDARD_STATE_ACCENTS,
  type Rgb,
} from "./shared.js";

// Jewel-toned cathedral stained-glass palette (Ruby, Sapphire, Emerald, Amber, Amethyst)
const GLASS_JEWELS: ReadonlyArray<Rgb> = [
  rgb(225, 42, 78),   // Ruby
  rgb(245, 168, 32),  // Amber Gold
  rgb(34, 178, 134),  // Emerald
  rgb(42, 118, 242),  // Cobalt Sapphire
  rgb(164, 72, 232),  // Amethyst
  rgb(236, 98, 52),   // Vermilion Gold
];

/**
 * 20. Rose Cathedral — European Gothic stained-glass rose window medallion
 * with black wrought-iron tracery framing translucent jewel glass petals
 * illuminated by dynamic cursor-steered cathedral sunlight.
 */
export class RoseCathedralTheme implements OrbThemePlugin {
  readonly id = "rose-cathedral";
  readonly name = "Rose Cathedral";
  readonly chineseName = "哥特玫瑰窗";
  readonly description =
    "Gothic cathedral stained-glass rose window with wrought-iron tracery and radiant backlit jewels";
  readonly badge = "Gothic";
  readonly category = "western" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private spin = 0;
  private lightX = 0;
  private lightY = 0;
  private smoothAmp = 0;
  private smoothBands: [number, number, number] = [0, 0, 0];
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
    const { pointerX, pointerY, dragX, dragY, amp, b0, b1, b2 } =
      readSignalMotion(signal);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 14));
    this.smoothBands[0] = lerp(this.smoothBands[0], b0, Math.min(1, dt * 14));
    this.smoothBands[1] = lerp(this.smoothBands[1], b1, Math.min(1, dt * 14));
    this.smoothBands[2] = lerp(this.smoothBands[2], b2, Math.min(1, dt * 14));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.lightX = lerp(this.lightX, pointerX, Math.min(1, dt * 8));
    this.lightY = lerp(this.lightY, -pointerY, Math.min(1, dt * 8));

    const speed =
      (reduceMotion ? 0.04 : 1) *
      (0.06 + this.thinkBlend * 0.45 + this.smoothAmp * 0.25) *
      (1 - this.sleepBlend * 0.9);
    this.spin += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.024;
    const cy = h / 2 + dragY * dim * 0.024;
    const r = dim * 0.36;
    const alive = 1 - this.sleepBlend * 0.65;

    // Warm cathedral backlit halo behind medallion
    const halo = ctx.createRadialGradient(cx, cy, r * 0.4, cx, cy, r * 1.38);
    halo.addColorStop(0, `rgba(251, 191, 36, ${(0.22 + this.smoothAmp * 0.16) * alive})`);
    halo.addColorStop(0.55, `rgba(225, 42, 78, ${(0.1 * alive).toFixed(3)})`);
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.38, 0, Math.PI * 2);
    ctx.fill();

    // Stone & wrought-iron circular rose window bezel
    ctx.fillStyle = "#16181f";
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.95, 0, Math.PI * 2);
    ctx.clip();

    const spokes = 12;
    const ironWidth = Math.max(1.2, dim * 0.015);
    const sunX = cx + this.lightX * r * 0.52;
    const sunY = cy + this.lightY * r * 0.52;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(this.spin);

    // --- 1. Outer ring of 12 Gothic pointed stained-glass lancet petals ---
    for (let i = 0; i < spokes; i += 1) {
      const a0 = (i / spokes) * Math.PI * 2;
      const a1 = ((i + 1) / spokes) * Math.PI * 2;
      const aMid = (a0 + a1) * 0.5;
      const col = GLASS_JEWELS[i % GLASS_JEWELS.length]!;
      const bandE = this.smoothBands[i % 3] ?? 0;

      // Distance from virtual backlight shifts jewel luminosity dynamically
      const px = cx + Math.cos(aMid + this.spin) * r * 0.72;
      const py = cy + Math.sin(aMid + this.spin) * r * 0.72;
      const dSun = Math.hypot(px - sunX, py - sunY) / (r * 1.5);
      const lit = clamp((1.15 - dSun * 0.52 + bandE * 0.45) * alive, 0.28, 1);

      const g = ctx.createRadialGradient(0, 0, r * 0.45, 0, 0, r * 0.96);
      g.addColorStop(0, rgba(col, lit * 0.85));
      g.addColorStop(0.65, rgba(col, lit * 0.98));
      g.addColorStop(1, rgba(col, lit * 0.62));

      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r * 0.48, Math.sin(a0) * r * 0.48);
      ctx.arc(0, 0, r * 0.95, a0, a1);
      ctx.lineTo(Math.cos(a1) * r * 0.48, Math.sin(a1) * r * 0.48);
      ctx.arc(0, 0, r * 0.48, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = g;
      ctx.fill();

      // Gothic pointed trefoil arch line inside outer bay
      const archR = r * 0.135;
      const archX = Math.cos(aMid) * r * 0.77;
      const archY = Math.sin(aMid) * r * 0.77;
      ctx.fillStyle = rgba(
        GLASS_JEWELS[(i + 2) % GLASS_JEWELS.length]!,
        clamp(lit * 1.1, 0.35, 1),
      );
      ctx.beginPath();
      ctx.arc(archX, archY, archR, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#12141a";
      ctx.lineWidth = ironWidth * 0.78;
      ctx.stroke();

      // Black lead rib borders
      ctx.strokeStyle = "#12141a";
      ctx.lineWidth = ironWidth;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r * 0.18, Math.sin(a0) * r * 0.18);
      ctx.lineTo(Math.cos(a0) * r * 0.96, Math.sin(a0) * r * 0.96);
      ctx.stroke();
    }

    // --- 2. Inner ring of 12 luminous jewel petals ---
    for (let i = 0; i < spokes; i += 1) {
      const a0 = (i / spokes) * Math.PI * 2;
      const a1 = ((i + 1) / spokes) * Math.PI * 2;
      const col = GLASS_JEWELS[(i + 3) % GLASS_JEWELS.length]!;
      const bandE = this.smoothBands[(i + 1) % 3] ?? 0;
      const lit = clamp((0.84 + bandE * 0.38) * alive, 0.3, 1);

      ctx.beginPath();
      ctx.moveTo(Math.cos(a0) * r * 0.18, Math.sin(a0) * r * 0.18);
      ctx.arc(0, 0, r * 0.49, a0, a1);
      ctx.lineTo(Math.cos(a1) * r * 0.18, Math.sin(a1) * r * 0.18);
      ctx.arc(0, 0, r * 0.18, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = rgba(col, lit);
      ctx.fill();
      ctx.strokeStyle = "#12141a";
      ctx.lineWidth = ironWidth * 0.85;
      ctx.stroke();
    }

    // Concentric lead ring dividers
    ctx.strokeStyle = "#12141a";
    ctx.lineWidth = ironWidth * 1.1;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.49, 0, Math.PI * 2);
    ctx.stroke();

    // Central golden-ruby cathedral rose medallion hub
    const hubG = ctx.createRadialGradient(0, 0, 0, 0, 0, r * 0.2);
    hubG.addColorStop(0, `rgba(255, 248, 214, ${(0.98 * alive).toFixed(3)})`);
    hubG.addColorStop(0.5, `rgba(245, 158, 11, ${(0.94 * alive).toFixed(3)})`);
    hubG.addColorStop(1, `rgba(225, 42, 78, ${(0.92 * alive).toFixed(3)})`);
    ctx.fillStyle = hubG;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.19, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#12141a";
    ctx.lineWidth = ironWidth;
    ctx.stroke();

    ctx.restore(); // end spin

    // Radiant cathedral sunlight bloom drifting behind cursor
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    const sunBloom = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, r * 0.82);
    sunBloom.addColorStop(0, `rgba(255, 250, 232, ${(0.34 * alive).toFixed(3)})`);
    sunBloom.addColorStop(0.55, `rgba(255, 224, 158, ${(0.12 * alive).toFixed(3)})`);
    sunBloom.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = sunBloom;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.restore();

    ctx.restore(); // end rose window clip

    // Dark iron outer stone moulding ring + subtle specular edge
    ctx.strokeStyle = "#242834";
    ctx.lineWidth = Math.max(2, dim * 0.024);
    ctx.beginPath();
    ctx.arc(cx, cy, r - dim * 0.008, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = Math.max(0.9, dim * 0.008);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.12,
        signal.progress,
        STANDARD_STATE_ACCENTS[signal.state],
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
