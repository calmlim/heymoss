const STREAM_SUPPRESS_PREFIX_RE =
  /^(?:<\s*(?:｜|\|)DSML|<[a-z_]+\.[a-z_]+|<tool_call|<invoke|<function_calls|\{\s*"(?:tool|action|name|function|calls)"|```\s*(?:json|tool|xml)\b)/i;

const STREAM_INLINE_TOOL_RE =
  /(?:<\s*(?:｜|\|)DSML|<tool_call|<invoke\b|<function_calls|<desktop\.|<browser\.|<fs\.|<shell\.|<hud\.)/i;

const STREAM_MONOLOGUE_START_RE =
  /^(?:the user\b|user (?:wants|asked|is asking)\b|let(?:'s| me) (?:check|call|inspect|first|see|look|try|think|use)\b|i (?:need|should|will) (?:to )?(?:call|use|check|inspect|open|click|type|first)\b|wait[,:\s]|hmm[,:\s]|okay[,:\s]+(?:let|the user|i )|first[,:\s]+(?:let|i need|i should|we need)\b)/i;

const PARTIAL_OPEN_THINK_RE = /<(?:t(?:h(?:i(?:n(?:k(?:i(?:n(?:g)?)?)?)?)?)?)?)?$/i;

/**
 * Low-latency incremental streaming gate for Tool-First LLM responses:
 * - Strips `<think>...</think>` reasoning blocks across arbitrary SSE chunk boundaries.
 * - Immediately streams natural prose from the very first token (zero artificial lag).
 * - Buffers only suspicious `<`, `{`, `[`, code-fence, or leaked English-monologue prefixes
 *   so neither pseudo-tool XML nor untagged planning monologues ever flash on screen.
 */
export class StreamingAnswerGate {
  private readonly userPrefersChinese: boolean;
  private rawBuf = "";
  private inThink = false;
  private visiblePrefix = "";
  private skippingMonologuePara = false;
  private mode: "buffering" | "live" | "suppressed" = "buffering";
  private emittedText = "";

  constructor(userPrompt = "") {
    this.userPrefersChinese = /[\u4e00-\u9fff]/.test(userPrompt);
  }

  push(chunk: string): string {
    if (!chunk || this.mode === "suppressed") return "";
    this.rawBuf += chunk;
    const clean = this.drainCleanVisible();
    if (!clean) return "";

    if (this.mode === "live") {
      if (STREAM_INLINE_TOOL_RE.test(clean)) {
        this.mode = "suppressed";
        return "";
      }
      this.emittedText += clean;
      return clean;
    }

    this.visiblePrefix += clean;
    return this.evaluateBufferedPrefix();
  }

  private evaluateBufferedPrefix(): string {
    while (true) {
      while (this.skippingMonologuePara) {
        const breakIdx = this.visiblePrefix.indexOf("\n\n");
        if (breakIdx === -1) {
          if (this.visiblePrefix.length > 256) {
            this.visiblePrefix = this.visiblePrefix.slice(-64);
          }
          return "";
        }
        this.visiblePrefix = this.visiblePrefix.slice(breakIdx + 2);
        this.skippingMonologuePara = false;
      }

      const trimmed = this.visiblePrefix.replace(/^\s+/, "");
      if (!trimmed) return "";

      if (STREAM_SUPPRESS_PREFIX_RE.test(trimmed) || STREAM_INLINE_TOOL_RE.test(trimmed)) {
        this.mode = "suppressed";
        this.visiblePrefix = "";
        return "";
      }

      if (STREAM_MONOLOGUE_START_RE.test(trimmed)) {
        const breakIdx = trimmed.indexOf("\n\n");
        if (breakIdx !== -1) {
          this.visiblePrefix = trimmed.slice(breakIdx + 2);
          continue;
        }
        this.skippingMonologuePara = true;
        this.visiblePrefix = trimmed;
        return "";
      }

      const suspiciousStart =
        trimmed.startsWith("<") ||
        trimmed.startsWith("{") ||
        trimmed.startsWith("[") ||
        trimmed.startsWith("`");

      // When the user asked in Chinese, hold purely-ASCII prefixes briefly (<= 24 chars)
      // to check if a reasoning model started leaking an English monologue like "The user wants..."
      const looksLikeAsciiLeadForZhPrompt =
        this.userPrefersChinese && /^[A-Za-z]/.test(trimmed) && !/[\u4e00-\u9fff]/.test(trimmed);

      // Even for English prompts, hold very short prefixes matching the start of "The user" / "Wait,"
      const maybeMonologueStart =
        trimmed.length < 18 &&
        /^(?:t(?:h(?:e(?:\s+u(?:s(?:e(?:r)?)?)?)?)?)?|u(?:s(?:e(?:r)?)?)?|l(?:e(?:t)?)?|i(?:\s+(?:n|s|w))?|w(?:a(?:i(?:t)?)?)?|o(?:k(?:a(?:y)?)?)?|f(?:i(?:r(?:s(?:t)?)?)?)?)$/i.test(
          trimmed,
        );

      if (!suspiciousStart && !looksLikeAsciiLeadForZhPrompt && !maybeMonologueStart) {
        this.mode = "live";
        this.visiblePrefix = "";
        this.emittedText += trimmed;
        return trimmed;
      }

      if (
        (suspiciousStart && trimmed.length >= 28) ||
        (looksLikeAsciiLeadForZhPrompt && trimmed.length >= 24) ||
        (maybeMonologueStart && trimmed.length >= 18)
      ) {
        this.mode = "live";
        this.visiblePrefix = "";
        this.emittedText += trimmed;
        return trimmed;
      }

      return "";
    }
  }

  flush(): string {
    if (this.mode === "suppressed") return "";
    if (!this.inThink && this.rawBuf.length > 0) {
      this.visiblePrefix += this.rawBuf;
      this.rawBuf = "";
    }
    if (this.skippingMonologuePara) {
      const breakIdx = this.visiblePrefix.indexOf("\n\n");
      if (breakIdx === -1) {
        this.visiblePrefix = "";
        return "";
      }
      this.visiblePrefix = this.visiblePrefix.slice(breakIdx + 2);
      this.skippingMonologuePara = false;
    }
    if (this.mode === "buffering") {
      const trimmed = this.visiblePrefix.replace(/^\s+/, "");
      this.visiblePrefix = "";
      if (
        !trimmed ||
        STREAM_SUPPRESS_PREFIX_RE.test(trimmed) ||
        STREAM_INLINE_TOOL_RE.test(trimmed) ||
        STREAM_MONOLOGUE_START_RE.test(trimmed)
      ) {
        this.mode = "suppressed";
        return "";
      }
      this.mode = "live";
      this.emittedText += trimmed;
      return trimmed;
    }
    return "";
  }

  suppress(): void {
    this.mode = "suppressed";
    this.visiblePrefix = "";
    this.rawBuf = "";
  }

  didEmit(): boolean {
    return this.emittedText.length > 0;
  }

  getEmittedText(): string {
    return this.emittedText;
  }

  private drainCleanVisible(): string {
    let out = "";
    while (this.rawBuf.length > 0) {
      if (!this.inThink) {
        const openMatch = this.rawBuf.match(/<think(?:ing)?>/i);
        if (openMatch && openMatch.index !== undefined) {
          out += this.rawBuf.slice(0, openMatch.index);
          this.rawBuf = this.rawBuf.slice(openMatch.index + openMatch[0].length);
          this.inThink = true;
          continue;
        }
        const partialIdx = this.rawBuf.lastIndexOf("<");
        if (
          partialIdx !== -1 &&
          this.rawBuf.length - partialIdx <= 10 &&
          PARTIAL_OPEN_THINK_RE.test(this.rawBuf.slice(partialIdx))
        ) {
          out += this.rawBuf.slice(0, partialIdx);
          this.rawBuf = this.rawBuf.slice(partialIdx);
          break;
        }
        out += this.rawBuf;
        this.rawBuf = "";
      } else {
        const closeMatch = this.rawBuf.match(/<\/think(?:ing)?>/i);
        if (closeMatch && closeMatch.index !== undefined) {
          this.rawBuf = this.rawBuf.slice(closeMatch.index + closeMatch[0].length);
          this.inThink = false;
          continue;
        }
        // Keep only the last 12 chars in case `</thinking>` spans chunks
        if (this.rawBuf.length > 12) {
          this.rawBuf = this.rawBuf.slice(-12);
        }
        break;
      }
    }
    return out;
  }
}

/**
 * Canonical mapping between API-safe native function names (`[a-zA-Z0-9_-]`)
 * and HeyMoss's internal dot-namespaced tool identifiers.
 */
