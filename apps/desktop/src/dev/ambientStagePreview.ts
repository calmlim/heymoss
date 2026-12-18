import type { AmbientStageDirective } from "@heymoss/shared";

export interface DevPendingStageApproval {
  actionId: string;
  toolName: string;
  rawMechanicalParams: Record<string, string>;
  summary: string;
  hardConfirm: boolean;
}

export interface AmbientStagePreviewSnapshot {
  presentation: AmbientStageDirective | null;
  pendingApproval: DevPendingStageApproval | null;
  traceLines: string[];
  replyOpen: boolean;
  pinned: boolean;
  hovered: boolean;
  remainingMs: number;
}

/**
 * Dev-only mock fixtures for visual QA screenshots of AmbientStageWindow.
 * Dynamically imported behind `import.meta.env.DEV` so production bundles exclude it.
 */
export function buildAmbientStagePreview(
  demo: string,
): AmbientStagePreviewSnapshot {
  let presentation: AmbientStageDirective | null = null;
  let pendingApproval: DevPendingStageApproval | null = null;

  if (demo === "hard_confirm") {
    pendingApproval = {
      actionId: "demo-hard-1",
      toolName: "mcp.gmail.send_email",
      rawMechanicalParams: {
        to: "alice@example.com",
        subject: "Q4 HeyMoss 架构升级周报",
        body: "Hi Alice，本周已完成无界空间投影、原生 Vision OCR 与主浏览器直控闭环……",
      },
      summary:
        "不可逆外发或删除操作 (mcp.gmail.send_email)，请核对真实参数后确认放行。",
      hardConfirm: true,
    };
  } else if (demo === "pill") {
    presentation = {
      style: "pill",
      tone: "emerald",
      fontScale: "md",
      position: "top",
      align: "center",
      content: "听到了，已为你打开网易云音乐并开始播放。",
      durationMs: 4800,
      autoDismiss: true,
      surfaceOpacity: 0.86,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  } else if (demo === "canvas_giant") {
    presentation = {
      style: "canvas_text",
      tone: "aurora",
      fontScale: "giant",
      position: "center",
      align: "center",
      maxWidthPx: 920,
      content:
        "已总结完当前页面\n\nHeyMoss 现已支持零 Python 原生 OCR 与全屏空间文字投影。",
      durationMs: 7500,
      autoDismiss: true,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  } else if (demo === "canvas_full") {
    presentation = {
      style: "canvas_text",
      tone: "aurora",
      fontScale: "xl",
      position: "full_canvas",
      align: "center",
      maxWidthPx: 960,
      title: "calmlim / heymoss · 页面速览",
      content:
        "这是一个跨平台桌面 AI 伴侣核心仓库：\n\n- **原生感知闭环**：直接读取主浏览器正文与全屏 Vision OCR 坐标\n- **无界空间输出**：结果直接以大字铺在屏幕上，默认零弹窗边框\n- **外发硬确认**：发邮件与删文件前始终在中央核对真实参数",
      durationMs: 14000,
      autoDismiss: true,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0.42,
    };
  } else if (demo === "editorial_topright" || demo === "editorial_hover") {
    presentation = {
      style: "editorial",
      tone: "aurora",
      fontScale: "md",
      position: "top_right",
      align: "left",
      maxWidthPx: 492,
      content:
        "### HeyMoss 架构要点\n\n- `apps/desktop`：Tauri v2 + macOS / Windows 隔离层\n- `packages/agent-core`：Tool-First 循环 + MCP 动态连接池\n- `packages/security-guard`：三色策略 + 不可伪造参数硬确认\n\n> 需要我继续翻看最近 Commit 还是整理成邮件草稿？",
      durationMs: demo === "editorial_hover" ? 0 : 12000,
      autoDismiss: demo !== "editorial_hover",
      surfaceOpacity: 0.88,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  } else if (demo === "canvas_dark" || demo === "canvas_mixed") {
    presentation = {
      style: "canvas_text",
      tone: "aurora",
      fontScale: "xl",
      position: "center",
      align: "center",
      content:
        demo === "canvas_dark"
          ? "已帮你切到备忘录并新建好了日程清单。"
          : "已总结完当前页面，核心要点均已同步到剪贴板。",
      durationMs: 6500,
      autoDismiss: true,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  } else {
    presentation = {
      style: "canvas_text",
      tone: "emerald",
      fontScale: "xl",
      position: "center",
      align: "center",
      content: "已完成操作。",
      durationMs: 5200,
      autoDismiss: true,
      surfaceOpacity: 0,
      alwaysOnTop: true,
      backdropDim: 0,
    };
  }

  const remainingMs =
    presentation && presentation.autoDismiss && presentation.durationMs > 0
      ? Math.round(presentation.durationMs * 0.68)
      : 0;

  return {
    presentation,
    pendingApproval,
    traceLines: [
      "→ deepseek-flash (host_native)",
      "⋯ 正在读取「Google Chrome」界面与网页内容…",
      "✓ desktop.inspect_ui: AXWebArea 2180 chars",
    ],
    replyOpen: demo === "editorial_hover",
    pinned: demo === "editorial_hover",
    hovered: demo === "editorial_hover",
    remainingMs,
  };
}
