# CabScope — Impulse Response Library Analyzer (Stage 1 + Stage 2)

A cross-platform **Tauri v2** (React + TypeScript + Rust) desktop and Android app built for visually exploring, comparing, and organizing large guitar cabinet Impulse Response (`.wav`) libraries for **NAM** rigs and the **Sonulab StompStation PRO**.

## Features Implemented

### Stage 1 — Core Analyzer & Visual Workbench
- **Zero-Dependency Native Rust DSP Engine** (`src-tauri/crates/cabscope-dsp`):
  - Multi-threaded recursive `.wav` folder scanning (16/24/32-bit PCM, 32/64-bit IEEE Float, `WAVE_FORMAT_EXTENSIBLE`, mono & stereo, any sample rate).
  - Radix-2 FFT + O(1) prefix-sum fractional-octave smoothing (`Raw`, `1/12`, `1/6`, `1/3` oct).
  - Time-domain diagnostics: Peak/RMS dBFS, DC offset, Pre-Delay (ms & samples), Polarity (`+` / `−`), MPT vs. Raw Phase estimation, initial `0–5 ms` transient waveform, and `0–80 ms` Energy Time Curve (ETC) with 1024/2048-sample truncation markers.
  - Auto-extracted filename metadata (Pack, Cab, Speaker, Mic) + acoustic badges (`Dark`, `Balanced`, `Bright`, `Fizzy`, `Mid-Push`, `Scooped`, `Tight Low`, `Boomy`, `MPT`, `Raw Phase`, `Roomy`).
- **Interactive Comparison & StompStation PRO Filter Preview**:
  - Overlay up to 6 IRs simultaneously with Guitar Band Guides, **Level-Match**, **Delta Ref** mode, and live crosshair dB readout.
  - Interactive 12 dB/oct **Lo Cut (`20–1000 Hz`)** and **Hi Cut (`2–20 kHz`)** filter curves matching the StompStation PRO IR block.

### Stage 2 — Macro Discovery, Similarity & Shortlist Export
- **Interactive 2D Tone Map**: Scatter-plot your entire library across customizable axes (**Brightness**, **Mid Contour**, **Low-End Tightness**, **Spectral Centroid**, **Decay Tail**), color-coded by Speaker, Mic, Pack, Phase, or Shortlist—with hover EQ sparkline cards and Shift+Click / double-click pinning.
- **Closest Tonal Matches ("Find Similar")**: Automatic 80 Hz – 8 kHz spectral RMS matching in the Inspector with one-click Delta comparison against any match.
- **Near-Duplicate Detector**: Scans across all packs to cluster spectrally redundant IRs within an adjustable RMS dB threshold (`0.4–3.5 dB`) with one-click cluster overlay.
- **Shortlist `.zip` Export & IndexedDB Caching**: Bundle shortlisted `.wav` files into a clean `CabScope_Shortlist.zip` (native Rust PKZIP on Desktop, in-memory PKZIP on Android/Web) ready for VoidX-Control, plus instant session reload via IndexedDB and offline JSON snapshot sync between Desktop & Android.

## Prerequisites

- **Node.js 20+** and **npm**
- **Rust** (`rustup`)
- **Windows**: WebView2 + Visual Studio C++ Build Tools (Tauri standard prerequisites)
- **macOS**: Xcode Command Line Tools
- **Android**: Android Studio (SDK + NDK) and Rust Android targets:
  ```bash
  rustup target add aarch64-linux-android armv7-linux-androideabi x86_64-linux-android
  ```

## Running & Building

```bash
# 1. Install frontend dependencies
npm install

# 2. Run unit tests (Rust DSP + TypeScript DSP)
npm run test:rust
npm run test:ts

# 3. Desktop development (Windows / macOS)
npm run tauri:dev

# 4. Build Desktop installers (.msi/.exe on Windows, .dmg/.app on macOS)
npm run tauri:build

# 5. Initialize & build Android APK (one-time init, then dev or build)
npm run tauri:android:init
npm run tauri:android:dev
npm run tauri:android:build
```

## Roadmap

- **Stage 3**: Built-in Web Audio loudness-matched auditioner for amp-only NAM `.wav` loops.
