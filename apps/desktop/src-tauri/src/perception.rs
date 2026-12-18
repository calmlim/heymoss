use serde::Serialize;

use crate::config::HeyMossConfig;
use crate::platform::traits::{
    DesktopContextSnapshot, DesktopPlatform, DesktopWindowInfo, ExternalWindowRef, PlatformError,
};
use crate::{AppRuntimeState, ImageAttachmentPayload, UserTurnPayload};

pub(crate) fn capture_external_focus_now(platform: &dyn DesktopPlatform) {
    if let Ok(fg) = platform.get_foreground_app() {
        if !fg.is_heymoss_self && !fg.app_name.is_empty() {
            let _ = platform.record_external_target(ExternalWindowRef {
                app_id: fg.app_id,
                app_name: fg.app_name,
                window_title: fg.window_title,
                pid: fg.pid,
            });
        }
    }
}

pub(crate) fn intent_requests_screen_vision(text: &str) -> bool {
    let lower = text.trim().to_lowercase();
    if lower.is_empty() {
        return false;
    }
    const VISUAL_CUES: &[&str] = &[
        "屏幕",
        "画面",
        "截屏",
        "截图",
        "看下",
        "看看",
        "看一下",
        "看到",
        "能看到",
        "看得见",
        "界面",
        "页面",
        "当前窗口",
        "操作的窗口",
        "正在看",
        "显示什么",
        "显示的什么",
        "桌面上",
        "报错",
        "错误弹窗",
        "screen",
        "screenshot",
        "what's on my",
        "what is on my",
        "see my",
        "current window",
        "active window",
        "look at",
        "on screen",
    ];
    VISUAL_CUES.iter().any(|cue| lower.contains(cue))
}

pub(crate) fn is_window_blacklisted(win: &DesktopWindowInfo, blacklist: &[String]) -> bool {
    let lower_name = win.app_name.to_lowercase();
    let lower_id = win.app_id.to_lowercase();
    let lower_title = win.window_title.to_lowercase();
    blacklist.iter().any(|rule| {
        let r = rule.trim().to_lowercase();
        !r.is_empty()
            && (lower_name.contains(&r) || lower_id.contains(&r) || lower_title.contains(&r))
    })
}

pub(crate) fn collect_desktop_context_and_optional_screen(
    platform: &dyn DesktopPlatform,
    cfg: &HeyMossConfig,
    turn: &mut UserTurnPayload,
) -> DesktopContextSnapshot {
    let captured_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    capture_external_focus_now(platform);
    let permissions = platform.check_permissions();
    let mut visible_windows = platform.list_visible_windows(8).unwrap_or_default();

    let mut active_window: Option<DesktopWindowInfo> = None;
    if let Ok(fg) = platform.get_foreground_app() {
        if !fg.is_heymoss_self && !fg.app_name.is_empty() {
            active_window = Some(DesktopWindowInfo {
                app_name: fg.app_name,
                app_id: fg.app_id,
                window_title: fg.window_title,
                pid: if fg.pid > 0 { Some(fg.pid) } else { None },
            });
        }
    }

    if active_window.is_none() {
        if let Ok(last) = platform.get_last_external_target() {
            let refreshed_title = visible_windows
                .iter()
                .find(|w| {
                    (last.pid > 0 && w.pid == Some(last.pid))
                        || w.app_name.eq_ignore_ascii_case(&last.app_name)
                })
                .map(|w| w.window_title.clone())
                .filter(|t| !t.is_empty())
                .unwrap_or(last.window_title);
            active_window = Some(DesktopWindowInfo {
                app_name: last.app_name,
                app_id: last.app_id,
                window_title: refreshed_title,
                pid: if last.pid > 0 { Some(last.pid) } else { None },
            });
        } else if let Some(top) = visible_windows.first().cloned() {
            active_window = Some(top);
        }
    }

    // Strict privacy blacklist protection: redact titles/windows and never capture screen
    let fg_locked = platform
        .is_privacy_locked(&cfg.privacy_blacklist_apps)
        .unwrap_or(false);
    let active_locked = active_window
        .as_ref()
        .map(|w| is_window_blacklisted(w, &cfg.privacy_blacklist_apps))
        .unwrap_or(false);
    if fg_locked || active_locked {
        return DesktopContextSnapshot {
            platform: platform.platform_name(),
            captured_at,
            privacy_locked: true,
            active_window: None,
            visible_windows: Vec::new(),
            permissions,
            screen_capture_attached: false,
            screen_capture_note: Some(
                "Privacy blacklist app is active; desktop metadata and screen capture are redacted."
                    .into(),
            ),
        };
    }

    // Strip any blacklisted background windows from the visible list too
    visible_windows.retain(|w| !is_window_blacklisted(w, &cfg.privacy_blacklist_apps));

    let effective_mode = turn
        .override_execution_mode
        .as_deref()
        .unwrap_or(cfg.execution_mode.as_str());
    let mut screen_capture_attached = false;
    let mut screen_capture_note: Option<String> = None;

    if turn.attachments.is_empty()
        && effective_mode != "virtual_stage"
        && intent_requests_screen_vision(&turn.text)
    {
        let max_dim = cfg.cost_policy.max_image_dimension_px.clamp(640, 1280);
        match platform.capture_active_screen(max_dim) {
            Ok(frame) => {
                turn.attachments.push(ImageAttachmentPayload {
                    id: format!("screen-{captured_at}"),
                    mime_type: frame.mime_type,
                    base64_data: frame.base64_data,
                    width: frame.width,
                    height: frame.height,
                    source: "screen_frame".into(),
                });
                screen_capture_attached = true;
            }
            Err(PlatformError::PermissionDenied(_)) => {
                screen_capture_note = Some(
                    "Screen Recording permission is not granted yet. Active app name and window ordering are visible, while full window titles and visual screenshots require enabling Screen Recording in System Settings -> Privacy & Security -> Screen Recording.".into(),
                );
            }
            Err(err) => {
                screen_capture_note = Some(format!("On-demand screen capture unavailable: {err}"));
            }
        }
    }

    DesktopContextSnapshot {
        platform: platform.platform_name(),
        captured_at,
        privacy_locked: false,
        active_window,
        visible_windows,
        permissions,
        screen_capture_attached,
        screen_capture_note,
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveTargetAppInfo {
    pub app_name: String,
    pub window_title: String,
    pub privacy_locked: bool,
}

pub(crate) fn resolve_active_target_info(state: &AppRuntimeState) -> ActiveTargetAppInfo {
    capture_external_focus_now(&*state.platform);
    let blacklist = state
        .config
        .read()
        .map(|c| c.privacy_blacklist_apps.clone())
        .unwrap_or_default();
    if state
        .platform
        .is_privacy_locked(&blacklist)
        .unwrap_or(false)
    {
        return ActiveTargetAppInfo {
            app_name: String::new(),
            window_title: String::new(),
            privacy_locked: true,
        };
    }

    if let Ok(last) = state.platform.get_last_external_target() {
        let win = DesktopWindowInfo {
            app_name: last.app_name.clone(),
            app_id: last.app_id.clone(),
            window_title: last.window_title.clone(),
            pid: if last.pid > 0 { Some(last.pid) } else { None },
        };
        if !is_window_blacklisted(&win, &blacklist) && !last.app_name.is_empty() {
            return ActiveTargetAppInfo {
                app_name: last.app_name,
                window_title: last.window_title,
                privacy_locked: false,
            };
        }
    }

    if let Ok(wins) = state.platform.list_visible_windows(6) {
        if let Some(first) = wins
            .into_iter()
            .find(|w| !w.app_name.is_empty() && !is_window_blacklisted(w, &blacklist))
        {
            return ActiveTargetAppInfo {
                app_name: first.app_name,
                window_title: first.window_title,
                privacy_locked: false,
            };
        }
    }

    ActiveTargetAppInfo {
        app_name: String::new(),
        window_title: String::new(),
        privacy_locked: false,
    }
}

/// Samples a tiny one-shot thumbnail of the active display behind a frameless
/// Ambient Stage placement (`light` / `dark` / `mixed`) with 0 LLM tokens.
/// Never captures when a privacy-blacklisted app is focused or Screen Recording
/// permission is not granted.
#[tauri::command]
pub(crate) async fn sample_stage_backdrop_tone(
    state: tauri::State<'_, AppRuntimeState>,
    position: String,
    nx: Option<f64>,
    ny: Option<f64>,
) -> Result<String, String> {
    let blacklist = state
        .config
        .read()
        .map(|c| c.privacy_blacklist_apps.clone())
        .unwrap_or_default();
    if state
        .platform
        .is_privacy_locked(&blacklist)
        .unwrap_or(false)
    {
        return Ok("mixed".into());
    }
    let roi = crate::platform::traits::resolve_stage_roi(&position, nx, ny);
    let platform = state.platform.clone();
    let tone = tokio::task::spawn_blocking(move || platform.sample_region_backdrop_tone(roi))
        .await
        .map_err(|e| format!("backdrop sampler panicked: {e}"))?;
    Ok(tone.as_str().into())
}
