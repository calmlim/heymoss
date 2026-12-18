import type { HeyMossConfig, OrbState, SystemNoticeKind } from "@heymoss/shared";
import { isTauriRuntime } from "../../bridge";

export const STATE_LABELS: Record<OrbState, string> = {
  idle: "IDLE",
  listening: "LISTENING",
  thinking: "THINKING",
  acting: "ACTING",
  waiting_approval: "APPROVAL",
  privacy_locked: "PRIVACY LOCKED",
};

export const QUICK_SKIN_IDS = [
  "mist-wisp",
  "obsidian-sprite",
  "celadon-spirit",
  "minimal-halo",
] as const;

export function splitThinkingAndAnswer(raw: string): {
  thinking: string;
  answer: string;
  inThink: boolean;
} {
  let thinking = "";
  let answer = "";
  let inThink = false;
  let cursor = 0;

  while (cursor < raw.length) {
    const slice = raw.slice(cursor);
    if (!inThink) {
      const openMatch = slice.match(/<think(?:ing)?>/i);
      if (!openMatch || openMatch.index === undefined) {
        answer += slice;
        break;
      }
      answer += slice.slice(0, openMatch.index);
      cursor += openMatch.index + openMatch[0].length;
      inThink = true;
    } else {
      const closeMatch = slice.match(/<\/think(?:ing)?>/i);
      if (!closeMatch || closeMatch.index === undefined) {
        thinking += slice;
        break;
      }
      thinking += slice.slice(0, closeMatch.index);
      cursor += closeMatch.index + closeMatch[0].length;
      inThink = false;
    }
  }

  return {
    thinking: thinking.trim(),
    answer: answer.replace(/^\s+/, ""),
    inThink,
  };
}

export function shouldAutoSpeakReply(
  cfg: HeyMossConfig,
  lastChannel: "voice" | "text",
): boolean {
  if (cfg.outputMode === "silent_hud") return false;
  if (cfg.outputMode === "voice_first") return true;
  return cfg.outputMode === "smart_follow" && lastChannel === "voice";
}

export interface CompactSystemNotice {
  id: string;
  kind: SystemNoticeKind;
  tone: "amber" | "rose" | "teal" | "neutral";
  message: string;
  transient: boolean;
  cta?: {
    label: string;
    action: "settings_security" | "settings_models" | "retry_voice";
  };
}

export function resolveOrbPreviewDemo(): string | null {
  if (!import.meta.env.DEV || isTauriRuntime() || typeof window === "undefined") {
    return null;
  }
  return new URLSearchParams(window.location.search).get("demo");
}

