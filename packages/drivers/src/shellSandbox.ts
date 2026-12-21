import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MACOS_SANDBOX_EXEC_BIN = "/usr/bin/sandbox-exec";

const SENSITIVE_ENV_NAME_RE =
  /(?:^|_)(?:API_?KEY|SECRET(?:_KEY)?|ACCESS_TOKEN|REFRESH_TOKEN|AUTH_TOKEN|PRIVATE_KEY|PASSWORD|PASSWD|SESSION_TOKEN|BEARER_TOKEN|CREDENTIAL|CREDENTIALS)$/i;

const EXPLICIT_SENSITIVE_ENV_KEYS = new Set<string>([
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "DEEPSEEK_API_KEY",
  "GEMINI_API_KEY",
  "GOOGLE_API_KEY",
  "OPENROUTER_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "AZURE_OPENAI_API_KEY",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "GITLAB_TOKEN",
  "NPM_TOKEN",
  "HEYMOSS_SESSION_TOKEN",
  "SSH_AUTH_SOCK",
]);

let cachedSandboxExecAvailable: boolean | null = null;

function isMacOsSandboxExecAvailable(): boolean {
  if (process.platform !== "darwin") return false;
  if (cachedSandboxExecAvailable !== null) return cachedSandboxExecAvailable;
  try {
    fs.accessSync(MACOS_SANDBOX_EXEC_BIN, fs.constants.X_OK);
    cachedSandboxExecAvailable = true;
  } catch {
    cachedSandboxExecAvailable = false;
  }
  return cachedSandboxExecAvailable;
}

/**
 * Strips API keys, cloud secrets, tokens, and SSH agent sockets from child
 * process environments before running LLM-authored shell commands (Red Line #5).
 */
export function buildSanitizedSubprocessEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    const upper = key.toUpperCase();
    if (
      EXPLICIT_SENSITIVE_ENV_KEYS.has(upper) ||
      SENSITIVE_ENV_NAME_RE.test(key)
    ) {
      continue;
    }
    sanitized[key] = value;
  }
  sanitized["HEYMOSS_SANDBOXED"] = "1";
  return sanitized;
}

function escapeSbplString(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function escapeSbplRegex(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/"/g, '\\"');
}

function resolveCanonicalPaths(rawPath: string): string[] {
  const normalized = path.resolve(rawPath);
  const paths = new Set<string>([normalized]);
  try {
    paths.add(fs.realpathSync(normalized));
  } catch {
    // Path may not exist yet; keep the resolved path plus parent realpath variant
    try {
      const parentReal = fs.realpathSync(path.dirname(normalized));
      paths.add(path.join(parentReal, path.basename(normalized)));
    } catch {
      // ignore
    }
  }
  return Array.from(paths);
}

/**
 * Generates a macOS Seatbelt (SBPL) sandbox profile that allows normal local
 * tooling while kernel-blocking read/write access to SSH keys, AWS credentials,
 * Keychains, HeyMoss's encrypted vault, and primary browser cookie/password DBs.
 */
export function buildMacOsSeatbeltProfile(
  homeDir: string = os.homedir(),
  extraDenyPaths: string[] = [],
): string {
  const homes = resolveCanonicalPaths(homeDir);
  const rules: string[] = [
    '(literal "/etc/shadow")',
    '(literal "/private/etc/shadow")',
  ];

  for (const home of homes) {
    const h = escapeSbplString(home);
    const hRe = escapeSbplRegex(home);
    rules.push(`(subpath "${h}/.ssh")`);
    rules.push(`(subpath "${h}/.aws")`);
    rules.push(`(subpath "${h}/Library/Keychains")`);
    rules.push(
      `(literal "${h}/Library/Application Support/heymoss/credentials.vault")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/heymoss/chat_history.json")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/heymoss/history.json")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/heymoss/memory.json")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/heymoss/token_usage.json")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/mingor/credentials.vault")`,
    );
    rules.push(
      `(literal "${h}/Library/Application Support/ai.heymoss.desktop/credentials.vault")`,
    );
    rules.push(`(literal "${h}/.config/heymoss/credentials.vault")`);
    rules.push(`(literal "${h}/.config/mingor/credentials.vault")`);
    rules.push(`(literal "${h}/.heymoss/credentials.vault")`);
    rules.push(`(subpath "${h}/Library/Cookies")`);
    rules.push(
      `(regex #"^${hRe}/Library/Safari/Cookies.*$")`,
    );
    rules.push(
      `(regex #"^${hRe}/Library/Application Support/(Google/Chrome|Microsoft Edge|BraveSoftware|Chromium|Arc)/.*(Cookies|Login Data|Local State|Web Data).*$")`,
    );
  }

  for (const extra of extraDenyPaths) {
    if (!extra.trim()) continue;
    for (const candidate of resolveCanonicalPaths(extra)) {
      rules.push(`(subpath "${escapeSbplString(candidate)}")`);
    }
  }

  const deduped = Array.from(new Set(rules));
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-read* file-write*",
    ...deduped.map((r) => `  ${r}`),
    ")",
  ].join("\n");
}

export interface SandboxedCommandSpec {
  program: string;
  args: string[];
  sandboxEngine: "macos_seatbelt" | "env_sanitized_only";
}

export interface ShellSandboxOptions {
  homeDir?: string;
  extraDenyPaths?: string[];
  platform?: NodeJS.Platform;
  sandboxExecAvailable?: boolean;
}

/**
 * Wraps an outgoing `shell.exec` process invocation with an OS-level path
 * sandbox when supported (macOS Seatbelt `/usr/bin/sandbox-exec`).
 */
export function wrapCommandWithOsSandbox(
  execProgram: string,
  execArgs: string[],
  options: ShellSandboxOptions = {},
): SandboxedCommandSpec {
  const platform = options.platform ?? process.platform;
  const seatbeltReady =
    options.sandboxExecAvailable ??
    (platform === "darwin" && isMacOsSandboxExecAvailable());

  if (platform === "darwin" && seatbeltReady) {
    const profile = buildMacOsSeatbeltProfile(
      options.homeDir ?? os.homedir(),
      options.extraDenyPaths,
    );
    return {
      program: MACOS_SANDBOX_EXEC_BIN,
      args: ["-p", profile, "--", execProgram, ...execArgs],
      sandboxEngine: "macos_seatbelt",
    };
  }

  return {
    program: execProgram,
    args: execArgs,
    sandboxEngine: "env_sanitized_only",
  };
}
