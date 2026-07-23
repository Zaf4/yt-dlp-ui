# yt-dlp-ui — yt-dlp desktop wrapper plan

## Product direction

yt-dlp-ui is a cross-platform desktop UI for an existing `yt-dlp` installation. It should make the common path—paste, inspect, choose quality, download—obvious, while keeping powerful playlist and post-processing controls close at hand.

`yt-dlp` does not expose traditional subcommands. Its command surface is one executable with grouped options. yt-dlp-ui maps those option groups into safe UI controls and keeps an optional advanced-arguments field for experienced users.

## Technology stack

- **Desktop shell:** Tauri 2
- **Backend:** Rust 2021, Tauri commands, Tokio child-process streaming
- **Frontend:** TypeScript, semantic HTML, hand-authored modern CSS (no heavy component framework)
- **Build tooling:** Vite, npm, Cargo
- **Download engine:** the user's installed `yt-dlp` executable
- **Post-processing:** the user's installed `ffmpeg`, detected by `yt-dlp`
- **Cross-platform targets:** macOS 11+, Windows 10/11, and mainstream Linux distributions with WebKitGTK
- **Testing:** TypeScript type-check/build, Cargo checks/tests, command-construction unit tests

This stack keeps the shipped UI lean, avoids bundling another browser engine, and uses Rust to spawn `yt-dlp` without a shell so URLs and options are passed safely as individual arguments.

## Visual system

- **Style:** minimal editorial utility—quiet surfaces, generous spacing, one strong primary action, compact operational detail
- **Palette:** midnight ink `#111318`, cloud `#F5F4F0`, paper `#FCFBF8`, cobalt-violet `#6C5CE7`, soft violet `#8B7CF6`, mint success `#2F9E73`, amber warning `#D98E32`, coral error `#D85C5C`
- **Typography:** Manrope for display text and Inter for UI/body, with platform-native fallbacks for fully offline rendering
- **Motion:** short 160–240 ms transitions, subtle progress shimmer, respects `prefers-reduced-motion`
- **Accessibility:** visible focus rings, keyboard-friendly controls, WCAG-aware contrast, meaningful status text in addition to color

## Primary workflow

1. Detect `yt-dlp` and `ffmpeg` readiness.
2. Paste one or more video or playlist URLs.
3. Inspect the first URL with `--dump-single-json --flat-playlist --skip-download`.
4. Show title, source, thumbnail, duration, and playlist item count when available.
5. Choose a format preset, destination, and optional playlist range.
6. Start a queued download and stream structured progress from `--progress-template`.
7. Show completed files, errors, and a concise activity log; allow cancellation and opening the output folder.

## yt-dlp capability map

### Included in the first usable build

- Video and playlist URLs, including multiple URLs per batch
- Metadata inspection: `-J` / `--dump-single-json`, `--flat-playlist`, `--skip-download`
- Format presets: `-f`, `-S`, `--merge-output-format`
- Audio extraction: `-x`, `--audio-format`, `--audio-quality`
- Destination and naming: `-P`, `-o`, playlist-aware templates
- Playlist scope: `--no-playlist`, `--yes-playlist`, `--playlist-items`
- Subtitles: `--write-subs`, `--write-auto-subs`, `--sub-langs`, `--embed-subs`
- Metadata/cover art: `--embed-metadata`, `--embed-thumbnail`
- SponsorBlock: `--sponsorblock-remove`
- Authentication: `--cookies-from-browser`
- Download behavior: `--continue`, `--no-overwrites`, `--ignore-errors`, `--newline`
- Performance: `-N` / `--concurrent-fragments`, `--retries`, `--fragment-retries`
- Archive file: `--download-archive` for incremental playlist/channel downloads
- Advanced arguments, parsed into an argument vector without invoking a shell
- Live progress, current item/playlist count, speed, ETA, log, cancellation, and completed output paths
- Manual `yt-dlp` executable selection when automatic detection fails

### Follow-up utilities

- Full format browser from `-F` / `--list-formats`
- Subtitle/language browser from `--list-subs`
- Thumbnail browser from `--list-thumbnails`
- Date, duration, filesize, view-count, and match filters
- Playlist start/end/reverse/random controls beyond the compact item-spec field
- Rate limit, proxy, socket timeout, geo-verification proxy, and impersonation settings
- Video remux/recode, thumbnail/subtitle conversion, chapter split, and time-range clipping
- Per-site profiles and saved presets
- Download archive manager and history database
- Scheduled/channel sync and update checks (`-U`, `--update-to`)
- Drag-and-drop URL ingestion and clipboard monitoring (opt-in)

## Executable discovery

At startup, yt-dlp-ui checks:

1. A user-selected executable path saved in app settings.
2. `yt-dlp` on the GUI process `PATH`.
3. Common Homebrew, local-user, Python, Scoop, Chocolatey, and Windows executable locations.
4. `python -m yt_dlp` as a future fallback.

If discovery fails, the UI remains usable in preview mode and clearly asks the user to locate the executable. The path is never interpolated into a shell command.

## Delivery phases

1. **Foundation:** scaffold Tauri, design system, app shell, readiness detection.
2. **Core download:** inspect URLs, build safe arguments, spawn/stream/cancel, video and playlist presets.
3. **Utility polish:** destination picker, optional metadata/subtitles/SponsorBlock/cookies, advanced settings, logs.
4. **Verification:** frontend production build, Rust tests/checks, native build and hands-on smoke test.
5. **Packaging:** signed/notarized macOS DMG, Windows MSI/NSIS, Linux AppImage/deb/rpm in a release workflow.

## Guardrails

- yt-dlp-ui does not bypass DRM or access controls.
- Users are responsible for download rights and platform terms.
- No arbitrary shell execution; all process arguments are passed directly.
- Secrets/cookies are handled by `yt-dlp` and never written to yt-dlp-ui logs.
- Raw arguments reject process-control options that would undermine progress parsing or execute external commands.
