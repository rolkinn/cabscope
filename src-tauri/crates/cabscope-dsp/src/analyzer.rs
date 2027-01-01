use crate::fft::{log_frequency_grid, power_spectrum, smooth_curve_db};
use crate::metadata::{parse_ir_metadata, ParsedMetadata};
use crate::wav::{decode_wav, WavError};

pub const FREQ_POINTS: usize = 256;
pub const MIN_FREQ_HZ: f64 = 20.0;
pub const MAX_FREQ_HZ: f64 = 20_000.0;

#[derive(Debug, Clone)]
pub struct BandEnergies {
    /// 20–80 Hz (relative to guitar-band mean in dB)
    pub sub: f64,
    /// 80–160 Hz
    pub thump: f64,
    /// 160–400 Hz
    pub mud: f64,
    /// 400–1500 Hz
    pub mids: f64,
    /// 1500–4500 Hz
    pub presence: f64,
    /// 4500–10000 Hz
    pub fizz: f64,
}

#[derive(Debug, Clone)]
pub struct FrequencyCurves {
    pub freqs: Vec<f64>,
    pub raw_db: Vec<f64>,
    pub oct12_db: Vec<f64>,
    pub oct6_db: Vec<f64>,
    pub oct3_db: Vec<f64>,
    /// Mean level (dB) across 100 Hz – 6 kHz used to align level-matched overlays.
    pub norm_ref_db: f64,
}

#[derive(Debug, Clone)]
pub struct TimeDomainData {
    /// Normalized peak-scaled waveform samples over the initial 5 ms (200 points)
    pub transient_ms: Vec<f64>,
    pub transient_amp: Vec<f64>,
    /// Energy Time Curve (dB relative to peak) across up to 80 ms (160 points)
    pub etc_ms: Vec<f64>,
    pub etc_db: Vec<f64>,
    pub peak_sample_index: usize,
    pub onset_sample_index: usize,
    pub pre_delay_ms: f64,
    pub polarity: String, // "positive" | "inverted"
    pub is_mpt_likely: bool,
    pub effective_tail_ms: f64,
}

#[derive(Debug, Clone)]
pub struct IrAnalysis {
    pub id: String,
    pub name: String,
    pub relative_path: String,
    pub file_size: u64,
    pub sample_rate: u32,
    pub bit_depth: u16,
    pub channels: u16,
    pub is_float: bool,
    pub num_frames: usize,
    pub duration_ms: f64,
    pub peak_dbfs: f64,
    pub rms_dbfs: f64,
    pub dc_offset: f64,
    pub spectral_centroid_hz: f64,
    /// -1.0 (dark) to +1.0 (bright)
    pub brightness_index: f64,
    /// -1.0 (scooped) to +1.0 (mid-forward)
    pub mid_contour_index: f64,
    /// -1.0 (boomy) to +1.0 (tight)
    pub tightness_index: f64,
    pub bands: BandEnergies,
    pub badges: Vec<String>,
    pub metadata: ParsedMetadata,
    pub curves: FrequencyCurves,
    pub time_domain: TimeDomainData,
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

fn mean_band_db(freqs: &[f64], curve_db: &[f64], lo: f64, hi: f64) -> f64 {
    let mut sum = 0.0;
    let mut count = 0usize;
    for (&f, &db) in freqs.iter().zip(curve_db.iter()) {
        if f >= lo && f <= hi {
            sum += db;
            count += 1;
        }
    }
    if count == 0 {
        -60.0
    } else {
        sum / count as f64
    }
}

/// Runs the complete Stage 1 acoustic + diagnostic analysis on raw WAV bytes.
pub fn analyze_wav_bytes(
    id: String,
    name: String,
    relative_path: String,
    bytes: &[u8],
) -> Result<IrAnalysis, WavError> {
    let wav = decode_wav(bytes)?;
    let mono = wav.mono_mix();
    if mono.is_empty() {
        return Err(WavError::TooShort);
    }

    let sr = wav.sample_rate;
    let n = mono.len();

    // Basic time-domain levels & polarity
    let mut peak_abs = 0.0_f64;
    let mut peak_signed = 0.0_f64;
    let mut peak_idx = 0usize;
    let mut sum_sq = 0.0_f64;
    let mut sum_val = 0.0_f64;

    for (i, &s) in mono.iter().enumerate() {
        let a = s.abs();
        if a > peak_abs {
            peak_abs = a;
            peak_signed = s;
            peak_idx = i;
        }
        sum_sq += s * s;
        sum_val += s;
    }

    let dc_offset = sum_val / n as f64;
    let rms = (sum_sq / n as f64).sqrt();
    let peak_dbfs = if peak_abs > 1e-12 {
        20.0 * peak_abs.log10()
    } else {
        -120.0
    };
    let rms_dbfs = if rms > 1e-12 {
        20.0 * rms.log10()
    } else {
        -120.0
    };

    // Onset index: first sample >= -20 dB of peak (0.1 * peak_abs)
    let onset_thresh = peak_abs * 0.1;
    let onset_idx = mono
        .iter()
        .position(|&s| s.abs() >= onset_thresh)
        .unwrap_or(peak_idx);
    let pre_delay_ms = (onset_idx as f64 / sr as f64) * 1000.0;
    let polarity = if peak_signed >= 0.0 {
        "positive".to_string()
    } else {
        "inverted".to_string()
    };

    // MPT heuristic: Minimum-Phase IRs concentrate energy immediately at sample 0–12 (~0.25 ms)
    // with very little pre-delay before the main peak.
    let peak_ms = (peak_idx as f64 / sr as f64) * 1000.0;
    let is_mpt_likely = pre_delay_ms <= 0.15 && peak_ms <= 0.45;

    // Effective tail length (-45 dB below peak)
    let tail_thresh = peak_abs * 0.005623; // ~ -45 dB
    let last_sig_idx = mono
        .iter()
        .rposition(|&s| s.abs() >= tail_thresh)
        .unwrap_or(peak_idx);
    let effective_tail_ms = ((last_sig_idx.saturating_sub(onset_idx)) as f64 / sr as f64) * 1000.0;

    // Transient preview (first 5 ms, 200 samples interpolated)
    let transient_window_ms = 5.0_f64.min(wav.duration_ms().max(1.0));
    let transient_pts = 200usize;
    let inv_peak = if peak_abs > 1e-12 { 1.0 / peak_abs } else { 1.0 };
    let mut transient_ms = Vec::with_capacity(transient_pts);
    let mut transient_amp = Vec::with_capacity(transient_pts);
    for i in 0..transient_pts {
        let t_ms = (i as f64 / (transient_pts - 1) as f64) * transient_window_ms;
        let sample_pos = (t_ms / 1000.0) * sr as f64;
        let idx = (sample_pos.round() as usize).min(n - 1);
        transient_ms.push(round2(t_ms));
        transient_amp.push((mono[idx] * inv_peak * 1000.0).round() / 1000.0);
    }

    // Energy Time Curve (ETC): peak dB envelope per bin up to min(duration, 80 ms)
    let etc_window_ms = wav.duration_ms().clamp(5.0, 80.0);
    let etc_pts = 160usize;
    let etc_total_samples = ((etc_window_ms / 1000.0) * sr as f64).round() as usize;
    let etc_total_samples = etc_total_samples.clamp(1, n);
    let mut etc_ms = Vec::with_capacity(etc_pts);
    let mut etc_db = Vec::with_capacity(etc_pts);
    for i in 0..etc_pts {
        let s0 = (i * etc_total_samples) / etc_pts;
        let s1 = (((i + 1) * etc_total_samples) / etc_pts).max(s0 + 1).min(n);
        let mut bin_peak = 0.0_f64;
        for &s in &mono[s0..s1] {
            bin_peak = bin_peak.max(s.abs());
        }
        let rel = (bin_peak * inv_peak).max(1e-4); // floor -80 dB
        etc_ms.push(round2((i as f64 / (etc_pts - 1) as f64) * etc_window_ms));
        etc_db.push(round2(20.0 * rel.log10()));
    }

    // Frequency-domain FFT (at least 8192 pts for tight low-end resolution, capped at 32768)
    let fft_size = n.next_power_of_two().clamp(8192, 32768);
    let power = power_spectrum(&mono, fft_size);
    let freqs = log_frequency_grid(MIN_FREQ_HZ, MAX_FREQ_HZ, FREQ_POINTS);

    let raw_db = smooth_curve_db(&power, sr, fft_size, &freqs, 0.0);
    let oct12_db = smooth_curve_db(&power, sr, fft_size, &freqs, 1.0 / 12.0);
    let oct6_db = smooth_curve_db(&power, sr, fft_size, &freqs, 1.0 / 6.0);
    let oct3_db = smooth_curve_db(&power, sr, fft_size, &freqs, 1.0 / 3.0);

    // Reference level across core guitar range (100 Hz – 6 kHz) for fair visual overlays
    let norm_ref_db = mean_band_db(&freqs, &oct6_db, 100.0, 6000.0);

    // Band energies relative to norm_ref_db
    let sub = round2(mean_band_db(&freqs, &oct6_db, 20.0, 80.0) - norm_ref_db);
    let thump = round2(mean_band_db(&freqs, &oct6_db, 80.0, 160.0) - norm_ref_db);
    let mud = round2(mean_band_db(&freqs, &oct6_db, 160.0, 400.0) - norm_ref_db);
    let mids = round2(mean_band_db(&freqs, &oct6_db, 400.0, 1500.0) - norm_ref_db);
    let presence = round2(mean_band_db(&freqs, &oct6_db, 1500.0, 4500.0) - norm_ref_db);
    let fizz = round2(mean_band_db(&freqs, &oct6_db, 4500.0, 10000.0) - norm_ref_db);

    // Spectral centroid over 60 Hz – 12 kHz
    let bin_hz = sr as f64 / fft_size as f64;
    let mut num = 0.0_f64;
    let mut den = 0.0_f64;
    for (k, &p) in power.iter().enumerate() {
        let f = k as f64 * bin_hz;
        if (60.0..=12000.0).contains(&f) {
            let mag = p.sqrt();
            num += f * mag;
            den += mag;
        }
    }
    let spectral_centroid_hz = if den > 1e-12 { num / den } else { 1000.0 };

    // Normalized tonal indices in [-1, 1]
    // Brightness: high-end (presence+fizz) vs low-end (thump+mud)
    let brightness_raw = ((presence * 0.65 + fizz * 0.35) - (thump * 0.5 + mud * 0.5)) / 14.0;
    let brightness_index = round2(brightness_raw.clamp(-1.0, 1.0));

    // Mid contour: mids relative to average of thump & presence
    let mid_raw = (mids - (thump + presence) * 0.5) / 10.0;
    let mid_contour_index = round2(mid_raw.clamp(-1.0, 1.0));

    // Low-end tightness: lower sub + thump relative to mids means tighter low end
    let tightness_raw = (mids - (sub * 0.45 + thump * 0.55)) / 14.0;
    let tightness_index = round2(tightness_raw.clamp(-1.0, 1.0));

    // Acoustic badges
    let mut badges = Vec::new();
    if fizz > -3.5 {
        badges.push("Fizzy".to_string());
    } else if brightness_index > 0.25 {
        badges.push("Bright".to_string());
    } else if brightness_index < -0.25 {
        badges.push("Dark".to_string());
    } else {
        badges.push("Balanced".to_string());
    }

    if mid_contour_index > 0.22 {
        badges.push("Mid-Push".to_string());
    } else if mid_contour_index < -0.22 {
        badges.push("Scooped".to_string());
    }

    if tightness_index > 0.28 {
        badges.push("Tight Low".to_string());
    } else if tightness_index < -0.25 {
        badges.push("Boomy".to_string());
    }

    badges.push(if is_mpt_likely {
        "MPT".to_string()
    } else {
        "Raw Phase".to_string()
    });

    if effective_tail_ms > 28.0 {
        badges.push("Roomy".to_string());
    }

    let metadata = parse_ir_metadata(&name, &relative_path);

    Ok(IrAnalysis {
        id,
        name,
        relative_path,
        file_size: bytes.len() as u64,
        sample_rate: sr,
        bit_depth: wav.bit_depth,
        channels: wav.channels,
        is_float: wav.is_float,
        num_frames: wav.num_frames,
        duration_ms: round2(wav.duration_ms()),
        peak_dbfs: round2(peak_dbfs),
        rms_dbfs: round2(rms_dbfs),
        dc_offset: (dc_offset * 10_000.0).round() / 10_000.0,
        spectral_centroid_hz: spectral_centroid_hz.round(),
        brightness_index,
        mid_contour_index,
        tightness_index,
        bands: BandEnergies {
            sub,
            thump,
            mud,
            mids,
            presence,
            fizz,
        },
        badges,
        metadata,
        curves: FrequencyCurves {
            freqs: freqs.into_iter().map(round2).collect(),
            raw_db: raw_db.into_iter().map(round2).collect(),
            oct12_db: oct12_db.into_iter().map(round2).collect(),
            oct6_db: oct6_db.into_iter().map(round2).collect(),
            oct3_db: oct3_db.into_iter().map(round2).collect(),
            norm_ref_db: round2(norm_ref_db),
        },
        time_domain: TimeDomainData {
            transient_ms,
            transient_amp,
            etc_ms,
            etc_db,
            peak_sample_index: peak_idx,
            onset_sample_index: onset_idx,
            pre_delay_ms: (pre_delay_ms * 1000.0).round() / 1000.0,
            polarity,
            is_mpt_likely,
            effective_tail_ms: round2(effective_tail_ms),
        },
    })
}
