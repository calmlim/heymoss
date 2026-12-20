import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "@heymoss/shared";
import {
  computeOrbCanvasMetrics,
  planTier0SideEffects,
  resolveOrbOverlayState,
  shouldGateAmbientWakeWord,
} from "./orbStateMachine";

describe("OrbWindow state machine", () => {
  it("clamps orb metrics and disables pill pull when quick dock sits on same side", () => {
    const mini = computeOrbCanvasMetrics(12, "hidden", "above");
    expect(mini.orbSizePx).toBe(28);
    expect(mini.canvasSize).toBe(64);
    expect(mini.pillPullPx).toBeGreaterThanOrEqual(10);

    const sameSide = computeOrbCanvasMetrics(76, "top", "above");
    expect(sameSide.pillPullPx).toBe(0);

    const mega = computeOrbCanvasMetrics(999, "bottom", "above");
    expect(mega.orbSizePx).toBe(180);
    expect(mega.canvasSize).toBe(368);
  });

  it("prioritizes overlay kinds cleanly (menu > hud > capsule > none) and respects quiet ambient arming", () => {
    // Quietly armed auto-listen with no transcript stays invisible (none)
    const quiet = resolveOrbOverlayState({
      orbState: "listening",
      orbSizePx: 76,
      ambientQuietArmed: true,
      liveSpeechText: "",
      systemNotice: null,
      processLine: "",
      traceExpanded: false,
      hasContextMenu: false,
      idleAsleep: false,
    });
    expect(quiet.showListeningCapsule).toBe(false);
    expect(quiet.overlayKind).toBe("none");
    expect(quiet.showStateChip).toBe(false);

    // Once user speaks, capsule reveals immediately
    const speaking = resolveOrbOverlayState({
      orbState: "listening",
      orbSizePx: 76,
      ambientQuietArmed: true,
      liveSpeechText: "打开 Chrome",
      systemNotice: null,
      processLine: "",
      traceExpanded: false,
      hasContextMenu: false,
      idleAsleep: false,
    });
    expect(speaking.showListeningCapsule).toBe(true);
    expect(speaking.overlayKind).toBe("capsule");

    // Context menu takes precedence over HUD and capsule
    const menu = resolveOrbOverlayState({
      orbState: "acting",
      orbSizePx: 76,
      ambientQuietArmed: false,
      liveSpeechText: "",
      systemNotice: {
        id: "n1",
        kind: "permission_denied",
        tone: "amber",
        message: "Need permission",
        transient: false,
      },
      processLine: "Running...",
      traceExpanded: true,
      hasContextMenu: true,
      idleAsleep: false,
    });
    expect(menu.overlayKind).toBe("menu");
  });

  it("enforces ambient wake-word gating only outside the 30s active window and non-busy states", () => {
    const cfg = createDefaultConfig();
    cfg.voiceEngine.startupMode = "auto_listen";
    cfg.voiceEngine.requireWakeWord = true;

    expect(
      shouldGateAmbientWakeWord({
        config: cfg,
        userPausedAutoListen: false,
        isTaskBusy: false,
        nowMs: 100_000,
        wakeWordActiveUntilMs: 90_000,
      }),
    ).toBe(true);

    // Within 30s follow-up window -> no wake word required
    expect(
      shouldGateAmbientWakeWord({
        config: cfg,
        userPausedAutoListen: false,
        isTaskBusy: false,
        nowMs: 100_000,
        wakeWordActiveUntilMs: 120_000,
      }),
    ).toBe(false);

    // While steering an active task -> bypass wake-word gate immediately
    expect(
      shouldGateAmbientWakeWord({
        config: cfg,
        userPausedAutoListen: false,
        isTaskBusy: true,
        nowMs: 100_000,
        wakeWordActiveUntilMs: 0,
      }),
    ).toBe(false);
  });

  it("plans Tier-0 voice command config mutations and side effects accurately", () => {
    const cfg = createDefaultConfig();

    const silent = planTier0SideEffects("tier0.output.silent", "", undefined, cfg);
    expect(silent.stopTts).toBe(true);
    expect(silent.updatedConfig?.outputMode).toBe("silent_hud");

    const voiceOn = planTier0SideEffects("tier0.output.voice_first", "", undefined, cfg);
    expect(voiceOn.oneShotSpeak).toBe(true);
    expect(voiceOn.updatedConfig?.outputMode).toBe("voice_first");

    const openApp = planTier0SideEffects("tier0.app.open", "启动本地应用 Notes", undefined, cfg);
    expect(openApp.launchAppName).toBe("Notes");

    const endSess = planTier0SideEffects("tier0.voice.end_session", "", undefined, cfg);
    expect(endSess.endVoiceSession).toBe(true);
  });
});
