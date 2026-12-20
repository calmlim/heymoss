//! Pure-Rust Win32 GDI32 in-memory screen capture for Windows.
//! Replaces PowerShell / inline C# subprocess overhead on the hot paths
//! (`capture_display_screen`, `sample_region_backdrop_tone`, `capture_local_patch`),
//! achieving ~15-40ms captures with zero temporary files and strict RAII handle cleanup.

use std::ffi::c_void;
use std::ptr;

use super::helpers::{bgra_top_down_to_rgb_resized, encode_bgra_top_down_to_jpeg};
use super::native_win32::{
    BitBlt, BitmapInfo, BitmapInfoHeader, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC,
    DeleteObject, GetDC, GetDIBits, Hbitmap, Hdc, Hgdiobj, ReleaseDC, RgbQuad, SelectObject,
    BI_RGB, CAPTUREBLT, DIB_RGB_COLORS, SRCCOPY,
};
use crate::platform::traits::{
    classify_rgb_backdrop_tone, BackdropTone, PlatformError, PlatformResult,
};

struct ScreenDcGuard(Hdc);
impl Drop for ScreenDcGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                ReleaseDC(ptr::null_mut(), self.0);
            }
        }
    }
}

struct MemDcGuard(Hdc);
impl Drop for MemDcGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                DeleteDC(self.0);
            }
        }
    }
}

struct BitmapGuard(Hbitmap);
impl Drop for BitmapGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                DeleteObject(self.0);
            }
        }
    }
}

struct SelectGuard {
    mem_dc: Hdc,
    old_obj: Hgdiobj,
}
impl Drop for SelectGuard {
    fn drop(&mut self) {
        if !self.mem_dc.is_null() && !self.old_obj.is_null() {
            unsafe {
                SelectObject(self.mem_dc, self.old_obj);
            }
        }
    }
}

/// Captures a physical virtual-desktop rectangle `(phys_x, phys_y, width, height)`
/// directly into a top-down 32bpp BGRA byte buffer via Win32 GDI32 `BitBlt` + `GetDIBits`.
pub(super) fn capture_physical_rect_bgra(
    phys_x: i32,
    phys_y: i32,
    width: i32,
    height: i32,
) -> PlatformResult<Vec<u8>> {
    if width <= 0 || height <= 0 {
        return Err(PlatformError::Internal(
            "invalid zero/negative Win32 GDI capture bounds".into(),
        ));
    }

    let screen_dc = unsafe { GetDC(ptr::null_mut()) };
    if screen_dc.is_null() {
        return Err(PlatformError::Internal("Win32 GetDC(NULL) failed".into()));
    }
    let _screen_guard = ScreenDcGuard(screen_dc);

    let mem_dc = unsafe { CreateCompatibleDC(screen_dc) };
    if mem_dc.is_null() {
        return Err(PlatformError::Internal(
            "Win32 CreateCompatibleDC failed".into(),
        ));
    }
    let _mem_guard = MemDcGuard(mem_dc);

    let bitmap = unsafe { CreateCompatibleBitmap(screen_dc, width, height) };
    if bitmap.is_null() {
        return Err(PlatformError::Internal(
            "Win32 CreateCompatibleBitmap failed".into(),
        ));
    }
    let _bitmap_guard = BitmapGuard(bitmap);

    let old_obj = unsafe { SelectObject(mem_dc, bitmap) };
    if old_obj.is_null() {
        return Err(PlatformError::Internal("Win32 SelectObject failed".into()));
    }
    let select_guard = SelectGuard { mem_dc, old_obj };

    let blt_ok = unsafe {
        BitBlt(
            mem_dc,
            0,
            0,
            width,
            height,
            screen_dc,
            phys_x,
            phys_y,
            SRCCOPY | CAPTUREBLT,
        )
    };
    if blt_ok == 0 {
        return Err(PlatformError::Internal(
            "Win32 BitBlt failed (desktop may be locked or UAC secure desktop active)".into(),
        ));
    }

    // Deselect bitmap before GetDIBits per Microsoft GDI best practices.
    drop(select_guard);

    let byte_len = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| PlatformError::Internal("Win32 capture buffer overflow".into()))?;
    let mut bgra = vec![0u8; byte_len];

    let mut bmi = BitmapInfo {
        bmi_header: BitmapInfoHeader {
            bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
            bi_width: width,
            bi_height: -height, // negative height requests top-down DIB scanlines
            bi_planes: 1,
            bi_bit_count: 32,
            bi_compression: BI_RGB,
            bi_size_image: byte_len as u32,
            bi_x_pels_per_meter: 0,
            bi_y_pels_per_meter: 0,
            bi_clr_used: 0,
            bi_clr_important: 0,
        },
        bmi_colors: [RgbQuad::default()],
    };

    let scanlines = unsafe {
        GetDIBits(
            mem_dc,
            bitmap,
            0,
            height as u32,
            bgra.as_mut_ptr().cast::<c_void>(),
            &mut bmi,
            DIB_RGB_COLORS,
        )
    };
    if scanlines == 0 {
        return Err(PlatformError::Internal("Win32 GetDIBits returned 0".into()));
    }

    Ok(bgra)
}

/// Captures a physical display rectangle directly to an in-memory JPEG buffer.
pub(super) fn capture_display_jpeg_native(
    phys_x: i32,
    phys_y: i32,
    width: i32,
    height: i32,
    max_dimension_px: u32,
) -> PlatformResult<(Vec<u8>, u32, u32)> {
    let bgra = capture_physical_rect_bgra(phys_x, phys_y, width, height)?;
    encode_bgra_top_down_to_jpeg(&bgra, width as u32, height as u32, max_dimension_px, 82)
        .map_err(PlatformError::Internal)
}

/// Captures a compact RGB24 patch (`dst_w x dst_h x 3`) from a physical rectangle.
pub(super) fn capture_patch_rgb_native(
    phys_x: i32,
    phys_y: i32,
    width: i32,
    height: i32,
    dst_w: u32,
    dst_h: u32,
) -> PlatformResult<Vec<u8>> {
    let bgra = capture_physical_rect_bgra(phys_x, phys_y, width, height)?;
    bgra_top_down_to_rgb_resized(&bgra, width as u32, height as u32, dst_w, dst_h)
        .map_err(PlatformError::Internal)
}

/// Samples the backdrop tone (`Light` / `Dark` / `Mixed`) for an ROI on a display
/// directly via GDI32 without invoking PowerShell.
pub(super) fn sample_backdrop_tone_native(
    phys_x: i32,
    phys_y: i32,
    width: i32,
    height: i32,
    roi: (f64, f64, f64, f64),
) -> PlatformResult<BackdropTone> {
    let rx = roi.0.clamp(0.0, 0.98);
    let ry = roi.1.clamp(0.0, 0.98);
    let rw = (roi.2 - roi.0).clamp(0.02, 1.0 - rx);
    let rh = (roi.3 - roi.1).clamp(0.02, 1.0 - ry);

    let sub_x = phys_x + (rx * f64::from(width.max(1))).round() as i32;
    let sub_y = phys_y + (ry * f64::from(height.max(1))).round() as i32;
    let sub_w =
        ((rw * f64::from(width.max(1))).round() as i32).clamp(1, (phys_x + width - sub_x).max(1));
    let sub_h =
        ((rh * f64::from(height.max(1))).round() as i32).clamp(1, (phys_y + height - sub_y).max(1));

    let rgb = capture_patch_rgb_native(sub_x, sub_y, sub_w, sub_h, 32, 24)?;
    Ok(classify_rgb_backdrop_tone(&rgb, 32, 24))
}
