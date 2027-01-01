import React, { useEffect, useMemo, useRef, useState } from "react";
import { TRACE_COLORS } from "../lib/dsp.ts";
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
      return { low: "Dark / Warm", high: "Bright / Fizzy", title: "Brightness" };
    case "mids":
      return { low: "Scooped", high: "Mid-Forward", title: "Mid Contour" };
    case "tightness":
      return { low: "Boomy Low", high: "Tight Low", title: "Low-End Tightness" };
    case "centroid":
      return { low: "Low Centroid", high: "High Centroid", title: "Spectral Centroid" };
    case "tail":
      return { low: "Tight Close", high: "Roomy Tail", title: "Decay Tail" };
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
  const [size, setSize] = useState({ w: 800, h: 420 });
  const [hoveredId, setHoveredId] = useState<string | null>(null);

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

  // Build deterministic category -> color mapping
  const { categoryColorMap, legendEntries } = useMemo(() => {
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
    const colorMap = new Map<string, string>();
    sortedCats.forEach(([cat], idx) => {
      if (colorBy === "phase") {
        colorMap.set(cat, cat === "MPT" ? "#58c48d" : "#e86a5c");
      } else if (colorBy === "shortlist") {
        colorMap.set(cat, cat === "Shortlisted" ? "#e59a3c" : "#5a6473");
      } else {
        colorMap.set(cat, CATEGORY_PALETTE[idx % CATEGORY_PALETTE.length]);
      }
    });
    return {
      categoryColorMap: { map: colorMap, getCat },
      legendEntries: sortedCats.slice(0, 8).map(([cat, count]) => ({
        label: cat,
        count,
        color: colorMap.get(cat) ?? "#8892a0",
      })),
    };
  }, [allItems, colorBy, userMeta]);

  const pointsRef = useRef<Array<{ id: string; x: number; y: number; active: boolean }>>([]);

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
    const padL = 42;
    const padR = 24;
    const padT = 28;
    const padB = 34;
    const plotW = Math.max(20, w - padL - padR);
    const plotH = Math.max(20, h - padT - padB);

    const xToPx = (v: number) => padL + ((v + 1) * 0.5) * plotW;
    const yToPx = (v: number) => padT + ((1 - v) * 0.5) * plotH;

    // Background
    ctx.fillStyle = "#0d0f12";
    ctx.fillRect(0, 0, w, h);

    // Subtle quadrant shading
    const cx = xToPx(0);
    const cy = yToPx(0);
    ctx.fillStyle = "rgba(255,255,255,0.012)";
    ctx.fillRect(padL, padT, cx - padL, cy - padT);
    ctx.fillRect(cx, cy, padL + plotW - cx, padT + plotH - cy);

    // Outer frame & gridlines
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (const t of [-0.5, 0, 0.5]) {
      const gx = Math.round(xToPx(t)) + 0.5;
      const gy = Math.round(yToPx(t)) + 0.5;
      ctx.strokeStyle = t === 0 ? "rgba(255,255,255,0.18)" : "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(gx, padT);
      ctx.lineTo(gx, padT + plotH);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(padL + plotW, gy);
      ctx.stroke();
    }

    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.strokeRect(padL + 0.5, padT + 0.5, plotW, plotH);

    // Quadrant Labels
    const xMeta = axisLabels(xAxis);
    const yMeta = axisLabels(yAxis);
    ctx.font = '600 10px "Inter", sans-serif';
    ctx.fillStyle = "rgba(154, 163, 176, 0.52)";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText(`${xMeta.low.toUpperCase()} · ${yMeta.high.toUpperCase()}`, padL + 8, padT + 7);
    ctx.textAlign = "right";
    ctx.fillText(`${xMeta.high.toUpperCase()} · ${yMeta.high.toUpperCase()}`, padL + plotW - 8, padT + 7);
    ctx.textBaseline = "bottom";
    ctx.textAlign = "left";
    ctx.fillText(`${xMeta.low.toUpperCase()} · ${yMeta.low.toUpperCase()}`, padL + 8, padT + plotH - 7);
    ctx.textAlign = "right";
    ctx.fillText(`${xMeta.high.toUpperCase()} · ${yMeta.low.toUpperCase()}`, padL + plotW - 8, padT + plotH - 7);

    // Axis end labels
    ctx.font = '500 11px "Inter", sans-serif';
    ctx.fillStyle = "#8a94a4";
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText(`← ${xMeta.low}`, padL, padT + plotH + 10);
    ctx.textAlign = "center";
    ctx.fillStyle = "#b8c1ce";
    ctx.fillText(xMeta.title, padL + plotW * 0.5, padT + plotH + 10);
    ctx.textAlign = "right";
    ctx.fillStyle = "#8a94a4";
    ctx.fillText(`${xMeta.high} →`, padL + plotW, padT + plotH + 10);

    // Y axis title along top left
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = "#b8c1ce";
    ctx.fillText(`↑ ${yMeta.title}`, padL, 17);

    // Compute and draw dots
    const pts: Array<{ id: string; x: number; y: number; active: boolean }> = [];
    const hoveredIr = hoveredId ? allItems.find((i) => i.id === hoveredId) ?? null : null;

    // Pass 1: Ghost (filtered out) dots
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

    // Pass 2: Active dots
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

    // Hover Tooltip with Mini Frequency Sparkline!
    if (hoveredIr) {
      const pt = pts.find((p) => p.id === hoveredIr.id);
      if (pt) {
        const boxW = 228;
        const boxH = 112;
        const bx = pt.x + 14 + boxW > padL + plotW ? pt.x - boxW - 14 : pt.x + 14;
        const by = Math.max(padT + 4, Math.min(padT + plotH - boxH - 4, pt.y - boxH * 0.45));

        ctx.fillStyle = "rgba(16, 19, 24, 0.96)";
        ctx.strokeStyle = "#3a4352";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, boxH, 6);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#eef1f5";
        ctx.font = '600 11px "Inter", sans-serif';
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        const shortName =
          hoveredIr.name.length > 28
            ? `${hoveredIr.name.slice(0, 27)}…`
            : hoveredIr.name;
        ctx.fillText(shortName, bx + 10, by + 8);

        ctx.fillStyle = "#9aa3b0";
        ctx.font = '10.5px "JetBrains Mono", monospace';
        const metaLine = [
          hoveredIr.metadata.speaker,
          hoveredIr.metadata.mic,
          `${hoveredIr.spectralCentroidHz}Hz`,
        ]
          .filter(Boolean)
          .join(" · ");
        ctx.fillText(metaLine, bx + 10, by + 24);

        // Mini 1/6-oct EQ sparkline inside hover card
        const sx = bx + 10;
        const sy = by + 43;
        const sw = boxW - 20;
        const sh = 46;
        ctx.fillStyle = "#0b0d10";
        ctx.strokeStyle = "#252b34";
        ctx.fillRect(sx, sy, sw, sh);
        ctx.strokeRect(sx + 0.5, sy + 0.5, sw, sh);

        // 0 dB line
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.beginPath();
        ctx.moveTo(sx, sy + sh * 0.42);
        ctx.lineTo(sx + sw, sy + sh * 0.42);
        ctx.stroke();

        const curve = hoveredIr.curves.oct6Db;
        const ref = hoveredIr.curves.normRefDb;
        ctx.beginPath();
        for (let i = 0; i < curve.length; i++) {
          const px = sx + (i / (curve.length - 1)) * sw;
          const relDb = Math.max(-24, Math.min(16, curve[i] - ref));
          const py = sy + ((16 - relDb) / 40) * sh;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = "#e59a3c";
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.fillStyle = "#7a8494";
        ctx.font = '10px "Inter", sans-serif';
        ctx.fillText("Click: Inspect  ·  Shift+Click: Pin", bx + 10, by + 94);
      }
    }
  }, [
    size,
    allItems,
    filteredIds,
    pinnedIds,
    focusedId,
    hoveredId,
    xAxis,
    yAxis,
    showGhosts,
    categoryColorMap,
  ]);

  const hitTest = (clientX: number, clientY: number): string | null => {
    const rect = wrapRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    let bestId: string | null = null;
    let bestDistSq = 16 * 16; // 16px touch-friendly hit radius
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

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, gap: 6 }}>
      <div
        ref={wrapRef}
        className="canvas-wrap"
        style={{ cursor: hoveredId ? "pointer" : "crosshair" }}
        onPointerMove={(e) => setHoveredId(hitTest(e.clientX, e.clientY))}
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

      {/* Compact Color Legend */}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          gap: "6px 12px",
          padding: "2px 4px",
          fontSize: 11,
          color: "var(--ink-secondary)",
        }}
      >
        {legendEntries.map((entry) => (
          <span
            key={entry.label}
            style={{ display: "inline-flex", alignItems: "center", gap: 5 }}
          >
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: "50%",
                background: entry.color,
                display: "inline-block",
              }}
            />
            <span>{entry.label}</span>
            <span className="mono" style={{ color: "var(--ink-muted)" }}>
              ({entry.count})
            </span>
          </span>
        ))}
        <span style={{ marginLeft: "auto", color: "var(--ink-muted)" }}>
          Double-click or Shift+Click dot to pin to Frequency Overlay
        </span>
      </div>
    </div>
  );
};
