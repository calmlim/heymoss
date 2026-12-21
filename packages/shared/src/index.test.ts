import { describe, expect, it } from "vitest";
import {
  ActionOverlayEventSchema,
  BUILTIN_MCP_PRESETS,
  ChatHistoryEntrySchema,
  ChatStreamEventSchema,
  DisplayNormalizedCoordSchema,
  HeyMossConfigSchema,
  HeyMossSkillSchema,
  McpHealthCheckResultSchema,
  NormalizedRectSchema,
  PROVIDER_PRESETS,
  PipUserInputSchema,
  SecretStorageModeSchema,
  SentenceChunker,
  SidecarMessageSchema,
  ThinkingLevelSchema,
  TokenUsageSummarySchema,
  TurnTokenUsageSchema,
  activateSavedModelProfile,
  buildSecretKeyForProfile,
  classifySteeringIntent,
  classifySystemNoticeKind,
  createDefaultConfig,
  createEmptyTokenUsageSummary,
  ensureSavedModelProfiles,
  getProviderPreset,
  resolveProfileSecretKey,
  suggestSavedProfileName,
  isActionOnlyUserIntent,
  isLikelySttHallucination,
  isVoiceSessionEndPhrase,
  matchWakeWordCommand,
  stripMarkdownForSpeech,
  wantsOneShotVoiceReply,
} from "./index.js";

describe("@heymoss/shared schemas", () => {
  it("produces a valid default config obeying Token & Privacy constraints", () => {
    const cfg = createDefaultConfig();
    const parsed = HeyMossConfigSchema.parse(cfg);
    expect(parsed.micTriggerMode).toBe("continuous");
    expect(parsed.language).toBe("en-US");
    expect(parsed.executionMode).toBe("auto");
    expect(parsed.outputMode).toBe("silent_hud");
    expect(parsed.replyVerbosity).toBe("concise");
    expect(parsed.orbThemeId).toBe("mist-wisp");
    expect(parsed.companionBehavior.eyeTracking).toBe(true);
    expect(parsed.companionBehavior.audioResonance).toBe(true);
    expect(parsed.companionBehavior.idleSleepMinutes).toBe(5);
    expect(parsed.costPolicy.keepRawVisualHistorySteps).toBeLessThanOrEqual(1);
    expect(parsed.modelRouting.simpleMode).toBe(true);
    expect(parsed.modelRouting.decisionPlaneMode).toBe("auto_fallback");
    expect(parsed.voiceEngine.enableBargeIn).toBe(true);
    expect(parsed.voiceEngine.sttMode).toBe("system_browser");
    expect(parsed.voiceEngine.ttsMode).toBe("system_speech");
    expect(parsed.voiceEngine.startupMode).toBe("standby");
    expect(parsed.voiceEngine.requireWakeWord).toBe(true);
    expect(parsed.voiceEngine.wakeWords).toEqual(["Hey, moss"]);
    expect(parsed.secretStorageMode).toBe("local_encrypted");
    expect(SecretStorageModeSchema.parse("local_encrypted")).toBe("local_encrypted");
    expect(SecretStorageModeSchema.parse("system_keychain")).toBe("system_keychain");
    expect(() => SecretStorageModeSchema.parse("plaintext")).toThrow();

    // Backward compatibility: legacy retired keys in older config.json files are safely stripped
    const legacyParsed = HeyMossConfigSchema.parse({
      ...cfg,
      hudDisplayMode: "compact_bubble",
      ambientSpeakByDefault: true,
    });
    expect(legacyParsed.outputMode).toBe("silent_hud");
    expect(legacyParsed.replyVerbosity).toBe("concise");
    expect("hudDisplayMode" in legacyParsed).toBe(false);
    expect("ambientSpeakByDefault" in legacyParsed).toBe(false);
  });

  it("includes domestic, global, and key-free local Ollama provider presets", () => {
    expect(PROVIDER_PRESETS.length).toBeGreaterThanOrEqual(10);
    expect(getProviderPreset("ollama").requiresApiKey).toBe(false);
    expect(getProviderPreset("deepseek").region).toBe("domestic");
    expect(getProviderPreset("anthropic").protocol).toBe("anthropic");
    expect(getProviderPreset("gemini").protocol).toBe("gemini");
  });

  it("rejects out-of-range multi-display normalized coordinates", () => {
    expect(() =>
      DisplayNormalizedCoordSchema.parse({
        displayId: "display-1",
        nx: 1.2,
        ny: 0.5,
      }),
    ).toThrow();

    expect(() =>
      NormalizedRectSchema.parse({
        displayId: "display-1",
        x: 0.8,
        y: 0.2,
        width: 0.4,
        height: 0.3,
      }),
    ).toThrow();
  });

  it("enforces minimum 32-char token on sidecar auth handshake", () => {
    expect(() =>
      SidecarMessageSchema.parse({
        type: "auth",
        sessionToken: "short-token",
        clientId: "desktop",
      }),
    ).toThrow();

    const valid = SidecarMessageSchema.parse({
      type: "auth",
      sessionToken: "a".repeat(64),
      clientId: "desktop",
    });
    expect(valid.type).toBe("auth");
  });

  it("splits streaming text into low-latency spoken clauses and strips Markdown", () => {
    const chunker = new SentenceChunker();
    expect(chunker.push("你好，我马上")).toEqual([]);
    const fastFirst = chunker.push("帮你打开浏览器查机票，");
    expect(fastFirst).toEqual(["你好，我马上帮你打开浏览器查机票，"]);

    const second = chunker.push("请稍等。");
    expect(second).toEqual(["请稍等。"]);

    const md = chunker.push("**已完成** `[点击查看](https://example.com)` 全部任务！");
    expect(md[0]).not.toContain("**");
    expect(md[0]).not.toContain("https://");
    expect(chunker.flush()).toBeNull();

    expect(
      stripMarkdownForSpeech(
        "✓ 已打开 [百度](https://www.baidu.com) 链接 https://example.com/a/b\n```js\n1+1\n```",
      ),
    ).toBe("已打开 百度 链接 代码已显示在屏幕上。");
  });

  it("detects one-shot spoken reply requests and pure action-only intents", () => {
    expect(wantsOneShotVoiceReply("用语音告诉我今天北京天气")).toBe(true);
    expect(wantsOneShotVoiceReply("总结这篇网页并读给我听")).toBe(true);
    expect(wantsOneShotVoiceReply("Summarize this and read aloud")).toBe(true);
    expect(wantsOneShotVoiceReply("不要用语音播报，静音")).toBe(false);
    expect(wantsOneShotVoiceReply("打开备忘录新建一条笔记")).toBe(false);

    expect(isActionOnlyUserIntent("打开网易云音乐并播放歌曲")).toBe(true);
    expect(isActionOnlyUserIntent("切到备忘录并新建一条笔记")).toBe(true);
    expect(isActionOnlyUserIntent("用谷歌浏览器打开百度搜索今日新闻")).toBe(true);
    expect(isActionOnlyUserIntent("总结一下刚才百度搜出来的新闻")).toBe(false);
    expect(isActionOnlyUserIntent("你是谁？")).toBe(false);
  });

  it("validates Browser PiP normalized inputs and deterministic Skill schemas", () => {
    const click = PipUserInputSchema.parse({
      kind: "click",
      nx: 0.5,
      ny: 0.25,
    });
    expect(click.kind).toBe("click");

    expect(() =>
      PipUserInputSchema.parse({ kind: "click", nx: 1.5, ny: 0.2 }),
    ).toThrow();

    const skill = HeyMossSkillSchema.parse({
      id: "daily-news",
      name: "每日科技头条汇总",
      triggerPhrases: ["查今天科技新闻", "每日头条"],
      description: "在虚拟小窗打开科技新闻站并抓取头条",
      steps: [{ kind: "browser_navigate", url: "https://news.ycombinator.com" }],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    expect(skill.replayCount).toBe(0);
  });

  it("classifies short abort voice commands vs live mid-flight course corrections", () => {
    expect(classifySteeringIntent("停下")).toBe("abort");
    expect(classifySteeringIntent("算了！")).toBe("abort");
    expect(classifySteeringIntent("stop")).toBe("abort");
    expect(classifySteeringIntent("never mind")).toBe("abort");

    expect(classifySteeringIntent("停一下，改成明天下午")).toBe("steer");
    expect(classifySteeringIntent("不用 Safari，换成 Chrome")).toBe("steer");
    expect(classifySteeringIntent("actually switch to Notes")).toBe("steer");
    expect(classifySteeringIntent("帮我多查一下高铁票")).toBe("steer");
  });

  it("validates ActionOverlayEvent contract and defaults showActionOverlay to true", () => {
    const cfg = createDefaultConfig();
    expect(cfg.showActionOverlay).toBe(true);

    const parsed = ActionOverlayEventSchema.parse({
      id: "click-1",
      kind: "click",
      nx: 0.45,
      ny: 0.62,
      label: "Click",
      button: "left",
      count: 1,
      timestamp: Date.now(),
    });
    expect(parsed.durationMs).toBe(1500);

    expect(() =>
      ActionOverlayEventSchema.parse({
        id: "bad-1",
        kind: "click",
        nx: 1.5,
        ny: 0.5,
        label: "Click",
        timestamp: Date.now(),
      }),
    ).toThrow();
  });

  it("validates 28-180px orb scaling and quickDock/voiceCapsule placement defaults with backward compatibility", () => {
    const def = createDefaultConfig();
    expect(def.companionBehavior.quickDockPlacement).toBe("hidden");
    expect(def.companionBehavior.voiceCapsulePlacement).toBe("auto");

    // Backward-compatible parse of legacy config lacking the two new fields
    const legacyParsed = HeyMossConfigSchema.parse({
      ...def,
      orbSizePx: 28,
      companionBehavior: {
        eyeTracking: true,
        audioResonance: true,
        idleSleepMinutes: 5,
      },
    });
    expect(legacyParsed.orbSizePx).toBe(28);
    expect(legacyParsed.companionBehavior.quickDockPlacement).toBe("hidden");
    expect(legacyParsed.companionBehavior.voiceCapsulePlacement).toBe("auto");

    const customParsed = HeyMossConfigSchema.parse({
      ...def,
      orbSizePx: 180,
      companionBehavior: {
        ...def.companionBehavior,
        quickDockPlacement: "top",
        voiceCapsulePlacement: "bottom",
      },
    });
    expect(customParsed.orbSizePx).toBe(180);
    expect(customParsed.companionBehavior.quickDockPlacement).toBe("top");
    expect(customParsed.companionBehavior.voiceCapsulePlacement).toBe("bottom");

    expect(() => HeyMossConfigSchema.parse({ ...def, orbSizePx: 20 })).toThrow();
    expect(() => HeyMossConfigSchema.parse({ ...def, orbSizePx: 200 })).toThrow();
  });

  it("validates streaming delta/reset events, live voice exit phrases, and notice classification", () => {
    const streamDelta = ChatStreamEventSchema.parse({
      type: "delta",
      turnId: "t-stream",
      text: "你好",
      streaming: true,
    });
    expect(streamDelta.type).toBe("delta");

    const resetEvt = ChatStreamEventSchema.parse({
      type: "stage_stream_reset",
      turnId: "t-stream",
    });
    expect(resetEvt.type).toBe("stage_stream_reset");

    expect(isVoiceSessionEndPhrase("先这样吧。")).toBe(true);
    expect(isVoiceSessionEndPhrase("退下")).toBe(true);
    expect(isVoiceSessionEndPhrase("stop listening")).toBe(true);
    expect(isVoiceSessionEndPhrase("帮我打开网易云音乐并播放")).toBe(false);

    expect(
      classifySystemNoticeKind("未识别到有效语音内容，请靠近麦克风再试一次。"),
    ).toBe("no_speech");
    expect(
      classifySystemNoticeKind("未获得 macOS「语音识别」权限，请在系统设置开启"),
    ).toBe("permission_denied");
    expect(classifySystemNoticeKind("API Key is required for DeepSeek")).toBe(
      "missing_api_key",
    );

    // Wake-word matching (exact + strong phonetic / accent / cross-language tolerance) & STT hallucination filtering
    const defaultWake = ["Hey, moss"];
    expect(matchWakeWordCommand("Hey, moss, what is the weather?", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "what is the weather?",
    });
    expect(matchWakeWordCommand("HeyMoss", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "",
    });
    // English accent & STT misrecognition tolerance ("Hey boss", "Hey moth", "Hey mars", "Hi mos", "A moss")
    expect(matchWakeWordCommand("Hey boss open Chrome", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "open Chrome",
    });
    expect(matchWakeWordCommand("Hey moth, 查一下今天天气", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "查一下今天天气",
    });
    expect(matchWakeWordCommand("Hi mars!", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "",
    });
    expect(matchWakeWordCommand("A moss check my mail", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "check my mail",
    });
    // Cross-language STT phonetic transliteration tolerance (Chinese / Japanese / Korean / Russian)
    expect(matchWakeWordCommand("嘿莫斯帮我打开备忘录", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "帮我打开备忘录",
    });
    expect(matchWakeWordCommand("黑墨斯，总结一下新闻", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "总结一下新闻",
    });
    expect(matchWakeWordCommand("嘿，moss 播放音乐", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "播放音乐",
    });
    expect(matchWakeWordCommand("ヘイモス、天気を教えて", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "天気を教えて",
    });
    expect(matchWakeWordCommand("헤이 모스 메모장 열어줘", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "메모장 열어줘",
    });
    expect(matchWakeWordCommand("Хей мосс, открой браузер", defaultWake)).toEqual({
      matched: true,
      wakeWord: "Hey, moss",
      remainder: "открой браузер",
    });
    // Custom wake words + Levenshtein <= 1 fuzzy tolerance
    expect(matchWakeWordCommand("Hey Jarivs open notes", ["Hey, Jarvis"])).toEqual({
      matched: true,
      wakeWord: "Hey, Jarvis",
      remainder: "open notes",
    });
    expect(matchWakeWordCommand("小墨，帮我查今天天气", ["Hey, moss", "小墨"])).toEqual({
      matched: true,
      wakeWord: "小墨",
      remainder: "帮我查今天天气",
    });
    // Strict false-positive guards (unrelated speech must NEVER wake)
    expect(matchWakeWordCommand("The boss is coming to the meeting", defaultWake).matched).toBe(false);
    expect(matchWakeWordCommand("Most people prefer dark mode", defaultWake).matched).toBe(false);
    expect(matchWakeWordCommand("Hey mosquito go away", defaultWake).matched).toBe(false);
    expect(matchWakeWordCommand("今天天气真不错", defaultWake).matched).toBe(false);
    expect(matchWakeWordCommand("黑猫警长很好看", defaultWake).matched).toBe(false);

    expect(isLikelySttHallucination("谢谢观看。")).toBe(true);
    expect(isLikelySttHallucination("Thank you for watching!")).toBe(true);
    expect(isLikelySttHallucination("...")).toBe(true);
    expect(isLikelySttHallucination("帮我打开日历")).toBe(false);
  });

  it("validates optional thinkingLevel on ModelProfile with off default and backward compatibility", () => {
    for (const lvl of ["auto", "off", "low", "medium", "high"] as const) {
      expect(ThinkingLevelSchema.parse(lvl)).toBe(lvl);
    }
    expect(() => ThinkingLevelSchema.parse("turbo")).toThrow();

    const cfg = createDefaultConfig();
    expect(cfg.modelRouting.defaultProfile.thinkingLevel).toBe("off");
    const withAuto = HeyMossConfigSchema.parse({
      ...cfg,
      modelRouting: {
        ...cfg.modelRouting,
        defaultProfile: {
          ...cfg.modelRouting.defaultProfile,
          thinkingLevel: "auto",
        },
      },
    });
    expect(withAuto.modelRouting.defaultProfile.thinkingLevel).toBe("auto");

    // Legacy config without thinkingLevel remains valid
    const legacyProfile = { ...cfg.modelRouting.defaultProfile };
    delete legacyProfile.thinkingLevel;
    const parsedLegacy = HeyMossConfigSchema.parse({
      ...cfg,
      modelRouting: {
        ...cfg.modelRouting,
        defaultProfile: legacyProfile,
      },
    });
    expect(parsedLegacy.modelRouting.defaultProfile.thinkingLevel).toBeUndefined();
  });

  it("migrates legacy modelRouting into savedProfiles and switches active profiles cleanly", () => {
    const cfg = createDefaultConfig();
    const legacyRouting = {
      simpleMode: true,
      defaultProfile: {
        providerId: "custom_openai" as const,
        model: "claude-sonnet-4",
        baseUrl: "https://relay.example.com/v1",
        protocol: "anthropic" as const,
        thinkingLevel: "low" as const,
      },
      savedProfiles: [],
      decisionPlaneMode: "auto_fallback" as const,
      decisionModel: "gemini-decision-2",
    };

    const migrated = ensureSavedModelProfiles(legacyRouting, "自定义");
    expect(migrated.savedProfiles).toHaveLength(1);
    expect(migrated.activeProfileId).toBe("profile-default");
    expect(migrated.savedProfiles[0]?.name).toBe("自定义 · claude-sonnet-4");
    expect(resolveProfileSecretKey(migrated.savedProfiles[0]!)).toBe("custom_openai");

    const secondId = "prof_work_ds";
    const secondSecretSlot = buildSecretKeyForProfile(secondId);
    expect(secondSecretSlot).toBe("profile:prof_work_ds");

    const withTwo = {
      ...migrated,
      savedProfiles: [
        ...migrated.savedProfiles,
        {
          id: secondId,
          name: "主力 DeepSeek",
          providerId: "deepseek" as const,
          model: "deepseek-v4-pro",
          baseUrl: "https://api.deepseek.com/v1",
          thinkingLevel: "medium" as const,
          secretKey: secondSecretSlot,
        },
      ],
    };

    const switched = activateSavedModelProfile(withTwo, secondId);
    expect(switched.activeProfileId).toBe(secondId);
    expect(switched.defaultProfile).toEqual({
      providerId: "deepseek",
      model: "deepseek-v4-pro",
      baseUrl: "https://api.deepseek.com/v1",
      protocol: undefined,
      thinkingLevel: "medium",
      secretKey: secondSecretSlot,
    });
    expect(resolveProfileSecretKey(switched.defaultProfile)).toBe(secondSecretSlot);
    expect(suggestSavedProfileName("deepseek", "deepseek-flash")).toBe(
      "DeepSeek · deepseek-flash",
    );

    const parsed = HeyMossConfigSchema.parse({
      ...cfg,
      modelRouting: switched,
    });
    expect(parsed.modelRouting.savedProfiles).toHaveLength(2);
    expect(parsed.modelRouting.activeProfileId).toBe(secondId);
    expect(parsed.voiceEngine.echoCancellation).toBe(true);
    expect(parsed.voiceEngine.pauseListenOnSystemAudio).toBe(false);
    expect(parsed.screenVisionPaused).toBe(false);
  });

  it("exposes zero-python community MCP presets and validates health probe & vision shield schemas", () => {
    expect(BUILTIN_MCP_PRESETS.length).toBeGreaterThanOrEqual(5);
    const ids = new Set(BUILTIN_MCP_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(BUILTIN_MCP_PRESETS.length);
    for (const preset of BUILTIN_MCP_PRESETS) {
      expect(preset.command).toBe("npx");
      expect(preset.args.length).toBeGreaterThan(0);
    }

    const health = McpHealthCheckResultSchema.parse({
      ok: true,
      serverId: "filesystem",
      latencyMs: 84,
      toolCount: 6,
      tools: ["mcp.filesystem.read_file"],
    });
    expect(health.ok).toBe(true);
    expect(health.toolCount).toBe(6);

    const shielded = HeyMossConfigSchema.parse({
      ...createDefaultConfig(),
      screenVisionPaused: true,
    });
    expect(shielded.screenVisionPaused).toBe(true);
  });

  it("validates token usage summary, extended usage SSE events, and optional history turn usage", () => {
    const empty = TokenUsageSummarySchema.parse(
      createEmptyTokenUsageSummary(new Date(2026, 11, 21)),
    );
    expect(empty.todayDate).toBe("2026-12-21");
    expect(empty.weekStartDate).toBe("2026-12-21");
    expect(empty.monthStartDate).toBe("2026-12-01");
    expect(empty.dailyTrend).toHaveLength(7);

    const usageEvt = ChatStreamEventSchema.parse({
      type: "usage",
      turnId: "turn-1",
      inputTokens: 1200,
      outputTokens: 340,
      cachedInputTokens: 600,
      providerId: "deepseek",
      model: "deepseek-chat",
      cachedIncludedInInput: true,
    });
    expect(usageEvt.type).toBe("usage");

    const legacyHistory = ChatHistoryEntrySchema.parse({
      id: "msg-1",
      role: "assistant",
      content: "hello",
      timestamp: 1700000000000,
    });
    expect(legacyHistory.tokenUsage).toBeUndefined();

    const turnUsage = TurnTokenUsageSchema.parse({
      inputTokens: 1500,
      outputTokens: 250,
      cachedInputTokens: 500,
      totalTokens: 1750,
      providerUsed: "anthropic",
      modelUsed: "claude-sonnet-4",
    });
    const enrichedHistory = ChatHistoryEntrySchema.parse({
      ...legacyHistory,
      tokenUsage: turnUsage,
    });
    expect(enrichedHistory.tokenUsage?.totalTokens).toBe(1750);
  });
});
