use base64::Engine as _;

use super::gdi_capture;
use super::helpers::compute_win32_patch_physical_rect;
use super::perception_worker::{
    WorkerBackdropResponse, WorkerCaptureResponse, WorkerOcrResponse, WorkerRequest,
};
use super::*;

impl ScreenPerceptionProvider for WindowsPlatform {
    fn list_visible_windows(&self, max_count: usize) -> PlatformResult<Vec<DesktopWindowInfo>> {
        let mut state = EnumState {
            max_count: max_count.clamp(1, 16),
            self_pid: std::process::id(),
            windows: Vec::new(),
        };
        unsafe {
            native_win32::EnumWindows(
                enum_windows_cb,
                (&mut state as *mut EnumState) as native_win32::Lparam,
            );
        }
        Ok(state.windows)
    }

    fn list_displays(&self) -> Vec<DisplayBoundsInfo> {
        win32_list_displays()
    }

    fn resolve_display_for_target(&self, target: Option<&ExternalWindowRef>) -> String {
        let phys_displays: Vec<DisplayBoundsInfo> = win32_list_display_geoms()
            .into_iter()
            .map(|g| g.to_physical_bounds_for_matching())
            .collect();
        let mut hwnd = std::ptr::null_mut();
        if let Some(t) = target {
            let mut state = FocusSearchState {
                target_pid: t.pid,
                target_name_lower: t.app_name.trim().to_lowercase(),
                found: std::ptr::null_mut(),
            };
            unsafe {
                native_win32::EnumWindows(
                    find_focus_hwnd_cb,
                    (&mut state as *mut FocusSearchState) as native_win32::Lparam,
                );
            }
            hwnd = state.found;
        }
        if hwnd.is_null() {
            hwnd = unsafe { native_win32::GetForegroundWindow() };
        }
        if !hwnd.is_null() {
            let mut rect = native_win32::Rect::default();
            if unsafe { native_win32::GetWindowRect(hwnd, &mut rect as *mut native_win32::Rect) }
                != 0
            {
                if let Some(hit) = select_display_for_rect(
                    &phys_displays,
                    f64::from(rect.left),
                    f64::from(rect.top),
                    f64::from((rect.right - rect.left).max(1)),
                    f64::from((rect.bottom - rect.top).max(1)),
                ) {
                    return hit.display_id;
                }
            }
        }
        "main".into()
    }

    fn resolve_target_window_center(
        &self,
        target: Option<&ExternalWindowRef>,
    ) -> Option<DisplayNormalizedCoord> {
        let phys_displays: Vec<DisplayBoundsInfo> = win32_list_display_geoms()
            .into_iter()
            .map(|g| g.to_physical_bounds_for_matching())
            .collect();
        if phys_displays.is_empty() {
            return None;
        }
        let mut hwnd = std::ptr::null_mut();
        if let Some(t) = target {
            let mut state = FocusSearchState {
                target_pid: t.pid,
                target_name_lower: t.app_name.trim().to_lowercase(),
                found: std::ptr::null_mut(),
            };
            unsafe {
                native_win32::EnumWindows(
                    find_focus_hwnd_cb,
                    (&mut state as *mut FocusSearchState) as native_win32::Lparam,
                );
            }
            hwnd = state.found;
        }
        if hwnd.is_null() {
            hwnd = unsafe { native_win32::GetForegroundWindow() };
        }
        if hwnd.is_null() {
            return None;
        }
        let mut rect = native_win32::Rect::default();
        if unsafe { native_win32::GetWindowRect(hwnd, &mut rect as *mut native_win32::Rect) } == 0 {
            return None;
        }
        let rw = f64::from(rect.right - rect.left);
        let rh = f64::from(rect.bottom - rect.top);
        if rw < 40.0 || rh < 40.0 {
            return None;
        }
        let disp = select_display_for_rect(
            &phys_displays,
            f64::from(rect.left),
            f64::from(rect.top),
            rw,
            rh,
        )?;
        let cx = f64::from(rect.left) + rw * 0.5;
        let cy = f64::from(rect.top) + (rh * 0.56).min((rh - 28.0).max(20.0));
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

    fn manage_window_layout(
        &self,
        target: Option<&ExternalWindowRef>,
        spec: &crate::platform::traits::WindowManageSpec,
    ) -> PlatformResult<String> {
        use crate::platform::traits::{compute_window_target_rect, WindowLayoutPreset};

        let mut hwnd = std::ptr::null_mut();
        let mut app_label = String::new();
        if let Some(t) = target {
            app_label = t.app_name.clone();
            let mut state = FocusSearchState {
                target_pid: t.pid,
                target_name_lower: t.app_name.trim().to_lowercase(),
                found: std::ptr::null_mut(),
            };
            unsafe {
                native_win32::EnumWindows(
                    find_focus_hwnd_cb,
                    (&mut state as *mut FocusSearchState) as native_win32::Lparam,
                );
            }
            hwnd = state.found;
        }
        if hwnd.is_null() {
            let fg = unsafe { native_win32::GetForegroundWindow() };
            if !fg.is_null() && native_win32::window_pid(fg) != std::process::id() {
                hwnd = fg;
                app_label = native_win32::window_title(fg);
            }
        }
        if hwnd.is_null() {
            return Err(PlatformError::Internal(
                "No target external window found to reposition or resize.".into(),
            ));
        }

        let geoms = win32_list_display_geoms();
        if geoms.is_empty() {
            return Err(PlatformError::Internal(
                "No active Windows displays available".into(),
            ));
        }
        let phys_bounds: Vec<DisplayBoundsInfo> = geoms
            .iter()
            .map(|g| g.to_physical_bounds_for_matching())
            .collect();
        let cur_disp_id = self.resolve_display_for_target(target);
        let requested_disp = spec
            .display_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let target_bounds = if spec.preset == WindowLayoutPreset::NextDisplay
            || requested_disp.is_some_and(|d| d.eq_ignore_ascii_case("next"))
        {
            if phys_bounds.len() > 1 {
                let idx = phys_bounds
                    .iter()
                    .position(|d| d.display_id == cur_disp_id)
                    .unwrap_or(0);
                phys_bounds[(idx + 1) % phys_bounds.len()].clone()
            } else {
                phys_bounds[0].clone()
            }
        } else if let Some(did) = requested_disp {
            phys_bounds
                .iter()
                .find(|d| d.display_id == did)
                .cloned()
                .unwrap_or_else(|| phys_bounds[0].clone())
        } else {
            phys_bounds
                .iter()
                .find(|d| d.display_id == cur_disp_id)
                .cloned()
                .unwrap_or_else(|| phys_bounds[0].clone())
        };

        // Reserve DPI-scaled bottom taskbar inset (~44 logical px on primary monitor)
        let bottom_inset = if target_bounds.is_main {
            44.0 * target_bounds.scale_factor.clamp(1.0, 3.0)
        } else {
            0.0
        };
        let (tx, ty, tw, th) = compute_window_target_rect(&target_bounds, spec, 0.0, bottom_inset);

        unsafe {
            native_win32::ShowWindow(hwnd, native_win32::SW_SHOWNORMAL);
            let ok = native_win32::MoveWindow(
                hwnd,
                tx.round() as i32,
                ty.round() as i32,
                tw.round().max(240.0) as i32,
                th.round().max(180.0) as i32,
                1,
            );
            if ok == 0 {
                return Err(PlatformError::Internal(
                    "Windows MoveWindow rejected the requested window geometry.".into(),
                ));
            }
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

    fn capture_display_screen(
        &self,
        max_dimension_px: u32,
        display_id: Option<&str>,
    ) -> PlatformResult<CapturedScreenFrame> {
        let target_did = display_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| self.resolve_display_for_target(None));
        let disp = win32_resolve_display_geom(&target_did);
        let src_w = disp.phys_w.max(1) as u32;
        let src_h = disp.phys_h.max(1) as u32;

        // Primary path: pure-Rust Win32 GDI32 in-memory capture (zero PowerShell / C# overhead).
        if let Ok((jpeg_bytes, out_w, out_h)) = gdi_capture::capture_display_jpeg_native(
            disp.phys_x,
            disp.phys_y,
            src_w as i32,
            src_h as i32,
            max_dimension_px,
        ) {
            if !jpeg_bytes.is_empty() {
                return Ok(CapturedScreenFrame {
                    mime_type: "image/jpeg".into(),
                    base64_data: base64::engine::general_purpose::STANDARD.encode(jpeg_bytes),
                    width: out_w.max(1),
                    height: out_h.max(1),
                    display_id: disp.display_id,
                });
            }
        }

        // Fallback path: persistent worker when GDI fails on restricted desktops.
        let (dst_w, dst_h) = compute_scaled_capture_dimensions(src_w, src_h, max_dimension_px);
        let raw = self
            .perception_worker
            .request_json(&WorkerRequest::Capture {
                ox: disp.phys_x,
                oy: disp.phys_y,
                sw: src_w as i32,
                sh: src_h as i32,
                dw: dst_w as i32,
                dh: dst_h as i32,
            })?;

        let parsed: WorkerCaptureResponse = serde_json::from_str(&raw).map_err(|e| {
            PlatformError::Internal(format!("invalid Windows capture worker payload: {e}"))
        })?;
        if !parsed.ok {
            return Err(PlatformError::Internal(format!(
                "Windows native screen capture error: {}",
                parsed.error.unwrap_or_else(|| "unknown error".into())
            )));
        }
        if parsed.base64.trim().is_empty() {
            return Err(PlatformError::Internal(
                "Windows native screen capture returned empty image".into(),
            ));
        }

        Ok(CapturedScreenFrame {
            mime_type: "image/jpeg".into(),
            base64_data: parsed.base64,
            width: parsed.width.max(1),
            height: parsed.height.max(1),
            display_id: disp.display_id,
        })
    }

    fn capture_local_patch(
        &self,
        coord: &DisplayNormalizedCoord,
        radius_px: u32,
    ) -> PlatformResult<Option<Vec<u8>>> {
        coord.validate()?;
        let disp = win32_resolve_display_geom(&coord.display_id);
        let radius_phys = ((f64::from(radius_px.clamp(16, 160)))
            * (f64::from(disp.dpi_x.max(96)) / 96.0))
            .round() as i32;
        let (px, py, pw, ph) = compute_win32_patch_physical_rect(
            disp.phys_x,
            disp.phys_y,
            disp.phys_w,
            disp.phys_h,
            coord.nx,
            coord.ny,
            radius_phys,
        );
        match gdi_capture::capture_patch_rgb_native(px, py, pw, ph, 32, 32) {
            Ok(rgb) if rgb.len() == 32 * 32 * 3 => Ok(Some(rgb)),
            _ => Ok(None),
        }
    }

    fn sample_region_backdrop_tone(
        &self,
        roi: (f64, f64, f64, f64),
    ) -> crate::platform::traits::BackdropTone {
        use crate::platform::traits::{classify_png_backdrop_tone, BackdropTone};
        let target_did = self.resolve_display_for_target(None);
        let disp = win32_resolve_display_geom(&target_did);
        let src_w = disp.phys_w.max(1) as u32;
        let src_h = disp.phys_h.max(1) as u32;

        // Primary path: pure-Rust Win32 GDI32 in-memory ROI sampling (<15ms, zero PowerShell).
        if let Ok(tone) = gdi_capture::sample_backdrop_tone_native(
            disp.phys_x,
            disp.phys_y,
            src_w as i32,
            src_h as i32,
            roi,
        ) {
            return tone;
        }

        let (dst_w, dst_h) = compute_scaled_thumbnail_dimensions(src_w, src_h, 96);

        let Ok(raw) = self
            .perception_worker
            .request_json(&WorkerRequest::Backdrop {
                ox: disp.phys_x,
                oy: disp.phys_y,
                sw: src_w as i32,
                sh: src_h as i32,
                dw: dst_w as i32,
                dh: dst_h as i32,
            })
        else {
            return BackdropTone::Mixed;
        };
        let Ok(parsed) = serde_json::from_str::<WorkerBackdropResponse>(&raw) else {
            return BackdropTone::Mixed;
        };
        if !parsed.ok || parsed.base64.trim().is_empty() {
            return BackdropTone::Mixed;
        }
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(parsed.base64.trim())
        else {
            return BackdropTone::Mixed;
        };
        classify_png_backdrop_tone(&bytes, roi)
    }

    fn ocr_active_screen(&self, language: &str) -> PlatformResult<OcrScreenResult> {
        self.ocr_display_screen(language, None)
    }

    fn ocr_display_screen(
        &self,
        _language: &str,
        display_id: Option<&str>,
    ) -> PlatformResult<OcrScreenResult> {
        let started = Instant::now();
        let target_did = display_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| self.resolve_display_for_target(None));
        let disp = win32_resolve_display_geom(&target_did);

        let raw = self.perception_worker.request_json(&WorkerRequest::Ocr {
            ox: disp.phys_x,
            oy: disp.phys_y,
            sw: disp.phys_w.max(1),
            sh: disp.phys_h.max(1),
        })?;

        let parsed: WorkerOcrResponse = serde_json::from_str(&raw).map_err(|e| {
            PlatformError::Internal(format!("invalid Windows OCR worker payload: {e}"))
        })?;
        if !parsed.ok {
            return Err(PlatformError::Internal(format!(
                "Windows native OCR error: {}",
                parsed.error.unwrap_or_else(|| "unknown error".into())
            )));
        }

        Ok(OcrScreenResult {
            blocks: parsed
                .blocks
                .into_iter()
                .map(|r| OcrTextBlock {
                    text: r.text,
                    confidence: r.confidence,
                    bounds: DisplayNormalizedCoord {
                        display_id: disp.display_id.clone(),
                        nx: r.nx.clamp(0.0, 1.0),
                        ny: r.ny.clamp(0.0, 1.0),
                    },
                })
                .collect(),
            latency_ms: started.elapsed().as_millis() as u64,
            engine: "windows_media_ocr".into(),
            display_id: disp.display_id,
        })
    }
}
