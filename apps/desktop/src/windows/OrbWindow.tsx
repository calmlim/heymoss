import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getSharedOrbRegistry } from "@heymoss/orb-engine";
import {
  activateSavedModelProfile,
  classifySteeringIntent,
  classifySystemNoticeKind,
  createDefaultConfig,
  ensureSavedModelProfiles,
  isVoiceSessionEndPhrase,
  matchWakeWordCommand,
  type ChatStreamEvent,
  type HeyMossConfig,
  type OrbState,
  type StartupListeningMode,
  type SystemNoticeKind,
} from "@heymoss/shared";
import { StopSquareIcon } from "../components/Icons";
import type { LiveVoiceAudioSample } from "../components/LiveVoiceWaveform";
import { applyDocumentLocale, getMessages } from "../i18n";
import {
  getRuntimeBootstrap,
  hideDesktopWindow,
  isTauriRuntime,
  launchLocalApp,
  listenCancelVoice,
  listenChatStream,
  listenConfigUpdated,
  listenHudNotice,
  listenOrbMoved,
  listenOrbState,
  listenStartVoice,
  listenTurnChannel,
  listenVoiceHotkey,
  loadAppConfig,
  openDesktopWindow,
  openSettingsTab,
  quitDesktopApp,
  saveAppConfig,
  steerAutonomousAgent,
  submitUserTurn,
  subscribeAsync,
  syncOrbWindowLayout,
  toggleCommandBar,
  triggerEmergencyStop,
  type OrbOverlayKind,
} from "../bridge";
import {
  RealtimeMicCapture,
  StreamingSpeechPlayer,
} from "../voice/voiceEngine";
import { playMicStartCue, playMicStopCue } from "../voice/soundCues";
import { OrbContextMenu } from "./orb/OrbContextMenu";
import { OrbOverlayPanel } from "./orb/OrbOverlayPanel";
import { OrbQuickDock } from "./orb/OrbQuickDock";
import {
  STATE_LABELS,
  resolveOrbPreviewDemo,
  shouldAutoSpeakReply,
  splitThinkingAndAnswer,
  type CompactSystemNotice,
} from "./orb/orbHelpers";

export function OrbWindow(): React.ReactElement {
  const previewDemo = useMemo(
    () => (import.meta.env.DEV ? resolveOrbPreviewDemo() : null),
    [],
  );
  const registry = useMemo(() => getSharedOrbRegistry(), []);
  const micRef = useRef<RealtimeMicCapture | null>(null);
  const ttsRef = useRef<StreamingSpeechPlayer | null>(null);

  if (!micRef.current) micRef.current = new RealtimeMicCapture();
  if (!ttsRef.current) ttsRef.current = new StreamingSpeechPlayer();

  const [config, setConfig] = useState<HeyMossConfig>(() => createDefaultConfig());
  const [orbState, setOrbState] = useState<OrbState>(() =>
    import.meta.env.DEV &&
    (previewDemo === "voice_idle" || previewDemo === "voice_live")
      ? "listening"
      : "idle",
  );
  const [liveVoiceSession, setLiveVoiceSession] = useState<boolean>(
    () =>
      import.meta.env.DEV &&
      (previewDemo === "voice_idle" || previewDemo === "voice_live"),
  );
  const [liveSpeechText, setLiveSpeechText] = useState<string>(() =>
    import.meta.env.DEV && previewDemo === "voice_live"
      ? "帮我查一下今天北京的天气"
      : "",
  );
  const [systemNotice, setSystemNotice] = useState<CompactSystemNotice | null>(
    () => {
      if (!import.meta.env.DEV) return null;
      if (previewDemo === "notice_nospeech") {
        return {
          id: "demo-nospeech",
          kind: "no_speech",
          tone: "amber",
          message: "未听到有效声音",
          transient: true,
          cta: { label: "重试", action: "retry_voice" },
        };
      }
      if (previewDemo === "notice_permission") {
        return {
          id: "demo-perm",
          kind: "permission_denied",
          tone: "amber",
          message: "未获得 macOS「语音识别」权限，开启后即可边说边实时出字。",
          transient: false,
          cta: { label: "开启系统权限 →", action: "settings_security" },
        };
      }
      return null;
    },
  );
  const [processLine, setProcessLine] = useState<string>("");
  const [traceLines, setTraceLines] = useState<string[]>([]);
  const [traceExpanded, setTraceExpanded] = useState(false);
  const [dockHovered, setDockHovered] = useState(false);
  const [idleAsleep, setIdleAsleep] = useState(false);
  const [ambientQuietArmed, setAmbientQuietArmed] = useState(false);
  const [popoverPlacement, setPopoverPlacement] = useState<"above" | "below">(
    "above",
  );
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(
    null,
  );

  const msg = useMemo(() => getMessages(config.language), [config.language]);
  const msgRef = useRef(msg);
  msgRef.current = msg;

  useEffect(() => {
    applyDocumentLocale(config.language);
  }, [config.language]);

  const orbHostRef = useRef<HTMLDivElement | null>(null);
  const themeInstanceRef = useRef<ReturnType<typeof registry.create> | null>(
    null,
  );
  const pointerOffsetRef = useRef<[number, number]>([0, 0]);
  const dragOffsetRef = useRef<[number, number]>([0, 0]);
  const moveInertiaRef = useRef<[number, number]>([0, 0]);
  const lastMoveSampleRef = useRef<{ x: number; y: number; ts: number } | null>(
    null,
  );
  const suppressMoveUntilRef = useRef<number>(0);
  const dragTrackRef = useRef<{
    active: boolean;
    startedDrag: boolean;
    startX: number;
    startY: number;
  }>({ active: false, startedDrag: false, startX: 0, startY: 0 });
  const lastInteractionAtRef = useRef<number>(Date.now());

  const orbSizePx = Math.max(28, Math.min(180, config.orbSizePx || 76));
  const canvasSize = Math.round(
    Math.max(64, Math.min(368, orbSizePx * 2.05)),
  );
  const canvasSizeRef = useRef<number>(canvasSize);
  canvasSizeRef.current = canvasSize;

  const orbStateRef = useRef<OrbState>(orbState);
  orbStateRef.current = orbState;

  const idleAsleepRef = useRef<boolean>(idleAsleep);
  idleAsleepRef.current = idleAsleep;

  const ambientQuietArmedRef = useRef<boolean>(ambientQuietArmed);
  ambientQuietArmedRef.current = ambientQuietArmed;

  const configRef = useRef<HeyMossConfig>(config);
  configRef.current = config;

  const lastTurnChannelRef = useRef<"voice" | "text">("text");
  const activeTurnIdRef = useRef<string | null>(null);
  const rawAnswerStreamRef = useRef<string>("");
  const spokenAnswerLenRef = useRef<number>(0);
  const lastToolOutcomeRef = useRef<string>("");
  const isTaskBusyRef = useRef<boolean>(false);
  const steeringSessionRef = useRef<boolean>(false);
  const activeAutoStopRef = useRef<boolean>(true);
  const liveVoiceSessionRef = useRef<boolean>(liveVoiceSession);
  liveVoiceSessionRef.current = liveVoiceSession;
  const liveSpeechTextRef = useRef<string>(liveSpeechText);
  liveSpeechTextRef.current = liveSpeechText;
  const resumeListenTimerRef = useRef<number | null>(null);
  const consecutiveEmptyVoiceRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);
  const singleClickTimerRef = useRef<number | null>(null);
  const lastSpokenPromptRef = useRef<string>("");
  const oneShotSpeakThisTurnRef = useRef<boolean>(false);
  const silentAckPulseUntilRef = useRef<number>(0);
  const wakeWordActiveUntilRef = useRef<number>(0);
  const userPausedAutoListenRef = useRef<boolean>(false);
  const prevStartupModeRef = useRef<StartupListeningMode>("standby");
  const startVoiceListeningRef = useRef<
    | ((
        source?: "click" | "hotkey_hold" | "live_resume" | "auto_startup",
        opts?: { quietStart?: boolean },
      ) => Promise<void>)
    | null
  >(null);
  const liveAudioSampleRef = useRef<LiveVoiceAudioSample>({
    amplitude: previewDemo === "voice_live" ? 0.56 : 0.16,
    bands:
      previewDemo === "voice_live"
        ? [0.58, 0.46, 0.34]
        : [0.16, 0.14, 0.12],
  });

  const quickDockPlacement =
    config.companionBehavior?.quickDockPlacement ?? "hidden";
  const voiceCapsulePlacement =
    config.companionBehavior?.voiceCapsulePlacement ?? "auto";
  const hasQuickDock = quickDockPlacement !== "hidden";

  const isListeningNow = orbState === "listening";
  const showListeningCapsule =
    isListeningNow && (!ambientQuietArmed || Boolean(liveSpeechText.trim()));
  const hasActionableNotice = Boolean(systemNotice && !systemNotice.transient);
  const hasTransientNotice = Boolean(systemNotice && systemNotice.transient);

  const overlayKind: OrbOverlayKind = contextMenu
    ? "menu"
    : traceExpanded || hasActionableNotice
      ? "hud"
      : showListeningCapsule || processLine || hasTransientNotice
        ? "capsule"
        : "none";

  const hasExpandedOverlay = overlayKind !== "none";

  // Dynamically grow/shrink the native frameless orb window so dragging up is
  // never blocked by an invisible empty area hitting the OS top menu bar,
  // and live-resizes immediately whenever size, quick-dock, overlay type, or capsule placement changes.
  useEffect(() => {
    let active = true;
    suppressMoveUntilRef.current = performance.now() + 220;
    void syncOrbWindowLayout(
      hasExpandedOverlay,
      orbSizePx,
      hasQuickDock,
      voiceCapsulePlacement,
      overlayKind,
    )
      .then((placement) => {
        if (active) setPopoverPlacement(placement);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [
    hasExpandedOverlay,
    orbSizePx,
    hasQuickDock,
    voiceCapsulePlacement,
    overlayKind,
  ]);

  // Listen to native OS window move events so dragging triggers genuine spring
  // tilt, tail swoosh, and jelly squash-stretch even while OS owns the drag loop.
  useEffect(() => {
    return subscribeAsync(() =>
      listenOrbMoved(({ x, y }) => {
        const now = performance.now();
        if (now < suppressMoveUntilRef.current) {
          lastMoveSampleRef.current = { x, y, ts: now };
          return;
        }
        const prev = lastMoveSampleRef.current;
        lastMoveSampleRef.current = { x, y, ts: now };
        if (!prev) return;

        const dtSec = Math.max(0.008, Math.min(0.1, (now - prev.ts) / 1000));
        const dx = x - prev.x;
        const dy = y - prev.y;
        if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;

        // Ignore huge jumps (e.g. monitor teleport / programmatic reposition)
        if (Math.hypot(dx, dy) > 260) return;

        const vx = Math.max(-1, Math.min(1, dx / dtSec / 820));
        const vy = Math.max(-1, Math.min(1, dy / dtSec / 820));
        moveInertiaRef.current = [
          moveInertiaRef.current[0] * 0.35 + vx * 0.65,
          moveInertiaRef.current[1] * 0.35 + vy * 0.65,
        ];
      }),
    );
  }, []);

  const wakeCompanion = useCallback(() => {
    lastInteractionAtRef.current = Date.now();
    if (idleAsleepRef.current) {
      setIdleAsleep(false);
    }
  }, []);

  const clearResumeTimer = useCallback(() => {
    if (resumeListenTimerRef.current !== null) {
      window.clearTimeout(resumeListenTimerRef.current);
      resumeListenTimerRef.current = null;
    }
  }, []);

  const clearNoticeTimer = useCallback(() => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
  }, []);

  const dismissSystemNotice = useCallback(() => {
    clearNoticeTimer();
    setSystemNotice(null);
  }, [clearNoticeTimer]);

  const presentSystemNotice = useCallback(
    (
      message: string,
      opts?: {
        kind?: SystemNoticeKind;
        tone?: "amber" | "rose" | "teal" | "neutral";
        transient?: boolean;
        autoDismissMs?: number;
        cta?: CompactSystemNotice["cta"];
      },
    ) => {
      const trimmed = message.trim();
      if (!trimmed) return;
      clearNoticeTimer();
      const curMsg = msgRef.current.orb;
      const kind = opts?.kind ?? classifySystemNoticeKind(trimmed);
      const isNoSpeech = kind === "no_speech";
      const isTransient = opts?.transient ?? (isNoSpeech || kind === "info");
      const tone: CompactSystemNotice["tone"] =
        opts?.tone ??
        (kind === "permission_denied" || kind === "missing_api_key" || isNoSpeech
          ? "amber"
          : kind === "error" || kind === "service_unavailable"
            ? "rose"
            : "teal");

      let cta = opts?.cta;
      if (!cta) {
        if (kind === "permission_denied") {
          cta = { label: curMsg.fixOpenSecurity, action: "settings_security" };
        } else if (kind === "missing_api_key") {
          cta = { label: curMsg.fixOpenModels, action: "settings_models" };
        } else if (isNoSpeech) {
          cta = { label: curMsg.retryVoice, action: "retry_voice" };
        }
      }

      const displayMessage = isNoSpeech ? curMsg.noSpeechRetry : trimmed;
      const id = `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      setSystemNotice({
        id,
        kind,
        tone,
        message: displayMessage,
        transient: isTransient,
        cta,
      });

      if (isTransient) {
        const ms = opts?.autoDismissMs ?? 3200;
        noticeTimerRef.current = window.setTimeout(() => {
          setSystemNotice((prev) => (prev?.id === id ? null : prev));
        }, ms);
      }
    },
    [clearNoticeTimer],
  );

  const scheduleLiveVoiceResume = useCallback(
    (delayMs = 340, quietStart = false) => {
      clearResumeTimer();
      if (!liveVoiceSessionRef.current) return;
      const canAutoResume =
        configRef.current.micTriggerMode === "continuous" ||
        (configRef.current.voiceEngine.startupMode === "auto_listen" &&
          !userPausedAutoListenRef.current);
      if (!canAutoResume) return;
      if (orbStateRef.current === "privacy_locked") return;
      if (isTaskBusyRef.current) return;
      if (micRef.current?.isActive() || micRef.current?.isTranscribing()) return;
      if (ttsRef.current?.isSpeaking()) return;

      resumeListenTimerRef.current = window.setTimeout(() => {
        resumeListenTimerRef.current = null;
        if (!liveVoiceSessionRef.current) return;
        if (orbStateRef.current === "privacy_locked" || isTaskBusyRef.current) {
          return;
        }
        if (micRef.current?.isActive() || micRef.current?.isTranscribing()) {
          return;
        }
        if (ttsRef.current?.isSpeaking()) return;
        void startVoiceListeningRef.current?.("live_resume", { quietStart });
      }, delayMs);
    },
    [clearResumeTimer],
  );

  const endLiveVoiceSession = useCallback(
    (noticeText?: string) => {
      clearResumeTimer();
      userPausedAutoListenRef.current = true;
      liveVoiceSessionRef.current = false;
      setLiveVoiceSession(false);
      setAmbientQuietArmed(false);
      steeringSessionRef.current = false;
      setLiveSpeechText("");
      micRef.current?.cancel();
      if (orbStateRef.current === "listening") {
        setOrbState(isTaskBusyRef.current ? "acting" : "idle");
        if (!isTaskBusyRef.current) {
          setProcessLine("");
        }
      }
      if (noticeText) {
        presentSystemNotice(noticeText, {
          kind: "info",
          tone: "teal",
          transient: true,
          autoDismissMs: 2400,
        });
      }
    },
    [clearResumeTimer, presentSystemNotice],
  );

  const cancelVoiceListening = useCallback(() => {
    clearResumeTimer();
    userPausedAutoListenRef.current = true;
    liveVoiceSessionRef.current = false;
    setLiveVoiceSession(false);
    setAmbientQuietArmed(false);
    steeringSessionRef.current = false;
    setLiveSpeechText("");
    micRef.current?.cancel();
    if (orbStateRef.current === "listening") {
      setOrbState(isTaskBusyRef.current ? "acting" : "idle");
      if (!isTaskBusyRef.current) {
        setProcessLine("");
      }
    }
  }, [clearResumeTimer]);

  const startVoiceListening = useCallback(
    async (
      source: "click" | "hotkey_hold" | "live_resume" | "auto_startup" = "click",
      opts?: { quietStart?: boolean },
    ) => {
      if (source === "auto_startup" && userPausedAutoListenRef.current) {
        return;
      }
      if (source !== "auto_startup") {
        wakeCompanion();
      }
      clearResumeTimer();
      const t = msgRef.current.orb;
      if (orbStateRef.current === "privacy_locked") {
        if (source !== "auto_startup") {
          presentSystemNotice(t.privacyLockedBody, {
            kind: "info",
            tone: "amber",
            transient: true,
          });
        }
        return;
      }

      const mic = micRef.current;
      const tts = ttsRef.current;
      if (!mic || !tts) return;

      if (source === "click" || source === "hotkey_hold") {
        userPausedAutoListenRef.current = false;
        wakeWordActiveUntilRef.current = Date.now() + 30_000;
      }

      if (
        mic.isActive() &&
        ambientQuietArmedRef.current &&
        !liveSpeechTextRef.current.trim() &&
        source !== "auto_startup"
      ) {
        void hideDesktopWindow("command-bar");
        dismissSystemNotice();
        mic.resetQuietHideTimer();
        setAmbientQuietArmed(false);
        playMicStartCue(configRef.current.outputMode === "silent_hud");
        return;
      }

      // Mutually exclusive with text command bar & prior notices on explicit invocation
      if (source !== "auto_startup") {
        void hideDesktopWindow("command-bar");
        if (!opts?.quietStart) {
          dismissSystemNotice();
        }
      }

      const cfg = configRef.current;
      if (tts.isSpeaking()) {
        tts.stop();
      }

      const isAmbientAutoListen =
        cfg.voiceEngine.startupMode === "auto_listen" &&
        source !== "hotkey_hold" &&
        !userPausedAutoListenRef.current;
      const enterContinuous =
        isAmbientAutoListen ||
        (cfg.micTriggerMode === "continuous" && source !== "hotkey_hold");
      if (source !== "live_resume" && source !== "auto_startup") {
        consecutiveEmptyVoiceRef.current = 0;
      }
      if (enterContinuous) {
        liveVoiceSessionRef.current = true;
        setLiveVoiceSession(true);
      } else if (source === "hotkey_hold") {
        liveVoiceSessionRef.current = false;
        setLiveVoiceSession(false);
      }

      const autoStop =
        source === "click" ||
        source === "live_resume" ||
        source === "auto_startup" ||
        cfg.micTriggerMode !== "push_to_talk";
      activeAutoStopRef.current = autoStop;

      const startQuiet =
        source === "auto_startup" ||
        Boolean(opts?.quietStart && isAmbientAutoListen);
      setAmbientQuietArmed(startQuiet);

      const busyNow = isTaskBusyRef.current;
      steeringSessionRef.current = busyNow;

      setOrbState("listening");
      setTraceExpanded(false);
      setLiveSpeechText("");
      // Keep listening capsule clean: ambient full-bleed waveform backdrop with zero verbose placeholder text
      setProcessLine("");
      if (source !== "live_resume" && source !== "auto_startup") {
        playMicStartCue(cfg.outputMode === "silent_hud");
      }

      await mic.start(
        cfg.voiceEngine,
        {
          autoStopOnSilence: autoStop,
          gated: source !== "hotkey_hold",
          uiLanguage: cfg.language,
          idleTimeoutMs: isAmbientAutoListen
            ? 0
            : enterContinuous
              ? 25_000
              : 9_000,
          quietHideAfterMs: isAmbientAutoListen ? 4_500 : 0,
        },
        {
          onSpeechStart: () => {
            const curCfg = configRef.current;
            const awaitingWakeWord =
              curCfg.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current &&
              curCfg.voiceEngine.requireWakeWord &&
              !isTaskBusyRef.current &&
              Date.now() > wakeWordActiveUntilRef.current;
            // Stay visually invisible while guarding for a wake word so ambient chatter never flashes the pill
            if (!awaitingWakeWord) {
              setAmbientQuietArmed(false);
              wakeCompanion();
            }
          },
          onQuietHide: () => {
            if (
              configRef.current.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current
            ) {
              setAmbientQuietArmed(true);
            }
          },
          onInterimTranscript: (interim) => {
            const curCfg = configRef.current;
            const awaitingWakeWord =
              curCfg.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current &&
              curCfg.voiceEngine.requireWakeWord &&
              !isTaskBusyRef.current &&
              Date.now() > wakeWordActiveUntilRef.current;
            if (awaitingWakeWord) {
              const hit = matchWakeWordCommand(
                interim,
                curCfg.voiceEngine.wakeWords,
              );
              if (!hit.matched) {
                return;
              }
              wakeCompanion();
            }
            setAmbientQuietArmed(false);
            const rt = msgRef.current.voiceRuntime;
            if (
              interim === rt.recognizing ||
              interim === rt.transcribingCloud
            ) {
              playMicStopCue(curCfg.outputMode === "silent_hud");
            }
            setLiveSpeechText(interim);
            setProcessLine(`🎤 ${interim}`);
          },
          onFinalTranscript: (rawFinalText) => {
            consecutiveEmptyVoiceRef.current = 0;
            const curT = msgRef.current.orb;
            const curCfg = configRef.current;
            const wasSteering =
              steeringSessionRef.current || isTaskBusyRef.current;
            steeringSessionRef.current = false;
            lastTurnChannelRef.current = "voice";
            setLiveSpeechText("");

            const ambientActive =
              curCfg.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current;
            const needsWakeWordGate =
              ambientActive &&
              curCfg.voiceEngine.requireWakeWord &&
              !wasSteering &&
              Date.now() > wakeWordActiveUntilRef.current;

            let finalText = rawFinalText;
            if (needsWakeWordGate) {
              const match = matchWakeWordCommand(
                rawFinalText,
                curCfg.voiceEngine.wakeWords,
              );
              if (!match.matched) {
                // Unaddressed ambient speech: discard locally with 0 LLM tokens
                setAmbientQuietArmed(true);
                setOrbState("idle");
                setProcessLine("");
                scheduleLiveVoiceResume(220, true);
                return;
              }
              wakeWordActiveUntilRef.current = Date.now() + 30_000;
              if (!match.remainder) {
                setAmbientQuietArmed(false);
                setOrbState("idle");
                setProcessLine("");
                playMicStartCue(curCfg.outputMode === "silent_hud");
                presentSystemNotice(curT.wakeWordReady, {
                  kind: "info",
                  tone: "teal",
                  transient: true,
                  autoDismissMs: 2200,
                });
                scheduleLiveVoiceResume(160, false);
                return;
              }
              finalText = match.remainder;
            } else if (ambientActive) {
              wakeWordActiveUntilRef.current = Date.now() + 30_000;
            }

            setAmbientQuietArmed(false);

            // Local 0-Token live voice exit phrase ("先这样" / "结束对话" / "stop listening")
            if (isVoiceSessionEndPhrase(finalText)) {
              endLiveVoiceSession(curT.liveEndedBody);
              return;
            }

            const voiceTurn = {
              turnId: `voice-${Date.now()}`,
              inputChannel: "voice" as const,
              text: finalText,
              attachments: [],
              timestamp: Date.now(),
            };

            if (wasSteering) {
              const disposition = classifySteeringIntent(finalText);
              lastSpokenPromptRef.current = finalText;
              setTraceExpanded(false);
              setProcessLine(`🎤 ${finalText}`);
              setTraceLines((prev) => [
                ...prev.slice(-14),
                disposition === "abort"
                  ? `⏹ ${finalText}`
                  : `↪ 🎤 ${finalText}`,
              ]);

              void (async () => {
                try {
                  const res = await steerAutonomousAgent(disposition, voiceTurn);
                  if (res.appliedMode === "aborted_active") {
                    isTaskBusyRef.current = false;
                    setOrbState("idle");
                    setProcessLine("");
                    presentSystemNotice(curT.abortedLabel, {
                      kind: "info",
                      tone: "amber",
                      transient: true,
                      autoDismissMs: 2400,
                    });
                    if (liveVoiceSessionRef.current) {
                      scheduleLiveVoiceResume(650);
                    }
                    return;
                  }
                  if (res.appliedMode === "steered_loop") {
                    setOrbState("acting");
                    return;
                  }
                  if (disposition === "abort") {
                    isTaskBusyRef.current = false;
                    setOrbState("idle");
                    setProcessLine("");
                    return;
                  }
                  isTaskBusyRef.current = true;
                  setOrbState("thinking");
                  setProcessLine(`🎤 ${finalText}`);
                  await submitUserTurn(voiceTurn, []);
                } catch (err) {
                  isTaskBusyRef.current = false;
                  setOrbState("idle");
                  setProcessLine("");
                  presentSystemNotice(
                    err instanceof Error ? err.message : String(err),
                  );
                }
              })();
              return;
            }

            isTaskBusyRef.current = true;
            lastSpokenPromptRef.current = finalText;
            setOrbState("thinking");
            setTraceExpanded(false);
            setTraceLines([`🎤 ${finalText}`]);
            setProcessLine(`🎤 ${finalText}`);
            void submitUserTurn(voiceTurn, []).catch(() => {
              isTaskBusyRef.current = false;
              setOrbState("idle");
              setProcessLine("");
            });
          },
          onBargeIn: () => {
            tts.stop();
          },
          onIdleTimeout: () => {
            const wasLive = liveVoiceSessionRef.current;
            endLiveVoiceSession(
              wasLive ? msgRef.current.orb.liveIdleSleepBody : undefined,
            );
          },
          onNativeCapturedNoStt: (secs) => {
            const curT = msgRef.current.orb;
            steeringSessionRef.current = false;
            setLiveSpeechText("");
            setOrbState(isTaskBusyRef.current ? "acting" : "idle");
            setProcessLine("");
            presentSystemNotice(curT.nativeAudioReadyBody(secs), {
              kind: "service_unavailable",
              tone: "amber",
              transient: false,
            });
          },
          onInfo: (message) => {
            steeringSessionRef.current = false;
            setLiveSpeechText("");
            setOrbState(isTaskBusyRef.current ? "acting" : "idle");
            setProcessLine("");
            const trimmed = message.trim();
            const ambientActive =
              configRef.current.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current;
            if (!trimmed) {
              if (ambientActive) {
                setAmbientQuietArmed(true);
                scheduleLiveVoiceResume(260, true);
                return;
              }
              if (liveVoiceSessionRef.current) {
                consecutiveEmptyVoiceRef.current += 1;
                if (consecutiveEmptyVoiceRef.current >= 3) {
                  endLiveVoiceSession(msgRef.current.orb.liveIdleSleepBody);
                } else {
                  scheduleLiveVoiceResume(480);
                }
              }
              return;
            }
            const kind = classifySystemNoticeKind(trimmed);
            if (kind === "no_speech" && ambientActive) {
              setAmbientQuietArmed(true);
              scheduleLiveVoiceResume(320, true);
              return;
            }
            if (kind === "no_speech" && liveVoiceSessionRef.current) {
              consecutiveEmptyVoiceRef.current += 1;
              if (consecutiveEmptyVoiceRef.current >= 3) {
                endLiveVoiceSession(msgRef.current.orb.liveIdleSleepBody);
                return;
              }
              // In Live Chat mode, gently resume listening rather than popping a jarring alert
              presentSystemNotice(trimmed, {
                kind: "no_speech",
                tone: "amber",
                transient: true,
                autoDismissMs: 2000,
              });
              scheduleLiveVoiceResume(620);
              return;
            }
            presentSystemNotice(trimmed, { kind });
          },
          onError: (message) => {
            steeringSessionRef.current = false;
            liveVoiceSessionRef.current = false;
            setLiveVoiceSession(false);
            setAmbientQuietArmed(false);
            setLiveSpeechText("");
            setOrbState(isTaskBusyRef.current ? "acting" : "idle");
            setProcessLine("");
            presentSystemNotice(message);
          },
        },
      );
    },
    [
      clearResumeTimer,
      dismissSystemNotice,
      endLiveVoiceSession,
      presentSystemNotice,
      scheduleLiveVoiceResume,
      wakeCompanion,
    ],
  );
  startVoiceListeningRef.current = startVoiceListening;

  const tryStartAutoListen = useCallback(
    async (isAlive?: () => boolean) => {
      if (previewDemo) return;
      if (userPausedAutoListenRef.current) return;
      if (orbStateRef.current === "privacy_locked") return;
      if (isTaskBusyRef.current) return;
      if (micRef.current?.isActive() || micRef.current?.isTranscribing()) return;
      try {
        const boot = await getRuntimeBootstrap();
        if (isAlive && !isAlive()) return;
        if (!boot.permissions.microphone) return;
      } catch {
        if (!isTauriRuntime()) return;
      }
      if (userPausedAutoListenRef.current) return;
      if (configRef.current.voiceEngine.startupMode !== "auto_listen") return;
      void startVoiceListeningRef.current?.("auto_startup", {
        quietStart: true,
      });
    },
    [previewDemo],
  );

  const stopVoiceListening = useCallback(() => {
    const mic = micRef.current;
    if (mic?.isActive()) {
      mic.stop();
      if (mic.isTranscribing()) {
        setProcessLine((prev) => prev || "🎤 …");
      } else if (orbStateRef.current === "listening") {
        setLiveSpeechText("");
        setOrbState(isTaskBusyRef.current ? "acting" : "idle");
        if (!isTaskBusyRef.current) {
          setProcessLine("");
        }
      }
    }
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const mins = configRef.current.companionBehavior?.idleSleepMinutes ?? 5;
      if (mins <= 0 || orbStateRef.current !== "idle") {
        if (idleAsleepRef.current) setIdleAsleep(false);
        return;
      }
      if (Date.now() - lastInteractionAtRef.current >= mins * 60_000) {
        setIdleAsleep(true);
      }
    }, 10_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("pointerdown", dismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    let alive = true;
    ttsRef.current?.setErrorHandler((errMsg) => {
      if (!alive) return;
      setTraceLines((prev) => [
        ...prev.slice(-14),
        `⚠️ TTS: ${errMsg.slice(0, 180)}`,
      ]);
    });
    ttsRef.current?.setFinishHandler(() => {
      if (!alive) return;
      if (liveVoiceSessionRef.current && !isTaskBusyRef.current) {
        scheduleLiveVoiceResume(320);
      }
    });
    void loadAppConfig()
      .then((cfg) => {
        if (!alive) return;
        configRef.current = cfg;
        prevStartupModeRef.current = cfg.voiceEngine.startupMode;
        setConfig(cfg);
        if (
          cfg.onboardingCompleted &&
          cfg.voiceEngine.startupMode === "auto_listen"
        ) {
          void tryStartAutoListen(() => alive);
        }
      })
      .catch(() => {});

    const cleanups: Array<() => void> = [
      subscribeAsync(() =>
        listenConfigUpdated((cfg) => {
          const prevCfg = configRef.current;
          const prevMode = prevStartupModeRef.current;
          const nextMode = cfg.voiceEngine.startupMode;
          const audioPrefsChanged =
            (prevCfg.voiceEngine.echoCancellation !== false) !==
              (cfg.voiceEngine.echoCancellation !== false) ||
            Boolean(prevCfg.voiceEngine.pauseListenOnSystemAudio) !==
              Boolean(cfg.voiceEngine.pauseListenOnSystemAudio);
          configRef.current = cfg;
          prevStartupModeRef.current = nextMode;
          setConfig(cfg);
          if (prevMode !== "auto_listen" && nextMode === "auto_listen") {
            userPausedAutoListenRef.current = false;
            void tryStartAutoListen(() => alive);
          } else if (prevMode === "auto_listen" && nextMode === "standby") {
            if (
              micRef.current?.isActive() &&
              !liveSpeechTextRef.current.trim()
            ) {
              cancelVoiceListening();
            }
          } else if (
            audioPrefsChanged &&
            nextMode === "auto_listen" &&
            micRef.current?.isActive() &&
            !liveSpeechTextRef.current.trim()
          ) {
            // Hot-restart ambient capture so AEC / media-guard toggles take effect immediately
            cancelVoiceListening();
            void tryStartAutoListen(() => alive);
          }
        }),
      ),
      subscribeAsync(() =>
        listenCancelVoice(() => {
          cancelVoiceListening();
        }),
      ),
      subscribeAsync(() =>
        listenStartVoice(() => {
          void startVoiceListening("click");
        }),
      ),
      subscribeAsync(() =>
        listenTurnChannel((channel) => {
          lastTurnChannelRef.current = channel;
          if (channel === "text") {
            lastSpokenPromptRef.current = "";
            cancelVoiceListening();
          }
        }),
      ),
      subscribeAsync(() =>
        listenOrbState((st) => {
          if (st !== "idle") wakeCompanion();
          const wasPrivacyLocked = orbStateRef.current === "privacy_locked";
          if (st === "thinking" || st === "acting" || st === "waiting_approval") {
            isTaskBusyRef.current = true;
          } else if (st === "idle" || st === "privacy_locked") {
            isTaskBusyRef.current = false;
          }
          // Enforce privacy blacklist hard cutoff: never keep microphone live inside blacklisted apps
          if (st === "privacy_locked") {
            clearResumeTimer();
            liveVoiceSessionRef.current = false;
            setLiveVoiceSession(false);
            setAmbientQuietArmed(false);
            setLiveSpeechText("");
            micRef.current?.cancel();
            setOrbState("privacy_locked");
            setProcessLine("");
            return;
          }
          // Preserve active microphone listening or transcription overlay mid-steer
          const voiceBusy =
            Boolean(micRef.current?.isActive()) ||
            Boolean(micRef.current?.isTranscribing());
          if (!voiceBusy) {
            setOrbState(st);
          }
          if (st === "thinking") {
            setProcessLine((prev) => prev || msgRef.current.orb.thinkingLabel);
          } else if (st === "acting") {
            setProcessLine((prev) => prev || msgRef.current.orb.actingLabel);
          } else if (st === "idle" && !voiceBusy) {
            setProcessLine("");
            if (
              wasPrivacyLocked &&
              configRef.current.voiceEngine.startupMode === "auto_listen" &&
              !userPausedAutoListenRef.current
            ) {
              void tryStartAutoListen(() => alive);
            }
          }
        }),
      ),
      subscribeAsync(() =>
        listenHudNotice(() => {
          wakeCompanion();
          clearResumeTimer();
          userPausedAutoListenRef.current = true;
          liveVoiceSessionRef.current = false;
          setLiveVoiceSession(false);
          setAmbientQuietArmed(false);
          setLiveSpeechText("");
          ttsRef.current?.stop();
          micRef.current?.cancel();
          isTaskBusyRef.current = false;
          steeringSessionRef.current = false;
          lastSpokenPromptRef.current = "";
          setOrbState("idle");
          setProcessLine("");
          setTraceLines([]);
          setTraceExpanded(false);
        }),
      ),
      subscribeAsync(() =>
        listenVoiceHotkey((payload) => {
          const mode = configRef.current.micTriggerMode;
          if (mode === "push_to_talk") {
            if (payload.phase === "pressed") {
              void startVoiceListening("hotkey_hold");
            } else {
              stopVoiceListening();
            }
          } else if (payload.phase === "pressed") {
            if (micRef.current?.isActive()) {
              if (
                ambientQuietArmedRef.current &&
                !liveSpeechTextRef.current.trim()
              ) {
                userPausedAutoListenRef.current = false;
                wakeWordActiveUntilRef.current = Date.now() + 30_000;
                micRef.current?.resetQuietHideTimer();
                setAmbientQuietArmed(false);
                playMicStartCue(configRef.current.outputMode === "silent_hud");
                return;
              }
              if (
                mode === "continuous" &&
                liveVoiceSessionRef.current &&
                !liveSpeechTextRef.current.trim()
              ) {
                endLiveVoiceSession(msgRef.current.orb.liveEndedBody);
              } else {
                stopVoiceListening();
              }
            } else if (
              mode === "continuous" &&
              liveVoiceSessionRef.current &&
              !isTaskBusyRef.current
            ) {
              endLiveVoiceSession(msgRef.current.orb.liveEndedBody);
            } else {
              void startVoiceListening("click");
            }
          }
        }),
      ),
      subscribeAsync(() =>
        listenChatStream((evt: ChatStreamEvent) => {
          wakeCompanion();
          const cfg = configRef.current;
          const shouldSpeak =
            oneShotSpeakThisTurnRef.current ||
            shouldAutoSpeakReply(cfg, lastTurnChannelRef.current);

          if (evt.type === "tier0_hit") {
            activeTurnIdRef.current = evt.turnId;
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            lastToolOutcomeRef.current = "";
            oneShotSpeakThisTurnRef.current = false;
            setProcessLine("");
            setTraceLines([`⚡ ${evt.actionLabel} (${evt.latencyMs}ms)`]);
            setTraceExpanded(false);
            if (evt.ruleId === "tier0.output.silent") {
              ttsRef.current?.stop();
              configRef.current = { ...cfg, outputMode: "silent_hud" };
              void saveAppConfig({ ...cfg, outputMode: "silent_hud" });
            } else if (evt.ruleId === "tier0.output.voice_first") {
              // Immediately speak confirmation so the user hears voice playback is now active
              oneShotSpeakThisTurnRef.current = true;
              configRef.current = { ...cfg, outputMode: "voice_first" };
              void saveAppConfig({ ...cfg, outputMode: "voice_first" });
            } else if (evt.ruleId === "tier0.output.smart_follow") {
              configRef.current = { ...cfg, outputMode: "smart_follow" };
              void saveAppConfig({ ...cfg, outputMode: "smart_follow" });
            } else if (evt.ruleId === "tier0.verbosity.action_silent") {
              configRef.current = { ...cfg, replyVerbosity: "action_silent" };
              void saveAppConfig({ ...cfg, replyVerbosity: "action_silent" });
            } else if (evt.ruleId === "tier0.verbosity.concise") {
              configRef.current = { ...cfg, replyVerbosity: "concise" };
              void saveAppConfig({ ...cfg, replyVerbosity: "concise" });
            } else if (evt.ruleId === "tier0.verbosity.detailed") {
              configRef.current = { ...cfg, replyVerbosity: "detailed" };
              void saveAppConfig({ ...cfg, replyVerbosity: "detailed" });
            } else if (evt.ruleId === "tier0.exec.virtual") {
              void saveAppConfig({ ...cfg, executionMode: "virtual_stage" });
            } else if (evt.ruleId === "tier0.exec.host") {
              void saveAppConfig({ ...cfg, executionMode: "host_native" });
            } else if (evt.ruleId === "tier0.exec.auto") {
              void saveAppConfig({ ...cfg, executionMode: "auto" });
            } else if (evt.ruleId === "tier0.app.open") {
              const appName = (
                evt.appName ||
                evt.actionLabel.replace(/^(?:open_app:|启动本地应用\s*)/, "")
              ).trim();
              if (appName) void launchLocalApp(appName);
            } else if (evt.ruleId === "tier0.voice.end_session") {
              endLiveVoiceSession();
            }
          } else if (evt.type === "stage_stream_reset") {
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            ttsRef.current?.stop();
          } else if (evt.type === "approval_required") {
            setOrbState("waiting_approval");
          } else if (evt.type === "stage_narration") {
            // Keep voice capsule clean (only user's recognized speech); store narration in trace.
            if (
              evt.text.includes("正在整理结果") ||
              evt.text.includes("Synthesizing")
            ) {
              setOrbState("thinking");
            }
            const keepVoiceTranscriptOnly =
              lastTurnChannelRef.current === "voice" &&
              Boolean(lastSpokenPromptRef.current);
            if (!keepVoiceTranscriptOnly) {
              setProcessLine(evt.text);
            }
            setTraceLines((prev) => [...prev.slice(-14), `⋯ ${evt.text}`]);
          } else if (evt.type === "stage_present") {
            setProcessLine("");
          } else if (evt.type === "tool_call") {
            setOrbState("acting");
            // Reset any stray draft text/speech if a tool step begins so only
            // the final concise summary is spoken via TTS.
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            ttsRef.current?.stop();
            const paramPreview = Object.entries(evt.rawMechanicalParams)
              .slice(0, 2)
              .map(([k, v]) => `${k}=${v}`)
              .join(" ");
            const entry = `⚡ ${evt.toolName}${paramPreview ? ` (${paramPreview})` : ""}`;
            // Keep voice capsule showing only recognized user speech; show tool activity only for text turns
            const keepVoiceTranscriptOnly =
              lastTurnChannelRef.current === "voice" &&
              Boolean(lastSpokenPromptRef.current);
            if (!keepVoiceTranscriptOnly) {
              setProcessLine(entry);
            }
            setTraceLines((prev) => [...prev.slice(-14), entry]);
            if (evt.toolName.startsWith("browser.")) {
              void openDesktopWindow("pip-stage");
            }
          } else if (evt.type === "steered") {
            const curT = msgRef.current.orb;
            if (evt.disposition === "abort") {
              setProcessLine(curT.abortedLabel);
              setTraceLines((prev) => [
                ...prev.slice(-14),
                `⏹ ${evt.instruction}`,
              ]);
            } else {
              setProcessLine(curT.steeredLabel(evt.instruction.slice(0, 48)));
              setTraceLines((prev) => [
                ...prev.slice(-14),
                `↪ ${evt.instruction}`,
              ]);
            }
          } else if (evt.type === "tool_result") {
            const prefix = evt.ok ? "✓" : "✕";
            const oneLine = evt.summary.replace(/\s+/g, " ").trim().slice(0, 96);
            lastToolOutcomeRef.current = `${prefix} ${evt.toolName}: ${evt.summary.slice(0, 220)}`;
            const keepVoiceTranscriptOnly =
              lastTurnChannelRef.current === "voice" &&
              Boolean(lastSpokenPromptRef.current);
            if (!keepVoiceTranscriptOnly) {
              setProcessLine(`${prefix} ${evt.toolName} · ${oneLine}`);
            }
            setTraceLines((prev) => [
              ...prev.slice(-14),
              `${prefix} ${evt.toolName}: ${evt.summary.slice(0, 200)}`,
            ]);
          } else if (evt.type === "route") {
            activeTurnIdRef.current = evt.turnId;
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            lastToolOutcomeRef.current = "";
            oneShotSpeakThisTurnRef.current = Boolean(evt.forceSpeak);
            ttsRef.current?.stop();
            setTraceExpanded(false);
            const spoken =
              lastTurnChannelRef.current === "voice"
                ? lastSpokenPromptRef.current
                : "";
            if (spoken) {
              setTraceLines([
                `🎤 ${spoken}`,
                `→ ${evt.modelUsed} (${evt.target})`,
              ]);
              setProcessLine(`🎤 ${spoken}`);
            } else {
              setTraceLines([`→ ${evt.modelUsed} (${evt.target})`]);
              setProcessLine(msgRef.current.orb.thinkingLabel);
            }
            if (evt.target === "virtual_browser") {
              void openDesktopWindow("pip-stage");
            }
          } else if (evt.type === "delta") {
            if (
              activeTurnIdRef.current &&
              evt.turnId &&
              evt.turnId !== activeTurnIdRef.current
            ) {
              activeTurnIdRef.current = evt.turnId;
              rawAnswerStreamRef.current = evt.text;
              spokenAnswerLenRef.current = 0;
              lastToolOutcomeRef.current = "";
            } else {
              if (!activeTurnIdRef.current && evt.turnId) {
                activeTurnIdRef.current = evt.turnId;
              }
              rawAnswerStreamRef.current += evt.text;
            }

            const { thinking, answer } = splitThinkingAndAnswer(
              rawAnswerStreamRef.current,
            );
            if (thinking) {
              // Keep internal LLM reasoning exclusively inside the expandable trace drawer,
              // never leaking into the voice/status capsule.
              setTraceLines((prev) => {
                const withoutOldThink = prev.filter((l) => !l.startsWith("💭 "));
                return [...withoutOldThink.slice(-12), `💭 ${thinking.slice(0, 600)}`];
              });
            }

            if (answer.length > 0) {
              setProcessLine("");
              if (shouldSpeak && answer.length > spokenAnswerLenRef.current) {
                const freshSpeech = answer.slice(spokenAnswerLenRef.current);
                spokenAnswerLenRef.current = answer.length;
                ttsRef.current?.pushDelta(freshSpeech, cfg.voiceEngine);
              }
            }
          } else if (evt.type === "done") {
            isTaskBusyRef.current = false;
            setProcessLine("");
            const wasOneShot = oneShotSpeakThisTurnRef.current;
            oneShotSpeakThisTurnRef.current = false;
            if (evt.silentAck) {
              // Action-Silent completion: skip popup & TTS, give a subtle companion shimmer
              silentAckPulseUntilRef.current = performance.now() + 650;
              playMicStopCue(cfg.outputMode === "silent_hud");
              setOrbState("idle");
              if (liveVoiceSessionRef.current && !ttsRef.current?.isSpeaking()) {
                scheduleLiveVoiceResume(420);
              }
              return;
            }
            const speakDone =
              wasOneShot ||
              shouldAutoSpeakReply(cfg, lastTurnChannelRef.current);
            const finalClean = splitThinkingAndAnswer(
              rawAnswerStreamRef.current,
            ).answer;
            if (!finalClean && lastToolOutcomeRef.current && speakDone) {
              ttsRef.current?.pushDelta(
                lastToolOutcomeRef.current,
                cfg.voiceEngine,
              );
            }
            if (speakDone) {
              ttsRef.current?.flush(cfg.voiceEngine);
            }
            // In Live Voice Session, seamlessly reopen listening after reply settles
            if (liveVoiceSessionRef.current && !ttsRef.current?.isSpeaking()) {
              scheduleLiveVoiceResume(420);
            }
          } else if (evt.type === "error") {
            isTaskBusyRef.current = false;
            oneShotSpeakThisTurnRef.current = false;
            setOrbState("idle");
            setProcessLine("");
          }
        }),
      ),
    ];

    return () => {
      alive = false;
      clearResumeTimer();
      clearNoticeTimer();
      if (singleClickTimerRef.current !== null) {
        window.clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
      ttsRef.current?.setErrorHandler(null);
      ttsRef.current?.setFinishHandler(null);
      micRef.current?.cancel();
      ttsRef.current?.stop();
      for (const cleanup of cleanups) cleanup();
    };
  }, [
    cancelVoiceListening,
    clearNoticeTimer,
    clearResumeTimer,
    endLiveVoiceSession,
    presentSystemNotice,
    scheduleLiveVoiceResume,
    startVoiceListening,
    stopVoiceListening,
    tryStartAutoListen,
    wakeCompanion,
  ]);

  useEffect(() => {
    const host = orbHostRef.current;
    if (!host) return;

    const theme = registry.create(config.orbThemeId);
    themeInstanceRef.current = theme;
    theme.mount(host, {
      eyeTracking: config.companionBehavior?.eyeTracking ?? true,
      audioResonance: config.companionBehavior?.audioResonance ?? true,
    });
    const dpr = window.devicePixelRatio || 1;
    theme.resize(canvasSize, canvasSize, dpr);

    let rafId = 0;
    let lastRenderTs = 0;
    const render = (ts: number) => {
      const dt =
        lastRenderTs === 0
          ? 0.016
          : Math.max(0.004, Math.min(0.05, (ts - lastRenderTs) / 1000));
      lastRenderTs = ts;

      // Exponentially decay native window move inertia back to rest so the
      // engine's under-damped spring naturally wobbles & settles on stop.
      const decay = Math.exp(-dt * 8.5);
      moveInertiaRef.current = [
        Math.abs(moveInertiaRef.current[0]) < 0.004
          ? 0
          : moveInertiaRef.current[0] * decay,
        Math.abs(moveInertiaRef.current[1]) < 0.004
          ? 0
          : moveInertiaRef.current[1] * decay,
      ];

      const combinedDrag: [number, number] = [
        Math.max(
          -1,
          Math.min(1, dragOffsetRef.current[0] + moveInertiaRef.current[0]),
        ),
        Math.max(
          -1,
          Math.min(1, dragOffsetRef.current[1] + moveInertiaRef.current[1]),
        ),
      ];

      const state = orbStateRef.current;
      const cfg = configRef.current;
      const mic = micRef.current;
      const tts = ttsRef.current;

      let amp = 0.06;
      let bands: [number, number, number] = [0.06, 0.04, 0.03];

      if (mic?.isActive()) {
        const sample = mic.sampleFrame(
          ts,
          cfg.voiceEngine,
          Boolean(tts?.isSpeaking()),
          { autoStopOnSilence: activeAutoStopRef.current },
          { onBargeIn: () => tts?.stop() },
        );
        if (ambientQuietArmedRef.current) {
          amp = Math.max(0.06, Math.min(0.16, sample.amplitude * 0.45));
          bands = [amp, amp * 0.72, amp * 0.5];
        } else {
          amp = Math.max(0.14, sample.amplitude);
          bands = sample.bands;
        }
        liveAudioSampleRef.current.amplitude = Math.max(
          0.12,
          Math.min(1, sample.amplitude * 1.45),
        );
        liveAudioSampleRef.current.bands[0] = Math.max(
          0.1,
          Math.min(1, sample.bands[0] * 1.45),
        );
        liveAudioSampleRef.current.bands[1] = Math.max(
          0.1,
          Math.min(1, sample.bands[1] * 1.6),
        );
        liveAudioSampleRef.current.bands[2] = Math.max(
          0.1,
          Math.min(1, sample.bands[2] * 1.45),
        );
      } else if (previewDemo === "voice_idle" || previewDemo === "voice_live") {
        const base = previewDemo === "voice_live" ? 0.42 : 0.22;
        const swing = previewDemo === "voice_live" ? 0.34 : 0.14;
        amp = base + swing * Math.abs(Math.sin(ts * 0.0042));
        bands = [
          Math.min(1, amp * 1.15),
          Math.min(1, amp * 0.92 + 0.08 * Math.abs(Math.cos(ts * 0.0065))),
          Math.min(1, amp * 0.72 + 0.1 * Math.abs(Math.sin(ts * 0.009))),
        ];
        liveAudioSampleRef.current.amplitude = amp;
        liveAudioSampleRef.current.bands[0] = bands[0];
        liveAudioSampleRef.current.bands[1] = bands[1];
        liveAudioSampleRef.current.bands[2] = bands[2];
      } else if (tts?.isSpeaking()) {
        amp = 0.34 + 0.24 * Math.abs(Math.sin(ts * 0.011));
        bands = [amp, amp * 0.85, amp * 0.6];
      } else if (state === "thinking" || state === "acting") {
        amp = 0.2 + 0.1 * Math.abs(Math.sin(ts * 0.005));
        bands = [amp, amp * 0.72, amp * 0.52];
      } else if (ts < silentAckPulseUntilRef.current) {
        const remain = Math.max(0, (silentAckPulseUntilRef.current - ts) / 650);
        amp = 0.12 + 0.26 * Math.sin(remain * Math.PI);
        bands = [amp * 0.7, amp, amp * 0.85];
      }

      // Self-heal if host container ever loses its mounted canvas
      if (host.childElementCount === 0) {
        const curSize = canvasSizeRef.current;
        theme.mount(host, {
          eyeTracking: cfg.companionBehavior?.eyeTracking ?? true,
          audioResonance: cfg.companionBehavior?.audioResonance ?? true,
        });
        theme.resize(curSize, curSize, window.devicePixelRatio || 1);
      }

      const visualState: OrbState =
        state === "listening" && ambientQuietArmedRef.current ? "idle" : state;

      theme.update({
        timestamp: ts,
        state: visualState,
        audioAmplitude: amp,
        bands,
        progress: state === "acting" ? (ts * 0.00028) % 1 : undefined,
        pointerOffset: pointerOffsetRef.current,
        dragOffset: combinedDrag,
        idleAsleep: idleAsleepRef.current,
        eyeTrackingEnabled: cfg.companionBehavior?.eyeTracking ?? true,
        audioResonanceEnabled: cfg.companionBehavior?.audioResonance ?? true,
        colorScheme: "dark",
      });
      rafId = requestAnimationFrame(render);
    };
    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      theme.unmount();
      themeInstanceRef.current = null;
    };
  }, [config.orbThemeId, registry]);

  // Smoothly resize the active canvas buffer whenever Floating Size changes
  useEffect(() => {
    const theme = themeInstanceRef.current;
    if (!theme) return;
    const dpr = window.devicePixelRatio || 1;
    theme.resize(canvasSize, canvasSize, dpr);
  }, [canvasSize]);

  const toggleVoiceClick = () => {
    if (micRef.current?.isActive()) {
      if (ambientQuietArmedRef.current && !liveSpeechTextRef.current.trim()) {
        // Already armed silently in background: promote immediately to visible hands-free turn
        userPausedAutoListenRef.current = false;
        wakeWordActiveUntilRef.current = Date.now() + 30_000;
        micRef.current?.resetQuietHideTimer();
        setAmbientQuietArmed(false);
        playMicStartCue(configRef.current.outputMode === "silent_hud");
        return;
      }
      if (liveVoiceSessionRef.current && !liveSpeechTextRef.current.trim()) {
        endLiveVoiceSession(msgRef.current.orb.liveEndedBody);
      } else {
        stopVoiceListening();
      }
    } else if (liveVoiceSessionRef.current && !isTaskBusyRef.current) {
      endLiveVoiceSession(msgRef.current.orb.liveEndedBody);
    } else {
      // Also allows immediate live voice steering/interruption while the agent is busy
      void startVoiceListening("click");
    }
  };

  const openTextCommandBar = () => {
    cancelVoiceListening();
    lastTurnChannelRef.current = "text";
    void toggleCommandBar();
  };

  const toggleAutoListenPref = async () => {
    const nextMode: StartupListeningMode =
      config.voiceEngine.startupMode === "auto_listen"
        ? "standby"
        : "auto_listen";
    const updated = await saveAppConfig({
      ...config,
      micTriggerMode:
        nextMode === "auto_listen" ? "continuous" : config.micTriggerMode,
      voiceEngine: {
        ...config.voiceEngine,
        startupMode: nextMode,
      },
    });
    configRef.current = updated;
    prevStartupModeRef.current = nextMode;
    setConfig(updated);
    if (nextMode === "auto_listen") {
      userPausedAutoListenRef.current = false;
      presentSystemNotice(msg.orb.autoListenOnBody, {
        kind: "info",
        tone: "teal",
        transient: true,
        autoDismissMs: 2600,
      });
      void tryStartAutoListen();
    } else {
      cancelVoiceListening();
      presentSystemNotice(msg.orb.autoListenOffBody, {
        kind: "info",
        tone: "neutral",
        transient: true,
        autoDismissMs: 2200,
      });
    }
  };

  const toggleSilentMode = async () => {
    const nextOutput =
      config.outputMode === "silent_hud" ? "voice_first" : "silent_hud";
    if (nextOutput === "silent_hud") {
      ttsRef.current?.stop();
    }
    const updated = await saveAppConfig({ ...config, outputMode: nextOutput });
    configRef.current = updated;
    setConfig(updated);
    presentSystemNotice(
      nextOutput === "silent_hud"
        ? msg.orb.silentEnabledBody
        : msg.orb.smartFollowBody,
      { kind: "info", tone: "teal", transient: true, autoDismissMs: 2400 },
    );
  };

  const handleSwitchModel = async (profileId: string, profileName: string) => {
    const baseRouting = ensureSavedModelProfiles(
      configRef.current.modelRouting,
      msg.models.customName,
    );
    const nextRouting = activateSavedModelProfile(baseRouting, profileId);
    const updated = await saveAppConfig({
      ...configRef.current,
      modelRouting: nextRouting,
    });
    configRef.current = updated;
    setConfig(updated);
    presentSystemNotice(msg.orb.modelSwitchedBody(profileName), {
      kind: "info",
      tone: "teal",
      transient: true,
      autoDismissMs: 2200,
    });
  };

  const toggleScreenVisionShield = async () => {
    const nextPaused = !Boolean(configRef.current.screenVisionPaused);
    const updated = await saveAppConfig({
      ...configRef.current,
      screenVisionPaused: nextPaused,
    });
    configRef.current = updated;
    setConfig(updated);
    presentSystemNotice(
      nextPaused
        ? msg.orb.visionShieldOnBody
        : msg.orb.visionShieldOffBody,
      {
        kind: "info",
        tone: nextPaused ? "amber" : "teal",
        transient: true,
        autoDismissMs: 2600,
      },
    );
  };

  const togglePrivacyLock = () => {
    wakeCompanion();
    if (orbState === "privacy_locked") {
      setOrbState("idle");
      presentSystemNotice(msg.orb.privacyOffBody, {
        kind: "info",
        tone: "teal",
        transient: true,
        autoDismissMs: 2400,
      });
      if (
        configRef.current.voiceEngine.startupMode === "auto_listen" &&
        !userPausedAutoListenRef.current
      ) {
        void tryStartAutoListen();
      }
    } else {
      clearResumeTimer();
      liveVoiceSessionRef.current = false;
      setLiveVoiceSession(false);
      setAmbientQuietArmed(false);
      ttsRef.current?.stop();
      micRef.current?.cancel();
      setOrbState("privacy_locked");
      presentSystemNotice(msg.orb.privacyOnBody, {
        kind: "info",
        tone: "amber",
        transient: true,
        autoDismissMs: 2600,
      });
    }
  };

  const handleNoticeCta = useCallback(
    (action: NonNullable<CompactSystemNotice["cta"]>["action"]) => {
      dismissSystemNotice();
      if (action === "settings_security") {
        void openSettingsTab("security");
      } else if (action === "settings_models") {
        void openSettingsTab("models");
      } else if (action === "retry_voice") {
        void startVoiceListening("click");
      }
    },
    [dismissSystemNotice, startVoiceListening],
  );

  const handleCompanionPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    wakeCompanion();
    setContextMenu(null);
    dragTrackRef.current = {
      active: true,
      startedDrag: false,
      startX: e.clientX,
      startY: e.clientY,
    };
  };

  const handleCompanionPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    pointerOffsetRef.current = [nx, -ny];

    const drag = dragTrackRef.current;
    if (!drag.active) return;

    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const dist = Math.hypot(dx, dy);

    dragOffsetRef.current = [
      Math.max(-1, Math.min(1, dx / 48)),
      Math.max(-1, Math.min(1, dy / 48)),
    ];

    if (dist > 6 && !drag.startedDrag) {
      drag.startedDrag = true;
      if (isTauriRuntime()) {
        void getCurrentWindow()
          .startDragging()
          .finally(() => {
            dragTrackRef.current.active = false;
            dragOffsetRef.current = [0, 0];
          });
      }
    }
  };

  const handleCompanionPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const wasDrag = dragTrackRef.current.startedDrag;
    dragTrackRef.current.active = false;
    dragTrackRef.current.startedDrag = false;
    dragOffsetRef.current = [0, 0];

    if (!wasDrag) {
      // Debounce 220ms so a double-click never accidentally triggers single-click voice/text
      if (singleClickTimerRef.current !== null) {
        window.clearTimeout(singleClickTimerRef.current);
        singleClickTimerRef.current = null;
      }
      singleClickTimerRef.current = window.setTimeout(() => {
        singleClickTimerRef.current = null;
        if (micRef.current?.isActive()) {
          if (
            ambientQuietArmedRef.current &&
            !liveSpeechTextRef.current.trim()
          ) {
            if (configRef.current.orbClickAction === "voice") {
              userPausedAutoListenRef.current = false;
              wakeWordActiveUntilRef.current = Date.now() + 30_000;
              micRef.current?.resetQuietHideTimer();
              setAmbientQuietArmed(false);
              playMicStartCue(configRef.current.outputMode === "silent_hud");
            } else {
              openTextCommandBar();
            }
            return;
          }
          if (liveVoiceSessionRef.current && !liveSpeechTextRef.current.trim()) {
            endLiveVoiceSession(msgRef.current.orb.liveEndedBody);
          } else {
            stopVoiceListening();
          }
          return;
        }
        if (configRef.current.orbClickAction === "voice") {
          void startVoiceListening("click");
        } else {
          openTextCommandBar();
        }
      }, 220);
    }
  };

  const handleCompanionDoubleClick = () => {
    if (singleClickTimerRef.current !== null) {
      window.clearTimeout(singleClickTimerRef.current);
      singleClickTimerRef.current = null;
    }
    if (configRef.current.orbClickAction === "voice") {
      openTextCommandBar();
    } else {
      toggleVoiceClick();
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    wakeCompanion();
    // Ensure window expands so the full context menu renders cleanly inside bounds
    setContextMenu({ x: 76, y: 12 });
  };

  const isListening = orbState === "listening";
  const displayLiveSpeech = liveSpeechText.trim();
  const showListeningUi =
    isListening && (!ambientQuietArmed || Boolean(displayLiveSpeech));
  const showingVoiceOrTickerPill =
    !systemNotice &&
    !traceExpanded &&
    (showListeningUi || Boolean(processLine));
  const showStateChip =
    orbSizePx >= 50 &&
    !showingVoiceOrTickerPill &&
    !systemNotice &&
    !ambientQuietArmed &&
    (orbState !== "idle" || idleAsleep);


  const isActiveWork =
    orbState === "thinking" ||
    orbState === "acting" ||
    orbState === "waiting_approval";

  const handleEmergencyStopClick = () => {
    ttsRef.current?.stop();
    micRef.current?.cancel();
    void triggerEmergencyStop();
  };

  const handleQuitAppClick = () => {
    ttsRef.current?.stop();
    micRef.current?.cancel();
    void quitDesktopApp();
  };

  const quickDockBar =
    quickDockPlacement === "top" || quickDockPlacement === "bottom" ? (
      <OrbQuickDock
        placement={quickDockPlacement}
        isListening={showListeningUi}
        msg={msg}
        onToggleVoice={toggleVoiceClick}
        onOpenCommandBar={openTextCommandBar}
        onEmergencyStop={handleEmergencyStopClick}
      />
    ) : null;

  const companionStage = (
    <div
      className={[
        "companion-stage-zone",
        dockHovered && isActiveWork ? "stop-visible" : "",
        hasQuickDock && (dockHovered || showListeningUi) ? "dock-visible" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      onMouseEnter={() => {
        wakeCompanion();
        setDockHovered(true);
      }}
      onMouseLeave={() => {
        setDockHovered(false);
        pointerOffsetRef.current = [0, 0];
        dragOffsetRef.current = [0, 0];
      }}
    >
      {quickDockPlacement === "top" && quickDockBar}

      <div
        className="companion-canvas-shell"
        style={{ width: canvasSize, height: canvasSize }}
        onPointerDown={handleCompanionPointerDown}
        onPointerMove={handleCompanionPointerMove}
        onPointerUp={handleCompanionPointerUp}
        onDoubleClick={handleCompanionDoubleClick}
        onContextMenu={handleContextMenu}
        title={
          config.orbClickAction === "voice"
            ? msg.orb.tooltipVoicePrimary
            : msg.orb.tooltip
        }
      >
        {showStateChip && (
          <span
            className={`companion-state-chip ${orbState} force-visible`}
          >
            {idleAsleep && orbState === "idle" ? "SLEEPING" : STATE_LABELS[orbState]}
          </span>
        )}
        <div className="companion-canvas-host" ref={orbHostRef} />
      </div>

      {quickDockPlacement === "bottom" && quickDockBar}

      {!hasQuickDock && isActiveWork && (
        <button
          type="button"
          className="orb-hover-stop-btn"
          onClick={() => {
            ttsRef.current?.stop();
            micRef.current?.cancel();
            void triggerEmergencyStop();
          }}
          title={msg.orb.dockStop}
          aria-label={msg.orb.dockStop}
        >
          <StopSquareIcon size={11} />
        </button>
      )}
    </div>
  );


  const windowClass = hasExpandedOverlay
    ? `orb-window expanded-${popoverPlacement}`
    : "orb-window";
  const sameSideQuickDock =
    (popoverPlacement === "above" && quickDockPlacement === "top") ||
    (popoverPlacement === "below" && quickDockPlacement === "bottom");
  const pillPullPx = sameSideQuickDock
    ? 0
    : Math.round(
        Math.max(
          10,
          (canvasSize - orbSizePx) * (popoverPlacement === "above" ? 0.42 : 0.34),
        ),
      );
  const idlePillWidthPx = Math.round(Math.max(60, Math.min(84, orbSizePx * 0.96)));
  const orbWindowStyle = {
    "--orb-pill-pull": `${pillPullPx}px`,
    "--orb-idle-pill-w": `${idlePillWidthPx}px`,
  } as React.CSSProperties;

  return (
    <div className={windowClass} style={orbWindowStyle}>
      {companionStage}
      {contextMenu ? (
        <OrbContextMenu
          config={config}
          orbState={orbState}
          msg={msg}
          onClose={() => setContextMenu(null)}
          onToggleAutoListen={() => void toggleAutoListenPref()}
          onToggleSilentMode={() => void toggleSilentMode()}
          onToggleVisionShield={() => void toggleScreenVisionShield()}
          onTogglePrivacyLock={togglePrivacyLock}
          onSwitchModel={(id, name) => void handleSwitchModel(id, name)}
          onOpenCommandBar={openTextCommandBar}
          onEmergencyStop={handleEmergencyStopClick}
          onQuit={handleQuitAppClick}
        />
      ) : (
        <OrbOverlayPanel
          msg={msg}
          systemNotice={systemNotice}
          dismissSystemNotice={dismissSystemNotice}
          handleNoticeCta={handleNoticeCta}
          showingVoiceOrTickerPill={showingVoiceOrTickerPill}
          isListening={showListeningUi}
          displayLiveSpeech={displayLiveSpeech}
          liveVoiceSession={liveVoiceSession}
          liveAudioSampleRef={liveAudioSampleRef}
          processLine={processLine}
          traceLines={traceLines}
          traceExpanded={traceExpanded}
          setTraceExpanded={setTraceExpanded}
          stopVoiceListening={stopVoiceListening}
          cancelVoiceListening={cancelVoiceListening}
        />
      )}
    </div>
  );
}
