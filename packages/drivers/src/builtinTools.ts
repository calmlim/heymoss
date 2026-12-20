import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

function expandHomePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}
import {
  ActionSecurityGuard,
  ApprovalGate,
  AuditTimeline,
  wrapUntrustedData,
  type ProposedToolAction,
} from "@heymoss/security-guard";
import type { ApprovalRequest } from "@heymoss/shared";
import {
  buildSanitizedSubprocessEnv,
  wrapCommandWithOsSandbox,
} from "./shellSandbox.js";

const execFileAsync = promisify(execFile);

/**
 * Safely splits a command line string into argv tokens respecting single/double quotes
 * without ever spawning an intermediate shell interpreter.
 * Only unescapes `\"` inside double quotes so Windows paths such as `"C:\Users\name\file.txt"`
 * and UNC paths `"\\server\share"` preserve their backslashes intact.
 */
export function splitArgvSafe(raw: string): string[] {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (
        ch === "\\" &&
        quote === '"' &&
        i + 1 < raw.length &&
        raw[i + 1] === '"'
      ) {
        cur += '"';
        i += 1;
      } else {
        cur += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

export interface ToolExecutionContext {
  turnId?: string;
  onApprovalRequired?: (request: ApprovalRequest) => void;
  approvalTimeoutMs?: number;
  /**
   * When true (`actionApprovalPolicy === "auto_allow"`), Level 2 mutating tools
   * run without blocking for a confirmation popover. Level 3 `forbidden` rules
   * are STILL hard-blocked unconditionally.
   */
  autoAllowMutating?: boolean;
}

export interface ToolExecutionOutcome {
  ok: boolean;
  output: string;
  decision:
    | "auto_allowed"
    | "user_approved"
    | "user_denied"
    | "blocked_forbidden"
    | "blocked_privacy"
    | "aborted_timeout";
}

/**
 * Unified guarded executor: EVERY tool execution MUST pass through
 * `ActionSecurityGuard` + `ApprovalGate` + `AuditTimeline` (Red Line #3).
 */
export class GuardedToolExecutor {
  constructor(
    private readonly guard: ActionSecurityGuard,
    private readonly approvalGate: ApprovalGate,
    private readonly audit: AuditTimeline,
  ) {}

  async execute(
    action: ProposedToolAction,
    runner: (params: Record<string, unknown>) => Promise<string>,
    ctx: ToolExecutionContext = {},
  ): Promise<ToolExecutionOutcome> {
    const evalRes = this.guard.evaluate(action);
    const rawParams =
      evalRes.approvalRequest?.rawMechanicalParams ??
      Object.fromEntries(
        Object.entries(action.params).map(([k, v]) => [
          k,
          typeof v === "string" ? v.slice(0, 500) : JSON.stringify(v).slice(0, 500),
        ]),
      );

    if (evalRes.riskLevel === "forbidden") {
      const msg = evalRes.blockedReason ?? "Blocked by security policy";
      this.audit.record({
        turnId: ctx.turnId,
        toolName: action.toolName,
        riskLevel: "forbidden",
        decision: "blocked_forbidden",
        rawMechanicalParams: rawParams,
        resultSummary: msg,
      });
      return { ok: false, output: msg, decision: "blocked_forbidden" };
    }

    let decision: ToolExecutionOutcome["decision"] = "auto_allowed";
    const mustAskUser =
      evalRes.requiresApproval &&
      evalRes.approvalRequest &&
      (!ctx.autoAllowMutating || Boolean(evalRes.approvalRequest.hardConfirm));
    if (mustAskUser && evalRes.approvalRequest) {
      const approvalPromise = this.approvalGate.requestApproval(
        evalRes.approvalRequest,
        ctx.approvalTimeoutMs ?? 60_000,
      );
      ctx.onApprovalRequired?.(evalRes.approvalRequest);
      const resolution = await approvalPromise;
      decision = resolution.decision;
      if (!resolution.approved) {
        this.audit.record({
          turnId: ctx.turnId,
          toolName: action.toolName,
          riskLevel: evalRes.riskLevel,
          decision,
          rawMechanicalParams: rawParams,
          resultSummary: resolution.reason,
        });
        return { ok: false, output: resolution.reason, decision };
      }
    }

    try {
      const output = await runner(action.params);
      this.audit.record({
        turnId: ctx.turnId,
        toolName: action.toolName,
        riskLevel: evalRes.riskLevel,
        decision,
        rawMechanicalParams: rawParams,
        resultSummary: output.slice(0, 200),
      });
      return { ok: true, output, decision };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      this.audit.record({
        turnId: ctx.turnId,
        toolName: action.toolName,
        riskLevel: evalRes.riskLevel,
        decision,
        rawMechanicalParams: rawParams,
        resultSummary: `Error: ${errMsg.slice(0, 180)}`,
      });
      return { ok: false, output: errMsg, decision };
    }
  }

  async runBuiltinTool(
    toolName: string,
    params: Record<string, unknown>,
    ctx: ToolExecutionContext = {},
  ): Promise<ToolExecutionOutcome> {
    const actionId = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    return this.execute(
      { actionId, toolName, params },
      async (p) => {
        switch (toolName) {
          case "fs.read_file": {
            const target = path.resolve(expandHomePath(String(p["path"] ?? "")));
            const content = await fs.readFile(target, "utf-8");
            return wrapUntrustedData(`file:${target}`, content.slice(0, 16_000));
          }
          case "fs.list_dir": {
            const target = path.resolve(expandHomePath(String(p["path"] ?? ".")));
            const entries = await fs.readdir(target, { withFileTypes: true });
            const listing = entries
              .slice(0, 120)
              .map((e) => `${e.isDirectory() ? "[dir]" : "[file]"} ${e.name}`)
              .join("\n");
            return wrapUntrustedData(`dir:${target}`, listing);
          }
          case "fs.write_file": {
            const target = path.resolve(expandHomePath(String(p["path"] ?? "")));
            const content = String(p["content"] ?? "");
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, content, "utf-8");
            return `Successfully wrote ${Buffer.byteLength(content, "utf-8")} bytes to ${target}`;
          }
          case "fs.delete_file": {
            const target = path.resolve(expandHomePath(String(p["path"] ?? "")));
            await fs.unlink(target);
            return `Deleted file ${target}`;
          }
          case "shell.exec": {
            const useShell = p["shell"] === true;
            const rawCwd = typeof p["cwd"] === "string" && p["cwd"].trim()
              ? path.resolve(expandHomePath(p["cwd"]))
              : undefined;
            const rawTimeout = typeof p["timeoutMs"] === "number" && Number.isFinite(p["timeoutMs"])
              ? Math.max(1_000, Math.min(60_000, Math.round(p["timeoutMs"])))
              : 15_000;

            let execProgram = "";
            let execArgs: string[] = [];
            let sourceTag = "shell";

            if (useShell) {
              const script =
                typeof p["command"] === "string" && p["command"].trim()
                  ? p["command"].trim()
                  : [
                      String(p["program"] ?? "").trim(),
                      ...(Array.isArray(p["args"]) ? p["args"].map((a) => String(a)) : []),
                    ]
                      .filter(Boolean)
                      .join(" ");
              if (!script) {
                throw new Error("shell.exec with shell=true requires a non-empty `command` script");
              }
              if (process.platform === "win32") {
                const encoded = Buffer.from(script, "utf16le").toString("base64");
                execProgram = "powershell.exe";
                execArgs = ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded];
                sourceTag = "powershell";
              } else {
                execProgram = process.platform === "darwin" ? "/bin/zsh" : "/bin/sh";
                execArgs = ["-c", script];
                sourceTag = process.platform === "darwin" ? "zsh" : "sh";
              }
            } else {
              let program = String(p["program"] ?? "").trim();
              let args = Array.isArray(p["args"])
                ? p["args"].map((a) => String(a))
                : [];
              if (!program && typeof p["command"] === "string" && p["command"].trim()) {
                const tokens = splitArgvSafe(p["command"].trim());
                program = tokens[0] ?? "";
                args = tokens.slice(1);
              }
              if (!program) {
                throw new Error("shell.exec requires explicit `program` executable name or `command`");
              }
              execProgram = program;
              execArgs = args;
              sourceTag = program;
            }

            const sandboxed = wrapCommandWithOsSandbox(execProgram, execArgs);
            const { stdout, stderr } = await execFileAsync(
              sandboxed.program,
              sandboxed.args,
              {
                timeout: rawTimeout,
                maxBuffer: 1024 * 1024,
                windowsHide: true,
                env: buildSanitizedSubprocessEnv(),
                ...(rawCwd ? { cwd: rawCwd } : {}),
              },
            );
            const combined = stdout && stderr ? `${stdout}\n[stderr]\n${stderr}` : stdout || stderr;
            return wrapUntrustedData(
              `shell:${sourceTag}`,
              combined.slice(0, 8000),
            );
          }
          default:
            throw new Error(`Unknown builtin tool: ${toolName}`);
        }
      },
      ctx,
    );
  }
}
