import React, { useEffect, useMemo, useRef, useState } from "react";
import type { AppLanguage } from "@heymoss/shared";
import type { OrbThemeMetadata } from "@heymoss/orb-engine";
import { CompanionCanvas } from "../../components/CompanionCanvas";
import {
  CheckIcon,
  CloseIcon,
  SearchIcon,
  SparkleOrbIcon,
} from "../../components/Icons";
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

const RECENT_THEMES_STORAGE_KEY = "heymoss:recent-orb-themes";
const DEFAULT_FEATURED_THEME_IDS = [
  "mist-wisp",
  "obsidian-sprite",
  "prism-siri",
  "arc-reactor",
  "jade-lotus",
  "drift-jelly",
];

function matchesThemeFilter(
  meta: OrbThemeMetadata,
  filter: ThemeFilterKey,
): boolean {
  if (filter === "all") return true;
  if (filter === "classic") {
    return (
      meta.category === "organic" ||
      meta.category === "minimal" ||
      !meta.category
    );
  }
  return meta.category === filter;
}

function loadRecentThemeIds(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT_THEMES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === "string")
      : [];
  } catch {
    return [];
  }
}

function recordRecentThemeId(themeId: string): string[] {
  const next = [
    themeId,
    ...loadRecentThemeIds().filter((id) => id !== themeId),
  ].slice(0, 6);
  try {
    window.localStorage.setItem(
      RECENT_THEMES_STORAGE_KEY,
      JSON.stringify(next),
    );
  } catch {
    // Ignore storage quota errors in restricted webviews
  }
  return next;
}

interface LazyThemeThumbProps {
  themeId: string;
  size: number;
}

function LazyThemeThumb({
  themeId,
  size,
}: LazyThemeThumbProps): React.ReactElement {
  const holderRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (visible) return;
    const node = holderRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "140px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <div
      ref={holderRef}
      className="theme-thumb-holder"
      style={{ width: size, height: size }}
    >
      {visible ? (
        <CompanionCanvas
          themeId={themeId}
          state="idle"
          size={size}
          eyeTracking={false}
          animateMode="hover"
        />
      ) : (
        <div className="theme-thumb-skeleton" />
      )}
    </div>
  );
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

  const isZh = locale === "zh-CN" || locale === "zh-TW";
  const [galleryOpen, setGalleryOpen] = useState(false);
  const [themeFilter, setThemeFilter] = useState<ThemeFilterKey>("all");
  const [themeQuery, setThemeQuery] = useState("");
  const [hoveredThemeId, setHoveredThemeId] = useState<string | null>(null);
  const [recentIds, setRecentIds] = useState<string[]>(() =>
    loadRecentThemeIds(),
  );

  const activeTheme = useMemo(
    () => themes.find((t) => t.id === config.orbThemeId) ?? themes[0],
    [themes, config.orbThemeId],
  );

  const previewTheme = useMemo(() => {
    if (hoveredThemeId) {
      const hovered = themes.find((t) => t.id === hoveredThemeId);
      if (hovered) return hovered;
    }
    return activeTheme;
  }, [themes, hoveredThemeId, activeTheme]);

  const quickPickThemes = useMemo(() => {
    const byId = new Map(themes.map((t) => [t.id, t]));
    const orderedIds: string[] = [];
    const pushUnique = (id: string) => {
      if (byId.has(id) && !orderedIds.includes(id)) {
        orderedIds.push(id);
      }
    };
    pushUnique(config.orbThemeId);
    for (const id of recentIds) pushUnique(id);
    for (const id of DEFAULT_FEATURED_THEME_IDS) pushUnique(id);
    for (const t of themes) {
      if (orderedIds.length >= 6) break;
      pushUnique(t.id);
    }
    return orderedIds
      .slice(0, 6)
      .map((id) => byId.get(id))
      .filter((t): t is OrbThemeMetadata => Boolean(t));
  }, [themes, config.orbThemeId, recentIds]);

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
      )
        .map(([key, label]) => ({
          key,
          label,
          count: themes.filter((t) => matchesThemeFilter(t, key)).length,
        }))
        .filter((tab) => tab.key === "all" || tab.count > 0),
    [msg.companion, themes],
  );

  const visibleThemes = useMemo(() => {
    const q = themeQuery.trim().toLowerCase();
    return themes.filter((t) => {
      if (!matchesThemeFilter(t, themeFilter)) return false;
      if (!q) return true;
      return (
        t.name.toLowerCase().includes(q) ||
        t.chineseName.toLowerCase().includes(q) ||
        t.badge.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q)
      );
    });
  }, [themes, themeFilter, themeQuery]);

  useEffect(() => {
    if (!galleryOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setGalleryOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [galleryOpen]);

  const selectTheme = (meta: OrbThemeMetadata) => {
    setRecentIds(recordRecentThemeId(meta.id));
    void persistConfig(
      { ...latestConfigRef.current, orbThemeId: meta.id },
      isZh ? meta.chineseName : meta.name,
    );
  };

  const getPrimaryName = (meta: OrbThemeMetadata) =>
    isZh ? meta.chineseName : meta.name;
  const getSecondaryName = (meta: OrbThemeMetadata) =>
    isZh ? meta.name : meta.badge;

  return (
    <section className="panel">
      <div className="panel-header">
        <h2>{msg.companion.appearanceTitle}</h2>
      </div>

      {/* Plan A: Compact Active Form Showcase + Quick Switch + Gallery Trigger */}
      {activeTheme && (
        <div className="obs-card theme-showcase-card">
          <div className="theme-showcase-main">
            <div className="theme-showcase-stage">
              <CompanionCanvas
                themeId={activeTheme.id}
                state="idle"
                size={76}
                eyeTracking={false}
                animateMode="always"
              />
            </div>

            <div className="theme-showcase-info">
              <div className="theme-showcase-kicker">
                <span>{msg.companion.currentFormLabel}</span>
                <span className="theme-badge-chip">{activeTheme.badge}</span>
              </div>
              <div className="theme-showcase-name-row">
                <span className="theme-showcase-name">
                  {getPrimaryName(activeTheme)}
                </span>
                {isZh && (
                  <span className="theme-showcase-sub mono">
                    {activeTheme.name}
                  </span>
                )}
              </div>
              <p className="theme-showcase-desc">{activeTheme.description}</p>
            </div>

            <button
              type="button"
              className="btn-primary theme-gallery-trigger"
              onClick={() => {
                setHoveredThemeId(null);
                setThemeQuery("");
                setGalleryOpen(true);
              }}
            >
              <SparkleOrbIcon size={14} />
              <span>{msg.companion.browseAllThemes(themes.length)}</span>
            </button>
          </div>

          <div className="theme-quick-strip">
            <span className="theme-quick-label">
              {msg.companion.themeQuickPicks}
            </span>
            <div className="theme-quick-list">
              {quickPickThemes.map((meta) => {
                const selected = meta.id === activeTheme.id;
                return (
                  <button
                    key={meta.id}
                    type="button"
                    title={`${getPrimaryName(meta)} · ${meta.badge}`}
                    className={`theme-quick-chip ${selected ? "selected" : ""}`}
                    onClick={() => selectTheme(meta)}
                  >
                    <CompanionCanvas
                      themeId={meta.id}
                      state="idle"
                      size={28}
                      eyeTracking={false}
                      animateMode="hover"
                    />
                    <span className="theme-quick-chip-name">
                      {getPrimaryName(meta)}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Compact Core Appearance & Behavior Controls (fits comfortably on first screen) */}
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
                  langOptions.find(([id]) => id === nextLang)?.[1] ?? nextLang;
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
            <span className="control-title">{msg.companion.floatingSize}</span>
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
            <span className="control-title">{msg.companion.eyeTracking}</span>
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
            <span className="control-title">{msg.companion.idleSleep}</span>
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
                    idleSleepMinutes: behavior.idleSleepMinutes > 0 ? 0 : 5,
                  },
                })
              }
            />
          </div>
        </div>
      </div>

      {/* Theme Gallery Modal (mounted strictly on demand; 0 idle canvas cost) */}
      {galleryOpen && (
        <div
          className="settings-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={msg.companion.themeGalleryTitle}
          onClick={() => setGalleryOpen(false)}
        >
          <div
            className="theme-gallery-modal"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="theme-gallery-header">
              <div className="theme-gallery-title-group">
                <h3>{msg.companion.themeGalleryTitle}</h3>
                <span className="theme-gallery-count mono">
                  {visibleThemes.length}/{themes.length}
                </span>
              </div>

              <div className="theme-gallery-search">
                <SearchIcon size={13} />
                <input
                  type="text"
                  value={themeQuery}
                  onChange={(e) => setThemeQuery(e.target.value)}
                  placeholder={msg.companion.themeSearchPlaceholder}
                  autoFocus
                />
                {themeQuery && (
                  <button
                    type="button"
                    className="theme-search-clear"
                    onClick={() => setThemeQuery("")}
                    aria-label="Clear search"
                  >
                    <CloseIcon size={11} />
                  </button>
                )}
              </div>

              <button
                type="button"
                className="modal-icon-close"
                onClick={() => setGalleryOpen(false)}
                aria-label={msg.companion.themeApplyDone}
              >
                <CloseIcon size={14} />
              </button>
            </div>

            <div className="theme-gallery-filters">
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

            <div className="theme-gallery-body">
              <div className="theme-gallery-grid-wrap">
                {visibleThemes.length === 0 ? (
                  <div className="theme-gallery-empty">
                    {msg.companion.themeNoResults}
                  </div>
                ) : (
                  <div className="theme-gallery-grid">
                    {visibleThemes.map((meta) => {
                      const selected = config.orbThemeId === meta.id;
                      return (
                        <button
                          key={meta.id}
                          type="button"
                          className={`theme-gallery-card ${selected ? "selected" : ""}`}
                          onMouseEnter={() => setHoveredThemeId(meta.id)}
                          onFocus={() => setHoveredThemeId(meta.id)}
                          onMouseLeave={() =>
                            setHoveredThemeId((cur) =>
                              cur === meta.id ? null : cur,
                            )
                          }
                          onClick={() => selectTheme(meta)}
                        >
                          {selected && (
                            <span className="theme-card-check" aria-hidden>
                              <CheckIcon size={10} />
                            </span>
                          )}
                          <LazyThemeThumb themeId={meta.id} size={58} />
                          <span className="theme-gallery-card-name">
                            {getPrimaryName(meta)}
                          </span>
                          <span className="theme-gallery-card-sub">
                            {getSecondaryName(meta)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {previewTheme && (
                <aside className="theme-gallery-preview">
                  <div className="theme-preview-stage">
                    <CompanionCanvas
                      themeId={previewTheme.id}
                      state="idle"
                      size={112}
                      eyeTracking={false}
                      animateMode="always"
                    />
                  </div>
                  <div className="theme-preview-meta">
                    <div className="theme-preview-badges">
                      <span className="theme-badge-chip">
                        {previewTheme.badge}
                      </span>
                      {previewTheme.id === config.orbThemeId && (
                        <span className="theme-active-chip">
                          {msg.companion.themeActiveBadge}
                        </span>
                      )}
                    </div>
                    <div className="theme-preview-name">
                      {getPrimaryName(previewTheme)}
                    </div>
                    {isZh && (
                      <div className="theme-preview-en mono">
                        {previewTheme.name}
                      </div>
                    )}
                    <p className="theme-preview-desc">
                      {previewTheme.description}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-primary theme-preview-done"
                    onClick={() => setGalleryOpen(false)}
                  >
                    {msg.companion.themeApplyDone}
                  </button>
                </aside>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
