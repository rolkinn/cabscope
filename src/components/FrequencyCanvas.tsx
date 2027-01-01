import React, { useEffect, useRef, useState } from "react";
import {
  computeFrequencyYRange,
  FREQUENCY_BAND_GUIDES,
  MAX_FREQ_HZ,
  MIN_FREQ_HZ,
  selectCurve,
  stompFilterResponseDb,
  TRACE_COLORS,
} from "../lib/dsp.ts";
import type {
  IrAnalysis,
  SmoothingMode,
  StompFilterSettings,
} from "../lib/types.ts";

interface FrequencyCanvasProps {
  pinnedIrs: IrAnalysis[];
  focusedIr: IrAnalysis | null;
  referenceId: string | null;
  deltaMode: boolean;
  levelMatched: boolean;
  smoothing: SmoothingMode;
  stompFilter: StompFilterSettings;
}

const FREQ_TICKS_WIDE = [30, 50, 100, 200, 400, 800, 1000, 2000, 4000, 8000, 16000];
const FREQ_TICKS_NARROW = [30, 60, 100, 200, 500, 1000, 2000, 4000, 8000, 16000];

function formatHz(hz: number): string {
  if (hz >= 1000) {
    const k = hz / 1000;
    return `${Number.isInteger(k) ? k : Number(k.toFixed(1))}k`;
  }
  return `${Math.round(hz)}`;
}

export const FrequencyCanvas: React.FC<FrequencyCanvasProps> = ({
  pinnedIrs,
  focusedIr,
  referenceId,
  deltaMode,
  levelMatched,
  smoothing,
  stompFilter,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 420 });
  const [hoverX, setHoverX] = useState<number | null>(null);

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
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = size.w * dpr;
    canvas.height = size.h * dpr;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = size;

    const padL = 46;
    const padR = 16;
    const padT = 28;
    const padB = 28;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);

    const logMin = Math.log10(MIN_FREQ_HZ);
    const logMax = Math.log10(MAX_FREQ_HZ);
    const freqToX = (hz: number) =>
      padL + ((Math.log10(Math.max(MIN_FREQ_HZ, Math.min(MAX_FREQ_HZ, hz))) - logMin) / (logMax - logMin)) * plotW;
    const xToFreq = (x: number) =>
      Math.pow(10, logMin + ((x - padL) / plotW) * (logMax - logMin));

    // Build list of curves first so Y-axis auto-ranges cleanly to the visible spectrum
    const traces: Array<{ ir: IrAnalysis; color: string; isPreview: boolean }> =
      pinnedIrs.map((ir, idx) => ({
        ir,
        color: TRACE_COLORS[idx % TRACE_COLORS.length],
        isPreview: false,
      }));
    if (focusedIr && !pinnedIrs.some((p) => p.id === focusedIr.id)) {
      traces.push({ ir: focusedIr, color: "#9aa3b0", isPreview: true });
    }

    const refIr =
      deltaMode
        ? pinnedIrs.find((p) => p.id === referenceId) ?? pinnedIrs[0] ?? focusedIr
        : null;
    const refCurve = refIr ? selectCurve(refIr, smoothing) : null;
    const refNorm = refIr ? refIr.curves.normRefDb : 0;

    // Helper to compute plotted dB value at index i
    const getValDb = (ir: IrAnalysis, idx: number): number => {
      const rawCurve = selectCurve(ir, smoothing);
      const f = ir.curves.freqs[idx];
      let v = rawCurve[idx];
      if (levelMatched) {
        v -= ir.curves.normRefDb;
      }
      if (deltaMode && refIr && refCurve) {
        let rv = refCurve[idx];
        if (levelMatched) rv -= refNorm;
        return v - rv;
      }
      return v + stompFilterResponseDb(f, stompFilter);
    };

    const plottedCurves = traces.map((t) =>
      t.ir.curves.freqs.map((_, i) => getValDb(t.ir, i))
    );
    const { minDb, maxDb, dbStep } = computeFrequencyYRange({
      curves: plottedCurves,
      freqs: traces[0]?.ir.curves.freqs ?? [],
      deltaMode,
      levelMatched,
    });

    const dbToY = (db: number) =>
      padT + ((maxDb - db) / (maxDb - minDb)) * plotH;

    // Background
    ctx.fillStyle = "#0d0f12";
    ctx.fillRect(0, 0, w, h);

    // Frequency Band Guide Alternating Shaded Sections
    ctx.font = w < 460 ? '600 8.5px "Inter", sans-serif' : '600 10px "Inter", sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    FREQUENCY_BAND_GUIDES.forEach((band, idx) => {
      const x0 = band.lo <= MIN_FREQ_HZ ? padL : freqToX(band.lo);
      const x1 = freqToX(band.hi);
      const bandW = x1 - x0;

      if (idx % 2 === 0) {
        ctx.fillStyle = "rgba(255, 255, 255, 0.045)";
        ctx.fillRect(x0, padT, bandW, plotH);
        ctx.fillStyle = "rgba(255, 255, 255, 0.025)";
        ctx.fillRect(x0, 0, bandW, padT);
      }

      if (idx > 0) {
        const bx = Math.round(x0) + 0.5;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.085)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx, padT + plotH);
        ctx.stroke();
      }

      ctx.fillStyle = idx % 2 === 0 ? "#95a0b0" : "#778292";
      if (bandW >= 18) {
        ctx.fillText(band.label.toUpperCase(), (x0 + x1) * 0.5, padT * 0.5);
      }
    });

    // Subtle divider below band header strip
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, padT + 0.5);
    ctx.lineTo(padL + plotW, padT + 0.5);
    ctx.stroke();

    // StompStation PRO Lo Cut / Hi Cut Shaded Cut Zones
    if (stompFilter.enabled) {
      if (stompFilter.loCutHz > 20) {
        const xCut = freqToX(stompFilter.loCutHz);
        ctx.fillStyle = "rgba(229, 154, 60, 0.08)";
        ctx.fillRect(padL, padT, Math.max(0, xCut - padL), plotH);
        ctx.strokeStyle = "rgba(229, 154, 60, 0.65)";
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xCut, padT);
        ctx.lineTo(xCut, padT + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (stompFilter.hiCutHz < 20000) {
        const xCut = freqToX(stompFilter.hiCutHz);
        ctx.fillStyle = "rgba(76, 194, 224, 0.08)";
        ctx.fillRect(xCut, padT, Math.max(0, padL + plotW - xCut), plotH);
        ctx.strokeStyle = "rgba(76, 194, 224, 0.65)";
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(xCut, padT);
        ctx.lineTo(xCut, padT + plotH);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    // Horizontal dB Gridlines
    ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let db = Math.ceil(minDb / dbStep) * dbStep; db <= maxDb; db += dbStep) {
      const y = Math.round(dbToY(db)) + 0.5;
      ctx.strokeStyle = db === 0 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.06)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      ctx.fillStyle = db === 0 ? "#b8c1ce" : "#656f7d";
      ctx.fillText(`${db > 0 ? "+" : ""}${db}`, padL - 7, y);
    }

    // Vertical Frequency Gridlines
    const freqTicks = w < 460 ? FREQ_TICKS_NARROW : FREQ_TICKS_WIDE;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const f of freqTicks) {
      const x = Math.round(freqToX(f)) + 0.5;
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.beginPath();
      ctx.moveTo(x, padT);
      ctx.lineTo(x, padT + plotH);
      ctx.stroke();

      ctx.fillStyle = "#656f7d";
      ctx.fillText(formatHz(f), x, padT + plotH + 8);
    }

    // Clip to plot area before drawing traces
    ctx.save();
    ctx.beginPath();
    ctx.rect(padL, padT, plotW, plotH);
    ctx.clip();

    traces.forEach((trace, tIdx) => {
      const { ir, color, isPreview } = trace;
      const freqs = ir.curves.freqs;
      const vals = plottedCurves[tIdx];
      ctx.beginPath();
      for (let i = 0; i < freqs.length; i++) {
        const x = freqToX(freqs[i]);
        const y = dbToY(vals[i]);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = isPreview ? 1.5 : tIdx === 0 ? 2.2 : 1.8;
      if (isPreview) ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Subtle fill under primary non-delta trace
      if (tIdx === 0 && !deltaMode && !isPreview) {
        ctx.lineTo(freqToX(freqs[freqs.length - 1]), padT + plotH);
        ctx.lineTo(freqToX(freqs[0]), padT + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
        grad.addColorStop(0, "rgba(229, 154, 60, 0.14)");
        grad.addColorStop(1, "rgba(229, 154, 60, 0.0)");
        ctx.fillStyle = grad;
        ctx.fill();
      }
    });

    ctx.restore();

    // Hover Crosshair & Readout HUD
    if (hoverX !== null && hoverX >= padL && hoverX <= padL + plotW && traces.length > 0) {
      const fHover = xToFreq(hoverX);
      ctx.strokeStyle = "rgba(255,255,255,0.28)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(hoverX) + 0.5, padT);
      ctx.lineTo(Math.round(hoverX) + 0.5, padT + plotH);
      ctx.stroke();

      // Nearest frequency bin
      const freqs = traces[0].ir.curves.freqs;
      let nearestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < freqs.length; i++) {
        const d = Math.abs(freqs[i] - fHover);
        if (d < bestDist) {
          bestDist = d;
          nearestIdx = i;
        }
      }

      // Dots on traces
      traces.forEach((trace) => {
        const y = dbToY(getValDb(trace.ir, nearestIdx));
        if (y >= padT && y <= padT + plotH) {
          ctx.fillStyle = trace.color;
          ctx.beginPath();
          ctx.arc(hoverX, y, 3.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Readout pill box
      const boxW = 195;
      const boxH = 22 + traces.length * 16;
      const boxX = hoverX + 12 + boxW > padL + plotW ? hoverX - boxW - 12 : hoverX + 12;
      const boxY = padT + 8;

      ctx.fillStyle = "rgba(18, 21, 26, 0.94)";
      ctx.strokeStyle = "#343b46";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(boxX, boxY, boxW, boxH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = "#eef1f5";
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(
        `${Math.round(freqs[nearestIdx])} Hz${deltaMode ? " (Delta)" : ""}`,
        boxX + 8,
        boxY + 6
      );

      ctx.font = '11px "JetBrains Mono", monospace';
      traces.forEach((trace, idx) => {
        const val = getValDb(trace.ir, nearestIdx);
        const yRow = boxY + 23 + idx * 16;
        ctx.fillStyle = trace.color;
        ctx.fillRect(boxX + 8, yRow + 3, 7, 7);
        ctx.fillStyle = "#c8d0dc";
        const shortName =
          trace.ir.name.length > 16
            ? `${trace.ir.name.slice(0, 15)}…`
            : trace.ir.name;
        ctx.fillText(shortName, boxX + 20, yRow);
        ctx.textAlign = "right";
        ctx.fillStyle = "#eef1f5";
        ctx.fillText(`${val >= 0 ? "+" : ""}${val.toFixed(1)} dB`, boxX + boxW - 8, yRow);
        ctx.textAlign = "left";
      });
    }
  }, [
    size,
    pinnedIrs,
    focusedIr,
    referenceId,
    deltaMode,
    levelMatched,
    smoothing,
    stompFilter,
    hoverX,
  ]);

  return (
    <div
      ref={wrapRef}
      className="canvas-wrap"
      onPointerMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        setHoverX(e.clientX - rect.left);
      }}
      onPointerUp={(e) => {
        if (e.pointerType === "touch") setHoverX(null);
      }}
      onPointerCancel={() => setHoverX(null)}
      onPointerLeave={() => setHoverX(null)}
    >
      <canvas ref={canvasRef} />
    </div>
  );
};
