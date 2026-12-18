import { describe, expect, it } from "vitest";
import { computeAmbientStageTargetBounds } from "./ambientStageBounds";

describe("computeAmbientStageTargetBounds", () => {
  it("expands in one step when inner editorial sheet overflows a compact window", () => {
    const res = computeAmbientStageTargetBounds({
      anchorWidth: 640,
      anchorHeight: 168,
      anchorScrollWidth: 640,
      anchorScrollHeight: 168,
      innerClientHeight: 128,
      innerScrollHeight: 520,
      isClickThroughMode: false,
      pendingApproval: false,
      visualStyle: "editorial",
      screenAvailHeight: 1392,
    });
    expect(res).not.toBeNull();
    // 168 + (520 - 128) = 560 natural height + 32 padding = 592px
    expect(res?.desiredH).toBe(592);
    expect(res?.desiredW).toBe(672);
  });

  it("caps very long documents cleanly at the screen-safe ceiling", () => {
    const res = computeAmbientStageTargetBounds({
      anchorWidth: 680,
      anchorHeight: 400,
      anchorScrollWidth: 680,
      anchorScrollHeight: 400,
      innerClientHeight: 360,
      innerScrollHeight: 2400,
      isClickThroughMode: false,
      pendingApproval: false,
      visualStyle: "editorial",
      screenAvailHeight: 1392,
    });
    expect(res).not.toBeNull();
    expect(res?.desiredH).toBe(1120);
  });

  it("expands frameless canvas_text without clipping multi-line large typography", () => {
    const res = computeAmbientStageTargetBounds({
      anchorWidth: 620,
      anchorHeight: 96,
      anchorScrollWidth: 620,
      anchorScrollHeight: 96,
      innerClientHeight: 84,
      innerScrollHeight: 260,
      isClickThroughMode: true,
      pendingApproval: false,
      visualStyle: "canvas_text",
      screenAvailHeight: 1032,
    });
    expect(res).not.toBeNull();
    // 96 + (260 - 84) = 272 + 24 = 296
    expect(res?.desiredH).toBe(296);
  });

  it("returns null for unlaid-out zero bounds", () => {
    expect(
      computeAmbientStageTargetBounds({
        anchorWidth: 0,
        anchorHeight: 0,
        anchorScrollWidth: 0,
        anchorScrollHeight: 0,
        isClickThroughMode: false,
        pendingApproval: false,
        visualStyle: "editorial",
      }),
    ).toBeNull();
  });
});
