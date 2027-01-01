import React, { useMemo, useState } from "react";
import { GUITAR_BANDS } from "../lib/dsp.ts";
import { findSimilarIrs } from "../lib/similarity.ts";
import { DEFAULT_USER_META } from "../lib/storage.ts";
import type { IrAnalysis, IrUserMeta } from "../lib/types.ts";

interface InspectorPaneProps {
  ir: IrAnalysis | null;
  allItems: IrAnalysis[];
  userMeta: IrUserMeta | undefined;
  onUpdateUserMeta: (id: string, patch: Partial<IrUserMeta>) => void;
  onFocusIr: (id: string) => void;
  onComparePair: (targetId: string, matchId: string) => void;
}

export const InspectorPane: React.FC<InspectorPaneProps> = ({
  ir,
  allItems,
  userMeta,
  onUpdateUserMeta,
  onFocusIr,
  onComparePair,
}) => {
  const [tagDraft, setTagDraft] = useState("");

  const byId = useMemo(() => {
    const map = new Map<string, IrAnalysis>();
    for (const item of allItems) map.set(item.id, item);
    return map;
  }, [allItems]);

  const similarMatches = useMemo(() => {
    if (!ir || allItems.length < 2) return [];
    return findSimilarIrs(ir, allItems, 5);
  }, [ir, allItems]);

  if (!ir) {
    return (
      <aside className="pane pane-inspector" aria-label="IR Inspector">
        <div className="pane-header">
          <span className="pane-title">Inspector</span>
        </div>
        <div className="empty-state">
          Select an Impulse Response to inspect its acoustic fingerprint, closest
          tonal matches, phase diagnostics, and tags.
        </div>
      </aside>
    );
  }

  const meta = userMeta ?? DEFAULT_USER_META;

  const addTag = () => {
    const clean = tagDraft.trim();
    if (!clean || meta.tags.includes(clean)) {
      setTagDraft("");
      return;
    }
    onUpdateUserMeta(ir.id, { tags: [...meta.tags, clean] });
    setTagDraft("");
  };

  const removeTag = (tag: string) => {
    onUpdateUserMeta(ir.id, { tags: meta.tags.filter((t) => t !== tag) });
  };

  const pct = (v: number) => `${Math.round(((v + 1) / 2) * 100)}%`;

  return (
    <aside className="pane pane-inspector" aria-label="IR Inspector">
      <div className="pane-header">
        <span className="pane-title">Inspector</span>
        <button
          type="button"
          className={`btn btn-sm ${meta.shortlisted ? "btn-primary" : ""}`}
          onClick={() => {
            const next = !meta.shortlisted;
            onUpdateUserMeta(ir.id, { shortlisted: next, starred: next });
          }}
        >
          {meta.shortlisted ? "★ Shortlisted" : "☆ Shortlist"}
        </button>
      </div>

      <div className="inspector-body">
        {/* Identity & Parsed Rig Info */}
        <div className="inspector-section">
          <div style={{ fontWeight: 600, fontSize: 13, wordBreak: "break-word" }}>
            {ir.name}
          </div>
          <div
            className="mono"
            style={{ fontSize: 10.5, color: "var(--ink-muted)", wordBreak: "break-all" }}
          >
            {ir.relativePath}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4, marginTop: 4 }}>
            {ir.metadata.cab && <span className="tag">{ir.metadata.cab}</span>}
            {ir.metadata.speaker && (
              <span className="tag tag-speaker">{ir.metadata.speaker}</span>
            )}
            {ir.metadata.mic && (
              <span className="tag tag-mic">{ir.metadata.mic}</span>
            )}
            {ir.badges.map((b) => (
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
          </div>
        </div>

        {/* Closest Tonal Matches (Stage 2 Find Similar) */}
        {similarMatches.length > 0 && (
          <div className="inspector-section">
            <div className="section-heading">Closest Tonal Matches</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
              {similarMatches.map((m) => {
                const matchIr = byId.get(m.id);
                if (!matchIr) return null;
                return (
                  <div
                    key={m.id}
                    className="similar-row"
                    onClick={() => onFocusIr(matchIr.id)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="ir-name" style={{ fontSize: 11.5 }} title={matchIr.name}>
                        {matchIr.name}
                      </div>
                      <div className="mono" style={{ fontSize: 10, color: "var(--ink-muted)" }}>
                        {m.similarityPct.toFixed(0)}% match · ±{m.rmsDiffDb.toFixed(2)} dB
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      title="Pin both IRs and compare in Frequency Overlay"
                      onClick={(e) => {
                        e.stopPropagation();
                        onComparePair(ir.id, matchIr.id);
                      }}
                    >
                      Compare
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Technical & Phase Diagnostics */}
        <div className="inspector-section">
          <div className="section-heading">Diagnostics &amp; Phase</div>
          <div className="kv-grid">
            <div className="kv-item">
              <div className="kv-key">Format</div>
              <div className="kv-val mono">
                {(ir.sampleRate / 1000).toFixed(1)}k / {ir.bitDepth}b
                {ir.isFloat ? "f" : ""} · {ir.channels === 1 ? "Mono" : `${ir.channels}ch`}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-key">Length</div>
              <div className="kv-val mono">
                {ir.durationMs.toFixed(1)} ms ({ir.numFrames})
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-key">Pre-Delay</div>
              <div className="kv-val mono">
                {ir.timeDomain.preDelayMs.toFixed(2)} ms ({ir.timeDomain.onsetSampleIndex} smp)
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-key">Polarity / Phase</div>
              <div
                className="kv-val mono"
                style={{
                  color:
                    ir.timeDomain.polarity === "inverted"
                      ? "var(--coral)"
                      : "var(--emerald)",
                }}
              >
                {ir.timeDomain.polarity === "inverted" ? "Inverted (−)" : "Normal (+)"} ·{" "}
                {ir.timeDomain.isMptLikely ? "MPT" : "Raw"}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-key">Peak / RMS</div>
              <div className="kv-val mono">
                {ir.peakDbfs.toFixed(1)} / {ir.rmsDbfs.toFixed(1)} dBFS
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-key">Effective Tail</div>
              <div className="kv-val mono">
                {ir.timeDomain.effectiveTailMs.toFixed(1)} ms (-45 dB)
              </div>
            </div>
          </div>
        </div>

        {/* Guitar Band Profile */}
        <div className="inspector-section">
          <div className="section-heading">Guitar Band Balance (vs. Mean)</div>
          {GUITAR_BANDS.map((band) => {
            const val = ir.bands[band.key];
            const clamped = Math.max(-18, Math.min(18, val));
            const widthPct = (Math.abs(clamped) / 18) * 50;
            const leftPct = clamped >= 0 ? 50 : 50 - widthPct;
            return (
              <div key={band.key} className="band-row" title={band.hint}>
                <span style={{ color: "var(--ink-secondary)" }}>{band.label}</span>
                <div className="band-track">
                  <div className="band-center" />
                  <div
                    className="band-fill"
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      background: clamped >= 0 ? "var(--accent)" : "var(--cyan)",
                    }}
                  />
                </div>
                <span className="mono" style={{ textAlign: "right", fontSize: 11 }}>
                  {val >= 0 ? "+" : ""}
                  {val.toFixed(1)}
                </span>
              </div>
            );
          })}
        </div>

        {/* Tonal Indices */}
        <div className="inspector-section">
          <div className="section-heading">
            Acoustic Fingerprint · Centroid{" "}
            <span className="mono">{ir.spectralCentroidHz} Hz</span>
          </div>

          <div className="balance-item">
            <div className="balance-labels">
              <span>Dark</span>
              <span>Bright / Fizzy</span>
            </div>
            <div className="balance-track">
              <div className="balance-marker" style={{ left: pct(ir.brightnessIndex) }} />
            </div>
          </div>

          <div className="balance-item">
            <div className="balance-labels">
              <span>Scooped</span>
              <span>Mid-Forward</span>
            </div>
            <div className="balance-track">
              <div className="balance-marker" style={{ left: pct(ir.midContourIndex) }} />
            </div>
          </div>

          <div className="balance-item">
            <div className="balance-labels">
              <span>Boomy</span>
              <span>Tight Low-End</span>
            </div>
            <div className="balance-track">
              <div className="balance-marker" style={{ left: pct(ir.tightnessIndex) }} />
            </div>
          </div>
        </div>

        {/* Custom Tags & Notes */}
        <div className="inspector-section">
          <div className="section-heading">Custom Tags &amp; Notes</div>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              className="input"
              style={{ flex: 1 }}
              placeholder="Add tag (e.g. Metal Rhythm)..."
              value={tagDraft}
              onChange={(e) => setTagDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addTag();
                }
              }}
            />
            <button type="button" className="btn btn-sm" onClick={addTag}>
              Add
            </button>
          </div>

          {meta.tags.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
              {meta.tags.map((t) => (
                <button
                  key={t}
                  type="button"
                  className="chip active"
                  onClick={() => removeTag(t)}
                  title="Click to remove tag"
                >
                  {t} ×
                </button>
              ))}
            </div>
          )}

          <textarea
            className="textarea"
            placeholder="Rig notes (e.g. Great with 5150 NAM capture on StompStation PRO)..."
            value={meta.notes}
            onChange={(e) => onUpdateUserMeta(ir.id, { notes: e.target.value })}
          />
        </div>
      </div>
    </aside>
  );
};
