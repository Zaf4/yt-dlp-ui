# yt-dlp-ui

A minimal cross-platform desktop interface for `yt-dlp`, built with Tauri, Rust, and TypeScript.

## Install

Install the latest release on macOS (Apple Silicon or Intel) or Linux (x64 or Arm64):

```sh
curl -LsSf https://github.com/Zaf4/yt-dlp-ui/releases/latest/download/install.sh | sh
```

The installer uses `~/Applications` on macOS and `~/.local/bin` on Linux, so it does not require `sudo`. Installed builds check GitHub Releases for signed updates automatically; updates can also be checked manually in Settings.

## First run — no manual setup

On first launch the app downloads `yt-dlp` (and `ffmpeg`/`ffprobe` when no system copy is found) into its app-data folder, then keeps `yt-dlp` current — you can also update it any time from Settings. Sources are the official `yt-dlp/yt-dlp` and `yt-dlp/FFmpeg-Builds` releases; on macOS ffmpeg comes from [evermeet.cx](https://evermeet.cx/ffmpeg/) (an x86_64 build that runs via Rosetta 2 on Apple Silicon). If you already have `yt-dlp`/`ffmpeg` on your `PATH`, or point Settings at a specific executable, that copy is used instead. With no network on first run the app stays usable and asks you to install or locate the tools.

## Prerequisites

Only for building from source — installed releases need nothing preinstalled:

- Node.js 20+
- Rust stable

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
