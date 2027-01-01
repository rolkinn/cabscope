pub mod analyzer;
pub mod fft;
pub mod metadata;
pub mod scanner;
pub mod similarity;
pub mod wav;
pub mod zip;

pub use analyzer::{analyze_wav_bytes, BandEnergies, FrequencyCurves, IrAnalysis, TimeDomainData};
pub use metadata::{parse_ir_metadata, ParsedMetadata};
pub use scanner::{scan_directory, ScanReport};
pub use similarity::{
    find_near_duplicate_clusters, find_similar_irs, rms_diff_to_similarity_pct,
    spectral_rms_diff_db, DuplicateCluster, SimilarityMatch,
};
pub use wav::{decode_wav, encode_wav_24bit_mono, WavData, WavError};
pub use zip::{build_zip_archive, ZipEntry};

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::PI;

    #[test]
    fn dirac_delta_has_flat_frequency_response_and_mpt() {
        let mut samples = vec![0.0; 2048];
        samples[0] = 0.9;
        let wav_bytes = encode_wav_24bit_mono(&samples, 48_000);
        let res = analyze_wav_bytes(
            "test-1".into(),
            "YA_MES_412_V30_SM57_1.wav".into(),
            "YorkAudio/MESA_412/YA_MES_412_V30_SM57_1.wav".into(),
            &wav_bytes,
        )
        .expect("should analyze delta IR");

        assert_eq!(res.sample_rate, 48_000);
        assert_eq!(res.bit_depth, 24);
        assert_eq!(res.channels, 1);
        assert_eq!(res.time_domain.polarity, "positive");
        assert!(res.time_domain.is_mpt_likely);
        assert!(res.time_domain.pre_delay_ms < 0.05);

        // Delta magnitude should be flat across all bands (relative energies near 0 dB)
        assert!(res.bands.mids.abs() < 0.5, "mids={}", res.bands.mids);
        assert!(res.bands.presence.abs() < 0.5, "presence={}", res.bands.presence);
        assert!(res.bands.thump.abs() < 0.5, "thump={}", res.bands.thump);

        // Metadata extraction
        assert_eq!(res.metadata.cab.as_deref(), Some("4x12"));
        assert_eq!(res.metadata.speaker.as_deref(), Some("V30"));
        assert_eq!(res.metadata.mic.as_deref(), Some("SM57"));
        assert_eq!(res.metadata.pack, "MESA_412");
    }

    #[test]
    fn delayed_inverted_impulse_flags_raw_phase_and_inverted_polarity() {
        let mut samples = vec![0.0; 4096];
        samples[96] = -0.75; // 2.0 ms pre-delay at 48 kHz, inverted polarity
        let wav_bytes = encode_wav_24bit_mono(&samples, 48_000);
        let res = analyze_wav_bytes(
            "test-2".into(),
            "OH_212_CB_H75_R121_RAW.wav".into(),
            "OwnHammer/OH_212_CB_H75_R121_RAW.wav".into(),
            &wav_bytes,
        )
        .expect("should analyze delayed IR");

        assert_eq!(res.time_domain.polarity, "inverted");
        assert!(!res.time_domain.is_mpt_likely);
        assert!((res.time_domain.pre_delay_ms - 2.0).abs() < 0.05);
        assert!(res.badges.iter().any(|b| b == "Raw Phase"));
        assert_eq!(res.metadata.cab.as_deref(), Some("2x12"));
        assert_eq!(res.metadata.speaker.as_deref(), Some("Creamback H75"));
        assert_eq!(res.metadata.mic.as_deref(), Some("R121"));
    }

    #[test]
    fn resonant_bandpass_ir_detects_spectral_centroid_and_mid_push() {
        let sr = 48_000.0;
        let len = 4096;
        // Damped 1 kHz resonance -> strong mid-push
        let mut samples = vec![0.0; len];
        for (i, s) in samples.iter_mut().enumerate() {
            let t = i as f64 / sr;
            *s = (-t * 180.0).exp() * (2.0 * PI * 1000.0 * t).sin() * 0.8;
        }
        let wav_bytes = encode_wav_24bit_mono(&samples, 48_000);
        let res = analyze_wav_bytes(
            "test-3".into(),
            "112_Greenback_MD421.wav".into(),
            "Packs/112_Greenback_MD421.wav".into(),
            &wav_bytes,
        )
        .expect("should analyze resonant IR");

        assert!(
            res.spectral_centroid_hz > 800.0 && res.spectral_centroid_hz < 1300.0,
            "centroid={}",
            res.spectral_centroid_hz
        );
        assert!(
            res.mid_contour_index > 0.3,
            "expected mid-push, got {}",
            res.mid_contour_index
        );
        assert!(res.badges.iter().any(|b| b == "Mid-Push"));
    }

    #[test]
    fn directory_scanner_reads_nested_wav_files() {
        let tmp = std::env::temp_dir().join("cabscope_dsp_scan_test");
        let sub = tmp.join("PackA");
        let _ = std::fs::remove_dir_all(&tmp);
        std::fs::create_dir_all(&sub).unwrap();

        let mut delta = vec![0.0; 1024];
        delta[0] = 0.8;
        std::fs::write(sub.join("412_V30_SM57.wav"), encode_wav_24bit_mono(&delta, 48_000)).unwrap();
        std::fs::write(tmp.join("ignore.txt"), b"not a wav").unwrap();

        let report = scan_directory(&tmp);
        let _ = std::fs::remove_dir_all(&tmp);

        assert_eq!(report.items.len(), 1);
        assert_eq!(report.skipped, 0);
        assert_eq!(report.items[0].metadata.pack, "PackA");
    }

    #[test]
    fn similarity_detects_near_duplicates_and_ranks_matches() {
        let mut a_samples = vec![0.0; 2048];
        a_samples[0] = 0.85;
        let mut b_samples = vec![0.0; 2048];
        b_samples[0] = 0.50; // Same spectrum, different gain -> should match ~100%

        let mut c_samples = vec![0.0; 2048];
        for (i, s) in c_samples.iter_mut().enumerate() {
            let t = i as f64 / 48_000.0;
            *s = (-t * 200.0).exp() * (2.0 * PI * 350.0 * t).sin() * 0.8;
        }

        let ir_a = analyze_wav_bytes("a".into(), "A.wav".into(), "A.wav".into(), &encode_wav_24bit_mono(&a_samples, 48_000)).unwrap();
        let ir_b = analyze_wav_bytes("b".into(), "B.wav".into(), "B.wav".into(), &encode_wav_24bit_mono(&b_samples, 48_000)).unwrap();
        let ir_c = analyze_wav_bytes("c".into(), "C.wav".into(), "C.wav".into(), &encode_wav_24bit_mono(&c_samples, 48_000)).unwrap();
        let lib = vec![ir_a.clone(), ir_b, ir_c];

        let matches = find_similar_irs(&ir_a, &lib, 2);
        assert_eq!(matches[0].id, "b");
        assert!(matches[0].rms_diff_db < 0.2, "diff={}", matches[0].rms_diff_db);
        assert!(matches[0].similarity_pct > 95.0);

        let clusters = find_near_duplicate_clusters(&lib, 1.0);
        assert_eq!(clusters.len(), 1);
        assert_eq!(clusters[0].member_ids, vec!["a".to_string(), "b".to_string()]);
    }

    #[test]
    fn zip_writer_produces_valid_pkzip_headers() {
        let payload = b"hello-ir-wav";
        let archive = build_zip_archive(&[ZipEntry {
            name: "Shortlist/412_V30.wav".into(),
            data: payload,
        }]);
        assert_eq!(&archive[0..4], b"PK\x03\x04");
        assert!(archive.windows(4).any(|w| w == b"PK\x01\x02"));
        assert!(archive.windows(4).any(|w| w == b"PK\x05\x06"));
    }
}
