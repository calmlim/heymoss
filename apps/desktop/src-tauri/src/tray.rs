use tauri::image::Image as TauriImage;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Emitter, Manager};

use crate::platform::traits::TrayIconStyle;
use crate::window_layout::{hide_action_overlay, hide_ambient_stage_window, toggle_window_visibility};
use crate::AppRuntimeState;

pub(crate) const TRAY_ICON_TEMPLATE_PNG: &[u8] = include_bytes!("../icons/tray-template.png");
pub(crate) const TRAY_ICON_COLOR_PNG: &[u8] = include_bytes!("../icons/tray-color.png");

pub(crate) struct TrayLabels {
    pub(crate) toggle_orb: &'static str,
    command_bar: &'static str,
    start_voice: &'static str,
    settings: &'static str,
    pub(crate) emergency_stop: &'static str,
    pub(crate) quit: &'static str,
}

pub(crate) fn resolve_tray_labels(language: &str) -> TrayLabels {
    let lower = language.trim().to_ascii_lowercase();
    if lower.starts_with("en") {
        TrayLabels {
            toggle_orb: "Show / Hide Companion",
            command_bar: "Quick Command Bar",
            start_voice: "Start Voice Turn",
            settings: "Settings...",
            emergency_stop: "Emergency Stop (Kill Switch)",
            quit: "Quit HeyMoss",
        }
    } else if lower.starts_with("ja") {
        TrayLabels {
            toggle_orb: "コンパニオンを表示 / 非表示",
            command_bar: "クイックコマンド",
            start_voice: "音声入力を開始",
            settings: "設定...",
            emergency_stop: "緊急停止（Kill Switch）",
            quit: "HeyMoss を終了",
        }
    } else {
        TrayLabels {
            toggle_orb: "显示 / 隐藏悬浮灵体",
            command_bar: "呼出快捷指令窗",
            start_voice: "开始语音对话",
            settings: "打开设置中心",
            emergency_stop: "紧急停止（Kill Switch）",
            quit: "退出 HeyMoss",
        }
    }
}

pub(crate) fn setup_system_tray(
    app: &tauri::App,
    style: TrayIconStyle,
    language: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let labels = resolve_tray_labels(language);

    let toggle_orb_item = MenuItem::with_id(
        app,
        "tray_toggle_orb",
        labels.toggle_orb,
        true,
        None::<&str>,
    )?;
    let cmd_bar_item = MenuItem::with_id(
        app,
        "tray_command_bar",
        labels.command_bar,
        true,
        None::<&str>,
    )?;
    let start_voice_item = MenuItem::with_id(
        app,
        "tray_start_voice",
        labels.start_voice,
        true,
        None::<&str>,
    )?;
    let sep_top = PredefinedMenuItem::separator(app)?;
    let settings_item =
        MenuItem::with_id(app, "tray_settings", labels.settings, true, None::<&str>)?;
    let stop_item = MenuItem::with_id(
        app,
        "tray_emergency_stop",
        labels.emergency_stop,
        true,
        None::<&str>,
    )?;
    let sep_bottom = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "tray_quit", labels.quit, true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &toggle_orb_item,
            &cmd_bar_item,
            &start_voice_item,
            &sep_top,
            &settings_item,
            &stop_item,
            &sep_bottom,
            &quit_item,
        ],
    )?;

    let is_template = style == TrayIconStyle::MonochromeTemplate;
    let icon_bytes = if is_template {
        TRAY_ICON_TEMPLATE_PNG
    } else {
        TRAY_ICON_COLOR_PNG
    };
    let tray_icon = TauriImage::from_bytes(icon_bytes)?;

    let mut builder = TrayIconBuilder::with_id("heymoss-main-tray");
    builder = if is_template {
        builder.icon_templated(tray_icon)
    } else {
        builder.icon(tray_icon)
    };

    builder
        .tooltip("HeyMoss")
        .menu(&menu)
        .show_menu_on_left_click(is_template)
        .on_menu_event(|app_handle, event| match event.id().as_ref() {
            "tray_toggle_orb" => {
                if let Some(orb) = app_handle.get_webview_window("orb") {
                    if orb.is_visible().unwrap_or(false) {
                        let _ = orb.hide();
                    } else {
                        let _ = orb.unminimize();
                        let _ = orb.show();
                    }
                }
            }
            "tray_command_bar" => {
                let _ = toggle_window_visibility(app_handle, "command-bar");
            }
            "tray_start_voice" => {
                if let Some(orb) = app_handle.get_webview_window("orb") {
                    let _ = orb.unminimize();
                    let _ = orb.show();
                }
                if let Some(cmd) = app_handle.get_webview_window("command-bar") {
                    let _ = cmd.hide();
                }
                let _ = app_handle.emit("heymoss://start-voice", ());
            }
            "tray_settings" => {
                if let Some(settings) = app_handle.get_webview_window("settings") {
                    let _ = settings.unminimize();
                    let _ = settings.show();
                    let _ = settings.set_focus();
                }
            }
            "tray_emergency_stop" => {
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    let state = handle.state::<AppRuntimeState>();
                    state.kill_switch.trigger_emergency_stop();
                    state.takeover.reset();
                    hide_action_overlay(&handle, &state.overlay_hide_gen);
                    hide_ambient_stage_window(&handle);
                    state.sidecar.emergency_stop().await;
                    let _ = handle.emit("heymoss://orb-state", "idle");
                    let _ = handle.emit(
                        "heymoss://hud-notice",
                        "已触发硬件级急停（Kill Switch），所有操控与在途流式任务已熔断。",
                    );
                });
            }
            "tray_quit" => {
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    let state = handle.state::<AppRuntimeState>();
                    state.sidecar.emergency_stop().await;
                    handle.exit(0);
                });
            }
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| {
            if !is_template {
                if let TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                } = event
                {
                    let app_handle = tray.app_handle();
                    if let Some(orb) = app_handle.get_webview_window("orb") {
                        let _ = orb.unminimize();
                        let _ = orb.show();
                        let _ = orb.set_focus();
                    }
                }
            }
        })
        .build(app)?;

    Ok(())
}
