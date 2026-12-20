use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, GenericImageView, Rgba, RgbaImage};
use serde::{Deserialize, Serialize};

use crate::platform::traits::{OcrTextBlock, PlatformError, PlatformResult, UiTreeNode};

/// Normalized rectangular sub-region `[0, 1]` inside a single display.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NormalizedRegion {
    pub nx: f64,
    pub ny: f64,
    pub width: f64,
    pub height: f64,
}

impl NormalizedRegion {
    /// Clamps coordinates and extents into a valid non-empty sub-rectangle inside `[0, 1]`.
    pub fn normalized(self) -> Self {
        let nx = if self.nx.is_finite() {
            self.nx.clamp(0.0, 0.95)
        } else {
            0.0
        };
        let ny = if self.ny.is_finite() {
            self.ny.clamp(0.0, 0.95)
        } else {
            0.0
        };
        let max_w = (1.0 - nx).max(0.05);
        let max_h = (1.0 - ny).max(0.05);
        let width = if self.width.is_finite() {
            self.width.clamp(0.05, max_w)
        } else {
            max_w
        };
        let height = if self.height.is_finite() {
            self.height.clamp(0.05, max_h)
        } else {
            max_h
        };
        Self {
            nx,
            ny,
            width,
            height,
        }
    }

    pub fn contains_point(self, px: f64, py: f64) -> bool {
        px >= self.nx && px <= self.nx + self.width && py >= self.ny && py <= self.ny + self.height
    }
}

/// A single numbered interactive target in a Set-of-Mark annotated screenshot.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SomMarkItem {
    pub id: u32,
    pub role: String,
    pub label: String,
    pub display_id: String,
    /// Full-display normalized X in `[0, 1]` (directly usable by click/hover/drag).
    pub nx: f64,
    /// Full-display normalized Y in `[0, 1]` (directly usable by click/hover/drag).
    pub ny: f64,
}

fn is_interactive_role(role: &str) -> bool {
    let lower = role.to_lowercase();
    [
        "button",
        "link",
        "textfield",
        "textarea",
        "searchfield",
        "combobox",
        "popupbutton",
        "checkbox",
        "radiobutton",
        "menuitem",
        "menubaritem",
        "tab",
        "tabitem",
        "slider",
        "switch",
        "toggle",
        "cell",
        "row",
        "image",
        "listitem",
        "treeitem",
        "hyperlink",
        "edit",
    ]
    .iter()
    .any(|kw| lower.contains(kw))
}

fn clean_mark_label(raw: &str) -> String {
    let compact: String = raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(42)
        .collect();
    compact
}

/// Merges OS Accessibility UI controls and OCR text blocks into a deduplicated,
/// reading-order sorted Set-of-Mark list capped at `max_marks` (default 48).
pub fn build_som_marks(
    display_id: &str,
    ui_nodes: &[UiTreeNode],
    ocr_blocks: &[OcrTextBlock],
    region: Option<NormalizedRegion>,
    max_marks: usize,
) -> Vec<SomMarkItem> {
    let cap = max_marks.clamp(1, 64);
    let mut candidates: Vec<(String, String, f64, f64)> = Vec::new();
    let dedup_dist = if region.is_some() { 0.010 } else { 0.018 };

    let mut try_push = |role: String, label: String, nx: f64, ny: f64| {
        if !(0.005..=0.995).contains(&nx) || !(0.005..=0.995).contains(&ny) {
            return;
        }
        if let Some(reg) = region {
            if !reg.contains_point(nx, ny) {
                return;
            }
        }
        let near_existing = candidates
            .iter()
            .any(|(_, _, ex, ey)| (ex - nx).hypot(ey - ny) < dedup_dist);
        if !near_existing {
            candidates.push((role, label, nx, ny));
        }
    };

    for node in ui_nodes {
        if !node.bounds.display_id.is_empty() && node.bounds.display_id != display_id {
            continue;
        }
        let label = clean_mark_label(&node.label);
        if label.is_empty() && !is_interactive_role(&node.role) {
            continue;
        }
        try_push(
            node.role.clone(),
            if label.is_empty() {
                node.role.clone()
            } else {
                label
            },
            node.bounds.nx,
            node.bounds.ny,
        );
    }

    for blk in ocr_blocks {
        if !blk.bounds.display_id.is_empty() && blk.bounds.display_id != display_id {
            continue;
        }
        if blk.confidence < 0.25 {
            continue;
        }
        let label = clean_mark_label(&blk.text);
        if label.is_empty() {
            continue;
        }
        try_push("text".into(), label, blk.bounds.nx, blk.bounds.ny);
    }

    // Sort in natural visual reading order (quantized vertical bands of 2.5% screen height)
    candidates.sort_by(|a, b| {
        let row_a = (a.3 * 40.0).round() as i32;
        let row_b = (b.3 * 40.0).round() as i32;
        row_a.cmp(&row_b).then_with(|| a.2.total_cmp(&b.2))
    });

    candidates
        .into_iter()
        .take(cap)
        .enumerate()
        .map(|(idx, (role, label, nx, ny))| SomMarkItem {
            id: (idx + 1) as u32,
            role,
            label,
            display_id: display_id.to_string(),
            nx,
            ny,
        })
        .collect()
}

/// Crops an encoded image (JPEG/PNG) to `region` and rescales its longest side to `max_dimension_px`.
pub fn crop_and_scale_jpeg(
    image_bytes: &[u8],
    region: NormalizedRegion,
    max_dimension_px: u32,
) -> PlatformResult<(Vec<u8>, u32, u32)> {
    let img = image::load_from_memory(image_bytes)
        .map_err(|e| PlatformError::Internal(format!("failed decoding screenshot image: {e}")))?;
    let (src_w, src_h) = img.dimensions();
    if src_w == 0 || src_h == 0 {
        return Err(PlatformError::Internal("empty screenshot image".into()));
    }
    let reg = region.normalized();
    let x0 = ((reg.nx * f64::from(src_w)).floor() as u32).min(src_w.saturating_sub(1));
    let y0 = ((reg.ny * f64::from(src_h)).floor() as u32).min(src_h.saturating_sub(1));
    let crop_w = ((reg.width * f64::from(src_w)).round() as u32)
        .max(1)
        .min(src_w - x0);
    let crop_h = ((reg.height * f64::from(src_h)).round() as u32)
        .max(1)
        .min(src_h - y0);

    let cropped = img.crop_imm(x0, y0, crop_w, crop_h);
    let max_dim = max_dimension_px.clamp(320, 1600);
    let long_edge = crop_w.max(crop_h);
    let resized = if long_edge != max_dim {
        let scale = f64::from(max_dim) / f64::from(long_edge.max(1));
        let dst_w = ((f64::from(crop_w) * scale).round() as u32).max(1);
        let dst_h = ((f64::from(crop_h) * scale).round() as u32).max(1);
        cropped.resize_exact(dst_w, dst_h, FilterType::Triangle)
    } else {
        cropped
    };

    encode_rgb_jpeg(&resized, 78)
}

/// Draws crisp, high-contrast numbered Set-of-Mark badges `[1]..[N]` onto an encoded screenshot.
pub fn annotate_som_jpeg(
    image_bytes: &[u8],
    marks: &[SomMarkItem],
    region: Option<NormalizedRegion>,
) -> PlatformResult<(Vec<u8>, u32, u32)> {
    let img = image::load_from_memory(image_bytes)
        .map_err(|e| PlatformError::Internal(format!("failed decoding screenshot image: {e}")))?;
    let mut canvas: RgbaImage = img.to_rgba8();
    let (w, h) = canvas.dimensions();
    if w == 0 || h == 0 {
        return Err(PlatformError::Internal("empty screenshot image".into()));
    }

    let reg = region.map(NormalizedRegion::normalized);
    let mut placed_boxes: Vec<(i32, i32, i32, i32)> = Vec::with_capacity(marks.len());
    for mark in marks {
        let (rel_x, rel_y) = match reg {
            Some(r) => {
                if !r.contains_point(mark.nx, mark.ny) {
                    continue;
                }
                ((mark.nx - r.nx) / r.width, (mark.ny - r.ny) / r.height)
            }
            None => (mark.nx, mark.ny),
        };
        let cx = ((rel_x * f64::from(w)).round() as i32).clamp(0, (w as i32) - 1);
        let cy = ((rel_y * f64::from(h)).round() as i32).clamp(0, (h as i32) - 1);

        // Subtle cyan anchor reticle around exact target center
        draw_rect_outline(
            &mut canvas,
            cx - 10,
            cy - 10,
            21,
            21,
            Rgba([45, 224, 212, 215]),
        );
        blend_rect_fill(&mut canvas, cx - 2, cy - 2, 5, 5, Rgba([250, 204, 21, 240]));

        // Crisp pill badge `[N]` with simple collision avoidance across dense toolbars
        let digits = mark.id.to_string();
        let scale = if w >= 900 { 2 } else { 1 };
        let char_w = 5 * scale;
        let char_h = 7 * scale;
        let gap = scale;
        let pad_x = 3 * scale;
        let pad_y = 2 * scale;
        let text_w =
            (digits.len() as i32) * char_w + ((digits.len().saturating_sub(1)) as i32) * gap;
        let pill_w = text_w + pad_x * 2;
        let pill_h = char_h + pad_y * 2;

        let max_bx = ((w as i32) - pill_w - 1).max(1);
        let max_by = ((h as i32) - pill_h - 1).max(1);
        let candidates = [
            (
                (cx - pill_w / 2).clamp(1, max_bx),
                (cy - 12 - pill_h).clamp(1, max_by),
            ),
            (
                (cx - pill_w / 2).clamp(1, max_bx),
                (cy + 12).clamp(1, max_by),
            ),
            (
                (cx + 12).clamp(1, max_bx),
                (cy - pill_h / 2).clamp(1, max_by),
            ),
            (
                (cx - 12 - pill_w).clamp(1, max_bx),
                (cy - pill_h / 2).clamp(1, max_by),
            ),
        ];
        let overlaps = |x: i32, y: i32| -> bool {
            placed_boxes.iter().any(|&(px, py, pw, ph)| {
                x < px + pw + 2 && x + pill_w + 2 > px && y < py + ph + 2 && y + pill_h + 2 > py
            })
        };
        let (bx, by) = candidates
            .into_iter()
            .find(|&(x, y)| !overlaps(x, y))
            .unwrap_or(candidates[0]);
        placed_boxes.push((bx, by, pill_w, pill_h));

        blend_rect_fill(&mut canvas, bx, by, pill_w, pill_h, Rgba([12, 18, 28, 232]));
        draw_rect_outline(
            &mut canvas,
            bx,
            by,
            pill_w,
            pill_h,
            Rgba([56, 226, 214, 245]),
        );

        let mut cursor_x = bx + pad_x;
        let text_y = by + pad_y;
        for ch in digits.bytes() {
            draw_digit_5x7(
                &mut canvas,
                ch,
                cursor_x,
                text_y,
                scale,
                Rgba([248, 252, 255, 255]),
            );
            cursor_x += char_w + gap;
        }
    }

    encode_rgb_jpeg(&DynamicImage::ImageRgba8(canvas), 80)
}

fn encode_rgb_jpeg(img: &DynamicImage, quality: u8) -> PlatformResult<(Vec<u8>, u32, u32)> {
    let rgb = img.to_rgb8();
    let (w, h) = rgb.dimensions();
    let mut out = Cursor::new(Vec::with_capacity(64 * 1024));
    let mut enc = JpegEncoder::new_with_quality(&mut out, quality);
    enc.encode(rgb.as_raw(), w, h, image::ExtendedColorType::Rgb8)
        .map_err(|e| PlatformError::Internal(format!("failed encoding JPEG screenshot: {e}")))?;
    Ok((out.into_inner(), w, h))
}

fn blend_pixel(img: &mut RgbaImage, x: i32, y: i32, color: Rgba<u8>) {
    if x < 0 || y < 0 || x >= img.width() as i32 || y >= img.height() as i32 {
        return;
    }
    let dst = img.get_pixel_mut(x as u32, y as u32);
    let a = f32::from(color[3]) / 255.0;
    let inv = 1.0 - a;
    dst[0] = (f32::from(color[0]) * a + f32::from(dst[0]) * inv).round() as u8;
    dst[1] = (f32::from(color[1]) * a + f32::from(dst[1]) * inv).round() as u8;
    dst[2] = (f32::from(color[2]) * a + f32::from(dst[2]) * inv).round() as u8;
    dst[3] = 255;
}

fn blend_rect_fill(img: &mut RgbaImage, x: i32, y: i32, w: i32, h: i32, color: Rgba<u8>) {
    for py in y..(y + h) {
        for px in x..(x + w) {
            blend_pixel(img, px, py, color);
        }
    }
}

fn draw_rect_outline(img: &mut RgbaImage, x: i32, y: i32, w: i32, h: i32, color: Rgba<u8>) {
    if w <= 0 || h <= 0 {
        return;
    }
    for px in x..(x + w) {
        blend_pixel(img, px, y, color);
        blend_pixel(img, px, y + h - 1, color);
    }
    for py in y..(y + h) {
        blend_pixel(img, x, py, color);
        blend_pixel(img, x + w - 1, py, color);
    }
}

fn digit_bitmap_5x7(ch: u8) -> [u8; 7] {
    match ch {
        b'0' => [
            0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110,
        ],
        b'1' => [
            0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110,
        ],
        b'2' => [
            0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111,
        ],
        b'3' => [
            0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110,
        ],
        b'4' => [
            0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010,
        ],
        b'5' => [
            0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110,
        ],
        b'6' => [
            0b00110, 0b01000, 0b10000, 0b11110, 0b10001, 0b10001, 0b01110,
        ],
        b'7' => [
            0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000,
        ],
        b'8' => [
            0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110,
        ],
        b'9' => [
            0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00010, 0b01100,
        ],
        _ => [0; 7],
    }
}

fn draw_digit_5x7(
    img: &mut RgbaImage,
    ch: u8,
    origin_x: i32,
    origin_y: i32,
    scale: i32,
    color: Rgba<u8>,
) {
    let rows = digit_bitmap_5x7(ch);
    for (r, bits) in rows.iter().enumerate() {
        for c in 0..5 {
            if (bits & (1 << (4 - c))) != 0 {
                blend_rect_fill(
                    img,
                    origin_x + c * scale,
                    origin_y + (r as i32) * scale,
                    scale,
                    scale,
                    color,
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::platform::traits::DisplayNormalizedCoord;

    fn make_solid_jpeg(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
        let mut buf = image::RgbImage::new(w, h);
        for p in buf.pixels_mut() {
            *p = image::Rgb(rgb);
        }
        let (bytes, _, _) = encode_rgb_jpeg(&DynamicImage::ImageRgb8(buf), 85).unwrap();
        bytes
    }

    #[test]
    fn crops_and_scales_normalized_region_safely() {
        let raw = make_solid_jpeg(800, 400, [40, 80, 120]);
        let reg = NormalizedRegion {
            nx: 0.5,
            ny: 0.25,
            width: 0.25,
            height: 0.5,
        };
        let (out, w, h) = crop_and_scale_jpeg(&raw, reg, 600).unwrap();
        assert!(!out.is_empty());
        assert_eq!(w, 600);
        assert_eq!(h, 600);
        let decoded = image::load_from_memory(&out).unwrap();
        assert_eq!(decoded.dimensions(), (600, 600));
    }

    #[test]
    fn builds_deduplicated_som_marks_and_renders_valid_annotated_jpeg() {
        let ui = vec![
            UiTreeNode {
                id: "1".into(),
                role: "AXButton".into(),
                label: "Submit".into(),
                bounds: DisplayNormalizedCoord {
                    display_id: "main".into(),
                    nx: 0.2,
                    ny: 0.3,
                },
            },
            UiTreeNode {
                id: "2".into(),
                role: "AXButton".into(),
                label: "Cancel".into(),
                bounds: DisplayNormalizedCoord {
                    display_id: "main".into(),
                    nx: 0.8,
                    ny: 0.1,
                },
            },
        ];
        let ocr = vec![
            // Duplicate near Submit -> should be deduplicated
            OcrTextBlock {
                text: "Submit".into(),
                confidence: 0.98,
                bounds: DisplayNormalizedCoord {
                    display_id: "main".into(),
                    nx: 0.205,
                    ny: 0.302,
                },
            },
            // Distinct OCR label -> should be kept
            OcrTextBlock {
                text: "Settings".into(),
                confidence: 0.95,
                bounds: DisplayNormalizedCoord {
                    display_id: "main".into(),
                    nx: 0.5,
                    ny: 0.6,
                },
            },
        ];
        let marks = build_som_marks("main", &ui, &ocr, None, 48);
        assert_eq!(marks.len(), 3);
        // Sorted top-to-bottom: Cancel (0.1) -> Submit (0.3) -> Settings (0.6)
        assert_eq!(marks[0].id, 1);
        assert_eq!(marks[0].label, "Cancel");
        assert_eq!(marks[1].id, 2);
        assert_eq!(marks[1].label, "Submit");
        assert_eq!(marks[2].id, 3);
        assert_eq!(marks[2].label, "Settings");

        let raw = make_solid_jpeg(960, 540, [240, 244, 248]);
        let (annotated, w, h) = annotate_som_jpeg(&raw, &marks, None).unwrap();
        assert_eq!((w, h), (960, 540));
        let dec = image::load_from_memory(&annotated).unwrap().to_rgb8();
        // Verify dark badge pixels were painted near mark #2 (0.2*960=192, 0.3*540=162)
        let mut dark_pixels = 0usize;
        for y in 125..165 {
            for x in 175..210 {
                let p = dec.get_pixel(x, y);
                if p[0] < 60 && p[1] < 60 && p[2] < 60 {
                    dark_pixels += 1;
                }
            }
        }
        assert!(dark_pixels > 40, "expected visible dark SoM pill badge");
    }
}
