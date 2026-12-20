use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::config::HeyMossConfig;
use crate::platform::traits::{
    CapturedScreenFrame, DesktopContextSnapshot, DesktopPlatform, DesktopWindowInfo,
    ExternalWindowRef, PlatformError,
};
use crate::{AppRuntimeState, ImageAttachmentPayload, UserTurnPayload};

/// Lightweight max edge (px) for automatic first-turn screen context attachments:
/// ~45 KB JPEG / ~500 vision tokens — cuts upload & encoding latency by ~40% while
/// keeping full-resolution `desktop_screenshot(region / annotate)` available on demand.
pub(crate) const PRECAPTURE_MAX_DIMENSION_PX: u32 = 960;
const PRECAPTURE_TTL: Duration = Duration::from_millis(4500);
const PRECAPTURE_FRESH_SKIP_WINDOW: Duration = Duration::from_millis(1200);

#[derive(Clone)]
struct PreCapturedFrameEntry {
    frame: CapturedScreenFrame,
    captured_at: Instant,
    display_id: String,
    target_app_lower: String,
}

/// Ephemeral in-memory single-frame cache populated asynchronously during the
/// voice speech-end / STT window (zero disk writes, zero upload unless visual
/// intent actually matches, auto-expired after 4.5s).
#[derive(Default)]
pub struct PreCapturedScreenCache {
    entry: Mutex<Option<PreCapturedFrameEntry>>,
    in_flight: AtomicBool,
}

impl PreCapturedScreenCache {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entry.lock() {
            *guard = None;
        }
    }

    pub fn store(&self, frame: CapturedScreenFrame, target_app: &str) {
        let display_id = if frame.display_id.is_empty() {
            "main".to_string()
        } else {
            frame.display_id.clone()
        };
        if let Ok(mut guard) = self.entry.lock() {
            *guard = Some(PreCapturedFrameEntry {
                frame,
                captured_at: Instant::now(),
                display_id,
                target_app_lower: target_app.trim().to_lowercase(),
            });
        }
    }

    fn has_very_fresh_entry(&self) -> bool {
        self.entry
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|e| e.captured_at.elapsed() <= PRECAPTURE_FRESH_SKIP_WINDOW))
            .unwrap_or(false)
    }

    /// Consumes the cached frame ONLY if it is within TTL and still matches the
    /// active target display & foreground app. Always clears the slot afterwards.
    pub fn take_fresh(
        &self,
        expected_display_id: Option<&str>,
        expected_app: Option<&str>,
    ) -> Option<CapturedScreenFrame> {
        let mut guard = self.entry.lock().ok()?;
        let entry = guard.take()?;
        if entry.captured_at.elapsed() > PRECAPTURE_TTL {
            return None;
        }
        if let Some(exp_disp) = expected_display_id.map(str::trim).filter(|s| !s.is_empty()) {
            if entry.display_id != exp_disp {
                return None;
            }
        }
        if let Some(exp_app) = expected_app.map(str::trim).filter(|s| !s.is_empty()) {
            if !entry.target_app_lower.is_empty()
                && entry.target_app_lower != exp_app.to_lowercase()
            {
                return None;
            }
        }
        Some(entry.frame)
    }
}

/// Spawns a non-blocking, zero-prompt background screen pre-capture during the
/// voice end-of-speech / STT latency window. Strictly respects Screen Recording
/// permission, virtual-stage isolation, and privacy blacklist red lines.
pub(crate) fn trigger_background_voice_precapture(
    platform: Arc<dyn DesktopPlatform>,
    cfg: HeyMossConfig,
    cache: Arc<PreCapturedScreenCache>,
) {
    if cfg.execution_mode == "virtual_stage" {
        cache.clear();
        return;
    }
    if cache.has_very_fresh_entry() {
        return;
    }
    if cache
        .in_flight
        .compare_exchange(false, true, AtomicOrdering::AcqRel, AtomicOrdering::Acquire)
        .is_err()
    {
        return;
    }

    tokio::task::spawn_blocking(move || {
        struct InFlightReset(Arc<PreCapturedScreenCache>);
        impl Drop for InFlightReset {
            fn drop(&mut self) {
                self.0.in_flight.store(false, AtomicOrdering::Release);
            }
        }
        let _guard = InFlightReset(cache.clone());

        // Never trigger OS permission prompts passively; only pre-capture when already granted.
        if !platform.check_permissions().screen_recording {
            return;
        }
        if platform
            .is_privacy_locked(&cfg.privacy_blacklist_apps)
            .unwrap_or(true)
        {
            cache.clear();
            return;
        }

        capture_external_focus_now(&*platform);
        let target_ref = platform.get_last_external_target().ok();
        if let Some(ref t) = target_ref {
            let win = DesktopWindowInfo {
                app_name: t.app_name.clone(),
                app_id: t.app_id.clone(),
                window_title: t.window_title.clone(),
                pid: if t.pid > 0 { Some(t.pid) } else { None },
            };
            if is_window_blacklisted(&win, &cfg.privacy_blacklist_apps) {
                cache.clear();
                return;
            }
        }

        let target_disp = platform.resolve_display_for_target(target_ref.as_ref());
        let max_dim = cfg
            .cost_policy
            .max_image_dimension_px
            .clamp(640, PRECAPTURE_MAX_DIMENSION_PX);
        if let Ok(frame) = platform.capture_display_screen(max_dim, Some(&target_disp)) {
            let app_name = target_ref
                .as_ref()
                .map(|t| t.app_name.as_str())
                .unwrap_or("");
            cache.store(frame, app_name);
        }
    });
}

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

    // Explicit visual inspection cues always request a lightweight first-turn frame.
    const EXPLICIT_VISUAL_CUES: &[&str] = &[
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
        "当前窗口",
        "操作的窗口",
        "正在看",
        "显示什么",
        "显示的什么",
        "桌面上",
        "报错",
        "错误弹窗",
        "图里",
        "图片里",
        "这张图",
        "这个图",
        "视频里",
        "screen",
        "screenshot",
        "what's on my",
        "what is on my",
        "see my",
        "current window",
        "active window",
        "look at",
        "on screen",
        "in the picture",
        "this image",
    ];
    if EXPLICIT_VISUAL_CUES.iter().any(|cue| lower.contains(cue)) {
        return true;
    }

    // Spatial / on-screen UI element cues: attaching 1 lightweight frame upfront saves
    // 1-2 extra LLM tool-call round-trips when clicking icons, popups, or positioned elements.
    const SPATIAL_UI_CUES: &[&str] = &[
        "右上角",
        "左上角",
        "右下角",
        "左下角",
        "弹窗",
        "对话框",
        "按钮",
        "图标",
        "输入框",
        "这个链接",
        "点一下",
        "点击一下",
        "帮我点",
        "点这个",
        "点那个",
        "把它关",
        "关掉这个",
        "关掉弹窗",
        "拖拽",
        "拖到",
        "拉到",
        "悬停",
        "滑块",
        "进度条",
        "网页里",
        "页面里",
        "页面",
        "top right",
        "top left",
        "bottom right",
        "bottom left",
        "click the",
        "click on",
        "hover over",
        "drag the",
        "this button",
        "this icon",
        "this popup",
        "this dialog",
        "close this",
    ];
    if !SPATIAL_UI_CUES.iter().any(|cue| lower.contains(cue)) {
        return false;
    }

    // Zero-waste guard: pure scroll / pure URL-navigation commands mentioning "页面"
    // (e.g. "把页面往下翻页", "打开百度页面") do NOT need a screenshot.
    const PURE_NON_VISUAL_ACTION_CUES: &[&str] = &[
        "翻页",
        "往下翻",
        "往上翻",
        "向下翻",
        "向上翻",
        "往下滚",
        "往上滚",
        "向下滚",
        "向上滚",
        "下滑",
        "上滑",
        "滚屏",
        "滚动",
        "打开",
        "访问",
        "前往",
        "open ",
        "go to ",
        "scroll",
        "page down",
        "page up",
    ];
    let has_specific_ui_target = [
        "右上角",
        "左上角",
        "右下角",
        "左下角",
        "弹窗",
        "对话框",
        "按钮",
        "图标",
        "输入框",
        "点一下",
        "点击",
        "帮我点",
        "拖拽",
        "拖到",
        "悬停",
        "滑块",
        "进度条",
        "click",
        "hover",
        "drag",
        "button",
        "icon",
        "popup",
    ]
    .iter()
    .any(|cue| lower.contains(cue));

    if !has_specific_ui_target
        && PURE_NON_VISUAL_ACTION_CUES
            .iter()
            .any(|cue| lower.contains(cue))
    {
        return false;
    }

    true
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
    precache: Option<&PreCapturedScreenCache>,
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

    // Strict privacy blacklist protection: redact titles/windows, purge precache, never capture
    let fg_locked = platform
        .is_privacy_locked(&cfg.privacy_blacklist_apps)
        .unwrap_or(false);
    let active_locked = active_window
        .as_ref()
        .map(|w| is_window_blacklisted(w, &cfg.privacy_blacklist_apps))
        .unwrap_or(false);
    if fg_locked || active_locked {
        if let Some(cache) = precache {
            cache.clear();
        }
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

    let wants_vision = turn.attachments.is_empty()
        && effective_mode != "virtual_stage"
        && intent_requests_screen_vision(&turn.text);

    if !wants_vision {
        // Immediately discard any pre-captured voice frame so 0 vision tokens are sent
        if let Some(cache) = precache {
            cache.clear();
        }
    } else {
        let target_ext = active_window.as_ref().map(|w| ExternalWindowRef {
            app_id: w.app_id.clone(),
            app_name: w.app_name.clone(),
            window_title: w.window_title.clone(),
            pid: w.pid.unwrap_or(0),
        });
        let target_disp = platform.resolve_display_for_target(target_ext.as_ref());
        let expected_app = active_window.as_ref().map(|w| w.app_name.as_str());

        let cached_frame = precache.and_then(|c| c.take_fresh(Some(&target_disp), expected_app));
        let frame_res = match cached_frame {
            Some(frame) => Ok(frame),
            None => {
                let max_dim = cfg
                    .cost_policy
                    .max_image_dimension_px
                    .clamp(640, PRECAPTURE_MAX_DIMENSION_PX);
                platform.capture_display_screen(max_dim, Some(&target_disp))
            }
        };

        match frame_res {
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
