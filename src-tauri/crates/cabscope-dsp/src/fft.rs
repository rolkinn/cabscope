use std::f64::consts::PI;

#[derive(Debug, Clone, Copy)]
pub struct Complex {
    pub re: f64,
    pub im: f64,
}

impl Complex {
    #[inline]
    pub fn new(re: f64, im: f64) -> Self {
        Self { re, im }
    }

    #[inline]
    pub fn mag_sq(self) -> f64 {
        self.re * self.re + self.im * self.im
    }
}

/// In-place iterative radix-2 Cooley-Tukey FFT. `buf.len()` must be a power of two.
pub fn fft_in_place(buf: &mut [Complex]) {
    let n = buf.len();
    debug_assert!(n.is_power_of_two(), "FFT length must be power of two");
    if n <= 1 {
        return;
    }

    // Bit-reversal permutation
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            buf.swap(i, j);
        }
    }

    // Butterfly stages
    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let angle = -2.0 * PI / len as f64;
        let w_step = Complex::new(angle.cos(), angle.sin());

        for start in (0..n).step_by(len) {
            let mut w = Complex::new(1.0, 0.0);
            for k in 0..half {
                let u = buf[start + k];
                let v_raw = buf[start + k + half];
                let v = Complex::new(
                    v_raw.re * w.re - v_raw.im * w.im,
                    v_raw.re * w.im + v_raw.im * w.re,
                );
                buf[start + k] = Complex::new(u.re + v.re, u.im + v.im);
                buf[start + k + half] = Complex::new(u.re - v.re, u.im - v.im);

                w = Complex::new(
                    w.re * w_step.re - w.im * w_step.im,
                    w.re * w_step.im + w.im * w_step.re,
                );
            }
        }
        len <<= 1;
    }
}

/// Generates `count` logarithmically spaced frequencies from `min_hz` to `max_hz`.
pub fn log_frequency_grid(min_hz: f64, max_hz: f64, count: usize) -> Vec<f64> {
    if count <= 1 {
        return vec![min_hz];
    }
    let ratio = max_hz / min_hz;
    (0..count)
        .map(|i| {
            let t = i as f64 / (count - 1) as f64;
            min_hz * ratio.powf(t)
        })
        .collect()
}

/// Computes single-sided linear power spectrum (|X[k]|^2) from a real impulse response.
pub fn power_spectrum(samples: &[f64], fft_size: usize) -> Vec<f64> {
    let mut buf = vec![Complex::new(0.0, 0.0); fft_size];
    let copy_len = samples.len().min(fft_size);
    for i in 0..copy_len {
        buf[i].re = samples[i];
    }
    fft_in_place(&mut buf);
    buf.iter().take(fft_size / 2 + 1).map(|c| c.mag_sq()).collect()
}

/// Samples a power spectrum onto a logarithmic frequency grid using fractional-octave
/// energy averaging (`oct_fraction = 0.0` means direct interpolated raw response;
/// e.g. `1.0 / 6.0` means 1/6-octave smoothing).
pub fn smooth_curve_db(
    power: &[f64],
    sample_rate: u32,
    fft_size: usize,
    freqs: &[f64],
    oct_fraction: f64,
) -> Vec<f64> {
    let bin_hz = sample_rate as f64 / fft_size as f64;
    let max_bin = power.len().saturating_sub(1);
    let nyquist = sample_rate as f64 * 0.5;
    let floor_power = 1e-12;

    // Prefix sum of power spectrum for O(1) window averages
    let mut prefix = Vec::with_capacity(power.len() + 1);
    prefix.push(0.0);
    let mut acc = 0.0;
    for &p in power {
        acc += p;
        prefix.push(acc);
    }

    freqs
        .iter()
        .map(|&f| {
            let fc = f.clamp(bin_hz, nyquist);
            let p_val = if oct_fraction <= 0.0 {
                let exact_bin = fc / bin_hz;
                let b0 = (exact_bin.floor() as usize).min(max_bin);
                let b1 = (b0 + 1).min(max_bin);
                let frac = exact_bin - b0 as f64;
                power[b0] * (1.0 - frac) + power[b1] * frac
            } else {
                let half_factor = 2.0_f64.powf(oct_fraction * 0.5);
                let f_lo = (fc / half_factor).max(bin_hz);
                let f_hi = (fc * half_factor).min(nyquist);
                let b_lo = (f_lo / bin_hz).floor() as usize;
                let b_hi = ((f_hi / bin_hz).ceil() as usize).min(max_bin);
                if b_hi <= b_lo {
                    let b = b_lo.min(max_bin);
                    power[b]
                } else {
                    let count = (b_hi - b_lo + 1) as f64;
                    (prefix[b_hi + 1] - prefix[b_lo]) / count
                }
            };
            10.0 * p_val.max(floor_power).log10()
        })
        .collect()
}
