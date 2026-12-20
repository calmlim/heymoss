use base64::Engine as _;

use super::super::traits::{
    CapturedScreenFrame, DisplayBoundsInfo, DisplayNormalizedCoord, PlatformError, PlatformResult,
    UiTreeNode, UiTreeSnapshot,
};

/// Encodes a PowerShell script as UTF-16LE Base64 for `-EncodedCommand`, completely
/// bypassing Windows `CreateProcessW` / PowerShell quote stripping and encoding issues.
pub fn encode_powershell_utf16le_base64(script: &str) -> String {
    let mut utf16_bytes = Vec::with_capacity(script.len().saturating_mul(2));
    for unit in script.encode_utf16() {
        utf16_bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(utf16_bytes)
}

/// Computes aspect-ratio-preserving target dimensions bounded by `max_dimension_px`
/// for full/LLM screen snapshots (`[256, 2048]`).
pub fn compute_scaled_capture_dimensions(
    width: u32,
    height: u32,
    max_dimension_px: u32,
) -> (u32, u32) {
    compute_scaled_dimensions_with_min(width, height, max_dimension_px, 256)
}

/// Computes aspect-ratio-preserving thumbnail dimensions (`[32, 2048]`), used for
/// tiny 0-token backdrop luminance sampling without upscaling to 256px.
pub fn compute_scaled_thumbnail_dimensions(
    width: u32,
    height: u32,
    max_dimension_px: u32,
) -> (u32, u32) {
    compute_scaled_dimensions_with_min(width, height, max_dimension_px, 32)
}

fn compute_scaled_dimensions_with_min(
    width: u32,
    height: u32,
    max_dimension_px: u32,
    min_cap: u32,
) -> (u32, u32) {
    let w = width.max(1);
    let h = height.max(1);
    let cap = max_dimension_px.clamp(min_cap, 2048);
    let longest = w.max(h);
    if longest <= cap {
        return (w, h);
    }
    let scale = f64::from(cap) / f64::from(longest);
    let out_w = ((f64::from(w) * scale).round() as u32).max(1);
    let out_h = ((f64::from(h) * scale).round() as u32).max(1);
    (out_w, out_h)
}

/// Converts a Win32 Per-Monitor DPI physical pixel rectangle into a logical
/// `DisplayBoundsInfo` while preserving the exact `physical_bounds` and `scale_factor`
/// so Tauri overlay/stage windows never suffer mixed-DPI over-scaling or drift.
pub fn win32_physical_rect_to_display_bounds(
    display_id: String,
    phys_rect: (i32, i32, i32, i32),
    dpi_x: u32,
    is_main: bool,
) -> DisplayBoundsInfo {
    let (phys_x, phys_y, phys_w, phys_h) = phys_rect;
    let safe_w = phys_w.max(1);
    let safe_h = phys_h.max(1);
    let scale_factor = if dpi_x == 0 {
        1.0
    } else {
        (f64::from(dpi_x) / 96.0).clamp(0.5, 4.0)
    };
    DisplayBoundsInfo {
        display_id,
        origin_x: f64::from(phys_x) / scale_factor,
        origin_y: f64::from(phys_y) / scale_factor,
        width: f64::from(safe_w) / scale_factor,
        height: f64::from(safe_h) / scale_factor,
        is_main,
        scale_factor,
        physical_bounds: Some((phys_x, phys_y, safe_w as u32, safe_h as u32)),
    }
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

#[derive(serde::Deserialize)]
struct WinUiaRawNode {
    #[serde(default)]
    role: String,
    #[serde(default)]
    label: String,
    nx: f64,
    ny: f64,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct WinUiaJsonPayload {
    #[serde(default)]
    nodes: Vec<WinUiaRawNode>,
    #[serde(default)]
    web_text_excerpt: String,
}

/// Parses and sanitizes the pruned UI Automation JSON payload returned by the Windows
/// accessibility inspector, clamping normalized coordinates to `[0.0, 1.0]` and capping
/// node count & excerpt length to prevent LLM context bloat.
pub fn parse_win_uia_payload(
    stdout: &str,
    target_app: String,
    display_id: String,
) -> PlatformResult<UiTreeSnapshot> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() || trimmed == "null" {
        return Ok(UiTreeSnapshot {
            target_app,
            nodes: Vec::new(),
            web_text_excerpt: String::new(),
            display_id,
        });
    }
    let parsed: WinUiaJsonPayload = serde_json::from_str(trimmed).map_err(|e| {
        PlatformError::Internal(format!("Invalid Windows UI Automation payload: {e}"))
    })?;

    let mut nodes = Vec::with_capacity(parsed.nodes.len().min(120));
    for (idx, raw) in parsed.nodes.into_iter().enumerate() {
        if nodes.len() >= 120 {
            break;
        }
        if !raw.nx.is_finite() || !raw.ny.is_finite() {
            continue;
        }
        let label = raw.label.trim();
        let role = raw.role.trim();
        if label.is_empty() || role.is_empty() {
            continue;
        }
        nodes.push(UiTreeNode {
            id: format!("uia-{}", idx + 1),
            role: role.chars().take(40).collect(),
            label: label.chars().take(120).collect(),
            bounds: DisplayNormalizedCoord {
                display_id: display_id.clone(),
                nx: raw.nx.clamp(0.0, 1.0),
                ny: raw.ny.clamp(0.0, 1.0),
            },
        });
    }

    let excerpt: String = parsed.web_text_excerpt.trim().chars().take(4200).collect();
    Ok(UiTreeSnapshot {
        target_app,
        nodes,
        web_text_excerpt: excerpt,
        display_id,
    })
}

/// Converts a top-down 32bpp BGRA pixel buffer (as returned by Win32 `GetDIBits`
/// with negative `biHeight`) into a compact RGB24 buffer resized to `(dst_w, dst_h)`.
/// Uses fast center-sampled nearest/bilinear-safe indexing with zero external processes.
pub fn bgra_top_down_to_rgb_resized(
    bgra: &[u8],
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> Result<Vec<u8>, String> {
    if src_w == 0 || src_h == 0 || dst_w == 0 || dst_h == 0 {
        return Err("invalid zero capture dimension".into());
    }
    let expected = (src_w as usize)
        .checked_mul(src_h as usize)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "BGRA buffer size overflow".to_string())?;
    if bgra.len() < expected {
        return Err(format!(
            "truncated BGRA buffer: got {} bytes, expected >= {expected}",
            bgra.len()
        ));
    }

    let out_len = (dst_w as usize)
        .checked_mul(dst_h as usize)
        .and_then(|n| n.checked_mul(3))
        .ok_or_else(|| "RGB output size overflow".to_string())?;
    let mut rgb = vec![0u8; out_len];

    if src_w == dst_w && src_h == dst_h {
        for (src_px, dst_px) in bgra[..expected]
            .chunks_exact(4)
            .zip(rgb.chunks_exact_mut(3))
        {
            dst_px[0] = src_px[2]; // R
            dst_px[1] = src_px[1]; // G
            dst_px[2] = src_px[0]; // B
        }
        return Ok(rgb);
    }

    let src_w_usize = src_w as usize;
    let dst_w_usize = dst_w as usize;
    let scale_x = f64::from(src_w) / f64::from(dst_w);
    let scale_y = f64::from(src_h) / f64::from(dst_h);

    for dy in 0..(dst_h as usize) {
        let sy = (((dy as f64) + 0.5) * scale_y)
            .floor()
            .clamp(0.0, f64::from(src_h - 1)) as usize;
        let row_base = sy * src_w_usize * 4;
        let dst_row_base = dy * dst_w_usize * 3;
        for dx in 0..dst_w_usize {
            let sx = (((dx as f64) + 0.5) * scale_x)
                .floor()
                .clamp(0.0, f64::from(src_w - 1)) as usize;
            let s_idx = row_base + sx * 4;
            let d_idx = dst_row_base + dx * 3;
            rgb[d_idx] = bgra[s_idx + 2]; // R
            rgb[d_idx + 1] = bgra[s_idx + 1]; // G
            rgb[d_idx + 2] = bgra[s_idx]; // B
        }
    }
    Ok(rgb)
}

/// Resizes a top-down 32bpp BGRA capture to `max_dimension_px` and encodes it
/// in-memory as JPEG (`(jpeg_bytes, dst_w, dst_h)`).
pub fn encode_bgra_top_down_to_jpeg(
    bgra: &[u8],
    src_w: u32,
    src_h: u32,
    max_dimension_px: u32,
    quality: u8,
) -> Result<(Vec<u8>, u32, u32), String> {
    let (dst_w, dst_h) = compute_scaled_capture_dimensions(src_w, src_h, max_dimension_px);
    let rgb = bgra_top_down_to_rgb_resized(bgra, src_w, src_h, dst_w, dst_h)?;
    let img = image::RgbImage::from_raw(dst_w, dst_h, rgb)
        .ok_or_else(|| "failed building RgbImage from resized Win32 buffer".to_string())?;
    let mut out = Vec::with_capacity((dst_w as usize * dst_h as usize) / 4);
    let mut enc =
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, quality.clamp(35, 95));
    enc.encode_image(&img)
        .map_err(|e| format!("JPEG encode failed for Win32 GDI frame: {e}"))?;
    Ok((out, dst_w, dst_h))
}

/// Computes the clamped physical pixel rectangle `(x, y, w, h)` for a post-action
/// verification patch around `(nx, ny)` on a display with physical bounds
/// `(disp_phys_x, disp_phys_y, disp_phys_w, disp_phys_h)`. Supports negative-origin monitors.
pub fn compute_win32_patch_physical_rect(
    disp_phys_x: i32,
    disp_phys_y: i32,
    disp_phys_w: i32,
    disp_phys_h: i32,
    nx: f64,
    ny: f64,
    radius_phys_px: i32,
) -> (i32, i32, i32, i32) {
    let safe_w = disp_phys_w.max(1);
    let safe_h = disp_phys_h.max(1);
    let rad = radius_phys_px.clamp(12, 240);
    let cx = disp_phys_x + (nx.clamp(0.0, 1.0) * f64::from(safe_w)).round() as i32;
    let cy = disp_phys_y + (ny.clamp(0.0, 1.0) * f64::from(safe_h)).round() as i32;

    let left = (cx - rad).clamp(disp_phys_x, disp_phys_x + safe_w - 1);
    let top = (cy - rad).clamp(disp_phys_y, disp_phys_y + safe_h - 1);
    let right = (cx + rad).clamp(left + 1, disp_phys_x + safe_w);
    let bottom = (cy + rad).clamp(top + 1, disp_phys_y + safe_h);
    (left, top, (right - left).max(1), (bottom - top).max(1))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scales_4k_display_preserving_aspect_ratio() {
        assert_eq!(
            compute_scaled_capture_dimensions(3840, 2160, 1280),
            (1280, 720)
        );
        assert_eq!(
            compute_scaled_capture_dimensions(1080, 1920, 1280),
            (720, 1280)
        );
        assert_eq!(
            compute_scaled_capture_dimensions(1024, 768, 1280),
            (1024, 768)
        );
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
        assert!(
            parse_win_capture_payload(r#"{"base64":"","width":0,"height":0}"#, "main".into())
                .is_err()
        );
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

    #[test]
    fn converts_win32_high_dpi_physical_rect_to_logical_bounds_with_exact_physical_rect() {
        let primary =
            win32_physical_rect_to_display_bounds("main".into(), (0, 0, 3840, 2160), 144, true);
        assert!((primary.scale_factor - 1.5).abs() < 1e-6);
        assert!((primary.width - 2560.0).abs() < 1e-6);
        assert!((primary.height - 1440.0).abs() < 1e-6);
        assert_eq!(primary.physical_bounds, Some((0, 0, 3840, 2160)));

        let secondary = win32_physical_rect_to_display_bounds(
            "display:2".into(),
            (3840, 0, 3840, 2160),
            144,
            false,
        );
        assert!((secondary.origin_x - 2560.0).abs() < 1e-6);
        assert_eq!(secondary.physical_bounds, Some((3840, 0, 3840, 2160)));

        // Zero DPI safely falls back to 1.0
        let fallback =
            win32_physical_rect_to_display_bounds("main".into(), (0, 0, 1920, 1080), 0, true);
        assert!((fallback.scale_factor - 1.0).abs() < 1e-6);
        assert!((fallback.width - 1920.0).abs() < 1e-6);
    }

    #[test]
    fn scales_tiny_backdrop_thumbnail_without_256px_floor() {
        assert_eq!(
            compute_scaled_thumbnail_dimensions(3840, 2160, 96),
            (96, 54)
        );
        assert_eq!(
            compute_scaled_thumbnail_dimensions(1080, 1920, 96),
            (54, 96)
        );
    }

    #[test]
    fn parses_and_sanitizes_windows_uia_payload() {
        let json = r#"{
            "nodes": [
                {"role": "Button", "label": "Submit", "nx": 0.5, "ny": 0.25},
                {"role": "Edit", "label": "   ", "nx": 0.2, "ny": 0.2},
                {"role": "Link", "label": "Clamped", "nx": 1.2, "ny": -0.1}
            ],
            "webTextExcerpt": "  Welcome to HeyMoss  "
        }"#;
        let snap =
            parse_win_uia_payload(json, "Edge".into(), "display:2".into()).expect("valid uia json");
        assert_eq!(snap.target_app, "Edge");
        assert_eq!(snap.display_id, "display:2");
        assert_eq!(snap.nodes.len(), 2);
        assert_eq!(snap.nodes[0].role, "Button");
        assert_eq!(snap.nodes[0].label, "Submit");
        assert_eq!(snap.nodes[1].bounds.nx, 1.0);
        assert_eq!(snap.nodes[1].bounds.ny, 0.0);
        assert_eq!(snap.web_text_excerpt, "Welcome to HeyMoss");

        let empty = parse_win_uia_payload("", "Edge".into(), "main".into()).expect("empty ok");
        assert!(empty.nodes.is_empty());
    }

    #[test]
    fn converts_bgra_top_down_to_rgb_and_valid_jpeg_in_memory() {
        // 4x2 BGRA image: top row pure red (B=0, G=0, R=240, A=255), bottom row pure blue (B=220, G=10, R=0, A=255)
        let mut bgra = Vec::with_capacity(4 * 2 * 4);
        for _ in 0..4 {
            bgra.extend_from_slice(&[0, 0, 240, 255]);
        }
        for _ in 0..4 {
            bgra.extend_from_slice(&[220, 10, 0, 255]);
        }

        let rgb_same = bgra_top_down_to_rgb_resized(&bgra, 4, 2, 4, 2).expect("1:1 bgra->rgb");
        assert_eq!(&rgb_same[0..3], &[240, 0, 0]);
        assert_eq!(&rgb_same[12..15], &[0, 10, 220]);

        let rgb_small = bgra_top_down_to_rgb_resized(&bgra, 4, 2, 2, 2).expect("scaled bgra->rgb");
        assert_eq!(rgb_small.len(), 2 * 2 * 3);
        assert_eq!(&rgb_small[0..3], &[240, 0, 0]);
        assert_eq!(&rgb_small[6..9], &[0, 10, 220]);

        let (jpeg, w, h) = encode_bgra_top_down_to_jpeg(&bgra, 4, 2, 640, 82).expect("jpeg encode");
        assert_eq!((w, h), (4, 2));
        assert!(jpeg.len() > 16);
        assert_eq!(&jpeg[0..2], &[0xFF, 0xD8]);
        let decoded = image::load_from_memory(&jpeg).expect("valid JPEG decodes cleanly");
        assert_eq!((decoded.width(), decoded.height()), (4, 2));
    }

    #[test]
    fn computes_clamped_win32_patch_rect_on_negative_origin_monitors() {
        // Left secondary 1080p display at x=-1920..0
        let center = compute_win32_patch_physical_rect(-1920, 0, 1920, 1080, 0.5, 0.5, 48);
        assert_eq!(center, (-1008, 492, 96, 96));

        // Top-left corner clamps cleanly inside display bounds
        let corner = compute_win32_patch_physical_rect(-1920, 0, 1920, 1080, 0.0, 0.0, 48);
        assert_eq!(corner, (-1920, 0, 48, 48));
    }
}
