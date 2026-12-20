import React, { useMemo, useState } from "react";
import {
  ensureSavedModelProfiles,
  type HeyMossConfig,
  type OrbState,
} from "@heymoss/shared";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CommandIcon,
  CpuModelIcon,
  EyeOffIcon,
  HistoryClockIcon,
  MicIcon,
  MoonSleepIcon,
  PowerIcon,
  SettingsIcon,
  StopSquareIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "../../components/Icons";
import { openDesktopWindow, openSettingsTab } from "../../bridge";
import type { UiMessages } from "../../i18n";

interface Props {
  config: HeyMossConfig;
  orbState: OrbState;
  msg: UiMessages;
  onClose: () => void;
  onToggleAutoListen: () => void;
  onToggleSilentMode: () => void;
  onToggleVisionShield: () => void;
  onTogglePrivacyLock: () => void;
  onSwitchModel: (profileId: string, profileName: string) => void;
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
  onToggleVisionShield,
  onTogglePrivacyLock,
  onSwitchModel,
  onOpenCommandBar,
  onEmergencyStop,
  onQuit,
}: Props): React.ReactElement {
  const [view, setView] = useState<"main" | "models">("main");

  const isMuted = config.outputMode === "silent_hud";
  const isAutoListen = config.voiceEngine.startupMode === "auto_listen";
  const isVisionShieldOn = Boolean(config.screenVisionPaused);
  const isPrivacyLocked = orbState === "privacy_locked";

  const normalizedRouting = useMemo(
    () => ensureSavedModelProfiles(config.modelRouting, msg.models.customName),
    [config.modelRouting, msg.models.customName],
  );
  const savedProfiles = normalizedRouting.savedProfiles;
  const activeProfile =
    savedProfiles.find((p) => p.id === normalizedRouting.activeProfileId) ??
    savedProfiles[0];

  if (view === "models") {
    return (
      <div
        className="orb-context-menu"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="ctx-item ctx-back-item"
          onClick={() => setView("main")}
        >
          <span className="ctx-item-leading">
            <ChevronLeftIcon size={13} />
            <span>{msg.orb.ctxSwitchModel}</span>
          </span>
          <span className="ctx-count-pill mono">{savedProfiles.length}</span>
        </button>
        <div className="ctx-divider" />
        <div className="ctx-model-list">
          {savedProfiles.map((profile) => {
            const isSelected = profile.id === activeProfile?.id;
            return (
              <button
                key={profile.id}
                type="button"
                className={`ctx-item ctx-model-item ${isSelected ? "selected" : ""}`}
                onClick={() => {
                  onClose();
                  if (!isSelected) {
                    onSwitchModel(profile.id, profile.name);
                  }
                }}
              >
                <span className="ctx-model-text">
                  <span className="ctx-model-name">{profile.name}</span>
                  <span className="ctx-model-id mono">{profile.model}</span>
                </span>
                {isSelected && <CheckIcon size={12} />}
              </button>
            );
          })}
        </div>
        <div className="ctx-divider" />
        <button
          type="button"
          className="ctx-item"
          onClick={() => {
            onClose();
            void openSettingsTab("models");
          }}
        >
          <span>{msg.orb.ctxManageModels}</span>
          <SettingsIcon size={13} />
        </button>
      </div>
    );
  }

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
        className={`ctx-item ${isVisionShieldOn ? "selected" : ""}`}
        onClick={() => {
          onClose();
          onToggleVisionShield();
        }}
      >
        <span>
          {isVisionShieldOn
            ? msg.orb.ctxVisionShieldOff
            : msg.orb.ctxVisionShieldOn}
        </span>
        <EyeOffIcon size={13} />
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
        className="ctx-item ctx-model-trigger"
        onClick={() => setView("models")}
        title={activeProfile ? `${activeProfile.name} (${activeProfile.model})` : msg.orb.ctxSwitchModel}
      >
        <span className="ctx-item-leading">
          <CpuModelIcon size={13} />
          <span className="ctx-model-trigger-name">
            {activeProfile ? activeProfile.name : msg.orb.ctxSwitchModel}
          </span>
        </span>
        <ChevronRightIcon size={13} />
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
          void openSettingsTab("memory");
        }}
      >
        <span>{msg.orb.ctxHistory}</span>
        <HistoryClockIcon size={13} />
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
