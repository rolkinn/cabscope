import React, { useMemo } from "react";
import { findNearDuplicateClusters } from "../lib/similarity.ts";
import type { IrAnalysis, IrUserMeta } from "../lib/types.ts";

interface DuplicatesPanelProps {
  items: IrAnalysis[];
  thresholdDb: number;
  onThresholdChange: (db: number) => void;
  userMeta: Record<string, IrUserMeta>;
  onOverlayCluster: (memberIds: string[]) => void;
  onFocusIr: (id: string) => void;
  onToggleShortlist: (id: string) => void;
}

export const DuplicatesPanel: React.FC<DuplicatesPanelProps> = ({
  items,
  thresholdDb,
  onThresholdChange,
  userMeta,
  onOverlayCluster,
  onFocusIr,
  onToggleShortlist,
}) => {
  const byId = useMemo(() => {
    const map = new Map<string, IrAnalysis>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const clusters = useMemo(
    () => findNearDuplicateClusters(items, thresholdDb),
    [items, thresholdDb]
  );

  const redundantCount = clusters.reduce(
    (acc, c) => acc + (c.memberIds.length - 1),
    0
  );

  return (
    <div className="duplicates-stage">
      <div className="duplicates-header">
        <div>
          <div style={{ fontWeight: 600, fontSize: 13 }}>
            Near-Duplicate Detector{" "}
            <span className="mono" style={{ color: "var(--accent)" }}>
              ({clusters.length} {clusters.length === 1 ? "cluster" : "clusters"} · {redundantCount} redundant)
            </span>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--ink-secondary)", marginTop: 2 }}>
            Finds IRs across all packs whose level-matched 80 Hz – 8 kHz curves stay within the RMS dB threshold.
          </div>
        </div>

        <div className="slider-control" style={{ maxWidth: 280 }}>
          <label htmlFor="dup-threshold">Threshold</label>
          <input
            id="dup-threshold"
            type="range"
            min={0.4}
            max={3.5}
            step={0.1}
            value={thresholdDb}
            onChange={(e) => onThresholdChange(Number(e.target.value))}
          />
          <span className="slider-val mono">{thresholdDb.toFixed(1)} dB</span>
        </div>
      </div>

      <div className="duplicates-list">
        {clusters.length === 0 ? (
          <div className="empty-state">
            <div>No near-duplicates within {thresholdDb.toFixed(1)} dB RMS difference.</div>
            <div style={{ fontSize: 11.5, color: "var(--ink-muted)" }}>
              Increase the threshold slider to group broader tonal cousins.
            </div>
          </div>
        ) : (
          clusters.map((cluster, idx) => (
            <div key={cluster.representativeId} className="dup-card">
              <div className="dup-card-head">
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="mono" style={{ color: "var(--accent)", fontWeight: 600 }}>
                    Cluster #{idx + 1}
                  </span>
                  <span className="tag">{cluster.memberIds.length} IRs</span>
                  <span className="tag mono">
                    ≤ {cluster.maxRmsDiffDb.toFixed(2)} dB RMS diff
                  </span>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onOverlayCluster(cluster.memberIds)}
                >
                  Overlay in Delta View
                </button>
              </div>

              <div className="dup-members">
                {cluster.memberIds.map((id) => {
                  const ir = byId.get(id);
                  if (!ir) return null;
                  const shortlisted = userMeta[id]?.shortlisted ?? false;
                  return (
                    <div
                      key={id}
                      className="dup-member-row"
                      onClick={() => onFocusIr(id)}
                    >
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div className="ir-name">{ir.name}</div>
                        <div className="mono" style={{ fontSize: 10.5, color: "var(--ink-muted)" }}>
                          {ir.metadata.pack} · {ir.spectralCentroidHz} Hz ·{" "}
                          {ir.timeDomain.isMptLikely ? "MPT" : `Raw ${ir.timeDomain.preDelayMs}ms`}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`btn btn-sm ${shortlisted ? "btn-active" : ""}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleShortlist(id);
                        }}
                      >
                        {shortlisted ? "★ Shortlisted" : "☆ Shortlist"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
