import { analyzeWavBuffer } from "./dsp.ts";
import { synthesizeDemoWavForId } from "./demoIrs.ts";
import type { IrAnalysis, ScanReport } from "./types.ts";
import { buildZipArchive, encodeWav24BitMono, type ZipEntry } from "./zip.ts";

interface CabScopeAndroidBridge {
  pickFolder: () => void;
  pickWavFiles: () => void;
  saveZipBase64: (fileName: string, base64Data: string) => void;
}

declare global {
  interface Window {
    CabScopeAndroid?: CabScopeAndroidBridge;
    __cabscopeAndroidFolderPicked?: (folderPath: string, count: number) => void;
    __cabscopeAndroidFilesPicked?: (filePaths: string[]) => void;
    __cabscopeAndroidCancelled?: (kind: string) => void;
    __cabscopeAndroidError?: (message: string) => void;
    __cabscopeAndroidStatus?: (message: string) => void;
    __cabscopeAndroidZipSaved?: (ok: boolean, fileName: string) => void;
  }
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function hasAndroidBridge(): boolean {
  return typeof window !== "undefined" && Boolean(window.CabScopeAndroid);
}

export interface FolderScanResult {
  report: ScanReport;
  rootFolder: string;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Opens a folder picker:
 * - On Android: uses native SAF ACTION_OPEN_DOCUMENT_TREE via MainActivity bridge,
 *   copies nested .wav IRs into app cache, then runs multi-threaded Rust scan_ir_folder.
 * - On Desktop (Windows/macOS): uses Tauri native directory dialog + Rust scan_ir_folder.
 */
export async function pickAndScanTauriFolder(
  onStatus?: (msg: string) => void
): Promise<FolderScanResult | null> {
  const { invoke } = await import("@tauri-apps/api/core");

  if (hasAndroidBridge() && window.CabScopeAndroid) {
    const folderPath = await new Promise<string | null>((resolve, reject) => {
      const cleanup = () => {
        window.__cabscopeAndroidFolderPicked = undefined;
        window.__cabscopeAndroidCancelled = undefined;
        window.__cabscopeAndroidError = undefined;
        window.__cabscopeAndroidStatus = undefined;
      };
      window.__cabscopeAndroidStatus = (msg) => onStatus?.(msg);
      window.__cabscopeAndroidFolderPicked = (path, count) => {
        cleanup();
        onStatus?.(`Analyzing ${count} .wav files with Rust DSP...`);
        resolve(path);
      };
      window.__cabscopeAndroidCancelled = () => {
        cleanup();
        resolve(null);
      };
      window.__cabscopeAndroidError = (err) => {
        cleanup();
        reject(new Error(err));
      };
      window.CabScopeAndroid!.pickFolder();
    });

    if (!folderPath) return null;
    const report = await invoke<ScanReport>("scan_ir_folder", { folderPath });
    return { report, rootFolder: folderPath };
  }

  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: true,
    multiple: false,
    title: "Select Impulse Response Folder",
  });

  if (!selected || typeof selected !== "string") return null;
  const report = await invoke<ScanReport>("scan_ir_folder", {
    folderPath: selected,
  });
  return { report, rootFolder: selected };
}

/**
 * Opens a multi-file WAV picker:
 * - On Android: launches Intent.createChooser(ACTION_GET_CONTENT) via MainActivity bridge
 *   so Android prompts with all installed file browser apps (My Files, Solid Explorer, Drive, etc.).
 * - On Desktop (Windows/macOS): uses Tauri native file dialog + Rust analyze_ir_files.
 */
export async function pickAndAnalyzeTauriFiles(
  onStatus?: (msg: string) => void
): Promise<{
  report: ScanReport;
  rawBuffers: Map<string, Uint8Array>;
} | null> {
  const { invoke } = await import("@tauri-apps/api/core");
  const rawBuffers = new Map<string, Uint8Array>();

  if (hasAndroidBridge() && window.CabScopeAndroid) {
    const filePaths = await new Promise<string[] | null>((resolve, reject) => {
      const cleanup = () => {
        window.__cabscopeAndroidFilesPicked = undefined;
        window.__cabscopeAndroidCancelled = undefined;
        window.__cabscopeAndroidError = undefined;
        window.__cabscopeAndroidStatus = undefined;
      };
      window.__cabscopeAndroidStatus = (msg) => onStatus?.(msg);
      window.__cabscopeAndroidFilesPicked = (paths) => {
        cleanup();
        onStatus?.(`Analyzing ${paths.length} WAV file(s) with Rust DSP...`);
        resolve(paths);
      };
      window.__cabscopeAndroidCancelled = () => {
        cleanup();
        resolve(null);
      };
      window.__cabscopeAndroidError = (err) => {
        cleanup();
        reject(new Error(err));
      };
      window.CabScopeAndroid!.pickWavFiles();
    });

    if (!filePaths) return null;
    if (filePaths.length === 0) {
      return { report: { items: [], skipped: 0, errors: [] }, rawBuffers };
    }
    const report = await invoke<ScanReport>("analyze_ir_files", { filePaths });
    return { report, rawBuffers };
  }

  const { open } = await import("@tauri-apps/plugin-dialog");
  const selected = await open({
    directory: false,
    multiple: true,
    title: "Select Impulse Response (.wav) Files",
    filters: [{ name: "WAV Impulse Responses", extensions: ["wav", "WAV"] }],
  });

  if (!selected) return null;
  const paths = Array.isArray(selected) ? selected : [selected];
  if (paths.length === 0) return null;

  const isContentUri = paths.some((p) => p.startsWith("content://"));
  if (!isContentUri) {
    const report = await invoke<ScanReport>("analyze_ir_files", {
      filePaths: paths,
    });
    return { report, rawBuffers };
  }

  const { readFile } = await import("@tauri-apps/plugin-fs");
  const items: IrAnalysis[] = [];
  const errors: string[] = [];

  for (const uri of paths) {
    try {
      const bytes = await readFile(uri);
      const decodedName = decodeURIComponent(uri.split("/").pop() || "ir.wav");
      const name = decodedName.includes(":")
        ? decodedName.split(":").pop() || decodedName
        : decodedName;
      const id = `android:${uri}`;
      rawBuffers.set(id, bytes);
      const analysis = await invoke<IrAnalysis>("analyze_ir_bytes", {
        id,
        name,
        relativePath: `Android/${name}`,
        bytes: Array.from(bytes),
      });
      items.push(analysis);
    } catch (err) {
      errors.push(`${uri}: ${String(err)}`);
    }
  }

  return { report: { items, skipped: errors.length, errors }, rawBuffers };
}

/**
 * Browser / drag-and-drop ingestion adapter (also retains original WAV buffers for ZIP export).
 */
export async function analyzeBrowserFiles(
  files: FileList | File[],
  onProgress?: (done: number, total: number) => void
): Promise<{ report: ScanReport; rawBuffers: Map<string, Uint8Array> }> {
  const wavFiles = Array.from(files).filter((f) =>
    f.name.toLowerCase().endsWith(".wav")
  );
  const items: IrAnalysis[] = [];
  const errors: string[] = [];
  const rawBuffers = new Map<string, Uint8Array>();

  for (let i = 0; i < wavFiles.length; i++) {
    const file = wavFiles[i];
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    try {
      const buf = new Uint8Array(await file.arrayBuffer());
      const id = `web:${rel}:${file.size}:${file.lastModified}`;
      items.push(analyzeWavBuffer(id, file.name, rel, buf));
      rawBuffers.set(id, buf);
    } catch (err) {
      errors.push(`${rel}: ${String(err)}`);
    }
    if (onProgress && (i % 8 === 0 || i === wavFiles.length - 1)) {
      onProgress(i + 1, wavFiles.length);
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  items.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  return { report: { items, skipped: errors.length, errors }, rawBuffers };
}

/**
 * Exports shortlisted IRs as a clean .zip bundle ready to unzip and import into VoidX-Control.
 */
export async function exportShortlistZip(params: {
  shortlisted: IrAnalysis[];
  rootFolder: string | null;
  rawBuffers: Map<string, Uint8Array>;
}): Promise<{ exportedCount: number; destination: string }> {
  const { shortlisted, rootFolder, rawBuffers } = params;
  if (shortlisted.length === 0) {
    throw new Error("Shortlist is empty — add at least one IR first.");
  }

  const allFromDisk =
    isTauriRuntime() &&
    !hasAndroidBridge() &&
    shortlisted.every((ir) => ir.id.startsWith("fs:") || ir.id.startsWith("file:"));

  if (allFromDisk) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const targetPath = await save({
      title: "Export StompStation PRO Shortlist ZIP",
      defaultPath: "CabScope_Shortlist.zip",
      filters: [{ name: "ZIP Archive", extensions: ["zip"] }],
    });
    if (!targetPath) {
      return { exportedCount: 0, destination: "cancelled" };
    }
    const count = await invoke<number>("export_shortlist_zip", {
      rootFolder,
      relativePaths: shortlisted.map((ir) => ir.relativePath),
      outputZipPath: targetPath,
    });
    return { exportedCount: count, destination: targetPath };
  }

  // On Android, build ZIP bytes (from Rust disk files or demo/in-memory buffers) and save via SAF
  if (hasAndroidBridge() && window.CabScopeAndroid) {
    const { invoke } = await import("@tauri-apps/api/core");
    let zipBytes: Uint8Array;
    let count = 0;

    if (shortlisted.every((ir) => ir.id.startsWith("fs:") || ir.id.startsWith("file:"))) {
      const raw = await invoke<number[]>("build_shortlist_zip_bytes", {
        rootFolder,
        relativePaths: shortlisted.map((ir) => ir.relativePath),
      });
      zipBytes = new Uint8Array(raw);
      count = shortlisted.length;
    } else {
      const entries = buildInMemoryZipEntries(shortlisted, rawBuffers);
      if (entries.length === 0) {
        throw new Error("No readable WAV files found — re-open your folder first.");
      }
      zipBytes = buildZipArchive(entries);
      count = entries.length;
    }

    const savedName = await new Promise<string | null>((resolve, reject) => {
      const cleanup = () => {
        window.__cabscopeAndroidZipSaved = undefined;
        window.__cabscopeAndroidError = undefined;
      };
      window.__cabscopeAndroidZipSaved = (ok, name) => {
        cleanup();
        resolve(ok ? name : null);
      };
      window.__cabscopeAndroidError = (err) => {
        cleanup();
        reject(new Error(err));
      };
      window.CabScopeAndroid!.saveZipBase64(
        "CabScope_Shortlist.zip",
        uint8ToBase64(zipBytes)
      );
    });

    if (!savedName) return { exportedCount: 0, destination: "cancelled" };
    return { exportedCount: count, destination: savedName };
  }

  const entries = buildInMemoryZipEntries(shortlisted, rawBuffers);
  if (entries.length === 0) {
    throw new Error(
      "Original WAV bytes aren't loaded in memory — re-open your folder to export the ZIP."
    );
  }

  const zipBytes = buildZipArchive(entries);
  const blob = new Blob([zipBytes as unknown as BlobPart], {
    type: "application/zip",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "CabScope_Shortlist.zip";
  a.click();
  URL.revokeObjectURL(url);
  return { exportedCount: entries.length, destination: "CabScope_Shortlist.zip" };
}

function buildInMemoryZipEntries(
  shortlisted: IrAnalysis[],
  rawBuffers: Map<string, Uint8Array>
): ZipEntry[] {
  const entries: ZipEntry[] = [];
  const usedNames = new Set<string>();
  for (const ir of shortlisted) {
    let data = rawBuffers.get(ir.id);
    if (!data && ir.id.startsWith("demo:")) {
      data = synthesizeDemoWavForId(ir.id, encodeWav24BitMono) ?? undefined;
    }
    if (!data) continue;
    let fileName = ir.name;
    let suffix = 2;
    while (usedNames.has(fileName.toLowerCase())) {
      const dot = ir.name.lastIndexOf(".");
      fileName =
        dot > 0
          ? `${ir.name.slice(0, dot)}_${suffix}${ir.name.slice(dot)}`
          : `${ir.name}_${suffix}`;
      suffix++;
    }
    usedNames.add(fileName.toLowerCase());
    entries.push({
      name: `CabScope_Shortlist/${fileName}`,
      data,
    });
  }
  return entries;
}
