use base64::Engine as _;

use super::*;

impl ScreenPerceptionProvider for WindowsPlatform {
    fn list_visible_windows(&self, max_count: usize) -> PlatformResult<Vec<DesktopWindowInfo>> {
        let mut state = EnumState {
            max_count: max_count.clamp(1, 16),
            self_pid: std::process::id(),
            windows: Vec::new(),
        };
        unsafe {
            native_win32::EnumWindows(
                enum_windows_cb,
                (&mut state as *mut EnumState) as native_win32::Lparam,
            );
        }
        Ok(state.windows)
    }

    fn list_displays(&self) -> Vec<DisplayBoundsInfo> {
        win32_list_displays()
    }

    fn resolve_display_for_target(&self, target: Option<&ExternalWindowRef>) -> String {
        let phys_displays: Vec<DisplayBoundsInfo> = win32_list_display_geoms()
            .into_iter()
            .map(|g| g.to_physical_bounds_for_matching())
            .collect();
        let mut hwnd = std::ptr::null_mut();
        if let Some(t) = target {
            let mut state = FocusSearchState {
                target_pid: t.pid,
                target_name_lower: t.app_name.trim().to_lowercase(),
                found: std::ptr::null_mut(),
            };
            unsafe {
                native_win32::EnumWindows(
                    find_focus_hwnd_cb,
                    (&mut state as *mut FocusSearchState) as native_win32::Lparam,
                );
            }
            hwnd = state.found;
        }
        if hwnd.is_null() {
            hwnd = unsafe { native_win32::GetForegroundWindow() };
        }
        if !hwnd.is_null() {
            let mut rect = native_win32::Rect::default();
            if unsafe { native_win32::GetWindowRect(hwnd, &mut rect as *mut native_win32::Rect) }
                != 0
            {
                if let Some(hit) = select_display_for_rect(
                    &phys_displays,
                    f64::from(rect.left),
                    f64::from(rect.top),
                    f64::from((rect.right - rect.left).max(1)),
                    f64::from((rect.bottom - rect.top).max(1)),
                ) {
                    return hit.display_id;
                }
            }
        }
        "main".into()
    }

    fn capture_active_screen(&self, max_dimension_px: u32) -> PlatformResult<CapturedScreenFrame> {
        self.capture_display_screen(max_dimension_px, None)
    }

    fn capture_display_screen(
        &self,
        max_dimension_px: u32,
        display_id: Option<&str>,
    ) -> PlatformResult<CapturedScreenFrame> {
        let target_did = display_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| self.resolve_display_for_target(None));
        let disp = win32_resolve_display_geom(&target_did);
        let src_w = disp.phys_w.max(1) as u32;
        let src_h = disp.phys_h.max(1) as u32;
        let (dst_w, dst_h) = compute_scaled_capture_dimensions(src_w, src_h, max_dimension_px);

        let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HeyMossDpiCap {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public static void Enable() {
        try { if (SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch {}
        try { SetProcessDPIAware(); } catch {}
    }
}
'@
[HeyMossDpiCap]::Enable()
$ox = [int]$env:HEYMOSS_CAP_X
$oy = [int]$env:HEYMOSS_CAP_Y
$sw = [Math]::Max(1, [int]$env:HEYMOSS_CAP_SW)
$sh = [Math]::Max(1, [int]$env:HEYMOSS_CAP_SH)
$dw = [Math]::Max(1, [int]$env:HEYMOSS_CAP_DW)
$dh = [Math]::Max(1, [int]$env:HEYMOSS_CAP_DH)
$src = New-Object System.Drawing.Bitmap($sw, $sh)
$g = [System.Drawing.Graphics]::FromImage($src)
$g.CopyFromScreen((New-Object System.Drawing.Point($ox, $oy)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size($sw, $sh)))
$g.Dispose()
$target = $src
if ($dw -ne $sw -or $dh -ne $sh) {
  $resized = New-Object System.Drawing.Bitmap($dw, $dh)
  $rg = [System.Drawing.Graphics]::FromImage($resized)
  $rg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $rg.DrawImage($src, 0, 0, $dw, $dh)
  $rg.Dispose()
  $src.Dispose()
  $target = $resized
}
$ms = New-Object System.IO.MemoryStream
$codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
if ($codec) {
  $enc = New-Object System.Drawing.Imaging.EncoderParameters(1)
  $enc.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]78)
  $target.Save($ms, $codec, $enc)
  $enc.Dispose()
} else {
  $target.Save($ms, [System.Drawing.Imaging.ImageFormat]::Jpeg)
}
$b64 = [Convert]::ToBase64String($ms.ToArray())
$ms.Dispose()
$target.Dispose()
[Console]::Out.Write((@{ base64 = $b64; width = $dw; height = $dh } | ConvertTo-Json -Compress))
"#;
        let encoded = encode_powershell_utf16le_base64(script);

        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .env("HEYMOSS_CAP_X", disp.phys_x.to_string())
            .env("HEYMOSS_CAP_Y", disp.phys_y.to_string())
            .env("HEYMOSS_CAP_SW", src_w.to_string())
            .env("HEYMOSS_CAP_SH", src_h.to_string())
            .env("HEYMOSS_CAP_DW", dst_w.to_string())
            .env("HEYMOSS_CAP_DH", dst_h.to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| {
                PlatformError::Internal(format!("Windows screen capture invocation failed: {e}"))
            })?;

        if !out.status.success() {
            return Err(PlatformError::Internal(format!(
                "Windows native screen capture error: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            )));
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        parse_win_capture_payload(&stdout, disp.display_id)
    }

    fn sample_region_backdrop_tone(
        &self,
        roi: (f64, f64, f64, f64),
    ) -> crate::platform::traits::BackdropTone {
        use crate::platform::traits::{classify_png_backdrop_tone, BackdropTone};
        let target_did = self.resolve_display_for_target(None);
        let disp = win32_resolve_display_geom(&target_did);
        let src_w = disp.phys_w.max(1) as u32;
        let src_h = disp.phys_h.max(1) as u32;
        let (dst_w, dst_h) = compute_scaled_thumbnail_dimensions(src_w, src_h, 96);

        let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HeyMossDpiBackdrop {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public static void Enable() {
        try { if (SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch {}
        try { SetProcessDPIAware(); } catch {}
    }
}
'@
[HeyMossDpiBackdrop]::Enable()
$ox = [int]$env:HEYMOSS_CAP_X
$oy = [int]$env:HEYMOSS_CAP_Y
$sw = [Math]::Max(1, [int]$env:HEYMOSS_CAP_SW)
$sh = [Math]::Max(1, [int]$env:HEYMOSS_CAP_SH)
$dw = [Math]::Max(1, [int]$env:HEYMOSS_CAP_DW)
$dh = [Math]::Max(1, [int]$env:HEYMOSS_CAP_DH)
$src = New-Object System.Drawing.Bitmap($sw, $sh)
$g = [System.Drawing.Graphics]::FromImage($src)
$g.CopyFromScreen((New-Object System.Drawing.Point($ox, $oy)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size($sw, $sh)))
$g.Dispose()
$tiny = New-Object System.Drawing.Bitmap($dw, $dh)
$tg = [System.Drawing.Graphics]::FromImage($tiny)
$tg.DrawImage($src, 0, 0, $dw, $dh)
$tg.Dispose()
$src.Dispose()
$ms = New-Object System.IO.MemoryStream
$tiny.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
$tiny.Dispose()
[Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))
$ms.Dispose()
"#;
        let encoded = encode_powershell_utf16le_base64(script);
        let Ok(out) = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .env("HEYMOSS_CAP_X", disp.phys_x.to_string())
            .env("HEYMOSS_CAP_Y", disp.phys_y.to_string())
            .env("HEYMOSS_CAP_SW", src_w.to_string())
            .env("HEYMOSS_CAP_SH", src_h.to_string())
            .env("HEYMOSS_CAP_DW", dst_w.to_string())
            .env("HEYMOSS_CAP_DH", dst_h.to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return BackdropTone::Mixed;
        };
        if !out.status.success() {
            return BackdropTone::Mixed;
        }
        let b64 = String::from_utf8_lossy(&out.stdout);
        let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64.trim()) else {
            return BackdropTone::Mixed;
        };
        classify_png_backdrop_tone(&bytes, roi)
    }

    fn ocr_active_screen(&self, language: &str) -> PlatformResult<OcrScreenResult> {
        self.ocr_display_screen(language, None)
    }

    fn ocr_display_screen(
        &self,
        _language: &str,
        display_id: Option<&str>,
    ) -> PlatformResult<OcrScreenResult> {
        let started = Instant::now();
        let target_did = display_id
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| self.resolve_display_for_target(None));
        let disp = win32_resolve_display_geom(&target_did);

        let script = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class HeyMossDpiOcr {
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    public static void Enable() {
        try { if (SetProcessDpiAwarenessContext((IntPtr)(-4))) return; } catch {}
        try { SetProcessDPIAware(); } catch {}
    }
}
'@
[HeyMossDpiOcr]::Enable()
$ox = [int]$env:HEYMOSS_OCR_X
$oy = [int]$env:HEYMOSS_OCR_Y
$ow = [Math]::Max(1, [int]$env:HEYMOSS_OCR_W)
$oh = [Math]::Max(1, [int]$env:HEYMOSS_OCR_H)
$bmp = New-Object System.Drawing.Bitmap($ow, $oh)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen((New-Object System.Drawing.Point($ox, $oy)), [System.Drawing.Point]::Empty, (New-Object System.Drawing.Size($ow, $oh)))
$tmp = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), "heymoss-win-ocr-" + [guid]::NewGuid().ToString("N") + ".png")
$bmp.Save($tmp, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
$stream = $null
$sbmp = $null
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  function AwaitOp($op, $resType) {
    $t = $asTaskGeneric.MakeGenericMethod($resType).Invoke($null, @($op))
    $t.Wait(-1) | Out-Null
    return $t.Result
  }
  $file = AwaitOp ([Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]::GetFileFromPathAsync($tmp)) ([Windows.Storage.StorageFile])
  $stream = AwaitOp ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $dec = AwaitOp ([Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $sbmp = AwaitOp ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $ocr = [Windows.Media.Ocr.OcrEngine, Windows.Media.Ocr, ContentType=WindowsRuntime]::TryCreateFromUserProfileLanguages()
  if ($null -eq $ocr) {
    throw 'NO_WINDOWS_OCR_LANGUAGE_PACK'
  }
  $res = AwaitOp ($ocr.RecognizeAsync($sbmp)) ([Windows.Media.Ocr.OcrResult])
  $items = @()
  foreach ($line in $res.Lines) {
    $w0 = $line.Words | Select-Object -First 1
    $w1 = $line.Words | Select-Object -Last 1
    if ($w0 -and $w1) {
      $cx = (($w0.BoundingRect.X + $w1.BoundingRect.X + $w1.BoundingRect.Width) / 2.0) / [Math]::Max(1, $ow)
      $cy = ($w0.BoundingRect.Y + $w0.BoundingRect.Height / 2.0) / [Math]::Max(1, $oh)
      $items += @{ text = $line.Text; confidence = 0.9; nx = [Math]::Round($cx, 4); ny = [Math]::Round($cy, 4) }
    }
  }
  [Console]::Out.Write(($items | Select-Object -First 140 | ConvertTo-Json -Compress))
} finally {
  if ($sbmp) { try { $sbmp.Dispose() } catch {} }
  if ($stream) { try { $stream.Dispose() } catch {} }
  Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
}
"#;
        let encoded = encode_powershell_utf16le_base64(script);

        let out = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-InputFormat",
                "None",
                "-WindowStyle",
                "Hidden",
                "-EncodedCommand",
                &encoded,
            ])
            .env("HEYMOSS_OCR_X", disp.phys_x.to_string())
            .env("HEYMOSS_OCR_Y", disp.phys_y.to_string())
            .env("HEYMOSS_OCR_W", disp.phys_w.max(1).to_string())
            .env("HEYMOSS_OCR_H", disp.phys_h.max(1).to_string())
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| PlatformError::Internal(format!("Windows OCR invocation failed: {e}")))?;
        if !out.status.success() {
            return Err(PlatformError::Internal(format!(
                "Windows native OCR error: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            )));
        }
        #[derive(serde::Deserialize)]
        struct WinOcrRow {
            text: String,
            confidence: f32,
            nx: f64,
            ny: f64,
        }
        let stdout = String::from_utf8_lossy(&out.stdout);
        let trimmed = stdout.trim();
        let rows: Vec<WinOcrRow> = if trimmed.is_empty() || trimmed == "null" {
            Vec::new()
        } else if trimmed.starts_with('[') {
            serde_json::from_str(trimmed).unwrap_or_default()
        } else {
            serde_json::from_str::<WinOcrRow>(trimmed)
                .map(|r| vec![r])
                .unwrap_or_default()
        };
        Ok(OcrScreenResult {
            blocks: rows
                .into_iter()
                .map(|r| OcrTextBlock {
                    text: r.text,
                    confidence: r.confidence,
                    bounds: DisplayNormalizedCoord {
                        display_id: disp.display_id.clone(),
                        nx: r.nx.clamp(0.0, 1.0),
                        ny: r.ny.clamp(0.0, 1.0),
                    },
                })
                .collect(),
            latency_ms: started.elapsed().as_millis() as u64,
            engine: "windows_media_ocr".into(),
            display_id: disp.display_id,
        })
    }
}
