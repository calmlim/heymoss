import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  classifySteeringIntent,
  createDefaultConfig,
  type ExecutionMode,
  type ImageAttachment,
  type HeyMossConfig,
  type OrbState,
} from "@heymoss/shared";
import { ArrowUpIcon, BrandWispMark, MicIcon } from "../components/Icons";
import { useImeSafeEnter } from "../hooks/useImeSafeEnter";
import { applyDocumentLocale, getMessages } from "../i18n";
import {
  getActiveTargetApp,
  hideDesktopWindow,
  listenConfigUpdated,
  listenOrbState,
  listenTargetApp,
  loadAppConfig,
  resizeCommandBar,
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

function parseSlashExecutionPrefix(raw: string): {
  mode?: ExecutionMode;
  cleanText: string;
} {
  const leadTrimmed = raw.trimStart();
  const match = leadTrimmed.match(/^\/(host|virtual|auto)(?:\s+([\s\S]*))?$/);
  if (match && match[1]) {
    const keyword = match[1];
    const remainder = (match[2] ?? "").trim();
    const mode: ExecutionMode =
      keyword === "host"
        ? "host_native"
        : keyword === "virtual"
          ? "virtual_stage"
          : "auto";
    // Show mode badge as soon as user types `/host ` (with space) or any follow-up text
    if (leadTrimmed.length > keyword.length + 1) {
      return { mode, cleanText: remainder };
    }
    return { cleanText: "" };
  }
  return { cleanText: raw.trim() };
}

export function CommandBarWindow(): React.ReactElement {
  const previewDemo = useMemo(
    () =>
      import.meta.env.DEV
        ? new URLSearchParams(window.location.search).get("demo")
        : null,
    [],
  );

  const [config, setConfig] = useState<HeyMossConfig>(() => createDefaultConfig());
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<ImageAttachment[]>([]);
  const [agentOrbState, setAgentOrbState] = useState<OrbState>("idle");
  const [targetApp, setTargetApp] = useState<ActiveTargetAppInfo | null>(() =>
    import.meta.env.DEV && previewDemo === "preview"
      ? {
          appName: "Antigravity",
          windowTitle: "OpenAstra",
          bundleOrProcess: "com.google.antigravity",
          privacyLocked: false,
        }
      : null,
  );
  const [sending, setSending] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [isMultiline, setIsMultiline] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const pillRef = useRef<HTMLDivElement | null>(null);
  const lastWindowHRef = useRef<number>(0);

  const msg = useMemo(() => getMessages(config.language), [config.language]);

  useEffect(() => {
    applyDocumentLocale(config.language);
  }, [config.language]);

  const isAgentBusy =
    agentOrbState === "thinking" ||
    agentOrbState === "acting" ||
    agentOrbState === "waiting_approval";
  const parsedInput = useMemo(() => parseSlashExecutionPrefix(text), [text]);
  const slashOverride = parsedInput.mode;
  const hasPayload =
    parsedInput.cleanText.length > 0 || attachments.length > 0;

  const syncWindowHeight = useCallback(() => {
    const pill = pillRef.current;
    if (!pill) return;
    // Reserve generous transparent breathing room (18px top + 22px bottom + 4px guard)
    // so the crisp tight shadow decays to alpha=0 well inside the frameless window edge.
    const desiredH = Math.ceil(pill.getBoundingClientRect().height) + 44;
    const clampedH = Math.max(96, Math.min(296, desiredH));
    if (Math.abs(clampedH - lastWindowHRef.current) >= 2) {
      lastWindowHRef.current = clampedH;
      void resizeCommandBar(clampedH);
    }
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    void loadAppConfig().then(setConfig).catch(() => {});
    if (!(import.meta.env.DEV && previewDemo === "preview")) {
      void getActiveTargetApp().then(setTargetApp).catch(() => {});
    }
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
      window.setTimeout(syncWindowHeight, 24);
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
  }, [previewDemo, syncWindowHeight]);

  // Auto-grow the single-line textarea smoothly and sync native window height
  useLayoutEffect(() => {
    const ta = inputRef.current;
    if (ta) {
      ta.style.height = "0px";
      const nextTaH = Math.max(24, Math.min(126, ta.scrollHeight));
      ta.style.height = `${nextTaH}px`;
      setIsMultiline(nextTaH > 32 || attachments.length > 0);
    }

    syncWindowHeight();
    const timer = window.setTimeout(syncWindowHeight, 32);
    return () => window.clearTimeout(timer);
  }, [text, attachments.length, targetApp, syncWindowHeight]);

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

    const { mode: effectiveOverride, cleanText } =
      parseSlashExecutionPrefix(trimmed);
    if (!cleanText && attachments.length === 0) return;
    setSending(true);

    const payload = {
      turnId: `turn-${Date.now()}`,
      inputChannel: "text" as const,
      text: cleanText,
      attachments: [...attachments],
      overrideExecutionMode: effectiveOverride,
      timestamp: Date.now(),
    };
    const steerNow = isAgentBusy && attachments.length === 0 && Boolean(cleanText);

    // Immediately clear and hide the command bar BEFORE awaiting LLM streaming,
    // so the action feels instantaneous and OS focus returns to the target desktop app.
    setText("");
    setAttachments([]);
    setSending(false);
    await hideDesktopWindow("command-bar");

    void (async () => {
      try {
        if (steerNow) {
          const disposition = classifySteeringIntent(cleanText);
          const res = await steerAutonomousAgent(disposition, payload);
          if (res.appliedMode === "no_active_run" && disposition !== "abort") {
            await submitUserTurn(payload, [], false);
          }
        } else {
          await submitUserTurn(payload, [], false);
        }
      } catch {
        // Rust side emits heymoss://chat-stream error events directly to the stage/orb
      }
    })();
  };

  const imeEnterHandlers = useImeSafeEnter(() => {
    void handleSend();
  });

  const slashModeLabel =
    slashOverride === "host_native"
      ? msg.commandBar.modeHost
      : slashOverride === "virtual_stage"
        ? msg.commandBar.modeVirtual
        : slashOverride === "auto"
          ? msg.commandBar.modeAuto
          : null;

  return (
    <div
      className="spotlight-stage"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          void hideDesktopWindow("command-bar");
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <div
        ref={pillRef}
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
            {...imeEnterHandlers}
            placeholder={
              isAgentBusy && attachments.length === 0
                ? msg.commandBar.steerPlaceholder
                : msg.commandBar.placeholder
            }
          />

          <div className="spotlight-inline-meta">
            {slashModeLabel && (
              <span className="spotlight-inline-chip mode">
                {slashModeLabel}
              </span>
            )}

            {targetApp?.privacyLocked ? (
              <span
                className="spotlight-inline-chip locked"
                title={msg.commandBar.targetLocked}
              >
                🔒 {msg.commandBar.targetLocked}
              </span>
            ) : targetApp?.appName ? (
              <span
                className="spotlight-inline-chip target"
                title={targetApp.windowTitle || targetApp.appName}
              >
                <span className="spotlight-meta-dot" aria-hidden="true" />
                <span className="spotlight-chip-label">{targetApp.appName}</span>
              </span>
            ) : null}
          </div>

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
    </div>
  );
}
