import type {
  ActionRiskLevel,
  ApprovalRequest,
  TokenBudgetPolicy,
} from "@heymoss/shared";

export * from "./approvalAndAudit.js";

/**
 * Wraps external untrusted content (DOM, OCR, emails, files, third-party MCP)
 * inside strict delimiter tags and neutralizes tag-escape attempts to defend
 * against indirect prompt injection.
 */
export function wrapUntrustedData(source: string, content: string): string {
  const safeSource = source.replace(/["<>]/g, "");
  const neutralized = content.replace(
    /<\/?untrusted_data\b[^>]*>/gi,
    "[stripped_tag]",
  );
  return `<untrusted_data source="${safeSource}">\n${neutralized}\n</untrusted_data>`;
}

export interface ProposedToolAction {
  actionId: string;
  toolName: string;
  /** Raw unforgeable parameters passed to the underlying driver */
  params: Record<string, unknown>;
  /** Optional LLM-provided explanation (never shown alone without raw params) */
  modelSummary?: string;
}

export interface GuardEvaluation {
  riskLevel: ActionRiskLevel;
  requiresApproval: boolean;
  blockedReason?: string;
  approvalRequest?: ApprovalRequest;
}

const FORBIDDEN_SHELL_PATTERNS: RegExp[] = [
  /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f\b/i,
  /\brm\s+-[a-zA-Z]*f[a-zA-Z]*r\b/i,
  /\brm\b(?=.*\s-r\b)(?=.*\s-f\b)/i,
  /\brm\b(?=.*--recursive)(?=.*--force)/i,
  /\bremove-item\b(?=.*-recurse)(?=.*-force)/i,
  /\bmkfs\b/i,
  /\bdiskutil\s+erase/i,
  /\bformat-volume\b/i,
  /\bdd\s+if=/i,
  />\s*\/dev\/(?:disk|sd|nvme)/i,
  /\b(?:curl|wget)\b[^|]*\|\s*(?:sh|bash|zsh|python3?|perl|ruby|osascript)\b/i,
  /\bbase64\b[^|]*\|\s*(?:sh|bash|zsh|python3?|perl|ruby|node|osascript)\b/i,
  /\bpowershell(?:\.exe)?\b[^\n]*-(?:e|ec|enc|encodedcommand)\b/i,
  /(?:^|[;&|]\s*|\s)(?:printenv|env)\s+(?!\S*=)[^\n]*(?:api[_-]?key|secret|token|password|credential)/i,
  /(?:^|[;&|]\s*|\s)(?:printenv|env)\s*\|\s*(?:grep|rg|awk|sed|cat|pbcopy|curl|nc)[^\n]*(?:key|secret|token|pass|cred)/i,
  /\bsecurity\s+(?:find-(?:generic|internet)-password|dump-keychain)\b/i,
  /\bsudo\s+(?:rm|dd|mkfs|chmod\s+-R|chown\s+-R|shutdown|reboot)\b/i,
  /:\(\)\s*\{\s*:\|:&\s*\};:/,
];

const FORBIDDEN_SENSITIVE_PATH_PATTERNS: RegExp[] = [
  /(^|[\s"'`=/\\~])\.ssh([/\\'"`\s]|$)/i,
  /(^|[\s"'`=/\\~])\.aws[/\\]credentials/i,
  /(^|[\s"'`=/\\])(Google[/\\]Chrome|Microsoft Edge|Microsoft[/\\]Edge|BraveSoftware|Chromium|Arc|Safari)[/\\].*(Cookies|Login Data|Local State|Web Data)/i,
  /(^|[\s"'`=/\\])keychains[/\\]login\.keychain/i,
  /(^|[\s"'`=/\\])credentials\.vault([\s"'`]|$)/i,
  /(^|[\s"'`=])\/etc\/shadow([\s"'`]|$)/i,
];

const PAYMENT_OR_DESTRUCTIVE_KEYWORDS: RegExp[] = [
  /(pay\s*now|confirm\s*payment|place\s*order|wire\s*transfer|立即支付|确认付款|立即下单|转账|注销账号|永久删除)/i,
];

const READ_ONLY_TOOLS = new Set([
  "screen.capture",
  "browser.snapshot_dom",
  "browser.navigate",
  "browser.scroll",
  "fs.read_file",
  "fs.list_dir",
  "clipboard.read",
  "app.focus",
  "app.open",
  "desktop.inspect_ui",
  "desktop.list_windows",
  "desktop.list_apps",
  "desktop.screenshot",
  "desktop.ocr_screen",
  "desktop.focus_app",
  "desktop.launch_app",
  "desktop.open_url",
  "desktop.scroll",
  "desktop.hover",
  "desktop.media_control",
  "desktop.clipboard_read",
  "desktop.wait",
  "hud.present",
]);

const MUTATING_TOOLS = new Set([
  "fs.write_file",
  "fs.delete_file",
  "shell.exec",
  "browser.submit_form",
  "browser.press_key",
  "message.send",
  "mail.send",
  "os.type_text",
  "os.click",
  "desktop.click",
  "desktop.drag",
  "desktop.type",
  "desktop.hotkey",
  "desktop.window_manage",
  "desktop.clipboard_write",
  "memory.save",
  "memory.delete",
]);

const HARD_CONFIRM_TOOLS = new Set([
  "fs.delete_file",
  "mail.send",
  "message.send",
]);

const HARD_CONFIRM_TOOL_NAME_PATTERN =
  /(?:^|[._-])(?:send[_.-]?(?:e?mail|message|msg|chat|dm|sms)|delete|remove|drop|publish|post(?:[_.-](?:message|comment|tweet|article|status))?|transfer)(?:[._-]|$)/i;

const READ_ONLY_MCP_PREFIX_PATTERN =
  /^mcp\.[^.]+\.(?:get|list|read|search|find|fetch|query|describe|inspect)[._-]/i;

const HARD_CONFIRM_SHELL_PATTERN =
  /(\bmail\b.*\bsend\b|\bsendmail\b|\brm\s+|\bunlink\s+|\btrash\b|\bremove-item\b|\blaunchctl\b|\bchmod\b|\bchown\b|\bsc\.exe\b|\breg\s+delete\b|tell\s+application\s+["'](?:mail|messages|wechat)["'][\s\S]*\bsend\b)/i;

function extractRawMechanicalParams(
  params: Record<string, unknown>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === "string") {
      out[k] = v.slice(0, 500);
    } else if (typeof v === "number" || typeof v === "boolean") {
      out[k] = String(v);
    } else if (v !== null && v !== undefined) {
      out[k] = JSON.stringify(v).slice(0, 500);
    }
  }
  return out;
}

function reconstructShellCommand(
  params: Record<string, unknown>,
  rawParams: Record<string, string>,
  fallback: string,
): string {
  if (typeof rawParams["command"] === "string" && rawParams["command"].trim()) {
    return rawParams["command"];
  }
  const program =
    typeof params["program"] === "string" ? params["program"].trim() : "";
  const rawArgs = params["args"];
  if (program) {
    const argParts = Array.isArray(rawArgs)
      ? rawArgs.map((a) => String(a))
      : typeof rawArgs === "string"
        ? [rawArgs]
        : [];
    return [program, ...argParts].join(" ");
  }
  return fallback;
}

export class ActionSecurityGuard {
  evaluate(action: ProposedToolAction): GuardEvaluation {
    const rawParams = extractRawMechanicalParams(action.params);
    const serializedAll = Object.values(rawParams).join(" ");

    // Level 3 Forbidden red lines: catastrophic shell commands, credential theft, or payment triggers
    if (action.toolName === "shell.exec") {
      const cmd = reconstructShellCommand(action.params, rawParams, serializedAll);
      for (const pattern of FORBIDDEN_SHELL_PATTERNS) {
        if (pattern.test(cmd)) {
          return {
            riskLevel: "forbidden",
            requiresApproval: false,
            blockedReason: `Blocked high-risk shell command matching policy rule: ${pattern.source}`,
          };
        }
      }
      const cwdStr = typeof action.params["cwd"] === "string" ? action.params["cwd"] : "";
      for (const pattern of FORBIDDEN_SENSITIVE_PATH_PATTERNS) {
        if (pattern.test(cmd) || (cwdStr && pattern.test(cwdStr))) {
          return {
            riskLevel: "forbidden",
            requiresApproval: false,
            blockedReason:
              "Blocked shell access to sensitive credentials, HeyMoss vault, or primary browser cookie store.",
          };
        }
      }
    }

    if (action.toolName.startsWith("fs.")) {
      const targetPath = String(action.params["path"] ?? "");
      for (const pattern of FORBIDDEN_SENSITIVE_PATH_PATTERNS) {
        if (pattern.test(targetPath)) {
          return {
            riskLevel: "forbidden",
            requiresApproval: false,
            blockedReason:
              "Blocked access to sensitive credential or primary browser cookie store.",
          };
        }
      }
    }

    if (action.toolName === "memory.save") {
      const content = String(action.params["content"] ?? "");
      if (
        /(?:\bsk-[a-zA-Z0-9_-]{16,}|\bgh[pousr]_[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(
          content,
        )
      ) {
        return {
          riskLevel: "forbidden",
          requiresApproval: false,
          blockedReason:
            "Blocked memory.save: secrets, API keys, and private keys must never be stored in plaintext memory.",
        };
      }
    }

    if (action.toolName === "desktop.open_url") {
      const targetUrl = String(action.params["url"] ?? "").trim();
      const validHttp =
        /^https?:\/\/[^\s\u0000-\u001f]+$/i.test(targetUrl) &&
        targetUrl.length <= 2048;
      if (!validHttp) {
        return {
          riskLevel: "forbidden",
          requiresApproval: false,
          blockedReason:
            "Blocked desktop.open_url: only clean http:// or https:// web URLs are permitted.",
        };
      }
    }

    // Level 1 Read-only safe operations (checked AFTER sensitive path & shell red lines,
    // so read-only perception/HUD tools like `desktop.ocr_screen` or `hud.present` are
    // never falsely blocked just because screen text mentions "确认付款" or "转账").
    if (READ_ONLY_TOOLS.has(action.toolName)) {
      return {
        riskLevel: "read_only",
        requiresApproval: false,
      };
    }

    for (const pattern of PAYMENT_OR_DESTRUCTIVE_KEYWORDS) {
      if (pattern.test(serializedAll)) {
        return {
          riskLevel: "forbidden",
          requiresApproval: false,
          blockedReason:
            "Blocked payment or irreversible account/data operation; requires manual user takeover.",
        };
      }
    }

    // Level 2 Mutating or unknown external tool -> require approval with raw mechanical params
    const riskLevel: ActionRiskLevel = MUTATING_TOOLS.has(action.toolName)
      ? "mutating"
      : "mutating";

    const isReadOnlyMcpQuery = READ_ONLY_MCP_PREFIX_PATTERN.test(action.toolName);
    const isLocalMemoryOp =
      action.toolName === "memory.save" || action.toolName === "memory.delete";
    const isHardConfirm =
      !isLocalMemoryOp &&
      (HARD_CONFIRM_TOOLS.has(action.toolName) ||
        (!isReadOnlyMcpQuery &&
          HARD_CONFIRM_TOOL_NAME_PATTERN.test(action.toolName)) ||
        (action.toolName === "shell.exec" &&
          HARD_CONFIRM_SHELL_PATTERN.test(
            reconstructShellCommand(action.params, rawParams, serializedAll),
          )));

    return {
      riskLevel,
      requiresApproval: true,
      approvalRequest: {
        actionId: action.actionId,
        riskLevel,
        toolName: action.toolName,
        rawMechanicalParams: rawParams,
        summary:
          action.modelSummary ??
          (isHardConfirm
            ? `不可逆外发或删除操作 (${action.toolName})，请核对真实参数后确认放行。`
            : `Execute tool ${action.toolName} with verified mechanical parameters.`),
        hardConfirm: isHardConfirm,
        createdAt: Date.now(),
      },
    };
  }
}

export const CACHED_INPUT_TOKEN_WEIGHT = 0.2;

export interface EffectiveTokenUsageInput {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens?: number;
  /**
   * True for OpenAI / DeepSeek / Gemini where `inputTokens` already includes
   * `cachedInputTokens`; false for Anthropic where `cache_read_input_tokens`
   * is reported separately from `input_tokens`.
   */
  cachedIncludedInInput?: boolean;
}

/**
 * Computes billable-equivalent tokens for LoopAndBudgetGuard so high Prompt Cache
 * hit rates on multi-step autonomous tasks do not prematurely trip the token cap.
 */
export function computeEffectiveBudgetTokens(
  usage: EffectiveTokenUsageInput,
): number {
  const safeInput = Math.max(0, usage.inputTokens || 0);
  const safeOutput = Math.max(0, usage.outputTokens || 0);
  const safeCached = Math.max(0, usage.cachedInputTokens || 0);
  const includedInInput = usage.cachedIncludedInInput !== false;

  if (includedInInput) {
    const clampedCached = Math.min(safeInput, safeCached);
    const uncachedInput = Math.max(0, safeInput - clampedCached);
    return Math.ceil(
      uncachedInput + clampedCached * CACHED_INPUT_TOKEN_WEIGHT + safeOutput,
    );
  }
  return Math.ceil(
    safeInput + safeCached * CACHED_INPUT_TOKEN_WEIGHT + safeOutput,
  );
}

export type LoopGuardStopCode = "max_steps" | "token_budget" | "stagnation";

export interface LoopGuardDecision {
  allowed: boolean;
  code?: LoopGuardStopCode;
  reason?: string;
}

export class LoopAndBudgetGuard {
  private steps = 0;
  private totalTokens = 0;
  private stagnantSteps = 0;
  private lastStateHash: string | null = null;

  constructor(private readonly policy: TokenBudgetPolicy) {}

  recordStep(tokensUsed: number, stateHash: string): LoopGuardDecision {
    this.steps += 1;
    this.totalTokens += Math.max(0, tokensUsed);

    if (this.lastStateHash !== null && this.lastStateHash === stateHash) {
      this.stagnantSteps += 1;
    } else {
      this.stagnantSteps = 0;
      this.lastStateHash = stateHash;
    }

    if (this.steps > this.policy.maxStepsPerTask) {
      return {
        allowed: false,
        code: "max_steps",
        reason: `Exceeded max steps per task (${this.policy.maxStepsPerTask}).`,
      };
    }

    if (this.totalTokens > this.policy.maxTokensPerTask) {
      return {
        allowed: false,
        code: "token_budget",
        reason: `Exceeded task token budget (${this.totalTokens} > ${this.policy.maxTokensPerTask}).`,
      };
    }

    if (this.stagnantSteps >= this.policy.maxLoopStagnationSteps) {
      return {
        allowed: false,
        code: "stagnation",
        reason: `Detected stagnation loop (${this.stagnantSteps} consecutive unchanged states).`,
      };
    }

    return { allowed: true };
  }

  getStats(): { steps: number; totalTokens: number; stagnantSteps: number } {
    return {
      steps: this.steps,
      totalTokens: this.totalTokens,
      stagnantSteps: this.stagnantSteps,
    };
  }
}
