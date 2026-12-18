import React, { useEffect, useMemo, useRef } from "react";
import { createDefaultOrbRegistry } from "@heymoss/orb-engine";
import type { OrbState } from "@heymoss/shared";

interface CompanionCanvasProps {
  themeId: string;
  state: OrbState;
  size: number;
  eyeTracking?: boolean;
  audioResonance?: boolean;
  idleAsleep?: boolean;
  interactiveDrag?: boolean;
  /**
   * - "always": continuous 60fps animation.
   * - "hover": paints a crisp resting frame on mount then pauses rAF (0% idle CPU/GPU),
   *   animating smoothly only while hovered.
   */
  animateMode?: "always" | "hover";
  className?: string;
}

/**
 * Reusable live 3D companion canvas used inside Settings cards.
 * Supports low-power static-on-rest + hover-animate mode.
 */
export function CompanionCanvas({
  themeId,
  state,
  size,
  eyeTracking = true,
  audioResonance = true,
  idleAsleep = false,
  interactiveDrag = false,
  animateMode = "always",
  className,
}: CompanionCanvasProps): React.ReactElement {
  const registry = useMemo(() => createDefaultOrbRegistry(), []);
  const hostRef = useRef<HTMLDivElement | null>(null);
  const pointerRef = useRef<[number, number]>([0, 0]);
  const dragRef = useRef<[number, number]>([0, 0]);
  const draggingRef = useRef(false);
  const dragOriginRef = useRef<[number, number]>([0, 0]);
  const hoveredRef = useRef(false);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  const propsRef = useRef({
    state,
    eyeTracking,
    audioResonance,
    idleAsleep,
    animateMode,
  });
  propsRef.current = {
    state,
    eyeTracking,
    audioResonance,
    idleAsleep,
    animateMode,
  };

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const theme = registry.create(themeId);
    theme.mount(host, {
      eyeTracking: propsRef.current.eyeTracking,
      audioResonance: propsRef.current.audioResonance,
    });
    const dpr = window.devicePixelRatio || 1;
    theme.resize(size, size, dpr);

    let rafId = 0;
    let alive = true;
    let warmupFrames = 2;

    const paintFrame = (ts: number) => {
      const cur = propsRef.current;
      let amp = 0.06;
      let bands: [number, number, number] = [0.06, 0.05, 0.04];

      if (cur.state === "listening") {
        amp = 0.28 + 0.24 * Math.abs(Math.sin(ts * 0.0065));
        bands = [
          amp,
          0.22 + 0.25 * Math.abs(Math.sin(ts * 0.0085 + 1)),
          0.18 + 0.2 * Math.abs(Math.cos(ts * 0.0095)),
        ];
      } else if (cur.state === "thinking" || cur.state === "acting") {
        amp = 0.2 + 0.1 * Math.abs(Math.sin(ts * 0.004));
        bands = [amp, amp * 0.78, amp * 0.6];
      }

      theme.update({
        timestamp: ts,
        state: cur.state,
        audioAmplitude: amp,
        bands,
        progress: cur.state === "acting" ? (ts * 0.00032) % 1 : undefined,
        pointerOffset: pointerRef.current,
        dragOffset: dragRef.current,
        idleAsleep: cur.idleAsleep,
        eyeTrackingEnabled: cur.eyeTracking,
        audioResonanceEnabled: cur.audioResonance,
        colorScheme: "dark",
      });
    };

    const render = (ts: number) => {
      if (!alive) return;
      paintFrame(ts);
      const keepRunning =
        propsRef.current.animateMode === "always" ||
        hoveredRef.current ||
        draggingRef.current ||
        warmupFrames > 0;
      if (warmupFrames > 0) warmupFrames -= 1;
      if (keepRunning) {
        rafId = requestAnimationFrame(render);
      } else {
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (!alive || rafId !== 0) return;
      rafId = requestAnimationFrame(render);
    };

    wakeLoopRef.current = startLoop;
    startLoop();

    return () => {
      alive = false;
      wakeLoopRef.current = null;
      if (rafId !== 0) cancelAnimationFrame(rafId);
      theme.unmount();
    };
  }, [registry, size, themeId]);

  return (
    <div
      ref={hostRef}
      className={className}
      style={{
        width: size,
        height: size,
        cursor: interactiveDrag ? "grab" : "default",
      }}
      onPointerEnter={() => {
        hoveredRef.current = true;
        wakeLoopRef.current?.();
      }}
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
        pointerRef.current = [nx, -ny];
        if (interactiveDrag && draggingRef.current) {
          const dx = (e.clientX - dragOriginRef.current[0]) / (size * 0.45);
          const dy = (e.clientY - dragOriginRef.current[1]) / (size * 0.45);
          dragRef.current = [
            Math.max(-1, Math.min(1, dx)),
            Math.max(-1, Math.min(1, dy)),
          ];
        }
        wakeLoopRef.current?.();
      }}
      onPointerDown={(e) => {
        if (!interactiveDrag) return;
        draggingRef.current = true;
        dragOriginRef.current = [e.clientX, e.clientY];
        e.currentTarget.setPointerCapture(e.pointerId);
        wakeLoopRef.current?.();
      }}
      onPointerUp={(e) => {
        if (!interactiveDrag) return;
        draggingRef.current = false;
        dragRef.current = [0, 0];
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      }}
      onPointerLeave={() => {
        hoveredRef.current = false;
        pointerRef.current = [0, 0];
        if (!draggingRef.current) {
          dragRef.current = [0, 0];
        }
      }}
    />
  );
}
