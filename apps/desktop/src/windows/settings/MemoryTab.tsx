import React, { useEffect, useMemo, useRef, useState } from "react";
import type { UserMemoryCategory } from "@heymoss/shared";
import {
  CheckIcon,
  CopyIcon,
  MicIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "../../components/Icons";
import {
  clearChatHistory,
  deleteChatHistoryItem,
  deleteUserMemory,
  upsertUserMemory,
} from "../../bridge";
import type { MemoryTabProps } from "./types";
import { formatCompactTokens, formatExactTokens } from "./tokenUsageFormat";

const MEMORY_CATEGORIES: UserMemoryCategory[] = [
  "preference",
  "workflow",
  "environment",
  "profile",
];

export function MemoryTab({
  locale,
  msg,
  showToast,
  chatHistory,
  userMemories,
  refreshHistoryAndMemories,
}: MemoryTabProps): React.ReactElement {
  const [newCategory, setNewCategory] =
    useState<UserMemoryCategory>("preference");
  const [newContent, setNewContent] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);
  const [memoryError, setMemoryError] = useState("");
  const [historyQuery, setHistoryQuery] = useState("");
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const clearConfirmTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (clearConfirmTimerRef.current !== null) {
        window.clearTimeout(clearConfirmTimerRef.current);
      }
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
    };
  }, []);

  const categoryLabel = (cat: UserMemoryCategory | string): string => {
    switch (cat) {
      case "profile":
        return msg.memory.catProfile;
      case "workflow":
        return msg.memory.catWorkflow;
      case "environment":
        return msg.memory.catEnvironment;
      default:
        return msg.memory.catPreference;
    }
  };

  const filteredHistory = useMemo(() => {
    const q = historyQuery.trim().toLowerCase();
    const reversed = [...chatHistory].reverse();
    if (!q) return reversed;
    return reversed.filter((entry) => entry.content.toLowerCase().includes(q));
  }, [chatHistory, historyQuery]);

  const sortedMemories = useMemo(
    () => [...userMemories].sort((a, b) => b.updatedAt - a.updatedAt),
    [userMemories],
  );

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed || savingMemory) return;
    setSavingMemory(true);
    setMemoryError("");
    try {
      await upsertUserMemory(newCategory, trimmed);
      setNewContent("");
      await refreshHistoryAndMemories();
      showToast(msg.memory.memorySavedToast);
    } catch (err) {
      setMemoryError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingMemory(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await deleteUserMemory({ id });
      await refreshHistoryAndMemories();
      showToast(msg.memory.memoryDeletedToast);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 3500);
    }
  };

  const handleDeleteHistoryItem = async (id: string) => {
    try {
      await deleteChatHistoryItem(id);
      await refreshHistoryAndMemories();
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 3500);
    }
  };

  const handleClearHistory = async () => {
    if (!confirmClearHistory) {
      setConfirmClearHistory(true);
      if (clearConfirmTimerRef.current !== null) {
        window.clearTimeout(clearConfirmTimerRef.current);
      }
      clearConfirmTimerRef.current = window.setTimeout(() => {
        clearConfirmTimerRef.current = null;
        setConfirmClearHistory(false);
      }, 3500);
      return;
    }
    if (clearConfirmTimerRef.current !== null) {
      window.clearTimeout(clearConfirmTimerRef.current);
      clearConfirmTimerRef.current = null;
    }
    setConfirmClearHistory(false);
    try {
      await clearChatHistory();
      await refreshHistoryAndMemories();
      showToast(msg.memory.historyClearedToast);
    } catch (err) {
      showToast(err instanceof Error ? err.message : String(err), 3500);
    }
  };

  const handleCopy = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    showToast(msg.memory.copiedToast, 1500);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopiedId((cur) => (cur === id ? null : cur));
    }, 1500);
  };

  const formatTimestamp = (ts: number) => {
    if (!ts) return "";
    return new Date(ts).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  };

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>{msg.memory.title}</h2>
        <span className="status-pill-badge">
          {sortedMemories.length} · {chatHistory.length}
        </span>
      </div>

      {/* Section 1: Long-Term Personal Memory */}
      <div className="obs-card">
        <div className="control-label-col">
          <span className="control-title">{msg.memory.memoriesSection}</span>
          <span className="control-sub">{msg.memory.memoriesSub}</span>
        </div>

        <form className="memory-add-form" onSubmit={(e) => void handleAddMemory(e)}>
          <select
            className="obs-select memory-cat-select"
            value={newCategory}
            onChange={(e) =>
              setNewCategory(e.target.value as UserMemoryCategory)
            }
            aria-label={msg.memory.memoriesSection}
          >
            {MEMORY_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {categoryLabel(cat)}
              </option>
            ))}
          </select>
          <input
            type="text"
            className="obs-input memory-content-input"
            value={newContent}
            maxLength={240}
            placeholder={msg.memory.addPlaceholder}
            onChange={(e) => {
              setNewContent(e.target.value);
              if (memoryError) setMemoryError("");
            }}
          />
          <button
            type="submit"
            className="btn-primary memory-add-btn"
            disabled={!newContent.trim() || savingMemory}
          >
            <PlusIcon size={13} />
            <span>{msg.memory.addBtn}</span>
          </button>
        </form>

        {memoryError && (
          <div className="drawer-error-banner">{memoryError}</div>
        )}

        {sortedMemories.length === 0 ? (
          <div className="memory-empty-state">{msg.memory.noMemories}</div>
        ) : (
          <div className="memory-list">
            {sortedMemories.map((item) => (
              <div key={item.id} className="memory-item-row">
                <span className={`memory-cat-pill cat-${item.category}`}>
                  {categoryLabel(item.category)}
                </span>
                <span className="memory-item-text">{item.content}</span>
                <button
                  type="button"
                  className="icon-btn-subtle danger"
                  onClick={() => void handleDeleteMemory(item.id)}
                  title={msg.models.delete}
                  aria-label={msg.models.delete}
                >
                  <TrashIcon size={13} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section 2: Persisted Conversation History */}
      <div className="obs-card">
        <div className="memory-history-toolbar">
          <span className="control-title">{msg.memory.historySection}</span>
          <div className="memory-history-actions">
            <div className="memory-search-box">
              <SearchIcon size={13} />
              <input
                type="text"
                className="memory-search-input"
                value={historyQuery}
                placeholder={msg.memory.searchPlaceholder}
                onChange={(e) => setHistoryQuery(e.target.value)}
              />
            </div>
            {chatHistory.length > 0 && (
              <button
                type="button"
                className={`btn-secondary ${confirmClearHistory ? "danger-outline" : ""}`}
                onClick={() => void handleClearHistory()}
              >
                {confirmClearHistory
                  ? msg.memory.confirmClear
                  : msg.memory.clearHistory}
              </button>
            )}
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="memory-empty-state">{msg.memory.noHistory}</div>
        ) : (
          <div className="history-feed">
            {filteredHistory.map((entry) => (
              <div
                key={entry.id}
                className={`history-entry-card role-${entry.role}`}
              >
                <div className="history-entry-meta">
                  <div className="history-entry-badges">
                    <span className={`history-role-tag role-${entry.role}`}>
                      {entry.role === "user"
                        ? msg.memory.roleUser
                        : msg.memory.roleAssistant}
                    </span>
                    {entry.inputChannel === "voice" && (
                      <span className="history-channel-badge" title="Voice">
                        <MicIcon size={11} />
                      </span>
                    )}
                    <span className="history-time mono">
                      {formatTimestamp(entry.timestamp)}
                    </span>
                    {entry.role === "assistant" && entry.tokenUsage && (
                      <span
                        className={`history-usage-badge mono ${entry.tokenUsage.zeroTokenHit ? "zero-tok" : ""}`}
                        title={
                          entry.tokenUsage.zeroTokenHit
                            ? "0 Token"
                            : [
                                entry.tokenUsage.modelUsed ?? "",
                                `${formatExactTokens(entry.tokenUsage.totalTokens)} tok`,
                                `${msg.usage.inputShort} ${formatExactTokens(entry.tokenUsage.inputTokens)} · ${msg.usage.outputShort} ${formatExactTokens(entry.tokenUsage.outputTokens)}`,
                                entry.tokenUsage.cachedInputTokens > 0
                                  ? `${msg.usage.cachedShort} ${formatExactTokens(entry.tokenUsage.cachedInputTokens)}`
                                  : "",
                              ]
                                .filter(Boolean)
                                .join(" | ")
                        }
                      >
                        {entry.tokenUsage.zeroTokenHit
                          ? "0 tok ⚡"
                          : `${formatCompactTokens(entry.tokenUsage.totalTokens)} tok`}
                      </span>
                    )}
                  </div>
                  <div className="history-entry-tools">
                    <button
                      type="button"
                      className="icon-btn-subtle"
                      onClick={() => handleCopy(entry.id, entry.content)}
                      title={msg.orb.copy}
                      aria-label={msg.orb.copy}
                    >
                      {copiedId === entry.id ? (
                        <CheckIcon size={12} />
                      ) : (
                        <CopyIcon size={12} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="icon-btn-subtle danger"
                      onClick={() => void handleDeleteHistoryItem(entry.id)}
                      title={msg.models.delete}
                      aria-label={msg.models.delete}
                    >
                      <TrashIcon size={12} />
                    </button>
                  </div>
                </div>
                <div className="history-entry-body">{entry.content}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
