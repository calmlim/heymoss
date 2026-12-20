use std::sync::atomic::Ordering as AtomicOrdering;
use std::sync::Mutex;

use super::*;

use crate::platform::mock::MockPlatform;
use crate::platform::traits::ForegroundAppInfo;

fn make_ctx(fg: ForegroundAppInfo) -> Arc<HostBridgeContext> {
    Arc::new(HostBridgeContext {
        platform: Arc::new(MockPlatform::new(fg)),
        kill_switch: Arc::new(KillSwitch::new()),
        config: Arc::new(RwLock::new(HeyMossConfig::default())),
        session_token: "a".repeat(64),
        takeover: Arc::new(TakeoverGuard::new()),
        on_overlay_event: None,
        last_perceived_display_id: RwLock::new("main".into()),
        som_marks: RwLock::new(SomMarkCache::default()),
        user_memories: Arc::new(RwLock::new(Vec::new())),
        memory_file_path: None,
        on_memories_updated: None,
    })
}

#[test]
fn takeover_guard_detects_manual_mouse_movement() {
    let guard = TakeoverGuard::new();
    guard.record_ai_cursor((500.0, 500.0));
    // Small jitter within 28px is tolerated
    assert!(guard.check_for_user_takeover((510.0, 505.0)).is_ok());
    // Manual user move > 28px immediately yields control
    assert!(matches!(
        guard.check_for_user_takeover((620.0, 500.0)),
        Err(PlatformError::UserTakeoverDetected)
    ));
}

#[test]
fn host_bridge_blocks_injection_when_kill_switch_or_privacy_blacklist_active() {
    let ctx = make_ctx(ForegroundAppInfo {
        app_id: "com.apple.Safari".into(),
        app_name: "Safari".into(),
        window_title: "Docs".into(),
        is_heymoss_self: false,
        pid: 100,
    });

    ctx.kill_switch.trigger_emergency_stop();
    let res = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            nx: Some(0.5),
            ny: Some(0.5),
            ..Default::default()
        },
    );
    assert!(!res.ok);
    assert_eq!(res.error_code.as_deref(), Some("kill_switch"));

    let locked_ctx = make_ctx(ForegroundAppInfo {
        app_id: "com.1password.1password".into(),
        app_name: "1Password".into(),
        window_title: "Vault".into(),
        is_heymoss_self: false,
        pid: 200,
    });
    let priv_res = execute_host_action(
        &locked_ctx,
        HostDesktopActionRequest {
            action: "inspect_ui".into(),
            ..Default::default()
        },
    );
    assert!(!priv_res.ok);
    assert_eq!(priv_res.error_code.as_deref(), Some("privacy_locked"));

    let ocr_blocked = execute_host_action(
        &locked_ctx,
        HostDesktopActionRequest {
            action: "ocr_screen".into(),
            ..Default::default()
        },
    );
    assert!(!ocr_blocked.ok);
    assert_eq!(ocr_blocked.error_code.as_deref(), Some("privacy_locked"));

    let shot_blocked = execute_host_action(
        &locked_ctx,
        HostDesktopActionRequest {
            action: "screenshot".into(),
            ..Default::default()
        },
    );
    assert!(!shot_blocked.ok);
    assert_eq!(shot_blocked.error_code.as_deref(), Some("privacy_locked"));

    let launch_blocked = execute_host_action(
        &locked_ctx,
        HostDesktopActionRequest {
            action: "launch_app".into(),
            app_name: Some("1Password".into()),
            ..Default::default()
        },
    );
    assert!(!launch_blocked.ok);
    assert_eq!(launch_blocked.error_code.as_deref(), Some("privacy_locked"));

    let focus_kill_blocked = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "focus_app".into(),
            app_name: Some("Safari".into()),
            ..Default::default()
        },
    );
    assert!(!focus_kill_blocked.ok);
    assert_eq!(
        focus_kill_blocked.error_code.as_deref(),
        Some("kill_switch")
    );
}

#[tokio::test]
async fn host_bridge_enforces_256bit_bearer_auth_on_loopback() {
    let ctx = make_ctx(ForegroundAppInfo {
        app_id: "com.apple.Notes".into(),
        app_name: "Notes".into(),
        window_title: "Todo".into(),
        is_heymoss_self: false,
        pid: 300,
    });
    let base_url = spawn_host_bridge(ctx).await.expect("spawn bridge");
    let client = reqwest::Client::new();

    // Missing token -> 401
    let unauth = client
        .post(format!("{base_url}/internal/desktop/action"))
        .json(&serde_json::json!({ "action": "list_windows" }))
        .send()
        .await
        .expect("unauth request");
    assert_eq!(unauth.status().as_u16(), 401);

    // Valid token -> 200 + window list
    let ok = client
        .post(format!("{base_url}/internal/desktop/action"))
        .header("Authorization", format!("Bearer {}", "a".repeat(64)))
        .json(&serde_json::json!({ "action": "list_windows" }))
        .send()
        .await
        .expect("auth request");
    assert_eq!(ok.status().as_u16(), 200);
    let body: serde_json::Value = ok.json().await.expect("json body");
    assert_eq!(body.get("ok").and_then(|v| v.as_bool()), Some(true));
    assert!(body
        .get("output")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .contains("Notes"));
}

#[test]
fn host_bridge_emits_overlay_events_without_leaking_typed_plaintext() {
    let events: Arc<Mutex<Vec<ActionOverlayEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let captured = events.clone();

    let ctx = Arc::new(HostBridgeContext {
        platform: Arc::new(MockPlatform::new(ForegroundAppInfo {
            app_id: "com.apple.Notes".into(),
            app_name: "Notes".into(),
            window_title: "Draft".into(),
            is_heymoss_self: false,
            pid: 400,
        })),
        kill_switch: Arc::new(KillSwitch::new()),
        config: Arc::new(RwLock::new(HeyMossConfig::default())),
        session_token: "b".repeat(64),
        takeover: Arc::new(TakeoverGuard::new()),
        on_overlay_event: Some(Arc::new(move |evt| {
            if let Ok(mut g) = captured.lock() {
                g.push(evt);
            }
        })),
        last_perceived_display_id: RwLock::new("main".into()),
        som_marks: RwLock::new(SomMarkCache::default()),
        user_memories: Arc::new(RwLock::new(Vec::new())),
        memory_file_path: None,
        on_memories_updated: None,
    });

    let click_res = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            target_app: Some("Notes".into()),
            nx: Some(0.42),
            ny: Some(0.68),
            button: Some("left".into()),
            count: Some(2),
            ..Default::default()
        },
    );
    assert!(click_res.ok);

    let hotkey_res = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "hotkey".into(),
            target_app: Some("Notes".into()),
            modifiers: vec!["cmd".into()],
            key: Some("n".into()),
            ..Default::default()
        },
    );
    assert!(hotkey_res.ok);

    let secret_text = "super-secret-password-999";
    let type_res = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "type".into(),
            target_app: Some("Notes".into()),
            text: Some(secret_text.into()),
            ..Default::default()
        },
    );
    assert!(type_res.ok);

    // Disable overlay and confirm zero extra events are emitted
    ctx.config.write().unwrap().show_action_overlay = false;
    let _ = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            nx: Some(0.2),
            ny: Some(0.2),
            ..Default::default()
        },
    );

    let recorded = events.lock().unwrap();
    assert_eq!(recorded.len(), 3);
    assert_eq!(recorded[0].kind, "click");
    assert_eq!(recorded[0].nx, Some(0.42));
    assert_eq!(recorded[0].ny, Some(0.68));
    assert_eq!(recorded[0].label, "Double Click");

    assert_eq!(recorded[1].kind, "hotkey");
    assert_eq!(recorded[1].label, "⌘ + N");

    assert_eq!(recorded[2].kind, "type");
    assert!(!recorded[2].label.contains(secret_text));
    assert!(recorded[2].label.contains("25 chars"));
}

#[test]
fn multi_monitor_geometry_selects_secondary_and_negative_origin_displays() {
    use crate::platform::traits::{select_display_for_rect, DisplayBoundsInfo};

    let displays = vec![
        DisplayBoundsInfo {
            display_id: "display:left".into(),
            origin_x: -1920.0,
            origin_y: 0.0,
            width: 1920.0,
            height: 1080.0,
            is_main: false,
            scale_factor: 1.0,
            physical_bounds: None,
        },
        DisplayBoundsInfo {
            display_id: "main".into(),
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1512.0,
            height: 982.0,
            is_main: true,
            scale_factor: 1.0,
            physical_bounds: None,
        },
        DisplayBoundsInfo {
            display_id: "display:right".into(),
            origin_x: 1512.0,
            origin_y: 0.0,
            width: 2560.0,
            height: 1440.0,
            is_main: false,
            scale_factor: 1.0,
            physical_bounds: None,
        },
    ];

    // Chrome sitting on left-hand negative-coordinate secondary monitor
    let left_hit = select_display_for_rect(&displays, -1600.0, 120.0, 1200.0, 800.0).unwrap();
    assert_eq!(left_hit.display_id, "display:left");

    // Window straddling main + right display (75% on right display)
    let straddle_hit = select_display_for_rect(&displays, 1212.0, 100.0, 1200.0, 800.0).unwrap();
    assert_eq!(straddle_hit.display_id, "display:right");

    // Window on main display
    let main_hit = select_display_for_rect(&displays, 100.0, 80.0, 1000.0, 700.0).unwrap();
    assert_eq!(main_hit.display_id, "main");
}

#[test]
fn open_url_enforces_http_scheme_kill_switch_and_propagates_display_id() {
    let events: Arc<Mutex<Vec<ActionOverlayEvent>>> = Arc::new(Mutex::new(Vec::new()));
    let captured = events.clone();

    let ctx = Arc::new(HostBridgeContext {
        platform: Arc::new(MockPlatform::new(ForegroundAppInfo {
            app_id: "com.google.Chrome".into(),
            app_name: "Google Chrome".into(),
            window_title: "New Tab".into(),
            is_heymoss_self: false,
            pid: 512,
        })),
        kill_switch: Arc::new(KillSwitch::new()),
        config: Arc::new(RwLock::new(HeyMossConfig::default())),
        session_token: "c".repeat(64),
        takeover: Arc::new(TakeoverGuard::new()),
        on_overlay_event: Some(Arc::new(move |evt| {
            if let Ok(mut g) = captured.lock() {
                g.push(evt);
            }
        })),
        last_perceived_display_id: RwLock::new("display:2".into()),
        som_marks: RwLock::new(SomMarkCache::default()),
        user_memories: Arc::new(RwLock::new(Vec::new())),
        memory_file_path: None,
        on_memories_updated: None,
    });

    // Legal https URL succeeds
    let ok = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "open_url".into(),
            url: Some("https://www.baidu.com".into()),
            app_name: Some("Google Chrome".into()),
            ..Default::default()
        },
    );
    assert!(ok.ok);
    assert!(ok.output.contains("https://www.baidu.com"));

    // Non-http schemes are rejected
    for bad in [
        "file:///etc/passwd",
        "javascript:alert(1)",
        "data:text/html,hi",
        "https://bad url.com",
    ] {
        let blocked = execute_host_action(
            &ctx,
            HostDesktopActionRequest {
                action: "open_url".into(),
                url: Some(bad.into()),
                ..Default::default()
            },
        );
        assert!(!blocked.ok, "expected rejection for {bad}");
        assert_eq!(blocked.error_code.as_deref(), Some("invalid_url"));
    }

    // Explicit displayId propagates through click & overlay event
    let click_secondary = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            nx: Some(0.5),
            ny: Some(0.3),
            display_id: Some("display:2".into()),
            ..Default::default()
        },
    );
    assert!(click_secondary.ok);
    assert!(click_secondary.output.contains("display:2"));
    let recorded = events.lock().unwrap();
    let last_click = recorded.iter().rfind(|e| e.kind == "click").unwrap();
    assert_eq!(last_click.display_id.as_deref(), Some("display:2"));

    // Foreground alias matching works bidirectionally (zh <-> en) so localized
    // macOS window names like "备忘录" match "Notes" and "Google Chrome" matches "谷歌浏览器".
    assert!(foreground_matches_target(
        "Google Chrome",
        "com.google.Chrome",
        "谷歌浏览器"
    ));
    assert!(foreground_matches_target("备忘录", "", "Notes"));
    assert!(foreground_matches_target("访达", "", "Finder"));
    assert!(!foreground_matches_target(
        "Notes",
        "com.apple.Notes",
        "Google Chrome"
    ));
}

#[test]
fn som_mark_cache_resolves_click_hover_drag_and_blocks_missing_marks() {
    let ctx = make_ctx(ForegroundAppInfo {
        app_id: "com.google.Chrome".into(),
        app_name: "Google Chrome".into(),
        window_title: "Inbox".into(),
        is_heymoss_self: false,
        pid: 901,
    });

    // Missing mark returns crisp mark_not_found error
    let missing = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            mark_id: Some(7),
            ..Default::default()
        },
    );
    assert!(!missing.ok);
    assert_eq!(missing.error_code.as_deref(), Some("mark_not_found"));

    // Populate SoM cache with two targets on secondary display
    ctx.som_marks.write().unwrap().store(vec![
        SomMarkItem {
            id: 1,
            role: "AXButton".into(),
            label: "Compose".into(),
            display_id: "display:2".into(),
            nx: 0.15,
            ny: 0.22,
        },
        SomMarkItem {
            id: 2,
            role: "AXButton".into(),
            label: "Trash".into(),
            display_id: "display:2".into(),
            nx: 0.85,
            ny: 0.78,
        },
    ]);

    let click_ok = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            mark_id: Some(1),
            modifiers: vec!["cmd".into()],
            ..Default::default()
        },
    );
    assert!(click_ok.ok, "click by markId failed: {}", click_ok.output);
    assert!(click_ok.output.contains("0.150, 0.220"));
    assert!(click_ok.output.contains("display:2"));
    assert!(click_ok.output.contains("cmd"));

    let hover_ok = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "hover".into(),
            mark_id: Some(2),
            ..Default::default()
        },
    );
    assert!(hover_ok.ok);
    assert!(hover_ok.output.contains("0.850, 0.780"));

    let drag_ok = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "drag".into(),
            from_mark_id: Some(1),
            to_mark_id: Some(2),
            duration_ms: Some(300),
            ..Default::default()
        },
    );
    assert!(drag_ok.ok);
    assert!(drag_ok.output.contains("0.150, 0.220"));
    assert!(drag_ok.output.contains("0.850, 0.780"));
}

#[test]
fn memory_save_and_delete_actions_persist_and_block_secrets() {
    let tmp = std::env::temp_dir().join(format!("heymoss-bridge-mem-{}.json", now_unix_ms()));
    let notified = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let notified_clone = notified.clone();

    let ctx = Arc::new(HostBridgeContext {
        platform: Arc::new(MockPlatform::new(ForegroundAppInfo {
            app_id: "com.apple.Notes".into(),
            app_name: "Notes".into(),
            window_title: "Memo".into(),
            is_heymoss_self: false,
            pid: 910,
        })),
        kill_switch: Arc::new(KillSwitch::new()),
        config: Arc::new(RwLock::new(HeyMossConfig::default())),
        session_token: "d".repeat(64),
        takeover: Arc::new(TakeoverGuard::new()),
        on_overlay_event: None,
        last_perceived_display_id: RwLock::new("main".into()),
        som_marks: RwLock::new(SomMarkCache::default()),
        user_memories: Arc::new(RwLock::new(Vec::new())),
        memory_file_path: Some(tmp.clone()),
        on_memories_updated: Some(Arc::new(move || {
            notified_clone.fetch_add(1, AtomicOrdering::Relaxed);
        })),
    });

    let saved = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "memory_save".into(),
            category: Some("workflow".into()),
            content: Some("默认用中文简洁回答".into()),
            ..Default::default()
        },
    );
    assert!(saved.ok, "memory_save failed: {}", saved.output);
    assert_eq!(notified.load(AtomicOrdering::Relaxed), 1);

    let secret_blocked = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "memory_save".into(),
            category: Some("environment".into()),
            content: Some("API key sk-test1234567890abcdef9999".into()),
            ..Default::default()
        },
    );
    assert!(!secret_blocked.ok);

    let deleted = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "memory_delete".into(),
            query: Some("中文".into()),
            ..Default::default()
        },
    );
    assert!(deleted.ok);
    assert!(deleted.output.contains("Deleted 1"));
    assert_eq!(notified.load(AtomicOrdering::Relaxed), 2);
    let _ = std::fs::remove_file(&tmp);
}

#[test]
fn click_and_drag_emit_visual_verify_hint_only_when_patch_barely_changes() {
    let mock = Arc::new(MockPlatform::new(ForegroundAppInfo {
        app_id: "com.google.Chrome".into(),
        app_name: "Google Chrome".into(),
        window_title: "Dashboard".into(),
        is_heymoss_self: false,
        pid: 920,
    }));
    let uniform = vec![200_u8; 32 * 32 * 3];
    let changed = vec![40_u8; 32 * 32 * 3];
    // Pair 1 (click unchanged) -> triggers verify hint
    // Pair 2 (click changed)   -> stays concise with no warning
    // Pair 3 (drag unchanged)  -> triggers verify hint
    mock.enqueue_local_patches(vec![
        uniform.clone(),
        uniform.clone(),
        uniform.clone(),
        changed,
        uniform.clone(),
        uniform,
    ]);

    let ctx = Arc::new(HostBridgeContext {
        platform: mock,
        kill_switch: Arc::new(KillSwitch::new()),
        config: Arc::new(RwLock::new(HeyMossConfig::default())),
        session_token: "e".repeat(64),
        takeover: Arc::new(TakeoverGuard::new()),
        on_overlay_event: None,
        last_perceived_display_id: RwLock::new("main".into()),
        som_marks: RwLock::new(SomMarkCache::default()),
        user_memories: Arc::new(RwLock::new(Vec::new())),
        memory_file_path: None,
        on_memories_updated: None,
    });

    let click_stuck = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            nx: Some(0.4),
            ny: Some(0.5),
            ..Default::default()
        },
    );
    assert!(click_stuck.ok);
    assert!(
        click_stuck
            .output
            .contains("[verify: minimal visual change near click target"),
        "expected self-heal verify hint, got: {}",
        click_stuck.output
    );

    let click_changed = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "click".into(),
            nx: Some(0.4),
            ny: Some(0.5),
            ..Default::default()
        },
    );
    assert!(click_changed.ok);
    assert!(
        !click_changed.output.contains("minimal visual change"),
        "unexpected verify warning on changed click: {}",
        click_changed.output
    );

    let drag_stuck = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "drag".into(),
            from_nx: Some(0.2),
            from_ny: Some(0.5),
            to_nx: Some(0.6),
            to_ny: Some(0.5),
            ..Default::default()
        },
    );
    assert!(drag_stuck.ok);
    assert!(drag_stuck
        .output
        .contains("[verify: minimal visual change near drag destination"));
}

#[test]
fn window_manage_arranges_layouts_and_vision_shield_blocks_captures() {
    let ctx = make_ctx(ForegroundAppInfo {
        app_id: "com.google.Chrome".into(),
        app_name: "Google Chrome".into(),
        window_title: "Banking".into(),
        is_heymoss_self: false,
        pid: 930,
    });

    let snap_left = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "window_manage".into(),
            app_name: Some("Google Chrome".into()),
            layout: Some("left_half".into()),
            ..Default::default()
        },
    );
    assert!(snap_left.ok, "window_manage failed: {}", snap_left.output);
    assert!(snap_left.output.contains("left_half"));
    assert!(snap_left.output.contains("960x1056"));

    let move_next = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "window_manage".into(),
            layout: Some("next_display".into()),
            ..Default::default()
        },
    );
    assert!(move_next.ok);
    assert!(move_next.output.contains("display:2"));

    ctx.config.write().unwrap().screen_vision_paused = true;
    let shot = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "screenshot".into(),
            ..Default::default()
        },
    );
    assert!(!shot.ok);
    assert_eq!(shot.error_code.as_deref(), Some("screen_vision_paused"));

    let ocr = execute_host_action(
        &ctx,
        HostDesktopActionRequest {
            action: "ocr_screen".into(),
            ..Default::default()
        },
    );
    assert!(!ocr.ok);
    assert_eq!(ocr.error_code.as_deref(), Some("screen_vision_paused"));
}
