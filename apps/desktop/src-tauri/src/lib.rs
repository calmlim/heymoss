pub mod audio;
pub mod config;
pub mod host_bridge;
pub mod memory_store;
pub mod platform;
pub mod security;
pub mod sidecar;
pub mod usage_store;

mod commands_chat;
mod commands_pip_skills;
mod commands_voice;
mod perception;
mod tray;
pub mod updater;
mod window_layout;

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, Mutex as StdMutex, RwLock};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use audio::NativeAudioEngine;
use config::{
    config_file_path, load_config_from_path, resolve_effective_ui_language, save_config_to_path,
    HeyMossConfig, ModelProfile,
};
use host_bridge::{spawn_host_bridge, HostBridgeContext, TakeoverGuard};
use memory_store::{
    delete_memory_item, history_file_path, load_chat_history_from_path,
    load_user_memories_from_path, memory_file_path, save_chat_history_to_path,
    save_user_memories_to_path, upsert_memory_item, ChatHistoryEntry, UserMemoryItem,
};
use perception::{
    capture_external_focus_now, resolve_active_target_info, ActiveTargetAppInfo,
    PreCapturedScreenCache,
};
use platform::traits::{DesktopPlatform, PermissionStatus, SystemPermissionCheck};
use security::kill_switch::KillSwitch;
use security::secret_store::SecretStorageMode;
use security::session_token::generate_session_token;
use sidecar::SidecarManager;
use tray::{
    graceful_quit_app, refresh_tray_and_window_titles, refresh_window_titles, resolve_tray_labels,
    setup_system_tray,
};
use usage_store::{
    compute_usage_summary, load_token_usage_from_path, save_token_usage_to_path,
    token_usage_file_path, TokenUsageLedger, TokenUsageSummary,
};
use window_layout::{
    dispatch_action_overlay, hide_action_overlay, hide_ambient_stage_window,
    toggle_window_visibility, OrbWindowLayoutState,
};

pub struct AppRuntimeState {
    pub platform: Arc<dyn DesktopPlatform>,
    pub kill_switch: Arc<KillSwitch>,
    pub audio: Arc<NativeAudioEngine>,
    pub session_token: String,
    pub sidecar: Arc<SidecarManager>,
    pub config: Arc<RwLock<HeyMossConfig>>,
    pub http: reqwest::Client,
    pub pip_stream_active: Arc<AtomicBool>,
    pub orb_layout: StdMutex<OrbWindowLayoutState>,
    pub chat_history: RwLock<Vec<ChatHistoryEntry>>,
    pub user_memories: Arc<RwLock<Vec<UserMemoryItem>>>,
    pub token_usage: RwLock<TokenUsageLedger>,
    pub takeover: Arc<TakeoverGuard>,
    pub host_bridge_url: RwLock<Option<String>>,
    pub overlay_hide_gen: Arc<AtomicU64>,
    pub active_turn_gen: Arc<AtomicU64>,
    pub precaptured_screen: Arc<PreCapturedScreenCache>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeBootstrapInfo {
    pub app_name: &'static str,
    pub app_version: &'static str,
    pub org: &'static str,
    pub platform_name: &'static str,
    pub permissions: PermissionStatus,
    pub kill_switch_locked: bool,
    pub sidecar_token_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachmentPayload {
    pub id: String,
    pub mime_type: String,
    pub base64_data: String,
    pub width: u32,
    pub height: u32,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserTurnPayload {
    pub turn_id: String,
    pub input_channel: String,
    pub text: String,
    #[serde(default)]
    pub attachments: Vec<ImageAttachmentPayload>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub override_execution_mode: Option<String>,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConnectionTestResponse {
    pub ok: bool,
    pub latency_ms: u64,
    pub provider_id: String,
    pub model: String,
    pub message: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelListResponse {
    pub ok: bool,
    pub latency_ms: u64,
    pub models: Vec<String>,
    pub message: String,
}

#[tauri::command]
fn get_active_target_app(state: State<'_, AppRuntimeState>) -> ActiveTargetAppInfo {
    resolve_active_target_info(&state)
}

#[tauri::command]
fn open_settings_tab(app: AppHandle, tab: String) -> Result<(), String> {
    let win = app
        .get_webview_window("settings")
        .ok_or_else(|| "Settings window not found".to_string())?;
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    let _ = app.emit("heymoss://settings-tab", tab);
    Ok(())
}

#[tauri::command]
fn get_runtime_bootstrap(state: State<'_, AppRuntimeState>) -> RuntimeBootstrapInfo {
    RuntimeBootstrapInfo {
        app_name: "HeyMoss",
        app_version: env!("CARGO_PKG_VERSION"),
        org: "HeyMoss",
        platform_name: state.platform.platform_name(),
        permissions: state.platform.check_permissions(),
        kill_switch_locked: state.kill_switch.is_locked(),
        sidecar_token_ready: state.session_token.len() == 64,
    }
}

#[tauri::command]
fn get_system_permissions(state: State<'_, AppRuntimeState>) -> Vec<SystemPermissionCheck> {
    state.platform.detailed_permissions()
}

#[tauri::command]
async fn open_permission_settings(
    state: State<'_, AppRuntimeState>,
    permission_id: String,
) -> Result<(), String> {
    let platform = state.platform.clone();
    let id = permission_id.trim().to_string();
    tokio::task::spawn_blocking(move || platform.open_permission_settings(&id))
        .await
        .map_err(|e| format!("Permission settings worker panicked: {e}"))?
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn load_config(state: State<'_, AppRuntimeState>) -> Result<HeyMossConfig, String> {
    state
        .config
        .read()
        .map(|g| g.clone())
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn save_config(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    new_config: HeyMossConfig,
) -> Result<HeyMossConfig, String> {
    let (prev_mode, prev_lang) = state
        .config
        .read()
        .map(|g| {
            (
                SecretStorageMode::from_config_str(&g.secret_storage_mode),
                g.language.clone(),
            )
        })
        .unwrap_or((SecretStorageMode::LocalEncrypted, "en-US".into()));
    let next_mode = SecretStorageMode::from_config_str(&new_config.secret_storage_mode);

    let path = config_file_path()?;
    save_config_to_path(&path, &new_config)?;
    {
        let mut guard = state.config.write().map_err(|e| e.to_string())?;
        *guard = new_config.clone();
    }
    if prev_mode != next_mode {
        let _ =
            security::secret_store::migrate_storage_mode(&*state.platform, prev_mode, next_mode);
    }
    if prev_lang != new_config.language {
        let os_locale = state.platform.system_locale();
        let effective_lang = resolve_effective_ui_language(&new_config.language, &os_locale);
        refresh_tray_and_window_titles(&app, &effective_lang);
    }
    if !new_config.show_action_overlay {
        hide_action_overlay(&app, &state.overlay_hide_gen);
    }
    if new_config.screen_vision_paused {
        state.precaptured_screen.clear();
    }
    let _ = app.emit("heymoss://config-updated", &new_config);
    Ok(new_config)
}

#[tauri::command]
async fn trigger_emergency_stop(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
) -> Result<bool, String> {
    state.kill_switch.trigger_emergency_stop();
    state.takeover.reset();
    hide_action_overlay(&app, &state.overlay_hide_gen);
    hide_ambient_stage_window(&app);
    state.sidecar.emergency_stop().await;
    let lang = state
        .config
        .read()
        .map(|c| c.language.clone())
        .unwrap_or_else(|_| "en-US".into());
    let effective_lang = resolve_effective_ui_language(&lang, &state.platform.system_locale());
    let stop_notice = resolve_tray_labels(&effective_lang).emergency_stop_notice;
    let _ = app.emit("heymoss://orb-state", "idle");
    let _ = app.emit("heymoss://hud-notice", stop_notice);
    Ok(state.kill_switch.is_locked())
}

#[tauri::command]
async fn quit_app(app: AppHandle) -> Result<(), String> {
    graceful_quit_app(&app).await;
    Ok(())
}

pub(crate) fn active_secret_mode(state: &AppRuntimeState) -> SecretStorageMode {
    state
        .config
        .read()
        .map(|c| SecretStorageMode::from_config_str(&c.secret_storage_mode))
        .unwrap_or(SecretStorageMode::LocalEncrypted)
}

#[tauri::command]
fn save_provider_secret(
    state: State<'_, AppRuntimeState>,
    provider_id: String,
    secret: String,
) -> Result<(), String> {
    if provider_id.trim().is_empty() || secret.trim().is_empty() {
        return Err("provider_id and secret must not be empty".into());
    }
    let mode = active_secret_mode(&state);
    security::secret_store::store_api_key(&*state.platform, mode, provider_id.trim(), secret.trim())
}

#[tauri::command]
fn delete_provider_secret(
    state: State<'_, AppRuntimeState>,
    provider_id: String,
) -> Result<(), String> {
    let mode = active_secret_mode(&state);
    security::secret_store::delete_api_key(&*state.platform, mode, provider_id.trim())
}

#[tauri::command]
fn clone_provider_secret(
    state: State<'_, AppRuntimeState>,
    from_key: String,
    to_key: String,
) -> Result<bool, String> {
    let mode = active_secret_mode(&state);
    security::secret_store::copy_api_key(&*state.platform, mode, from_key.trim(), to_key.trim())
}

#[tauri::command]
fn list_configured_providers(state: State<'_, AppRuntimeState>) -> Vec<String> {
    let mode = active_secret_mode(&state);
    security::secret_store::list_configured_provider_ids(&*state.platform, mode)
}

#[tauri::command]
async fn fetch_provider_models(
    state: State<'_, AppRuntimeState>,
    profile: ModelProfile,
    api_key_override: Option<String>,
) -> Result<ModelListResponse, String> {
    let mode = active_secret_mode(&state);
    let override_key = api_key_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let api_key = if profile.provider_id == "ollama" {
        None
    } else if let Some(draft_key) = override_key {
        Some(draft_key)
    } else {
        security::secret_store::load_api_key_for_profile(
            &*state.platform,
            mode,
            &profile.provider_id,
            profile.secret_key.as_deref(),
        )?
    };

    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/models/list", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "profile": profile,
            "apiKey": api_key,
        }))
        .send()
        .await
        .map_err(|e| format!("Sidecar request error: {e}"))?;

    res.json::<ModelListResponse>()
        .await
        .map_err(|e| format!("Invalid model-list payload: {e}"))
}

#[tauri::command]
async fn test_provider_connection(
    state: State<'_, AppRuntimeState>,
    profile: ModelProfile,
    api_key_override: Option<String>,
) -> Result<ConnectionTestResponse, String> {
    let mode = active_secret_mode(&state);
    let override_key = api_key_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let api_key = if profile.provider_id == "ollama" {
        None
    } else if let Some(draft_key) = override_key {
        Some(draft_key)
    } else {
        security::secret_store::load_api_key_for_profile(
            &*state.platform,
            mode,
            &profile.provider_id,
            profile.secret_key.as_deref(),
        )?
    };

    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/test-connection", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "profile": profile,
            "apiKey": api_key,
        }))
        .send()
        .await
        .map_err(|e| format!("Sidecar request error: {e}"))?;

    res.json::<ConnectionTestResponse>()
        .await
        .map_err(|e| format!("Invalid test-connection payload: {e}"))
}

#[tauri::command]
fn launch_local_app(state: State<'_, AppRuntimeState>, app_name: String) -> Result<(), String> {
    state
        .platform
        .launch_app(&app_name)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn resolve_tool_approval(
    state: State<'_, AppRuntimeState>,
    action_id: String,
    approved: bool,
) -> Result<bool, String> {
    if approved {
        // User moved the mouse to click "Approve" on HeyMoss's own popover; reset
        // cursor baseline so the approved action is not mistaken for manual takeover.
        state.takeover.reset();
    }
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/approvals/resolve", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "actionId": action_id,
            "approved": approved,
        }))
        .send()
        .await
        .map_err(|e| format!("Sidecar approval resolution error: {e}"))?;

    let payload = res
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid approval response: {e}"))?;
    Ok(payload
        .get("resolved")
        .and_then(|v| v.as_bool())
        .unwrap_or(false))
}

#[tauri::command]
async fn get_audit_timeline(
    state: State<'_, AppRuntimeState>,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .get(format!("{}/v1/audit", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed reading audit timeline: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid audit payload: {e}"))
}

#[tauri::command]
async fn clear_audit_timeline(state: State<'_, AppRuntimeState>) -> Result<bool, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .delete(format!("{}/v1/audit", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed clearing audit timeline: {e}"))?;
    Ok(res.status().is_success())
}

#[tauri::command]
fn get_chat_history(state: State<'_, AppRuntimeState>) -> Vec<ChatHistoryEntry> {
    state
        .chat_history
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn clear_chat_history(app: AppHandle, state: State<'_, AppRuntimeState>) -> Result<(), String> {
    {
        let mut guard = state.chat_history.write().map_err(|e| e.to_string())?;
        guard.clear();
        if let Ok(path) = history_file_path() {
            save_chat_history_to_path(&path, &guard)?;
        }
    }
    let _ = app.emit("heymoss://history-updated", ());
    Ok(())
}

#[tauri::command]
fn delete_chat_history_item(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    id: String,
) -> Result<bool, String> {
    let target = id.trim();
    if target.is_empty() {
        return Ok(false);
    }
    let removed = {
        let mut guard = state.chat_history.write().map_err(|e| e.to_string())?;
        let before = guard.len();
        guard.retain(|e| e.id != target);
        let changed = guard.len() != before;
        if changed {
            if let Ok(path) = history_file_path() {
                save_chat_history_to_path(&path, &guard)?;
            }
        }
        changed
    };
    if removed {
        let _ = app.emit("heymoss://history-updated", ());
    }
    Ok(removed)
}

#[tauri::command]
fn list_user_memories(state: State<'_, AppRuntimeState>) -> Vec<UserMemoryItem> {
    state
        .user_memories
        .read()
        .map(|g| g.clone())
        .unwrap_or_default()
}

#[tauri::command]
fn upsert_user_memory(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    id: Option<String>,
    category: String,
    content: String,
) -> Result<UserMemoryItem, String> {
    let item = {
        let mut guard = state.user_memories.write().map_err(|e| e.to_string())?;
        let saved = upsert_memory_item(&mut guard, id.as_deref(), &category, &content)?;
        if let Ok(path) = memory_file_path() {
            save_user_memories_to_path(&path, &guard)?;
        }
        saved
    };
    let _ = app.emit("heymoss://memories-updated", ());
    Ok(item)
}

#[tauri::command]
fn delete_user_memory(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    id: Option<String>,
    query: Option<String>,
) -> Result<usize, String> {
    let removed = {
        let mut guard = state.user_memories.write().map_err(|e| e.to_string())?;
        let count = delete_memory_item(&mut guard, id.as_deref(), query.as_deref());
        if count > 0 {
            if let Ok(path) = memory_file_path() {
                save_user_memories_to_path(&path, &guard)?;
            }
        }
        count
    };
    if removed > 0 {
        let _ = app.emit("heymoss://memories-updated", ());
    }
    Ok(removed)
}

#[tauri::command]
fn get_token_usage_summary(state: State<'_, AppRuntimeState>) -> Result<TokenUsageSummary, String> {
    let today = state.platform.local_calendar_date();
    let guard = state.token_usage.read().map_err(|e| e.to_string())?;
    Ok(compute_usage_summary(&guard, today))
}

#[tauri::command]
fn reset_token_usage(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
) -> Result<TokenUsageSummary, String> {
    let today = state.platform.local_calendar_date();
    let summary = {
        let mut guard = state.token_usage.write().map_err(|e| e.to_string())?;
        *guard = TokenUsageLedger::default();
        if let Ok(path) = token_usage_file_path() {
            save_token_usage_to_path(&path, &guard)?;
        }
        compute_usage_summary(&guard, today)
    };
    let _ = app.emit("heymoss://usage-updated", ());
    Ok(summary)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let session_token = generate_session_token();
    let initial_cfg = config_file_path()
        .map(|p| load_config_from_path(&p))
        .unwrap_or_default();
    let initial_history = history_file_path()
        .map(|p| load_chat_history_from_path(&p))
        .unwrap_or_default();
    let initial_memories = memory_file_path()
        .map(|p| load_user_memories_from_path(&p))
        .unwrap_or_default();
    let initial_token_usage = token_usage_file_path()
        .map(|p| load_token_usage_from_path(&p))
        .unwrap_or_default();
    let shared_memories = Arc::new(RwLock::new(initial_memories));
    let bridge_memories = shared_memories.clone();
    let bridge_memory_path = memory_file_path().ok();

    let platform = platform::create_desktop_platform();
    let tray_style = platform.preferred_tray_icon_style();
    let tray_lang = resolve_effective_ui_language(&initial_cfg.language, &platform.system_locale());
    let kill_switch = Arc::new(KillSwitch::new());
    let shared_config = Arc::new(RwLock::new(initial_cfg));
    let takeover = Arc::new(TakeoverGuard::new());
    let overlay_hide_gen = Arc::new(AtomicU64::new(0));

    let bridge_platform = platform.clone();
    let bridge_kill_switch = kill_switch.clone();
    let bridge_config = shared_config.clone();
    let bridge_token = session_token.clone();
    let bridge_takeover = takeover.clone();
    let bridge_overlay_gen = overlay_hide_gen.clone();

    let runtime = AppRuntimeState {
        platform,
        kill_switch,
        audio: Arc::new(NativeAudioEngine::new()),
        sidecar: Arc::new(SidecarManager::new(session_token.clone())),
        session_token,
        config: shared_config,
        http: reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(12))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new()),
        pip_stream_active: Arc::new(AtomicBool::new(false)),
        orb_layout: StdMutex::new(OrbWindowLayoutState::default()),
        chat_history: RwLock::new(initial_history),
        user_memories: shared_memories,
        token_usage: RwLock::new(initial_token_usage),
        takeover,
        host_bridge_url: RwLock::new(None),
        overlay_hide_gen,
        active_turn_gen: Arc::new(AtomicU64::new(0)),
        precaptured_screen: Arc::new(PreCapturedScreenCache::new()),
    };

    let cmd_bar_shortcut: Option<Shortcut> = "CommandOrControl+Shift+Space".parse().ok();
    let voice_shortcut: Option<Shortcut> = "Alt+Space".parse().ok();
    let handler_cmd = cmd_bar_shortcut;
    let handler_voice = voice_shortcut;

    tauri::Builder::default()
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, shortcut, event| {
                    if handler_cmd.as_ref() == Some(shortcut)
                        && event.state() == ShortcutState::Pressed
                    {
                        let _ = toggle_window_visibility(app, "command-bar");
                    } else if handler_voice.as_ref() == Some(shortcut) {
                        let phase = match event.state() {
                            ShortcutState::Pressed => "pressed",
                            ShortcutState::Released => "released",
                        };
                        let _ = app.emit(
                            "heymoss://voice-hotkey",
                            serde_json::json!({ "phase": phase }),
                        );
                    }
                })
                .build(),
        )
        .on_window_event(|window, event| match event {
            // Keep secondary windows reusable by hiding instead of destroying on close
            WindowEvent::CloseRequested { api, .. } => {
                let label = window.label();
                if label == "settings"
                    || label == "command-bar"
                    || label == "pip-stage"
                    || label == "action-overlay"
                    || label == "ambient-stage"
                {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
            // Stream real OS drag position updates to the floating companion so it
            // sways, tilts, and trails its tails with genuine inertia during native drags.
            WindowEvent::Moved(pos) if window.label() == "orb" => {
                let scale = window.scale_factor().unwrap_or(1.0);
                let _ = window.emit(
                    "heymoss://orb-moved",
                    serde_json::json!({
                        "x": pos.x as f64 / scale,
                        "y": pos.y as f64 / scale,
                    }),
                );
            }
            _ => {}
        })
        .setup(move |app| {
            if let Err(err) = setup_system_tray(app, tray_style, &tray_lang) {
                eprintln!("[HeyMoss] Failed to initialize system tray: {err}");
                tracing::warn!("Failed to initialize system tray: {err}");
            }
            refresh_window_titles(app.handle(), &tray_lang);

            // Register standard OS-safe global shortcuts (never WH_KEYBOARD_LL)
            if let Some(sc) = cmd_bar_shortcut {
                let _ = app.global_shortcut().register(sc);
            }
            if let Some(vsc) = voice_shortcut {
                let _ = app.global_shortcut().register(vsc);
            }

            // Ensure every transparent frameless window has zero native OS shadow backing
            for label in [
                "orb",
                "command-bar",
                "pip-stage",
                "action-overlay",
                "ambient-stage",
            ] {
                if let Some(w) = app.get_webview_window(label) {
                    let _ = w.set_shadow(false);
                }
            }

            if let Some(stage) = app.get_webview_window("ambient-stage") {
                let _ = stage.set_ignore_cursor_events(true);
                let _ = stage.set_focusable(false);
                let _ = stage.set_visible_on_all_workspaces(true);
                let _ = stage.hide();
            }

            // Harden fullscreen action-overlay window: strictly click-through & non-focusable
            if let Some(ov) = app.get_webview_window("action-overlay") {
                let _ = ov.set_ignore_cursor_events(true);
                let _ = ov.set_focusable(false);
                let _ = ov.set_visible_on_all_workspaces(true);
                let _ = ov.hide();
            }

            // Non-blocking startup warmup for OS native screen capture (e.g. macOS ScreenCaptureKit XPC)
            app.state::<AppRuntimeState>()
                .platform
                .warmup_screen_capture();

            // Spawn loopback-only authenticated Rust Host Desktop Bridge
            let bridge_app_handle = app.handle().clone();
            let overlay_app_handle = app.handle().clone();
            let memory_app_handle = app.handle().clone();
            let overlay_gen_cb = bridge_overlay_gen.clone();
            let bridge_ctx_clone = Arc::new(HostBridgeContext {
                platform: bridge_platform,
                kill_switch: bridge_kill_switch,
                config: bridge_config,
                session_token: bridge_token,
                takeover: bridge_takeover,
                on_overlay_event: Some(Arc::new(move |evt| {
                    dispatch_action_overlay(&overlay_app_handle, &overlay_gen_cb, evt);
                })),
                last_perceived_display_id: RwLock::new("main".into()),
                som_marks: RwLock::new(host_bridge::SomMarkCache::default()),
                user_memories: bridge_memories,
                memory_file_path: bridge_memory_path,
                on_memories_updated: Some(Arc::new(move || {
                    let _ = memory_app_handle.emit("heymoss://memories-updated", ());
                })),
            });
            tauri::async_runtime::spawn(async move {
                if let Ok(url) = spawn_host_bridge(bridge_ctx_clone).await {
                    let state = bridge_app_handle.state::<AppRuntimeState>();
                    if let Ok(mut g) = state.host_bridge_url.write() {
                        *g = Some(url);
                    };
                }
            });

            // Background privacy blacklist & FocusTracker monitor (1.5s interval)
            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut was_locked = false;
                let mut ticker = tokio::time::interval(std::time::Duration::from_millis(1500));
                loop {
                    ticker.tick().await;
                    let state = app_handle.state::<AppRuntimeState>();
                    capture_external_focus_now(&*state.platform);
                    let blacklist = state
                        .config
                        .read()
                        .map(|c| c.privacy_blacklist_apps.clone())
                        .unwrap_or_default();
                    let is_locked = state
                        .platform
                        .is_privacy_locked(&blacklist)
                        .unwrap_or(false);
                    if is_locked != was_locked {
                        was_locked = is_locked;
                        if is_locked {
                            hide_action_overlay(&app_handle, &state.overlay_hide_gen);
                            hide_ambient_stage_window(&app_handle);
                        }
                        let _ = app_handle.emit(
                            "heymoss://orb-state",
                            if is_locked { "privacy_locked" } else { "idle" },
                        );
                    }
                }
            });
            Ok(())
        })
        .manage(runtime)
        .invoke_handler(tauri::generate_handler![
            get_runtime_bootstrap,
            get_system_permissions,
            open_permission_settings,
            load_config,
            save_config,
            window_layout::show_ambient_stage,
            window_layout::resize_ambient_stage,
            window_layout::hide_ambient_stage,
            perception::sample_stage_backdrop_tone,
            window_layout::sync_orb_window_layout,
            window_layout::open_window,
            open_settings_tab,
            get_active_target_app,
            window_layout::hide_window,
            window_layout::toggle_command_bar,
            window_layout::resize_command_bar,
            window_layout::trigger_voice_from_ui,
            trigger_emergency_stop,
            quit_app,
            save_provider_secret,
            delete_provider_secret,
            clone_provider_secret,
            list_configured_providers,
            fetch_provider_models,
            test_provider_connection,
            commands_voice::start_native_mic,
            commands_voice::stop_native_mic,
            commands_voice::cancel_native_mic,
            commands_voice::transcribe_voice,
            commands_voice::synthesize_voice,
            launch_local_app,
            resolve_tool_approval,
            get_audit_timeline,
            clear_audit_timeline,
            get_chat_history,
            clear_chat_history,
            delete_chat_history_item,
            list_user_memories,
            upsert_user_memory,
            delete_user_memory,
            get_token_usage_summary,
            reset_token_usage,
            commands_pip_skills::pip_start,
            commands_pip_skills::pip_navigate,
            commands_pip_skills::pip_set_takeover,
            commands_pip_skills::pip_send_input,
            commands_pip_skills::pip_snapshot,
            commands_pip_skills::pip_stop,
            commands_pip_skills::list_skills,
            commands_pip_skills::save_skill,
            commands_pip_skills::delete_skill,
            commands_pip_skills::replay_skill,
            commands_pip_skills::check_mcp_server_health,
            updater::check_for_app_update,
            updater::open_external_url,
            commands_chat::steer_autonomous_agent,
            commands_chat::submit_user_turn,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HeyMoss desktop shell");
}

#[cfg(test)]
mod perception_tests {
    use super::*;
    use crate::host_bridge::now_unix_ms;
    use crate::perception::{
        collect_desktop_context_and_optional_screen, intent_requests_screen_vision,
        is_window_blacklisted,
    };
    use crate::platform::traits::DesktopWindowInfo;
    use crate::tray::{resolve_tray_labels, TRAY_ICON_COLOR_PNG, TRAY_ICON_TEMPLATE_PNG};
    use crate::window_layout::{compute_orb_compact_dims, resolve_overlay_extra_height};
    use futures_util::StreamExt;
    use tauri::image::Image as TauriImage;

    #[test]
    fn detects_screen_vision_intent_in_zh_and_en() {
        assert!(intent_requests_screen_vision(
            "你能看到我当前操作的窗口是什么么？"
        ));
        assert!(intent_requests_screen_vision(
            "帮我看下屏幕上这个报错是什么"
        ));
        assert!(intent_requests_screen_vision(
            "What's on my current window?"
        ));
        // Spatial & UI element cues should attach a lightweight first-turn frame
        assert!(intent_requests_screen_vision("点一下右上角的登录图标"));
        assert!(intent_requests_screen_vision("帮我把这个弹窗关掉"));
        assert!(intent_requests_screen_vision(
            "Click the submit button on the top right"
        ));
        assert!(intent_requests_screen_vision("把进度条滑块拖到右边"));

        // Non-visual chat / pure scroll / pure commands must stay 0 vision tokens
        assert!(!intent_requests_screen_vision("写一个 Rust 快速排序"));
        assert!(!intent_requests_screen_vision("把网页往下翻页"));
        assert!(!intent_requests_screen_vision("把页面向上滚动一下"));
        assert!(!intent_requests_screen_vision("用谷歌浏览器打开百度"));
        assert!(!intent_requests_screen_vision("用谷歌浏览器打开百度页面"));
        assert!(!intent_requests_screen_vision("查一下我电脑还剩多少电量"));
        assert!(!intent_requests_screen_vision("帮我把音量拉到最大"));
        assert!(!intent_requests_screen_vision("把亮度拉到最低"));
        // Even with "打开", explicit UI target still requests a frame
        assert!(intent_requests_screen_vision("点一下页面里的登录按钮"));
    }

    #[test]
    fn precaptured_screen_cache_reuses_fresh_frame_and_purges_on_mismatch_or_non_visual() {
        use crate::platform::mock::MockPlatform;
        use crate::platform::traits::{CapturedScreenFrame, ForegroundAppInfo};

        let cache = PreCapturedScreenCache::new();
        let make_frame = |tag: &str, disp: &str| CapturedScreenFrame {
            mime_type: "image/jpeg".into(),
            base64_data: tag.into(),
            width: 960,
            height: 540,
            display_id: disp.into(),
        };

        // Matching display + app returns cached frame and clears slot
        cache.store(make_frame("cached-frame-1", "main"), "Google Chrome");
        let hit = cache.take_fresh(Some("main"), Some("Google Chrome"));
        assert_eq!(
            hit.as_ref().map(|f| f.base64_data.as_str()),
            Some("cached-frame-1")
        );
        assert!(cache
            .take_fresh(Some("main"), Some("Google Chrome"))
            .is_none());

        // App or display mismatch invalidates cached frame
        cache.store(make_frame("cached-frame-2", "display:2"), "Google Chrome");
        assert!(cache
            .take_fresh(Some("main"), Some("Google Chrome"))
            .is_none());
        cache.store(make_frame("cached-frame-3", "main"), "Google Chrome");
        assert!(cache.take_fresh(Some("main"), Some("Notes")).is_none());

        // Non-visual turn purges cache and attaches zero images
        let plat = MockPlatform::new(ForegroundAppInfo {
            app_id: "com.google.Chrome".into(),
            app_name: "Google Chrome".into(),
            window_title: "News".into(),
            is_heymoss_self: false,
            pid: 777,
        });
        let cfg = HeyMossConfig::default();
        cache.store(make_frame("cached-frame-4", "main"), "Google Chrome");
        let mut non_visual_turn = UserTurnPayload {
            turn_id: "t-nv".into(),
            input_channel: "voice".into(),
            text: "把页面往下翻页".into(),
            attachments: Vec::new(),
            override_execution_mode: None,
            timestamp: now_unix_ms(),
        };
        let snap_nv = collect_desktop_context_and_optional_screen(
            &plat,
            &cfg,
            &mut non_visual_turn,
            Some(&cache),
        );
        assert!(!snap_nv.screen_capture_attached);
        assert!(non_visual_turn.attachments.is_empty());
        assert!(cache
            .take_fresh(Some("main"), Some("Google Chrome"))
            .is_none());

        // Visual turn reuses precaptured frame directly with zero re-capture
        cache.store(make_frame("pre-captured-fast", "main"), "Google Chrome");
        let mut visual_turn = UserTurnPayload {
            turn_id: "t-vis".into(),
            input_channel: "voice".into(),
            text: "点一下右上角的登录按钮".into(),
            attachments: Vec::new(),
            override_execution_mode: None,
            timestamp: now_unix_ms(),
        };
        let snap_vis = collect_desktop_context_and_optional_screen(
            &plat,
            &cfg,
            &mut visual_turn,
            Some(&cache),
        );
        assert!(snap_vis.screen_capture_attached);
        assert_eq!(visual_turn.attachments.len(), 1);
        assert_eq!(visual_turn.attachments[0].base64_data, "pre-captured-fast");

        // Cancelling / clearing mid-capture invalidates stale in-flight completion (generation guard)
        let stale_gen = cache.begin_capture().expect("begin capture");
        cache.clear();
        cache.finish_capture(
            stale_gen,
            Some((make_frame("stale-after-cancel", "main"), "Google Chrome")),
        );
        assert!(cache
            .take_fresh(Some("main"), Some("Google Chrome"))
            .is_none());

        // Fast streaming STT consumer waits briefly for an in-flight background capture instead of double-capturing
        let cache_arc = Arc::new(PreCapturedScreenCache::new());
        let bg_gen = cache_arc.begin_capture().expect("begin arc capture");
        let producer_cache = cache_arc.clone();
        let producer = std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(35));
            producer_cache.finish_capture(
                bg_gen,
                Some((
                    make_frame("awaited-inflight-frame", "main"),
                    "Google Chrome",
                )),
            );
        });
        let waited = cache_arc.take_fresh_or_wait(
            Some("main"),
            Some("Google Chrome"),
            std::time::Duration::from_millis(300),
        );
        producer.join().unwrap();
        assert_eq!(
            waited.as_ref().map(|f| f.base64_data.as_str()),
            Some("awaited-inflight-frame")
        );
    }

    #[test]
    fn matches_privacy_blacklist_case_insensitively() {
        let win = DesktopWindowInfo {
            app_name: "1Password".into(),
            app_id: "com.1password.1password".into(),
            window_title: "Vault".into(),
            pid: Some(123),
        };
        assert!(is_window_blacklisted(&win, &["1password".into()]));
        assert!(!is_window_blacklisted(&win, &["Keychain Access".into()]));
    }

    #[test]
    fn tray_icons_decode_as_valid_rgba_and_labels_follow_language() {
        let tpl = TauriImage::from_bytes(TRAY_ICON_TEMPLATE_PNG).expect("valid template tray PNG");
        let color = TauriImage::from_bytes(TRAY_ICON_COLOR_PNG).expect("valid color tray PNG");
        assert_eq!(tpl.width(), 44);
        assert_eq!(tpl.height(), 44);
        assert_eq!(color.width(), 64);
        assert_eq!(color.height(), 64);

        assert_eq!(resolve_tray_labels("auto").quit, "Quit HeyMoss");
        assert_eq!(resolve_tray_labels("en-US").quit, "Quit HeyMoss");
        assert_eq!(resolve_tray_labels("zh-CN").quit, "退出 HeyMoss");
        assert_eq!(resolve_tray_labels("zh-TW").quit, "退出 HeyMoss");
        assert_eq!(resolve_tray_labels("ja-JP").quit, "HeyMoss を終了");
        assert_eq!(resolve_tray_labels("ko-KR").quit, "HeyMoss 종료");
        assert_eq!(resolve_tray_labels("es-ES").quit, "Salir de HeyMoss");
        assert_eq!(resolve_tray_labels("fr-FR").quit, "Quitter HeyMoss");
        assert_eq!(resolve_tray_labels("de-DE").quit, "HeyMoss beenden");
        assert_eq!(resolve_tray_labels("pt-BR").quit, "Sair do HeyMoss");
        assert_eq!(resolve_tray_labels("ru-RU").quit, "Выйти из HeyMoss");
        assert_eq!(resolve_tray_labels("ar-SA").quit, "إنهاء HeyMoss");
    }

    #[test]
    fn orb_compact_dims_and_overlay_heights_cover_extreme_scaling() {
        // Ultra-mini 28px without dock stays ultra-compact; with dock ensures room for 5-icon bar
        let (w_mini_no_dock, h_mini_no_dock) = compute_orb_compact_dims(28, false);
        let (w_mini_dock, h_mini_dock) = compute_orb_compact_dims(28, true);
        assert!(w_mini_no_dock < 100.0 && h_mini_no_dock < 110.0);
        assert!(w_mini_dock >= 220.0 && h_mini_dock > h_mini_no_dock);

        // Showcase 180px scales cleanly up to full canvas
        let (w_max, h_max) = compute_orb_compact_dims(180, false);
        assert!(w_max >= 380.0 && h_max >= 400.0);

        // Clamping beyond bounds matches 28 and 180
        assert_eq!(
            compute_orb_compact_dims(8, false),
            compute_orb_compact_dims(28, false)
        );
        assert_eq!(
            compute_orb_compact_dims(999, false),
            compute_orb_compact_dims(180, false)
        );

        // Capsule stays lightweight while 7-item context menu (including Quit) reserves clean room
        assert_eq!(resolve_overlay_extra_height("none"), 0.0);
        assert!(resolve_overlay_extra_height("capsule") < 80.0);
        assert!(resolve_overlay_extra_height("menu") >= 260.0);
        assert_eq!(resolve_effective_ui_language("auto", "zh-CN"), "zh-CN");
        assert_eq!(resolve_effective_ui_language("auto", "ru-RU"), "ru-RU");
        assert_eq!(resolve_effective_ui_language("en-US", "zh-CN"), "en-US");
    }

    #[test]
    fn every_configured_window_has_capability_permission() {
        let tauri_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json"))
                .expect("valid tauri.conf.json");
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json"))
                .expect("valid capabilities/default.json");

        let allowed: std::collections::HashSet<String> = capability["windows"]
            .as_array()
            .expect("capabilities windows array")
            .iter()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect();

        let configured = tauri_conf["app"]["windows"]
            .as_array()
            .expect("tauri app.windows array");
        assert!(!configured.is_empty());

        for win in configured {
            let label = win["label"].as_str().expect("window label");
            assert!(
                allowed.contains(label),
                "Window '{label}' is missing from capabilities/default.json and would be blocked by Tauri v2 ACL"
            );
        }
    }

    #[tokio::test]
    #[ignore = "live local E2E diagnostic sending a real turn through local config, encrypted vault, and Sidecar"]
    async fn live_e2e_sidecar_turn_diagnostic() {
        let cfg = config_file_path()
            .map(|p| load_config_from_path(&p))
            .unwrap_or_default();
        let platform = platform::create_desktop_platform();
        let provider_id = cfg.model_routing.default_profile.provider_id.clone();
        let secret_key = cfg.model_routing.default_profile.secret_key.clone();
        let secret_mode = SecretStorageMode::from_config_str(&cfg.secret_storage_mode);
        let api_key = security::secret_store::load_api_key_for_profile(
            &*platform,
            secret_mode,
            &provider_id,
            secret_key.as_deref(),
        )
        .expect("vault read should succeed");
        eprintln!(
            "[E2E] provider_id={}, model={}, protocol={:?}, api_key_present={}",
            provider_id,
            cfg.model_routing.default_profile.model,
            cfg.model_routing.default_profile.protocol,
            api_key.as_ref().is_some_and(|k| !k.is_empty())
        );
        assert!(
            api_key.as_ref().is_some_and(|k| !k.is_empty()),
            "API key must be loaded from migrated vault"
        );

        let token = generate_session_token();
        let sidecar = SidecarManager::new(token.clone());
        let endpoint = sidecar.get_or_spawn().await.expect("sidecar spawn");
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(12))
            .build()
            .unwrap();

        let mut turn = UserTurnPayload {
            turn_id: "e2e-diag-1".into(),
            input_channel: "text".into(),
            text: "你是谁".into(),
            attachments: Vec::new(),
            timestamp: now_unix_ms(),
            override_execution_mode: None,
        };
        let desktop_ctx =
            collect_desktop_context_and_optional_screen(&*platform, &cfg, &mut turn, None);

        let res = client
            .post(format!("{}/v1/chat/stream", endpoint.base_url()))
            .header("Authorization", format!("Bearer {token}"))
            .json(&serde_json::json!({
                "turn": turn,
                "config": cfg,
                "apiKey": api_key,
                "history": [],
                "desktopContext": desktop_ctx,
                "skipFastShortcuts": true
            }))
            .send()
            .await
            .expect("sidecar /v1/chat/stream request");

        let status = res.status();
        eprintln!("[E2E] HTTP status={status}");
        if !status.is_success() {
            let err_body = res.text().await.unwrap_or_default();
            sidecar.emergency_stop().await;
            panic!("sidecar returned error status {status}: {err_body}");
        }

        let mut events = Vec::new();
        let mut stream = res.bytes_stream();
        let mut buf = String::new();
        while let Some(chunk) = stream.next().await {
            let bytes = chunk.expect("chunk");
            buf.push_str(&String::from_utf8_lossy(&bytes));
            while let Some(pos) = buf.find('\n') {
                let line = buf[..pos].trim().to_string();
                buf = buf[pos + 1..].to_string();
                if let Some(payload) = line.strip_prefix("data: ") {
                    eprintln!("[E2E EVENT] {payload}");
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(payload) {
                        events.push(v);
                    }
                }
            }
        }
        sidecar.emergency_stop().await;

        let has_stage_or_delta = events.iter().any(|e| {
            let t = e.get("type").and_then(|v| v.as_str()).unwrap_or("");
            (t == "stage_present"
                && !e
                    .pointer("/presentation/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .is_empty())
                || (t == "delta"
                    && !e
                        .get("text")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .is_empty())
        });
        let has_done = events
            .iter()
            .any(|e| e.get("type").and_then(|v| v.as_str()) == Some("done"));
        assert!(
            has_stage_or_delta,
            "Expected non-empty stage_present or delta event, got {events:?}"
        );
        assert!(has_done, "Expected done event, got {events:?}");
    }

    #[tokio::test]
    #[ignore = "live local E2E benchmark testing real 960px voice precapture, HostBridge, and real configured LLM"]
    async fn live_e2e_vision_precapture_and_llm_benchmark() {
        use crate::perception::trigger_background_voice_precapture;
        use std::time::Instant;

        let mut cfg = config_file_path()
            .map(|p| load_config_from_path(&p))
            .unwrap_or_default();
        cfg.action_approval_policy = "auto_allow".into();

        let platform = platform::create_desktop_platform();
        let provider_id = cfg.model_routing.default_profile.provider_id.clone();
        let secret_key = cfg.model_routing.default_profile.secret_key.clone();
        let secret_mode = SecretStorageMode::from_config_str(&cfg.secret_storage_mode);
        let api_key = security::secret_store::load_api_key_for_profile(
            &*platform,
            secret_mode,
            &provider_id,
            secret_key.as_deref(),
        )
        .expect("vault read should succeed");
        eprintln!(
            "[LIVE-BENCH] provider={}, model={}, protocol={:?}, key_present={}, perms={:?}",
            provider_id,
            cfg.model_routing.default_profile.model,
            cfg.model_routing.default_profile.protocol,
            api_key.as_ref().is_some_and(|k| !k.is_empty()),
            platform.check_permissions()
        );

        // 1. Benchmark background 960px voice precapture + Condvar wait reuse
        let precache = Arc::new(PreCapturedScreenCache::new());
        let t_pre = Instant::now();
        trigger_background_voice_precapture(platform.clone(), cfg.clone(), precache.clone());

        // Simulate realistic 650ms voice STT turnaround while background capture runs in parallel
        tokio::time::sleep(std::time::Duration::from_millis(650)).await;
        let t_collect = Instant::now();
        let mut visual_turn = UserTurnPayload {
            turn_id: "live-bench-vision".into(),
            input_channel: "voice".into(),
            text: "帮我看下当前屏幕显示的主要应用或内容是什么，一句话简短回答，不要操作电脑".into(),
            attachments: Vec::new(),
            override_execution_mode: None,
            timestamp: now_unix_ms(),
        };
        let visual_ctx = collect_desktop_context_and_optional_screen(
            &*platform,
            &cfg,
            &mut visual_turn,
            Some(&*precache),
        );
        let collect_ms = t_collect.elapsed().as_millis();
        let total_pre_ms = t_pre.elapsed().as_millis();
        let img_summary = visual_turn.attachments.first().map(|a| {
            (
                a.width,
                a.height,
                a.base64_data.len() * 3 / 4,
                a.source.clone(),
            )
        });
        eprintln!(
            "[LIVE-BENCH] 1) precapture_attached={}, cache_hits={}, collect_wait_ms={}ms (total_since_voice_end={}ms), img={:?}, note={:?}",
            visual_ctx.screen_capture_attached,
            precache.hit_count(),
            collect_ms,
            total_pre_ms,
            img_summary,
            visual_ctx.screen_capture_note
        );
        if platform.check_permissions().screen_recording && !visual_ctx.privacy_locked {
            assert!(
                visual_ctx.screen_capture_attached,
                "expected 960px screen_frame attached"
            );
            let (w, h, bytes, _) = img_summary.unwrap();
            assert!(w.max(h) <= 960, "expected <=960px precapture, got {w}x{h}");
            eprintln!(
                "[LIVE-BENCH] 960px JPEG size = {:.1} KB",
                bytes as f64 / 1024.0
            );
        }

        // 2. Spawn authenticated Sidecar + HostBridge and run 2 real turns (visual + non-visual)
        let token = generate_session_token();
        let sidecar = sidecar::SidecarManager::new(token.clone());
        let endpoint = sidecar.get_or_spawn().await.expect("sidecar spawn");
        let bridge_ctx = Arc::new(HostBridgeContext {
            platform: platform.clone(),
            kill_switch: Arc::new(KillSwitch::new()),
            config: Arc::new(RwLock::new(cfg.clone())),
            session_token: token.clone(),
            takeover: Arc::new(TakeoverGuard::new()),
            on_overlay_event: None,
            last_perceived_display_id: RwLock::new("main".into()),
            som_marks: RwLock::new(host_bridge::SomMarkCache::default()),
            user_memories: Arc::new(RwLock::new(Vec::new())),
            memory_file_path: None,
            on_memories_updated: None,
        });
        let bridge_url = spawn_host_bridge(bridge_ctx)
            .await
            .expect("host bridge spawn");
        let client = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(12))
            .build()
            .unwrap();

        // Turn A: Visual turn with pre-attached 960px frame -> should NOT call desktop_screenshot redundantly
        let t_llm_vis = Instant::now();
        let res_vis = client
            .post(format!("{}/v1/chat/stream", endpoint.base_url()))
            .header("Authorization", format!("Bearer {token}"))
            .json(&serde_json::json!({
                "turn": visual_turn,
                "config": cfg,
                "apiKey": api_key,
                "history": [],
                "desktopContext": visual_ctx,
                "hostBridgeUrl": bridge_url,
                "skipFastShortcuts": true
            }))
            .send()
            .await
            .expect("visual sidecar request");
        let mut vis_stream = res_vis.bytes_stream();
        let mut vis_body = String::new();
        let mut vis_first_ms: Option<u128> = None;
        while let Some(chunk) = vis_stream.next().await {
            let bytes = chunk.expect("chunk");
            if vis_first_ms.is_none() {
                vis_first_ms = Some(t_llm_vis.elapsed().as_millis());
            }
            vis_body.push_str(&String::from_utf8_lossy(&bytes));
        }
        let vis_total_ms = t_llm_vis.elapsed().as_millis();
        let redundant_shot =
            vis_body.contains("\"desktop.screenshot\"") || vis_body.contains("desktop_screenshot");
        eprintln!(
            "[LIVE-BENCH] 2) Visual LLM turn: first_event={}ms, total={}ms, redundant_screenshot={}",
            vis_first_ms.unwrap_or(0),
            vis_total_ms,
            redundant_shot
        );
        for line in vis_body.lines().filter(|l| {
            l.contains("stage_present") || l.contains("tool_call") || l.contains("error")
        }) {
            eprintln!(
                "   [VIS-EVT] {}",
                line.chars().take(260).collect::<String>()
            );
        }
        assert!(vis_body.contains("stage_present") || vis_body.contains("\"delta\""));

        // Turn B: Non-visual system query (shell_exec battery check) -> 0 vision tokens, fast script execution
        let mut shell_turn = UserTurnPayload {
            turn_id: "live-bench-shell".into(),
            input_channel: "voice".into(),
            text: "查一下我这台电脑当前电池电量百分比，一句话告诉我".into(),
            attachments: Vec::new(),
            override_execution_mode: None,
            timestamp: now_unix_ms(),
        };
        let shell_ctx = collect_desktop_context_and_optional_screen(
            &*platform,
            &cfg,
            &mut shell_turn,
            Some(&*precache),
        );
        assert!(
            !shell_ctx.screen_capture_attached,
            "battery query must stay 0 vision tokens"
        );

        let t_llm_shell = Instant::now();
        let res_shell = client
            .post(format!("{}/v1/chat/stream", endpoint.base_url()))
            .header("Authorization", format!("Bearer {token}"))
            .json(&serde_json::json!({
                "turn": shell_turn,
                "config": cfg,
                "apiKey": api_key,
                "history": [],
                "desktopContext": shell_ctx,
                "hostBridgeUrl": bridge_url,
                "skipFastShortcuts": true
            }))
            .send()
            .await
            .expect("shell sidecar request");
        let mut shell_stream = res_shell.bytes_stream();
        let mut shell_body = String::new();
        while let Some(chunk) = shell_stream.next().await {
            shell_body.push_str(&String::from_utf8_lossy(&chunk.expect("chunk")));
        }
        let shell_total_ms = t_llm_shell.elapsed().as_millis();
        eprintln!(
            "[LIVE-BENCH] 3) Non-visual shell_exec turn: total={}ms, attached_img={}",
            shell_total_ms, shell_ctx.screen_capture_attached
        );
        for line in shell_body.lines().filter(|l| {
            l.contains("stage_present") || l.contains("tool_call") || l.contains("error")
        }) {
            eprintln!(
                "   [SHL-EVT] {}",
                line.chars().take(260).collect::<String>()
            );
        }
        sidecar.emergency_stop().await;
        assert!(shell_body.contains("stage_present") || shell_body.contains("\"delta\""));
    }
}
