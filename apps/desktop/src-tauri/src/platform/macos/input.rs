use super::*;

#[cfg(target_os = "macos")]
pub(super) fn macos_keycode_for_name(key: &str) -> Option<u16> {
    match key.trim().to_lowercase().as_str() {
        "a" => Some(0x00),
        "s" => Some(0x01),
        "d" => Some(0x02),
        "f" => Some(0x03),
        "h" => Some(0x04),
        "g" => Some(0x05),
        "z" => Some(0x06),
        "x" => Some(0x07),
        "c" => Some(0x08),
        "v" => Some(0x09),
        "b" => Some(0x0B),
        "q" => Some(0x0C),
        "w" => Some(0x0D),
        "e" => Some(0x0E),
        "r" => Some(0x0F),
        "y" => Some(0x10),
        "t" => Some(0x11),
        "1" => Some(0x12),
        "2" => Some(0x13),
        "3" => Some(0x14),
        "4" => Some(0x15),
        "6" => Some(0x16),
        "5" => Some(0x17),
        "=" | "equal" => Some(0x18),
        "9" => Some(0x19),
        "7" => Some(0x1A),
        "-" | "minus" => Some(0x1B),
        "8" => Some(0x1C),
        "0" => Some(0x1D),
        "]" => Some(0x1E),
        "o" => Some(0x1F),
        "u" => Some(0x20),
        "[" => Some(0x21),
        "i" => Some(0x22),
        "p" => Some(0x23),
        "return" | "enter" => Some(0x24),
        "l" => Some(0x25),
        "j" => Some(0x26),
        "'" => Some(0x27),
        "k" => Some(0x28),
        ";" => Some(0x29),
        "\\" => Some(0x2A),
        "," | "comma" => Some(0x2B),
        "/" | "slash" => Some(0x2C),
        "n" => Some(0x2D),
        "m" => Some(0x2E),
        "." | "period" => Some(0x2F),
        "tab" => Some(0x30),
        "space" | " " => Some(0x31),
        "`" => Some(0x32),
        "backspace" | "delete" => Some(0x33),
        "escape" | "esc" => Some(0x35),
        "f1" => Some(0x7A),
        "f2" => Some(0x78),
        "f3" => Some(0x63),
        "f4" => Some(0x76),
        "f5" => Some(0x60),
        "f6" => Some(0x61),
        "f7" => Some(0x62),
        "f8" => Some(0x64),
        "f9" => Some(0x65),
        "f10" => Some(0x6D),
        "f11" => Some(0x67),
        "f12" => Some(0x6F),
        "left" | "arrowleft" => Some(0x7B),
        "right" | "arrowright" => Some(0x7C),
        "down" | "arrowdown" => Some(0x7D),
        "up" | "arrowup" => Some(0x7E),
        "home" => Some(0x73),
        "pageup" | "page_up" | "pgup" => Some(0x74),
        "forwarddelete" => Some(0x75),
        "end" => Some(0x77),
        "pagedown" | "page_down" | "pgdn" => Some(0x79),
        _ => None,
    }
}

#[cfg(target_os = "macos")]
pub(super) fn macos_modifier_flags(modifiers: &[String]) -> u64 {
    use native_cg::*;
    let mut flags = 0u64;
    for m in modifiers {
        match m.trim().to_lowercase().as_str() {
            "cmd" | "command" | "meta" | "super" => flags |= K_CG_EVENT_FLAG_MASK_COMMAND,
            "ctrl" | "control" => flags |= K_CG_EVENT_FLAG_MASK_CONTROL,
            "alt" | "option" | "opt" => flags |= K_CG_EVENT_FLAG_MASK_ALTERNATE,
            "shift" => flags |= K_CG_EVENT_FLAG_MASK_SHIFT,
            _ => {}
        }
    }
    flags
}


#[cfg(target_os = "macos")]
fn glide_cursor_macos(
    platform: &MacOsPlatform,
    src_ptr: *const std::ffi::c_void,
    target: (f64, f64),
    cg_btn: u32,
) -> PlatformResult<()> {
    use native_cg::*;
    let start = platform.get_cursor_position().unwrap_or(target);
    let waypoints = crate::platform::traits::compute_smooth_cursor_path(start, target);
    let mut prev_waypoint = start;
    let mut last_posted = start;
    for (idx, (wx, wy)) in waypoints.iter().copied().enumerate() {
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }
        if idx > 0 {
            if let Ok(actual) = platform.get_cursor_position() {
                if crate::platform::traits::is_cursor_glide_hijacked(
                    actual,
                    prev_waypoint,
                    last_posted,
                ) {
                    return Err(PlatformError::UserTakeoverDetected);
                }
            }
        }
        if let Some(mv) = OwnedCf::from_raw(unsafe {
            CGEventCreateMouseEvent(src_ptr, K_CG_EVENT_MOUSE_MOVED, CGPoint { x: wx, y: wy }, cg_btn)
        }) {
            unsafe { CGEventPost(K_CG_HID_EVENT_TAP, mv.as_ptr()) };
        }
        prev_waypoint = last_posted;
        last_posted = (wx, wy);
        thread::sleep(Duration::from_millis(12));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
impl MacOsPlatform {
    fn resolve_coord_point(coord: &DisplayNormalizedCoord) -> PlatformResult<(f64, f64)> {
        coord.validate()?;
        let (_, _, disp) = native_cg::resolve_display_by_id(&coord.display_id);
        coord.to_logical_pixels(disp.origin_x, disp.origin_y, disp.width, disp.height)
    }

    fn paste_text_preserving_clipboard(&self, text: &str) -> PlatformResult<()> {
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }
        let mut previous = self.read_clipboard().ok().filter(|s| !s.is_empty());
        self.write_clipboard(text)?;
        thread::sleep(Duration::from_millis(28));
        if crate::security::kill_switch::is_input_injection_locked() {
            if let Some(prev) = previous.take() {
                let _ = self.write_clipboard(&prev);
            }
            return Err(PlatformError::KillSwitchEngaged);
        }
        let paste_res = self.press_hotkey(&["cmd".into()], "v");
        thread::sleep(Duration::from_millis(130));
        if let Some(prev) = previous {
            if self.read_clipboard().ok().as_deref() == Some(text) {
                let _ = self.write_clipboard(&prev);
            }
        }
        paste_res
    }
}

#[cfg(target_os = "macos")]
impl InputController for MacOsPlatform {
    fn click(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
    ) -> PlatformResult<()> {
        self.click_with_modifiers(coord, button, count, &[])
    }

    fn click_with_modifiers(
        &self,
        coord: &DisplayNormalizedCoord,
        button: MouseButton,
        count: u8,
        modifiers: &[String],
    ) -> PlatformResult<()> {
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }

        let (x, y) = Self::resolve_coord_point(coord)?;
        let pt = CGPoint { x, y };
        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);
        let mod_flags = macos_modifier_flags(modifiers);

        let (down_type, up_type, cg_btn) = match button {
            MouseButton::Left => (
                K_CG_EVENT_LEFT_MOUSE_DOWN,
                K_CG_EVENT_LEFT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_LEFT,
            ),
            MouseButton::Right => (
                K_CG_EVENT_RIGHT_MOUSE_DOWN,
                K_CG_EVENT_RIGHT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_RIGHT,
            ),
            MouseButton::Middle => (
                K_CG_EVENT_OTHER_MOUSE_DOWN,
                K_CG_EVENT_OTHER_MOUSE_UP,
                K_CG_MOUSE_BUTTON_CENTER,
            ),
        };

        glide_cursor_macos(self, src_ptr, (x, y), cg_btn)?;
        thread::sleep(Duration::from_millis(14));

        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let clicks = count.clamp(1, 3);
        for click_state in 1..=clicks {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let down = OwnedCf::from_raw(unsafe {
                CGEventCreateMouseEvent(src_ptr, down_type, pt, cg_btn)
            })
            .ok_or_else(|| PlatformError::Internal("failed creating CGEvent mouse down".into()))?;
            let up =
                OwnedCf::from_raw(unsafe { CGEventCreateMouseEvent(src_ptr, up_type, pt, cg_btn) })
                    .ok_or_else(|| {
                        PlatformError::Internal("failed creating CGEvent mouse up".into())
                    })?;

            unsafe {
                if mod_flags != 0 {
                    CGEventSetFlags(down.as_ptr(), mod_flags);
                    CGEventSetFlags(up.as_ptr(), mod_flags);
                }
                CGEventSetIntegerValueField(
                    down.as_ptr(),
                    K_CG_MOUSE_EVENT_CLICK_STATE,
                    i64::from(click_state),
                );
                CGEventSetIntegerValueField(
                    up.as_ptr(),
                    K_CG_MOUSE_EVENT_CLICK_STATE,
                    i64::from(click_state),
                );
                CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
                thread::sleep(Duration::from_millis(16));
                CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
            }
            if click_state < clicks {
                thread::sleep(Duration::from_millis(32));
            }
        }
        Ok(())
    }

    fn hover(&self, coord: &DisplayNormalizedCoord) -> PlatformResult<()> {
        use native_cg::*;
        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        let (x, y) = Self::resolve_coord_point(coord)?;
        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);
        glide_cursor_macos(self, src_ptr, (x, y), K_CG_MOUSE_BUTTON_LEFT)?;
        thread::sleep(Duration::from_millis(40));
        Ok(())
    }

    fn drag(
        &self,
        from: &DisplayNormalizedCoord,
        to: &DisplayNormalizedCoord,
        button: MouseButton,
        modifiers: &[String],
        duration_ms: u64,
    ) -> PlatformResult<()> {
        use native_cg::*;
        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        let start = Self::resolve_coord_point(from)?;
        let end = Self::resolve_coord_point(to)?;
        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);
        let mod_flags = macos_modifier_flags(modifiers);

        let (down_type, drag_type, up_type, cg_btn) = match button {
            MouseButton::Left => (
                K_CG_EVENT_LEFT_MOUSE_DOWN,
                K_CG_EVENT_LEFT_MOUSE_DRAGGED,
                K_CG_EVENT_LEFT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_LEFT,
            ),
            MouseButton::Right => (
                K_CG_EVENT_RIGHT_MOUSE_DOWN,
                K_CG_EVENT_RIGHT_MOUSE_DRAGGED,
                K_CG_EVENT_RIGHT_MOUSE_UP,
                K_CG_MOUSE_BUTTON_RIGHT,
            ),
            MouseButton::Middle => (
                K_CG_EVENT_OTHER_MOUSE_DOWN,
                K_CG_EVENT_OTHER_MOUSE_DRAGGED,
                K_CG_EVENT_OTHER_MOUSE_UP,
                K_CG_MOUSE_BUTTON_CENTER,
            ),
        };

        glide_cursor_macos(self, src_ptr, start, cg_btn)?;
        thread::sleep(Duration::from_millis(24));
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let start_pt = CGPoint {
            x: start.0,
            y: start.1,
        };
        let down = OwnedCf::from_raw(unsafe {
            CGEventCreateMouseEvent(src_ptr, down_type, start_pt, cg_btn)
        })
        .ok_or_else(|| PlatformError::Internal("failed creating CGEvent drag down".into()))?;
        unsafe {
            if mod_flags != 0 {
                CGEventSetFlags(down.as_ptr(), mod_flags);
            }
            CGEventSetIntegerValueField(down.as_ptr(), K_CG_MOUSE_EVENT_CLICK_STATE, 1);
            CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
        }
        thread::sleep(Duration::from_millis(28));

        let release_at = |pt: (f64, f64)| {
            if let Some(up) = OwnedCf::from_raw(unsafe {
                CGEventCreateMouseEvent(
                    src_ptr,
                    up_type,
                    CGPoint { x: pt.0, y: pt.1 },
                    cg_btn,
                )
            }) {
                unsafe {
                    if mod_flags != 0 {
                        CGEventSetFlags(up.as_ptr(), mod_flags);
                    }
                    CGEventSetIntegerValueField(up.as_ptr(), K_CG_MOUSE_EVENT_CLICK_STATE, 1);
                    CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
                }
            }
        };

        let (waypoints, step_ms) =
            crate::platform::traits::compute_smooth_drag_path(start, end, duration_ms);
        let mut prev_waypoint = start;
        let mut last_posted = start;
        for (idx, (wx, wy)) in waypoints.iter().copied().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                release_at(last_posted);
                return Err(PlatformError::KillSwitchEngaged);
            }
            if idx > 0 {
                if let Ok(actual) = self.get_cursor_position() {
                    if crate::platform::traits::is_cursor_glide_hijacked(
                        actual,
                        prev_waypoint,
                        last_posted,
                    ) {
                        release_at(actual);
                        return Err(PlatformError::UserTakeoverDetected);
                    }
                }
            }
            if let Some(drag_evt) = OwnedCf::from_raw(unsafe {
                CGEventCreateMouseEvent(src_ptr, drag_type, CGPoint { x: wx, y: wy }, cg_btn)
            }) {
                unsafe {
                    if mod_flags != 0 {
                        CGEventSetFlags(drag_evt.as_ptr(), mod_flags);
                    }
                    CGEventPost(K_CG_HID_EVENT_TAP, drag_evt.as_ptr());
                }
            }
            prev_waypoint = last_posted;
            last_posted = (wx, wy);
            thread::sleep(Duration::from_millis(step_ms));
        }

        thread::sleep(Duration::from_millis(24));
        release_at(end);
        Ok(())
    }

    fn type_text_with_mode(
        &self,
        text: &str,
        mode: crate::platform::traits::TypeTextMode,
    ) -> PlatformResult<()> {
        if !native_cg::has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        if text.is_empty() {
            return Ok(());
        }
        let use_paste = match mode {
            crate::platform::traits::TypeTextMode::Paste => true,
            crate::platform::traits::TypeTextMode::Keystroke => false,
            crate::platform::traits::TypeTextMode::Auto => {
                crate::platform::traits::should_prefer_clipboard_paste(text)
            }
        };
        if use_paste {
            match self.paste_text_preserving_clipboard(text) {
                Ok(()) => return Ok(()),
                Err(PlatformError::KillSwitchEngaged) => {
                    return Err(PlatformError::KillSwitchEngaged);
                }
                Err(PlatformError::PermissionDenied(p)) => {
                    return Err(PlatformError::PermissionDenied(p));
                }
                Err(_) => {}
            }
        }
        self.type_text(text)
    }

    fn type_text(&self, text: &str) -> PlatformResult<()> {
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        if text.is_empty() {
            return Ok(());
        }

        // Use a private CGEventSource and explicitly zero modifier flags so leftover
        // Cmd/Ctrl state from a preceding shortcut (e.g. Cmd+T / Cmd+L) never corrupts
        // text entry. Emit one Unicode scalar at a time without duplicating the string on
        // keyUp, which Chromium/Electron Omnibox and Chinese IMEs drop or double-insert.
        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);

        let mut chars = text.chars().peekable();
        while let Some(ch) = chars.next() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            if ch == '\r' || ch == '\n' {
                if ch == '\r' && chars.peek() == Some(&'\n') {
                    let _ = chars.next();
                }
                let down = OwnedCf::from_raw(unsafe {
                    CGEventCreateKeyboardEvent(src_ptr, 0x24, true)
                })
                .ok_or_else(|| PlatformError::Internal("failed creating Return down".into()))?;
                let up =
                    OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, 0x24, false) })
                        .ok_or_else(|| {
                            PlatformError::Internal("failed creating Return up".into())
                        })?;
                unsafe {
                    CGEventSetFlags(down.as_ptr(), 0);
                    CGEventSetFlags(up.as_ptr(), 0);
                    CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
                    thread::sleep(Duration::from_millis(10));
                    CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
                }
                thread::sleep(Duration::from_millis(18));
                continue;
            }
            if ch == '\t' {
                let down =
                    OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, 0x30, true) })
                        .ok_or_else(|| PlatformError::Internal("failed creating Tab down".into()))?;
                let up =
                    OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, 0x30, false) })
                        .ok_or_else(|| PlatformError::Internal("failed creating Tab up".into()))?;
                unsafe {
                    CGEventSetFlags(down.as_ptr(), 0);
                    CGEventSetFlags(up.as_ptr(), 0);
                    CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
                    thread::sleep(Duration::from_millis(6));
                    CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
                }
                thread::sleep(Duration::from_millis(8));
                continue;
            }

            let mut utf16_buf = [0u16; 2];
            let utf16_slice = ch.encode_utf16(&mut utf16_buf);
            let down = OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, 0, true) })
                .ok_or_else(|| {
                PlatformError::Internal("failed creating CGEvent key down".into())
            })?;
            let up = OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, 0, false) })
                .ok_or_else(|| PlatformError::Internal("failed creating CGEvent key up".into()))?;

            unsafe {
                CGEventSetFlags(down.as_ptr(), 0);
                CGEventSetFlags(up.as_ptr(), 0);
                CGEventKeyboardSetUnicodeString(
                    down.as_ptr(),
                    utf16_slice.len(),
                    utf16_slice.as_ptr(),
                );
                CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
                thread::sleep(Duration::from_millis(3));
                CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
            }
            thread::sleep(Duration::from_millis(5));
        }
        Ok(())
    }

    fn press_hotkey(&self, modifiers: &[String], key: &str) -> PlatformResult<()> {
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        let keycode = macos_keycode_for_name(key)
            .ok_or_else(|| PlatformError::Internal(format!("unsupported macOS key: {key}")))?;
        let flags = macos_modifier_flags(modifiers);
        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);

        let down = OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, keycode, true) })
            .ok_or_else(|| PlatformError::Internal("failed creating hotkey down".into()))?;
        let up = OwnedCf::from_raw(unsafe { CGEventCreateKeyboardEvent(src_ptr, keycode, false) })
            .ok_or_else(|| PlatformError::Internal("failed creating hotkey up".into()))?;

        unsafe {
            CGEventSetFlags(down.as_ptr(), flags);
            CGEventSetFlags(up.as_ptr(), flags);
            CGEventPost(K_CG_HID_EVENT_TAP, down.as_ptr());
            thread::sleep(Duration::from_millis(18));
            CGEventPost(K_CG_HID_EVENT_TAP, up.as_ptr());
        }
        Ok(())
    }

    fn scroll(
        &self,
        coord: Option<&DisplayNormalizedCoord>,
        delta_x: i32,
        delta_y: i32,
    ) -> PlatformResult<()> {
        use crate::platform::traits::compute_smooth_scroll_steps;
        use native_cg::*;

        if !has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }

        let src = create_private_event_source();
        let src_ptr = src.as_ref().map_or(std::ptr::null(), OwnedCf::as_ptr);

        if let Some(c) = coord {
            c.validate()?;
            let (_, _, disp) = resolve_display_by_id(&c.display_id);
            let (x, y) =
                c.to_logical_pixels(disp.origin_x, disp.origin_y, disp.width, disp.height)?;
            glide_cursor_macos(self, src_ptr, (x, y), K_CG_MOUSE_BUTTON_LEFT)?;
            thread::sleep(Duration::from_millis(20));
        }

        // Convert logical scroll units to smooth multi-frame pixel increments
        // (e.g. dy=-18 page scroll -> ~684px over 8 eased frames, ~112ms total).
        let steps = compute_smooth_scroll_steps(delta_x, delta_y, 38);
        for (idx, (sx, sy)) in steps.iter().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let scroll_evt = if *sx == 0 {
                // Single-axis fixed-arg call avoids variadic stack slots on Apple Silicon ARM64
                OwnedCf::from_raw(unsafe {
                    CGEventCreateScrollWheelEvent(src_ptr, K_CG_SCROLL_EVENT_UNIT_PIXEL, 1, *sy)
                })
            } else {
                OwnedCf::from_raw(unsafe {
                    CGEventCreateScrollWheelEvent(
                        src_ptr,
                        K_CG_SCROLL_EVENT_UNIT_PIXEL,
                        2,
                        *sy,
                        *sx,
                    )
                })
            }
            .ok_or_else(|| PlatformError::Internal("failed creating scroll wheel event".into()))?;

            unsafe { CGEventPost(K_CG_HID_EVENT_TAP, scroll_evt.as_ptr()) };
            if idx + 1 < steps.len() {
                thread::sleep(Duration::from_millis(14));
            }
        }
        Ok(())
    }

    fn get_cursor_position(&self) -> PlatformResult<(f64, f64)> {
        use native_cg::*;

        let evt = OwnedCf::from_raw(unsafe { CGEventCreate(std::ptr::null()) })
            .ok_or_else(|| PlatformError::Internal("failed querying cursor position".into()))?;
        let pt = unsafe { CGEventGetLocation(evt.as_ptr()) };
        Ok((pt.x, pt.y))
    }

    fn media_control(&self, action: MediaAction) -> PlatformResult<()> {
        if !native_cg::has_accessibility_permission() {
            return Err(PlatformError::PermissionDenied("accessibility".into()));
        }
        let nx_key = match action {
            MediaAction::PlayPause => 16,
            MediaAction::Next => 17,
            MediaAction::Previous => 18,
            MediaAction::VolumeUp => 0,
            MediaAction::VolumeDown => 1,
            MediaAction::Mute => 7,
        };
        native_vision::post_media_key(nx_key)
    }

    fn read_clipboard(&self) -> PlatformResult<String> {
        let out = Command::new("/usr/bin/pbpaste")
            .output()
            .map_err(|e| PlatformError::Internal(format!("pbpaste failed: {e}")))?;
        if !out.status.success() {
            return Err(PlatformError::Internal("pbpaste returned non-zero".into()));
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn write_clipboard(&self, text: &str) -> PlatformResult<()> {
        let mut child = Command::new("/usr/bin/pbcopy")
            .stdin(Stdio::piped())
            .spawn()
            .map_err(|e| PlatformError::Internal(format!("pbcopy failed: {e}")))?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin
                .write_all(text.as_bytes())
                .map_err(|e| PlatformError::Internal(format!("pbcopy write failed: {e}")))?;
        }
        let status = child
            .wait()
            .map_err(|e| PlatformError::Internal(format!("pbcopy wait failed: {e}")))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal("pbcopy returned non-zero".into()))
        }
    }
}

