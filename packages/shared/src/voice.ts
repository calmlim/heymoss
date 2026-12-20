import { z } from "zod";

export const SttModeSchema = z.enum(["system_browser", "openai_compatible"]);
export type SttMode = z.infer<typeof SttModeSchema>;

export const TtsModeSchema = z.enum(["system_speech", "openai_compatible"]);
export type TtsMode = z.infer<typeof TtsModeSchema>;

export const StartupListeningModeSchema = z.enum(["standby", "auto_listen"]);
export type StartupListeningMode = z.infer<typeof StartupListeningModeSchema>;

export const DEFAULT_WAKE_WORDS: readonly string[] = ["Hey, moss"];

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
  /** Enable OS-native acoustic echo cancellation (macOS VoiceProcessingIO / Windows voice capture) to filter computer speaker playback. */
  echoCancellation: z.boolean().default(true),
  /** Optional media guard: suppress ambient wake-up while system speakers are actively playing music or video. */
  pauseListenOnSystemAudio: z.boolean().default(false),
  startupMode: StartupListeningModeSchema.default("standby"),
  requireWakeWord: z.boolean().default(true),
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
    sttLanguage: "auto",
    ttsMode: "system_speech",
    ttsBaseUrl: "https://api.openai.com/v1",
    ttsModel: "tts-1",
    ttsVoice: "alloy",
    ttsSpeed: 1.05,
    vadSilenceMs: 900,
    vadEnergyThreshold: 0.035,
    enableBargeIn: true,
    echoCancellation: true,
    pauseListenOnSystemAudio: false,
    startupMode: "standby",
    requireWakeWord: true,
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
const LEADING_SEP_RE = /^[\s,，。、:：;；!！?？~\-\.]+/;

function escapeRegExpLiteral(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );
  for (let i = 0; i <= m; i++) dp[i]![0] = i;
  for (let j = 0; j <= n; j++) dp[0]![j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
      // Damerau transposition (e.g. "Jarvis" <-> "Jarivs") counts as distance 1
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, dp[i - 2]![j - 2]! + 1);
      }
      dp[i]![j] = val;
    }
  }
  return dp[m]![n]!;
}

// Phonetic & cross-language STT tolerance patterns specifically activated when
// the user's wake word list includes "Hey, moss" / "HeyMoss".
const HEY_PREFIX_LATIN_SET = new Set([
  "hey",
  "hi",
  "hay",
  "hei",
  "he",
  "ay",
  "a",
  "eh",
  "ey",
  "ok",
  "okay",
]);

const MOSS_PHONETIC_LATIN_SET = new Set([
  "moss",
  "mos",
  "mose",
  "moth",
  "mars",
  "mass",
  "most",
  "boss",
  "mouse",
  "morse",
  "morris",
  "marse",
  "mosh",
  "mus",
  "math",
  "ms",
  "ma's",
  "moss's",
  "mossy",
]);

const HEY_MOSS_PHONETIC_PREFIX_RE =
  /^(?:(?:嗯|啊|呃|额|喂|uh|um|er)[\s,，。、!！\-]*)?(?:(?:hey|hi|hay|hei|he|ay|eh|ey|ok|okay|嘿|黑|嗨|海|喂|诶|欸|哎|唉)[\s,，。、!！\-\.]*(?:moss|mos|mose|moth|mars|mass|most|boss|mouse|morse|morris|mosh|莫斯|墨斯|摩斯|默斯|木斯|马斯|毛斯|猫斯|帽斯|末斯|模斯|磨斯|莫思|墨思|莫丝|墨丝|莫|墨|摩)|(?:黑墨斯|嘿墨斯|黑莫斯|嘿莫斯|海莫斯|海墨斯|喂莫斯|喂墨斯|黑木斯|嘿木斯|黑摩斯|嘿摩斯|黑默斯|嘿默斯|黑马斯|嘿马斯|黑毛斯|嘿毛斯|黑猫斯|嘿猫斯|黑帽斯|嘿帽斯|黑末斯|嘿末斯|黑莫|嘿莫|黑墨|嘿墨|黑摩|嘿摩|嗨墨斯|嗨莫斯|诶莫斯|诶墨斯|哎莫斯|哎墨斯|嘿猫|嘿帽)|(?:ヘイ[\s・･,，\-]*(?:モス|モース|ボス|マス))|(?:헤이[\s,，\-]*(?:모스|보스|머스))|(?:(?:хей|хэй|эй)[\s,，\-]*(?:мосс|мос|босс)))/i;

function isHeyMossWakePhrase(word: string): boolean {
  const compact = word.toLowerCase().replace(/[\s,，。、!！\-_'’\.]+/g, "");
  return compact === "heymoss" || compact === "moss";
}

function splitWakeTokens(word: string): string[] {
  return word
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .split(/[\s,，。、!！\-_]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Checks whether an utterance begins with one of the configured wake words,
 * with strong phonetic / accent / cross-language STT error tolerance
 * (e.g. "Hey, moss" reliably matches "Hey boss", "Hey moth", "Hey mars", "嘿莫斯",
 * "黑墨斯", "ヘイモス", "헤이 모스", "хей мосс", plus Levenshtein <= 1 fuzzy matching)
 * while strictly avoiding false triggers on unrelated standalone words like "the boss".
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

  const withoutGreeting = trimmed.replace(GREETING_LEAD_RE, "");

  // Layer 1: Punctuation/whitespace/case-insensitive exact match
  for (const rawWord of candidates) {
    const splitParts = splitWakeTokens(rawWord).map(escapeRegExpLiteral);
    if (splitParts.length === 0) continue;
    const flexiblePattern = splitParts.join("[\\s,，。、!！\\-\\.]*");
    const prefixRe = new RegExp(
      `^${flexiblePattern}(?=$|[\\s,，。、:：;；!！?？~\\-\\.\\u4e00-\\u9fff\\u3040-\\u30ff\\uac00-\\ud7af])`,
      "i",
    );

    // Only strip extra leading greeting if the wake word itself doesn't already start with one
    const firstTokenLower = splitWakeTokens(rawWord)[0]?.toLowerCase() ?? "";
    const startsWithGreeting = HEY_PREFIX_LATIN_SET.has(firstTokenLower);
    const textsToCheck = startsWithGreeting
      ? [trimmed]
      : [trimmed, withoutGreeting];

    for (const candidateText of textsToCheck) {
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

  // Layer 2: Dedicated phonetic & cross-language STT tolerance for "Hey, moss" / "HeyMoss"
  const heyMossEntry = candidates.find(isHeyMossWakePhrase);
  if (heyMossEntry) {
    const phoneticHit = trimmed.match(HEY_MOSS_PHONETIC_PREFIX_RE);
    if (phoneticHit) {
      const matchedEnd = phoneticHit[0].length;
      const nextChar = trimmed[matchedEnd] ?? "";
      // Prevent matching inside a longer Latin word (e.g. "hey mosquito")
      const latinBoundaryOk = !/[a-zA-Z]/.test(nextChar);
      if (latinBoundaryOk) {
        const remainder = trimmed
          .slice(matchedEnd)
          .replace(LEADING_SEP_RE, "")
          .trim();
        return {
          matched: true,
          wakeWord: heyMossEntry,
          remainder,
        };
      }
    }

    // Two-word Latin phonetic + edit-distance <= 1 tolerance: e.g. "hey moss" -> "hi mos", "hey moss'", "a moss"
    const twoWordMatch = trimmed.match(
      /^([a-zA-Z]+)[\s,，。、!！\-\.]+([a-zA-Z']+)(?=$|[\s,，。、:：;；!！?？~\-\.\u4e00-\u9fff])/,
    );
    if (twoWordMatch) {
      const w1 = twoWordMatch[1]!.toLowerCase();
      const w2 = twoWordMatch[2]!.toLowerCase().replace(/'s$/, "");
      if (
        HEY_PREFIX_LATIN_SET.has(w1) &&
        (MOSS_PHONETIC_LATIN_SET.has(w2) ||
          (w2.length >= 3 &&
            w2.length <= 5 &&
            w2[0] === "m" &&
            levenshteinDistance(w2, "moss") <= 1))
      ) {
        const remainder = trimmed
          .slice(twoWordMatch[0].length)
          .replace(LEADING_SEP_RE, "")
          .trim();
        return {
          matched: true,
          wakeWord: heyMossEntry,
          remainder,
        };
      }
    }
  }

  // Layer 3: Generic fuzzy Levenshtein <= 1 tolerance for custom Latin wake phrases (e.g. "Hey, Jarvis")
  const twoWordGeneric = trimmed.match(
    /^([a-zA-Z]+)[\s,，。、!！\-\.]+([a-zA-Z]+)(?=$|[\s,，。、:：;；!！?？~\-\.\u4e00-\u9fff])/,
  );
  if (twoWordGeneric) {
    const u1 = twoWordGeneric[1]!.toLowerCase();
    const u2 = twoWordGeneric[2]!.toLowerCase();
    for (const rawWord of candidates) {
      const tokens = splitWakeTokens(rawWord).map((t) => t.toLowerCase());
      if (tokens.length === 2 && /^[a-z]+$/.test(tokens[0]!) && /^[a-z]+$/.test(tokens[1]!)) {
        const t1 = tokens[0]!;
        const t2 = tokens[1]!;
        const firstOk =
          u1 === t1 ||
          (HEY_PREFIX_LATIN_SET.has(t1) && HEY_PREFIX_LATIN_SET.has(u1)) ||
          (t1.length >= 4 && levenshteinDistance(u1, t1) <= 1);
        const secondOk =
          t2.length >= 4 && levenshteinDistance(u2, t2) <= 1;
        if (firstOk && secondOk) {
          const remainder = trimmed
            .slice(twoWordGeneric[0].length)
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
