import React, { useEffect, useRef, useState } from "react";
import { TRACE_COLORS } from "../lib/dsp.ts";
import type { IrAnalysis } from "../lib/types.ts";

interface ImpulseCanvasProps {
  pinnedIrs: IrAnalysis[];
  focusedIr: IrAnalysis | null;
}

export const ImpulseCanvas: React.FC<ImpulseCanvasProps> = ({
  pinnedIrs,
  focusedIr,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 800, h: 420 });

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

    ctx.fillStyle = "#0d0f12";
    ctx.fillRect(0, 0, w, h);

    const traces: Array<{ ir: IrAnalysis; color: string }> =
      pinnedIrs.length > 0
        ? pinnedIrs.map((ir, idx) => ({
            ir,
            color: TRACE_COLORS[idx % TRACE_COLORS.length],
          }))
        : focusedIr
          ? [{ ir: focusedIr, color: TRACE_COLORS[0] }]
          : [];

    const padL = 46;
    const padR = 16;
    const gap = 36;
    const topH = Math.max(80, Math.floor((h - gap - 44) * 0.52));
    const botY = 24 + topH + gap;
    const botH = Math.max(80, h - botY - 24);
    const plotW = Math.max(10, w - padL - padR);

    // === Top Panel: Initial Transient (0 - 5 ms) ===
    const topY = 24;
    ctx.fillStyle = "#8a94a4";
    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.textAlign = "left";
    ctx.fillText("INITIAL TRANSIENT (0 – 5 ms)  ·  Pre-Delay, Polarity & MPT", padL, 14);

    // Grid
    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, topY + 0.5, plotW, topH);

    const midY = topY + topH * 0.5;
    ctx.strokeStyle = "rgba(255,255,255,0.2)";
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(padL + plotW, midY);
    ctx.stroke();

    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.fillStyle = "#656f7d";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.fillText("+1.0", padL - 6, topY + 8);
    ctx.fillText("0.0", padL - 6, midY);
    ctx.fillText("-1.0", padL - 6, topY + topH - 8);

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (let ms = 0; ms <= 5; ms++) {
      const x = padL + (ms / 5) * plotW;
      ctx.strokeStyle = "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(x, topY);
      ctx.lineTo(x, topY + topH);
      ctx.stroke();
      ctx.fillStyle = "#656f7d";
      ctx.fillText(`${ms} ms`, x, topY + topH + 6);
    }

    traces.forEach(({ ir, color }, idx) => {
      const { transientMs, transientAmp } = ir.timeDomain;
      ctx.beginPath();
      for (let i = 0; i < transientMs.length; i++) {
        const x = padL + (Math.min(5, transientMs[i]) / 5) * plotW;
        const y = midY - transientAmp[i] * (topH * 0.44);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = idx === 0 ? 2 : 1.5;
      ctx.stroke();
    });

    // === Bottom Panel: Energy Time Curve (ETC 0 - 80 ms) ===
    ctx.fillStyle = "#8a94a4";
    ctx.font = '600 10.5px "Inter", sans-serif';
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText("ENERGY TIME CURVE / DECAY (0 – 80 ms)  ·  Cab Tightness vs. Room Tail", padL, botY - 8);

    ctx.strokeStyle = "rgba(255,255,255,0.07)";
    ctx.strokeRect(padL + 0.5, botY + 0.5, plotW, botH);

    // Hardware truncation reference lines (1024 & 2048 samples @ 48kHz)
    const markers = [
      { ms: 21.33, label: "1024 smp (21ms)" },
      { ms: 42.67, label: "2048 smp (43ms)" },
    ];
    markers.forEach((m) => {
      const x = padL + (m.ms / 80) * plotW;
      ctx.strokeStyle = "rgba(229, 154, 60, 0.35)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x, botY);
      ctx.lineTo(x, botY + botH);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(229, 154, 60, 0.75)";
      ctx.font = '9.5px "JetBrains Mono", monospace';
      ctx.textAlign = "left";
      ctx.fillText(m.label, x + 4, botY + 11);
    });

    // dB gridlines
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (const db of [0, -20, -40, -60, -80]) {
      const y = botY + ((0 - db) / 80) * botH;
      ctx.strokeStyle = db === -45 ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)";
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();
      ctx.fillStyle = "#656f7d";
      ctx.fillText(`${db}`, padL - 6, y);
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (const ms of [0, 10, 20, 40, 60, 80]) {
      const x = padL + (ms / 80) * plotW;
      ctx.fillStyle = "#656f7d";
      ctx.fillText(`${ms} ms`, x, botY + botH + 6);
    }

    traces.forEach(({ ir, color }, idx) => {
      const { etcMs, etcDb } = ir.timeDomain;
      ctx.beginPath();
      for (let i = 0; i < etcMs.length; i++) {
        const x = padL + (Math.min(80, etcMs[i]) / 80) * plotW;
        const clamped = Math.max(-80, Math.min(0, etcDb[i]));
        const y = botY + ((0 - clamped) / 80) * botH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = idx === 0 ? 2 : 1.5;
      ctx.stroke();
    });
  }, [size, pinnedIrs, focusedIr]);

  return (
    <div ref={wrapRef} className="canvas-wrap">
      <canvas ref={canvasRef} />
    </div>
  );
};
