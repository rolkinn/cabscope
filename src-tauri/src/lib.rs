use std::path::PathBuf;

use cabscope_dsp::{
    analyze_wav_bytes, scan_directory, BandEnergies, FrequencyCurves, IrAnalysis, ParsedMetadata,
    ScanReport, TimeDomainData,
};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ParsedMetadataDto {
    pack: String,
    cab: Option<String>,
    speaker: Option<String>,
    mic: Option<String>,
}

impl From<ParsedMetadata> for ParsedMetadataDto {
    fn from(m: ParsedMetadata) -> Self {
        Self {
            pack: m.pack,
            cab: m.cab,
            speaker: m.speaker,
            mic: m.mic,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BandEnergiesDto {
    sub: f64,
    thump: f64,
    mud: f64,
    mids: f64,
    presence: f64,
    fizz: f64,
}

impl From<BandEnergies> for BandEnergiesDto {
    fn from(b: BandEnergies) -> Self {
        Self {
            sub: b.sub,
            thump: b.thump,
            mud: b.mud,
            mids: b.mids,
            presence: b.presence,
            fizz: b.fizz,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FrequencyCurvesDto {
    freqs: Vec<f64>,
    raw_db: Vec<f64>,
    oct12_db: Vec<f64>,
    oct6_db: Vec<f64>,
    oct3_db: Vec<f64>,
    norm_ref_db: f64,
}

impl From<FrequencyCurves> for FrequencyCurvesDto {
    fn from(c: FrequencyCurves) -> Self {
        Self {
            freqs: c.freqs,
            raw_db: c.raw_db,
            oct12_db: c.oct12_db,
            oct6_db: c.oct6_db,
            oct3_db: c.oct3_db,
            norm_ref_db: c.norm_ref_db,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TimeDomainDataDto {
    transient_ms: Vec<f64>,
    transient_amp: Vec<f64>,
    etc_ms: Vec<f64>,
    etc_db: Vec<f64>,
    peak_sample_index: usize,
    onset_sample_index: usize,
    pre_delay_ms: f64,
    polarity: String,
    is_mpt_likely: bool,
    effective_tail_ms: f64,
}

impl From<TimeDomainData> for TimeDomainDataDto {
    fn from(t: TimeDomainData) -> Self {
        Self {
            transient_ms: t.transient_ms,
            transient_amp: t.transient_amp,
            etc_ms: t.etc_ms,
            etc_db: t.etc_db,
            peak_sample_index: t.peak_sample_index,
            onset_sample_index: t.onset_sample_index,
            pre_delay_ms: t.pre_delay_ms,
            polarity: t.polarity,
            is_mpt_likely: t.is_mpt_likely,
            effective_tail_ms: t.effective_tail_ms,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct IrAnalysisDto {
    id: String,
    name: String,
    relative_path: String,
    file_size: u64,
    sample_rate: u32,
    bit_depth: u16,
    channels: u16,
    is_float: bool,
    num_frames: usize,
    duration_ms: f64,
    peak_dbfs: f64,
    rms_dbfs: f64,
    dc_offset: f64,
    spectral_centroid_hz: f64,
    brightness_index: f64,
    mid_contour_index: f64,
    tightness_index: f64,
    bands: BandEnergiesDto,
    badges: Vec<String>,
    metadata: ParsedMetadataDto,
    curves: FrequencyCurvesDto,
    time_domain: TimeDomainDataDto,
}

impl From<IrAnalysis> for IrAnalysisDto {
    fn from(a: IrAnalysis) -> Self {
        Self {
            id: a.id,
            name: a.name,
            relative_path: a.relative_path,
            file_size: a.file_size,
            sample_rate: a.sample_rate,
            bit_depth: a.bit_depth,
            channels: a.channels,
            is_float: a.is_float,
            num_frames: a.num_frames,
            duration_ms: a.duration_ms,
            peak_dbfs: a.peak_dbfs,
            rms_dbfs: a.rms_dbfs,
            dc_offset: a.dc_offset,
            spectral_centroid_hz: a.spectral_centroid_hz,
            brightness_index: a.brightness_index,
            mid_contour_index: a.mid_contour_index,
            tightness_index: a.tightness_index,
            bands: a.bands.into(),
            badges: a.badges,
            metadata: a.metadata.into(),
            curves: a.curves.into(),
            time_domain: a.time_domain.into(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ScanReportDto {
    items: Vec<IrAnalysisDto>,
    skipped: usize,
    errors: Vec<String>,
}

impl From<ScanReport> for ScanReportDto {
    fn from(r: ScanReport) -> Self {
        Self {
            items: r.items.into_iter().map(Into::into).collect(),
            skipped: r.skipped,
            errors: r.errors,
        }
    }
}

#[tauri::command]
fn scan_ir_folder(folder_path: String) -> Result<ScanReportDto, String> {
    let path = PathBuf::from(&folder_path);
    if !path.exists() || !path.is_dir() {
        return Err(format!("Folder does not exist: {folder_path}"));
    }
    Ok(scan_directory(&path).into())
}

#[tauri::command]
fn analyze_ir_files(file_paths: Vec<String>) -> ScanReportDto {
    let mut items = Vec::with_capacity(file_paths.len());
    let mut errors = Vec::new();

    for path_str in file_paths {
        let path = PathBuf::from(&path_str);
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| path_str.clone());
        match std::fs::read(&path) {
            Ok(bytes) => {
                let id = format!("file:{path_str}");
                match analyze_wav_bytes(id, name, path_str.clone(), &bytes) {
                    Ok(analysis) => items.push(analysis.into()),
                    Err(err) => errors.push(format!("{path_str}: {err}")),
                }
            }
            Err(err) => errors.push(format!("{path_str}: {err}")),
        }
    }

    ScanReportDto {
        skipped: errors.len(),
        items,
        errors,
    }
}

#[tauri::command]
fn analyze_ir_bytes(
    id: String,
    name: String,
    relative_path: String,
    bytes: Vec<u8>,
) -> Result<IrAnalysisDto, String> {
    analyze_wav_bytes(id, name, relative_path, &bytes)
        .map(Into::into)
        .map_err(|e| e.to_string())
}

fn load_shortlist_entries(
    root_folder: Option<String>,
    relative_paths: Vec<String>,
) -> Result<Vec<(String, Vec<u8>)>, String> {
    let mut loaded: Vec<(String, Vec<u8>)> = Vec::new();
    for rel in relative_paths {
        let full_path = match &root_folder {
            Some(root) if !PathBuf::from(&rel).is_absolute() => PathBuf::from(root).join(&rel),
            _ => PathBuf::from(&rel),
        };
        if let Ok(bytes) = std::fs::read(&full_path) {
            let file_name = full_path
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| rel.clone());
            loaded.push((format!("CabScope_Shortlist/{file_name}"), bytes));
        }
    }
    if loaded.is_empty() {
        return Err("No readable shortlisted WAV files found on disk".into());
    }
    Ok(loaded)
}

#[tauri::command]
fn export_shortlist_zip(
    root_folder: Option<String>,
    relative_paths: Vec<String>,
    output_zip_path: String,
) -> Result<usize, String> {
    let loaded = load_shortlist_entries(root_folder, relative_paths)?;
    let entries: Vec<cabscope_dsp::ZipEntry<'_>> = loaded
        .iter()
        .map(|(name, data)| cabscope_dsp::ZipEntry {
            name: name.clone(),
            data: data.as_slice(),
        })
        .collect();
    let archive = cabscope_dsp::build_zip_archive(&entries);
    std::fs::write(&output_zip_path, archive).map_err(|e| e.to_string())?;
    Ok(loaded.len())
}

#[tauri::command]
fn build_shortlist_zip_bytes(
    root_folder: Option<String>,
    relative_paths: Vec<String>,
) -> Result<Vec<u8>, String> {
    let loaded = load_shortlist_entries(root_folder, relative_paths)?;
    let entries: Vec<cabscope_dsp::ZipEntry<'_>> = loaded
        .iter()
        .map(|(name, data)| cabscope_dsp::ZipEntry {
            name: name.clone(),
            data: data.as_slice(),
        })
        .collect();
    Ok(cabscope_dsp::build_zip_archive(&entries))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .invoke_handler(tauri::generate_handler![
            scan_ir_folder,
            analyze_ir_files,
            analyze_ir_bytes,
            export_shortlist_zip,
            build_shortlist_zip_bytes
        ])
        .run(tauri::generate_context!())
        .expect("error while running CabScope");
}
