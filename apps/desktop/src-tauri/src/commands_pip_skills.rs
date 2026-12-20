use futures_util::StreamExt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::AppRuntimeState;

pub(crate) fn ensure_pip_stream_pump(
    app: AppHandle,
    base_url: String,
    token: String,
    flag: Arc<AtomicBool>,
) {
    if flag.swap(true, Ordering::SeqCst) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let client = reqwest::Client::new();
        let req_res = client
            .get(format!("{base_url}/v1/pip/stream"))
            .header("Authorization", format!("Bearer {token}"))
            .send()
            .await;

        if let Ok(response) = req_res {
            let mut stream = response.bytes_stream();
            let mut buffer = String::new();
            while let Some(Ok(bytes)) = stream.next().await {
                buffer.push_str(&String::from_utf8_lossy(&bytes));
                while let Some(pos) = buffer.find('\n') {
                    let line = buffer[..pos].trim_end_matches('\r').to_string();
                    buffer.drain(..=pos);
                    if let Some(payload) = line.strip_prefix("data:") {
                        if let Ok(json_val) =
                            serde_json::from_str::<serde_json::Value>(payload.trim())
                        {
                            let _ = app.emit("heymoss://pip-frame", json_val);
                        }
                    }
                }
            }
        }
        flag.store(false, Ordering::SeqCst);
    });
}

#[tauri::command]
pub(crate) async fn pip_start(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    initial_url: Option<String>,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    ensure_pip_stream_pump(
        app.clone(),
        endpoint.base_url(),
        state.sidecar.session_token().to_string(),
        state.pip_stream_active.clone(),
    );

    let res = state
        .http
        .post(format!("{}/v1/pip/start", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({ "initialUrl": initial_url }))
        .send()
        .await
        .map_err(|e| format!("Failed starting Browser PiP: {e}"))?;

    let payload = res
        .json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid PiP start response: {e}"))?;

    if let Some(win) = app.get_webview_window("pip-stage") {
        let _ = win.show();
    }
    Ok(payload)
}

#[tauri::command]
pub(crate) async fn pip_navigate(
    state: State<'_, AppRuntimeState>,
    url: String,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/pip/navigate", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({ "url": url }))
        .send()
        .await
        .map_err(|e| format!("Failed navigating Browser PiP: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid PiP navigate payload: {e}"))
}

#[tauri::command]
pub(crate) async fn pip_set_takeover(
    state: State<'_, AppRuntimeState>,
    enabled: bool,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/pip/takeover", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({ "enabled": enabled }))
        .send()
        .await
        .map_err(|e| format!("Failed toggling PiP takeover: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid PiP takeover payload: {e}"))
}

#[tauri::command]
pub(crate) async fn pip_send_input(
    state: State<'_, AppRuntimeState>,
    input: serde_json::Value,
) -> Result<bool, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/pip/input", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&input)
        .send()
        .await
        .map_err(|e| format!("Failed dispatching PiP input: {e}"))?;
    Ok(res.status().is_success())
}

#[tauri::command]
pub(crate) async fn pip_snapshot(
    state: State<'_, AppRuntimeState>,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .get(format!("{}/v1/pip/snapshot", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed capturing PiP DOM snapshot: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid PiP snapshot payload: {e}"))
}

#[tauri::command]
pub(crate) async fn pip_stop(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
) -> Result<bool, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/pip/stop", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed stopping Browser PiP: {e}"))?;
    if let Some(win) = app.get_webview_window("pip-stage") {
        let _ = win.hide();
    }
    Ok(res.status().is_success())
}

#[tauri::command]
pub(crate) async fn list_skills(
    state: State<'_, AppRuntimeState>,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .get(format!("{}/v1/skills", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .send()
        .await
        .map_err(|e| format!("Failed listing skills: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid skills payload: {e}"))
}

#[tauri::command]
pub(crate) async fn save_skill(
    state: State<'_, AppRuntimeState>,
    skill: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/skills", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&skill)
        .send()
        .await
        .map_err(|e| format!("Failed saving skill: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid save skill payload: {e}"))
}

#[tauri::command]
pub(crate) async fn delete_skill(
    state: State<'_, AppRuntimeState>,
    id: String,
) -> Result<bool, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .delete(format!("{}/v1/skills", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({ "id": id }))
        .send()
        .await
        .map_err(|e| format!("Failed deleting skill: {e}"))?;
    Ok(res.status().is_success())
}

#[tauri::command]
pub(crate) async fn replay_skill(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    id: String,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    ensure_pip_stream_pump(
        app.clone(),
        endpoint.base_url(),
        state.sidecar.session_token().to_string(),
        state.pip_stream_active.clone(),
    );
    let host_bridge_url = state.host_bridge_url.read().ok().and_then(|g| g.clone());
    let auto_allow = state
        .config
        .read()
        .map(|c| c.action_approval_policy == "auto_allow")
        .unwrap_or(false);
    let res = state
        .http
        .post(format!("{}/v1/skills/replay", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({
            "id": id,
            "hostBridgeUrl": host_bridge_url,
            "autoAllowMutating": auto_allow,
        }))
        .send()
        .await
        .map_err(|e| format!("Failed replaying skill: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid skill replay response: {e}"))
}

#[tauri::command]
pub(crate) async fn check_mcp_server_health(
    state: State<'_, AppRuntimeState>,
    server: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let endpoint = state.sidecar.get_or_spawn().await?;
    let res = state
        .http
        .post(format!("{}/v1/mcp/health", endpoint.base_url()))
        .header(
            "Authorization",
            format!("Bearer {}", state.sidecar.session_token()),
        )
        .json(&serde_json::json!({ "server": server }))
        .send()
        .await
        .map_err(|e| format!("Failed checking MCP server health: {e}"))?;
    res.json::<serde_json::Value>()
        .await
        .map_err(|e| format!("Invalid MCP health payload: {e}"))
}
