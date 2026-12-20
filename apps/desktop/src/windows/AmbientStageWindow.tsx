import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createDefaultConfig,
  type AmbientHudPosition,
  type AmbientStageDirective,
  type ChatStreamEvent,
  type HeyMossConfig,
} from "@heymoss/shared";
import { useImeSafeEnter } from "../hooks/useImeSafeEnter";
import { StreamingSpeechPlayer } from "../voice/voiceEngine";
import {
  hideAmbientStage,
  isTauriRuntime,
  listenChatStream,
  listenConfigUpdated,
  listenHudNotice,
  loadAppConfig,
  openSettingsTab,
  resizeAmbientStage,
  resolveToolApproval,
  sampleStageBackdropTone,
  showAmbientStage,
  submitUserTurn,
  subscribeAsync,
  triggerVoiceFromUi,
  type StageBackdropTone,
} from "../bridge";
import { applyDocumentLocale, getMessages } from "../i18n";
import { computeAmbientStageTargetBounds } from "./ambientStageBounds";
import {
  TONE_ACCENT_MAP,
  deriveStageViewState,
  normalizeVisualStyle,
  resolvePreviewDemoScene,
  stripThinkingTags,
  type PendingStageApproval,
} from "./stage/stageLogic";
import { StageApprovalCard } from "./stage/StageApprovalCard";
import { StageHoverToolbar } from "./stage/StageHoverToolbar";
import { StageOutputContent } from "./stage/StageOutputContent";

export function AmbientStageWindow(): React.ReactElement {
  const [config, setConfig] = useState<HeyMossConfig>(() => createDefaultConfig());
  const configRef = useRef(config);
  configRef.current = config;

  const msg = useMemo(() => getMessages(config.language), [config.language]);

  useEffect(() => {
    applyDocumentLocale(config.language);
  }, [config.language]);
  const previewDemo = useMemo(() => resolvePreviewDemoScene(), []);

  const [presentation, setPresentation] = useState<AmbientStageDirective | null>(
    null,
  );
  const [pendingApproval, setPendingApproval] =
    useState<PendingStageApproval | null>(null);
  const [isErrorStage, setIsErrorStage] = useState(false);
  const [traceLines, setTraceLines] = useState<string[]>([]);
  const [traceOpen, setTraceOpen] = useState(false);
  const [replyOpen, setReplyOpen] = useState<boolean>(false);
  const [pinned, setPinned] = useState<boolean>(false);
  const [manualTopOverride, setManualTopOverride] = useState<boolean | null>(
    null,
  );
  const [hovered, setHovered] = useState<boolean>(false);
  const [inputFocused, setInputFocused] = useState(false);
  const [followUpText, setFollowUpText] = useState("");
  const [copied, setCopied] = useState(false);
  const [fadingOut, setFadingOut] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [displayedContent, setDisplayedContent] = useState<string>("");
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [isReadingAloud, setIsReadingAloud] = useState(false);
  const [hasMoreScroll, setHasMoreScroll] = useState(false);
  const [backdropTone, setBackdropTone] = useState<StageBackdropTone>(() => {
    if (import.meta.env.DEV && !isTauriRuntime() && typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("tone");
      if (param === "light" || param === "dark" || param === "mixed") {
        return param;
      }
      const demo = new URLSearchParams(window.location.search).get("demo");
      if (demo === "canvas_dark") return "dark";
      if (demo === "canvas_mixed") return "mixed";
      return "light";
    }
    return "mixed";
  });
  const [backdropToneReady, setBackdropToneReady] = useState<boolean>(
    () => !isTauriRuntime(),
  );

  const stageTtsRef = useRef<StreamingSpeechPlayer | null>(null);
  if (!stageTtsRef.current) stageTtsRef.current = new StreamingSpeechPlayer();
  const editorialScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasScrollRef = useRef<HTMLDivElement | null>(null);
  const syncBoundsRef = useRef<((allowShow: boolean) => void) | null>(null);
  const lastStreamSyncAtRef = useRef<number>(0);

  const deltaAccRef = useRef<string>("");
  const stagePresentedThisTurnRef = useRef<boolean>(false);
  const activeTurnIdRef = useRef<string | null>(null);
  const isStreamingRef = useRef<boolean>(false);
  const streamFinishedRef = useRef<boolean>(true);
  const streamUpgradedToEditorialRef = useRef<boolean>(false);
  const streamTargetRef = useRef<string>("");
  const streamCursorRef = useRef<number>(0);
  const typewriterTimerRef = useRef<number | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const contentMeasureRef = useRef<HTMLDivElement | null>(null);
  const stageWindowShownRef = useRef<boolean>(false);
  const remainingMsRef = useRef<number>(remainingMs);
  remainingMsRef.current = remainingMs;
  const pendingApprovalRef = useRef<PendingStageApproval | null>(pendingApproval);
  pendingApprovalRef.current = pendingApproval;

  useEffect(() => {
    if (!import.meta.env.DEV || !previewDemo) return;
    let active = true;
    void import("../dev/ambientStagePreview").then(
      ({ buildAmbientStagePreview }) => {
        if (!active) return;
        const snap = buildAmbientStagePreview(previewDemo);
        setPresentation(snap.presentation);
        setPendingApproval(snap.pendingApproval);
        setTraceLines(snap.traceLines);
        setReplyOpen(snap.replyOpen);
        setPinned(snap.pinned);
        setHovered(snap.hovered);
        const content = snap.presentation?.content ?? "";
        setDisplayedContent(content);
        streamTargetRef.current = content;
        streamCursorRef.current = content.length;
        setRemainingMs(snap.remainingMs);
      },
    );
    return () => {
      active = false;
    };
  }, [previewDemo]);

  const stopTypewriter = useCallback(() => {
    if (typewriterTimerRef.current !== null) {
      window.clearInterval(typewriterTimerRef.current);
      typewriterTimerRef.current = null;
    }
  }, []);

  const ensureTypewriterRunning = useCallback(() => {
    if (typewriterTimerRef.current !== null) return;
    // 20ms interval (~50fps) works reliably even during macOS hidden->visible WKWebView transitions
    // where requestAnimationFrame can pause momentarily, and auto-stops at 0% idle CPU once caught up.
    typewriterTimerRef.current = window.setInterval(() => {
      const target = streamTargetRef.current;
      const cur = streamCursorRef.current;
      if (cur >= target.length) {
        if (streamFinishedRef.current) {
          stopTypewriter();
          if (isStreamingRef.current) {
            isStreamingRef.current = false;
            setIsStreaming(false);
          }
        }
        return;
      }
      const backlog = target.length - cur;
      // Smoothly pace small streams (~1-2 chars/frame) while catching up briskly on long replies
      const step =
        backlog <= 4
          ? 1
          : backlog <= 18
            ? 2
            : backlog <= 64
              ? Math.ceil(backlog / 9)
              : Math.ceil(backlog / 6);
      const nextCursor = Math.min(target.length, cur + step);
      streamCursorRef.current = nextCursor;
      setDisplayedContent(target.slice(0, nextCursor));
      if (nextCursor >= target.length && streamFinishedRef.current) {
        stopTypewriter();
        if (isStreamingRef.current) {
          isStreamingRef.current = false;
          setIsStreaming(false);
        }
      }
    }, 20);
  }, [stopTypewriter]);

  const clearFadeTimer = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearTimeout(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  const stopStageSpeech = useCallback(() => {
    stageTtsRef.current?.stop();
    setIsReadingAloud(false);
  }, []);

  const toggleReadAloud = useCallback(() => {
    const player = stageTtsRef.current;
    if (!player) return;
    if (player.isSpeaking() || isReadingAloud) {
      stopStageSpeech();
      return;
    }
    const text = (displayedContent || presentation?.content || "").trim();
    if (!text) return;
    setIsReadingAloud(true);
    player.setFinishHandler(() => setIsReadingAloud(false));
    player.setErrorHandler(() => setIsReadingAloud(false));
    player.speakImmediate(text, configRef.current.voiceEngine);
  }, [displayedContent, isReadingAloud, presentation?.content, stopStageSpeech]);

  const dismissStage = useCallback(() => {
    clearFadeTimer();
    stopTypewriter();
    stopStageSpeech();
    isStreamingRef.current = false;
    streamFinishedRef.current = true;
    streamUpgradedToEditorialRef.current = false;
    setIsStreaming(false);
    setHasMoreScroll(false);
    setFadingOut(true);
    fadeTimerRef.current = window.setTimeout(() => {
      setPresentation(null);
      setDisplayedContent("");
      streamTargetRef.current = "";
      streamCursorRef.current = 0;
      setTraceOpen(false);
      setReplyOpen(false);
      setIsErrorStage(false);
      setManualTopOverride(null);
      setFadingOut(false);
      setRemainingMs(0);
      stageWindowShownRef.current = false;
      void hideAmbientStage();
    }, 220);
  }, [clearFadeTimer, stopStageSpeech, stopTypewriter]);

  const handleApprovalDecision = useCallback(
    async (approved: boolean) => {
      if (!pendingApprovalRef.current) return;
      const targetId = pendingApprovalRef.current.actionId;
      setPendingApproval(null);
      await resolveToolApproval(targetId, approved);
      if (!approved) {
        dismissStage();
      }
    },
    [dismissStage],
  );

  // Subscribe once for the full lifecycle (no dependency churn / zero dropped events)
  useEffect(() => {
    let alive = true;
    void loadAppConfig()
      .then((cfg) => {
        if (alive) setConfig(cfg);
      })
      .catch(() => {});

    const cleanups: Array<() => void> = [
      subscribeAsync(() =>
        listenConfigUpdated((cfg) => {
          setConfig(cfg);
        }),
      ),
      subscribeAsync(() =>
        listenHudNotice((notice) => {
          clearFadeTimer();
          setFadingOut(false);
          setPendingApproval(null);
          setIsErrorStage(false);
          setReplyOpen(false);
          setTraceOpen(false);
          const dir: AmbientStageDirective = {
            id: `notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            style: "pill",
            tone: "rose",
            fontScale: "md",
            position: "top",
            align: "center",
            content: notice,
            durationMs: 4200,
            autoDismiss: true,
            surfaceOpacity: 0.56,
            alwaysOnTop: true,
            backdropDim: 0,
          };
          setPresentation(dir);
          streamTargetRef.current = notice;
          streamCursorRef.current = notice.length;
          streamFinishedRef.current = true;
          isStreamingRef.current = false;
          setIsStreaming(false);
          setDisplayedContent(notice);
          setRemainingMs(4200);
        }),
      ),
      subscribeAsync(() =>
        listenChatStream((evt: ChatStreamEvent) => {
          if (evt.type === "route") {
            clearFadeTimer();
            stopTypewriter();
            setFadingOut(false);
            activeTurnIdRef.current = evt.turnId;
            deltaAccRef.current = "";
            streamTargetRef.current = "";
            streamCursorRef.current = 0;
            isStreamingRef.current = false;
            streamFinishedRef.current = false;
            streamUpgradedToEditorialRef.current = false;
            setIsStreaming(false);
            stagePresentedThisTurnRef.current = false;
            setIsErrorStage(false);
            setTraceLines([`→ ${evt.modelUsed} (${evt.target})`]);
            setTraceOpen(false);
            setReplyOpen(false);
          } else if (evt.type === "tier0_hit") {
            clearFadeTimer();
            stopTypewriter();
            setFadingOut(false);
            activeTurnIdRef.current = evt.turnId;
            deltaAccRef.current = "";
            streamTargetRef.current = "";
            streamCursorRef.current = 0;
            isStreamingRef.current = false;
            streamFinishedRef.current = true;
            streamUpgradedToEditorialRef.current = false;
            setIsStreaming(false);
            stagePresentedThisTurnRef.current = false;
            setIsErrorStage(false);
            setTraceLines([`⚡ ${evt.actionLabel} (${evt.latencyMs}ms)`]);
          } else if (evt.type === "stage_narration") {
            // Execution status lives in the Orb's top capsule; keep trace history only
            setTraceLines((prev) => [...prev.slice(-15), `⋯ ${evt.text}`]);
          } else if (evt.type === "stage_stream_reset") {
            if (isStreamingRef.current || !stagePresentedThisTurnRef.current) {
              stopTypewriter();
              isStreamingRef.current = false;
              streamUpgradedToEditorialRef.current = false;
              deltaAccRef.current = "";
              streamTargetRef.current = "";
              streamCursorRef.current = 0;
              setIsStreaming(false);
              setDisplayedContent("");
              setPresentation(null);
            }
          } else if (evt.type === "tool_call") {
            deltaAccRef.current = "";
            if (evt.toolName !== "hud.present") {
              stopTypewriter();
              isStreamingRef.current = false;
              streamUpgradedToEditorialRef.current = false;
              streamTargetRef.current = "";
              streamCursorRef.current = 0;
              setIsStreaming(false);
              setDisplayedContent("");
              setPresentation(null);
            }
            const preview = Object.entries(evt.rawMechanicalParams)
              .slice(0, 2)
              .map(([k, v]) => `${k}=${v}`)
              .join(" ");
            setTraceLines((prev) => [
              ...prev.slice(-15),
              `⚡ ${evt.toolName}${preview ? ` (${preview})` : ""}`,
            ]);
          } else if (evt.type === "tool_result") {
            setPendingApproval(null);
            const prefix = evt.ok ? "✓" : "✕";
            setTraceLines((prev) => [
              ...prev.slice(-15),
              `${prefix} ${evt.toolName}: ${evt.summary.slice(0, 180)}`,
            ]);
          } else if (evt.type === "approval_required") {
            clearFadeTimer();
            setFadingOut(false);
            setPendingApproval({
              actionId: evt.actionId,
              toolName: evt.toolName,
              rawMechanicalParams: evt.rawMechanicalParams,
              summary: evt.summary,
              hardConfirm: Boolean(evt.hardConfirm),
            });
          } else if (evt.type === "stage_present") {
            clearFadeTimer();
            setFadingOut(false);
            stagePresentedThisTurnRef.current = true;
            setIsErrorStage(false);
            setReplyOpen(false);
            setTraceOpen(false);
            const effectivePos: AmbientHudPosition =
              (evt.presentation.backdropDim ?? 0) > 0.01
                ? "full_canvas"
                : (evt.presentation.position ?? "center");
            const vs = normalizeVisualStyle(
              evt.presentation.style,
              evt.presentation.content,
              evt.presentation.surfaceOpacity,
            );
            const clickThrough =
              effectivePos === "full_canvas" ||
              vs === "pill" ||
              vs === "canvas_text" ||
              vs === "toast";
            // Click-through overlays cannot be manually clicked to close, so always
            // guarantee a generous bounded auto-dismiss duration so they remain easy to read.
            const minReadableMs =
              vs === "editorial"
                ? Math.min(26_000, Math.max(14_000, evt.presentation.content.length * 52))
                : Math.min(18_000, Math.max(5800, evt.presentation.content.length * 52));
            const safeDuration = clickThrough
              ? evt.presentation.durationMs > 0
                ? Math.max(minReadableMs, evt.presentation.durationMs)
                : minReadableMs
              : evt.presentation.autoDismiss
                ? Math.max(minReadableMs, evt.presentation.durationMs)
                : 0;
            const safeAutoDismiss = clickThrough ? true : evt.presentation.autoDismiss;
            const normalizedPres: AmbientStageDirective = {
              ...evt.presentation,
              id:
                evt.presentation.id ??
                `stage-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              style: vs,
              autoDismiss: safeAutoDismiss,
              durationMs: safeAutoDismiss ? safeDuration : 0,
            };
            const finalText = normalizedPres.content;
            const prevTarget = streamTargetRef.current;
            const continuousPrefix =
              isStreamingRef.current &&
              prevTarget.length > 0 &&
              finalText.startsWith(prevTarget.slice(0, Math.min(24, prevTarget.length)));

            streamTargetRef.current = finalText;
            streamFinishedRef.current = true;
            if (continuousPrefix) {
              // Seamlessly finish pacing any remaining characters without restarting from 0
              if (streamCursorRef.current < finalText.length) {
                isStreamingRef.current = true;
                setIsStreaming(true);
                ensureTypewriterRunning();
              } else {
                setDisplayedContent(finalText);
                isStreamingRef.current = false;
                setIsStreaming(false);
                stopTypewriter();
              }
            } else {
              // Fresh presentation (e.g. Tier-0 / explicit hud.present): crisp rapid typewriter reveal
              streamCursorRef.current = 0;
              setDisplayedContent("");
              isStreamingRef.current = true;
              setIsStreaming(true);
              ensureTypewriterRunning();
            }
            setPinned(!safeAutoDismiss || safeDuration === 0);
            setManualTopOverride(null);
            setPresentation(normalizedPres);
            setRemainingMs(safeAutoDismiss ? safeDuration : 0);
          } else if (evt.type === "delta") {
            if (activeTurnIdRef.current && evt.turnId !== activeTurnIdRef.current) {
              activeTurnIdRef.current = evt.turnId;
              deltaAccRef.current = evt.text;
            } else {
              deltaAccRef.current += evt.text;
            }
            if (evt.streaming) {
              const cleanLive = stripThinkingTags(deltaAccRef.current);
              if (cleanLive.length > 0) {
                clearFadeTimer();
                setFadingOut(false);
                setIsErrorStage(false);
                streamFinishedRef.current = false;
                streamTargetRef.current = cleanLive;
                const shouldUpgradeEditorial =
                  cleanLive.includes("\n") ||
                  /^#{1,4}\s/m.test(cleanLive) ||
                  /^\s*[-*•\d]+[.)]?\s/m.test(cleanLive) ||
                  cleanLive.length > 92;

                if (!isStreamingRef.current && !stagePresentedThisTurnRef.current) {
                  isStreamingRef.current = true;
                  setIsStreaming(true);
                  const initialChars = Math.min(2, cleanLive.length);
                  streamCursorRef.current = initialChars;
                  setDisplayedContent(cleanLive.slice(0, initialChars));
                  streamUpgradedToEditorialRef.current = shouldUpgradeEditorial;
                  setPinned(false);
                  setManualTopOverride(null);
                  setPresentation({
                    id: `stream-${evt.turnId}`,
                    style: shouldUpgradeEditorial ? "editorial" : "canvas_text",
                    tone: "aurora",
                    fontScale: shouldUpgradeEditorial ? "md" : "lg",
                    position: shouldUpgradeEditorial ? "bottom" : "center",
                    align: shouldUpgradeEditorial ? "left" : "center",
                    content: cleanLive,
                    durationMs: 0,
                    autoDismiss: false,
                    surfaceOpacity: shouldUpgradeEditorial ? 0.36 : 0,
                    alwaysOnTop: true,
                    backdropDim: 0,
                  });
                  setRemainingMs(0);
                } else if (
                  isStreamingRef.current &&
                  !stagePresentedThisTurnRef.current &&
                  shouldUpgradeEditorial &&
                  !streamUpgradedToEditorialRef.current
                ) {
                  streamUpgradedToEditorialRef.current = true;
                  setPresentation((prev) =>
                    prev
                      ? {
                          ...prev,
                          style: "editorial",
                          fontScale: "md",
                          position: "bottom",
                          align: "left",
                          surfaceOpacity: 0.36,
                          content: cleanLive,
                        }
                      : prev,
                  );
                }
                ensureTypewriterRunning();
              }
            }
          } else if (evt.type === "done") {
            streamFinishedRef.current = true;
            if (evt.silentAck) {
              return;
            }
            if (isStreamingRef.current) {
              ensureTypewriterRunning();
            }
            if (!stagePresentedThisTurnRef.current) {
              const fallbackText = stripThinkingTags(deltaAccRef.current);
              if (fallbackText.length > 0) {
                const isShort =
                  fallbackText.length <= 42 && !fallbackText.includes("\n");
                const isRichOrLong =
                  fallbackText.includes("\n") || fallbackText.length > 96;
                const style = isShort
                  ? "pill"
                  : isRichOrLong
                    ? "editorial"
                    : "canvas_text";
                const dur = isShort
                  ? 5500
                  : isRichOrLong
                    ? Math.min(26_000, Math.max(14_000, fallbackText.length * 52))
                    : Math.min(18_000, Math.max(7000, fallbackText.length * 52));
                streamTargetRef.current = fallbackText;
                if (!isStreamingRef.current) {
                  streamCursorRef.current = 0;
                  setDisplayedContent("");
                  isStreamingRef.current = true;
                  setIsStreaming(true);
                }
                ensureTypewriterRunning();
                setPinned(false);
                setPresentation({
                  id: `done-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  style,
                  tone: "aurora",
                  fontScale: isShort ? "md" : isRichOrLong ? "md" : "xl",
                  position: isShort ? "top" : isRichOrLong ? "bottom" : "center",
                  align: isRichOrLong ? "left" : "center",
                  content: fallbackText,
                  durationMs: dur,
                  autoDismiss: true,
                  surfaceOpacity: isShort ? 0.56 : isRichOrLong ? 0.36 : 0,
                  alwaysOnTop: true,
                  backdropDim: 0,
                });
                setRemainingMs(dur);
              }
            }
          } else if (evt.type === "error") {
            clearFadeTimer();
            stopTypewriter();
            setFadingOut(false);
            setIsErrorStage(true);
            setPinned(true);
            isStreamingRef.current = false;
            streamFinishedRef.current = true;
            setIsStreaming(false);
            streamTargetRef.current = evt.message;
            streamCursorRef.current = evt.message.length;
            setDisplayedContent(evt.message);
            setPresentation({
              id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              style: "editorial",
              tone: "rose",
              fontScale: "md",
              position: "top",
              align: "left",
              content: evt.message,
              durationMs: 0,
              autoDismiss: false,
              surfaceOpacity: 0.52,
              alwaysOnTop: true,
              backdropDim: 0,
            });
            setRemainingMs(0);
          }
        }),
      ),
    ];

    return () => {
      alive = false;
      clearFadeTimer();
      stopTypewriter();
      stageTtsRef.current?.stop();
      for (const cleanup of cleanups) cleanup();
    };
  }, [clearFadeTimer, dismissStage, ensureTypewriterRunning, stopTypewriter]);

  const freezePreviewTimer = Boolean(previewDemo);
  const {
    effectivePosition,
    visualStyle,
    effectiveSurfaceOpacity,
    isFramelessSurface,
    effectiveAlwaysOnTop,
    isClickThroughMode,
    pauseTimer,
    progressRatio,
    revealChrome,
  } = deriveStageViewState({
    presentation,
    pendingApproval,
    freezePreviewTimer,
    isStreaming,
    isReadingAloud,
    pinned,
    manualTopOverride,
    hovered,
    replyOpen,
    inputFocused,
    traceOpen,
    isErrorStage,
    followUpText,
    remainingMs,
  });

  useEffect(() => {
    if (pauseTimer || remainingMsRef.current <= 0) return;
    const tickMs = 100;
    const id = window.setInterval(() => {
      setRemainingMs((prev) => {
        const next = prev - tickMs;
        if (next <= 0) {
          window.clearInterval(id);
          dismissStage();
          return 0;
        }
        return next;
      });
    }, tickMs);
    return () => window.clearInterval(id);
  }, [pauseTimer, presentation?.id, presentation?.durationMs, dismissStage]);

  // Keyboard shortcuts: Esc dismisses / denies; Enter approves hard confirm
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingApprovalRef.current) {
        if (e.key === "Escape") {
          e.preventDefault();
          void handleApprovalDecision(false);
        } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          void handleApprovalDecision(true);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        dismissStage();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleApprovalDecision, dismissStage]);

  // One-shot 0-LLM local screen backdrop luminance sampling for frameless canvas typography.
  // Runs while the native stage window is still hidden so the stage never screenshots itself
  // and never flashes from dark scrim to light ink; capped by a 180ms fail-safe timer.
  useEffect(() => {
    if (
      !isTauriRuntime() ||
      pendingApproval ||
      !presentation ||
      visualStyle !== "canvas_text"
    ) {
      setBackdropToneReady(true);
      return;
    }
    if ((presentation.backdropDim ?? 0) > 0.01) {
      setBackdropTone("dark");
      setBackdropToneReady(true);
      return;
    }
    if (stageWindowShownRef.current) {
      setBackdropToneReady(true);
      return;
    }
    let alive = true;
    setBackdropToneReady(false);
    const fallbackTimer = window.setTimeout(() => {
      if (alive) setBackdropToneReady(true);
    }, 180);
    void sampleStageBackdropTone(
      effectivePosition,
      presentation.nx,
      presentation.ny,
    )
      .then((tone) => {
        if (!alive) return;
        setBackdropTone(tone);
        setBackdropToneReady(true);
      })
      .catch(() => {
        if (alive) setBackdropToneReady(true);
      });
    return () => {
      alive = false;
      window.clearTimeout(fallbackTimer);
    };
  }, [
    pendingApproval,
    visualStyle,
    effectivePosition,
    presentation?.id,
    presentation?.nx,
    presentation?.ny,
    presentation?.backdropDim,
  ]);

  const stageLayoutSig = presentation
    ? `${presentation.id ?? ""}:${visualStyle}:${presentation.fontScale}:${presentation.position}:${presentation.nx ?? ""}:${presentation.ny ?? ""}:${presentation.maxWidthPx ?? ""}:${presentation.backdropDim ?? 0}`
    : "";

  const renderedText = isStreaming
    ? displayedContent
    : displayedContent || presentation?.content || "";

  // Single authoritative window lifecycle controller (eliminates empty-frame flashes,
  // show/hide races, AND macOS hidden-WKWebView requestAnimationFrame stalls):
  // - NEVER rely on `requestAnimationFrame` to trigger the initial `showAmbientStage`:
  //   macOS WKWebView suspends DisplayLink/rAF while an NSWindow is hidden (`visible: false`),
  //   which would deadlock the stage permanently invisible.
  // - Instead, measure synchronously via `setTimeout` (never throttled to infinity while hidden)
  //   with a deterministic content-based fallback size if hidden layout returns 0x0, then refine
  //   once visible via ResizeObserver.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    if (!pendingApproval && !presentation) {
      stageWindowShownRef.current = false;
      void hideAmbientStage();
      return;
    }
    if (fadingOut) return;
    if (
      !stageWindowShownRef.current &&
      !pendingApproval &&
      visualStyle === "canvas_text" &&
      !backdropToneReady
    ) {
      return;
    }

    const el = contentMeasureRef.current;
    if (!el) return;

    if (effectivePosition === "full_canvas") {
      stageWindowShownRef.current = true;
      void showAmbientStage({
        position: "full_canvas",
        focus: false,
        clickThrough: true,
        alwaysOnTop: true,
      });
      return;
    }

    let cancelled = false;
    let showTimer = 0;
    let settleTimer = 0;
    let resizeTimer = 0;
    let lastW = -1;
    let lastH = -1;
    let lastKey = "";

    const estimateFallbackBounds = () => {
      if (pendingApproval) {
        return { desiredW: 680, desiredH: 340 };
      }
      const text = presentation?.content ?? "";
      const lines = Math.max(1, text.split("\n").length);
      if (visualStyle === "pill" || visualStyle === "toast") {
        const estW = Math.min(720, Math.max(260, text.length * 18 + 96));
        return { desiredW: estW, desiredH: 76 };
      }
      if (visualStyle === "canvas_text") {
        const estW = Math.min(
          920,
          Math.max(460, presentation?.maxWidthPx ?? Math.min(820, text.length * 22 + 120)),
        );
        const estH = Math.min(520, Math.max(120, lines * 58 + 72));
        return { desiredW: estW, desiredH: estH };
      }
      const estW = Math.min(860, Math.max(540, presentation?.maxWidthPx ?? 640));
      const estH = Math.min(560, Math.max(210, lines * 32 + 140));
      return { desiredW: estW, desiredH: estH };
    };

    const computeBounds = (allowFallback: boolean) => {
      const rect = el.getBoundingClientRect();
      const innerScrollEl =
        visualStyle === "editorial"
          ? editorialScrollRef.current
          : visualStyle === "canvas_text"
            ? canvasScrollRef.current
            : null;
      const measured = computeAmbientStageTargetBounds({
        anchorWidth: rect.width,
        anchorHeight: rect.height,
        anchorScrollWidth: el.scrollWidth,
        anchorScrollHeight: el.scrollHeight,
        innerScrollHeight: innerScrollEl?.scrollHeight,
        innerClientHeight: innerScrollEl?.clientHeight,
        isClickThroughMode,
        pendingApproval: Boolean(pendingApproval),
        visualStyle,
        maxWidthPx: presentation?.maxWidthPx,
        screenAvailHeight:
          typeof window !== "undefined" ? window.screen?.availHeight : undefined,
      });
      if (!measured) {
        return allowFallback ? estimateFallbackBounds() : null;
      }
      return { desiredW: measured.desiredW, desiredH: measured.desiredH };
    };

    const syncBounds = (allowShow: boolean) => {
      if (cancelled) return;
      const measured = computeBounds(allowShow);
      if (!measured) return;
      const { desiredW, desiredH } = measured;
      const key = `${effectivePosition}:${presentation?.nx ?? ""}:${presentation?.ny ?? ""}:${isClickThroughMode ? 1 : 0}:${pendingApproval ? 1 : 0}:${effectiveAlwaysOnTop ? 1 : 0}`;
      if (
        !allowShow &&
        Math.abs(desiredW - lastW) < 4 &&
        Math.abs(desiredH - lastH) < 4 &&
        key === lastKey
      ) {
        return;
      }
      lastW = desiredW;
      lastH = desiredH;
      lastKey = key;
      const payload = {
        position: effectivePosition,
        nx: presentation?.nx,
        ny: presentation?.ny,
        widthPx: desiredW,
        heightPx: desiredH,
        focus: Boolean(pendingApproval),
        clickThrough: isClickThroughMode,
        alwaysOnTop: effectiveAlwaysOnTop,
      };
      if (allowShow || !stageWindowShownRef.current) {
        stageWindowShownRef.current = true;
        void showAmbientStage(payload);
      } else {
        void resizeAmbientStage(payload);
      }
    };

    syncBoundsRef.current = syncBounds;

    // Use setTimeout (never suspended by hidden macOS WKWebView) for initial reveal,
    // followed by a settle pass once the window is visible and fonts finish laying out.
    showTimer = window.setTimeout(() => {
      syncBounds(true);
      settleTimer = window.setTimeout(() => {
        syncBounds(false);
      }, 110);
    }, 24);

    const scheduleResizeSync = () => {
      if (!stageWindowShownRef.current) return;
      window.clearTimeout(resizeTimer);
      resizeTimer = window.setTimeout(() => syncBounds(false), 24);
    };

    const ro = new ResizeObserver(scheduleResizeSync);
    ro.observe(el);
    window.addEventListener("resize", scheduleResizeSync);

    return () => {
      cancelled = true;
      if (syncBoundsRef.current === syncBounds) {
        syncBoundsRef.current = null;
      }
      ro.disconnect();
      window.removeEventListener("resize", scheduleResizeSync);
      window.clearTimeout(showTimer);
      window.clearTimeout(settleTimer);
      window.clearTimeout(resizeTimer);
    };
  }, [
    effectivePosition,
    effectiveAlwaysOnTop,
    isClickThroughMode,
    fadingOut,
    pendingApproval,
    stageLayoutSig,
    traceOpen,
    replyOpen,
    hovered,
    visualStyle,
    backdropToneReady,
  ]);

  // Grow the native stage window continuously while typewriter streaming appends text
  // (true leading/trailing throttle so 20ms typewriter ticks never starve resizes),
  // and perform a crisp final fit as soon as streaming completes.
  useEffect(() => {
    if (!isTauriRuntime() || !stageWindowShownRef.current || fadingOut) return;
    if (!presentation && !pendingApproval) return;
    if (!isStreaming) {
      lastStreamSyncAtRef.current = 0;
      const timer = window.setTimeout(() => {
        syncBoundsRef.current?.(false);
      }, 16);
      return () => window.clearTimeout(timer);
    }
    const now = performance.now();
    if (now - lastStreamSyncAtRef.current >= 55) {
      lastStreamSyncAtRef.current = now;
      syncBoundsRef.current?.(false);
      return;
    }
    const remaining = Math.max(16, 55 - (now - lastStreamSyncAtRef.current));
    const timer = window.setTimeout(() => {
      lastStreamSyncAtRef.current = performance.now();
      syncBoundsRef.current?.(false);
    }, remaining);
    return () => window.clearTimeout(timer);
  }, [renderedText, isStreaming, fadingOut, presentation, pendingApproval]);

  const syncScrollHint = useCallback(() => {
    const node = editorialScrollRef.current;
    if (!node) {
      setHasMoreScroll(false);
      return;
    }
    const overflow = node.scrollHeight - node.clientHeight - node.scrollTop;
    setHasMoreScroll(overflow > 16);
  }, []);

  useEffect(() => {
    if (visualStyle !== "editorial" || !presentation) {
      setHasMoreScroll(false);
      return;
    }
    const timer = window.setTimeout(syncScrollHint, 60);
    window.addEventListener("resize", syncScrollHint);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", syncScrollHint);
    };
  }, [visualStyle, presentation, renderedText, syncScrollHint]);

  const sendFollowUp = useCallback(async () => {
    const text = followUpText.trim();
    if (!text) return;
    setFollowUpText("");
    setReplyOpen(false);
    setPinned(false);
    dismissStage();
    await submitUserTurn(
      {
        turnId: `stage-${Date.now()}`,
        inputChannel: "text",
        text,
        attachments: [],
        timestamp: Date.now(),
      },
      [],
    );
  }, [followUpText, dismissStage]);

  const followUpImeHandlers = useImeSafeEnter(() => {
    void sendFollowUp();
  });

  const accentColor =
    presentation?.accentHex ?? TONE_ACCENT_MAP[presentation?.tone ?? "aurora"];
  const customTextColor = presentation?.textColorHex;
  const backdropDim =
    !pendingApproval && presentation ? (presentation.backdropDim ?? 0) : 0;

  if (!pendingApproval && !presentation) {
    return <div className="spatial-stage-root empty" />;
  }

  const compactTauriHost = isTauriRuntime() && effectivePosition !== "full_canvas";

  const customAnchorStyle: React.CSSProperties =
    effectivePosition === "custom" && !isTauriRuntime()
      ? {
          position: "fixed",
          left: `${Math.round((presentation?.nx ?? 0.5) * 100)}%`,
          top: `${Math.round((presentation?.ny ?? 0.5) * 100)}%`,
          transform: "translate(-50%, -50%)",
        }
      : {};

  const widthLimitStyle: React.CSSProperties = presentation?.maxWidthPx
    ? { maxWidth: `${presentation.maxWidthPx}px` }
    : {};

  return (
    <div
      className={[
        "spatial-stage-root",
        `pos-${effectivePosition}`,
        compactTauriHost ? "tauri-compact-host" : "",
        fadingOut ? "fading-out" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={
        {
          "--stage-accent": accentColor,
          "--stage-surface-opacity": String(effectiveSurfaceOpacity),
          "--stage-surface-hover-opacity": String(
            Math.min(0.95, Math.max(0.9, effectiveSurfaceOpacity + 0.06)),
          ),
          ...(customTextColor ? { "--stage-text-color": customTextColor } : {}),
          background:
            backdropDim > 0.01
              ? `radial-gradient(ellipse 74% 68% at 50% 50%, rgba(5, 8, 16, ${Math.min(0.84, backdropDim + 0.32)}) 0%, rgba(5, 8, 16, ${Math.min(0.68, backdropDim)}) 100%)`
              : import.meta.env.DEV && !isTauriRuntime() && previewDemo === "canvas_dark"
                ? "#0e1420"
                : import.meta.env.DEV && !isTauriRuntime() && previewDemo === "canvas_mixed"
                  ? "linear-gradient(90deg, #0f172a 0%, #1e293b 46%, #f8fafc 54%, #ffffff 100%)"
                  : "transparent",
        } as React.CSSProperties
      }
      onClick={(e) => {
        // Clicking empty dimmed backdrop dismisses full-canvas projections effortlessly
        if (backdropDim > 0.01 && e.target === e.currentTarget && !pendingApproval) {
          dismissStage();
        }
      }}
    >
      <div
        ref={contentMeasureRef}
        className={`spatial-content-anchor ${revealChrome ? "chrome-revealed" : ""}`}
        style={{ ...customAnchorStyle, ...widthLimitStyle }}
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => {
          if (!inputFocused) setHovered(false);
        }}
      >
        {pendingApproval && (
          <StageApprovalCard
            approval={pendingApproval}
            msg={msg}
            onDecision={(ok) => void handleApprovalDecision(ok)}
          />
        )}

        {!pendingApproval && presentation && (
          <div
            className={[
              "spatial-output-wrap",
              `visual-${visualStyle}`,
              `scale-${presentation.fontScale}`,
              `align-${presentation.align ?? "center"}`,
              isClickThroughMode ? "passive-pass-through" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <StageHoverToolbar
              revealChrome={revealChrome}
              msg={msg}
              traceLinesCount={traceLines.length}
              traceOpen={traceOpen}
              replyOpen={replyOpen}
              isReadingAloud={isReadingAloud}
              pinned={pinned}
              copied={copied}
              onToggleTrace={() => setTraceOpen((v) => !v)}
              onToggleReply={() => setReplyOpen((v) => !v)}
              onTriggerVoice={() => void triggerVoiceFromUi()}
              onToggleReadAloud={toggleReadAloud}
              onTogglePin={() => {
                setPinned((wasPinned) => {
                  const nextPinned = !wasPinned;
                  setManualTopOverride(nextPinned);
                  return nextPinned;
                });
              }}
              onCopy={() => {
                void navigator.clipboard?.writeText(presentation.content);
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1400);
              }}
              onOpenHistory={() => void openSettingsTab("memory")}
              onDismiss={dismissStage}
            />
            <StageOutputContent
              presentation={presentation}
              visualStyle={visualStyle}
              renderedText={renderedText}
              isStreaming={isStreaming}
              isErrorStage={isErrorStage}
              pinned={pinned}
              pauseTimer={pauseTimer}
              progressRatio={progressRatio}
              isFramelessSurface={isFramelessSurface}
              customTextColor={customTextColor}
              backdropTone={backdropTone}
              hasMoreScroll={hasMoreScroll}
              canvasScrollRef={canvasScrollRef}
              editorialScrollRef={editorialScrollRef}
              onEditorialScroll={syncScrollHint}
              onOpenModels={() => void openSettingsTab("models")}
              traceOpen={traceOpen}
              traceLines={traceLines}
              replyOpen={replyOpen}
              followUpText={followUpText}
              onFollowUpChange={setFollowUpText}
              onInputFocusChange={setInputFocused}
              followUpImeHandlers={followUpImeHandlers}
              onTriggerVoice={() => void triggerVoiceFromUi()}
              msg={msg}
            />
          </div>
        )}
      </div>
    </div>
  );
}
