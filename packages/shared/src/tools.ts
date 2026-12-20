import { z } from "zod";

export const McpServerTransportSchema = z.enum(["stdio", "http"]);
export type McpServerTransport = z.infer<typeof McpServerTransportSchema>;

export const McpServerConfigSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  transport: McpServerTransportSchema,
  enabled: z.boolean().default(true),
  /** For stdio transport */
  command: z.string().optional(),
  args: z.array(z.string()).default([]),
  /** For Streamable HTTP transport */
  url: z.string().url().optional(),
});
export type McpServerConfig = z.infer<typeof McpServerConfigSchema>;

export const McpHealthCheckResultSchema = z.object({
  ok: z.boolean(),
  serverId: z.string(),
  latencyMs: z.number().nonnegative(),
  toolCount: z.number().int().nonnegative().default(0),
  tools: z.array(z.string()).default([]),
  error: z.string().optional(),
});
export type McpHealthCheckResult = z.infer<typeof McpHealthCheckResultSchema>;

export interface McpPresetTemplate {
  id: string;
  name: string;
  command: string;
  args: string[];
  description: string;
}

/**
 * Curated open-source community MCP server presets requiring zero Python runtime
 * (pure Node/npx standard Model Context Protocol servers, Red Lines #2 & #6).
 */
export const BUILTIN_MCP_PRESETS: readonly McpPresetTemplate[] = [
  {
    id: "filesystem",
    name: "Filesystem",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", "."],
    description: "Structured workspace file search & edit tools",
  },
  {
    id: "memory",
    name: "Knowledge Graph",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory"],
    description: "Persistent entity & relation graph memory",
  },
  {
    id: "sequential-thinking",
    name: "Sequential Thinking",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking"],
    description: "Step-by-step dynamic reasoning scratchpad",
  },
  {
    id: "playwright",
    name: "Playwright",
    command: "npx",
    args: ["-y", "@playwright/mcp@latest"],
    description: "Official Playwright accessibility-tree browser tools",
  },
  {
    id: "github",
    name: "GitHub",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-github"],
    description: "Issues, PRs, code search & repository workflows",
  },
];

export const ToolSourceSchema = z.enum([
  "tier0_local",
  "builtin_os",
  "mcp",
  "browser_pip",
]);
export type ToolSource = z.infer<typeof ToolSourceSchema>;

export const ToolDefinitionSchema = z.object({
  name: z.string().min(1),
  description: z.string(),
  source: ToolSourceSchema,
  serverId: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).default({}),
});
export type ToolDefinition = z.infer<typeof ToolDefinitionSchema>;

export const AuditDecisionSchema = z.enum([
  "auto_allowed",
  "user_approved",
  "user_denied",
  "blocked_forbidden",
  "blocked_privacy",
  "aborted_timeout",
]);
export type AuditDecision = z.infer<typeof AuditDecisionSchema>;

export const AuditEntrySchema = z.object({
  id: z.string().min(1),
  timestamp: z.number().nonnegative(),
  turnId: z.string().optional(),
  toolName: z.string().min(1),
  riskLevel: z.enum(["read_only", "mutating", "forbidden"]),
  decision: AuditDecisionSchema,
  rawMechanicalParams: z.record(z.string(), z.string()),
  resultSummary: z.string(),
});
export type AuditEntry = z.infer<typeof AuditEntrySchema>;
