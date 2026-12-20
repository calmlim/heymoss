use super::*;

#[cfg(target_os = "macos")]
pub(super) fn is_heymoss_process(app_name: &str, app_id: &str, pid: u32) -> bool {
    if pid != 0 && pid == std::process::id() {
        return true;
    }
    let lower_name = app_name.to_lowercase();
    let lower_id = app_id.to_lowercase();
    lower_id == "ai.heymoss.desktop"
        || lower_name == "heymoss"
        || lower_name == "heymoss-desktop"
        || lower_name == "heymoss_desktop"
}

#[cfg(target_os = "macos")]
pub(super) fn is_system_chrome_owner(owner_name: &str) -> bool {
    matches!(
        owner_name,
        "Window Server"
            | "Dock"
            | "Control Center"
            | "Notification Center"
            | "SystemUIServer"
            | "Spotlight"
            | "Wallpaper"
    )
}

#[cfg(target_os = "macos")]
pub(super) fn query_visible_cg_windows(max_count: usize) -> Vec<DesktopWindowInfo> {
    use native_cg::*;

    let mut result = Vec::new();
    let Some(list) = OwnedCf::from_raw(unsafe {
        CGWindowListCopyWindowInfo(
            K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
            0,
        )
    }) else {
        return result;
    };

    let (Some(k_layer), Some(k_owner), Some(k_pid), Some(k_name), Some(k_alpha), Some(k_bounds)) = (
        cf_str("kCGWindowLayer"),
        cf_str("kCGWindowOwnerName"),
        cf_str("kCGWindowOwnerPID"),
        cf_str("kCGWindowName"),
        cf_str("kCGWindowAlpha"),
        cf_str("kCGWindowBounds"),
    ) else {
        return result;
    };
    let (Some(k_width), Some(k_height)) = (cf_str("Width"), cf_str("Height")) else {
        return result;
    };

    let count = unsafe { CFArrayGetCount(list.as_ptr()) };
    for idx in 0..count {
        if result.len() >= max_count {
            break;
        }
        let dict = unsafe { CFArrayGetValueAtIndex(list.as_ptr(), idx) };
        if dict.is_null() {
            continue;
        }

        // Only normal application windows (layer 0) that are visible on screen
        if dict_get_i64(dict, &k_layer).unwrap_or(-1) != 0 {
            continue;
        }
        if dict_get_f64(dict, &k_alpha).unwrap_or(1.0) <= 0.01 {
            continue;
        }

        let bounds_dict = unsafe { CFDictionaryGetValue(dict, k_bounds.as_ptr()) };
        if !bounds_dict.is_null() {
            let w = dict_get_f64(bounds_dict, &k_width).unwrap_or(0.0);
            let h = dict_get_f64(bounds_dict, &k_height).unwrap_or(0.0);
            if w < 80.0 || h < 50.0 {
                continue;
            }
        }

        let owner = dict_get_string(dict, &k_owner)
            .unwrap_or_default()
            .trim()
            .to_string();
        if owner.is_empty() || is_system_chrome_owner(&owner) {
            continue;
        }

        let pid = dict_get_i64(dict, &k_pid)
            .and_then(|v| u32::try_from(v).ok())
            .unwrap_or(0);
        if is_heymoss_process(&owner, "", pid) {
            continue;
        }

        let title = dict_get_string(dict, &k_name)
            .unwrap_or_default()
            .trim()
            .to_string();

        // Deduplicate identical (owner, title) entries caused by helper child layers
        let already_seen = result.iter().any(|w: &DesktopWindowInfo| {
            w.app_name == owner && w.window_title == title && w.pid == Some(pid)
        });
        if already_seen {
            continue;
        }

        result.push(DesktopWindowInfo {
            app_name: owner,
            app_id: String::new(),
            window_title: title,
            pid: if pid > 0 { Some(pid) } else { None },
        });
    }

    result
}

#[cfg(target_os = "macos")]
pub(super) fn read_image_dimensions_from_bytes(bytes: &[u8]) -> (u32, u32) {
    image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()
        .and_then(|r| r.into_dimensions().ok())
        .filter(|&(w, h)| w > 0 && h > 0)
        .unwrap_or((1280, 720))
}

#[cfg(target_os = "macos")]
pub(super) fn sanitize_app_arg(raw: &str) -> PlatformResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 80 || trimmed.contains([';', '&', '|', '`', '$', '\n'])
    {
        return Err(PlatformError::Internal(
            "invalid application identifier".into(),
        ));
    }
    Ok(trimmed.to_string())
}

#[cfg(target_os = "macos")]
pub(super) mod native_vision {
    use super::{
        c_char, CStr, CString, DisplayNormalizedCoord, InstalledAppInfo, OcrTextBlock, Path,
        PlatformError, PlatformResult,
    };

    extern "C" {
        fn heymoss_macos_ocr_image_file(
            image_path: *const c_char,
            locale_id: *const c_char,
            out_json: *mut *mut c_char,
            out_error: *mut *mut c_char,
        ) -> i32;
        fn heymoss_macos_list_installed_apps(out_json: *mut *mut c_char) -> i32;
        fn heymoss_macos_post_media_key(nx_key_type: i32) -> i32;
        fn heymoss_macos_vision_free_cstr(ptr: *mut c_char);
    }

    struct OwnedVisionStr(*mut c_char);

    impl OwnedVisionStr {
        fn into_string(self) -> String {
            if self.0.is_null() {
                return String::new();
            }
            unsafe { CStr::from_ptr(self.0).to_string_lossy().into_owned() }
        }
    }

    impl Drop for OwnedVisionStr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { heymoss_macos_vision_free_cstr(self.0) };
            }
        }
    }

    #[derive(serde::Deserialize)]
    struct RawOcrItem {
        text: String,
        confidence: f32,
        nx: f64,
        ny: f64,
    }

    pub fn ocr_image_file(
        image_path: &Path,
        locale: &str,
        display_id: &str,
    ) -> PlatformResult<Vec<OcrTextBlock>> {
        let path_str = image_path
            .to_str()
            .ok_or_else(|| PlatformError::Internal("invalid OCR image path".into()))?;
        let c_path = CString::new(path_str)
            .map_err(|_| PlatformError::Internal("OCR image path contains NUL".into()))?;
        let c_locale = CString::new(if locale.trim().is_empty() {
            "zh-Hans"
        } else {
            locale.trim()
        })
        .map_err(|_| PlatformError::Internal("OCR locale contains NUL".into()))?;

        let mut raw_json: *mut c_char = std::ptr::null_mut();
        let mut raw_err: *mut c_char = std::ptr::null_mut();
        let code = unsafe {
            heymoss_macos_ocr_image_file(
                c_path.as_ptr(),
                c_locale.as_ptr(),
                &mut raw_json,
                &mut raw_err,
            )
        };
        let owned_json = OwnedVisionStr(raw_json);
        let owned_err = OwnedVisionStr(raw_err);

        if code != 0 {
            let msg = owned_err.into_string();
            return Err(PlatformError::Internal(if msg.is_empty() {
                "macOS Vision OCR failed".into()
            } else {
                msg
            }));
        }

        let json_str = owned_json.into_string();
        let items: Vec<RawOcrItem> = serde_json::from_str(&json_str)
            .map_err(|e| PlatformError::Internal(format!("invalid Vision OCR JSON: {e}")))?;

        let target_display = if display_id.trim().is_empty() {
            "main".to_string()
        } else {
            display_id.to_string()
        };

        Ok(items
            .into_iter()
            .map(|it| OcrTextBlock {
                text: it.text,
                confidence: it.confidence,
                bounds: DisplayNormalizedCoord {
                    display_id: target_display.clone(),
                    nx: it.nx.clamp(0.0, 1.0),
                    ny: it.ny.clamp(0.0, 1.0),
                },
            })
            .collect())
    }

    pub fn list_installed_apps() -> Vec<InstalledAppInfo> {
        let mut raw_json: *mut c_char = std::ptr::null_mut();
        let code = unsafe { heymoss_macos_list_installed_apps(&mut raw_json) };
        let owned = OwnedVisionStr(raw_json);
        if code != 0 {
            return Vec::new();
        }
        serde_json::from_str::<Vec<InstalledAppInfo>>(&owned.into_string()).unwrap_or_default()
    }

    pub fn post_media_key(nx_key_type: i32) -> PlatformResult<()> {
        let code = unsafe { heymoss_macos_post_media_key(nx_key_type) };
        if code == 0 {
            Ok(())
        } else {
            Err(PlatformError::Internal(format!(
                "failed posting macOS media key ({nx_key_type})"
            )))
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) mod native_screen_capture {
    use super::{c_char, CStr, PlatformError, PlatformResult};

    extern "C" {
        fn heymoss_macos_capture_display_jpeg(
            cg_display_id: u32,
            src_nx: f64,
            src_ny: f64,
            src_nw: f64,
            src_nh: f64,
            max_dimension_px: u32,
            jpeg_quality: f32,
            out_bytes: *mut *mut u8,
            out_len: *mut usize,
            out_width: *mut u32,
            out_height: *mut u32,
            out_error: *mut *mut c_char,
        ) -> i32;
        fn heymoss_macos_capture_patch_rgb(
            cg_display_id: u32,
            src_nx: f64,
            src_ny: f64,
            src_nw: f64,
            src_nh: f64,
            out_w: u32,
            out_h: u32,
            out_rgb: *mut *mut u8,
            out_len: *mut usize,
            out_error: *mut *mut c_char,
        ) -> i32;
        fn heymoss_macos_capture_free_bytes(ptr: *mut u8);
        fn heymoss_macos_capture_free_cstr(ptr: *mut c_char);
        fn heymoss_macos_capture_warmup();
    }

    pub fn warmup() {
        unsafe { heymoss_macos_capture_warmup() };
    }

    struct OwnedCapBytes(*mut u8, usize);

    impl OwnedCapBytes {
        fn to_vec(&self) -> Vec<u8> {
            if self.0.is_null() || self.1 == 0 {
                return Vec::new();
            }
            unsafe { std::slice::from_raw_parts(self.0, self.1).to_vec() }
        }
    }

    impl Drop for OwnedCapBytes {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { heymoss_macos_capture_free_bytes(self.0) };
            }
        }
    }

    struct OwnedCapStr(*mut c_char);

    impl OwnedCapStr {
        fn into_string(self) -> String {
            if self.0.is_null() {
                return String::new();
            }
            unsafe { CStr::from_ptr(self.0).to_string_lossy().into_owned() }
        }
    }

    impl Drop for OwnedCapStr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { heymoss_macos_capture_free_cstr(self.0) };
            }
        }
    }

    pub fn capture_display_jpeg(
        cg_display_id: u32,
        src_nx: f64,
        src_ny: f64,
        src_nw: f64,
        src_nh: f64,
        max_dimension_px: u32,
        jpeg_quality: f32,
    ) -> PlatformResult<(Vec<u8>, u32, u32)> {
        let mut raw_bytes: *mut u8 = std::ptr::null_mut();
        let mut raw_len: usize = 0;
        let mut out_w: u32 = 0;
        let mut out_h: u32 = 0;
        let mut raw_err: *mut c_char = std::ptr::null_mut();

        let code = unsafe {
            heymoss_macos_capture_display_jpeg(
                cg_display_id,
                src_nx,
                src_ny,
                src_nw,
                src_nh,
                max_dimension_px,
                jpeg_quality,
                &mut raw_bytes,
                &mut raw_len,
                &mut out_w,
                &mut out_h,
                &mut raw_err,
            )
        };
        let owned_bytes = OwnedCapBytes(raw_bytes, raw_len);
        let owned_err = OwnedCapStr(raw_err);

        if code != 0 || raw_len == 0 {
            let msg = owned_err.into_string();
            return Err(PlatformError::Internal(if msg.is_empty() {
                format!("ScreenCaptureKit JPEG capture failed (code={code})")
            } else {
                msg
            }));
        }
        Ok((owned_bytes.to_vec(), out_w, out_h))
    }

    pub fn capture_patch_rgb(
        cg_display_id: u32,
        src_nx: f64,
        src_ny: f64,
        src_nw: f64,
        src_nh: f64,
        out_w: u32,
        out_h: u32,
    ) -> PlatformResult<Vec<u8>> {
        let mut raw_rgb: *mut u8 = std::ptr::null_mut();
        let mut raw_len: usize = 0;
        let mut raw_err: *mut c_char = std::ptr::null_mut();

        let code = unsafe {
            heymoss_macos_capture_patch_rgb(
                cg_display_id,
                src_nx,
                src_ny,
                src_nw,
                src_nh,
                out_w,
                out_h,
                &mut raw_rgb,
                &mut raw_len,
                &mut raw_err,
            )
        };
        let owned_rgb = OwnedCapBytes(raw_rgb, raw_len);
        let owned_err = OwnedCapStr(raw_err);

        if code != 0 || raw_len == 0 {
            let msg = owned_err.into_string();
            return Err(PlatformError::Internal(if msg.is_empty() {
                format!("ScreenCaptureKit patch capture failed (code={code})")
            } else {
                msg
            }));
        }
        Ok(owned_rgb.to_vec())
    }
}

#[cfg(target_os = "macos")]
pub(super) fn canonicalize_macos_app_name(raw: &str) -> String {
    let trimmed = raw.trim();
    match trimmed.to_lowercase().as_str() {
        "备忘录" | "notes" | "apple notes" => "Notes".into(),
        "计算器" | "calculator" => "Calculator".into(),
        "日历" | "calendar" => "Calendar".into(),
        "提醒" | "提醒事项" | "reminders" => "Reminders".into(),
        "邮件" | "mail" => "Mail".into(),
        "访达" | "finder" => "Finder".into(),
        "终端" | "terminal" => "Terminal".into(),
        "微信" | "wechat" => "WeChat".into(),
        "网易云音乐" | "网易云" | "netease music" | "netease cloud music" | "neteasemusic" => {
            "NeteaseMusic".into()
        }
        "qq音乐" | "qq music" | "qqmusic" => "QQMusic".into(),
        "微信读书" => "微信读书".into(),
        "反重力" | "antigravity" => "Antigravity".into(),
        "浏览器" | "谷歌浏览器" | "google chrome" | "chrome" | "chrome浏览器" => {
            "Google Chrome".into()
        }
        "safari" | "safari浏览器" => "Safari".into(),
        "系统设置" | "设置" | "system settings" | "system preferences" => {
            "System Settings".into()
        }
        "音乐" | "music" => "Music".into(),
        "飞书" | "lark" => "Lark".into(),
        "钉钉" | "dingtalk" => "DingTalk".into(),
        "企业微信" | "wecom" => "WeCom".into(),
        "vs code" | "vscode" => "Visual Studio Code".into(),
        _ => trimmed.to_string(),
    }
}

#[cfg(target_os = "macos")]
fn resolve_installed_macos_app(query: &str) -> Option<InstalledAppInfo> {
    let q_raw = query.trim();
    if q_raw.is_empty() {
        return None;
    }
    let q_canon = canonicalize_macos_app_name(q_raw);
    let q1 = q_raw.to_lowercase();
    let q2 = q_canon.to_lowercase();
    let apps = native_vision::list_installed_apps();

    // Pass 1: exact match on canonical name, localized display name, or bundleId
    if let Some(hit) = apps.iter().find(|a| {
        let n = a.name.to_lowercase();
        let l = a.localized_name.to_lowercase();
        let b = a.bundle_id.to_lowercase();
        n == q1 || l == q1 || b == q1 || n == q2 || l == q2 || b == q2
    }) {
        return Some(hit.clone());
    }

    // Pass 2: substring fuzzy match (handles e.g. "网易云" -> "网易云音乐", "Chrome" -> "Google Chrome")
    apps.into_iter().find(|a| {
        let n = a.name.to_lowercase();
        let l = a.localized_name.to_lowercase();
        n.contains(&q1)
            || l.contains(&q1)
            || n.contains(&q2)
            || l.contains(&q2)
            || (q1.chars().count() >= 2 && (q1.contains(&n) || (!l.is_empty() && q1.contains(&l))))
    })
}

#[cfg(target_os = "macos")]
impl ApplicationLauncher for MacOsPlatform {
    fn launch_app(&self, app_name: &str) -> PlatformResult<()> {
        if let Some(matched) = resolve_installed_macos_app(app_name) {
            let status = Command::new("/usr/bin/open")
                .arg(&matched.path)
                .status()
                .map_err(|e| PlatformError::Internal(e.to_string()))?;
            if status.success() {
                return Ok(());
            }
        }

        let canonical = canonicalize_macos_app_name(app_name);
        let trimmed = sanitize_app_arg(&canonical)?;
        let status = Command::new("/usr/bin/open")
            .arg("-a")
            .arg(&trimmed)
            .status()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal(format!(
                "failed to launch macOS application: {trimmed}"
            )))
        }
    }

    fn open_url(&self, url: &str, app_name: Option<&str>) -> PlatformResult<()> {
        let safe_url = validate_http_url(url)?;
        if let Some(raw_app) = app_name.map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(matched) = resolve_installed_macos_app(raw_app) {
                let status = Command::new("/usr/bin/open")
                    .arg("-a")
                    .arg(&matched.path)
                    .arg(&safe_url)
                    .status()
                    .map_err(|e| PlatformError::Internal(e.to_string()))?;
                if status.success() {
                    return Ok(());
                }
            }
            let canonical = canonicalize_macos_app_name(raw_app);
            let trimmed = sanitize_app_arg(&canonical)?;
            let status = Command::new("/usr/bin/open")
                .arg("-a")
                .arg(&trimmed)
                .arg(&safe_url)
                .status()
                .map_err(|e| PlatformError::Internal(e.to_string()))?;
            if status.success() {
                return Ok(());
            }
            return Err(PlatformError::Internal(format!(
                "failed to open URL in macOS application '{trimmed}'"
            )));
        }

        let status = Command::new("/usr/bin/open")
            .arg(&safe_url)
            .status()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal(
                "failed to open URL in default macOS browser".into(),
            ))
        }
    }

    fn list_installed_apps(&self) -> PlatformResult<Vec<InstalledAppInfo>> {
        Ok(native_vision::list_installed_apps())
    }
}

#[cfg(target_os = "macos")]
impl MacOsPlatform {
    fn resolve_target_display_info(
        &self,
        target: Option<&ExternalWindowRef>,
    ) -> (u32, usize, DisplayBoundsInfo) {
        let all = native_cg::list_active_displays();
        let infos: Vec<DisplayBoundsInfo> = all.iter().map(|(_, _, info)| info.clone()).collect();

        // 1. Explicit target window
        if let Some(t) = target {
            if let Some(rect) = native_cg::find_window_bounds_cg(t.pid, &t.app_name) {
                if let Some(hit) = select_display_for_rect(
                    &infos,
                    rect.origin.x,
                    rect.origin.y,
                    rect.size.width,
                    rect.size.height,
                ) {
                    return native_cg::resolve_display_by_id(&hit.display_id);
                }
            }
        }

        // 2. Current foreground external app (when user is not focused on HeyMoss)
        if let Ok(fg) = self.get_foreground_app() {
            if !fg.is_heymoss_self && !fg.app_name.is_empty() {
                if let Some(rect) = native_cg::find_window_bounds_cg(fg.pid, &fg.app_name) {
                    if let Some(hit) = select_display_for_rect(
                        &infos,
                        rect.origin.x,
                        rect.origin.y,
                        rect.size.width,
                        rect.size.height,
                    ) {
                        return native_cg::resolve_display_by_id(&hit.display_id);
                    }
                }
            }
        }

        // 3. Last recorded external target (e.g. Chrome on a secondary monitor)
        if let Ok(last) = self.get_last_external_target() {
            if let Some(rect) = native_cg::find_window_bounds_cg(last.pid, &last.app_name) {
                if let Some(hit) = select_display_for_rect(
                    &infos,
                    rect.origin.x,
                    rect.origin.y,
                    rect.size.width,
                    rect.size.height,
                ) {
                    return native_cg::resolve_display_by_id(&hit.display_id);
                }
            }
        }

        // 4. Cursor location display fallback
        if let Ok((cx, cy)) = self.get_cursor_position() {
            if let Some(hit) = select_display_for_rect(&infos, cx, cy, 1.0, 1.0) {
                return native_cg::resolve_display_by_id(&hit.display_id);
            }
        }

        native_cg::resolve_display_by_id("main")
    }

    fn capture_display_to_file(
        &self,
        requested_display_id: Option<&str>,
        format: &str,
        out_path: &Path,
    ) -> PlatformResult<DisplayBoundsInfo> {
        let (_cg_id, disp_index, disp_info) = match requested_display_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            Some(did) => native_cg::resolve_display_by_id(did),
            None => self.resolve_target_display_info(None),
        };

        // Primary capture strategy: exact virtual-desktop rect (`-R{x},{y},{w},{h}` glued
        // without space so negative origins on left-hand secondary monitors are never parsed
        // as CLI flags). Works uniformly on both primary and any secondary monitor.
        let rect_flag = format!(
            "-R{},{},{},{}",
            disp_info.origin_x.round() as i64,
            disp_info.origin_y.round() as i64,
            disp_info.width.round().max(1.0) as i64,
            disp_info.height.round().max(1.0) as i64,
        );
        let rect_ok = Command::new("/usr/sbin/screencapture")
            .args(["-x", &rect_flag, "-t", format])
            .arg(out_path)
            .status()
            .map(|s| s.success() && out_path.exists())
            .unwrap_or(false);
        if rect_ok {
            return Ok(disp_info);
        }

        // Secondary strategy: 1-based display index (`-D <index>`)
        let idx_str = disp_index.to_string();
        let disp_ok = Command::new("/usr/sbin/screencapture")
            .args(["-x", "-D", &idx_str, "-t", format])
            .arg(out_path)
            .status()
            .map(|s| s.success() && out_path.exists())
            .unwrap_or(false);
        if disp_ok {
            return Ok(disp_info);
        }

        // Final fallback: main display (`-m`)
        let main_ok = Command::new("/usr/sbin/screencapture")
            .args(["-x", "-m", "-t", format])
            .arg(out_path)
            .status()
            .map(|s| s.success() && out_path.exists())
            .unwrap_or(false);
        if main_ok {
            let (_, _, main_info) = native_cg::resolve_display_by_id("main");
            return Ok(main_info);
        }

        let _ = fs::remove_file(out_path);
        Err(PlatformError::Internal(
            "screencapture did not produce an image".into(),
        ))
    }
}

#[cfg(target_os = "macos")]
impl ScreenPerceptionProvider for MacOsPlatform {
    fn list_visible_windows(&self, max_count: usize) -> PlatformResult<Vec<DesktopWindowInfo>> {
        Ok(query_visible_cg_windows(max_count.clamp(1, 16)))
    }

    fn list_displays(&self) -> Vec<DisplayBoundsInfo> {
        native_cg::list_active_displays()
            .into_iter()
            .map(|(_, _, info)| info)
            .collect()
    }

    fn resolve_display_for_target(&self, target: Option<&ExternalWindowRef>) -> String {
        self.resolve_target_display_info(target).2.display_id
    }

    fn resolve_target_window_center(
        &self,
        target: Option<&ExternalWindowRef>,
    ) -> Option<DisplayNormalizedCoord> {
        let all = native_cg::list_active_displays();
        let infos: Vec<DisplayBoundsInfo> = all.iter().map(|(_, _, info)| info.clone()).collect();
        if infos.is_empty() {
            return None;
        }

        let rect = target
            .and_then(|t| native_cg::find_window_bounds_cg(t.pid, &t.app_name))
            .or_else(|| {
                self.get_foreground_app().ok().and_then(|fg| {
                    if !fg.is_heymoss_self && !fg.app_name.is_empty() {
                        native_cg::find_window_bounds_cg(fg.pid, &fg.app_name)
                    } else {
                        None
                    }
                })
            })
            .or_else(|| {
                self.get_last_external_target()
                    .ok()
                    .and_then(|last| native_cg::find_window_bounds_cg(last.pid, &last.app_name))
            })?;

        if rect.size.width < 40.0 || rect.size.height < 40.0 {
            return None;
        }

        let disp = select_display_for_rect(
            &infos,
            rect.origin.x,
            rect.origin.y,
            rect.size.width,
            rect.size.height,
        )?;
        let cx = rect.origin.x + rect.size.width * 0.5;
        // Aim slightly below top chrome (tab bar / address bar / title bar)
        let cy = rect.origin.y + (rect.size.height * 0.56).min((rect.size.height - 28.0).max(20.0));
        let nx = ((cx - disp.origin_x) / disp.width.max(1.0)).clamp(0.05, 0.95);
        let ny = ((cy - disp.origin_y) / disp.height.max(1.0)).clamp(0.08, 0.94);

        Some(DisplayNormalizedCoord {
            display_id: disp.display_id,
            nx,
            ny,
        })
    }

    fn capture_active_screen(&self, max_dimension_px: u32) -> PlatformResult<CapturedScreenFrame> {
        self.capture_display_screen(max_dimension_px, None)
    }

    fn capture_display_screen(
        &self,
        max_dimension_px: u32,
        display_id: Option<&str>,
    ) -> PlatformResult<CapturedScreenFrame> {
        if !native_cg::has_screen_recording_permission() {
            return Err(PlatformError::PermissionDenied("screen_recording".into()));
        }

        let max_dim = max_dimension_px.clamp(640, 1600);
        let (cg_id, _disp_index, disp_info) =
            match display_id.map(str::trim).filter(|s| !s.is_empty()) {
                Some(did) => native_cg::resolve_display_by_id(did),
                None => self.resolve_target_display_info(None),
            };

        // Fast native path (macOS 14+): in-memory ScreenCaptureKit + ImageIO JPEG (~25-70ms,
        // zero child processes, zero temp files). Automatically falls back below on macOS < 14
        // or headless CI runners.
        let quality_f32 = if max_dim <= 960 { 0.65 } else { 0.74 };
        if let Ok((bytes, width, height)) = native_screen_capture::capture_display_jpeg(
            cg_id,
            0.0,
            0.0,
            1.0,
            1.0,
            max_dim,
            quality_f32,
        ) {
            if !bytes.is_empty() && width > 0 && height > 0 {
                return Ok(CapturedScreenFrame {
                    mime_type: "image/jpeg".into(),
                    base64_data: base64::engine::general_purpose::STANDARD.encode(bytes),
                    width,
                    height,
                    display_id: disp_info.display_id,
                });
            }
        }

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let raw_path = std::env::temp_dir().join(format!("heymoss-cap-{pid}-{stamp}.jpg"));
        let scaled_path = std::env::temp_dir().join(format!("heymoss-cap-{pid}-{stamp}-s.jpg"));

        let captured_disp = self.capture_display_to_file(display_id, "jpg", &raw_path)?;

        let quality = if max_dim <= 960 { "65" } else { "74" };
        let scale_ok = Command::new("/usr/bin/sips")
            .args([
                "-Z",
                &max_dim.to_string(),
                "-s",
                "format",
                "jpeg",
                "-s",
                "formatOptions",
                quality,
            ])
            .arg(&raw_path)
            .arg("--out")
            .arg(&scaled_path)
            .output()
            .map(|o| o.status.success() && scaled_path.exists())
            .unwrap_or(false);

        let final_path = if scale_ok { &scaled_path } else { &raw_path };
        let bytes = fs::read(final_path)
            .map_err(|e| PlatformError::Internal(format!("failed reading screenshot: {e}")));
        let _ = fs::remove_file(&raw_path);
        let _ = fs::remove_file(&scaled_path);
        let bytes = bytes?;

        if bytes.is_empty() {
            return Err(PlatformError::Internal(
                "captured screenshot is empty".into(),
            ));
        }
        let (width, height) = read_image_dimensions_from_bytes(&bytes);

        Ok(CapturedScreenFrame {
            mime_type: "image/jpeg".into(),
            base64_data: base64::engine::general_purpose::STANDARD.encode(bytes),
            width,
            height,
            display_id: captured_disp.display_id,
        })
    }

    fn capture_display_region(
        &self,
        max_dimension_px: u32,
        display_id: Option<&str>,
        region: crate::platform::image_annotator::NormalizedRegion,
    ) -> PlatformResult<CapturedScreenFrame> {
        if !native_cg::has_screen_recording_permission() {
            return Err(PlatformError::PermissionDenied("screen_recording".into()));
        }
        let reg = region.normalized();
        let (cg_id, _disp_idx, disp_info) =
            match display_id.map(str::trim).filter(|s| !s.is_empty()) {
                Some(did) => native_cg::resolve_display_by_id(did),
                None => self.resolve_target_display_info(None),
            };
        let max_dim = max_dimension_px.clamp(320, 1600);

        // Fast native Retina region zoom directly from GPU framebuffer via ScreenCaptureKit
        if let Ok((bytes, width, height)) = native_screen_capture::capture_display_jpeg(
            cg_id, reg.nx, reg.ny, reg.width, reg.height, max_dim, 0.78,
        ) {
            if !bytes.is_empty() && width > 0 && height > 0 {
                return Ok(CapturedScreenFrame {
                    mime_type: "image/jpeg".into(),
                    base64_data: base64::engine::general_purpose::STANDARD.encode(bytes),
                    width,
                    height,
                    display_id: disp_info.display_id,
                });
            }
        }

        let rx = (disp_info.origin_x + reg.nx * disp_info.width).round() as i64;
        let ry = (disp_info.origin_y + reg.ny * disp_info.height).round() as i64;
        let rw = (reg.width * disp_info.width).round().max(16.0) as i64;
        let rh = (reg.height * disp_info.height).round().max(16.0) as i64;

        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let raw_path = std::env::temp_dir().join(format!("heymoss-reg-{pid}-{stamp}.jpg"));
        let scaled_path = std::env::temp_dir().join(format!("heymoss-reg-{pid}-{stamp}-s.jpg"));

        let rect_flag = format!("-R{rx},{ry},{rw},{rh}");
        let ok = Command::new("/usr/sbin/screencapture")
            .args(["-x", &rect_flag, "-t", "jpg"])
            .arg(&raw_path)
            .status()
            .map(|s| s.success() && raw_path.exists())
            .unwrap_or(false);
        if !ok {
            let _ = fs::remove_file(&raw_path);
            // Fall back cleanly to full-display capture + in-memory crop
            let full = self.capture_display_screen(1600, Some(&disp_info.display_id))?;
            let raw_bytes = base64::engine::general_purpose::STANDARD
                .decode(&full.base64_data)
                .map_err(|e| PlatformError::Internal(format!("invalid screenshot base64: {e}")))?;
            let (cropped, w, h) = crate::platform::image_annotator::crop_and_scale_jpeg(
                &raw_bytes,
                reg,
                max_dimension_px,
            )?;
            return Ok(CapturedScreenFrame {
                mime_type: "image/jpeg".into(),
                base64_data: base64::engine::general_purpose::STANDARD.encode(cropped),
                width: w,
                height: h,
                display_id: full.display_id,
            });
        }

        let scale_ok = Command::new("/usr/bin/sips")
            .args([
                "-Z",
                &max_dim.to_string(),
                "-s",
                "format",
                "jpeg",
                "-s",
                "formatOptions",
                "78",
            ])
            .arg(&raw_path)
            .arg("--out")
            .arg(&scaled_path)
            .output()
            .map(|o| o.status.success() && scaled_path.exists())
            .unwrap_or(false);

        let final_path = if scale_ok { &scaled_path } else { &raw_path };
        let bytes = fs::read(final_path)
            .map_err(|e| PlatformError::Internal(format!("failed reading region screenshot: {e}")));
        let _ = fs::remove_file(&raw_path);
        let _ = fs::remove_file(&scaled_path);
        let bytes = bytes?;
        let (width, height) = read_image_dimensions_from_bytes(&bytes);

        Ok(CapturedScreenFrame {
            mime_type: "image/jpeg".into(),
            base64_data: base64::engine::general_purpose::STANDARD.encode(bytes),
            width,
            height,
            display_id: disp_info.display_id,
        })
    }

    fn warmup_screen_capture(&self) {
        if native_cg::has_screen_recording_permission() {
            native_screen_capture::warmup();
        }
    }

    fn manage_window_layout(
        &self,
        target: Option<&ExternalWindowRef>,
        spec: &crate::platform::traits::WindowManageSpec,
    ) -> PlatformResult<String> {
        use crate::platform::traits::{compute_window_target_rect, WindowLayoutPreset};
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }

        let resolved_ref = target
            .cloned()
            .or_else(|| {
                self.get_foreground_app().ok().and_then(|fg| {
                    if !fg.is_heymoss_self && !fg.app_name.is_empty() {
                        Some(ExternalWindowRef {
                            app_id: fg.app_id,
                            app_name: fg.app_name,
                            window_title: fg.window_title,
                            pid: fg.pid,
                        })
                    } else {
                        None
                    }
                })
            })
            .or_else(|| self.get_last_external_target().ok());

        let (pid, app_label) = if let Some(ref ext) = resolved_ref {
            if ext.pid > 0 {
                (ext.pid, ext.app_name.clone())
            } else {
                let want_lower = ext.app_name.trim().to_lowercase();
                let want_canon = canonicalize_macos_app_name(&ext.app_name).to_lowercase();
                let found = query_visible_cg_windows(16).into_iter().find(|w| {
                    let wl = w.app_name.to_lowercase();
                    let wc = canonicalize_macos_app_name(&w.app_name).to_lowercase();
                    wl == want_lower
                        || wl == want_canon
                        || wc == want_lower
                        || wc == want_canon
                        || wl.contains(&want_lower)
                        || wc.contains(&want_canon)
                });
                match found.and_then(|w| w.pid.map(|p| (p, w.app_name))) {
                    Some(pair) => pair,
                    None => (0, ext.app_name.clone()),
                }
            }
        } else {
            query_visible_cg_windows(8)
                .into_iter()
                .find_map(|w| w.pid.map(|p| (p, w.app_name)))
                .unwrap_or((0, String::new()))
        };

        if pid == 0 {
            return Err(PlatformError::Internal(
                "No target external window found to reposition or resize.".into(),
            ));
        }

        let app_elem = OwnedCf::from_raw(unsafe { AXUIElementCreateApplication(pid as i32) })
            .ok_or_else(|| {
                PlatformError::Internal("Failed opening AXUIElement for target app".into())
            })?;
        let win_elem = ax_copy_attr(app_elem.as_ptr(), "AXFocusedWindow")
            .or_else(|| ax_copy_attr(app_elem.as_ptr(), "AXMainWindow"))
            .or_else(|| {
                let wins = ax_copy_attr(app_elem.as_ptr(), "AXWindows")?;
                unsafe {
                    if CFGetTypeID(wins.as_ptr()) != CFArrayGetTypeID()
                        || CFArrayGetCount(wins.as_ptr()) <= 0
                    {
                        return None;
                    }
                    OwnedCf::retain_borrowed(CFArrayGetValueAtIndex(wins.as_ptr(), 0))
                }
            })
            .ok_or_else(|| {
                PlatformError::Internal(format!(
                    "Target app '{}' has no accessible window to manage.",
                    app_label
                ))
            })?;

        let all_displays: Vec<DisplayBoundsInfo> = list_active_displays()
            .into_iter()
            .map(|(_, _, info)| info)
            .collect();
        if all_displays.is_empty() {
            return Err(PlatformError::Internal(
                "No active displays available".into(),
            ));
        }

        let current_disp = self.resolve_target_display_info(resolved_ref.as_ref()).2;
        let requested_disp = spec
            .display_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let target_bounds = if spec.preset == WindowLayoutPreset::NextDisplay
            || requested_disp.is_some_and(|d| d.eq_ignore_ascii_case("next"))
        {
            if all_displays.len() > 1 {
                let cur_idx = all_displays
                    .iter()
                    .position(|d| d.display_id == current_disp.display_id)
                    .unwrap_or(0);
                all_displays[(cur_idx + 1) % all_displays.len()].clone()
            } else {
                current_disp
            }
        } else if let Some(did) = requested_disp {
            all_displays
                .iter()
                .find(|d| d.display_id == did)
                .cloned()
                .unwrap_or(current_disp)
        } else {
            current_disp
        };

        let top_inset = if target_bounds.is_main { 25.0 } else { 24.0 };
        let (tx, ty, tw, th) = compute_window_target_rect(&target_bounds, spec, top_inset, 6.0);
        let pos = CGPoint { x: tx, y: ty };
        let sz = CGSize {
            width: tw,
            height: th,
        };

        // Cross-display move reliability: set position -> size -> re-set position so apps
        // constrained by a previous display's dimensions settle cleanly on the destination monitor.
        let pos_ok = ax_set_point(win_elem.as_ptr(), "AXPosition", pos);
        let size_ok = ax_set_size(win_elem.as_ptr(), "AXSize", sz);
        let _ = ax_set_point(win_elem.as_ptr(), "AXPosition", pos);

        if !pos_ok && !size_ok {
            return Err(PlatformError::Internal(format!(
                "Window '{}' refused AXPosition/AXSize updates (may be full-screen or non-resizable).",
                app_label
            )));
        }

        Ok(format!(
            "Arranged window \"{}\" to {} on display \"{}\" ({:.0},{:.0} {:.0}x{:.0})",
            if app_label.is_empty() {
                "active"
            } else {
                &app_label
            },
            spec.preset.as_str(),
            target_bounds.display_id,
            tx,
            ty,
            tw,
            th
        ))
    }

    fn capture_local_patch(
        &self,
        coord: &DisplayNormalizedCoord,
        radius_px: u32,
    ) -> PlatformResult<Option<Vec<u8>>> {
        if !native_cg::has_screen_recording_permission() {
            return Ok(None);
        }
        coord.validate()?;
        let (cg_id, _idx, disp_info) = native_cg::resolve_display_by_id(&coord.display_id);
        let rad = (radius_px.clamp(16, 160)) as f64;
        let nw = ((rad * 2.0) / disp_info.width.max(1.0)).clamp(0.015, 0.5);
        let nh = ((rad * 2.0) / disp_info.height.max(1.0)).clamp(0.015, 0.5);
        let nx = (coord.nx - nw * 0.5).clamp(0.0, 1.0 - nw);
        let ny = (coord.ny - nh * 0.5).clamp(0.0, 1.0 - nh);

        match native_screen_capture::capture_patch_rgb(cg_id, nx, ny, nw, nh, 32, 32) {
            Ok(rgb) if rgb.len() == 32 * 32 * 3 => Ok(Some(rgb)),
            _ => Ok(None),
        }
    }

    fn sample_region_backdrop_tone(
        &self,
        roi: (f64, f64, f64, f64),
    ) -> crate::platform::traits::BackdropTone {
        use crate::platform::traits::{
            classify_png_backdrop_tone, classify_rgb_backdrop_tone, BackdropTone,
        };
        if !native_cg::has_screen_recording_permission() {
            return BackdropTone::Mixed;
        }
        let (cg_id, _idx, _disp) = self.resolve_target_display_info(None);
        let rx = roi.0.clamp(0.0, 0.98);
        let ry = roi.1.clamp(0.0, 0.98);
        let rw = (roi.2 - roi.0).clamp(0.02, 1.0 - rx);
        let rh = (roi.3 - roi.1).clamp(0.02, 1.0 - ry);
        if let Ok(rgb) = native_screen_capture::capture_patch_rgb(cg_id, rx, ry, rw, rh, 32, 24) {
            if rgb.len() == 32 * 24 * 3 {
                return classify_rgb_backdrop_tone(&rgb, 32, 24);
            }
        }
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let raw_path = std::env::temp_dir().join(format!("heymoss-luma-{pid}-{stamp}.png"));
        let tiny_path = std::env::temp_dir().join(format!("heymoss-luma-{pid}-{stamp}-t.png"));
        if self
            .capture_display_to_file(None, "png", &raw_path)
            .is_err()
        {
            let _ = fs::remove_file(&raw_path);
            return BackdropTone::Mixed;
        }
        let scale_ok = Command::new("/usr/bin/sips")
            .args(["-Z", "96", "-s", "format", "png"])
            .arg(&raw_path)
            .arg("--out")
            .arg(&tiny_path)
            .output()
            .map(|o| o.status.success() && tiny_path.exists())
            .unwrap_or(false);
        let target = if scale_ok { &tiny_path } else { &raw_path };
        let tone = fs::read(target)
            .map(|bytes| classify_png_backdrop_tone(&bytes, roi))
            .unwrap_or(BackdropTone::Mixed);
        let _ = fs::remove_file(&raw_path);
        let _ = fs::remove_file(&tiny_path);
        tone
    }

    fn ocr_active_screen(&self, language: &str) -> PlatformResult<OcrScreenResult> {
        self.ocr_display_screen(language, None)
    }

    fn ocr_display_screen(
        &self,
        language: &str,
        display_id: Option<&str>,
    ) -> PlatformResult<OcrScreenResult> {
        if !native_cg::has_screen_recording_permission() {
            return Err(PlatformError::PermissionDenied("screen_recording".into()));
        }

        let started = Instant::now();
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let pid = std::process::id();
        let img_path = std::env::temp_dir().join(format!("heymoss-ocr-{pid}-{stamp}.png"));

        let captured_disp = self.capture_display_to_file(display_id, "png", &img_path)?;

        let blocks_res =
            native_vision::ocr_image_file(&img_path, language, &captured_disp.display_id);
        let _ = fs::remove_file(&img_path);
        let blocks = blocks_res?;

        Ok(OcrScreenResult {
            blocks,
            latency_ms: started.elapsed().as_millis() as u64,
            engine: "macos_vision_framework".into(),
            display_id: captured_disp.display_id,
        })
    }
}
