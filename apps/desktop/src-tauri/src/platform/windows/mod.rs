#[cfg(target_os = "windows")]
mod accessibility;
#[cfg(target_os = "windows")]
mod audio;
#[cfg(target_os = "windows")]
mod capture;
#[allow(dead_code)]
mod helpers;
#[cfg(target_os = "windows")]
mod perception_worker;
#[cfg(target_os = "windows")]
mod speech;

#[cfg(target_os = "windows")]
use std::ffi::c_void;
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
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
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
    DisplayNormalizedCoord, ExternalWindowRef, FocusTracker, ForegroundAppInfo, InputController,
    InstalledAppInfo, LiveSpeechStream, MediaAction, MouseButton, OcrScreenResult, OcrTextBlock,
    PermissionManager, PermissionStatus, PlatformError, PlatformResult, PrivacyMonitor,
    ScreenPerceptionProvider, SecretProtectionProvider, SpeechRecognizerProvider,
    SpeechTranscriptionResult, SystemPermissionCheck, TrayIconStyle, UiTreeSnapshot,
};
#[cfg(target_os = "windows")]
use helpers::{
    compute_scaled_capture_dimensions, compute_scaled_thumbnail_dimensions,
    encode_powershell_utf16le_base64, f32_pcm_to_i16_le_bytes, parse_live_speech_line,
    win32_physical_rect_to_display_bounds, WinSpeechStreamEvent, WinSpeechTranscriptAccumulator,
};

#[cfg(target_os = "windows")]
mod native_win32 {
    use super::c_void;

    pub type Hwnd = *mut c_void;
    pub type Hmonitor = *mut c_void;
    pub type Hdc = *mut c_void;
    pub type Bool = i32;
    pub type Lparam = isize;
    pub type EnumWindowsProc = unsafe extern "system" fn(Hwnd, Lparam) -> Bool;
    pub type MonitorEnumProc = unsafe extern "system" fn(Hmonitor, Hdc, *mut Rect, Lparam) -> Bool;

    pub const SM_CXSCREEN: i32 = 0;
    pub const SM_CYSCREEN: i32 = 1;
    pub const MONITORINFOF_PRIMARY: u32 = 0x0000_0001;
    pub const MDT_EFFECTIVE_DPI: i32 = 0;

    pub const INPUT_MOUSE: u32 = 0;
    pub const INPUT_KEYBOARD: u32 = 1;

    pub const MOUSEEVENTF_LEFTDOWN: u32 = 0x0002;
    pub const MOUSEEVENTF_LEFTUP: u32 = 0x0004;
    pub const MOUSEEVENTF_RIGHTDOWN: u32 = 0x0008;
    pub const MOUSEEVENTF_RIGHTUP: u32 = 0x0010;
    pub const MOUSEEVENTF_MIDDLEDOWN: u32 = 0x0020;
    pub const MOUSEEVENTF_MIDDLEUP: u32 = 0x0040;
    pub const MOUSEEVENTF_WHEEL: u32 = 0x0800;
    pub const MOUSEEVENTF_HWHEEL: u32 = 0x1000;

    pub const KEYEVENTF_KEYUP: u32 = 0x0002;
    pub const KEYEVENTF_UNICODE: u32 = 0x0004;
    pub const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x01;
    pub const SW_SHOWNORMAL: i32 = 1;
    pub const SW_RESTORE: i32 = 9;

    #[repr(C)]
    pub struct DataBlob {
        pub cb_data: u32,
        pub pb_data: *mut u8,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Point {
        pub x: i32,
        pub y: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy, Default)]
    pub struct Rect {
        pub left: i32,
        pub top: i32,
        pub right: i32,
        pub bottom: i32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct MonitorInfo {
        pub cb_size: u32,
        pub rc_monitor: Rect,
        pub rc_work: Rect,
        pub dw_flags: u32,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct MouseInput {
        pub dx: i32,
        pub dy: i32,
        pub mouse_data: u32,
        pub dw_flags: u32,
        pub time: u32,
        pub dw_extra_info: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct KeybdInput {
        pub w_vk: u16,
        pub w_scan: u16,
        pub dw_flags: u32,
        pub time: u32,
        pub dw_extra_info: usize,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub union InputUnion {
        pub mi: MouseInput,
        pub ki: KeybdInput,
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    pub struct Input {
        pub r#type: u32,
        pub u: InputUnion,
    }

    #[link(name = "user32")]
    extern "system" {
        pub fn GetForegroundWindow() -> Hwnd;
        pub fn SetForegroundWindow(hwnd: Hwnd) -> Bool;
        pub fn BringWindowToTop(hwnd: Hwnd) -> Bool;
        pub fn IsIconic(hwnd: Hwnd) -> Bool;
        pub fn ShowWindow(hwnd: Hwnd, n_cmd_show: i32) -> Bool;
        pub fn MoveWindow(
            hwnd: Hwnd,
            x: i32,
            y: i32,
            width: i32,
            height: i32,
            repaint: Bool,
        ) -> Bool;
        pub fn AttachThreadInput(id_attach: u32, id_attach_to: u32, f_attach: Bool) -> Bool;
        pub fn GetWindowTextW(hwnd: Hwnd, lp_string: *mut u16, n_max_count: i32) -> i32;
        pub fn GetWindowTextLengthW(hwnd: Hwnd) -> i32;
        pub fn GetWindowThreadProcessId(hwnd: Hwnd, lpdw_process_id: *mut u32) -> u32;
        pub fn IsWindowVisible(hwnd: Hwnd) -> Bool;
        pub fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: Lparam) -> Bool;
        pub fn EnumDisplayMonitors(
            hdc: Hdc,
            lprc_clip: *const Rect,
            lpfn_enum: MonitorEnumProc,
            dw_data: Lparam,
        ) -> Bool;
        pub fn GetMonitorInfoW(h_monitor: Hmonitor, lpmi: *mut MonitorInfo) -> Bool;
        pub fn GetWindowRect(hwnd: Hwnd, lp_rect: *mut Rect) -> Bool;
        pub fn GetSystemMetrics(n_index: i32) -> i32;
        pub fn GetDpiForSystem() -> u32;
        pub fn SetCursorPos(x: i32, y: i32) -> Bool;
        pub fn GetCursorPos(lp_point: *mut Point) -> Bool;
        pub fn SendInput(c_inputs: u32, p_inputs: *const Input, cb_size: i32) -> u32;
    }

    #[link(name = "shcore")]
    extern "system" {
        pub fn GetDpiForMonitor(
            h_monitor: Hmonitor,
            dpi_type: i32,
            dpi_x: *mut u32,
            dpi_y: *mut u32,
        ) -> i32;
    }

    #[link(name = "crypt32")]
    extern "system" {
        pub fn CryptProtectData(
            p_data_in: *const DataBlob,
            sz_data_descr: *const u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> Bool;

        pub fn CryptUnprotectData(
            p_data_in: *const DataBlob,
            ppsz_data_descr: *mut *mut u16,
            p_optional_entropy: *const DataBlob,
            pv_reserved: *mut c_void,
            p_prompt_struct: *mut c_void,
            dw_flags: u32,
            p_data_out: *mut DataBlob,
        ) -> Bool;
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn LocalFree(h_mem: *mut c_void) -> *mut c_void;
        pub fn GetCurrentThreadId() -> u32;
    }

    pub fn window_title(hwnd: Hwnd) -> String {
        if hwnd.is_null() {
            return String::new();
        }
        let len = unsafe { GetWindowTextLengthW(hwnd) };
        if len <= 0 || len > 4096 {
            return String::new();
        }
        let mut buf = vec![0u16; (len as usize) + 1];
        let written = unsafe { GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32) };
        if written <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..written as usize])
            .trim()
            .to_string()
    }

    pub fn window_pid(hwnd: Hwnd) -> u32 {
        let mut pid = 0u32;
        if !hwnd.is_null() {
            unsafe {
                GetWindowThreadProcessId(hwnd, &mut pid as *mut u32);
            }
        }
        pid
    }
}

#[cfg(target_os = "windows")]
fn win32_vk_for_name(key: &str) -> Option<u16> {
    let lower = key.trim().to_lowercase();
    if lower.len() == 1 {
        let b = lower.as_bytes()[0];
        if b.is_ascii_lowercase() {
            return Some(u16::from(b.to_ascii_uppercase()));
        }
        if b.is_ascii_digit() {
            return Some(u16::from(b));
        }
    }
    match lower.as_str() {
        "return" | "enter" => Some(0x0D),
        "tab" => Some(0x09),
        "space" | " " => Some(0x20),
        "backspace" => Some(0x08),
        "delete" => Some(0x2E),
        "escape" | "esc" => Some(0x1B),
        "left" | "arrowleft" => Some(0x25),
        "up" | "arrowup" => Some(0x26),
        "right" | "arrowright" => Some(0x27),
        "down" | "arrowdown" => Some(0x28),
        "pageup" | "page_up" | "pgup" => Some(0x21),
        "pagedown" | "page_down" | "pgdn" => Some(0x22),
        "end" => Some(0x23),
        "home" => Some(0x24),
        "f1" => Some(0x70),
        "f2" => Some(0x71),
        "f3" => Some(0x72),
        "f4" => Some(0x73),
        "f5" => Some(0x74),
        "f6" => Some(0x75),
        "f7" => Some(0x76),
        "f8" => Some(0x77),
        "f9" => Some(0x78),
        "f10" => Some(0x79),
        "f11" => Some(0x7A),
        "f12" => Some(0x7B),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
fn win32_modifier_vk(modifier: &str) -> Option<u16> {
    match modifier.trim().to_lowercase().as_str() {
        "ctrl" | "control" => Some(0x11),
        "alt" | "option" | "opt" => Some(0x12),
        "shift" => Some(0x10),
        "cmd" | "command" | "meta" | "win" | "super" => Some(0x5B),
        _ => None,
    }
}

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
fn glide_cursor_windows(platform: &WindowsPlatform, target: (f64, f64)) -> PlatformResult<()> {
    use native_win32::*;
    let start = platform.get_cursor_position().unwrap_or(target);
    let waypoints = crate::platform::traits::compute_smooth_cursor_path(start, target);
    let mut prev_waypoint = start;
    let mut last_posted = start;
    for (idx, (wx, wy)) in waypoints.iter().copied().enumerate() {
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }
        if idx > 0 {
            if let Ok(actual) = platform.get_cursor_position() {
                if crate::platform::traits::is_cursor_glide_hijacked(
                    actual,
                    prev_waypoint,
                    last_posted,
                ) {
                    return Err(PlatformError::UserTakeoverDetected);
                }
            }
        }
        unsafe {
            SetCursorPos(wx.round() as i32, wy.round() as i32);
        }
        prev_waypoint = last_posted;
        last_posted = (wx, wy);
        thread::sleep(Duration::from_millis(12));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
impl WindowsPlatform {
    fn resolve_coord_phys(coord: &DisplayNormalizedCoord) -> PlatformResult<(f64, f64)> {
        coord.validate()?;
        let disp = win32_resolve_display_geom(&coord.display_id);
        coord.to_logical_pixels(
            f64::from(disp.phys_x),
            f64::from(disp.phys_y),
            f64::from(disp.phys_w),
            f64::from(disp.phys_h),
        )
    }

    fn paste_text_preserving_clipboard(&self, text: &str) -> PlatformResult<()> {
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }
        let mut previous = self.read_clipboard().ok().filter(|s| !s.is_empty());
        self.write_clipboard(text)?;
        thread::sleep(Duration::from_millis(30));
        if crate::security::kill_switch::is_input_injection_locked() {
            if let Some(prev) = previous.take() {
                let _ = self.write_clipboard(&prev);
            }
            return Err(PlatformError::KillSwitchEngaged);
        }
        let paste_res = self.press_hotkey(&["ctrl".into()], "v");
        thread::sleep(Duration::from_millis(130));
        if let Some(prev) = previous {
            if self.read_clipboard().ok().as_deref() == Some(text) {
                let _ = self.write_clipboard(&prev);
            }
        }
        paste_res
    }
}

#[cfg(target_os = "windows")]
impl InputController for WindowsPlatform {
    fn click(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
    ) -> PlatformResult<()> {
        self.click_with_modifiers(coord, button, count, &[])
    }

    fn click_with_modifiers(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
        modifiers: &[String],
    ) -> PlatformResult<()> {
        use native_win32::*;
        let (x, y) = Self::resolve_coord_phys(coord)?;

        glide_cursor_windows(self, (x, y))?;
        thread::sleep(Duration::from_millis(14));
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let (down_flag, up_flag) = match button {
            MouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            MouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            MouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        };
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        if !mod_vks.is_empty() {
            let down_mods: Vec<Input> = mod_vks
                .iter()
                .map(|&vk| Input {
                    r#type: INPUT_KEYBOARD,
                    u: InputUnion {
                        ki: KeybdInput {
                            w_vk: vk,
                            w_scan: 0,
                            dw_flags: 0,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                })
                .collect();
            unsafe {
                SendInput(
                    down_mods.len() as u32,
                    down_mods.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
            thread::sleep(Duration::from_millis(10));
        }

        let release_mods = || {
            if !mod_vks.is_empty() {
                let up_mods: Vec<Input> = mod_vks
                    .iter()
                    .rev()
                    .map(|&vk| Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: vk,
                                w_scan: 0,
                                dw_flags: KEYEVENTF_KEYUP,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    })
                    .collect();
                unsafe {
                    SendInput(
                        up_mods.len() as u32,
                        up_mods.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
            }
        };

        for _ in 0..count.clamp(1, 3) {
            if crate::security::kill_switch::is_input_injection_locked() {
                release_mods();
                return Err(PlatformError::KillSwitchEngaged);
            }
            let inputs = [
                Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: 0,
                            dw_flags: down_flag,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                },
                Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: 0,
                            dw_flags: up_flag,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                },
            ];
            unsafe {
                SendInput(
                    inputs.len() as u32,
                    inputs.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
            thread::sleep(Duration::from_millis(24));
        }
        release_mods();
        Ok(())
    }

    fn hover(&self, coord: &DisplayNormalizedCoord) -> PlatformResult<()> {
        let (x, y) = Self::resolve_coord_phys(coord)?;
        glide_cursor_windows(self, (x, y))?;
        thread::sleep(Duration::from_millis(40));
        Ok(())
    }

    fn drag(
        &self,
        from: &DisplayNormalizedCoord,
        to: &DisplayNormalizedCoord,
        button: MouseButton,
        modifiers: &[String],
        duration_ms: u64,
    ) -> PlatformResult<()> {
        use native_win32::*;
        let start = Self::resolve_coord_phys(from)?;
        let end = Self::resolve_coord_phys(to)?;

        glide_cursor_windows(self, start)?;
        thread::sleep(Duration::from_millis(24));
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let (down_flag, up_flag) = match button {
            MouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            MouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            MouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        };
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        let mut start_inputs: Vec<Input> = mod_vks
            .iter()
            .map(|&vk| Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            })
            .collect();
        start_inputs.push(Input {
            r#type: INPUT_MOUSE,
            u: InputUnion {
                mi: MouseInput {
                    dx: 0,
                    dy: 0,
                    mouse_data: 0,
                    dw_flags: down_flag,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        unsafe {
            SendInput(
                start_inputs.len() as u32,
                start_inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
        }
        thread::sleep(Duration::from_millis(28));

        let release_all = || {
            let mut end_inputs = vec![Input {
                r#type: INPUT_MOUSE,
                u: InputUnion {
                    mi: MouseInput {
                        dx: 0,
                        dy: 0,
                        mouse_data: 0,
                        dw_flags: up_flag,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            }];
            for &vk in mod_vks.iter().rev() {
                end_inputs.push(Input {
                    r#type: INPUT_KEYBOARD,
                    u: InputUnion {
                        ki: KeybdInput {
                            w_vk: vk,
                            w_scan: 0,
                            dw_flags: KEYEVENTF_KEYUP,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            unsafe {
                SendInput(
                    end_inputs.len() as u32,
                    end_inputs.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
        };

        let (waypoints, step_ms) =
            crate::platform::traits::compute_smooth_drag_path(start, end, duration_ms);
        let mut prev_waypoint = start;
        let mut last_posted = start;
        for (idx, (wx, wy)) in waypoints.iter().copied().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                release_all();
                return Err(PlatformError::KillSwitchEngaged);
            }
            if idx > 0 {
                if let Ok(actual) = self.get_cursor_position() {
                    if crate::platform::traits::is_cursor_glide_hijacked(
                        actual,
                        prev_waypoint,
                        last_posted,
                    ) {
                        release_all();
                        return Err(PlatformError::UserTakeoverDetected);
                    }
                }
            }
            unsafe {
                SetCursorPos(wx.round() as i32, wy.round() as i32);
            }
            prev_waypoint = last_posted;
            last_posted = (wx, wy);
            thread::sleep(Duration::from_millis(step_ms));
        }
        thread::sleep(Duration::from_millis(24));
        release_all();
        Ok(())
    }

    fn type_text_with_mode(
        &self,
        text: &str,
        mode: crate::platform::traits::TypeTextMode,
    ) -> PlatformResult<()> {
        if text.is_empty() {
            return Ok(());
        }
        let use_paste = match mode {
            crate::platform::traits::TypeTextMode::Paste => true,
            crate::platform::traits::TypeTextMode::Keystroke => false,
            crate::platform::traits::TypeTextMode::Auto => {
                crate::platform::traits::should_prefer_clipboard_paste(text)
            }
        };
        if use_paste {
            match self.paste_text_preserving_clipboard(text) {
                Ok(()) => return Ok(()),
                Err(PlatformError::KillSwitchEngaged) => {
                    return Err(PlatformError::KillSwitchEngaged);
                }
                Err(PlatformError::PermissionDenied(p)) => {
                    return Err(PlatformError::PermissionDenied(p));
                }
                Err(_) => {}
            }
        }
        self.type_text(text)
    }

    fn type_text(&self, text: &str) -> PlatformResult<()> {
        use native_win32::*;
        let mut chars = text.chars().peekable();
        while let Some(ch) = chars.next() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let mut inputs: Vec<Input> = Vec::new();
            if ch == '\r' || ch == '\n' {
                if ch == '\r' && chars.peek() == Some(&'\n') {
                    let _ = chars.next();
                }
                for flags in [0u32, KEYEVENTF_KEYUP] {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0x0D,
                                w_scan: 0,
                                dw_flags: flags,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            } else if ch == '\t' {
                for flags in [0u32, KEYEVENTF_KEYUP] {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0x09,
                                w_scan: 0,
                                dw_flags: flags,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            } else {
                let mut buf = [0u16; 2];
                for unit in ch.encode_utf16(&mut buf).iter().copied() {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0,
                                w_scan: unit,
                                dw_flags: KEYEVENTF_UNICODE,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0,
                                w_scan: unit,
                                dw_flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            }
            if !inputs.is_empty() {
                unsafe {
                    SendInput(
                        inputs.len() as u32,
                        inputs.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
                thread::sleep(Duration::from_millis(4));
            }
        }
        Ok(())
    }

    fn press_hotkey(&self, modifiers: &[String], key: &str) -> PlatformResult<()> {
        use native_win32::*;
        let vk = win32_vk_for_name(key)
            .ok_or_else(|| PlatformError::Internal(format!("unsupported Windows key: {key}")))?;
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        let mut inputs: Vec<Input> = Vec::new();
        for &m in &mod_vks {
            inputs.push(Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: m,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
        }
        inputs.push(Input {
            r#type: INPUT_KEYBOARD,
            u: InputUnion {
                ki: KeybdInput {
                    w_vk: vk,
                    w_scan: 0,
                    dw_flags: 0,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        inputs.push(Input {
            r#type: INPUT_KEYBOARD,
            u: InputUnion {
                ki: KeybdInput {
                    w_vk: vk,
                    w_scan: 0,
                    dw_flags: KEYEVENTF_KEYUP,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        for &m in mod_vks.iter().rev() {
            inputs.push(Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: m,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
        }
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
        }
        Ok(())
    }

    fn scroll(
        &self,
        coord: Option<&DisplayNormalizedCoord>,
        delta_x: i32,
        delta_y: i32,
    ) -> PlatformResult<()> {
        use crate::platform::traits::compute_smooth_scroll_steps;
        use native_win32::*;
        if let Some(c) = coord {
            c.validate()?;
            let disp = win32_resolve_display_geom(&c.display_id);
            let (x, y) = c.to_logical_pixels(
                f64::from(disp.phys_x),
                f64::from(disp.phys_y),
                f64::from(disp.phys_w),
                f64::from(disp.phys_h),
            )?;
            glide_cursor_windows(self, (x, y))?;
            thread::sleep(Duration::from_millis(20));
        }

        // Smooth multi-frame wheel ticks (dy=-18 page scroll -> -720 wheel ticks = 6 detents)
        let steps = compute_smooth_scroll_steps(delta_x, delta_y, 40);
        for (idx, (sx, sy)) in steps.iter().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let mut inputs: Vec<Input> = Vec::new();
            if *sy != 0 {
                inputs.push(Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: *sy as u32,
                            dw_flags: MOUSEEVENTF_WHEEL,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            if *sx != 0 {
                // Windows MOUSEEVENTF_HWHEEL uses positive = scroll right, opposite of macOS CGEvent
                inputs.push(Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: (-*sx) as u32,
                            dw_flags: MOUSEEVENTF_HWHEEL,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            if !inputs.is_empty() {
                unsafe {
                    SendInput(
                        inputs.len() as u32,
                        inputs.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
            }
            if idx + 1 < steps.len() {
                thread::sleep(Duration::from_millis(14));
            }
        }
        Ok(())
    }

    fn get_cursor_position(&self) -> PlatformResult<(f64, f64)> {
        let mut pt = native_win32::Point::default();
        let ok = unsafe { native_win32::GetCursorPos(&mut pt as *mut native_win32::Point) };
        if ok != 0 {
            Ok((f64::from(pt.x), f64::from(pt.y)))
        } else {
            Err(PlatformError::Internal(
                "failed querying Windows cursor position".into(),
            ))
        }
    }

    fn media_control(&self, action: MediaAction) -> PlatformResult<()> {
        use native_win32::*;
        let vk: u16 = match action {
            MediaAction::PlayPause => 0xB3,  // VK_MEDIA_PLAY_PAUSE
            MediaAction::Next => 0xB0,       // VK_MEDIA_NEXT_TRACK
            MediaAction::Previous => 0xB1,   // VK_MEDIA_PREV_TRACK
            MediaAction::VolumeUp => 0xAF,   // VK_VOLUME_UP
            MediaAction::VolumeDown => 0xAE, // VK_VOLUME_DOWN
            MediaAction::Mute => 0xAD,       // VK_VOLUME_MUTE
        };
        let inputs = [
            Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            },
            Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            },
        ];
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
        }
        Ok(())
    }

    fn read_clipboard(&self) -> PlatformResult<String> {
        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| PlatformError::Internal(format!("Windows Get-Clipboard failed: {e}")))?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn write_clipboard(&self, text: &str) -> PlatformResult<()> {
        let status = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "Set-Clipboard -Value $env:HEYMOSS_CLIP_TEXT",
            ])
            .env("HEYMOSS_CLIP_TEXT", text)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| PlatformError::Internal(format!("Windows Set-Clipboard failed: {e}")))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal(
                "Windows Set-Clipboard returned non-zero".into(),
            ))
        }
    }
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
const WIN_VAULT_MAGIC: &[u8; 8] = b"HMSV1W\0\0";

#[cfg(target_os = "windows")]
const LEGACY_WIN_VAULT_MAGIC: &[u8; 8] = b"MGRV1W\0\0";

#[cfg(target_os = "windows")]
const WIN_VAULT_ENTROPY: &[u8] = b"ai.heymoss.desktop.vault.v1";

#[cfg(target_os = "windows")]
const LEGACY_WIN_VAULT_ENTROPY: &[u8] = b"ai.mingor.desktop.vault.v1";

#[cfg(target_os = "windows")]
struct DpapiBlobGuard(native_win32::DataBlob);

#[cfg(target_os = "windows")]
impl Drop for DpapiBlobGuard {
    fn drop(&mut self) {
        if !self.0.pb_data.is_null() {
            unsafe {
                native_win32::LocalFree(self.0.pb_data.cast::<c_void>());
            }
            self.0.pb_data = std::ptr::null_mut();
        }
    }
}

#[cfg(target_os = "windows")]
impl SecretProtectionProvider for WindowsPlatform {
    fn protect_secret_bytes(&self, plaintext: &[u8]) -> PlatformResult<Vec<u8>> {
        let len_u32 = u32::try_from(plaintext.len()).map_err(|_| {
            PlatformError::Internal("secret payload exceeds DPAPI size limit".into())
        })?;
        let mut input_buf = plaintext.to_vec();
        let mut entropy_buf = WIN_VAULT_ENTROPY.to_vec();

        let in_blob = native_win32::DataBlob {
            cb_data: len_u32,
            pb_data: if input_buf.is_empty() {
                std::ptr::null_mut()
            } else {
                input_buf.as_mut_ptr()
            },
        };
        let entropy_blob = native_win32::DataBlob {
            cb_data: entropy_buf.len() as u32,
            pb_data: entropy_buf.as_mut_ptr(),
        };
        let mut out_guard = DpapiBlobGuard(native_win32::DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        });

        let ok = unsafe {
            native_win32::CryptProtectData(
                &in_blob,
                std::ptr::null(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                native_win32::CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_guard.0,
            )
        };
        if ok == 0 || out_guard.0.pb_data.is_null() || out_guard.0.cb_data == 0 {
            return Err(PlatformError::Internal(
                "Windows DPAPI CryptProtectData failed".into(),
            ));
        }

        let protected = unsafe {
            std::slice::from_raw_parts(out_guard.0.pb_data, out_guard.0.cb_data as usize)
        };
        let mut out = Vec::with_capacity(WIN_VAULT_MAGIC.len() + protected.len());
        out.extend_from_slice(WIN_VAULT_MAGIC);
        out.extend_from_slice(protected);
        Ok(out)
    }

    fn unprotect_secret_bytes(&self, ciphertext: &[u8]) -> PlatformResult<Vec<u8>> {
        if ciphertext.len() <= WIN_VAULT_MAGIC.len() {
            return Err(PlatformError::Internal(
                "invalid or corrupted Windows DPAPI vault blob".into(),
            ));
        }
        let magic = &ciphertext[..8];
        let mut entropy_buf = if magic == WIN_VAULT_MAGIC {
            WIN_VAULT_ENTROPY.to_vec()
        } else if magic == LEGACY_WIN_VAULT_MAGIC {
            LEGACY_WIN_VAULT_ENTROPY.to_vec()
        } else {
            return Err(PlatformError::Internal(
                "invalid or corrupted Windows DPAPI vault blob".into(),
            ));
        };
        let mut raw_cipher = ciphertext[8..].to_vec();
        let len_u32 = u32::try_from(raw_cipher.len())
            .map_err(|_| PlatformError::Internal("ciphertext exceeds DPAPI limit".into()))?;

        let in_blob = native_win32::DataBlob {
            cb_data: len_u32,
            pb_data: raw_cipher.as_mut_ptr(),
        };
        let entropy_blob = native_win32::DataBlob {
            cb_data: entropy_buf.len() as u32,
            pb_data: entropy_buf.as_mut_ptr(),
        };
        let mut out_guard = DpapiBlobGuard(native_win32::DataBlob {
            cb_data: 0,
            pb_data: std::ptr::null_mut(),
        });

        let ok = unsafe {
            native_win32::CryptUnprotectData(
                &in_blob,
                std::ptr::null_mut(),
                &entropy_blob,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                native_win32::CRYPTPROTECT_UI_FORBIDDEN,
                &mut out_guard.0,
            )
        };
        if ok == 0 || (out_guard.0.cb_data > 0 && out_guard.0.pb_data.is_null()) {
            return Err(PlatformError::Internal(
                "Windows DPAPI CryptUnprotectData failed".into(),
            ));
        }

        if out_guard.0.cb_data == 0 {
            return Ok(Vec::new());
        }

        let plain = unsafe {
            std::slice::from_raw_parts(out_guard.0.pb_data, out_guard.0.cb_data as usize)
        };
        Ok(plain.to_vec())
    }

    fn harden_secret_file_permissions(&self, _path: &std::path::Path) -> PlatformResult<()> {
        // `%APPDATA%` is protected by Windows user-profile NTFS ACLs and DPAPI binds
        // decryption strictly to the active Windows user account's kernel credentials.
        Ok(())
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
}

#[cfg(all(test, target_os = "windows"))]
mod win_live_tests {
    use super::*;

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
