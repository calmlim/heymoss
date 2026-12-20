import React, { useEffect, useState } from "react";
import {
  DEFAULT_WAKE_WORDS,
  type MicTriggerMode,
  type OrbClickAction,
  type OutputMode,
  type ReplyVerbosity,
  type StartupListeningMode,
  type SttMode,
  type TtsMode,
} from "@heymoss/shared";
import {
  deleteProviderSecret,
  listConfiguredProviders,
  saveProviderSecret,
} from "../../bridge";
import { STT_LANGUAGE_OPTIONS, type VoiceTabProps } from "./types";
import { useImeSafeEnter } from "../../hooks/useImeSafeEnter";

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
  const startupMode: StartupListeningMode =
    config.voiceEngine.startupMode ?? "standby";
  const requireWakeWord = config.voiceEngine.requireWakeWord !== false;
  const echoCancellation = config.voiceEngine.echoCancellation !== false;
  const pauseOnMedia = config.voiceEngine.pauseListenOnSystemAudio === true;
  const wakeWordsValue = (
    config.voiceEngine.wakeWords?.length
      ? config.voiceEngine.wakeWords
      : [...DEFAULT_WAKE_WORDS]
  ).join("; ");
  const [wakeWordsDraft, setWakeWordsDraft] = useState(wakeWordsValue);
  useEffect(() => {
    setWakeWordsDraft(wakeWordsValue);
  }, [wakeWordsValue]);

  const commitWakeWords = async (raw: string) => {
    // Split multiple wake phrases by semicolon or newline so commas inside "Hey, moss" stay intact
    const parsed = raw
      .split(/[;；\n]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const nextWords = parsed.length > 0 ? parsed : [...DEFAULT_WAKE_WORDS];
    await persistConfig(
      {
        ...latestConfigRef.current,
        voiceEngine: {
          ...latestConfigRef.current.voiceEngine,
          wakeWords: nextWords,
        },
      },
      msg.companion.wakeWordsLabel,
    );
  };

  const wakeWordsImeProps = useImeSafeEnter(() => {
    void commitWakeWords(wakeWordsDraft);
  });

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
                      {msg.companion.startupStateTitle}
                    </span>
                    <span className="control-sub">
                      {msg.companion.startupStateSub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["standby", msg.companion.startupStandby],
                        ["auto_listen", msg.companion.startupAutoListen],
                      ] as Array<[StartupListeningMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${startupMode === mode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              // Switching to Auto Listen works naturally with continuous turn-taking
                              micTriggerMode:
                                mode === "auto_listen"
                                  ? "continuous"
                                  : latestConfigRef.current.micTriggerMode,
                              voiceEngine: {
                                ...latestConfigRef.current.voiceEngine,
                                startupMode: mode,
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
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.companion.wakeWordTitle}
                    </span>
                    <span className="control-sub">
                      {msg.companion.wakeWordSub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={requireWakeWord}
                    className={`obs-switch ${requireWakeWord ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        voiceEngine: {
                          ...latestConfigRef.current.voiceEngine,
                          requireWakeWord:
                            !(
                              latestConfigRef.current.voiceEngine
                                .requireWakeWord !== false
                            ),
                        },
                      })
                    }
                  />
                </div>

                {requireWakeWord && (
                  <div className="voice-engine-drawer">
                    <div className="field-row">
                      <label className="field-label">
                        {msg.companion.wakeWordsLabel}
                      </label>
                      <input
                        className="obs-input"
                        value={wakeWordsDraft}
                        onChange={(e) => setWakeWordsDraft(e.target.value)}
                        onBlur={() => void commitWakeWords(wakeWordsDraft)}
                        {...wakeWordsImeProps}
                        placeholder={msg.companion.wakeWordsPlaceholder}
                      />
                    </div>
                  </div>
                )}

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.companion.echoCancellationTitle}
                    </span>
                    <span className="control-sub">
                      {msg.companion.echoCancellationSub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={echoCancellation}
                    className={`obs-switch ${echoCancellation ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          voiceEngine: {
                            ...latestConfigRef.current.voiceEngine,
                            echoCancellation:
                              !(
                                latestConfigRef.current.voiceEngine
                                  .echoCancellation !== false
                              ),
                          },
                        },
                        msg.companion.echoCancellationTitle,
                      )
                    }
                  />
                </div>

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.companion.pauseOnMediaTitle}
                    </span>
                    <span className="control-sub">
                      {msg.companion.pauseOnMediaSub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={pauseOnMedia}
                    className={`obs-switch ${pauseOnMedia ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          voiceEngine: {
                            ...latestConfigRef.current.voiceEngine,
                            pauseListenOnSystemAudio:
                              latestConfigRef.current.voiceEngine
                                .pauseListenOnSystemAudio !== true,
                          },
                        },
                        msg.companion.pauseOnMediaTitle,
                      )
                    }
                  />
                </div>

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

                {startupMode === "standby" && (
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
                              {
                                ...latestConfigRef.current,
                                micTriggerMode: id,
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
                )}

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.companion.outputMode}
                    </span>
                    <span className="control-sub">
                      {msg.companion.outputModeSub}
                    </span>
                  </div>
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
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.companion.replyVerbosityTitle}
                    </span>
                    <span className="control-sub">
                      {msg.companion.replyVerbositySub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["concise", msg.companion.verbosityConcise],
                        ["action_silent", msg.companion.verbosityActionSilent],
                        ["detailed", msg.companion.verbosityDetailed],
                      ] as Array<[ReplyVerbosity, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${(config.replyVerbosity ?? "concise") === mode ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              replyVerbosity: mode,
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

                {config.outputMode !== "silent_hud" && (
                  <div className="control-row">
                    <span className="control-title">
                      {msg.companion.bargeIn}
                    </span>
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
                              !latestConfigRef.current.voiceEngine
                                .enableBargeIn,
                          },
                        })
                      }
                    />
                  </div>
                )}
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
                  <select
                    className="obs-select"
                    value={config.voiceEngine.sttLanguage || "auto"}
                    onChange={(e) => {
                      const langCode = e.target.value;
                      const label =
                        langCode === "auto"
                          ? msg.companion.sttLanguageAuto
                          : (STT_LANGUAGE_OPTIONS.find(
                              ([code]) => code === langCode,
                            )?.[1] ?? langCode);
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          voiceEngine: {
                            ...latestConfigRef.current.voiceEngine,
                            sttLanguage: langCode,
                          },
                        },
                        label,
                      );
                    }}
                  >
                    <option value="auto">{msg.companion.sttLanguageAuto}</option>
                    {STT_LANGUAGE_OPTIONS.map(([langCode, label]) => (
                      <option key={langCode} value={langCode}>
                        {label}
                      </option>
                    ))}
                  </select>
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
