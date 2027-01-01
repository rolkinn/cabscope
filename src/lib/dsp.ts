import type {
  BandEnergies,
  IrAnalysis,
  ParsedMetadata,
  SmoothingMode,
  StompFilterSettings,
} from "./types.ts";

export const FREQ_POINTS = 256;
export const MIN_FREQ_HZ = 20;
export const MAX_FREQ_HZ = 20_000;

export const GUITAR_BANDS = [
  { key: "sub", label: "Sub", lo: 20, hi: 80, hint: "Rumble / HPF zone" },
  { key: "thump", label: "Thump", lo: 80, hi: 160, hint: "Cab resonance & chug" },
  { key: "mud", label: "Low-Mid", lo: 160, hi: 400, hint: "Warmth vs. mud" },
  { key: "mids", label: "Mids", lo: 400, hi: 1500, hint: "Guitar body & cut" },
  { key: "presence", label: "Presence", lo: 1500, hi: 4500, hint: "Pick attack & bite" },
  { key: "fizz", label: "Fizz", lo: 4500, hi: 10000, hint: "Air vs. high-gain fizz" },
] as const;

export const FREQUENCY_BAND_GUIDES = [
  { key: "sub", label: "Sub", lo: 0, hi: 60 },
  { key: "bass", label: "Bass", lo: 60, hi: 250 },
  { key: "mids", label: "Mids", lo: 250, hi: 2000 },
  { key: "pres", label: "Pres", lo: 2000, hi: 6000 },
  { key: "highs", label: "Highs", lo: 6000, hi: 10000 },
  { key: "air", label: "Air", lo: 10000, hi: 20000 },
] as const;

export const TRACE_COLORS = [
  "#e59a3c", // Warm Amber
  "#4cc2e0", // Studio Cyan
  "#58c48d", // Emerald
  "#e86a5c", // Coral
  "#d4c39a", // Brass Sand
  "#7ca4f2", // Cobalt Sky
];

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

export function logFrequencyGrid(
  minHz = MIN_FREQ_HZ,
  maxHz = MAX_FREQ_HZ,
  count = FREQ_POINTS
): number[] {
  if (count <= 1) return [minHz];
  const ratio = maxHz / minHz;
  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    out[i] = minHz * Math.pow(ratio, i / (count - 1));
  }
  return out;
}

/**
 * 2nd-order Butterworth (12 dB/oct) magnitude response for StompStation PRO
 * Lo Cut (20–1000 Hz) and Hi Cut (2000–20000 Hz) filter preview.
 */
export function stompFilterResponseDb(
  freqHz: number,
  filter: StompFilterSettings
): number {
  if (!filter.enabled) return 0;
  let db = 0;
  if (filter.loCutHz > 20) {
    const r = filter.loCutHz / Math.max(freqHz, 1);
    db += -10 * Math.log10(1 + Math.pow(r, 4));
  }
  if (filter.hiCutHz < 20_000) {
    const r = freqHz / Math.max(filter.hiCutHz, 1);
    db += -10 * Math.log10(1 + Math.pow(r, 4));
  }
  return db;
}

export function selectCurve(ir: IrAnalysis, mode: SmoothingMode): number[] {
  switch (mode) {
    case "raw":
      return ir.curves.rawDb;
    case "oct12":
      return ir.curves.oct12Db;
    case "oct6":
      return ir.curves.oct6Db;
    case "oct3":
      return ir.curves.oct3Db;
  }
}

export interface FrequencyYRange {
  minDb: number;
  maxDb: number;
  dbStep: number;
}

/**
 * Computes clean 6/12 dB-aligned Y-axis bounds so the full frequency spectrum
 * remains visible whether Level Match is off (raw absolute FFT dB), on, or in Delta mode.
 */
export function computeFrequencyYRange(params: {
  curves: number[][];
  freqs: number[];
  deltaMode: boolean;
  levelMatched: boolean;
}): FrequencyYRange {
  const { curves, freqs, deltaMode, levelMatched } = params;

  if (curves.length === 0) {
    if (deltaMode) return { minDb: -18, maxDb: 18, dbStep: 6 };
    if (levelMatched) return { minDb: -30, maxDb: 18, dbStep: 6 };
    return { minDb: -48, maxDb: 18, dbStep: 6 };
  }

  let peakDb = -Infinity;
  let coreMinDb = Infinity;
  let maxAbsDelta = 0;

  for (const curve of curves) {
    const n = Math.min(curve.length, freqs.length);
    for (let i = 0; i < n; i++) {
      const v = curve[i];
      if (!Number.isFinite(v)) continue;
      const f = freqs[i];
      if (v > peakDb) peakDb = v;
      if (f >= 30 && f <= 18_000) {
        if (v < coreMinDb) coreMinDb = v;
        const absV = Math.abs(v);
        if (absV > maxAbsDelta) maxAbsDelta = absV;
      }
    }
  }

  if (!Number.isFinite(peakDb)) {
    return { minDb: -48, maxDb: 18, dbStep: 6 };
  }

  if (deltaMode) {
    const bound = Math.min(
      48,
      Math.max(18, Math.ceil((maxAbsDelta + 3) / 6) * 6)
    );
    return { minDb: -bound, maxDb: bound, dbStep: bound > 30 ? 12 : 6 };
  }

  if (levelMatched) {
    const maxDb = Math.max(18, Math.ceil((peakDb + 3) / 6) * 6);
    const boundedFloor = Math.max(coreMinDb - 3, maxDb - 66);
    const minDb = Math.min(-30, Math.floor(boundedFloor / 6) * 6);
    const span = maxDb - minDb;
    return { minDb, maxDb, dbStep: span > 66 ? 12 : 6 };
  }

  // Level Match OFF: dynamically frame the entire raw spectrum (loud or quiet IRs)
  // while preventing -120 dB digital silence floor bins from squashing the curve.
  const maxDb = Math.ceil((peakDb + 4) / 6) * 6;
  const effectiveFloor = Math.max(coreMinDb - 4, peakDb - 66);
  let minDb = Math.floor(effectiveFloor / 6) * 6;
  if (maxDb - minDb < 48) {
    minDb = maxDb - 48;
  }
  const span = maxDb - minDb;
  return { minDb, maxDb, dbStep: span > 66 ? 12 : 6 };
}

export function parseIrMetadata(
  fileName: string,
  relativePath: string
): ParsedMetadata {
  const norm = (s: string) =>
    ` ${s.replace(/[\\/_\-.()[\]]/g, " ").toLowerCase()} `;
  const fileNorm = norm(fileName);
  const fullNorm = norm(relativePath);

  const parts = relativePath.replace(/\\/g, "/").split("/");
  const pack =
    parts.length >= 2 && parts[parts.length - 2]
      ? parts[parts.length - 2]
      : "Root";

  const matchRule = (
    text: string,
    rules: Array<[string, string[]]>
  ): string | null => {
    for (const [label, tokens] of rules) {
      if (tokens.some((tok) => text.includes(tok))) return label;
    }
    return null;
  };

  const cabRules: Array<[string, string[]]> = [
    ["4x12", [" 4x12 ", " 412 ", " 4 12 "]],
    ["2x12", [" 2x12 ", " 212 ", " 2 12 "]],
    ["1x12", [" 1x12 ", " 112 ", " 1 12 "]],
    ["4x10", [" 4x10 ", " 410 ", " 4 10 "]],
    ["2x10", [" 2x10 ", " 210 ", " 2 10 "]],
    ["1x10", [" 1x10 ", " 110 ", " 1 10 "]],
    ["1x15", [" 1x15 ", " 115 ", " 1 15 "]],
  ];

  const speakerRules: Array<[string, string[]]> = [
    ["V30", [" v30 ", " vintage 30 ", " vintage30 ", " mesav30 ", " v30s "]],
    ["Greenback", [" greenback ", " g12m ", " m25 ", " g12m25 ", " gb "]],
    ["Creamback H75", [" h75 ", " g12h75 ", " creamback 75 ", " g12h 75 "]],
    ["Creamback M65", [" m65 ", " g12m65 ", " creamback 65 ", " creamback "]],
    ["G12T-75", [" t75 ", " g12t75 ", " g12t 75 "]],
    ["G12K-100", [" k100 ", " g12k100 ", " g12k 100 "]],
    ["G12H-30", [" h30 ", " g12h30 ", " g12h 30 ", " anniversary "]],
    ["Alnico Blue", [" alnico blue ", " blue ", " g12 blue "]],
    ["Alnico Gold", [" alnico gold ", " gold "]],
    ["EV12L", [" ev12l ", " evm12l ", " evm 12l "]],
    ["Jensen", [" jensen ", " c12n ", " c12k ", " p12q ", " p12r ", " c10r "]],
    ["EVH", [" evh ", " g12evh "]],
    ["DV-77", [" dv77 ", " dv 77 "]],
    ["V-Type", [" vtype ", " v type "]],
  ];

  const micRules: Array<[string, string[]]> = [
    ["Mix", [" mix ", " blend ", " fredman ", " dual ", " multi ", " sum "]],
    ["SM57", [" sm57 ", " 57 ", " 57m ", " 57off ", " 57cap "]],
    ["R121", [" r121 ", " 121 ", " royer "]],
    ["MD421", [" md421 ", " 421 "]],
    ["U87", [" u87 ", " 87 "]],
    ["M160", [" m160 ", " 160 "]],
    ["e906", [" e906 ", " 906 "]],
    ["e609", [" e609 ", " 609 "]],
    ["C414", [" c414 ", " 414 "]],
    ["SM7B", [" sm7b ", " sm7 ", " 7b "]],
    ["KSM313", [" ksm313 ", " 313 "]],
    ["U47", [" u47 ", " 47 "]],
    ["M201", [" m201 ", " 201 "]],
    ["Room", [" room ", " amb ", " ambient ", " far "]],
  ];

  return {
    pack,
    cab: matchRule(fileNorm, cabRules) ?? matchRule(fullNorm, cabRules),
    speaker:
      matchRule(fileNorm, speakerRules) ?? matchRule(fullNorm, speakerRules),
    mic: matchRule(fileNorm, micRules) ?? matchRule(fullNorm, micRules),
  };
}

export interface DecodedWav {
  sampleRate: number;
  bitDepth: number;
  channels: number;
  isFloat: boolean;
  mono: Float64Array;
  numFrames: number;
}

export function decodeWavBytes(bytes: Uint8Array): DecodedWav {
  if (bytes.byteLength < 44) {
    throw new Error("WAV file is too short");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (off: number) =>
    String.fromCharCode(
      bytes[off],
      bytes[off + 1],
      bytes[off + 2],
      bytes[off + 3]
    );
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") {
    throw new Error("Invalid RIFF/WAVE header");
  }

  let pos = 12;
  let fmtCode = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitDepth = 0;
  let dataStart = -1;
  let dataSize = 0;

  while (pos + 8 <= bytes.byteLength) {
    const id = tag(pos);
    const size = view.getUint32(pos + 4, true);
    const start = pos + 8;
    const end = Math.min(start + size, bytes.byteLength);

    if (id === "fmt " && end - start >= 16) {
      fmtCode = view.getUint16(start, true);
      channels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bitDepth = view.getUint16(start + 14, true);
      if (fmtCode === 0xfffe && end - start >= 40) {
        fmtCode = view.getUint16(start + 24, true);
      }
    } else if (id === "data") {
      dataStart = start;
      dataSize = end - start;
    }
    const next = start + size + (size & 1);
    if (next <= pos) break;
    pos = next;
  }

  if (!channels || !sampleRate || dataStart < 0) {
    throw new Error("Missing required fmt/data WAV chunks");
  }

  const isFloat = fmtCode === 3;
  if (!((fmtCode === 1 && (bitDepth === 16 || bitDepth === 24 || bitDepth === 32)) || (fmtCode === 3 && (bitDepth === 32 || bitDepth === 64)))) {
    throw new Error(`Unsupported WAV format ${fmtCode} (${bitDepth}-bit)`);
  }

  const bps = bitDepth / 8;
  const frameSize = bps * channels;
  const numFrames = Math.floor(dataSize / frameSize);
  const mono = new Float64Array(numFrames);
  const invCh = 1 / channels;

  for (let f = 0; f < numFrames; f++) {
    let sum = 0;
    const base = dataStart + f * frameSize;
    for (let ch = 0; ch < channels; ch++) {
      const off = base + ch * bps;
      let s = 0;
      if (!isFloat && bitDepth === 16) {
        s = view.getInt16(off, true) / 32768;
      } else if (!isFloat && bitDepth === 24) {
        let v =
          bytes[off] | (bytes[off + 1] << 8) | (bytes[off + 2] << 16);
        if (v & 0x800000) v |= 0xff000000;
        s = v / 8388608;
      } else if (!isFloat && bitDepth === 32) {
        s = view.getInt32(off, true) / 2147483648;
      } else if (isFloat && bitDepth === 32) {
        const v = view.getFloat32(off, true);
        s = Number.isFinite(v) ? v : 0;
      } else if (isFloat && bitDepth === 64) {
        const v = view.getFloat64(off, true);
        s = Number.isFinite(v) ? v : 0;
      }
      sum += s;
    }
    mono[f] = sum * invCh;
  }

  return { sampleRate, bitDepth, channels, isFloat, mono, numFrames };
}

function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 1; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = re[i];
      re[i] = re[j];
      re[j] = tr;
      const ti = im[i];
      im[i] = im[j];
      im[j] = ti;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepR = Math.cos(angle);
    const wStepI = Math.sin(angle);
    for (let start = 0; start < n; start += len) {
      let wr = 1;
      let wi = 0;
      for (let k = 0; k < half; k++) {
        const idxU = start + k;
        const idxV = idxU + half;
        const vr = re[idxV] * wr - im[idxV] * wi;
        const vi = re[idxV] * wi + im[idxV] * wr;
        re[idxV] = re[idxU] - vr;
        im[idxV] = im[idxU] - vi;
        re[idxU] += vr;
        im[idxU] += vi;
        const nextWr = wr * wStepR - wi * wStepI;
        wi = wr * wStepI + wi * wStepR;
        wr = nextWr;
      }
    }
  }
}

function smoothCurveDb(
  power: Float64Array,
  sampleRate: number,
  fftSize: number,
  freqs: number[],
  octFraction: number
): number[] {
  const binHz = sampleRate / fftSize;
  const maxBin = power.length - 1;
  const nyquist = sampleRate * 0.5;
  const prefix = new Float64Array(power.length + 1);
  for (let i = 0; i < power.length; i++) {
    prefix[i + 1] = prefix[i] + power[i];
  }

  return freqs.map((f) => {
    const fc = Math.max(binHz, Math.min(nyquist, f));
    let pVal: number;
    if (octFraction <= 0) {
      const exact = fc / binHz;
      const b0 = Math.min(maxBin, Math.floor(exact));
      const b1 = Math.min(maxBin, b0 + 1);
      const frac = exact - b0;
      pVal = power[b0] * (1 - frac) + power[b1] * frac;
    } else {
      const halfFactor = Math.pow(2, octFraction * 0.5);
      const bLo = Math.floor(Math.max(binHz, fc / halfFactor) / binHz);
      const bHi = Math.min(
        maxBin,
        Math.ceil(Math.min(nyquist, fc * halfFactor) / binHz)
      );
      if (bHi <= bLo) {
        pVal = power[Math.min(maxBin, bLo)];
      } else {
        pVal = (prefix[bHi + 1] - prefix[bLo]) / (bHi - bLo + 1);
      }
    }
    return round2(10 * Math.log10(Math.max(1e-12, pVal)));
  });
}

function meanBand(
  freqs: number[],
  curve: number[],
  lo: number,
  hi: number
): number {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < freqs.length; i++) {
    if (freqs[i] >= lo && freqs[i] <= hi) {
      sum += curve[i];
      count++;
    }
  }
  return count > 0 ? sum / count : -60;
}

export function analyzeMonoSamples(params: {
  id: string;
  name: string;
  relativePath: string;
  fileSize: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  isFloat: boolean;
  mono: Float64Array;
}): IrAnalysis {
  const {
    id,
    name,
    relativePath,
    fileSize,
    sampleRate: sr,
    bitDepth,
    channels,
    isFloat,
    mono,
  } = params;
  const n = mono.length;
  const durationMs = (n / sr) * 1000;

  let peakAbs = 0;
  let peakSigned = 0;
  let peakIdx = 0;
  let sumSq = 0;
  let sumVal = 0;
  for (let i = 0; i < n; i++) {
    const s = mono[i];
    const a = Math.abs(s);
    if (a > peakAbs) {
      peakAbs = a;
      peakSigned = s;
      peakIdx = i;
    }
    sumSq += s * s;
    sumVal += s;
  }

  const dcOffset = Math.round((sumVal / n) * 10000) / 10000;
  const rms = Math.sqrt(sumSq / n);
  const peakDbfs = peakAbs > 1e-12 ? 20 * Math.log10(peakAbs) : -120;
  const rmsDbfs = rms > 1e-12 ? 20 * Math.log10(rms) : -120;

  const onsetThresh = peakAbs * 0.1;
  let onsetIdx = peakIdx;
  for (let i = 0; i < n; i++) {
    if (Math.abs(mono[i]) >= onsetThresh) {
      onsetIdx = i;
      break;
    }
  }
  const preDelayMs = (onsetIdx / sr) * 1000;
  const peakMs = (peakIdx / sr) * 1000;
  const polarity: "positive" | "inverted" =
    peakSigned >= 0 ? "positive" : "inverted";
  const isMptLikely = preDelayMs <= 0.15 && peakMs <= 0.45;

  const tailThresh = peakAbs * 0.005623;
  let lastSig = peakIdx;
  for (let i = n - 1; i >= 0; i--) {
    if (Math.abs(mono[i]) >= tailThresh) {
      lastSig = i;
      break;
    }
  }
  const effectiveTailMs = (Math.max(0, lastSig - onsetIdx) / sr) * 1000;

  const transientWindowMs = Math.min(5, Math.max(1, durationMs));
  const transientPts = 200;
  const invPeak = peakAbs > 1e-12 ? 1 / peakAbs : 1;
  const transientMs: number[] = [];
  const transientAmp: number[] = [];
  for (let i = 0; i < transientPts; i++) {
    const t = (i / (transientPts - 1)) * transientWindowMs;
    const idx = Math.min(n - 1, Math.round((t / 1000) * sr));
    transientMs.push(round2(t));
    transientAmp.push(Math.round(mono[idx] * invPeak * 1000) / 1000);
  }

  const etcWindowMs = Math.max(5, Math.min(80, durationMs));
  const etcPts = 160;
  const etcSamples = Math.max(1, Math.min(n, Math.round((etcWindowMs / 1000) * sr)));
  const etcMs: number[] = [];
  const etcDb: number[] = [];
  for (let i = 0; i < etcPts; i++) {
    const s0 = Math.floor((i * etcSamples) / etcPts);
    const s1 = Math.min(n, Math.max(s0 + 1, Math.floor(((i + 1) * etcSamples) / etcPts)));
    let binPeak = 0;
    for (let s = s0; s < s1; s++) {
      const a = Math.abs(mono[s]);
      if (a > binPeak) binPeak = a;
    }
    const rel = Math.max(1e-4, binPeak * invPeak);
    etcMs.push(round2((i / (etcPts - 1)) * etcWindowMs));
    etcDb.push(round2(20 * Math.log10(rel)));
  }

  let fftSize = 8192;
  while (fftSize < n && fftSize < 32768) fftSize <<= 1;
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const copyLen = Math.min(n, fftSize);
  for (let i = 0; i < copyLen; i++) re[i] = mono[i];
  fftInPlace(re, im);

  const half = fftSize / 2 + 1;
  const power = new Float64Array(half);
  for (let k = 0; k < half; k++) {
    power[k] = re[k] * re[k] + im[k] * im[k];
  }

  const freqs = logFrequencyGrid(MIN_FREQ_HZ, MAX_FREQ_HZ, FREQ_POINTS).map(round2);
  const rawDb = smoothCurveDb(power, sr, fftSize, freqs, 0);
  const oct12Db = smoothCurveDb(power, sr, fftSize, freqs, 1 / 12);
  const oct6Db = smoothCurveDb(power, sr, fftSize, freqs, 1 / 6);
  const oct3Db = smoothCurveDb(power, sr, fftSize, freqs, 1 / 3);

  const normRefDb = round2(meanBand(freqs, oct6Db, 100, 6000));
  const bands: BandEnergies = {
    sub: round2(meanBand(freqs, oct6Db, 20, 80) - normRefDb),
    thump: round2(meanBand(freqs, oct6Db, 80, 160) - normRefDb),
    mud: round2(meanBand(freqs, oct6Db, 160, 400) - normRefDb),
    mids: round2(meanBand(freqs, oct6Db, 400, 1500) - normRefDb),
    presence: round2(meanBand(freqs, oct6Db, 1500, 4500) - normRefDb),
    fizz: round2(meanBand(freqs, oct6Db, 4500, 10000) - normRefDb),
  };

  const binHz = sr / fftSize;
  let num = 0;
  let den = 0;
  for (let k = 0; k < half; k++) {
    const f = k * binHz;
    if (f >= 60 && f <= 12000) {
      const m = Math.sqrt(power[k]);
      num += f * m;
      den += m;
    }
  }
  const spectralCentroidHz = Math.round(den > 1e-12 ? num / den : 1000);

  const clamp1 = (v: number) => round2(Math.max(-1, Math.min(1, v)));
  const brightnessIndex = clamp1(
    (bands.presence * 0.65 + bands.fizz * 0.35 - (bands.thump * 0.5 + bands.mud * 0.5)) /
      14
  );
  const midContourIndex = clamp1(
    (bands.mids - (bands.thump + bands.presence) * 0.5) / 10
  );
  const tightnessIndex = clamp1(
    (bands.mids - (bands.sub * 0.45 + bands.thump * 0.55)) / 14
  );

  const badges: string[] = [];
  if (bands.fizz > -3.5) badges.push("Fizzy");
  else if (brightnessIndex > 0.25) badges.push("Bright");
  else if (brightnessIndex < -0.25) badges.push("Dark");
  else badges.push("Balanced");

  if (midContourIndex > 0.22) badges.push("Mid-Push");
  else if (midContourIndex < -0.22) badges.push("Scooped");

  if (tightnessIndex > 0.28) badges.push("Tight Low");
  else if (tightnessIndex < -0.25) badges.push("Boomy");

  badges.push(isMptLikely ? "MPT" : "Raw Phase");
  if (effectiveTailMs > 28) badges.push("Roomy");

  return {
    id,
    name,
    relativePath,
    fileSize,
    sampleRate: sr,
    bitDepth,
    channels,
    isFloat,
    numFrames: n,
    durationMs: round2(durationMs),
    peakDbfs: round2(peakDbfs),
    rmsDbfs: round2(rmsDbfs),
    dcOffset,
    spectralCentroidHz,
    brightnessIndex,
    midContourIndex,
    tightnessIndex,
    bands,
    badges,
    metadata: parseIrMetadata(name, relativePath),
    curves: { freqs, rawDb, oct12Db, oct6Db, oct3Db, normRefDb },
    timeDomain: {
      transientMs,
      transientAmp,
      etcMs,
      etcDb,
      peakSampleIndex: peakIdx,
      onsetSampleIndex: onsetIdx,
      preDelayMs: Math.round(preDelayMs * 1000) / 1000,
      polarity,
      isMptLikely,
      effectiveTailMs: round2(effectiveTailMs),
    },
  };
}

export function analyzeWavBuffer(
  id: string,
  name: string,
  relativePath: string,
  bytes: Uint8Array
): IrAnalysis {
  const wav = decodeWavBytes(bytes);
  return analyzeMonoSamples({
    id,
    name,
    relativePath,
    fileSize: bytes.byteLength,
    sampleRate: wav.sampleRate,
    bitDepth: wav.bitDepth,
    channels: wav.channels,
    isFloat: wav.isFloat,
    mono: wav.mono,
  });
}
