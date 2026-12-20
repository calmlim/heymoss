use std::ffi::{c_char, c_void, CStr};
use std::ptr;

use crate::platform::traits::{
    AudioCaptureProvider, AudioSampleCallback, NativeAudioInputStream, PlatformError,
    PlatformResult,
};
use super::MacOsPlatform;

type PcmCallbackFn = Box<dyn Fn(&[f32], u32) + Send + Sync>;

extern "C" {
    fn heymoss_macos_free_cstr(ptr: *mut c_char);
    fn heymoss_macos_aec_start(
        on_pcm: extern "C" fn(*const f32, u32, u32, *mut c_void),
        user_data: *mut c_void,
        out_err: *mut *mut c_char,
    ) -> *mut c_void;
    fn heymoss_macos_aec_stop(handle: *mut c_void);
    fn heymoss_macos_is_system_audio_playing() -> i32;
}

extern "C" fn rust_aec_pcm_trampoline(
    samples: *const f32,
    frame_count: u32,
    sample_rate: u32,
    user_data: *mut c_void,
) {
    if samples.is_null() || frame_count == 0 || user_data.is_null() {
        return;
    }
    let slice = unsafe { std::slice::from_raw_parts(samples, frame_count as usize) };
    let cb = unsafe { &*(user_data as *const PcmCallbackFn) };
    cb(slice, sample_rate);
}

struct MacOsAecInputStream {
    handle: *mut c_void,
    cb_ptr: *mut PcmCallbackFn,
}

unsafe impl Send for MacOsAecInputStream {}

impl NativeAudioInputStream for MacOsAecInputStream {}

impl Drop for MacOsAecInputStream {
    fn drop(&mut self) {
        // Stop & dispose the AudioUnit synchronously first so no audio callback can
        // ever observe `cb_ptr` after we reclaim the boxed closure.
        if !self.handle.is_null() {
            unsafe {
                heymoss_macos_aec_stop(self.handle);
            }
            self.handle = ptr::null_mut();
        }
        if !self.cb_ptr.is_null() {
            unsafe {
                drop(Box::from_raw(self.cb_ptr));
            }
            self.cb_ptr = ptr::null_mut();
        }
    }
}

impl AudioCaptureProvider for MacOsPlatform {
    fn open_echo_cancelled_input_stream(
        &self,
        on_samples: AudioSampleCallback,
    ) -> PlatformResult<Option<Box<dyn NativeAudioInputStream>>> {
        let cb_ptr = Box::into_raw(Box::new(on_samples));
        let mut err_ptr: *mut c_char = ptr::null_mut();
        let handle = unsafe {
            heymoss_macos_aec_start(
                rust_aec_pcm_trampoline,
                cb_ptr as *mut c_void,
                &mut err_ptr,
            )
        };
        if handle.is_null() {
            unsafe {
                drop(Box::from_raw(cb_ptr));
            }
            let msg = if !err_ptr.is_null() {
                let s = unsafe { CStr::from_ptr(err_ptr) }
                    .to_string_lossy()
                    .into_owned();
                unsafe { heymoss_macos_free_cstr(err_ptr) };
                s
            } else {
                "Unknown VoiceProcessingIO initialization failure".into()
            };
            return Err(PlatformError::Internal(msg));
        }
        if !err_ptr.is_null() {
            unsafe { heymoss_macos_free_cstr(err_ptr) };
        }
        Ok(Some(Box::new(MacOsAecInputStream { handle, cb_ptr })))
    }

    fn is_system_audio_playing(&self) -> bool {
        unsafe { heymoss_macos_is_system_audio_playing() != 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn macos_system_audio_playback_probe_returns_cleanly() {
        let plat = MacOsPlatform::new();
        // Must never block, prompt, or panic regardless of whether music is currently playing.
        let _playing = plat.is_system_audio_playing();
    }

    #[test]
    fn macos_vpio_echo_cancelled_stream_opens_and_stops_cleanly() {
        let plat = MacOsPlatform::new();
        let frames_seen = Arc::new(AtomicUsize::new(0));
        let counter = frames_seen.clone();
        match plat.open_echo_cancelled_input_stream(Box::new(move |samples, sr| {
            assert_eq!(sr, 16_000);
            counter.fetch_add(samples.len(), Ordering::Relaxed);
        })) {
            Ok(Some(stream)) => {
                std::thread::sleep(Duration::from_millis(260));
                let received = frames_seen.load(Ordering::Relaxed);
                eprintln!("[macOS VPIO test] received {received} 16kHz echo-cancelled PCM frames in 260ms");
                drop(stream);
                // Dropping must synchronously stop the AudioUnit with zero UAF / crash.
            }
            Ok(None) => panic!("macOS must return Some(VoiceProcessingIO) when initialized"),
            Err(err) => {
                // Headless CI runners without an audio device or mic TCC may fail cleanly.
                eprintln!("[macOS VPIO test] graceful fallback error: {err}");
            }
        }
    }
}
