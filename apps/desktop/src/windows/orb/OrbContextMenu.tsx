import React from "react";
import type { HeyMossConfig, OrbState } from "@heymoss/shared";
import type { OrbThemeMetadata } from "@heymoss/orb-engine";
import {
  CheckIcon,
  CommandIcon,
  MicIcon,
  MoonSleepIcon,
  PipIcon,
  SettingsIcon,
  StopSquareIcon,
  VolumeOffIcon,
} from "../../components/Icons";
import { openDesktopWindow } from "../../bridge";
import type { UiMessages } from "../../i18n";
import { QUICK_SKIN_IDS } from "./orbHelpers";

interface Props {
  config: HeyMossConfig;
  orbState: OrbState;
  themes: OrbThemeMetadata[];
  locale: "zh-CN" | "en-US" | "ja-JP";
  msg: UiMessages;
  onClose: () => void;
  onSelectSkin: (skinId: string) => void;
  onToggleClickAction: () => void;
  onToggleAutoListen: () => void;
  onToggleSilentMode: () => void;
  onTogglePrivacyLock: () => void;
  onOpenCommandBar: () => void;
  onEmergencyStop: () => void;
}

export function OrbContextMenu({
  config,
  orbState,
  themes,
  locale,
  msg,
  onClose,
  onSelectSkin,
  onToggleClickAction,
  onToggleAutoListen,
  onToggleSilentMode,
  onTogglePrivacyLock,
  onOpenCommandBar,
  onEmergencyStop,
}: Props): React.ReactElement {
  return (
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
            onClick={() => onSelectSkin(id)}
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
          onClose();
          onToggleClickAction();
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
          onClose();
          onToggleAutoListen();
        }}
      >
        <span>
          {config.voiceEngine.startupMode === "auto_listen"
            ? msg.orb.ctxAutoListenOff
            : msg.orb.ctxAutoListenOn}
        </span>
        <MicIcon size={13} />
      </button>
      <button
        type="button"
        className="ctx-item"
        onClick={() => {
          onClose();
          onToggleSilentMode();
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
          onClose();
          onTogglePrivacyLock();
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
    </div>
  );
}
