# Vain Audio

Professional Audio Control & Processing for Windows. Lightweight alternative to SteelSeries Sonar & Voicemeeter.

![Vain](https://img.shields.io/badge/version-0.1.0-purple)

## Features

- Real-time microphone processing (Noise Gate, Compressor, EQ, Limiter, De-Esser)
- Voice effects (Pitch Shifter, Reverb, Echo)
- Per-app volume control (WASAPI)
- 6-channel audio mixer
- Pre-gain slider & monitor toggle
- Settings auto-save/load
- Keyboard shortcuts (Ctrl+M mute, Ctrl+S save)
- System tray with quick controls
- Mini mode (Ctrl+Shift+M)
- ~2MB installer, minimal CPU/RAM usage

## Installation

### Download Release (Recommended)

Go to [Releases](https://github.com/sensufly/Vain/releases) and download the latest `.msi` or `.exe` installer.

### Build from Source

#### Requirements

- [Rust](https://rustup.rs/) (latest stable)
- [Node.js](https://nodejs.org/) (v18+)
- Windows 10/11

#### Steps

```bash
# Clone the repo
git clone https://github.com/sensufly/Vain.git
cd Vain

# Install frontend dependencies
npm install

# Build the app (release mode)
cd src-tauri
cargo build --release
```

The compiled `.exe` will be at `src-tauri/target/release/vain.exe`.

To build installers (MSI + NSIS):

```bash
# From project root
npm run tauri build
```

Installers will be in `src-tauri/target/release/bundle/`.

## Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| Ctrl + M | Toggle Mic Mute |
| Ctrl + S | Save Settings |
| Ctrl + Shift + M | Toggle Mini Mode |

## Tech Stack

- **Backend:** Rust + Tauri v2
- **Audio:** cpal + custom DSP
- **Windows API:** WASAPI (per-app volume)
- **Frontend:** Vanilla JS + CSS

## License

All rights reserved.
