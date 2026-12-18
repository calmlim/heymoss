use super::helpers::parse_win_uia_payload;
use super::perception_worker::{WorkerRequest, WorkerStatusEnvelope};
use super::*;

impl AccessibilityProvider for WindowsPlatform {
    fn get_window_ui_tree(
        &self,
        target: &ExternalWindowRef,
        max_depth: u8,
    ) -> PlatformResult<UiTreeSnapshot> {
        let display_id = self.resolve_display_for_target(Some(target));
        let disp = win32_resolve_display_geom(&display_id);

        let mut search = FocusSearchState {
            target_pid: target.pid,
            target_name_lower: target.app_name.trim().to_lowercase(),
            found: std::ptr::null_mut(),
        };
        unsafe {
            native_win32::EnumWindows(
                find_focus_hwnd_cb,
                (&mut search as *mut FocusSearchState) as native_win32::Lparam,
            );
        }
        let mut hwnd = search.found;
        if hwnd.is_null() {
            let fg = unsafe { native_win32::GetForegroundWindow() };
            let fg_pid = native_win32::window_pid(fg);
            if !fg.is_null() && fg_pid != std::process::id() {
                hwnd = fg;
            }
        }
        if hwnd.is_null() {
            return Ok(UiTreeSnapshot {
                target_app: target.app_name.clone(),
                nodes: Vec::new(),
                web_text_excerpt: String::new(),
                display_id,
            });
        }

        let hwnd_num = hwnd as usize as i64;
        let depth_cap = max_depth.clamp(1, 16);
        let raw = match self.perception_worker.request_json(&WorkerRequest::Uia {
            hwnd: hwnd_num,
            ox: disp.phys_x,
            oy: disp.phys_y,
            dw: disp.phys_w.max(1),
            dh: disp.phys_h.max(1),
            depth: depth_cap,
        }) {
            Ok(line) => line,
            Err(err) => {
                tracing::warn!("Windows UI Automation worker request failed: {err}");
                return Ok(UiTreeSnapshot {
                    target_app: target.app_name.clone(),
                    nodes: Vec::new(),
                    web_text_excerpt: String::new(),
                    display_id,
                });
            }
        };

        if let Ok(env) = serde_json::from_str::<WorkerStatusEnvelope>(&raw) {
            if !env.ok {
                tracing::warn!(
                    "Windows UI Automation inspection error: {}",
                    env.error.unwrap_or_else(|| "unknown error".into())
                );
                return Ok(UiTreeSnapshot {
                    target_app: target.app_name.clone(),
                    nodes: Vec::new(),
                    web_text_excerpt: String::new(),
                    display_id,
                });
            }
        }

        match parse_win_uia_payload(&raw, target.app_name.clone(), display_id.clone()) {
            Ok(snap) => Ok(snap),
            Err(err) => {
                tracing::warn!("Windows UIA payload parse error: {err}");
                Ok(UiTreeSnapshot {
                    target_app: target.app_name.clone(),
                    nodes: Vec::new(),
                    web_text_excerpt: String::new(),
                    display_id,
                })
            }
        }
    }
}
