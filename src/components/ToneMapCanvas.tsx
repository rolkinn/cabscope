import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  computeFrequencyYRange,
  MAX_FREQ_HZ,
  MIN_FREQ_HZ,
  TRACE_COLORS,
} from "../lib/dsp.ts";
import type { IrAnalysis, IrUserMeta } from "../lib/types.ts";

export type ToneMapAxis = "brightness" | "mids" | "tightness" | "centroid" | "tail";
export type ToneMapColorBy = "pack" | "speaker" | "mic" | "phase" | "shortlist";

interface ToneMapCanvasProps {
  allItems: IrAnalysis[];
  filteredIds: Set<string>;
  pinnedIds: string[];
  focusedId: string | null;
  userMeta: Record<string, IrUserMeta>;
  xAxis: ToneMapAxis;
  yAxis: ToneMapAxis;
  colorBy: ToneMapColorBy;
  showGhosts: boolean;
  onFocusIr: (id: string) => void;
  onTogglePin: (id: string) => void;
}

const CATEGORY_PALETTE = [
  "#e59a3c",
  "#4cc2e0",
  "#58c48d",
  "#e86a5c",
  "#d4c39a",
  "#7ca4f2",
  "#e08ab3",
  "#8cd45b",
  "#e3b859",
  "#68d1c2",
];

const OVERLAY_TICKS = [50, 100, 200, 500, 1000, 2000, 4000, 8000, 16000];

function axisValue(ir: IrAnalysis, axis: ToneMapAxis): number {
  switch (axis) {
    case "brightness":
      return ir.brightnessIndex; // -1..1
    case "mids":
      return ir.midContourIndex; // -1..1
    case "tightness":
      return ir.tightnessIndex; // -1..1
    case "centroid":
      // Map 400..4500 Hz onto -1..1
      return Math.max(-1, Math.min(1, ((ir.spectralCentroidHz - 400) / 4100) * 2 - 1));
    case "tail":
      // Map 0..60 ms onto -1..1
      return Math.max(-1, Math.min(1, (ir.timeDomain.effectiveTailMs / 60) * 2 - 1));
  }
}

function axisLabels(axis: ToneMapAxis): { low: string; high: string; title: string } {
  switch (axis) {
    case "brightness":
      return { low: "Dark", high: "Bright", title: "Brightness" };
    case "mids":
      return { low: "Scooped", high: "Pushed", title: "Mid Contour" };
    case "tightness":
      return { low: "Boomy", high: "Tight", title: "Low-End Tightness" };
    case "centroid":
      return { low: "Low", high: "High", title: "Spectral Centroid" };
    case "tail":
      return { low: "Close", high: "Roomy", title: "Decay Tail" };
  }
}

export const ToneMapCanvas: React.FC<ToneMapCanvasProps> = ({
  allItems,
  filteredIds,
  pinnedIds,
  focusedId,
  userMeta,
  xAxis,
  yAxis,
  colorBy,
  showGhosts,
  onFocusIr,
  onTogglePin,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const overlayWrapRef = useRef<HTMLDivElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 360 });
  const [overlaySize, setOverlaySize] = useState({ w: 800, h: 112 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const byId = useMemo(() => {
    const map = new Map<string, IrAnalysis>();
    for (const item of allItems) map.set(item.id, item);
    return map;
  }, [allItems]);

  const focusedIr = focusedId ? byId.get(focusedId) ?? null : null;
  const pinnedIrs = useMemo(
    () =>
      pinnedIds
        .map((id) => byId.get(id))
        .filter((x): x is IrAnalysis => Boolean(x)),
    [pinnedIds, byId]
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 10 && rect.height > 10) {
        setSize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const el = overlayWrapRef.current;
    if (!el) return;
    const obs = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 10 && rect.height > 10) {
        setOverlaySize({ w: Math.round(rect.width), h: Math.round(rect.height) });
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [focusedIr]);

  // Build deterministic category -> color mapping
  const categoryColorMap = useMemo(() => {
    const getCat = (ir: IrAnalysis): string => {
      if (colorBy === "pack") return ir.metadata.pack || "Root";
      if (colorBy === "speaker") return ir.metadata.speaker || "Unknown";
      if (colorBy === "mic") return ir.metadata.mic || "Unknown";
      if (colorBy === "phase") return ir.timeDomain.isMptLikely ? "MPT" : "Raw Phase";
      return userMeta[ir.id]?.shortlisted ? "Shortlisted" : "Library";
    };

    const counts = new Map<string, number>();
    for (const ir of allItems) {
      const c = getCat(ir);
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
    const sortedCats = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const map = new Map<string, string>();
    sortedCats.forEach(([cat], idx) => {
      if (colorBy === "phase") {
        map.set(cat, cat === "MPT" ? "#58c48d" : "#e86a5c");
      } else if (colorBy === "shortlist") {
        map.set(cat, cat === "Shortlisted" ? "#e59a3c" : "#5a6473");
      } else {
        map.set(cat, CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]);
      }
    });
    return { map, getCat };
  }, [allItems, colorBy, userMeta]);

  const pointsRef = useRef<Array<{ id: string; x: number; y: number; active: boolean }>>([]);

  // Draw Main 2D Scatter Tone Map
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = size;
    const padB = 22;
    const plotH = Math.max(20, h - padB);
    const dotPadX = 12;
    const dotPadY = 12;

    const xToPx = (v: number) =>
      dotPadX + ((v + 1) * 0.5) * Math.max(10, w - dotPadX * 2);
    const yToPx = (v: number) =>
      dotPadY + ((1 - v) * 0.5) * Math.max(10, plotH - dotPadY * 2);

    ctx.fillStyle = "#0d0f12";
    ctx.fillRect(0, 0, w, h);

    // Subtle edge-to-edge quadrant shading
    const cx = xToPx(0);
    const cy = yToPx(0);
    ctx.fillStyle = "rgba(255,255,255,0.016)";
    ctx.fillRect(0, 0, cx, cy);
    ctx.fillRect(cx, cy, w - cx, plotH - cy);

    // Edge-to-edge gridlines
    ctx.lineWidth = 1;
    for (const t of [-0.5, 0, 0.5]) {
      const gx = Math.round(xToPx(t)) + 0.5;
      const gy = Math.round(yToPx(t)) + 0.5;
      ctx.strokeStyle = t === 0 ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, plotH);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
      ctx.stroke();
    }

    // Subtle hairline separating plot from X-axis label strip
    ctx.strokeStyle = "rgba(255,255,255,0.08)";
    ctx.beginPath();
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(w, plotH + 0.5);
    ctx.stroke();

    // Quadrant Labels
    const xMeta = axisLabels(xAxis);
    const yMeta = axisLabels(yAxis);
    const tlLabel = `${xMeta.low.toUpperCase()} · ${yMeta.high.toUpperCase()}`;
    const trLabel = `${xMeta.high.toUpperCase()} · ${yMeta.high.toUpperCase()}`;
    const blLabel = `${xMeta.low.toUpperCase()} · ${yMeta.low.toUpperCase()}`;
    const brLabel = `${xMeta.high.toUpperCase()} · ${yMeta.low.toUpperCase()}`;

    ctx.font = '600 10px "Inter", sans-serif';
    ctx.fillStyle = "rgba(154, 163, 176, 0.58)";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText(tlLabel, 8, 6);
    ctx.textAlign = "right";
    ctx.fillText(trLabel, w - 8, 6);
    ctx.textBaseline = "bottom";
    ctx.textAlign = "left";
    ctx.fillText(blLabel, 8, plotH - 6);
    ctx.textAlign = "right";
    ctx.fillText(brLabel, w - 8, plotH - 6);

    // Top-center Y-axis title when it fits cleanly between corner labels
    const yTitle = `↑ ${yMeta.title}`;
    const tlW = ctx.measureText(tlLabel).width;
    const trW = ctx.measureText(trLabel).width;
    ctx.font = '500 10.5px "Inter", sans-serif';
    const ytW = ctx.measureText(yTitle).width;
    if (tlW + trW + ytW + 32 < w) {
      ctx.fillStyle = "#b8c1ce";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillText(yTitle, w * 0.5, 5);
    }

    // Compact bottom X-axis strip
    ctx.font = '500 10.5px "Inter", sans-serif';
    ctx.fillStyle = "#8a94a4";
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const axisY = plotH + padB * 0.5;
    ctx.fillText(`← ${xMeta.low}`, 8, axisY);
    ctx.textAlign = "center";
    ctx.fillStyle = "#b8c1ce";
    ctx.fillText(xMeta.title, w * 0.5, axisY);
    ctx.textAlign = "right";
    ctx.fillStyle = "#8a94a4";
    ctx.fillText(`${xMeta.high} →`, w - 8, axisY);

    const pts: Array<{ id: string; x: number; y: number; active: boolean }> = [];
    const hoveredIr = hoveredId ? byId.get(hoveredId) ?? null : null;

    // Ghost (filtered out) dots
    if (showGhosts) {
      for (const ir of allItems) {
        if (filteredIds.has(ir.id)) continue;
        const x = xToPx(axisValue(ir, xAxis));
        const y = yToPx(axisValue(ir, yAxis));
        pts.push({ id: ir.id, x, y, active: false });
        ctx.fillStyle = "rgba(130, 140, 155, 0.22)";
        ctx.beginPath();
        ctx.arc(x, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Active dots
    for (const ir of allItems) {
      if (!filteredIds.has(ir.id)) continue;
      const x = xToPx(axisValue(ir, xAxis));
      const y = yToPx(axisValue(ir, yAxis));
      pts.push({ id: ir.id, x, y, active: true });

      const cat = categoryColorMap.getCat(ir);
      const fill = categoryColorMap.map.get(cat) ?? "#e59a3c";
      const pinIdx = pinnedIds.indexOf(ir.id);
      const isFocused = focusedId === ir.id;
      const isHovered = hoveredId === ir.id;
      const r = isHovered ? 7.5 : isFocused || pinIdx >= 0 ? 6.5 : 5;

      ctx.fillStyle = fill;
      ctx.globalAlpha = isHovered || isFocused || pinIdx >= 0 ? 1.0 : 0.84;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1.0;

      if (pinIdx >= 0) {
        const ringColor = TRACE_COLORS[pinIdx % TRACE_COLORS.length];
        ctx.strokeStyle = ringColor;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.arc(x, y, r + 3, 0, Math.PI * 2);
        ctx.stroke();

        ctx.fillStyle = "#0d0f12";
        ctx.font = '700 9px "JetBrains Mono", monospace';
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(pinIdx + 1), x, y + 0.5);
      } else if (isFocused) {
        ctx.strokeStyle = "#eef1f5";
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(x, y, r + 3, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    pointsRef.current = pts;

    // Lightweight mouse-only name label near hovered dot
    if (hoveredIr) {
      const pt = pts.find((p) => p.id === hoveredIr.id);
      if (pt) {
        const shortName =
          hoveredIr.name.length > 30
            ? `${hoveredIr.name.slice(0, 29)}…`
            : hoveredIr.name;
        ctx.font = '500 11px "Inter", sans-serif';
        const tw = ctx.measureText(shortName).width + 16;
        const th = 24;
        const bx = pt.x + 12 + tw > w - 4 ? pt.x - tw - 12 : pt.x + 12;
        const by = Math.max(4, Math.min(plotH - th - 4, pt.y - th * 0.5));
        ctx.fillStyle = "rgba(16, 19, 24, 0.94)";
        ctx.strokeStyle = "#3a4352";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, th, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = "#eef1f5";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(shortName, bx + 8, by + th * 0.5);
      }
    }
  }, [
    size,
    allItems,
    byId,
    filteredIds,
    pinnedIds,
    focusedId,
    hoveredId,
    xAxis,
    yAxis,
    showGhosts,
    categoryColorMap,
  ]);

  // Draw Bottom Frequency Overlay Preview when a dot is tapped/focused
  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || !focusedIr) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = overlaySize.w * dpr;
    canvas.height = overlaySize.h * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = overlaySize;
    const padL = 34;
    const padR = 12;
    const padT = 8;
    const padB = 20;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const logMin = Math.log10(MIN_FREQ_HZ);
    const logMax = Math.log10(MAX_FREQ_HZ);
    const freqToX = (hz: number) =>
      padL +
      ((Math.log10(Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, hz))) - logMin) /
        (logMax - logMin)) *
        plotW;

    const traces: Array<{ ir: IrAnalysis; color: string; isFocusedUnpinned: boolean }> =
      pinnedIrs.map((ir, idx) => ({
        ir,
        color: TRACE_COLORS[idx % TRACE_COLORS.length],
        isFocusedUnpinned: false,
      }));
    if (!pinnedIrs.some((p) => p.id === focusedIr.id)) {
      traces.push({ ir: focusedIr, color: "#eef1f5", isFocusedUnpinned: true });
    }

    const plottedCurves = traces.map((t) =>
      t.ir.curves.oct6Db.map((v) => v - t.ir.curves.normRefDb)
    );
    const { minDb, maxDb } = computeFrequencyYRange({
      curves: plottedCurves,
      freqs: focusedIr.curves.freqs,
      deltaMode: false,
      levelMatched: true,
    });
    const dbToY = (db: number) =>
      padT + ((maxDb - db) / (maxDb - minDb)) * plotH;

    ctx.fillStyle = "#0b0d10";
    ctx.fillRect(0, 0, w, h);

    // Horizontal gridlines (0 dB + +/-12 dB)
    ctx.font = '9.5px "JetBrains Mono", monospace';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let db = Math.ceil(minDb / 12) * 12; db <= maxDb; db += 12) {
      const y = Math.round(dbToY(db)) + 0.5;
      ctx.strokeStyle = db === 0 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = db === 0 ? "#b8c1ce" : "#656f7d";
      ctx.fillText(`${db > 0 ? "+" : ""}${db}`, padL - 5, y);
    }

    // Frequency gridlines
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const f of OVERLAY_TICKS) {
      const x = Math.round(freqToX(f)) + 0.5;
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();
      ctx.fillStyle = "#656f7d";
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x, padT + plotH + 4);
    }

    // Traces
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    traces.forEach((trace, idx) => {
      const freqs = trace.ir.curves.freqs;
      const vals = plottedCurves[idx];
      const isFocused = trace.ir.id === focusedIr.id;
      ctx.beginPath();
      for (let i = 0; i < freqs.length; i++) {
        const x = freqToX(freqs[i]);
        const y = dbToY(vals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = trace.color;
      ctx.lineWidth = isFocused ? 2.2 : 1.5;
      ctx.globalAlpha = isFocused ? 1.0 : 0.72;
      ctx.stroke();
      ctx.globalAlpha = 1.0;

      if (isFocused) {
        ctx.lineTo(freqToX(freqs[freqs.length - 1]), padT + plotH);
        ctx.lineTo(freqToX(freqs[0]), padT + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(
          0,
          trace.isFocusedUnpinned
            ? "rgba(238, 241, 245, 0.14)"
            : "rgba(229, 154, 60, 0.16)"
        );
        grad.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = grad;
        ctx.fill();
      }
    });

    ctx.restore();
  }, [overlaySize, focusedIr, pinnedIrs]);

  const hitTest = (clientX: number, clientY: number): string | null => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let bestId: string | null = null;
    let bestDistSq = 18 * 18; // generous touch-friendly hit radius
    for (let i = pointsRef.current.length - 1; i >= 0; i--) {
      const p = pointsRef.current[i];
      const dx = p.x - mx;
      const dy = p.y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestDistSq) {
        bestDistSq = d2;
        bestId = p.id;
      }
    }
    return bestId;
  };

  const focusedPinIdx = focusedIr ? pinnedIds.indexOf(focusedIr.id) : -1;

  return (
    <div className="tonemap-layout">
      <div
        ref={wrapRef}
        className="tonemap-canvas-wrap"
        style={{ cursor: hoveredId ? "pointer" : "crosshair" }}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse") {
            setHoveredId(hitTest(e.clientX, e.clientY));
          }
        }}
        onPointerLeave={() => setHoveredId(null)}
        onClick={(e) => {
          const hit = hitTest(e.clientX, e.clientY);
          if (!hit) return;
          if (e.shiftKey) {
            onTogglePin(hit);
          } else {
            onFocusIr(hit);
          }
        }}
        onDoubleClick={(e) => {
          const hit = hitTest(e.clientX, e.clientY);
          if (hit) onTogglePin(hit);
        }}
      >
        <canvas ref={canvasRef} />
      </div>

      {/* Bottom Frequency Overlay Panel for the Tapped/Selected Dot */}
      <div className="tonemap-overlay-card">
        {focusedIr ? (
          <>
            <div className="tonemap-overlay-head">
              <div className="tonemap-overlay-info">
                <span
                  className="pinned-swatch"
                  style={{
                    background:
                      focusedPinIdx >= 0
                        ? TRACE_COLORS[focusedPinIdx % TRACE_COLORS.length]
                        : "#eef1f5",
                  }}
                />
                <span className="tonemap-overlay-name" title={focusedIr.name}>
                  {focusedIr.name}
                </span>
                <span className="tonemap-overlay-meta mono">
                  {[
                    focusedIr.metadata.speaker,
                    focusedIr.metadata.mic,
                    `${focusedIr.spectralCentroidHz}Hz`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <button
                type="button"
                className={`btn btn-sm ${focusedPinIdx >= 0 ? "btn-active" : ""}`}
                onClick={() => onTogglePin(focusedIr.id)}
              >
                {focusedPinIdx >= 0 ? `Pinned #${focusedPinIdx + 1}` : "+ Pin"}
              </button>
            </div>
            <div ref={overlayWrapRef} className="tonemap-overlay-canvas-wrap">
              <canvas ref={overlayCanvasRef} />
            </div>
          </>
        ) : (
          <div className="tonemap-overlay-empty">
            Tap any dot on the Tone Map to preview its frequency curve overlaid with pinned IRs.
          </div>
        )}
      </div>
    </div>
  );
};
