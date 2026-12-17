import React, { useEffect, useRef } from "react";

export interface LiveVoiceAudioSample {
  amplitude: number;
  bands: [number, number, number];
}

interface LiveVoiceWaveformProps {
  audioRef: React.RefObject<LiveVoiceAudioSample>;
  width?: number;
  height?: number;
}

/**
 * 60fps Siri/ambient-style multi-ribbon live voice waveform rendered directly on
 * a Retina-scaled 2D canvas without triggering React re-renders.
 * Automatically stops its animation loop on unmount (0% idle CPU).
 */
export const LiveVoiceWaveform: React.FC<LiveVoiceWaveformProps> = ({
  audioRef,
  width = 54,
  height = 18,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);

    let rafId = 0;
    let alive = true;
    let smoothAmp = 0.14;
    const smoothBands: [number, number, number] = [0.14, 0.14, 0.14];
    let phase = 0;
    let lastTs = performance.now();

    const drawRibbon = (
      points: number,
      maxAmpPx: number,
      freq: number,
      phaseOffset: number,
      harmonicWeight: number,
      strokeStyle: string | CanvasGradient,
      lineWidth: number,
      glowColor?: string,
    ) => {
      const midY = height / 2;
      ctx.beginPath();
      for (let i = 0; i <= points; i++) {
        const u = i / points;
        const x = u * width;
        // Smooth Hanning-like envelope so both ends taper cleanly into the center hairline
        const env = Math.pow(Math.sin(Math.PI * u), 1.65);
        const primary = Math.sin(u * Math.PI * freq + phase + phaseOffset);
        const secondary = Math.sin(
          u * Math.PI * (freq * 1.85) - phase * 1.45 + phaseOffset * 1.3,
        );
        const y = midY + (primary * (1 - harmonicWeight) + secondary * harmonicWeight) * maxAmpPx * env;
        if (i === 0) {
          ctx.moveTo(x, y);
        } else {
          ctx.lineTo(x, y);
        }
      }
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (glowColor) {
        ctx.shadowColor = glowColor;
        ctx.shadowBlur = 6;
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

      // Fast attack, graceful release so speech bursts feel crisp yet fluid
      const ampRate = rawAmp > smoothAmp ? 0.36 : 0.14;
      smoothAmp += (rawAmp - smoothAmp) * ampRate;
      const t0 = Math.max(0, Math.min(1, rawBands[0]));
      const t1 = Math.max(0, Math.min(1, rawBands[1]));
      const t2 = Math.max(0, Math.min(1, rawBands[2]));
      smoothBands[0] += (t0 - smoothBands[0]) * (t0 > smoothBands[0] ? 0.34 : 0.15);
      smoothBands[1] += (t1 - smoothBands[1]) * (t1 > smoothBands[1] ? 0.34 : 0.15);
      smoothBands[2] += (t2 - smoothBands[2]) * (t2 > smoothBands[2] ? 0.34 : 0.15);

      // Speech energy subtly accelerates wave motion
      phase += dt * (5.2 + smoothAmp * 9.5);

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const maxReach = height * 0.44;
      // Gentle living breath at silence (~1.9px), expressive swing during speech
      const lowAmp = Math.min(maxReach, 1.7 + smoothBands[0] * maxReach * 0.92);
      const midAmp = Math.min(maxReach, 2.0 + smoothAmp * maxReach * 1.18);
      const highAmp = Math.min(maxReach, 1.4 + smoothBands[2] * maxReach * 0.85);

      // Subtle base center guide line
      ctx.beginPath();
      ctx.moveTo(2, height / 2);
      ctx.lineTo(width - 2, height / 2);
      ctx.strokeStyle = "rgba(103, 232, 249, 0.16)";
      ctx.lineWidth = 0.8;
      ctx.shadowBlur = 0;
      ctx.stroke();

      // Layer 1: Soft moss-mint ambient wave
      drawRibbon(
        36,
        lowAmp,
        2.6,
        -phase * 1.45,
        0.22,
        "rgba(45, 212, 160, 0.42)",
        1.25,
      );

      // Layer 2: Higher-frequency cyan harmonic wave
      drawRibbon(
        36,
        highAmp,
        4.1,
        1.35,
        0.38,
        "rgba(56, 189, 248, 0.58)",
        1.35,
      );

      // Layer 3: Primary luminous HeyMoss gradient wave
      const grad = ctx.createLinearGradient(0, 0, width, 0);
      grad.addColorStop(0, "rgba(47, 209, 157, 0.85)");
      grad.addColorStop(0.5, "rgba(97, 221, 230, 1)");
      grad.addColorStop(1, "rgba(165, 243, 252, 0.85)");
      drawRibbon(
        42,
        midAmp,
        3.2,
        0,
        0.28,
        grad,
        1.9,
        "rgba(97, 221, 230, 0.65)",
      );

      ctx.restore();
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      alive = false;
      window.cancelAnimationFrame(rafId);
    };
  }, [audioRef, width, height]);

  return (
    <canvas
      ref={canvasRef}
      className="ticker-voice-waveform"
      style={{ width: `${width}px`, height: `${height}px` }}
      aria-hidden="true"
    />
  );
};
