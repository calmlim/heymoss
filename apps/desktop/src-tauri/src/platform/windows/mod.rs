#[cfg(target_os = "windows")]
mod accessibility;
#[cfg(target_os = "windows")]
mod audio;
#[cfg(target_os = "windows")]
mod capture;
#[cfg(target_os = "windows")]
mod gdi_capture;
#[allow(dead_code)]
mod helpers;
#[cfg(target_os = "windows")]
mod input;
#[cfg(target_os = "windows")]
mod perception_worker;
#[cfg(target_os = "windows")]
mod speech;
#[cfg(target_os = "windows")]
mod vault;
#[cfg(target_os = "windows")]
mod win32_ffi;

#[cfg(target_os = "windows")]
use win32_ffi as native_win32;

#[cfg(target_os = "windows")]
use std::fs;
#[cfg(target_os = "windows")]
use std::io::{BufRead, BufReader, Write};
#[cfg(target_os = "windows")]
use std::mem::size_of;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::path::PathBuf;
#[cfg(target_os = "windows")]
use std::process::{Child, ChildStdin, Command, Stdio};

#[cfg(target_os = "windows")]
pub fn configure_hidden_tokio_command(cmd: &mut tokio::process::Command) {
    cmd.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(target_os = "windows")]
pub(super) const CREATE_NO_WINDOW: u32 = 0x0800_0000;
#[cfg(target_os = "windows")]
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering as AtomicOrdering};
#[cfg(target_os = "windows")]
use std::sync::{mpsc, Arc, Mutex, RwLock};
#[cfg(target_os = "windows")]
use std::thread;
#[cfg(target_os = "windows")]
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "windows")]
use super::traits::{
    select_display_for_rect, validate_http_url, AccessibilityProvider, ApplicationLauncher,
    CapturedScreenFrame, DesktopPlatform, DesktopWindowInfo, DisplayBoundsInfo,
    DisplayNormalizedCoord, ExternalWindowRef, FocusTracker, ForegroundAppInfo, InstalledAppInfo,
    LiveSpeechStream, OcrScreenResult, OcrTextBlock, PermissionManager, PermissionStatus,
    PlatformError, PlatformResult, PrivacyMonitor, ScreenPerceptionProvider,
    SpeechRecognizerProvider, SpeechTranscriptionResult, SystemPermissionCheck, TrayIconStyle,
    UiTreeSnapshot,
};
#[cfg(target_os = "windows")]
use helpers::{
    compute_scaled_capture_dimensions, compute_scaled_thumbnail_dimensions,
    encode_powershell_utf16le_base64, f32_pcm_to_i16_le_bytes, parse_live_speech_line,
    win32_physical_rect_to_display_bounds, WinSpeechStreamEvent, WinSpeechTranscriptAccumulator,
};

#[cfg(target_os = "windows")]
struct EnumState {
    max_count: usize,
    self_pid: u32,
    windows: Vec<DesktopWindowInfo>,
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn enum_windows_cb(
    hwnd: native_win32::Hwnd,
    lparam: native_win32::Lparam,
) -> native_win32::Bool {
    let state = &mut *(lparam as *mut EnumState);
    if state.windows.len() >= state.max_count {
        return 0;
    }
    if native_win32::IsWindowVisible(hwnd) == 0 {
        return 1;
    }
    let title = native_win32::window_title(hwnd);
    if title.is_empty() {
        return 1;
    }
    let pid = native_win32::window_pid(hwnd);
    if pid == state.self_pid || title.eq_ignore_ascii_case("HeyMoss") {
        return 1;
    }
    state.windows.push(DesktopWindowInfo {
        app_name: title.clone(),
        app_id: String::new(),
        window_title: title,
        pid: if pid > 0 { Some(pid) } else { None },
    });
    1
}

#[cfg(target_os = "windows")]
struct FocusSearchState {
    target_pid: u32,
    target_name_lower: String,
    found: native_win32::Hwnd,
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn find_focus_hwnd_cb(
    hwnd: native_win32::Hwnd,
    lparam: native_win32::Lparam,
) -> native_win32::Bool {
    let st = &mut *(lparam as *mut FocusSearchState);
    if native_win32::IsWindowVisible(hwnd) == 0 {
        return 1;
    }
    let pid = native_win32::window_pid(hwnd);
    if st.target_pid > 0 && pid == st.target_pid {
        st.found = hwnd;
        return 0;
    }
    if !st.target_name_lower.is_empty() {
        let title = native_win32::window_title(hwnd).to_lowercase();
        if title.contains(&st.target_name_lower) {
            st.found = hwnd;
            return 0;
        }
    }
    1
}

#[cfg(target_os = "windows")]
const MIC_PERMISSION_CACHE_TTL: Duration = Duration::from_secs(30);

#[cfg(target_os = "windows")]
pub struct WindowsPlatform {
    last_external: RwLock<Option<ExternalWindowRef>>,
    perception_worker: perception_worker::WindowsPerceptionWorkerClient,
    mic_perm_cache: Mutex<Option<(Instant, bool)>>,
}

#[cfg(target_os = "windows")]
impl WindowsPlatform {
    pub fn new() -> Self {
        Self {
            last_external: RwLock::new(None),
            perception_worker: perception_worker::WindowsPerceptionWorkerClient::new(),
            mic_perm_cache: Mutex::new(None),
        }
    }

    fn cached_mic_permission(&self, force_refresh: bool) -> bool {
        if !force_refresh {
            if let Ok(guard) = self.mic_perm_cache.lock() {
                if let Some((checked_at, granted)) = *guard {
                    if checked_at.elapsed() < MIC_PERMISSION_CACHE_TTL {
                        return granted;
                    }
                }
            }
        }
        let granted = check_windows_mic_permission();
        if let Ok(mut guard) = self.mic_perm_cache.lock() {
            *guard = Some((Instant::now(), granted));
        }
        granted
    }
}

#[cfg(target_os = "windows")]
impl Default for WindowsPlatform {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(target_os = "windows")]
impl FocusTracker for WindowsPlatform {
    fn get_last_external_target(&self) -> PlatformResult<ExternalWindowRef> {
        let guard = self
            .last_external
            .read()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        guard
            .clone()
            .ok_or_else(|| PlatformError::Internal("no external target recorded yet".into()))
    }

    fn record_external_target(&self, target: ExternalWindowRef) -> PlatformResult<()> {
        if target.app_id == "ai.heymoss.desktop" || target.pid == std::process::id() {
            return Ok(());
        }
        let mut guard = self
            .last_external
            .write()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        *guard = Some(target);
        Ok(())
    }

    fn restore_focus(&self, target: &ExternalWindowRef) -> PlatformResult<()> {
        let mut state = FocusSearchState {
            target_pid: target.pid,
            target_name_lower: target.app_name.trim().to_lowercase(),
            found: std::ptr::null_mut(),
        };
        unsafe {
            native_win32::EnumWindows(
                find_focus_hwnd_cb,
                (&mut state as *mut FocusSearchState) as native_win32::Lparam,
            );
            if !state.found.is_null() {
                let target_hwnd = state.found;
                if native_win32::IsIconic(target_hwnd) != 0 {
                    native_win32::ShowWindow(target_hwnd, native_win32::SW_RESTORE);
                }
                if native_win32::SetForegroundWindow(target_hwnd) == 0 {
                    // Respect Windows Foreground Lock cleanly via transient thread-input attach
                    // (standard Win32 API, zero hooks, AV-friendly).
                    let fg_hwnd = native_win32::GetForegroundWindow();
                    let cur_tid = native_win32::GetCurrentThreadId();
                    let fg_tid = if fg_hwnd.is_null() {
                        0
                    } else {
                        native_win32::GetWindowThreadProcessId(fg_hwnd, std::ptr::null_mut())
                    };
                    let attached = fg_tid != 0
                        && fg_tid != cur_tid
                        && native_win32::AttachThreadInput(cur_tid, fg_tid, 1) != 0;
                    native_win32::BringWindowToTop(target_hwnd);
                    native_win32::SetForegroundWindow(target_hwnd);
                    if attached {
                        native_win32::AttachThreadInput(cur_tid, fg_tid, 0);
                    }
                }
                thread::sleep(Duration::from_millis(60));
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
impl PrivacyMonitor for WindowsPlatform {
    fn get_foreground_app(&self) -> PlatformResult<ForegroundAppInfo> {
        let hwnd = unsafe { native_win32::GetForegroundWindow() };
        let pid = native_win32::window_pid(hwnd);
        let title = native_win32::window_title(hwnd);
        let is_self = pid == std::process::id() || title.eq_ignore_ascii_case("HeyMoss");
        if !title.is_empty() {
            return Ok(ForegroundAppInfo {
                app_id: if is_self {
                    "ai.heymoss.desktop".into()
                } else {
                    String::new()
                },
                app_name: title.clone(),
                window_title: title,
                is_heymoss_self: is_self,
                pid,
            });
        }
        Ok(ForegroundAppInfo {
            app_id: "ai.heymoss.desktop".into(),
            app_name: "HeyMoss".into(),
            window_title: "HeyMoss".into(),
            is_heymoss_self: true,
            pid: std::process::id(),
        })
    }
}

#[cfg(target_os = "windows")]
fn check_windows_mic_permission() -> bool {
    // Query Windows 10/11 user microphone privacy consent store (no extra crates required).
    let output = Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone",
            "/v",
            "Value",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    if let Ok(out) = output {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout).to_lowercase();
            if text.contains("deny") {
                return false;
            }
        }
    }
    true
}

#[cfg(target_os = "windows")]
impl PermissionManager for WindowsPlatform {
    fn check_permissions(&self) -> PermissionStatus {
        PermissionStatus {
            microphone: self.cached_mic_permission(false),
            screen_recording: true,
            accessibility: true,
        }
    }

    fn detailed_permissions(&self) -> Vec<SystemPermissionCheck> {
        let mic_ok = self.cached_mic_permission(true);
        vec![
            SystemPermissionCheck {
                id: "microphone".into(),
                granted: mic_ok,
                requires_os_grant: true,
                can_open_settings: true,
            },
            SystemPermissionCheck {
                id: "speech_recognition".into(),
                granted: true,
                requires_os_grant: false,
                can_open_settings: true,
            },
            SystemPermissionCheck {
                id: "screen_recording".into(),
                granted: true,
                requires_os_grant: false,
                can_open_settings: false,
            },
            SystemPermissionCheck {
                id: "accessibility".into(),
                granted: true,
                requires_os_grant: false,
                can_open_settings: false,
            },
        ]
    }

    fn open_permission_settings(&self, permission_id: &str) -> PlatformResult<()> {
        let target_uri = match permission_id {
            "microphone" => Some("ms-settings:privacy-microphone"),
            "speech_recognition" => Some("ms-settings:speech"),
            _ => None,
        };
        if let Some(uri) = target_uri {
            let status = Command::new("cmd")
                .args(["/C", "start", "", uri])
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .map_err(|e| {
                    PlatformError::Internal(format!("failed opening Windows Privacy Settings: {e}"))
                })?;
            if status.success() {
                return Ok(());
            }
            return Err(PlatformError::Internal(format!("failed launching {uri}")));
        }
        Ok(())
    }
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone)]
pub(super) struct Win32DisplayGeometry {
    pub display_id: String,
    pub phys_x: i32,
    pub phys_y: i32,
    pub phys_w: i32,
    pub phys_h: i32,
    pub dpi_x: u32,
    pub is_main: bool,
}

#[cfg(target_os = "windows")]
impl Win32DisplayGeometry {
    pub fn to_display_bounds_info(&self) -> DisplayBoundsInfo {
        win32_physical_rect_to_display_bounds(
            self.display_id.clone(),
            (self.phys_x, self.phys_y, self.phys_w, self.phys_h),
            self.dpi_x,
            self.is_main,
        )
    }

    pub fn to_physical_bounds_for_matching(&self) -> DisplayBoundsInfo {
        DisplayBoundsInfo {
            display_id: self.display_id.clone(),
            origin_x: f64::from(self.phys_x),
            origin_y: f64::from(self.phys_y),
            width: f64::from(self.phys_w.max(1)),
            height: f64::from(self.phys_h.max(1)),
            is_main: self.is_main,
            scale_factor: 1.0,
            physical_bounds: Some((
                self.phys_x,
                self.phys_y,
                self.phys_w.max(1) as u32,
                self.phys_h.max(1) as u32,
            )),
        }
    }
}

#[cfg(target_os = "windows")]
unsafe extern "system" fn enum_monitors_cb(
    h_monitor: native_win32::Hmonitor,
    _hdc: native_win32::Hdc,
    _rect: *mut native_win32::Rect,
    lparam: native_win32::Lparam,
) -> native_win32::Bool {
    let out = &mut *(lparam as *mut Vec<Win32DisplayGeometry>);
    let mut info = native_win32::MonitorInfo {
        cb_size: size_of::<native_win32::MonitorInfo>() as u32,
        rc_monitor: native_win32::Rect::default(),
        rc_work: native_win32::Rect::default(),
        dw_flags: 0,
    };
    if native_win32::GetMonitorInfoW(h_monitor, &mut info as *mut native_win32::MonitorInfo) != 0 {
        let is_main = (info.dw_flags & native_win32::MONITORINFOF_PRIMARY) != 0;
        let idx = out.len() + 1;
        let mut dpi_x: u32 = 0;
        let mut dpi_y: u32 = 0;
        let hr = native_win32::GetDpiForMonitor(
            h_monitor,
            native_win32::MDT_EFFECTIVE_DPI,
            &mut dpi_x as *mut u32,
            &mut dpi_y as *mut u32,
        );
        let effective_dpi = if hr == 0 && dpi_x > 0 {
            dpi_x
        } else {
            let sys = native_win32::GetDpiForSystem();
            if sys > 0 {
                sys
            } else {
                96
            }
        };
        out.push(Win32DisplayGeometry {
            display_id: if is_main {
                "main".into()
            } else {
                format!("display:{idx}")
            },
            phys_x: info.rc_monitor.left,
            phys_y: info.rc_monitor.top,
            phys_w: (info.rc_monitor.right - info.rc_monitor.left).max(1),
            phys_h: (info.rc_monitor.bottom - info.rc_monitor.top).max(1),
            dpi_x: effective_dpi,
            is_main,
        });
    }
    1
}

#[cfg(target_os = "windows")]
pub(super) fn win32_list_display_geoms() -> Vec<Win32DisplayGeometry> {
    let mut out: Vec<Win32DisplayGeometry> = Vec::new();
    unsafe {
        native_win32::EnumDisplayMonitors(
            std::ptr::null_mut(),
            std::ptr::null(),
            enum_monitors_cb,
            (&mut out as *mut Vec<Win32DisplayGeometry>) as native_win32::Lparam,
        );
    }
    if out.is_empty() {
        let w = unsafe { native_win32::GetSystemMetrics(native_win32::SM_CXSCREEN) }.max(1);
        let h = unsafe { native_win32::GetSystemMetrics(native_win32::SM_CYSCREEN) }.max(1);
        let sys_dpi = unsafe { native_win32::GetDpiForSystem() };
        out.push(Win32DisplayGeometry {
            display_id: "main".into(),
            phys_x: 0,
            phys_y: 0,
            phys_w: w,
            phys_h: h,
            dpi_x: if sys_dpi > 0 { sys_dpi } else { 96 },
            is_main: true,
        });
    }
    out
}

#[cfg(target_os = "windows")]
fn win32_list_displays() -> Vec<DisplayBoundsInfo> {
    win32_list_display_geoms()
        .into_iter()
        .map(|g| g.to_display_bounds_info())
        .collect()
}

#[cfg(target_os = "windows")]
pub(super) fn win32_resolve_display_geom(display_id: &str) -> Win32DisplayGeometry {
    let displays = win32_list_display_geoms();
    let trimmed = display_id.trim();
    if trimmed.is_empty() || trimmed == "main" {
        return displays
            .iter()
            .find(|d| d.is_main)
            .cloned()
            .unwrap_or_else(|| displays[0].clone());
    }
    displays
        .iter()
        .find(|d| d.display_id == trimmed)
        .cloned()
        .or_else(|| displays.iter().find(|d| d.is_main).cloned())
        .unwrap_or_else(|| displays[0].clone())
}

#[cfg(target_os = "windows")]
impl ApplicationLauncher for WindowsPlatform {
    fn launch_app(&self, app_name: &str) -> PlatformResult<()> {
        let trimmed = app_name.trim();
        if trimmed.is_empty() || trimmed.len() > 64 || trimmed.contains([';', '&', '|', '`', '$']) {
            return Err(PlatformError::Internal("invalid application name".into()));
        }
        let lower = trimmed.to_lowercase();
        let exe = match lower.as_str() {
            "calculator" | "计算器" => "calc.exe",
            "notepad" | "记事本" | "备忘录" | "notes" => "notepad.exe",
            "terminal" | "终端" => "wt.exe",
            "explorer" | "资源管理器" | "访达" => "explorer.exe",
            "google chrome" | "chrome" | "谷歌浏览器" | "浏览器" => "chrome.exe",
            "edge" | "microsoft edge" => "msedge.exe",
            _ => trimmed,
        };
        if let Ok(apps) = self.list_installed_apps() {
            if let Some(hit) = apps.iter().find(|a| {
                a.name.to_lowercase() == lower
                    || a.name.to_lowercase().contains(&lower)
                    || (!a.localized_name.is_empty()
                        && a.localized_name.to_lowercase().contains(&lower))
            }) {
                if Command::new("cmd")
                    .args(["/C", "start", "", &hit.path])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn()
                    .is_ok()
                {
                    return Ok(());
                }
            }
        }
        Command::new(exe).spawn().map(|_| ()).map_err(|e| {
            PlatformError::Internal(format!("failed to launch Windows app {exe}: {e}"))
        })
    }

    fn open_url(&self, url: &str, app_name: Option<&str>) -> PlatformResult<()> {
        let safe_url = validate_http_url(url)?;
        if let Some(raw_app) = app_name.map(str::trim).filter(|s| !s.is_empty()) {
            let lower = raw_app.to_lowercase();
            let browser_exe = match lower.as_str() {
                "google chrome" | "chrome" | "谷歌浏览器" | "浏览器" | "chrome浏览器" => {
                    Some("chrome.exe")
                }
                "edge" | "microsoft edge" => Some("msedge.exe"),
                "firefox" | "mozilla firefox" | "火狐浏览器" => Some("firefox.exe"),
                _ => None,
            };
            if let Some(exe) = browser_exe {
                if Command::new(exe).arg(&safe_url).spawn().is_ok() {
                    return Ok(());
                }
            }
        }
        Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", &safe_url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|e| PlatformError::Internal(format!("failed opening URL on Windows: {e}")))
    }

    fn list_installed_apps(&self) -> PlatformResult<Vec<InstalledAppInfo>> {
        let mut out: Vec<InstalledAppInfo> = Vec::new();
        let mut roots: Vec<PathBuf> = Vec::new();
        if let Ok(pd) = std::env::var("ProgramData") {
            roots.push(PathBuf::from(pd).join(r"Microsoft\Windows\Start Menu\Programs"));
        }
        if let Ok(ad) = std::env::var("APPDATA") {
            roots.push(PathBuf::from(ad).join(r"Microsoft\Windows\Start Menu\Programs"));
        }
        for root in roots {
            let mut stack = vec![root];
            while let Some(dir) = stack.pop() {
                if out.len() >= 200 {
                    break;
                }
                let Ok(entries) = fs::read_dir(&dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let p = entry.path();
                    if p.is_dir() {
                        stack.push(p);
                    } else if p
                        .extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case("lnk"))
                    {
                        if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                            let name = stem.to_string();
                            out.push(InstalledAppInfo {
                                localized_name: name.clone(),
                                name,
                                bundle_id: String::new(),
                                path: p.to_string_lossy().into_owned(),
                            });
                        }
                    }
                }
            }
        }
        out.sort_by_key(|a| a.name.to_lowercase());
        out.dedup_by(|a, b| a.name.eq_ignore_ascii_case(&b.name));
        Ok(out)
    }
}

#[cfg(target_os = "windows")]
impl DesktopPlatform for WindowsPlatform {
    fn platform_name(&self) -> &'static str {
        "windows"
    }

    fn preferred_tray_icon_style(&self) -> TrayIconStyle {
        TrayIconStyle::FullColor
    }

    fn system_locale(&self) -> String {
        extern "system" {
            fn GetUserDefaultLocaleName(lp_locale_name: *mut u16, cch_locale_name: i32) -> i32;
        }
        let mut buf = [0u16; 85];
        let len = unsafe { GetUserDefaultLocaleName(buf.as_mut_ptr(), buf.len() as i32) };
        if len > 1 {
            let tag = String::from_utf16_lossy(&buf[..(len as usize - 1)]);
            let trimmed = tag.trim();
            if !trimmed.is_empty() {
                return trimmed.to_string();
            }
        }
        "en-US".into()
    }

    fn local_calendar_date(&self) -> (i32, u8, u8) {
        let mut st = native_win32::SystemTimeWin::default();
        unsafe {
            native_win32::GetLocalTime(&mut st);
        }
        if st.w_year >= 1970 && (1..=12).contains(&st.w_month) && (1..=31).contains(&st.w_day) {
            (st.w_year as i32, st.w_month as u8, st.w_day as u8)
        } else {
            let secs = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            crate::usage_store::civil_from_unix_secs(secs)
        }
    }
}

#[cfg(all(test, target_os = "windows"))]
mod win_live_tests {
    use super::vault::WIN_VAULT_MAGIC;
    use super::*;
    use crate::platform::traits::SecretProtectionProvider;

    #[test]
    fn windows_dpapi_vault_round_trips_and_rejects_tampering() {
        let plat = WindowsPlatform::new();
        let secret = br#"{"openai":"sk-test-win-dpapi-123456"}"#;
        let cipher = plat
            .protect_secret_bytes(secret)
            .expect("DPAPI protect should succeed");
        assert_ne!(cipher, secret);
        assert_eq!(&cipher[..8], WIN_VAULT_MAGIC);

        let plain = plat
            .unprotect_secret_bytes(&cipher)
            .expect("DPAPI unprotect should succeed");
        assert_eq!(plain, secret);

        let mut tampered = cipher.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        assert!(plat.unprotect_secret_bytes(&tampered).is_err());
    }

    #[test]
    fn windows_list_displays_preserves_consistent_logical_and_physical_bounds() {
        let plat = WindowsPlatform::new();
        let displays = plat.list_displays();
        assert!(!displays.is_empty());
        assert!(displays.iter().any(|d| d.is_main));
        for d in displays {
            assert!(d.scale_factor >= 0.5 && d.scale_factor <= 4.0);
            let (px, py, pw, ph) = d
                .physical_bounds
                .expect("Windows displays must expose exact physical_bounds");
            assert!(pw > 0 && ph > 0);
            assert!((d.width * d.scale_factor - f64::from(pw)).abs() <= 1.5);
            assert!((d.height * d.scale_factor - f64::from(ph)).abs() <= 1.5);
            assert!((d.origin_x * d.scale_factor - f64::from(px)).abs() <= 1.5);
            assert!((d.origin_y * d.scale_factor - f64::from(py)).abs() <= 1.5);
        }
    }

    #[test]
    fn windows_uia_tree_inspection_and_backdrop_sampling_succeed_cleanly() {
        let plat = WindowsPlatform::new();
        let tone = plat.sample_region_backdrop_tone((0.25, 0.36, 0.75, 0.64));
        assert!(matches!(
            tone,
            crate::platform::traits::BackdropTone::Light
                | crate::platform::traits::BackdropTone::Dark
                | crate::platform::traits::BackdropTone::Mixed
        ));

        let visible = plat
            .list_visible_windows(8)
            .expect("list_visible_windows should succeed");
        if let Some(first) = visible.first() {
            let target = ExternalWindowRef {
                app_id: first.app_id.clone(),
                app_name: first.app_name.clone(),
                window_title: first.window_title.clone(),
                pid: first.pid.unwrap_or(0),
            };
            let tree = plat
                .get_window_ui_tree(&target, 8)
                .expect("Windows UIA get_window_ui_tree should not fail");
            assert!(!tree.display_id.is_empty());
            for node in &tree.nodes {
                assert!((0.0..=1.0).contains(&node.bounds.nx));
                assert!((0.0..=1.0).contains(&node.bounds.ny));
            }
        }
    }

    #[test]
    fn windows_persistent_worker_warm_perception_is_fast_and_valid() {
        let plat = WindowsPlatform::new();

        // Warm up worker once via backdrop sampling
        let cold_started = Instant::now();
        let _ = plat.sample_region_backdrop_tone((0.25, 0.36, 0.75, 0.64));
        let cold_ms = cold_started.elapsed().as_millis();

        // Warm backdrop
        let t_bg = Instant::now();
        let tone = plat.sample_region_backdrop_tone((0.25, 0.36, 0.75, 0.64));
        let bg_ms = t_bg.elapsed().as_millis();
        assert!(matches!(
            tone,
            crate::platform::traits::BackdropTone::Light
                | crate::platform::traits::BackdropTone::Dark
                | crate::platform::traits::BackdropTone::Mixed
        ));

        // Warm screen capture
        let t_cap = Instant::now();
        let frame = plat
            .capture_display_screen(1280, Some("main"))
            .expect("warm capture_display_screen should succeed");
        let cap_ms = t_cap.elapsed().as_millis();
        assert_eq!(frame.mime_type, "image/jpeg");
        assert!(!frame.base64_data.is_empty());
        assert!(frame.width <= 1280 && frame.height <= 1280);

        // Warm in-memory WinRT OCR
        let t_ocr = Instant::now();
        let ocr = plat
            .ocr_display_screen("zh-CN", Some("main"))
            .expect("warm ocr_display_screen should succeed");
        let ocr_ms = t_ocr.elapsed().as_millis();
        assert_eq!(ocr.engine, "windows_media_ocr");

        // Warm UIA
        let mut uia_ms = 0u128;
        let visible = plat
            .list_visible_windows(6)
            .expect("list_visible_windows should succeed");
        if let Some(first) = visible.first() {
            let target = ExternalWindowRef {
                app_id: first.app_id.clone(),
                app_name: first.app_name.clone(),
                window_title: first.window_title.clone(),
                pid: first.pid.unwrap_or(0),
            };
            let t_uia = Instant::now();
            let tree = plat
                .get_window_ui_tree(&target, 8)
                .expect("warm get_window_ui_tree should succeed");
            uia_ms = t_uia.elapsed().as_millis();
            assert!(!tree.display_id.is_empty());
        }

        eprintln!(
            "[BENCH] Windows persistent worker: cold_start={}ms | warm_backdrop={}ms | warm_capture={}ms | warm_ocr={}ms ({} blocks) | warm_uia={}ms",
            cold_ms,
            bg_ms,
            cap_ms,
            ocr_ms,
            ocr.blocks.len(),
            uia_ms
        );
        assert!(
            cap_ms < 1500,
            "warm screen capture took too long: {cap_ms}ms"
        );
        assert!(
            bg_ms < 1000,
            "warm backdrop sampling took too long: {bg_ms}ms"
        );
    }
}
