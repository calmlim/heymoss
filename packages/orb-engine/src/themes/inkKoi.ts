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

const KOI_ACCENT: Record<OrbState, Rgb> = {
  idle: rgb(225, 68, 46), // Traditional vermilion seal red
  listening: rgb(45, 200, 184),
  thinking: rgb(118, 126, 210),
  acting: rgb(38, 174, 212),
  waiting_approval: rgb(232, 152, 26),
  privacy_locked: rgb(112, 124, 138),
};

/**
 * 7. Ink Koi — Serene Eastern Zen sumi-e watercolor glass sphere housing
 * graceful swimming ink-black and vermilion-white koi fish with undulating
 * multi-segment tails, soft ink-wash swirls, and concentric water ripples.
 */
export class InkKoiTheme implements OrbThemePlugin {
  readonly id = "ink-koi";
  readonly name = "Ink Koi";
  readonly chineseName = "水墨锦鲤丸";
  readonly description =
    "Eastern Zen sumi-e rice-paper sphere with swimming vermilion & ink koi and water ripples";
  readonly badge = "Zen";
  readonly category = "artistic" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private swimPhase = 0;
  private accent: Rgb = { ...KOI_ACCENT.idle };
  private smoothAmp = 0;
  private sleepBlend = 0;
  private thinkBlend = 0;
  private steerX = 0;
  private steerY = 0;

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

  private drawKoi(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    orbitR: number,
    orbitAngle: number,
    fishLen: number,
    tailWavePhase: number,
    style: "vermilion" | "ink",
    opacity: number,
  ): void {
    const segs = 10;
    const pts: Array<{ x: number; y: number; tangent: number }> = [];

    // Sample curved spine points trailing behind the head along the circular path
    for (let i = 0; i < segs; i += 1) {
      const u = i / (segs - 1); // 0 = head, 1 = tail tip
      const backAngle = orbitAngle - u * (fishLen / Math.max(1, orbitR));
      const sway = Math.sin(tailWavePhase - u * 4.2) * u * fishLen * 0.14;
      const rCur = orbitR + sway;
      pts.push({
        x: centerX + Math.cos(backAngle) * rCur,
        y: centerY + Math.sin(backAngle) * rCur,
        tangent: backAngle + Math.PI / 2,
      });
    }

    const head = pts[0]!;
    const mid = pts[3]!;
    const tail = pts[segs - 1]!;

    ctx.save();
    ctx.globalAlpha = clamp(opacity, 0, 1);

    // Flowing semi-transparent pectoral fins near segment 2
    const finSeg = pts[2]!;
    ctx.save();
    ctx.translate(finSeg.x, finSeg.y);
    ctx.rotate(finSeg.tangent);
    const finSpread = fishLen * 0.22;
    const finLen = fishLen * 0.18;
    ctx.fillStyle =
      style === "vermilion"
        ? "rgba(255, 250, 244, 0.62)"
        : "rgba(38, 44, 54, 0.36)";
    for (const side of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(
        -finLen * 0.4,
        side * finSpread * 1.05,
        -finLen,
        side * finSpread * 0.65,
      );
      ctx.quadraticCurveTo(-finLen * 0.5, side * finSpread * 0.2, 0, 0);
      ctx.fill();
    }
    ctx.restore();

    // Flowing split silk tail fin
    ctx.save();
    ctx.translate(tail.x, tail.y);
    ctx.rotate(tail.tangent + Math.sin(tailWavePhase - 4.2) * 0.32);
    ctx.fillStyle =
      style === "vermilion"
        ? "rgba(35, 42, 52, 0.62)"
        : "rgba(30, 35, 45, 0.48)";
    for (const side of [-1, 1] as const) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(
        -fishLen * 0.14,
        side * fishLen * 0.18,
        -fishLen * 0.28,
        side * fishLen * 0.13,
      );
      ctx.quadraticCurveTo(-fishLen * 0.12, side * fishLen * 0.04, 0, 0);
      ctx.fill();
    }
    ctx.restore();

    // Tapered organic body built from left & right offset edges
    const leftPts: Array<{ x: number; y: number }> = [];
    const rightPts: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < segs; i += 1) {
      const u = i / (segs - 1);
      // Koi profile: rounded head, widest at shoulder (u ~ 0.22), sleek tapered tail
      const halfW =
        fishLen *
        0.135 *
        Math.sin(Math.pow(1 - u, 0.72) * Math.PI * 0.92 + 0.16) *
        (1 - u * 0.75);
      const p = pts[i]!;
      const nx = -Math.sin(p.tangent);
      const ny = Math.cos(p.tangent);
      leftPts.push({ x: p.x + nx * halfW, y: p.y + ny * halfW });
      rightPts.push({ x: p.x - nx * halfW, y: p.y - ny * halfW });
    }

    ctx.beginPath();
    ctx.moveTo(leftPts[0]!.x, leftPts[0]!.y);
    for (let i = 1; i < leftPts.length; i += 1) {
      ctx.lineTo(leftPts[i]!.x, leftPts[i]!.y);
    }
    for (let i = rightPts.length - 1; i >= 0; i -= 1) {
      ctx.lineTo(rightPts[i]!.x, rightPts[i]!.y);
    }
    ctx.closePath();

    if (style === "vermilion") {
      const bodyG = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
      bodyG.addColorStop(0, "#fffaf5");
      bodyG.addColorStop(0.28, "#f04c34");
      bodyG.addColorStop(0.62, "#fff5eb");
      bodyG.addColorStop(1, "#252b36");
      ctx.fillStyle = bodyG;
      ctx.fill();

      // Traditional Kohaku vermilion dorsal spot
      ctx.fillStyle = "rgba(226, 62, 38, 0.92)";
      ctx.beginPath();
      ctx.arc(mid.x, mid.y, fishLen * 0.085, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const inkG = ctx.createLinearGradient(head.x, head.y, tail.x, tail.y);
      inkG.addColorStop(0, "rgba(24, 28, 36, 0.92)");
      inkG.addColorStop(0.6, "rgba(48, 56, 68, 0.78)");
      inkG.addColorStop(1, "rgba(72, 82, 98, 0.42)");
      ctx.fillStyle = inkG;
      ctx.fill();
    }

    // Tiny subtle eye dots on head
    const eyeOff = fishLen * 0.055;
    const enx = -Math.sin(head.tangent);
    const eny = Math.cos(head.tangent);
    ctx.fillStyle = style === "vermilion" ? "#1e2430" : "#e2e8f0";
    for (const s of [-1, 1] as const) {
      ctx.beginPath();
      ctx.arc(
        head.x + enx * eyeOff * s,
        head.y + eny * eyeOff * s,
        Math.max(0.8, fishLen * 0.022),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }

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
    this.accent = lerpRgb(this.accent, KOI_ACCENT[targetState], Math.min(1, dt * 6));
    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 12));
    this.sleepBlend = lerp(this.sleepBlend, asleep ? 1 : 0, Math.min(1, dt * 6));
    this.thinkBlend = lerp(
      this.thinkBlend,
      signal.state === "thinking" ? 1 : 0,
      Math.min(1, dt * 6),
    );
    this.steerX = lerp(this.steerX, pointerX, Math.min(1, dt * 5));
    this.steerY = lerp(this.steerY, -pointerY, Math.min(1, dt * 5));

    const speed =
      (reduceMotion ? 0.25 : 1.0) *
      (0.75 + this.smoothAmp * 1.8 + this.thinkBlend * 1.45 - this.sleepBlend * 0.65);
    this.swimPhase += dt * speed;

    ctx.clearRect(0, 0, w, h);

    const dim = Math.min(w, h);
    const cx = w / 2 + dragX * dim * 0.026;
    const cy = h / 2 + dragY * dim * 0.026;
    const r = dim * 0.345;

    // Soft jade-mist outer halo
    const aura = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.38);
    aura.addColorStop(0, "rgba(226, 232, 240, 0.22)");
    aura.addColorStop(0.55, rgba(this.accent, 0.1 + this.smoothAmp * 0.14));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.38, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    // Frosted rice-paper translucent glass base
    const paperG = ctx.createRadialGradient(
      cx - r * 0.25,
      cy - r * 0.3,
      r * 0.08,
      cx,
      cy,
      r * 1.08,
    );
    paperG.addColorStop(0, "rgba(248, 250, 252, 0.96)");
    paperG.addColorStop(0.62, "rgba(220, 226, 234, 0.94)");
    paperG.addColorStop(1, "rgba(156, 168, 182, 0.96)");
    ctx.fillStyle = paperG;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // Soft sumi-e ink-wash brush swirl clouds inside water
    for (let i = 0; i < 3; i += 1) {
      const a = this.swimPhase * (0.45 + i * 0.12) + i * 2.1;
      const ix = cx + Math.cos(a) * r * (0.34 + i * 0.08);
      const iy = cy + Math.sin(a) * r * (0.32 + i * 0.06);
      const ig = ctx.createRadialGradient(ix, iy, 0, ix, iy, r * (0.58 - i * 0.08));
      ig.addColorStop(0, `rgba(28, 34, 44, ${(0.24 - i * 0.05).toFixed(3)})`);
      ig.addColorStop(0.6, "rgba(52, 62, 78, 0.08)");
      ig.addColorStop(1, "rgba(52, 62, 78, 0)");
      ctx.fillStyle = ig;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }

    // Concentric ink-water ripples (intensified by voice resonance)
    const rippleCount = 3;
    for (let i = 0; i < rippleCount; i += 1) {
      const rp = (this.swimPhase * 0.35 + i / rippleCount) % 1;
      const rr = r * (0.15 + rp * 0.85);
      const alpha = (1 - rp) * (0.16 + this.smoothAmp * 0.32) * (1 - this.sleepBlend * 0.65);
      ctx.strokeStyle =
        signal.state === "listening"
          ? rgba(this.accent, alpha * 1.25)
          : `rgba(42, 50, 64, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(0.9, dim * 0.0085);
      ctx.beginPath();
      ctx.arc(cx + this.steerX * r * 0.14, cy + this.steerY * r * 0.14, rr, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Two yin-yang swimming koi fish (ink-black + vermilion Kohaku)
    const fishOrbitR = r * (0.47 - this.thinkBlend * 0.06);
    const fishLen = r * 0.78;
    const koiCenterX = cx + this.steerX * r * 0.12;
    const koiCenterY = cy + this.steerY * r * 0.12;

    this.drawKoi(
      ctx,
      koiCenterX,
      koiCenterY,
      fishOrbitR,
      this.swimPhase + Math.PI,
      fishLen * 1.05,
      this.swimPhase * 4.5 + 1.4,
      "ink",
      0.86 - this.sleepBlend * 0.38,
    );
    this.drawKoi(
      ctx,
      koiCenterX,
      koiCenterY,
      fishOrbitR * 0.92,
      this.swimPhase,
      fishLen * 0.92,
      this.swimPhase * 5.2,
      "vermilion",
      0.98 - this.sleepBlend * 0.45,
    );

    // Subtle glass dome top-left sheen
    const sheenG = ctx.createRadialGradient(
      cx - r * 0.34,
      cy - r * 0.38,
      r * 0.02,
      cx - r * 0.32,
      cy - r * 0.34,
      r * 0.56,
    );
    sheenG.addColorStop(0, "rgba(255, 255, 255, 0.72)");
    sheenG.addColorStop(0.5, "rgba(255, 255, 255, 0.14)");
    sheenG.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = sheenG;
    ctx.beginPath();
    ctx.ellipse(cx - r * 0.32, cy - r * 0.36, r * 0.38, r * 0.2, -0.62, 0, Math.PI * 2);
    ctx.fill();

    // Soft inner vignette
    const vig = ctx.createRadialGradient(cx, cy, r * 0.65, cx, cy, r);
    vig.addColorStop(0, "rgba(0,0,0,0)");
    vig.addColorStop(1, "rgba(15, 23, 42, 0.3)");
    ctx.fillStyle = vig;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    ctx.restore(); // end sphere clip

    // Jade glass rim
    ctx.strokeStyle =
      signal.state === "waiting_approval" || signal.state === "listening"
        ? rgba(this.accent, 0.7)
        : "rgba(255, 255, 255, 0.58)";
    ctx.lineWidth = Math.max(1.1, dim * 0.013);
    ctx.beginPath();
    ctx.arc(cx, cy, r - dim * 0.004, 0, Math.PI * 2);
    ctx.stroke();

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        r * 1.15,
        signal.progress,
        this.accent,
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
