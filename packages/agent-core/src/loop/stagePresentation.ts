import {
  AmbientStageDirectiveSchema,
  type AmbientStageDirective,
} from "@heymoss/shared";

export function sanitizeFinalUserSummary(raw: string, userPrompt: string): string {
  // Strip explicit <think>...</think> reasoning blocks first
  let cleaned = raw
    .replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, "")
    .replace(/<\/?think(?:ing)?>/gi, "")
    .trim();

  // If the user wrote in Chinese and the model leaked leading English planning
  // paragraphs before a final Chinese summary paragraph, keep only the final
  // user-facing summary so the compact HUD and TTS never recite internal thoughts.
  const userHasCjk = /[\u4e00-\u9fff]/.test(userPrompt);
  if (userHasCjk && cleaned.length > 0) {
    const paragraphs = cleaned
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length > 1) {
      const looksLikeEnglishMonologue = (p: string) =>
        /^(?:the user|wait,|now |let me|let's|okay,|ok,|i need to|i should|first,|step \d|hmm)/i.test(
          p,
        );
      let startIdx = 0;
      while (
        startIdx < paragraphs.length - 1 &&
        looksLikeEnglishMonologue(paragraphs[startIdx]!)
      ) {
        startIdx += 1;
      }
      if (startIdx > 0) {
        cleaned = paragraphs.slice(startIdx).join("\n\n").trim();
      }
    }
  }
  return cleaned;
}

export function inferDefaultStagePresentation(
  content: string,
  userPrompt: string,
): AmbientStageDirective {
  const trimmed = content.trim();
  const isQuestion =
    /[?？]\s*$/.test(trimmed) ||
    /(要不要|需要我|是否继续|请问|确认一下|你可以选择|would you like|should i|do you want)/i.test(
      trimmed,
    );
  const looksLikeWarning =
    /(失败|无法|未授权|已拦截|中止|安全暂停|未找到|error|blocked|denied)/i.test(
      trimmed,
    );
  const hasRichStructure =
    trimmed.includes("\n") ||
    /^#{1,4}\s/m.test(trimmed) ||
    /^\s*[-*•\d]+[.)]?\s/m.test(trimmed) ||
    trimmed.includes("```");

  if (isQuestion && !hasRichStructure && trimmed.length <= 72) {
    return {
      style: "canvas_text",
      tone: "aurora",
      fontScale: "lg",
      position: "bottom",
      align: "center",
      content: trimmed,
      durationMs: 0,
      autoDismiss: false,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  }

  if (looksLikeWarning) {
    return {
      style: "pill",
      tone: "amber",
      fontScale: "md",
      position: "top",
      align: "center",
      content: trimmed,
      durationMs: 8500,
      autoDismiss: true,
      surfaceOpacity: 0.88,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  }

  // Ultra-concise 1-line reply -> Unified obsidian glass pill with internal living dot
  if (!hasRichStructure && trimmed.length <= 42) {
    return {
      style: "pill",
      tone: userPrompt.trim().length > 0 ? "emerald" : "neutral",
      fontScale: "md",
      position: "top",
      align: "center",
      content: trimmed,
      durationMs: 4800,
      autoDismiss: true,
      surfaceOpacity: 0.86,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  }

  // Medium concise statement -> pure transparent frameless big typography directly on desktop
  if (!hasRichStructure && trimmed.length <= 120) {
    return {
      style: "canvas_text",
      tone: "aurora",
      fontScale: trimmed.length <= 68 ? "xl" : "lg",
      position: "center",
      align: "center",
      content: trimmed,
      durationMs: 7800,
      autoDismiss: true,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  }

  // Structured Markdown / multi-point summary -> cohesive obsidian frosted-glass reading sheet
  const readingMs = Math.min(24_000, Math.max(12_000, trimmed.length * 46));
  return {
    style: "editorial",
    tone: "aurora",
    fontScale: "md",
    position: "bottom",
    align: "left",
    content: trimmed,
    durationMs: readingMs,
    autoDismiss: true,
    surfaceOpacity: 0.88,
    alwaysOnTop: true,
    backdropDim: 0,
  };
}

export function normalizeHudPresentation(
  rawParams: Record<string, unknown>,
  fallbackContent: string,
): AmbientStageDirective {
  const rawContent =
    typeof rawParams["content"] === "string" && rawParams["content"].trim().length > 0
      ? rawParams["content"].trim()
      : fallbackContent.trim() || "已完成。";
  const hasRichStructure =
    rawContent.includes("\n") ||
    /^#{1,4}\s/m.test(rawContent) ||
    /^\s*[-*•\d]+[.)]?\s/m.test(rawContent) ||
    rawContent.includes("```");
  const isLongSummary = hasRichStructure || rawContent.length > 110;

  const explicitSurfaceOpacity =
    typeof rawParams["surfaceOpacity"] === "number" &&
    Number.isFinite(rawParams["surfaceOpacity"])
      ? Math.max(0, Math.min(0.95, rawParams["surfaceOpacity"]))
      : undefined;

  // Respect explicit transparent `surfaceOpacity` chosen by the agent; otherwise
  // give long structured lists an airy frosted-glass editorial layout so text stays
  // legible over bright white webpages without feeling like an opaque dark box.
  let resolvedStyle = rawParams["style"];
  if (
    isLongSummary &&
    explicitSurfaceOpacity === undefined &&
    (resolvedStyle === undefined ||
      resolvedStyle === "canvas_text" ||
      resolvedStyle === "subtitle" ||
      resolvedStyle === "pill" ||
      resolvedStyle === "toast")
  ) {
    resolvedStyle = "editorial";
  }

  const alwaysOnTop =
    typeof rawParams["alwaysOnTop"] === "boolean" ? rawParams["alwaysOnTop"] : true;
  const surfaceOpacity =
    explicitSurfaceOpacity ??
    (resolvedStyle === "editorial"
      ? 0.88
      : resolvedStyle === "pill" || resolvedStyle === "toast"
        ? 0.86
        : 0);

  const autoDismiss =
    typeof rawParams["autoDismiss"] === "boolean"
      ? rawParams["autoDismiss"]
      : rawParams["durationMs"] === 0
        ? false
        : true;
  const minReadableMs = isLongSummary
    ? Math.min(24_000, Math.max(12_000, rawContent.length * 46))
    : 3000;
  const defaultShortMs = Math.max(5200, rawContent.length * 55);
  const rawDuration =
    typeof rawParams["durationMs"] === "number" && Number.isFinite(rawParams["durationMs"])
      ? rawParams["durationMs"] === 0
        ? 0
        : Math.max(minReadableMs, Math.min(120_000, Math.round(rawParams["durationMs"])))
      : autoDismiss
        ? Math.min(24_000, isLongSummary ? minReadableMs : defaultShortMs)
        : 0;
  const accentHex =
    typeof rawParams["accentHex"] === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(rawParams["accentHex"].trim())
      ? rawParams["accentHex"].trim()
      : undefined;
  const textColorHex =
    typeof rawParams["textColorHex"] === "string" &&
    /^#[0-9a-fA-F]{6}$/.test(rawParams["textColorHex"].trim())
      ? rawParams["textColorHex"].trim()
      : undefined;
  const nx =
    typeof rawParams["nx"] === "number" && Number.isFinite(rawParams["nx"])
      ? Math.max(0.05, Math.min(0.95, rawParams["nx"]))
      : undefined;
  const ny =
    typeof rawParams["ny"] === "number" && Number.isFinite(rawParams["ny"])
      ? Math.max(0.05, Math.min(0.95, rawParams["ny"]))
      : undefined;
  const maxWidthPx =
    typeof rawParams["maxWidthPx"] === "number" && Number.isFinite(rawParams["maxWidthPx"])
      ? Math.max(260, Math.min(1280, Math.round(rawParams["maxWidthPx"])))
      : undefined;
  const backdropDim =
    typeof rawParams["backdropDim"] === "number" && Number.isFinite(rawParams["backdropDim"])
      ? Math.max(0, Math.min(0.65, rawParams["backdropDim"]))
      : 0;

  const candidate = {
    id: `stage-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    style: resolvedStyle,
    tone: rawParams["tone"],
    fontScale: rawParams["fontScale"],
    position:
      rawParams["position"] ??
      (nx !== undefined || ny !== undefined ? "custom" : undefined),
    nx,
    ny,
    maxWidthPx,
    align: rawParams["align"],
    title:
      typeof rawParams["title"] === "string" && rawParams["title"].trim().length > 0
        ? rawParams["title"].trim().slice(0, 120)
        : undefined,
    content: rawContent,
    durationMs: autoDismiss ? rawDuration : 0,
    autoDismiss,
    accentHex,
    textColorHex,
    surfaceOpacity,
    alwaysOnTop,
    backdropDim,
  };

  const parsed = AmbientStageDirectiveSchema.safeParse(candidate);
  if (parsed.success) return parsed.data;
  return {
    id: candidate.id,
    style: "canvas_text",
    tone: "aurora",
    fontScale: "lg",
    position: "center",
    align: "center",
    title: candidate.title,
    content: rawContent,
    durationMs: autoDismiss ? 8000 : 0,
    autoDismiss,
    accentHex,
    textColorHex,
    surfaceOpacity: 0,
    alwaysOnTop: true,
    backdropDim,
  };
}

export function formatStageNarration(
  tool: string,
  params: Record<string, unknown>,
  userPrompt: string,
): string | null {
  if (tool === "hud.present") return null;
  const zh = /[\u4e00-\u9fff]/.test(userPrompt) || userPrompt.trim().length === 0;
  const str = (key: string) =>
    typeof params[key] === "string" ? params[key].trim() : "";

  switch (tool) {
    case "desktop.open_url": {
      const rawUrl = str("url");
      let host = rawUrl.slice(0, 42);
      try {
        host = new URL(rawUrl).hostname;
      } catch {
        // keep raw snippet
      }
      const app = str("appName");
      return zh
        ? app
          ? `正在用 ${app} 打开 ${host}…`
          : `正在浏览器打开 ${host}…`
        : app
          ? `Opening ${host} in ${app}…`
          : `Opening ${host} in browser…`;
    }
    case "desktop.launch_app": {
      const app = str("appName") || (zh ? "目标应用" : "application");
      return zh ? `正在打开 ${app}…` : `Opening ${app}…`;
    }
    case "desktop.focus_app": {
      const app = str("appName") || (zh ? "目标窗口" : "window");
      return zh ? `正在切换到 ${app}…` : `Switching to ${app}…`;
    }
    case "desktop.window_manage": {
      const app = str("appName") || (zh ? "当前窗口" : "window");
      const layout = str("layout") || "layout";
      return zh ? `正在调整 ${app} 窗口布局 (${layout})…` : `Arranging ${app} (${layout})…`;
    }
    case "desktop.list_apps": {
      const q = str("query");
      return zh
        ? q
          ? `正在本机查找「${q}」相关应用…`
          : "正在检索本机已安装应用…"
        : q
          ? `Searching installed apps for "${q}"…`
          : "Listing installed apps…";
    }
    case "desktop.list_windows":
      return zh ? "正在查看桌面可见窗口…" : "Listing visible desktop windows…";
    case "desktop.inspect_ui": {
      const app = str("appName");
      return zh
        ? app
          ? `正在读取「${app}」界面与网页内容…`
          : "正在读取当前窗口控件与网页内容…"
        : app
          ? `Inspecting "${app}" UI & webpage content…`
          : "Inspecting active window UI & webpage content…";
    }
    case "desktop.ocr_screen": {
      const q = str("query");
      return zh
        ? q
          ? `正在识别屏幕上的「${q}」位置…`
          : "正在扫描识别当前屏幕文字坐标…"
        : q
          ? `Scanning screen text for "${q}"…`
          : "Running native OCR across the active screen…";
    }
    case "desktop.screenshot":
      return zh ? "正在查看当前屏幕画面…" : "Capturing active screen…";
    case "desktop.click":
      return zh ? "正在点击目标位置…" : "Clicking target element…";
    case "desktop.hover":
      return zh ? "正在悬停目标位置…" : "Hovering over target…";
    case "desktop.drag":
      return zh ? "正在拖拽操作…" : "Dragging to target…";
    case "desktop.type": {
      const t = str("text").slice(0, 28);
      return zh ? `正在输入「${t}」…` : `Typing "${t}"…`;
    }
    case "desktop.hotkey": {
      const mods = Array.isArray(params["modifiers"])
        ? (params["modifiers"] as unknown[]).map(String)
        : [];
      const key = str("key");
      const combo = [...mods, key].filter(Boolean).join("+");
      return zh ? `正在按下快捷键 ${combo}…` : `Pressing shortcut ${combo}…`;
    }
    case "desktop.scroll":
      return zh ? "正在滚动页面…" : "Scrolling window…";
    case "desktop.media_control": {
      const act = str("mediaAction") || "play_pause";
      return zh ? `正在执行媒体控制 (${act})…` : `Controlling media (${act})…`;
    }
    case "desktop.clipboard_read":
      return zh ? "正在读取剪贴板…" : "Reading clipboard…";
    case "desktop.clipboard_write":
      return zh ? "正在写入剪贴板…" : "Updating clipboard…";
    case "desktop.wait":
      return zh ? "等待界面加载…" : "Waiting for UI to settle…";
    case "browser.navigate": {
      const rawUrl = str("url");
      let host = rawUrl.slice(0, 42);
      try {
        host = new URL(rawUrl).hostname;
      } catch {
        // keep raw snippet
      }
      return zh ? `正在后台打开 ${host}…` : `Navigating to ${host}…`;
    }
    case "browser.snapshot":
      return zh ? "正在读取网页结构与正文…" : "Reading webpage content…";
    case "browser.click":
      return zh ? "正在点击网页元素…" : "Clicking webpage element…";
    case "browser.type":
      return zh ? "正在网页输入框中输入…" : "Typing in webpage…";
    case "browser.scroll":
      return zh ? "正在滚动网页…" : "Scrolling webpage…";
    case "browser.press_key":
      return zh ? `正在网页按下 ${str("key")}…` : `Pressing ${str("key")} in browser…`;
    case "fs.list_dir":
      return zh ? "正在查看目录文件…" : "Listing directory…";
    case "fs.read_file":
      return zh ? "正在读取本地文件内容…" : "Reading local file…";
    case "fs.write_file":
      return zh ? "正在写入本地文件…" : "Writing local file…";
    case "fs.delete_file":
      return zh ? "准备删除文件（等待确认）…" : "Preparing to delete file…";
    case "shell.exec": {
      const prog = str("program") || str("command").split(/\s+/)[0] || "command";
      return zh ? `正在执行本地命令 ${prog}…` : `Running local command ${prog}…`;
    }
    case "memory.save":
      return zh ? "正在保存长期偏好记忆…" : "Saving preference to memory…";
    case "memory.delete":
      return zh ? "正在移除记忆条目…" : "Removing memory item…";
    default: {
      if (tool.startsWith("mcp.")) {
        const shortName = tool.split(".").slice(1).join(".");
        return zh ? `正在调用扩展能力 ${shortName}…` : `Calling MCP tool ${shortName}…`;
      }
      return zh ? `正在执行 ${tool}…` : `Executing ${tool}…`;
    }
  }
}

export function isUnsupportedToolsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    (msg.includes("400") || msg.includes("422") || msg.includes("unsupported")) &&
    (msg.includes("tool") || msg.includes("function"))
  );
}

export function isUnsupportedImageError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes("400") ||
    msg.includes("415") ||
    msg.includes("422") ||
    ((msg.includes("invalid") || msg.includes("unsupported")) &&
      (msg.includes("image") ||
        msg.includes("vision") ||
        msg.includes("multimodal") ||
        msg.includes("content_part") ||
        msg.includes("image_url") ||
        msg.includes("media")))
  );
}

