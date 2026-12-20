import React, { useState } from "react";
import {
  BUILTIN_MCP_PRESETS,
  type ExecutionMode,
  type McpHealthCheckResult,
  type McpServerConfig,
} from "@heymoss/shared";
import {
  ActivityPulseIcon,
  CheckIcon,
  CloseIcon,
  PipIcon,
  PlusIcon,
} from "../../components/Icons";
import {
  checkMcpServerHealth,
  deleteSkill,
  openDesktopWindow,
  replaySkill,
} from "../../bridge";
import type { AutomationTabProps } from "./types";

export function AutomationTab({
  config,
  latestConfigRef,
  msg,
  persistConfig,
  showToast,
  isWindowsPlatform,
  skills,
  mcpName,
  setMcpName,
  mcpCommand,
  setMcpCommand,
  mcpArgs,
  setMcpArgs,
  refreshAuditAndSkills,
}: AutomationTabProps): React.ReactElement {
  const [testingMcpIds, setTestingMcpIds] = useState<Record<string, boolean>>(
    {},
  );
  const [mcpHealthMap, setMcpHealthMap] = useState<
    Record<string, McpHealthCheckResult>
  >({});

  const handleTestMcp = async (server: McpServerConfig) => {
    setTestingMcpIds((prev) => ({ ...prev, [server.id]: true }));
    try {
      const result = await checkMcpServerHealth(server);
      setMcpHealthMap((prev) => ({ ...prev, [server.id]: result }));
      showToast(
        result.ok
          ? `${server.name}: ${msg.mcp.healthOk(result.toolCount, result.latencyMs)}`
          : `${server.name}: ${result.error || msg.mcp.healthFail}`,
        result.ok ? 2400 : 3800,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      setMcpHealthMap((prev) => ({
        ...prev,
        [server.id]: {
          ok: false,
          serverId: server.id,
          latencyMs: 0,
          toolCount: 0,
          tools: [],
          error: errMsg,
        },
      }));
      showToast(`${server.name}: ${errMsg}`, 3800);
    } finally {
      setTestingMcpIds((prev) => ({ ...prev, [server.id]: false }));
    }
  };

  return (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.execution.title}</h2>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void openDesktopWindow("pip-stage")}
              >
                <PipIcon size={13} />
                {msg.execution.openPip}
              </button>
            </div>

            <div>
              <div className="section-heading">{msg.execution.modeSection}</div>
              <div className="exec-mode-grid">
                {(
                  [
                    ["auto", msg.execution.autoTitle, msg.execution.autoDesc],
                    [
                      "host_native",
                      msg.execution.hostTitle,
                      msg.execution.hostDesc,
                    ],
                    [
                      "virtual_stage",
                      msg.execution.virtualTitle,
                      msg.execution.virtualDesc,
                    ],
                  ] as Array<[ExecutionMode, string, string]>
                ).map(([mode, title, desc]) => (
                  <button
                    key={mode}
                    type="button"
                    className={`exec-mode-card ${config.executionMode === mode ? "selected" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        { ...latestConfigRef.current, executionMode: mode },
                        title,
                      )
                    }
                  >
                    <span className="exec-mode-title">{title}</span>
                    <span className="exec-mode-desc">{desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.execution.actionOverlay}
                    </span>
                    <span className="control-sub">
                      {msg.execution.actionOverlaySub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={config.showActionOverlay !== false}
                    className={`obs-switch ${config.showActionOverlay !== false ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          showActionOverlay: !(
                            config.showActionOverlay !== false
                          ),
                        },
                        msg.execution.actionOverlay,
                      )
                    }
                  />
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.execution.shortcuts}
                  </span>
                  <div className="chip-wrap">
                    <span className="kbd-chip">
                      {isWindowsPlatform
                        ? msg.execution.scCommandWin
                        : msg.execution.scCommand}
                    </span>
                    <span className="kbd-chip">
                      {isWindowsPlatform
                        ? msg.execution.scVoiceWin
                        : msg.execution.scVoice}
                    </span>
                    <span className="kbd-chip">{msg.execution.scStop}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="obs-card">
              <div className="control-title">{msg.mcp.serverTitle}</div>

              <div className="mcp-preset-section">
                <span className="control-sub">{msg.mcp.presetsTitle}</span>
                <div className="chip-wrap">
                  {BUILTIN_MCP_PRESETS.map((preset) => {
                    const exists = config.mcpServers.some(
                      (s) => s.id === preset.id,
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className={`mcp-preset-chip ${exists ? "installed" : ""}`}
                        disabled={exists}
                        title={`${preset.description} (${preset.command} ${preset.args.join(" ")})`}
                        onClick={() => {
                          if (exists) return;
                          const server: McpServerConfig = {
                            id: preset.id,
                            name: preset.name,
                            transport: "stdio",
                            enabled: true,
                            command: preset.command,
                            args: [...preset.args],
                          };
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              mcpServers: [
                                ...latestConfigRef.current.mcpServers,
                                server,
                              ],
                            },
                            msg.mcp.presetAddedToast(preset.name),
                          );
                        }}
                      >
                        {exists ? (
                          <CheckIcon size={11} />
                        ) : (
                          <PlusIcon size={11} />
                        )}
                        <span>{preset.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="two-col-grid">
                <input
                  className="obs-input"
                  value={mcpName}
                  onChange={(e) => setMcpName(e.target.value)}
                  placeholder={msg.mcp.namePlaceholder}
                />
                <input
                  className="obs-input mono"
                  value={mcpCommand}
                  onChange={(e) => setMcpCommand(e.target.value)}
                  placeholder={msg.mcp.cmdPlaceholder}
                />
              </div>
              <div className="input-action-row">
                <input
                  className="obs-input mono"
                  value={mcpArgs}
                  onChange={(e) => setMcpArgs(e.target.value)}
                  placeholder={msg.mcp.argsPlaceholder}
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const cleanName = mcpName.trim();
                    const cleanCmd = mcpCommand.trim();
                    if (!cleanName || !cleanCmd) return;
                    const baseId =
                      cleanName.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") ||
                      "mcp-server";
                    const existingIds = new Set(
                      latestConfigRef.current.mcpServers.map((s) => s.id),
                    );
                    let uniqueId = baseId;
                    let suffix = 2;
                    while (existingIds.has(uniqueId)) {
                      uniqueId = `${baseId}-${suffix++}`;
                    }
                    const server: McpServerConfig = {
                      id: uniqueId,
                      name: cleanName,
                      transport: "stdio",
                      enabled: true,
                      command: cleanCmd,
                      args: mcpArgs.trim() ? mcpArgs.trim().split(/\s+/) : [],
                    };
                    setMcpName("");
                    void persistConfig(
                      {
                        ...latestConfigRef.current,
                        mcpServers: [
                          ...latestConfigRef.current.mcpServers,
                          server,
                        ],
                      },
                      cleanName,
                    );
                  }}
                >
                  {msg.mcp.add}
                </button>
              </div>

              {config.mcpServers.length > 0 && (
                <div className="mcp-server-list">
                  {config.mcpServers.map((s) => {
                    const health = mcpHealthMap[s.id];
                    const isTesting = Boolean(testingMcpIds[s.id]);
                    return (
                      <div key={s.id} className="mcp-server-row">
                        <div className="mcp-server-info">
                          <span
                            className={`status-dot ${
                              health
                                ? health.ok
                                  ? ""
                                  : "rose"
                                : s.enabled
                                  ? ""
                                  : "amber"
                            }`}
                          />
                          <span className="mcp-server-name">{s.name}</span>
                          <span className="mcp-server-cmd mono">
                            {s.command} {(s.args ?? []).join(" ")}
                          </span>
                          {health && (
                            <span
                              className={`mcp-health-pill mono ${health.ok ? "ok" : "err"}`}
                              title={
                                health.ok
                                  ? health.tools.join(", ")
                                  : health.error || msg.mcp.healthFail
                              }
                            >
                              {health.ok
                                ? msg.mcp.healthOk(
                                    health.toolCount,
                                    health.latencyMs,
                                  )
                                : msg.mcp.healthFail}
                            </span>
                          )}
                        </div>
                        <div className="perm-action-group">
                          <button
                            type="button"
                            className="mini-btn"
                            disabled={isTesting}
                            onClick={() => void handleTestMcp(s)}
                            title={msg.mcp.testHealth}
                          >
                            <ActivityPulseIcon size={11} />
                            <span>
                              {isTesting
                                ? msg.mcp.testingHealth
                                : msg.mcp.testHealth}
                            </span>
                          </button>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={s.enabled}
                            className={`obs-switch ${s.enabled ? "on" : ""}`}
                            onClick={() =>
                              void persistConfig({
                                ...latestConfigRef.current,
                                mcpServers: latestConfigRef.current.mcpServers.map(
                                  (item) =>
                                    item.id === s.id
                                      ? { ...item, enabled: !item.enabled }
                                      : item,
                                ),
                              })
                            }
                          />
                          <button
                            type="button"
                            className="icon-ghost-btn close-btn"
                            title={msg.mcp.remove}
                            onClick={() =>
                              void persistConfig(
                                {
                                  ...latestConfigRef.current,
                                  mcpServers:
                                    latestConfigRef.current.mcpServers.filter(
                                      (x) => x.id !== s.id,
                                    ),
                                },
                                `${s.name} · ${msg.mcp.remove}`,
                              )
                            }
                          >
                            <CloseIcon size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {skills.length > 0 && (
              <div className="obs-card">
                <div className="control-title">{msg.mcp.skillsTitle}</div>
                <div className="audit-timeline">
                  {skills.map((sk) => (
                    <div key={sk.id} className="audit-line">
                      <div className="audit-line-left">
                        <span className="status-dot" />
                        <span className="audit-tool">{sk.name}</span>
                        {sk.source === "auto" && (
                          <span className="skill-source-pill">
                            {msg.mcp.autoSkillBadge}
                          </span>
                        )}
                        <span className="audit-detail">
                          {sk.steps.length}s · ×{sk.replayCount}
                        </span>
                      </div>
                      <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="mini-btn active"
                          onClick={() => {
                            void replaySkill(sk.id).then((rep) => {
                              showToast(
                                `${rep.ok ? "OK" : "ERR"} · ${rep.tokensSpent ?? 0} tok`,
                              );
                              void refreshAuditAndSkills();
                            });
                          }}
                        >
                          {msg.mcp.replay}
                        </button>
                        <button
                          type="button"
                          className="mini-btn"
                          onClick={() =>
                            void deleteSkill(sk.id).then(() =>
                              refreshAuditAndSkills(),
                            )
                          }
                        >
                          {msg.mcp.remove}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
  );
}
