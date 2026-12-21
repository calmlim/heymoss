use futures_util::StreamExt;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::commands_pip_skills::ensure_pip_stream_pump;
use crate::memory_store::{
    append_history_turn, history_file_path, save_chat_history_to_path, MAX_LLM_HISTORY_ITEMS,
};
use crate::perception::collect_desktop_context_and_optional_screen;
use crate::security;
use crate::security::secret_store::SecretStorageMode;
use crate::usage_store::{
    record_llm_usage, record_zero_token_hit, save_token_usage_to_path, token_usage_file_path,
    LlmUsageSample, TurnTokenUsage,
};
use crate::window_layout::hide_ambient_stage_window;
use crate::{AppRuntimeState, HistoryItem, UserTurnPayload};

struct TurnUsageTracker {
    provider_used: String,
    model_used: String,
    input_tokens: u64,
    output_tokens: u64,
    cached_input_tokens: u64,
    had_llm_usage: bool,
    had_zero_token_hit: bool,
}

impl TurnUsageTracker {
    fn new(default_provider: String, default_model: String) -> Self {
        Self {
            provider_used: default_provider,
            model_used: default_model,
            input_tokens: 0,
            output_tokens: 0,
            cached_input_tokens: 0,
            had_llm_usage: false,
            had_zero_token_hit: false,
        }
    }

    fn into_turn_usage(self) -> Option<TurnTokenUsage> {
        if self.had_llm_usage {
            let total = self.input_tokens.saturating_add(self.output_tokens);
            Some(TurnTokenUsage {
                input_tokens: self.input_tokens,
                output_tokens: self.output_tokens,
                cached_input_tokens: self.cached_input_tokens,
                total_tokens: total,
                provider_used: (!self.provider_used.trim().is_empty())
                    .then_some(self.provider_used),
                model_used: (!self.model_used.trim().is_empty()).then_some(self.model_used),
                zero_token_hit: None,
            })
        } else if self.had_zero_token_hit {
            Some(TurnTokenUsage {
                input_tokens: 0,
                output_tokens: 0,
                cached_input_tokens: 0,
                total_tokens: 0,
                provider_used: None,
                model_used: None,
                zero_token_hit: Some(true),
            })
        } else {
            None
        }
    }
}

fn append_chat_history(
    app: &AppHandle,
    state: &AppRuntimeState,
    user_text: &str,
    assistant_text: &str,
    input_channel: &str,
    token_usage: Option<TurnTokenUsage>,
) {
    let updated = if let Ok(mut guard) = state.chat_history.write() {
        let added = append_history_turn(
            &mut guard,
            user_text,
            assistant_text,
            Some(input_channel),
            token_usage,
        );
        if added {
            if let Ok(path) = history_file_path() {
                if let Err(err) = save_chat_history_to_path(&path, &guard) {
                    tracing::warn!("Failed persisting chat history: {err}");
                }
            }
        }
        added
    } else {
        false
    };
    if updated {
        let _ = app.emit("heymoss://history-updated", ());
    }
}

fn handle_stream_side_effects(
    app: &AppHandle,
    state: &AppRuntimeState,
    endpoint_base: &str,
    json_val: &serde_json::Value,
    assistant_acc: &mut String,
    turn_usage: &mut TurnUsageTracker,
) {
    let evt_type = json_val.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match evt_type {
        "approval_required" => {
            let _ = app.emit("heymoss://orb-state", "waiting_approval");
            // Window presentation is triggered by AmbientStageWindow.tsx right after React
            // mounts the approval card so no empty translucent frame ever flashes on screen.
        }
        "stage_narration" => {
            // Execution status & live narration stay inside the floating Orb capsule;
            // only final outputs project onto the spatial canvas.
        }
        "stage_present" => {
            // AmbientStageWindow.tsx measures the mounted DOM and invokes `show_ambient_stage`
            // on the first paint frame so text is always rendered before the window appears.
        }
        "error" => {
            // Handled and sized cleanly by AmbientStageWindow.tsx after DOM mount.
        }
        "tool_call" => {
            let _ = app.emit("heymoss://orb-state", "acting");
            let tool_name = json_val
                .get("toolName")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if tool_name != "hud.present" {
                // Hide any previous final-output canvas while executing new desktop/browser actions
                hide_ambient_stage_window(app);
            }
            if tool_name.starts_with("browser.") {
                ensure_pip_stream_pump(
                    app.clone(),
                    endpoint_base.to_string(),
                    state.sidecar.session_token().to_string(),
                    state.pip_stream_active.clone(),
                );
                if let Some(win) = app.get_webview_window("pip-stage") {
                    let _ = win.show();
                }
            }
        }
        "route" => {
            if let Some(pid) = json_val.get("providerUsed").and_then(|v| v.as_str()) {
                if !pid.trim().is_empty() {
                    turn_usage.provider_used = pid.trim().to_string();
                }
            }
            if let Some(mdl) = json_val.get("modelUsed").and_then(|v| v.as_str()) {
                if !mdl.trim().is_empty() {
                    turn_usage.model_used = mdl.trim().to_string();
                }
            }
            if json_val.get("target").and_then(|v| v.as_str()) == Some("virtual_browser") {
                ensure_pip_stream_pump(
                    app.clone(),
                    endpoint_base.to_string(),
                    state.sidecar.session_token().to_string(),
                    state.pip_stream_active.clone(),
                );
            }
        }
        "usage" => {
            let raw_in = json_val
                .get("inputTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let raw_out = json_val
                .get("outputTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let raw_cached = json_val
                .get("cachedInputTokens")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            let provider = json_val
                .get("providerId")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&turn_usage.provider_used)
                .to_string();
            let model = json_val
                .get("model")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(&turn_usage.model_used)
                .to_string();
            let cached_included = json_val
                .get("cachedIncludedInInput")
                .and_then(|v| v.as_bool())
                .unwrap_or_else(|| provider != "anthropic");

            if raw_in > 0 || raw_out > 0 || raw_cached > 0 {
                let today = state.platform.local_calendar_date();
                if let Ok(mut guard) = state.token_usage.write() {
                    let (norm_in, norm_out, norm_cached) = record_llm_usage(
                        &mut guard,
                        today,
                        LlmUsageSample {
                            provider_id: &provider,
                            model: &model,
                            input_tokens: raw_in,
                            output_tokens: raw_out,
                            cached_input_tokens: raw_cached,
                            cached_included_in_input: cached_included,
                        },
                    );
                    turn_usage.provider_used = provider;
                    turn_usage.model_used = model;
                    turn_usage.input_tokens = turn_usage.input_tokens.saturating_add(norm_in);
                    turn_usage.output_tokens = turn_usage.output_tokens.saturating_add(norm_out);
                    turn_usage.cached_input_tokens =
                        turn_usage.cached_input_tokens.saturating_add(norm_cached);
                    turn_usage.had_llm_usage = true;
                    if let Ok(path) = token_usage_file_path() {
                        if let Err(err) = save_token_usage_to_path(&path, &guard) {
                            tracing::warn!("Failed persisting token usage ledger: {err}");
                        }
                    }
                }
                let _ = app.emit("heymoss://usage-updated", ());
            }
        }
        "tier0_hit" => {
            let today = state.platform.local_calendar_date();
            if let Ok(mut guard) = state.token_usage.write() {
                record_zero_token_hit(&mut guard, today);
                turn_usage.had_zero_token_hit = true;
                if let Ok(path) = token_usage_file_path() {
                    if let Err(err) = save_token_usage_to_path(&path, &guard) {
                        tracing::warn!("Failed persisting zero-token usage hit: {err}");
                    }
                }
            }
            let _ = app.emit("heymoss://usage-updated", ());
        }
        "stage_stream_reset" => {
            assistant_acc.clear();
        }
        "delta" => {
            if let Some(txt) = json_val.get("text").and_then(|v| v.as_str()) {
                assistant_acc.push_str(txt);
            }
        }
        _ => {}
    }
}

fn format_secret_store_error(provider_id: &str, raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("user canceled")
        || lower.contains("interaction is not allowed")
        || lower.contains("errsecauthfailed")
        || lower.contains("secure storage")
    {
        return format!(
            "读取系统钥匙串中的「{provider_id}」密钥失败（开发态重编译后 macOS 可能会拦截旧钥匙串授权）。\n请打开「设置 → 模型与路由」重新点击一次「保存」即可恢复。"
        );
    }
    format!("读取密钥失败 ({provider_id}): {raw}")
}

fn emit_turn_error_and_reset(
    app: &AppHandle,
    state: &AppRuntimeState,
    turn_id: &str,
    my_turn_gen: u64,
    message: &str,
) {
    let _ = app.emit(
        "heymoss://chat-stream",
        serde_json::json!({
            "type": "error",
            "turnId": turn_id,
            "message": message
        }),
    );
    if state.active_turn_gen.load(Ordering::SeqCst) == my_turn_gen {
        state.kill_switch.disarm_when_idle();
        let _ = app.emit("heymoss://orb-state", "idle");
    }
}

#[tauri::command]
pub(crate) async fn steer_autonomous_agent(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    disposition: String,
    turn: UserTurnPayload,
) -> Result<serde_json::Value, String> {
    let _ = app.emit("heymoss://turn-channel", &turn.input_channel);
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/agent/steer", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "disposition": disposition,
            "turn": turn,
        }))
        .send()
        .await
        .map_err(|e| format!("Failed sending steering signal: {e}"))?;

    if !res.status().is_success() {
        let body = res.text().await.unwrap_or_default();
        return Err(format!("Steering rejected: {body}"));
    }
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid steering response: {e}"))
}

#[tauri::command]
pub(crate) async fn submit_user_turn(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    turn: UserTurnPayload,
    history: Vec<HistoryItem>,
    skip_fast_shortcuts: Option<bool>,
) -> Result<(), String> {
    let my_turn_gen = state.active_turn_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let turn_id = turn.turn_id.clone();
    if turn.input_channel == "text" {
        let _ = app.emit("heymoss://cancel-voice", ());
    }
    let _ = app.emit("heymoss://orb-state", "thinking");
    let _ = app.emit("heymoss://turn-channel", &turn.input_channel);

    match submit_user_turn_inner(
        &app,
        &state,
        turn,
        history,
        skip_fast_shortcuts.unwrap_or(false),
        my_turn_gen,
    )
    .await
    {
        Ok(()) => Ok(()),
        Err(err) => {
            emit_turn_error_and_reset(&app, &state, &turn_id, my_turn_gen, &err);
            Err(err)
        }
    }
}

async fn submit_user_turn_inner(
    app: &AppHandle,
    state: &AppRuntimeState,
    turn: UserTurnPayload,
    history: Vec<HistoryItem>,
    skip_fast_shortcuts: bool,
    my_turn_gen: u64,
) -> Result<(), String> {
    let cfg = state.config.read().map_err(|e| e.to_string())?.clone();

    let provider_id = cfg.model_routing.default_profile.provider_id.clone();
    let secret_key = cfg.model_routing.default_profile.secret_key.clone();
    let secret_mode = SecretStorageMode::from_config_str(&cfg.secret_storage_mode);
    let api_key = if provider_id == "ollama" {
        None
    } else {
        let pid_clone = provider_id.clone();
        let skey_clone = secret_key.clone();
        let platform_clone = state.platform.clone();
        tokio::task::spawn_blocking(move || {
            security::secret_store::load_api_key_for_profile(
                &*platform_clone,
                secret_mode,
                &pid_clone,
                skey_clone.as_deref(),
            )
        })
        .await
        .map_err(|e| format!("Keychain worker panicked: {e}"))?
        .map_err(|e| format_secret_store_error(&provider_id, &e))?
    };

    // Allow Tier 0 deterministic local commands to run even in 0-Key mode
    let maybe_tier0 = cfg.cost_policy.enable_local_tier0_rules
        && turn.attachments.is_empty()
        && turn.text.trim().chars().count() <= 48;

    // 0-Key first-minute sandbox: never block users who haven't added an API key yet
    if provider_id != "ollama"
        && provider_id != "custom_openai"
        && api_key.is_none()
        && !maybe_tier0
    {
        let guidance = format!(
            "【0-Key 体验沙盒】已收到指令「{}」（附带 {} 张图，当前执行模式: {}）。\n\n点击悬浮球下方「设置」填入任意国内外模型 API Key（DeepSeek / 通义千问 / 智谱 / Kimi / OpenAI / Claude / Gemini，或切换本地免费 Ollama），即可立刻激活真实流式对话！",
            if turn.text.is_empty() { "图片指令" } else { &turn.text },
            turn.attachments.len(),
            cfg.execution_mode
        );
        let _ = app.emit(
            "heymoss://chat-stream",
            serde_json::json!({
                "type": "delta",
                "turnId": turn.turn_id,
                "text": guidance
            }),
        );
        let _ = app.emit(
            "heymoss://chat-stream",
            serde_json::json!({ "type": "done", "turnId": turn.turn_id }),
        );
        if state.active_turn_gen.load(Ordering::SeqCst) == my_turn_gen {
            let _ = app.emit("heymoss://orb-state", "idle");
        }
        return Ok(());
    }

    let effective_history: Vec<HistoryItem> = if history.is_empty() {
        state
            .chat_history
            .read()
            .map(|g| {
                let start = g.len().saturating_sub(MAX_LLM_HISTORY_ITEMS);
                g[start..]
                    .iter()
                    .map(|e| HistoryItem {
                        role: e.role.clone(),
                        content: e.content.chars().take(1500).collect(),
                    })
                    .collect()
            })
            .unwrap_or_default()
    } else {
        history
    };
    let user_memories = state
        .user_memories
        .read()
        .map(|g| g.clone())
        .unwrap_or_default();
    let user_text_snapshot = turn.text.clone();
    let input_channel_snapshot = turn.input_channel.clone();

    state.takeover.reset();
    state.kill_switch.arm_for_acting();

    let (desktop_context, updated_turn) = {
        let platform_for_ctx = state.platform.clone();
        let cfg_for_ctx = cfg.clone();
        let precache_for_ctx = state.precaptured_screen.clone();
        let mut turn_for_ctx = turn;
        tokio::task::spawn_blocking(move || {
            let ctx = collect_desktop_context_and_optional_screen(
                &*platform_for_ctx,
                &cfg_for_ctx,
                &mut turn_for_ctx,
                Some(&*precache_for_ctx),
            );
            (ctx, turn_for_ctx)
        })
        .await
        .map_err(|e| format!("Desktop perception worker panicked: {e}"))?
    };
    let turn = updated_turn;

    let decision_plane_api_key = if cfg.model_routing.decision_plane_mode == "disabled" {
        None
    } else if provider_id == "gemini" {
        api_key.clone()
    } else if secret_mode == SecretStorageMode::LocalEncrypted {
        let platform_clone = state.platform.clone();
        let saved_gemini_slots: Vec<Option<String>> = cfg
            .model_routing
            .saved_profiles
            .iter()
            .filter(|p| p.provider_id == "gemini")
            .map(|p| p.secret_key.clone())
            .collect();
        tokio::task::spawn_blocking(move || {
            for slot in saved_gemini_slots {
                if let Ok(Some(found)) = security::secret_store::load_api_key_for_profile(
                    &*platform_clone,
                    secret_mode,
                    "gemini",
                    slot.as_deref(),
                ) {
                    return Ok(Some(found));
                }
            }
            security::secret_store::load_api_key(&*platform_clone, secret_mode, "gemini")
        })
        .await
        .ok()
        .and_then(|res| res.ok())
        .flatten()
    } else {
        None
    };

    let host_bridge_url = state.host_bridge_url.read().ok().and_then(|g| g.clone());

    let endpoint = state.sidecar.get_or_spawn().await?;
    let endpoint_base = endpoint.base_url();
    if skip_fast_shortcuts {
        let _ = app.emit("heymoss://orb-state", "acting");
    }
    let response = state
        .http
        .post(format!("{endpoint_base}/v1/chat/stream"))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "turn": turn,
            "config": cfg,
            "apiKey": api_key,
            "decisionPlaneApiKey": decision_plane_api_key,
            "history": effective_history,
            "userMemories": user_memories,
            "desktopContext": desktop_context,
            "hostBridgeUrl": host_bridge_url,
            "skipFastShortcuts": skip_fast_shortcuts,
        }))
        .send()
        .await
        .map_err(|e| format!("Failed connecting to Agent Core sidecar: {e}"))?;

    if !response.status().is_success() {
        let status = response.status();
        let body = response.text().await.unwrap_or_default();
        return Err(format!("Sidecar rejected turn ({status}): {body}"));
    }

    let mut stream = response.bytes_stream();
    let mut buffer = String::new();
    let mut assistant_acc = String::new();
    let mut turn_usage = TurnUsageTracker::new(
        provider_id.clone(),
        cfg.model_routing.default_profile.model.clone(),
    );

    while let Some(chunk_res) = stream.next().await {
        let bytes = chunk_res.map_err(|e| format!("Stream read failed: {e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&bytes));

        while let Some(pos) = buffer.find('\n') {
            let line = buffer[..pos].trim_end_matches('\r').to_string();
            buffer.drain(..=pos);
            if let Some(payload) = line.strip_prefix("data:") {
                let trimmed = payload.trim();
                if let Ok(json_val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                    handle_stream_side_effects(
                        app,
                        state,
                        &endpoint_base,
                        &json_val,
                        &mut assistant_acc,
                        &mut turn_usage,
                    );
                    let _ = app.emit("heymoss://chat-stream", json_val);
                }
            }
        }
    }

    append_chat_history(
        app,
        state,
        &user_text_snapshot,
        &assistant_acc,
        &input_channel_snapshot,
        turn_usage.into_turn_usage(),
    );
    if state.active_turn_gen.load(Ordering::SeqCst) == my_turn_gen {
        state.kill_switch.disarm_when_idle();
        let _ = app.emit("heymoss://orb-state", "idle");
    }
    Ok(())
}
