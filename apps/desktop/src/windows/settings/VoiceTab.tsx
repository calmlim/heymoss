import React from "react";
import type {
  MicTriggerMode,
  OrbClickAction,
  OutputMode,
  SttMode,
  TtsMode,
} from "@heymoss/shared";
import {
  deleteProviderSecret,
  listConfiguredProviders,
  saveProviderSecret,
} from "../../bridge";
import { STT_LANGUAGE_OPTIONS, type VoiceTabProps } from "./types";

export function VoiceTab({
  config,
  latestConfigRef,
  msg,
  persistConfig,
  updateConfigDebounced,
  flushDebouncedSave,
  showToast,
  configuredKeys,
  setConfiguredKeys,
  voiceSttKeyDraft,
  setVoiceSttKeyDraft,
  voiceTtsKeyDraft,
  setVoiceTtsKeyDraft,
  handlePreviewTts,
}: VoiceTabProps): React.ReactElement {
  return (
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
  );
}
