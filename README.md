# CabScope — Impulse Response Library Analyzer & Visualizer

A Windows, macOS, and Android app for visually exploring, comparing, and organizing large Impulse Response libraries.

## Key Features

- Folder scanning
- Fractional-octave smoothing
- Time-domain analyzer
- Auto-tagging filename metadata & acoustic characteristics
- Interactive Comparison & Low/Hi cut Preview. Overlay up to 6 IRs for comparisons.
- Interactive 2D Tone Map
- Find similar and duplicates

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
