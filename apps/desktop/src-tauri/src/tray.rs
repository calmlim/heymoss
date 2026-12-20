use tauri::image::Image as TauriImage;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::config::resolve_effective_ui_language;
use crate::platform::traits::TrayIconStyle;
use crate::window_layout::{
    hide_action_overlay, hide_ambient_stage_window, toggle_window_visibility,
};
use crate::AppRuntimeState;

pub(crate) const TRAY_ID: &str = "heymoss-main-tray";
pub(crate) const TRAY_ICON_TEMPLATE_PNG: &[u8] = include_bytes!("../icons/tray-template.png");
pub(crate) const TRAY_ICON_COLOR_PNG: &[u8] = include_bytes!("../icons/tray-color.png");

pub(crate) struct TrayLabels {
    pub(crate) toggle_orb: &'static str,
    command_bar: &'static str,
    start_voice: &'static str,
    settings: &'static str,
    pub(crate) emergency_stop: &'static str,
    pub(crate) quit: &'static str,
    pub(crate) settings_title: &'static str,
    pub(crate) pip_title: &'static str,
    pub(crate) emergency_stop_notice: &'static str,
}

pub(crate) fn resolve_tray_labels(language: &str) -> TrayLabels {
    let lower = language.trim().to_ascii_lowercase();
    if lower.starts_with("zh-tw") || lower.starts_with("zh-hk") || lower.starts_with("zh-hant") {
        TrayLabels {
            toggle_orb: "顯示 / 隱藏懸浮體",
            command_bar: "開啟文字指令列",
            start_voice: "開始語音對話",
            settings: "設定中心...",
            emergency_stop: "緊急停止 (2×ESC)",
            quit: "退出 HeyMoss",
            settings_title: "HeyMoss 設定中心",
            pip_title: "HeyMoss 虛擬瀏覽器",
            emergency_stop_notice: "已觸發硬體級急停，所有操控與在途任務已中止。",
        }
    } else if lower.starts_with("zh") {
        TrayLabels {
            toggle_orb: "显示 / 隐藏悬浮体",
            command_bar: "呼出文字指令条",
            start_voice: "开始语音对话",
            settings: "设置中心...",
            emergency_stop: "紧急停止 (2×ESC)",
            quit: "退出 HeyMoss",
            settings_title: "HeyMoss 设置中心",
            pip_title: "HeyMoss 虚拟浏览器",
            emergency_stop_notice: "已触发硬件级急停，所有操控与在途任务已中止。",
        }
    } else if lower.starts_with("ja") {
        TrayLabels {
            toggle_orb: "コンパニオンを表示 / 非表示",
            command_bar: "コマンドバーを開く",
            start_voice: "音声対話を開始",
            settings: "設定...",
            emergency_stop: "緊急停止 (2×ESC)",
            quit: "HeyMoss を終了",
            settings_title: "HeyMoss 設定",
            pip_title: "HeyMoss 仮想ブラウザ",
            emergency_stop_notice: "緊急停止が作動し、実行中のタスクをすべて中断しました。",
        }
    } else if lower.starts_with("ko") {
        TrayLabels {
            toggle_orb: "컴패니언 표시 / 숨기기",
            command_bar: "명령창 열기",
            start_voice: "음성 대화 시작",
            settings: "설정...",
            emergency_stop: "긴급 중지 (2×ESC)",
            quit: "HeyMoss 종료",
            settings_title: "HeyMoss 설정",
            pip_title: "HeyMoss 가상 브라우저",
            emergency_stop_notice: "긴급 중지가 작동하여 모든 실행 중인 작업을 중단했습니다.",
        }
    } else if lower.starts_with("es") {
        TrayLabels {
            toggle_orb: "Mostrar / Ocultar compañero",
            command_bar: "Abrir barra de comandos",
            start_voice: "Iniciar conversación por voz",
            settings: "Configuración...",
            emergency_stop: "Parada de emergencia (2×ESC)",
            quit: "Salir de HeyMoss",
            settings_title: "Configuración de HeyMoss",
            pip_title: "Navegador virtual HeyMoss",
            emergency_stop_notice:
                "Parada de emergencia activada. Todas las tareas activas han sido detenidas.",
        }
    } else if lower.starts_with("fr") {
        TrayLabels {
            toggle_orb: "Afficher / Masquer le compagnon",
            command_bar: "Ouvrir la barre de commandes",
            start_voice: "Démarrer la voix",
            settings: "Paramètres...",
            emergency_stop: "Arrêt d'urgence (2×ESC)",
            quit: "Quitter HeyMoss",
            settings_title: "Paramètres HeyMoss",
            pip_title: "Navigateur virtuel HeyMoss",
            emergency_stop_notice:
                "Arrêt d'urgence activé. Toutes les actions en cours ont été interrompues.",
        }
    } else if lower.starts_with("de") {
        TrayLabels {
            toggle_orb: "Begleiter ein-/ausblenden",
            command_bar: "Befehlsleiste öffnen",
            start_voice: "Spracheingabe starten",
            settings: "Einstellungen...",
            emergency_stop: "Not-Aus (2×ESC)",
            quit: "HeyMoss beenden",
            settings_title: "HeyMoss Einstellungen",
            pip_title: "HeyMoss Virtueller Browser",
            emergency_stop_notice:
                "Not-Aus ausgelöst. Alle laufenden Aktionen wurden sofort gestoppt.",
        }
    } else if lower.starts_with("pt") {
        TrayLabels {
            toggle_orb: "Mostrar / Ocultar companheiro",
            command_bar: "Abrir barra de comandos",
            start_voice: "Iniciar conversa por voz",
            settings: "Configurações...",
            emergency_stop: "Parada de emergência (2×ESC)",
            quit: "Sair do HeyMoss",
            settings_title: "Configurações do HeyMoss",
            pip_title: "Navegador virtual HeyMoss",
            emergency_stop_notice:
                "Parada de emergência acionada. Todas as tarefas ativas foram interrompidas.",
        }
    } else if lower.starts_with("ru") {
        TrayLabels {
            toggle_orb: "Показать / скрыть компаньона",
            command_bar: "Открыть командную строку",
            start_voice: "Начать голосовой ввод",
            settings: "Настройки...",
            emergency_stop: "Экстренная остановка (2×ESC)",
            quit: "Выйти из HeyMoss",
            settings_title: "Настройки HeyMoss",
            pip_title: "Виртуальный браузер HeyMoss",
            emergency_stop_notice: "Сработала экстренная остановка. Все активные задачи прерваны.",
        }
    } else if lower.starts_with("ar") {
        TrayLabels {
            toggle_orb: "إظهار / إخفاء المرافق",
            command_bar: "فتح شريط الأوامر",
            start_voice: "بدء المحادثة الصوتية",
            settings: "الإعدادات...",
            emergency_stop: "إيقاف طارئ (2×ESC)",
            quit: "إنهاء HeyMoss",
            settings_title: "إعدادات HeyMoss",
            pip_title: "متصفح HeyMoss الافتراضي",
            emergency_stop_notice: "تم تفعيل الإيقاف الطارئ وإيقاف جميع المهام الجارية.",
        }
    } else {
        // Default international fallback: English
        TrayLabels {
            toggle_orb: "Show / Hide Companion",
            command_bar: "Quick Command Bar",
            start_voice: "Start Voice Turn",
            settings: "Settings...",
            emergency_stop: "Emergency Stop (2×ESC)",
            quit: "Quit HeyMoss",
            settings_title: "HeyMoss Settings",
            pip_title: "HeyMoss Virtual Browser",
            emergency_stop_notice:
                "Emergency stop triggered. All active actions and streams were halted.",
        }
    }
}

fn build_tray_menu<R: Runtime, M: Manager<R>>(
    manager: &M,
    language: &str,
) -> Result<Menu<R>, tauri::Error> {
    let labels = resolve_tray_labels(language);

    let toggle_orb_item = MenuItem::with_id(
        manager,
        "tray_toggle_orb",
        labels.toggle_orb,
        true,
        None::<&str>,
    )?;
    let cmd_bar_item = MenuItem::with_id(
        manager,
        "tray_command_bar",
        labels.command_bar,
        true,
        None::<&str>,
    )?;
    let start_voice_item = MenuItem::with_id(
        manager,
        "tray_start_voice",
        labels.start_voice,
        true,
        None::<&str>,
    )?;
    let sep_top = PredefinedMenuItem::separator(manager)?;
    let settings_item = MenuItem::with_id(
        manager,
        "tray_settings",
        labels.settings,
        true,
        None::<&str>,
    )?;
    let stop_item = MenuItem::with_id(
        manager,
        "tray_emergency_stop",
        labels.emergency_stop,
        true,
        None::<&str>,
    )?;
    let sep_bottom = PredefinedMenuItem::separator(manager)?;
    let quit_item = MenuItem::with_id(manager, "tray_quit", labels.quit, true, None::<&str>)?;

    Menu::with_items(
        manager,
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
    )
}

/// Updates native desktop window titles whenever UI language is resolved or changed.
pub(crate) fn refresh_window_titles(app: &AppHandle, language: &str) {
    let labels = resolve_tray_labels(language);
    if let Some(settings) = app.get_webview_window("settings") {
        let _ = settings.set_title(labels.settings_title);
    }
    if let Some(pip) = app.get_webview_window("pip-stage") {
        let _ = pip.set_title(labels.pip_title);
    }
}

/// Immediately updates the OS system tray menu and native desktop window titles
/// whenever the user changes UI language (zero restart required).
pub(crate) fn refresh_tray_and_window_titles(app: &AppHandle, language: &str) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app, language) {
            let _ = tray.set_menu(Some(menu));
        }
    }
    refresh_window_titles(app, language);
}

/// Gracefully shuts down active sidecar / overlays, removes the OS tray icon
/// cleanly (preventing stale ghost tray icons on Windows), and exits the app.
pub(crate) async fn graceful_quit_app(app: &AppHandle) {
    let state = app.state::<AppRuntimeState>();
    state.kill_switch.trigger_emergency_stop();
    state.takeover.reset();
    hide_action_overlay(app, &state.overlay_hide_gen);
    hide_ambient_stage_window(app);
    state.sidecar.emergency_stop().await;
    let _ = app.remove_tray_by_id(TRAY_ID);
    app.exit(0);
}

pub(crate) fn setup_system_tray(
    app: &tauri::App,
    style: TrayIconStyle,
    language: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    let menu = build_tray_menu(app, language)?;

    let is_template = style == TrayIconStyle::MonochromeTemplate;
    let icon_bytes = if is_template {
        TRAY_ICON_TEMPLATE_PNG
    } else {
        TRAY_ICON_COLOR_PNG
    };
    let tray_icon = TauriImage::from_bytes(icon_bytes)?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID);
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
                    let lang = state
                        .config
                        .read()
                        .map(|c| c.language.clone())
                        .unwrap_or_else(|_| "en-US".into());
                    let effective_lang =
                        resolve_effective_ui_language(&lang, &state.platform.system_locale());
                    let stop_notice = resolve_tray_labels(&effective_lang).emergency_stop_notice;
                    let _ = handle.emit("heymoss://orb-state", "idle");
                    let _ = handle.emit("heymoss://hud-notice", stop_notice);
                });
            }
            "tray_quit" => {
                let handle = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    graceful_quit_app(&handle).await;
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
