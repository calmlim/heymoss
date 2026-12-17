import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  classifySteeringIntent,
  createDefaultConfig,
  type ExecutionMode,
  type ImageAttachment,
  type HeyMossConfig,
  type OrbState,
} from "@heymoss/shared";
import { ArrowUpIcon, BrandWispMark, MicIcon } from "../components/Icons";
import { getMessages } from "../i18n";
import {
  getActiveTargetApp,
  hideDesktopWindow,
  listenConfigUpdated,
  listenOrbState,
  listenTargetApp,
  loadAppConfig,
  resizeCommandBar,
  runAutonomousAgent,
  steerAutonomousAgent,
  submitUserTurn,
  subscribeAsync,
  triggerVoiceFromUi,
  type ActiveTargetAppInfo,
} from "../bridge";

async function fileToAttachment(
  file: File,
  source: "paste" | "drop",
): Promise<ImageAttachment | null> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
    return null;
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const base64Data = dataUrl.split(",")[1] ?? "";
  if (!base64Data) return null;

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    mimeType: file.type as ImageAttachment["mimeType"],
    base64Data,
    width: 1280,
    height: 720,
    source,
  };
}

export function CommandBarWindow(): React.ReactElement {
  const [config, setConfig] = useState<HeyMossConfig>(() => createDefaultConfig());
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [overrideMode, setOverrideMode] = useState<ExecutionMode | "default">(
    "default",
  );
  const [autonomousMode, setAutonomousMode] = useState(false);
  const [agentOrbState, setAgentOrbState] = useState<OrbState>("idle");
  const [targetApp, setTargetApp] = useState<ActiveTargetAppInfo | null>(null);
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [isMultiline, setIsMultiline] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastWindowHRef = useRef<number>(0);

  const msg = useMemo(() => getMessages(config.language), [config.language]);
  const isAgentBusy =
    agentOrbState === "thinking" ||
    agentOrbState === "acting" ||
    agentOrbState === "waiting_approval";
  const hasPayload = text.trim().length > 0 || attachments.length > 0;

  useEffect(() => {
    inputRef.current?.focus();
    void loadAppConfig().then(setConfig).catch(() => {});
    void getActiveTargetApp().then(setTargetApp).catch(() => {});
    const unlistenCfg = subscribeAsync(() => listenConfigUpdated(setConfig));
    const unlistenState = subscribeAsync(() =>
      listenOrbState((st) => setAgentOrbState(st)),
    );
    const unlistenTarget = subscribeAsync(() =>
      listenTargetApp((info) => setTargetApp(info)),
    );
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        void hideDesktopWindow("command-bar");
      }
    };
    const onFocus = () => {
      inputRef.current?.focus();
      void getActiveTargetApp().then(setTargetApp).catch(() => {});
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("focus", onFocus);
      unlistenCfg();
      unlistenState();
      unlistenTarget();
    };
  }, []);

  // Auto-grow the single-line textarea smoothly and sync native window height
  useLayoutEffect(() => {
    const ta = inputRef.current;
    if (ta) {
      ta.style.height = "0px";
      const nextTaH = Math.max(24, Math.min(126, ta.scrollHeight));
      ta.style.height = `${nextTaH}px`;
      setIsMultiline(nextTaH > 32 || attachments.length > 0);
    }

    const syncWindowH = () => {
      const stage = stageRef.current;
      if (!stage) return;
      const desiredH = Math.ceil(stage.getBoundingClientRect().height) + 12;
      const clampedH = Math.max(102, Math.min(286, desiredH));
      if (Math.abs(clampedH - lastWindowHRef.current) >= 4) {
        lastWindowHRef.current = clampedH;
        void resizeCommandBar(clampedH);
      }
    };
    syncWindowH();
    const timer = window.setTimeout(syncWindowH, 32);
    return () => window.clearTimeout(timer);
  }, [text, attachments.length, targetApp]);

  const handlePaste = async (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData.items);
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          const att = await fileToAttachment(file, "paste");
          if (att) {
            setAttachments((prev) => [...prev.slice(-3), att]);
          }
        }
      }
    }
  };

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const files = Array.from(e.dataTransfer.files);
    for (const file of files) {
      const att = await fileToAttachment(file, "drop");
      if (att) {
        setAttachments((prev) => [...prev.slice(-3), att]);
      }
    }
  };

  const handleSend = async () => {
    const trimmed = text.trim();
    if ((!trimmed && attachments.length === 0) || sending) return;
    setSending(true);

    let effectiveOverride: ExecutionMode | undefined =
      overrideMode === "default" ? undefined : overrideMode;
    let cleanText = trimmed;
    if (cleanText.startsWith("/host ")) {
      effectiveOverride = "host_native";
      cleanText = cleanText.slice(6).trim();
    } else if (cleanText.startsWith("/virtual ")) {
      effectiveOverride = "virtual_stage";
      cleanText = cleanText.slice(9).trim();
    } else if (cleanText.startsWith("/auto ")) {
      effectiveOverride = "auto";
      cleanText = cleanText.slice(6).trim();
    }

    const payload = {
      turnId: `turn-${Date.now()}`,
      inputChannel: "text" as const,
      text: cleanText,
      attachments: [...attachments],
      overrideExecutionMode: effectiveOverride,
      timestamp: Date.now(),
    };
    const steerNow = isAgentBusy && attachments.length === 0 && Boolean(cleanText);
    const useAutonomous = autonomousMode;

    // Immediately clear and hide the command bar BEFORE awaiting LLM streaming,
    // so the action feels instantaneous and OS focus returns to the target desktop app.
    setText("");
    setAttachments([]);
    setOverrideMode("default");
    setSending(false);
    await hideDesktopWindow("command-bar");

    void (async () => {
      try {
        if (steerNow) {
          const disposition = classifySteeringIntent(cleanText);
          const res = await steerAutonomousAgent(disposition, payload);
          if (res.appliedMode === "no_active_run" && disposition !== "abort") {
            if (useAutonomous) {
              await runAutonomousAgent(payload);
            } else {
              await submitUserTurn(payload, []);
            }
          }
        } else if (useAutonomous) {
          await runAutonomousAgent(payload);
        } else {
          await submitUserTurn(payload, []);
        }
      } catch {
        // Rust side emits heymoss://chat-stream error events directly to the stage/orb
      }
    })();
  };

  const cycleExecutionMode = () => {
    const order: Array<ExecutionMode | "default"> = [
      "default",
      "host_native",
      "virtual_stage",
    ];
    const next =
      order[(order.indexOf(overrideMode) + 1) % order.length] ?? "default";
    setOverrideMode(next);
  };

  const modeLabel =
    overrideMode === "default"
      ? msg.commandBar.modeAuto
      : overrideMode === "host_native"
        ? msg.commandBar.modeHost
        : msg.commandBar.modeVirtual;

  return (
    <div
      className="spotlight-stage"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <div className="spotlight-stack" ref={stageRef}>
        <div
          className={[
            "spotlight-glass-pill",
            isMultiline ? "expanded" : "",
            hasPayload ? "has-text" : "",
            dragOver ? "drag-over" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          <div className="spotlight-main-row">
            <div
              className="spotlight-brand-anchor"
              data-tauri-drag-region
              title="HeyMoss"
            >
              <BrandWispMark size={24} />
            </div>

            <textarea
              ref={inputRef}
              className="spotlight-input"
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => void handlePaste(e)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void handleSend();
                }
              }}
              placeholder={
                isAgentBusy && attachments.length === 0
                  ? msg.commandBar.steerPlaceholder
                  : msg.commandBar.placeholder
              }
            />

            <div className="spotlight-actions">
              <button
                type="button"
                className="spotlight-circle-btn mic"
                onClick={() => void triggerVoiceFromUi()}
                title={msg.commandBar.switchToVoice}
                aria-label={msg.commandBar.switchToVoice}
              >
                <MicIcon size={15} />
              </button>
              <button
                type="button"
                className={`spotlight-circle-btn send ${hasPayload ? "ready" : ""}`}
                disabled={sending || !hasPayload}
                onClick={() => void handleSend()}
                title={
                  isAgentBusy && attachments.length === 0
                    ? msg.commandBar.steerSend
                    : msg.commandBar.send
                }
                aria-label={msg.commandBar.send}
              >
                <ArrowUpIcon size={15} />
              </button>
            </div>
          </div>

          {attachments.length > 0 && (
            <div className="spotlight-attachments">
              {attachments.map((att, idx) => (
                <div key={att.id} className="spotlight-att-chip">
                  <img
                    src={`data:${att.mimeType};base64,${att.base64Data}`}
                    alt="attachment"
                  />
                  <span>
                    img_{idx + 1}.{att.mimeType.split("/")[1]}
                  </span>
                  <button
                    type="button"
                    className="spotlight-att-remove"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                    }
                    aria-label="Remove attachment"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Floating Frameless Micro-Meta Line below the Pill */}
        <div className="spotlight-subbar" data-tauri-drag-region>
          <div className="spotlight-sub-left">
            {targetApp?.privacyLocked ? (
              <span className="spotlight-meta-item locked">
                🔒 {msg.commandBar.targetLocked}
              </span>
            ) : targetApp?.appName ? (
              <span
                className="spotlight-meta-item target"
                title={targetApp.windowTitle || targetApp.appName}
              >
                <span className="spotlight-meta-dot" aria-hidden="true" />
                {targetApp.appName}
              </span>
            ) : null}

            {(targetApp?.privacyLocked || targetApp?.appName) && (
              <span className="spotlight-meta-sep" aria-hidden="true">
                ·
              </span>
            )}

            <button
              type="button"
              className={`spotlight-meta-link ${overrideMode !== "default" ? "active" : ""}`}
              onClick={cycleExecutionMode}
              title={msg.commandBar.cycleModeHint}
            >
              {modeLabel}
            </button>

            <span className="spotlight-meta-sep" aria-hidden="true">
              ·
            </span>

            <button
              type="button"
              className={`spotlight-meta-link ${autonomousMode ? "active" : ""}`}
              onClick={() => setAutonomousMode((v) => !v)}
            >
              {autonomousMode
                ? msg.commandBar.multiStep
                : msg.commandBar.singleStep}
            </button>
          </div>

          <button
            type="button"
            className="spotlight-esc-hint"
            onClick={() => void hideDesktopWindow("command-bar")}
            title={msg.commandBar.close}
          >
            Esc
          </button>
        </div>
      </div>
    </div>
  );
}
