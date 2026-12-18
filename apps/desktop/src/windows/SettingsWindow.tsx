import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDefaultOrbRegistry } from "@heymoss/orb-engine";
import {
  createBudgetPolicyForPreset,
  createDefaultConfig,
  getProviderPreset,
  type AppLanguage,
  type AuditEntry,
  type CostPreset,
  type HeyMossConfig,
  type HeyMossSkill,
  type LlmProviderId,
} from "@heymoss/shared";
import {
  BrandWispMark,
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
import { ModelsTab } from "./settings/ModelsTab";
import { SecurityTab } from "./settings/SecurityTab";
import { VoiceTab } from "./settings/VoiceTab";
import type { SettingsTab } from "./settings/types";
import {
  deleteProviderSecret,
  fetchProviderModels,
  getAuditTimeline,
  getRuntimeBootstrap,
  getSystemPermissions,
  isTauriRuntime,
  listConfiguredProviders,
  listSkills,
  listenConfigUpdated,
  listenSettingsTab,
  loadAppConfig,
  openPermissionSettings,
  saveAppConfig,
  saveProviderSecret,
  subscribeAsync,
  testProviderConnection,
  type ConnectionTestResponse,
  type ModelListResponse,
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
  const registry = useMemo(() => createDefaultOrbRegistry(), []);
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
  const [apiKeyDraft, setApiKeyDraft] = useState("");
  const [voiceSttKeyDraft, setVoiceSttKeyDraft] = useState("");
  const [voiceTtsKeyDraft, setVoiceTtsKeyDraft] = useState("");
  const [statusBanner, setStatusBanner] = useState<string>("");
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResponse | null>(
    null,
  );
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelListResult, setModelListResult] =
    useState<ModelListResponse | null>(null);
  const [modelFilter, setModelFilter] = useState("");
  const [newBlacklistApp, setNewBlacklistApp] = useState("");
  const [mcpName, setMcpName] = useState("");
  const [mcpCommand, setMcpCommand] = useState("npx");
  const [mcpArgs, setMcpArgs] = useState(
    "-y @modelcontextprotocol/server-filesystem",
  );
  const [auditEntries, setAuditEntries] = useState<AuditEntry[]>([]);
  const [skills, setSkills] = useState<HeyMossSkill[]>([]);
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

    const onWindowFocus = () => {
      void refreshPermissions();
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
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
      unlistenCfg();
      unlistenTab();
      if (bannerTimerRef.current !== null) {
        window.clearTimeout(bannerTimerRef.current);
      }
      if (saveDebounceRef.current !== null) {
        window.clearTimeout(saveDebounceRef.current);
        void saveAppConfig(latestConfigRef.current);
      }
    };
  }, [refreshAuditAndSkills, refreshPermissions]);

  useEffect(() => {
    if (tab === "security") {
      void refreshPermissions();
    }
    if (tab === "automation" || tab === "security") {
      void refreshAuditAndSkills().catch(() => {});
    }
  }, [tab, refreshAuditAndSkills, refreshPermissions]);

  const activePreset = getProviderPreset(
    config.modelRouting.defaultProfile.providerId,
  );
  const activeProviderDisplayName =
    activePreset.id === "custom_openai"
      ? msg.models.customName
      : activePreset.name;
  const hasStoredKey = configuredKeys.includes(activePreset.id);
  const isSystemKeychain =
    (config.secretStorageMode ?? "local_encrypted") === "system_keychain";
  const activeVaultSavedLabel = isSystemKeychain
    ? msg.models.keychainSaved
    : msg.models.localVaultSaved;
  const activeVaultBadgeLabel = isSystemKeychain
    ? msg.models.keychainBadge
    : msg.models.localVaultBadge;

  const isWindowsPlatform = bootstrap?.platformName === "windows";

  const handleSelectProvider = async (providerId: LlmProviderId) => {
    const preset = getProviderPreset(providerId);
    setApiKeyDraft("");
    setTestResult(null);
    setModelListResult(null);
    setModelFilter("");
    await persistConfig(
      {
        ...latestConfigRef.current,
        modelRouting: {
          ...latestConfigRef.current.modelRouting,
          defaultProfile: {
            providerId: preset.id,
            model: preset.defaultFastModel,
            baseUrl: preset.defaultBaseUrl,
            protocol:
              providerId === "custom_openai"
                ? (latestConfigRef.current.modelRouting.defaultProfile
                    .protocol ?? "openai_compatible")
                : undefined,
            thinkingLevel:
              latestConfigRef.current.modelRouting.defaultProfile
                .thinkingLevel ?? "off",
          },
        },
      },
      providerId === "custom_openai" ? msg.models.customName : preset.name,
    );
  };

  const handleSaveKey = async () => {
    if (!apiKeyDraft.trim()) return;
    await flushDebouncedSave();
    await saveProviderSecret(activePreset.id, apiKeyDraft.trim());
    setApiKeyDraft("");
    setConfiguredKeys(await listConfiguredProviders());
    showToast(`${activeProviderDisplayName} · ${activeVaultSavedLabel}`);
  };

  const handleDeleteKey = async () => {
    await deleteProviderSecret(activePreset.id);
    setConfiguredKeys(await listConfiguredProviders());
    showToast(`${activeProviderDisplayName} · ${msg.models.clear}`);
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setModelFilter("");
    try {
      await flushDebouncedSave();
      if (activePreset.id !== "ollama" && apiKeyDraft.trim()) {
        await saveProviderSecret(activePreset.id, apiKeyDraft.trim());
        setApiKeyDraft("");
        setConfiguredKeys(await listConfiguredProviders());
      }
      const profile = latestConfigRef.current.modelRouting.defaultProfile;
      const res = await fetchProviderModels({
        ...profile,
        model: profile.model.trim() || activePreset.defaultFastModel,
        baseUrl: profile.baseUrl?.trim() || undefined,
      });
      setModelListResult(res);
    } catch (err) {
      setModelListResult({
        ok: false,
        latencyMs: 0,
        models: [],
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleTestConnection = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      await flushDebouncedSave();
      if (activePreset.id !== "ollama" && apiKeyDraft.trim()) {
        await saveProviderSecret(activePreset.id, apiKeyDraft.trim());
        setApiKeyDraft("");
        setConfiguredKeys(await listConfiguredProviders());
      }
      const profile = latestConfigRef.current.modelRouting.defaultProfile;
      const res = await testProviderConnection({
        ...profile,
        model: profile.model.trim(),
        baseUrl: profile.baseUrl?.trim() || undefined,
      });
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        providerId: activePreset.id,
        model: latestConfigRef.current.modelRouting.defaultProfile.model,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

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
          <div className="sidebar-version-row">
            <span>v0.1.0</span>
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
            activePreset={activePreset}
            activeProviderDisplayName={activeProviderDisplayName}
            activeVaultBadgeLabel={activeVaultBadgeLabel}
            activeVaultSavedLabel={activeVaultSavedLabel}
            hasStoredKey={hasStoredKey}
            apiKeyDraft={apiKeyDraft}
            setApiKeyDraft={setApiKeyDraft}
            testing={testing}
            testResult={testResult}
            fetchingModels={fetchingModels}
            modelListResult={modelListResult}
            setModelListResult={setModelListResult}
            modelFilter={modelFilter}
            setModelFilter={setModelFilter}
            handleSelectProvider={handleSelectProvider}
            handleSaveKey={handleSaveKey}
            handleDeleteKey={handleDeleteKey}
            handleFetchModels={handleFetchModels}
            handleTestConnection={handleTestConnection}
            handleCostPresetChange={handleCostPresetChange}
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
