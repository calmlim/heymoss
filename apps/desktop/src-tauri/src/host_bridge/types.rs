use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering as AtomicOrdering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use crate::platform::image_annotator::{NormalizedRegion, SomMarkItem};
use crate::platform::traits::PlatformError;

pub(super) const USER_TAKEOVER_DISTANCE_PX: f64 = 28.0;
pub(super) const USER_TAKEOVER_WINDOW_SECS: u64 = 12;
pub(super) const SOM_CACHE_TTL_SECS: u64 = 120;

#[derive(Default)]
pub struct SomMarkCache {
    updated_at: Option<Instant>,
    marks: Vec<SomMarkItem>,
}

impl SomMarkCache {
    pub fn store(&mut self, marks: Vec<SomMarkItem>) {
        self.marks = marks;
        self.updated_at = Some(Instant::now());
    }

    pub fn lookup(&self, id: u32) -> Option<SomMarkItem> {
        let updated = self.updated_at?;
        if updated.elapsed() > Duration::from_secs(SOM_CACHE_TTL_SECS) {
            return None;
        }
        self.marks.iter().find(|m| m.id == id).cloned()
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDesktopActionRequest {
    pub action: String,
    #[serde(default)]
    pub app_name: Option<String>,
    #[serde(default)]
    pub app_id: Option<String>,
    #[serde(default)]
    pub target_app: Option<String>,
    #[serde(default)]
    pub nx: Option<f64>,
    #[serde(default)]
    pub ny: Option<f64>,
    #[serde(default)]
    pub from_nx: Option<f64>,
    #[serde(default)]
    pub from_ny: Option<f64>,
    #[serde(default)]
    pub to_nx: Option<f64>,
    #[serde(default)]
    pub to_ny: Option<f64>,
    #[serde(default)]
    pub button: Option<String>,
    #[serde(default)]
    pub count: Option<u8>,
    #[serde(default)]
    pub repeat: Option<u8>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub text: Option<String>,
    #[serde(default)]
    pub modifiers: Vec<String>,
    #[serde(default)]
    pub key: Option<String>,
    #[serde(default)]
    pub delta_x: Option<i32>,
    #[serde(default)]
    pub delta_y: Option<i32>,
    #[serde(default)]
    pub max_depth: Option<u8>,
    #[serde(default)]
    pub max_dimension_px: Option<u32>,
    #[serde(default)]
    pub query: Option<String>,
    #[serde(default)]
    pub media_action: Option<String>,
    #[serde(default)]
    pub language: Option<String>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub display_id: Option<String>,
    #[serde(default)]
    pub region: Option<NormalizedRegion>,
    #[serde(default)]
    pub annotate: Option<bool>,
    #[serde(default)]
    pub mark_id: Option<u32>,
    #[serde(default)]
    pub from_mark_id: Option<u32>,
    #[serde(default)]
    pub to_mark_id: Option<u32>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub memory_id: Option<String>,
    #[serde(default)]
    pub layout: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDesktopActionResponse {
    pub ok: bool,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_base64: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_mime_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<u32>,
}

impl HostDesktopActionResponse {
    pub(super) fn ok_text(output: impl Into<String>) -> Self {
        Self {
            ok: true,
            output: output.into(),
            ..Default::default()
        }
    }

    pub(super) fn err_text(code: impl Into<String>, output: impl Into<String>) -> Self {
        Self {
            ok: false,
            error_code: Some(code.into()),
            output: output.into(),
            ..Default::default()
        }
    }
}

#[derive(Default)]
pub struct TakeoverGuard {
    last_ai_cursor: Mutex<Option<(f64, f64, Instant)>>,
}

impl TakeoverGuard {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset(&self) {
        if let Ok(mut g) = self.last_ai_cursor.lock() {
            *g = None;
        }
    }

    pub fn check_for_user_takeover(&self, current: (f64, f64)) -> Result<(), PlatformError> {
        let Ok(mut guard) = self.last_ai_cursor.lock() else {
            return Ok(());
        };
        if let Some((lx, ly, at)) = *guard {
            if at.elapsed() <= Duration::from_secs(USER_TAKEOVER_WINDOW_SECS) {
                let dist = (current.0 - lx).hypot(current.1 - ly);
                if dist > USER_TAKEOVER_DISTANCE_PX {
                    *guard = None;
                    return Err(PlatformError::UserTakeoverDetected);
                }
            } else {
                *guard = None;
            }
        }
        Ok(())
    }

    pub fn record_ai_cursor(&self, pos: (f64, f64)) {
        if let Ok(mut guard) = self.last_ai_cursor.lock() {
            *guard = Some((pos.0, pos.1, Instant::now()));
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActionOverlayEvent {
    pub id: String,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub nx: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ny: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_nx: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub to_ny: Option<f64>,
    pub label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub button: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub count: Option<u8>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta_x: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta_y: Option<i32>,
    pub duration_ms: u32,
    pub timestamp: u64,
}

pub type OverlayEmitter = Arc<dyn Fn(ActionOverlayEvent) + Send + Sync>;

static OVERLAY_EVENT_SEQ: AtomicU64 = AtomicU64::new(1);

pub fn next_overlay_id(prefix: &str) -> String {
    let seq = OVERLAY_EVENT_SEQ.fetch_add(1, AtomicOrdering::Relaxed);
    format!("{prefix}-{seq}")
}

pub fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
