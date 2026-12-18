import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createDefaultOrbRegistry } from "@heymoss/orb-engine";
import {
  PROVIDER_PRESETS,
  createBudgetPolicyForPreset,
  createDefaultConfig,
  getProviderPreset,
  type ActionApprovalPolicy,
  type AppLanguage,
  type AuditEntry,
  type CostPreset,
  type ExecutionMode,
  type HeyMossConfig,
  type HeyMossSkill,
  type HudDisplayMode,
  type LlmProtocol,
  type LlmProviderId,
  type McpServerConfig,
  type MicTriggerMode,
  type OrbClickAction,
  type OutputMode,
  type SecretStorageMode,
  type SttMode,
  type TtsMode,
} from "@heymoss/shared";
import { CompanionCanvas } from "../components/CompanionCanvas";
import {
  BrandWispMark,
  CloseIcon,
  LockIcon,
  PipIcon,
  PuzzleSkillsIcon,
  RouterGridIcon,
  ShieldAuditIcon,
  SparkleOrbIcon,
  VoiceWaveIcon,
} from "../components/Icons";
import { getMessages, resolveLocale } from "../i18n";
import { StreamingSpeechPlayer } from "../voice/voiceEngine";
import { OnboardingWizard } from "./OnboardingWizard";
import {
  clearAuditTimeline,
  deleteProviderSecret,
  deleteSkill,
  fetchProviderModels,
  getAuditTimeline,
  getRuntimeBootstrap,
  getSystemPermissions,
  isTauriRuntime,
  listConfiguredProviders,
  listSkills,
  listenSettingsTab,
  loadAppConfig,
  openDesktopWindow,
  openPermissionSettings,
  replaySkill,
  saveAppConfig,
  saveProviderSecret,
  subscribeAsync,
  testProviderConnection,
  type ConnectionTestResponse,
  type ModelListResponse,
  type RuntimeBootstrapInfo,
  type SystemPermissionCheck,
} from "../bridge";

type SettingsTab =
  | "models"
  | "appearance"
  | "voice"
  | "automation"
  | "security";

const CUSTOM_PROTOCOL_OPTIONS: Array<[LlmProtocol, string]> = [
  ["anthropic", "Anthropic Messages (/v1/messages)"],
  ["openai_compatible", "Chat Completions (/chat/completions)"],
  ["openai_responses", "Responses (/responses)"],
  ["google_interactions", "Google Interactions (/interactions)"],
  ["gemini", "Gemini GenerateContent (/v1beta/models)"],
];

const PRIMARY_COMPANION_FORMS = [
  "mist-wisp",
  "obsidian-sprite",
  "celadon-spirit",
  "minimal-halo",
] as const;

const STT_LANGUAGE_OPTIONS: Array<[string, string]> = [
  ["zh-CN", "中文 (zh-CN)"],
  ["en-US", "English (en-US)"],
  ["ja-JP", "日本語 (ja-JP)"],
];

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
    const unlistenTab = subscribeAsync(() =>
      listenSettingsTab((targetTab) => {
        setTab(mapExternalSettingsTab(targetTab));
      }),
    );
    window.addEventListener("focus", onWindowFocus);
    return () => {
      window.removeEventListener("focus", onWindowFocus);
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

  const behavior = {
    eyeTracking: config.companionBehavior?.eyeTracking ?? true,
    audioResonance: config.companionBehavior?.audioResonance ?? true,
    idleSleepMinutes: config.companionBehavior?.idleSleepMinutes ?? 5,
    quickDockPlacement:
      config.companionBehavior?.quickDockPlacement ?? ("hidden" as const),
    voiceCapsulePlacement:
      config.companionBehavior?.voiceCapsulePlacement ?? ("auto" as const),
  };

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
    ["zh-CN", "简体中文"],
    ["en-US", "English"],
    ["ja-JP", "日本語"],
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

        {/* 1. MODELS */}
        {tab === "models" && (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.nav.models}</h2>
              <span className="status-pill-badge">
                <LockIcon size={11} />
                {activeVaultBadgeLabel}
              </span>
            </div>

            <div className="provider-bar">
              {PROVIDER_PRESETS.map((p) => {
                const selected = p.id === activePreset.id;
                const configured = configuredKeys.includes(p.id);
                const displayName =
                  p.id === "custom_openai" ? msg.models.customName : p.name;
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`provider-tab-card ${selected ? "selected" : ""}`}
                    onClick={() => void handleSelectProvider(p.id)}
                  >
                    <div className="provider-tab-top">
                      <span>{displayName}</span>
                      {configured && <span className="status-dot" />}
                    </div>
                    <div className="provider-meta-row">
                      <span className={`region-tag ${p.region}`}>
                        {p.id === "custom_openai"
                          ? msg.models.regionCustom
                          : p.region === "domestic"
                            ? msg.models.regionDomestic
                            : p.region === "local"
                              ? msg.models.regionLocal
                              : msg.models.regionGlobal}
                      </span>
                      <span className="provider-auth-tag">
                        {p.id === "custom_openai"
                          ? msg.models.badgeCustom
                          : p.requiresApiKey
                            ? msg.models.badgeKey
                            : msg.models.badgeKeyless}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="obs-card">
              {activePreset.id === "custom_openai" && (
                <div className="control-row" style={{ paddingTop: 0 }}>
                  <span className="control-title">{msg.models.protocol}</span>
                  <select
                    className="obs-select"
                    value={
                      config.modelRouting.defaultProfile.protocol ??
                      "openai_compatible"
                    }
                    onChange={(e) => {
                      const proto = e.target.value as LlmProtocol;
                      const label =
                        CUSTOM_PROTOCOL_OPTIONS.find(
                          ([id]) => id === proto,
                        )?.[1] ?? proto;
                      setModelListResult(null);
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          modelRouting: {
                            ...latestConfigRef.current.modelRouting,
                            defaultProfile: {
                              ...latestConfigRef.current.modelRouting
                                .defaultProfile,
                              protocol: proto,
                            },
                          },
                        },
                        label,
                      );
                    }}
                  >
                    {CUSTOM_PROTOCOL_OPTIONS.map(([proto, label]) => (
                      <option key={proto} value={proto}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="two-col-grid">
                <div className="field-row">
                  <label>Model ID</label>
                  <div className="input-action-row">
                    <input
                      className="obs-input mono"
                      value={config.modelRouting.defaultProfile.model}
                      onChange={(e) =>
                        updateConfigDebounced({
                          ...latestConfigRef.current,
                          modelRouting: {
                            ...latestConfigRef.current.modelRouting,
                            defaultProfile: {
                              ...latestConfigRef.current.modelRouting
                                .defaultProfile,
                              model: e.target.value,
                            },
                          },
                        })
                      }
                      onBlur={() => void flushDebouncedSave()}
                    />
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={fetchingModels}
                      onClick={() => void handleFetchModels()}
                    >
                      {fetchingModels
                        ? msg.models.fetchingModels
                        : msg.models.fetchModels}
                    </button>
                  </div>
                </div>
                <div className="field-row">
                  <label>Base URL</label>
                  <input
                    className="obs-input mono"
                    value={
                      config.modelRouting.defaultProfile.baseUrl ??
                      activePreset.defaultBaseUrl
                    }
                    onChange={(e) =>
                      updateConfigDebounced({
                        ...latestConfigRef.current,
                        modelRouting: {
                          ...latestConfigRef.current.modelRouting,
                          defaultProfile: {
                            ...latestConfigRef.current.modelRouting
                              .defaultProfile,
                            baseUrl: e.target.value,
                          },
                        },
                      })
                    }
                    onBlur={() => void flushDebouncedSave()}
                  />
                </div>
              </div>

              {modelListResult && (
                <div className="model-picker-drawer">
                  <div className="model-picker-top">
                    {modelListResult.ok && modelListResult.models.length > 6 ? (
                      <input
                        className="model-picker-filter"
                        value={modelFilter}
                        onChange={(e) => setModelFilter(e.target.value)}
                        placeholder={msg.models.filterModelsPlaceholder}
                      />
                    ) : (
                      <span
                        className={
                          modelListResult.ok
                            ? "inline-ok mono"
                            : "inline-err mono"
                        }
                      >
                        {modelListResult.ok
                          ? `${modelListResult.models.length} models · ${modelListResult.latencyMs}ms`
                          : `ERR · ${modelListResult.message}`}
                      </span>
                    )}
                    <button
                      type="button"
                      className="mini-btn"
                      onClick={() => setModelListResult(null)}
                    >
                      ×
                    </button>
                  </div>

                  {modelListResult.ok && (
                    <div className="model-picker-list">
                      {(() => {
                        const q = modelFilter.trim().toLowerCase();
                        const filtered = q
                          ? modelListResult.models.filter((m) =>
                              m.toLowerCase().includes(q),
                            )
                          : modelListResult.models;
                        if (filtered.length === 0) {
                          return (
                            <span className="hint-text mono">
                              {msg.models.noModelsFound}
                            </span>
                          );
                        }
                        return filtered.map((modelId) => {
                          const selected =
                            config.modelRouting.defaultProfile.model ===
                            modelId;
                          return (
                            <button
                              key={modelId}
                              type="button"
                              className={`model-id-chip ${selected ? "selected" : ""}`}
                              onClick={() =>
                                void persistConfig(
                                  {
                                    ...latestConfigRef.current,
                                    modelRouting: {
                                      ...latestConfigRef.current.modelRouting,
                                      defaultProfile: {
                                        ...latestConfigRef.current.modelRouting
                                          .defaultProfile,
                                        model: modelId,
                                      },
                                    },
                                  },
                                  modelId,
                                )
                              }
                            >
                              {modelId}
                            </button>
                          );
                        });
                      })()}
                    </div>
                  )}
                </div>
              )}

              {activePreset.id !== "ollama" ? (
                <div className="field-row">
                  <label>
                    {activePreset.id === "custom_openai"
                      ? msg.models.apiKeyOptional
                      : "API Key"}
                  </label>
                  <div className="input-action-row">
                    <input
                      type="password"
                      className="obs-input mono"
                      value={apiKeyDraft}
                      onChange={(e) => setApiKeyDraft(e.target.value)}
                      placeholder={
                        hasStoredKey
                          ? "••••••••••••••••••••"
                          : activePreset.id === "custom_openai"
                            ? msg.models.apiKeyPlaceholderCustom
                            : msg.models.apiKeyPlaceholder(
                                activeProviderDisplayName,
                              )
                      }
                    />
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void handleSaveKey()}
                    >
                      {msg.models.save}
                    </button>
                    {hasStoredKey && (
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() => void handleDeleteKey()}
                      >
                        {msg.models.clear}
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={testing}
                      onClick={() => void handleTestConnection()}
                    >
                      {testing ? msg.models.testing : msg.models.test}
                    </button>
                  </div>
                  <div className="keychain-feedback-col">
                    <span
                      className={`keychain-status ${hasStoredKey ? "" : "muted"}`}
                    >
                      <span
                        className={`status-dot ${hasStoredKey ? "" : "amber"}`}
                      />
                      {hasStoredKey
                        ? activeVaultSavedLabel
                        : activePreset.id === "custom_openai"
                          ? msg.models.notConfiguredCustom
                          : msg.models.notConfigured}
                    </span>
                    {testResult && (
                      <div
                        className={
                          testResult.ok
                            ? "test-result-pill ok mono"
                            : "test-result-pill err mono"
                        }
                      >
                        {testResult.ok
                          ? `OK · ${testResult.latencyMs}ms`
                          : `ERR · ${testResult.message}`}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="control-row">
                  <span className="keychain-status">
                    <span className="status-dot" />
                    {msg.models.keylessLocal} · {activePreset.defaultBaseUrl}
                  </span>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {testResult && (
                      <span
                        className={
                          testResult.ok ? "inline-ok mono" : "inline-err mono"
                        }
                      >
                        {testResult.ok
                          ? `OK · ${testResult.latencyMs}ms`
                          : `ERR · ${testResult.message}`}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={testing}
                      onClick={() => void handleTestConnection()}
                    >
                      {testing ? msg.models.testing : msg.models.test}
                    </button>
                  </div>
                </div>
              )}

              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.models.tokenBudget}
                    </span>
                    <span className="control-sub mono">
                      {config.costPolicy.maxStepsPerTask} steps ·{" "}
                      {(config.costPolicy.maxTokensPerTask / 1000).toFixed(0)}k
                      tok · {config.costPolicy.maxImageDimensionPx}px
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["eco", msg.models.budgetEco],
                        ["balanced", msg.models.budgetBalanced],
                        ["performance", msg.models.budgetPerf],
                      ] as Array<[CostPreset, string]>
                    ).map(([preset, label]) => (
                      <button
                        key={preset}
                        type="button"
                        className={`seg-btn ${config.costPolicy.preset === preset ? "active" : ""}`}
                        onClick={() =>
                          void handleCostPresetChange(preset, label)
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 2. APPEARANCE & FLOATING WIDGET */}
        {tab === "appearance" && (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.companion.appearanceTitle}</h2>
            </div>

            <div>
              <div className="section-heading">{msg.companion.formSection}</div>
              <div className="companion-form-grid">
                {PRIMARY_COMPANION_FORMS.map((formId) => {
                  const meta = themes.find((t) => t.id === formId);
                  if (!meta) return null;
                  const selected = config.orbThemeId === formId;
                  return (
                    <button
                      key={formId}
                      type="button"
                      className={`companion-form-card ${selected ? "selected" : ""}`}
                      onClick={() =>
                        void persistConfig(
                          { ...latestConfigRef.current, orbThemeId: formId },
                          locale === "zh-CN" ? meta.chineseName : meta.name,
                        )
                      }
                    >
                      <CompanionCanvas
                        themeId={formId}
                        state="idle"
                        size={74}
                        eyeTracking={false}
                        animateMode="hover"
                      />
                      <span className="companion-card-name">
                        {locale === "zh-CN" ? meta.chineseName : meta.name}
                      </span>
                      <span className="companion-card-sub">
                        {locale === "zh-CN" ? meta.name : meta.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <span className="control-title">{msg.overview.language}</span>
                  <div className="segmented-control">
                    {langOptions.map(([langId, label]) => (
                      <button
                        key={langId}
                        type="button"
                        className={`seg-btn ${(config.language ?? "auto") === langId ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            { ...latestConfigRef.current, language: langId },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.floatingSize}
                  </span>
                  <div className="size-control-group">
                    <div className="segmented-control">
                      {(
                        [
                          [32, msg.companion.sizePresets[0]],
                          [52, msg.companion.sizePresets[1]],
                          [76, msg.companion.sizePresets[2]],
                          [116, msg.companion.sizePresets[3]],
                          [160, msg.companion.sizePresets[4]],
                        ] as Array<[number, string]>
                      ).map(([px, label]) => (
                        <button
                          key={px}
                          type="button"
                          className={`seg-btn ${Math.abs((config.orbSizePx || 76) - px) <= 6 ? "active" : ""}`}
                          onClick={() =>
                            void persistConfig(
                              { ...latestConfigRef.current, orbSizePx: px },
                              `${px}px`,
                            )
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={28}
                      max={180}
                      step={2}
                      className="obs-slider"
                      value={config.orbSizePx || 76}
                      onChange={(e) =>
                        void persistConfig({
                          ...latestConfigRef.current,
                          orbSizePx: Number(e.target.value),
                        })
                      }
                    />
                    <span className="size-px-readout">
                      {config.orbSizePx || 76}px
                    </span>
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.quickDockPlacement}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["hidden", msg.companion.quickDockHidden],
                        ["top", msg.companion.quickDockTop],
                        ["bottom", msg.companion.quickDockBottom],
                      ] as const
                    ).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        className={`seg-btn ${behavior.quickDockPlacement === pos ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              companionBehavior: {
                                ...behavior,
                                quickDockPlacement: pos,
                              },
                            },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.voiceCapsulePlacement}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["auto", msg.companion.capsuleAuto],
                        ["top", msg.companion.capsuleTop],
                        ["bottom", msg.companion.capsuleBottom],
                      ] as const
                    ).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        className={`seg-btn ${behavior.voiceCapsulePlacement === pos ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              companionBehavior: {
                                ...behavior,
                                voiceCapsulePlacement: pos,
                              },
                            },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.hudDisplayMode}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["ambient_canvas", msg.companion.hudAmbientCanvas],
                        ["compact_bubble", msg.companion.hudCompactBubble],
                      ] as Array<[HudDisplayMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${(config.hudDisplayMode ?? "ambient_canvas") === mode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            { ...latestConfigRef.current, hudDisplayMode: mode },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.eyeTracking}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={behavior.eyeTracking}
                    className={`obs-switch ${behavior.eyeTracking ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        companionBehavior: {
                          ...behavior,
                          eyeTracking: !behavior.eyeTracking,
                        },
                      })
                    }
                  />
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.idleSleep}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={behavior.idleSleepMinutes > 0}
                    className={`obs-switch ${behavior.idleSleepMinutes > 0 ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        companionBehavior: {
                          ...behavior,
                          idleSleepMinutes:
                            behavior.idleSleepMinutes > 0 ? 0 : 5,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </section>
        )}

        {/* 3. VOICE & INPUT */}
        {tab === "voice" && (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.companion.voiceTitle}</h2>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.execution.orbClickTitle}
                    </span>
                    <span className="control-sub">
                      {msg.execution.orbClickSub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["command_bar", msg.execution.orbClickText],
                        ["voice", msg.execution.orbClickVoice],
                      ] as Array<[OrbClickAction, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`seg-btn ${(config.orbClickAction ?? "command_bar") === id ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            { ...latestConfigRef.current, orbClickAction: id },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.execution.micTrigger}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["continuous", msg.execution.continuous],
                        ["toggle", msg.execution.toggle],
                        ["push_to_talk", msg.execution.ptt],
                      ] as Array<[MicTriggerMode, string]>
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        className={`seg-btn ${config.micTriggerMode === id ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            { ...latestConfigRef.current, micTriggerMode: id },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.outputMode}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["silent_hud", msg.companion.silentHud],
                        ["smart_follow", msg.companion.smartFollow],
                        ["voice_first", msg.companion.voiceFirst],
                      ] as Array<[OutputMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${config.outputMode === mode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            { ...latestConfigRef.current, outputMode: mode },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">{msg.companion.bargeIn}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.voiceEngine.enableBargeIn}
                    className={`obs-switch ${config.voiceEngine.enableBargeIn ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        voiceEngine: {
                          ...latestConfigRef.current.voiceEngine,
                          enableBargeIn:
                            !latestConfigRef.current.voiceEngine.enableBargeIn,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.sttEngine}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["system_browser", msg.companion.sttSystem],
                        ["openai_compatible", "OpenAI / SenseVoice"],
                      ] as Array<[SttMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${config.voiceEngine.sttMode === mode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttMode: mode,
                            },
                          })
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.sttLanguage}
                  </span>
                  <div className="segmented-control">
                    {STT_LANGUAGE_OPTIONS.map(([langCode, label]) => (
                      <button
                        key={langCode}
                        type="button"
                        className={`seg-btn ${(config.voiceEngine.sttLanguage || "zh-CN") === langCode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              voiceEngine: {
                                ...latestConfigRef.current.voiceEngine,
                                sttLanguage: langCode,
                              },
                            },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {config.voiceEngine.sttMode === "openai_compatible" && (
                  <div className="voice-engine-drawer">
                    <div className="chip-wrap">
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttBaseUrl: "https://api.siliconflow.cn/v1",
                              sttModel: "FunAudioLLM/SenseVoiceSmall",
                            },
                          })
                        }
                      >
                        SiliconFlow SenseVoice
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttBaseUrl: "https://api.groq.com/openai/v1",
                              sttModel: "whisper-large-v3-turbo",
                            },
                          })
                        }
                      >
                        Groq Whisper
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttBaseUrl: "https://api.openai.com/v1",
                              sttModel: "whisper-1",
                            },
                          })
                        }
                      >
                        OpenAI Whisper
                      </button>
                    </div>
                    <div className="two-col-grid">
                      <input
                        className="obs-input mono"
                        value={config.voiceEngine.sttBaseUrl ?? ""}
                        onChange={(e) =>
                          updateConfigDebounced({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttBaseUrl: e.target.value,
                            },
                          })
                        }
                        onBlur={() => void flushDebouncedSave()}
                        placeholder="STT Base URL"
                      />
                      <input
                        className="obs-input mono"
                        value={config.voiceEngine.sttModel}
                        onChange={(e) =>
                          updateConfigDebounced({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              sttModel: e.target.value,
                            },
                          })
                        }
                        onBlur={() => void flushDebouncedSave()}
                        placeholder="STT Model ID"
                      />
                    </div>
                    <div className="input-action-row">
                      <input
                        type="password"
                        className="obs-input mono"
                        value={voiceSttKeyDraft}
                        onChange={(e) => setVoiceSttKeyDraft(e.target.value)}
                        placeholder={
                          configuredKeys.includes("voice_stt")
                            ? msg.companion.sttKeyConfigured
                            : msg.companion.sttKeyPlaceholder
                        }
                      />
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={async () => {
                          if (!voiceSttKeyDraft.trim()) return;
                          await saveProviderSecret(
                            "voice_stt",
                            voiceSttKeyDraft.trim(),
                          );
                          setVoiceSttKeyDraft("");
                          setConfiguredKeys(await listConfiguredProviders());
                          showToast(msg.companion.sttKeyConfigured);
                        }}
                      >
                        {msg.models.save}
                      </button>
                      {configuredKeys.includes("voice_stt") && (
                        <button
                          type="button"
                          className="btn-danger"
                          onClick={async () => {
                            await deleteProviderSecret("voice_stt");
                            setConfiguredKeys(await listConfiguredProviders());
                            showToast(`STT · ${msg.models.clear}`);
                          }}
                        >
                          {msg.models.clear}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.ttsEngine}
                  </span>
                  <div className="perm-action-group">
                    <div className="segmented-control">
                      {(
                        [
                          ["system_speech", msg.companion.ttsSystem],
                          ["openai_compatible", "OpenAI / CosyVoice"],
                        ] as Array<[TtsMode, string]>
                      ).map(([mode, label]) => (
                        <button
                          key={mode}
                          type="button"
                          className={`seg-btn ${config.voiceEngine.ttsMode === mode ? "active" : ""}`}
                          onClick={() =>
                            void persistConfig({
                              ...latestConfigRef.current,
                              voiceEngine: {
                                ...latestConfigRef.current.voiceEngine,
                                ttsMode: mode,
                              },
                            })
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void handlePreviewTts()}
                    >
                      {msg.companion.previewSpeak}
                    </button>
                  </div>
                </div>

                {config.voiceEngine.ttsMode === "openai_compatible" && (
                  <div className="voice-engine-drawer">
                    <div className="chip-wrap">
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsBaseUrl: "https://api.siliconflow.cn/v1",
                              ttsModel: "FunAudioLLM/CosyVoice2-0.5B",
                              ttsVoice: "FunAudioLLM/CosyVoice2-0.5B:alex",
                            },
                          })
                        }
                      >
                        SiliconFlow CosyVoice
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsBaseUrl: "https://api.openai.com/v1",
                              ttsModel: "tts-1",
                              ttsVoice: "alloy",
                            },
                          })
                        }
                      >
                        OpenAI TTS
                      </button>
                      <button
                        type="button"
                        className="mini-btn"
                        onClick={() =>
                          void persistConfig({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsBaseUrl: "http://127.0.0.1:8880/v1",
                              ttsModel: "kokoro",
                              ttsVoice: "zf_xiaoxiao",
                            },
                          })
                        }
                      >
                        Local TTS (127.0.0.1)
                      </button>
                    </div>
                    <div className="two-col-grid">
                      <input
                        className="obs-input mono"
                        value={config.voiceEngine.ttsBaseUrl ?? ""}
                        onChange={(e) =>
                          updateConfigDebounced({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsBaseUrl: e.target.value,
                            },
                          })
                        }
                        onBlur={() => void flushDebouncedSave()}
                        placeholder="TTS Base URL (e.g. http://127.0.0.1:8880/v1)"
                      />
                      <input
                        className="obs-input mono"
                        value={config.voiceEngine.ttsModel}
                        onChange={(e) =>
                          updateConfigDebounced({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsModel: e.target.value,
                            },
                          })
                        }
                        onBlur={() => void flushDebouncedSave()}
                        placeholder="TTS Model ID"
                      />
                    </div>
                    <div className="two-col-grid">
                      <input
                        className="obs-input mono"
                        value={config.voiceEngine.ttsVoice}
                        onChange={(e) =>
                          updateConfigDebounced({
                            ...latestConfigRef.current,
                            voiceEngine: {
                              ...latestConfigRef.current.voiceEngine,
                              ttsVoice: e.target.value,
                            },
                          })
                        }
                        onBlur={() => void flushDebouncedSave()}
                        placeholder="Voice ID (e.g. alloy / zf_xiaoxiao)"
                      />
                      <div className="input-action-row">
                        <input
                          type="password"
                          className="obs-input mono"
                          value={voiceTtsKeyDraft}
                          onChange={(e) => setVoiceTtsKeyDraft(e.target.value)}
                          placeholder={
                            configuredKeys.includes("voice_tts")
                              ? msg.companion.ttsKeyConfigured
                              : msg.companion.ttsKeyPlaceholder
                          }
                        />
                        <button
                          type="button"
                          className="btn-primary"
                          onClick={async () => {
                            if (!voiceTtsKeyDraft.trim()) return;
                            await saveProviderSecret(
                              "voice_tts",
                              voiceTtsKeyDraft.trim(),
                            );
                            setVoiceTtsKeyDraft("");
                            setConfiguredKeys(await listConfiguredProviders());
                            showToast(msg.companion.ttsKeyConfigured);
                          }}
                        >
                          {msg.models.save}
                        </button>
                        {configuredKeys.includes("voice_tts") && (
                          <button
                            type="button"
                            className="btn-danger"
                            onClick={async () => {
                              await deleteProviderSecret("voice_tts");
                              setConfiguredKeys(
                                await listConfiguredProviders(),
                              );
                              showToast(`TTS · ${msg.models.clear}`);
                            }}
                          >
                            {msg.models.clear}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* 4. CONTROL & TOOLS (Execution + MCP + Skills) */}
        {tab === "automation" && (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.execution.title}</h2>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void openDesktopWindow("pip-stage")}
              >
                <PipIcon size={13} />
                {msg.execution.openPip}
              </button>
            </div>

            <div>
              <div className="section-heading">{msg.execution.modeSection}</div>
              <div className="exec-mode-grid">
                {(
                  [
                    ["auto", msg.execution.autoTitle, msg.execution.autoDesc],
                    [
                      "host_native",
                      msg.execution.hostTitle,
                      msg.execution.hostDesc,
                    ],
                    [
                      "virtual_stage",
                      msg.execution.virtualTitle,
                      msg.execution.virtualDesc,
                    ],
                  ] as Array<[ExecutionMode, string, string]>
                ).map(([mode, title, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    className={`exec-mode-card ${config.executionMode === mode ? "selected" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        { ...latestConfigRef.current, executionMode: mode },
                        title,
                      )
                    }
                  >
                    <span className="exec-mode-title">{title}</span>
                    <span className="exec-mode-desc">{desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.execution.actionOverlay}
                    </span>
                    <span className="control-sub">
                      {msg.execution.actionOverlaySub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.showActionOverlay !== false}
                    className={`obs-switch ${config.showActionOverlay !== false ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          showActionOverlay: !(
                            config.showActionOverlay !== false
                          ),
                        },
                        msg.execution.actionOverlay,
                      )
                    }
                  />
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.execution.shortcuts}
                  </span>
                  <div className="chip-wrap">
                    <span className="kbd-chip">
                      {isWindowsPlatform
                        ? msg.execution.scCommandWin
                        : msg.execution.scCommand}
                    </span>
                    <span className="kbd-chip">
                      {isWindowsPlatform
                        ? msg.execution.scVoiceWin
                        : msg.execution.scVoice}
                    </span>
                    <span className="kbd-chip">{msg.execution.scStop}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="obs-card">
              <div className="control-title">{msg.mcp.serverTitle}</div>
              <div className="two-col-grid">
                <input
                  className="obs-input"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder={msg.mcp.namePlaceholder}
                />
                <input
                  className="obs-input mono"
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.target.value)}
                  placeholder={msg.mcp.cmdPlaceholder}
                />
              </div>
              <div className="input-action-row">
                <input
                  className="obs-input mono"
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.target.value)}
                  placeholder={msg.mcp.argsPlaceholder}
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const cleanName = mcpName.trim();
                    const cleanCmd = mcpCommand.trim();
                    if (!cleanName || !cleanCmd) return;
                    const server: McpServerConfig = {
                      id: cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-"),
                      name: cleanName,
                      transport: "stdio",
                      enabled: true,
                      command: cleanCmd,
                      args: mcpArgs.trim() ? mcpArgs.trim().split(/\s+/) : [],
                    };
                    setMcpName("");
                    void persistConfig(
                      {
                        ...latestConfigRef.current,
                        mcpServers: [
                          ...latestConfigRef.current.mcpServers,
                          server,
                        ],
                      },
                      cleanName,
                    );
                  }}
                >
                  {msg.mcp.add}
                </button>
              </div>

              {config.mcpServers.length > 0 && (
                <div className="mcp-server-list">
                  {config.mcpServers.map((s) => (
                    <div key={s.id} className="mcp-server-row">
                      <div className="mcp-server-info">
                        <span
                          className={`status-dot ${s.enabled ? "" : "amber"}`}
                        />
                        <span className="mcp-server-name">{s.name}</span>
                        <span className="mcp-server-cmd mono">
                          {s.command} {(s.args ?? []).join(" ")}
                        </span>
                      </div>
                      <div className="perm-action-group">
                        <button
                          type="button"
                          role="switch"
                          aria-checked={s.enabled}
                          className={`obs-switch ${s.enabled ? "on" : ""}`}
                          onClick={() =>
                            void persistConfig({
                              ...latestConfigRef.current,
                              mcpServers: latestConfigRef.current.mcpServers.map(
                                (item) =>
                                  item.id === s.id
                                    ? { ...item, enabled: !item.enabled }
                                    : item,
                              ),
                            })
                          }
                        />
                        <button
                          type="button"
                          className="icon-ghost-btn close-btn"
                          title={msg.mcp.remove}
                          onClick={() =>
                            void persistConfig(
                              {
                                ...latestConfigRef.current,
                                mcpServers:
                                  latestConfigRef.current.mcpServers.filter(
                                    (x) => x.id !== s.id,
                                  ),
                              },
                              `${s.name} · ${msg.mcp.remove}`,
                            )
                          }
                        >
                          <CloseIcon size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="obs-card">
              <div className="control-title">{msg.mcp.skillsTitle}</div>
              {skills.length === 0 ? (
                <div className="hint-text">{msg.mcp.noSkills}</div>
              ) : (
                <div className="audit-timeline">
                  {skills.map((sk) => (
                    <div key={sk.id} className="audit-line">
                      <div className="audit-line-left">
                        <span className="status-dot" />
                        <span className="audit-tool">{sk.name}</span>
                        <span className="audit-detail">×{sk.replayCount}</span>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="mini-btn active"
                          onClick={() => {
                            void replaySkill(sk.id).then((rep) => {
                              showToast(
                                `${rep.ok ? "OK" : "ERR"} · ${rep.tokensSpent ?? 0} tok`,
                              );
                              void refreshAuditAndSkills();
                            });
                          }}
                        >
                          {msg.mcp.replay}
                        </button>
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() =>
                            void deleteSkill(sk.id).then(() =>
                              refreshAuditAndSkills(),
                            )
                          }
                        >
                          {msg.mcp.remove}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* 5. SECURITY & PRIVACY */}
        {tab === "security" && (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.security.title}</h2>
              <span className="status-pill-badge">
                <span
                  className={`status-dot ${missingPermissionsCount > 0 ? "amber" : ""}`}
                />
                {missingPermissionsCount > 0
                  ? msg.security.missingCount(missingPermissionsCount)
                  : msg.security.allGranted}
              </span>
            </div>

            <div className="obs-card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span className="control-title">
                  {msg.security.permissionsTitle}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void refreshPermissions(true)}
                >
                  {msg.security.recheck}
                </button>
              </div>

              <div className="control-list">
                {systemPermissions.map((perm) => {
                  const meta = getPermissionMeta(perm.id);
                  return (
                    <div key={perm.id} className="control-row">
                      <div className="control-label-col">
                        <span className="control-title">{meta.title}</span>
                        <span className="control-sub">{meta.purpose}</span>
                      </div>
                      <div className="perm-action-group">
                        {!perm.requiresOsGrant ? (
                          <span className="perm-pill ok">
                            {msg.security.osDefaultReady}
                          </span>
                        ) : perm.granted ? (
                          <span className="perm-pill ok">
                            {msg.security.granted}
                          </span>
                        ) : (
                          <>
                            <span className="perm-pill warn">
                              {msg.security.notGranted}
                            </span>
                            {perm.canOpenSettings && (
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() =>
                                  void handleOpenPermissionSettings(perm.id)
                                }
                              >
                                {msg.security.openSettings}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {missingPermissionsCount > 0 && (
                <div className="hint-text">{msg.security.grantTip}</div>
              )}
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.security.approvalPolicyTitle}
                    </span>
                    <span className="control-sub">
                      {msg.security.approvalPolicySub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["always_ask", msg.security.approvalAlwaysAsk],
                        ["auto_allow", msg.security.approvalAutoAllow],
                      ] as Array<[ActionApprovalPolicy, string]>
                    ).map(([policy, label]) => (
                      <button
                        key={policy}
                        type="button"
                        className={`seg-btn ${(config.actionApprovalPolicy ?? "always_ask") === policy ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              actionApprovalPolicy: policy,
                            },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.security.secretStorageTitle}
                    </span>
                    <span className="control-sub">
                      {msg.security.secretStorageSub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["local_encrypted", msg.security.secretLocalEncrypted],
                        ["system_keychain", msg.security.secretSystemKeychain],
                      ] as Array<[SecretStorageMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${(config.secretStorageMode ?? "local_encrypted") === mode ? "active" : ""}`}
                        onClick={() => {
                          if (
                            (config.secretStorageMode ?? "local_encrypted") ===
                            mode
                          ) {
                            return;
                          }
                          void (async () => {
                            try {
                              await persistConfig(
                                {
                                  ...latestConfigRef.current,
                                  secretStorageMode: mode,
                                },
                                label,
                              );
                              setConfiguredKeys(
                                await listConfiguredProviders(),
                              );
                            } catch (err) {
                              showToast(
                                err instanceof Error
                                  ? err.message
                                  : String(err),
                                3500,
                              );
                            }
                          })();
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="obs-card">
              <div className="control-title">{msg.security.blacklistTitle}</div>
              <div className="input-action-row">
                <input
                  className="obs-input"
                  value={newBlacklistApp}
                  onChange={(e) => setNewBlacklistApp(e.target.value)}
                  placeholder={msg.security.blacklistPlaceholder}
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const val = newBlacklistApp.trim();
                    if (!val || config.privacyBlacklistApps.includes(val)) {
                      return;
                    }
                    setNewBlacklistApp("");
                    void persistConfig(
                      {
                        ...latestConfigRef.current,
                        privacyBlacklistApps: [
                          ...latestConfigRef.current.privacyBlacklistApps,
                          val,
                        ],
                      },
                      val,
                    );
                  }}
                >
                  {msg.security.add}
                </button>
              </div>
              <div className="chip-wrap">
                {config.privacyBlacklistApps.map((app) => (
                  <button
                    key={app}
                    type="button"
                    className="tag-chip"
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        privacyBlacklistApps:
                          latestConfigRef.current.privacyBlacklistApps.filter(
                            (x) => x !== app,
                          ),
                      })
                    }
                  >
                    {app} ×
                  </button>
                ))}
              </div>
            </div>

            <div className="obs-card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span className="control-title">{msg.security.auditTitle}</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void refreshAuditAndSkills()}
                  >
                    {msg.security.refresh}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => {
                      void clearAuditTimeline().then(() => setAuditEntries([]));
                      showToast(msg.security.clear);
                    }}
                  >
                    {msg.security.clear}
                  </button>
                </div>
              </div>

              {auditEntries.length === 0 ? (
                <div className="hint-text mono">{msg.security.noAudit}</div>
              ) : (
                <div className="audit-timeline">
                  {auditEntries.map(renderAuditRow)}
                </div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
