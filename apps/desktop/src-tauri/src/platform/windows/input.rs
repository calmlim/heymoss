use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::thread;
use std::time::Duration;

use super::super::traits::{
    DisplayNormalizedCoord, InputController, MediaAction, MouseButton, PlatformError,
    PlatformResult,
};
use super::{native_win32, win32_resolve_display_geom, WindowsPlatform, CREATE_NO_WINDOW};

fn win32_vk_for_name(key: &str) -> Option<u16> {
    let lower = key.trim().to_lowercase();
    if lower.len() == 1 {
        let b = lower.as_bytes()[0];
        if b.is_ascii_lowercase() {
            return Some(u16::from(b.to_ascii_uppercase()));
        }
        if b.is_ascii_digit() {
            return Some(u16::from(b));
        }
    }
    match lower.as_str() {
        "return" | "enter" => Some(0x0D),
        "tab" => Some(0x09),
        "space" | " " => Some(0x20),
        "backspace" => Some(0x08),
        "delete" => Some(0x2E),
        "escape" | "esc" => Some(0x1B),
        "left" | "arrowleft" => Some(0x25),
        "up" | "arrowup" => Some(0x26),
        "right" | "arrowright" => Some(0x27),
        "down" | "arrowdown" => Some(0x28),
        "pageup" | "page_up" | "pgup" => Some(0x21),
        "pagedown" | "page_down" | "pgdn" => Some(0x22),
        "end" => Some(0x23),
        "home" => Some(0x24),
        "f1" => Some(0x70),
        "f2" => Some(0x71),
        "f3" => Some(0x72),
        "f4" => Some(0x73),
        "f5" => Some(0x74),
        "f6" => Some(0x75),
        "f7" => Some(0x76),
        "f8" => Some(0x77),
        "f9" => Some(0x78),
        "f10" => Some(0x79),
        "f11" => Some(0x7A),
        "f12" => Some(0x7B),
        _ => None,
    }
}

fn win32_modifier_vk(modifier: &str) -> Option<u16> {
    match modifier.trim().to_lowercase().as_str() {
        "ctrl" | "control" => Some(0x11),
        "alt" | "option" | "opt" => Some(0x12),
        "shift" => Some(0x10),
        "cmd" | "command" | "meta" | "win" | "super" => Some(0x5B),
        _ => None,
    }
}

fn glide_cursor_windows(platform: &WindowsPlatform, target: (f64, f64)) -> PlatformResult<()> {
    use native_win32::*;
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
        unsafe {
            SetCursorPos(wx.round() as i32, wy.round() as i32);
        }
        prev_waypoint = last_posted;
        last_posted = (wx, wy);
        thread::sleep(Duration::from_millis(12));
    }
    Ok(())
}

impl WindowsPlatform {
    fn resolve_coord_phys(coord: &DisplayNormalizedCoord) -> PlatformResult<(f64, f64)> {
        coord.validate()?;
        let disp = win32_resolve_display_geom(&coord.display_id);
        coord.to_logical_pixels(
            f64::from(disp.phys_x),
            f64::from(disp.phys_y),
            f64::from(disp.phys_w),
            f64::from(disp.phys_h),
        )
    }

    fn paste_text_preserving_clipboard(&self, text: &str) -> PlatformResult<()> {
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }
        let mut previous = self.read_clipboard().ok().filter(|s| !s.is_empty());
        self.write_clipboard(text)?;
        thread::sleep(Duration::from_millis(30));
        if crate::security::kill_switch::is_input_injection_locked() {
            if let Some(prev) = previous.take() {
                let _ = self.write_clipboard(&prev);
            }
            return Err(PlatformError::KillSwitchEngaged);
        }
        let paste_res = self.press_hotkey(&["ctrl".into()], "v");
        thread::sleep(Duration::from_millis(130));
        if let Some(prev) = previous {
            if self.read_clipboard().ok().as_deref() == Some(text) {
                let _ = self.write_clipboard(&prev);
            }
        }
        paste_res
    }
}

impl InputController for WindowsPlatform {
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
        use native_win32::*;
        let (x, y) = Self::resolve_coord_phys(coord)?;

        glide_cursor_windows(self, (x, y))?;
        thread::sleep(Duration::from_millis(14));
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let (down_flag, up_flag) = match button {
            MouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            MouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            MouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        };
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        if !mod_vks.is_empty() {
            let down_mods: Vec<Input> = mod_vks
                .iter()
                .map(|&vk| Input {
                    r#type: INPUT_KEYBOARD,
                    u: InputUnion {
                        ki: KeybdInput {
                            w_vk: vk,
                            w_scan: 0,
                            dw_flags: 0,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                })
                .collect();
            unsafe {
                SendInput(
                    down_mods.len() as u32,
                    down_mods.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
            thread::sleep(Duration::from_millis(10));
        }

        let release_mods = || {
            if !mod_vks.is_empty() {
                let up_mods: Vec<Input> = mod_vks
                    .iter()
                    .rev()
                    .map(|&vk| Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: vk,
                                w_scan: 0,
                                dw_flags: KEYEVENTF_KEYUP,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    })
                    .collect();
                unsafe {
                    SendInput(
                        up_mods.len() as u32,
                        up_mods.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
            }
        };

        for _ in 0..count.clamp(1, 3) {
            if crate::security::kill_switch::is_input_injection_locked() {
                release_mods();
                return Err(PlatformError::KillSwitchEngaged);
            }
            let inputs = [
                Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: 0,
                            dw_flags: down_flag,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                },
                Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: 0,
                            dw_flags: up_flag,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                },
            ];
            unsafe {
                SendInput(
                    inputs.len() as u32,
                    inputs.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
            thread::sleep(Duration::from_millis(24));
        }
        release_mods();
        Ok(())
    }

    fn hover(&self, coord: &DisplayNormalizedCoord) -> PlatformResult<()> {
        let (x, y) = Self::resolve_coord_phys(coord)?;
        glide_cursor_windows(self, (x, y))?;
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
        use native_win32::*;
        let start = Self::resolve_coord_phys(from)?;
        let end = Self::resolve_coord_phys(to)?;

        glide_cursor_windows(self, start)?;
        thread::sleep(Duration::from_millis(24));
        if crate::security::kill_switch::is_input_injection_locked() {
            return Err(PlatformError::KillSwitchEngaged);
        }

        let (down_flag, up_flag) = match button {
            MouseButton::Left => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP),
            MouseButton::Right => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP),
            MouseButton::Middle => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP),
        };
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        let mut start_inputs: Vec<Input> = mod_vks
            .iter()
            .map(|&vk| Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            })
            .collect();
        start_inputs.push(Input {
            r#type: INPUT_MOUSE,
            u: InputUnion {
                mi: MouseInput {
                    dx: 0,
                    dy: 0,
                    mouse_data: 0,
                    dw_flags: down_flag,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        unsafe {
            SendInput(
                start_inputs.len() as u32,
                start_inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
        }
        thread::sleep(Duration::from_millis(28));

        let release_all = || {
            let mut end_inputs = vec![Input {
                r#type: INPUT_MOUSE,
                u: InputUnion {
                    mi: MouseInput {
                        dx: 0,
                        dy: 0,
                        mouse_data: 0,
                        dw_flags: up_flag,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            }];
            for &vk in mod_vks.iter().rev() {
                end_inputs.push(Input {
                    r#type: INPUT_KEYBOARD,
                    u: InputUnion {
                        ki: KeybdInput {
                            w_vk: vk,
                            w_scan: 0,
                            dw_flags: KEYEVENTF_KEYUP,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            unsafe {
                SendInput(
                    end_inputs.len() as u32,
                    end_inputs.as_ptr(),
                    size_of::<Input>() as i32,
                );
            }
        };

        let (waypoints, step_ms) =
            crate::platform::traits::compute_smooth_drag_path(start, end, duration_ms);
        let mut prev_waypoint = start;
        let mut last_posted = start;
        for (idx, (wx, wy)) in waypoints.iter().copied().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                release_all();
                return Err(PlatformError::KillSwitchEngaged);
            }
            if idx > 0 {
                if let Ok(actual) = self.get_cursor_position() {
                    if crate::platform::traits::is_cursor_glide_hijacked(
                        actual,
                        prev_waypoint,
                        last_posted,
                    ) {
                        release_all();
                        return Err(PlatformError::UserTakeoverDetected);
                    }
                }
            }
            unsafe {
                SetCursorPos(wx.round() as i32, wy.round() as i32);
            }
            prev_waypoint = last_posted;
            last_posted = (wx, wy);
            thread::sleep(Duration::from_millis(step_ms));
        }
        thread::sleep(Duration::from_millis(24));
        release_all();
        Ok(())
    }

    fn type_text_with_mode(
        &self,
        text: &str,
        mode: crate::platform::traits::TypeTextMode,
    ) -> PlatformResult<()> {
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
        use native_win32::*;
        let mut chars = text.chars().peekable();
        while let Some(ch) = chars.next() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let mut inputs: Vec<Input> = Vec::new();
            if ch == '\r' || ch == '\n' {
                if ch == '\r' && chars.peek() == Some(&'\n') {
                    let _ = chars.next();
                }
                for flags in [0u32, KEYEVENTF_KEYUP] {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0x0D,
                                w_scan: 0,
                                dw_flags: flags,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            } else if ch == '\t' {
                for flags in [0u32, KEYEVENTF_KEYUP] {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0x09,
                                w_scan: 0,
                                dw_flags: flags,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            } else {
                let mut buf = [0u16; 2];
                for unit in ch.encode_utf16(&mut buf).iter().copied() {
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0,
                                w_scan: unit,
                                dw_flags: KEYEVENTF_UNICODE,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                    inputs.push(Input {
                        r#type: INPUT_KEYBOARD,
                        u: InputUnion {
                            ki: KeybdInput {
                                w_vk: 0,
                                w_scan: unit,
                                dw_flags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                                time: 0,
                                dw_extra_info: 0,
                            },
                        },
                    });
                }
            }
            if !inputs.is_empty() {
                unsafe {
                    SendInput(
                        inputs.len() as u32,
                        inputs.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
                thread::sleep(Duration::from_millis(4));
            }
        }
        Ok(())
    }

    fn press_hotkey(&self, modifiers: &[String], key: &str) -> PlatformResult<()> {
        use native_win32::*;
        let vk = win32_vk_for_name(key)
            .ok_or_else(|| PlatformError::Internal(format!("unsupported Windows key: {key}")))?;
        let mod_vks: Vec<u16> = modifiers
            .iter()
            .filter_map(|m| win32_modifier_vk(m))
            .collect();

        let mut inputs: Vec<Input> = Vec::new();
        for &m in &mod_vks {
            inputs.push(Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: m,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
        }
        inputs.push(Input {
            r#type: INPUT_KEYBOARD,
            u: InputUnion {
                ki: KeybdInput {
                    w_vk: vk,
                    w_scan: 0,
                    dw_flags: 0,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        inputs.push(Input {
            r#type: INPUT_KEYBOARD,
            u: InputUnion {
                ki: KeybdInput {
                    w_vk: vk,
                    w_scan: 0,
                    dw_flags: KEYEVENTF_KEYUP,
                    time: 0,
                    dw_extra_info: 0,
                },
            },
        });
        for &m in mod_vks.iter().rev() {
            inputs.push(Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: m,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            });
        }
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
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
        use native_win32::*;
        if let Some(c) = coord {
            c.validate()?;
            let disp = win32_resolve_display_geom(&c.display_id);
            let (x, y) = c.to_logical_pixels(
                f64::from(disp.phys_x),
                f64::from(disp.phys_y),
                f64::from(disp.phys_w),
                f64::from(disp.phys_h),
            )?;
            glide_cursor_windows(self, (x, y))?;
            thread::sleep(Duration::from_millis(20));
        }

        // Smooth multi-frame wheel ticks (dy=-18 page scroll -> -720 wheel ticks = 6 detents)
        let steps = compute_smooth_scroll_steps(delta_x, delta_y, 40);
        for (idx, (sx, sy)) in steps.iter().enumerate() {
            if crate::security::kill_switch::is_input_injection_locked() {
                return Err(PlatformError::KillSwitchEngaged);
            }
            let mut inputs: Vec<Input> = Vec::new();
            if *sy != 0 {
                inputs.push(Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: *sy as u32,
                            dw_flags: MOUSEEVENTF_WHEEL,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            if *sx != 0 {
                // Windows MOUSEEVENTF_HWHEEL uses positive = scroll right, opposite of macOS CGEvent
                inputs.push(Input {
                    r#type: INPUT_MOUSE,
                    u: InputUnion {
                        mi: MouseInput {
                            dx: 0,
                            dy: 0,
                            mouse_data: (-*sx) as u32,
                            dw_flags: MOUSEEVENTF_HWHEEL,
                            time: 0,
                            dw_extra_info: 0,
                        },
                    },
                });
            }
            if !inputs.is_empty() {
                unsafe {
                    SendInput(
                        inputs.len() as u32,
                        inputs.as_ptr(),
                        size_of::<Input>() as i32,
                    );
                }
            }
            if idx + 1 < steps.len() {
                thread::sleep(Duration::from_millis(14));
            }
        }
        Ok(())
    }

    fn get_cursor_position(&self) -> PlatformResult<(f64, f64)> {
        let mut pt = native_win32::Point::default();
        let ok = unsafe { native_win32::GetCursorPos(&mut pt as *mut native_win32::Point) };
        if ok != 0 {
            Ok((f64::from(pt.x), f64::from(pt.y)))
        } else {
            Err(PlatformError::Internal(
                "failed querying Windows cursor position".into(),
            ))
        }
    }

    fn media_control(&self, action: MediaAction) -> PlatformResult<()> {
        use native_win32::*;
        let vk: u16 = match action {
            MediaAction::PlayPause => 0xB3,  // VK_MEDIA_PLAY_PAUSE
            MediaAction::Next => 0xB0,       // VK_MEDIA_NEXT_TRACK
            MediaAction::Previous => 0xB1,   // VK_MEDIA_PREV_TRACK
            MediaAction::VolumeUp => 0xAF,   // VK_VOLUME_UP
            MediaAction::VolumeDown => 0xAE, // VK_VOLUME_DOWN
            MediaAction::Mute => 0xAD,       // VK_VOLUME_MUTE
        };
        let inputs = [
            Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: 0,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            },
            Input {
                r#type: INPUT_KEYBOARD,
                u: InputUnion {
                    ki: KeybdInput {
                        w_vk: vk,
                        w_scan: 0,
                        dw_flags: KEYEVENTF_KEYUP,
                        time: 0,
                        dw_extra_info: 0,
                    },
                },
            },
        ];
        unsafe {
            SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                size_of::<Input>() as i32,
            );
        }
        Ok(())
    }

    fn read_clipboard(&self) -> PlatformResult<String> {
        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; Get-Clipboard -Raw",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| PlatformError::Internal(format!("Windows Get-Clipboard failed: {e}")))?;
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    }

    fn write_clipboard(&self, text: &str) -> PlatformResult<()> {
        let status = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "Set-Clipboard -Value $env:HEYMOSS_CLIP_TEXT",
            ])
            .env("HEYMOSS_CLIP_TEXT", text)
            .creation_flags(CREATE_NO_WINDOW)
            .status()
            .map_err(|e| PlatformError::Internal(format!("Windows Set-Clipboard failed: {e}")))?;
        if status.success() {
            Ok(())
        } else {
            Err(PlatformError::Internal(
                "Windows Set-Clipboard returned non-zero".into(),
            ))
        }
    }
}
