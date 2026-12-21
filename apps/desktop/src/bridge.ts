import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import {
  createDefaultConfig,
  createEmptyTokenUsageSummary,
  type ActionOverlayEvent,
  type AuditEntry,
  type ChatHistoryEntry,
  type ChatStreamEvent,
  type HeyMossConfig,
  type HeyMossSkill,
  type McpHealthCheckResult,
  type McpServerConfig,
  type ModelProfile,
  type OrbState,
  type PipFrameEvent,
  type PipUserInput,
  type PrunedDomSnapshot,
  type SteerAgentResponse,
  type TokenUsageSummary,
  type UserMemoryCategory,
  type UserMemoryItem,
  type UserTurnInput,
} from "@heymoss/shared";

export interface ConnectionTestResponse {
  ok: boolean;
  latencyMs: number;
  providerId: string;
  model: string;
  message: string;
}

export interface ModelListResponse {
  ok: boolean;
  latencyMs: number;
  models: string[];
  message: string;
}

export interface VoiceTranscribeResponse {
  text: string;
  latencyMs: number;
  engine?: string;
}

export interface VoiceSynthesizeResponse {
  audioBase64: string;
  mimeType: string;
  latencyMs: number;
}

export interface VoiceHotkeyPayload {
  phase: "pressed" | "released";
}

export interface AudioSpectrumPayload {
  amplitude: number;
  bands: [number, number, number];
  speechDetected: boolean;
}

export interface VoiceInterimPayload {
  text: string;
  isFinal: boolean;
}

export interface NativeRecordingResult {
  wavBase64: string;
  mimeType: string;
  durationMs: number;
  voicedMs?: number;
  sampleCount: number;
  liveTranscript?: string;
}

export interface SystemPermissionCheck {
  id:
    | "microphone"
    | "speech_recognition"
    | "screen_recording"
    | "accessibility"
    | string;
  granted: boolean;
  requiresOsGrant: boolean;
  canOpenSettings: boolean;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let browserFallbackConfig: HeyMossConfig = createDefaultConfig();
const browserFallbackSecrets = new Set<string>(["ollama"]);
let browserFallbackHistory: ChatHistoryEntry[] = [];
let browserFallbackMemories: UserMemoryItem[] = [];
let browserFallbackUsage: TokenUsageSummary = createEmptyTokenUsageSummary();

export async function loadAppConfig(): Promise<HeyMossConfig> {
  if (!isTauriRuntime()) return browserFallbackConfig;
  return invoke<HeyMossConfig>("load_config");
}

export async function saveAppConfig(cfg: HeyMossConfig): Promise<HeyMossConfig> {
  browserFallbackConfig = cfg;
  if (!isTauriRuntime()) return cfg;
  return invoke<HeyMossConfig>("save_config", { newConfig: cfg });
}

export type OrbOverlayKind = "none" | "capsule" | "hud" | "menu";

export async function syncOrbWindowLayout(
  expanded: boolean,
  orbSizePx?: number,
  hasQuickDock?: boolean,
  preferredCapsulePlacement?: "auto" | "top" | "bottom",
  overlayKind?: OrbOverlayKind,
): Promise<"above" | "below"> {
  if (!isTauriRuntime()) {
    return preferredCapsulePlacement === "bottom" ? "below" : "above";
  }
  const res = await invoke<string>("sync_orb_window_layout", {
    expanded,
    orbSizePx,
    hasQuickDock,
    preferredCapsulePlacement,
    overlayKind,
  });
  return res === "below" ? "below" : "above";
}

export async function listenOrbMoved(
  cb: (pos: { x: number; y: number }) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<{ x: number; y: number }>("heymoss://orb-moved", (e) =>
    cb(e.payload),
  );
}

export async function openDesktopWindow(
  label: "orb" | "command-bar" | "pip-stage" | "settings" | "ambient-stage",
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_window", { label });
}

export async function hideDesktopWindow(
  label: "orb" | "command-bar" | "pip-stage" | "settings" | "ambient-stage",
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_window", { label });
}

export interface AmbientStagePlacement {
  position:
    | "top"
    | "center"
    | "bottom"
    | "top_left"
    | "top_right"
    | "bottom_left"
    | "bottom_right"
    | "full_canvas"
    | "custom";
  nx?: number;
  ny?: number;
  widthPx?: number;
  heightPx?: number;
  focus?: boolean;
  clickThrough?: boolean;
  alwaysOnTop?: boolean;
}

export async function showAmbientStage(
  placement: AmbientStagePlacement,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("show_ambient_stage", { placement });
}

export async function resizeAmbientStage(
  placement: AmbientStagePlacement,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("resize_ambient_stage", { placement });
}

export async function hideAmbientStage(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("hide_ambient_stage");
}

export async function toggleCommandBar(): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke<boolean>("toggle_command_bar");
}

export async function resizeCommandBar(heightPx: number): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("resize_command_bar", { heightPx });
}

export async function triggerEmergencyStop(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("trigger_emergency_stop");
}

export async function quitDesktopApp(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("quit_app");
}

export async function getSystemPermissions(): Promise<SystemPermissionCheck[]> {
  if (!isTauriRuntime()) {
    return [
      {
        id: "microphone",
        granted: true,
        requiresOsGrant: true,
        canOpenSettings: true,
      },
      {
        id: "screen_recording",
        granted: false,
        requiresOsGrant: true,
        canOpenSettings: true,
      },
      {
        id: "accessibility",
        granted: false,
        requiresOsGrant: true,
        canOpenSettings: true,
      },
    ];
  }
  return invoke<SystemPermissionCheck[]>("get_system_permissions");
}

export async function openPermissionSettings(
  permissionId: string,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_permission_settings", { permissionId });
}

export async function saveProviderSecret(
  providerId: string,
  secret: string,
): Promise<void> {
  if (!isTauriRuntime()) {
    if (providerId.trim() && secret.trim()) {
      browserFallbackSecrets.add(providerId.trim());
    }
    return;
  }
  await invoke("save_provider_secret", { providerId, secret });
}

export async function deleteProviderSecret(providerId: string): Promise<void> {
  if (!isTauriRuntime()) {
    browserFallbackSecrets.delete(providerId.trim());
    return;
  }
  await invoke("delete_provider_secret", { providerId });
}

export async function cloneProviderSecret(
  fromKey: string,
  toKey: string,
): Promise<boolean> {
  if (!isTauriRuntime()) {
    if (browserFallbackSecrets.has(fromKey.trim()) && toKey.trim()) {
      browserFallbackSecrets.add(toKey.trim());
      return true;
    }
    return false;
  }
  return invoke<boolean>("clone_provider_secret", { fromKey, toKey });
}

export async function listConfiguredProviders(): Promise<string[]> {
  if (!isTauriRuntime()) return Array.from(browserFallbackSecrets);
  return invoke<string[]>("list_configured_providers");
}

export async function fetchProviderModels(
  profile: ModelProfile,
  apiKeyOverride?: string,
): Promise<ModelListResponse> {
  if (!isTauriRuntime()) {
    return {
      ok: true,
      latencyMs: 36,
      models: ["deepseek-flash", "deepseek-v4-pro", "gpt-4o-mini", "claude-sonnet-4"],
      message: "Found 4 models (browser preview)",
    };
  }
  const trimmedKey = apiKeyOverride?.trim();
  return invoke<ModelListResponse>("fetch_provider_models", {
    profile,
    ...(trimmedKey ? { apiKeyOverride: trimmedKey } : {}),
  });
}

export async function testProviderConnection(
  profile: ModelProfile,
  apiKeyOverride?: string,
): Promise<ConnectionTestResponse> {
  if (!isTauriRuntime()) {
    return {
      ok: true,
      latencyMs: 42,
      providerId: profile.providerId,
      model: profile.model,
      message: "Browser preview mock OK",
    };
  }
  const trimmedKey = apiKeyOverride?.trim();
  return invoke<ConnectionTestResponse>("test_provider_connection", {
    profile,
    ...(trimmedKey ? { apiKeyOverride: trimmedKey } : {}),
  });
}

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export async function startNativeMic(gated = true): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("start_native_mic", { gated });
}

export async function stopNativeMic(): Promise<NativeRecordingResult> {
  if (!isTauriRuntime()) {
    return {
      wavBase64: "",
      mimeType: "audio/wav",
      durationMs: 0,
      voicedMs: 0,
      sampleCount: 0,
    };
  }
  return invoke<NativeRecordingResult>("stop_native_mic");
}

export async function cancelNativeMic(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("cancel_native_mic");
}

export async function listenAudioSpectrum(
  cb: (payload: AudioSpectrumPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<AudioSpectrumPayload>("heymoss://audio-spectrum", (e) =>
    cb(e.payload),
  );
}

export async function listenVoiceInterim(
  cb: (payload: VoiceInterimPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<VoiceInterimPayload>("heymoss://voice-interim", (e) =>
    cb(e.payload),
  );
}

export async function transcribeVoice(
  audioBase64: string,
  mimeType: string,
): Promise<VoiceTranscribeResponse> {
  if (!isTauriRuntime()) {
    return { text: "浏览器预览语音转写占位文本", latencyMs: 12 };
  }
  return invoke<VoiceTranscribeResponse>("transcribe_voice", {
    audioBase64,
    mimeType,
  });
}

export async function synthesizeVoice(
  text: string,
): Promise<VoiceSynthesizeResponse> {
  if (!isTauriRuntime()) {
    return { audioBase64: "", mimeType: "audio/mpeg", latencyMs: 10 };
  }
  return invoke<VoiceSynthesizeResponse>("synthesize_voice", { text });
}

export async function listenVoiceHotkey(
  cb: (payload: VoiceHotkeyPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<VoiceHotkeyPayload>("heymoss://voice-hotkey", (e) =>
    cb(e.payload),
  );
}

export async function launchLocalApp(appName: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("launch_local_app", { appName });
}

export async function resolveToolApproval(
  actionId: string,
  approved: boolean,
): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("resolve_tool_approval", { actionId, approved });
}

export async function getAuditTimeline(): Promise<AuditEntry[]> {
  if (!isTauriRuntime()) return [];
  const res = await invoke<{ entries?: AuditEntry[] }>("get_audit_timeline");
  return res.entries ?? [];
}

export async function clearAuditTimeline(): Promise<boolean> {
  if (!isTauriRuntime()) return true;
  return invoke<boolean>("clear_audit_timeline");
}

export async function pipStart(
  initialUrl?: string,
): Promise<{ ok?: boolean; state?: string; error?: string }> {
  if (!isTauriRuntime()) {
    return { ok: true, state: "agent_running" };
  }
  return invoke("pip_start", { initialUrl });
}

export async function pipNavigate(url: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pip_navigate", { url });
}

export async function pipSetTakeover(enabled: boolean): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pip_set_takeover", { enabled });
}

export async function pipSendInput(input: PipUserInput): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pip_send_input", { input });
}

export async function pipCaptureSnapshot(): Promise<PrunedDomSnapshot | null> {
  if (!isTauriRuntime()) return null;
  return invoke<PrunedDomSnapshot>("pip_snapshot");
}

export async function pipStop(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("pip_stop");
}

export async function listenPipFrame(
  cb: (evt: PipFrameEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<PipFrameEvent>("heymoss://pip-frame", (e) => cb(e.payload));
}

export async function listSkills(): Promise<HeyMossSkill[]> {
  if (!isTauriRuntime()) return [];
  const res = await invoke<{ skills?: HeyMossSkill[] }>("list_skills");
  return res.skills ?? [];
}

export async function saveSkill(skill: HeyMossSkill): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("save_skill", { skill });
}

export async function deleteSkill(id: string): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("delete_skill", { id });
}

export async function replaySkill(
  id: string,
): Promise<{ ok?: boolean; stepsExecuted?: number; tokensSpent?: number }> {
  if (!isTauriRuntime()) return { ok: true, stepsExecuted: 1, tokensSpent: 0 };
  return invoke("replay_skill", { id });
}

export async function checkMcpServerHealth(
  server: McpServerConfig,
): Promise<McpHealthCheckResult> {
  if (!isTauriRuntime()) {
    return {
      ok: true,
      serverId: server.id,
      latencyMs: 42,
      toolCount: 3,
      tools: [`mcp.${server.id}.sample`],
    };
  }
  return invoke<McpHealthCheckResult>("check_mcp_server_health", { server });
}

export interface AppUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  notesSummary: string;
  publishedAt?: string | null;
}

export async function checkForAppUpdate(): Promise<AppUpdateInfo> {
  if (!isTauriRuntime()) {
    return {
      currentVersion: "0.1.0",
      latestVersion: "0.1.0",
      updateAvailable: false,
      releaseUrl: "https://github.com/calmlim/heymoss/releases",
      notesSummary: "",
    };
  }
  return invoke<AppUpdateInfo>("check_for_app_update");
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_external_url", { url });
}

export interface RuntimeBootstrapInfo {
  appName: string;
  appVersion?: string;
  org: string;
  platformName: string;
  permissions: {
    microphone: boolean;
    screenRecording: boolean;
    accessibility: boolean;
  };
  killSwitchLocked: boolean;
  sidecarTokenReady: boolean;
}

export async function getRuntimeBootstrap(): Promise<RuntimeBootstrapInfo> {
  if (!isTauriRuntime()) {
    return {
      appName: "HeyMoss",
      appVersion: "0.1.0",
      org: "HeyMoss",
      platformName: "browser-preview",
      permissions: {
        microphone: true,
        screenRecording: false,
        accessibility: false,
      },
      killSwitchLocked: false,
      sidecarTokenReady: true,
    };
  }
  return invoke<RuntimeBootstrapInfo>("get_runtime_bootstrap");
}

export async function steerAutonomousAgent(
  disposition: "steer" | "abort",
  turn: UserTurnInput,
): Promise<SteerAgentResponse> {
  if (!isTauriRuntime()) {
    return {
      accepted: false,
      appliedMode: "no_active_run",
      activeLoops: 0,
      queueSize: 0,
    };
  }
  return invoke<SteerAgentResponse>("steer_autonomous_agent", {
    disposition,
    turn,
  });
}

export async function submitUserTurn(
  turn: UserTurnInput,
  history: ChatHistoryItem[],
  skipFastShortcuts?: boolean,
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("submit_user_turn", {
    turn,
    history,
    skipFastShortcuts: skipFastShortcuts ?? false,
  });
}

export async function listenConfigUpdated(
  cb: (cfg: HeyMossConfig) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<HeyMossConfig>("heymoss://config-updated", (e) => cb(e.payload));
}

export async function listenOrbState(
  cb: (state: OrbState) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<OrbState>("heymoss://orb-state", (e) => cb(e.payload));
}

export async function listenChatStream(
  cb: (evt: ChatStreamEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ChatStreamEvent>("heymoss://chat-stream", (e) => cb(e.payload));
}

export async function listenHudNotice(
  cb: (message: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("heymoss://hud-notice", (e) => cb(e.payload));
}

export async function listenTurnChannel(
  cb: (channel: "voice" | "text") => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("heymoss://turn-channel", (e) =>
    cb(e.payload === "voice" ? "voice" : "text"),
  );
}

export async function listenCancelVoice(
  cb: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("heymoss://cancel-voice", () => cb());
}

export async function listenStartVoice(
  cb: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("heymoss://start-voice", () => cb());
}

export interface ActiveTargetAppInfo {
  appName: string;
  windowTitle: string;
  privacyLocked: boolean;
}

export async function getActiveTargetApp(): Promise<ActiveTargetAppInfo> {
  if (!isTauriRuntime()) {
    return { appName: "Notes", windowTitle: "Draft", privacyLocked: false };
  }
  return invoke<ActiveTargetAppInfo>("get_active_target_app");
}

export async function listenTargetApp(
  cb: (info: ActiveTargetAppInfo) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ActiveTargetAppInfo>("heymoss://target-app", (e) =>
    cb(e.payload),
  );
}

export async function openSettingsTab(
  tab: "models" | "appearance" | "voice" | "automation" | "memory" | "security",
): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("open_settings_tab", { tab });
}

export async function getChatHistory(): Promise<ChatHistoryEntry[]> {
  if (!isTauriRuntime()) return [...browserFallbackHistory];
  return invoke<ChatHistoryEntry[]>("get_chat_history");
}

export async function clearChatHistory(): Promise<void> {
  browserFallbackHistory = [];
  if (!isTauriRuntime()) return;
  await invoke("clear_chat_history");
}

export async function deleteChatHistoryItem(id: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    const before = browserFallbackHistory.length;
    browserFallbackHistory = browserFallbackHistory.filter((item) => item.id !== id);
    return browserFallbackHistory.length !== before;
  }
  return invoke<boolean>("delete_chat_history_item", { id });
}

export async function listUserMemories(): Promise<UserMemoryItem[]> {
  if (!isTauriRuntime()) return [...browserFallbackMemories];
  return invoke<UserMemoryItem[]>("list_user_memories");
}

export async function upsertUserMemory(
  category: UserMemoryCategory,
  content: string,
  id?: string,
): Promise<UserMemoryItem> {
  if (!isTauriRuntime()) {
    const item: UserMemoryItem = {
      id: id ?? `mem-preview-${Date.now()}`,
      category,
      content: content.trim().slice(0, 240),
      updatedAt: Date.now(),
    };
    browserFallbackMemories = [
      ...browserFallbackMemories.filter((m) => m.id !== item.id),
      item,
    ];
    return item;
  }
  return invoke<UserMemoryItem>("upsert_user_memory", {
    ...(id ? { id } : {}),
    category,
    content,
  });
}

export async function deleteUserMemory(opts: {
  id?: string;
  query?: string;
}): Promise<number> {
  if (!isTauriRuntime()) {
    const before = browserFallbackMemories.length;
    if (opts.id) {
      browserFallbackMemories = browserFallbackMemories.filter((m) => m.id !== opts.id);
    } else if (opts.query) {
      const q = opts.query.toLowerCase();
      browserFallbackMemories = browserFallbackMemories.filter(
        (m) => !m.content.toLowerCase().includes(q),
      );
    }
    return before - browserFallbackMemories.length;
  }
  return invoke<number>("delete_user_memory", {
    ...(opts.id ? { id: opts.id } : {}),
    ...(opts.query ? { query: opts.query } : {}),
  });
}

export async function listenHistoryUpdated(
  cb: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("heymoss://history-updated", () => cb());
}

export async function listenMemoriesUpdated(
  cb: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("heymoss://memories-updated", () => cb());
}

export async function getTokenUsageSummary(): Promise<TokenUsageSummary> {
  if (!isTauriRuntime()) return browserFallbackUsage;
  return invoke<TokenUsageSummary>("get_token_usage_summary");
}

export async function resetTokenUsage(): Promise<TokenUsageSummary> {
  if (!isTauriRuntime()) {
    browserFallbackUsage = createEmptyTokenUsageSummary();
    return browserFallbackUsage;
  }
  return invoke<TokenUsageSummary>("reset_token_usage");
}

export async function listenUsageUpdated(
  cb: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen("heymoss://usage-updated", () => cb());
}

export async function listenSettingsTab(
  cb: (tab: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<string>("heymoss://settings-tab", (e) => cb(e.payload));
}

export async function triggerVoiceFromUi(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke("trigger_voice_from_ui");
}

export type StageBackdropTone = "light" | "dark" | "mixed";

export async function sampleStageBackdropTone(
  position: string,
  nx?: number,
  ny?: number,
): Promise<StageBackdropTone> {
  if (!isTauriRuntime()) {
    return "light";
  }
  try {
    const tone = await invoke<string>("sample_stage_backdrop_tone", {
      position,
      nx,
      ny,
    });
    if (tone === "light" || tone === "dark" || tone === "mixed") {
      return tone;
    }
  } catch {
    // Gracefully degrade to high-contrast mixed scrim
  }
  return "mixed";
}

export async function listenActionOverlay(
  cb: (evt: ActionOverlayEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) return () => {};
  return listen<ActionOverlayEvent>("heymoss://action-overlay", (e) =>
    cb(e.payload),
  );
}

/**
 * Race-safe wrapper for async Tauri event listeners inside React effects.
 * Guarantees that if React StrictMode (or fast unmount) runs cleanup before
 * the async `listen(...)` promise resolves, the resolved listener is
 * immediately detached instead of leaking a duplicate handler.
 */
export function subscribeAsync(
  register: () => Promise<UnlistenFn>,
): () => void {
  let disposed = false;
  let unlisten: UnlistenFn | null = null;

  void register()
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    if (unlisten) {
      const fn = unlisten;
      unlisten = null;
      fn();
    }
  };
}
