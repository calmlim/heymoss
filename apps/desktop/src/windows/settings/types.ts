import type React from "react";
import type {
  AppLanguage,
  AuditEntry,
  CostPreset,
  HeyMossConfig,
  HeyMossSkill,
  LlmProviderId,
  ProviderPreset,
} from "@heymoss/shared";
import type { OrbThemeMetadata } from "@heymoss/orb-engine";
import type {
  ConnectionTestResponse,
  ModelListResponse,
  SystemPermissionCheck,
} from "../../bridge";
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
  | "security";

export const PRIMARY_COMPANION_FORMS = [
  "mist-wisp",
  "obsidian-sprite",
  "celadon-spirit",
  "minimal-halo",
] as const;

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
  activePreset: ProviderPreset;
  activeProviderDisplayName: string;
  activeVaultBadgeLabel: string;
  activeVaultSavedLabel: string;
  hasStoredKey: boolean;
  apiKeyDraft: string;
  setApiKeyDraft: React.Dispatch<React.SetStateAction<string>>;
  testing: boolean;
  testResult: ConnectionTestResponse | null;
  fetchingModels: boolean;
  modelListResult: ModelListResponse | null;
  setModelListResult: React.Dispatch<React.SetStateAction<ModelListResponse | null>>;
  modelFilter: string;
  setModelFilter: React.Dispatch<React.SetStateAction<string>>;
  handleSelectProvider: (providerId: LlmProviderId) => Promise<void>;
  handleSaveKey: () => Promise<void>;
  handleDeleteKey: () => Promise<void>;
  handleFetchModels: () => Promise<void>;
  handleTestConnection: () => Promise<void>;
  handleCostPresetChange: (preset: CostPreset, label: string) => Promise<void>;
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
