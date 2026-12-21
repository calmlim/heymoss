import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  CUSTOM_PROTOCOL_OPTIONS,
  PROVIDER_PRESETS,
  activateSavedModelProfile,
  buildSecretKeyForProfile,
  createSavedProfileId,
  ensureSavedModelProfiles,
  getProviderPreset,
  resolveProfileSecretKey,
  suggestSavedProfileName,
  toRuntimeModelProfile,
  type CostPreset,
  type LlmProtocol,
  type LlmProviderId,
  type ModelProfile,
  type SavedModelProfile,
  type ThinkingLevel,
} from "@heymoss/shared";
import {
  CheckIcon,
  CloseIcon,
  CopyIcon,
  EditIcon,
  LockIcon,
  PlusIcon,
  TrashIcon,
} from "../../components/Icons";
import {
  cloneProviderSecret,
  deleteProviderSecret,
  fetchProviderModels,
  listConfiguredProviders,
  saveProviderSecret,
  testProviderConnection,
  type ConnectionTestResponse,
  type ModelListResponse,
} from "../../bridge";
import type { ModelsTabProps } from "./types";
import { TokenUsageCard } from "./TokenUsageCard";

interface ProfileEditorDraft {
  mode: "create" | "edit";
  editingId: string | null;
  originalSecretKey?: string;
  originalProviderId?: LlmProviderId;
  name: string;
  nameTouched: boolean;
  providerId: LlmProviderId;
  protocol: LlmProtocol;
  model: string;
  baseUrl: string;
  thinkingLevel: ThinkingLevel;
  apiKeyDraft: string;
  clearStoredKey: boolean;
  activateOnSave: boolean;
}

function isValidOptionalHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function hasStoredKeyForSaved(
  profile: Pick<SavedModelProfile, "providerId" | "secretKey">,
  configuredKeys: string[],
): boolean {
  if (profile.providerId === "ollama") return true;
  const slot = resolveProfileSecretKey(profile);
  return configuredKeys.includes(slot);
}

export function ModelsTab({
  config,
  latestConfigRef,
  locale,
  msg,
  persistConfig,
  showToast,
  configuredKeys,
  setConfiguredKeys,
  activeVaultBadgeLabel,
  activeVaultSavedLabel,
  handleCostPresetChange,
  tokenUsage,
  handleResetTokenUsage,
}: ModelsTabProps): React.ReactElement {
  const normalizedRouting = useMemo(
    () =>
      ensureSavedModelProfiles(config.modelRouting, msg.models.customName),
    [config.modelRouting, msg.models.customName],
  );
  const savedProfiles = normalizedRouting.savedProfiles;
  const activeProfileId = normalizedRouting.activeProfileId;

  const [drawer, setDrawer] = useState<ProfileEditorDraft | null>(null);
  const [formError, setFormError] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResponse | null>(
    null,
  );
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelListResult, setModelListResult] =
    useState<ModelListResponse | null>(null);
  const [modelFilter, setModelFilter] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const deleteTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!drawer) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !saving) {
        setDrawer(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawer, saving]);

  const getProviderDisplayName = (providerId: LlmProviderId): string => {
    if (providerId === "custom_openai") return msg.models.customName;
    if (locale !== "zh-CN" && locale !== "zh-TW") {
      switch (providerId) {
        case "qwen":
          return "Qwen (DashScope)";
        case "glm":
          return "Zhipu GLM";
        case "siliconflow":
          return "SiliconFlow";
        case "ollama":
          return "Ollama (Local)";
        default:
          break;
      }
    }
    return getProviderPreset(providerId).name;
  };

  const resetDrawerAuxState = () => {
    setFormError("");
    setTestResult(null);
    setModelListResult(null);
    setModelFilter("");
    setConfirmDeleteId(null);
  };

  const openCreateDrawer = () => {
    const preset = getProviderPreset("deepseek");
    resetDrawerAuxState();
    setDrawer({
      mode: "create",
      editingId: null,
      name: suggestSavedProfileName(
        preset.id,
        preset.defaultFastModel,
        msg.models.customName,
      ),
      nameTouched: false,
      providerId: preset.id,
      protocol: preset.protocol,
      model: preset.defaultFastModel,
      baseUrl: preset.defaultBaseUrl,
      thinkingLevel: "off",
      apiKeyDraft: "",
      clearStoredKey: false,
      activateOnSave: true,
    });
  };

  const openEditDrawer = (profile: SavedModelProfile) => {
    const preset = getProviderPreset(profile.providerId);
    resetDrawerAuxState();
    setDrawer({
      mode: "edit",
      editingId: profile.id,
      originalSecretKey: profile.secretKey,
      originalProviderId: profile.providerId,
      name: profile.name,
      nameTouched: true,
      providerId: profile.providerId,
      protocol: profile.protocol ?? preset.protocol,
      model: profile.model,
      baseUrl: profile.baseUrl ?? preset.defaultBaseUrl,
      thinkingLevel: profile.thinkingLevel ?? "off",
      apiKeyDraft: "",
      clearStoredKey: false,
      activateOnSave: profile.id === activeProfileId,
    });
  };

  const handleActivateProfile = async (profile: SavedModelProfile) => {
    const baseRouting = ensureSavedModelProfiles(
      latestConfigRef.current.modelRouting,
      msg.models.customName,
    );
    const nextRouting = activateSavedModelProfile(baseRouting, profile.id);
    await persistConfig(
      {
        ...latestConfigRef.current,
        modelRouting: nextRouting,
      },
      msg.models.profileActivatedToast(profile.name),
    );
  };

  const handleDuplicateProfile = async (source: SavedModelProfile) => {
    const newId = createSavedProfileId();
    const copySuffix =
      locale === "zh-CN" || locale === "zh-TW" ? " 副本" : " (Copy)";
    const newSecretKey =
      source.providerId === "ollama"
        ? undefined
        : buildSecretKeyForProfile(newId);

    if (newSecretKey && hasStoredKeyForSaved(source, configuredKeys)) {
      const fromKey = resolveProfileSecretKey(source);
      await cloneProviderSecret(fromKey, newSecretKey);
      setConfiguredKeys(await listConfiguredProviders());
    }

    const duplicated: SavedModelProfile = {
      ...source,
      id: newId,
      name: `${source.name}${copySuffix}`,
      secretKey: newSecretKey,
      updatedAt: Date.now(),
    };

    const baseRouting = ensureSavedModelProfiles(
      latestConfigRef.current.modelRouting,
      msg.models.customName,
    );
    const nextRouting = {
      ...baseRouting,
      savedProfiles: [...baseRouting.savedProfiles, duplicated],
    };

    await persistConfig(
      {
        ...latestConfigRef.current,
        modelRouting: nextRouting,
      },
      msg.models.profileSavedToast(duplicated.name),
    );
    openEditDrawer(duplicated);
  };

  const handleDeleteProfile = async (profile: SavedModelProfile) => {
    if (savedProfiles.length <= 1) return;
    if (confirmDeleteId !== profile.id) {
      setConfirmDeleteId(profile.id);
      if (deleteTimerRef.current !== null) {
        window.clearTimeout(deleteTimerRef.current);
      }
      deleteTimerRef.current = window.setTimeout(() => {
        setConfirmDeleteId(null);
        deleteTimerRef.current = null;
      }, 3200);
      return;
    }

    setConfirmDeleteId(null);
    if (deleteTimerRef.current !== null) {
      window.clearTimeout(deleteTimerRef.current);
      deleteTimerRef.current = null;
    }

    if (profile.secretKey) {
      await deleteProviderSecret(profile.secretKey);
      setConfiguredKeys(await listConfiguredProviders());
    }

    const baseRouting = ensureSavedModelProfiles(
      latestConfigRef.current.modelRouting,
      msg.models.customName,
    );
    const remaining = baseRouting.savedProfiles.filter(
      (p) => p.id !== profile.id,
    );
    let nextRouting = {
      ...baseRouting,
      savedProfiles: remaining,
    };

    if (baseRouting.activeProfileId === profile.id && remaining[0]) {
      nextRouting = activateSavedModelProfile(nextRouting, remaining[0].id);
    }

    await persistConfig(
      {
        ...latestConfigRef.current,
        modelRouting: nextRouting,
      },
      msg.models.profileDeletedToast(profile.name),
    );
  };

  const drawerHasExistingStoredKey = useMemo(() => {
    if (!drawer || drawer.mode !== "edit" || drawer.providerId === "ollama") {
      return false;
    }
    if (drawer.clearStoredKey) return false;
    if (drawer.originalSecretKey) {
      return configuredKeys.includes(drawer.originalSecretKey);
    }
    // Legacy profile without isolated secretKey only owns the legacy provider key
    // while still targeting its original providerId.
    if (drawer.originalProviderId === drawer.providerId) {
      return configuredKeys.includes(drawer.providerId);
    }
    return false;
  }, [drawer, configuredKeys]);

  const buildDraftRuntimeProfile = (d: ProfileEditorDraft): ModelProfile => {
    const preset = getProviderPreset(d.providerId);
    const trimmedUrl = d.baseUrl.trim();
    const canReuseStoredSlot =
      d.mode === "edit" &&
      !d.clearStoredKey &&
      (Boolean(d.originalSecretKey) || d.originalProviderId === d.providerId);

    // If testing a brand-new profile (or cleared key) without an inline draft key,
    // bind an isolated temporary slot so Rust never falls back to a legacy shared key.
    const testSecretKey =
      d.providerId === "ollama"
        ? undefined
        : canReuseStoredSlot
          ? d.originalSecretKey
          : `profile:${d.editingId ?? "__unsaved_draft__"}`;

    return {
      providerId: d.providerId,
      model: d.model.trim() || preset.defaultFastModel,
      baseUrl: trimmedUrl || undefined,
      protocol: d.providerId === "custom_openai" ? d.protocol : undefined,
      thinkingLevel: d.thinkingLevel,
      secretKey: testSecretKey,
    };
  };

  const handleDraftSelectProvider = (providerId: LlmProviderId) => {
    if (!drawer) return;
    const preset = getProviderPreset(providerId);
    setTestResult(null);
    setModelListResult(null);
    setModelFilter("");
    setFormError("");
    setDrawer((prev) => {
      if (!prev) return prev;
      const nextName = prev.nameTouched
        ? prev.name
        : suggestSavedProfileName(
            preset.id,
            preset.defaultFastModel,
            msg.models.customName,
          );
      return {
        ...prev,
        providerId: preset.id,
        protocol:
          providerId === "custom_openai"
            ? prev.protocol || "openai_compatible"
            : preset.protocol,
        model: preset.defaultFastModel,
        baseUrl: preset.defaultBaseUrl,
        name: nextName,
      };
    });
  };

  const handleDraftFetchModels = async () => {
    if (!drawer) return;
    if (!isValidOptionalHttpUrl(drawer.baseUrl)) {
      setFormError(msg.models.invalidBaseUrl);
      return;
    }
    setFormError("");
    setFetchingModels(true);
    setModelFilter("");
    try {
      const profile = buildDraftRuntimeProfile(drawer);
      const res = await fetchProviderModels(
        profile,
        drawer.providerId === "ollama" ? undefined : drawer.apiKeyDraft,
      );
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

  const handleDraftTestConnection = async () => {
    if (!drawer) return;
    if (!drawer.model.trim()) {
      setFormError(msg.models.modelIdRequired);
      return;
    }
    if (!isValidOptionalHttpUrl(drawer.baseUrl)) {
      setFormError(msg.models.invalidBaseUrl);
      return;
    }
    setTesting(true);
    setTestResult(null);
    setFormError("");
    try {
      const profile = buildDraftRuntimeProfile(drawer);
      const res = await testProviderConnection(
        profile,
        drawer.providerId === "ollama" ? undefined : drawer.apiKeyDraft,
      );
      setTestResult(res);
    } catch (err) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        providerId: drawer.providerId,
        model: drawer.model.trim(),
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  const handleSaveDrawer = async () => {
    if (!drawer || saving) return;
    const cleanName = drawer.name.trim();
    const cleanModel = drawer.model.trim();
    if (!cleanName) {
      setFormError(msg.models.profileNameRequired);
      return;
    }
    if (!cleanModel) {
      setFormError(msg.models.modelIdRequired);
      return;
    }
    if (!isValidOptionalHttpUrl(drawer.baseUrl)) {
      setFormError(msg.models.invalidBaseUrl);
      return;
    }

    setSaving(true);
    setFormError("");
    try {
      const profileId = drawer.editingId ?? createSavedProfileId();
      const isolatedSlot = buildSecretKeyForProfile(profileId);
      const trimmedKey = drawer.apiKeyDraft.trim();
      const trimmedUrl = drawer.baseUrl.trim();

      let targetSecretKey: string | undefined;
      if (drawer.providerId === "ollama") {
        targetSecretKey = undefined;
        if (drawer.originalSecretKey) {
          await deleteProviderSecret(drawer.originalSecretKey);
        }
      } else if (trimmedKey) {
        targetSecretKey = drawer.originalSecretKey || isolatedSlot;
        await saveProviderSecret(targetSecretKey, trimmedKey);
      } else if (drawer.clearStoredKey) {
        const slotToDelete =
          drawer.originalSecretKey ||
          (drawer.originalProviderId === drawer.providerId
            ? drawer.providerId
            : undefined);
        if (slotToDelete) {
          await deleteProviderSecret(slotToDelete);
        }
        targetSecretKey = isolatedSlot;
      } else if (drawer.mode === "edit") {
        if (drawer.originalSecretKey) {
          targetSecretKey = drawer.originalSecretKey;
        } else if (drawer.originalProviderId === drawer.providerId) {
          // Keep legacy slot reference seamlessly intact until user rotates key
          targetSecretKey = undefined;
        } else {
          // Switched provider on a legacy profile without entering a new key:
          // isolate slot so it never accidentally inherits another provider's key
          targetSecretKey = isolatedSlot;
        }
      } else {
        targetSecretKey = isolatedSlot;
      }

      setConfiguredKeys(await listConfiguredProviders());

      const nextSaved: SavedModelProfile = {
        id: profileId,
        name: cleanName,
        providerId: drawer.providerId,
        model: cleanModel,
        baseUrl: trimmedUrl || undefined,
        protocol:
          drawer.providerId === "custom_openai" ? drawer.protocol : undefined,
        thinkingLevel: drawer.thinkingLevel,
        secretKey: targetSecretKey,
        updatedAt: Date.now(),
      };

      const baseRouting = ensureSavedModelProfiles(
        latestConfigRef.current.modelRouting,
        msg.models.customName,
      );
      const existsInList = baseRouting.savedProfiles.some(
        (p) => p.id === profileId,
      );
      const nextList = existsInList
        ? baseRouting.savedProfiles.map((p) =>
            p.id === profileId ? nextSaved : p,
          )
        : [...baseRouting.savedProfiles, nextSaved];

      const shouldActivate =
        drawer.activateOnSave ||
        baseRouting.activeProfileId === profileId ||
        nextList.length === 1;

      const nextRouting = shouldActivate
        ? {
            ...baseRouting,
            savedProfiles: nextList,
            activeProfileId: profileId,
            defaultProfile: toRuntimeModelProfile(nextSaved),
          }
        : {
            ...baseRouting,
            savedProfiles: nextList,
          };

      await persistConfig(
        {
          ...latestConfigRef.current,
          modelRouting: nextRouting,
        },
        msg.models.profileSavedToast(cleanName),
      );
      setDrawer(null);
    } catch (err) {
      const errText = err instanceof Error ? err.message : String(err);
      setFormError(errText);
      showToast(errText, 3500);
    } finally {
      setSaving(false);
    }
  };

  const activeDrawerPreset = drawer
    ? getProviderPreset(drawer.providerId)
    : null;

  return (
    <section className="panel">
      <div className="panel-header">
        <div className="panel-header-left">
          <h2>{msg.nav.models}</h2>
          <span className="status-pill-badge">
            <LockIcon size={11} />
            {activeVaultBadgeLabel}
          </span>
        </div>
        <button
          type="button"
          className="btn-primary model-add-btn"
          onClick={openCreateDrawer}
        >
          <PlusIcon size={13} />
          <span>{msg.models.addModel}</span>
        </button>
      </div>

      {/* Token Usage Overview (Today / This Week / This Month) */}
      <TokenUsageCard
        summary={tokenUsage}
        msg={msg}
        onReset={handleResetTokenUsage}
      />

      {/* Saved Models Warehouse */}
      <div className="obs-card saved-models-card">
        <div className="saved-models-header">
          <span className="section-heading" style={{ marginBottom: 0 }}>
            {msg.models.savedModelsTitle}
          </span>
          <span className="saved-models-count mono">
            {savedProfiles.length}
          </span>
        </div>

        {savedProfiles.length === 0 ? (
          <div className="saved-models-empty">{msg.models.emptySavedList}</div>
        ) : (
          <div className="saved-models-list">
            {savedProfiles.map((profile) => {
              const isActive = profile.id === activeProfileId;
              const preset = getProviderPreset(profile.providerId);
              const providerName = getProviderDisplayName(profile.providerId);
              const hasKey = hasStoredKeyForSaved(profile, configuredKeys);
              const isConfirmingDelete = confirmDeleteId === profile.id;

              return (
                <div
                  key={profile.id}
                  className={`saved-model-row ${isActive ? "active" : ""}`}
                >
                  <button
                    type="button"
                    className="saved-model-main"
                    onClick={() => {
                      if (!isActive) {
                        void handleActivateProfile(profile);
                      }
                    }}
                    title={
                      isActive
                        ? profile.name
                        : `${msg.models.useModel}: ${profile.name}`
                    }
                  >
                    <div className="saved-model-title-line">
                      <span
                        className={`status-dot ${isActive ? "" : hasKey ? "muted-ok" : "amber"}`}
                      />
                      <span className="saved-model-name">{profile.name}</span>
                      {isActive && (
                        <span className="model-active-badge">
                          <CheckIcon size={10} />
                          {msg.models.activeBadge}
                        </span>
                      )}
                    </div>

                    <div className="saved-model-meta-line">
                      <span className={`region-tag ${preset.region}`}>
                        {providerName}
                      </span>
                      <span className="saved-model-id mono">
                        {profile.model}
                      </span>
                      <span className="saved-model-thinking mono">
                        {profile.thinkingLevel ?? "off"}
                      </span>
                      <span
                        className={`saved-model-key-tag ${hasKey ? "ok" : "warn"}`}
                      >
                        {profile.providerId === "ollama"
                          ? msg.models.badgeKeyless
                          : hasKey
                            ? activeVaultSavedLabel
                            : profile.providerId === "custom_openai"
                              ? msg.models.notConfiguredCustom
                              : msg.models.notConfigured}
                      </span>
                    </div>
                  </button>

                  <div className="saved-model-actions">
                    {!isActive && (
                      <button
                        type="button"
                        className="btn-secondary model-row-use-btn"
                        onClick={() => void handleActivateProfile(profile)}
                      >
                        {msg.models.useModel}
                      </button>
                    )}
                    <button
                      type="button"
                      className="model-icon-btn"
                      title={msg.models.edit}
                      aria-label={msg.models.edit}
                      onClick={() => openEditDrawer(profile)}
                    >
                      <EditIcon size={13} />
                    </button>
                    <button
                      type="button"
                      className="model-icon-btn"
                      title={msg.models.duplicate}
                      aria-label={msg.models.duplicate}
                      onClick={() => void handleDuplicateProfile(profile)}
                    >
                      <CopyIcon size={13} />
                    </button>
                    <button
                      type="button"
                      className={`model-icon-btn danger ${isConfirmingDelete ? "confirming" : ""}`}
                      disabled={savedProfiles.length <= 1}
                      title={
                        isConfirmingDelete
                          ? msg.models.confirmDelete
                          : msg.models.delete
                      }
                      aria-label={msg.models.delete}
                      onClick={() => void handleDeleteProfile(profile)}
                    >
                      {isConfirmingDelete ? (
                        <span className="delete-confirm-text">
                          {msg.models.confirmDelete}
                        </span>
                      ) : (
                        <TrashIcon size={13} />
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Global Task Token Budget Policy */}
      <div className="obs-card">
        <div className="control-list">
          <div className="control-row">
            <div className="control-label-col">
              <span className="control-title">{msg.models.tokenBudget}</span>
              <span className="control-sub mono">
                {config.costPolicy.maxStepsPerTask} steps ·{" "}
                {(config.costPolicy.maxTokensPerTask / 1000).toFixed(0)}k tok ·{" "}
                {config.costPolicy.maxImageDimensionPx}px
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
                  onClick={() => void handleCostPresetChange(preset, label)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Slide-over Draft Editor Drawer (strictly isolated from live running config until Save) */}
      {drawer && activeDrawerPreset && (
        <div
          className="settings-drawer-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={
            drawer.mode === "create"
              ? msg.models.newModelTitle
              : msg.models.editModelTitle
          }
          onClick={() => {
            if (!saving) setDrawer(null);
          }}
        >
          <div
            className="model-editor-drawer"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="model-drawer-header">
              <h3>
                {drawer.mode === "create"
                  ? msg.models.newModelTitle
                  : msg.models.editModelTitle}
              </h3>
              <button
                type="button"
                className="modal-icon-close"
                disabled={saving}
                onClick={() => setDrawer(null)}
                aria-label={msg.models.cancel}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            <div className="model-drawer-body">
              {/* 1. Custom Display Name */}
              <div className="field-row">
                <label>{msg.models.profileNameLabel}</label>
                <input
                  className="obs-input"
                  value={drawer.name}
                  placeholder={msg.models.profileNamePlaceholder}
                  autoFocus
                  onChange={(e) => {
                    setFormError("");
                    setDrawer((prev) =>
                      prev
                        ? { ...prev, name: e.target.value, nameTouched: true }
                        : prev,
                    );
                  }}
                />
              </div>

              {/* 2. Compact Provider Preset Selector */}
              <div className="field-row">
                <label>{msg.models.providerPresetLabel}</label>
                <div className="drawer-provider-grid">
                  {PROVIDER_PRESETS.map((p) => {
                    const selected = p.id === drawer.providerId;
                    const displayName =
                      p.id === "custom_openai" ? msg.models.customName : p.name;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        className={`drawer-provider-pill ${selected ? "selected" : ""}`}
                        onClick={() => handleDraftSelectProvider(p.id)}
                      >
                        <span className="drawer-provider-name">
                          {displayName}
                        </span>
                        <span className={`region-tag ${p.region}`}>
                          {p.id === "custom_openai"
                            ? msg.models.regionCustom
                            : p.region === "domestic"
                              ? msg.models.regionDomestic
                              : p.region === "local"
                                ? msg.models.regionLocal
                                : msg.models.regionGlobal}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 3. Custom Protocol Selector */}
              {drawer.providerId === "custom_openai" && (
                <div className="field-row">
                  <label>{msg.models.protocol}</label>
                  <select
                    className="obs-select full-width"
                    value={drawer.protocol}
                    onChange={(e) => {
                      setModelListResult(null);
                      const proto = e.target.value as LlmProtocol;
                      setDrawer((prev) =>
                        prev ? { ...prev, protocol: proto } : prev,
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

              {/* 4. Model ID + Fetch Models */}
              <div className="field-row">
                <label>Model ID</label>
                <div className="input-action-row">
                  <input
                    className="obs-input mono"
                    value={drawer.model}
                    onChange={(e) => {
                      setFormError("");
                      const val = e.target.value;
                      setDrawer((prev) =>
                        prev
                          ? {
                              ...prev,
                              model: val,
                              name: prev.nameTouched
                                ? prev.name
                                : suggestSavedProfileName(
                                    prev.providerId,
                                    val,
                                    msg.models.customName,
                                  ),
                            }
                          : prev,
                      );
                    }}
                  />
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={fetchingModels}
                    onClick={() => void handleDraftFetchModels()}
                  >
                    {fetchingModels
                      ? msg.models.fetchingModels
                      : msg.models.fetchModels}
                  </button>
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
                          const selected = drawer.model === modelId;
                          return (
                            <button
                              key={modelId}
                              type="button"
                              className={`model-id-chip ${selected ? "selected" : ""}`}
                              onClick={() => {
                                setDrawer((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        model: modelId,
                                        name: prev.nameTouched
                                          ? prev.name
                                          : suggestSavedProfileName(
                                              prev.providerId,
                                              modelId,
                                              msg.models.customName,
                                            ),
                                      }
                                    : prev,
                                );
                              }}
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

              {/* 5. Base URL */}
              <div className="field-row">
                <label>Base URL</label>
                <input
                  className="obs-input mono"
                  value={drawer.baseUrl}
                  placeholder={activeDrawerPreset.defaultBaseUrl}
                  onChange={(e) => {
                    setFormError("");
                    const val = e.target.value;
                    setDrawer((prev) =>
                      prev ? { ...prev, baseUrl: val } : prev,
                    );
                  }}
                />
              </div>

              {/* 6. Encrypted API Key */}
              {drawer.providerId !== "ollama" ? (
                <div className="field-row">
                  <label>
                    {drawer.providerId === "custom_openai"
                      ? msg.models.apiKeyOptional
                      : "API Key"}
                  </label>
                  <div className="input-action-row">
                    <input
                      type="password"
                      className="obs-input mono"
                      value={drawer.apiKeyDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrawer((prev) =>
                          prev
                            ? {
                                ...prev,
                                apiKeyDraft: val,
                                clearStoredKey: val
                                  ? false
                                  : prev.clearStoredKey,
                              }
                            : prev,
                        );
                      }}
                      placeholder={
                        drawerHasExistingStoredKey
                          ? msg.models.keyKeepExistingPlaceholder
                          : drawer.providerId === "custom_openai"
                            ? msg.models.apiKeyPlaceholderCustom
                            : msg.models.apiKeyPlaceholder(
                                getProviderDisplayName(drawer.providerId),
                              )
                      }
                    />
                    {drawerHasExistingStoredKey && (
                      <button
                        type="button"
                        className="btn-danger"
                        onClick={() =>
                          setDrawer((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  apiKeyDraft: "",
                                  clearStoredKey: true,
                                }
                              : prev,
                          )
                        }
                      >
                        {msg.models.clear}
                      </button>
                    )}
                  </div>
                  <span
                    className={`keychain-status ${
                      drawer.apiKeyDraft.trim() || drawerHasExistingStoredKey
                        ? ""
                        : "muted"
                    }`}
                  >
                    <span
                      className={`status-dot ${
                        drawer.apiKeyDraft.trim() || drawerHasExistingStoredKey
                          ? ""
                          : "amber"
                      }`}
                    />
                    {drawer.apiKeyDraft.trim()
                      ? msg.models.keyPendingSave
                      : drawer.clearStoredKey
                        ? msg.models.keyWillBeCleared
                        : drawerHasExistingStoredKey
                          ? activeVaultSavedLabel
                          : drawer.providerId === "custom_openai"
                            ? msg.models.notConfiguredCustom
                            : msg.models.notConfigured}
                  </span>
                </div>
              ) : (
                <div className="drawer-keyless-banner">
                  <span className="status-dot" />
                  <span>
                    {msg.models.keylessLocal} ·{" "}
                    {activeDrawerPreset.defaultBaseUrl}
                  </span>
                </div>
              )}

              {/* 7. Per-Profile Thinking Level */}
              <div className="field-row">
                <label>{msg.models.thinkingLevel}</label>
                <div className="segmented-control">
                  {(
                    ["auto", "off", "low", "medium", "high"] as ThinkingLevel[]
                  ).map((level) => (
                    <button
                      key={level}
                      type="button"
                      className={`seg-btn mono ${drawer.thinkingLevel === level ? "active" : ""}`}
                      onClick={() =>
                        setDrawer((prev) =>
                          prev ? { ...prev, thinkingLevel: level } : prev,
                        )
                      }
                    >
                      {level}
                    </button>
                  ))}
                </div>
                <span className="control-sub">
                  {msg.models.thinkingLevelSub}
                </span>
              </div>

              {/* 8. Activate Immediately Toggle (for create or inactive edit) */}
              {(drawer.mode === "create" ||
                drawer.editingId !== activeProfileId) && (
                <label className="drawer-checkbox-row">
                  <input
                    type="checkbox"
                    checked={drawer.activateOnSave}
                    onChange={(e) =>
                      setDrawer((prev) =>
                        prev
                          ? { ...prev, activateOnSave: e.target.checked }
                          : prev,
                      )
                    }
                  />
                  <span>{msg.models.setActiveAfterSave}</span>
                </label>
              )}

              {formError && <div className="drawer-error-banner">{formError}</div>}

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

            <div className="model-drawer-footer">
              <button
                type="button"
                className="btn-secondary"
                disabled={testing || saving}
                onClick={() => void handleDraftTestConnection()}
              >
                {testing ? msg.models.testing : msg.models.test}
              </button>

              <div className="model-drawer-footer-right">
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={saving}
                  onClick={() => setDrawer(null)}
                >
                  {msg.models.cancel}
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={saving}
                  onClick={() => void handleSaveDrawer()}
                >
                  {drawer.mode === "create" && drawer.activateOnSave
                    ? msg.models.saveAndActivate
                    : msg.models.saveProfile}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
