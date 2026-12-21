import type { AppLanguage } from "@heymoss/shared";

export type ResolvedLocale =
  | "en-US"
  | "zh-CN"
  | "zh-TW"
  | "ja-JP"
  | "ko-KR"
  | "es-ES"
  | "fr-FR"
  | "de-DE"
  | "pt-BR"
  | "ru-RU"
  | "ar-SA";

export const SUPPORTED_LOCALES: ReadonlyArray<{
  code: ResolvedLocale;
  nativeLabel: string;
}> = [
  { code: "en-US", nativeLabel: "English" },
  { code: "zh-CN", nativeLabel: "简体中文" },
  { code: "zh-TW", nativeLabel: "繁體中文" },
  { code: "ja-JP", nativeLabel: "日本語" },
  { code: "ko-KR", nativeLabel: "한국어" },
  { code: "es-ES", nativeLabel: "Español" },
  { code: "fr-FR", nativeLabel: "Français" },
  { code: "de-DE", nativeLabel: "Deutsch" },
  { code: "pt-BR", nativeLabel: "Português" },
  { code: "ru-RU", nativeLabel: "Русский" },
  { code: "ar-SA", nativeLabel: "العربية" },
];

const SUPPORTED_SET = new Set<string>(SUPPORTED_LOCALES.map((l) => l.code));

export function isRtlLocale(locale: ResolvedLocale): boolean {
  return locale === "ar-SA";
}

export function resolveLocale(pref?: AppLanguage | string): ResolvedLocale {
  if (pref && SUPPORTED_SET.has(pref)) {
    return pref as ResolvedLocale;
  }
  if (pref === "auto") {
    const nav =
      typeof navigator !== "undefined" ? navigator.language.toLowerCase() : "";
    if (nav.startsWith("zh-tw") || nav.startsWith("zh-hk") || nav.startsWith("zh-hant")) {
      return "zh-TW";
    }
    if (nav.startsWith("zh")) return "zh-CN";
    if (nav.startsWith("ja")) return "ja-JP";
    if (nav.startsWith("ko")) return "ko-KR";
    if (nav.startsWith("es")) return "es-ES";
    if (nav.startsWith("fr")) return "fr-FR";
    if (nav.startsWith("de")) return "de-DE";
    if (nav.startsWith("pt")) return "pt-BR";
    if (nav.startsWith("ru")) return "ru-RU";
    if (nav.startsWith("ar")) return "ar-SA";
    return "en-US";
  }
  // International default fallback: English
  return "en-US";
}

export function applyDocumentLocale(pref?: AppLanguage | string): ResolvedLocale {
  const resolved = resolveLocale(pref);
  if (typeof document !== "undefined") {
    document.documentElement.lang = resolved;
    document.documentElement.dir = isRtlLocale(resolved) ? "rtl" : "ltr";
  }
  return resolved;
}

export function resolveEffectiveSttLanguage(
  sttLanguage: string | undefined,
  uiLanguage?: AppLanguage | string,
): string {
  const raw = (sttLanguage ?? "").trim();
  if (raw && raw.toLowerCase() !== "auto") {
    return raw;
  }
  return resolveLocale(uiLanguage);
}

export interface UiMessages {
  nav: {
    models: string;
    appearance: string;
    voice: string;
    automation: string;
    memory: string;
    security: string;
    onboardingBtn: string;
    checkUpdates: string;
    checkingUpdates: string;
    upToDate: (version: string) => string;
    updateAvailable: (version: string) => string;
    updateCheckFailed: string;
  };
  overview: {
    language: string;
    langAuto: string;
    micPerm: string;
    speechPerm: string;
    screenPerm: string;
    accessPerm: string;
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
    thinkingLevel: string;
    thinkingLevelSub: string;
    savedModelsTitle: string;
    addModel: string;
    newModelTitle: string;
    editModelTitle: string;
    profileNameLabel: string;
    profileNamePlaceholder: string;
    providerPresetLabel: string;
    activeBadge: string;
    useModel: string;
    edit: string;
    duplicate: string;
    delete: string;
    confirmDelete: string;
    cancel: string;
    saveProfile: string;
    saveAndActivate: string;
    setActiveAfterSave: string;
    keyKeepExistingPlaceholder: string;
    keyWillBeCleared: string;
    profileSavedToast: (name: string) => string;
    profileActivatedToast: (name: string) => string;
    profileDeletedToast: (name: string) => string;
    profileNameRequired: string;
    modelIdRequired: string;
    invalidBaseUrl: string;
    keyPendingSave: string;
    emptySavedList: string;
  };
  usage: {
    title: string;
    today: string;
    thisWeek: string;
    thisMonth: string;
    allTime: string;
    inputShort: string;
    outputShort: string;
    cachedShort: string;
    cacheHitRate: (pct: number) => string;
    zeroTokenSaved: (count: number) => string;
    requestsCount: (count: number) => string;
    last7Days: string;
    byModel: string;
    noUsageYet: string;
    reset: string;
    confirmReset: string;
    resetDoneToast: string;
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
    appearanceTitle: string;
    voiceTitle: string;
    formSection: string;
    themeCatAll: string;
    themeCatCreature: string;
    themeCatClassic: string;
    themeCatSciFi: string;
    themeCatLight: string;
    themeCatEastern: string;
    themeCatWestern: string;
    themeCatMiddleEastern: string;
    themeCatCharacter: string;
    currentFormLabel: string;
    browseAllThemes: (count: number) => string;
    themeGalleryTitle: string;
    themeSearchPlaceholder: string;
    themeNoResults: string;
    themeQuickPicks: string;
    themeActiveBadge: string;
    themeApplyDone: string;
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
    outputMode: string;
    outputModeSub: string;
    smartFollow: string;
    voiceFirst: string;
    silentHud: string;
    idleSleep: string;
    bargeIn: string;
    previewSpeak: string;
    previewPhrase: string;
    sttEngine: string;
    sttLanguage: string;
    sttLanguageAuto: string;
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
    echoCancellationTitle: string;
    echoCancellationSub: string;
    pauseOnMediaTitle: string;
    pauseOnMediaSub: string;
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
    openHistory: string;
  };
  memory: {
    title: string;
    memoriesSection: string;
    memoriesSub: string;
    addPlaceholder: string;
    addBtn: string;
    catPreference: string;
    catProfile: string;
    catWorkflow: string;
    catEnvironment: string;
    noMemories: string;
    memorySavedToast: string;
    memoryDeletedToast: string;
    historySection: string;
    searchPlaceholder: string;
    clearHistory: string;
    confirmClear: string;
    noHistory: string;
    historyClearedToast: string;
    copiedToast: string;
    roleUser: string;
    roleAssistant: string;
  };
  mcp: {
    serverTitle: string;
    presetsTitle: string;
    presetAddedToast: (name: string) => string;
    namePlaceholder: string;
    cmdPlaceholder: string;
    argsPlaceholder: string;
    add: string;
    testHealth: string;
    testingHealth: string;
    healthOk: (count: number, ms: number) => string;
    healthFail: string;
    skillsTitle: string;
    autoSkillBadge: string;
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
    visionShieldTitle: string;
    visionShieldSub: string;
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
    ctxAutoListenOn: string;
    ctxAutoListenOff: string;
    ctxSilentOn: string;
    ctxSilentOff: string;
    ctxVisionShieldOn: string;
    ctxVisionShieldOff: string;
    ctxPrivacyOn: string;
    ctxPrivacyOff: string;
    ctxHistory: string;
    ctxSettings: string;
    ctxQuit: string;
    ctxSwitchModel: string;
    ctxManageModels: string;
    ctxBack: string;
    modelSwitchedBody: (name: string) => string;
    steeredLabel: (text: string) => string;
    abortedLabel: string;
    privacyLockedBody: string;
    silentEnabledBody: string;
    smartFollowBody: string;
    visionShieldOnBody: string;
    visionShieldOffBody: string;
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
    targetLocked: string;
    send: string;
    steerSend: string;
    switchToVoice: string;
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
    loadingUrl: (url: string) => string;
    startFailed: (err: string) => string;
    runningDesc: string;
    navigatedTo: (url: string) => string;
    takeoverOn: string;
    takeoverOff: string;
    domPruned: (nodes: number, tokens: number) => string;
    savedSkill: (host: string) => string;
  };
  voiceRuntime: {
    recognizing: string;
    transcribingCloud: string;
    browserMicUnsupported: string;
    micAccessFailed: (detail: string) => string;
    systemSttError: (detail: string) => string;
  };
}
