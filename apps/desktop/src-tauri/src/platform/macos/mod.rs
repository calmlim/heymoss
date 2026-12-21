#[cfg(target_os = "macos")]
use base64::Engine as _;
#[cfg(target_os = "macos")]
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM, NONCE_LEN};
#[cfg(target_os = "macos")]
use ring::digest::{Context as Sha256Context, SHA256};
#[cfg(target_os = "macos")]
use ring::rand::{SecureRandom, SystemRandom};
#[cfg(target_os = "macos")]
use std::collections::{HashSet, VecDeque};
#[cfg(target_os = "macos")]
use std::ffi::{c_char, c_void, CStr, CString};
#[cfg(target_os = "macos")]
use std::fs;
#[cfg(target_os = "macos")]
use std::io::Write as _;
#[cfg(target_os = "macos")]
use std::os::unix::fs::PermissionsExt;
#[cfg(target_os = "macos")]
use std::path::{Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::{Command, Stdio};
#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
#[cfg(target_os = "macos")]
use std::sync::{OnceLock, RwLock};
#[cfg(target_os = "macos")]
use std::thread;
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg(target_os = "macos")]
use super::traits::{
    select_display_for_rect, validate_http_url, AccessibilityProvider, ApplicationLauncher,
    CapturedScreenFrame, DesktopPlatform, DesktopWindowInfo, DisplayBoundsInfo,
    DisplayNormalizedCoord, ExternalWindowRef, FocusTracker, ForegroundAppInfo, InputController,
    InstalledAppInfo, LiveSpeechStream, MediaAction, MouseButton, OcrScreenResult, OcrTextBlock,
    PermissionManager, PermissionStatus, PlatformError, PlatformResult, PrivacyMonitor,
    ScreenPerceptionProvider, SecretProtectionProvider, SpeechRecognizerProvider,
    SpeechTranscriptionResult, SystemPermissionCheck, TrayIconStyle, UiTreeNode, UiTreeSnapshot,
};

#[cfg(target_os = "macos")]
mod accessibility;
#[cfg(target_os = "macos")]
mod audio;
#[cfg(target_os = "macos")]
mod input;
#[cfg(target_os = "macos")]
mod native_cg;
#[cfg(target_os = "macos")]
mod perception;
#[cfg(target_os = "macos")]
mod speech;
#[cfg(target_os = "macos")]
mod vault;

#[cfg(target_os = "macos")]
use perception::{
    canonicalize_macos_app_name, is_heymoss_process, is_system_chrome_owner, native_vision,
    query_visible_cg_windows, sanitize_app_arg,
};
#[cfg(target_os = "macos")]
use speech::native_speech;

#[cfg(target_os = "macos")]
pub struct MacOsPlatform {
    last_external: RwLock<Option<ExternalWindowRef>>,
}

#[cfg(target_os = "macos")]
impl MacOsPlatform {
    pub fn new() -> Self {
        Self {
            last_external: RwLock::new(None),
        }
    }
}

#[cfg(target_os = "macos")]
impl Default for MacOsPlatform {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(target_os = "macos")]
impl FocusTracker for MacOsPlatform {
    fn get_last_external_target(&self) -> PlatformResult<ExternalWindowRef> {
        let guard = self
            .last_external
            .read()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        guard
            .clone()
            .ok_or_else(|| PlatformError::Internal("no external target recorded yet".into()))
    }

    fn record_external_target(&self, target: ExternalWindowRef) -> PlatformResult<()> {
        if is_heymoss_process(&target.app_name, &target.app_id, target.pid) {
            return Ok(());
        }
        let mut guard = self
            .last_external
            .write()
            .map_err(|e| PlatformError::Internal(e.to_string()))?;
        *guard = Some(target);
        Ok(())
    }

    fn restore_focus(&self, target: &ExternalWindowRef) -> PlatformResult<()> {
        if is_heymoss_process(&target.app_name, &target.app_id, target.pid) {
            return Ok(());
        }

        // Prefer bundle identifier (`open -b`), falling back to display name (`open -a`)
        if !target.app_id.trim().is_empty() {
            let bundle_id = sanitize_app_arg(&target.app_id)?;
            if let Ok(status) = Command::new("/usr/bin/open")
                .args(["-b", &bundle_id])
                .status()
            {
                if status.success() {
                    thread::sleep(Duration::from_millis(90));
                    return Ok(());
                }
            }
        }

        if !target.app_name.trim().is_empty() {
            let canonical = canonicalize_macos_app_name(&target.app_name);
            let name = sanitize_app_arg(&canonical)?;
            let status = Command::new("/usr/bin/open")
                .args(["-a", &name])
                .status()
                .map_err(|e| PlatformError::Internal(e.to_string()))?;
            if status.success() {
                thread::sleep(Duration::from_millis(90));
                return Ok(());
            }
        }

        Err(PlatformError::Internal(format!(
            "failed to focus application: {}",
            target.app_name
        )))
    }
}

#[cfg(target_os = "macos")]
impl PrivacyMonitor for MacOsPlatform {
    fn get_foreground_app(&self) -> PlatformResult<ForegroundAppInfo> {
        // Query macOS LaunchServices (`lsappinfo`) without triggering Accessibility prompts
        if let Ok(out) = Command::new("lsappinfo").arg("front").output() {
            if out.status.success() {
                let asn = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !asn.is_empty() {
                    if let Ok(info_out) = Command::new("lsappinfo")
                        .args([
                            "info", "-only", "name", "-only", "bundleid", "-only", "pid", &asn,
                        ])
                        .output()
                    {
                        if info_out.status.success() {
                            let raw = String::from_utf8_lossy(&info_out.stdout);
                            let mut app_name = String::new();
                            let mut app_id = String::new();
                            let mut pid = 0u32;
                            for line in raw.lines() {
                                if let Some(val) = line.split('=').nth(1) {
                                    let cleaned = val.trim().trim_matches('"').to_string();
                                    if line.contains("CFBundleIdentifier") {
                                        app_id = cleaned;
                                    } else if line.contains("LSDisplayName") {
                                        app_name = cleaned;
                                    } else if line.contains("\"pid\"") {
                                        pid = cleaned.parse::<u32>().unwrap_or(0);
                                    }
                                }
                            }
                            if !app_name.is_empty() || !app_id.is_empty() {
                                let is_self = is_heymoss_process(&app_name, &app_id, pid);
                                let mut window_title = String::new();
                                if !is_self {
                                    let windows = query_visible_cg_windows(12);
                                    if let Some(matched) = windows.iter().find(|w| {
                                        (pid > 0 && w.pid == Some(pid))
                                            || w.app_name.eq_ignore_ascii_case(&app_name)
                                    }) {
                                        window_title = matched.window_title.clone();
                                    }
                                }
                                return Ok(ForegroundAppInfo {
                                    app_id,
                                    app_name,
                                    window_title,
                                    is_heymoss_self: is_self,
                                    pid,
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(ForegroundAppInfo {
            app_id: "ai.heymoss.desktop".into(),
            app_name: "HeyMoss".into(),
            window_title: "HeyMoss".into(),
            is_heymoss_self: true,
            pid: std::process::id(),
        })
    }
}

#[cfg(target_os = "macos")]
impl PermissionManager for MacOsPlatform {
    fn check_permissions(&self) -> PermissionStatus {
        // CGPreflightScreenCaptureAccess can stay cached within the current process
        // even after granting; also probe live WindowServer titles as a fresh fallback.
        let screen_ok = native_cg::has_screen_recording_permission()
            || query_visible_cg_windows(6)
                .iter()
                .any(|w| !w.window_title.is_empty());
        PermissionStatus {
            microphone: native_cg::has_microphone_permission(),
            screen_recording: screen_ok,
            accessibility: native_cg::has_accessibility_permission(),
        }
    }

    fn detailed_permissions(&self) -> Vec<SystemPermissionCheck> {
        let p = self.check_permissions();
        let speech_ok = native_speech::speech_auth_status() == 3;
        vec![
            SystemPermissionCheck {
                id: "microphone".into(),
                granted: p.microphone,
                requires_os_grant: true,
                can_open_settings: true,
            },
            SystemPermissionCheck {
                id: "speech_recognition".into(),
                granted: speech_ok,
                requires_os_grant: true,
                can_open_settings: true,
            },
            SystemPermissionCheck {
                id: "screen_recording".into(),
                granted: p.screen_recording,
                requires_os_grant: true,
                can_open_settings: true,
            },
            SystemPermissionCheck {
                id: "accessibility".into(),
                granted: p.accessibility,
                requires_os_grant: true,
                can_open_settings: true,
            },
        ]
    }

    fn open_permission_settings(&self, permission_id: &str) -> PlatformResult<()> {
        let uri = match permission_id {
            "microphone" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
            }
            "speech_recognition" => {
                native_speech::trigger_speech_auth_async();
                "x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition"
            }
            "screen_recording" => {
                if !native_cg::has_screen_recording_permission() {
                    native_cg::request_screen_capture_registration();
                }
                "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"
            }
            "accessibility" => {
                if !native_cg::has_accessibility_permission() {
                    native_cg::request_accessibility_prompt();
                }
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            }
            other => {
                return Err(PlatformError::Internal(format!(
                    "unknown macOS permission id: {other}"
                )));
            }
        };
        let status = Command::new("/usr/bin/open")
            .arg(uri)
            .status()
            .map_err(|e| PlatformError::Internal(format!("failed opening System Settings: {e}")))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal(format!(
                "System Settings did not accept URI: {uri}"
            )))
        }
    }
}

#[cfg(target_os = "macos")]
impl DesktopPlatform for MacOsPlatform {
    fn platform_name(&self) -> &'static str {
        "macos"
    }

    fn preferred_tray_icon_style(&self) -> TrayIconStyle {
        TrayIconStyle::MonochromeTemplate
    }

    fn system_locale(&self) -> String {
        if let Ok(out) = Command::new("defaults")
            .args(["read", "-g", "AppleLanguages"])
            .output()
        {
            if out.status.success() {
                let text = String::from_utf8_lossy(&out.stdout);
                for line in text.lines() {
                    let trimmed = line
                        .trim()
                        .trim_matches(|c| c == '"' || c == ',' || c == '(' || c == ')');
                    if trimmed.is_empty() {
                        continue;
                    }
                    let lower = trimmed.to_ascii_lowercase();
                    if lower.starts_with("zh-hant")
                        || lower.starts_with("zh-tw")
                        || lower.starts_with("zh-hk")
                    {
                        return "zh-TW".into();
                    }
                    if lower.starts_with("zh") {
                        return "zh-CN".into();
                    }
                    return trimmed.to_string();
                }
            }
        }
        "en-US".into()
    }

    fn local_calendar_date(&self) -> (i32, u8, u8) {
        let utc_secs = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let offset_secs = unsafe {
            let tz = native_cg::CFTimeZoneCopySystem();
            if tz.is_null() {
                0
            } else {
                let now_cf = native_cg::CFAbsoluteTimeGetCurrent();
                let off = native_cg::CFTimeZoneGetSecondsFromGMT(tz, now_cf).round() as i64;
                native_cg::CFRelease(tz);
                off
            }
        };
        crate::usage_store::civil_from_unix_secs(utc_secs.saturating_add(offset_secs))
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::input::{macos_keycode_for_name, macos_modifier_flags};
    use super::*;

    #[test]
    fn macos_can_query_permissions_cursor_and_visible_windows() {
        let platform = MacOsPlatform::new();
        let detailed = platform.detailed_permissions();
        assert_eq!(detailed.len(), 4);
        assert!(detailed
            .iter()
            .all(|p| p.requires_os_grant && p.can_open_settings));

        // Verify macOS Speech bridge safely checks Info.plist without TCC abort in test binary
        let speech_status = native_speech::speech_auth_status();
        assert!((-1..=3).contains(&speech_status));
        assert!(platform
            .transcribe_wav_native(b"not-a-wav", "zh-CN")
            .is_err());

        // Verify CFDictionaryCreate + AXIsProcessTrustedWithOptions FFI path never crashes
        let ax_direct = native_cg::has_accessibility_permission();
        let ax_opts = native_cg::check_accessibility_with_options(false);
        let (ly, lm, ld) = platform.local_calendar_date();
        assert!((2024..=2100).contains(&ly));
        assert!((1..=12).contains(&lm));
        assert!((1..=31).contains(&ld));
        assert_eq!(ax_direct, ax_opts);

        let (cx, cy) = platform
            .get_cursor_position()
            .expect("query real cursor position");
        assert!(cx.is_finite() && cy.is_finite());

        let fg = platform.get_foreground_app().expect("foreground app query");
        assert!(!fg.app_name.is_empty());

        let windows = platform
            .list_visible_windows(8)
            .expect("visible windows query");
        for win in &windows {
            assert!(!win.app_name.is_empty());
            assert!(!is_heymoss_process(
                &win.app_name,
                &win.app_id,
                win.pid.unwrap_or(0)
            ));
        }
    }

    #[test]
    fn macos_keycode_and_modifier_mapping_covers_common_shortcuts() {
        assert_eq!(macos_keycode_for_name("c"), Some(0x08));
        assert_eq!(macos_keycode_for_name("return"), Some(0x24));
        assert_eq!(macos_keycode_for_name("escape"), Some(0x35));
        assert_eq!(macos_keycode_for_name("pagedown"), Some(0x79));
        assert_eq!(macos_keycode_for_name("page_up"), Some(0x74));
        assert_eq!(macos_keycode_for_name("home"), Some(0x73));
        assert_eq!(macos_keycode_for_name("end"), Some(0x77));
        assert!(macos_modifier_flags(&["cmd".into(), "shift".into()]) != 0);
    }

    #[test]
    fn macos_local_vault_crypto_round_trips_without_plaintext_or_keychain() {
        let platform = MacOsPlatform::new();
        let secret = br#"{"deepseek":"sk-macos-aes-gcm-secret-9988"}"#;
        let cipher_a = platform
            .protect_secret_bytes(secret)
            .expect("encrypt with macOS AES-256-GCM");
        let cipher_b = platform
            .protect_secret_bytes(secret)
            .expect("encrypt second time with fresh CSPRNG nonce");

        assert_ne!(
            cipher_a, cipher_b,
            "random nonce must produce distinct ciphertext"
        );
        assert!(
            !cipher_a
                .windows(b"sk-macos-aes-gcm-secret-9988".len())
                .any(|w| w == b"sk-macos-aes-gcm-secret-9988"),
            "ciphertext must never expose raw API key bytes"
        );

        let restored = platform
            .unprotect_secret_bytes(&cipher_a)
            .expect("decrypt macOS AES-256-GCM blob");
        assert_eq!(restored, secret);

        let mut tampered = cipher_a.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x5A;
        assert!(
            platform.unprotect_secret_bytes(&tampered).is_err(),
            "AES-256-GCM tag must reject tampered vault ciphertext"
        );
    }

    #[test]
    fn macos_dynamic_app_discovery_finds_system_and_localized_apps() {
        let platform = MacOsPlatform::new();
        let apps = platform
            .list_installed_apps()
            .expect("list installed macOS apps");
        assert!(
            !apps.is_empty(),
            "should discover installed macOS applications"
        );
        assert!(
            apps.iter()
                .any(|a| a.name.eq_ignore_ascii_case("Safari")
                    || a.name.eq_ignore_ascii_case("Notes")),
            "should include standard macOS applications"
        );
    }

    #[test]
    #[ignore = "live local diagnostic inspecting connected displays and running Chrome window"]
    fn macos_live_multimonitor_and_browser_read_diagnostic() {
        let platform = MacOsPlatform::new();
        let perms = platform.check_permissions();
        println!("PERMISSIONS: {:?}", perms);

        let displays = platform.list_displays();
        println!("DISPLAYS ({}):", displays.len());
        for d in &displays {
            println!("  - {:?}", d);
        }

        let wins = platform.list_visible_windows(16).unwrap_or_default();
        println!("VISIBLE WINDOWS ({}):", wins.len());
        for w in &wins {
            let ext = ExternalWindowRef {
                app_id: w.app_id.clone(),
                app_name: w.app_name.clone(),
                window_title: w.window_title.clone(),
                pid: w.pid.unwrap_or(0),
            };
            let disp = platform.resolve_display_for_target(Some(&ext));
            let bounds = native_cg::find_window_bounds_cg(ext.pid, &ext.app_name);
            println!(
                "  - app={} pid={:?} disp={} bounds={:?} title_len={}",
                w.app_name,
                w.pid,
                disp,
                bounds,
                w.window_title.chars().count()
            );
        }

        if let Some(chrome) = wins
            .iter()
            .find(|w| w.app_name.to_lowercase().contains("chrome"))
        {
            let target = ExternalWindowRef {
                app_id: chrome.app_id.clone(),
                app_name: chrome.app_name.clone(),
                window_title: chrome.window_title.clone(),
                pid: chrome.pid.unwrap_or(0),
            };
            let chrome_disp = platform.resolve_display_for_target(Some(&target));
            println!("CHROME TARGET DISPLAY: {chrome_disp}");

            // Also verify Chinese alias resolution ("谷歌浏览器" -> Google Chrome) with pid=0
            let zh_alias_target = ExternalWindowRef {
                app_id: String::new(),
                app_name: "谷歌浏览器".into(),
                window_title: String::new(),
                pid: 0,
            };
            match platform.get_window_ui_tree(&zh_alias_target, 16) {
                Ok(tree) => {
                    let web_node_count = tree
                        .nodes
                        .iter()
                        .filter(|n| {
                            matches!(
                                n.role.as_str(),
                                "AXLink" | "AXButton" | "AXTextField" | "AXSearchField"
                            )
                        })
                        .count();
                    let has_title = tree.web_text_excerpt.contains("Page Title:");
                    let has_url = tree.web_text_excerpt.contains("Page URL:");
                    println!(
                        "CHROME UI TREE (via zh alias 谷歌浏览器): display_id={} nodes={} interactive={} web_text_chars={} has_title={} has_url={}",
                        tree.display_id,
                        tree.nodes.len(),
                        web_node_count,
                        tree.web_text_excerpt.chars().count(),
                        has_title,
                        has_url
                    );
                    assert_eq!(tree.display_id, chrome_disp);
                    assert!(!tree.nodes.is_empty());
                }
                Err(e) => panic!("CHROME UI TREE (zh alias) ERR: {e}"),
            }

            match platform.ocr_display_screen("zh-Hans", Some(&chrome_disp)) {
                Ok(ocr) => {
                    println!(
                        "CHROME DISPLAY OCR: display_id={} blocks={} latency={}ms",
                        ocr.display_id,
                        ocr.blocks.len(),
                        ocr.latency_ms
                    );
                }
                Err(e) => println!("CHROME DISPLAY OCR ERR: {e}"),
            }

            match platform.capture_display_screen(1024, Some(&chrome_disp)) {
                Ok(cap) => {
                    println!(
                        "CHROME DISPLAY SCREENSHOT: display_id={} {}x{} base64_len={}",
                        cap.display_id,
                        cap.width,
                        cap.height,
                        cap.base64_data.len()
                    );
                }
                Err(e) => println!("CHROME DISPLAY SCREENSHOT ERR: {e}"),
            }
        } else {
            println!("No visible Google Chrome window found in CGWindowList.");
        }
    }

    #[test]
    #[ignore = "live local diagnostic measuring native ScreenCaptureKit in-memory JPEG & local patch latency"]
    fn macos_live_screencapturekit_latency_diagnostic() {
        let platform = MacOsPlatform::new();
        if !platform.check_permissions().screen_recording {
            eprintln!("[SCK-DIAG] screen_recording permission not granted, skipping");
            return;
        }
        let t0 = Instant::now();
        let cold_frame = platform
            .capture_display_screen(960, Some("main"))
            .expect("cold ScreenCaptureKit 960px capture");
        let cold_ms = t0.elapsed().as_millis();

        let t1 = Instant::now();
        let warm_frame = platform
            .capture_display_screen(960, Some("main"))
            .expect("warm ScreenCaptureKit 960px capture");
        let warm_ms = t1.elapsed().as_millis();
        assert!(
            warm_ms < 250,
            "expected fast warm ScreenCaptureKit capture (<250ms), got {warm_ms}ms"
        );

        let decoded = base64::engine::general_purpose::STANDARD
            .decode(&warm_frame.base64_data)
            .expect("valid base64");
        assert!(
            decoded.len() > 2 && decoded[0] == 0xFF && decoded[1] == 0xD8,
            "valid JPEG SOI"
        );
        assert!(warm_frame.width.max(warm_frame.height) <= 962);

        let t2 = Instant::now();
        let region_frame = platform
            .capture_display_region(
                1024,
                Some("main"),
                crate::platform::image_annotator::NormalizedRegion {
                    nx: 0.25,
                    ny: 0.25,
                    width: 0.35,
                    height: 0.35,
                },
            )
            .expect("native region capture");
        let region_ms = t2.elapsed().as_millis();

        let coord = DisplayNormalizedCoord {
            display_id: "main".into(),
            nx: 0.5,
            ny: 0.5,
        };
        let t3 = Instant::now();
        let patch_a = platform
            .capture_local_patch(&coord, 48)
            .expect("patch_a")
            .expect("expected RGB patch on macOS 14+");
        let patch1_ms = t3.elapsed().as_millis();
        let t4 = Instant::now();
        let patch_b = platform
            .capture_local_patch(&coord, 48)
            .expect("patch_b")
            .expect("expected second RGB patch");
        let patch2_ms = t4.elapsed().as_millis();
        assert_eq!(patch_a.len(), 32 * 32 * 3);
        assert_eq!(patch_b.len(), 32 * 32 * 3);
        let static_diff = crate::platform::traits::compute_patch_change_ratio(&patch_a, &patch_b);

        let t5 = Instant::now();
        let tone = platform.sample_region_backdrop_tone((0.25, 0.36, 0.75, 0.64));
        let tone_ms = t5.elapsed().as_millis();

        eprintln!(
            "[SCK-DIAG] cold_960px={}ms ({}x{}, {:.1}KB), warm_960px={}ms, region_zoom={}ms ({}x{}), patch1={}ms, patch2={}ms (static_diff={:.4}), backdrop_tone={:?} ({}ms)",
            cold_ms,
            cold_frame.width,
            cold_frame.height,
            decoded.len() as f64 / 1024.0,
            warm_ms,
            region_ms,
            region_frame.width,
            region_frame.height,
            patch1_ms,
            patch2_ms,
            static_diff,
            tone,
            tone_ms
        );
    }
}
