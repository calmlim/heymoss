use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::State;

use crate::platform::traits::validate_http_url;
use crate::AppRuntimeState;

const GITHUB_RELEASES_API_URL: &str =
    "https://api.github.com/repos/calmlim/heymoss/releases/latest";
const TRUSTED_RELEASE_URL_PREFIX: &str = "https://github.com/calmlim/heymoss/";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_url: String,
    pub notes_summary: String,
    pub published_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubReleasePayload {
    tag_name: String,
    html_url: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    published_at: Option<String>,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
}

/// Parses a `vX.Y.Z` or `X.Y.Z-pre` version string into its numeric `(major, minor, patch)` triple.
pub fn parse_semver_triple(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

/// Returns `true` strictly when `latest` is a higher semantic version than `current`.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver_triple(current), parse_semver_triple(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

pub fn parse_github_release_payload(
    current_version: &str,
    raw_json: &str,
) -> Result<AppUpdateInfo, String> {
    let payload: GithubReleasePayload = serde_json::from_str(raw_json)
        .map_err(|e| format!("Invalid GitHub release metadata: {e}"))?;

    if payload.draft || payload.prerelease {
        return Ok(AppUpdateInfo {
            current_version: current_version.to_string(),
            latest_version: current_version.to_string(),
            update_available: false,
            release_url: format!("{TRUSTED_RELEASE_URL_PREFIX}releases"),
            notes_summary: String::new(),
            published_at: None,
        });
    }

    let latest_clean = payload
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_string();
    let safe_url = validate_http_url(&payload.html_url)
        .ok()
        .filter(|u| u.starts_with(TRUSTED_RELEASE_URL_PREFIX))
        .unwrap_or_else(|| format!("{TRUSTED_RELEASE_URL_PREFIX}releases"));

    let notes_summary = payload
        .body
        .unwrap_or_default()
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .take(4)
        .collect::<Vec<_>>()
        .join("\n")
        .chars()
        .take(280)
        .collect();

    Ok(AppUpdateInfo {
        current_version: current_version.to_string(),
        latest_version: if latest_clean.is_empty() {
            current_version.to_string()
        } else {
            latest_clean.clone()
        },
        update_available: is_newer_version(current_version, &latest_clean),
        release_url: safe_url,
        notes_summary,
        published_at: payload.published_at,
    })
}

#[tauri::command]
pub(crate) async fn check_for_app_update(
    state: State<'_, AppRuntimeState>,
) -> Result<AppUpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION");
    let resp = state
        .http
        .get(GITHUB_RELEASES_API_URL)
        .timeout(Duration::from_secs(8))
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", format!("HeyMoss/{current}"))
        .send()
        .await
        .map_err(|e| format!("Unable to reach GitHub Releases: {e}"))?;

    if resp.status().as_u16() == 404 {
        return Ok(AppUpdateInfo {
            current_version: current.to_string(),
            latest_version: current.to_string(),
            update_available: false,
            release_url: format!("{TRUSTED_RELEASE_URL_PREFIX}releases"),
            notes_summary: String::new(),
            published_at: None,
        });
    }

    if !resp.status().is_success() {
        return Err(format!("GitHub Releases returned HTTP {}", resp.status()));
    }

    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading GitHub Releases body: {e}"))?;
    parse_github_release_payload(current, &body)
}

#[tauri::command]
pub(crate) fn open_external_url(
    state: State<'_, AppRuntimeState>,
    url: String,
) -> Result<(), String> {
    let safe_url = validate_http_url(&url).map_err(|e| e.to_string())?;
    if !safe_url.starts_with(TRUSTED_RELEASE_URL_PREFIX) {
        return Err("Refused to open untrusted external release URL".into());
    }
    state
        .platform
        .open_url(&safe_url, None)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_semver_versions_accurately() {
        assert_eq!(parse_semver_triple("v0.1.0"), Some((0, 1, 0)));
        assert_eq!(parse_semver_triple("1.12.3-beta.1"), Some((1, 12, 3)));
        assert_eq!(parse_semver_triple("invalid"), None);

        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.2.0", "v0.10.0"));
        assert!(is_newer_version("0.9.9", "1.0.0"));
        assert!(!is_newer_version("0.2.0", "0.2.0"));
        assert!(!is_newer_version("0.3.0", "0.2.9"));
    }

    #[test]
    fn parses_github_release_payload_and_enforces_trusted_url_prefix() {
        let json = r###"{
            "tag_name": "v0.2.0",
            "html_url": "https://github.com/calmlim/heymoss/releases/tag/v0.2.0",
            "body": "## Highlights\n- Faster ScreenCaptureKit\n- Window management",
            "published_at": "2026-12-20T00:00:00Z",
            "draft": false,
            "prerelease": false
        }"###;
        let info = parse_github_release_payload("0.1.0", json).expect("valid release payload");
        assert!(info.update_available);
        assert_eq!(info.latest_version, "0.2.0");
        assert_eq!(
            info.release_url,
            "https://github.com/calmlim/heymoss/releases/tag/v0.2.0"
        );
        assert!(info.notes_summary.contains("ScreenCaptureKit"));

        // Untrusted redirect URL must fall back to the official releases page
        let spoofed = r#"{
            "tag_name": "v0.3.0",
            "html_url": "https://evil.example.com/download",
            "draft": false,
            "prerelease": false
        }"#;
        let safe = parse_github_release_payload("0.1.0", spoofed).expect("sanitized payload");
        assert_eq!(
            safe.release_url,
            "https://github.com/calmlim/heymoss/releases"
        );

        // Pre-releases are skipped on the stable update channel
        let pre = r#"{
            "tag_name": "v0.9.0-rc.1",
            "html_url": "https://github.com/calmlim/heymoss/releases/tag/v0.9.0-rc.1",
            "draft": false,
            "prerelease": true
        }"#;
        let pre_info = parse_github_release_payload("0.1.0", pre).expect("prerelease skipped");
        assert!(!pre_info.update_available);
    }
}
