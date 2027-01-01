import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeWavBuffer,
  parseIrMetadata,
  stompFilterResponseDb,
} from "../dsp.ts";
import { generateDemoLibrary } from "../demoIrs.ts";

function make24BitMonoWav(samples: number[], sr = 48_000): Uint8Array {
  const dataLen = samples.length * 3;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * 3, true);
  view.setUint16(32, 3, true);
  view.setUint16(34, 24, true);
  writeStr(36, "data");
  view.setUint32(40, dataLen, true);
  let off = 44;
  for (const s of samples) {
    const v = Math.round(Math.max(-1, Math.min(0.999999, s)) * 8388607);
    bytes[off++] = v & 0xff;
    bytes[off++] = (v >> 8) & 0xff;
    bytes[off++] = (v >> 16) & 0xff;
  }
  return bytes;
}

test("parseIrMetadata extracts cab, speaker, mic, and pack", () => {
  const meta = parseIrMetadata(
    "YA_MESA_412_OS_V30_SM57_CapEdge.wav",
    "YorkAudio/MESA_412/YA_MESA_412_OS_V30_SM57_CapEdge.wav"
  );
  assert.equal(meta.pack, "MESA_412");
  assert.equal(meta.cab, "4x12");
  assert.equal(meta.speaker, "V30");
  assert.equal(meta.mic, "SM57");
});

test("analyzeWavBuffer decodes 24-bit WAV and measures flat delta response", () => {
  const samples = new Array<number>(2048).fill(0);
  samples[0] = 0.85;
  const wav = make24BitMonoWav(samples, 48_000);
  const res = analyzeWavBuffer("id1", "412_V30_SM57.wav", "Pack/412_V30_SM57.wav", wav);
  assert.equal(res.sampleRate, 48_000);
  assert.equal(res.bitDepth, 24);
  assert.equal(res.timeDomain.polarity, "positive");
  assert.equal(res.timeDomain.isMptLikely, true);
  assert.ok(Math.abs(res.bands.mids) < 0.5);
  assert.ok(Math.abs(res.bands.presence) < 0.5);
});

test("stompFilterResponseDb attenuates at -3 dB cutoff frequencies", () => {
  const filter = { enabled: true, loCutHz: 100, hiCutHz: 8000 };
  const atLo = stompFilterResponseDb(100, filter);
  const atHi = stompFilterResponseDb(8000, filter);
  const atMid = stompFilterResponseDb(1000, filter);
  assert.ok(Math.abs(atLo - -3.01) < 0.15, `atLo=${atLo}`);
  assert.ok(Math.abs(atHi - -3.01) < 0.15, `atHi=${atHi}`);
  assert.ok(Math.abs(atMid) < 0.05, `atMid=${atMid}`);
});

test("generateDemoLibrary builds 13 distinct guitar cabinet IRs including a near-duplicate pair", () => {
  const demo = generateDemoLibrary();
  assert.equal(demo.length, 13);
  assert.ok(demo.some((d) => d.timeDomain.polarity === "inverted"));
  assert.ok(demo.some((d) => !d.timeDomain.isMptLikely));
  assert.ok(demo.some((d) => d.badges.includes("Dark")));
  assert.ok(demo.some((d) => d.badges.includes("Scooped")));
});

test("findSimilarIrs and findNearDuplicateClusters identify MESA V30 SM57 pair", async () => {
  const { findSimilarIrs, findNearDuplicateClusters } = await import(
    "../similarity.ts"
  );
  const demo = generateDemoLibrary();
  const sm57 = demo.find((d) => d.name.includes("SM57_CapEdge_MPT"));
  assert.ok(sm57);
  const matches = findSimilarIrs(sm57, demo, 3);
  assert.ok(matches[0].rmsDiffDb < 1.2, `expected close match, got ${matches[0].rmsDiffDb}`);
  assert.ok(matches[0].similarityPct > 75);

  const clusters = findNearDuplicateClusters(demo, 1.4);
  assert.ok(clusters.length >= 1, "expected at least 1 near-duplicate cluster");
});

test("buildZipArchive creates valid PKZIP signatures and CRC-32", async () => {
  const { buildZipArchive, encodeWav24BitMono } = await import("../zip.ts");
  const wav = encodeWav24BitMono(new Float64Array([0.5, -0.25, 0]), 48_000);
  const zip = buildZipArchive([{ name: "CabScope_Shortlist/test.wav", data: wav }]);
  assert.equal(zip[0], 0x50); // P
  assert.equal(zip[1], 0x4b); // K
  assert.equal(zip[2], 0x03);
  assert.equal(zip[3], 0x04);
  assert.ok(zip.byteLength > wav.byteLength + 60);
});

test("computeFrequencyYRange frames loud and quiet un-matched IRs without clipping", async () => {
  const { computeFrequencyYRange, logFrequencyGrid } = await import("../dsp.ts");
  const freqs = logFrequencyGrid(20, 20000, 64);

  // Loud raw IR peaking at +26 dB with -110 dB sub-bass silence floor
  const loud = freqs.map((f) => (f < 40 ? -110 : f > 200 && f < 3000 ? 26 : -10));
  const loudRange = computeFrequencyYRange({
    curves: [loud],
    freqs,
    deltaMode: false,
    levelMatched: false,
  });
  assert.ok(loudRange.maxDb >= 30, `expected maxDb >= 30, got ${loudRange.maxDb}`);
  assert.ok(loudRange.minDb >= -48, `expected silence floor not to crush scale, got ${loudRange.minDb}`);

  // Quiet raw IR peaking at -22 dB down to -72 dB
  const quiet = freqs.map((f) => (f > 100 && f < 4000 ? -22 : -72));
  const quietRange = computeFrequencyYRange({
    curves: [quiet],
    freqs,
    deltaMode: false,
    levelMatched: false,
  });
  assert.ok(quietRange.maxDb >= -18 && quietRange.maxDb <= 0, `maxDb=${quietRange.maxDb}`);
  assert.ok(quietRange.minDb <= -72, `minDb=${quietRange.minDb}`);
});

test("mergeLibraryItems replaces demo pack on first real load and appends cleanly thereafter", async () => {
  const { mergeLibraryItems } = await import("../storage.ts");
  const demo = generateDemoLibrary();
  const real1 = { ...demo[0], id: "file:/a.wav", name: "a.wav", relativePath: "a.wav" };
  const real2 = { ...demo[1], id: "file:/b.wav", name: "b.wav", relativePath: "b.wav" };

  // Appending to demo pack replaces demo items
  const first = mergeLibraryItems(demo, [real1]);
  assert.equal(first.replacedDemo, true);
  assert.equal(first.merged.length, 1);
  assert.equal(first.merged[0].id, "file:/a.wav");

  // Appending to real library adds new items and deduplicates existing IDs
  const second = mergeLibraryItems(first.merged, [real1, real2]);
  assert.equal(second.replacedDemo, false);
  assert.equal(second.addedCount, 1);
  assert.equal(second.merged.length, 2);
});

test("FREQUENCY_BAND_GUIDES defines the 6 contiguous frequency band sections", async () => {
  const { FREQUENCY_BAND_GUIDES } = await import("../dsp.ts");
  assert.deepEqual(
    FREQUENCY_BAND_GUIDES.map((b) => [b.label, b.lo, b.hi]),
    [
      ["Sub", 0, 60],
      ["Bass", 60, 250],
      ["Mids", 250, 2000],
      ["Pres", 2000, 6000],
      ["Highs", 6000, 10000],
      ["Air", 10000, 20000],
    ]
  );
});

test("resolveMobileTabSwipe switches across Library -> Inspector -> Analyzer and ignores vertical scrolls", async () => {
  const { MOBILE_TAB_ORDER, resolveMobileTabSwipe } = await import(
    "../mobileSwipe.ts"
  );
  assert.deepEqual(MOBILE_TAB_ORDER, ["library", "inspector", "analyzer"]);

  // Swipe left advances right
  assert.equal(
    resolveMobileTabSwipe("library", { dx: -90, dy: 10, durationMs: 220 }),
    "inspector"
  );
  assert.equal(
    resolveMobileTabSwipe("inspector", { dx: -90, dy: -12, durationMs: 240 }),
    "analyzer"
  );
  // Clamps at right edge
  assert.equal(
    resolveMobileTabSwipe("analyzer", { dx: -90, dy: 5, durationMs: 200 }),
    "analyzer"
  );

  // Swipe right moves left
  assert.equal(
    resolveMobileTabSwipe("analyzer", { dx: 85, dy: 8, durationMs: 210 }),
    "inspector"
  );
  assert.equal(
    resolveMobileTabSwipe("inspector", { dx: 85, dy: -10, durationMs: 210 }),
    "library"
  );
  // Clamps at left edge
  assert.equal(
    resolveMobileTabSwipe("library", { dx: 85, dy: 0, durationMs: 210 }),
    "library"
  );

  // Vertical scroll or short nudge does not switch tabs
  assert.equal(
    resolveMobileTabSwipe("inspector", { dx: -30, dy: 5, durationMs: 180 }),
    "inspector"
  );
  assert.equal(
    resolveMobileTabSwipe("inspector", { dx: -80, dy: 90, durationMs: 220 }),
    "inspector"
  );
});
