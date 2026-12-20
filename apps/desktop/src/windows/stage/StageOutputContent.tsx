import React from "react";
import type { AmbientStageDirective } from "@heymoss/shared";
import { MicIcon } from "../../components/Icons";
import { MarkdownRenderer } from "../../components/MarkdownRenderer";
import type { StageBackdropTone } from "../../bridge";
import type { UiMessages } from "../../i18n";
import type { NormalizedStageVisualStyle } from "./stageLogic";

interface Props {
  presentation: AmbientStageDirective;
  visualStyle: NormalizedStageVisualStyle;
  renderedText: string;
  isStreaming: boolean;
  isErrorStage: boolean;
  pinned: boolean;
  pauseTimer: boolean;
  progressRatio: number;
  isFramelessSurface: boolean;
  customTextColor?: string;
  backdropTone: StageBackdropTone;
  hasMoreScroll: boolean;
  canvasScrollRef: React.RefObject<HTMLDivElement | null>;
  editorialScrollRef: React.RefObject<HTMLDivElement | null>;
  onEditorialScroll: () => void;
  onOpenModels: () => void;
  traceOpen: boolean;
  traceLines: string[];
  replyOpen: boolean;
  followUpText: string;
  onFollowUpChange: (val: string) => void;
  onInputFocusChange: (focused: boolean) => void;
  followUpImeHandlers: React.InputHTMLAttributes<HTMLInputElement>;
  onTriggerVoice: () => void;
  msg: UiMessages;
}

export function StageOutputContent({
  presentation,
  visualStyle,
  renderedText,
  isStreaming,
  isErrorStage,
  pinned,
  pauseTimer,
  progressRatio,
  isFramelessSurface,
  customTextColor,
  backdropTone,
  hasMoreScroll,
  canvasScrollRef,
  editorialScrollRef,
  onEditorialScroll,
  onOpenModels,
  traceOpen,
  traceLines,
  replyOpen,
  followUpText,
  onFollowUpChange,
  onInputFocusChange,
  followUpImeHandlers,
  onTriggerVoice,
  msg,
}: Props): React.ReactElement {
  const showProgressBar =
    presentation.autoDismiss &&
    presentation.durationMs > 0 &&
    !isStreaming &&
    !pinned;

  return (
    <>
      {visualStyle === "pill" && (
        <div className="skydive-pill-row">
          <div className="skydive-pill-bubble">
            <span
              className={`skydive-pill-dot tone-${presentation.tone}`}
              aria-hidden="true"
            />
            <div className="skydive-pill-content">
              <MarkdownRenderer content={renderedText} className="skydive-pill-md" />
              {isStreaming && (
                <span className="spatial-stream-caret" aria-hidden="true" />
              )}
            </div>
            {showProgressBar && (
              <div className="spatial-hairline-track pill-track">
                <div
                  className={`spatial-hairline-fill ${pauseTimer ? "paused" : ""}`}
                  style={{ width: `${Math.round(progressRatio * 100)}%` }}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {visualStyle === "canvas_text" && (
        <div
          ref={canvasScrollRef}
          className={[
            "spatial-canvas-text",
            isFramelessSurface ? "surface-frameless" : "",
            customTextColor ? "has-custom-text-color" : `backdrop-${backdropTone}`,
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {presentation.title && (
            <div className="spatial-canvas-kicker">{presentation.title}</div>
          )}
          <MarkdownRenderer content={renderedText} className="spatial-canvas-md" />
          {isStreaming && (
            <span className="spatial-stream-caret" aria-hidden="true" />
          )}
          {showProgressBar && (
            <div
              className={`spatial-hairline-track canvas-track backdrop-${backdropTone}`}
            >
              <div
                className={`spatial-hairline-fill ${pauseTimer ? "paused" : ""}`}
                style={{ width: `${Math.round(progressRatio * 100)}%` }}
              />
            </div>
          )}
        </div>
      )}

      {visualStyle === "editorial" && (
        <div className="spatial-editorial-frame">
          <div
            ref={editorialScrollRef}
            onScroll={onEditorialScroll}
            className={`spatial-editorial-sheet ${isFramelessSurface ? "surface-frameless" : ""}`}
          >
            {presentation.title && (
              <div className="spatial-editorial-title">{presentation.title}</div>
            )}
            <MarkdownRenderer content={renderedText} />
            {isStreaming && (
              <span className="spatial-stream-caret" aria-hidden="true" />
            )}
            {isErrorStage && (
              <div className="ambient-error-cta" style={{ padding: "10px 0 0" }}>
                <button
                  type="button"
                  className="ambient-cta-btn"
                  onClick={onOpenModels}
                >
                  {msg.orb.fixOpenModels}
                </button>
              </div>
            )}
            {showProgressBar && (
              <div className="spatial-hairline-track editorial-track">
                <div
                  className={`spatial-hairline-fill ${pauseTimer ? "paused" : ""}`}
                  style={{ width: `${Math.round(progressRatio * 100)}%` }}
                />
              </div>
            )}
          </div>
          {hasMoreScroll && (
            <div className="spatial-scroll-fade" aria-hidden="true">
              <span>{msg.stage.scrollMoreHint}</span>
            </div>
          )}
        </div>
      )}

      {visualStyle === "toast" && (
        <div className="spatial-toast-strip">
          <span className="spatial-toast-dot" />
          <MarkdownRenderer content={renderedText} />
          {isStreaming && (
            <span className="spatial-stream-caret" aria-hidden="true" />
          )}
        </div>
      )}

      {traceOpen && traceLines.length > 0 && (
        <div className="spatial-hover-drawer">
          {traceLines.map((line, idx) => (
            <div key={`${idx}-${line.slice(0, 12)}`} className="ambient-trace-line">
              {line}
            </div>
          ))}
        </div>
      )}

      {replyOpen && (
        <div className="spatial-hover-reply">
          <input
            type="text"
            autoFocus
            className="spatial-reply-input"
            value={followUpText}
            placeholder={msg.stage.followUpPlaceholder}
            onFocus={() => onInputFocusChange(true)}
            onBlur={() => onInputFocusChange(false)}
            onChange={(e) => onFollowUpChange(e.target.value)}
            {...followUpImeHandlers}
          />
          <button
            type="button"
            className="spatial-micro-btn"
            onClick={onTriggerVoice}
            title={msg.orb.dockMicStart}
          >
            <MicIcon size={12} />
          </button>
        </div>
      )}
    </>
  );
}
