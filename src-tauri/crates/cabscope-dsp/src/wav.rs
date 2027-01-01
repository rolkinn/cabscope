use std::fmt;

#[derive(Debug, Clone)]
pub struct WavData {
    pub sample_rate: u32,
    pub bit_depth: u16,
    pub channels: u16,
    pub is_float: bool,
    /// Interleaved normalized samples in [-1.0, 1.0] per channel: channels[ch][frame]
    pub channel_samples: Vec<Vec<f64>>,
    pub num_frames: usize,
}

impl WavData {
    /// Returns mono-summed signal (average of all channels) for spectral/time analysis.
    pub fn mono_mix(&self) -> Vec<f64> {
        if self.channel_samples.is_empty() || self.num_frames == 0 {
            return Vec::new();
        }
        if self.channel_samples.len() == 1 {
            return self.channel_samples[0].clone();
        }
        let scale = 1.0 / self.channel_samples.len() as f64;
        let mut out = vec![0.0; self.num_frames];
        for ch in &self.channel_samples {
            for (i, &s) in ch.iter().enumerate() {
                out[i] += s * scale;
            }
        }
        out
    }

    pub fn duration_ms(&self) -> f64 {
        if self.sample_rate == 0 {
            return 0.0;
        }
        (self.num_frames as f64 / self.sample_rate as f64) * 1000.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WavError {
    TooShort,
    InvalidHeader(&'static str),
    UnsupportedFormat(u16, u16),
    MissingChunk(&'static str),
}

impl fmt::Display for WavError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            WavError::TooShort => write!(f, "WAV data is too short"),
            WavError::InvalidHeader(msg) => write!(f, "Invalid WAV header: {msg}"),
            WavError::UnsupportedFormat(fmt_code, bits) => {
                write!(f, "Unsupported WAV format code {fmt_code} ({bits}-bit)")
            }
            WavError::MissingChunk(chunk) => write!(f, "Missing required WAV chunk: {chunk}"),
        }
    }
}

impl std::error::Error for WavError {}

fn read_u16_le(bytes: &[u8], offset: usize) -> Option<u16> {
    let slice = bytes.get(offset..offset + 2)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset + 4)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

/// Decodes PCM (16/24/32-bit int) and IEEE Float (32/64-bit) RIFF/WAVE files,
/// including WAVE_FORMAT_EXTENSIBLE headers commonly used by 24/32-bit IR packs.
pub fn decode_wav(bytes: &[u8]) -> Result<WavData, WavError> {
    if bytes.len() < 44 {
        return Err(WavError::TooShort);
    }
    if &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(WavError::InvalidHeader("Expected RIFF/WAVE signature"));
    }

    let mut pos = 12usize;
    let mut audio_format: Option<u16> = None;
    let mut channels: Option<u16> = None;
    let mut sample_rate: Option<u32> = None;
    let mut bit_depth: Option<u16> = None;
    let mut data_slice: Option<&[u8]> = None;

    while pos + 8 <= bytes.len() {
        let chunk_id = &bytes[pos..pos + 4];
        let chunk_size = read_u32_le(bytes, pos + 4).ok_or(WavError::TooShort)? as usize;
        let chunk_start = pos + 8;
        let chunk_end = chunk_start.saturating_add(chunk_size).min(bytes.len());

        if chunk_id == b"fmt " {
            if chunk_end - chunk_start < 16 {
                return Err(WavError::InvalidHeader("fmt chunk too small"));
            }
            let mut fmt_code = read_u16_le(bytes, chunk_start).ok_or(WavError::TooShort)?;
            let ch = read_u16_le(bytes, chunk_start + 2).ok_or(WavError::TooShort)?;
            let sr = read_u32_le(bytes, chunk_start + 4).ok_or(WavError::TooShort)?;
            let bps = read_u16_le(bytes, chunk_start + 14).ok_or(WavError::TooShort)?;

            // Handle WAVE_FORMAT_EXTENSIBLE (0xFFFE) by reading SubFormat GUID's first 2 bytes
            if fmt_code == 0xFFFE && chunk_end - chunk_start >= 40 {
                fmt_code = read_u16_le(bytes, chunk_start + 24).ok_or(WavError::TooShort)?;
            }

            audio_format = Some(fmt_code);
            channels = Some(ch);
            sample_rate = Some(sr);
            bit_depth = Some(bps);
        } else if chunk_id == b"data" {
            data_slice = Some(&bytes[chunk_start..chunk_end]);
        }

        // Chunks are word-aligned (padded to even byte boundary)
        let padded = chunk_size + (chunk_size & 1);
        pos = match chunk_start.checked_add(padded) {
            Some(next) if next > pos => next,
            _ => break,
        };
    }

    let fmt_code = audio_format.ok_or(WavError::MissingChunk("fmt "))?;
    let ch_count = channels.ok_or(WavError::MissingChunk("fmt "))?;
    let sr = sample_rate.ok_or(WavError::MissingChunk("fmt "))?;
    let bps = bit_depth.ok_or(WavError::MissingChunk("fmt "))?;
    let raw_data = data_slice.ok_or(WavError::MissingChunk("data"))?;

    if ch_count == 0 || sr == 0 {
        return Err(WavError::InvalidHeader("Zero channels or sample rate"));
    }

    let is_float = match (fmt_code, bps) {
        (1, 16) | (1, 24) | (1, 32) => false,
        (3, 32) | (3, 64) => true,
        _ => return Err(WavError::UnsupportedFormat(fmt_code, bps)),
    };

    let bytes_per_sample = (bps / 8) as usize;
    let frame_size = bytes_per_sample * ch_count as usize;
    if frame_size == 0 {
        return Err(WavError::InvalidHeader("Invalid frame size"));
    }
    let num_frames = raw_data.len() / frame_size;
    let mut channel_samples = vec![Vec::with_capacity(num_frames); ch_count as usize];

    for frame in 0..num_frames {
        let frame_offset = frame * frame_size;
        for ch in 0..ch_count as usize {
            let off = frame_offset + ch * bytes_per_sample;
            let sample = match (is_float, bps) {
                (false, 16) => {
                    let v = i16::from_le_bytes([raw_data[off], raw_data[off + 1]]);
                    v as f64 / 32768.0
                }
                (false, 24) => {
                    let b0 = raw_data[off] as i32;
                    let b1 = (raw_data[off + 1] as i32) << 8;
                    let b2 = (raw_data[off + 2] as i8 as i32) << 16; // sign-extended
                    (b0 | b1 | b2) as f64 / 8388608.0
                }
                (false, 32) => {
                    let v = i32::from_le_bytes([
                        raw_data[off],
                        raw_data[off + 1],
                        raw_data[off + 2],
                        raw_data[off + 3],
                    ]);
                    v as f64 / 2147483648.0
                }
                (true, 32) => {
                    let v = f32::from_le_bytes([
                        raw_data[off],
                        raw_data[off + 1],
                        raw_data[off + 2],
                        raw_data[off + 3],
                    ]);
                    if v.is_finite() { v as f64 } else { 0.0 }
                }
                (true, 64) => {
                    let v = f64::from_le_bytes([
                        raw_data[off],
                        raw_data[off + 1],
                        raw_data[off + 2],
                        raw_data[off + 3],
                        raw_data[off + 4],
                        raw_data[off + 5],
                        raw_data[off + 6],
                        raw_data[off + 7],
                    ]);
                    if v.is_finite() { v } else { 0.0 }
                }
                _ => 0.0,
            };
            channel_samples[ch].push(sample);
        }
    }

    Ok(WavData {
        sample_rate: sr,
        bit_depth: bps,
        channels: ch_count,
        is_float,
        channel_samples,
        num_frames,
    })
}

/// Encodes mono f64 samples into a standard 24-bit PCM WAV byte vector (handy for tests & export).
pub fn encode_wav_24bit_mono(samples: &[f64], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 3) as u32;
    let riff_size = 36 + data_bytes;
    let mut out = Vec::with_capacity((44 + data_bytes) as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // Mono
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&(sample_rate * 3).to_le_bytes());
    out.extend_from_slice(&3u16.to_le_bytes()); // Block align
    out.extend_from_slice(&24u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());

    for &s in samples {
        let clamped = s.clamp(-1.0, 0.99999988);
        let v = (clamped * 8388607.0).round() as i32;
        out.push((v & 0xFF) as u8);
        out.push(((v >> 8) & 0xFF) as u8);
        out.push(((v >> 16) & 0xFF) as u8);
    }
    out
}
