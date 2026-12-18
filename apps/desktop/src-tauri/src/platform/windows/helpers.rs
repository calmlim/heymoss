use base64::Engine as _;

use super::super::traits::{CapturedScreenFrame, PlatformError, PlatformResult};

/// Encodes a PowerShell script as UTF-16LE Base64 for `-EncodedCommand`, completely
/// bypassing Windows `CreateProcessW` / PowerShell quote stripping and encoding issues.
pub fn encode_powershell_utf16le_base64(script: &str) -> String {
    let mut utf16_bytes = Vec::with_capacity(script.len().saturating_mul(2));
    for unit in script.encode_utf16() {
        utf16_bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(utf16_bytes)
}

/// Computes aspect-ratio-preserving target dimensions bounded by `max_dimension_px`.
pub fn compute_scaled_capture_dimensions(width: u32, height: u32, max_dimension_px: u32) -> (u32, u32) {
    let w = width.max(1);
    let h = height.max(1);
    let cap = max_dimension_px.clamp(256, 2048);
    let longest = w.max(h);
    if longest <= cap {
        return (w, h);
    }
    let scale = f64::from(cap) / f64::from(longest);
    let out_w = ((f64::from(w) * scale).round() as u32).max(1);
    let out_h = ((f64::from(h) * scale).round() as u32).max(1);
    (out_w, out_h)
}

/// Converts normalized f32 PCM samples (`[-1.0, 1.0]`) into 16-bit little-endian signed PCM bytes.
pub fn f32_pcm_to_i16_le_bytes(samples: &[f32], out: &mut Vec<u8>) {
    out.clear();
    out.reserve(samples.len().saturating_mul(2));
    for &sample in samples {
        let clamped = if sample.is_finite() {
            sample.clamp(-1.0, 1.0)
        } else {
            0.0
        };
        let i16_val = (clamped * f32::from(i16::MAX)).round() as i16;
        out.extend_from_slice(&i16_val.to_le_bytes());
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WinSpeechStreamEvent {
    Ready,
    Partial(String),
    Final(String),
    Error(String),
}

/// Parses one newline-delimited protocol line emitted by the Windows live speech helper process.
pub fn parse_live_speech_line(line: &str) -> Option<WinSpeechStreamEvent> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed == "READY" {
        return Some(WinSpeechStreamEvent::Ready);
    }
    if let Some(rest) = trimmed.strip_prefix("PARTIAL:") {
        let text = rest.trim();
        if !text.is_empty() {
            return Some(WinSpeechStreamEvent::Partial(text.to_string()));
        }
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("FINAL:") {
        let text = rest.trim();
        if !text.is_empty() {
            return Some(WinSpeechStreamEvent::Final(text.to_string()));
        }
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("ERR:") {
        return Some(WinSpeechStreamEvent::Error(rest.trim().to_string()));
    }
    None
}

/// Joins committed speech clauses with the in-flight partial hypothesis so UI captions
/// grow monotonically across pauses within a single live turn.
#[derive(Debug, Default)]
pub struct WinSpeechTranscriptAccumulator {
    committed: Vec<String>,
    current_partial: String,
}

impl WinSpeechTranscriptAccumulator {
    pub fn push_partial(&mut self, text: &str) -> String {
        self.current_partial = text.trim().to_string();
        self.combined()
    }

    pub fn push_final(&mut self, text: &str) -> String {
        let clean = text.trim();
        if !clean.is_empty() {
            self.committed.push(clean.to_string());
        }
        self.current_partial.clear();
        self.combined()
    }

    pub fn combined(&self) -> String {
        let mut parts: Vec<&str> = self.committed.iter().map(String::as_str).collect();
        if !self.current_partial.is_empty() {
            parts.push(self.current_partial.as_str());
        }
        parts.join(" ").trim().to_string()
    }
}

#[derive(serde::Deserialize)]
struct WinCaptureJsonPayload {
    #[serde(rename = "base64")]
    base64_data: String,
    width: u32,
    height: u32,
}

/// Validates and decodes the JSON stdout emitted by Windows `capture_display_screen`.
pub fn parse_win_capture_payload(
    stdout: &str,
    display_id: String,
) -> PlatformResult<CapturedScreenFrame> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err(PlatformError::Internal(
            "Windows screen capture returned empty payload".into(),
        ));
    }
    let parsed: WinCaptureJsonPayload = serde_json::from_str(trimmed).map_err(|e| {
        PlatformError::Internal(format!("Invalid Windows screen capture payload: {e}"))
    })?;
    if parsed.base64_data.trim().is_empty() || parsed.width == 0 || parsed.height == 0 {
        return Err(PlatformError::Internal(
            "Windows screen capture produced invalid dimensions or empty image".into(),
        ));
    }
    Ok(CapturedScreenFrame {
        mime_type: "image/jpeg".into(),
        base64_data: parsed.base64_data,
        width: parsed.width,
        height: parsed.height,
        display_id,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_4k_display_preserving_aspect_ratio() {
        assert_eq!(compute_scaled_capture_dimensions(3840, 2160, 1280), (1280, 720));
        assert_eq!(compute_scaled_capture_dimensions(1080, 1920, 1280), (720, 1280));
        assert_eq!(compute_scaled_capture_dimensions(1024, 768, 1280), (1024, 768));
    }

    #[test]
    fn encodes_f32_pcm_with_clamping_and_nan_safety() {
        let mut buf = Vec::new();
        f32_pcm_to_i16_le_bytes(&[0.0, 1.5, -1.5, f32::NAN, 0.5], &mut buf);
        assert_eq!(buf.len(), 10);
        let decoded: Vec<i16> = buf
            .chunks_exact(2)
            .map(|c| i16::from_le_bytes([c[0], c[1]]))
            .collect();
        assert_eq!(decoded[0], 0);
        assert_eq!(decoded[1], i16::MAX);
        assert_eq!(decoded[2], -i16::MAX);
        assert_eq!(decoded[3], 0);
        assert!((decoded[4] - 16384).abs() <= 1);
    }

    #[test]
    fn parses_live_speech_protocol_and_accumulates_clauses() {
        assert_eq!(
            parse_live_speech_line("READY\r\n"),
            Some(WinSpeechStreamEvent::Ready)
        );
        assert_eq!(
            parse_live_speech_line("PARTIAL: 打开谷歌"),
            Some(WinSpeechStreamEvent::Partial("打开谷歌".into()))
        );
        assert_eq!(
            parse_live_speech_line("FINAL: 打开谷歌浏览器"),
            Some(WinSpeechStreamEvent::Final("打开谷歌浏览器".into()))
        );
        assert_eq!(
            parse_live_speech_line("ERR: NO_WINDOWS_SPEECH_PACK"),
            Some(WinSpeechStreamEvent::Error("NO_WINDOWS_SPEECH_PACK".into()))
        );
        assert_eq!(parse_live_speech_line("PARTIAL:   "), None);

        let mut acc = WinSpeechTranscriptAccumulator::default();
        assert_eq!(acc.push_partial("帮我查"), "帮我查");
        assert_eq!(acc.push_final("帮我查一下"), "帮我查一下");
        assert_eq!(acc.push_partial("今天天气"), "帮我查一下 今天天气");
        assert_eq!(acc.push_final("今天的天气"), "帮我查一下 今天的天气");
    }

    #[test]
    fn validates_windows_capture_json_payload() {
        let frame = parse_win_capture_payload(
            r#"{"base64":"/9j/4AAQ","width":1280,"height":720}"#,
            "display:2".into(),
        )
        .expect("valid capture json");
        assert_eq!(frame.mime_type, "image/jpeg");
        assert_eq!(frame.width, 1280);
        assert_eq!(frame.height, 720);
        assert_eq!(frame.display_id, "display:2");

        assert!(parse_win_capture_payload("", "main".into()).is_err());
        assert!(parse_win_capture_payload(r#"{"base64":"","width":0,"height":0}"#, "main".into()).is_err());
    }

    #[test]
    fn encodes_powershell_script_as_utf16le_base64_preserving_quotes_and_unicode() {
        let script = r#"Console.WriteLine("PARTIAL:你好");"#;
        let encoded = encode_powershell_utf16le_base64(script);
        let raw = base64::engine::general_purpose::STANDARD
            .decode(&encoded)
            .expect("valid base64");
        assert_eq!(raw.len() % 2, 0);
        let units: Vec<u16> = raw
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        let decoded = String::from_utf16(&units).expect("valid utf-16le");
        assert_eq!(decoded, script);
    }
}
