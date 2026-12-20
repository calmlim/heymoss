use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenBudgetPolicy {
    pub preset: String,
    pub max_steps_per_task: u32,
    pub max_tokens_per_task: u32,
    pub max_image_dimension_px: u32,
    pub keep_raw_visual_history_steps: u32,
    pub enable_prompt_caching: bool,
    pub enable_local_tier0_rules: bool,
    pub max_loop_stagnation_steps: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProfile {
    pub provider_id: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking_level: Option<String>,
    /// Logical slot key inside encrypted secret store (never stores plaintext API keys).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_key: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedModelProfile {
    pub id: String,
    pub name: String,
    pub provider_id: String,
    pub model: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protocol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking_level: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secret_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelRoutingConfig {
    pub simple_mode: bool,
    pub default_profile: ModelProfile,
    #[serde(default)]
    pub saved_profiles: Vec<SavedModelProfile>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub active_profile_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fast_brain_profile: Option<ModelProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_brain_profile: Option<ModelProfile>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub vision_eye_profile: Option<ModelProfile>,
    pub decision_plane_mode: String,
    pub decision_model: String,
}

fn default_startup_mode() -> String {
    "standby".into()
}

fn default_wake_words() -> Vec<String> {
    vec!["Hey, moss".into()]
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceEngineConfig {
    pub stt_mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stt_base_url: Option<String>,
    pub stt_model: String,
    pub stt_language: String,
    pub tts_mode: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tts_base_url: Option<String>,
    pub tts_model: String,
    pub tts_voice: String,
    pub tts_speed: f64,
    pub vad_silence_ms: u32,
    pub vad_energy_threshold: f64,
    pub enable_barge_in: bool,
    #[serde(default = "default_true")]
    pub echo_cancellation: bool,
    #[serde(default)]
    pub pause_listen_on_system_audio: bool,
    #[serde(default = "default_startup_mode")]
    pub startup_mode: String,
    #[serde(default = "default_true")]
    pub require_wake_word: bool,
    #[serde(default = "default_wake_words")]
    pub wake_words: Vec<String>,
}

impl Default for VoiceEngineConfig {
    fn default() -> Self {
        Self {
            stt_mode: "system_browser".into(),
            stt_base_url: Some("https://api.openai.com/v1".into()),
            stt_model: "whisper-1".into(),
            stt_language: "auto".into(),
            tts_mode: "system_speech".into(),
            tts_base_url: Some("https://api.openai.com/v1".into()),
            tts_model: "tts-1".into(),
            tts_voice: "alloy".into(),
            tts_speed: 1.05,
            vad_silence_ms: 900,
            vad_energy_threshold: 0.035,
            enable_barge_in: true,
            echo_cancellation: true,
            pause_listen_on_system_audio: false,
            startup_mode: default_startup_mode(),
            require_wake_word: true,
            wake_words: default_wake_words(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerConfig {
    pub id: String,
    pub name: String,
    pub transport: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionBehaviorConfig {
    #[serde(default = "default_true")]
    pub eye_tracking: bool,
    #[serde(default = "default_true")]
    pub audio_resonance: bool,
    #[serde(default = "default_idle_sleep_minutes")]
    pub idle_sleep_minutes: u32,
    #[serde(default = "default_quick_dock_placement")]
    pub quick_dock_placement: String,
    #[serde(default = "default_voice_capsule_placement")]
    pub voice_capsule_placement: String,
}

impl Default for CompanionBehaviorConfig {
    fn default() -> Self {
        Self {
            eye_tracking: true,
            audio_resonance: true,
            idle_sleep_minutes: 5,
            quick_dock_placement: default_quick_dock_placement(),
            voice_capsule_placement: default_voice_capsule_placement(),
        }
    }
}

fn default_true() -> bool {
    true
}

fn default_idle_sleep_minutes() -> u32 {
    5
}

fn default_quick_dock_placement() -> String {
    "hidden".into()
}

fn default_voice_capsule_placement() -> String {
    "auto".into()
}

fn default_language() -> String {
    "en-US".into()
}

pub fn resolve_effective_ui_language(pref: &str, os_locale: &str) -> String {
    let trimmed = pref.trim();
    if !trimmed.is_empty() && !trimmed.eq_ignore_ascii_case("auto") {
        return trimmed.to_string();
    }
    let os = os_locale.trim();
    if !os.is_empty() && !os.eq_ignore_ascii_case("auto") {
        return os.to_string();
    }
    "en-US".into()
}

pub fn resolve_effective_stt_language(cfg: &HeyMossConfig, os_locale: &str) -> String {
    let raw = cfg.voice_engine.stt_language.trim();
    if !raw.is_empty() && !raw.eq_ignore_ascii_case("auto") {
        return raw.to_string();
    }
    resolve_effective_ui_language(&cfg.language, os_locale)
}

fn default_reply_verbosity() -> String {
    "concise".into()
}

fn default_approval_policy() -> String {
    "always_ask".into()
}

fn default_secret_storage_mode() -> String {
    "local_encrypted".into()
}

fn default_orb_click_action() -> String {
    "command_bar".into()
}

/// Non-secret local preferences persisted under user config directory.
/// API keys are strictly forbidden here and stored exclusively via `security::secret_store`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeyMossConfig {
    #[serde(default)]
    pub onboarding_completed: bool,
    #[serde(default = "default_language")]
    pub language: String,
    pub output_mode: String,
    #[serde(default = "default_reply_verbosity")]
    pub reply_verbosity: String,
    pub execution_mode: String,
    #[serde(default = "default_approval_policy")]
    pub action_approval_policy: String,
    #[serde(default = "default_secret_storage_mode")]
    pub secret_storage_mode: String,
    #[serde(default = "default_true")]
    pub show_action_overlay: bool,
    #[serde(default = "default_orb_click_action")]
    pub orb_click_action: String,
    pub mic_trigger_mode: String,
    pub orb_theme_id: String,
    pub orb_size_px: u32,
    #[serde(default)]
    pub companion_behavior: CompanionBehaviorConfig,
    pub cost_policy: TokenBudgetPolicy,
    pub model_routing: ModelRoutingConfig,
    #[serde(default)]
    pub voice_engine: VoiceEngineConfig,
    #[serde(default)]
    pub mcp_servers: Vec<McpServerConfig>,
    pub privacy_blacklist_apps: Vec<String>,
    #[serde(default)]
    pub screen_vision_paused: bool,
}

impl Default for HeyMossConfig {
    fn default() -> Self {
        Self {
            onboarding_completed: false,
            language: default_language(),
            output_mode: "silent_hud".into(),
            reply_verbosity: default_reply_verbosity(),
            execution_mode: "auto".into(),
            action_approval_policy: default_approval_policy(),
            secret_storage_mode: default_secret_storage_mode(),
            show_action_overlay: true,
            orb_click_action: default_orb_click_action(),
            mic_trigger_mode: "continuous".into(),
            orb_theme_id: "mist-wisp".into(),
            orb_size_px: 76,
            companion_behavior: CompanionBehaviorConfig::default(),
            cost_policy: TokenBudgetPolicy {
                preset: "balanced".into(),
                max_steps_per_task: 15,
                max_tokens_per_task: 120_000,
                max_image_dimension_px: 1280,
                keep_raw_visual_history_steps: 1,
                enable_prompt_caching: true,
                enable_local_tier0_rules: true,
                max_loop_stagnation_steps: 3,
            },
            model_routing: ModelRoutingConfig {
                simple_mode: true,
                default_profile: ModelProfile {
                    provider_id: "deepseek".into(),
                    model: "deepseek-flash".into(),
                    base_url: Some("https://api.deepseek.com/v1".into()),
                    protocol: None,
                    thinking_level: Some("off".into()),
                    secret_key: None,
                },
                saved_profiles: vec![SavedModelProfile {
                    id: "profile-default".into(),
                    name: "DeepSeek · deepseek-flash".into(),
                    provider_id: "deepseek".into(),
                    model: "deepseek-flash".into(),
                    base_url: Some("https://api.deepseek.com/v1".into()),
                    protocol: None,
                    thinking_level: Some("off".into()),
                    secret_key: None,
                    updated_at: None,
                }],
                active_profile_id: Some("profile-default".into()),
                fast_brain_profile: None,
                action_brain_profile: None,
                vision_eye_profile: None,
                decision_plane_mode: "auto_fallback".into(),
                decision_model: "gemini-decision-2".into(),
            },
            voice_engine: VoiceEngineConfig::default(),
            mcp_servers: Vec::new(),
            privacy_blacklist_apps: vec![
                "1Password".into(),
                "Bitwarden".into(),
                "Keychain Access".into(),
                "KeePassXC".into(),
            ],
            screen_vision_paused: false,
        }
    }
}

pub fn config_file_path() -> Result<PathBuf, String> {
    let base = dirs::config_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Unable to locate user config directory".to_string())?;
    let target = base.join("heymoss").join("config.json");
    if !target.exists() {
        let legacy = base.join("mingor").join("config.json");
        if legacy.exists() {
            if let Some(parent) = target.parent() {
                let _ = fs::create_dir_all(parent);
            }
            let _ = fs::copy(&legacy, &target);
        }
    }
    Ok(target)
}

fn upgrade_legacy_token_budget(cfg: &mut HeyMossConfig) {
    match (
        cfg.cost_policy.preset.as_str(),
        cfg.cost_policy.max_tokens_per_task,
    ) {
        ("eco", 25_000) => cfg.cost_policy.max_tokens_per_task = 40_000,
        ("balanced", 50_000) => cfg.cost_policy.max_tokens_per_task = 120_000,
        ("performance", 120_000) => cfg.cost_policy.max_tokens_per_task = 250_000,
        _ => {}
    }
}

pub fn load_config_from_path(path: &PathBuf) -> HeyMossConfig {
    let Ok(raw) = fs::read_to_string(path) else {
        return HeyMossConfig::default();
    };
    let mut cfg = serde_json::from_str::<HeyMossConfig>(&raw).unwrap_or_default();
    upgrade_legacy_token_budget(&mut cfg);
    cfg
}

pub fn save_config_to_path(path: &PathBuf, cfg: &HeyMossConfig) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::{load_config_from_path, save_config_to_path, HeyMossConfig};

    #[test]
    fn config_round_trip_never_contains_secret_fields() {
        let dir = std::env::temp_dir().join("heymoss_config_unit_test");
        let path = dir.join("config.json");
        let default_cfg = HeyMossConfig::default();
        assert_eq!(default_cfg.orb_theme_id, "mist-wisp");
        assert_eq!(default_cfg.language, "en-US");
        assert_eq!(default_cfg.output_mode, "silent_hud");
        assert_eq!(default_cfg.reply_verbosity, "concise");
        assert!(default_cfg.companion_behavior.eye_tracking);
        assert!(default_cfg.companion_behavior.audio_resonance);
        assert_eq!(default_cfg.companion_behavior.idle_sleep_minutes, 5);

        let cfg = HeyMossConfig {
            orb_theme_id: "obsidian-sprite".into(),
            execution_mode: "virtual_stage".into(),
            ..default_cfg
        };

        save_config_to_path(&path, &cfg).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("apiKey"));
        assert!(!raw.contains("apiSecret"));
        assert!(!raw.contains("password"));
        assert!(!raw.contains("sk-"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&raw)
                .unwrap()
                .get("secretStorageMode")
                .and_then(|v| v.as_str()),
            Some("local_encrypted")
        );

        let loaded = load_config_from_path(&path);
        assert_eq!(loaded.orb_theme_id, "obsidian-sprite");
        assert_eq!(loaded.execution_mode, "virtual_stage");
        assert_eq!(loaded.secret_storage_mode, "local_encrypted");
        assert!(loaded.companion_behavior.eye_tracking);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn legacy_token_budget_upgrades_preserving_custom_caps() {
        let dir = std::env::temp_dir().join("heymoss_budget_upgrade_test");
        let path = dir.join("config.json");

        // Legacy balanced 50k auto-upgrades to 120k
        let mut legacy = HeyMossConfig::default();
        legacy.cost_policy.preset = "balanced".into();
        legacy.cost_policy.max_tokens_per_task = 50_000;
        save_config_to_path(&path, &legacy).unwrap();
        let upgraded = load_config_from_path(&path);
        assert_eq!(upgraded.cost_policy.max_tokens_per_task, 120_000);

        // User-customized cap stays untouched
        let mut custom = HeyMossConfig::default();
        custom.cost_policy.preset = "balanced".into();
        custom.cost_policy.max_tokens_per_task = 77_777;
        save_config_to_path(&path, &custom).unwrap();
        let preserved = load_config_from_path(&path);
        assert_eq!(preserved.cost_policy.max_tokens_per_task, 77_777);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn saved_model_profiles_round_trip_and_accept_legacy_json() {
        let dir = std::env::temp_dir().join("heymoss_saved_profiles_test");
        let path = dir.join("config.json");

        let mut cfg = HeyMossConfig::default();
        cfg.model_routing
            .saved_profiles
            .push(super::SavedModelProfile {
                id: "prof_custom_1".into(),
                name: "Company Relay Claude".into(),
                provider_id: "custom_openai".into(),
                model: "claude-sonnet-4".into(),
                base_url: Some("https://relay.example.com/v1".into()),
                protocol: Some("anthropic".into()),
                thinking_level: Some("low".into()),
                secret_key: Some("profile:prof_custom_1".into()),
                updated_at: Some(1_735_000_000_000),
            });
        cfg.model_routing.active_profile_id = Some("prof_custom_1".into());
        cfg.model_routing.default_profile.secret_key = Some("profile:prof_custom_1".into());

        save_config_to_path(&path, &cfg).unwrap();
        let loaded = load_config_from_path(&path);
        assert_eq!(loaded.model_routing.saved_profiles.len(), 2);
        assert_eq!(
            loaded.model_routing.active_profile_id.as_deref(),
            Some("prof_custom_1")
        );
        assert_eq!(
            loaded.model_routing.default_profile.secret_key.as_deref(),
            Some("profile:prof_custom_1")
        );
        assert_eq!(
            loaded.model_routing.saved_profiles[1].name,
            "Company Relay Claude"
        );

        // Legacy config JSON missing savedProfiles / activeProfileId / secretKey must still deserialize
        let mut raw_val: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        if let Some(routing) = raw_val
            .get_mut("modelRouting")
            .and_then(|v| v.as_object_mut())
        {
            routing.remove("savedProfiles");
            routing.remove("activeProfileId");
            if let Some(def) = routing
                .get_mut("defaultProfile")
                .and_then(|v| v.as_object_mut())
            {
                def.remove("secretKey");
            }
        }
        std::fs::write(&path, serde_json::to_string_pretty(&raw_val).unwrap()).unwrap();
        let legacy_loaded = load_config_from_path(&path);
        assert!(legacy_loaded.model_routing.saved_profiles.is_empty());
        assert!(legacy_loaded.model_routing.active_profile_id.is_none());
        assert!(legacy_loaded
            .model_routing
            .default_profile
            .secret_key
            .is_none());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
