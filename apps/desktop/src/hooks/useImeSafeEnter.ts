import { useCallback, useRef } from "react";
import type React from "react";

const WEBKIT_COMPOSITION_END_GUARD_MS = 120;

/**
 * Pure helper to determine whether a keyboard Enter event belongs to an IME
 * candidate selection rather than an intentional form submission.
 *
 * Handles macOS WKWebView (WebKit), where `compositionend` fires synchronously
 * *before* the confirming `keydown(Enter)` event with `isComposing === false`.
 */
export function isImeConfirmKeyEvent(
  nativeEvent: { isComposing?: boolean; keyCode?: number; key?: string },
  composingNow: boolean,
  lastCompositionEndAtMs: number,
  nowMs: number,
): boolean {
  if (
    composingNow ||
    nativeEvent.isComposing === true ||
    nativeEvent.keyCode === 229 ||
    nativeEvent.key === "Process"
  ) {
    return true;
  }
  if (
    lastCompositionEndAtMs > 0 &&
    nowMs - lastCompositionEndAtMs < WEBKIT_COMPOSITION_END_GUARD_MS
  ) {
    return true;
  }
  return false;
}

/**
 * React hook providing bulletproof CJK / IME composition guards for inputs and textareas
 * across macOS WKWebView and Windows WebView2.
 */
export function useImeSafeEnter(onSubmit: () => void) {
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  const composingRef = useRef(false);
  const lastCompositionEndAtRef = useRef(0);

  const onCompositionStart = useCallback(() => {
    composingRef.current = true;
  }, []);

  const onCompositionEnd = useCallback(() => {
    composingRef.current = false;
    lastCompositionEndAtRef.current = performance.now();
  }, []);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (e.key !== "Enter" || e.shiftKey) return;
      if (
        isImeConfirmKeyEvent(
          e.nativeEvent,
          composingRef.current,
          lastCompositionEndAtRef.current,
          performance.now(),
        )
      ) {
        return;
      }
      e.preventDefault();
      onSubmitRef.current();
    },
    [],
  );

  return {
    onCompositionStart,
    onCompositionEnd,
    onKeyDown,
  };
}
