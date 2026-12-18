import React from "react";
import {
  CommandIcon,
  MicIcon,
  PipIcon,
  SettingsIcon,
  StopSquareIcon,
} from "../../components/Icons";
import { openDesktopWindow } from "../../bridge";
import type { UiMessages } from "../../i18n";

interface Props {
  placement: "top" | "bottom";
  isListening: boolean;
  msg: UiMessages;
  onToggleVoice: () => void;
  onOpenCommandBar: () => void;
  onEmergencyStop: () => void;
}

export function OrbQuickDock({
  placement,
  isListening,
  msg,
  onToggleVoice,
  onOpenCommandBar,
  onEmergencyStop,
}: Props): React.ReactElement {
  return (
    <div
      className={`micro-pill-dock pos-${placement}`}
      role="toolbar"
      aria-label="HeyMoss actions"
    >
      <button
        type="button"
        className={`micro-dock-btn ${isListening ? "active" : ""}`}
        onClick={onToggleVoice}
        title={isListening ? msg.orb.dockMicStop : msg.orb.dockMicStart}
      >
        <MicIcon size={14} />
      </button>
      <button
        type="button"
        className="micro-dock-btn"
        onClick={onOpenCommandBar}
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
        onClick={onEmergencyStop}
        title={msg.orb.dockStop}
      >
        <StopSquareIcon size={13} />
      </button>
    </div>
  );
}
