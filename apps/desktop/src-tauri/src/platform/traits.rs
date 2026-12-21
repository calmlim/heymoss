use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum PlatformError {
    #[error("permission denied for {0}")]
    PermissionDenied(String),
    #[error("invalid normalized coordinate: ({0}, {1})")]
    InvalidCoordinate(f64, f64),
    #[error("input injection blocked by hardware kill switch")]
    KillSwitchEngaged,
    #[error("operation blocked: foreground app is privacy locked ({0})")]
    PrivacyLocked(String),
    #[error("manual user cursor movement detected; agent yielded control")]
    UserTakeoverDetected,
    #[error("platform error: {0}")]
    Internal(String),
}

pub type PlatformResult<T> = Result<T, PlatformError>;

fn default_display_scale_factor() -> f64 {
    1.0
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayBoundsInfo {
    pub display_id: String,
    pub origin_x: f64,
    pub origin_y: f64,
    pub width: f64,
    pub height: f64,
    pub is_main: bool,
    #[serde(default = "default_display_scale_factor")]
    pub scale_factor: f64,
    /// Exact physical pixel rectangle `(x, y, width, height)` when the OS virtual
    /// desktop uses physical coordinates (e.g. Windows Per-Monitor DPI v2).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub physical_bounds: Option<(i32, i32, u32, u32)>,
}

/// Pure multi-monitor geometry helper: picks the display with the largest
/// overlap area with the given window rectangle, falling back to the nearest
/// display center and finally the main display.
pub fn select_display_for_rect(
    displays: &[DisplayBoundsInfo],
    x: f64,
    y: f64,
    w: f64,
    h: f64,
) -> Option<DisplayBoundsInfo> {
    if displays.is_empty() {
        return None;
    }
    let rx1 = x;
    let ry1 = y;
    let rx2 = x + w.max(0.0);
    let ry2 = y + h.max(0.0);

    let mut best_overlap: Option<(&DisplayBoundsInfo, f64)> = None;
    for d in displays {
        let dx1 = d.origin_x;
        let dy1 = d.origin_y;
        let dx2 = d.origin_x + d.width.max(0.0);
        let dy2 = d.origin_y + d.height.max(0.0);
        let ox = (rx2.min(dx2) - rx1.max(dx1)).max(0.0);
        let oy = (ry2.min(dy2) - ry1.max(dy1)).max(0.0);
        let area = ox * oy;
        if area > 0.0 && best_overlap.is_none_or(|(_, best)| area > best) {
            best_overlap = Some((d, area));
        }
    }
    if let Some((d, _)) = best_overlap {
        return Some(d.clone());
    }

    let cx = x + w.max(0.0) / 2.0;
    let cy = y + h.max(0.0) / 2.0;
    let mut nearest: Option<(&DisplayBoundsInfo, f64)> = None;
    for d in displays {
        let dcx = d.origin_x + d.width / 2.0;
        let dcy = d.origin_y + d.height / 2.0;
        let dist_sq = (cx - dcx).powi(2) + (cy - dcy).powi(2);
        if nearest.is_none_or(|(_, best)| dist_sq < best) {
            nearest = Some((d, dist_sq));
        }
    }
    nearest
        .map(|(d, _)| d.clone())
        .or_else(|| displays.iter().find(|d| d.is_main).cloned())
        .or_else(|| displays.first().cloned())
}

/// Computes a natural, wrist-like quadratic-Bezier cursor glide path from `start`
/// to `end` using cubic ease-out pacing (`10..=18` steps ≈ `120..216ms` at 12ms/step).
/// Guarantees the final waypoint is always the exact `end` coordinate.
pub fn compute_smooth_cursor_path(start: (f64, f64), end: (f64, f64)) -> Vec<(f64, f64)> {
    let dx = end.0 - start.0;
    let dy = end.1 - start.1;
    let dist = (dx * dx + dy * dy).sqrt();
    if !dist.is_finite() || dist < 10.0 {
        return vec![end];
    }

    let steps = ((dist / 32.0).round() as usize).clamp(10, 18);
    // Subtle perpendicular arc (<= 28px) so motion feels organic rather than robotic
    let arc_mag = (dist * 0.065).clamp(4.0, 28.0);
    let nx = -dy / dist;
    let ny = dx / dist;
    // Gently bow upward when moving horizontally for a natural wrist curve
    let sign = if ny <= 0.0 { 1.0 } else { -1.0 };
    let ctrl_x = (start.0 + end.0) * 0.5 + nx * arc_mag * sign;
    let ctrl_y = (start.1 + end.1) * 0.5 + ny * arc_mag * sign;

    let mut path = Vec::with_capacity(steps);
    for i in 1..=steps {
        if i == steps {
            path.push(end);
            break;
        }
        let u = (i as f64) / (steps as f64);
        // Cubic ease-out: crisp start, precise deceleration onto the target button
        let t = 1.0 - (1.0 - u).powi(3);
        let one_minus_t = 1.0 - t;
        let px =
            one_minus_t * one_minus_t * start.0 + 2.0 * one_minus_t * t * ctrl_x + t * t * end.0;
        let py =
            one_minus_t * one_minus_t * start.1 + 2.0 * one_minus_t * t * ctrl_y + t * t * end.1;
        path.push((px, py));
    }
    path
}

/// Returns true only when the live OS cursor (`actual`) has deviated sharply
/// off the active glide segment `[prev_waypoint, last_posted]`.
/// Using point-to-segment distance prevents false takeover trips when the OS
/// compositor lags 1 frame behind fast cross-screen cursor glides while still
/// yielding immediately if the user physically moves the mouse away.
pub fn is_cursor_glide_hijacked(
    actual: (f64, f64),
    prev_waypoint: (f64, f64),
    last_posted: (f64, f64),
) -> bool {
    const HIJACK_THRESHOLD_PX: f64 = 65.0;
    let vx = last_posted.0 - prev_waypoint.0;
    let vy = last_posted.1 - prev_waypoint.1;
    let seg_len_sq = vx * vx + vy * vy;
    let dist = if seg_len_sq <= 1e-6 {
        ((actual.0 - last_posted.0).powi(2) + (actual.1 - last_posted.1).powi(2)).sqrt()
    } else {
        let t = (((actual.0 - prev_waypoint.0) * vx + (actual.1 - prev_waypoint.1) * vy)
            / seg_len_sq)
            .clamp(0.0, 1.0);
        let proj_x = prev_waypoint.0 + t * vx;
        let proj_y = prev_waypoint.1 + t * vy;
        ((actual.0 - proj_x).powi(2) + (actual.1 - proj_y).powi(2)).sqrt()
    };
    dist > HIJACK_THRESHOLD_PX
}

/// Splits a requested scroll vector `(delta_x, delta_y)` into smooth, trackpad-like
/// easing increments scaled by `units_per_step` (e.g. pixels on macOS or wheel ticks on Windows).
/// Guarantees the sum of all emitted steps equals `(delta_x * scale, delta_y * scale)`.
pub fn compute_smooth_scroll_steps(delta_x: i32, delta_y: i32, scale: i32) -> Vec<(i32, i32)> {
    let total_x = delta_x.clamp(-40, 40).saturating_mul(scale);
    let total_y = delta_y.clamp(-40, 40).saturating_mul(scale);
    if total_x == 0 && total_y == 0 {
        return Vec::new();
    }
    let mag = delta_x.abs().max(delta_y.abs()).clamp(1, 40);
    let steps: usize = if mag <= 3 {
        3
    } else if mag <= 8 {
        5
    } else {
        8
    };

    // Smooth bell-shaped weights (gentle ramp-in, crisp cruise, gentle settle)
    let mut weights = Vec::with_capacity(steps);
    let mut weight_sum = 0.0f64;
    for i in 0..steps {
        let u = (i as f64 + 0.5) / (steps as f64);
        let w = (std::f64::consts::PI * u).sin().max(0.2);
        weights.push(w);
        weight_sum += w;
    }

    let mut out = Vec::with_capacity(steps);
    let mut acc_x = 0i32;
    let mut acc_y = 0i32;
    for (idx, w) in weights.iter().enumerate() {
        let (sx, sy) = if idx + 1 == steps {
            (total_x - acc_x, total_y - acc_y)
        } else {
            let frac = *w / weight_sum;
            (
                ((total_x as f64) * frac).round() as i32,
                ((total_y as f64) * frac).round() as i32,
            )
        };
        acc_x += sx;
        acc_y += sy;
        if sx != 0 || sy != 0 {
            out.push((sx, sy));
        }
    }
    if out.is_empty() {
        out.push((total_x, total_y));
    }
    out
}

/// Computes eased waypoints and per-step delay (ms) for a smooth mouse drag from `start` to `end`.
/// Guarantees the final waypoint lands on the exact `end` coordinate and keeps step cadence natural
/// so sliders, text selection, and drag-and-drop targets track reliably across OS compositors.
pub fn compute_smooth_drag_path(
    start: (f64, f64),
    end: (f64, f64),
    duration_ms: u64,
) -> (Vec<(f64, f64)>, u64) {
    let clamped_ms = duration_ms.clamp(120, 2000);
    let dist = (end.0 - start.0).hypot(end.1 - start.1);
    let steps = if dist < 8.0 {
        3usize
    } else {
        ((clamped_ms / 16) as usize).clamp(8, 48)
    };
    let step_ms = (clamped_ms / (steps as u64)).clamp(8, 35);
    let mut out = Vec::with_capacity(steps);
    for i in 1..=steps {
        let t = (i as f64) / (steps as f64);
        // Smoothstep ease-in-out
        let ease = t * t * (3.0 - 2.0 * t);
        let x = start.0 + (end.0 - start.0) * ease;
        let y = start.1 + (end.1 - start.1) * ease;
        out.push(if i == steps { end } else { (x, y) });
    }
    (out, step_ms)
}

/// Returns true when `text` is better entered via transient clipboard paste (`Cmd/Ctrl+V`)
/// rather than per-character synthetic Unicode key events — eliminates Chinese/CJK IME drop
/// issues and speeds up multi-sentence input by ~10x while keeping short ASCII keystrokes direct.
pub fn should_prefer_clipboard_paste(text: &str) -> bool {
    if text.is_empty() {
        return false;
    }
    if text.chars().count() > 16 {
        return true;
    }
    !text.is_ascii()
}

/// Validates and normalizes an external web URL for `ApplicationLauncher::open_url`.
/// Strictly permits only `http://` and `https://` to prevent protocol / shell injection.
pub fn validate_http_url(raw: &str) -> PlatformResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err(PlatformError::Internal(
            "URL must be non-empty and at most 2048 characters".into(),
        ));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(PlatformError::Internal(
            "URL must not contain whitespace or control characters".into(),
        ));
    }
    let lower = trimmed.to_lowercase();
    let rest = if let Some(r) = lower.strip_prefix("https://") {
        r
    } else if let Some(r) = lower.strip_prefix("http://") {
        r
    } else {
        return Err(PlatformError::Internal(
            "Only http:// and https:// URLs are permitted".into(),
        ));
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.starts_with('.') {
        return Err(PlatformError::Internal(
            "URL must contain a valid hostname".into(),
        ));
    }
    Ok(trimmed.to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayNormalizedCoord {
    pub display_id: String,
    pub nx: f64,
    pub ny: f64,
}

impl DisplayNormalizedCoord {
    pub fn validate(&self) -> PlatformResult<()> {
        if !(0.0..=1.0).contains(&self.nx) || !(0.0..=1.0).contains(&self.ny) {
            return Err(PlatformError::InvalidCoordinate(self.nx, self.ny));
        }
        Ok(())
    }

    pub fn to_logical_pixels(
        &self,
        origin_x: f64,
        origin_y: f64,
        width: f64,
        height: f64,
    ) -> PlatformResult<(f64, f64)> {
        self.validate()?;
        Ok((origin_x + self.nx * width, origin_y + self.ny * height))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalWindowRef {
    pub app_id: String,
    pub app_name: String,
    pub window_title: String,
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ForegroundAppInfo {
    pub app_id: String,
    pub app_name: String,
    pub window_title: String,
    pub is_heymoss_self: bool,
    #[serde(default)]
    pub pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopWindowInfo {
    pub app_name: String,
    pub app_id: String,
    pub window_title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopContextSnapshot {
    pub platform: &'static str,
    pub captured_at: u64,
    pub privacy_locked: bool,
    pub active_window: Option<DesktopWindowInfo>,
    pub visible_windows: Vec<DesktopWindowInfo>,
    pub permissions: PermissionStatus,
    pub screen_capture_attached: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub screen_capture_note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedScreenFrame {
    pub mime_type: String,
    pub base64_data: String,
    pub width: u32,
    pub height: u32,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub display_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechTranscriptionResult {
    pub text: String,
    pub latency_ms: u64,
    pub engine: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub microphone: bool,
    pub screen_recording: bool,
    pub accessibility: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemPermissionCheck {
    pub id: String,
    pub granted: bool,
    pub requires_os_grant: bool,
    pub can_open_settings: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTreeNode {
    pub id: String,
    pub role: String,
    pub label: String,
    pub bounds: DisplayNormalizedCoord,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiTreeSnapshot {
    pub target_app: String,
    pub nodes: Vec<UiTreeNode>,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub web_text_excerpt: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub display_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledAppInfo {
    pub name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub localized_name: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub bundle_id: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrTextBlock {
    pub text: String,
    pub confidence: f32,
    pub bounds: DisplayNormalizedCoord,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrScreenResult {
    pub blocks: Vec<OcrTextBlock>,
    pub latency_ms: u64,
    pub engine: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub display_id: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum MediaAction {
    PlayPause,
    Next,
    Previous,
    VolumeUp,
    VolumeDown,
    Mute,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MouseButton {
    Left,
    Right,
    Middle,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TypeTextMode {
    #[default]
    Auto,
    Keystroke,
    Paste,
}

impl TypeTextMode {
    pub fn from_opt_str(raw: Option<&str>) -> Self {
        match raw.map(str::trim).unwrap_or("").to_lowercase().as_str() {
            "keystroke" | "keys" | "raw" => Self::Keystroke,
            "paste" | "clipboard" => Self::Paste,
            _ => Self::Auto,
        }
    }
}

pub trait FocusTracker: Send + Sync {
    /// Returns the last active external application window (excluding HeyMoss itself).
    fn get_last_external_target(&self) -> PlatformResult<ExternalWindowRef>;
    fn record_external_target(&self, target: ExternalWindowRef) -> PlatformResult<()>;
    fn restore_focus(&self, target: &ExternalWindowRef) -> PlatformResult<()>;
}

pub trait PrivacyMonitor: Send + Sync {
    fn get_foreground_app(&self) -> PlatformResult<ForegroundAppInfo>;
    fn is_privacy_locked(&self, blacklist: &[String]) -> PlatformResult<bool> {
        let fg = self.get_foreground_app()?;
        let lower_name = fg.app_name.to_lowercase();
        let lower_id = fg.app_id.to_lowercase();
        Ok(blacklist.iter().any(|rule| {
            let r = rule.to_lowercase();
            lower_name.contains(&r) || lower_id.contains(&r)
        }))
    }
}

pub trait PermissionManager: Send + Sync {
    fn check_permissions(&self) -> PermissionStatus;

    fn detailed_permissions(&self) -> Vec<SystemPermissionCheck> {
        let p = self.check_permissions();
        vec![
            SystemPermissionCheck {
                id: "microphone".into(),
                granted: p.microphone,
                requires_os_grant: true,
                can_open_settings: false,
            },
            SystemPermissionCheck {
                id: "screen_recording".into(),
                granted: p.screen_recording,
                requires_os_grant: true,
                can_open_settings: false,
            },
            SystemPermissionCheck {
                id: "accessibility".into(),
                granted: p.accessibility,
                requires_os_grant: true,
                can_open_settings: false,
            },
        ]
    }

    fn open_permission_settings(&self, _permission_id: &str) -> PlatformResult<()> {
        Ok(())
    }
}

pub trait AccessibilityProvider: Send + Sync {
    fn get_window_ui_tree(
        &self,
        target: &ExternalWindowRef,
        max_depth: u8,
    ) -> PlatformResult<UiTreeSnapshot>;
}

pub trait InputController: Send + Sync {
    fn click(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
    ) -> PlatformResult<()>;

    /// Clicks at `coord` while holding optional keyboard modifiers (`cmd`, `ctrl`, `shift`, `alt`).
    fn click_with_modifiers(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
        modifiers: &[String],
    ) -> PlatformResult<()> {
        let _ = modifiers;
        self.click(coord, button, count)
    }

    /// Smoothly moves the pointer to `coord` without clicking (triggers hover menus / tooltips).
    fn hover(&self, coord: &DisplayNormalizedCoord) -> PlatformResult<()> {
        coord.validate()
    }

    /// Smoothly drags with `button` held from `from` to `to` over `duration_ms` (with optional modifiers).
    fn drag(
        &self,
        from: &DisplayNormalizedCoord,
        to: &DisplayNormalizedCoord,
        _button: MouseButton,
        _modifiers: &[String],
        _duration_ms: u64,
    ) -> PlatformResult<()> {
        from.validate()?;
        to.validate()
    }

    fn type_text(&self, text: &str) -> PlatformResult<()>;

    /// Types `text` honoring `mode` (`Auto` prefers transient clipboard paste for CJK / long text).
    fn type_text_with_mode(&self, text: &str, mode: TypeTextMode) -> PlatformResult<()> {
        let _ = mode;
        self.type_text(text)
    }

    fn press_hotkey(&self, modifiers: &[String], key: &str) -> PlatformResult<()>;

    /// Presses a hotkey `repeat` times (clamped 1..=20), checking the kill switch before every press.
    fn press_hotkey_repeat(
        &self,
        modifiers: &[String],
        key: &str,
        repeat: u8,
    ) -> PlatformResult<()> {
        let times = repeat.clamp(1, 20);
        for idx in 0..times {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            self.press_hotkey(modifiers, key)?;
            if idx + 1 < times {
                std::thread::sleep(std::time::Duration::from_millis(36));
            }
        }
        Ok(())
    }

    fn scroll(
        &self,
        coord: Option<&DisplayNormalizedCoord>,
        delta_x: i32,
        delta_y: i32,
    ) -> PlatformResult<()>;
    fn get_cursor_position(&self) -> PlatformResult<(f64, f64)>;

    /// Sends OS-native system media / volume key commands without relying on app UI skins.
    fn media_control(&self, action: MediaAction) -> PlatformResult<()>;

    /// Reads plain text from the active OS clipboard.
    fn read_clipboard(&self) -> PlatformResult<String>;

    /// Writes plain text to the active OS clipboard for fast, accurate long-text pasting.
    fn write_clipboard(&self, text: &str) -> PlatformResult<()>;
}

pub trait ApplicationLauncher: Send + Sync {
    /// Launches a local desktop application safely without invoking a shell interpreter.
    fn launch_app(&self, app_name: &str) -> PlatformResult<()>;

    /// Opens an `http://` or `https://` URL directly in the specified browser app
    /// (or the OS default browser when `app_name` is `None`), immune to multi-monitor
    /// focus shifts and IME composition issues.
    fn open_url(&self, url: &str, app_name: Option<&str>) -> PlatformResult<()>;

    /// Dynamically discovers installed desktop applications (including localized display names)
    /// so the agent never guesses hard-coded app names.
    fn list_installed_apps(&self) -> PlatformResult<Vec<InstalledAppInfo>>;
}

/// Classifies the backdrop luminance beneath a frameless spatial typography region
/// so text automatically adapts (crisp dark ink on uniform light screens, luminous
/// white on uniform dark screens, soft borderless feather scrim on complex/mixed screens).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackdropTone {
    Light,
    Dark,
    Mixed,
}

impl BackdropTone {
    pub fn as_str(&self) -> &'static str {
        match self {
            BackdropTone::Light => "light",
            BackdropTone::Dark => "dark",
            BackdropTone::Mixed => "mixed",
        }
    }
}

/// Maps an Ambient Stage placement preset to its normalized `[0..1]` sampling ROI
/// `(nx_min, ny_min, nx_max, ny_max)` on the active display.
pub fn resolve_stage_roi(position: &str, nx: Option<f64>, ny: Option<f64>) -> (f64, f64, f64, f64) {
    match position {
        "top" => (0.28, 0.06, 0.72, 0.28),
        "bottom" => (0.28, 0.72, 0.72, 0.94),
        "top_left" => (0.04, 0.06, 0.44, 0.34),
        "top_right" => (0.56, 0.06, 0.96, 0.34),
        "bottom_left" => (0.04, 0.66, 0.44, 0.94),
        "bottom_right" => (0.56, 0.66, 0.96, 0.94),
        "custom" => {
            let cx = nx.unwrap_or(0.5).clamp(0.12, 0.88);
            let cy = ny.unwrap_or(0.5).clamp(0.12, 0.88);
            (
                (cx - 0.18).max(0.0),
                (cy - 0.12).max(0.0),
                (cx + 0.18).min(1.0),
                (cy + 0.12).min(1.0),
            )
        }
        _ => (0.25, 0.36, 0.75, 0.64),
    }
}

/// Classifies an RGBA image's ROI into `Light`, `Dark`, or `Mixed` using Rec.709
/// relative luminance mean, standard deviation, and 10th-90th percentile spread.
pub fn classify_rgba_backdrop_tone(
    rgba: &[u8],
    width: u32,
    height: u32,
    roi: (f64, f64, f64, f64),
) -> BackdropTone {
    if width == 0 || height == 0 || rgba.len() < (width as usize) * (height as usize) * 4 {
        return BackdropTone::Mixed;
    }
    let x0 = ((roi.0.clamp(0.0, 1.0) * width as f64).floor() as u32).min(width.saturating_sub(1));
    let y0 = ((roi.1.clamp(0.0, 1.0) * height as f64).floor() as u32).min(height.saturating_sub(1));
    let x1 = ((roi.2.clamp(0.0, 1.0) * width as f64).ceil() as u32)
        .max(x0 + 1)
        .min(width);
    let y1 = ((roi.3.clamp(0.0, 1.0) * height as f64).ceil() as u32)
        .max(y0 + 1)
        .min(height);

    let mut lumas = Vec::with_capacity(((x1 - x0) * (y1 - y0)) as usize);
    let mut sum = 0.0_f64;
    for y in y0..y1 {
        for x in x0..x1 {
            let idx = ((y as usize) * (width as usize) + (x as usize)) * 4;
            let r = rgba[idx] as f64 / 255.0;
            let g = rgba[idx + 1] as f64 / 255.0;
            let b = rgba[idx + 2] as f64 / 255.0;
            let y_luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            lumas.push(y_luma);
            sum += y_luma;
        }
    }

    if lumas.is_empty() {
        return BackdropTone::Mixed;
    }
    let n = lumas.len() as f64;
    let mean = sum / n;
    let var = lumas.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n;
    let stddev = var.sqrt();

    lumas.sort_by(|a, b| a.total_cmp(b));
    let p10 = lumas[(lumas.len() * 10) / 100];
    let p90 = lumas[((lumas.len() * 90) / 100).min(lumas.len() - 1)];

    // High contrast split-pane / busy wallpaper -> use borderless feather scrim
    if stddev > 0.20 || (p90 - p10) > 0.52 {
        return BackdropTone::Mixed;
    }
    if mean >= 0.60 {
        BackdropTone::Light
    } else if mean <= 0.44 {
        BackdropTone::Dark
    } else {
        BackdropTone::Mixed
    }
}

/// Decodes a small PNG thumbnail and classifies its ROI backdrop tone.
pub fn classify_png_backdrop_tone(png_bytes: &[u8], roi: (f64, f64, f64, f64)) -> BackdropTone {
    let Ok(img) = tauri::image::Image::from_bytes(png_bytes) else {
        return BackdropTone::Mixed;
    };
    classify_rgba_backdrop_tone(img.rgba(), img.width(), img.height(), roi)
}

/// Classifies an already-cropped RGB24 patch buffer (`width * height * 3` bytes) into
/// `Light`, `Dark`, or `Mixed` using the same Rec.709 luminance criteria as `classify_rgba_backdrop_tone`.
pub fn classify_rgb_backdrop_tone(rgb: &[u8], width: u32, height: u32) -> BackdropTone {
    let pixel_count = (width as usize).saturating_mul(height as usize);
    if pixel_count == 0 || rgb.len() < pixel_count * 3 {
        return BackdropTone::Mixed;
    }
    let mut lumas = Vec::with_capacity(pixel_count);
    let mut sum = 0.0_f64;
    for chunk in rgb[..pixel_count * 3].chunks_exact(3) {
        let r = chunk[0] as f64 / 255.0;
        let g = chunk[1] as f64 / 255.0;
        let b = chunk[2] as f64 / 255.0;
        let y_luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        lumas.push(y_luma);
        sum += y_luma;
    }
    let n = lumas.len() as f64;
    let mean = sum / n;
    let var = lumas.iter().map(|v| (v - mean).powi(2)).sum::<f64>() / n;
    let stddev = var.sqrt();
    lumas.sort_by(|a, b| a.total_cmp(b));
    let p10 = lumas[(lumas.len() * 10) / 100];
    let p90 = lumas[((lumas.len() * 90) / 100).min(lumas.len() - 1)];

    if stddev > 0.20 || (p90 - p10) > 0.52 {
        return BackdropTone::Mixed;
    }
    if mean >= 0.60 {
        BackdropTone::Light
    } else if mean <= 0.44 {
        BackdropTone::Dark
    } else {
        BackdropTone::Mixed
    }
}

/// Computes the fraction `[0.0, 1.0]` of pixels that meaningfully changed between two
/// equal-sized RGB24 screen patches captured before and after a UI action.
/// A pixel counts as changed when its average per-channel absolute delta is >= 14.
pub fn compute_patch_change_ratio(before_rgb: &[u8], after_rgb: &[u8]) -> f32 {
    if before_rgb.is_empty() || before_rgb.len() != after_rgb.len() || before_rgb.len() % 3 != 0 {
        return 1.0;
    }
    let total_pixels = before_rgb.len() / 3;
    let mut changed = 0usize;
    for (b, a) in before_rgb.chunks_exact(3).zip(after_rgb.chunks_exact(3)) {
        let diff_sum = (b[0] as i32 - a[0] as i32).abs()
            + (b[1] as i32 - a[1] as i32).abs()
            + (b[2] as i32 - a[2] as i32).abs();
        if diff_sum >= 42 {
            changed += 1;
        }
    }
    (changed as f32) / (total_pixels as f32)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WindowLayoutPreset {
    LeftHalf,
    RightHalf,
    TopHalf,
    BottomHalf,
    Maximize,
    Center,
    NextDisplay,
    Custom,
}

impl WindowLayoutPreset {
    pub fn from_str_loose(raw: &str) -> Self {
        match raw.trim().to_lowercase().as_str() {
            "left" | "left_half" | "left-half" | "snap_left" | "左半屏" | "左屏" => {
                Self::LeftHalf
            }
            "right" | "right_half" | "right-half" | "snap_right" | "右半屏" | "右屏" => {
                Self::RightHalf
            }
            "top" | "top_half" | "top-half" | "上半屏" => Self::TopHalf,
            "bottom" | "bottom_half" | "bottom-half" | "下半屏" => Self::BottomHalf,
            "max" | "maximize" | "maximized" | "full" | "fullscreen" | "fill" | "最大化"
            | "全屏" => Self::Maximize,
            "center" | "centered" | "middle" | "居中" => Self::Center,
            "next_display" | "next-display" | "other_display" | "move_display"
            | "move_to_display" | "跨屏" | "下一屏" => Self::NextDisplay,
            "custom" | "rect" | "move" | "resize" => Self::Custom,
            _ => Self::Maximize,
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::LeftHalf => "left_half",
            Self::RightHalf => "right_half",
            Self::TopHalf => "top_half",
            Self::BottomHalf => "bottom_half",
            Self::Maximize => "maximize",
            Self::Center => "center",
            Self::NextDisplay => "next_display",
            Self::Custom => "custom",
        }
    }
}

#[derive(Debug, Clone)]
pub struct WindowManageSpec {
    pub preset: WindowLayoutPreset,
    pub display_id: Option<String>,
    /// Optional normalized `(nx, ny, width, height)` in `[0, 1]` when `preset == Custom`.
    pub rect: Option<(f64, f64, f64, f64)>,
}

/// Computes exact `(x, y, width, height)` target window geometry inside `bounds`,
/// reserving OS menu-bar (`top_inset`) and dock/taskbar (`bottom_inset`) safe margins.
pub fn compute_window_target_rect(
    bounds: &DisplayBoundsInfo,
    spec: &WindowManageSpec,
    top_inset: f64,
    bottom_inset: f64,
) -> (f64, f64, f64, f64) {
    let usable_x = bounds.origin_x;
    let usable_y = bounds.origin_y + top_inset.max(0.0);
    let usable_w = bounds.width.max(320.0);
    let usable_h = (bounds.height - top_inset.max(0.0) - bottom_inset.max(0.0)).max(240.0);

    match spec.preset {
        WindowLayoutPreset::LeftHalf => (usable_x, usable_y, (usable_w * 0.5).floor(), usable_h),
        WindowLayoutPreset::RightHalf => {
            let half = (usable_w * 0.5).floor();
            (usable_x + half, usable_y, usable_w - half, usable_h)
        }
        WindowLayoutPreset::TopHalf => (usable_x, usable_y, usable_w, (usable_h * 0.5).floor()),
        WindowLayoutPreset::BottomHalf => {
            let half = (usable_h * 0.5).floor();
            (usable_x, usable_y + half, usable_w, usable_h - half)
        }
        WindowLayoutPreset::Maximize => (usable_x, usable_y, usable_w, usable_h),
        WindowLayoutPreset::Center | WindowLayoutPreset::NextDisplay => {
            let w = (usable_w * 0.72).round().max(320.0);
            let h = (usable_h * 0.78).round().max(240.0);
            let x = usable_x + ((usable_w - w) * 0.5).round();
            let y = usable_y + ((usable_h - h) * 0.5).round();
            (x, y, w, h)
        }
        WindowLayoutPreset::Custom => {
            let (nx, ny, nw, nh) = spec.rect.unwrap_or((0.1, 0.1, 0.8, 0.8));
            let cnx = nx.clamp(0.0, 0.92);
            let cny = ny.clamp(0.0, 0.92);
            let cnw = nw.clamp(0.08, 1.0 - cnx);
            let cnh = nh.clamp(0.08, 1.0 - cny);
            (
                usable_x + (cnx * usable_w).round(),
                usable_y + (cny * usable_h).round(),
                (cnw * usable_w).round().max(240.0),
                (cnh * usable_h).round().max(180.0),
            )
        }
    }
}

pub trait ScreenPerceptionProvider: Send + Sync {
    /// Returns visible top-level external windows ordered front-to-back (Z-order),
    /// strictly excluding HeyMoss's own windows.
    fn list_visible_windows(&self, max_count: usize) -> PlatformResult<Vec<DesktopWindowInfo>>;

    /// Lists all active display bounds in the OS virtual desktop coordinate space.
    fn list_displays(&self) -> Vec<DisplayBoundsInfo> {
        Vec::new()
    }

    /// Resolves the logical bounds of a display identifier (`"main"` or `"display:<id>"`).
    fn get_display_bounds(&self, display_id: &str) -> Option<DisplayBoundsInfo> {
        let displays = self.list_displays();
        if display_id.trim().is_empty() || display_id == "main" {
            return displays
                .iter()
                .find(|d| d.is_main)
                .cloned()
                .or_else(|| displays.into_iter().next());
        }
        displays
            .iter()
            .find(|d| d.display_id == display_id)
            .cloned()
            .or_else(|| displays.iter().find(|d| d.is_main).cloned())
    }

    /// Resolves which display currently hosts the given target window (or the active external window).
    fn resolve_display_for_target(&self, _target: Option<&ExternalWindowRef>) -> String {
        "main".into()
    }

    /// Resolves a normalized point inside the target window's scrollable content area
    /// (centered horizontally, slightly below title/address bars vertically) so scroll
    /// wheel events always land inside the intended webpage or document.
    fn resolve_target_window_center(
        &self,
        _target: Option<&ExternalWindowRef>,
    ) -> Option<DisplayNormalizedCoord> {
        None
    }

    /// Captures a scaled JPEG snapshot of the active display on demand.
    /// Must fail cleanly with `PlatformError::PermissionDenied` when OS screen capture
    /// permission is not granted.
    fn capture_active_screen(&self, max_dimension_px: u32) -> PlatformResult<CapturedScreenFrame>;

    /// Captures a scaled JPEG snapshot of the specified display (or the active external window's display).
    fn capture_display_screen(
        &self,
        max_dimension_px: u32,
        _display_id: Option<&str>,
    ) -> PlatformResult<CapturedScreenFrame> {
        self.capture_active_screen(max_dimension_px)
    }

    /// Captures a zoomed JPEG snapshot of a normalized rectangular `region` on `display_id`.
    /// Default implementation captures the display at higher resolution and crops via `image_annotator`,
    /// while platforms like macOS can override with native full-Retina sub-rect capture.
    fn capture_display_region(
        &self,
        max_dimension_px: u32,
        display_id: Option<&str>,
        region: crate::platform::image_annotator::NormalizedRegion,
    ) -> PlatformResult<CapturedScreenFrame> {
        use base64::Engine as _;
        let full = self.capture_display_screen(1600, display_id)?;
        let raw_bytes = base64::engine::general_purpose::STANDARD
            .decode(&full.base64_data)
            .map_err(|e| PlatformError::Internal(format!("invalid screenshot base64: {e}")))?;
        let (cropped, w, h) = crate::platform::image_annotator::crop_and_scale_jpeg(
            &raw_bytes,
            region,
            max_dimension_px,
        )?;
        Ok(CapturedScreenFrame {
            mime_type: "image/jpeg".into(),
            base64_data: base64::engine::general_purpose::STANDARD.encode(cropped),
            width: w,
            height: h,
            display_id: full.display_id,
        })
    }

    /// Non-blocking optional startup warmup for OS screen capture sessions (e.g. macOS ScreenCaptureKit).
    fn warmup_screen_capture(&self) {}

    /// Repositions, resizes, snaps, or moves the target external window across displays.
    fn manage_window_layout(
        &self,
        _target: Option<&ExternalWindowRef>,
        _spec: &WindowManageSpec,
    ) -> PlatformResult<String> {
        Err(PlatformError::Internal(
            "window_manage is not supported on this platform".into(),
        ))
    }

    /// Captures a lightweight downsampled RGB24 patch centered around `coord`
    /// (covering `+/- radius_px` logical pixels) for post-action visual diff verification.
    /// Platforms without fast in-memory capture return `Ok(None)`.
    fn capture_local_patch(
        &self,
        _coord: &DisplayNormalizedCoord,
        _radius_px: u32,
    ) -> PlatformResult<Option<Vec<u8>>> {
        Ok(None)
    }

    /// Runs zero-Python OS-native OCR (macOS Vision.framework / Windows.Media.Ocr) over the
    /// active display, returning recognized text blocks with normalized (nx, ny) center coords
    /// so even text-only LLMs can accurately perceive and click any on-screen UI control.
    fn ocr_active_screen(&self, language: &str) -> PlatformResult<OcrScreenResult>;

    /// Runs zero-Python OS-native OCR over the specified display (or the active external window's display).
    fn ocr_display_screen(
        &self,
        language: &str,
        _display_id: Option<&str>,
    ) -> PlatformResult<OcrScreenResult> {
        self.ocr_active_screen(language)
    }

    /// Samples a tiny one-shot thumbnail of the active display to classify the
    /// normalized ROI's backdrop luminance (`Light` / `Dark` / `Mixed`).
    /// Never triggers OS permission prompts and falls back cleanly to `Mixed`.
    fn sample_region_backdrop_tone(&self, _roi: (f64, f64, f64, f64)) -> BackdropTone {
        BackdropTone::Mixed
    }
}

/// Live streaming OS-native speech recognition session (e.g., macOS
/// `SFSpeechAudioBufferRecognitionRequest`). Audio chunks are pushed as
/// 16kHz mono float32 PCM while the user speaks.
pub trait LiveSpeechStream: Send {
    fn push_pcm_16k(&mut self, samples: &[f32]);
    fn finish(self: Box<Self>) -> PlatformResult<Option<String>>;
    fn cancel(self: Box<Self>);
}

/// Callback invoked by OS-native audio input streams with mono float32 PCM and sample rate in Hz.
pub type AudioSampleCallback = Box<dyn Fn(&[f32], u32) + Send + Sync>;

/// Handle to an OS-native microphone capture stream (e.g. macOS `VoiceProcessingIO`
/// acoustic echo cancellation unit). Dropping this handle stops and releases the
/// underlying OS audio stream synchronously and cleanly.
pub trait NativeAudioInputStream: Send {}

pub trait AudioCaptureProvider: Send + Sync {
    /// Opens an OS-native echo-cancelled mono float32 input stream that invokes
    /// `on_samples(mono_f32, sample_rate_hz)` on the audio callback thread.
    /// Returns `Ok(None)` when the platform delegates capture to generic `cpal`.
    fn open_echo_cancelled_input_stream(
        &self,
        _on_samples: AudioSampleCallback,
    ) -> PlatformResult<Option<Box<dyn NativeAudioInputStream>>> {
        Ok(None)
    }

    /// Lightweight, zero-permission check of whether another application on the OS
    /// is actively playing audio through the default output device (music/video/meetings).
    fn is_system_audio_playing(&self) -> bool {
        false
    }
}

pub trait SpeechRecognizerProvider: Send + Sync {
    /// Transcribes a 16kHz mono PCM16 WAV buffer using the OS-native zero-config
    /// speech recognizer (macOS Speech.framework / Windows System.Speech), with zero
    /// Python runtime dependencies and no external API keys required.
    fn transcribe_wav_native(
        &self,
        wav_bytes: &[u8],
        language: &str,
    ) -> PlatformResult<SpeechTranscriptionResult>;

    /// Optionally starts an OS-native live streaming speech recognizer that invokes
    /// `on_partial(text, is_final)` in real time while the user speaks.
    /// Returns `Ok(None)` on platforms without native live streaming (graceful fallback).
    fn start_live_speech_stream(
        &self,
        _language: &str,
        _on_partial: Box<dyn Fn(String, bool) + Send + Sync>,
    ) -> PlatformResult<Option<Box<dyn LiveSpeechStream>>> {
        Ok(None)
    }
}

pub trait SecretProtectionProvider: Send + Sync {
    /// Encrypts secret bytes for at-rest storage in `credentials.vault` without
    /// triggering intrusive OS password dialogs.
    /// - Windows: native DPAPI (`CryptProtectData`, `CRYPTPROTECT_UI_FORBIDDEN`).
    /// - macOS: device-bound AES-256-GCM authenticated encryption + `0600` seed.
    fn protect_secret_bytes(&self, plaintext: &[u8]) -> PlatformResult<Vec<u8>>;

    /// Decrypts secret bytes previously protected by `protect_secret_bytes`.
    fn unprotect_secret_bytes(&self, ciphertext: &[u8]) -> PlatformResult<Vec<u8>>;

    /// Applies owner-only permissions (e.g. Unix `0600`) to local vault files.
    fn harden_secret_file_permissions(&self, path: &std::path::Path) -> PlatformResult<()>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TrayIconStyle {
    /// Monochrome alpha-mask template icon (adapts automatically to light/dark OS menu bar).
    MonochromeTemplate,
    /// Full-color crisp icon (standard system tray panels).
    FullColor,
}

pub trait DesktopPlatform:
    FocusTracker
    + PrivacyMonitor
    + PermissionManager
    + AccessibilityProvider
    + InputController
    + ApplicationLauncher
    + ScreenPerceptionProvider
    + AudioCaptureProvider
    + SpeechRecognizerProvider
    + SecretProtectionProvider
    + Send
    + Sync
{
    fn platform_name(&self) -> &'static str;

    fn preferred_tray_icon_style(&self) -> TrayIconStyle {
        TrayIconStyle::FullColor
    }

    /// Returns the active OS user locale normalized to a BCP-47 tag (e.g. `en-US`, `zh-CN`, `ja-JP`).
    fn system_locale(&self) -> String {
        for key in ["LC_ALL", "LC_MESSAGES", "LANG"] {
            if let Ok(val) = std::env::var(key) {
                let cleaned = val
                    .split('.')
                    .next()
                    .unwrap_or("")
                    .split('@')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .replace('_', "-");
                if !cleaned.is_empty()
                    && !cleaned.eq_ignore_ascii_case("c")
                    && !cleaned.eq_ignore_ascii_case("posix")
                {
                    return cleaned;
                }
            }
        }
        "en-US".into()
    }

    /// Returns the host OS's current local calendar date as `(year, month, day)`
    /// (`month` in `1..=12`, `day` in `1..=31`). Defaults to UTC civil date fallback.
    fn local_calendar_date(&self) -> (i32, u8, u8) {
        let secs = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        crate::usage_store::civil_from_unix_secs(secs)
    }
}
