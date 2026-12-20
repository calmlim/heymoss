use crate::platform::traits::{DesktopPlatform, LiveSpeechStream, NativeAudioInputStream};
use base64::Engine;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const TARGET_SAMPLE_RATE: u32 = 16_000;
const MAX_RECORDING_SAMPLES: usize = (TARGET_SAMPLE_RATE as usize) * 60; // 60s safety cap per utterance
const PRE_ROLL_SAMPLES: usize = (TARGET_SAMPLE_RATE as usize) / 2; // 500ms ring buffer (32 KB)
const VAD_ARM_HOLD_SAMPLES: usize = (TARGET_SAMPLE_RATE as usize) / 10; // ~100ms continuous voice to trigger capture
const LIVE_STT_CHUNK_SAMPLES: usize = 960; // ~60ms at 16kHz mono

pub type LiveSttFactory = Box<dyn FnOnce() -> Option<Box<dyn LiveSpeechStream>> + Send>;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSpectrumPayload {
    pub amplitude: f32,
    pub bands: [f32; 3],
    pub speech_detected: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceInterimPayload {
    pub text: String,
    pub is_final: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeRecordingResult {
    pub wav_base64: String,
    pub mime_type: String,
    pub duration_ms: u64,
    pub voiced_ms: u64,
    pub sample_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub live_transcript: Option<String>,
}

/// Zero-token local utterance gate:
/// - In `gated = true` mode (ambient / continuous listening), silence stays exclusively inside
///   a fixed 500ms ring buffer (`pre_roll`, <= 32 KB) with zero memory growth and zero samples
///   sent to OS or cloud STT.
/// - Once local VAD confirms >= 100ms of real speech, `pre_roll` is flushed into the utterance
///   buffer (preserving the first syllable) and live streaming begins on demand.
#[derive(Debug)]
pub struct VadUtteranceGate {
    gated: bool,
    armed_waiting_speech: bool,
    pre_roll_cap: usize,
    max_utterance_samples: usize,
    pre_roll: VecDeque<f32>,
    utterance: Vec<f32>,
    consecutive_voiced_samples: usize,
    voiced_samples: usize,
}

impl VadUtteranceGate {
    pub fn new(gated: bool) -> Self {
        Self::with_limits(gated, PRE_ROLL_SAMPLES, MAX_RECORDING_SAMPLES)
    }

    pub fn with_limits(gated: bool, pre_roll_cap: usize, max_utterance_samples: usize) -> Self {
        Self {
            gated,
            armed_waiting_speech: gated,
            pre_roll_cap,
            max_utterance_samples,
            pre_roll: VecDeque::with_capacity(pre_roll_cap + 512),
            utterance: Vec::with_capacity(if gated {
                0
            } else {
                (TARGET_SAMPLE_RATE as usize) * 5
            }),
            consecutive_voiced_samples: 0,
            voiced_samples: 0,
        }
    }

    /// Processes a chunk of downsampled 16kHz mono samples and returns any newly committed
    /// speech samples that should be forwarded to live streaming STT (empty while still armed).
    pub fn push_16k_frame(&mut self, frame_16k: &[f32], speech_detected: bool) -> Vec<f32> {
        if frame_16k.is_empty() {
            return Vec::new();
        }

        if self.armed_waiting_speech {
            for &s in frame_16k {
                if self.pre_roll.len() >= self.pre_roll_cap {
                    self.pre_roll.pop_front();
                }
                self.pre_roll.push_back(s);
            }
            if speech_detected {
                self.consecutive_voiced_samples = self
                    .consecutive_voiced_samples
                    .saturating_add(frame_16k.len());
                if self.consecutive_voiced_samples >= VAD_ARM_HOLD_SAMPLES {
                    self.armed_waiting_speech = false;
                    self.voiced_samples = self
                        .voiced_samples
                        .saturating_add(self.consecutive_voiced_samples);
                    let mut committed = Vec::with_capacity(self.pre_roll.len());
                    while let Some(s) = self.pre_roll.pop_front() {
                        if self.utterance.len() < self.max_utterance_samples {
                            self.utterance.push(s);
                            committed.push(s);
                        }
                    }
                    return committed;
                }
            } else {
                self.consecutive_voiced_samples = 0;
            }
            return Vec::new();
        }

        if speech_detected {
            self.voiced_samples = self.voiced_samples.saturating_add(frame_16k.len());
        }
        let remaining = self
            .max_utterance_samples
            .saturating_sub(self.utterance.len());
        let take_n = remaining.min(frame_16k.len());
        if take_n > 0 {
            let slice = &frame_16k[..take_n];
            self.utterance.extend_from_slice(slice);
            return slice.to_vec();
        }
        Vec::new()
    }

    pub fn is_gated(&self) -> bool {
        self.gated
    }

    pub fn is_capturing(&self) -> bool {
        !self.armed_waiting_speech
    }

    pub fn voiced_ms(&self) -> u64 {
        ((self.voiced_samples as u64) * 1000) / (TARGET_SAMPLE_RATE as u64)
    }

    pub fn samples(&self) -> &[f32] {
        &self.utterance
    }
}

/// Lightweight zero-dependency acoustic speech discriminator for continuous ambient listening.
/// Rejects sharp mechanical clicks/keystrokes (high crest factor), low-frequency HVAC/mains hum
/// (low spectral slope / ZCR), and broadband hiss (excessive ZCR) before waking STT.
pub fn is_speech_like_acoustic_frame(
    mono: &[f32],
    sample_rate: u32,
    rms: f32,
    high_rms: f32,
) -> bool {
    if mono.len() < 16 || sample_rate == 0 || rms <= 1e-5 {
        return false;
    }
    let mut peak = 0.0f32;
    let mut zero_crossings = 0usize;
    let mut prev = mono[0];
    for &s in mono.iter().skip(1) {
        let abs_s = s.abs();
        if abs_s > peak {
            peak = abs_s;
        }
        if (s >= 0.0 && prev < 0.0) || (s < 0.0 && prev >= 0.0) {
            zero_crossings += 1;
        }
        prev = s;
    }
    let crest_factor = peak / rms;
    // Sharp percussive spikes (keyboards, mouse clicks, desk taps) have extreme crest factors
    if crest_factor > 6.8 {
        return false;
    }
    // Convert zero-crossing rate into approximate dominant frequency in Hz
    let approx_hz = (zero_crossings as f32) * (sample_rate as f32) / (2.0 * (mono.len() as f32));
    if !(60.0..=4200.0).contains(&approx_hz) {
        return false;
    }
    let spectral_slope = high_rms / rms;
    (0.045..=1.55).contains(&spectral_slope)
}

#[derive(Debug, Clone, Copy)]
pub struct MicCaptureOptions {
    pub vad_threshold: f32,
    pub gated: bool,
    pub echo_cancellation: bool,
    pub pause_on_system_audio: bool,
}

enum AudioCommand {
    Start {
        app: AppHandle,
        platform: Arc<dyn DesktopPlatform>,
        options: MicCaptureOptions,
        live_stt_factory: Option<LiveSttFactory>,
        reply: Sender<Result<(), String>>,
    },
    Stop {
        reply: Sender<Result<NativeRecordingResult, String>>,
    },
    Cancel {
        reply: Sender<Result<(), String>>,
    },
}

/// Cross-platform native microphone capture engine (macOS VoiceProcessingIO AEC /
/// CoreAudio / Windows WASAPI), completely independent of WebView `navigator.mediaDevices` limits.
pub struct NativeAudioEngine {
    cmd_tx: Mutex<Sender<AudioCommand>>,
}

impl NativeAudioEngine {
    pub fn new() -> Self {
        let (tx, rx) = mpsc::channel::<AudioCommand>();
        thread::spawn(move || audio_worker_loop(rx));
        Self {
            cmd_tx: Mutex::new(tx),
        }
    }

    pub fn start_recording(
        &self,
        app: AppHandle,
        platform: Arc<dyn DesktopPlatform>,
        options: MicCaptureOptions,
        live_stt_factory: Option<LiveSttFactory>,
    ) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        {
            let guard = self.cmd_tx.lock().map_err(|e| e.to_string())?;
            guard
                .send(AudioCommand::Start {
                    app,
                    platform,
                    options,
                    live_stt_factory,
                    reply: reply_tx,
                })
                .map_err(|e| format!("Audio worker unavailable: {e}"))?;
        }
        reply_rx
            .recv()
            .map_err(|e| format!("Audio worker stopped: {e}"))?
    }

    pub fn stop_recording(&self) -> Result<NativeRecordingResult, String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        {
            let guard = self.cmd_tx.lock().map_err(|e| e.to_string())?;
            guard
                .send(AudioCommand::Stop { reply: reply_tx })
                .map_err(|e| format!("Audio worker unavailable: {e}"))?;
        }
        reply_rx
            .recv()
            .map_err(|e| format!("Audio worker stopped: {e}"))?
    }

    pub fn cancel_recording(&self) -> Result<(), String> {
        let (reply_tx, reply_rx) = mpsc::channel();
        {
            let guard = self.cmd_tx.lock().map_err(|e| e.to_string())?;
            guard
                .send(AudioCommand::Cancel { reply: reply_tx })
                .map_err(|e| format!("Audio worker unavailable: {e}"))?;
        }
        reply_rx
            .recv()
            .map_err(|e| format!("Audio worker stopped: {e}"))?
    }
}

impl Default for NativeAudioEngine {
    fn default() -> Self {
        Self::new()
    }
}

struct LiveSttFeeder {
    tx: Option<SyncSender<Vec<f32>>>,
    join: Option<JoinHandle<Option<Box<dyn LiveSpeechStream>>>>,
}

impl LiveSttFeeder {
    fn finish(mut self) -> Option<String> {
        // Close channel first so the feeder thread exits promptly
        drop(self.tx.take());
        if let Some(handle) = self.join.take() {
            if let Ok(Some(stt)) = handle.join() {
                if let Ok(txt) = stt.finish() {
                    return txt;
                }
            }
        }
        None
    }

    fn cancel(mut self) {
        drop(self.tx.take());
        if let Some(handle) = self.join.take() {
            if let Ok(Some(stt)) = handle.join() {
                stt.cancel();
            }
        }
    }
}

#[allow(dead_code)]
enum MicBackendStream {
    NativeAec(Box<dyn NativeAudioInputStream>),
    Cpal(cpal::Stream),
}

struct ActiveCapture {
    _stream: MicBackendStream,
    media_poll_stop: Option<Arc<AtomicBool>>,
    gate: Arc<Mutex<VadUtteranceGate>>,
    live_batch: Arc<Mutex<Vec<f32>>>,
    live_feeder: Option<LiveSttFeeder>,
}

impl ActiveCapture {
    fn stop_media_poller(&mut self) {
        if let Some(stop) = self.media_poll_stop.take() {
            stop.store(true, Ordering::Relaxed);
        }
    }
}

fn audio_worker_loop(rx: mpsc::Receiver<AudioCommand>) {
    let mut active: Option<ActiveCapture> = None;

    while let Ok(cmd) = rx.recv() {
        match cmd {
            AudioCommand::Start {
                app,
                platform,
                options,
                live_stt_factory,
                reply,
            } => {
                // Clean up any existing capture & streaming STT before opening a fresh one
                if let Some(mut prev) = active.take() {
                    prev.stop_media_poller();
                    drop(prev._stream);
                    if let Some(feeder) = prev.live_feeder {
                        feeder.cancel();
                    }
                }
                match open_default_mic_stream(app, platform, options, live_stt_factory) {
                    Ok(capture) => {
                        active = Some(capture);
                        let _ = reply.send(Ok(()));
                    }
                    Err(err) => {
                        let _ = reply.send(Err(err));
                    }
                }
            }
            AudioCommand::Stop { reply } => {
                if let Some(mut capture) = active.take() {
                    capture.stop_media_poller();
                    drop(capture._stream);
                    let (samples, voiced_ms, was_gated) = capture
                        .gate
                        .lock()
                        .map(|g| (g.samples().to_vec(), g.voiced_ms(), g.is_gated()))
                        .unwrap_or_else(|_| (Vec::new(), 0, true));
                    // Fast zero-stall rejection: in gated mode, brief clicks/coughs (<220ms voiced)
                    // cancel the OS live recognizer immediately instead of waiting up to 1.2s for finish().
                    let discard_short_noise = was_gated && (samples.is_empty() || voiced_ms < 220);
                    let live_transcript = if discard_short_noise {
                        if let Some(feeder) = capture.live_feeder {
                            feeder.cancel();
                        }
                        None
                    } else {
                        // Flush trailing <60ms PCM samples so the final syllable reaches streaming STT
                        if let Some(ref mut feeder) = capture.live_feeder {
                            if let (Some(ref tx), Ok(mut tail)) =
                                (&feeder.tx, capture.live_batch.lock())
                            {
                                if !tail.is_empty() {
                                    let rem = std::mem::take(&mut *tail);
                                    let _ = tx.try_send(rem);
                                }
                            }
                        }
                        capture.live_feeder.and_then(|f| f.finish())
                    };
                    let duration_ms = ((samples.len() as u64) * 1000) / (TARGET_SAMPLE_RATE as u64);
                    let wav_base64 = if samples.is_empty() || discard_short_noise {
                        String::new()
                    } else {
                        let wav_bytes = encode_wav_16khz_mono_i16(&samples);
                        base64::engine::general_purpose::STANDARD.encode(wav_bytes)
                    };
                    let _ = reply.send(Ok(NativeRecordingResult {
                        wav_base64,
                        mime_type: "audio/wav".into(),
                        duration_ms,
                        voiced_ms,
                        sample_count: samples.len(),
                        live_transcript,
                    }));
                } else {
                    let _ = reply.send(Ok(NativeRecordingResult {
                        wav_base64: String::new(),
                        mime_type: "audio/wav".into(),
                        duration_ms: 0,
                        voiced_ms: 0,
                        sample_count: 0,
                        live_transcript: None,
                    }));
                }
            }
            AudioCommand::Cancel { reply } => {
                if let Some(mut capture) = active.take() {
                    capture.stop_media_poller();
                    drop(capture._stream);
                    if let Some(feeder) = capture.live_feeder {
                        feeder.cancel();
                    }
                }
                let _ = reply.send(Ok(()));
            }
        }
    }
}

fn open_default_mic_stream(
    app: AppHandle,
    platform: Arc<dyn DesktopPlatform>,
    options: MicCaptureOptions,
    live_stt_factory: Option<LiveSttFactory>,
) -> Result<ActiveCapture, String> {
    let MicCaptureOptions {
        vad_threshold,
        gated,
        echo_cancellation,
        pause_on_system_audio,
    } = options;
    let gate = Arc::new(Mutex::new(VadUtteranceGate::new(gated)));
    let gate_ref = gate.clone();
    let resample_cursor = Arc::new(Mutex::new(0.0f64));
    let cursor_ref = resample_cursor.clone();
    let prev_sample = Arc::new(Mutex::new(0.0f32));
    let prev_ref = prev_sample.clone();
    // Adaptive noise-floor tracker so normal laptop speech (RMS ~0.010-0.028)
    // reliably triggers auto-stop VAD even when static config threshold is 0.035.
    let vad_state = Arc::new(Mutex::new((0.004f32, 0u32, false)));
    let vad_state_ref = vad_state.clone();
    let max_trigger_threshold = vad_threshold.clamp(0.011, 0.022);

    // Optional zero-blocking background monitor for system media playback guard
    // so the real-time audio callback only performs a single relaxed atomic load.
    let (media_playing, media_poll_stop) = if gated && pause_on_system_audio {
        let playing = Arc::new(AtomicBool::new(platform.is_system_audio_playing()));
        let stop = Arc::new(AtomicBool::new(false));
        let playing_bg = playing.clone();
        let stop_bg = stop.clone();
        let plat_bg = platform.clone();
        thread::spawn(move || {
            while !stop_bg.load(Ordering::Relaxed) {
                playing_bg.store(plat_bg.is_system_audio_playing(), Ordering::Relaxed);
                thread::sleep(Duration::from_millis(300));
            }
        });
        (Some(playing), Some(stop))
    } else {
        (None, None)
    };

    // Spawn non-blocking background feeder thread for live streaming OS speech recognition.
    // When `gated = true`, the OS speech recognizer is lazily initialized ONLY when the first
    // real voiced chunk arrives (zero idle OS recognizer timeout or background cost).
    let (live_tx_for_cb, live_feeder) = if let Some(factory) = live_stt_factory {
        let (eager_stt, lazy_factory) = if gated {
            (None, Some(factory))
        } else {
            (factory(), None)
        };
        if !gated && eager_stt.is_none() {
            (None, None)
        } else {
            let (tx, rx_chunks) = mpsc::sync_channel::<Vec<f32>>(96);
            let tx_clone = tx.clone();
            let join = thread::spawn(move || {
                let mut stt_opt = eager_stt;
                let mut pending_factory = lazy_factory;
                while let Ok(chunk) = rx_chunks.recv() {
                    if stt_opt.is_none() {
                        if let Some(f) = pending_factory.take() {
                            stt_opt = f();
                        }
                    }
                    if let Some(ref mut stt) = stt_opt {
                        stt.push_pcm_16k(&chunk);
                    }
                }
                stt_opt
            });
            (
                Some(tx_clone),
                Some(LiveSttFeeder {
                    tx: Some(tx),
                    join: Some(join),
                }),
            )
        }
    } else {
        (None, None)
    };
    let live_batch = Arc::new(Mutex::new(Vec::<f32>::with_capacity(
        LIVE_STT_CHUNK_SAMPLES * 2,
    )));
    let live_batch_ref = live_batch.clone();

    let process_mono = Arc::new(move |mono: &[f32], input_sample_rate: u32| {
        if mono.is_empty() || input_sample_rate == 0 {
            return;
        }

        let media_suppressed = media_playing
            .as_ref()
            .is_some_and(|flag| flag.load(Ordering::Relaxed));
        if media_suppressed {
            let already_capturing = gate_ref.lock().map(|g| g.is_capturing()).unwrap_or(false);
            if !already_capturing {
                // Suppress speaker media playback cleanly before wake-up while keeping UI calm
                let _ = app.emit(
                    "heymoss://audio-spectrum",
                    AudioSpectrumPayload {
                        amplitude: 0.0,
                        bands: [0.0, 0.0, 0.0],
                        speech_detected: false,
                    },
                );
                return;
            }
        }

        // Compute live RMS amplitude and lightweight 3-band spectral split (low/mid/high)
        let mut sum_sq = 0.0f32;
        let mut diff_sq = 0.0f32;
        let mut prev = prev_ref.lock().map(|g| *g).unwrap_or(0.0);
        for &s in mono {
            sum_sq += s * s;
            let d = s - prev;
            diff_sq += d * d;
            prev = s;
        }
        if let Ok(mut g) = prev_ref.lock() {
            *g = prev;
        }

        let rms = (sum_sq / mono.len() as f32).sqrt();
        let high_rms = (diff_sq / mono.len() as f32).sqrt();
        let amplitude = (rms * 6.4).clamp(0.0, 1.0);
        let high = (high_rms * 4.5).clamp(0.0, 1.0);
        let low = (amplitude * 1.15 - high * 0.35).clamp(0.0, 1.0);
        let mid = ((amplitude + high) * 0.55).clamp(0.0, 1.0);

        let speech_detected = if let Ok(mut st) = vad_state_ref.lock() {
            let (ref mut noise_floor, ref mut frames, ref mut in_speech) = *st;
            *frames = frames.saturating_add(1);
            if *frames <= 6 {
                // Fast initial ambient calibration (~150ms)
                *noise_floor = if *frames == 1 {
                    rms.min(0.02)
                } else {
                    (*noise_floor * 0.72 + rms.min(0.02) * 0.28).max(0.001)
                };
                false
            } else {
                let enter_thresh = (*noise_floor * 2.35).clamp(0.0075, max_trigger_threshold);
                let hold_thresh = enter_thresh * 0.72;
                let energy_hit = if *in_speech {
                    rms >= hold_thresh
                } else {
                    rms >= enter_thresh
                };
                // In ambient gated mode before speech is locked in, apply acoustic vocal
                // discrimination so keyboard clicks, hum, and hiss don't false-wake STT.
                let detected = if energy_hit && gated && !*in_speech {
                    is_speech_like_acoustic_frame(mono, input_sample_rate, rms, high_rms)
                } else {
                    energy_hit
                };
                *in_speech = detected;
                if !detected {
                    // Gently adapt noise floor during silence
                    *noise_floor = (*noise_floor * 0.96 + rms.min(0.02) * 0.04).max(0.001);
                }
                detected
            }
        } else {
            rms >= max_trigger_threshold
        };

        let _ = app.emit(
            "heymoss://audio-spectrum",
            AudioSpectrumPayload {
                amplitude,
                bands: [low, mid, high],
                speech_detected,
            },
        );

        // Pass through 16kHz directly (e.g. macOS VoiceProcessingIO) or downsample from native rate
        if let (Ok(mut gate_guard), Ok(mut cursor)) = (gate_ref.lock(), cursor_ref.lock()) {
            let committed = if input_sample_rate == TARGET_SAMPLE_RATE {
                gate_guard.push_16k_frame(mono, speech_detected)
            } else {
                let resampler_ratio = (input_sample_rate as f64) / (TARGET_SAMPLE_RATE as f64);
                let mut frame_16k =
                    Vec::with_capacity(((mono.len() as f64) / resampler_ratio) as usize + 2);
                let mut pos = *cursor;
                while (pos as usize) < mono.len() {
                    frame_16k.push(mono[pos as usize]);
                    pos += resampler_ratio;
                }
                *cursor = pos - mono.len() as f64;
                gate_guard.push_16k_frame(&frame_16k, speech_detected)
            };

            if !committed.is_empty() {
                if let Some(ref tx) = live_tx_for_cb {
                    if let Ok(mut batch) = live_batch_ref.lock() {
                        batch.extend_from_slice(&committed);
                        if batch.len() >= LIVE_STT_CHUNK_SAMPLES {
                            let to_send = std::mem::take(&mut *batch);
                            let _ = tx.try_send(to_send);
                        }
                    }
                }
            }
        }
    });

    // Prefer OS-native system-wide echo cancellation (macOS VoiceProcessingIO) when enabled,
    // gracefully falling back to raw `cpal` capture if the platform delegates or rejects VPIO.
    if echo_cancellation {
        let cb_aec = process_mono.clone();
        match platform.open_echo_cancelled_input_stream(Box::new(move |mono, sr| {
            cb_aec(mono, sr);
        })) {
            Ok(Some(native_stream)) => {
                tracing::info!("Started OS-native echo-cancelled microphone stream (AEC enabled)");
                return Ok(ActiveCapture {
                    _stream: MicBackendStream::NativeAec(native_stream),
                    media_poll_stop,
                    gate,
                    live_batch,
                    live_feeder,
                });
            }
            Ok(None) => {}
            Err(err) => {
                tracing::warn!(
                    "OS-native echo-cancelled stream unavailable ({err}); falling back to cpal"
                );
            }
        }
    }

    let host = cpal::default_host();
    let device = host
        .default_input_device()
        .ok_or_else(|| "未检测到默认麦克风设备，请在系统设置中检查音频输入设备。".to_string())?;

    let supported_cfg = device
        .default_input_config()
        .map_err(|e| format!("读取麦克风配置失败（请检查系统麦克风权限）: {e}"))?;

    let sample_rate = supported_cfg.sample_rate().0;
    let channels = supported_cfg.channels() as usize;
    let sample_format = supported_cfg.sample_format();
    let config: cpal::StreamConfig = supported_cfg.into();

    let err_fn = |err| {
        tracing::warn!("cpal input stream error: {err}");
    };

    let cb_cpal = process_mono.clone();
    let stream = match sample_format {
        cpal::SampleFormat::F32 => device.build_input_stream(
            &config,
            move |data: &[f32], _| {
                let mono = mix_to_mono_f32(data, channels);
                cb_cpal(&mono, sample_rate);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::I16 => device.build_input_stream(
            &config,
            move |data: &[i16], _| {
                let f32_data: Vec<f32> = data.iter().map(|&s| s as f32 / 32768.0).collect();
                let mono = mix_to_mono_f32(&f32_data, channels);
                cb_cpal(&mono, sample_rate);
            },
            err_fn,
            None,
        ),
        cpal::SampleFormat::U16 => device.build_input_stream(
            &config,
            move |data: &[u16], _| {
                let f32_data: Vec<f32> = data
                    .iter()
                    .map(|&s| (s as f32 - 32768.0) / 32768.0)
                    .collect();
                let mono = mix_to_mono_f32(&f32_data, channels);
                cb_cpal(&mono, sample_rate);
            },
            err_fn,
            None,
        ),
        other => {
            if let Some(stop) = media_poll_stop {
                stop.store(true, Ordering::Relaxed);
            }
            return Err(format!("Unsupported microphone sample format: {other:?}"));
        }
    }
    .map_err(|e| {
        if let Some(ref stop) = media_poll_stop {
            stop.store(true, Ordering::Relaxed);
        }
        format!("无法打开麦克风输入流（请在 macOS 系统设置 -> 隐私与安全性 -> 麦克风 中允许 HeyMoss）: {e}")
    })?;

    if let Err(e) = stream.play() {
        if let Some(stop) = media_poll_stop {
            stop.store(true, Ordering::Relaxed);
        }
        return Err(format!("启动麦克风录音流失败: {e}"));
    }

    Ok(ActiveCapture {
        _stream: MicBackendStream::Cpal(stream),
        media_poll_stop,
        gate,
        live_batch,
        live_feeder,
    })
}

fn mix_to_mono_f32(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return interleaved.to_vec();
    }
    let frames = interleaved.len() / channels;
    let mut mono = Vec::with_capacity(frames);
    let inv = 1.0 / (channels as f32);
    for frame in interleaved.chunks_exact(channels) {
        let sum: f32 = frame.iter().copied().sum();
        mono.push(sum * inv);
    }
    mono
}

/// Encodes normalized [-1.0, 1.0] 16kHz mono float samples into a standard RIFF/WAVE PCM16 buffer.
pub fn encode_wav_16khz_mono_i16(samples: &[f32]) -> Vec<u8> {
    let num_samples = samples.len();
    let data_bytes = (num_samples * 2) as u32;
    let riff_size = 36 + data_bytes;
    let mut out = Vec::with_capacity(44 + data_bytes as usize);

    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes()); // PCM fmt chunk size
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM format
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&TARGET_SAMPLE_RATE.to_le_bytes());
    out.extend_from_slice(&(TARGET_SAMPLE_RATE * 2).to_le_bytes()); // byte rate
    out.extend_from_slice(&2u16.to_le_bytes()); // block align
    out.extend_from_slice(&16u16.to_le_bytes()); // bits per sample
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in samples {
        let clamped = s.clamp(-1.0, 1.0);
        let pcm = (clamped * 32767.0) as i16;
        out.extend_from_slice(&pcm.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::{
        encode_wav_16khz_mono_i16, is_speech_like_acoustic_frame, NativeAudioEngine,
        VadUtteranceGate, PRE_ROLL_SAMPLES,
    };

    #[test]
    fn encodes_valid_16khz_pcm16_wav_header_and_payload() {
        let samples = vec![0.0f32, 0.5, -0.5, 1.0, -1.0];
        let wav = encode_wav_16khz_mono_i16(&samples);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(wav.len(), 44 + samples.len() * 2);
    }

    #[test]
    fn cancel_and_stop_when_idle_return_cleanly_without_blocking() {
        let engine = NativeAudioEngine::new();
        assert!(engine.cancel_recording().is_ok());
        let idle = engine
            .stop_recording()
            .expect("stop_recording when idle succeeds");
        assert_eq!(idle.sample_count, 0);
        assert_eq!(idle.voiced_ms, 0);
        assert!(idle.live_transcript.is_none());
    }

    #[test]
    fn vad_gate_discards_hours_of_silence_and_preserves_500ms_pre_roll_on_speech() {
        let mut gate = VadUtteranceGate::new(true);
        let silence_chunk = vec![0.001f32; 1600]; // 100ms
                                                  // Feed 120 seconds of silence (far beyond 60s max utterance cap)
        for _ in 0..1200 {
            let committed = gate.push_16k_frame(&silence_chunk, false);
            assert!(committed.is_empty());
        }
        assert!(!gate.is_capturing());
        assert_eq!(gate.samples().len(), 0);
        assert_eq!(gate.voiced_ms(), 0);

        // Single brief click (<100ms) followed by silence must NOT trigger capture
        let short_click = vec![0.3f32; 400]; // 25ms
        assert!(gate.push_16k_frame(&short_click, true).is_empty());
        assert!(gate.push_16k_frame(&silence_chunk, false).is_empty());
        assert!(!gate.is_capturing());

        // Real speech (>=100ms) flushes the 500ms ring buffer pre-roll without dropping first word
        let speech_chunk = vec![0.25f32; 1600]; // 100ms
        let first_commit = gate.push_16k_frame(&speech_chunk, true);
        assert!(gate.is_capturing());
        assert_eq!(first_commit.len(), PRE_ROLL_SAMPLES);
        assert_eq!(gate.samples().len(), PRE_ROLL_SAMPLES);
        assert!(gate.voiced_ms() >= 100);
    }

    #[test]
    fn acoustic_speech_discriminator_accepts_voice_and_rejects_clicks_hum_and_hiss() {
        let sr = 16_000u32;
        let n = 480usize; // 30ms frame

        let measure = |buf: &[f32]| -> (f32, f32) {
            let mut sum_sq = 0.0f32;
            let mut diff_sq = 0.0f32;
            let mut prev = buf[0];
            for &s in buf {
                sum_sq += s * s;
                let d = s - prev;
                diff_sq += d * d;
                prev = s;
            }
            (
                (sum_sq / buf.len() as f32).sqrt(),
                (diff_sq / buf.len() as f32).sqrt(),
            )
        };

        // 1. Human vocal formants (220Hz fundamental + 880Hz harmonic) -> accepted
        let voice: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f32 / sr as f32;
                0.22 * (2.0 * std::f32::consts::PI * 220.0 * t).sin()
                    + 0.12 * (2.0 * std::f32::consts::PI * 880.0 * t).sin()
            })
            .collect();
        let (v_rms, v_high) = measure(&voice);
        assert!(is_speech_like_acoustic_frame(&voice, sr, v_rms, v_high));

        // 2. Sharp mechanical keyboard spike (extreme crest factor) -> rejected
        let mut click = vec![0.002f32; n];
        click[100] = 0.95;
        click[101] = -0.85;
        let (c_rms, c_high) = measure(&click);
        assert!(!is_speech_like_acoustic_frame(&click, sr, c_rms, c_high));

        // 3. Low-frequency 35Hz HVAC rumble -> rejected
        let rumble: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f32 / sr as f32;
                0.25 * (2.0 * std::f32::consts::PI * 35.0 * t).sin()
            })
            .collect();
        let (r_rms, r_high) = measure(&rumble);
        assert!(!is_speech_like_acoustic_frame(&rumble, sr, r_rms, r_high));

        // 4. High-frequency 6.5kHz hiss -> rejected
        let hiss: Vec<f32> = (0..n)
            .map(|i| {
                let t = i as f32 / sr as f32;
                0.2 * (2.0 * std::f32::consts::PI * 6500.0 * t).sin()
            })
            .collect();
        let (h_rms, h_high) = measure(&hiss);
        assert!(!is_speech_like_acoustic_frame(&hiss, sr, h_rms, h_high));
    }
}
