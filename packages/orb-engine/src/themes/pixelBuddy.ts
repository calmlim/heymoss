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

interface PixelPalette {
  outline: Rgb;
  shadow: Rgb;
  mid: Rgb;
  light: Rgb;
  shine: Rgb;
  blush: Rgb;
  sparkle: Rgb;
}

const PIXEL_PALETTES: Record<OrbState, PixelPalette> = {
  idle: {
    outline: rgb(18, 42, 64),
    shadow: rgb(56, 178, 198),
    mid: rgb(118, 232, 222),
    light: rgb(174, 248, 238),
    shine: rgb(236, 255, 252),
    blush: rgb(249, 152, 194),
    sparkle: rgb(125, 240, 248),
  },
  listening: {
    outline: rgb(16, 48, 56),
    shadow: rgb(32, 186, 168),
    mid: rgb(94, 242, 212),
    light: rgb(166, 254, 234),
    shine: rgb(240, 255, 250),
    blush: rgb(255, 134, 178),
    sparkle: rgb(94, 242, 212),
  },
  thinking: {
    outline: rgb(34, 28, 72),
    shadow: rgb(118, 108, 224),
    mid: rgb(168, 158, 252),
    light: rgb(212, 206, 255),
    shine: rgb(248, 246, 255),
    blush: rgb(244, 146, 206),
    sparkle: rgb(216, 180, 254),
  },
  acting: {
    outline: rgb(14, 42, 68),
    shadow: rgb(24, 166, 224),
    mid: rgb(88, 218, 252),
    light: rgb(164, 238, 255),
    shine: rgb(240, 252, 255),
    blush: rgb(249, 152, 194),
    sparkle: rgb(56, 224, 255),
  },
  waiting_approval: {
    outline: rgb(68, 38, 14),
    shadow: rgb(217, 138, 24),
    mid: rgb(252, 196, 68),
    light: rgb(254, 228, 140),
    shine: rgb(255, 250, 224),
    blush: rgb(251, 136, 136),
    sparkle: rgb(253, 224, 71),
  },
  privacy_locked: {
    outline: rgb(24, 30, 42),
    shadow: rgb(74, 88, 108),
    mid: rgb(118, 134, 154),
    light: rgb(156, 170, 188),
    shine: rgb(210, 220, 232),
    blush: rgb(168, 150, 164),
    sparkle: rgb(148, 163, 184),
  },
};

// 16x14 crisp pixel slime sprite blueprint:
// '.' = transparent, 'O' = outline, 'S' = shadow, 'M' = mid, 'L' = light, 'H' = highlight
const SLIME_SPRITE_AWAKE: readonly string[] = [
  "......OOOO......",
  "....OOLLLLOO....",
  "...OLLHHHLLLO...",
  "..OLHLLLLLLMOO..",
  "..OLLMLLLLMMMO..",
  ".OLLMMLMMMMMMMO.",
  ".OLLMMLMMMMMMMO.",
  ".OMMMMMMMMMMMMO.",
  ".OMMMMMMMMMMMMO.",
  ".OSMMMMMMMMMMOO.",
  ".OSSMMMMMMMMSSO.",
  "..OSSSSSSSSSSO..",
  "...OOOOOOOOOO...",
];

const SLIME_SPRITE_SQUISH: readonly string[] = [
  "................",
  ".....OOOOOO.....",
  "...OOLLLLLLOO...",
  "..OLHLLLLLLMMO..",
  ".OLLMLLLLMMMMMO.",
  ".OLLMMLMMMMMMMO.",
  "OOMMMMMMMMMMMMOO",
  "OOMMMMMMMMMMMMOO",
  "OOSMMMMMMMMMMSSO",
  ".OOSSSSSSSSSSOO.",
  "..OOOOOOOOOOOO..",
  "................",
  "................",
];

/**
 * 6. Pixel Buddy — Crisp 8-bit retro pixel-art slime companion rendered on an
 * integer-snapped nearest-neighbor pixel grid with hop animation, pixel eye
 * tracking, floating sparkles, and state badges (?, !, Z).
 */
export class PixelBuddyTheme implements OrbThemePlugin {
  readonly id = "pixel-buddy";
  readonly name = "Pixel Buddy";
  readonly chineseName = "8-bit 像素宠";
  readonly description =
    "Crisp 8-bit retro pixel slime desktop pet with snappy nearest-neighbor pixel art animations";
  readonly badge = "8-Bit";
  readonly category = "character" as const;
  readonly rendererType = "canvas2d" as const;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private config: OrbThemeConfig = {};

  private lastTs = 0;
  private pal: PixelPalette = {
    outline: { ...PIXEL_PALETTES.idle.outline },
    shadow: { ...PIXEL_PALETTES.idle.shadow },
    mid: { ...PIXEL_PALETTES.idle.mid },
    light: { ...PIXEL_PALETTES.idle.light },
    shine: { ...PIXEL_PALETTES.idle.shine },
    blush: { ...PIXEL_PALETTES.idle.blush },
    sparkle: { ...PIXEL_PALETTES.idle.sparkle },
  };
  private smoothAmp = 0;
  private blinkUntil = 0;
  private nextBlinkAt = 2800;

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
    const tp = PIXEL_PALETTES[targetState];
    const k = Math.min(1, dt * 8);
    this.pal.outline = lerpRgb(this.pal.outline, tp.outline, k);
    this.pal.shadow = lerpRgb(this.pal.shadow, tp.shadow, k);
    this.pal.mid = lerpRgb(this.pal.mid, tp.mid, k);
    this.pal.light = lerpRgb(this.pal.light, tp.light, k);
    this.pal.shine = lerpRgb(this.pal.shine, tp.shine, k);
    this.pal.blush = lerpRgb(this.pal.blush, tp.blush, k);
    this.pal.sparkle = lerpRgb(this.pal.sparkle, tp.sparkle, k);

    this.smoothAmp = lerp(this.smoothAmp, amp, Math.min(1, dt * 15));

    if (!asleep && !reduceMotion && ts >= this.nextBlinkAt) {
      this.blinkUntil = ts + 140;
      this.nextBlinkAt = ts + 2600 + ((ts * 19) % 2600);
    }
    const blinking = ts < this.blinkUntil;

    ctx.clearRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = false;

    const dim = Math.min(w, h);
    // Snap pixel block size to an integer >= 2 so edges stay razor-sharp
    const px = Math.max(2, Math.floor((dim * 0.72) / 18));
    const gridW = 16;
    const gridH = 13;

    // Snappy retro frame stepping (squish / hop)
    const hopFreq =
      signal.state === "acting"
        ? 0.009
        : signal.state === "listening"
          ? 0.0075
          : 0.0032;
    const hopCycle = reduceMotion ? 0 : Math.sin(ts * hopFreq);
    const useSquish = asleep || hopCycle < -0.52 || this.smoothAmp > 0.35;
    const hopPx =
      asleep || reduceMotion
        ? 0
        : hopCycle > 0.35 || this.smoothAmp > 0.22
          ? -1
          : 0;

    const originX = Math.round(w / 2 - (gridW * px) / 2 + dragX * px * 1.4);
    const originY = Math.round(
      h / 2 - (gridH * px) / 2 + px * 0.5 + hopPx * px + dragY * px * 1.2,
    );

    // Subtle glowing retro pixel aura underneath
    const cx = w / 2 + dragX * px * 1.4;
    const cy = h / 2 + dragY * px * 1.2;
    const aura = ctx.createRadialGradient(cx, cy, px * 2, cx, cy, px * 11);
    aura.addColorStop(0, rgba(this.pal.sparkle, 0.24 + this.smoothAmp * 0.2));
    aura.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(cx, cy, px * 11, 0, Math.PI * 2);
    ctx.fill();

    const drawPixel = (gx: number, gy: number, color: string) => {
      ctx.fillStyle = color;
      ctx.fillRect(originX + gx * px, originY + gy * px, px, px);
    };

    // --- 1. Draw main pixel slime sprite ---
    const sprite = useSquish ? SLIME_SPRITE_SQUISH : SLIME_SPRITE_AWAKE;
    const colorMap: Record<string, string> = {
      O: rgba(this.pal.outline, 1),
      S: rgba(this.pal.shadow, 1),
      M: rgba(this.pal.mid, 1),
      L: rgba(this.pal.light, 1),
      H: rgba(this.pal.shine, 1),
    };

    for (let row = 0; row < sprite.length; row += 1) {
      const line = sprite[row]!;
      for (let col = 0; col < line.length; col += 1) {
        const ch = line[col]!;
        const colStr = colorMap[ch];
        if (colStr) {
          drawPixel(col, row, colStr);
        }
      }
    }

    // --- 2. Expressive pixel face ---
    const lookX = asleep ? 0 : Math.round(clamp(pointerX, -1, 1));
    const lookY = asleep ? 0 : Math.round(clamp(-pointerY * 0.6, -1, 1));
    const faceBaseY = useSquish ? 5 : 6;
    const eyeCol = rgba(this.pal.outline, 1);
    const shineCol = "#ffffff";
    const blushCol = rgba(this.pal.blush, 0.92);

    // Cute pixel blush cheeks
    drawPixel(3 + lookX, faceBaseY + 2, blushCol);
    drawPixel(4 + lookX, faceBaseY + 2, blushCol);
    drawPixel(11 + lookX, faceBaseY + 2, blushCol);
    drawPixel(12 + lookX, faceBaseY + 2, blushCol);

    if (asleep || blinking) {
      // Closed horizontal pixel eyes
      drawPixel(4 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(5 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(10 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(11 + lookX, faceBaseY + 1, eyeCol);
    } else if (signal.state === "acting") {
      // Happy determined "^ ^" pixel eyes
      drawPixel(4 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(5 + lookX, faceBaseY, eyeCol);
      drawPixel(6 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(9 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(10 + lookX, faceBaseY, eyeCol);
      drawPixel(11 + lookX, faceBaseY + 1, eyeCol);
    } else {
      // 2x2 crisp dark eyes with 1px white specular shine
      const ey = faceBaseY + lookY;
      for (const ex of [5 + lookX, 10 + lookX]) {
        drawPixel(ex, ey, eyeCol);
        drawPixel(ex, ey + 1, eyeCol);
        drawPixel(ex, ey, shineCol); // top glint
        drawPixel(ex, ey + 1, eyeCol);
      }
      // Make eyes crisp 1x2 dark columns with bright top-left highlight pixel
      drawPixel(5 + lookX, ey, eyeCol);
      drawPixel(5 + lookX, ey + 1, eyeCol);
      drawPixel(4 + lookX, ey, shineCol);
      drawPixel(10 + lookX, ey, eyeCol);
      drawPixel(10 + lookX, ey + 1, eyeCol);
      drawPixel(9 + lookX, ey, shineCol);
    }

    // Pixel mouth
    if (asleep) {
      drawPixel(7, faceBaseY + 2, eyeCol);
      drawPixel(8, faceBaseY + 2, eyeCol);
    } else if (signal.state === "listening" && this.smoothAmp > 0.14) {
      // Open pixel "o" mouth
      drawPixel(7 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(8 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(7 + lookX, faceBaseY + 2, rgba(this.pal.blush, 1));
      drawPixel(8 + lookX, faceBaseY + 2, rgba(this.pal.blush, 1));
      drawPixel(7 + lookX, faceBaseY + 3, eyeCol);
      drawPixel(8 + lookX, faceBaseY + 3, eyeCol);
    } else {
      // Tiny happy smile
      drawPixel(7 + lookX, faceBaseY + 2, eyeCol);
      drawPixel(8 + lookX, faceBaseY + 2, eyeCol);
      drawPixel(6 + lookX, faceBaseY + 1, eyeCol);
      drawPixel(9 + lookX, faceBaseY + 1, eyeCol);
    }

    // --- 3. Floating 8-bit sparkles & state badges ---
    const spTick = reduceMotion ? 0 : Math.floor(ts / 340) % 2;
    const spCol = rgba(this.pal.sparkle, 0.92);
    const spWhite = "rgba(255, 255, 255, 0.92)";

    // Top-right 4-way pixel cross sparkle
    const sx = 15;
    const sy = spTick === 0 ? -1 : 0;
    drawPixel(sx, sy, spWhite);
    drawPixel(sx - 1, sy, spCol);
    drawPixel(sx + 1, sy, spCol);
    drawPixel(sx, sy - 1, spCol);
    drawPixel(sx, sy + 1, spCol);

    // Top-left mini sparkle
    drawPixel(0, spTick === 0 ? 1 : 2, spCol);
    drawPixel(-1, spTick === 0 ? 1 : 2, rgba(this.pal.sparkle, 0.45));
    drawPixel(1, spTick === 0 ? 1 : 2, rgba(this.pal.sparkle, 0.45));

    // Bottom-right floating dust pixel
    drawPixel(15, 11 - spTick, spCol);

    // Pixel state icon: 'Z' when sleeping, '?' when thinking, '!' when waiting approval
    if (asleep) {
      const zCol = rgba(this.pal.shine, 0.85);
      const zx = 13;
      const zy = -2 + spTick;
      drawPixel(zx, zy, zCol);
      drawPixel(zx + 1, zy, zCol);
      drawPixel(zx + 2, zy, zCol);
      drawPixel(zx + 1, zy + 1, zCol);
      drawPixel(zx, zy + 2, zCol);
      drawPixel(zx + 1, zy + 2, zCol);
      drawPixel(zx + 2, zy + 2, zCol);
    } else if (signal.state === "thinking") {
      const qCol = rgba(this.pal.shine, 0.95);
      const qx = 7;
      const qy = -3 + spTick;
      drawPixel(qx, qy, qCol);
      drawPixel(qx + 1, qy, qCol);
      drawPixel(qx + 2, qy + 1, qCol);
      drawPixel(qx + 1, qy + 2, qCol);
      drawPixel(qx + 1, qy + 4, qCol);
    } else if (signal.state === "waiting_approval") {
      const eCol = "#fde047";
      const ex = 7;
      const ey = -3 + spTick;
      drawPixel(ex, ey, eCol);
      drawPixel(ex, ey + 1, eCol);
      drawPixel(ex, ey + 2, eCol);
      drawPixel(ex, ey + 4, eCol);
    }

    if (typeof signal.progress === "number") {
      drawOrbitProgressArc(
        ctx,
        cx,
        cy,
        px * 9.8,
        signal.progress,
        this.pal.sparkle,
        Math.max(2, px * 0.55),
      );
    }
  }

  unmount(): void {
    this.ctx = null;
    this.canvas?.remove();
    this.canvas = null;
  }
}
