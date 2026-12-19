import React, { useMemo, useState } from "react";
import type { AppLanguage } from "@heymoss/shared";
import type { OrbThemeMetadata } from "@heymoss/orb-engine";
import { CompanionCanvas } from "../../components/CompanionCanvas";
import type { AppearanceTabProps } from "./types";

type ThemeFilterKey =
  | "all"
  | "creature"
  | "classic"
  | "sci-fi"
  | "light"
  | "eastern"
  | "western"
  | "middle-eastern"
  | "character";

function matchesThemeFilter(meta: OrbThemeMetadata, filter: ThemeFilterKey): boolean {
  if (filter === "all") return true;
  if (filter === "classic") {
    return meta.category === "organic" || meta.category === "minimal" || !meta.category;
  }
  return meta.category === filter;
}

export function AppearanceTab({
  config,
  latestConfigRef,
  locale,
  msg,
  persistConfig,
  themes,
  langOptions,
}: AppearanceTabProps): React.ReactElement {
  const behavior = config.companionBehavior ?? {
    eyeTracking: true,
    audioResonance: true,
    idleSleepMinutes: 5,
    quickDockPlacement: "hidden" as const,
    voiceCapsulePlacement: "auto" as const,
  };

  const [themeFilter, setThemeFilter] = useState<ThemeFilterKey>("all");
  const filterTabs = useMemo(
    () =>
      (
        [
          ["all", msg.companion.themeCatAll],
          ["creature", msg.companion.themeCatCreature],
          ["classic", msg.companion.themeCatClassic],
          ["sci-fi", msg.companion.themeCatSciFi],
          ["light", msg.companion.themeCatLight],
          ["eastern", msg.companion.themeCatEastern],
          ["western", msg.companion.themeCatWestern],
          ["middle-eastern", msg.companion.themeCatMiddleEastern],
          ["character", msg.companion.themeCatCharacter],
        ] as Array<[ThemeFilterKey, string]>
      ).map(([key, label]) => ({
        key,
        label,
        count: themes.filter((t) => matchesThemeFilter(t, key)).length,
      })),
    [msg.companion, themes],
  );
  const visibleThemes = useMemo(
    () => themes.filter((t) => matchesThemeFilter(t, themeFilter)),
    [themes, themeFilter],
  );

  return (
          <section className="panel">
            <div className="panel-header">
              <h2>{msg.companion.appearanceTitle}</h2>
            </div>

            <div>
              <div className="theme-section-header">
                <div className="section-heading" style={{ marginBottom: 0 }}>
                  {msg.companion.formSection}
                </div>
                <div className="theme-filter-pills">
                  {filterTabs.map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      className={`theme-filter-pill ${themeFilter === tab.key ? "active" : ""}`}
                      onClick={() => setThemeFilter(tab.key)}
                    >
                      <span>{tab.label}</span>
                      <span className="theme-filter-count mono">{tab.count}</span>
                    </button>
                  ))}
                </div>
              </div>
              <div className="companion-form-grid">
                {visibleThemes.map((meta) => {
                  const formId = meta.id;
                  const selected = config.orbThemeId === formId;
                  return (
                    <button
                      key={formId}
                      type="button"
                      title={meta.description}
                      className={`companion-form-card ${selected ? "selected" : ""}`}
                      onClick={() =>
                        void persistConfig(
                          { ...latestConfigRef.current, orbThemeId: formId },
                          locale === "zh-CN" || locale === "zh-TW"
                            ? meta.chineseName
                            : meta.name,
                        )
                      }
                    >
                      <CompanionCanvas
                        themeId={formId}
                        state="idle"
                        size={74}
                        eyeTracking={false}
                        animateMode="hover"
                      />
                      <span className="companion-card-name">
                        {locale === "zh-CN" || locale === "zh-TW"
                          ? meta.chineseName
                          : meta.name}
                      </span>
                      <span className="companion-card-sub">
                        {locale === "zh-CN" || locale === "zh-TW"
                          ? meta.name
                          : meta.badge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="obs-card">
              <div className="control-list">
                <div className="control-row">
                  <span className="control-title">{msg.overview.language}</span>
                  <select
                    className="obs-select"
                    value={config.language ?? "en-US"}
                    onChange={(e) => {
                      const nextLang = e.target.value as AppLanguage;
                      const label =
                        langOptions.find(([id]) => id === nextLang)?.[1] ??
                        nextLang;
                      void persistConfig(
                        { ...latestConfigRef.current, language: nextLang },
                        label,
                      );
                    }}
                  >
                    {langOptions.map(([langId, label]) => (
                      <option key={langId} value={langId}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.floatingSize}
                  </span>
                  <div className="size-control-group">
                    <div className="segmented-control">
                      {(
                        [
                          [32, msg.companion.sizePresets[0]],
                          [52, msg.companion.sizePresets[1]],
                          [76, msg.companion.sizePresets[2]],
                          [116, msg.companion.sizePresets[3]],
                          [160, msg.companion.sizePresets[4]],
                        ] as Array<[number, string]>
                      ).map(([px, label]) => (
                        <button
                          key={px}
                          type="button"
                          className={`seg-btn ${Math.abs((config.orbSizePx || 76) - px) <= 6 ? "active" : ""}`}
                          onClick={() =>
                            void persistConfig(
                              { ...latestConfigRef.current, orbSizePx: px },
                              `${px}px`,
                            )
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <input
                      type="range"
                      min={28}
                      max={180}
                      step={2}
                      className="obs-slider"
                      value={config.orbSizePx || 76}
                      onChange={(e) =>
                        void persistConfig({
                          ...latestConfigRef.current,
                          orbSizePx: Number(e.target.value),
                        })
                      }
                    />
                    <span className="size-px-readout">
                      {config.orbSizePx || 76}px
                    </span>
                  </div>
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.quickDockPlacement}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["hidden", msg.companion.quickDockHidden],
                        ["top", msg.companion.quickDockTop],
                        ["bottom", msg.companion.quickDockBottom],
                      ] as const
                    ).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        className={`seg-btn ${behavior.quickDockPlacement === pos ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              companionBehavior: {
                                ...behavior,
                                quickDockPlacement: pos,
                              },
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
                  <span className="control-title">
                    {msg.companion.voiceCapsulePlacement}
                  </span>
                  <div className="segmented-control">
                    {(
                      [
                        ["auto", msg.companion.capsuleAuto],
                        ["top", msg.companion.capsuleTop],
                        ["bottom", msg.companion.capsuleBottom],
                      ] as const
                    ).map(([pos, label]) => (
                      <button
                        key={pos}
                        type="button"
                        className={`seg-btn ${behavior.voiceCapsulePlacement === pos ? "active" : ""}`}
                        onClick={() =>
                          void persistConfig(
                            {
                              ...latestConfigRef.current,
                              companionBehavior: {
                                ...behavior,
                                voiceCapsulePlacement: pos,
                              },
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
                  <span className="control-title">
                    {msg.companion.eyeTracking}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={behavior.eyeTracking}
                    className={`obs-switch ${behavior.eyeTracking ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        companionBehavior: {
                          ...behavior,
                          eyeTracking: !behavior.eyeTracking,
                        },
                      })
                    }
                  />
                </div>

                <div className="control-row">
                  <span className="control-title">
                    {msg.companion.idleSleep}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={behavior.idleSleepMinutes > 0}
                    className={`obs-switch ${behavior.idleSleepMinutes > 0 ? "on" : ""}`}
                    onClick={() =>
                      void persistConfig({
                        ...latestConfigRef.current,
                        companionBehavior: {
                          ...behavior,
                          idleSleepMinutes:
                            behavior.idleSleepMinutes > 0 ? 0 : 5,
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>
          </section>
  );
}
