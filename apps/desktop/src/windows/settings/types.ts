import type React from "react";
import type {
  AppLanguage,
  AuditEntry,
  ChatHistoryEntry,
  CostPreset,
  HeyMossConfig,
  HeyMossSkill,
  TokenUsageSummary,
  UserMemoryItem,
} from "@heymoss/shared";
import type { OrbThemeMetadata } from "@heymoss/orb-engine";
import type { SystemPermissionCheck } from "../../bridge";
import {
  SUPPORTED_LOCALES,
  type ResolvedLocale,
  type UiMessages,
} from "../../i18n";

export type SettingsTab =
  | "models"
  | "appearance"
  | "voice"
  | "automation"
  | "memory"
  | "security";

export const STT_LANGUAGE_OPTIONS: Array<[string, string]> =
  SUPPORTED_LOCALES.map((loc) => [loc.code, `${loc.nativeLabel} (${loc.code})`]);

export interface SettingsSharedProps {
  config: HeyMossConfig;
  latestConfigRef: React.MutableRefObject<HeyMossConfig>;
  locale: ResolvedLocale;
  msg: UiMessages;
  persistConfig: (next: HeyMossConfig, toast?: string) => Promise<void>;
  updateConfigDebounced: (next: HeyMossConfig, toast?: string) => void;
  flushDebouncedSave: () => Promise<void>;
  showToast: (text: string, durationMs?: number) => void;
  configuredKeys: string[];
  setConfiguredKeys: React.Dispatch<React.SetStateAction<string[]>>;
}

export interface ModelsTabProps extends SettingsSharedProps {
  activeVaultBadgeLabel: string;
  activeVaultSavedLabel: string;
  handleCostPresetChange: (preset: CostPreset, label: string) => Promise<void>;
  tokenUsage: TokenUsageSummary;
  handleResetTokenUsage: () => Promise<void>;
}

export interface AppearanceTabProps extends SettingsSharedProps {
  themes: OrbThemeMetadata[];
  langOptions: Array<[AppLanguage, string]>;
}

export interface VoiceTabProps extends SettingsSharedProps {
  voiceSttKeyDraft: string;
  setVoiceSttKeyDraft: React.Dispatch<React.SetStateAction<string>>;
  voiceTtsKeyDraft: string;
  setVoiceTtsKeyDraft: React.Dispatch<React.SetStateAction<string>>;
  handlePreviewTts: () => Promise<void>;
}

export interface AutomationTabProps extends SettingsSharedProps {
  isWindowsPlatform: boolean;
  skills: HeyMossSkill[];
  mcpName: string;
  setMcpName: React.Dispatch<React.SetStateAction<string>>;
  mcpCommand: string;
  setMcpCommand: React.Dispatch<React.SetStateAction<string>>;
  mcpArgs: string;
  setMcpArgs: React.Dispatch<React.SetStateAction<string>>;
  refreshAuditAndSkills: () => Promise<void>;
}

export interface MemoryTabProps {
  locale: ResolvedLocale;
  msg: UiMessages;
  showToast: (text: string, durationMs?: number) => void;
  chatHistory: ChatHistoryEntry[];
  userMemories: UserMemoryItem[];
  refreshHistoryAndMemories: () => Promise<void>;
}

export interface SecurityTabProps extends SettingsSharedProps {
  systemPermissions: SystemPermissionCheck[];
  missingPermissionsCount: number;
  auditEntries: AuditEntry[];
  setAuditEntries: React.Dispatch<React.SetStateAction<AuditEntry[]>>;
  newBlacklistApp: string;
  setNewBlacklistApp: React.Dispatch<React.SetStateAction<string>>;
  refreshPermissions: (notify?: boolean) => Promise<void>;
  refreshAuditAndSkills: () => Promise<void>;
  getPermissionMeta: (id: string) => { title: string; purpose: string };
  handleOpenPermissionSettings: (permissionId: string) => Promise<void>;
  renderAuditRow: (entry: AuditEntry) => React.ReactElement;
}
