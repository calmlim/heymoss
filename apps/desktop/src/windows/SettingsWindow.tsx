import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getSharedOrbRegistry } from "@heymoss/orb-engine";
import {
  createBudgetPolicyForPreset,
  createDefaultConfig,
  createEmptyTokenUsageSummary,
  type AppLanguage,
  type AuditEntry,
  type ChatHistoryEntry,
  type CostPreset,
  type HeyMossConfig,
  type HeyMossSkill,
  type TokenUsageSummary,
  type UserMemoryItem,
} from "@heymoss/shared";
import {
  BrandWispMark,
  HistoryClockIcon,
  PuzzleSkillsIcon,
  RouterGridIcon,
  ShieldAuditIcon,
  SparkleOrbIcon,
  VoiceWaveIcon,
} from "../components/Icons";
import {
  SUPPORTED_LOCALES,
  applyDocumentLocale,
  getMessages,
  resolveLocale,
} from "../i18n";
import { StreamingSpeechPlayer } from "../voice/voiceEngine";
import { OnboardingWizard } from "./OnboardingWizard";
import { AppearanceTab } from "./settings/AppearanceTab";
import { AutomationTab } from "./settings/AutomationTab";
import { MemoryTab } from "./settings/MemoryTab";
import { ModelsTab } from "./settings/ModelsTab";
import { SecurityTab } from "./settings/SecurityTab";
import { VoiceTab } from "./settings/VoiceTab";
import type { SettingsTab } from "./settings/types";
import {
  checkForAppUpdate,
  getAuditTimeline,
  getChatHistory,
  getRuntimeBootstrap,
  getSystemPermissions,
  getTokenUsageSummary,
  isTauriRuntime,
  listConfiguredProviders,
  listSkills,
  listUserMemories,
  listenConfigUpdated,
  listenHistoryUpdated,
  listenMemoriesUpdated,
  listenSettingsTab,
  listenUsageUpdated,
  loadAppConfig,
  openExternalUrl,
  openPermissionSettings,
  resetTokenUsage,
  saveAppConfig,
  saveProviderSecret,
  subscribeAsync,
  type AppUpdateInfo,
  type RuntimeBootstrapInfo,
  type SystemPermissionCheck,
} from "../bridge";

function mapExternalSettingsTab(raw: string | null | undefined): SettingsTab {
  switch (raw) {
    case "models":
      return "models";
    case "appearance":
    case "overview":
    case "companion":
      return "appearance";
    case "voice":
      return "voice";
    case "automation":
    case "execution":
    case "mcp_skills":
      return "automation";
    case "memory":
    case "history":
      return "memory";
    case "security":
      return "security";
    default:
      return "models";
  }
}

function resolveInitialTab(): SettingsTab {
  if (!isTauriRuntime() && typeof window !== "undefined") {
    const param = new URLSearchParams(window.location.search).get("tab");
    if (param) return mapExternalSettingsTab(param);
  }
  return "models";
}

export function SettingsWindow(): React.ReactElement {
  const registry = useMemo(() => getSharedOrbRegistry(), []);
  const themes = useMemo(() => registry.list(), [registry]);

  const [tab, setTab] = useState<SettingsTab>(() => resolveInitialTab());
  const [config, setConfig] = useState<HeyMossConfig>(() =>
    createDefaultConfig(),
  );
  const [bootstrap, setBootstrap] = useState<RuntimeBootstrapInfo | null>(null);
  const [systemPermissions, setSystemPermissions] = useState<
    SystemPermissionCheck[]
  >([]);
  const [configuredKeys, setConfiguredKeys] = useState<string[]>([]);
  const [voiceSttKeyDraft, setVoiceSttKeyDraft] = useState("");
  const [voiceTtsKeyDraft, setVoiceTtsKeyDraft] = useState("");
  const [statusBanner, setStatusBanner] = useState<string>("");
  const [newBlacklistApp, setNewBlacklistApp] = useState("");
  const [mcpName, setMcpName] = useState("");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState(
    "-y @modelcontextprotocol/server-filesystem",
  );
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [skills, setSkills] = useState<HeyMossSkill[]>([]);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [chatHistory, setChatHistory] = useState<ChatHistoryEntry[]>([]);
  const [userMemories, setUserMemories] = useState<UserMemoryItem[]>([]);
  const [tokenUsage, setTokenUsage] = useState<TokenUsageSummary>(() =>
    createEmptyTokenUsageSummary(),
  );
  const [showOnboarding, setShowOnboarding] = useState(false);
  const previewPlayer = useMemo(() => new StreamingSpeechPlayer(), []);

  const bannerTimerRef = useRef<number | null>(null);
  const saveDebounceRef = useRef<number | null>(null);
  const latestConfigRef = useRef<HeyMossConfig>(config);
  latestConfigRef.current = config;

  const locale = resolveLocale(config.language);
  const msg = useMemo(() => getMessages(config.language), [config.language]);

  useEffect(() => {
    applyDocumentLocale(config.language);
  }, [config.language]);

  const showToast = useCallback((text: string, durationMs = 2500) => {
    if (bannerTimerRef.current !== null) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    setStatusBanner(text);
    if (text) {
      bannerTimerRef.current = window.setTimeout(() => {
        bannerTimerRef.current = null;
        setStatusBanner("");
      }, durationMs);
    }
  }, []);

  const flushDebouncedSave = useCallback(async () => {
    if (saveDebounceRef.current !== null) {
      window.clearTimeout(saveDebounceRef.current);
      saveDebounceRef.current = null;
      await saveAppConfig(latestConfigRef.current);
    }
  }, []);

  const persistConfig = useCallback(
    async (next: HeyMossConfig, toast?: string) => {
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        saveDebounceRef.current = null;
      }
      latestConfigRef.current = next;
      setConfig(next);
      await saveAppConfig(next);
      if (toast) showToast(toast);
    },
    [showToast],
  );

  // Debounced text-input persistence to avoid disk writes on every keystroke
  const updateConfigDebounced = useCallback((next: HeyMossConfig) => {
    latestConfigRef.current = next;
    setConfig(next);
    if (saveDebounceRef.current !== null) {
      window.clearTimeout(saveDebounceRef.current);
    }
    saveDebounceRef.current = window.setTimeout(() => {
      saveDebounceRef.current = null;
      void saveAppConfig(latestConfigRef.current);
    }, 420);
  }, []);

  const refreshAuditAndSkills = useCallback(async () => {
    const [entries, savedSkills] = await Promise.all([
      getAuditTimeline(),
      listSkills(),
    ]);
    setAuditEntries(entries);
    setSkills(savedSkills);
  }, []);

  const refreshHistoryAndMemories = useCallback(async () => {
    const [history, memories] = await Promise.all([
      getChatHistory().catch(() => []),
      listUserMemories().catch(() => []),
    ]);
    setChatHistory(history);
    setUserMemories(memories);
  }, []);

  const refreshTokenUsage = useCallback(async () => {
    try {
      const summary = await getTokenUsageSummary();
      setTokenUsage(summary);
    } catch {
      // keep previous snapshot
    }
  }, []);

  const handleResetTokenUsage = useCallback(async () => {
    try {
      const next = await resetTokenUsage();
      setTokenUsage(next);
      showToast(msg.usage.resetDoneToast);
    } catch {
      // ignore
    }
  }, [msg.usage.resetDoneToast, showToast]);

  const refreshPermissions = useCallback(
    async (announce = false) => {
      const [boot, perms] = await Promise.all([
        getRuntimeBootstrap().catch(() => null),
        getSystemPermissions().catch(() => []),
      ]);
      if (boot) setBootstrap(boot);
      if (perms.length > 0) {
        setSystemPermissions(perms);
        if (announce) {
          const missing = perms.filter(
            (p) => p.requiresOsGrant && !p.granted,
          ).length;
          showToast(
            missing === 0
              ? msg.security.allGranted
              : msg.security.missingCount(missing),
          );
        }
      }
    },
    [msg.security, showToast],
  );

  useEffect(() => {
    void loadAppConfig()
      .then((loaded) => {
        latestConfigRef.current = loaded;
        setConfig(loaded);
        if (isTauriRuntime() && !loaded.onboardingCompleted) {
          setShowOnboarding(true);
        }
      })
      .catch(() => {});
    void listConfiguredProviders().then(setConfiguredKeys).catch(() => {});
    void refreshPermissions();
    void refreshAuditAndSkills().catch(() => {});
    void refreshHistoryAndMemories().catch(() => {});
    void refreshTokenUsage();

    const onWindowFocus = () => {
      void refreshPermissions();
      void refreshTokenUsage();
    };
    const unlistenCfg = subscribeAsync(() =>
      listenConfigUpdated((updated) => {
        latestConfigRef.current = updated;
        setConfig(updated);
      }),
    );
    const unlistenTab = subscribeAsync(() =>
      listenSettingsTab((targetTab) => {
        setTab(mapExternalSettingsTab(targetTab));
      }),
    );
    const unlistenHistory = subscribeAsync(() =>
      listenHistoryUpdated(() => {
        void refreshHistoryAndMemories();
      }),
    );
    const unlistenMemories = subscribeAsync(() =>
      listenMemoriesUpdated(() => {
        void refreshHistoryAndMemories();
      }),
    );
    const unlistenUsage = subscribeAsync(() =>
      listenUsageUpdated(() => {
        void refreshTokenUsage();
      }),
    );
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
      unlistenCfg();
      unlistenTab();
      unlistenHistory();
      unlistenMemories();
      unlistenUsage();
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        void saveAppConfig(latestConfigRef.current);
      }
    };
  }, [
    refreshAuditAndSkills,
    refreshHistoryAndMemories,
    refreshPermissions,
    refreshTokenUsage,
  ]);

  useEffect(() => {
    if (tab === "models") {
      void refreshTokenUsage();
    }
    if (tab === "security") {
      void refreshPermissions();
    }
    if (tab === "automation" || tab === "security") {
      void refreshAuditAndSkills().catch(() => {});
    }
    if (tab === "memory") {
      void refreshHistoryAndMemories().catch(() => {});
    }
  }, [
    tab,
    refreshAuditAndSkills,
    refreshHistoryAndMemories,
    refreshPermissions,
    refreshTokenUsage,
  ]);

  const isSystemKeychain =
    (config.secretStorageMode ?? "local_encrypted") === "system_keychain";
  const activeVaultSavedLabel = isSystemKeychain
    ? msg.models.keychainSaved
    : msg.models.localVaultSaved;
  const activeVaultBadgeLabel = isSystemKeychain
    ? msg.models.keychainBadge
    : msg.models.localVaultBadge;

  const isWindowsPlatform = bootstrap?.platformName === "windows";

  const handleCostPresetChange = async (preset: CostPreset, label: string) => {
    await persistConfig(
      {
        ...latestConfigRef.current,
        costPolicy: createBudgetPolicyForPreset(preset),
      },
      label,
    );
  };

  const handlePreviewTts = async () => {
    await flushDebouncedSave();
    const curVoice = latestConfigRef.current.voiceEngine;
    if (curVoice.ttsMode === "openai_compatible" && voiceTtsKeyDraft.trim()) {
      await saveProviderSecret("voice_tts", voiceTtsKeyDraft.trim());
      setVoiceTtsKeyDraft("");
      setConfiguredKeys(await listConfiguredProviders());
    }
    previewPlayer.setErrorHandler((errMsg) => {
      showToast(`TTS ERR · ${errMsg.slice(0, 110)}`, 4000);
    });
    previewPlayer.speakImmediate(msg.companion.previewPhrase, curVoice);
  };

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    icon: React.ReactElement;
  }> = [
    { id: "models", label: msg.nav.models, icon: <RouterGridIcon size={14} /> },
    {
      id: "appearance",
      label: msg.nav.appearance,
      icon: <SparkleOrbIcon size={14} />,
    },
    { id: "voice", label: msg.nav.voice, icon: <VoiceWaveIcon size={14} /> },
    {
      id: "automation",
      label: msg.nav.automation,
      icon: <PuzzleSkillsIcon size={14} />,
    },
    {
      id: "memory",
      label: msg.nav.memory,
      icon: <HistoryClockIcon size={14} />,
    },
    {
      id: "security",
      label: msg.nav.security,
      icon: <ShieldAuditIcon size={14} />,
    },
  ];

  const renderAuditRow = (entry: AuditEntry) => {
    const dotClass =
      entry.riskLevel === "read_only"
        ? ""
        : entry.riskLevel === "mutating"
          ? "amber"
          : "danger";
    const timeStr = new Date(entry.timestamp).toLocaleTimeString(locale, {
      hour12: false,
    });
    return (
      <div key={entry.id} className="audit-line">
        <div className="audit-line-left">
          <span className={`status-dot ${dotClass}`} />
          <span className="audit-time">{timeStr}</span>
          <span className="audit-tool">{entry.toolName}</span>
          <span className="audit-detail">{entry.resultSummary}</span>
        </div>
        <span className="audit-decision">{entry.decision}</span>
      </div>
    );
  };

  const missingPermissionsCount = systemPermissions.filter(
    (p) => p.requiresOsGrant && !p.granted,
  ).length;

  const getPermissionMeta = (id: string): { title: string; purpose: string } => {
    if (id === "microphone") {
      return { title: msg.overview.micPerm, purpose: msg.security.micPurpose };
    }
    if (id === "speech_recognition") {
      return {
        title: msg.overview.speechPerm,
        purpose: msg.security.speechPurpose,
      };
    }
    if (id === "screen_recording") {
      return {
        title: msg.overview.screenPerm,
        purpose: msg.security.screenPurpose,
      };
    }
    return {
      title: msg.overview.accessPerm,
      purpose: msg.security.accessPurpose,
    };
  };

  const handleOpenPermissionSettings = async (permissionId: string) => {
    try {
      await openPermissionSettings(permissionId);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 3500);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const info = await checkForAppUpdate();
      setUpdateInfo(info);
      if (info.updateAvailable) {
        showToast(msg.nav.updateAvailable(info.latestVersion), 4000);
      } else {
        showToast(msg.nav.upToDate(info.currentVersion), 2400);
      }
    } catch (err) {
      showToast(
        `${msg.nav.updateCheckFailed}: ${err instanceof Error ? err.message : String(err)}`,
        3600,
      );
    } finally {
      setCheckingUpdate(false);
    }
  };

  const langOptions: Array<[AppLanguage, string]> = [
    ["auto", msg.overview.langAuto],
    ...SUPPORTED_LOCALES.map(
      (loc) => [loc.code, loc.nativeLabel] as [AppLanguage, string],
    ),
  ];

  return (
    <div className="settings-layout">
      <aside className="settings-sidebar">
        <div className="brand-header">
          <BrandWispMark size={24} />
          <div>
            <div className="brand-title">HeyMoss</div>
            <div className="brand-sub">Ambient AI</div>
          </div>
        </div>

        <nav className="settings-nav" aria-label="Settings">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${tab === item.id ? "active" : ""}`}
              onClick={() => {
                void flushDebouncedSave();
                setTab(item.id);
              }}
            >
              {item.icon}
              <span>{item.label}</span>
              {item.id === "security" && missingPermissionsCount > 0 && (
                <span className="nav-alert-dot" aria-hidden="true" />
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          {statusBanner && <div className="sidebar-toast">{statusBanner}</div>}
          <button
            type="button"
            className="sidebar-link-btn"
            onClick={() => setShowOnboarding(true)}
          >
            {msg.nav.onboardingBtn}
          </button>
          {updateInfo?.updateAvailable ? (
            <button
              type="button"
              className="sidebar-update-banner"
              onClick={() => void openExternalUrl(updateInfo.releaseUrl)}
              title={updateInfo.notesSummary || updateInfo.releaseUrl}
            >
              {msg.nav.updateAvailable(updateInfo.latestVersion)} ↗
            </button>
          ) : (
            <button
              type="button"
              className="sidebar-link-btn"
              disabled={checkingUpdate}
              onClick={() => void handleCheckUpdate()}
            >
              {checkingUpdate ? msg.nav.checkingUpdates : msg.nav.checkUpdates}
            </button>
          )}
          <div className="sidebar-version-row">
            <span>
              v{updateInfo?.currentVersion ?? bootstrap?.appVersion ?? "0.1.0"}
            </span>
            <span>{bootstrap?.platformName ?? "desktop"}</span>
          </div>
        </div>
      </aside>

      <main className="settings-content">
        {showOnboarding && (
          <OnboardingWizard
            config={config}
            onSkip={() => setShowOnboarding(false)}
            onComplete={async (updated) => {
              await persistConfig(updated, "OK");
              setConfiguredKeys(await listConfiguredProviders());
              setShowOnboarding(false);
            }}
          />
        )}


        {tab === "models" && (
          <ModelsTab
            config={config}
            latestConfigRef={latestConfigRef}
            locale={locale}
            msg={msg}
            persistConfig={persistConfig}
            updateConfigDebounced={updateConfigDebounced}
            flushDebouncedSave={flushDebouncedSave}
            showToast={showToast}
            configuredKeys={configuredKeys}
            setConfiguredKeys={setConfiguredKeys}
            activeVaultBadgeLabel={activeVaultBadgeLabel}
            activeVaultSavedLabel={activeVaultSavedLabel}
            handleCostPresetChange={handleCostPresetChange}
            tokenUsage={tokenUsage}
            handleResetTokenUsage={handleResetTokenUsage}
          />
        )}

        {tab === "appearance" && (
          <AppearanceTab
            config={config}
            latestConfigRef={latestConfigRef}
            locale={locale}
            msg={msg}
            persistConfig={persistConfig}
            updateConfigDebounced={updateConfigDebounced}
            flushDebouncedSave={flushDebouncedSave}
            showToast={showToast}
            configuredKeys={configuredKeys}
            setConfiguredKeys={setConfiguredKeys}
            themes={themes}
            langOptions={langOptions}
          />
        )}

        {tab === "voice" && (
          <VoiceTab
            config={config}
            latestConfigRef={latestConfigRef}
            locale={locale}
            msg={msg}
            persistConfig={persistConfig}
            updateConfigDebounced={updateConfigDebounced}
            flushDebouncedSave={flushDebouncedSave}
            showToast={showToast}
            configuredKeys={configuredKeys}
            setConfiguredKeys={setConfiguredKeys}
            voiceSttKeyDraft={voiceSttKeyDraft}
            setVoiceSttKeyDraft={setVoiceSttKeyDraft}
            voiceTtsKeyDraft={voiceTtsKeyDraft}
            setVoiceTtsKeyDraft={setVoiceTtsKeyDraft}
            handlePreviewTts={handlePreviewTts}
          />
        )}

        {tab === "automation" && (
          <AutomationTab
            config={config}
            latestConfigRef={latestConfigRef}
            locale={locale}
            msg={msg}
            persistConfig={persistConfig}
            updateConfigDebounced={updateConfigDebounced}
            flushDebouncedSave={flushDebouncedSave}
            showToast={showToast}
            configuredKeys={configuredKeys}
            setConfiguredKeys={setConfiguredKeys}
            isWindowsPlatform={isWindowsPlatform}
            skills={skills}
            mcpName={mcpName}
            setMcpName={setMcpName}
            mcpCommand={mcpCommand}
            setMcpCommand={setMcpCommand}
            mcpArgs={mcpArgs}
            setMcpArgs={setMcpArgs}
            refreshAuditAndSkills={refreshAuditAndSkills}
          />
        )}

        {tab === "memory" && (
          <MemoryTab
            locale={locale}
            msg={msg}
            showToast={showToast}
            chatHistory={chatHistory}
            userMemories={userMemories}
            refreshHistoryAndMemories={refreshHistoryAndMemories}
          />
        )}

        {tab === "security" && (
          <SecurityTab
            config={config}
            latestConfigRef={latestConfigRef}
            locale={locale}
            msg={msg}
            persistConfig={persistConfig}
            updateConfigDebounced={updateConfigDebounced}
            flushDebouncedSave={flushDebouncedSave}
            showToast={showToast}
            configuredKeys={configuredKeys}
            setConfiguredKeys={setConfiguredKeys}
            systemPermissions={systemPermissions}
            missingPermissionsCount={missingPermissionsCount}
            auditEntries={auditEntries}
            setAuditEntries={setAuditEntries}
            newBlacklistApp={newBlacklistApp}
            setNewBlacklistApp={setNewBlacklistApp}
            refreshPermissions={refreshPermissions}
            refreshAuditAndSkills={refreshAuditAndSkills}
            getPermissionMeta={getPermissionMeta}
            handleOpenPermissionSettings={handleOpenPermissionSettings}
            renderAuditRow={renderAuditRow}
          />
        )}
      </main>
    </div>
  );
}
