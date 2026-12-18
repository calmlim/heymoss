import { z } from "zod";

export const SttModeSchema = z.enum(["system_browser", "openai_compatible"]);
export type SttMode = z.infer<typeof SttModeSchema>;

export const TtsModeSchema = z.enum(["system_speech", "openai_compatible"]);
export type TtsMode = z.infer<typeof TtsModeSchema>;

export const StartupListeningModeSchema = z.enum(["standby", "auto_listen"]);
export type StartupListeningMode = z.infer<typeof StartupListeningModeSchema>;

export const DEFAULT_WAKE_WORDS: readonly string[] = [
  "HeyMoss",
  "小墨",
  "黑墨",
  "墨斯",
  "moss",
];

export const VoiceEngineConfigSchema = z.object({
  sttMode: SttModeSchema,
  sttBaseUrl: z.string().url().optional(),
  sttModel: z.string().min(1),
  sttLanguage: z.string().min(2),
  ttsMode: TtsModeSchema,
  ttsBaseUrl: z.string().url().optional(),
  ttsModel: z.string().min(1),
  ttsVoice: z.string().min(1),
  ttsSpeed: z.number().min(0.5).max(2.0),
  vadSilenceMs: z.number().int().min(300).max(4000),
  vadEnergyThreshold: z.number().min(0.005).max(0.5),
  enableBargeIn: z.boolean(),
  startupMode: StartupListeningModeSchema.default("standby"),
  requireWakeWord: z.boolean().default(false),
  wakeWords: z
    .array(z.string().min(1))
    .default(() => [...DEFAULT_WAKE_WORDS]),
});
export type VoiceEngineConfig = z.infer<typeof VoiceEngineConfigSchema>;

export function createDefaultVoiceEngineConfig(): VoiceEngineConfig {
  return {
    sttMode: "system_browser",
    sttBaseUrl: "https://api.openai.com/v1",
    sttModel: "whisper-1",
    sttLanguage: "zh-CN",
    ttsMode: "system_speech",
    ttsBaseUrl: "https://api.openai.com/v1",
    ttsModel: "tts-1",
    ttsVoice: "alloy",
    ttsSpeed: 1.05,
    vadSilenceMs: 900,
    vadEnergyThreshold: 0.035,
    enableBargeIn: true,
    startupMode: "standby",
    requireWakeWord: false,
    wakeWords: [...DEFAULT_WAKE_WORDS],
  };
}

/**
 * Strips Markdown formatting artifacts, code blocks, table rules, and raw URLs
 * so spoken TTS output sounds natural instead of reciting punctuation or web links.
 */
export function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, " 代码已显示在屏幕上。")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/https?:\/\/[^\s)）\]】>]+/gi, "")
    .replace(/^\s*\|?[\s:-]+\|[\s|:-]*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[✓✔✕✖⚡🎤💭↪⏹]/g, "")
    .replace(/[*_~#>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

const STRONG_BREAK = /[。！？!?\n]/;
const SOFT_BREAK = /[，,；;：:]/;

/**
 * Streaming sentence-level chunker for sub-300ms TTS first-audio latency.
 * Emits the first short clause aggressively so voice starts immediately while LLM streams.
 */
export class SentenceChunker {
  private buffer = "";
  private emittedFirst = false;

  push(delta: string): string[] {
    this.buffer += delta;
    const ready: string[] = [];

    while (this.buffer.length > 0) {
      const strongIdx = this.buffer.search(STRONG_BREAK);
      if (strongIdx !== -1) {
        const piece = stripMarkdownForSpeech(this.buffer.slice(0, strongIdx + 1));
        this.buffer = this.buffer.slice(strongIdx + 1);
        if (piece.length > 0) {
          this.emittedFirst = true;
          ready.push(piece);
        }
        continue;
      }

      // First-clause fast start: split on soft punctuation at index >= 6 once buffer reaches threshold
      const minSoftLen = this.emittedFirst ? 36 : 12;
      if (this.buffer.length >= minSoftLen) {
        const restIdx = this.buffer.slice(6).search(SOFT_BREAK);
        if (restIdx !== -1) {
          const softIdx = restIdx + 6;
          const piece = stripMarkdownForSpeech(this.buffer.slice(0, softIdx + 1));
          this.buffer = this.buffer.slice(softIdx + 1);
          if (piece.length > 0) {
            this.emittedFirst = true;
            ready.push(piece);
          }
          continue;
        }
      }
      break;
    }

    return ready;
  }

  flush(): string | null {
    const piece = stripMarkdownForSpeech(this.buffer);
    this.buffer = "";
    this.emittedFirst = false;
    return piece.length > 0 ? piece : null;
  }

  reset(): void {
    this.buffer = "";
    this.emittedFirst = false;
  }
}

export const SteerDispositionSchema = z.enum(["steer", "abort", "queue_after"]);
export type SteerDisposition = z.infer<typeof SteerDispositionSchema>;

export const SteerAgentResponseSchema = z.object({
  accepted: z.boolean(),
  appliedMode: z.enum(["steered_loop", "aborted_active", "no_active_run"]),
  activeLoops: z.number().int().nonnegative(),
  queueSize: z.number().int().nonnegative(),
});
export type SteerAgentResponse = z.infer<typeof SteerAgentResponseSchema>;

const ABORT_EXACT_RE =
  /^(?:停|停下|停一下|停止|暂停|算了|取消|别做了|不用了|别管了|打住|中止|终止|别弄了|先别|stop|cancel|abort|halt|never\s*mind|forget\s+it)[。！？!.,，\s]*$/i;

const REDIRECT_HINT_RE =
  /(?:改成|换成|改一下|换一下|改为|换为|不如|而是|但是|不过|顺便|改为|instead|actually|change\s+to|switch\s+to)/i;

/**
 * Classifies an in-flight voice/text interruption into either a clean abort
 * ("stop", "算了", "别做了") or a live course correction ("改成明天下午").
 */
export function classifySteeringIntent(rawText: string): "abort" | "steer" {
  const cleaned = rawText.trim();
  if (!cleaned) return "abort";
  if (REDIRECT_HINT_RE.test(cleaned)) {
    return "steer";
  }
  if (cleaned.length <= 16 && ABORT_EXACT_RE.test(cleaned)) {
    return "abort";
  }
  return "steer";
}

const VOICE_SESSION_END_RE =
  /^(?:先这样|先这样吧|好了|好了谢谢|谢谢好了|结束对话|退出对话|结束语音|退出语音|不用听了|别听了|闭麦|退下|退下吧|休息吧|去休息吧|晚安|拜拜|再见|没事了|没有了|就这些|end\s+(?:session|conversation|voice)|stop\s+listening|goodbye|bye\s*bye|that(?:'s|\s+is)\s+all|never\s*mind\s+bye)[。！？!.,，~\s]*$/i;

/**
 * Recognizes natural voice phrases that gracefully end a continuous Live Voice Session
 * without spending LLM tokens (Tier 0 local intercept).
 */
export function isVoiceSessionEndPhrase(rawText: string): boolean {
  const cleaned = rawText.trim();
  if (!cleaned || cleaned.length > 24) return false;
  return VOICE_SESSION_END_RE.test(cleaned);
}

const STT_HALLUCINATION_EXACT_RE =
  /^(?:[.,。，、！？!?\-~…\s]+|谢谢观看|感谢观看|谢谢收看|感谢收看|请不吝点赞|订阅频道|字幕由.*提供|中文字幕|thank\s+you(?:\s+for\s+watching)?|thanks\s+for\s+watching|please\s+subscribe|subtitles\s+by.*|you|ご視聴ありがとうございました|チャンネル登録.*)[.,。，、！？!?\-~…\s]*$/i;

/**
 * Filters common Whisper / SenseVoice silence hallucinations and punctuation-only
 * artifacts before spending any main LLM conversation tokens.
 */
export function isLikelySttHallucination(rawText: string): boolean {
  const cleaned = rawText.trim();
  if (!cleaned) return true;
  if (STT_HALLUCINATION_EXACT_RE.test(cleaned)) return true;
  // Single non-CJK Latin letter / punctuation noise (e.g. "a", "I", "...")
  if (/^[a-zA-Z0-9.,!?\s-]{1,2}$/.test(cleaned)) return true;
  return false;
}

export interface WakeWordMatchResult {
  matched: boolean;
  wakeWord?: string;
  remainder: string;
}

const GREETING_LEAD_RE = /^(?:(?:你好|嗨|喂|哈喽|请问|麻烦|hey|hi|hello|ok|okay)[\s,，。、!！]*)/i;
const LEADING_SEP_RE = /^[\s,，。、:：;；!！?？~\-]+/;

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Checks whether an utterance begins with one of the configured wake words
 * (allowing optional short greetings and flexible spacing like "Hey Moss" for "HeyMoss"),
 * and strips the wake phrase so one-shot commands ("小墨，查一下天气") execute immediately.
 */
export function matchWakeWordCommand(
  rawText: string,
  wakeWords: readonly string[],
): WakeWordMatchResult {
  const trimmed = rawText.trim();
  if (!trimmed) return { matched: false, remainder: "" };

  const candidates = (wakeWords.length > 0 ? wakeWords : DEFAULT_WAKE_WORDS)
    .map((w) => w.trim())
    .filter((w) => w.length > 0)
    .sort((a, b) => b.length - a.length);

  // Strip an optional brief greeting prefix before checking wake words at utterance start
  const withoutGreeting = trimmed.replace(GREETING_LEAD_RE, "");

  for (const rawWord of candidates) {
    // Allow optional whitespace/punctuation between camelCase/word boundaries (e.g., "HeyMoss" -> "Hey\s*Moss")
    const splitParts = rawWord
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .split(/[\s\-_]+/)
      .filter(Boolean)
      .map(escapeRegExpLiteral);
    if (splitParts.length === 0) continue;
    const flexiblePattern = splitParts.join("[\\s,，\\-]*");
    const prefixRe = new RegExp(`^${flexiblePattern}(?=$|[\\s,，。、:：;；!！?？~\\-\\u4e00-\\u9fff])`, "i");

    for (const candidateText of [trimmed, withoutGreeting]) {
      const m = candidateText.match(prefixRe);
      if (m) {
        const remainder = candidateText
          .slice(m[0].length)
          .replace(LEADING_SEP_RE, "")
          .trim();
        return {
          matched: true,
          wakeWord: rawWord,
          remainder,
        };
      }
    }
  }

  return { matched: false, remainder: trimmed };
}

const NEGATIVE_VOICE_GUARD_RE =
  /(?:(?:不要|别|不用|不必|关掉|关闭|停止|取消|无需)(?:用|再|去|给|把)?\s*(?:语音|朗读|播报|念|读|说话|出声)|(?:don'?t|do\s+not|stop|disable|mute|no)\s+(?:speak|read|voice|audio))/i;

const ONE_SHOT_VOICE_RE =
  /(?:用语音(?:告诉我|回答|回复|说|读|念|讲)|语音(?:告诉我|播报一下|读一下|念一下)|读给我听|念给我听|读出来|念出来|朗读(?:一下|出来|给我听)?|播报(?:一下|出来)?|read\s+(?:it\s+|this\s+)?(?:out\s+)?aloud|speak\s+(?:the\s+)?(?:reply|answer|summary|result)|tell\s+me\s+out\s+loud|say\s+it\s+out\s+loud)/i;

/**
 * Detects whether a user turn explicitly requests spoken playback for this single turn
 * (e.g. "帮我总结一下并读给我听", "用语音告诉我今天天气") even while global TTS is muted.
 */
export function wantsOneShotVoiceReply(rawText: string): boolean {
  const cleaned = rawText.trim();
  if (!cleaned) return false;
  if (NEGATIVE_VOICE_GUARD_RE.test(cleaned)) return false;
  return ONE_SHOT_VOICE_RE.test(cleaned);
}

const INFO_OR_SUMMARY_INTENT_RE =
  /(?:总结|汇总|概括|摘要|分析|解释|说明|是什么|是谁|为什么|怎么|如何|多少|哪些|哪里|哪个|几点|翻译|写一[篇段封个条]|帮我看|看一下|看看|告诉我|读一下|念一下|读出来|念出来|朗读|阅读|对比|比较|列出|有哪些|查(?:一下|查)?(?:今天|明天|现在)?(?:天气|气温|价格|评分|汇率|结果)|summarize|summary|explain|analyze|what\s+is|who\s+is|why\s+|how\s+|tell\s+me|read\s+aloud|list\s+the|[?？]\s*$)/i;

const PURE_ACTION_VERB_RE =
  /(?:打开|启动|切到|切换|关闭|退出|播放|暂停|下一首|上一首|切歌|调[高低大小]|静音|新建|创建|输入|打字|点击|点一下|按下|快捷键|复制|粘贴|滚动|发[送个给]|删除|保存|搜索|查一下|访问|open|launch|switch\s+to|focus|play|pause|next\s+track|previous\s+track|click|type|press|scroll|create|new\s+note|search\s+for)/i;

/**
 * Distinguishes pure computer-action imperatives ("打开网易云播放音乐", "在百度搜索今日新闻")
 * from queries/summaries that expect a written answer ("总结一下刚才的新闻", "你是谁").
 */
export function isActionOnlyUserIntent(rawText: string): boolean {
  const cleaned = rawText.trim();
  if (!cleaned) return false;
  if (INFO_OR_SUMMARY_INTENT_RE.test(cleaned)) return false;
  return PURE_ACTION_VERB_RE.test(cleaned);
}

export type SystemNoticeKind =
  | "no_speech"
  | "permission_denied"
  | "missing_api_key"
  | "service_unavailable"
  | "error"
  | "info";

/**
 * Accurately classifies a system/voice notice so transient "no speech" alerts
 * NEVER mis-trigger a "Permissions & Security" settings CTA.
 */
export function classifySystemNoticeKind(message: string): SystemNoticeKind {
  const text = message.trim();
  const lower = text.toLowerCase();
  if (!text) return "info";

  if (
    lower.includes("未识别到有效语音") ||
    lower.includes("没有检测到说话") ||
    lower.includes("未检测到有效语音") ||
    lower.includes("no speech") ||
    lower.includes("empty audio")
  ) {
    return "no_speech";
  }

  if (
    lower.includes("api key") ||
    lower.includes("apikey") ||
    lower.includes("unauthorized") ||
    lower.includes("401") ||
    lower.includes("密钥") ||
    lower.includes("模型")
  ) {
    return "missing_api_key";
  }

  if (
    lower.includes("未获得") ||
    lower.includes("权限") ||
    lower.includes("permission") ||
    lower.includes("denied") ||
    lower.includes("not authorized") ||
    lower.includes("tcc") ||
    lower.includes("info.plist")
  ) {
    return "permission_denied";
  }

  if (
    lower.includes("不可用") ||
    lower.includes("unavailable") ||
    lower.includes("timed out") ||
    lower.includes("超时")
  ) {
    return "service_unavailable";
  }

  return "error";
}
