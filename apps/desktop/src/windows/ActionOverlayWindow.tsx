import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ActionOverlayEvent } from "@heymoss/shared";
import { isTauriRuntime, listenActionOverlay, subscribeAsync } from "../bridge";

interface ActiveOverlayItem {
  event: ActionOverlayEvent;
  expiresAt: number;
}

function scrollGlyph(dx?: number, dy?: number): string {
  if ((dy ?? 0) < 0) return "↓";
  if ((dy ?? 0) > 0) return "↑";
  if ((dx ?? 0) < 0) return "→";
  return "←";
}

/**
 * Ultra-pure, click-through desktop automation visual layer:
 * - Zero top/bottom centered banners, zero floating text labels, zero debug badges
 * - Soft peripheral screen breathing glow exclusively during physical input actions
 * - Pure luminous click ripple & minimal scroll chevron at exact target coordinates
 */
export function ActionOverlayWindow(): React.ReactElement {
  const previewDemo = useMemo(
    () =>
      import.meta.env.DEV && !isTauriRuntime()
        ? new URLSearchParams(window.location.search).get("demo")
        : null,
    [],
  );

  const [points, setPoints] = useState<ActiveOverlayItem[]>(() => {
    if (previewDemo === "preview") {
      const farFuture = Date.now() + 60_000;
      return [
        {
          event: {
            id: "demo-click",
            kind: "click",
            nx: 0.48,
            ny: 0.44,
            label: "Click",
            button: "left",
            count: 1,
            durationMs: 1100,
            timestamp: Date.now(),
          },
          expiresAt: farFuture,
        },
        {
          event: {
            id: "demo-scroll",
            kind: "scroll",
            nx: 0.72,
            ny: 0.58,
            label: "Scroll Down",
            deltaX: 0,
            deltaY: -6,
            durationMs: 1100,
            timestamp: Date.now(),
          },
          expiresAt: farFuture,
        },
      ];
    }
    return [];
  });
  const [edgeGlowUntil, setEdgeGlowUntil] = useState<number>(() =>
    previewDemo === "preview" ? Date.now() + 60_000 : 0,
  );
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    const prune = () => {
      const t = Date.now();
      setNowMs(t);
      setPoints((prev) => prev.filter((item) => item.expiresAt > t));
    };

    const unlisten = subscribeAsync(() =>
      listenActionOverlay((evt) => {
        if (evt.kind === "clear") {
          setPoints([]);
          setEdgeGlowUntil(0);
          return;
        }

        const duration = Math.max(400, Math.min(2400, evt.durationMs || 1100));
        const expiresAt = Date.now() + duration;
        setNowMs(Date.now());

        // Soft screen-edge glow ONLY for active physical input actions (never passive scans)
        if (evt.kind !== "inspect" && evt.kind !== "focus") {
          setEdgeGlowUntil((prev) => Math.max(prev, expiresAt));
        }

        if (
          (evt.kind === "click" ||
            evt.kind === "scroll" ||
            evt.kind === "hover" ||
            evt.kind === "drag") &&
          typeof evt.nx === "number" &&
          typeof evt.ny === "number"
        ) {
          setPoints((prev) => [...prev.slice(-3), { event: evt, expiresAt }]);
        }

        const tid = window.setTimeout(prune, duration + 60);
        timersRef.current.push(tid);
      }),
    );

    const interval = window.setInterval(prune, 250);
    return () => {
      unlisten();
      window.clearInterval(interval);
      for (const tid of timersRef.current) {
        window.clearTimeout(tid);
      }
      timersRef.current = [];
    };
  }, []);

  const edgeActive = edgeGlowUntil > nowMs;

  return (
    <div className="action-overlay-stage" aria-hidden="true">
      <div className={`overlay-screen-glow ${edgeActive ? "active" : ""}`} />

      {points.map(({ event }) => {
        const nx = Math.max(0.01, Math.min(0.99, event.nx ?? 0.5));
        const ny = Math.max(0.01, Math.min(0.99, event.ny ?? 0.5));
        const leftPct = `${nx * 100}%`;
        const topPct = `${ny * 100}%`;
        const isScroll = event.kind === "scroll";
        const isHover = event.kind === "hover";
        const isDrag =
          event.kind === "drag" &&
          typeof event.toNx === "number" &&
          typeof event.toNy === "number";
        const isRight = event.button === "right";
        const isMulti = (event.count ?? 1) > 1;
        const duration = Math.max(400, Math.min(2400, event.durationMs || 1100));

        if (isDrag) {
          const tx = Math.max(0.01, Math.min(0.99, event.toNx ?? nx));
          const ty = Math.max(0.01, Math.min(0.99, event.toNy ?? ny));
          return (
            <div
              key={event.id}
              className="overlay-drag-layer"
              style={{ animationDuration: `${duration}ms` }}
            >
              <svg
                className="overlay-drag-svg"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient
                    id={`drag-grad-${event.id}`}
                    x1={`${nx * 100}%`}
                    y1={`${ny * 100}%`}
                    x2={`${tx * 100}%`}
                    y2={`${ty * 100}%`}
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop offset="0%" stopColor="rgba(56, 189, 248, 0.35)" />
                    <stop offset="100%" stopColor="rgba(47, 209, 157, 0.92)" />
                  </linearGradient>
                </defs>
                <line
                  x1={nx * 100}
                  y1={ny * 100}
                  x2={tx * 100}
                  y2={ty * 100}
                  stroke={`url(#drag-grad-${event.id})`}
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  strokeLinecap="round"
                  strokeDasharray="6 4"
                />
              </svg>
              <span
                className="overlay-drag-dot start"
                style={{ left: `${nx * 100}%`, top: `${ny * 100}%` }}
              />
              <span
                className="overlay-drag-dot end"
                style={{ left: `${tx * 100}%`, top: `${ty * 100}%` }}
              />
            </div>
          );
        }

        return (
          <div
            key={event.id}
            className={[
              "overlay-target-anchor",
              isScroll ? "scroll" : isHover ? "hover" : "click",
              isRight ? "right-btn" : "",
              previewDemo === "preview" ? "preview-static" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={{
              left: leftPct,
              top: topPct,
              animationDuration: `${duration}ms`,
            }}
          >
            {isScroll ? (
              <div className="overlay-scroll-pulse">
                <span className="overlay-scroll-arrow">
                  {scrollGlyph(event.deltaX, event.deltaY)}
                </span>
              </div>
            ) : isHover ? (
              <span className="overlay-hover-ring" />
            ) : (
              <>
                <span className="overlay-ripple outer" />
                <span
                  className={`overlay-ripple inner ${isMulti ? "double" : ""}`}
                />
                <span className="overlay-core-dot" />
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
