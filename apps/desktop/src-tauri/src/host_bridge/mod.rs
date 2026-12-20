mod dispatch_actions;
mod dispatch_perception;
mod types;

#[cfg(test)]
mod tests;

pub use types::{
    next_overlay_id, now_unix_ms, ActionOverlayEvent, HostDesktopActionRequest,
    HostDesktopActionResponse, OverlayEmitter, SomMarkCache, TakeoverGuard,
};

use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::config::HeyMossConfig;
use crate::memory_store::UserMemoryItem;
use crate::platform::image_annotator::SomMarkItem;
use crate::platform::traits::{
    compute_patch_change_ratio, DesktopPlatform, DisplayNormalizedCoord, ExternalWindowRef,
    PlatformError,
};
use crate::security::kill_switch::KillSwitch;

const MAX_BODY_BYTES: usize = 256 * 1024;
const POST_ACTION_VERIFY_MIN_RATIO: f32 = 0.004;

/// Compares pre- and post-action local RGB patches around the target coordinate and
/// returns an optional self-healing hint when the UI barely changed visually.
/// Never turns a completed click/drag into a hard error so legitimate focus clicks still succeed.
fn is_screen_vision_paused(ctx: &HostBridgeContext) -> bool {
    ctx.config
        .read()
        .map(|c| c.screen_vision_paused)
        .unwrap_or(false)
}

fn verify_post_action_visual_change(
    ctx: &HostBridgeContext,
    coord: &DisplayNormalizedCoord,
    radius_px: u32,
    before_patch: Option<Vec<u8>>,
    action_noun: &str,
) -> String {
    let Some(before) = before_patch else {
        return String::new();
    };
    if is_screen_vision_paused(ctx) {
        return String::new();
    }
    if ctx.platform.platform_name() != "mock" {
        std::thread::sleep(Duration::from_millis(70));
    }
    let Some(after) = ctx
        .platform
        .capture_local_patch(coord, radius_px)
        .ok()
        .flatten()
    else {
        return String::new();
    };
    let ratio = compute_patch_change_ratio(&before, &after);
    if ratio < POST_ACTION_VERIFY_MIN_RATIO {
        format!(
            " [verify: minimal visual change near {action_noun} ({:.1}%) — if the UI did not respond, try desktop_screenshot(annotate=true) or adjust target]",
            ratio * 100.0
        )
    } else {
        String::new()
    }
}

fn emit_overlay(ctx: &HostBridgeContext, event: ActionOverlayEvent) {
    let enabled = ctx
        .config
        .read()
        .map(|c| c.show_action_overlay)
        .unwrap_or(true);
    if !enabled {
        return;
    }
    if let Some(cb) = &ctx.on_overlay_event {
        cb(event);
    }
}

fn format_hotkey_display(modifiers: &[String], key: &str) -> String {
    let mut parts: Vec<String> = modifiers
        .iter()
        .filter_map(|m| match m.trim().to_lowercase().as_str() {
            "cmd" | "command" | "meta" | "super" => Some("⌘".into()),
            "ctrl" | "control" => Some("⌃".into()),
            "alt" | "option" => Some("⌥".into()),
            "shift" => Some("⇧".into()),
            other if !other.is_empty() => Some(other.to_uppercase()),
            _ => None,
        })
        .collect();
    let k = match key.trim().to_lowercase().as_str() {
        "return" | "enter" => "↵".into(),
        "escape" | "esc" => "ESC".into(),
        "space" => "SPACE".into(),
        "tab" => "⇥".into(),
        "backspace" | "delete" => "⌫".into(),
        "up" | "arrowup" => "↑".into(),
        "down" | "arrowdown" => "↓".into(),
        "left" | "arrowleft" => "←".into(),
        "right" | "arrowright" => "→".into(),
        other => other.to_uppercase(),
    };
    parts.push(k);
    parts.join(" + ")
}

pub struct HostBridgeContext {
    pub platform: Arc<dyn DesktopPlatform>,
    pub kill_switch: Arc<KillSwitch>,
    pub config: Arc<RwLock<HeyMossConfig>>,
    pub session_token: String,
    pub takeover: Arc<TakeoverGuard>,
    pub on_overlay_event: Option<OverlayEmitter>,
    pub last_perceived_display_id: RwLock<String>,
    pub som_marks: RwLock<SomMarkCache>,
    pub user_memories: Arc<RwLock<Vec<UserMemoryItem>>>,
    pub memory_file_path: Option<std::path::PathBuf>,
    pub on_memories_updated: Option<Arc<dyn Fn() + Send + Sync>>,
}

fn lookup_som_mark(ctx: &HostBridgeContext, mark_id: u32) -> Option<SomMarkItem> {
    ctx.som_marks.read().ok().and_then(|g| g.lookup(mark_id))
}

fn remember_display_id(ctx: &HostBridgeContext, display_id: &str) {
    let trimmed = display_id.trim();
    if trimmed.is_empty() {
        return;
    }
    if let Ok(mut guard) = ctx.last_perceived_display_id.write() {
        *guard = trimmed.to_string();
    }
}

fn resolve_action_display_id(
    ctx: &HostBridgeContext,
    requested_display_id: Option<&str>,
    target_app: Option<&str>,
) -> String {
    if let Some(did) = requested_display_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return did.to_string();
    }
    if let Some(app) = target_app.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(target) = resolve_target_window(&*ctx.platform, Some(app), None) {
            let resolved = ctx.platform.resolve_display_for_target(Some(&target));
            if !resolved.is_empty() {
                return resolved;
            }
        }
    }
    if let Ok(guard) = ctx.last_perceived_display_id.read() {
        let remembered = guard.trim();
        if !remembered.is_empty() {
            return remembered.to_string();
        }
    }
    ctx.platform.resolve_display_for_target(None)
}

fn canonical_app_alias(raw: &str) -> &str {
    match raw {
        "谷歌浏览器" | "google chrome" | "chrome" | "chrome浏览器" | "浏览器" => {
            "google chrome"
        }
        "safari" | "safari浏览器" => "safari",
        "microsoft edge" | "edge" => "microsoft edge",
        "备忘录" | "notes" | "apple notes" => "notes",
        "提醒事项" | "提醒" | "reminders" => "reminders",
        "网易云音乐" | "网易云" | "netease music" | "netease cloud music" | "neteasemusic" => {
            "neteasemusic"
        }
        "微信" | "wechat" => "wechat",
        "邮件" | "mail" => "mail",
        "访达" | "finder" => "finder",
        "终端" | "terminal" => "terminal",
        "系统设置" | "设置" | "system settings" | "system preferences" => "system settings",
        "日历" | "calendar" => "calendar",
        "计算器" | "calculator" => "calculator",
        other => other,
    }
}

fn foreground_matches_target(fg_name: &str, fg_id: &str, requested: &str) -> bool {
    let req = requested.trim().to_lowercase();
    if req.is_empty() {
        return true;
    }
    let name = fg_name.trim().to_lowercase();
    let id = fg_id.trim().to_lowercase();
    if name == req || id == req || name.contains(&req) || req.contains(&name) || id.contains(&req) {
        return true;
    }
    let req_canon = canonical_app_alias(&req);
    let name_canon = canonical_app_alias(&name);
    if !req_canon.is_empty()
        && (name_canon == req_canon || name.contains(req_canon) || id.contains(req_canon))
    {
        return true;
    }
    !name_canon.is_empty() && req.contains(name_canon)
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn resolve_target_window(
    platform: &dyn DesktopPlatform,
    requested_app: Option<&str>,
    requested_id: Option<&str>,
) -> Option<ExternalWindowRef> {
    let windows = platform.list_visible_windows(12).unwrap_or_default();
    if let Some(name) = requested_app.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(found) = windows
            .iter()
            .find(|w| foreground_matches_target(&w.app_name, &w.app_id, name))
        {
            return Some(ExternalWindowRef {
                app_id: requested_id
                    .filter(|s| !s.is_empty())
                    .unwrap_or(&found.app_id)
                    .to_string(),
                app_name: found.app_name.clone(),
                window_title: found.window_title.clone(),
                pid: found.pid.unwrap_or(0),
            });
        }
        return Some(ExternalWindowRef {
            app_id: requested_id.unwrap_or_default().to_string(),
            app_name: name.to_string(),
            window_title: String::new(),
            pid: 0,
        });
    }

    if let Ok(last) = platform.get_last_external_target() {
        let pid = if last.pid > 0 {
            last.pid
        } else {
            windows
                .iter()
                .find(|w| w.app_name.eq_ignore_ascii_case(&last.app_name))
                .and_then(|w| w.pid)
                .unwrap_or(0)
        };
        return Some(ExternalWindowRef { pid, ..last });
    }

    windows.into_iter().next().map(|w| ExternalWindowRef {
        app_id: w.app_id,
        app_name: w.app_name,
        window_title: w.window_title,
        pid: w.pid.unwrap_or(0),
    })
}

fn ensure_safe_for_injection(
    ctx: &HostBridgeContext,
    target_app: Option<&str>,
) -> Result<(), (String, String)> {
    // Guard 1: Hardware Kill Switch lock (`INPUT_INJECTION_LOCKED`)
    if ctx.kill_switch.is_locked() {
        return Err((
            "kill_switch".into(),
            PlatformError::KillSwitchEngaged.to_string(),
        ));
    }

    // Guard 2: Privacy Blacklist hard stop
    let blacklist = ctx
        .config
        .read()
        .map(|c| c.privacy_blacklist_apps.clone())
        .unwrap_or_default();
    if ctx.platform.is_privacy_locked(&blacklist).unwrap_or(false) {
        return Err((
            "privacy_locked".into(),
            "Blocked desktop action: foreground application is in privacy blacklist.".into(),
        ));
    }
    if let Some(app) = target_app {
        let lower = app.to_lowercase();
        if blacklist
            .iter()
            .any(|b| !b.trim().is_empty() && lower.contains(&b.trim().to_lowercase()))
        {
            return Err((
                "privacy_locked".into(),
                format!("Blocked desktop action: target app '{app}' is in privacy blacklist."),
            ));
        }
    }

    // Guard 3: Human-in-the-Loop user cursor movement yields control immediately
    if let Ok(cur_pos) = ctx.platform.get_cursor_position() {
        if let Err(err) = ctx.takeover.check_for_user_takeover(cur_pos) {
            return Err(("user_takeover".into(), err.to_string()));
        }
    }

    // Guard 4: Isolate HeyMoss self-focus — restore external target ONLY when HeyMoss
    // itself is focused or the requested target_app is not already the active foreground
    // app (re-invoking `open -a` on an already-focused Chrome window can drop Omnibox focus).
    let fg = ctx.platform.get_foreground_app().ok();
    let should_refocus = match (&fg, target_app) {
        (Some(f), _) if f.is_heymoss_self => true,
        (Some(f), Some(req_app)) => !foreground_matches_target(&f.app_name, &f.app_id, req_app),
        (None, Some(_)) => true,
        _ => false,
    };
    if should_refocus {
        if let Some(target) = resolve_target_window(&*ctx.platform, target_app, None) {
            if ctx.platform.restore_focus(&target).is_ok() && ctx.platform.platform_name() != "mock"
            {
                // Brief settle pause so the OS compositor raises the target window above
                // overlapping windows before cursor glide / scroll / keystrokes arrive.
                std::thread::sleep(std::time::Duration::from_millis(90));
            }
        }
    }

    Ok(())
}

fn format_platform_err(err: PlatformError) -> HostDesktopActionResponse {
    match err {
        PlatformError::PermissionDenied(perm) if perm == "accessibility" => {
            HostDesktopActionResponse::err_text(
                "permission_accessibility",
                "macOS 辅助功能权限未开启，无法读取控件树或模拟键鼠操作。请前往「系统设置 → 隐私与安全性 → 辅助功能」勾选 HeyMoss（或当前开发终端）后重试。",
            )
        }
        PlatformError::PermissionDenied(perm) if perm == "screen_recording" => {
            HostDesktopActionResponse::err_text(
                "permission_screen_recording",
                "macOS 屏幕录制权限未开启，无法截屏看屏。请前往「系统设置 → 隐私与安全性 → 屏幕录制」勾选 HeyMoss（或当前开发终端）并重启后重试。",
            )
        }
        PlatformError::PermissionDenied(perm) => HostDesktopActionResponse::err_text(
            format!("permission_{perm}"),
            format!("OS permission denied for {perm}."),
        ),
        PlatformError::UserTakeoverDetected => HostDesktopActionResponse::err_text(
            "user_takeover",
            "检测到你主动移动了鼠标，HeyMoss 已立即让出控制权并暂停操作。",
        ),
        other => HostDesktopActionResponse::err_text("platform_error", other.to_string()),
    }
}

pub fn execute_host_action(
    ctx: &HostBridgeContext,
    req: HostDesktopActionRequest,
) -> HostDesktopActionResponse {
    let blacklist = ctx
        .config
        .read()
        .map(|c| c.privacy_blacklist_apps.clone())
        .unwrap_or_default();

    if dispatch_perception::is_perception_or_utility_action(req.action.as_str()) {
        return dispatch_perception::execute_perception_or_utility_action(ctx, req, &blacklist);
    }
    dispatch_actions::execute_mutating_or_memory_action(ctx, req, &blacklist)
}

async fn write_http_response(stream: &mut TcpStream, status: u16, reason: &str, body: &str) {
    let resp = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
}

async fn handle_connection(mut stream: TcpStream, ctx: Arc<HostBridgeContext>) {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 4096];
    let header_end = loop {
        match stream.read(&mut temp).await {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                buf.extend_from_slice(&temp[..n]);
                if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                    break pos + 4;
                }
                if buf.len() > 16 * 1024 {
                    write_http_response(&mut stream, 431, "Headers Too Large", r#"{"ok":false}"#)
                        .await;
                    return;
                }
            }
        }
    };

    let header_str = String::from_utf8_lossy(&buf[..header_end]);
    let mut lines = header_str.lines();
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let path = parts.next().unwrap_or("");

    let mut auth_header = String::new();
    let mut content_len: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            if key == "authorization" {
                auth_header = v.trim().to_string();
            } else if key == "content-length" {
                content_len = v.trim().parse::<usize>().unwrap_or(0);
            }
        }
    }

    let token = auth_header.strip_prefix("Bearer ").unwrap_or("").trim();
    if !constant_time_eq(&ctx.session_token, token) {
        write_http_response(
            &mut stream,
            401,
            "Unauthorized",
            r#"{"ok":false,"output":"Unauthorized host bridge token"}"#,
        )
        .await;
        return;
    }

    if method != "POST" || path != "/internal/desktop/action" {
        write_http_response(
            &mut stream,
            404,
            "Not Found",
            r#"{"ok":false,"output":"Not found"}"#,
        )
        .await;
        return;
    }

    if content_len > MAX_BODY_BYTES {
        write_http_response(
            &mut stream,
            413,
            "Payload Too Large",
            r#"{"ok":false,"output":"Body too large"}"#,
        )
        .await;
        return;
    }

    while buf.len() < header_end + content_len {
        match stream.read(&mut temp).await {
            Ok(0) | Err(_) => break,
            Ok(n) => buf.extend_from_slice(&temp[..n]),
        }
    }

    let body_bytes = &buf[header_end..(header_end + content_len).min(buf.len())];
    let parsed: Result<HostDesktopActionRequest, _> = serde_json::from_slice(body_bytes);
    match parsed {
        Ok(req) => {
            let ctx_clone = ctx.clone();
            let result = tokio::task::spawn_blocking(move || execute_host_action(&ctx_clone, req))
                .await
                .unwrap_or_else(|e| {
                    HostDesktopActionResponse::err_text(
                        "internal",
                        format!("Host bridge worker panicked: {e}"),
                    )
                });
            let json = serde_json::to_string(&result).unwrap_or_else(|_| r#"{"ok":false}"#.into());
            write_http_response(&mut stream, 200, "OK", &json).await;
        }
        Err(err) => {
            let payload = serde_json::json!({
                "ok": false,
                "errorCode": "invalid_json",
                "output": format!("Invalid desktop action payload: {err}")
            });
            write_http_response(&mut stream, 400, "Bad Request", &payload.to_string()).await;
        }
    }
}

/// Spawns the loopback-only authenticated Rust Host Desktop Bridge bound strictly
/// to `127.0.0.1:0`, returning its base URL (e.g. `http://127.0.0.1:54321`).
pub async fn spawn_host_bridge(ctx: Arc<HostBridgeContext>) -> Result<String, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("Failed binding host desktop bridge on 127.0.0.1: {e}"))?;
    let addr = listener
        .local_addr()
        .map_err(|e| format!("Failed reading host bridge addr: {e}"))?;

    tokio::spawn(async move {
        loop {
            if let Ok((stream, _peer)) = listener.accept().await {
                let c = ctx.clone();
                tokio::spawn(async move {
                    handle_connection(stream, c).await;
                });
            }
        }
    });

    Ok(format!("http://127.0.0.1:{}", addr.port()))
}
