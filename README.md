# yt-dlp-ui

A minimal cross-platform desktop interface for `yt-dlp`, built with Tauri, Rust, and TypeScript.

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
