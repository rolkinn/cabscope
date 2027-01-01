import React, { useMemo } from "react";
import { TRACE_COLORS } from "../lib/dsp.ts";
import type { IrAnalysis, IrUserMeta } from "../lib/types.ts";

export type SortKey =
  | "name"
  | "brightness"
  | "mids"
  | "centroid"
  | "predelay"
  | "duration";

interface LibraryPaneProps {
  items: IrAnalysis[];
  filteredItems: IrAnalysis[];
  pinnedIds: string[];
  focusedId: string | null;
  userMeta: Record<string, IrUserMeta>;
  search: string;
  onSearchChange: (v: string) => void;
  packFilter: string;
  onPackFilterChange: (v: string) => void;
  speakerFilter: string;
  onSpeakerFilterChange: (v: string) => void;
  micFilter: string;
  onMicFilterChange: (v: string) => void;
  badgeFilter: string;
  onBadgeFilterChange: (v: string) => void;
  onlyShortlist: boolean;
  shortlistCount: number;
  onToggleOnlyShortlist: () => void;
  sortKey: SortKey;
  onSortKeyChange: (k: SortKey) => void;
  onSelectIr: (id: string) => void;
  onTogglePin: (id: string) => void;
  onToggleStar: (id: string) => void;
}

const ACOUSTIC_BADGES = [
  "Dark",
  "Balanced",
  "Bright",
  "Fizzy",
  "Mid-Push",
  "Scooped",
  "Tight Low",
  "Boomy",
  "MPT",
  "Raw Phase",
  "Roomy",
];

export const LibraryPane: React.FC<LibraryPaneProps> = ({
  items,
  filteredItems,
  pinnedIds,
  focusedId,
  userMeta,
  search,
  onSearchChange,
  packFilter,
  onPackFilterChange,
  speakerFilter,
  onSpeakerFilterChange,
  micFilter,
  onMicFilterChange,
  badgeFilter,
  onBadgeFilterChange,
  onlyShortlist,
  shortlistCount,
  onToggleOnlyShortlist,
  sortKey,
  onSortKeyChange,
  onSelectIr,
  onTogglePin,
  onToggleStar,
}) => {
  const packs = useMemo(
    () => Array.from(new Set(items.map((i) => i.metadata.pack))).sort(),
    [items]
  );
  const speakers = useMemo(
    () =>
      Array.from(
        new Set(items.map((i) => i.metadata.speaker).filter(Boolean) as string[])
      ).sort(),
    [items]
  );
  const mics = useMemo(
    () =>
      Array.from(
        new Set(items.map((i) => i.metadata.mic).filter(Boolean) as string[])
      ).sort(),
    [items]
  );

  return (
    <aside className="pane pane-library" aria-label="IR Library">
      <div className="pane-header">
        <span className="pane-title">
          IR Library <span className="mono">({filteredItems.length}/{items.length})</span>
        </span>
        <button
          type="button"
          className={`btn btn-sm ${onlyShortlist ? "btn-active" : "btn-ghost"}`}
          onClick={onToggleOnlyShortlist}
          title="Filter to Shortlist (starred IRs)"
        >
          ★ Shortlist ({shortlistCount})
        </button>
      </div>

      <div className="library-controls">
        <input
          id="ir-search-input"
          className="input"
          type="search"
          placeholder="Search name, speaker, mic, tag..."
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
        />

        <div className="filter-row">
          <select
            className="select"
            value={packFilter}
            onChange={(e) => onPackFilterChange(e.target.value)}
            aria-label="Filter by pack"
          >
            <option value="">All Packs ({packs.length})</option>
            {packs.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={sortKey}
            onChange={(e) => onSortKeyChange(e.target.value as SortKey)}
            aria-label="Sort IRs"
          >
            <option value="name">Sort: Name</option>
            <option value="brightness">Sort: Brightness</option>
            <option value="mids">Sort: Mid-Push</option>
            <option value="centroid">Sort: Centroid Hz</option>
            <option value="predelay">Sort: Pre-Delay</option>
            <option value="duration">Sort: Length ms</option>
          </select>
        </div>

        <div className="filter-row">
          <select
            className="select"
            value={speakerFilter}
            onChange={(e) => onSpeakerFilterChange(e.target.value)}
            aria-label="Filter by speaker"
          >
            <option value="">All Speakers</option>
            {speakers.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            className="select"
            value={micFilter}
            onChange={(e) => onMicFilterChange(e.target.value)}
            aria-label="Filter by mic"
          >
            <option value="">All Mics</option>
            {mics.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <div className="badge-strip" role="group" aria-label="Acoustic badge filters">
          {ACOUSTIC_BADGES.map((badge) => (
            <button
              key={badge}
              type="button"
              className={`chip ${badgeFilter === badge ? "active" : ""}`}
              onClick={() =>
                onBadgeFilterChange(badgeFilter === badge ? "" : badge)
              }
            >
              {badge}
            </button>
          ))}
        </div>
      </div>

      <div className="library-list">
        {filteredItems.length === 0 ? (
          <div className="empty-state">
            <div>No IRs match the active filters.</div>
          </div>
        ) : (
          filteredItems.map((item) => {
            const pinIndex = pinnedIds.indexOf(item.id);
            const isPinned = pinIndex >= 0;
            const pinColor = isPinned
              ? TRACE_COLORS[pinIndex % TRACE_COLORS.length]
              : undefined;
            const isFocused = focusedId === item.id;
            const uMeta = userMeta[item.id];

            return (
              <div
                key={item.id}
                className={`ir-row ${isFocused ? "focused" : ""}`}
                onClick={() => onSelectIr(item.id)}
              >
                <button
                  type="button"
                  className="pin-box"
                  title={isPinned ? "Unpin curve" : "Pin curve for overlay (max 6)"}
                  style={
                    isPinned
                      ? { background: pinColor, borderColor: pinColor }
                      : undefined
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onTogglePin(item.id);
                  }}
                >
                  {isPinned ? pinIndex + 1 : ""}
                </button>

                <div className="ir-main">
                  <div className="ir-name" title={item.relativePath}>
                    {item.name}
                  </div>
                  <div className="ir-sub">
                    {item.metadata.speaker && (
                      <span className="tag tag-speaker">
                        {item.metadata.speaker}
                      </span>
                    )}
                    {item.metadata.mic && (
                      <span className="tag tag-mic">{item.metadata.mic}</span>
                    )}
                    {item.badges.slice(0, 2).map((b) => (
                      <span
                        key={b}
                        className={`tag ${
                          b === "MPT"
                            ? "tag-mpt"
                            : b === "Raw Phase" || b === "Fizzy"
                              ? "tag-warn"
                              : ""
                        }`}
                      >
                        {b}
                      </span>
                    ))}
                    {item.timeDomain.polarity === "inverted" && (
                      <span className="tag tag-warn">INV</span>
                    )}
                  </div>
                </div>

                <div className="ir-right">
                  <button
                    type="button"
                    className={`star-btn ${uMeta?.shortlisted ? "starred" : ""}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleStar(item.id);
                    }}
                    title={
                      uMeta?.shortlisted
                        ? "Remove from Shortlist"
                        : "Add to Shortlist"
                    }
                  >
                    {uMeta?.shortlisted ? "★" : "☆"}
                  </button>
                  <span
                    className="mono"
                    style={{ fontSize: 10.5, color: "var(--ink-muted)" }}
                  >
                    {item.spectralCentroidHz >= 1000
                      ? `${(item.spectralCentroidHz / 1000).toFixed(1)}kHz`
                      : `${item.spectralCentroidHz}Hz`}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
};
