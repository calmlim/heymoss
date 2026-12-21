use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::usage_store::TurnTokenUsage;

pub const MAX_PERSISTED_HISTORY_ITEMS: usize = 100;
pub const MAX_LLM_HISTORY_ITEMS: usize = 10;
pub const MAX_USER_MEMORIES: usize = 40;
pub const MAX_MEMORY_CONTENT_CHARS: usize = 240;
pub const MAX_HISTORY_CONTENT_CHARS: usize = 2400;

static STORE_ID_SEQ: AtomicU64 = AtomicU64::new(1);

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn next_id(prefix: &str) -> String {
    let seq = STORE_ID_SEQ.fetch_add(1, Ordering::Relaxed);
    format!("{prefix}-{}-{seq}", now_ms())
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatHistoryEntry {
    pub id: String,
    pub role: String,
    pub content: String,
    pub timestamp: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub input_channel: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token_usage: Option<TurnTokenUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UserMemoryItem {
    pub id: String,
    #[serde(default = "default_memory_category")]
    pub category: String,
    pub content: String,
    pub updated_at: u64,
}

fn default_memory_category() -> String {
    "preference".into()
}

pub fn normalize_memory_category(raw: &str) -> String {
    match raw.trim().to_lowercase().as_str() {
        "profile" | "identity" | "bio" => "profile".into(),
        "workflow" | "habit" | "rule" => "workflow".into(),
        "environment" | "env" | "path" | "workspace" => "environment".into(),
        _ => "preference".into(),
    }
}

/// Defense-in-depth guard ensuring API keys or private keys are never persisted
/// to plaintext `memory.json` (Redline #5).
pub fn contains_secret_material(text: &str) -> bool {
    let lower = text.to_lowercase();
    if lower.contains("-----begin ") && lower.contains("private key-----") {
        return true;
    }
    text.split(|c: char| {
        c.is_whitespace() || matches!(c, '"' | '\'' | '`' | ',' | ';' | '(' | ')' | '[' | ']')
    })
    .any(looks_like_secret_token)
}

fn looks_like_secret_token(raw_token: &str) -> bool {
    let trimmed = raw_token.trim_matches(|c: char| matches!(c, '=' | ':' | '.' | ','));
    (trimmed.starts_with("sk-") && trimmed.len() >= 19)
        || ((trimmed.starts_with("ghp_")
            || trimmed.starts_with("gho_")
            || trimmed.starts_with("ghu_")
            || trimmed.starts_with("ghs_")
            || trimmed.starts_with("ghr_"))
            && trimmed.len() >= 24)
        || (trimmed.starts_with("AKIA")
            && trimmed.len() == 20
            && trimmed[4..].chars().all(|c| c.is_ascii_alphanumeric()))
}

/// Redacts accidental plaintext API keys or private key blocks before writing
/// user/assistant conversation turns to `history.json` (Redline #5).
pub fn redact_secret_tokens(text: &str) -> String {
    let lower = text.to_lowercase();
    if lower.contains("-----begin ") && lower.contains("private key-----") {
        return "[REDACTED_PRIVATE_KEY]".into();
    }
    if !contains_secret_material(text) {
        return text.to_string();
    }
    let mut out = String::with_capacity(text.len());
    let mut start = 0usize;
    for (idx, ch) in text.char_indices() {
        let is_sep = ch.is_whitespace()
            || matches!(ch, '"' | '\'' | '`' | ',' | ';' | '(' | ')' | '[' | ']');
        if is_sep {
            if idx > start {
                let tok = &text[start..idx];
                if looks_like_secret_token(tok) {
                    out.push_str("[REDACTED_SECRET]");
                } else {
                    out.push_str(tok);
                }
            }
            out.push(ch);
            start = idx + ch.len_utf8();
        }
    }
    if start < text.len() {
        let tok = &text[start..];
        if looks_like_secret_token(tok) {
            out.push_str("[REDACTED_SECRET]");
        } else {
            out.push_str(tok);
        }
    }
    out
}

pub(crate) fn app_data_dir() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Unable to locate user config directory".to_string())?;
    Ok(base.join("heymoss"))
}

pub fn history_file_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("history.json"))
}

pub fn memory_file_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("memory.json"))
}

pub(crate) fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating data directory: {e}"))?;
    }
    let body = serde_json::to_string_pretty(value)
        .map_err(|e| format!("Failed serializing JSON store: {e}"))?;
    let tmp = path.with_extension(format!(
        "json.tmp.{}",
        STORE_ID_SEQ.fetch_add(1, Ordering::Relaxed)
    ));
    fs::write(&tmp, body).map_err(|e| format!("Failed writing temp JSON store: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("Failed committing JSON store: {e}")
    })
}

pub fn load_chat_history_from_path(path: &Path) -> Vec<ChatHistoryEntry> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(mut items) = serde_json::from_str::<Vec<ChatHistoryEntry>>(&raw) else {
        return Vec::new();
    };
    items.retain(|i| (i.role == "user" || i.role == "assistant") && !i.content.trim().is_empty());
    if items.len() > MAX_PERSISTED_HISTORY_ITEMS {
        let drop_n = items.len() - MAX_PERSISTED_HISTORY_ITEMS;
        items.drain(..drop_n);
    }
    items
}

pub fn save_chat_history_to_path(path: &Path, items: &[ChatHistoryEntry]) -> Result<(), String> {
    let slice = if items.len() > MAX_PERSISTED_HISTORY_ITEMS {
        &items[items.len() - MAX_PERSISTED_HISTORY_ITEMS..]
    } else {
        items
    };
    write_json_atomic(path, &slice)
}

pub fn append_history_turn(
    items: &mut Vec<ChatHistoryEntry>,
    user_text: &str,
    assistant_text: &str,
    input_channel: Option<&str>,
    token_usage: Option<TurnTokenUsage>,
) -> bool {
    let u = user_text.trim();
    let a = assistant_text.trim();
    if u.is_empty() || a.is_empty() {
        return false;
    }
    let ts = now_ms();
    let ch = input_channel
        .map(str::trim)
        .filter(|s| *s == "text" || *s == "voice")
        .map(ToOwned::to_owned);
    let safe_u = redact_secret_tokens(u);
    let safe_a = redact_secret_tokens(a);
    items.push(ChatHistoryEntry {
        id: next_id("msg-u"),
        role: "user".into(),
        content: safe_u.chars().take(MAX_HISTORY_CONTENT_CHARS).collect(),
        timestamp: ts,
        input_channel: ch,
        token_usage: None,
    });
    items.push(ChatHistoryEntry {
        id: next_id("msg-a"),
        role: "assistant".into(),
        content: safe_a.chars().take(MAX_HISTORY_CONTENT_CHARS).collect(),
        timestamp: ts.saturating_add(1),
        input_channel: None,
        token_usage,
    });
    if items.len() > MAX_PERSISTED_HISTORY_ITEMS {
        let drop_n = items.len() - MAX_PERSISTED_HISTORY_ITEMS;
        items.drain(..drop_n);
    }
    true
}

pub fn load_user_memories_from_path(path: &Path) -> Vec<UserMemoryItem> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let Ok(mut items) = serde_json::from_str::<Vec<UserMemoryItem>>(&raw) else {
        return Vec::new();
    };
    items.retain(|m| !m.content.trim().is_empty());
    for m in &mut items {
        m.category = normalize_memory_category(&m.category);
        m.content = m
            .content
            .trim()
            .chars()
            .take(MAX_MEMORY_CONTENT_CHARS)
            .collect();
    }
    if items.len() > MAX_USER_MEMORIES {
        let drop_n = items.len() - MAX_USER_MEMORIES;
        items.drain(..drop_n);
    }
    items
}

pub fn save_user_memories_to_path(path: &Path, items: &[UserMemoryItem]) -> Result<(), String> {
    let slice = if items.len() > MAX_USER_MEMORIES {
        &items[items.len() - MAX_USER_MEMORIES..]
    } else {
        items
    };
    write_json_atomic(path, &slice)
}

pub fn upsert_memory_item(
    items: &mut Vec<UserMemoryItem>,
    id: Option<&str>,
    category: &str,
    content: &str,
) -> Result<UserMemoryItem, String> {
    let cleaned: String = content
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(MAX_MEMORY_CONTENT_CHARS)
        .collect();
    if cleaned.is_empty() {
        return Err("Memory content cannot be empty.".into());
    }
    if contains_secret_material(&cleaned) {
        return Err(
            "Secrets, API keys, and private keys must never be stored in plaintext memory.".into(),
        );
    }
    let norm_cat = normalize_memory_category(category);
    let ts = now_ms();

    if let Some(target_id) = id.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(existing) = items.iter_mut().find(|m| m.id == target_id) {
            existing.category = norm_cat;
            existing.content = cleaned;
            existing.updated_at = ts;
            return Ok(existing.clone());
        }
    }

    // Deduplicate identical normalized content (case-insensitive)
    let cleaned_lower = cleaned.to_lowercase();
    if let Some(existing) = items
        .iter_mut()
        .find(|m| m.content.trim().to_lowercase() == cleaned_lower)
    {
        existing.category = norm_cat;
        existing.updated_at = ts;
        return Ok(existing.clone());
    }

    let item = UserMemoryItem {
        id: next_id("mem"),
        category: norm_cat,
        content: cleaned,
        updated_at: ts,
    };
    items.push(item.clone());
    if items.len() > MAX_USER_MEMORIES {
        let drop_n = items.len() - MAX_USER_MEMORIES;
        items.drain(..drop_n);
    }
    Ok(item)
}

pub fn delete_memory_item(
    items: &mut Vec<UserMemoryItem>,
    id: Option<&str>,
    query: Option<&str>,
) -> usize {
    let before = items.len();
    if let Some(target_id) = id.map(str::trim).filter(|s| !s.is_empty()) {
        items.retain(|m| m.id != target_id);
        return before - items.len();
    }
    if let Some(q) = query.map(str::trim).filter(|s| !s.is_empty()) {
        let ql = q.to_lowercase();
        items.retain(|m| !m.content.to_lowercase().contains(&ql));
        return before - items.len();
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chat_history_round_trips_and_caps_at_max_items() {
        let tmp = std::env::temp_dir().join(format!("heymoss-hist-test-{}.json", now_ms()));
        let mut items = Vec::new();
        for i in 0..60 {
            let usage = if i == 59 {
                Some(TurnTokenUsage {
                    input_tokens: 900,
                    output_tokens: 200,
                    cached_input_tokens: 300,
                    total_tokens: 1100,
                    provider_used: Some("deepseek".into()),
                    model_used: Some("deepseek-chat".into()),
                    zero_token_hit: None,
                })
            } else {
                None
            };
            assert!(append_history_turn(
                &mut items,
                &format!("Question {i}"),
                &format!("Answer {i}"),
                Some("voice"),
                usage,
            ));
        }
        assert_eq!(items.len(), MAX_PERSISTED_HISTORY_ITEMS);
        save_chat_history_to_path(&tmp, &items).unwrap();
        let reloaded = load_chat_history_from_path(&tmp);
        let _ = fs::remove_file(&tmp);
        assert_eq!(reloaded.len(), MAX_PERSISTED_HISTORY_ITEMS);
        assert_eq!(reloaded.last().unwrap().content, "Answer 59");
        assert_eq!(
            reloaded
                .last()
                .unwrap()
                .token_usage
                .as_ref()
                .map(|u| u.total_tokens),
            Some(1100)
        );
        assert_eq!(
            reloaded[reloaded.len() - 2].input_channel.as_deref(),
            Some("voice")
        );

        // Redline #5: accidental API keys in chat turns are redacted before persistence
        let mut secret_hist = Vec::new();
        assert!(append_history_turn(
            &mut secret_hist,
            "My token sk-live1234567890abcdef1234 failed",
            "Please rotate sk-live1234567890abcdef1234 immediately",
            Some("text"),
            None,
        ));
        assert!(!secret_hist[0].content.contains("sk-live"));
        assert!(secret_hist[0].content.contains("[REDACTED_SECRET]"));
        assert!(!secret_hist[1].content.contains("sk-live"));
    }

    #[test]
    fn user_memories_deduplicate_cap_and_delete_by_id_or_query() {
        let tmp = std::env::temp_dir().join(format!("heymoss-mem-test-{}.json", now_ms()));
        let mut mems = Vec::new();
        let m1 = upsert_memory_item(
            &mut mems,
            None,
            "preference",
            "默认使用 Google Chrome 浏览器",
        )
        .unwrap();
        // Duplicate content refreshes existing item instead of duplicating
        let m1_dup =
            upsert_memory_item(&mut mems, None, "workflow", "默认使用 Google Chrome 浏览器")
                .unwrap();
        assert_eq!(mems.len(), 1);
        assert_eq!(m1.id, m1_dup.id);
        assert_eq!(m1_dup.category, "workflow");

        let m2 = upsert_memory_item(&mut mems, None, "environment", "工作目录在 ~/codes").unwrap();
        assert_eq!(mems.len(), 2);

        save_user_memories_to_path(&tmp, &mems).unwrap();
        let mut reloaded = load_user_memories_from_path(&tmp);
        let _ = fs::remove_file(&tmp);
        assert_eq!(reloaded.len(), 2);

        assert_eq!(delete_memory_item(&mut reloaded, Some(&m2.id), None), 1);
        assert_eq!(reloaded.len(), 1);
        assert_eq!(delete_memory_item(&mut reloaded, None, Some("Chrome")), 1);
        assert!(reloaded.is_empty());

        // Redline #5 defense-in-depth: plaintext keys are rejected
        assert!(upsert_memory_item(
            &mut reloaded,
            None,
            "environment",
            "My OpenAI key is sk-live1234567890abcdef1234"
        )
        .is_err());
        assert!(upsert_memory_item(
            &mut reloaded,
            None,
            "environment",
            "AWS AKIAIOSFODNN7EXAMPLE"
        )
        .is_err());
    }
}
