import {
  isVoiceSessionEndPhrase,
  type ExecutionMode,
  type OutputMode,
  type ReplyVerbosity,
} from "@heymoss/shared";

export type Tier0Action =
  | {
      kind: "set_output_mode";
      mode: OutputMode;
      reply: string;
    }
  | {
      kind: "set_reply_verbosity";
      verbosity: ReplyVerbosity;
      reply: string;
    }
  | {
      kind: "set_execution_mode";
      mode: ExecutionMode;
      reply: string;
    }
  | {
      kind: "open_app";
      appName: string;
      reply: string;
    }
  | {
      kind: "end_voice_session";
      reply: string;
    }
  | {
      kind: "local_time";
      reply: string;
    };

export interface Tier0Match {
  ruleId: string;
  actionLabel: string;
  action: Tier0Action;
  latencyMs: number;
}

const APP_ALIASES: Record<string, string> = {
  计算器: "Calculator",
  calculator: "Calculator",
  终端: "Terminal",
  terminal: "Terminal",
  微信: "WeChat",
  wechat: "WeChat",
  浏览器: "Google Chrome",
  谷歌浏览器: "Google Chrome",
  "google chrome": "Google Chrome",
  chrome: "Google Chrome",
  chrome浏览器: "Google Chrome",
  safari: "Safari",
  safari浏览器: "Safari",
  备忘录: "Notes",
  notes: "Notes",
  记事本: "Notepad",
  notepad: "Notepad",
  访达: "Finder",
  finder: "Finder",
  系统设置: "System Settings",
  设置: "System Settings",
  音乐: "Music",
  music: "Music",
  网易云音乐: "NeteaseMusic",
  邮件: "Mail",
  mail: "Mail",
  日历: "Calendar",
  calendar: "Calendar",
  飞书: "Lark",
  钉钉: "DingTalk",
  企业微信: "WeCom",
  cursor: "Cursor",
  "vs code": "Visual Studio Code",
  vscode: "Visual Studio Code",
};

const NON_LOCAL_APP_TARGET_PATTERN =
  /(https?:\/\/|www\.|\.[a-z]{2,6}(\/|$)|网页|网站|网址|链接|新闻|页面|看看|查一下|搜索|然后|并且|并|再|新建|创建|添加|写|输[入出]|记[一录下]|发[送个条给]|按|点击|保存|复制|粘贴|删除|里|中的|文件|目录|\/)/i;

interface Tier0Copy {
  endSession: string;
  silentOn: string;
  voiceOn: string;
  smartFollow: string;
  verbSilent: string;
  verbConcise: string;
  verbDetailed: string;
  execVirtual: string;
  execHost: string;
  execAuto: string;
  timePrefix: string;
  launched: (app: string) => string;
}

const TIER0_COPY: Record<string, Tier0Copy> = {
  "en-US": {
    endSession: "Standing by. Call me anytime.",
    silentOn: "✓ Voice replies muted",
    voiceOn: "Voice replies are now enabled.",
    smartFollow: "✓ Speak on voice input enabled",
    verbSilent: "✓ Switched to Action Silent",
    verbConcise: "✓ Switched to Concise",
    verbDetailed: "✓ Switched to Detailed",
    execVirtual: "✓ Execution: Virtual PiP",
    execHost: "✓ Execution: Host Native",
    execAuto: "✓ Execution: Auto",
    timePrefix: "Local time: ",
    launched: (app) => `✓ Launched ${app}`,
  },
  "zh-CN": {
    endSession: "好的，先退回待机，随时叫我。",
    silentOn: "✓ 已关闭语音播报",
    voiceOn: "好的，语音播报已打开。",
    smartFollow: "✓ 已切换为「语音提问时朗读」",
    verbSilent: "✓ 已切换为「静默执行」",
    verbConcise: "✓ 已切换为「极简结果」",
    verbDetailed: "✓ 已切换为「详细模式」",
    execVirtual: "✓ 执行模式已切为「仅虚拟小窗」",
    execHost: "✓ 执行模式已切为「本机原生操控」",
    execAuto: "✓ 执行模式已切为「自动模式」",
    timePrefix: "当前时间：",
    launched: (app) => `✓ 已启动 ${app}`,
  },
  "zh-TW": {
    endSession: "好的，先回到待機，隨時叫我。",
    silentOn: "✓ 已關閉語音播報",
    voiceOn: "好的，語音播報已開啟。",
    smartFollow: "✓ 已切換為「語音提問時朗讀」",
    verbSilent: "✓ 已切換為「靜默執行」",
    verbConcise: "✓ 已切換為「極簡結果」",
    verbDetailed: "✓ 已切換為「詳細模式」",
    execVirtual: "✓ 執行模式已切為「僅虛擬視窗」",
    execHost: "✓ 執行模式已切為「本機原生操控」",
    execAuto: "✓ 執行模式已切為「自動模式」",
    timePrefix: "目前時間：",
    launched: (app) => `✓ 已啟動 ${app}`,
  },
  "ja-JP": {
    endSession: "待機に戻ります。いつでもどうぞ。",
    silentOn: "✓ 音声読み上げをオフにしました",
    voiceOn: "音声読み上げをオンにしました。",
    smartFollow: "✓ 音声入力時のみ読み上げに設定",
    verbSilent: "✓ サイレント実行に切替",
    verbConcise: "✓ 簡潔モードに切替",
    verbDetailed: "✓ 詳細モードに切替",
    execVirtual: "✓ 実行モード：仮想 PiP",
    execHost: "✓ 実行モード：ローカルのみ",
    execAuto: "✓ 実行モード：自動",
    timePrefix: "現在時刻：",
    launched: (app) => `✓ ${app} を起動しました`,
  },
  "ko-KR": {
    endSession: "대기 상태로 돌아갑니다.",
    silentOn: "✓ 음성 안내를 껐습니다",
    voiceOn: "음성 안내를 켰습니다.",
    smartFollow: "✓ 음성 입력 시에만 읽기",
    verbSilent: "✓ 무음 실행 모드로 전환",
    verbConcise: "✓ 간결 모드로 전환",
    verbDetailed: "✓ 상세 모드로 전환",
    execVirtual: "✓ 실행 모드: 가상 PiP",
    execHost: "✓ 실행 모드: 로컬 전용",
    execAuto: "✓ 실행 모드: 자동",
    timePrefix: "현재 시각: ",
    launched: (app) => `✓ ${app} 실행됨`,
  },
  "es-ES": {
    endSession: "En espera. Llámame cuando quieras.",
    silentOn: "✓ Respuestas de voz silenciadas",
    voiceOn: "Respuestas de voz activadas.",
    smartFollow: "✓ Hablar solo tras entrada de voz",
    verbSilent: "✓ Modo acción silenciosa",
    verbConcise: "✓ Modo conciso",
    verbDetailed: "✓ Modo detallado",
    execVirtual: "✓ Ejecución: PiP virtual",
    execHost: "✓ Ejecución: Nativo",
    execAuto: "✓ Ejecución: Automático",
    timePrefix: "Hora local: ",
    launched: (app) => `✓ ${app} iniciado`,
  },
  "fr-FR": {
    endSession: "En veille. Appelez-moi quand vous voulez.",
    silentOn: "✓ Réponses vocales coupées",
    voiceOn: "Les réponses vocales sont activées.",
    smartFollow: "✓ Lecture vocale sur commande vocale",
    verbSilent: "✓ Mode exécution silencieuse",
    verbConcise: "✓ Mode concis",
    verbDetailed: "✓ Mode détaillé",
    execVirtual: "✓ Exécution : PiP virtuel",
    execHost: "✓ Exécution : Natif",
    execAuto: "✓ Exécution : Automatique",
    timePrefix: "Heure locale : ",
    launched: (app) => `✓ ${app} lancé`,
  },
  "de-DE": {
    endSession: "Im Standby. Sag einfach Bescheid.",
    silentOn: "✓ Sprachausgabe stummgeschaltet",
    voiceOn: "Sprachausgabe ist jetzt aktiviert.",
    smartFollow: "✓ Nur bei Spracheingabe vorlesen",
    verbSilent: "✓ Modus: Stille Ausführung",
    verbConcise: "✓ Modus: Kompakt",
    verbDetailed: "✓ Modus: Ausführlich",
    execVirtual: "✓ Ausführung: Virtuelles PiP",
    execHost: "✓ Ausführung: Lokal",
    execAuto: "✓ Ausführung: Automatisch",
    timePrefix: "Ortszeit: ",
    launched: (app) => `✓ ${app} gestartet`,
  },
  "pt-BR": {
    endSession: "Em espera. Chame quando precisar.",
    silentOn: "✓ Respostas por voz silenciadas",
    voiceOn: "Respostas por voz ativadas.",
    smartFollow: "✓ Falar apenas após entrada de voz",
    verbSilent: "✓ Modo ação silenciosa",
    verbConcise: "✓ Modo conciso",
    verbDetailed: "✓ Modo detalhado",
    execVirtual: "✓ Execução: PiP virtual",
    execHost: "✓ Execução: Nativo",
    execAuto: "✓ Execução: Automático",
    timePrefix: "Hora local: ",
    launched: (app) => `✓ ${app} iniciado`,
  },
  "ru-RU": {
    endSession: "В режиме ожидания. Позовите, когда понадоблюсь.",
    silentOn: "✓ Голосовые ответы отключены",
    voiceOn: "Голосовые ответы включены.",
    smartFollow: "✓ Озвучивать только голосовой ввод",
    verbSilent: "✓ Режим: Тихое выполнение",
    verbConcise: "✓ Режим: Краткий",
    verbDetailed: "✓ Режим: Подробный",
    execVirtual: "✓ Выполнение: Виртуальный PiP",
    execHost: "✓ Выполнение: Локально",
    execAuto: "✓ Выполнение: Авто",
    timePrefix: "Местное время: ",
    launched: (app) => `✓ Запущено: ${app}`,
  },
  "ar-SA": {
    endSession: "في وضع الاستعداد. نادني في أي وقت.",
    silentOn: "✓ تم كتم الردود الصوتية",
    voiceOn: "تم تفعيل الردود الصوتية.",
    smartFollow: "✓ القراءة عند الإدخال الصوتي فقط",
    verbSilent: "✓ وضع التنفيذ الصامت",
    verbConcise: "✓ الوضع المختصر",
    verbDetailed: "✓ الوضع المفصّل",
    execVirtual: "✓ التنفيذ: نافذة افتراضية",
    execHost: "✓ التنفيذ: محلي فقط",
    execAuto: "✓ التنفيذ: تلقائي",
    timePrefix: "الوقت المحلي: ",
    launched: (app) => `✓ تم تشغيل ${app}`,
  },
};

function pickTier0Copy(language?: string, rawText = ""): Tier0Copy {
  const lang = (language ?? "").trim();
  if (lang && lang !== "auto" && TIER0_COPY[lang]) {
    return TIER0_COPY[lang]!;
  }
  const lower = lang.toLowerCase();
  if (lower.startsWith("zh-tw") || lower.startsWith("zh-hk") || lower.startsWith("zh-hant")) {
    return TIER0_COPY["zh-TW"]!;
  }
  if (lower.startsWith("zh")) return TIER0_COPY["zh-CN"]!;
  if (lower.startsWith("ja")) return TIER0_COPY["ja-JP"]!;
  if (lower.startsWith("ko")) return TIER0_COPY["ko-KR"]!;
  if (lower.startsWith("es")) return TIER0_COPY["es-ES"]!;
  if (lower.startsWith("fr")) return TIER0_COPY["fr-FR"]!;
  if (lower.startsWith("de")) return TIER0_COPY["de-DE"]!;
  if (lower.startsWith("pt")) return TIER0_COPY["pt-BR"]!;
  if (lower.startsWith("ru")) return TIER0_COPY["ru-RU"]!;
  if (lower.startsWith("ar")) return TIER0_COPY["ar-SA"]!;
  if (!lang && /[\u4e00-\u9fff]/.test(rawText)) return TIER0_COPY["zh-CN"]!;
  return TIER0_COPY["en-US"]!;
}

/**
 * Tier 0 deterministic local intent engine (0 LLM tokens, < 20ms latency).
 * Intercepts high-frequency control commands before spending any LLM quota.
 */
export class Tier0LocalRuleEngine {
  match(rawText: string, language?: string): Tier0Match | null {
    const started = performance.now();
    const text = rawText.trim();
    if (!text || text.length > 48) return null;
    const copy = pickTier0Copy(language, text);
    const localeTag =
      language && language !== "auto" && TIER0_COPY[language]
        ? language
        : /[\u4e00-\u9fff]/.test(text)
          ? "zh-CN"
          : "en-US";

    if (isVoiceSessionEndPhrase(text)) {
      return {
        ruleId: "tier0.voice.end_session",
        actionLabel: "end_voice_session",
        action: {
          kind: "end_voice_session",
          reply: copy.endSession,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请|以后|现在)?(?:静音|开启静音|静音模式|别说话|别说话了|别念了|别读了|闭嘴|不要出声|别出声|关掉语音|关闭语音|关闭语音播报|关掉语音播报|关闭朗读|关掉朗读|停止朗读|停止播报|只出文字|只显示文字|文字回复(?:就好|就行)?|mute|silent\s*mode|stop\s+speaking|quiet\s*mode|text\s+only)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.output.silent",
        actionLabel: "output:silent_hud",
        action: {
          kind: "set_output_mode",
          mode: "silent_hud",
          reply: copy.silentOn,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请|以后|现在)?(?:打开语音播报|开启语音播报|打开朗读|开启朗读|打开语音回复|开启语音回复|用语音回复我?|语音回答我?|以后用语音(?:回复|回答)?|说话给我听|开启语音模式|语音模式|开启语音|恢复语音|取消静音|voice\s*mode|enable\s+voice|turn\s+on\s+voice|speak\s+replies|unmute)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.output.voice_first",
        actionLabel: "output:voice_first",
        action: {
          kind: "set_output_mode",
          mode: "voice_first",
          reply: copy.voiceOn,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请)?(?:智能语音跟随|语音时朗读|按提问方式播报|smart\s*follow)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.output.smart_follow",
        actionLabel: "output:smart_follow",
        action: {
          kind: "set_output_mode",
          mode: "smart_follow",
          reply: copy.smartFollow,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请|切到|切换|进入)?(?:静默执行|执行完不用回复|做完别弹窗|静默做事|action\s*silent)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.verbosity.action_silent",
        actionLabel: "verbosity:action_silent",
        action: {
          kind: "set_reply_verbosity",
          verbosity: "action_silent",
          reply: copy.verbSilent,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请|切到|切换|进入)?(?:极简回复|极简结果|精简回复|简洁模式|concise\s*mode)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.verbosity.concise",
        actionLabel: "verbosity:concise",
        action: {
          kind: "set_reply_verbosity",
          verbosity: "concise",
          reply: copy.verbConcise,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (
      /^(?:帮我|请|切到|切换|进入)?(?:详细回复|详细模式|完整输出|detailed\s*mode)[。！？!.,，~\s]*$/i.test(
        text,
      )
    ) {
      return {
        ruleId: "tier0.verbosity.detailed",
        actionLabel: "verbosity:detailed",
        action: {
          kind: "set_reply_verbosity",
          verbosity: "detailed",
          reply: copy.verbDetailed,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (/^(切到|切换|进入)?(虚拟小窗|虚拟浏览器|小窗模式|virtual mode)$/i.test(text)) {
      return {
        ruleId: "tier0.exec.virtual",
        actionLabel: "exec:virtual_stage",
        action: {
          kind: "set_execution_mode",
          mode: "virtual_stage",
          reply: copy.execVirtual,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (/^(切到|切换|进入)?(本机操控|本机模式|本机原生|host mode)$/i.test(text)) {
      return {
        ruleId: "tier0.exec.host",
        actionLabel: "exec:host_native",
        action: {
          kind: "set_execution_mode",
          mode: "host_native",
          reply: copy.execHost,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (/^(切到|切换|进入)?(自动模式|自动切换|auto mode)$/i.test(text)) {
      return {
        ruleId: "tier0.exec.auto",
        actionLabel: "exec:auto",
        action: {
          kind: "set_execution_mode",
          mode: "auto",
          reply: copy.execAuto,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    if (/^(现在几点|几点了|当前时间|what time is it)$/i.test(text)) {
      const nowStr = new Date().toLocaleString(localeTag, { hour12: false });
      return {
        ruleId: "tier0.system.time",
        actionLabel: "system:time",
        action: {
          kind: "local_time",
          reply: `${copy.timePrefix}${nowStr}`,
        },
        latencyMs: Math.max(1, Math.round(performance.now() - started)),
      };
    }

    const openMatch = text.match(/^(?:帮我|请)?(?:打开|启动|open)\s*(.+)$/i);
    if (openMatch?.[1]) {
      const rawTarget = openMatch[1].trim().replace(/[。！!?？.]+$/, "");
      if (NON_LOCAL_APP_TARGET_PATTERN.test(rawTarget)) {
        return null;
      }
      const canonical =
        APP_ALIASES[rawTarget.toLowerCase()] ?? rawTarget;
      if (canonical.length > 0 && canonical.length <= 32) {
        return {
          ruleId: "tier0.app.open",
          actionLabel: `open_app:${canonical}`,
          action: {
            kind: "open_app",
            appName: canonical,
            reply: copy.launched(canonical),
          },
          latencyMs: Math.max(1, Math.round(performance.now() - started)),
        };
      }
    }

    return null;
  }
}
