import React from "react";
import type { ActionApprovalPolicy, SecretStorageMode } from "@heymoss/shared";
import { clearAuditTimeline, listConfiguredProviders } from "../../bridge";
import type { SecurityTabProps } from "./types";

export function SecurityTab({
  config,
  latestConfigRef,
  msg,
  persistConfig,
  showToast,
  setConfiguredKeys,
  systemPermissions,
  missingPermissionsCount,
  auditEntries,
  setAuditEntries,
  newBlacklistApp,
  setNewBlacklistApp,
  refreshPermissions,
  refreshAuditAndSkills,
  getPermissionMeta,
  handleOpenPermissionSettings,
  renderAuditRow,
}: SecurityTabProps): React.ReactElement {
  return (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.security.title}</h2>
              <span className="status-pill-badge">
                <span
                  className={`status-dot ${missingPermissionsCount > 0 ? "amber" : ""}`}
                />
                {missingPermissionsCount > 0
                  ? msg.security.missingCount(missingPermissionsCount)
                  : msg.security.allGranted}
              </span>
            </div>

            <div className="obs-card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span className="control-title">
                  {msg.security.permissionsTitle}
                </span>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void refreshPermissions(true)}
                >
                  {msg.security.recheck}
                </button>
              </div>

              <div className="control-list">
                {systemPermissions.map((perm) => {
                  const meta = getPermissionMeta(perm.id);
                  return (
                    <div key={perm.id} className="control-row">
                      <div className="control-label-col">
                        <span className="control-title">{meta.title}</span>
                        <span className="control-sub">{meta.purpose}</span>
                      </div>
                      <div className="perm-action-group">
                        {!perm.requiresOsGrant ? (
                          <span className="perm-pill ok">
                            {msg.security.osDefaultReady}
                          </span>
                        ) : perm.granted ? (
                          <span className="perm-pill ok">
                            {msg.security.granted}
                          </span>
                        ) : (
                          <>
                            <span className="perm-pill warn">
                              {msg.security.notGranted}
                            </span>
                            {perm.canOpenSettings && (
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() =>
                                  void handleOpenPermissionSettings(perm.id)
                                }
                              >
                                {msg.security.openSettings}
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {missingPermissionsCount > 0 && (
                <div className="hint-text">{msg.security.grantTip}</div>
              )}
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.security.visionShieldTitle}
                    </span>
                    <span className="control-sub">
                      {msg.security.visionShieldSub}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(config.screenVisionPaused)}
                    className={`obs-switch ${config.screenVisionPaused ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig(
                        {
                          ...latestConfigRef.current,
                          screenVisionPaused: !Boolean(
                            latestConfigRef.current.screenVisionPaused,
                          ),
                        },
                        msg.security.visionShieldTitle,
                      )
                    }
                  />
                </div>

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.security.approvalPolicyTitle}
                    </span>
                    <span className="control-sub">
                      {msg.security.approvalPolicySub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["always_ask", msg.security.approvalAlwaysAsk],
                        ["auto_allow", msg.security.approvalAutoAllow],
                      ] as Array<[ActionApprovalPolicy, string]>
                    ).map(([policy, label]) => (
                      <button
                        key={policy}
                        type="button"
                        className={`seg-btn ${(config.actionApprovalPolicy ?? "always_ask") === policy ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              actionApprovalPolicy: policy,
                            },
                            label,
                          )
                        }
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="control-row">
                  <div className="control-label-col">
                    <span className="control-title">
                      {msg.security.secretStorageTitle}
                    </span>
                    <span className="control-sub">
                      {msg.security.secretStorageSub}
                    </span>
                  </div>
                  <div className="segmented-control">
                    {(
                      [
                        ["local_encrypted", msg.security.secretLocalEncrypted],
                        ["system_keychain", msg.security.secretSystemKeychain],
                      ] as Array<[SecretStorageMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        className={`seg-btn ${(config.secretStorageMode ?? "local_encrypted") === mode ? "active" : ""}`}
                        onClick={() => {
                          if (
                            (config.secretStorageMode ?? "local_encrypted") ===
                            mode
                          ) {
                            return;
                          }
                          void (async () => {
                            try {
                              await persistConfig(
                                {
                                  ...latestConfigRef.current,
                                  secretStorageMode: mode,
                                },
                                label,
                              );
                              setConfiguredKeys(
                                await listConfiguredProviders(),
                              );
                            } catch (err) {
                              showToast(
                                err instanceof Error
                                  ? err.message
                                  : String(err),
                                3500,
                              );
                            }
                          })();
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="obs-card">
              <div className="control-title">{msg.security.blacklistTitle}</div>
              <div className="input-action-row">
                <input
                  className="obs-input"
                  value={newBlacklistApp}
                  onChange={(e) => setNewBlacklistApp(e.target.value)}
                  placeholder={msg.security.blacklistPlaceholder}
                />
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    const val = newBlacklistApp.trim();
                    if (!val || config.privacyBlacklistApps.includes(val)) {
                      return;
                    }
                    setNewBlacklistApp("");
                    void persistConfig(
                      {
                        ...latestConfigRef.current,
                        privacyBlacklistApps: [
                          ...latestConfigRef.current.privacyBlacklistApps,
                          val,
                        ],
                      },
                      val,
                    );
                  }}
                >
                  {msg.security.add}
                </button>
              </div>
              <div className="chip-wrap">
                {config.privacyBlacklistApps.map((app) => (
                  <button
                    key={app}
                    type="button"
                    className="tag-chip"
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        privacyBlacklistApps:
                          latestConfigRef.current.privacyBlacklistApps.filter(
                            (x) => x !== app,
                          ),
                      })
                    }
                  >
                    {app} ×
                  </button>
                ))}
              </div>
            </div>

            <div className="obs-card">
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span className="control-title">{msg.security.auditTitle}</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void refreshAuditAndSkills()}
                  >
                    {msg.security.refresh}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => {
                      void clearAuditTimeline().then(() => setAuditEntries([]));
                      showToast(msg.security.clear);
                    }}
                  >
                    {msg.security.clear}
                  </button>
                </div>
              </div>

              {auditEntries.length === 0 ? (
                <div className="hint-text mono">{msg.security.noAudit}</div>
              ) : (
                <div className="audit-timeline">
                  {auditEntries.map(renderAuditRow)}
                </div>
              )}
            </div>
          </section>
  );
}
