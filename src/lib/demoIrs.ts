import { analyzeMonoSamples } from "./dsp.ts";
import type { IrAnalysis } from "./types.ts";

interface BiquadSpec {
  type: "hp" | "lp" | "peak" | "notch";
  freq: number;
  q: number;
  gainDb?: number;
}

function applyBiquad(input: Float64Array, sr: number, spec: BiquadSpec): Float64Array {
  const w0 = (2 * Math.PI * spec.freq) / sr;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * spec.q);
  const A = Math.pow(10, (spec.gainDb ?? 0) / 40);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (spec.type === "hp") {
    b0 = (1 + cosW) / 2;
    b1 = -(1 + cosW);
    b2 = (1 + cosW) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  } else if (spec.type === "lp") {
    b0 = (1 - cosW) / 2;
    b1 = 1 - cosW;
    b2 = (1 - cosW) / 2;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  } else if (spec.type === "peak") {
    b0 = 1 + alpha * A;
    b1 = -2 * cosW;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW;
    a2 = 1 - alpha / A;
  } else if (spec.type === "notch") {
    b0 = 1;
    b1 = -2 * cosW;
    b2 = 1;
    a0 = 1 + alpha;
    a1 = -2 * cosW;
    a2 = 1 - alpha;
  }

  const out = new Float64Array(input.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = (b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    out[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
  return out;
}

interface DemoIrRecipe {
  name: string;
  pack: string;
  sr?: number;
  lengthMs?: number;
  preDelaySamples?: number;
  inverted?: boolean;
  roomTail?: number;
  seed: number;
  filters: BiquadSpec[];
}

function synthesizeCabIr(recipe: DemoIrRecipe): Float64Array {
  const sr = recipe.sr ?? 48_000;
  const len = Math.round(((recipe.lengthMs ?? 200) / 1000) * sr);
  let sig: Float64Array = new Float64Array(len);
  const offset = recipe.preDelaySamples ?? 0;
  sig[Math.min(len - 1, offset)] = recipe.inverted ? -1.0 : 1.0;

  // Deterministic pseudo-random cab early reflections & wood resonance
  let rng = recipe.seed >>> 0;
  const nextRand = () => {
    rng = (1664525 * rng + 1013904223) >>> 0;
    return (rng / 0xffffffff) * 2 - 1;
  };
  const roomAmt = recipe.roomTail ?? 0.03;
  const reflCount = roomAmt > 0.08 ? 48 : 18;
  for (let r = 0; r < reflCount; r++) {
    const delayMs = 0.7 + (r / reflCount) * (roomAmt > 0.08 ? 42 : 12);
    const idx = Math.min(len - 1, offset + Math.round((delayMs / 1000) * sr));
    const decay = Math.exp(-delayMs / (roomAmt > 0.08 ? 18 : 4.5));
    sig[idx] += nextRand() * roomAmt * decay;
  }

  for (const f of recipe.filters) {
    sig = applyBiquad(sig, sr, f);
  }

  // Normalize peak to -1.5 dBFS
  let maxAbs = 1e-9;
  for (let i = 0; i < sig.length; i++) {
    const a = Math.abs(sig[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const gain = 0.84 / maxAbs;
  for (let i = 0; i < sig.length; i++) sig[i] *= gain;
  return sig;
}

const DEMO_RECIPES: DemoIrRecipe[] = [
  {
    name: "YA_MESA_412_OS_V30_SM57_CapEdge_MPT.wav",
    pack: "MESA_412_OS",
    seed: 101,
    filters: [
      { type: "hp", freq: 88, q: 0.9 },
      { type: "peak", freq: 112, q: 2.2, gainDb: 5.5 },
      { type: "peak", freq: 420, q: 1.4, gainDb: -3.5 },
      { type: "peak", freq: 1200, q: 1.5, gainDb: 2.5 },
      { type: "peak", freq: 2700, q: 1.8, gainDb: 6.0 },
      { type: "notch", freq: 4100, q: 4.5 },
      { type: "lp", freq: 5400, q: 0.85 },
    ],
  },
  {
    name: "YA_MESA_412_OS_V30_R121_Cone_MPT.wav",
    pack: "MESA_412_OS",
    seed: 102,
    filters: [
      { type: "hp", freq: 64, q: 0.8 },
      { type: "peak", freq: 108, q: 1.8, gainDb: 7.5 },
      { type: "peak", freq: 280, q: 1.2, gainDb: 2.5 },
      { type: "peak", freq: 1400, q: 1.2, gainDb: -2.0 },
      { type: "lp", freq: 3400, q: 0.7 },
    ],
  },
  {
    name: "YA_MESA_412_OS_V30_MIX_01_MPT.wav",
    pack: "MESA_412_OS",
    seed: 103,
    filters: [
      { type: "hp", freq: 78, q: 0.85 },
      { type: "peak", freq: 110, q: 2.0, gainDb: 6.0 },
      { type: "peak", freq: 450, q: 1.3, gainDb: -1.8 },
      { type: "peak", freq: 2450, q: 1.5, gainDb: 3.5 },
      { type: "lp", freq: 4900, q: 0.8 },
    ],
  },
  {
    name: "OH_MAR_412_TV_Greenback_M25_MD421_RAW.wav",
    pack: "Marshall_412_GB",
    preDelaySamples: 42,
    seed: 201,
    filters: [
      { type: "hp", freq: 92, q: 0.85 },
      { type: "peak", freq: 120, q: 2.0, gainDb: 3.0 },
      { type: "peak", freq: 780, q: 1.2, gainDb: 4.5 },
      { type: "peak", freq: 2200, q: 1.7, gainDb: 3.0 },
      { type: "lp", freq: 4500, q: 0.9 },
    ],
  },
  {
    name: "OH_MAR_412_1960B_G12T75_SM57_Cap.wav",
    pack: "Marshall_412_T75",
    seed: 202,
    filters: [
      { type: "hp", freq: 75, q: 0.9 },
      { type: "peak", freq: 105, q: 1.8, gainDb: 5.5 },
      { type: "peak", freq: 700, q: 1.0, gainDb: -6.5 },
      { type: "peak", freq: 3400, q: 1.8, gainDb: 6.5 },
      { type: "peak", freq: 6200, q: 2.2, gainDb: 4.5 },
      { type: "lp", freq: 7800, q: 0.7 },
    ],
  },
  {
    name: "BOG_212_OS_Creamback_H75_e906_MPT.wav",
    pack: "Bogner_212",
    seed: 301,
    filters: [
      { type: "hp", freq: 86, q: 0.9 },
      { type: "peak", freq: 125, q: 2.1, gainDb: 4.0 },
      { type: "peak", freq: 900, q: 1.3, gainDb: 3.2 },
      { type: "peak", freq: 2600, q: 1.5, gainDb: 2.5 },
      { type: "lp", freq: 4700, q: 0.8 },
    ],
  },
  {
    name: "FEN_112_OpenBack_Jensen_C12N_U87.wav",
    pack: "Vintage_Combos",
    roomTail: 0.14,
    preDelaySamples: 26,
    seed: 401,
    filters: [
      { type: "hp", freq: 108, q: 0.75 },
      { type: "peak", freq: 160, q: 1.4, gainDb: 2.5 },
      { type: "peak", freq: 650, q: 1.1, gainDb: -4.0 },
      { type: "peak", freq: 3200, q: 1.3, gainDb: 5.5 },
      { type: "lp", freq: 6600, q: 0.75 },
    ],
  },
  {
    name: "VOX_212_AC30_Alnico_Blue_M160_MPT.wav",
    pack: "Vintage_Combos",
    seed: 402,
    filters: [
      { type: "hp", freq: 98, q: 0.85 },
      { type: "peak", freq: 140, q: 1.8, gainDb: 2.0 },
      { type: "peak", freq: 1150, q: 1.2, gainDb: 4.8 },
      { type: "peak", freq: 3600, q: 1.6, gainDb: 4.2 },
      { type: "lp", freq: 5800, q: 0.8 },
    ],
  },
  {
    name: "ENGL_412_Pro_K100_SM57_Tight_MPT.wav",
    pack: "Modern_HighGain",
    seed: 501,
    filters: [
      { type: "hp", freq: 112, q: 1.1 },
      { type: "peak", freq: 135, q: 2.2, gainDb: 3.5 },
      { type: "peak", freq: 320, q: 1.5, gainDb: -4.0 },
      { type: "peak", freq: 1850, q: 1.4, gainDb: 4.5 },
      { type: "peak", freq: 3100, q: 2.0, gainDb: 3.5 },
      { type: "lp", freq: 5000, q: 1.0 },
    ],
  },
  {
    name: "ZILLA_212_DV77_SM57_R121_Blend_MPT.wav",
    pack: "Modern_HighGain",
    seed: 502,
    filters: [
      { type: "hp", freq: 84, q: 0.9 },
      { type: "peak", freq: 116, q: 2.0, gainDb: 5.0 },
      { type: "peak", freq: 850, q: 1.3, gainDb: 2.0 },
      { type: "peak", freq: 2300, q: 1.6, gainDb: 3.5 },
      { type: "lp", freq: 4800, q: 0.85 },
    ],
  },
  {
    name: "FRIEDMAN_412_V30_GB_Mix_INV_RAW.wav",
    pack: "Boutique_412",
    preDelaySamples: 68,
    inverted: true,
    seed: 601,
    filters: [
      { type: "hp", freq: 82, q: 0.85 },
      { type: "peak", freq: 115, q: 1.9, gainDb: 4.8 },
      { type: "peak", freq: 950, q: 1.2, gainDb: 3.5 },
      { type: "peak", freq: 2400, q: 1.5, gainDb: 2.2 },
      { type: "lp", freq: 4600, q: 0.85 },
    ],
  },
  {
    name: "YA_MESA_412_OS_V30_SM57_CapEdge_Alt2_MPT.wav",
    pack: "MESA_412_OS",
    seed: 109,
    filters: [
      { type: "hp", freq: 90, q: 0.9 },
      { type: "peak", freq: 114, q: 2.2, gainDb: 5.2 },
      { type: "peak", freq: 430, q: 1.4, gainDb: -3.2 },
      { type: "peak", freq: 1220, q: 1.5, gainDb: 2.7 },
      { type: "peak", freq: 2740, q: 1.8, gainDb: 5.6 },
      { type: "notch", freq: 4120, q: 4.5 },
      { type: "lp", freq: 5350, q: 0.85 },
    ],
  },
  {
    name: "STUDIO_412_V30_Room_U47_Ambient.wav",
    pack: "Boutique_412",
    preDelaySamples: 144,
    roomTail: 0.22,
    lengthMs: 300,
    seed: 602,
    filters: [
      { type: "hp", freq: 65, q: 0.7 },
      { type: "peak", freq: 180, q: 1.3, gainDb: 4.0 },
      { type: "peak", freq: 1100, q: 1.1, gainDb: 1.5 },
      { type: "lp", freq: 4100, q: 0.75 },
    ],
  },
];

export interface DemoPackBundle {
  items: IrAnalysis[];
  wavBytesById: Map<string, Uint8Array>;
}

export function generateDemoLibrary(): IrAnalysis[] {
  return DEMO_RECIPES.map((r, i) => {
    const mono = synthesizeCabIr(r);
    const sr = r.sr ?? 48_000;
    const relativePath = `DemoPack/${r.pack}/${r.name}`;
    return analyzeMonoSamples({
      id: `demo:${i + 1}:${r.name}`,
      name: r.name,
      relativePath,
      fileSize: mono.length * 3 + 44,
      sampleRate: sr,
      bitDepth: 24,
      channels: 1,
      isFloat: false,
      mono,
    });
  });
}

export function synthesizeDemoWavForId(
  id: string,
  encodeWav: (samples: Float64Array, sr: number) => Uint8Array
): Uint8Array | null {
  const idx = DEMO_RECIPES.findIndex((r, i) => `demo:${i + 1}:${r.name}` === id);
  if (idx < 0) return null;
  const r = DEMO_RECIPES[idx];
  const mono = synthesizeCabIr(r);
  return encodeWav(mono, r.sr ?? 48_000);
}
