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
  if ((dx ?? 0) < 0) return "←";
  return "→";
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
          (evt.kind === "click" || evt.kind === "scroll") &&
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
        const leftPct = `${Math.max(1, Math.min(99, (event.nx ?? 0.5) * 100))}%`;
        const topPct = `${Math.max(1, Math.min(99, (event.ny ?? 0.5) * 100))}%`;
        const isScroll = event.kind === "scroll";
        const isRight = event.button === "right";
        const isMulti = (event.count ?? 1) > 1;
        const duration = Math.max(400, Math.min(2400, event.durationMs || 1100));

        return (
          <div
            key={event.id}
            className={[
              "overlay-target-anchor",
              isScroll ? "scroll" : "click",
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
