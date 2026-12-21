import React, { useEffect, useMemo, useRef, useState } from "react";
import type { TokenUsageBucket, TokenUsageSummary } from "@heymoss/shared";
import { ActivityPulseIcon, TrashIcon } from "../../components/Icons";
import type { UiMessages } from "../../i18n";
import {
  computeCacheHitRate,
  computeModelSharePct,
  computeTrendBarHeightPct,
  formatCompactTokens,
  formatExactTokens,
} from "./tokenUsageFormat";

type UsageRangeKey = "today" | "thisWeek" | "thisMonth";

export interface TokenUsageCardProps {
  summary: TokenUsageSummary;
  msg: UiMessages;
  onReset: () => Promise<void>;
}

export function TokenUsageCard({
  summary,
  msg,
  onReset,
}: TokenUsageCardProps): React.ReactElement {
  const [selectedRange, setSelectedRange] = useState<UsageRangeKey>("thisMonth");
  const [confirmReset, setConfirmReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const confirmTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  const ranges: Array<{
    key: UsageRangeKey;
    label: string;
    dateHint: string;
    bucket: TokenUsageBucket;
  }> = useMemo(
    () => [
      {
        key: "today",
        label: msg.usage.today,
        dateHint: summary.todayDate,
        bucket: summary.today,
      },
      {
        key: "thisWeek",
        label: msg.usage.thisWeek,
        dateHint: `${summary.weekStartDate} – ${summary.todayDate}`,
        bucket: summary.thisWeek,
      },
      {
        key: "thisMonth",
        label: msg.usage.thisMonth,
        dateHint: `${summary.monthStartDate} – ${summary.todayDate}`,
        bucket: summary.thisMonth,
      },
    ],
    [msg.usage, summary],
  );

  const activeRange =
    ranges.find((r) => r.key === selectedRange) ?? ranges[2]!;
  const activeBucket = activeRange.bucket;

  const cacheHitPct = computeCacheHitRate(
    activeBucket.inputTokens,
    activeBucket.cachedInputTokens,
  );
  const maxTrendTokens = useMemo(
    () => Math.max(0, ...summary.dailyTrend.map((pt) => pt.totalTokens)),
    [summary.dailyTrend],
  );
  const hasAnyUsage =
    summary.allTime.totalTokens > 0 ||
    summary.allTime.requests > 0 ||
    summary.allTime.zeroTokenHits > 0;

  const handleResetClick = async () => {
    if (!confirmReset) {
      setConfirmReset(true);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      confirmTimerRef.current = window.setTimeout(() => {
        setConfirmReset(false);
        confirmTimerRef.current = null;
      }, 3200);
      return;
    }
    setConfirmReset(false);
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setResetting(true);
    try {
      await onReset();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="obs-card token-usage-card">
      <div className="usage-card-header">
        <div className="usage-card-title-wrap">
          <ActivityPulseIcon size={14} className="usage-title-icon" />
          <span className="section-heading" style={{ marginBottom: 0 }}>
            {msg.usage.title}
          </span>
        </div>

        <div className="usage-card-badges">
          {cacheHitPct !== null && activeBucket.cachedInputTokens > 0 && (
            <span className="usage-efficiency-pill cache">
              {msg.usage.cacheHitRate(cacheHitPct)}
            </span>
          )}
          {activeBucket.zeroTokenHits > 0 && (
            <span className="usage-efficiency-pill zero-tok">
              ⚡ {msg.usage.zeroTokenSaved(activeBucket.zeroTokenHits)}
            </span>
          )}
          {hasAnyUsage && (
            <button
              type="button"
              className={`usage-reset-btn ${confirmReset ? "confirming" : ""}`}
              disabled={resetting}
              onClick={() => void handleResetClick()}
              title={confirmReset ? msg.usage.confirmReset : msg.usage.reset}
            >
              <TrashIcon size={11} />
              <span>
                {confirmReset ? msg.usage.confirmReset : msg.usage.reset}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Today / This Week / This Month KPI Row */}
      <div className="usage-kpi-grid">
        {ranges.map((item) => {
          const isSelected = item.key === selectedRange;
          const b = item.bucket;
          const tooltip = [
            `${item.label} (${item.dateHint})`,
            `${formatExactTokens(b.totalTokens)} tok`,
            `${msg.usage.inputShort} ${formatExactTokens(b.inputTokens)} · ${msg.usage.outputShort} ${formatExactTokens(b.outputTokens)}`,
            b.cachedInputTokens > 0
              ? `${msg.usage.cachedShort} ${formatExactTokens(b.cachedInputTokens)}`
              : "",
          ]
            .filter(Boolean)
            .join("\n");
          return (
            <button
              key={item.key}
              type="button"
              className={`usage-kpi-card ${isSelected ? "active" : ""}`}
              onClick={() => setSelectedRange(item.key)}
              title={tooltip}
            >
              <div className="usage-kpi-top">
                <span className="usage-kpi-label">{item.label}</span>
                <span className="usage-kpi-req mono">
                  {msg.usage.requestsCount(b.requests)}
                </span>
              </div>
              <div className="usage-kpi-value mono">
                {formatCompactTokens(b.totalTokens)}
              </div>
              <div className="usage-kpi-split mono">
                <span>
                  {msg.usage.inputShort} {formatCompactTokens(b.inputTokens)}
                </span>
                <span className="usage-kpi-dot">·</span>
                <span>
                  {msg.usage.outputShort} {formatCompactTokens(b.outputTokens)}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 7-Day Trend & Model Breakdown */}
      <div className="usage-details-grid">
        <div className="usage-subpanel">
          <div className="usage-subpanel-head">
            <span>{msg.usage.last7Days}</span>
            {summary.allTime.totalTokens > 0 && (
              <span className="usage-alltime-tag mono">
                {msg.usage.allTime} {formatCompactTokens(summary.allTime.totalTokens)}
              </span>
            )}
          </div>
          <div className="usage-trend-bars">
            {summary.dailyTrend.map((pt) => {
              const heightPct = computeTrendBarHeightPct(
                pt.totalTokens,
                maxTrendTokens,
              );
              const isToday = pt.date === summary.todayDate;
              const barTitle = [
                pt.date,
                `${formatExactTokens(pt.totalTokens)} tok (${msg.usage.requestsCount(pt.requests)})`,
                pt.totalTokens > 0
                  ? `${msg.usage.inputShort} ${formatExactTokens(pt.inputTokens)} · ${msg.usage.outputShort} ${formatExactTokens(pt.outputTokens)}`
                  : "",
                pt.cachedInputTokens > 0
                  ? `${msg.usage.cachedShort} ${formatExactTokens(pt.cachedInputTokens)}`
                  : "",
              ]
                .filter(Boolean)
                .join("\n");
              return (
                <div
                  key={pt.date}
                  className={`usage-trend-col ${isToday ? "is-today" : ""}`}
                  title={barTitle}
                >
                  <div className="usage-trend-track">
                    <div
                      className={`usage-trend-fill ${pt.totalTokens === 0 ? "empty" : ""}`}
                      style={{ height: `${heightPct}%` }}
                    />
                  </div>
                  <span className="usage-trend-day mono">{pt.shortLabel}</span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="usage-subpanel">
          <div className="usage-subpanel-head">
            <span>
              {msg.usage.byModel} · {activeRange.label}
            </span>
          </div>
          {activeBucket.byModel.length === 0 ? (
            <div className="usage-empty-hint">{msg.usage.noUsageYet}</div>
          ) : (
            <div className="usage-model-list">
              {activeBucket.byModel.slice(0, 4).map((entry) => {
                const pct = computeModelSharePct(
                  entry.totalTokens,
                  activeBucket.totalTokens,
                );
                return (
                  <div
                    key={`${entry.providerId}::${entry.model}`}
                    className="usage-model-row"
                    title={`${entry.providerId} / ${entry.model}\n${formatExactTokens(entry.totalTokens)} tok · ${msg.usage.requestsCount(entry.requests)}`}
                  >
                    <div className="usage-model-meta">
                      <span className="usage-model-name mono">
                        {entry.model}
                      </span>
                      <span className="usage-model-val mono">
                        {formatCompactTokens(entry.totalTokens)}
                        <span className="usage-model-pct"> ({pct}%)</span>
                      </span>
                    </div>
                    <div className="usage-model-bar-track">
                      <div
                        className="usage-model-bar-fill"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
