use crate::memory_store::{delete_memory_item, save_user_memories_to_path, upsert_memory_item};
use crate::platform::traits::{
    validate_http_url, DisplayNormalizedCoord, ExternalWindowRef, MouseButton, PlatformError,
    TypeTextMode, WindowLayoutPreset, WindowManageSpec,
};

use super::{
    emit_overlay, ensure_safe_for_injection, foreground_matches_target, format_hotkey_display,
    format_platform_err, is_screen_vision_paused, lookup_som_mark, next_overlay_id, now_unix_ms,
    remember_display_id, resolve_action_display_id, resolve_target_window,
    verify_post_action_visual_change, ActionOverlayEvent, HostBridgeContext,
    HostDesktopActionRequest, HostDesktopActionResponse,
};

pub(super) fn execute_mutating_or_memory_action(
    ctx: &HostBridgeContext,
    req: HostDesktopActionRequest,
    blacklist: &[String],
) -> HostDesktopActionResponse {
    match req.action.as_str() {
        "focus_app" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            let Some(target) = resolve_target_window(
                &*ctx.platform,
                req.app_name.as_deref().or(req.target_app.as_deref()),
                req.app_id.as_deref(),
            ) else {
                return HostDesktopActionResponse::err_text(
                    "no_target",
                    "focus_app requires appName or an active external window.",
                );
            };
            let target_lower = target.app_name.to_lowercase();
            let target_id_lower = target.app_id.to_lowercase();
            if blacklist.iter().any(|b| {
                let r = b.trim().to_lowercase();
                !r.is_empty() && (target_lower.contains(&r) || target_id_lower.contains(&r))
            }) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    format!(
                        "Blocked focus_app: target '{}' is in privacy blacklist.",
                        target.app_name
                    ),
                );
            }
            match ctx.platform.restore_focus(&target) {
                Ok(()) => {
                    if ctx.platform.platform_name() != "mock" {
                        std::thread::sleep(std::time::Duration::from_millis(140));
                    }
                    let resolved_disp = ctx.platform.resolve_display_for_target(Some(&target));
                    remember_display_id(ctx, &resolved_disp);
                    let _ = ctx.platform.record_external_target(target.clone());
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("focus"),
                            kind: "focus".into(),
                            display_id: Some(resolved_disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: target.app_name.clone(),
                            detail: None,
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1250,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Focused application: {} (display: {resolved_disp})",
                        target.app_name
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "launch_app" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            let app_name = req
                .app_name
                .as_deref()
                .or(req.target_app.as_deref())
                .unwrap_or("")
                .trim();
            if app_name.is_empty() {
                return HostDesktopActionResponse::err_text(
                    "invalid_params",
                    "launch_app requires non-empty appName.",
                );
            }
            let app_lower = app_name.to_lowercase();
            if blacklist.iter().any(|b| {
                let r = b.trim().to_lowercase();
                !r.is_empty() && app_lower.contains(&r)
            }) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    format!("Blocked launch_app: target '{app_name}' is in privacy blacklist."),
                );
            }
            match ctx.platform.launch_app(app_name) {
                Ok(()) => {
                    // Wait until the newly launched app actually takes OS foreground focus
                    // so subsequent batched actions (e.g. Cmd+N -> desktop.type) land reliably.
                    let mut settled_ref = ExternalWindowRef {
                        app_id: String::new(),
                        app_name: app_name.to_string(),
                        window_title: String::new(),
                        pid: 0,
                    };
                    if ctx.platform.platform_name() != "mock" {
                        let deadline =
                            std::time::Instant::now() + std::time::Duration::from_millis(1500);
                        while std::time::Instant::now() < deadline {
                            std::thread::sleep(std::time::Duration::from_millis(80));
                            if let Ok(fg) = ctx.platform.get_foreground_app() {
                                if !fg.is_heymoss_self
                                    && foreground_matches_target(&fg.app_name, &fg.app_id, app_name)
                                {
                                    settled_ref = ExternalWindowRef {
                                        app_id: fg.app_id,
                                        app_name: fg.app_name,
                                        window_title: fg.window_title,
                                        pid: fg.pid,
                                    };
                                    break;
                                }
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(160));
                    }
                    let resolved_disp = ctx.platform.resolve_display_for_target(Some(&settled_ref));
                    remember_display_id(ctx, &resolved_disp);
                    let _ = ctx.platform.record_external_target(settled_ref);
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("launch"),
                            kind: "focus".into(),
                            display_id: Some(resolved_disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: app_name.to_string(),
                            detail: Some("Launch".into()),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1300,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Launched application: {app_name} (display: {resolved_disp})"
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "open_url" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            let raw_url = req.url.as_deref().unwrap_or("").trim();
            let safe_url = match validate_http_url(raw_url) {
                Ok(u) => u,
                Err(e) => {
                    return HostDesktopActionResponse::err_text("invalid_url", e.to_string());
                }
            };
            let browser_app = req
                .app_name
                .as_deref()
                .or(req.target_app.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty());
            if let Some(app) = browser_app {
                let app_lower = app.to_lowercase();
                if blacklist.iter().any(|b| {
                    let r = b.trim().to_lowercase();
                    !r.is_empty() && app_lower.contains(&r)
                }) {
                    return HostDesktopActionResponse::err_text(
                        "privacy_locked",
                        format!("Blocked open_url: target '{app}' is in privacy blacklist."),
                    );
                }
            }
            match ctx.platform.open_url(&safe_url, browser_app) {
                Ok(()) => {
                    let mut settled_ref: Option<ExternalWindowRef> = None;
                    if ctx.platform.platform_name() != "mock" {
                        let deadline =
                            std::time::Instant::now() + std::time::Duration::from_millis(1400);
                        while std::time::Instant::now() < deadline {
                            std::thread::sleep(std::time::Duration::from_millis(80));
                            if let Ok(fg) = ctx.platform.get_foreground_app() {
                                if !fg.is_heymoss_self
                                    && browser_app.is_none_or(|b| {
                                        foreground_matches_target(&fg.app_name, &fg.app_id, b)
                                    })
                                {
                                    settled_ref = Some(ExternalWindowRef {
                                        app_id: fg.app_id,
                                        app_name: fg.app_name,
                                        window_title: fg.window_title,
                                        pid: fg.pid,
                                    });
                                    break;
                                }
                            }
                        }
                        std::thread::sleep(std::time::Duration::from_millis(160));
                    }
                    let resolved_disp = ctx
                        .platform
                        .resolve_display_for_target(settled_ref.as_ref());
                    remember_display_id(ctx, &resolved_disp);
                    if let Some(ref target_ref) = settled_ref {
                        let _ = ctx.platform.record_external_target(target_ref.clone());
                    }
                    let label = browser_app.unwrap_or("Browser").to_string();
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("url"),
                            kind: "focus".into(),
                            display_id: Some(resolved_disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: label.clone(),
                            detail: Some("Open URL".into()),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1300,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Opened URL {safe_url} in {label} (display: {resolved_disp})."
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "click" => {
            let (target_disp, nx, ny) = if let Some(mid) = req.mark_id {
                let Some(mark) = lookup_som_mark(ctx, mid) else {
                    return HostDesktopActionResponse::err_text(
                        "mark_not_found",
                        format!(
                            "Set-of-Mark id [{mid}] not found or expired. Call desktop_screenshot with annotate=true first."
                        ),
                    );
                };
                (mark.display_id, mark.nx, mark.ny)
            } else {
                let (Some(nx), Some(ny)) = (req.nx, req.ny) else {
                    return HostDesktopActionResponse::err_text(
                        "invalid_params",
                        "click requires normalized coordinates (nx, ny) in [0, 1] or a valid markId.",
                    );
                };
                let disp = resolve_action_display_id(
                    ctx,
                    req.display_id.as_deref(),
                    req.target_app.as_deref(),
                );
                (disp, nx, ny)
            };
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            remember_display_id(ctx, &target_disp);
            let coord = DisplayNormalizedCoord {
                display_id: target_disp.clone(),
                nx,
                ny,
            };
            let btn_str = match req.button.as_deref().unwrap_or("left") {
                "right" => "right",
                "middle" => "middle",
                _ => "left",
            };
            let btn = match btn_str {
                "right" => MouseButton::Right,
                "middle" => MouseButton::Middle,
                _ => MouseButton::Left,
            };
            let count = req.count.unwrap_or(1).clamp(1, 3);
            let click_label = match (btn_str, count) {
                ("right", _) => "Right Click",
                ("middle", _) => "Middle Click",
                (_, 2) => "Double Click",
                (_, 3) => "Triple Click",
                _ => "Click",
            };
            let before_patch = if is_screen_vision_paused(ctx) {
                None
            } else {
                ctx.platform.capture_local_patch(&coord, 48).ok().flatten()
            };
            ctx.kill_switch.arm_for_acting();
            let res = ctx
                .platform
                .click_with_modifiers(&coord, btn, count, &req.modifiers);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    if let Ok(pos) = ctx.platform.get_cursor_position() {
                        ctx.takeover.record_ai_cursor(pos);
                    }
                    let verify_note = verify_post_action_visual_change(
                        ctx,
                        &coord,
                        48,
                        before_patch,
                        "click target",
                    );
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("click"),
                            kind: "click".into(),
                            display_id: Some(target_disp.clone()),
                            nx: Some(nx),
                            ny: Some(ny),
                            to_nx: None,
                            to_ny: None,
                            label: click_label.into(),
                            detail: req.target_app.clone(),
                            button: Some(btn_str.into()),
                            count: Some(count),
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1100,
                            timestamp: now_unix_ms(),
                        },
                    );
                    let mod_suffix = if req.modifiers.is_empty() {
                        String::new()
                    } else {
                        format!(" modifiers=[{}]", req.modifiers.join("+"))
                    };
                    HostDesktopActionResponse::ok_text(format!(
                        "Clicked ({nx:.3}, {ny:.3}) on display \"{target_disp}\" count={count}{mod_suffix}{verify_note}"
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "hover" => {
            let (target_disp, nx, ny) = if let Some(mid) = req.mark_id {
                let Some(mark) = lookup_som_mark(ctx, mid) else {
                    return HostDesktopActionResponse::err_text(
                        "mark_not_found",
                        format!(
                            "Set-of-Mark id [{mid}] not found or expired. Call desktop_screenshot with annotate=true first."
                        ),
                    );
                };
                (mark.display_id, mark.nx, mark.ny)
            } else {
                let (Some(nx), Some(ny)) = (req.nx, req.ny) else {
                    return HostDesktopActionResponse::err_text(
                        "invalid_params",
                        "hover requires normalized coordinates (nx, ny) in [0, 1] or a valid markId.",
                    );
                };
                let disp = resolve_action_display_id(
                    ctx,
                    req.display_id.as_deref(),
                    req.target_app.as_deref(),
                );
                (disp, nx, ny)
            };
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            remember_display_id(ctx, &target_disp);
            let coord = DisplayNormalizedCoord {
                display_id: target_disp.clone(),
                nx,
                ny,
            };
            ctx.kill_switch.arm_for_acting();
            let res = ctx.platform.hover(&coord);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    if let Ok(pos) = ctx.platform.get_cursor_position() {
                        ctx.takeover.record_ai_cursor(pos);
                    }
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("hover"),
                            kind: "hover".into(),
                            display_id: Some(target_disp.clone()),
                            nx: Some(nx),
                            ny: Some(ny),
                            to_nx: None,
                            to_ny: None,
                            label: "Hover".into(),
                            detail: req.target_app.clone(),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1000,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Hovered ({nx:.3}, {ny:.3}) on display \"{target_disp}\""
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "drag" => {
            let mut from_disp_opt: Option<String> = None;
            let (fx, fy) = if let Some(mid) = req.from_mark_id {
                let Some(mark) = lookup_som_mark(ctx, mid) else {
                    return HostDesktopActionResponse::err_text(
                        "mark_not_found",
                        format!(
                            "Set-of-Mark fromMarkId [{mid}] not found or expired. Call desktop_screenshot with annotate=true first."
                        ),
                    );
                };
                from_disp_opt = Some(mark.display_id);
                (mark.nx, mark.ny)
            } else {
                let (Some(fx), Some(fy)) = (req.from_nx.or(req.nx), req.from_ny.or(req.ny)) else {
                    return HostDesktopActionResponse::err_text(
                        "invalid_params",
                        "drag requires start coordinates (fromNx, fromNy) or fromMarkId.",
                    );
                };
                (fx, fy)
            };
            let mut to_disp_opt: Option<String> = None;
            let (tx, ty) = if let Some(mid) = req.to_mark_id {
                let Some(mark) = lookup_som_mark(ctx, mid) else {
                    return HostDesktopActionResponse::err_text(
                        "mark_not_found",
                        format!(
                            "Set-of-Mark toMarkId [{mid}] not found or expired. Call desktop_screenshot with annotate=true first."
                        ),
                    );
                };
                to_disp_opt = Some(mark.display_id);
                (mark.nx, mark.ny)
            } else {
                let (Some(tx), Some(ty)) = (req.to_nx, req.to_ny) else {
                    return HostDesktopActionResponse::err_text(
                        "invalid_params",
                        "drag requires end coordinates (toNx, toNy) or toMarkId.",
                    );
                };
                (tx, ty)
            };
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            let target_disp = from_disp_opt.clone().unwrap_or_else(|| {
                resolve_action_display_id(ctx, req.display_id.as_deref(), req.target_app.as_deref())
            });
            let end_disp = to_disp_opt.unwrap_or_else(|| target_disp.clone());
            remember_display_id(ctx, &end_disp);
            let from_coord = DisplayNormalizedCoord {
                display_id: target_disp.clone(),
                nx: fx,
                ny: fy,
            };
            let to_coord = DisplayNormalizedCoord {
                display_id: end_disp,
                nx: tx,
                ny: ty,
            };
            let btn_str = match req.button.as_deref().unwrap_or("left") {
                "right" => "right",
                "middle" => "middle",
                _ => "left",
            };
            let btn = match btn_str {
                "right" => MouseButton::Right,
                "middle" => MouseButton::Middle,
                _ => MouseButton::Left,
            };
            let duration_ms = req.duration_ms.unwrap_or(360).clamp(120, 2000);
            let before_patch = if is_screen_vision_paused(ctx) {
                None
            } else {
                ctx.platform
                    .capture_local_patch(&to_coord, 56)
                    .ok()
                    .flatten()
            };
            ctx.kill_switch.arm_for_acting();
            let res = ctx
                .platform
                .drag(&from_coord, &to_coord, btn, &req.modifiers, duration_ms);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    if let Ok(pos) = ctx.platform.get_cursor_position() {
                        ctx.takeover.record_ai_cursor(pos);
                    }
                    let verify_note = verify_post_action_visual_change(
                        ctx,
                        &to_coord,
                        56,
                        before_patch,
                        "drag destination",
                    );
                    let same_display = from_coord.display_id == to_coord.display_id;
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("drag"),
                            kind: "drag".into(),
                            display_id: Some(target_disp.clone()),
                            nx: Some(fx),
                            ny: Some(fy),
                            to_nx: if same_display { Some(tx) } else { None },
                            to_ny: if same_display { Some(ty) } else { None },
                            label: "Drag".into(),
                            detail: req.target_app.clone(),
                            button: Some(btn_str.into()),
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: (duration_ms as u32 + 750).clamp(900, 2400),
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Dragged ({fx:.3}, {fy:.3}) -> ({tx:.3}, {ty:.3}) on display \"{target_disp}\"{verify_note}"
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "type" => {
            let text = req.text.unwrap_or_default();
            if text.is_empty() {
                return HostDesktopActionResponse::err_text(
                    "invalid_params",
                    "type requires non-empty text.",
                );
            }
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            let type_mode = TypeTextMode::from_opt_str(req.mode.as_deref());
            ctx.kill_switch.arm_for_acting();
            let char_count = text.chars().count();
            let res = ctx.platform.type_text_with_mode(&text, type_mode);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    let target_disp = resolve_action_display_id(
                        ctx,
                        req.display_id.as_deref(),
                        req.target_app.as_deref(),
                    );
                    // Never expose raw typed plaintext in the screen overlay (privacy guard)
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("type"),
                            kind: "type".into(),
                            display_id: Some(target_disp),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: format!("{char_count} chars"),
                            detail: req.target_app.clone(),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1350,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!(
                        "Typed {char_count} characters into active window."
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "hotkey" => {
            let key = req.key.unwrap_or_default();
            if key.trim().is_empty() {
                return HostDesktopActionResponse::err_text(
                    "invalid_params",
                    "hotkey requires key name (e.g. 'c', 'return', 'space').",
                );
            }
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            let repeat = req.repeat.unwrap_or(1).clamp(1, 20);
            ctx.kill_switch.arm_for_acting();
            let res = ctx
                .platform
                .press_hotkey_repeat(&req.modifiers, &key, repeat);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    if ctx.platform.platform_name() != "mock" {
                        std::thread::sleep(std::time::Duration::from_millis(180));
                    }
                    let target_disp = resolve_action_display_id(
                        ctx,
                        req.display_id.as_deref(),
                        req.target_app.as_deref(),
                    );
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("hotkey"),
                            kind: "hotkey".into(),
                            display_id: Some(target_disp),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: format_hotkey_display(&req.modifiers, &key),
                            detail: req.target_app.clone(),
                            button: None,
                            count: Some(repeat),
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1450,
                            timestamp: now_unix_ms(),
                        },
                    );
                    let repeat_suffix = if repeat > 1 {
                        format!(" (x{repeat})")
                    } else {
                        String::new()
                    };
                    HostDesktopActionResponse::ok_text(format!(
                        "Pressed hotkey: {}{}{}",
                        if req.modifiers.is_empty() {
                            String::new()
                        } else {
                            format!("{}+", req.modifiers.join("+"))
                        },
                        key,
                        repeat_suffix
                    ))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "scroll" => {
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, req.target_app.as_deref()) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            let resolved_target = resolve_target_window(
                &*ctx.platform,
                req.target_app.as_deref(),
                req.app_id.as_deref(),
            );
            let mut target_disp = resolve_action_display_id(
                ctx,
                req.display_id.as_deref(),
                req.target_app.as_deref(),
            );
            // Always aim scroll events inside the target window's scrollable content area
            // when explicit (nx, ny) are omitted — on macOS, wheel events route strictly to
            // whichever window sits under the cursor pointer, NOT the focused window.
            let coord = match (req.nx, req.ny) {
                (Some(nx), Some(ny)) => DisplayNormalizedCoord {
                    display_id: target_disp.clone(),
                    nx: nx.clamp(0.0, 1.0),
                    ny: ny.clamp(0.0, 1.0),
                },
                _ => ctx
                    .platform
                    .resolve_target_window_center(resolved_target.as_ref())
                    .unwrap_or_else(|| DisplayNormalizedCoord {
                        display_id: target_disp.clone(),
                        nx: 0.5,
                        ny: 0.56,
                    }),
            };
            target_disp = coord.display_id.clone();
            remember_display_id(ctx, &target_disp);

            let dx = req.delta_x.unwrap_or(0);
            let dy = req.delta_y.unwrap_or(-16);
            ctx.kill_switch.arm_for_acting();
            let res = ctx.platform.scroll(Some(&coord), dx, dy);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(()) => {
                    if let Ok(pos) = ctx.platform.get_cursor_position() {
                        ctx.takeover.record_ai_cursor(pos);
                    }
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("scroll"),
                            kind: "scroll".into(),
                            display_id: Some(target_disp),
                            nx: Some(coord.nx),
                            ny: Some(coord.ny),
                            to_nx: None,
                            to_ny: None,
                            label: if dy < 0 {
                                "Scroll Down".into()
                            } else if dy > 0 {
                                "Scroll Up".into()
                            } else if dx < 0 {
                                "Scroll Right".into()
                            } else {
                                "Scroll Left".into()
                            },
                            detail: req.target_app.clone(),
                            button: None,
                            count: None,
                            delta_x: Some(dx),
                            delta_y: Some(dy),
                            duration_ms: 1100,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!("Scrolled dx={dx}, dy={dy}"))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "window_manage" => {
            let target_hint = req.app_name.as_deref().or(req.target_app.as_deref());
            if let Err((code, msg)) = ensure_safe_for_injection(ctx, target_hint) {
                return HostDesktopActionResponse::err_text(code, msg);
            }
            let target_ref =
                resolve_target_window(&*ctx.platform, target_hint, req.app_id.as_deref());
            let preset = req
                .layout
                .as_deref()
                .map(WindowLayoutPreset::from_str_loose)
                .unwrap_or_else(|| {
                    if req.region.is_some() {
                        WindowLayoutPreset::Custom
                    } else if req
                        .display_id
                        .as_deref()
                        .is_some_and(|d| !d.trim().is_empty())
                    {
                        WindowLayoutPreset::NextDisplay
                    } else {
                        WindowLayoutPreset::Maximize
                    }
                });
            let rect = req.region.map(|r| {
                let n = r.normalized();
                (n.nx, n.ny, n.width, n.height)
            });
            let spec = WindowManageSpec {
                preset,
                display_id: req.display_id.clone(),
                rect,
            };
            ctx.kill_switch.arm_for_acting();
            let res = ctx
                .platform
                .manage_window_layout(target_ref.as_ref(), &spec);
            ctx.kill_switch.disarm_when_idle();
            match res {
                Ok(summary) => {
                    if let Some(ref did) = req.display_id {
                        remember_display_id(ctx, did);
                    }
                    HostDesktopActionResponse::ok_text(summary)
                }
                Err(e) => format_platform_err(e),
            }
        }
        "memory_save" => {
            let content = req
                .content
                .as_deref()
                .or(req.text.as_deref())
                .unwrap_or("")
                .trim();
            if content.is_empty() {
                return HostDesktopActionResponse::err_text(
                    "invalid_params",
                    "Missing memory content to save.",
                );
            }
            let category = req.category.as_deref().unwrap_or("preference");
            let saved = match ctx.user_memories.write() {
                Ok(mut guard) => {
                    match upsert_memory_item(
                        &mut guard,
                        req.memory_id.as_deref(),
                        category,
                        content,
                    ) {
                        Ok(item) => {
                            if let Some(path) = ctx.memory_file_path.as_deref() {
                                if let Err(err) = save_user_memories_to_path(path, &guard) {
                                    return HostDesktopActionResponse::err_text("io_error", err);
                                }
                            }
                            item
                        }
                        Err(err) => {
                            return HostDesktopActionResponse::err_text("invalid_memory", err);
                        }
                    }
                }
                Err(err) => {
                    return HostDesktopActionResponse::err_text(
                        "lock_error",
                        format!("Memory store lock poisoned: {err}"),
                    );
                }
            };
            if let Some(cb) = &ctx.on_memories_updated {
                cb();
            }
            HostDesktopActionResponse::ok_text(format!(
                "Saved user memory [{}] ({}): {}",
                saved.id, saved.category, saved.content
            ))
        }
        "memory_delete" => {
            let target_id = req.memory_id.as_deref();
            let query = req.query.as_deref().or(req.content.as_deref());
            if target_id.map(str::trim).is_none_or(str::is_empty)
                && query.map(str::trim).is_none_or(str::is_empty)
            {
                return HostDesktopActionResponse::err_text(
                    "invalid_params",
                    "Provide either memoryId or query to delete a user memory.",
                );
            }
            let removed = match ctx.user_memories.write() {
                Ok(mut guard) => {
                    let count = delete_memory_item(&mut guard, target_id, query);
                    if count > 0 {
                        if let Some(path) = ctx.memory_file_path.as_deref() {
                            if let Err(err) = save_user_memories_to_path(path, &guard) {
                                return HostDesktopActionResponse::err_text("io_error", err);
                            }
                        }
                    }
                    count
                }
                Err(err) => {
                    return HostDesktopActionResponse::err_text(
                        "lock_error",
                        format!("Memory store lock poisoned: {err}"),
                    );
                }
            };
            if removed > 0 {
                if let Some(cb) = &ctx.on_memories_updated {
                    cb();
                }
                HostDesktopActionResponse::ok_text(format!(
                    "Deleted {removed} user memory item(s)."
                ))
            } else {
                HostDesktopActionResponse::ok_text("No matching user memory item found.")
            }
        }
        other => HostDesktopActionResponse::err_text(
            "unknown_action",
            format!("Unsupported host desktop action: {other}"),
        ),
    }
}
