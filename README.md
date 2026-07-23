# yt-dlp-ui

A minimal cross-platform desktop interface for `yt-dlp`, built with Tauri, Rust, and TypeScript.

## Install

Install the latest release on macOS (Apple Silicon or Intel) or Linux (x64 or Arm64):

```sh
curl -LsSf https://github.com/Zaf4/yt-dlp-ui/releases/latest/download/install.sh | sh
```

The installer uses `~/Applications` on macOS and `~/.local/bin` on Linux, so it does not require `sudo`. Installed builds check GitHub Releases for signed updates automatically; updates can also be checked manually in Settings.

## Prerequisites

- Node.js 20+
- Rust stable
- `yt-dlp` installed and discoverable, or selected in Settings
- `ffmpeg` recommended for merging high-quality video/audio and post-processing

## Development

```sh
npm install
npm run tauri dev
```

## Verification

```sh
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
cargo check --manifest-path src-tauri/Cargo.toml
```

See [PLAN.md](PLAN.md) for the product plan and `yt-dlp` option coverage.
