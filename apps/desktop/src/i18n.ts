import type { AppLanguage } from "@heymoss/shared";

export type ResolvedLocale = "zh-CN" | "en-US" | "ja-JP";

export function resolveLocale(pref?: AppLanguage | string): ResolvedLocale {
  if (pref === "zh-CN" || pref === "en-US" || pref === "ja-JP") {
    return pref;
  }
  const nav =
    typeof navigator !== "undefined" ? navigator.language.toLowerCase() : "zh";
  if (nav.startsWith("zh")) return "zh-CN";
  if (nav.startsWith("ja")) return "ja-JP";
  return "en-US";
}

export interface UiMessages {
  nav: {
    overview: string;
    models: string;
    appearance: string;
    voice: string;
    automation: string;
    execution: string;
    companion: string;
    security: string;
    onboardingBtn: string;
  };
  overview: {
    title: string;
    language: string;
    langAuto: string;
    micPerm: string;
    speechPerm: string;
    screenPerm: string;
    accessPerm: string;
    ready: string;
    granted: string;
  };
  models: {
    title: string;
    protocol: string;
    apiKeyOptional: string;
    apiKeyPlaceholderCustom: string;
    apiKeyPlaceholder: (name: string) => string;
    save: string;
    clear: string;
    test: string;
    testing: string;
    fetchModels: string;
    fetchingModels: string;
    filterModelsPlaceholder: string;
    noModelsFound: string;
    keychainBadge: string;
    localVaultBadge: string;
    keychainSaved: string;
    localVaultSaved: string;
    notConfigured: string;
    notConfiguredCustom: string;
    keylessLocal: string;
    tokenBudget: string;
    regionDomestic: string;
    regionLocal: string;
    regionGlobal: string;
    regionCustom: string;
    customName: string;
    badgeKey: string;
    badgeKeyless: string;
    badgeCustom: string;
    budgetEco: string;
    budgetBalanced: string;
    budgetPerf: string;
  };
  execution: {
    title: string;
    openPip: string;
    modeSection: string;
    autoTitle: string;
    autoDesc: string;
    hostTitle: string;
    hostDesc: string;
    virtualTitle: string;
    virtualDesc: string;
    micTrigger: string;
    orbClickTitle: string;
    orbClickSub: string;
    orbClickText: string;
    orbClickVoice: string;
    ptt: string;
    toggle: string;
    continuous: string;
    actionOverlay: string;
    actionOverlaySub: string;
    shortcuts: string;
    scCommand: string;
    scVoice: string;
    scCommandWin: string;
    scVoiceWin: string;
    scStop: string;
  };
  companion: {
    title: string;
    appearanceTitle: string;
    voiceTitle: string;
    formSection: string;
    floatingSize: string;
    sizePresets: [string, string, string, string, string];
    quickDockPlacement: string;
    quickDockHidden: string;
    quickDockTop: string;
    quickDockBottom: string;
    voiceCapsulePlacement: string;
    capsuleAuto: string;
    capsuleTop: string;
    capsuleBottom: string;
    eyeTracking: string;
    audioResonance: string;
    outputMode: string;
    smartFollow: string;
    voiceFirst: string;
    silentHud: string;
    idleSleep: string;
    bargeIn: string;
    previewSpeak: string;
    previewPhrase: string;
    sttEngine: string;
    sttLanguage: string;
    ttsEngine: string;
    sttSystem: string;
    ttsSystem: string;
    sttKeyConfigured: string;
    sttKeyPlaceholder: string;
    ttsKeyConfigured: string;
    ttsKeyPlaceholder: string;
    startupStateTitle: string;
    startupStateSub: string;
    startupStandby: string;
    startupAutoListen: string;
    wakeWordTitle: string;
    wakeWordSub: string;
    wakeWordsLabel: string;
    wakeWordsPlaceholder: string;
    outputModeSub: string;
    replyVerbosityTitle: string;
    replyVerbositySub: string;
    verbosityConcise: string;
    verbosityActionSilent: string;
    verbosityDetailed: string;
  };
  stage: {
    hardConfirmTitle: string;
    pinHint: string;
    followUpPlaceholder: string;
    readAloud: string;
    stopReading: string;
    scrollMoreHint: string;
  };
  mcp: {
    title: string;
    serverTitle: string;
    namePlaceholder: string;
    cmdPlaceholder: string;
    argsPlaceholder: string;
    add: string;
    skillsTitle: string;
    noSkills: string;
    replay: string;
    remove: string;
  };
  security: {
    title: string;
    permissionsTitle: string;
    allGranted: string;
    missingCount: (n: number) => string;
    granted: string;
    notGranted: string;
    osDefaultReady: string;
    openSettings: string;
    recheck: string;
    micPurpose: string;
    speechPurpose: string;
    screenPurpose: string;
    accessPurpose: string;
    grantTip: string;
    approvalPolicyTitle: string;
    approvalPolicySub: string;
    approvalAlwaysAsk: string;
    approvalAutoAllow: string;
    secretStorageTitle: string;
    secretStorageSub: string;
    secretLocalEncrypted: string;
    secretSystemKeychain: string;
    blacklistTitle: string;
    blacklistPlaceholder: string;
    add: string;
    auditTitle: string;
    refresh: string;
    clear: string;
    noAudit: string;
  };
  onboarding: {
    title: (step: number) => string;
    skip: string;
    prev: string;
    next: string;
    saveAndTest: string;
    checkConn: string;
    checking: string;
    clickToFinish: string;
    officeTitle: string;
    officeDesc: string;
    balancedTitle: string;
    balancedDesc: string;
    voiceTitle: string;
    voiceDesc: string;
  };
  orb: {
    approvalBadge: string;
    deny: string;
    approve: string;
    copy: string;
    close: string;
    dockMicStart: string;
    dockMicStop: string;
    dockCommand: string;
    dockPip: string;
    dockSettings: string;
    dockStop: string;
    ctxForm: string;
    ctxClickToText: string;
    ctxClickToVoice: string;
    ctxAutoListenOn: string;
    ctxAutoListenOff: string;
    ctxSilentOn: string;
    ctxSilentOff: string;
    ctxPrivacyOn: string;
    ctxPrivacyOff: string;
    ctxSettings: string;
    steeredLabel: (text: string) => string;
    abortedLabel: string;
    privacyLockedBody: string;
    silentEnabledBody: string;
    smartFollowBody: string;
    privacyOnBody: string;
    privacyOffBody: string;
    nativeAudioReadyBody: (secs: string) => string;
    tooltip: string;
    tooltipVoicePrimary: string;
    finishVoice: string;
    cancelVoice: string;
    thinkingLabel: string;
    actingLabel: string;
    stepsCompleted: (n: number) => string;
    expandTrace: string;
    collapseTrace: string;
    fixOpenModels: string;
    fixOpenSecurity: string;
    noSpeechRetry: string;
    retryVoice: string;
    liveEndedBody: string;
    liveIdleSleepBody: string;
    wakeWordReady: string;
    autoListenOnBody: string;
    autoListenOffBody: string;
  };
  commandBar: {
    placeholder: string;
    steerPlaceholder: string;
    modeAuto: string;
    modeHost: string;
    modeVirtual: string;
    cycleModeHint: string;
    targetLocked: string;
    multiStep: string;
    singleStep: string;
    send: string;
    steerSend: string;
    switchToVoice: string;
    close: string;
  };
  pip: {
    titleClosed: string;
    titleRunning: string;
    titleTakeover: string;
    takeOver: string;
    handBack: string;
    domPrune: string;
    saveSkill: string;
    hide: string;
    close: string;
    start: string;
    go: string;
    urlPlaceholder: string;
    readyTitle: string;
    readyDesc: string;
    backToView: string;
  };
}

const ZH_CN: UiMessages = {
  nav: {
    overview: "概览",
    models: "模型",
    appearance: "外观与浮窗",
    voice: "语音与交互",
    automation: "操控与扩展",
    execution: "操控与小窗",
    companion: "语音与灵体",
    security: "安全与隐私",
    onboardingBtn: "首次引导",
  },
  overview: {
    title: "概览",
    language: "界面语言",
    langAuto: "跟随系统",
    micPerm: "麦克风权限",
    speechPerm: "语音识别权限",
    screenPerm: "屏幕录制权限",
    accessPerm: "辅助功能权限",
    ready: "已就绪",
    granted: "已授权",
  },
  models: {
    title: "模型与路由",
    protocol: "接口协议",
    apiKeyOptional: "API Key（可选）",
    apiKeyPlaceholderCustom: "输入 API Key（无鉴权接口可留空）",
    apiKeyPlaceholder: (name) => `输入 ${name} API Key`,
    save: "保存",
    clear: "清除",
    test: "测试",
    testing: "测速中...",
    fetchModels: "获取列表",
    fetchingModels: "拉取中...",
    filterModelsPlaceholder: "筛选模型 ID...",
    noModelsFound: "未返回可用模型",
    keychainBadge: "系统钥匙串",
    localVaultBadge: "本地加密库",
    keychainSaved: "已加密存入系统钥匙串",
    localVaultSaved: "已加密保存至本地保险库",
    notConfigured: "未配置",
    notConfiguredCustom: "未配置（无鉴权接口可留空）",
    keylessLocal: "免 Key",
    tokenBudget: "Token 预算",
    regionDomestic: "国内",
    regionLocal: "本地",
    regionGlobal: "国际",
    regionCustom: "自配",
    customName: "自定义",
    badgeKey: "需密钥",
    badgeKeyless: "免密钥",
    badgeCustom: "协议可选",
    budgetEco: "省流",
    budgetBalanced: "均衡",
    budgetPerf: "高性能",
  },
  execution: {
    title: "操控与扩展",
    openPip: "打开虚拟小窗",
    modeSection: "操控方式",
    autoTitle: "自动切换",
    autoDesc: "智能分流本机与小窗",
    hostTitle: "仅本机原生",
    hostDesc: "直接操控当前桌面",
    virtualTitle: "仅虚拟小窗",
    virtualDesc: "后台隔离，不抢鼠标",
    micTrigger: "语音对话模式",
    orbClickTitle: "单击灵体动作",
    orbClickSub: "双击自动切换另一种输入方式",
    orbClickText: "文字指令窗",
    orbClickVoice: "语音对话",
    ptt: "按住说话",
    toggle: "单轮自动",
    continuous: "连续对话 Live",
    actionOverlay: "屏幕操作标注",
    actionOverlaySub: "点击波纹、键帽与操作光环提示",
    shortcuts: "全局快捷键",
    scCommand: "⌘⇧Space 指令",
    scVoice: "⌥Space 语音",
    scCommandWin: "Ctrl+Shift+Space 指令",
    scVoiceWin: "Alt+Space 语音",
    scStop: "2×ESC 急停",
  },
  companion: {
    title: "语音与灵体",
    appearanceTitle: "外观与浮窗",
    voiceTitle: "语音与交互",
    formSection: "灵体形象",
    floatingSize: "悬浮大小",
    sizePresets: ["微", "小", "中", "大", "巨"],
    quickDockPlacement: "悬停快捷条",
    quickDockHidden: "不显示",
    quickDockTop: "上方",
    quickDockBottom: "下方",
    voiceCapsulePlacement: "语音识别胶囊",
    capsuleAuto: "自动",
    capsuleTop: "上方",
    capsuleBottom: "下方",
    eyeTracking: "眼神跟随",
    audioResonance: "声波律动",
    outputMode: "回复播报",
    smartFollow: "语音时朗读",
    voiceFirst: "始终朗读",
    silentHud: "仅文字静音",
    idleSleep: "久置闭眼打盹 (5m)",
    bargeIn: "语音插话打断",
    previewSpeak: "试听语音",
    previewPhrase: "你好，我是 HeyMoss。",
    sttEngine: "语音识别 (STT)",
    sttLanguage: "识别语言",
    ttsEngine: "语音播报 (TTS)",
    sttSystem: "系统原生（实时字幕）",
    ttsSystem: "系统朗读",
    sttKeyConfigured: "专用 STT Key 已配置",
    sttKeyPlaceholder: "可选：专用 STT API Key",
    ttsKeyConfigured: "专用 TTS Key 已配置",
    ttsKeyPlaceholder: "可选：专用 TTS Key（本地服务可留空）",
    startupStateTitle: "启动默认状态",
    startupStateSub: "自动监听采用本地 VAD 零 Token 守门（静默不耗费额度；蓝牙耳机可能切至通话音质）",
    startupStandby: "沉默等待",
    startupAutoListen: "自动音频监听",
    wakeWordTitle: "自动监听下需唤醒词",
    wakeWordSub: "未喊唤醒词的环境声本地丢弃不耗 LLM Token（推荐配合系统原生免费 STT）；唤醒后 30 秒内免唤醒连续对话",
    wakeWordsLabel: "自定义唤醒词（逗号分隔）",
    wakeWordsPlaceholder: "HeyMoss, 小墨, 黑墨, 墨斯, moss",
    outputModeSub: "默认静音；随时说「打开语音播报 / 别念了」或「读给我听」即可声控",
    replyVerbosityTitle: "回复风格",
    replyVerbositySub: "极简结果仅 1 句话确认不反问；静默执行完成纯动作时不弹窗",
    verbosityConcise: "极简结果",
    verbosityActionSilent: "静默执行",
    verbosityDetailed: "详细模式",
  },
  stage: {
    hardConfirmTitle: "不可逆外发操作 · 硬确认",
    pinHint: "固定常驻（暂停自动消失）",
    followUpPlaceholder: "继续对话或追问，回车发送…",
    readAloud: "朗读这条内容",
    stopReading: "停止朗读",
    scrollMoreHint: "↓ 向下滚动查看余下内容",
  },
  mcp: {
    title: "MCP 与技能",
    serverTitle: "MCP 扩展服务 (stdio)",
    namePlaceholder: "名称 (如 filesystem)",
    cmdPlaceholder: "命令 (如 npx)",
    argsPlaceholder: "参数",
    add: "添加",
    skillsTitle: "技能缓存 (0-Token)",
    noSkills: "完成可复用流程后将自动沉淀于此",
    replay: "回放",
    remove: "删除",
  },
  security: {
    title: "安全与隐私",
    permissionsTitle: "系统权限",
    allGranted: "全部就绪",
    missingCount: (n) => `待授权 ${n} 项`,
    granted: "已授权",
    notGranted: "未授权",
    osDefaultReady: "系统默认就绪",
    openSettings: "去设置 ↗",
    recheck: "重新检测",
    micPurpose: "实时语音输入",
    speechPurpose: "原生流式边说边出字",
    screenPurpose: "窗口标题与看屏感知",
    accessPurpose: "本机应用键鼠操控",
    grantTip: "勾完屏幕录制需重启应用生效；开发态请勾选启动它的终端/IDE。",
    approvalPolicyTitle: "操控审批策略",
    approvalPolicySub: "常规操控弹窗策略（外发与删除操作仍强制确认）",
    approvalAlwaysAsk: "每次询问",
    approvalAutoAllow: "总是允许",
    secretStorageTitle: "密钥存储方式",
    secretStorageSub: "默认本地加密库免系统密码弹窗，仅本机账户可读",
    secretLocalEncrypted: "本地加密库 (免弹窗)",
    secretSystemKeychain: "系统钥匙串",
    blacklistTitle: "隐私黑名单",
    blacklistPlaceholder: "应用名 (如 WeChat / 1Password)",
    add: "添加",
    auditTitle: "操作审计",
    refresh: "刷新",
    clear: "清空",
    noAudit: "暂无审计记录",
  },
  onboarding: {
    title: (step) => `初始化引导 (${step}/3)`,
    skip: "跳过",
    prev: "← 上一步",
    next: "下一步 →",
    saveAndTest: "保存并测试",
    checkConn: "检测连接",
    checking: "检测中...",
    clickToFinish: "点击预设完成",
    officeTitle: "办公静音",
    officeDesc: "仅文字静音 · 虚拟小窗 · 省流",
    balancedTitle: "全能均衡（推荐）",
    balancedDesc: "空间画布 · 连续对话 Live · 自动切换",
    voiceTitle: "语音伴侣",
    voiceDesc: "始终朗读 · 连续对话 Live · 自动切换",
  },
  orb: {
    approvalBadge: "高危参数审批",
    deny: "拒绝",
    approve: "放行",
    copy: "复制",
    close: "关闭气泡",
    dockMicStart: "实时语音 (Alt+Space)",
    dockMicStop: "停止语音",
    dockCommand: "快捷指令 (Cmd/Ctrl+Shift+Space)",
    dockPip: "画中画虚拟浏览器",
    dockSettings: "设置中心",
    dockStop: "硬件急停 (2×ESC)",
    ctxForm: "灵体形态",
    ctxClickToText: "单击灵体改用文字指令",
    ctxClickToVoice: "单击灵体改用语音对话",
    ctxAutoListenOn: "开启自动音频监听（0-Token 守门）",
    ctxAutoListenOff: "关闭自动音频监听（沉默等待）",
    ctxSilentOn: "关闭语音播报（仅文字静音）",
    ctxSilentOff: "开启语音播报",
    ctxPrivacyOn: "隐私暂停（闭眼休眠）",
    ctxPrivacyOff: "解除隐私休眠",
    ctxSettings: "打开设置中心...",
    steeredLabel: (txt) => `↪ 已插话转向：${txt}`,
    abortedLabel: "⏹ 已按指令中止",
    privacyLockedBody: "右键灵体可随时解除隐私锁定。",
    silentEnabledBody: "已关闭语音播报（仅文字投影）。",
    smartFollowBody: "已开启语音播报（说“别念了”随时关闭）。",
    privacyOnBody: "已进入隐私闭眼休眠，暂停感知。",
    privacyOffBody: "已恢复常规待机状态。",
    nativeAudioReadyBody: (secs) =>
      `✓ 原生麦克风与声波律动采集正常（已录 ${secs}s 16kHz WAV）。\n打开「设置 → 语音与灵体」，将 STT 切为 OpenAI / 硅基流动 SenseVoice / Groq 即可全链路语音对话。`,
    tooltip: "单击文字输入 · 双击语音对话 · 拖动移动 · 右键菜单",
    tooltipVoicePrimary: "单击语音对话 · 双击文字输入 · 拖动移动 · 右键菜单",
    finishVoice: "完成并发送语音",
    cancelVoice: "取消本次录音",
    thinkingLabel: "正在思考...",
    actingLabel: "正在执行...",
    stepsCompleted: (n) => `执行过程 (${n} 步)`,
    expandTrace: "展开完整过程",
    collapseTrace: "收起为单行",
    fixOpenModels: "配置模型密钥 →",
    fixOpenSecurity: "开启系统权限 →",
    noSpeechRetry: "未听到有效声音",
    retryVoice: "重试",
    liveEndedBody: "已结束连续对话",
    liveIdleSleepBody: "无人说话，已回到待机",
    wakeWordReady: "我在，请说…",
    autoListenOnBody: "已开启自动音频监听（本地 0-Token 守门）",
    autoListenOffBody: "已切回沉默等待状态",
  },
  commandBar: {
    placeholder: "告诉 HeyMoss 要做什么，或直接粘贴截图...",
    steerPlaceholder: "任务执行中 — 输入可实时插话转向，或输入「停下」立即中止...",
    modeAuto: "自动模式",
    modeHost: "仅本机",
    modeVirtual: "仅小窗",
    cycleModeHint: "点击切换本轮执行范围（也支持 /host、/virtual）",
    targetLocked: "隐私保护中",
    multiStep: "✓ 强制多步",
    singleStep: "⚡ 智能执行",
    send: "发送 ↵",
    steerSend: "↪ 插话转向 ↵",
    switchToVoice: "切换为语音输入 (Alt+Space)",
    close: "关闭 (ESC)",
  },
  pip: {
    titleClosed: "虚拟浏览器",
    titleRunning: "虚拟浏览器 · AI 运行中",
    titleTakeover: "虚拟浏览器 · 人工接管中",
    takeOver: "接管",
    handBack: "交回 AI",
    domPrune: "DOM 剪枝",
    saveSkill: "存技能",
    hide: "隐藏",
    close: "关闭",
    start: "启动",
    go: "前往",
    urlPlaceholder: "输入网址 (如 https://github.com/trending)...",
    readyTitle: "画中画虚拟工作区已就绪",
    readyDesc: "复用本机 Chrome/Edge 隔离运行，不抢占主屏鼠标。",
    backToView: "返回画面",
  },
};

const EN_US: UiMessages = {
  nav: {
    overview: "Overview",
    models: "Models",
    appearance: "Appearance",
    voice: "Voice & Input",
    automation: "Control & Tools",
    execution: "Execution & PiP",
    companion: "Voice & Companion",
    security: "Security & Privacy",
    onboardingBtn: "Setup Wizard",
  },
  overview: {
    title: "Overview",
    language: "Language",
    langAuto: "Auto",
    micPerm: "Microphone",
    speechPerm: "Speech Recognition",
    screenPerm: "Screen Recording",
    accessPerm: "Accessibility",
    ready: "Ready",
    granted: "Granted",
  },
  models: {
    title: "Models & Router",
    protocol: "Protocol",
    apiKeyOptional: "API Key (Optional)",
    apiKeyPlaceholderCustom: "API Key (optional for keyless endpoints)",
    apiKeyPlaceholder: (name) => `Enter ${name} API Key`,
    save: "Save",
    clear: "Clear",
    test: "Test",
    testing: "Testing...",
    fetchModels: "Fetch",
    fetchingModels: "Fetching...",
    filterModelsPlaceholder: "Filter model ID...",
    noModelsFound: "No models returned",
    keychainBadge: "Keychain",
    localVaultBadge: "Local Vault",
    keychainSaved: "Encrypted in Keychain",
    localVaultSaved: "Encrypted in Local Vault",
    notConfigured: "Not configured",
    notConfiguredCustom: "Optional (keyless allowed)",
    keylessLocal: "Keyless",
    tokenBudget: "Token Budget",
    regionDomestic: "CN",
    regionLocal: "Local",
    regionGlobal: "Global",
    regionCustom: "Custom",
    customName: "Custom",
    badgeKey: "API Key",
    badgeKeyless: "Keyless",
    badgeCustom: "Any Protocol",
    budgetEco: "Eco",
    budgetBalanced: "Balanced",
    budgetPerf: "Performance",
  },
  execution: {
    title: "Control & Tools",
    openPip: "Open Virtual PiP",
    modeSection: "Execution Mode",
    autoTitle: "Auto Switch",
    autoDesc: "Route native & virtual automatically",
    hostTitle: "Host Native",
    hostDesc: "Control local desktop directly",
    virtualTitle: "Virtual Stage PiP",
    virtualDesc: "Isolated browser, never steals cursor",
    micTrigger: "Voice Mode",
    orbClickTitle: "Single-Click Companion",
    orbClickSub: "Double-click switches to the other input mode",
    orbClickText: "Text Command Bar",
    orbClickVoice: "Voice Chat",
    ptt: "Push-to-Talk",
    toggle: "Single Turn",
    continuous: "Live Chat",
    actionOverlay: "Action Screen Overlay",
    actionOverlaySub: "Click ripples, keycaps, and edge glow",
    shortcuts: "Global Hotkeys",
    scCommand: "⌘⇧Space Command",
    scVoice: "⌥Space Voice",
    scCommandWin: "Ctrl+Shift+Space Command",
    scVoiceWin: "Alt+Space Voice",
    scStop: "2×ESC Stop",
  },
  companion: {
    title: "Voice & Companion",
    appearanceTitle: "Appearance",
    voiceTitle: "Voice & Input",
    formSection: "Companion Form",
    floatingSize: "Floating Size",
    sizePresets: ["XS", "S", "M", "L", "XL"],
    quickDockPlacement: "Hover Quick Dock",
    quickDockHidden: "Hidden",
    quickDockTop: "Top",
    quickDockBottom: "Bottom",
    voiceCapsulePlacement: "Voice Capsule",
    capsuleAuto: "Auto",
    capsuleTop: "Top",
    capsuleBottom: "Bottom",
    eyeTracking: "Eye Tracking",
    audioResonance: "Audio Resonance",
    outputMode: "Reply Speech",
    smartFollow: "On Voice Input",
    voiceFirst: "Always Speak",
    silentHud: "Silent Text",
    idleSleep: "Idle Sleep (5m)",
    bargeIn: "Barge-in Interruption",
    previewSpeak: "Test Voice",
    previewPhrase: "Hello, I am HeyMoss.",
    sttEngine: "Speech-to-Text (STT)",
    sttLanguage: "Recognition Language",
    ttsEngine: "Text-to-Speech (TTS)",
    sttSystem: "System Native (Live)",
    ttsSystem: "System Speech",
    sttKeyConfigured: "Dedicated STT Key saved",
    sttKeyPlaceholder: "Optional: Dedicated STT API Key",
    ttsKeyConfigured: "Dedicated TTS Key saved",
    ttsKeyPlaceholder: "Optional: Dedicated TTS Key (blank for local)",
    startupStateTitle: "Default Startup State",
    startupStateSub: "Auto Listen gates locally with 0-token VAD (Bluetooth headsets may switch to call audio)",
    startupStandby: "Standby",
    startupAutoListen: "Auto Listen",
    wakeWordTitle: "Require Wake Word in Auto Listen",
    wakeWordSub: "Discard ambient chatter locally with 0 LLM tokens (best with free OS native STT); stay awake 30s after wake word",
    wakeWordsLabel: "Custom Wake Words (comma-separated)",
    wakeWordsPlaceholder: "HeyMoss, moss",
    outputModeSub: "Muted by default; say 'turn on voice', 'stop speaking', or 'read aloud' anytime",
    replyVerbosityTitle: "Reply Style",
    replyVerbositySub: "Concise replies in 1 crisp line with no nagging follow-ups; Action Silent skips popups on pure actions",
    verbosityConcise: "Concise",
    verbosityActionSilent: "Action Silent",
    verbosityDetailed: "Detailed",
  },
  stage: {
    hardConfirmTitle: "Irreversible External Action · Hard Confirm",
    pinHint: "Pin to keep visible",
    followUpPlaceholder: "Continue conversation, press Enter…",
    readAloud: "Read aloud",
    stopReading: "Stop reading",
    scrollMoreHint: "↓ Scroll for more",
  },
  mcp: {
    title: "MCP & Skills",
    serverTitle: "MCP Server (stdio)",
    namePlaceholder: "Name (e.g. filesystem)",
    cmdPlaceholder: "Command (e.g. npx)",
    argsPlaceholder: "Args",
    add: "Add",
    skillsTitle: "Cached Skills (0-Token)",
    noSkills: "Reusable workflows will be cached here automatically",
    replay: "Replay",
    remove: "Delete",
  },
  security: {
    title: "Security & Privacy",
    permissionsTitle: "System Permissions",
    allGranted: "All Ready",
    missingCount: (n) => `${n} Required`,
    granted: "Granted",
    notGranted: "Not Granted",
    osDefaultReady: "OS Ready",
    openSettings: "Open Settings ↗",
    recheck: "Recheck",
    micPurpose: "Live voice input",
    speechPurpose: "Live streaming transcription",
    screenPurpose: "Window titles & screen view",
    accessPurpose: "Native app control",
    grantTip: "Screen Recording takes effect after relaunch; in dev mode also grant your terminal/IDE.",
    approvalPolicyTitle: "Action Approval",
    approvalPolicySub: "Routine action prompt policy (send/delete always require hard confirm)",
    approvalAlwaysAsk: "Always Ask",
    approvalAutoAllow: "Always Allow",
    secretStorageTitle: "Secret Storage",
    secretStorageSub: "Zero-prompt encrypted local vault bound to this device/account",
    secretLocalEncrypted: "Local Vault (No Prompt)",
    secretSystemKeychain: "System Keychain",
    blacklistTitle: "Privacy Blacklist",
    blacklistPlaceholder: "App name (e.g. 1Password)",
    add: "Add",
    auditTitle: "Action Audit",
    refresh: "Refresh",
    clear: "Clear",
    noAudit: "No audit logs",
  },
  onboarding: {
    title: (step) => `Setup (${step}/3)`,
    skip: "Skip",
    prev: "← Back",
    next: "Next →",
    saveAndTest: "Save & Test",
    checkConn: "Check",
    checking: "Checking...",
    clickToFinish: "Pick a preset to finish",
    officeTitle: "Quiet Office",
    officeDesc: "Silent Text · Virtual PiP · Eco",
    balancedTitle: "Balanced (Recommended)",
    balancedDesc: "Ambient Canvas · Live Chat · Auto",
    voiceTitle: "Voice Companion",
    voiceDesc: "Always Speak · Live Chat · Auto",
  },
  orb: {
    approvalBadge: "Approval Required",
    deny: "Deny",
    approve: "Approve",
    copy: "Copy",
    close: "Close",
    dockMicStart: "Voice (Alt+Space)",
    dockMicStop: "Stop Voice",
    dockCommand: "Command Bar (Cmd/Ctrl+Shift+Space)",
    dockPip: "Virtual Browser PiP",
    dockSettings: "Settings",
    dockStop: "Emergency Stop (2×ESC)",
    ctxForm: "Companion Form",
    ctxClickToText: "Click Companion → Text Bar",
    ctxClickToVoice: "Click Companion → Voice",
    ctxAutoListenOn: "Enable Auto Listen (0-Token VAD)",
    ctxAutoListenOff: "Disable Auto Listen (Standby)",
    ctxSilentOn: "Mute Voice Replies (Text Only)",
    ctxSilentOff: "Enable Voice Replies",
    ctxPrivacyOn: "Privacy Sleep",
    ctxPrivacyOff: "Unlock Privacy",
    ctxSettings: "Open Settings...",
    steeredLabel: (txt) => `↪ Steered: ${txt}`,
    abortedLabel: "⏹ Stopped by instruction",
    privacyLockedBody: "Right-click companion to unlock.",
    silentEnabledBody: "Voice replies muted (text projection only).",
    smartFollowBody: "Voice replies enabled (say 'stop speaking' to mute).",
    privacyOnBody: "Privacy sleep enabled.",
    privacyOffBody: "Returned to Idle.",
    nativeAudioReadyBody: (secs) =>
      `✓ Native mic & spectrum verified (${secs}s 16kHz WAV).\nOpen Settings → Voice & Companion and switch STT to OpenAI / SenseVoice / Groq for full voice chat.`,
    tooltip: "Click for text · Double-click for voice · Drag to move · Right-click menu",
    tooltipVoicePrimary: "Click for voice · Double-click for text · Drag to move · Right-click menu",
    finishVoice: "Finish & send voice",
    cancelVoice: "Cancel recording",
    thinkingLabel: "Thinking...",
    actingLabel: "Executing...",
    stepsCompleted: (n) => `Trace (${n} steps)`,
    expandTrace: "Expand trace",
    collapseTrace: "Collapse",
    fixOpenModels: "Model & Key Settings →",
    fixOpenSecurity: "Open Permissions →",
    noSpeechRetry: "No speech detected",
    retryVoice: "Retry",
    liveEndedBody: "Live voice ended",
    liveIdleSleepBody: "No voice detected · back to idle",
    wakeWordReady: "Listening…",
    autoListenOnBody: "Auto Listen enabled (local 0-token VAD gate)",
    autoListenOffBody: "Switched back to Standby",
  },
  commandBar: {
    placeholder: "Ask HeyMoss anything, or paste a screenshot...",
    steerPlaceholder: "Task running — type to steer live or say 'stop' to abort...",
    modeAuto: "Auto",
    modeHost: "Host Only",
    modeVirtual: "Virtual PiP",
    cycleModeHint: "Click to cycle execution scope (/host, /virtual)",
    targetLocked: "Privacy Locked",
    multiStep: "✓ Force Multi-Step",
    singleStep: "⚡ Smart Auto",
    send: "Send ↵",
    steerSend: "↪ Steer ↵",
    switchToVoice: "Switch to voice input (Alt+Space)",
    close: "Close (ESC)",
  },
  pip: {
    titleClosed: "Virtual Browser",
    titleRunning: "Virtual Browser · Agent Running",
    titleTakeover: "Virtual Browser · Take Over",
    takeOver: "Take Over",
    handBack: "Hand Back",
    domPrune: "DOM Tree",
    saveSkill: "Save Skill",
    hide: "Hide",
    close: "Close",
    start: "Start",
    go: "Go",
    urlPlaceholder: "Enter URL (e.g. https://github.com/trending)...",
    readyTitle: "Virtual Stage Ready",
    readyDesc: "Isolated Chrome/Edge browser that never steals your cursor.",
    backToView: "Live View",
  },
};

const JA_JP: UiMessages = {
  nav: {
    overview: "概要",
    models: "モデル",
    appearance: "外観とウィジェット",
    voice: "音声と入力",
    automation: "操作と拡張",
    execution: "操作と仮想ウィンドウ",
    companion: "音声とコンパニオン",
    security: "セキュリティ",
    onboardingBtn: "初期設定",
  },
  overview: {
    title: "概要",
    language: "表示言語",
    langAuto: "自動",
    micPerm: "マイク権限",
    speechPerm: "音声認識権限",
    screenPerm: "画面収録",
    accessPerm: "アクセシビリティ",
    ready: "準備完了",
    granted: "許可済み",
  },
  models: {
    title: "モデルとルーティング",
    protocol: "プロトコル",
    apiKeyOptional: "API Key（任意）",
    apiKeyPlaceholderCustom: "API Key（認証不要なら空欄可）",
    apiKeyPlaceholder: (name) => `${name} API Key を入力`,
    save: "保存",
    clear: "削除",
    test: "テスト",
    testing: "テスト中...",
    fetchModels: "一覧取得",
    fetchingModels: "取得中...",
    filterModelsPlaceholder: "モデル ID で絞り込み...",
    noModelsFound: "モデルが見つかりません",
    keychainBadge: "キーチェーン",
    localVaultBadge: "ローカル暗号化",
    keychainSaved: "キーチェーン保存済み",
    localVaultSaved: "ローカル暗号化保存済み",
    notConfigured: "未設定",
    notConfiguredCustom: "未設定（認証不要なら空欄可）",
    keylessLocal: "キー不要",
    tokenBudget: "トークン予算",
    regionDomestic: "中国",
    regionLocal: "ローカル",
    regionGlobal: "グローバル",
    regionCustom: "カスタム",
    customName: "カスタム",
    badgeKey: "キー必要",
    badgeKeyless: "キー不要",
    badgeCustom: "プロトコル選択",
    budgetEco: "省エネ",
    budgetBalanced: "バランス",
    budgetPerf: "高性能",
  },
  execution: {
    title: "操作と拡張",
    openPip: "仮想 PiP を開く",
    modeSection: "実行モード",
    autoTitle: "自動切替",
    autoDesc: "ネイティブと仮想を自動選択",
    hostTitle: "ホストネイティブ",
    hostDesc: "デスクトップを直接操作",
    virtualTitle: "仮想ステージ PiP",
    virtualDesc: "マウスを奪わず独立実行",
    micTrigger: "音声モード",
    orbClickTitle: "クリック時の動作",
    orbClickSub: "ダブルクリックでもう一方を起動",
    orbClickText: "テキスト入力",
    orbClickVoice: "音声対話",
    ptt: "長押し通話",
    toggle: "単発自動",
    continuous: "連続対話 Live",
    actionOverlay: "画面操作オーバーレイ",
    actionOverlaySub: "波紋・キーキャップ・操作光輪を表示",
    shortcuts: "ショートカット",
    scCommand: "⌘⇧Space コマンド",
    scVoice: "⌥Space 音声",
    scCommandWin: "Ctrl+Shift+Space コマンド",
    scVoiceWin: "Alt+Space 音声",
    scStop: "2×ESC 緊急停止",
  },
  companion: {
    title: "音声とコンパニオン",
    appearanceTitle: "外観とウィジェット",
    voiceTitle: "音声と入力",
    formSection: "外観スタイル",
    floatingSize: "表示サイズ",
    sizePresets: ["極小", "小", "中", "大", "特大"],
    quickDockPlacement: "ホバークイックバー",
    quickDockHidden: "非表示",
    quickDockTop: "上",
    quickDockBottom: "下",
    voiceCapsulePlacement: "音声認識カプセル",
    capsuleAuto: "自動",
    capsuleTop: "上",
    capsuleBottom: "下",
    eyeTracking: "視線追従",
    audioResonance: "音声波紋連動",
    outputMode: "応答の読み上げ",
    smartFollow: "音声入力時のみ",
    voiceFirst: "常に読み上げ",
    silentHud: "テキストのみ",
    idleSleep: "待機スリープ (5分)",
    bargeIn: "割り込み発話",
    previewSpeak: "音声テスト",
    previewPhrase: "こんにちは、HeyMoss です。",
    sttEngine: "音声認識 (STT)",
    sttLanguage: "認識言語",
    ttsEngine: "音声合成 (TTS)",
    sttSystem: "OS 標準（リアルタイム）",
    ttsSystem: "システム音声",
    sttKeyConfigured: "専用 STT キー保存済み",
    sttKeyPlaceholder: "任意：専用 STT API Key",
    ttsKeyConfigured: "専用 TTS キー保存済み",
    ttsKeyPlaceholder: "任意：専用 TTS API Key（ローカルは空欄）",
    startupStateTitle: "起動時の既定状態",
    startupStateSub: "自動待機はローカル VAD で無音時 0 トークン（Bluetooth は通話音質になる場合があります）",
    startupStandby: "サイレント待機",
    startupAutoListen: "自動音声待機",
    wakeWordTitle: "自動待機時にウェイクワード必須",
    wakeWordSub: "呼びかけ以外の周囲音をローカル破棄（OS 標準 STT 推奨・起動後 30 秒間は連続会話可能）",
    wakeWordsLabel: "ウェイクワード（カンマ区切り）",
    wakeWordsPlaceholder: "HeyMoss, moss",
    outputModeSub: "既定は静音；「音声モード」「静かに」などでいつでも声で切替可能",
    replyVerbosityTitle: "応答スタイル",
    replyVerbositySub: "簡潔は余計な確認質問なしで要点のみ；サイレント実行は操作完了時にポップアップ非表示",
    verbosityConcise: "簡潔",
    verbosityActionSilent: "サイレント実行",
    verbosityDetailed: "詳細",
  },
  stage: {
    hardConfirmTitle: "外部送信・削除操作 · 必須確認",
    pinHint: "ピン留め（自動消去を停止）",
    followUpPlaceholder: "続けて入力、Enter で送信…",
    readAloud: "読み上げる",
    stopReading: "読み上げを停止",
    scrollMoreHint: "↓ 下にスクロールして続きを表示",
  },
  mcp: {
    title: "MCP とスキル",
    serverTitle: "MCP サーバー (stdio)",
    namePlaceholder: "名前 (例: filesystem)",
    cmdPlaceholder: "コマンド (例: npx)",
    argsPlaceholder: "引数",
    add: "追加",
    skillsTitle: "スキルキャッシュ (0-Token)",
    noSkills: "再利用可能な手順が自動で保存されます",
    replay: "再生",
    remove: "削除",
  },
  security: {
    title: "セキュリティ",
    permissionsTitle: "システム権限",
    allGranted: "すべて許可済み",
    missingCount: (n) => `未許可 ${n} 件`,
    granted: "許可済み",
    notGranted: "未許可",
    osDefaultReady: "OS 標準で有効",
    openSettings: "設定を開く ↗",
    recheck: "再確認",
    micPurpose: "リアルタイム音声入力",
    speechPurpose: "OS 標準リアルタイム文字起こし",
    screenPurpose: "ウィンドウ取得と画面確認",
    accessPurpose: "ネイティブアプリ操作",
    grantTip: "画面収録は再起動後に反映されます。開発時は起動元のターミナル/IDEも許可してください。",
    approvalPolicyTitle: "操作の承認ポリシー",
    approvalPolicySub: "通常操作の確認設定（送信・削除は常に確認）",
    approvalAlwaysAsk: "毎回確認",
    approvalAutoAllow: "常に許可",
    secretStorageTitle: "キー保管方式",
    secretStorageSub: "既定のローカル暗号化ボールトはポップアップなしで安全に保管",
    secretLocalEncrypted: "ローカル暗号化 (推奨)",
    secretSystemKeychain: "システムキーチェーン",
    blacklistTitle: "プライバシー保護対象",
    blacklistPlaceholder: "アプリ名 (例: 1Password)",
    add: "追加",
    auditTitle: "操作監査ログ",
    refresh: "更新",
    clear: "消去",
    noAudit: "監査ログなし",
  },
  onboarding: {
    title: (step) => `初期設定 (${step}/3)`,
    skip: "スキップ",
    prev: "← 戻る",
    next: "次へ →",
    saveAndTest: "保存してテスト",
    checkConn: "接続確認",
    checking: "確認中...",
    clickToFinish: "プリセットを選択して完了",
    officeTitle: "静音オフィス",
    officeDesc: "テキストのみ · 仮想 PiP · 省エネ",
    balancedTitle: "バランス（推奨）",
    balancedDesc: "空間キャンバス · 連続対話 Live · 自動",
    voiceTitle: "音声中心",
    voiceDesc: "常に読み上げ · 連続対話 Live · 自動",
  },
  orb: {
    approvalBadge: "操作承認",
    deny: "拒否",
    approve: "許可",
    copy: "コピー",
    close: "閉じる",
    dockMicStart: "音声入力 (Alt+Space)",
    dockMicStop: "停止",
    dockCommand: "コマンドバー (Cmd/Ctrl+Shift+Space)",
    dockPip: "仮想ブラウザ PiP",
    dockSettings: "設定",
    dockStop: "緊急停止 (2×ESC)",
    ctxForm: "外観切替",
    ctxClickToText: "クリックをテキスト入力へ",
    ctxClickToVoice: "クリックを音声対話へ",
    ctxAutoListenOn: "自動音声待機を有効化 (0-Token)",
    ctxAutoListenOff: "自動音声待機を停止 (サイレント待機)",
    ctxSilentOn: "音声読み上げをオフ（テキストのみ）",
    ctxSilentOff: "音声読み上げをオン",
    ctxPrivacyOn: "プライバシースリープ",
    ctxPrivacyOff: "プライバシー解除",
    ctxSettings: "設定を開く...",
    steeredLabel: (txt) => `↪ 軌道修正：${txt}`,
    abortedLabel: "⏹ 指示により中断",
    privacyLockedBody: "右クリックでいつでも解除できます。",
    silentEnabledBody: "音声読み上げをオフにしました。",
    smartFollowBody: "音声読み上げをオンにしました。",
    privacyOnBody: "スリープ状態にしました。",
    privacyOffBody: "待機状態に戻りました。",
    nativeAudioReadyBody: (secs) =>
      `✓ ネイティブマイク収音OK（${secs}秒 16kHz WAV）。\n「設定 → 音声とコンパニオン」で STT を OpenAI / SenseVoice / Groq に切り替えると音声対話が使えます。`,
    tooltip: "クリックで入力 · ダブルクリックで音声 · ドラッグで移動 · 右クリック",
    tooltipVoicePrimary: "クリックで音声 · ダブルクリックで入力 · ドラッグで移動 · 右クリック",
    finishVoice: "録音終了して送信",
    cancelVoice: "録音をキャンセル",
    thinkingLabel: "思考中...",
    actingLabel: "実行中...",
    stepsCompleted: (n) => `実行ログ (${n} 件)`,
    expandTrace: "詳細を展開",
    collapseTrace: "1行に折りたたむ",
    fixOpenModels: "モデル設定を開く →",
    fixOpenSecurity: "権限設定を開く →",
    noSpeechRetry: "音声が検出されませんでした",
    retryVoice: "再試行",
    liveEndedBody: "連続対話を終了しました",
    liveIdleSleepBody: "無音のため待機に戻りました",
    wakeWordReady: "はい、どうぞ…",
    autoListenOnBody: "自動音声待機を有効化しました（ローカル 0-Token）",
    autoListenOffBody: "サイレント待機に切り替えました",
  },
  commandBar: {
    placeholder: "HeyMoss に指示する、または画像を貼り付け...",
    steerPlaceholder: "実行中 — 入力して即座に軌道修正、または「止めて」で中断...",
    modeAuto: "自動",
    modeHost: "ローカルのみ",
    modeVirtual: "仮想 PiP",
    cycleModeHint: "クリックで実行範囲を切替 (/host, /virtual)",
    targetLocked: "プライバシー保護",
    multiStep: "✓ マルチ手順",
    singleStep: "⚡ スマート実行",
    send: "送信 ↵",
    steerSend: "↪ 軌道修正 ↵",
    switchToVoice: "音声入力に切替 (Alt+Space)",
    close: "閉じる (ESC)",
  },
  pip: {
    titleClosed: "仮想ブラウザ",
    titleRunning: "仮想ブラウザ · AI 実行中",
    titleTakeover: "仮想ブラウザ · 手動操作中",
    takeOver: "手動操作",
    handBack: "AI に戻す",
    domPrune: "DOM 構造",
    saveSkill: "スキル保存",
    hide: "隠す",
    close: "閉じる",
    start: "起動",
    go: "移動",
    urlPlaceholder: "URL を入力...",
    readyTitle: "仮想ブラウザ準備完了",
    readyDesc: "カーソルを奪わず独立して動作します。",
    backToView: "画面へ戻る",
  },
};

export function getMessages(pref?: AppLanguage | string): UiMessages {
  const locale = resolveLocale(pref);
  if (locale === "en-US") return EN_US;
  if (locale === "ja-JP") return JA_JP;
  return ZH_CN;
}
