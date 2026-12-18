import React from "react";
import { CheckIcon, CloseIcon } from "../../components/Icons";
import {
  LiveVoiceWaveform,
  type LiveVoiceAudioSample,
} from "../../components/LiveVoiceWaveform";
import type { UiMessages } from "../../i18n";
import type { CompactSystemNotice } from "./orbHelpers";

interface Props {
  msg: UiMessages;
  systemNotice: CompactSystemNotice | null;
  dismissSystemNotice: () => void;
  handleNoticeCta: (
    action: NonNullable<CompactSystemNotice["cta"]>["action"],
  ) => void;
  showingVoiceOrTickerPill: boolean;
  isListening: boolean;
  displayLiveSpeech: string;
  liveVoiceSession: boolean;
  liveAudioSampleRef: React.MutableRefObject<LiveVoiceAudioSample>;
  processLine: string;
  traceLines: string[];
  traceExpanded: boolean;
  setTraceExpanded: React.Dispatch<React.SetStateAction<boolean>>;
  stopVoiceListening: () => void;
  cancelVoiceListening: () => void;
}

export function OrbOverlayPanel({
  msg,
  systemNotice,
  dismissSystemNotice,
  handleNoticeCta,
  showingVoiceOrTickerPill,
  isListening,
  displayLiveSpeech,
  liveVoiceSession,
  liveAudioSampleRef,
  processLine,
  traceLines,
  traceExpanded,
  setTraceExpanded,
  stopVoiceListening,
  cancelVoiceListening,
}: Props): React.ReactElement {
  return (
    <>
      {/* Transient Single-Line Pill Toast (no speech / silent / canceled — never a heavy HUD box) */}
      {systemNotice && systemNotice.transient && (
        <div className={`orb-transient-notice tone-${systemNotice.tone}`}>
          <span className="orb-transient-dot" />
          <span className="orb-transient-text">{systemNotice.message}</span>
          {systemNotice.cta && (
            <button
              type="button"
              className="orb-transient-retry"
              onClick={() => handleNoticeCta(systemNotice.cta!.action)}
            >
              {systemNotice.cta.label}
            </button>
          )}
        </div>
      )}

      {/* Redesigned Minimal Actionable System Notice Card (zero legacy toolbar or reply box) */}
      {systemNotice && !systemNotice.transient && (
        <div className={`orb-notice-card tone-${systemNotice.tone}`}>
          <div className="orb-notice-row">
            <span className="orb-notice-dot" />
            <div className="orb-notice-message">{systemNotice.message}</div>
            <button
              type="button"
              className="orb-notice-close"
              onClick={dismissSystemNotice}
              title={msg.orb.close}
            >
              <CloseIcon size={12} />
            </button>
          </div>
          {systemNotice.cta && (
            <div className="orb-notice-actions">
              <button
                type="button"
                className="orb-notice-cta"
                onClick={() => handleNoticeCta(systemNotice.cta!.action)}
              >
                {systemNotice.cta.label}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Full-Bleed Ambient Waveform Listening Pill / Minimal Execution Ticker Pill */}
      {showingVoiceOrTickerPill && (
        <div
          className={[
            "process-ticker-pill",
            isListening ? "listening-active" : "",
            isListening && displayLiveSpeech ? "has-speech-text" : "",
            isListening && liveVoiceSession ? "live-session" : "",
          ]
            .filter(Boolean)
            .join(" ")}
        >
          {isListening && (
            <LiveVoiceWaveform
              audioRef={liveAudioSampleRef}
              variant="backdrop"
              hasText={Boolean(displayLiveSpeech)}
              liveMode={liveVoiceSession}
            />
          )}
          <button
            type="button"
            className="ticker-main-btn"
            onClick={() => {
              if (!isListening) setTraceExpanded(true);
            }}
            title={isListening ? msg.orb.finishVoice : msg.orb.expandTrace}
          >
            {isListening ? (
              displayLiveSpeech ? (
                <>
                  {liveVoiceSession && <span className="ticker-live-dot" />}
                  <span className="ticker-line-text">{displayLiveSpeech}</span>
                </>
              ) : null
            ) : (
              <>
                <span className="ticker-pulse-dot" />
                <span className="ticker-line-text">{processLine}</span>
                {traceLines.length > 1 && (
                  <span className="ticker-step-count">{traceLines.length}</span>
                )}
                <span className="ticker-chevron">▾</span>
              </>
            )}
          </button>
          {isListening && (
            <div className="ticker-voice-actions">
              <button
                type="button"
                className="ticker-mini-btn confirm"
                onClick={stopVoiceListening}
                title={msg.orb.finishVoice}
              >
                <CheckIcon size={10} />
              </button>
              <button
                type="button"
                className="ticker-mini-btn cancel"
                onClick={cancelVoiceListening}
                title={msg.orb.cancelVoice}
              >
                <CloseIcon size={10} />
              </button>
            </div>
          )}
        </div>
      )}

      {!systemNotice && processLine && traceExpanded && (
        <div className="floating-hud trace-drawer-card">
          <div className="floating-hud-header">
            <div className="hud-meta-pill">
              <span className="ticker-pulse-dot" />
              <span className="hud-meta-text">
                {msg.orb.stepsCompleted(traceLines.length)}
              </span>
            </div>
            <div className="hud-icon-actions">
              <button
                type="button"
                className="icon-ghost-btn"
                onClick={() => setTraceExpanded(false)}
                title={msg.orb.collapseTrace}
              >
                ▴
              </button>
            </div>
          </div>
          <div className="trace-lines-list">
            {traceLines.map((line, idx) => (
              <div key={`${idx}-${line.slice(0, 12)}`} className="trace-line-item">
                {line}
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
