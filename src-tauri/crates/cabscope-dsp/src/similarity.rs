use crate::analyzer::IrAnalysis;

#[derive(Debug, Clone)]
pub struct SimilarityMatch {
    pub id: String,
    pub rms_diff_db: f64,
    /// 0.0 to 100.0 intuitive similarity score
    pub similarity_pct: f64,
}

#[derive(Debug, Clone)]
pub struct DuplicateCluster {
    pub representative_id: String,
    pub member_ids: Vec<String>,
    pub max_rms_diff_db: f64,
}

fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// Computes the RMS spectral difference (in dB) between two level-matched IRs
/// across the core guitar cabinet range (80 Hz – 8 kHz) using their 1/6-oct curves.
pub fn spectral_rms_diff_db(a: &IrAnalysis, b: &IrAnalysis) -> f64 {
    let freqs = &a.curves.freqs;
    let ca = &a.curves.oct6_db;
    let cb = &b.curves.oct6_db;
    let n = freqs.len().min(ca.len()).min(cb.len());

    let mut sum_sq = 0.0;
    let mut count = 0usize;
    for i in 0..n {
        let f = freqs[i];
        if (80.0..=8000.0).contains(&f) {
            let va = ca[i] - a.curves.norm_ref_db;
            let vb = cb[i] - b.curves.norm_ref_db;
            let diff = va - vb;
            sum_sq += diff * diff;
            count += 1;
        }
    }
    if count == 0 {
        return 99.0;
    }
    (sum_sq / count as f64).sqrt()
}

/// Converts RMS dB difference into a 0–100% similarity score (0 dB => 100%, 10 dB => ~14%).
pub fn rms_diff_to_similarity_pct(rms_db: f64) -> f64 {
    let pct = 100.0 * (-rms_db / 5.0).exp();
    round2(pct.clamp(0.0, 100.0))
}

/// Returns the top `limit` most spectrally similar IRs to `target` from `library`.
pub fn find_similar_irs(
    target: &IrAnalysis,
    library: &[IrAnalysis],
    limit: usize,
) -> Vec<SimilarityMatch> {
    let mut matches: Vec<SimilarityMatch> = library
        .iter()
        .filter(|other| other.id != target.id)
        .map(|other| {
            let rms = spectral_rms_diff_db(target, other);
            SimilarityMatch {
                id: other.id.clone(),
                rms_diff_db: round2(rms),
                similarity_pct: rms_diff_to_similarity_pct(rms),
            }
        })
        .collect();

    matches.sort_by(|a, b| {
        a.rms_diff_db
            .partial_cmp(&b.rms_diff_db)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    matches.truncate(limit);
    matches
}

/// Groups near-duplicate IRs whose pairwise spectral RMS difference is <= `threshold_db`.
pub fn find_near_duplicate_clusters(
    library: &[IrAnalysis],
    threshold_db: f64,
) -> Vec<DuplicateCluster> {
    let n = library.len();
    let mut visited = vec![false; n];
    let mut clusters = Vec::new();

    for i in 0..n {
        if visited[i] {
            continue;
        }
        let mut group = vec![i];
        let mut max_diff = 0.0_f64;

        for j in (i + 1)..n {
            if visited[j] {
                continue;
            }
            let diff = spectral_rms_diff_db(&library[i], &library[j]);
            if diff <= threshold_db {
                visited[j] = true;
                group.push(j);
                max_diff = max_diff.max(diff);
            }
        }

        if group.len() > 1 {
            visited[i] = true;
            clusters.push(DuplicateCluster {
                representative_id: library[i].id.clone(),
                member_ids: group.into_iter().map(|idx| library[idx].id.clone()).collect(),
                max_rms_diff_db: round2(max_diff),
            });
        }
    }

    clusters.sort_by(|a, b| b.member_ids.len().cmp(&a.member_ids.len()));
    clusters
}
