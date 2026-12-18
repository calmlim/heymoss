import React from "react";
import {
  CUSTOM_PROTOCOL_OPTIONS,
  PROVIDER_PRESETS,
  type CostPreset,
  type LlmProtocol,
  type ThinkingLevel,
} from "@heymoss/shared";
import { LockIcon } from "../../components/Icons";
import type { ModelsTabProps } from "./types";

export function ModelsTab({
  config,
  latestConfigRef,
  msg,
  persistConfig,
  updateConfigDebounced,
  flushDebouncedSave,
  configuredKeys,
  activePreset,
  activeProviderDisplayName,
  activeVaultBadgeLabel,
  activeVaultSavedLabel,
  hasStoredKey,
  apiKeyDraft,
  setApiKeyDraft,
  testing,
  testResult,
  fetchingModels,
  modelListResult,
  setModelListResult,
  modelFilter,
  setModelFilter,
  handleSelectProvider,
  handleSaveKey,
  handleDeleteKey,
  handleFetchModels,
  handleTestConnection,
  handleCostPresetChange,
}: ModelsTabProps): React.ReactElement {
  return (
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
                <div className="control-row" style={{ flexWrap: "wrap" }}>
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.models.thinkingLevel}
                    </span>
                    <span className="control-sub">
                      {msg.models.thinkingLevelSub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      ["auto", "off", "low", "medium", "high"] as ThinkingLevel[]
                    ).map((level) => {
                      const activeLevel: ThinkingLevel =
                        config.modelRouting.defaultProfile.thinkingLevel ??
                        "off";
                      return (
                        <button
                          key={level}
                          type="button"
                          className={`seg-btn mono ${activeLevel === level ? "active" : ""}`}
                          onClick={() =>
                            void persistConfig(
                              {
                                ...latestConfigRef.current,
                                modelRouting: {
                                  ...latestConfigRef.current.modelRouting,
                                  defaultProfile: {
                                    ...latestConfigRef.current.modelRouting
                                      .defaultProfile,
                                    thinkingLevel: level,
                                  },
                                },
                              },
                              `${msg.models.thinkingLevel}: ${level}`,
                            )
                          }
                        >
                          {level}
                        </button>
                      );
                    })}
                  </div>
                </div>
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
  );
}
