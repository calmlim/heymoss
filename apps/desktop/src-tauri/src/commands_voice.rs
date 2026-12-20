use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};

use crate::audio::{self, NativeRecordingResult};
use crate::config::resolve_effective_stt_language;
use crate::perception::trigger_background_voice_precapture;
use crate::platform::traits::DesktopPlatform;
use crate::security;
use crate::security::secret_store::SecretStorageMode;
use crate::AppRuntimeState;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceTranscribeResponse {
    pub text: String,
    pub latency_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceSynthesizeResponse {
    pub audio_base64: String,
    pub mime_type: String,
    pub latency_ms: u64,
}

fn is_loopback_url(url: Option<&str>) -> bool {
    let Some(u) = url else {
        return false;
    };
    let lower = u.trim().to_lowercase();
    lower.starts_with("http://127.0.0.1")
        || lower.starts_with("http://localhost")
        || lower.starts_with("http://[::1]")
}

fn load_voice_key_or_default(
    platform: &dyn DesktopPlatform,
    mode: SecretStorageMode,
    dedicated_slot: &str,
    default_provider: &str,
    default_secret_key: Option<&str>,
    service_url: Option<&str>,
) -> Result<Option<String>, String> {
    if let Some(key) = security::secret_store::load_api_key(platform, mode, dedicated_slot)? {
        return Ok(Some(key));
    }
    if is_loopback_url(service_url) || default_provider == "ollama" {
        return Ok(None);
    }
    security::secret_store::load_api_key_for_profile(
        platform,
        mode,
        default_provider,
        default_secret_key,
    )
}

#[tauri::command]
pub(crate) async fn start_native_mic(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    gated: Option<bool>,
) -> Result<(), String> {
    let os_locale = state.platform.system_locale();
    let (threshold, use_system_stt, stt_lang, echo_cancellation, pause_on_system_audio) = state
        .config
        .read()
        .map(|c| {
            (
                c.voice_engine.vad_energy_threshold as f32,
                c.voice_engine.stt_mode == "system_browser",
                resolve_effective_stt_language(&c, &os_locale),
                c.voice_engine.echo_cancellation,
                c.voice_engine.pause_listen_on_system_audio,
            )
        })
        .unwrap_or((0.035, true, "en-US".into(), true, false));

    let use_gated = gated.unwrap_or(true);
    let platform = state.platform.clone();
    let audio = state.audio.clone();

    tokio::task::spawn_blocking(move || {
        let live_stt_factory: Option<audio::LiveSttFactory> = if use_system_stt {
            let emit_app = app.clone();
            let stt_platform = platform.clone();
            Some(Box::new(move || {
                match stt_platform.start_live_speech_stream(
                    &stt_lang,
                    Box::new(move |text, is_final| {
                        let _ = emit_app.emit(
                            "heymoss://voice-interim",
                            audio::VoiceInterimPayload { text, is_final },
                        );
                    }),
                ) {
                    Ok(stream) => stream,
                    Err(err) => {
                        tracing::debug!("Live speech stream skipped (fallback to WAV STT): {err}");
                        None
                    }
                }
            }))
        } else {
            None
        };

        audio.start_recording(
            app,
            platform,
            audio::MicCaptureOptions {
                vad_threshold: threshold,
                gated: use_gated,
                echo_cancellation,
                pause_on_system_audio,
            },
            live_stt_factory,
        )
    })
    .await
    .map_err(|e| format!("Audio start worker panicked: {e}"))?
}

#[tauri::command]
pub(crate) async fn stop_native_mic(
    state: State<'_, AppRuntimeState>,
) -> Result<NativeRecordingResult, String> {
    // Speculatively pre-capture a lightweight 960px screen frame in parallel with
    // recording teardown / STT so visual voice commands pay 0ms capture overhead.
    if let Ok(cfg) = state.config.read().map(|g| g.clone()) {
        trigger_background_voice_precapture(
            state.platform.clone(),
            cfg,
            state.precaptured_screen.clone(),
        );
    }
    let audio = state.audio.clone();
    tokio::task::spawn_blocking(move || audio.stop_recording())
        .await
        .map_err(|e| format!("Audio stop worker panicked: {e}"))?
}

#[tauri::command]
pub(crate) async fn cancel_native_mic(state: State<'_, AppRuntimeState>) -> Result<(), String> {
    state.precaptured_screen.clear();
    let audio = state.audio.clone();
    tokio::task::spawn_blocking(move || audio.cancel_recording())
        .await
        .map_err(|e| format!("Audio cancel worker panicked: {e}"))?
}

#[tauri::command]
pub(crate) async fn transcribe_voice(
    state: State<'_, AppRuntimeState>,
    audio_base64: String,
    mime_type: String,
) -> Result<VoiceTranscribeResponse, String> {
    let cfg = state.config.read().map_err(|e| e.to_string())?.clone();
    // Idempotent parallel pre-capture while STT runs (skipped if stop_native_mic already captured)
    trigger_background_voice_precapture(
        state.platform.clone(),
        cfg.clone(),
        state.precaptured_screen.clone(),
    );

    // Zero-config OS-native speech recognition (macOS Speech.framework / Windows System.Speech)
    let os_locale = state.platform.system_locale();
    let effective_stt_lang = resolve_effective_stt_language(&cfg, &os_locale);
    if cfg.voice_engine.stt_mode == "system_browser" {
        use base64::Engine as _;
        let wav_bytes = base64::engine::general_purpose::STANDARD
            .decode(audio_base64.trim())
            .map_err(|e| format!("Invalid WAV base64 payload: {e}"))?;
        let platform = state.platform.clone();
        let lang = effective_stt_lang.clone();
        let res =
            tokio::task::spawn_blocking(move || platform.transcribe_wav_native(&wav_bytes, &lang))
                .await
                .map_err(|e| format!("Native speech worker panicked: {e}"))?
                .map_err(|e| e.to_string())?;
        return Ok(VoiceTranscribeResponse {
            text: res.text,
            latency_ms: res.latency_ms,
            engine: Some(res.engine),
        });
    }

    let mut effective_voice_cfg = cfg.voice_engine.clone();
    effective_voice_cfg.stt_language = effective_stt_lang;

    let secret_mode = SecretStorageMode::from_config_str(&cfg.secret_storage_mode);
    let api_key = load_voice_key_or_default(
        &*state.platform,
        secret_mode,
        "voice_stt",
        &cfg.model_routing.default_profile.provider_id,
        cfg.model_routing.default_profile.secret_key.as_deref(),
        cfg.voice_engine.stt_base_url.as_deref(),
    )?;
    let endpoint = state.sidecar.get_or_spawn().await?;

    let res = state
        .http
        .post(format!("{}/v1/voice/transcribe", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "audioBase64": audio_base64,
            "mimeType": mime_type,
            "voiceConfig": effective_voice_cfg,
            "apiKey": api_key,
        }))
        .send()
        .await
        .map_err(|e| format!("Sidecar STT request error: {e}"))?;

    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(format!("STT failed: {body}"));
    }

    let mut out = res
        .json::<VoiceTranscribeResponse>()
        .await
        .map_err(|e| format!("Invalid STT payload: {e}"))?;
    if out.engine.is_none() {
        out.engine = Some("openai_compatible".into());
    }
    Ok(out)
}

#[tauri::command]
pub(crate) async fn synthesize_voice(
    state: State<'_, AppRuntimeState>,
    text: String,
) -> Result<VoiceSynthesizeResponse, String> {
    let cfg = state.config.read().map_err(|e| e.to_string())?.clone();
    let secret_mode = SecretStorageMode::from_config_str(&cfg.secret_storage_mode);
    let api_key = load_voice_key_or_default(
        &*state.platform,
        secret_mode,
        "voice_tts",
        &cfg.model_routing.default_profile.provider_id,
        cfg.model_routing.default_profile.secret_key.as_deref(),
        cfg.voice_engine.tts_base_url.as_deref(),
    )?;
    let endpoint = state.sidecar.get_or_spawn().await?;

    let res = state
        .http
        .post(format!("{}/v1/voice/synthesize", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "text": text,
            "voiceConfig": cfg.voice_engine,
            "apiKey": api_key,
        }))
        .send()
        .await
        .map_err(|e| format!("Sidecar TTS request error: {e}"))?;

    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(format!("TTS failed: {body}"));
    }

    res.json::<VoiceSynthesizeResponse>()
        .await
        .map_err(|e| format!("Invalid TTS payload: {e}"))
}
