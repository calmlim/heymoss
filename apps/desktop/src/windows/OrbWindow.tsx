import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { createDefaultOrbRegistry } from "@heymoss/orb-engine";
import {
  classifySteeringIntent,
  classifySystemNoticeKind,
  createDefaultConfig,
  isVoiceSessionEndPhrase,
  type ChatStreamEvent,
  type HeyMossConfig,
  type OrbState,
  type SystemNoticeKind,
} from "@heymoss/shared";
import {
  CheckIcon,
  CloseIcon,
  CommandIcon,
  CopyIcon,
  LockIcon,
  MicIcon,
  MoonSleepIcon,
  PinIcon,
  PipIcon,
  SettingsIcon,
  StopSquareIcon,
  VolumeOffIcon,
} from "../components/Icons";
import {
  LiveVoiceWaveform,
  type LiveVoiceAudioSample,
} from "../components/LiveVoiceWaveform";
import { getMessages, resolveLocale } from "../i18n";
import {
  emitAmbientVoiceSubtitle,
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
  resolveToolApproval,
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

const STATE_LABELS: Record<OrbState, string> = {
  idle: "IDLE",
  listening: "LISTENING",
  thinking: "THINKING",
  acting: "ACTING",
  waiting_approval: "APPROVAL",
  privacy_locked: "PRIVACY LOCKED",
};

const QUICK_SKIN_IDS = [
  "mist-wisp",
  "obsidian-sprite",
  "celadon-spirit",
  "minimal-halo",
] as const;

function splitThinkingAndAnswer(raw: string): {
  thinking: string;
  answer: string;
  inThink: boolean;
} {
  let thinking = "";
  let answer = "";
  let inThink = false;
  let cursor = 0;

  while (cursor < raw.length) {
    const slice = raw.slice(cursor);
    if (!inThink) {
      const openMatch = slice.match(/<think(?:ing)?>/i);
      if (!openMatch || openMatch.index === undefined) {
        answer += slice;
        break;
      }
      answer += slice.slice(0, openMatch.index);
      cursor += openMatch.index + openMatch[0].length;
      inThink = true;
    } else {
      const closeMatch = slice.match(/<\/think(?:ing)?>/i);
      if (!closeMatch || closeMatch.index === undefined) {
        thinking += slice;
        break;
      }
      thinking += slice.slice(0, closeMatch.index);
      cursor += closeMatch.index + closeMatch[0].length;
      inThink = false;
    }
  }

  return {
    thinking: thinking.trim(),
    answer: answer.replace(/^\s+/, ""),
    inThink,
  };
}

function shouldAutoSpeakReply(
  cfg: HeyMossConfig,
  lastChannel: "voice" | "text",
): boolean {
  if (cfg.outputMode === "silent_hud") return false;
  if (cfg.outputMode === "voice_first") return true;
  if (cfg.hudDisplayMode === "ambient_canvas") {
    return Boolean(cfg.ambientSpeakByDefault);
  }
  if (cfg.voiceEngine.ttsMode === "openai_compatible") return true;
  return cfg.outputMode === "smart_follow" && lastChannel === "voice";
}

interface CompactSystemNotice {
  id: string;
  kind: SystemNoticeKind;
  tone: "amber" | "rose" | "teal" | "neutral";
  message: string;
  transient: boolean;
  cta?: {
    label: string;
    action: "settings_security" | "settings_models" | "retry_voice";
  };
}

function resolveOrbPreviewDemo(): string | null {
  if (isTauriRuntime() || typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("demo");
}

export function OrbWindow(): React.ReactElement {
  const previewDemo = useMemo(() => resolveOrbPreviewDemo(), []);
  const registry = useMemo(() => createDefaultOrbRegistry(), []);
  const themes = useMemo(() => registry.list(), [registry]);
  const micRef = useRef<RealtimeMicCapture | null>(null);
  const ttsRef = useRef<StreamingSpeechPlayer | null>(null);

  if (!micRef.current) micRef.current = new RealtimeMicCapture();
  if (!ttsRef.current) ttsRef.current = new StreamingSpeechPlayer();

  const [config, setConfig] = useState<HeyMossConfig>(() => createDefaultConfig());
  const [orbState, setOrbState] = useState<OrbState>(() =>
    previewDemo === "voice_idle" || previewDemo === "voice_live"
      ? "listening"
      : "idle",
  );
  const [liveVoiceSession, setLiveVoiceSession] = useState<boolean>(
    () => previewDemo === "voice_idle" || previewDemo === "voice_live",
  );
  const [liveSpeechText, setLiveSpeechText] = useState<string>(() =>
    previewDemo === "voice_live" ? "帮我查一下今天北京的天气" : "",
  );
  const [systemNotice, setSystemNotice] = useState<CompactSystemNotice | null>(
    () => {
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
  const [hudText, setHudText] = useState<string>("");
  const [hudMeta, setHudMeta] = useState<string>("");
  const [hudPinned, setHudPinned] = useState(false);
  const [showHud, setShowHud] = useState(false);
  const [processLine, setProcessLine] = useState<string>("");
  const [traceLines, setTraceLines] = useState<string[]>([]);
  const [traceExpanded, setTraceExpanded] = useState(false);
  const [inlineReply, setInlineReply] = useState("");
  const [dockHovered, setDockHovered] = useState(false);
  const [idleAsleep, setIdleAsleep] = useState(false);
  const [popoverPlacement, setPopoverPlacement] = useState<"above" | "below">(
    "above",
  );
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [pendingApproval, setPendingApproval] = useState<{
    actionId: string;
    toolName: string;
    rawMechanicalParams: Record<string, string>;
    summary: string;
  } | null>(null);

  const locale = resolveLocale(config.language);
  const msg = useMemo(() => getMessages(config.language), [config.language]);
  const msgRef = useRef(msg);
  msgRef.current = msg;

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
  const startVoiceListeningRef = useRef<
    ((source?: "click" | "hotkey_hold" | "live_resume") => Promise<void>) | null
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
  const hasActionableNotice = Boolean(systemNotice && !systemNotice.transient);
  const hasTransientNotice = Boolean(systemNotice && systemNotice.transient);

  const overlayKind: OrbOverlayKind = contextMenu
    ? "menu"
    : pendingApproval || showHud || traceExpanded || hasActionableNotice
      ? "hud"
      : isListeningNow || processLine || hasTransientNotice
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
      setShowHud(false);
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
    (delayMs = 340) => {
      clearResumeTimer();
      if (!liveVoiceSessionRef.current) return;
      if (configRef.current.micTriggerMode !== "continuous") return;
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
        void startVoiceListeningRef.current?.("live_resume");
      }, delayMs);
    },
    [clearResumeTimer],
  );

  const endLiveVoiceSession = useCallback(
    (noticeText?: string) => {
      clearResumeTimer();
      liveVoiceSessionRef.current = false;
      setLiveVoiceSession(false);
      steeringSessionRef.current = false;
      setLiveSpeechText("");
      micRef.current?.cancel();
      void emitAmbientVoiceSubtitle("", false);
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
    liveVoiceSessionRef.current = false;
    setLiveVoiceSession(false);
    steeringSessionRef.current = false;
    setLiveSpeechText("");
    micRef.current?.cancel();
    void emitAmbientVoiceSubtitle("", false);
    if (orbStateRef.current === "listening") {
      setOrbState(isTaskBusyRef.current ? "acting" : "idle");
      if (!isTaskBusyRef.current) {
        setProcessLine("");
      }
    }
  }, [clearResumeTimer]);

  const startVoiceListening = useCallback(
    async (source: "click" | "hotkey_hold" | "live_resume" = "click") => {
      wakeCompanion();
      clearResumeTimer();
      const t = msgRef.current.orb;
      if (orbStateRef.current === "privacy_locked") {
        presentSystemNotice(t.privacyLockedBody, {
          kind: "info",
          tone: "amber",
          transient: true,
        });
        return;
      }

      const mic = micRef.current;
      const tts = ttsRef.current;
      if (!mic || !tts) return;

      // Mutually exclusive with text command bar & prior notices
      void hideDesktopWindow("command-bar");
      dismissSystemNotice();

      const cfg = configRef.current;
      if (tts.isSpeaking()) {
        tts.stop();
      }

      const enterContinuous =
        cfg.micTriggerMode === "continuous" && source !== "hotkey_hold";
      if (source !== "live_resume") {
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
        cfg.micTriggerMode !== "push_to_talk";
      activeAutoStopRef.current = autoStop;

      const busyNow = isTaskBusyRef.current;
      steeringSessionRef.current = busyNow;

      setOrbState("listening");
      setShowHud(false);
      setTraceExpanded(false);
      setLiveSpeechText("");
      // Keep listening capsule clean: ambient full-bleed waveform backdrop with zero verbose placeholder text
      setProcessLine("");
      if (source !== "live_resume") {
        playMicStartCue(cfg.outputMode === "silent_hud");
      }

      await mic.start(
        cfg.voiceEngine,
        {
          autoStopOnSilence: autoStop,
          idleTimeoutMs: enterContinuous ? 25_000 : 9_000,
        },
        {
          onSpeechStart: () => {
            // Live interim text will appear directly over the ambient waveform backdrop
          },
          onInterimTranscript: (interim) => {
            if (interim.includes("识别中") || interim.includes("转写中")) {
              playMicStopCue(configRef.current.outputMode === "silent_hud");
            }
            setLiveSpeechText(interim);
            setProcessLine(`🎤 ${interim}`);
          },
          onFinalTranscript: (finalText) => {
            consecutiveEmptyVoiceRef.current = 0;
            const curT = msgRef.current.orb;
            const useCanvasNow = configRef.current.hudDisplayMode === "ambient_canvas";
            const wasSteering =
              steeringSessionRef.current || isTaskBusyRef.current;
            steeringSessionRef.current = false;
            lastTurnChannelRef.current = "voice";
            setLiveSpeechText("");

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
              setShowHud(false);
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
                    setPendingApproval(null);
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
                    setPendingApproval(null);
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
            setShowHud(false);
            setTraceExpanded(false);
            setTraceLines([`🎤 ${finalText}`]);
            setProcessLine(`🎤 ${finalText}`);
            void submitUserTurn(voiceTurn, []).catch((err) => {
              isTaskBusyRef.current = false;
              setOrbState("idle");
              setProcessLine("");
              if (!useCanvasNow) {
                presentSystemNotice(
                  err instanceof Error ? err.message : String(err),
                );
              }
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
            void emitAmbientVoiceSubtitle("", false);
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
            void emitAmbientVoiceSubtitle("", false);
            const trimmed = message.trim();
            if (!trimmed) {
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
            setLiveSpeechText("");
            setOrbState(isTaskBusyRef.current ? "acting" : "idle");
            setProcessLine("");
            void emitAmbientVoiceSubtitle("", false);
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
      setHudMeta((prev) =>
        prev.includes("TTS ✕") ? prev : prev ? `${prev} · TTS ✕` : "TTS ✕",
      );
    });
    ttsRef.current?.setFinishHandler(() => {
      if (!alive) return;
      if (liveVoiceSessionRef.current && !isTaskBusyRef.current) {
        scheduleLiveVoiceResume(320);
      }
    });
    void loadAppConfig()
      .then((cfg) => {
        if (alive) setConfig(cfg);
      })
      .catch(() => {});

    const cleanups: Array<() => void> = [
      subscribeAsync(() => listenConfigUpdated((cfg) => setConfig(cfg))),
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
          if (st === "thinking" || st === "acting" || st === "waiting_approval") {
            isTaskBusyRef.current = true;
          } else if (st === "idle" || st === "privacy_locked") {
            isTaskBusyRef.current = false;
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
          }
        }),
      ),
      subscribeAsync(() =>
        listenHudNotice((notice) => {
          wakeCompanion();
          clearResumeTimer();
          liveVoiceSessionRef.current = false;
          setLiveVoiceSession(false);
          setLiveSpeechText("");
          ttsRef.current?.stop();
          micRef.current?.cancel();
          isTaskBusyRef.current = false;
          steeringSessionRef.current = false;
          lastSpokenPromptRef.current = "";
          setOrbState("idle");
          setPendingApproval(null);
          setProcessLine("");
          setTraceLines([]);
          setTraceExpanded(false);
          setShowHud(false);
          if (configRef.current.hudDisplayMode !== "ambient_canvas") {
            presentSystemNotice(notice, {
              kind: "info",
              tone: "rose",
              transient: true,
              autoDismissMs: 3600,
            });
          }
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
          const useAmbientCanvas = cfg.hudDisplayMode === "ambient_canvas";
          const shouldSpeak = shouldAutoSpeakReply(
            cfg,
            lastTurnChannelRef.current,
          );

          if (evt.type === "tier0_hit") {
            activeTurnIdRef.current = evt.turnId;
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            lastToolOutcomeRef.current = "";
            setProcessLine("");
            setTraceLines([`⚡ ${evt.actionLabel} (${evt.latencyMs}ms)`]);
            setTraceExpanded(false);
            setHudText("");
            setHudMeta(`TIER-0 · ${evt.latencyMs}ms · 0 tok`);
            if (!useAmbientCanvas) {
              setShowHud(true);
            }
            if (evt.ruleId === "tier0.output.silent") {
              ttsRef.current?.stop();
              void saveAppConfig({ ...cfg, outputMode: "silent_hud" });
            } else if (evt.ruleId === "tier0.output.smart_follow") {
              void saveAppConfig({ ...cfg, outputMode: "smart_follow" });
            } else if (evt.ruleId === "tier0.exec.virtual") {
              void saveAppConfig({ ...cfg, executionMode: "virtual_stage" });
            } else if (evt.ruleId === "tier0.exec.host") {
              void saveAppConfig({ ...cfg, executionMode: "host_native" });
            } else if (evt.ruleId === "tier0.exec.auto") {
              void saveAppConfig({ ...cfg, executionMode: "auto" });
            } else if (evt.ruleId === "tier0.app.open") {
              const appName = evt.actionLabel
                .replace(/^启动本地应用\s*/, "")
                .trim();
              if (appName) void launchLocalApp(appName);
            } else if (evt.ruleId === "tier0.voice.end_session") {
              endLiveVoiceSession();
            }
          } else if (evt.type === "stage_stream_reset") {
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            ttsRef.current?.stop();
            setHudText("");
            setShowHud(false);
          } else if (evt.type === "approval_required") {
            setOrbState("waiting_approval");
            if (!useAmbientCanvas && !evt.hardConfirm) {
              setPendingApproval({
                actionId: evt.actionId,
                toolName: evt.toolName,
                rawMechanicalParams: evt.rawMechanicalParams,
                summary: evt.summary,
              });
            }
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
            if (useAmbientCanvas) {
              setShowHud(false);
              setProcessLine("");
            }
          } else if (evt.type === "tool_call") {
            setOrbState("acting");
            // Reset any stray draft text/speech if a tool step begins so only
            // the final concise summary appears in the result HUD and TTS.
            rawAnswerStreamRef.current = "";
            spokenAnswerLenRef.current = 0;
            ttsRef.current?.stop();
            const paramPreview = Object.entries(evt.rawMechanicalParams)
              .slice(0, 2)
              .map(([k, v]) => `${k}=${v}`)
              .join(" ");
            const entry = `⚡ ${evt.toolName}${paramPreview ? ` (${paramPreview})` : ""}`;
            // Keep voice capsule showing only recognized user speech; show tool activity only for text turns
            setShowHud(false);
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
            setPendingApproval(null);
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
            setPendingApproval(null);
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
            ttsRef.current?.stop();
            setHudText("");
            setHudMeta(`${evt.modelUsed}`);
            setShowHud(false);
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
              setHudText(answer);
              if (!useAmbientCanvas) {
                setShowHud(true);
              }
              if (shouldSpeak && answer.length > spokenAnswerLenRef.current) {
                const freshSpeech = answer.slice(spokenAnswerLenRef.current);
                spokenAnswerLenRef.current = answer.length;
                ttsRef.current?.pushDelta(freshSpeech, cfg.voiceEngine);
              }
            }
          } else if (evt.type === "usage") {
            const totalTok = evt.inputTokens + evt.outputTokens;
            const formatted =
              totalTok >= 1000
                ? `${(totalTok / 1000).toFixed(1)}k`
                : String(totalTok);
            setHudMeta(
              (prev) =>
                `${prev} · ${formatted} tok${evt.cachedInputTokens > 0 ? " · cached" : ""}`,
            );
          } else if (evt.type === "done") {
            isTaskBusyRef.current = false;
            setProcessLine("");
            const finalClean = splitThinkingAndAnswer(
              rawAnswerStreamRef.current,
            ).answer;
            if (!finalClean && lastToolOutcomeRef.current) {
              setHudText(lastToolOutcomeRef.current);
              if (!useAmbientCanvas) {
                setShowHud(true);
              }
              if (shouldSpeak) {
                ttsRef.current?.pushDelta(
                  lastToolOutcomeRef.current,
                  cfg.voiceEngine,
                );
              }
            }
            if (shouldSpeak) {
              ttsRef.current?.flush(cfg.voiceEngine);
            }
            // In Live Voice Session, seamlessly reopen listening after reply settles
            if (liveVoiceSessionRef.current && !ttsRef.current?.isSpeaking()) {
              scheduleLiveVoiceResume(420);
            }
          } else if (evt.type === "error") {
            isTaskBusyRef.current = false;
            setOrbState("idle");
            setProcessLine("");
            if (!useAmbientCanvas) {
              presentSystemNotice(evt.message);
            }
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
        amp = Math.max(0.14, sample.amplitude);
        bands = sample.bands;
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

      theme.update({
        timestamp: ts,
        state,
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

  const toggleClickActionPref = async () => {
    const nextAction =
      config.orbClickAction === "voice" ? "command_bar" : "voice";
    const updated = await saveAppConfig({
      ...config,
      orbClickAction: nextAction,
    });
    setConfig(updated);
  };

  const toggleSilentMode = async () => {
    const nextOutput =
      config.outputMode === "silent_hud" ? "smart_follow" : "silent_hud";
    if (nextOutput === "silent_hud") {
      ttsRef.current?.stop();
    }
    const updated = await saveAppConfig({ ...config, outputMode: nextOutput });
    setConfig(updated);
    presentSystemNotice(
      nextOutput === "silent_hud"
        ? msg.orb.silentEnabledBody
        : msg.orb.smartFollowBody,
      { kind: "info", tone: "teal", transient: true, autoDismissMs: 2400 },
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
    } else {
      clearResumeTimer();
      liveVoiceSessionRef.current = false;
      setLiveVoiceSession(false);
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

  const handleSelectSkin = async (skinId: string) => {
    setContextMenu(null);
    const updated = await saveAppConfig({ ...config, orbThemeId: skinId });
    setConfig(updated);
  };

  const handleApprovalDecision = useCallback(
    async (approved: boolean) => {
      if (!pendingApproval) return;
      const actionId = pendingApproval.actionId;
      setPendingApproval(null);
      await resolveToolApproval(actionId, approved);
    },
    [pendingApproval],
  );

  // Support instant keyboard Enter (Approve) / Esc (Deny) on yellow approval prompts
  useEffect(() => {
    if (!pendingApproval) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void handleApprovalDecision(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        void handleApprovalDecision(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pendingApproval, handleApprovalDecision]);

  const handleInlineReplySend = () => {
    const trimmed = inlineReply.trim();
    if (!trimmed) return;
    setInlineReply("");
    lastTurnChannelRef.current = "text";
    lastSpokenPromptRef.current = "";
    const turnPayload = {
      turnId: `inline-${Date.now()}`,
      inputChannel: "text" as const,
      text: trimmed,
      attachments: [],
      timestamp: Date.now(),
    };
    setShowHud(false);
    setTraceExpanded(false);
    setOrbState("thinking");
    setProcessLine(msgRef.current.orb.thinkingLabel);
    void submitUserTurn(turnPayload, []).catch((err) => {
      isTaskBusyRef.current = false;
      setOrbState("idle");
      setProcessLine("");
      presentSystemNotice(err instanceof Error ? err.message : String(err));
    });
  };

  const quickFixCta: { label: string; tab: "models" | "security" } | null =
    useMemo(() => {
      if (hudMeta !== "ERROR") return null;
      const kind = classifySystemNoticeKind(hudText);
      if (kind === "permission_denied") {
        return { label: msg.orb.fixOpenSecurity, tab: "security" };
      }
      if (kind === "missing_api_key") {
        return { label: msg.orb.fixOpenModels, tab: "models" };
      }
      return null;
    }, [hudMeta, hudText, msg.orb.fixOpenModels, msg.orb.fixOpenSecurity]);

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
  const showingVoiceOrTickerPill =
    !pendingApproval &&
    !showHud &&
    !systemNotice &&
    !traceExpanded &&
    (isListening || Boolean(processLine));
  const showStateChip =
    orbSizePx >= 50 &&
    !showingVoiceOrTickerPill &&
    !systemNotice &&
    (orbState !== "idle" || idleAsleep);

  const overlayPanel = (
    <>
      {pendingApproval && (
        <div className="approval-popover">
          <div className="approval-header">
            <span className="approval-badge">
              <LockIcon size={12} />
              {msg.orb.approvalBadge}
            </span>
            <span className="approval-tool">{pendingApproval.toolName}</span>
          </div>
          <div className="approval-params-box">
            {Object.entries(pendingApproval.rawMechanicalParams).map(([k, v]) => (
              <div key={k} className="approval-param-row">
                <span className="approval-param-key">{k}:</span>
                <span>{v}</span>
              </div>
            ))}
          </div>
          <div className="approval-actions">
            <button
              type="button"
              className="approval-btn deny"
              onClick={() => void handleApprovalDecision(false)}
            >
              {msg.orb.deny} <span className="btn-kbd-hint">Esc</span>
            </button>
            <button
              type="button"
              className="approval-btn approve"
              onClick={() => void handleApprovalDecision(true)}
            >
              {msg.orb.approve} <span className="btn-kbd-hint">↵</span>
            </button>
          </div>
        </div>
      )}

      {/* Transient Single-Line Pill Toast (no speech / silent / canceled — never a heavy HUD box) */}
      {!pendingApproval && systemNotice && systemNotice.transient && (
        <div className={`orb-transient-notice tone-${systemNotice.tone}`}>
          <span className="orb-transient-dot" />
          <span className="orb-transient-text">{systemNotice.message}</span>
          {systemNotice.cta && (
            <button
              type="button"
              className="orb-transient-retry"
              onClick={() => handleNoticeCta(systemNotice.cta!.action)}
            >
              {systemNotice.cta.label}
            </button>
          )}
        </div>
      )}

      {/* Redesigned Minimal Actionable System Notice Card (zero legacy toolbar or reply box) */}
      {!pendingApproval && systemNotice && !systemNotice.transient && (
        <div className={`orb-notice-card tone-${systemNotice.tone}`}>
          <div className="orb-notice-row">
            <span className="orb-notice-dot" />
            <div className="orb-notice-message">{systemNotice.message}</div>
            <button
              type="button"
              className="orb-notice-close"
              onClick={dismissSystemNotice}
              title={msg.orb.close}
            >
              <CloseIcon size={12} />
            </button>
          </div>
          {systemNotice.cta && (
            <div className="orb-notice-actions">
              <button
                type="button"
                className="orb-notice-cta"
                onClick={() => handleNoticeCta(systemNotice.cta!.action)}
              >
                {systemNotice.cta.label}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Full-Bleed Ambient Waveform Listening Pill / Minimal Execution Ticker Pill */}
      {showingVoiceOrTickerPill && (
        <div
          className={[
            "process-ticker-pill",
            isListening ? "listening-active" : "",
            isListening && displayLiveSpeech ? "has-speech-text" : "",
            isListening && liveVoiceSession ? "live-session" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {isListening && (
            <LiveVoiceWaveform
              audioRef={liveAudioSampleRef}
              variant="backdrop"
              hasText={Boolean(displayLiveSpeech)}
              liveMode={liveVoiceSession}
            />
          )}
          <button
            type="button"
            className="ticker-main-btn"
            onClick={() => {
              if (!isListening) setTraceExpanded(true);
            }}
            title={isListening ? msg.orb.finishVoice : msg.orb.expandTrace}
          >
            {isListening ? (
              displayLiveSpeech ? (
                <>
                  {liveVoiceSession && <span className="ticker-live-dot" />}
                  <span className="ticker-line-text">{displayLiveSpeech}</span>
                </>
              ) : null
            ) : (
              <>
                <span className="ticker-pulse-dot" />
                <span className="ticker-line-text">{processLine}</span>
                {traceLines.length > 1 && (
                  <span className="ticker-step-count">{traceLines.length}</span>
                )}
                <span className="ticker-chevron">▾</span>
              </>
            )}
          </button>
          {isListening && (
            <div className="ticker-voice-actions">
              <button
                type="button"
                className="ticker-mini-btn confirm"
                onClick={stopVoiceListening}
                title={msg.orb.finishVoice}
              >
                <CheckIcon size={11} />
              </button>
              <button
                type="button"
                className="ticker-mini-btn cancel"
                onClick={cancelVoiceListening}
                title={msg.orb.cancelVoice}
              >
                <CloseIcon size={11} />
              </button>
            </div>
          )}
        </div>
      )}

      {!pendingApproval && !showHud && !systemNotice && processLine && traceExpanded && (
        <div className="floating-hud trace-drawer-card">
          <div className="floating-hud-header">
            <div className="hud-meta-pill">
              <span className="ticker-pulse-dot" />
              <span className="hud-meta-text">
                {msg.orb.stepsCompleted(traceLines.length)}
              </span>
            </div>
            <div className="hud-icon-actions">
              <button
                type="button"
                className="icon-ghost-btn"
                onClick={() => setTraceExpanded(false)}
                title={msg.orb.collapseTrace}
              >
                ▴
              </button>
            </div>
          </div>
          <div className="trace-lines-list">
            {traceLines.map((line, idx) => (
              <div key={`${idx}-${line.slice(0, 12)}`} className="trace-line-item">
                {line}
              </div>
            ))}
          </div>
        </div>
      )}

      {!pendingApproval && showHud && (
        <div className="floating-hud compact-result">
          <div className="floating-hud-header">
            <div className="hud-meta-pill">
              <span className="hud-meta-dot" />
              <span className="hud-meta-text">{hudMeta || "HEYMOSS"}</span>
              {traceLines.length > 0 && (
                <button
                  type="button"
                  className="trace-toggle-chip"
                  onClick={() => setTraceExpanded((v) => !v)}
                  title={
                    traceExpanded ? msg.orb.collapseTrace : msg.orb.expandTrace
                  }
                >
                  {msg.orb.stepsCompleted(traceLines.length)}{" "}
                  {traceExpanded ? "▴" : "▾"}
                </button>
              )}
            </div>
            <div className="hud-icon-actions">
              <button
                type="button"
                className="icon-ghost-btn"
                onClick={() => {
                  lastTurnChannelRef.current = "text";
                  void toggleCommandBar();
                }}
                title={msg.orb.quickReply}
              >
                <CommandIcon size={12} />
              </button>
              <button
                type="button"
                className={`icon-ghost-btn ${hudPinned ? "active" : ""}`}
                onClick={() => setHudPinned((v) => !v)}
                title={hudPinned ? msg.orb.unpin : msg.orb.pin}
              >
                <PinIcon size={13} />
              </button>
              <button
                type="button"
                className="icon-ghost-btn"
                onClick={() => void navigator.clipboard?.writeText(hudText)}
                title={msg.orb.copy}
              >
                <CopyIcon size={13} />
              </button>
              <button
                type="button"
                className="icon-ghost-btn close-btn"
                onClick={() => {
                  ttsRef.current?.stop();
                  setHudPinned(false);
                  setShowHud(false);
                  setTraceExpanded(false);
                }}
                title={msg.orb.close}
              >
                <CloseIcon size={13} />
              </button>
            </div>
          </div>
          {traceExpanded && traceLines.length > 0 && (
            <div className="trace-lines-list embedded">
              {traceLines.map((line, idx) => (
                <div
                  key={`${idx}-${line.slice(0, 12)}`}
                  className="trace-line-item"
                >
                  {line}
                </div>
              ))}
            </div>
          )}
          <div className="floating-hud-body">{hudText || "..."}</div>
          {quickFixCta && (
            <div className="hud-fix-row">
              <button
                type="button"
                className="hud-fix-cta"
                onClick={() => void openSettingsTab(quickFixCta.tab)}
              >
                {quickFixCta.label}
              </button>
            </div>
          )}
          <div className="hud-inline-reply">
            <input
              type="text"
              className="hud-inline-input"
              value={inlineReply}
              onChange={(e) => setInlineReply(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  handleInlineReplySend();
                }
              }}
              placeholder={msg.orb.inlineReplyPlaceholder}
            />
            <button
              type="button"
              className="hud-inline-mic"
              onClick={() => void startVoiceListening("click")}
              title={msg.orb.dockMicStart}
            >
              <MicIcon size={12} />
            </button>
          </div>
        </div>
      )}
    </>
  );

  const isActiveWork =
    orbState === "thinking" ||
    orbState === "acting" ||
    orbState === "waiting_approval";

  const quickDockBar = hasQuickDock ? (
    <div
      className={`micro-pill-dock pos-${quickDockPlacement}`}
      role="toolbar"
      aria-label="HeyMoss actions"
    >
      <button
        type="button"
        className={`micro-dock-btn ${isListening ? "active" : ""}`}
        onClick={toggleVoiceClick}
        title={isListening ? msg.orb.dockMicStop : msg.orb.dockMicStart}
      >
        <MicIcon size={14} />
      </button>
      <button
        type="button"
        className="micro-dock-btn"
        onClick={openTextCommandBar}
        title={msg.orb.dockCommand}
      >
        <CommandIcon size={14} />
      </button>
      <button
        type="button"
        className="micro-dock-btn"
        onClick={() => void openDesktopWindow("pip-stage")}
        title={msg.orb.dockPip}
      >
        <PipIcon size={14} />
      </button>
      <button
        type="button"
        className="micro-dock-btn"
        onClick={() => void openDesktopWindow("settings")}
        title={msg.orb.dockSettings}
      >
        <SettingsIcon size={14} />
      </button>
      <button
        type="button"
        className="micro-dock-btn danger"
        onClick={() => {
          ttsRef.current?.stop();
          micRef.current?.cancel();
          void triggerEmergencyStop();
        }}
        title={msg.orb.dockStop}
      >
        <StopSquareIcon size={13} />
      </button>
    </div>
  ) : null;

  const companionStage = (
    <div
      className={[
        "companion-stage-zone",
        dockHovered && isActiveWork ? "stop-visible" : "",
        hasQuickDock && (dockHovered || isListening) ? "dock-visible" : "",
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

  const contextMenuNode = contextMenu ? (
    <div
      className="orb-context-menu"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="ctx-section-label">{msg.orb.ctxForm}</div>
      {QUICK_SKIN_IDS.map((id) => {
        const meta = themes.find((t) => t.id === id);
        if (!meta) return null;
        const selected = config.orbThemeId === id;
        return (
          <button
            key={id}
            type="button"
            className={`ctx-item ${selected ? "selected" : ""}`}
            onClick={() => void handleSelectSkin(id)}
          >
            <span>{locale === "zh-CN" ? meta.chineseName : meta.name}</span>
            {selected && <CheckIcon size={12} />}
          </button>
        );
      })}
      <div className="ctx-divider" />
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          void toggleClickActionPref();
        }}
      >
        <span>
          {config.orbClickAction === "voice"
            ? msg.orb.ctxClickToText
            : msg.orb.ctxClickToVoice}
        </span>
        {config.orbClickAction === "voice" ? (
          <CommandIcon size={13} />
        ) : (
          <MicIcon size={13} />
        )}
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          void toggleSilentMode();
        }}
      >
        <span>
          {config.outputMode === "silent_hud"
            ? msg.orb.ctxSilentOff
            : msg.orb.ctxSilentOn}
        </span>
        <VolumeOffIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          togglePrivacyLock();
        }}
      >
        <span>
          {orbState === "privacy_locked"
            ? msg.orb.ctxPrivacyOff
            : msg.orb.ctxPrivacyOn}
        </span>
        <MoonSleepIcon size={13} />
      </button>
      <div className="ctx-divider" />
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          openTextCommandBar();
        }}
      >
        <span>{msg.orb.dockCommand}</span>
        <CommandIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          void openDesktopWindow("pip-stage");
        }}
      >
        <span>{msg.orb.dockPip}</span>
        <PipIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          setContextMenu(null);
          void openDesktopWindow("settings");
        }}
      >
        <span>{msg.orb.ctxSettings}</span>
        <SettingsIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item danger"
        onClick={() => {
          setContextMenu(null);
          ttsRef.current?.stop();
          micRef.current?.cancel();
          void triggerEmergencyStop();
        }}
      >
        <span>{msg.orb.dockStop}</span>
        <StopSquareIcon size={12} />
      </button>
    </div>
  ) : null;

  const windowClass = hasExpandedOverlay
    ? `orb-window expanded-${popoverPlacement}`
    : "orb-window";

  return (
    <div className={windowClass}>
      {companionStage}
      {contextMenu ? contextMenuNode : overlayPanel}
    </div>
  );
}
