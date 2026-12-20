use serde::Deserialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, PhysicalPosition, PhysicalSize,
    Position, Size, State,
};

use crate::host_bridge::{next_overlay_id, now_unix_ms, ActionOverlayEvent};
use crate::perception::resolve_active_target_info;
use crate::platform::traits::DisplayBoundsInfo;
use crate::AppRuntimeState;

pub(crate) const ORB_CAPSULE_EXTRA_H: f64 = 52.0;
pub(crate) const ORB_POPOVER_EXTRA_H: f64 = 236.0;
pub(crate) const ORB_MENU_EXTRA_H: f64 = 424.0;

pub(crate) fn resolve_overlay_extra_height(overlay_kind: &str) -> f64 {
    match overlay_kind {
        "capsule" => ORB_CAPSULE_EXTRA_H,
        "menu" => ORB_MENU_EXTRA_H,
        "hud" => ORB_POPOVER_EXTRA_H,
        _ => 0.0,
    }
}

pub(crate) fn compute_orb_compact_dims(orb_size_px: u32, has_quick_dock: bool) -> (f64, f64) {
    let clamped = (orb_size_px as f64).clamp(28.0, 180.0);
    let canvas_px = (clamped * 2.05).clamp(64.0, 368.0);
    if has_quick_dock {
        let w = canvas_px.max(196.0) + 24.0;
        let h = canvas_px + 58.0;
        (w, h)
    } else {
        let w = canvas_px + 16.0;
        let h = canvas_px + 34.0;
        (w, h)
    }
}

#[derive(Debug, Clone)]
pub struct OrbWindowLayoutState {
    pub initialized: bool,
    pub expanded: bool,
    pub overlay_kind: String,
    pub placement: String,
    pub orb_size_px: u32,
    pub has_quick_dock: bool,
    pub preferred_placement: String,
    /// Visual sprite center X and sprite top Y captured right before expanding,
    /// paired with the window origin set during expansion so collapsing restores
    /// the sprite cleanly even if clamping shifted it near a monitor edge.
    pub saved_anchor: Option<(f64, f64)>,
    pub last_set_origin: Option<(f64, f64)>,
}

impl Default for OrbWindowLayoutState {
    fn default() -> Self {
        Self {
            initialized: false,
            expanded: false,
            overlay_kind: "none".into(),
            placement: "above".into(),
            orb_size_px: 76,
            has_quick_dock: false,
            preferred_placement: "auto".into(),
            saved_anchor: None,
            last_set_origin: None,
        }
    }
}

fn resolve_platform_display_info(
    app: &AppHandle,
    win: &tauri::WebviewWindow,
    display_id: Option<&str>,
) -> Option<DisplayBoundsInfo> {
    let state = app.state::<AppRuntimeState>();
    let target_id = display_id.map(str::trim).filter(|s| !s.is_empty());
    if let Some(did) = target_id {
        if let Some(b) = state.platform.get_display_bounds(did) {
            return Some(b);
        }
    }
    if let Some(b) = state.platform.get_display_bounds("main") {
        return Some(b);
    }
    if let Ok(Some(mon)) = win.primary_monitor() {
        let sf = mon.scale_factor().max(0.5);
        return Some(DisplayBoundsInfo {
            display_id: "main".into(),
            origin_x: mon.position().x as f64 / sf,
            origin_y: mon.position().y as f64 / sf,
            width: mon.size().width as f64 / sf,
            height: mon.size().height as f64 / sf,
            is_main: true,
            scale_factor: sf,
            physical_bounds: None,
        });
    }
    None
}

fn resolve_stage_monitor_info(app: &AppHandle, win: &tauri::WebviewWindow) -> DisplayBoundsInfo {
    let state = app.state::<AppRuntimeState>();
    let displays = state.platform.list_displays();

    // Match the monitor currently hosting the floating Orb.
    // - When OS displays carry exact physical rects (Windows Per-Monitor DPI), match
    //   directly against Tauri's physical monitor rect so twin identical monitors are
    //   distinguished accurately by origin as well as size.
    // - Otherwise (macOS logical-point displays), match logical dimensions first to
    //   stay immune to mixed-DPI physical-origin scaling differences.
    if !displays.is_empty() {
        if let Some(orb_mon) = app
            .get_webview_window("orb")
            .and_then(|orb| orb.current_monitor().ok().flatten())
        {
            let mp = orb_mon.position();
            let ms = orb_mon.size();
            if displays.iter().any(|d| d.physical_bounds.is_some()) {
                if let Some(matched) = displays.iter().min_by(|a, b| {
                    let score = |d: &DisplayBoundsInfo| -> f64 {
                        if let Some((px, py, pw, ph)) = d.physical_bounds {
                            (px as f64 - mp.x as f64).abs()
                                + (py as f64 - mp.y as f64).abs()
                                + (pw as f64 - ms.width as f64).abs()
                                + (ph as f64 - ms.height as f64).abs()
                        } else {
                            f64::MAX
                        }
                    };
                    score(a)
                        .partial_cmp(&score(b))
                        .unwrap_or(std::cmp::Ordering::Equal)
                }) {
                    return matched.clone();
                }
            }
            let sf = orb_mon.scale_factor().max(0.5);
            let target_w = ms.width as f64 / sf;
            let target_h = ms.height as f64 / sf;
            let target_x = mp.x as f64 / sf;
            let target_y = mp.y as f64 / sf;
            if let Some(matched) = displays.iter().min_by(|a, b| {
                let da = (a.width - target_w).abs()
                    + (a.height - target_h).abs()
                    + 0.25 * ((a.origin_x - target_x).abs() + (a.origin_y - target_y).abs());
                let db = (b.width - target_w).abs()
                    + (b.height - target_h).abs()
                    + 0.25 * ((b.origin_x - target_x).abs() + (b.origin_y - target_y).abs());
                da.partial_cmp(&db).unwrap_or(std::cmp::Ordering::Equal)
            }) {
                return matched.clone();
            }
        }
        if let Some(main) = displays.iter().find(|d| d.is_main).or(displays.first()) {
            return main.clone();
        }
    }

    if let Ok(Some(mon)) = win.primary_monitor() {
        let sf = mon.scale_factor().max(0.5);
        let p = mon.position();
        let s = mon.size();
        return DisplayBoundsInfo {
            display_id: "main".into(),
            origin_x: p.x as f64 / sf,
            origin_y: p.y as f64 / sf,
            width: s.width as f64 / sf,
            height: s.height as f64 / sf,
            is_main: true,
            scale_factor: sf,
            physical_bounds: None,
        };
    }
    DisplayBoundsInfo {
        display_id: "main".into(),
        origin_x: 0.0,
        origin_y: 0.0,
        width: 1440.0,
        height: 900.0,
        is_main: true,
        scale_factor: 1.0,
        physical_bounds: None,
    }
}

fn apply_window_rect_on_display(
    win: &tauri::WebviewWindow,
    disp: &DisplayBoundsInfo,
    logical_subrect: Option<(f64, f64, f64, f64)>,
) {
    if let Some((px, py, pw, ph)) = disp.physical_bounds {
        if let Some((rel_logical_x, rel_logical_y, logical_w, logical_h)) = logical_subrect {
            let sf = disp.scale_factor.clamp(0.5, 4.0);
            let phys_x = px + (rel_logical_x * sf).round() as i32;
            let phys_y = py + (rel_logical_y * sf).round() as i32;
            let phys_w = (logical_w * sf).round().max(1.0) as u32;
            let phys_h = (logical_h * sf).round().max(1.0) as u32;
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(phys_x, phys_y)));
            let _ = win.set_size(Size::Physical(PhysicalSize::new(phys_w, phys_h)));
        } else {
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(px, py)));
            let _ = win.set_size(Size::Physical(PhysicalSize::new(pw.max(1), ph.max(1))));
        }
    } else if let Some((rel_logical_x, rel_logical_y, logical_w, logical_h)) = logical_subrect {
        let _ = win.set_size(Size::Logical(LogicalSize::new(logical_w, logical_h)));
        let _ = win.set_position(Position::Logical(LogicalPosition::new(
            disp.origin_x + rel_logical_x,
            disp.origin_y + rel_logical_y,
        )));
    } else {
        let _ = win.set_position(Position::Logical(LogicalPosition::new(
            disp.origin_x,
            disp.origin_y,
        )));
        let _ = win.set_size(Size::Logical(LogicalSize::new(disp.width, disp.height)));
    }
}

pub(crate) fn dispatch_action_overlay(
    app: &AppHandle,
    hide_gen: &Arc<AtomicU64>,
    event: ActionOverlayEvent,
) {
    if event.kind == "clear" {
        hide_action_overlay(app, hide_gen);
        return;
    }
    // Ultra-pure overlay renders zero banners for passive read-only scans/focus checks,
    // so skip waking the fullscreen native overlay window completely.
    if event.kind == "inspect" || event.kind == "focus" {
        return;
    }

    let my_gen = hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
    let hide_after_ms = u64::from(event.duration_ms.clamp(300, 5000)) + 420;
    let app_main = app.clone();
    let evt_for_main = event.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(win) = app_main.get_webview_window("action-overlay") else {
            return;
        };
        // Align strictly to the target display's native OS bounds (CGDisplayBounds logical points
        // on macOS, exact Win32 physical pixel bounds on Windows) so mixed-DPI multi-monitor
        // setups map (nx, ny) 1:1 with zero drift.
        if let Some(disp) =
            resolve_platform_display_info(&app_main, &win, evt_for_main.display_id.as_deref())
        {
            apply_window_rect_on_display(&win, &disp, None);
        }
        let _ = win.set_focusable(false);
        let _ = win.set_ignore_cursor_events(true);
        let _ = win.set_visible_on_all_workspaces(true);
        let _ = win.show();
        // Re-assert click-through AFTER show() on macOS AppKit so NSWindow never intercepts clicks
        let _ = win.set_ignore_cursor_events(true);
        let _ = win.emit("heymoss://action-overlay", &evt_for_main);
    });

    let app_clone = app.clone();
    let gen_clone = hide_gen.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(hide_after_ms)).await;
        if gen_clone.load(Ordering::SeqCst) == my_gen {
            let app_hide = app_clone.clone();
            let _ = app_clone.run_on_main_thread(move || {
                if let Some(w) = app_hide.get_webview_window("action-overlay") {
                    let _ = w.hide();
                }
            });
        }
    });
}

pub(crate) fn hide_action_overlay(app: &AppHandle, hide_gen: &Arc<AtomicU64>) {
    hide_gen.fetch_add(1, Ordering::SeqCst);
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = app_main.get_webview_window("action-overlay") {
            let clear_evt = ActionOverlayEvent {
                id: next_overlay_id("clear"),
                kind: "clear".into(),
                display_id: None,
                nx: None,
                ny: None,
                to_nx: None,
                to_ny: None,
                label: String::new(),
                detail: None,
                button: None,
                count: None,
                delta_x: None,
                delta_y: None,
                duration_ms: 200,
                timestamp: now_unix_ms(),
            };
            let _ = win.emit("heymoss://action-overlay", clear_evt);
            let _ = win.hide();
        }
    });
}

const AMBIENT_STAGE_DEFAULT_W: f64 = 780.0;
const AMBIENT_STAGE_DEFAULT_H: f64 = 440.0;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AmbientStagePlacement {
    #[serde(default = "default_stage_pos")]
    position: String,
    nx: Option<f64>,
    ny: Option<f64>,
    width_px: Option<f64>,
    height_px: Option<f64>,
    #[serde(default)]
    focus: bool,
    #[serde(default)]
    click_through: bool,
    #[serde(default = "default_stage_always_on_top")]
    always_on_top: bool,
}

fn default_stage_pos() -> String {
    "center".into()
}

fn default_stage_always_on_top() -> bool {
    true
}

pub(crate) fn show_ambient_stage_window(
    app: &AppHandle,
    placement: AmbientStagePlacement,
    only_if_visible: bool,
) {
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        let Some(win) = app_main.get_webview_window("ambient-stage") else {
            return;
        };
        if only_if_visible && !win.is_visible().unwrap_or(false) {
            return;
        }
        let disp = resolve_stage_monitor_info(&app_main, &win);
        let (mon_w, mon_h) = (disp.width, disp.height);

        let is_full_canvas = placement.position == "full_canvas";
        // Hard safety invariant: a full-screen transparent overlay MUST ALWAYS be
        // 100% click-through so it can NEVER lock the user out of desktop buttons.
        let effective_click_through = if is_full_canvas {
            true
        } else {
            placement.click_through
        };

        let (stage_w, stage_h, rel_x, rel_y) = if is_full_canvas {
            (mon_w, mon_h, 0.0, 0.0)
        } else {
            let max_w = (mon_w - 48.0).max(360.0);
            let max_h = (mon_h - 96.0).max(200.0);
            let w = placement
                .width_px
                .unwrap_or(AMBIENT_STAGE_DEFAULT_W)
                .clamp(220.0, max_w);
            let h = placement
                .height_px
                .unwrap_or(AMBIENT_STAGE_DEFAULT_H)
                .clamp(56.0, max_h);
            let pad_x = 44.0;
            let pad_top = 56.0;
            let pad_bottom = 52.0;

            let (tx, ty) = match placement.position.as_str() {
                "top" => ((mon_w - w) / 2.0, pad_top),
                "bottom" => ((mon_w - w) / 2.0, mon_h - h - pad_bottom),
                "top_left" => (pad_x, pad_top),
                "top_right" => (mon_w - w - pad_x, pad_top),
                "bottom_left" => (pad_x, mon_h - h - pad_bottom),
                "bottom_right" => (mon_w - w - pad_x, mon_h - h - pad_bottom),
                "custom" => {
                    let nx = placement.nx.unwrap_or(0.5).clamp(0.05, 0.95);
                    let ny = placement.ny.unwrap_or(0.5).clamp(0.05, 0.95);
                    (mon_w * nx - w / 2.0, mon_h * ny - h / 2.0)
                }
                _ => ((mon_w - w) / 2.0, (mon_h - h) / 2.0),
            };
            let clamped_x = tx.clamp(16.0, (mon_w - w - 16.0).max(16.0));
            let clamped_y = ty.clamp(36.0, (mon_h - h - 24.0).max(36.0));
            (w, h, clamped_x, clamped_y)
        };

        let _ = win.set_shadow(false);
        let _ = win.set_always_on_top(placement.always_on_top || is_full_canvas);
        let _ = win.set_ignore_cursor_events(effective_click_through);
        let _ = win.set_focusable(!effective_click_through);
        let subrect = if is_full_canvas {
            None
        } else {
            Some((rel_x, rel_y, stage_w, stage_h))
        };
        apply_window_rect_on_display(&win, &disp, subrect);
        let _ = win.set_visible_on_all_workspaces(placement.always_on_top || is_full_canvas);
        if !only_if_visible {
            let _ = win.show();
        }
        // Re-assert cursor pass-through & always-on-top after show/resize on macOS
        let _ = win.set_always_on_top(placement.always_on_top || is_full_canvas);
        let _ = win.set_ignore_cursor_events(effective_click_through);
        if !only_if_visible && placement.focus && !effective_click_through {
            let _ = win.set_focus();
        }
    });
}

pub(crate) fn hide_ambient_stage_window(app: &AppHandle) {
    let app_main = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = app_main.get_webview_window("ambient-stage") {
            let _ = win.set_ignore_cursor_events(true);
            let _ = win.set_focusable(false);
            let _ = win.hide();
        }
    });
}

pub(crate) fn toggle_window_visibility(app: &AppHandle, label: &str) -> Result<bool, String> {
    let win = app
        .get_webview_window(label)
        .ok_or_else(|| format!("Window not found: {label}"))?;
    let visible = win.is_visible().map_err(|e| e.to_string())?;
    if visible {
        win.hide().map_err(|e| e.to_string())?;
        Ok(false)
    } else {
        if label == "command-bar" {
            let state = app.state::<AppRuntimeState>();
            let target_info = resolve_active_target_info(&state);
            let _ = app.emit("heymoss://target-app", &target_info);
            let _ = app.emit("heymoss://cancel-voice", ());
        }
        let _ = win.center();
        if label != "settings" {
            let _ = win.set_shadow(false);
        }
        win.show().map_err(|e| e.to_string())?;
        if label != "settings" {
            let _ = win.set_shadow(false);
        }
        let _ = win.set_focus();
        Ok(true)
    }
}

#[tauri::command]
pub(crate) fn sync_orb_window_layout(
    app: AppHandle,
    state: State<'_, AppRuntimeState>,
    expanded: bool,
    orb_size_px: Option<u32>,
    has_quick_dock: Option<bool>,
    preferred_capsule_placement: Option<String>,
    overlay_kind: Option<String>,
) -> Result<String, String> {
    let mut layout = state.orb_layout.lock().map_err(|e| e.to_string())?;
    let next_size = orb_size_px.unwrap_or(layout.orb_size_px).clamp(28, 180);
    let next_has_dock = has_quick_dock.unwrap_or(layout.has_quick_dock);
    let next_pref = match preferred_capsule_placement
        .as_deref()
        .map(str::trim)
        .unwrap_or(layout.preferred_placement.as_str())
    {
        "top" => "top".to_string(),
        "bottom" => "bottom".to_string(),
        _ => "auto".to_string(),
    };
    let next_kind = if !expanded {
        "none".to_string()
    } else {
        match overlay_kind.as_deref().map(str::trim) {
            Some("capsule") => "capsule".to_string(),
            Some("menu") => "menu".to_string(),
            _ => "hud".to_string(),
        }
    };

    if layout.initialized
        && layout.expanded == expanded
        && layout.overlay_kind == next_kind
        && layout.orb_size_px == next_size
        && layout.has_quick_dock == next_has_dock
        && layout.preferred_placement == next_pref
    {
        return Ok(layout.placement.clone());
    }

    let win = app
        .get_webview_window("orb")
        .ok_or_else(|| "Orb window not found".to_string())?;
    let scale = win.scale_factor().unwrap_or(1.0);
    let pos = win.outer_position().map_err(|e| e.to_string())?;
    let cur_size = win.outer_size().ok();
    let lx = pos.x as f64 / scale;
    let ly = pos.y as f64 / scale;

    let (mon_left, mon_top, mon_right, mon_bottom) = match win.current_monitor() {
        Ok(Some(m)) => {
            let ms = m.scale_factor();
            let mp = m.position();
            let msz = m.size();
            let left = mp.x as f64 / ms;
            let top = mp.y as f64 / ms;
            (
                left,
                top,
                left + msz.width as f64 / ms,
                top + msz.height as f64 / ms,
            )
        }
        _ => (0.0, 0.0, 1920.0, 1080.0),
    };

    let (prev_cw, prev_ch) = compute_orb_compact_dims(layout.orb_size_px, layout.has_quick_dock);
    let prev_extra_h = resolve_overlay_extra_height(&layout.overlay_kind);
    let prev_ew = prev_cw.max(340.0);
    let prev_eh = prev_ch + prev_extra_h;

    let (next_cw, next_ch) = compute_orb_compact_dims(next_size, next_has_dock);
    let next_extra_h = resolve_overlay_extra_height(&next_kind);
    let next_ew = next_cw.max(340.0);
    let next_eh = next_ch + next_extra_h;

    let (actual_prev_w, actual_prev_h) = if !layout.initialized {
        if let Some(sz) = cur_size {
            (sz.width as f64 / scale, sz.height as f64 / scale)
        } else {
            (prev_cw, prev_ch)
        }
    } else if layout.expanded {
        (prev_ew, prev_eh)
    } else {
        (prev_cw, prev_ch)
    };

    // Detect whether the user manually dragged the window while expanded.
    // If untouched, restore the exact pre-expansion sprite anchor so edge clamping
    // never causes permanent drift when overlays open and close.
    let user_moved_while_expanded = match layout.last_set_origin {
        Some((sx, sy)) if layout.expanded => (lx - sx).abs() > 6.0 || (ly - sy).abs() > 6.0,
        _ => true,
    };

    let (anchor_cx, anchor_sprite_top) = if layout.expanded && !user_moved_while_expanded {
        if let Some((saved_cx, saved_top)) = layout.saved_anchor {
            (saved_cx, saved_top)
        } else {
            let top = if layout.placement == "above" {
                ly + (actual_prev_h - prev_ch)
            } else {
                ly
            };
            (lx + actual_prev_w / 2.0, top)
        }
    } else {
        let top = if layout.expanded && layout.placement == "above" {
            ly + (actual_prev_h - prev_ch)
        } else {
            ly
        };
        (lx + actual_prev_w / 2.0, top)
    };

    if expanded {
        // Save the pre-expansion visual anchor before applying edge-clamped overlay bounds
        if !layout.expanded || user_moved_while_expanded {
            layout.saved_anchor = Some((anchor_cx, anchor_sprite_top));
        }
        let can_expand_above = anchor_sprite_top - next_extra_h >= mon_top + 28.0;
        let can_expand_below = anchor_sprite_top + next_eh <= mon_bottom - 6.0;
        let use_above = match next_pref.as_str() {
            "top" => true,
            "bottom" => false,
            _ => {
                if can_expand_above {
                    true
                } else if can_expand_below {
                    false
                } else {
                    (anchor_sprite_top - mon_top) >= (mon_bottom - (anchor_sprite_top + next_ch))
                }
            }
        };
        let (placement, raw_y) = if use_above {
            ("above".to_string(), anchor_sprite_top - next_extra_h)
        } else {
            ("below".to_string(), anchor_sprite_top)
        };
        let max_x = (mon_right - next_ew - 6.0).max(mon_left + 6.0);
        let max_y = (mon_bottom - next_eh - 6.0).max(mon_top + 28.0);
        let new_x = (anchor_cx - next_ew / 2.0).clamp(mon_left + 6.0, max_x);
        let new_y = raw_y.clamp(mon_top + 28.0, max_y);

        let _ = win.set_size(Size::Logical(LogicalSize::new(next_ew, next_eh)));
        let _ = win.set_position(Position::Logical(LogicalPosition::new(new_x, new_y)));
        let _ = win.set_shadow(false);

        layout.initialized = true;
        layout.expanded = true;
        layout.overlay_kind = next_kind;
        layout.placement = placement.clone();
        layout.orb_size_px = next_size;
        layout.has_quick_dock = next_has_dock;
        layout.preferred_placement = next_pref;
        layout.last_set_origin = Some((new_x, new_y));
        Ok(placement)
    } else {
        let max_x = (mon_right - next_cw - 6.0).max(mon_left + 6.0);
        let max_y = (mon_bottom - next_ch - 6.0).max(mon_top + 28.0);
        let new_x = (anchor_cx - next_cw / 2.0).clamp(mon_left + 6.0, max_x);
        let new_y = anchor_sprite_top.clamp(mon_top + 28.0, max_y);

        let _ = win.set_size(Size::Logical(LogicalSize::new(next_cw, next_ch)));
        let _ = win.set_position(Position::Logical(LogicalPosition::new(new_x, new_y)));
        let _ = win.set_shadow(false);

        let fallback_placement = if next_pref == "bottom" {
            "below"
        } else {
            "above"
        };
        layout.initialized = true;
        layout.expanded = false;
        layout.overlay_kind = "none".into();
        layout.placement = fallback_placement.into();
        layout.orb_size_px = next_size;
        layout.has_quick_dock = next_has_dock;
        layout.preferred_placement = next_pref;
        layout.saved_anchor = None;
        layout.last_set_origin = Some((new_x, new_y));
        Ok(fallback_placement.into())
    }
}

#[tauri::command]
pub(crate) fn open_window(app: AppHandle, label: String) -> Result<(), String> {
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("Window not found: {label}"))?;
    win.show().map_err(|e| e.to_string())?;
    let _ = win.set_focus();
    Ok(())
}

#[tauri::command]
pub(crate) fn hide_window(app: AppHandle, label: String) -> Result<(), String> {
    let win = app
        .get_webview_window(&label)
        .ok_or_else(|| format!("Window not found: {label}"))?;
    win.hide().map_err(|e| e.to_string())
}

#[tauri::command]
pub(crate) fn toggle_command_bar(app: AppHandle) -> Result<bool, String> {
    toggle_window_visibility(&app, "command-bar")
}

#[tauri::command]
pub(crate) fn resize_command_bar(app: AppHandle, height_px: f64) -> Result<(), String> {
    let Some(win) = app.get_webview_window("command-bar") else {
        return Ok(());
    };
    let target_h = height_px.clamp(96.0, 296.0);
    let _ = win.set_size(Size::Logical(LogicalSize::new(664.0, target_h)));
    let _ = win.set_shadow(false);
    Ok(())
}

#[tauri::command]
pub(crate) fn trigger_voice_from_ui(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("command-bar") {
        let _ = win.hide();
    }
    let _ = app.emit("heymoss://start-voice", ());
    Ok(())
}

#[tauri::command]
pub(crate) fn show_ambient_stage(
    app: AppHandle,
    placement: AmbientStagePlacement,
) -> Result<(), String> {
    show_ambient_stage_window(&app, placement, false);
    Ok(())
}

#[tauri::command]
pub(crate) fn resize_ambient_stage(
    app: AppHandle,
    placement: AmbientStagePlacement,
) -> Result<(), String> {
    show_ambient_stage_window(&app, placement, true);
    Ok(())
}

#[tauri::command]
pub(crate) fn hide_ambient_stage(app: AppHandle) -> Result<(), String> {
    hide_ambient_stage_window(&app);
    Ok(())
}
