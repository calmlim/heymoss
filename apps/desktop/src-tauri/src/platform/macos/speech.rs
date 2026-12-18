use super::*;

#[cfg(target_os = "macos")]
pub(super) mod native_speech {
    use super::{
        c_char, c_void, CStr, CString, LiveSpeechStream, Path, PlatformError, PlatformResult,
    };

    type StreamSttCallback = extern "C" fn(*const c_char, i32, *mut c_void);

    extern "C" {
        fn heymoss_macos_speech_auth_status() -> i32;
        fn heymoss_macos_trigger_speech_auth_async();
        fn heymoss_macos_transcribe_wav(
            wav_path: *const c_char,
            locale_id: *const c_char,
            out_text: *mut *mut c_char,
            out_error: *mut *mut c_char,
            out_used_on_device: *mut i32,
        ) -> i32;
        fn heymoss_macos_stream_stt_start(
            locale_id: *const c_char,
            callback: StreamSttCallback,
            user_data: *mut c_void,
            out_error: *mut *mut c_char,
        ) -> *mut c_void;
        fn heymoss_macos_stream_stt_push_pcm(handle: *mut c_void, samples: *const f32, count: i32);
        fn heymoss_macos_stream_stt_finish(handle: *mut c_void, out_text: *mut *mut c_char) -> i32;
        fn heymoss_macos_stream_stt_cancel(handle: *mut c_void);
        fn heymoss_macos_free_cstr(ptr: *mut c_char);
    }

    struct LiveCallbackBox {
        cb: Box<dyn Fn(String, bool) + Send + Sync>,
    }

    extern "C" fn live_stt_trampoline(
        text_ptr: *const c_char,
        is_final: i32,
        user_data: *mut c_void,
    ) {
        if text_ptr.is_null() || user_data.is_null() {
            return;
        }
        let text = unsafe { CStr::from_ptr(text_ptr).to_string_lossy().into_owned() };
        let ctx = unsafe { &*(user_data as *const LiveCallbackBox) };
        (ctx.cb)(text, is_final != 0);
    }

    pub struct MacOsLiveSpeechStream {
        handle: *mut c_void,
        cb_ptr: *mut LiveCallbackBox,
    }

    // SAFETY: The Objective-C session synchronizes all internal state behind `NSLock`,
    // and `cb_ptr` is freed only after `finish`/`cancel` detaches callbacks under lock.
    unsafe impl Send for MacOsLiveSpeechStream {}

    impl LiveSpeechStream for MacOsLiveSpeechStream {
        fn push_pcm_16k(&mut self, samples: &[f32]) {
            if self.handle.is_null() || samples.is_empty() {
                return;
            }
            unsafe {
                heymoss_macos_stream_stt_push_pcm(
                    self.handle,
                    samples.as_ptr(),
                    samples.len().min(i32::MAX as usize) as i32,
                );
            }
        }

        fn finish(mut self: Box<Self>) -> PlatformResult<Option<String>> {
            if self.handle.is_null() {
                return Ok(None);
            }
            let handle = std::mem::replace(&mut self.handle, std::ptr::null_mut());
            let mut raw_text: *mut c_char = std::ptr::null_mut();
            unsafe {
                heymoss_macos_stream_stt_finish(handle, &mut raw_text);
            }
            // Callback is now detached under Obj-C lock; safe to reclaim boxed closure
            let cb_ptr = std::mem::replace(&mut self.cb_ptr, std::ptr::null_mut());
            if !cb_ptr.is_null() {
                unsafe {
                    drop(Box::from_raw(cb_ptr));
                }
            }
            let owned = OwnedBridgeStr(raw_text);
            let txt = owned.into_string().trim().to_string();
            Ok(if txt.is_empty() { None } else { Some(txt) })
        }

        fn cancel(mut self: Box<Self>) {
            let handle = std::mem::replace(&mut self.handle, std::ptr::null_mut());
            if !handle.is_null() {
                unsafe {
                    heymoss_macos_stream_stt_cancel(handle);
                }
            }
            let cb_ptr = std::mem::replace(&mut self.cb_ptr, std::ptr::null_mut());
            if !cb_ptr.is_null() {
                unsafe {
                    drop(Box::from_raw(cb_ptr));
                }
            }
        }
    }

    impl Drop for MacOsLiveSpeechStream {
        fn drop(&mut self) {
            let handle = std::mem::replace(&mut self.handle, std::ptr::null_mut());
            if !handle.is_null() {
                unsafe {
                    heymoss_macos_stream_stt_cancel(handle);
                }
            }
            let cb_ptr = std::mem::replace(&mut self.cb_ptr, std::ptr::null_mut());
            if !cb_ptr.is_null() {
                unsafe {
                    drop(Box::from_raw(cb_ptr));
                }
            }
        }
    }

    pub fn start_live_stream(
        locale_id: &str,
        on_partial: Box<dyn Fn(String, bool) + Send + Sync>,
    ) -> PlatformResult<Option<Box<dyn LiveSpeechStream>>> {
        let c_locale = CString::new(if locale_id.trim().is_empty() {
            "zh-CN"
        } else {
            locale_id.trim()
        })
        .map_err(|_| PlatformError::Internal("locale contains interior NUL".into()))?;

        let cb_ptr = Box::into_raw(Box::new(LiveCallbackBox { cb: on_partial }));
        let mut raw_err: *mut c_char = std::ptr::null_mut();

        let handle = unsafe {
            heymoss_macos_stream_stt_start(
                c_locale.as_ptr(),
                live_stt_trampoline,
                cb_ptr as *mut c_void,
                &mut raw_err,
            )
        };
        let owned_err = OwnedBridgeStr(raw_err);

        if handle.is_null() {
            unsafe {
                drop(Box::from_raw(cb_ptr));
            }
            let err_msg = owned_err.into_string();
            if !err_msg.is_empty() {
                tracing::debug!(
                    "macOS live speech stream unavailable (fallback to WAV): {err_msg}"
                );
            }
            return Ok(None);
        }

        Ok(Some(Box::new(MacOsLiveSpeechStream { handle, cb_ptr })))
    }

    struct OwnedBridgeStr(*mut c_char);

    impl OwnedBridgeStr {
        fn into_string(self) -> String {
            if self.0.is_null() {
                return String::new();
            }
            unsafe { CStr::from_ptr(self.0).to_string_lossy().into_owned() }
        }
    }

    impl Drop for OwnedBridgeStr {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { heymoss_macos_free_cstr(self.0) };
            }
        }
    }

    pub fn speech_auth_status() -> i32 {
        unsafe { heymoss_macos_speech_auth_status() }
    }

    pub fn trigger_speech_auth_async() {
        unsafe { heymoss_macos_trigger_speech_auth_async() };
    }

    pub fn transcribe_file(wav_path: &Path, locale_id: &str) -> PlatformResult<(String, bool)> {
        let path_str = wav_path
            .to_str()
            .ok_or_else(|| PlatformError::Internal("invalid temp WAV path".into()))?;
        let c_path = CString::new(path_str)
            .map_err(|_| PlatformError::Internal("WAV path contains interior NUL".into()))?;
        let c_locale = CString::new(if locale_id.trim().is_empty() {
            "zh-CN"
        } else {
            locale_id.trim()
        })
        .map_err(|_| PlatformError::Internal("locale contains interior NUL".into()))?;

        let mut raw_text: *mut c_char = std::ptr::null_mut();
        let mut raw_err: *mut c_char = std::ptr::null_mut();
        let mut used_on_device: i32 = 0;

        let code = unsafe {
            heymoss_macos_transcribe_wav(
                c_path.as_ptr(),
                c_locale.as_ptr(),
                &mut raw_text,
                &mut raw_err,
                &mut used_on_device,
            )
        };

        let owned_text = OwnedBridgeStr(raw_text);
        let owned_err = OwnedBridgeStr(raw_err);

        match code {
            0 => Ok((
                owned_text.into_string().trim().to_string(),
                used_on_device != 0,
            )),
            1 => Err(PlatformError::PermissionDenied(owned_err.into_string())),
            _ => {
                let msg = owned_err.into_string();
                Err(PlatformError::Internal(if msg.is_empty() {
                    "macOS native speech recognition failed".into()
                } else {
                    msg
                }))
            }
        }
    }
}

#[cfg(target_os = "macos")]
struct TempFileGuard(PathBuf);

#[cfg(target_os = "macos")]
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
    }
}

#[cfg(target_os = "macos")]
static TEMP_STT_COUNTER: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "macos")]
impl SpeechRecognizerProvider for MacOsPlatform {
    fn transcribe_wav_native(
        &self,
        wav_bytes: &[u8],
        language: &str,
    ) -> PlatformResult<SpeechTranscriptionResult> {
        if wav_bytes.len() < 44 || &wav_bytes[0..4] != b"RIFF" || &wav_bytes[8..12] != b"WAVE" {
            return Err(PlatformError::Internal(
                "invalid WAV audio payload for native speech recognition".into(),
            ));
        }

        let started = Instant::now();
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let seq = TEMP_STT_COUNTER.fetch_add(1, AtomicOrdering::Relaxed);
        let pid = std::process::id();
        let wav_path = std::env::temp_dir().join(format!("heymoss-stt-{pid}-{stamp}-{seq}.wav"));
        fs::write(&wav_path, wav_bytes)
            .map_err(|e| PlatformError::Internal(format!("failed staging WAV for STT: {e}")))?;
        let _cleanup = TempFileGuard(wav_path.clone());

        let (text, on_device) = native_speech::transcribe_file(&wav_path, language)?;
        Ok(SpeechTranscriptionResult {
            text,
            latency_ms: started.elapsed().as_millis() as u64,
            engine: if on_device {
                "macos_speech_on_device".into()
            } else {
                "macos_speech_system".into()
            },
        })
    }

    fn start_live_speech_stream(
        &self,
        language: &str,
        on_partial: Box<dyn Fn(String, bool) + Send + Sync>,
    ) -> PlatformResult<Option<Box<dyn LiveSpeechStream>>> {
        native_speech::start_live_stream(language, on_partial)
    }
}

