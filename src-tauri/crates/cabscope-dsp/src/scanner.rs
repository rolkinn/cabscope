use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::thread;

use crate::analyzer::{analyze_wav_bytes, IrAnalysis};

#[derive(Debug, Clone)]
pub struct ScanReport {
    pub items: Vec<IrAnalysis>,
    pub skipped: usize,
    pub errors: Vec<String>,
}

fn collect_wav_paths(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_wav_paths(&path, out);
        } else if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
            if ext.eq_ignore_ascii_case("wav") {
                out.push(path);
            }
        }
    }
}

/// Recursively scans a folder of `.wav` IRs using native OS threads (zero external deps).
pub fn scan_directory(root: &Path) -> ScanReport {
    let mut paths = Vec::new();
    collect_wav_paths(root, &mut paths);
    paths.sort();

    let items = Mutex::new(Vec::with_capacity(paths.len()));
    let errors = Mutex::new(Vec::new());
    let next_idx = Mutex::new(0usize);

    let worker_count = thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .min(paths.len().max(1));

    thread::scope(|s| {
        for _ in 0..worker_count {
            s.spawn(|| loop {
                let idx = {
                    let mut guard = next_idx.lock().unwrap();
                    if *guard >= paths.len() {
                        break;
                    }
                    let current = *guard;
                    *guard += 1;
                    current
                };

                let path = &paths[idx];
                let rel = path
                    .strip_prefix(root)
                    .unwrap_or(path)
                    .to_string_lossy()
                    .replace('\\', "/");
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| rel.clone());

                match fs::read(path) {
                    Ok(bytes) => {
                        let id = format!("fs:{}", rel);
                        match analyze_wav_bytes(id, name, rel.clone(), &bytes) {
                            Ok(analysis) => items.lock().unwrap().push(analysis),
                            Err(err) => errors.lock().unwrap().push(format!("{rel}: {err}")),
                        }
                    }
                    Err(err) => errors.lock().unwrap().push(format!("{rel}: {err}")),
                }
            });
        }
    });

    let mut final_items = items.into_inner().unwrap();
    final_items.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    let final_errors = errors.into_inner().unwrap();
    let skipped = final_errors.len();

    ScanReport {
        items: final_items,
        skipped,
        errors: final_errors,
    }
}
