import type { IrAnalysis } from "./types.ts";

export interface SimilarityMatch {
  id: string;
  rmsDiffDb: number;
  similarityPct: number;
}

export interface DuplicateCluster {
  representativeId: string;
  memberIds: string[];
  maxRmsDiffDb: number;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * RMS spectral difference (dB) between two level-matched IRs across 80 Hz – 8 kHz
 * using their 1/6-octave smoothed curves.
 */
export function spectralRmsDiffDb(a: IrAnalysis, b: IrAnalysis): number {
  const freqs = a.curves.freqs;
  const ca = a.curves.oct6Db;
  const cb = b.curves.oct6Db;
  const n = Math.min(freqs.length, ca.length, cb.length);

  let sumSq = 0;
  let count = 0;
  for (let i = 0; i < n; i++) {
    const f = freqs[i];
    if (f >= 80 && f <= 8000) {
      const va = ca[i] - a.curves.normRefDb;
      const vb = cb[i] - b.curves.normRefDb;
      const d = va - vb;
      sumSq += d * d;
      count++;
    }
  }
  if (count === 0) return 99;
  return Math.sqrt(sumSq / count);
}

export function rmsDiffToSimilarityPct(rmsDb: number): number {
  const pct = 100 * Math.exp(-rmsDb / 5);
  return round2(Math.max(0, Math.min(100, pct)));
}

export function findSimilarIrs(
  target: IrAnalysis,
  library: IrAnalysis[],
  limit = 6
): SimilarityMatch[] {
  return library
    .filter((other) => other.id !== target.id)
    .map((other) => {
      const rms = spectralRmsDiffDb(target, other);
      return {
        id: other.id,
        rmsDiffDb: round2(rms),
        similarityPct: rmsDiffToSimilarityPct(rms),
      };
    })
    .sort((a, b) => a.rmsDiffDb - b.rmsDiffDb)
    .slice(0, limit);
}

export function findNearDuplicateClusters(
  library: IrAnalysis[],
  thresholdDb = 1.4
): DuplicateCluster[] {
  const n = library.length;
  const visited = new Uint8Array(n);
  const clusters: DuplicateCluster[] = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    const group: number[] = [i];
    let maxDiff = 0;

    for (let j = i + 1; j < n; j++) {
      if (visited[j]) continue;
      const diff = spectralRmsDiffDb(library[i], library[j]);
      if (diff <= thresholdDb) {
        visited[j] = 1;
        group.push(j);
        if (diff > maxDiff) maxDiff = diff;
      }
    }

    if (group.length > 1) {
      visited[i] = 1;
      clusters.push({
        representativeId: library[i].id,
        memberIds: group.map((idx) => library[idx].id),
        maxRmsDiffDb: round2(maxDiff),
      });
    }
  }

  clusters.sort((a, b) => b.memberIds.length - a.memberIds.length);
  return clusters;
}
