import React from "react";
import type { HeyMossConfig, OrbState } from "@heymoss/shared";
import {
  CommandIcon,
  MicIcon,
  MoonSleepIcon,
  PowerIcon,
  SettingsIcon,
  StopSquareIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "../../components/Icons";
import { openDesktopWindow } from "../../bridge";
import type { UiMessages } from "../../i18n";

interface Props {
  config: HeyMossConfig;
  orbState: OrbState;
  msg: UiMessages;
  onClose: () => void;
  onToggleAutoListen: () => void;
  onToggleSilentMode: () => void;
  onTogglePrivacyLock: () => void;
  onOpenCommandBar: () => void;
  onEmergencyStop: () => void;
  onQuit: () => void;
}

export function OrbContextMenu({
  config,
  orbState,
  msg,
  onClose,
  onToggleAutoListen,
  onToggleSilentMode,
  onTogglePrivacyLock,
  onOpenCommandBar,
  onEmergencyStop,
  onQuit,
}: Props): React.ReactElement {
  const isMuted = config.outputMode === "silent_hud";
  const isAutoListen = config.voiceEngine.startupMode === "auto_listen";
  const isPrivacyLocked = orbState === "privacy_locked";

  return (
    <div
      className="orb-context-menu"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`ctx-item ${isAutoListen ? "selected" : ""}`}
        onClick={() => {
          onClose();
          onToggleAutoListen();
        }}
      >
        <span>
          {isAutoListen ? msg.orb.ctxAutoListenOff : msg.orb.ctxAutoListenOn}
        </span>
        <MicIcon size={13} />
      </button>
      <button
        type="button"
        className={`ctx-item ${!isMuted ? "selected" : ""}`}
        onClick={() => {
          onClose();
          onToggleSilentMode();
        }}
      >
        <span>{isMuted ? msg.orb.ctxSilentOff : msg.orb.ctxSilentOn}</span>
        {isMuted ? <VolumeOnIcon size={13} /> : <VolumeOffIcon size={13} />}
      </button>
      <button
        type="button"
        className={`ctx-item ${isPrivacyLocked ? "selected" : ""}`}
        onClick={() => {
          onClose();
          onTogglePrivacyLock();
        }}
      >
        <span>
          {isPrivacyLocked ? msg.orb.ctxPrivacyOff : msg.orb.ctxPrivacyOn}
        </span>
        <MoonSleepIcon size={13} />
      </button>
      <div className="ctx-divider" />
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          onClose();
          onOpenCommandBar();
        }}
      >
        <span>{msg.orb.dockCommand}</span>
        <CommandIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          onClose();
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
          onClose();
          onEmergencyStop();
        }}
      >
        <span>{msg.orb.dockStop}</span>
        <StopSquareIcon size={12} />
      </button>
      <div className="ctx-divider" />
      <button
        type="button"
        className="ctx-item danger"
        onClick={() => {
          onClose();
          onQuit();
        }}
      >
        <span>{msg.orb.ctxQuit}</span>
        <PowerIcon size={13} />
      </button>
    </div>
  );
}
