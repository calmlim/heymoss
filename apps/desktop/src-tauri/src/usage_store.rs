use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::memory_store::{app_data_dir, write_json_atomic};

pub const TOKEN_USAGE_LEDGER_VERSION: u32 = 1;
/// Retain up to 400 local calendar days (~13 months) so today / this-week /
/// this-month / rolling annual comparisons stay accurate while bounding disk size.
pub const MAX_RETAINED_USAGE_DAYS: usize = 400;

fn default_ledger_version() -> u32 {
    TOKEN_USAGE_LEDGER_VERSION
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TurnTokenUsage {
    pub input_tokens: u64,
    pub output_tokens: u64,
    #[serde(default)]
    pub cached_input_tokens: u64,
    pub total_tokens: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_used: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_used: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub zero_token_hit: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct StoredModelUsage {
    pub provider_id: String,
    pub model: String,
    #[serde(default)]
    pub requests: u64,
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub cached_input_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct DailyUsageBucket {
    #[serde(default)]
    pub requests: u64,
    #[serde(default)]
    pub zero_token_hits: u64,
    #[serde(default)]
    pub input_tokens: u64,
    #[serde(default)]
    pub output_tokens: u64,
    #[serde(default)]
    pub cached_input_tokens: u64,
    #[serde(default)]
    pub by_model: BTreeMap<String, StoredModelUsage>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageLedger {
    #[serde(default = "default_ledger_version")]
    pub version: u32,
    #[serde(default)]
    pub days: BTreeMap<String, DailyUsageBucket>,
}

impl Default for TokenUsageLedger {
    fn default() -> Self {
        Self {
            version: TOKEN_USAGE_LEDGER_VERSION,
            days: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageModelEntry {
    pub provider_id: String,
    pub model: String,
    pub requests: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageBucket {
    pub requests: u64,
    pub zero_token_hits: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub total_tokens: u64,
    pub by_model: Vec<TokenUsageModelEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageDailyPoint {
    pub date: String,
    pub short_label: String,
    pub requests: u64,
    pub zero_token_hits: u64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub total_tokens: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TokenUsageSummary {
    pub today_date: String,
    pub week_start_date: String,
    pub month_start_date: String,
    pub today: TokenUsageBucket,
    pub this_week: TokenUsageBucket,
    pub this_month: TokenUsageBucket,
    pub all_time: TokenUsageBucket,
    pub daily_trend: Vec<TokenUsageDailyPoint>,
}

/// Converts a Gregorian `(year, month, day)` to signed days since 1970-01-01
/// using Howard Hinnant's branchless civil calendar algorithm.
pub fn days_from_civil(year: i32, month: u8, day: u8) -> i64 {
    let m = month.clamp(1, 12) as i64;
    let d = day.clamp(1, 31) as i64;
    let y = (year as i64) - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Converts signed days since 1970-01-01 back into `(year, month, day)`.
pub fn civil_from_days(days_since_epoch: i64) -> (i32, u8, u8) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year as i32, m as u8, d as u8)
}

/// Converts signed Unix seconds (UTC or already shifted by local GMT offset) to `(year, month, day)`.
pub fn civil_from_unix_secs(unix_secs: i64) -> (i32, u8, u8) {
    civil_from_days(unix_secs.div_euclid(86_400))
}

/// Returns ISO weekday in `1..=7` (`1 = Monday`, `7 = Sunday`) for `days_since_epoch`.
pub fn weekday_mon1_from_days(days_since_epoch: i64) -> u8 {
    // 1970-01-01 was Thursday (4)
    ((days_since_epoch + 3).rem_euclid(7) + 1) as u8
}

pub fn format_date_ymd(year: i32, month: u8, day: u8) -> String {
    format!("{year:04}-{month:02}-{day:02}")
}

/// Normalizes provider token accounting into a unified total-input convention where
/// `normalized_input` ALWAYS includes `normalized_cached` so cache hit rates stay in `[0%, 100%]`.
/// - OpenAI / DeepSeek / Gemini (`cached_included_in_input == true`): `input_tokens` already includes cached tokens.
/// - Anthropic (`cached_included_in_input == false`): `input_tokens` excludes `cache_read_input_tokens`.
pub fn normalize_usage_tokens(
    input_tokens: u64,
    output_tokens: u64,
    cached_input_tokens: u64,
    cached_included_in_input: bool,
) -> (u64, u64, u64) {
    if cached_included_in_input {
        let norm_input = input_tokens.max(cached_input_tokens);
        let norm_cached = cached_input_tokens.min(norm_input);
        (norm_input, output_tokens, norm_cached)
    } else {
        let norm_input = input_tokens.saturating_add(cached_input_tokens);
        (norm_input, output_tokens, cached_input_tokens)
    }
}

pub fn token_usage_file_path() -> Result<PathBuf, String> {
    Ok(app_data_dir()?.join("token_usage.json"))
}

pub fn load_token_usage_from_path(path: &Path) -> TokenUsageLedger {
    let Ok(raw) = fs::read_to_string(path) else {
        return TokenUsageLedger::default();
    };
    let Ok(mut ledger) = serde_json::from_str::<TokenUsageLedger>(&raw) else {
        return TokenUsageLedger::default();
    };
    ledger.days.retain(|k, _| is_valid_date_key(k));
    prune_old_days(&mut ledger);
    ledger
}

pub fn save_token_usage_to_path(path: &Path, ledger: &TokenUsageLedger) -> Result<(), String> {
    write_json_atomic(path, ledger)
}

fn is_valid_date_key(s: &str) -> bool {
    let bytes = s.as_bytes();
    bytes.len() == 10
        && bytes[4] == b'-'
        && bytes[7] == b'-'
        && bytes[0..4].iter().all(u8::is_ascii_digit)
        && bytes[5..7].iter().all(u8::is_ascii_digit)
        && bytes[8..10].iter().all(u8::is_ascii_digit)
}

fn prune_old_days(ledger: &mut TokenUsageLedger) {
    while ledger.days.len() > MAX_RETAINED_USAGE_DAYS {
        if let Some(oldest) = ledger.days.keys().next().cloned() {
            ledger.days.remove(&oldest);
        } else {
            break;
        }
    }
}

fn sanitize_label(raw: &str, fallback: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        fallback.to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

#[derive(Debug, Clone, Copy)]
pub struct LlmUsageSample<'a> {
    pub provider_id: &'a str,
    pub model: &'a str,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cached_input_tokens: u64,
    pub cached_included_in_input: bool,
}

/// Records one normalized LLM usage event into the specified local calendar day bucket.
/// Returns the normalized `(input_tokens, output_tokens, cached_input_tokens)`.
pub fn record_llm_usage(
    ledger: &mut TokenUsageLedger,
    today_ymd: (i32, u8, u8),
    sample: LlmUsageSample<'_>,
) -> (u64, u64, u64) {
    let (norm_in, norm_out, norm_cached) = normalize_usage_tokens(
        sample.input_tokens,
        sample.output_tokens,
        sample.cached_input_tokens,
        sample.cached_included_in_input,
    );
    if norm_in == 0 && norm_out == 0 && norm_cached == 0 {
        return (0, 0, 0);
    }

    let date_key = format_date_ymd(today_ymd.0, today_ymd.1, today_ymd.2);
    let pid = sanitize_label(sample.provider_id, "unknown");
    let mdl = sanitize_label(sample.model, "unknown");
    let model_key = format!("{pid}::{mdl}");

    let day = ledger.days.entry(date_key).or_default();
    day.requests = day.requests.saturating_add(1);
    day.input_tokens = day.input_tokens.saturating_add(norm_in);
    day.output_tokens = day.output_tokens.saturating_add(norm_out);
    day.cached_input_tokens = day.cached_input_tokens.saturating_add(norm_cached);

    let entry = day
        .by_model
        .entry(model_key)
        .or_insert_with(|| StoredModelUsage {
            provider_id: pid.clone(),
            model: mdl.clone(),
            ..StoredModelUsage::default()
        });
    entry.requests = entry.requests.saturating_add(1);
    entry.input_tokens = entry.input_tokens.saturating_add(norm_in);
    entry.output_tokens = entry.output_tokens.saturating_add(norm_out);
    entry.cached_input_tokens = entry.cached_input_tokens.saturating_add(norm_cached);

    prune_old_days(ledger);
    (norm_in, norm_out, norm_cached)
}

/// Records a zero-token shortcut hit (local Tier 0 rule or skill cache replay).
pub fn record_zero_token_hit(ledger: &mut TokenUsageLedger, today_ymd: (i32, u8, u8)) {
    let date_key = format_date_ymd(today_ymd.0, today_ymd.1, today_ymd.2);
    let day = ledger.days.entry(date_key).or_default();
    day.zero_token_hits = day.zero_token_hits.saturating_add(1);
    prune_old_days(ledger);
}

#[derive(Default)]
struct BucketAccumulator {
    requests: u64,
    zero_token_hits: u64,
    input_tokens: u64,
    output_tokens: u64,
    cached_input_tokens: u64,
    by_model: BTreeMap<String, StoredModelUsage>,
}

impl BucketAccumulator {
    fn add_day(&mut self, day: &DailyUsageBucket) {
        self.requests = self.requests.saturating_add(day.requests);
        self.zero_token_hits = self.zero_token_hits.saturating_add(day.zero_token_hits);
        self.input_tokens = self.input_tokens.saturating_add(day.input_tokens);
        self.output_tokens = self.output_tokens.saturating_add(day.output_tokens);
        self.cached_input_tokens = self
            .cached_input_tokens
            .saturating_add(day.cached_input_tokens);

        for (k, v) in &day.by_model {
            let slot = self
                .by_model
                .entry(k.clone())
                .or_insert_with(|| StoredModelUsage {
                    provider_id: v.provider_id.clone(),
                    model: v.model.clone(),
                    ..StoredModelUsage::default()
                });
            slot.requests = slot.requests.saturating_add(v.requests);
            slot.input_tokens = slot.input_tokens.saturating_add(v.input_tokens);
            slot.output_tokens = slot.output_tokens.saturating_add(v.output_tokens);
            slot.cached_input_tokens = slot
                .cached_input_tokens
                .saturating_add(v.cached_input_tokens);
        }
    }

    fn finish(self) -> TokenUsageBucket {
        let mut models: Vec<TokenUsageModelEntry> = self
            .by_model
            .into_values()
            .map(|m| TokenUsageModelEntry {
                provider_id: m.provider_id,
                model: m.model,
                requests: m.requests,
                input_tokens: m.input_tokens,
                output_tokens: m.output_tokens,
                cached_input_tokens: m.cached_input_tokens,
                total_tokens: m.input_tokens.saturating_add(m.output_tokens),
            })
            .collect();
        models.sort_by(|a, b| {
            b.total_tokens
                .cmp(&a.total_tokens)
                .then_with(|| b.requests.cmp(&a.requests))
                .then_with(|| a.model.cmp(&b.model))
        });
        TokenUsageBucket {
            requests: self.requests,
            zero_token_hits: self.zero_token_hits,
            input_tokens: self.input_tokens,
            output_tokens: self.output_tokens,
            cached_input_tokens: self.cached_input_tokens,
            total_tokens: self.input_tokens.saturating_add(self.output_tokens),
            by_model: models,
        }
    }
}

/// Computes Today / This Week (Monday..Today) / This Month (1st..Today) / All-Time
/// aggregates plus a 7-day trend series anchored at the host OS's local calendar date.
pub fn compute_usage_summary(
    ledger: &TokenUsageLedger,
    today_ymd: (i32, u8, u8),
) -> TokenUsageSummary {
    let (y, m, d) = today_ymd;
    let today_days = days_from_civil(y, m, d);
    let today_date = format_date_ymd(y, m, d);

    let weekday_offset = i64::from(weekday_mon1_from_days(today_days) - 1);
    let (wy, wm, wd) = civil_from_days(today_days - weekday_offset);
    let week_start_date = format_date_ymd(wy, wm, wd);
    let month_start_date = format_date_ymd(y, m, 1);

    let mut today_acc = BucketAccumulator::default();
    let mut week_acc = BucketAccumulator::default();
    let mut month_acc = BucketAccumulator::default();
    let mut all_acc = BucketAccumulator::default();

    for (date_key, day) in &ledger.days {
        if !is_valid_date_key(date_key) {
            continue;
        }
        all_acc.add_day(day);
        if date_key == &today_date {
            today_acc.add_day(day);
        }
        if date_key >= &week_start_date && date_key <= &today_date {
            week_acc.add_day(day);
        }
        if date_key >= &month_start_date && date_key <= &today_date {
            month_acc.add_day(day);
        }
    }

    let mut daily_trend = Vec::with_capacity(7);
    for offset in (0..7).rev() {
        let (py, pm, pd) = civil_from_days(today_days - offset);
        let key = format_date_ymd(py, pm, pd);
        let short_label = format!("{pm:02}/{pd:02}");
        if let Some(day) = ledger.days.get(&key) {
            daily_trend.push(TokenUsageDailyPoint {
                date: key,
                short_label,
                requests: day.requests,
                zero_token_hits: day.zero_token_hits,
                input_tokens: day.input_tokens,
                output_tokens: day.output_tokens,
                cached_input_tokens: day.cached_input_tokens,
                total_tokens: day.input_tokens.saturating_add(day.output_tokens),
            });
        } else {
            daily_trend.push(TokenUsageDailyPoint {
                date: key,
                short_label,
                requests: 0,
                zero_token_hits: 0,
                input_tokens: 0,
                output_tokens: 0,
                cached_input_tokens: 0,
                total_tokens: 0,
            });
        }
    }

    TokenUsageSummary {
        today_date,
        week_start_date,
        month_start_date,
        today: today_acc.finish(),
        this_week: week_acc.finish(),
        this_month: month_acc.finish(),
        all_time: all_acc.finish(),
        daily_trend,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn civil_calendar_math_handles_leap_years_and_iso_weekdays() {
        assert_eq!(days_from_civil(1970, 1, 1), 0);
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(weekday_mon1_from_days(0), 4); // Thursday

        // Leap day 2024-02-29 (Thursday)
        let leap = days_from_civil(2024, 2, 29);
        assert_eq!(civil_from_days(leap), (2024, 2, 29));
        assert_eq!(civil_from_days(leap + 1), (2024, 3, 1));
        assert_eq!(weekday_mon1_from_days(leap), 4);

        // 2026-12-21 is Monday (1); previous day 2026-12-20 is Sunday (7)
        let mon = days_from_civil(2026, 12, 21);
        assert_eq!(weekday_mon1_from_days(mon), 1);
        assert_eq!(weekday_mon1_from_days(mon - 1), 7);
    }

    #[test]
    fn normalizes_openai_and_anthropic_cache_conventions_consistently() {
        // OpenAI / DeepSeek: inputTokens already includes cachedInputTokens
        assert_eq!(
            normalize_usage_tokens(1000, 200, 600, true),
            (1000, 200, 600)
        );
        // Guard against malformed provider payload where cached > input
        assert_eq!(normalize_usage_tokens(400, 100, 600, true), (600, 100, 600));

        // Anthropic: inputTokens excludes cache_read_input_tokens -> sum into unified total input
        assert_eq!(
            normalize_usage_tokens(400, 250, 1200, false),
            (1600, 250, 1200)
        );
    }

    #[test]
    fn aggregates_today_week_month_cross_year_boundaries_and_models() {
        let mut ledger = TokenUsageLedger::default();
        // Today is Wednesday 2026-01-02 -> Monday of this week is 2025-12-29 (cross-year week!)
        // Wait: verify weekday of 2026-01-02: 2026-01-01 is Thu (4), 2026-01-02 is Fri (5),
        // so Monday of that week is 2025-12-29!
        let today = (2026, 1, 2);

        // Last month AND in this week (2025-12-30 Tue)
        record_llm_usage(
            &mut ledger,
            (2025, 12, 30),
            LlmUsageSample {
                provider_id: "openai",
                model: "gpt-4o",
                input_tokens: 2000,
                output_tokens: 500,
                cached_input_tokens: 800,
                cached_included_in_input: true,
            },
        );
        // Yesterday (2026-01-01 Thu) - in this week AND this month
        record_llm_usage(
            &mut ledger,
            (2026, 1, 1),
            LlmUsageSample {
                provider_id: "anthropic",
                model: "claude-sonnet-4",
                input_tokens: 300,
                output_tokens: 200,
                cached_input_tokens: 700,
                cached_included_in_input: false,
            },
        );
        // Today (2026-01-02 Fri) - two calls + one 0-token hit
        record_llm_usage(
            &mut ledger,
            today,
            LlmUsageSample {
                provider_id: "deepseek",
                model: "deepseek-chat",
                input_tokens: 1500,
                output_tokens: 400,
                cached_input_tokens: 900,
                cached_included_in_input: true,
            },
        );
        record_llm_usage(
            &mut ledger,
            today,
            LlmUsageSample {
                provider_id: "openai",
                model: "gpt-4o",
                input_tokens: 500,
                output_tokens: 100,
                cached_input_tokens: 0,
                cached_included_in_input: true,
            },
        );
        record_zero_token_hit(&mut ledger, today);

        // Older date (2025-11-15) -> only in all_time
        record_llm_usage(
            &mut ledger,
            (2025, 11, 15),
            LlmUsageSample {
                provider_id: "gemini",
                model: "gemini-2.5-flash",
                input_tokens: 4000,
                output_tokens: 1000,
                cached_input_tokens: 0,
                cached_included_in_input: true,
            },
        );

        let summary = compute_usage_summary(&ledger, today);
        assert_eq!(summary.today_date, "2026-01-02");
        assert_eq!(summary.week_start_date, "2025-12-29");
        assert_eq!(summary.month_start_date, "2026-01-01");

        // Today: (1500+400) + (500+100) = 2500 tokens, 2 requests, 1 zero-token hit
        assert_eq!(summary.today.total_tokens, 2500);
        assert_eq!(summary.today.input_tokens, 2000);
        assert_eq!(summary.today.output_tokens, 500);
        assert_eq!(summary.today.cached_input_tokens, 900);
        assert_eq!(summary.today.requests, 2);
        assert_eq!(summary.today.zero_token_hits, 1);
        assert_eq!(summary.today.by_model[0].model, "deepseek-chat");
        assert_eq!(summary.today.by_model[0].total_tokens, 1900);

        // This week includes 2025-12-30 (2500) + 2026-01-01 (1200) + 2026-01-02 (2500) = 6200
        assert_eq!(summary.this_week.total_tokens, 6200);
        assert_eq!(summary.this_week.requests, 4);

        // This month includes 2026-01-01 (1200) + 2026-01-02 (2500) = 3700 (excludes 2025-12-30!)
        assert_eq!(summary.this_month.total_tokens, 3700);
        assert_eq!(summary.this_month.requests, 3);

        // All time includes 2025-11-15 (5000) + 6200 = 11200
        assert_eq!(summary.all_time.total_tokens, 11_200);
        assert_eq!(summary.all_time.requests, 5);

        // 7-day trend covers 2025-12-27 .. 2026-01-02 in ascending order
        assert_eq!(summary.daily_trend.len(), 7);
        assert_eq!(summary.daily_trend[0].date, "2025-12-27");
        assert_eq!(summary.daily_trend[0].total_tokens, 0);
        assert_eq!(summary.daily_trend[3].date, "2025-12-30");
        assert_eq!(summary.daily_trend[3].total_tokens, 2500);
        assert_eq!(summary.daily_trend[6].date, "2026-01-02");
        assert_eq!(summary.daily_trend[6].total_tokens, 2500);
    }

    #[test]
    fn atomic_persistence_round_trips_and_prunes_beyond_retention_cap() {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp = std::env::temp_dir().join(format!("heymoss-usage-test-{nonce}.json"));
        let mut ledger = TokenUsageLedger::default();
        let start_day = days_from_civil(2025, 1, 1);
        for i in 0..(MAX_RETAINED_USAGE_DAYS as i64 + 25) {
            let ymd = civil_from_days(start_day + i);
            record_llm_usage(
                &mut ledger,
                ymd,
                LlmUsageSample {
                    provider_id: "openai",
                    model: "gpt-4o-mini",
                    input_tokens: 100,
                    output_tokens: 50,
                    cached_input_tokens: 20,
                    cached_included_in_input: true,
                },
            );
        }
        assert_eq!(ledger.days.len(), MAX_RETAINED_USAGE_DAYS);
        save_token_usage_to_path(&tmp, &ledger).expect("atomic save should succeed");
        let reloaded = load_token_usage_from_path(&tmp);
        let _ = fs::remove_file(&tmp);
        assert_eq!(reloaded.days.len(), MAX_RETAINED_USAGE_DAYS);
        assert_eq!(reloaded, ledger);
    }
}
