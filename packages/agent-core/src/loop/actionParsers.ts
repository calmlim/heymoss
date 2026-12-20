import { API_NAME_TO_CANONICAL } from "./toolSpecs.js";

export interface PlannedAction {
  tool: string;
  params: Record<string, unknown>;
  callId?: string;
  apiToolName?: string;
  doneAfter?: boolean;
  doneSummary?: string;
}

export const MAX_BATCH_ACTIONS = 4;

/**
 * Extracts and strips loop-control meta fields (`doneAfter`, `doneSummary`) from raw tool
 * arguments so mechanical tool drivers and approval cards never receive non-mechanical keys.
 */
export function extractActionControlMeta(rawParams: Record<string, unknown>): {
  cleanParams: Record<string, unknown>;
  doneAfter?: boolean;
  doneSummary?: string;
} {
  const cleanParams: Record<string, unknown> = { ...rawParams };
  const rawDoneAfter = cleanParams["doneAfter"] ?? cleanParams["done_after"];
  const rawDoneSummary =
    cleanParams["doneSummary"] ?? cleanParams["done_summary"];
  delete cleanParams["doneAfter"];
  delete cleanParams["done_after"];
  delete cleanParams["doneSummary"];
  delete cleanParams["done_summary"];

  const doneAfter =
    rawDoneAfter === true ||
    (typeof rawDoneAfter === "string" &&
      rawDoneAfter.trim().toLowerCase() === "true");
  const doneSummary =
    typeof rawDoneSummary === "string" && rawDoneSummary.trim().length > 0
      ? rawDoneSummary.trim().slice(0, 140)
      : undefined;

  return {
    cleanParams,
    ...(doneAfter ? { doneAfter: true } : {}),
    ...(doneSummary ? { doneSummary } : {}),
  };
}


export function canonicalizeToolName(rawName: string): string {
  const cleaned = rawName.trim();
  const mapped = API_NAME_TO_CANONICAL[cleaned];
  if (mapped) return mapped;
  return cleaned;
}

/**
 * Self-heals common model parameter naming drift (e.g. `name` instead of `appName`,
 * `shortcut: "cmd+n"` instead of `{ modifiers: ["cmd"], key: "n" }`).
 */
export function normalizeActionParams(
  canonicalTool: string,
  rawParams: Record<string, unknown>,
): Record<string, unknown> {
  const p: Record<string, unknown> = { ...rawParams };

  if (canonicalTool === "desktop.open_url") {
    if (typeof p["url"] !== "string" || !p["url"].trim()) {
      const alias = p["href"] ?? p["link"] ?? p["uri"] ?? p["website"];
      if (typeof alias === "string" && alias.trim()) {
        p["url"] = alias.trim();
      }
    }
    if (typeof p["url"] === "string") {
      const rawUrl = p["url"].trim();
      if (rawUrl && !/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawUrl) && rawUrl.includes(".")) {
        p["url"] = `https://${rawUrl}`;
      } else {
        p["url"] = rawUrl;
      }
    }
    if (typeof p["appName"] !== "string" || !p["appName"].trim()) {
      const alias = p["browser"] ?? p["app"] ?? p["application"] ?? p["targetApp"] ?? p["name"];
      if (typeof alias === "string" && alias.trim()) {
        p["appName"] = alias.trim();
      }
    }
  } else if (
    canonicalTool === "desktop.launch_app" ||
    canonicalTool === "desktop.focus_app" ||
    canonicalTool === "desktop.inspect_ui"
  ) {
    if (typeof p["appName"] !== "string" || !p["appName"].trim()) {
      const alias =
        p["name"] ?? p["app"] ?? p["application"] ?? p["targetApp"] ?? p["target"];
      if (typeof alias === "string" && alias.trim()) {
        p["appName"] = alias.trim();
      }
    }
  } else if (canonicalTool === "desktop.window_manage") {
    if (typeof p["appName"] !== "string" || !p["appName"].trim()) {
      const alias = p["targetApp"] ?? p["app"] ?? p["name"] ?? p["window"];
      if (typeof alias === "string" && alias.trim()) {
        p["appName"] = alias.trim();
      }
    }
    if (typeof p["layout"] !== "string" || !p["layout"].trim()) {
      const alias = p["preset"] ?? p["position"] ?? p["mode"] ?? p["action"];
      if (typeof alias === "string" && alias.trim()) {
        p["layout"] = alias.trim();
      }
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
    const rawReg = p["region"] ?? p["rect"];
    if (rawReg && typeof rawReg === "object" && !Array.isArray(rawReg)) {
      const r = rawReg as Record<string, unknown>;
      const nx = typeof r["nx"] === "number" ? r["nx"] : typeof r["x"] === "number" ? r["x"] : undefined;
      const ny = typeof r["ny"] === "number" ? r["ny"] : typeof r["y"] === "number" ? r["y"] : undefined;
      const width = typeof r["width"] === "number" ? r["width"] : typeof r["w"] === "number" ? r["w"] : undefined;
      const height = typeof r["height"] === "number" ? r["height"] : typeof r["h"] === "number" ? r["h"] : undefined;
      if (
        typeof nx === "number" &&
        typeof ny === "number" &&
        typeof width === "number" &&
        typeof height === "number"
      ) {
        p["region"] = { nx, ny, width, height };
      }
    }
  } else if (canonicalTool === "desktop.type") {
    if (typeof p["text"] !== "string" || p["text"].length === 0) {
      const alias = p["content"] ?? p["value"] ?? p["input"] ?? p["message"];
      if (typeof alias === "string" && alias.length > 0) {
        p["text"] = alias;
      }
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
  } else if (canonicalTool === "desktop.hotkey") {
    if (typeof p["shortcut"] === "string" && !p["key"]) {
      const parts = p["shortcut"]
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 0) {
        p["key"] = parts[parts.length - 1];
        p["modifiers"] = parts.slice(0, -1);
      }
    } else if (Array.isArray(p["keys"]) && !p["key"]) {
      const parts = (p["keys"] as unknown[])
        .map((s) => String(s).trim())
        .filter(Boolean);
      if (parts.length > 0) {
        p["key"] = parts[parts.length - 1];
        p["modifiers"] = parts.slice(0, -1);
      }
    }
    if (!Array.isArray(p["modifiers"])) {
      p["modifiers"] =
        typeof p["modifiers"] === "string" && p["modifiers"].trim()
          ? p["modifiers"]
              .split("+")
              .map((s) => s.trim())
              .filter(Boolean)
          : [];
    }
    if (typeof p["repeat"] !== "number") {
      const aliasRepeat = p["repeatCount"] ?? p["times"] ?? p["count"];
      if (typeof aliasRepeat === "number" && Number.isFinite(aliasRepeat)) {
        p["repeat"] = Math.max(1, Math.min(20, Math.round(aliasRepeat)));
      }
    } else if (Number.isFinite(p["repeat"])) {
      p["repeat"] = Math.max(1, Math.min(20, Math.round(p["repeat"])));
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
  } else if (canonicalTool === "desktop.click") {
    if (typeof p["markId"] !== "number") {
      const m = p["mark_id"] ?? p["id"];
      if (typeof m === "number" && Number.isFinite(m) && m >= 1) {
        p["markId"] = Math.round(m);
      }
    }
    if (typeof p["nx"] !== "number" && typeof p["x"] === "number") {
      p["nx"] = p["x"];
    }
    if (typeof p["ny"] !== "number" && typeof p["y"] === "number") {
      p["ny"] = p["y"];
    }
    if (typeof p["modifiers"] === "string" && p["modifiers"].trim()) {
      p["modifiers"] = p["modifiers"]
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
  } else if (canonicalTool === "desktop.hover") {
    if (typeof p["markId"] !== "number") {
      const m = p["mark_id"] ?? p["id"];
      if (typeof m === "number" && Number.isFinite(m) && m >= 1) {
        p["markId"] = Math.round(m);
      }
    }
    if (typeof p["nx"] !== "number" && typeof p["x"] === "number") {
      p["nx"] = p["x"];
    }
    if (typeof p["ny"] !== "number" && typeof p["y"] === "number") {
      p["ny"] = p["y"];
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
  } else if (canonicalTool === "desktop.drag") {
    if (typeof p["fromMarkId"] !== "number" && typeof p["from_mark_id"] === "number") {
      p["fromMarkId"] = Math.round(p["from_mark_id"]);
    }
    if (typeof p["toMarkId"] !== "number" && typeof p["to_mark_id"] === "number") {
      p["toMarkId"] = Math.round(p["to_mark_id"]);
    }
    if (typeof p["fromNx"] !== "number") {
      const v = p["fromX"] ?? p["startX"] ?? p["startNx"] ?? p["nx"] ?? p["x"];
      if (typeof v === "number") p["fromNx"] = v;
    }
    if (typeof p["fromNy"] !== "number") {
      const v = p["fromY"] ?? p["startY"] ?? p["startNy"] ?? p["ny"] ?? p["y"];
      if (typeof v === "number") p["fromNy"] = v;
    }
    if (typeof p["toNx"] !== "number") {
      const v = p["toX"] ?? p["endX"] ?? p["endNx"];
      if (typeof v === "number") p["toNx"] = v;
    }
    if (typeof p["toNy"] !== "number") {
      const v = p["toY"] ?? p["endY"] ?? p["endNy"];
      if (typeof v === "number") p["toNy"] = v;
    }
    if (typeof p["modifiers"] === "string" && p["modifiers"].trim()) {
      p["modifiers"] = p["modifiers"]
        .split("+")
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (typeof p["durationMs"] !== "number" && typeof p["duration_ms"] === "number") {
      p["durationMs"] = p["duration_ms"];
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
  } else if (canonicalTool === "desktop.scroll") {
    const rawDir =
      typeof p["direction"] === "string"
        ? p["direction"].trim().toLowerCase()
        : "";
    const normalizedDir =
      rawDir === "down" ||
      rawDir === "page_down" ||
      rawDir === "pagedown" ||
      rawDir.includes("向下") ||
      rawDir.includes("往下") ||
      rawDir.includes("下翻")
        ? "down"
        : rawDir === "up" ||
            rawDir === "page_up" ||
            rawDir === "pageup" ||
            rawDir.includes("向上") ||
            rawDir.includes("往上") ||
            rawDir.includes("上翻")
          ? "up"
          : rawDir === "left" || rawDir.includes("向左") || rawDir.includes("往左")
            ? "left"
            : rawDir === "right" || rawDir.includes("向右") || rawDir.includes("往右")
              ? "right"
              : "";
    const rawAmount = p["amount"];
    let presetMagnitude: number | null = null;
    if (typeof rawAmount === "string") {
      const a = rawAmount.trim().toLowerCase();
      if (a.includes("half") || a.includes("半")) {
        presetMagnitude = 10;
      } else if (a.includes("small") || a.includes("line") || a.includes("小") || a.includes("微")) {
        presetMagnitude = 5;
      } else if (a.includes("page") || a.includes("screen") || a.includes("页") || a.includes("屏")) {
        presetMagnitude = 18;
      }
    } else if (typeof rawAmount === "number" && Number.isFinite(rawAmount)) {
      if (typeof p["deltaY"] !== "number") {
        p["deltaY"] = rawAmount;
      }
    }

    // If a model passes pixel-scale deltaY (e.g. -600) instead of line units, convert gracefully
    // so clamping at 40 doesn't overshoot 2.5 screens.
    const normalizeMagnitude = (val: number): number => {
      const abs = Math.abs(val);
      return abs > 60 ? Math.max(6, Math.min(40, Math.round(abs / 38))) : Math.min(Math.round(abs), 40);
    };

    if (normalizedDir === "down" || normalizedDir === "up") {
      const sign = normalizedDir === "down" ? -1 : 1;
      const numericMag =
        typeof p["deltaY"] === "number" && Number.isFinite(p["deltaY"]) && p["deltaY"] !== 0
          ? normalizeMagnitude(p["deltaY"])
          : null;
      // Default semantic page scroll to a full page (18 units ~ 680px); never let tiny 1-line values stall paging
      const mag = presetMagnitude ?? (numericMag !== null ? Math.max(numericMag, 6) : 18);
      p["deltaY"] = sign * Math.min(mag, 40);
    } else if (normalizedDir === "left" || normalizedDir === "right") {
      const sign = normalizedDir === "right" ? -1 : 1;
      const numericMag =
        typeof p["deltaX"] === "number" && Number.isFinite(p["deltaX"]) && p["deltaX"] !== 0
          ? normalizeMagnitude(p["deltaX"])
          : null;
      const mag = presetMagnitude ?? (numericMag !== null ? Math.max(numericMag, 5) : 10);
      p["deltaX"] = sign * Math.min(mag, 40);
      if (typeof p["deltaY"] !== "number") {
        p["deltaY"] = 0;
      }
    } else if (typeof p["deltaY"] !== "number" && typeof p["deltaX"] !== "number") {
      p["deltaY"] = -(presetMagnitude ?? 16);
    } else {
      if (typeof p["deltaY"] === "number" && Number.isFinite(p["deltaY"])) {
        const sign = p["deltaY"] > 0 ? 1 : p["deltaY"] < 0 ? -1 : 0;
        if (presetMagnitude !== null) {
          p["deltaY"] = (sign || -1) * presetMagnitude;
        } else if (Math.abs(p["deltaY"]) > 60) {
          p["deltaY"] = sign * normalizeMagnitude(p["deltaY"]);
        }
      }
      if (typeof p["deltaX"] === "number" && Number.isFinite(p["deltaX"])) {
        const sign = p["deltaX"] > 0 ? 1 : p["deltaX"] < 0 ? -1 : 0;
        if (Math.abs(p["deltaX"]) > 60) {
          p["deltaX"] = sign * normalizeMagnitude(p["deltaX"]);
        }
      }
    }

    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
  } else if (canonicalTool === "desktop.screenshot") {
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
    if (typeof p["annotate"] !== "boolean" && typeof p["som"] === "boolean") {
      p["annotate"] = p["som"];
    }
    const rawReg = p["region"];
    if (rawReg && typeof rawReg === "object" && !Array.isArray(rawReg)) {
      const r = rawReg as Record<string, unknown>;
      const nx = typeof r["nx"] === "number" ? r["nx"] : typeof r["x"] === "number" ? r["x"] : undefined;
      const ny = typeof r["ny"] === "number" ? r["ny"] : typeof r["y"] === "number" ? r["y"] : undefined;
      const width = typeof r["width"] === "number" ? r["width"] : typeof r["w"] === "number" ? r["w"] : undefined;
      const height = typeof r["height"] === "number" ? r["height"] : typeof r["h"] === "number" ? r["h"] : undefined;
      if (
        typeof nx === "number" &&
        typeof ny === "number" &&
        typeof width === "number" &&
        typeof height === "number"
      ) {
        p["region"] = { nx, ny, width, height };
      } else {
        delete p["region"];
      }
    }
  } else if (canonicalTool === "desktop.media_control") {
    if (typeof p["mediaAction"] !== "string" || !p["mediaAction"].trim()) {
      const alias = p["action"] ?? p["command"] ?? p["cmd"] ?? p["key"];
      if (typeof alias === "string" && alias.trim()) {
        p["mediaAction"] = alias.trim();
      }
    }
  } else if (canonicalTool === "desktop.wait") {
    if (typeof p["durationMs"] !== "number") {
      if (typeof p["ms"] === "number") p["durationMs"] = p["ms"];
      else if (typeof p["milliseconds"] === "number") p["durationMs"] = p["milliseconds"];
      else if (typeof p["seconds"] === "number") p["durationMs"] = Math.round(p["seconds"] * 1000);
      else p["durationMs"] = 800;
    }
  } else if (canonicalTool === "shell.exec") {
    if (typeof p["cwd"] !== "string") {
      const aliasCwd = p["workingDirectory"] ?? p["workdir"] ?? p["dir"];
      if (typeof aliasCwd === "string" && aliasCwd.trim()) {
        p["cwd"] = aliasCwd.trim();
      }
    }
    if (typeof p["timeoutMs"] !== "number") {
      const aliasTimeout = p["timeout_ms"] ?? p["timeout"];
      if (typeof aliasTimeout === "number" && Number.isFinite(aliasTimeout)) {
        p["timeoutMs"] = aliasTimeout;
      }
    }
    if (typeof p["shell"] !== "boolean") {
      const aliasShell = p["useShell"] ?? p["use_shell"];
      if (typeof aliasShell === "boolean") {
        p["shell"] = aliasShell;
      }
    }
  } else if (canonicalTool === "desktop.clipboard_write") {
    if (typeof p["text"] !== "string" || p["text"].length === 0) {
      const alias = p["content"] ?? p["value"];
      if (typeof alias === "string") p["text"] = alias;
    }
  } else if (
    canonicalTool === "desktop.list_apps" ||
    canonicalTool === "desktop.ocr_screen"
  ) {
    if (typeof p["query"] !== "string") {
      const alias = p["keyword"] ?? p["search"] ?? p["filter"];
      if (typeof alias === "string" && alias.trim()) p["query"] = alias.trim();
    }
    if (typeof p["displayId"] !== "string" && typeof p["display_id"] === "string") {
      p["displayId"] = p["display_id"];
    }
    if (typeof p["targetApp"] !== "string" && typeof p["appName"] === "string") {
      p["targetApp"] = p["appName"];
    }
  } else if (canonicalTool === "browser.press_key") {
    if (typeof p["key"] !== "string" || !p["key"].trim()) {
      const alias = p["keyName"] ?? p["shortcut"];
      if (typeof alias === "string" && alias.trim()) p["key"] = alias.trim();
    }
  } else if (canonicalTool === "memory.save") {
    if (typeof p["content"] !== "string" || !p["content"].trim()) {
      const alias = p["memory"] ?? p["text"] ?? p["fact"] ?? p["value"] ?? p["note"];
      if (typeof alias === "string" && alias.trim()) {
        p["content"] = alias.trim();
      }
    }
    if (typeof p["category"] !== "string" || !p["category"].trim()) {
      const aliasCat = p["type"] ?? p["kind"];
      if (typeof aliasCat === "string" && aliasCat.trim()) {
        p["category"] = aliasCat.trim();
      }
    }
    if (typeof p["memoryId"] !== "string" && typeof p["memory_id"] === "string") {
      p["memoryId"] = p["memory_id"];
    }
  } else if (canonicalTool === "memory.delete") {
    if (typeof p["memoryId"] !== "string") {
      const aliasId = p["memory_id"] ?? p["id"];
      if (typeof aliasId === "string" && aliasId.trim()) {
        p["memoryId"] = aliasId.trim();
      }
    }
    if (typeof p["query"] !== "string") {
      const aliasQ = p["keyword"] ?? p["text"] ?? p["content"] ?? p["match"];
      if (typeof aliasQ === "string" && aliasQ.trim()) {
        p["query"] = aliasQ.trim();
      }
    }
  } else if (canonicalTool === "hud.present") {
    if (typeof p["content"] !== "string" || !p["content"].trim()) {
      const alias = p["text"] ?? p["message"] ?? p["markdown"] ?? p["body"];
      if (typeof alias === "string" && alias.trim()) p["content"] = alias.trim();
    }
  }

  return p;
}

function parseLooseParamValue(raw: string, forceString: boolean): unknown {
  const trimmed = raw.trim();
  if (forceString) return trimmed;
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    trimmed === "true" ||
    trimmed === "false" ||
    trimmed === "null" ||
    /^-?\d+(\.\d+)?$/.test(trimmed)
  ) {
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return trimmed;
    }
  }
  return trimmed;
}

function normalizeParsedActionItem(item: unknown): PlannedAction | null {
  if (!item || typeof item !== "object") return null;
  const rec = item as {
    tool?: unknown;
    name?: unknown;
    params?: unknown;
    arguments?: unknown;
  };
  const rawName = typeof rec.tool === "string" ? rec.tool : rec.name;
  if (typeof rawName !== "string" || !rawName.trim()) return null;

  let rawParams = rec.params ?? rec.arguments;
  if (typeof rawParams === "string") {
    try {
      rawParams = JSON.parse(rawParams) as unknown;
    } catch {
      rawParams = {};
    }
  }
  const canonical = canonicalizeToolName(rawName);
  const rawObj =
    rawParams && typeof rawParams === "object" && !Array.isArray(rawParams)
      ? (rawParams as Record<string, unknown>)
      : {};
  const meta = extractActionControlMeta(rawObj);
  return {
    tool: canonical,
    params: normalizeActionParams(canonical, meta.cleanParams),
    ...(meta.doneAfter ? { doneAfter: true } : {}),
    ...(meta.doneSummary ? { doneSummary: meta.doneSummary } : {}),
  };
}

function parseDsmlActions(rawText: string): PlannedAction[] {
  const invokeRegex =
    /<[｜|]+\s*DSML\s*[｜|]+\s*invoke\s+name=["']([^"']+)["'][^>]*>([\s\S]*?)<\/[｜|]+\s*DSML\s*[｜|]+\s*invoke\s*>/gi;
  const paramRegex =
    /<[｜|]+\s*DSML\s*[｜|]+\s*parameter\s+name=["']([^"']+)["']([^>]*)>([\s\S]*?)<\/[｜|]+\s*DSML\s*[｜|]+\s*parameter\s*>/gi;

  const actions: PlannedAction[] = [];
  for (const inv of rawText.matchAll(invokeRegex)) {
    if (actions.length >= MAX_BATCH_ACTIONS) break;
    const rawToolName = (inv[1] ?? "").trim();
    const body = inv[2] ?? "";
    if (!rawToolName) continue;

    const collected: Record<string, unknown> = {};
    let paramCount = 0;
    for (const pm of body.matchAll(paramRegex)) {
      const pName = (pm[1] ?? "").trim();
      const attrs = pm[2] ?? "";
      const pValRaw = pm[3] ?? "";
      if (!pName) continue;
      paramCount += 1;
      const isExplicitString = /string\s*=\s*["']true["']/i.test(attrs);
      collected[pName] = parseLooseParamValue(pValRaw, isExplicitString);
    }

    let finalParams = collected;
    if (paramCount === 1) {
      const wrapped = collected["params"] ?? collected["arguments"];
      if (wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)) {
        finalParams = wrapped as Record<string, unknown>;
      }
    }

    const canonical = canonicalizeToolName(rawToolName);
    const meta = extractActionControlMeta(finalParams);
    actions.push({
      tool: canonical,
      params: normalizeActionParams(canonical, meta.cleanParams),
      ...(meta.doneAfter ? { doneAfter: true } : {}),
      ...(meta.doneSummary ? { doneSummary: meta.doneSummary } : {}),
    });
  }
  return actions;
}

function parseXmlToolCalls(rawText: string): PlannedAction[] {
  const regex = /<tool_call>([\s\S]*?)<\/tool_call>/gi;
  const actions: PlannedAction[] = [];
  for (const match of rawText.matchAll(regex)) {
    if (actions.length >= MAX_BATCH_ACTIONS) break;
    try {
      const parsed = JSON.parse((match[1] ?? "").trim()) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const it of items) {
        if (actions.length >= MAX_BATCH_ACTIONS) break;
        const norm = normalizeParsedActionItem(it);
        if (norm) actions.push(norm);
      }
    } catch {
      // ignore malformed block
    }
  }
  return actions;
}

/**
 * Fallback parser for models that emit direct tool-named XML tags such as
 * `<desktop.launch_app>{"name":"Notes","activate":true}</desktop.launch_app>`
 * or `<desktop_launch_app>{"appName":"Notes"}</desktop_launch_app>`.
 */
function parseDirectToolTagActions(rawText: string): PlannedAction[] {
  const regex =
    /<((?:desktop|browser|fs|shell|hud|mcp)[._][a-z0-9_.-]+)\s*>([\s\S]*?)<\/\1\s*>/gi;
  const actions: PlannedAction[] = [];
  for (const match of rawText.matchAll(regex)) {
    if (actions.length >= MAX_BATCH_ACTIONS) break;
    const rawTool = (match[1] ?? "").trim();
    const inner = (match[2] ?? "").trim();
    const canonical = canonicalizeToolName(rawTool);
    let params: Record<string, unknown> = {};
    if (inner.length > 0) {
      try {
        const parsed = JSON.parse(inner) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          params = parsed as Record<string, unknown>;
        }
      } catch {
        // tolerate empty or non-JSON body
      }
    }
    const meta = extractActionControlMeta(params);
    actions.push({
      tool: canonical,
      params: normalizeActionParams(canonical, meta.cleanParams),
      ...(meta.doneAfter ? { doneAfter: true } : {}),
      ...(meta.doneSummary ? { doneSummary: meta.doneSummary } : {}),
    });
  }
  return actions;
}

export function parsePlannedActions(rawText: string): PlannedAction[] {
  // 1. Primary HeyMoss action block: <heymoss_actions>[...]</heymoss_actions>
  const match = rawText.match(/<heymoss_actions>([\s\S]*?)<\/heymoss_actions>/i);
  if (match?.[1]) {
    try {
      const parsed = JSON.parse(match[1].trim()) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const actions: PlannedAction[] = [];
      for (const item of items.slice(0, MAX_BATCH_ACTIONS)) {
        const norm = normalizeParsedActionItem(item);
        if (norm) actions.push(norm);
      }
      if (actions.length > 0) return actions;
    } catch {
      // Fall through to alternative parsers
    }
  }

  // 2. DeepSeek native DSML tool call blocks (<｜DSML｜invoke ...>)
  const dsmlActions = parseDsmlActions(rawText);
  if (dsmlActions.length > 0) {
    return dsmlActions;
  }

  // 3. Common open-model <tool_call>{...}</tool_call> blocks
  const xmlActions = parseXmlToolCalls(rawText);
  if (xmlActions.length > 0) {
    return xmlActions;
  }

  // 4. Direct tool-named XML blocks (<desktop.launch_app>{...}</desktop.launch_app>)
  return parseDirectToolTagActions(rawText);
}

