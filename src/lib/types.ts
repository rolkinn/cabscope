export interface ParsedMetadata {
  pack: string;
  cab: string | null;
  speaker: string | null;
  mic: string | null;
}

export interface BandEnergies {
  sub: number;
  thump: number;
  mud: number;
  mids: number;
  presence: number;
  fizz: number;
}

export interface FrequencyCurves {
  freqs: number[];
  rawDb: number[];
  oct12Db: number[];
  oct6Db: number[];
  oct3Db: number[];
  normRefDb: number;
}

export interface TimeDomainData {
  transientMs: number[];
  transientAmp: number[];
  etcMs: number[];
  etcDb: number[];
  peakSampleIndex: number;
  onsetSampleIndex: number;
  preDelayMs: number;
  polarity: "positive" | "inverted";
  isMptLikely: boolean;
  effectiveTailMs: number;
}

export interface IrAnalysis {
  id: string;
  name: string;
  relativePath: string;
  fileSize: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  isFloat: boolean;
  numFrames: number;
  durationMs: number;
  peakDbfs: number;
  rmsDbfs: number;
  dcOffset: number;
  spectralCentroidHz: number;
  brightnessIndex: number;
  midContourIndex: number;
  tightnessIndex: number;
  bands: BandEnergies;
  badges: string[];
  metadata: ParsedMetadata;
  curves: FrequencyCurves;
  timeDomain: TimeDomainData;
}

export interface ScanReport {
  items: IrAnalysis[];
  skipped: number;
  errors: string[];
}

export type SmoothingMode = "raw" | "oct12" | "oct6" | "oct3";

export interface StompFilterSettings {
  enabled: boolean;
  /** StompStation PRO Lo Cut range: 20–1000 Hz */
  loCutHz: number;
  /** StompStation PRO Hi Cut range: 2000–20000 Hz */
  hiCutHz: number;
}

export interface IrUserMeta {
  starred: boolean;
  shortlisted: boolean;
  rating: number;
  tags: string[];
  notes: string;
}

export interface LibrarySnapshot {
  version: 1;
  exportedAt: string;
  userMeta: Record<string, IrUserMeta>;
}
