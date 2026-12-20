use base64::Engine as _;

use crate::platform::image_annotator::{annotate_som_jpeg, build_som_marks, NormalizedRegion};
use crate::platform::traits::{ExternalWindowRef, MediaAction, PlatformError};

use super::{
    emit_overlay, format_platform_err, is_screen_vision_paused, next_overlay_id, now_unix_ms,
    remember_display_id, resolve_target_window, ActionOverlayEvent, HostBridgeContext,
    HostDesktopActionRequest, HostDesktopActionResponse,
};

pub(super) fn is_perception_or_utility_action(action: &str) -> bool {
    matches!(
        action,
        "list_windows"
            | "screenshot"
            | "inspect_ui"
            | "list_apps"
            | "ocr_screen"
            | "media_control"
            | "clipboard_read"
            | "clipboard_write"
            | "wait"
    )
}

pub(super) fn execute_perception_or_utility_action(
    ctx: &HostBridgeContext,
    req: HostDesktopActionRequest,
    blacklist: &[String],
) -> HostDesktopActionResponse {
    match req.action.as_str() {
        "list_windows" => {
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; window listing redacted.",
                );
            }
            match ctx.platform.list_visible_windows(10) {
                Ok(wins) => {
                    let lines: Vec<String> = wins
                        .into_iter()
                        .filter(|w| {
                            let ln = w.app_name.to_lowercase();
                            !blacklist
                                .iter()
                                .any(|b| !b.is_empty() && ln.contains(&b.to_lowercase()))
                        })
                        .enumerate()
                        .map(|(i, w)| {
                            let ext = ExternalWindowRef {
                                app_id: w.app_id.clone(),
                                app_name: w.app_name.clone(),
                                window_title: w.window_title.clone(),
                                pid: w.pid.unwrap_or(0),
                            };
                            let disp = ctx.platform.resolve_display_for_target(Some(&ext));
                            if w.window_title.is_empty() {
                                format!("{}. {} [display: {}]", i + 1, w.app_name, disp)
                            } else {
                                format!(
                                    "{}. {} — {} [display: {}]",
                                    i + 1,
                                    w.app_name,
                                    w.window_title,
                                    disp
                                )
                            }
                        })
                        .collect();
                    HostDesktopActionResponse::ok_text(if lines.is_empty() {
                        "No visible external windows detected.".into()
                    } else {
                        lines.join("\n")
                    })
                }
                Err(e) => format_platform_err(e),
            }
        }
        "screenshot" => {
            if is_screen_vision_paused(ctx) {
                return HostDesktopActionResponse::err_text(
                    "screen_vision_paused",
                    "Screen vision is currently paused (No-Screen-Capture Privacy Shield). Turn it off from the orb menu or Settings -> Security to allow screenshots.",
                );
            }
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; screenshot capture blocked.",
                );
            }
            let max_dim = req
                .max_dimension_px
                .or_else(|| {
                    ctx.config
                        .read()
                        .ok()
                        .map(|c| c.cost_policy.max_image_dimension_px)
                })
                .unwrap_or(1024)
                .clamp(640, 1600);
            let target_disp_opt: Option<String> = req
                .display_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    let app_hint = req.app_name.as_deref().or(req.target_app.as_deref());
                    app_hint.and_then(|name| {
                        resolve_target_window(&*ctx.platform, Some(name), req.app_id.as_deref())
                            .map(|t| ctx.platform.resolve_display_for_target(Some(&t)))
                    })
                });
            let region_norm = req.region.map(NormalizedRegion::normalized);
            let capture_res = match region_norm {
                Some(reg) => {
                    ctx.platform
                        .capture_display_region(max_dim, target_disp_opt.as_deref(), reg)
                }
                None => ctx
                    .platform
                    .capture_display_screen(max_dim, target_disp_opt.as_deref()),
            };
            match capture_res {
                Ok(mut frame) => {
                    let disp = if frame.display_id.is_empty() {
                        "main".to_string()
                    } else {
                        frame.display_id.clone()
                    };
                    remember_display_id(ctx, &disp);

                    let mut som_index_lines: Vec<String> = Vec::new();
                    if req.annotate.unwrap_or(false) {
                        let ui_nodes = resolve_target_window(
                            &*ctx.platform,
                            req.app_name.as_deref().or(req.target_app.as_deref()),
                            req.app_id.as_deref(),
                        )
                        .and_then(|t| ctx.platform.get_window_ui_tree(&t, 4).ok())
                        .map(|tree| tree.nodes)
                        .unwrap_or_default();

                        let in_region_ui_count = ui_nodes
                            .iter()
                            .filter(|n| {
                                (n.bounds.display_id.is_empty() || n.bounds.display_id == disp)
                                    && region_norm
                                        .is_none_or(|r| r.contains_point(n.bounds.nx, n.bounds.ny))
                            })
                            .count();

                        let ocr_blocks = if in_region_ui_count < 6 {
                            ctx.platform
                                .ocr_display_screen(
                                    req.language.as_deref().unwrap_or("zh-Hans"),
                                    Some(&disp),
                                )
                                .map(|r| r.blocks)
                                .unwrap_or_default()
                        } else {
                            Vec::new()
                        };

                        let marks = build_som_marks(&disp, &ui_nodes, &ocr_blocks, region_norm, 48);
                        if !marks.is_empty() {
                            if let Ok(raw_bytes) =
                                base64::engine::general_purpose::STANDARD.decode(&frame.base64_data)
                            {
                                if let Ok((annotated_bytes, aw, ah)) =
                                    annotate_som_jpeg(&raw_bytes, &marks, region_norm)
                                {
                                    frame.base64_data = base64::engine::general_purpose::STANDARD
                                        .encode(annotated_bytes);
                                    frame.mime_type = "image/jpeg".into();
                                    frame.width = aw;
                                    frame.height = ah;
                                }
                            }
                            if let Ok(mut cache) = ctx.som_marks.write() {
                                cache.store(marks.clone());
                            }
                            som_index_lines = marks
                                .iter()
                                .map(|m| {
                                    format!(
                                        "[{}] {} \"{}\" ({:.3}, {:.3})",
                                        m.id, m.role, m.label, m.nx, m.ny
                                    )
                                })
                                .collect();
                        }
                    }

                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("screen"),
                            kind: "inspect".into(),
                            display_id: Some(disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: "Screen Capture".into(),
                            detail: Some(format!("{}×{} ({disp})", frame.width, frame.height)),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1000,
                            timestamp: now_unix_ms(),
                        },
                    );
                    let region_note = match region_norm {
                        Some(r) => format!(
                            " zoomed region nx=[{:.3}..{:.3}] ny=[{:.3}..{:.3}] (use full-screen coords: full_nx = {:.3} + crop_x * {:.3}, full_ny = {:.3} + crop_y * {:.3})",
                            r.nx,
                            r.nx + r.width,
                            r.ny,
                            r.ny + r.height,
                            r.nx,
                            r.width,
                            r.ny,
                            r.height,
                        ),
                        None => String::new(),
                    };
                    let mut output = format!(
                        "Captured compressed screen on display \"{disp}\" ({}x{}, {}).{region_note}",
                        frame.width, frame.height, frame.mime_type
                    );
                    if !som_index_lines.is_empty() {
                        output.push_str("\nSet-of-Mark targets (pass `markId` to desktop_click / desktop_hover / desktop_drag):\n");
                        output.push_str(&som_index_lines.join("\n"));
                    }
                    HostDesktopActionResponse {
                        ok: true,
                        output,
                        error_code: None,
                        image_base64: Some(frame.base64_data),
                        image_mime_type: Some(frame.mime_type),
                        width: Some(frame.width),
                        height: Some(frame.height),
                    }
                }
                Err(e) => format_platform_err(e),
            }
        }
        "inspect_ui" => {
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; UI tree inspection blocked.",
                );
            }
            let Some(target) = resolve_target_window(
                &*ctx.platform,
                req.app_name.as_deref().or(req.target_app.as_deref()),
                req.app_id.as_deref(),
            ) else {
                return HostDesktopActionResponse::err_text(
                    "no_target",
                    "No active external application window found to inspect.",
                );
            };

            match ctx
                .platform
                .get_window_ui_tree(&target, req.max_depth.unwrap_or(14))
            {
                Ok(tree) => {
                    let disp = if tree.display_id.is_empty() {
                        "main".to_string()
                    } else {
                        tree.display_id.clone()
                    };
                    remember_display_id(ctx, &disp);
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("inspect"),
                            kind: "inspect".into(),
                            display_id: Some(disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: tree.target_app.clone(),
                            detail: Some(format!("{} UI nodes", tree.nodes.len())),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1100,
                            timestamp: now_unix_ms(),
                        },
                    );
                    let mut lines = vec![format!(
                        "Target App: {} (Display: {}, Title: {}, Nodes: {})",
                        tree.target_app,
                        disp,
                        if target.window_title.is_empty() {
                            "N/A"
                        } else {
                            &target.window_title
                        },
                        tree.nodes.len()
                    )];
                    for (i, n) in tree.nodes.iter().take(120).enumerate() {
                        lines.push(format!(
                            "[{}] {} \"{}\" ({:.3}, {:.3})",
                            i + 1,
                            n.role,
                            n.label,
                            n.bounds.nx,
                            n.bounds.ny
                        ));
                    }
                    if !tree.web_text_excerpt.trim().is_empty() {
                        lines.push("--- WEB PAGE TEXT EXCERPT ---".into());
                        lines.push(tree.web_text_excerpt);
                    }
                    HostDesktopActionResponse::ok_text(lines.join("\n"))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "list_apps" => match ctx.platform.list_installed_apps() {
            Ok(apps) => {
                let filter = req.query.as_deref().unwrap_or("").trim().to_lowercase();
                let mut lines: Vec<String> = Vec::new();
                for app in apps {
                    let match_ok = filter.is_empty()
                        || app.name.to_lowercase().contains(&filter)
                        || app.localized_name.to_lowercase().contains(&filter)
                        || app.bundle_id.to_lowercase().contains(&filter);
                    if match_ok {
                        if !app.localized_name.is_empty()
                            && !app.localized_name.eq_ignore_ascii_case(&app.name)
                        {
                            lines.push(format!("{} ({})", app.name, app.localized_name));
                        } else {
                            lines.push(app.name);
                        }
                        if lines.len() >= 100 {
                            break;
                        }
                    }
                }
                HostDesktopActionResponse::ok_text(if lines.is_empty() {
                    "No matching installed applications found.".into()
                } else {
                    lines.join("\n")
                })
            }
            Err(e) => format_platform_err(e),
        },
        "ocr_screen" => {
            if is_screen_vision_paused(ctx) {
                return HostDesktopActionResponse::err_text(
                    "screen_vision_paused",
                    "Screen vision is currently paused (No-Screen-Capture Privacy Shield). Turn it off from the orb menu or Settings -> Security to allow screen OCR.",
                );
            }
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; screen OCR blocked.",
                );
            }
            let lang = req
                .language
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("zh-Hans");
            let target_disp_opt: Option<String> = req
                .display_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .or_else(|| {
                    let app_hint = req.app_name.as_deref().or(req.target_app.as_deref());
                    app_hint.and_then(|name| {
                        resolve_target_window(&*ctx.platform, Some(name), req.app_id.as_deref())
                            .map(|t| ctx.platform.resolve_display_for_target(Some(&t)))
                    })
                });
            match ctx
                .platform
                .ocr_display_screen(lang, target_disp_opt.as_deref())
            {
                Ok(res) => {
                    let disp = if res.display_id.is_empty() {
                        "main".to_string()
                    } else {
                        res.display_id.clone()
                    };
                    remember_display_id(ctx, &disp);
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("ocr"),
                            kind: "inspect".into(),
                            display_id: Some(disp.clone()),
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: "Screen OCR".into(),
                            detail: Some(format!(
                                "{} blocks · {}ms",
                                res.blocks.len(),
                                res.latency_ms
                            )),
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1100,
                            timestamp: now_unix_ms(),
                        },
                    );
                    let filter = req.query.as_deref().unwrap_or("").trim().to_lowercase();
                    let mut lines = vec![format!(
                        "OCR Engine: {} (Display: {}, {} blocks in {}ms). Format: \"text\" (nx, ny)",
                        res.engine,
                        disp,
                        res.blocks.len(),
                        res.latency_ms
                    )];
                    for b in res.blocks {
                        if !filter.is_empty() && !b.text.to_lowercase().contains(&filter) {
                            continue;
                        }
                        lines.push(format!(
                            "\"{}\" ({:.3}, {:.3})",
                            b.text, b.bounds.nx, b.bounds.ny
                        ));
                    }
                    HostDesktopActionResponse::ok_text(lines.join("\n"))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "media_control" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            let raw_cmd = req
                .media_action
                .as_deref()
                .or(req.key.as_deref())
                .unwrap_or("play_pause")
                .trim()
                .to_lowercase();
            let parsed = match raw_cmd.as_str() {
                "play" | "pause" | "play_pause" | "toggle" => MediaAction::PlayPause,
                "next" | "next_track" | "skip" => MediaAction::Next,
                "previous" | "prev" | "prev_track" => MediaAction::Previous,
                "volume_up" | "vol_up" => MediaAction::VolumeUp,
                "volume_down" | "vol_down" => MediaAction::VolumeDown,
                "mute" => MediaAction::Mute,
                other => {
                    return HostDesktopActionResponse::err_text(
                        "invalid_params",
                        format!("Unsupported media_action: {other}"),
                    );
                }
            };
            match ctx.platform.media_control(parsed) {
                Ok(()) => {
                    let label = match parsed {
                        MediaAction::PlayPause => "⏯ Play / Pause",
                        MediaAction::Next => "⏭ Next Track",
                        MediaAction::Previous => "⏮ Previous Track",
                        MediaAction::VolumeUp => "🔊 Volume Up",
                        MediaAction::VolumeDown => "🔉 Volume Down",
                        MediaAction::Mute => "🔇 Mute",
                    };
                    emit_overlay(
                        ctx,
                        ActionOverlayEvent {
                            id: next_overlay_id("media"),
                            kind: "hotkey".into(),
                            display_id: None,
                            nx: None,
                            ny: None,
                            to_nx: None,
                            to_ny: None,
                            label: label.into(),
                            detail: None,
                            button: None,
                            count: None,
                            delta_x: None,
                            delta_y: None,
                            duration_ms: 1200,
                            timestamp: now_unix_ms(),
                        },
                    );
                    HostDesktopActionResponse::ok_text(format!("Executed media control: {raw_cmd}"))
                }
                Err(e) => format_platform_err(e),
            }
        }
        "clipboard_read" => {
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; clipboard read blocked.",
                );
            }
            match ctx.platform.read_clipboard() {
                Ok(text) => {
                    HostDesktopActionResponse::ok_text(text.chars().take(8000).collect::<String>())
                }
                Err(e) => format_platform_err(e),
            }
        }
        "clipboard_write" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            if ctx.platform.is_privacy_locked(blacklist).unwrap_or(false) {
                return HostDesktopActionResponse::err_text(
                    "privacy_locked",
                    "Privacy blacklist app is active; clipboard write blocked.",
                );
            }
            let text = req.text.unwrap_or_default();
            match ctx.platform.write_clipboard(&text) {
                Ok(()) => HostDesktopActionResponse::ok_text(format!(
                    "Copied {} characters to clipboard.",
                    text.chars().count()
                )),
                Err(e) => format_platform_err(e),
            }
        }
        "wait" => {
            if ctx.kill_switch.is_locked() {
                return HostDesktopActionResponse::err_text(
                    "kill_switch",
                    PlatformError::KillSwitchEngaged.to_string(),
                );
            }
            let ms = req.duration_ms.unwrap_or(800).clamp(100, 5000);
            if ctx.platform.platform_name() != "mock" {
                let mut elapsed = 0u64;
                while elapsed < ms {
                    if ctx.kill_switch.is_locked() {
                        return HostDesktopActionResponse::err_text(
                            "kill_switch",
                            PlatformError::KillSwitchEngaged.to_string(),
                        );
                    }
                    let slice = (ms - elapsed).min(100);
                    std::thread::sleep(std::time::Duration::from_millis(slice));
                    elapsed += slice;
                }
            }
            HostDesktopActionResponse::ok_text(format!("Waited {ms}ms for UI to settle."))
        }
        other => HostDesktopActionResponse::err_text(
            "unknown_action",
            format!("Unsupported perception action: {other}"),
        ),
    }
}
