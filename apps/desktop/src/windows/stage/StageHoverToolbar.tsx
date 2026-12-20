import React from "react";
import {
  CheckIcon,
  CloseIcon,
  CommandIcon,
  CopyIcon,
  HistoryClockIcon,
  MicIcon,
  PinIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "../../components/Icons";
import type { UiMessages } from "../../i18n";

interface ToolbarProps {
  revealChrome: boolean;
  msg: UiMessages;
  traceLinesCount: number;
  traceOpen: boolean;
  replyOpen: boolean;
  isReadingAloud: boolean;
  pinned: boolean;
  copied: boolean;
  onToggleTrace: () => void;
  onToggleReply: () => void;
  onTriggerVoice: () => void;
  onToggleReadAloud: () => void;
  onTogglePin: () => void;
  onCopy: () => void;
  onOpenHistory: () => void;
  onDismiss: () => void;
}

export function StageHoverToolbar({
  revealChrome,
  msg,
  traceLinesCount,
  traceOpen,
  replyOpen,
  isReadingAloud,
  pinned,
  copied,
  onToggleTrace,
  onToggleReply,
  onTriggerVoice,
  onToggleReadAloud,
  onTogglePin,
  onCopy,
  onOpenHistory,
  onDismiss,
}: ToolbarProps): React.ReactElement {
  return (
    <div
      className={`spatial-hover-bar ${revealChrome ? "visible" : ""}`}
      role="toolbar"
    >
      {traceLinesCount > 0 && (
        <button
          type="button"
          className={`spatial-micro-pill ${traceOpen ? "active" : ""}`}
          onClick={onToggleTrace}
        >
          {msg.orb.stepsCompleted(traceLinesCount)}
        </button>
      )}
      <button
        type="button"
        className={`spatial-micro-btn ${replyOpen ? "active" : ""}`}
        onClick={onToggleReply}
        title={msg.stage.followUpPlaceholder}
      >
        <CommandIcon size={12} />
      </button>
      <button
        type="button"
        className="spatial-micro-btn"
        onClick={onTriggerVoice}
        title={msg.orb.dockMicStart}
      >
        <MicIcon size={12} />
      </button>
      <button
        type="button"
        className={`spatial-micro-btn ${isReadingAloud ? "active" : ""}`}
        onClick={onToggleReadAloud}
        title={isReadingAloud ? msg.stage.stopReading : msg.stage.readAloud}
      >
        {isReadingAloud ? <VolumeOffIcon size={12} /> : <VolumeOnIcon size={12} />}
      </button>
      <button
        type="button"
        className={`spatial-micro-btn ${pinned ? "active" : ""}`}
        onClick={onTogglePin}
        title={msg.stage.pinHint}
      >
        <PinIcon size={12} />
      </button>
      <button
        type="button"
        className="spatial-micro-btn"
        onClick={onCopy}
        title={msg.orb.copy}
      >
        {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />}
      </button>
      <button
        type="button"
        className="spatial-micro-btn"
        onClick={onOpenHistory}
        title={msg.stage.openHistory}
      >
        <HistoryClockIcon size={12} />
      </button>
      <button
        type="button"
        className="spatial-micro-btn"
        onClick={onDismiss}
        title="Esc"
      >
        <CloseIcon size={12} />
      </button>
    </div>
  );
}
