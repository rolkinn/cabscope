import { analyzeWavBuffer } from "./dsp.ts";
import { synthesizeDemoWavForId } from "./demoIrs.ts";
import type { IrAnalysis, ScanReport } from "./types.ts";
import { buildZipArchive, encodeWav24BitMono, type ZipEntry } from "./zip.ts";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export interface FolderScanResult {
  report: ScanReport;
  rootFolder: string;
}

/**
 * Opens a folder picker in Tauri (Desktop Windows/macOS) and delegates recursive
 * multi-threaded WAV scanning + FFT directly to the native Rust cabscope-dsp engine.
 */
export async function pickAndScanTauriFolder(): Promise<FolderScanResult | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { invoke } = await import("@tauri-apps/api/core");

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
 * Picks one or more WAV files in Tauri (works on Desktop AND Android Scoped Storage).
 * On Android content:// URIs, reads bytes via plugin-fs and passes them to Rust DSP.
 */
export async function pickAndAnalyzeTauriFiles(): Promise<{
  report: ScanReport;
  rawBuffers: Map<string, Uint8Array>;
} | null> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const { invoke } = await import("@tauri-apps/api/core");

  const selected = await open({
    directory: false,
    multiple: true,
    title: "Select Impulse Response (.wav) Files",
    filters: [{ name: "WAV Impulse Responses", extensions: ["wav", "WAV"] }],
  });

  if (!selected) return null;
  const paths = Array.isArray(selected) ? selected : [selected];
  if (paths.length === 0) return null;

  const rawBuffers = new Map<string, Uint8Array>();
  const isContentUri = paths.some((p) => p.startsWith("content://"));
  if (!isContentUri) {
    const report = await invoke<ScanReport>("analyze_ir_files", {
      filePaths: paths,
    });
    return { report, rawBuffers };
  }

  // Android Scoped Storage fallback: read each content:// URI via tauri-plugin-fs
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
 * Uses native Rust filesystem ZIP on Tauri Desktop when backed by disk files, or builds a
 * standards-compliant PKZIP in memory for Browser / Demo / Android sessions.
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

  // In-memory PKZIP builder (Browser, Demo Pack, or Android content:// buffers)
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
