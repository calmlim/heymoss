pub mod image_annotator;
pub mod macos;
pub mod mock;
pub mod traits;
pub mod windows;

use std::sync::Arc;
use traits::DesktopPlatform;

pub fn configure_background_tokio_command(cmd: &mut tokio::process::Command) {
    #[cfg(target_os = "windows")]
    {
        windows::configure_hidden_tokio_command(cmd);
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = cmd;
    }
}

pub fn create_desktop_platform() -> Arc<dyn DesktopPlatform> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacOsPlatform::new())
    }
    #[cfg(target_os = "windows")]
    {
        Arc::new(windows::WindowsPlatform::new())
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        Arc::new(mock::MockPlatform::new(traits::ForegroundAppInfo {
            app_id: "ai.heymoss.desktop".into(),
            app_name: "HeyMoss".into(),
            window_title: "HeyMoss".into(),
            is_heymoss_self: true,
            pid: 0,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::mock::MockPlatform;
    use super::traits::{
        DisplayNormalizedCoord, ExternalWindowRef, FocusTracker, ForegroundAppInfo, PrivacyMonitor,
        SpeechRecognizerProvider,
    };

    #[test]
    fn focus_tracker_ignores_heymoss_self_window() {
        let mock = MockPlatform::new(ForegroundAppInfo {
            app_id: "com.apple.Safari".into(),
            app_name: "Safari".into(),
            window_title: "Docs".into(),
            is_heymoss_self: false,
            pid: 1001,
        });

        mock.record_external_target(ExternalWindowRef {
            app_id: "com.apple.Safari".into(),
            app_name: "Safari".into(),
            window_title: "Docs".into(),
            pid: 1001,
        })
        .unwrap();

        // Attempting to record HeyMoss itself must not clobber last external target
        mock.record_external_target(ExternalWindowRef {
            app_id: "ai.heymoss.desktop".into(),
            app_name: "HeyMoss".into(),
            window_title: "HeyMoss".into(),
            pid: 2002,
        })
        .unwrap();

        let target = mock.get_last_external_target().unwrap();
        assert_eq!(target.app_id, "com.apple.Safari");
    }

    #[test]
    fn privacy_monitor_locks_on_blacklisted_password_manager() {
        let mock = MockPlatform::new(ForegroundAppInfo {
            app_id: "com.1password.1password".into(),
            app_name: "1Password".into(),
            window_title: "Vault".into(),
            is_heymoss_self: false,
            pid: 3001,
        });

        let blacklist = vec!["1Password".to_string(), "Bitwarden".to_string()];
        assert!(mock.is_privacy_locked(&blacklist).unwrap());

        mock.set_foreground(ForegroundAppInfo {
            app_id: "com.microsoft.VSCode".into(),
            app_name: "Visual Studio Code".into(),
            window_title: "main.rs".into(),
            is_heymoss_self: false,
            pid: 3002,
        });
        assert!(!mock.is_privacy_locked(&blacklist).unwrap());
    }

    #[test]
    fn display_normalized_coord_maps_with_negative_monitor_origin() {
        let coord = DisplayNormalizedCoord {
            display_id: "left-4k".into(),
            nx: 0.5,
            ny: 0.25,
        };
        let (x, y) = coord
            .to_logical_pixels(-1920.0, 0.0, 1920.0, 1080.0)
            .unwrap();
        assert!((x - (-960.0)).abs() < 0.001);
        assert!((y - 270.0).abs() < 0.001);
    }

    #[test]
    fn speech_recognizer_provider_validates_wav_header() {
        let mock = MockPlatform::new(ForegroundAppInfo {
            app_id: "com.apple.Notes".into(),
            app_name: "Notes".into(),
            window_title: "Inbox".into(),
            is_heymoss_self: false,
            pid: 4001,
        });

        assert!(mock.transcribe_wav_native(b"bad-header", "zh-CN").is_err());

        let wav = crate::audio::encode_wav_16khz_mono_i16(&[0.0, 0.25, -0.25, 0.0]);
        let res = mock.transcribe_wav_native(&wav, "zh-CN").unwrap();
        assert_eq!(res.engine, "mock_native_stt");
        assert!(res.text.contains("zh-CN"));
    }

    #[test]
    fn backdrop_tone_classifier_distinguishes_light_dark_and_split_screens() {
        use super::traits::{classify_rgba_backdrop_tone, resolve_stage_roi, BackdropTone};

        let center_roi = resolve_stage_roi("center", None, None);

        // Uniform bright white page -> Light (crisp obsidian ink)
        let light_buf = vec![245_u8; 40 * 20 * 4];
        assert_eq!(
            classify_rgba_backdrop_tone(&light_buf, 40, 20, center_roi),
            BackdropTone::Light
        );

        // Uniform dark IDE -> Dark (pure luminous white ink)
        let mut dark_buf = vec![0_u8; 40 * 20 * 4];
        for px in dark_buf.chunks_exact_mut(4) {
            px[0] = 18;
            px[1] = 24;
            px[2] = 36;
            px[3] = 255;
        }
        assert_eq!(
            classify_rgba_backdrop_tone(&dark_buf, 40, 20, center_roi),
            BackdropTone::Dark
        );

        // High-contrast split pane (left dark sidebar + right white page) -> Mixed (feather scrim)
        let mut split_buf = vec![0_u8; 40 * 20 * 4];
        for y in 0..20 {
            for x in 0..40 {
                let idx = (y * 40 + x) * 4;
                let v = if x < 20 { 16_u8 } else { 248_u8 };
                split_buf[idx] = v;
                split_buf[idx + 1] = v;
                split_buf[idx + 2] = v;
                split_buf[idx + 3] = 255;
            }
        }
        assert_eq!(
            classify_rgba_backdrop_tone(&split_buf, 40, 20, center_roi),
            BackdropTone::Mixed
        );
    }

    #[test]
    fn smooth_cursor_path_glides_with_arc_and_lands_on_exact_target() {
        use super::traits::compute_smooth_cursor_path;

        // Micro movement (<10px) snaps straight to target in 1 step
        let micro = compute_smooth_cursor_path((100.0, 100.0), (104.0, 103.0));
        assert_eq!(micro, vec![(104.0, 103.0)]);

        // Cross-screen movement produces smooth multi-step ease-out curve ending exactly at target
        let path = compute_smooth_cursor_path((120.0, 200.0), (920.0, 200.0));
        assert!(path.len() >= 10 && path.len() <= 18);
        assert_eq!(*path.last().unwrap(), (920.0, 200.0));
        // Midpoint should bow slightly off the straight horizontal line (natural arc)
        let mid = path[path.len() / 2];
        assert!((mid.1 - 200.0).abs() >= 2.0);
        // Ease-out: first step travels further along X than the final settling step
        let first_dx = path[0].0 - 120.0;
        let last_dx = path[path.len() - 1].0 - path[path.len() - 2].0;
        assert!(first_dx > last_dx);

        // Compositor 1-frame lag along the glide segment must NOT false-trip takeover
        use super::traits::is_cursor_glide_hijacked;
        assert!(!is_cursor_glide_hijacked(
            (220.0, 200.0),
            (120.0, 200.0),
            (460.0, 200.0),
        ));
        assert!(!is_cursor_glide_hijacked(
            (120.0, 200.0),
            (120.0, 200.0),
            (460.0, 200.0),
        ));
        // Real lateral mouse pull by user (>65px off-segment) must immediately trip takeover
        assert!(is_cursor_glide_hijacked(
            (300.0, 310.0),
            (120.0, 200.0),
            (460.0, 200.0),
        ));
    }

    #[test]
    fn smooth_scroll_steps_conserve_total_distance() {
        use super::traits::compute_smooth_scroll_steps;

        assert!(compute_smooth_scroll_steps(0, 0, 38).is_empty());

        let page_down = compute_smooth_scroll_steps(0, -18, 38);
        assert_eq!(page_down.len(), 8);
        let sum_y: i32 = page_down.iter().map(|(_, y)| *y).sum();
        assert_eq!(sum_y, -18 * 38);
        assert!(page_down.iter().all(|(x, y)| *x == 0 && *y < 0));

        let page_up = compute_smooth_scroll_steps(0, 10, 40);
        assert_eq!(page_up.len(), 8);
        let sum_up: i32 = page_up.iter().map(|(_, y)| *y).sum();
        assert_eq!(sum_up, 400);
    }

    #[test]
    fn smooth_drag_path_and_clipboard_paste_preference_behave_accurately() {
        use super::traits::{
            compute_smooth_drag_path, should_prefer_clipboard_paste, TypeTextMode,
        };

        let (pts, step_ms) = compute_smooth_drag_path((100.0, 200.0), (500.0, 420.0), 360);
        assert!(pts.len() >= 8);
        assert!((8..=35).contains(&step_ms));
        assert_eq!(pts.last().copied(), Some((500.0, 420.0)));
        assert!(pts[0].0 > 100.0 && pts[0].0 < 500.0);

        assert!(!should_prefer_clipboard_paste(""));
        assert!(!should_prefer_clipboard_paste("hello world"));
        assert!(should_prefer_clipboard_paste("你好世界"));
        assert!(should_prefer_clipboard_paste(
            "this sentence is longer than sixteen chars"
        ));
        assert_eq!(
            TypeTextMode::from_opt_str(Some("paste")),
            TypeTextMode::Paste
        );
        assert_eq!(
            TypeTextMode::from_opt_str(Some("keystroke")),
            TypeTextMode::Keystroke
        );
        assert_eq!(TypeTextMode::from_opt_str(None), TypeTextMode::Auto);
    }

    #[test]
    fn patch_change_ratio_and_rgb_backdrop_tone_behave_accurately() {
        use super::traits::{classify_rgb_backdrop_tone, compute_patch_change_ratio, BackdropTone};

        let white_patch = vec![245_u8; 32 * 32 * 3];
        let dark_patch = vec![20_u8; 32 * 32 * 3];
        assert_eq!(
            classify_rgb_backdrop_tone(&white_patch, 32, 32),
            BackdropTone::Light
        );
        assert_eq!(
            classify_rgb_backdrop_tone(&dark_patch, 32, 32),
            BackdropTone::Dark
        );

        // Identical patches -> 0.0 change
        assert_eq!(compute_patch_change_ratio(&white_patch, &white_patch), 0.0);

        // Sub-threshold noise (+/- 4 per channel) -> 0.0 change
        let noisy_patch = vec![241_u8; 32 * 32 * 3];
        assert_eq!(compute_patch_change_ratio(&white_patch, &noisy_patch), 0.0);

        // Flip 25% of pixels -> 0.25 change ratio
        let mut partial = white_patch.clone();
        partial[..(256 * 3)].fill(30);
        let ratio = compute_patch_change_ratio(&white_patch, &partial);
        assert!((ratio - 0.25).abs() < 0.001, "expected ~0.25, got {ratio}");
    }

    #[test]
    fn compute_window_target_rect_handles_presets_multi_monitor_and_insets() {
        use super::traits::{
            compute_window_target_rect, DisplayBoundsInfo, WindowLayoutPreset, WindowManageSpec,
        };

        let main = DisplayBoundsInfo {
            display_id: "main".into(),
            origin_x: 0.0,
            origin_y: 0.0,
            width: 1920.0,
            height: 1080.0,
            scale_factor: 2.0,
            is_main: true,
            physical_bounds: None,
        };
        let left_4k = DisplayBoundsInfo {
            display_id: "display:2".into(),
            origin_x: -2560.0,
            origin_y: 0.0,
            width: 2560.0,
            height: 1440.0,
            scale_factor: 2.0,
            is_main: false,
            physical_bounds: None,
        };
        let make_spec = |preset: WindowLayoutPreset| WindowManageSpec {
            preset,
            display_id: None,
            rect: None,
        };

        let left =
            compute_window_target_rect(&main, &make_spec(WindowLayoutPreset::LeftHalf), 28.0, 0.0);
        assert_eq!(left, (0.0, 28.0, 960.0, 1052.0));

        let right =
            compute_window_target_rect(&main, &make_spec(WindowLayoutPreset::RightHalf), 0.0, 44.0);
        assert_eq!(right, (960.0, 0.0, 960.0, 1036.0));

        let top =
            compute_window_target_rect(&main, &make_spec(WindowLayoutPreset::TopHalf), 28.0, 0.0);
        assert_eq!(top, (0.0, 28.0, 1920.0, 526.0));

        let bottom = compute_window_target_rect(
            &main,
            &make_spec(WindowLayoutPreset::BottomHalf),
            28.0,
            0.0,
        );
        assert_eq!(bottom, (0.0, 554.0, 1920.0, 526.0));

        let max_rect =
            compute_window_target_rect(&main, &make_spec(WindowLayoutPreset::Maximize), 28.0, 0.0);
        assert_eq!(max_rect, (0.0, 28.0, 1920.0, 1052.0));

        let center =
            compute_window_target_rect(&left_4k, &make_spec(WindowLayoutPreset::Center), 0.0, 0.0);
        assert!((center.0 - (-2560.0 + (2560.0 - (2560.0 * 0.72_f64).round()) * 0.5)).abs() < 1.0);
        assert!((center.2 - (2560.0 * 0.72_f64).round()).abs() < 1.0);

        let custom = compute_window_target_rect(
            &left_4k,
            &WindowManageSpec {
                preset: WindowLayoutPreset::Custom,
                display_id: None,
                rect: Some((0.25, 0.25, 0.5, 0.5)),
            },
            0.0,
            0.0,
        );
        assert_eq!(custom, (-1920.0, 360.0, 1280.0, 720.0));
    }
}
