import React from "react";
import { CheckIcon } from "../../components/Icons";
import type { UiMessages } from "../../i18n";
import type { PendingStageApproval } from "./stageLogic";

interface Props {
  approval: PendingStageApproval;
  msg: UiMessages;
  onDecision: (approved: boolean) => void;
}

export function StageApprovalCard({
  approval,
  msg,
  onDecision,
}: Props): React.ReactElement {
  return (
    <div
      className={`ambient-approval-card ${approval.hardConfirm ? "hard-confirm" : ""}`}
    >
      <div className="ambient-approval-head">
        <div className="ambient-approval-title-group">
          <span className="ambient-approval-dot" />
          <span className="ambient-approval-badge">
            {approval.hardConfirm
              ? msg.stage.hardConfirmTitle
              : msg.orb.approvalBadge}
          </span>
        </div>
        <code className="ambient-approval-tool">{approval.toolName}</code>
      </div>
      <p className="ambient-approval-summary">{approval.summary}</p>
      <div className="ambient-approval-params">
        <div className="ambient-params-caption">VERIFIED RAW PARAMETERS</div>
        {Object.entries(approval.rawMechanicalParams).map(([k, v]) => (
          <div key={k} className="ambient-approval-param-row">
            <span className="ambient-param-key">{k}</span>
            <span className="ambient-param-val">{v}</span>
          </div>
        ))}
      </div>
      <div className="ambient-approval-actions">
        <button
          type="button"
          className="ambient-btn-deny"
          onClick={() => onDecision(false)}
        >
          <span>{msg.orb.deny}</span>
          <kbd className="ambient-kbd">Esc</kbd>
        </button>
        <button
          type="button"
          className="ambient-btn-allow"
          onClick={() => onDecision(true)}
        >
          <CheckIcon size={13} />
          <span>{msg.orb.approve}</span>
          <kbd className="ambient-kbd allow">↵</kbd>
        </button>
      </div>
    </div>
  );
}
