import { describe, expect, it } from "vitest";
import { isImeConfirmKeyEvent } from "./useImeSafeEnter";

describe("isImeConfirmKeyEvent (macOS WKWebView & Windows WebView2 IME guard)", () => {
  it("blocks Enter while native isComposing or keyCode 229 is active", () => {
    expect(isImeConfirmKeyEvent({ isComposing: true, keyCode: 13 }, false, 0, 1000)).toBe(
      true,
    );
    expect(isImeConfirmKeyEvent({ isComposing: false, keyCode: 229 }, false, 0, 1000)).toBe(
      true,
    );
    expect(isImeConfirmKeyEvent({ key: "Process" }, false, 0, 1000)).toBe(true);
    expect(isImeConfirmKeyEvent({ isComposing: false, keyCode: 13 }, true, 0, 1000)).toBe(
      true,
    );
  });

  it("blocks WKWebView trailing Enter dispatched right after compositionend (<120ms)", () => {
    expect(
      isImeConfirmKeyEvent({ isComposing: false, keyCode: 13 }, false, 1000, 1012),
    ).toBe(true);
    expect(
      isImeConfirmKeyEvent({ isComposing: false, keyCode: 13 }, false, 1000, 1110),
    ).toBe(true);
  });

  it("allows intentional Enter submission once composition settled", () => {
    expect(
      isImeConfirmKeyEvent({ isComposing: false, keyCode: 13 }, false, 0, 1000),
    ).toBe(false);
    expect(
      isImeConfirmKeyEvent({ isComposing: false, keyCode: 13 }, false, 1000, 1160),
    ).toBe(false);
  });
});
