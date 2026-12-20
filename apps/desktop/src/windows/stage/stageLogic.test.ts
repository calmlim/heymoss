import { describe, expect, it } from "vitest";
import type { AmbientStageDirective } from "@heymoss/shared";
import {
  deriveStageViewState,
  normalizeVisualStyle,
  stripThinkingTags,
} from "./stageLogic";

function makeDirective(
  overrides: Partial<AmbientStageDirective> = {},
): AmbientStageDirective {
  return {
    id: "dir-1",
    style: "canvas_text",
    tone: "aurora",
    fontScale: "lg",
    position: "center",
    align: "center",
    content: "电量 98%，已接通电源。",
    durationMs: 6000,
    autoDismiss: true,
    backdropDim: 0,
    alwaysOnTop: true,
    ...overrides,
  };
}

describe("AmbientStageWindow state logic", () => {
  it("strips nested and stray thinking tags cleanly", () => {
    expect(
      stripThinkingTags("<think>plan step 1</think>最终答案在这里"),
    ).toBe("最终答案在这里");
    expect(stripThinkingTags("前缀</thinking>正文")).toBe("前缀正文");
  });

  it("promotes long or multi-line structured content to scrollable editorial sheet", () => {
    expect(normalizeVisualStyle("pill", "✓ 已完成")).toBe("pill");
    expect(normalizeVisualStyle("subtitle", "简短一句回答")).toBe("canvas_text");
    expect(
      normalizeVisualStyle("canvas_text", "- 第一项要点\n- 第二项要点\n- 第三项要点"),
    ).toBe("editorial");
    expect(
      normalizeVisualStyle("pill", "这是一段超过一百个字符的长回复内容，为了避免在无框画布中被裁剪，系统必须自动将其升级为可滚动的编辑阅读浮层以保证完整可读性，绝对不能截断任何一句话。".repeat(2)),
    ).toBe("editorial");
  });

  it("derives frameless click-through vs hard-confirm interactive approval states accurately", () => {
    const frameless = deriveStageViewState({
      presentation: makeDirective(),
      pendingApproval: null,
      freezePreviewTimer: false,
      isStreaming: false,
      isReadingAloud: false,
      pinned: false,
      manualTopOverride: null,
      hovered: false,
      replyOpen: false,
      inputFocused: false,
      traceOpen: false,
      isErrorStage: false,
      followUpText: "",
      remainingMs: 3000,
    });
    expect(frameless.visualStyle).toBe("canvas_text");
    expect(frameless.isFramelessSurface).toBe(true);
    expect(frameless.isClickThroughMode).toBe(true);
    expect(frameless.pauseTimer).toBe(false);
    expect(frameless.progressRatio).toBeCloseTo(0.5, 2);
    expect(frameless.revealChrome).toBe(false);

    // Pending approval forces center, non-click-through, always-on-top, and pauses countdown
    const approvalState = deriveStageViewState({
      presentation: makeDirective({ position: "top", alwaysOnTop: false }),
      pendingApproval: {
        actionId: "act-1",
        toolName: "fs.delete_file",
        rawMechanicalParams: { path: "/tmp/a.txt" },
        summary: "Delete file",
        hardConfirm: true,
      },
      freezePreviewTimer: false,
      isStreaming: false,
      isReadingAloud: false,
      pinned: false,
      manualTopOverride: false,
      hovered: false,
      replyOpen: false,
      inputFocused: false,
      traceOpen: false,
      isErrorStage: false,
      followUpText: "",
      remainingMs: 3000,
    });
    expect(approvalState.effectivePosition).toBe("center");
    expect(approvalState.effectiveAlwaysOnTop).toBe(true);
    expect(approvalState.isClickThroughMode).toBe(false);
    expect(approvalState.pauseTimer).toBe(true);
  });

  it("pauses auto-dismiss while hovered, pinned, streaming, reading aloud, or drafting follow-up", () => {
    const base = {
      presentation: makeDirective({ style: "editorial", content: "短说明" }),
      pendingApproval: null,
      freezePreviewTimer: false,
      isStreaming: false,
      isReadingAloud: false,
      pinned: false,
      manualTopOverride: null,
      hovered: false,
      replyOpen: false,
      inputFocused: false,
      traceOpen: false,
      isErrorStage: false,
      followUpText: "",
      remainingMs: 6000,
    };

    expect(deriveStageViewState({ ...base, hovered: true }).pauseTimer).toBe(true);
    expect(deriveStageViewState({ ...base, hovered: true }).revealChrome).toBe(true);
    expect(deriveStageViewState({ ...base, isStreaming: true }).pauseTimer).toBe(true);
    expect(deriveStageViewState({ ...base, isReadingAloud: true }).pauseTimer).toBe(true);
    expect(deriveStageViewState({ ...base, followUpText: "继续问一下" }).pauseTimer).toBe(true);
    expect(deriveStageViewState({ ...base, pinned: true }).effectiveAlwaysOnTop).toBe(true);
  });
});
