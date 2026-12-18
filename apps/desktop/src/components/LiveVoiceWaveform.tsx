import React, { useEffect, useRef } from "react";

export interface LiveVoiceAudioSample {
  amplitude: number;
  bands: [number, number, number];
}

interface LiveVoiceWaveformProps {
  audioRef: React.RefObject<LiveVoiceAudioSample>;
  /**
   * - "backdrop": fills its parent pill as a lush, full-bleed ambient aurora waveform.
   * - "inline": compact fixed-size ribbon (legacy/inline usage).
   */
  variant?: "backdrop" | "inline";
  /**
   * When true in backdrop mode, subtly lowers wave vertical placement and alpha so
   * live streaming transcript text layered above stays effortlessly legible.
   */
  hasText?: boolean;
  /** Subtle visual accent tone for live vs single-turn listening. */
  liveMode?: boolean;
  width?: number;
  height?: number;
  className?: string;
}

/**
 * 60fps Siri/Skydive-grade multi-ribbon live voice waveform rendered on a
 * Retina-scaled 2D canvas without React re-renders.
 * Stops its animation loop immediately on unmount (0% idle CPU).
 */
export const LiveVoiceWaveform: React.FC<LiveVoiceWaveformProps> = ({
  audioRef,
  variant = "backdrop",
  hasText = false,
  liveMode = false,
  width = 160,
  height = 36,
  className,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const hasTextRef = useRef(hasText);
  hasTextRef.current = hasText;
  const liveModeRef = useRef(liveMode);
  liveModeRef.current = liveMode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let cssW = width;
    let cssH = height;
    let dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));

    const syncCanvasSize = () => {
      dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
      if (variant === "backdrop") {
        const rect = canvas.getBoundingClientRect();
        cssW = Math.max(48, Math.round(rect.width || width));
        cssH = Math.max(18, Math.round(rect.height || height));
      } else {
        cssW = width;
        cssH = height;
      }
      const nextW = Math.round(cssW * dpr);
      const nextH = Math.round(cssH * dpr);
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
      }
    };

    syncCanvasSize();

    let resizeObserver: ResizeObserver | null = null;
    if (variant === "backdrop" && typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        syncCanvasSize();
      });
      resizeObserver.observe(canvas);
    }

    let rafId = 0;
    let alive = true;
    let smoothAmp = 0.14;
    const smoothBands: [number, number, number] = [0.14, 0.14, 0.14];
    let textDimBlend = hasTextRef.current ? 1 : 0;
    let phase = 0;
    let lastTs = performance.now();

    const drawRibbon = (
      w: number,
      h: number,
      midY: number,
      points: number,
      maxAmpPx: number,
      freq: number,
      phaseOffset: number,
      harmonicWeight: number,
      strokeStyle: string | CanvasGradient,
      lineWidth: number,
      fillStyle?: string | CanvasGradient,
      glowColor?: string,
      glowBlur = 8,
    ) => {
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const u = i / points;
        const x = u * w;
        // Smooth Hanning envelope tapering cleanly into the pill caps
        const env = Math.pow(Math.sin(Math.PI * u), 1.45);
        const primary = Math.sin(u * Math.PI * freq + phase + phaseOffset);
        const secondary = Math.sin(
          u * Math.PI * (freq * 1.72) - phase * 1.38 + phaseOffset * 1.25,
        );
        const y =
          midY +
          (primary * (1 - harmonicWeight) + secondary * harmonicWeight) *
            maxAmpPx *
            env;
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }

      if (fillStyle) {
        ctx.save();
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.shadowBlur = 0;
        ctx.fill();
        ctx.restore();

        // Re-trace top curve for crisp luminous edge stroke
        ctx.beginPath();
        for (let i = 0; i <= points; i++) {
          const u = i / points;
          const x = u * w;
          const env = Math.pow(Math.sin(Math.PI * u), 1.45);
          const primary = Math.sin(u * Math.PI * freq + phase + phaseOffset);
          const secondary = Math.sin(
            u * Math.PI * (freq * 1.72) - phase * 1.38 + phaseOffset * 1.25,
          );
          const y =
            midY +
            (primary * (1 - harmonicWeight) + secondary * harmonicWeight) *
              maxAmpPx *
              env;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }

      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (glowColor) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = glowBlur;
      } else {
        ctx.shadowBlur = 0;
      }
      ctx.stroke();
    };

    const tick = (ts: number) => {
      if (!alive) return;
      const dt = Math.min(0.05, Math.max(0.004, (ts - lastTs) / 1000));
      lastTs = ts;

      const sample = audioRef.current;
      const rawAmp = Math.max(0, Math.min(1, sample?.amplitude ?? 0.1));
      const rawBands = sample?.bands ?? [0.1, 0.1, 0.1];

      // Fast attack, fluid release for organic vocal resonance
      const ampRate = rawAmp > smoothAmp ? 0.34 : 0.12;
      smoothAmp += (rawAmp - smoothAmp) * ampRate;
      const t0 = Math.max(0, Math.min(1, rawBands[0]));
      const t1 = Math.max(0, Math.min(1, rawBands[1]));
      const t2 = Math.max(0, Math.min(1, rawBands[2]));
      smoothBands[0] +=
        (t0 - smoothBands[0]) * (t0 > smoothBands[0] ? 0.32 : 0.13);
      smoothBands[1] +=
        (t1 - smoothBands[1]) * (t1 > smoothBands[1] ? 0.32 : 0.13);
      smoothBands[2] +=
        (t2 - smoothBands[2]) * (t2 > smoothBands[2] ? 0.32 : 0.13);

      const targetDim = hasTextRef.current ? 1 : 0;
      textDimBlend += (targetDim - textDimBlend) * Math.min(1, dt * 9);

      // Gentle drift at rest, expressive velocity while speaking
      phase += dt * (3.6 + smoothAmp * 8.2);

      const w = cssW;
      const h = cssH;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (variant === "backdrop") {
        const compactIdle = w <= 108 && textDimBlend < 0.35;
        // Subtle inner aurora bloom that breathes softly without muddying the glass pill
        const mistAlpha =
          (compactIdle ? 0.1 + smoothAmp * 0.2 : 0.11 + smoothAmp * 0.18) *
          (1 - textDimBlend * 0.45);
        const aura = ctx.createRadialGradient(
          w * (0.5 + Math.sin(phase * 0.22) * 0.14),
          h * (0.64 + textDimBlend * 0.2),
          1,
          w * 0.5,
          h * 0.62,
          w * 0.54,
        );
        if (liveModeRef.current) {
          aura.addColorStop(0, `rgba(47, 209, 157, ${mistAlpha.toFixed(3)})`);
          aura.addColorStop(
            0.55,
            `rgba(56, 189, 248, ${(mistAlpha * 0.48).toFixed(3)})`,
          );
          aura.addColorStop(1, "rgba(10, 16, 26, 0)");
        } else {
          aura.addColorStop(0, `rgba(56, 189, 248, ${mistAlpha.toFixed(3)})`);
          aura.addColorStop(
            0.55,
            `rgba(47, 209, 157, ${(mistAlpha * 0.46).toFixed(3)})`,
          );
          aura.addColorStop(1, "rgba(10, 16, 26, 0)");
        }
        ctx.fillStyle = aura;
        ctx.fillRect(0, 0, w, h);

        // Keep idle micro-pill centered and crisp; recede subtly beneath streaming transcript text
        const midY = h * (0.5 + textDimBlend * 0.2);
        const visibility = 1 - textDimBlend * 0.52;
        const maxReach = h * (compactIdle ? 0.33 : 0.34 - textDimBlend * 0.12);
        const pts = Math.max(36, Math.min(84, Math.round(w / 3)));

        const lowAmp = Math.min(
          maxReach,
          (compactIdle ? 1.15 : 1.7) + smoothBands[0] * maxReach * 0.88,
        );
        const midAmp = Math.min(
          maxReach,
          (compactIdle ? 1.45 : 2.1) + smoothAmp * maxReach * 1.08,
        );
        const highAmp = Math.min(
          maxReach,
          (compactIdle ? 0.95 : 1.4) + smoothBands[2] * maxReach * 0.74,
        );

        const fillGrad = ctx.createLinearGradient(0, midY - maxReach, 0, h);
        fillGrad.addColorStop(
          0,
          `rgba(47, 209, 157, ${(0.16 * visibility).toFixed(3)})`,
        );
        fillGrad.addColorStop(
          0.7,
          `rgba(56, 189, 248, ${(0.07 * visibility).toFixed(3)})`,
        );
        fillGrad.addColorStop(1, "rgba(12, 18, 28, 0)");

        // Layer 1: Soft moss-emerald depth ribbon
        drawRibbon(
          w,
          h,
          midY + 0.8,
          pts,
          lowAmp,
          compactIdle ? 2.1 : 2.4,
          -phase * 1.28,
          0.22,
          `rgba(45, 212, 160, ${(0.32 * visibility).toFixed(3)})`,
          compactIdle ? 0.9 : 1.1,
          fillGrad,
        );

        // Layer 2: Fine cyan harmonic silk ribbon
        drawRibbon(
          w,
          h,
          midY - 0.3,
          pts,
          highAmp,
          compactIdle ? 3.2 : 3.6,
          1.45,
          0.34,
          `rgba(97, 221, 230, ${(0.4 * visibility).toFixed(3)})`,
          compactIdle ? 0.85 : 1.0,
        );

        // Layer 3: Crisp luminous aurora crest tapering smoothly into both pill caps
        const strokeGrad = ctx.createLinearGradient(0, 0, w, 0);
        strokeGrad.addColorStop(0, "rgba(47, 209, 157, 0)");
        strokeGrad.addColorStop(
          0.18,
          `rgba(47, 209, 157, ${(0.72 * visibility).toFixed(3)})`,
        );
        strokeGrad.addColorStop(
          0.5,
          `rgba(150, 242, 250, ${(0.96 * visibility).toFixed(3)})`,
        );
        strokeGrad.addColorStop(
          0.82,
          `rgba(56, 189, 248, ${(0.72 * visibility).toFixed(3)})`,
        );
        strokeGrad.addColorStop(1, "rgba(56, 189, 248, 0)");

        drawRibbon(
          w,
          h,
          midY,
          pts,
          midAmp,
          compactIdle ? 2.6 : 2.9,
          0,
          0.25,
          strokeGrad,
          compactIdle ? 1.35 : 1.5,
          undefined,
          `rgba(97, 221, 230, ${(0.48 * visibility).toFixed(3)})`,
          compactIdle ? 4.5 : 6.5,
        );
      } else {
        const midY = h / 2;
        const maxReach = h * 0.44;
        const lowAmp = Math.min(maxReach, 1.7 + smoothBands[0] * maxReach * 0.92);
        const midAmp = Math.min(maxReach, 2.0 + smoothAmp * maxReach * 1.18);
        const highAmp = Math.min(maxReach, 1.4 + smoothBands[2] * maxReach * 0.85);

        drawRibbon(
          w,
          h,
          midY,
          36,
          lowAmp,
          2.6,
          -phase * 1.45,
          0.22,
          "rgba(45, 212, 160, 0.42)",
          1.25,
        );
        drawRibbon(
          w,
          h,
          midY,
          36,
          highAmp,
          4.1,
          1.35,
          0.38,
          "rgba(56, 189, 248, 0.58)",
          1.35,
        );
        const grad = ctx.createLinearGradient(0, 0, w, 0);
        grad.addColorStop(0, "rgba(47, 209, 157, 0.85)");
        grad.addColorStop(0.5, "rgba(97, 221, 230, 1)");
        grad.addColorStop(1, "rgba(165, 243, 252, 0.85)");
        drawRibbon(
          w,
          h,
          midY,
          42,
          midAmp,
          3.2,
          0,
          0.28,
          grad,
          1.85,
          undefined,
          "rgba(97, 221, 230, 0.6)",
          6,
        );
      }

      ctx.restore();
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      alive = false;
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
    };
  }, [audioRef, variant, width, height]);

  if (variant === "backdrop") {
    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`live-voice-waveform-backdrop ${className ?? ""}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`live-voice-waveform ${className ?? ""}`}
      style={{ width: `${width}px`, height: `${height}px` }}
    />
  );
};
