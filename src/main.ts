import "./style.css";
import { getVersion } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open } from "@tauri-apps/plugin-dialog";
import { openPath, revealItemInDir } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";

type ToolStatus = {
  found: boolean;
  path?: string;
  version?: string;
};

type DependencyStatus = {
  ytDlp: ToolStatus;
  ffmpeg: ToolStatus;
  defaultDownloadDir: string;
};

type ToolInstall = { installed: boolean; version: string | null };
type BinariesStatus = { managedDir: string; ytDlp: ToolInstall; ffmpeg: ToolInstall };
type BinaryInstallEvent = {
  tool: string;
  kind: "downloading" | "extracting" | "done" | "failed";
  percent: number | null;
  message: string | null;
};

type MediaFormat = {
  format_id?: string;
  format?: string;
  filesize?: number;
  filesize_approx?: number;
  height?: number;
  width?: number;
  resolution?: string;
  format_note?: string;
  ext?: string;
  vcodec?: string;
  acodec?: string;
  tbr?: number;
  abr?: number;
  fps?: number;
  language?: string;
  language_preference?: number;
  audio_channels?: number;
  dynamic_range?: string;
};

type MediaInfo = {
  _type?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  extractor_key?: string;
  thumbnail?: string;
  thumbnails?: Array<{ url?: string; width?: number; height?: number }>;
  duration?: number;
  entries?: MediaInfo[];
  playlist_count?: number;
  webpage_url_domain?: string;
  formats?: MediaFormat[];
  requested_downloads?: MediaFormat[];
  requested_formats?: MediaFormat[];
  filesize?: number;
  filesize_approx?: number;
  height?: number;
  resolution?: string;
  ext?: string;
  view_count?: number;
  upload_date?: string;
  is_live?: boolean;
  subtitles?: Record<string, unknown[]>;
  automatic_captions?: Record<string, unknown[]>;
};

type DownloadEvent = {
  jobId: string;
  kind: "started" | "progress" | "phase" | "file" | "log" | "error-line" | "completed" | "partial" | "skipped" | "failed" | "cancelled";
  message: string;
  phase?: "video" | "audio" | "merge";
  percent?: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speed?: string;
  speedBytesPerSecond?: number;
  eta?: string;
  itemIndex?: string;
  itemCount?: string;
  title?: string;
  path?: string;
};

type InspectionProgressEvent = {
  inspectionId: string;
  current: number;
  total: number;
};

type InspectionKind = "inspect" | "estimate";

type ThemePreference = "system" | "light" | "dark";

type Settings = {
  theme: ThemePreference;
  ytDlpPath: string;
  outputDir: string;
  cookiesBrowser: string;
  cookiesProfile: string;
  cookiesFile: string;
  proxy: string;
  limitRate: string;
  socketTimeout: number;
  impersonate: string;
};

type DownloadStatus = "idle" | "running" | "paused" | "complete" | "partial" | "skipped" | "failed";
type DownloadPhase = "video" | "audio" | "merge";

type LogTone = "default" | "error" | "success";
type LogEntry = { message: string; tone: LogTone; time: string };

type HistoryEntry = {
  title: string;
  path: string;
  kind: "video" | "audio";
  status: DownloadStatus;
  date: number;
};

type DownloadView = {
  status: DownloadStatus;
  title: string;
  detail: string;
  phase?: DownloadPhase;
  progress: number;
  speed: string;
  eta: string;
  bytes: string;
};

type ControlValue = { value?: string; checked?: boolean; open?: boolean };

type DownloadTab = {
  id: string;
  url: string;
  mediaInfo: MediaInfo | null;
  selectedFormat: string;
  selectedVideoContainer: string;
  jobId: string | null;
  completedPath: string | null;
  inspecting: boolean;
  inspectionKind: InspectionKind;
  inspectionId: string | null;
  inspectionCurrent: number;
  inspectionTotal: number;
  sizeEstimated: boolean;
  controls: Record<string, ControlValue>;
  download: DownloadView;
  log: LogEntry[];
  lastRequest: Record<string, unknown> | null;
  paused: boolean;
};

const icons = {
  mark: `<svg viewBox="0 0 40 40" aria-hidden="true"><path d="M12 9.5h16a4 4 0 0 1 4 4v13a4 4 0 0 1-4 4H12a4 4 0 0 1-4-4v-13a4 4 0 0 1 4-4Z"/><path d="M15 9.5V7.8m10 1.7V7.8M16 18l4 4 4-4m-4 3.6V14"/></svg>`,
  link: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9.5 14.5l5-5M7.1 16.9l-1.3 1.3a3.4 3.4 0 0 1-4.8-4.8l3.2-3.2A3.4 3.4 0 0 1 9 10m6-6 1.3-1.3a3.4 3.4 0 1 1 4.8 4.8l-3.2 3.2A3.4 3.4 0 0 1 13 11"/></svg>`,
  search: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>`,
  spinner: `<svg class="spinner-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 8 8"/></svg>`,
  calculator: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8v3H8zM8 14h1m3 0h1m3 0h0M8 17h1m3 0h1m3 0h0"/></svg>`,
  folder: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5h7l2 2h9v8.8a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 18.3V7.5Z"/><path d="M3 7.5V6.2A2.2 2.2 0 0 1 5.2 4h4.1l2 2H19a2 2 0 0 1 2 2v1.5"/></svg>`,
  download: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 20h16"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z"/></svg>`,
  close: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>`,
  alert: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4 4 4-4"/></svg>`,
  sparkle: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8c.5 4.3 2.9 6.7 7.2 7.2-4.3.5-6.7 2.9-7.2 7.2-.5-4.3-2.9-6.7-7.2-7.2 4.3-.5 6.7-2.9 7.2-7.2Z"/><path d="M19 16.5c.2 1.6 1.1 2.5 2.7 2.7-1.6.2-2.5 1.1-2.7 2.7-.2-1.6-1.1-2.5-2.7-2.7 1.6-.2 2.5-1.1 2.7-2.7Z"/></svg>`,
  stop: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`,
  video: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="m10 9 5 3-5 3V9Z"/></svg>`,
  audio: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10v4h3l4 3V7L8 10H5Z"/><path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11"/></svg>`,
  merge: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h4a3 3 0 0 1 3 3v8a3 3 0 0 0 3 3h4M5 19h4a3 3 0 0 0 3-3V8a3 3 0 0 1 3-3h4"/><path d="m17 3 2 2-2 2m0 10 2 2-2 2"/></svg>`,
  history: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 12a8.5 8.5 0 1 0 2.6-6.1M3.5 4.8v3.4h3.4"/><path d="M12 7.5V12l3 2"/></svg>`,
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="5" width="3.5" height="14" rx="1.2"/><rect x="13.5" y="5" width="3.5" height="14" rx="1.2"/></svg>`,
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5-11-6.5Z"/></svg>`,
  reveal: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7.5h7l2 2h9v8.8a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 18.3V7.5Z"/><path d="M12 19v-6m-2.5 2.5L12 12l2.5 2.5"/></svg>`,
  file: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1Z"/><path d="M13 3v5h5"/></svg>`,
};

const app = document.querySelector<HTMLDivElement>("#app")!;

app.innerHTML = `
  <div class="app-shell">
    <header class="topbar" data-tauri-drag-region>
      <a class="brand" href="#" aria-label="yt-dlp-ui home">
        <span class="brand-mark">${icons.mark}</span>
        <span>yt-dlp-ui</span>
      </a>
      <div class="topbar-actions">
        <button class="status-pill" id="tool-status" type="button" aria-label="Tool status">
          <span class="status-dot checking"></span>
          <span>Checking tools</span>
        </button>
        <button class="icon-button" id="history-button" type="button" aria-label="Download history" title="Download history">${icons.history}</button>
        <button class="icon-button" id="settings-button" type="button" aria-label="Open settings">${icons.settings}</button>
      </div>
    </header>

    <main>
      <div class="cookie-alert hidden" id="cookie-alert" role="alert">
        <span class="cookie-alert-icon">${icons.alert}</span>
        <div class="cookie-alert-copy">
          <strong id="cookie-alert-title">You’re being rate-limited</strong>
          <span id="cookie-alert-text">Turn on browser cookies in Settings — signing in usually lifts the limit and keeps downloads working.</span>
        </div>
        <button class="cookie-alert-action" id="cookie-alert-action" type="button">Turn on cookies</button>
        <button class="cookie-alert-dismiss" id="cookie-alert-dismiss" type="button" aria-label="Dismiss">${icons.close}</button>
      </div>
      <div class="tabs-bar" aria-label="Downloads">
        <div class="download-tabs" id="download-tabs" role="tablist"></div>
        <button class="add-tab-button" id="add-download-tab" type="button" aria-label="New download tab" title="New download">+</button>
      </div>
      <div class="workspace">
        <section class="composer card">
          <div class="section-heading link-heading">
            <div>
              <span class="step-number">01</span>
              <h2>Add a link</h2>
            </div>
          </div>

          <div class="url-field">
            <span class="field-icon">${icons.link}</span>
            <textarea id="urls" rows="1" inputmode="url" placeholder="Paste one or more video or playlist URLs…" spellcheck="false" aria-label="Video or playlist URLs"></textarea>
            <button class="inspect-button" id="inspect-button" type="button">
              ${icons.search}<span>Inspect</span>
            </button>
          </div>
          <div class="url-hint hidden" id="url-hint" aria-live="polite"></div>

          <div class="media-preview is-empty" id="media-preview">
            <div class="preview-art">
              <div class="preview-glow"></div>
              <span>${icons.sparkle}</span>
            </div>
            <div class="preview-copy">
              <span class="preview-kicker">Ready when you are</span>
              <strong>Paste a link to see what’s inside.</strong>
              <p>Videos, playlists, channels, audio, and more.</p>
            </div>
          </div>
          <div class="playlist-estimation hidden" id="playlist-estimation" aria-live="polite"></div>

          <div class="divider"></div>

          <div class="section-heading compact">
            <div>
              <span class="step-number">02</span>
              <h2>Format</h2>
            </div>
          </div>

          <div class="format-selectors">
            <label class="media-type-field"><span>Download</span><span class="select-wrap"><select id="media-type"><option value="video">Video</option><option value="audio">Audio only</option></select>${icons.chevron}</span></label>
            <label class="video-quality-field"><span>Video quality</span><span class="select-wrap"><select id="video-format"><option value="">Best available</option></select>${icons.chevron}</span></label>
            <label class="audio-track-field"><span>Audio track</span><span class="select-wrap"><select id="audio-track"><option value="">Best / original audio</option></select>${icons.chevron}</span></label>
            <label class="container-field"><span>Format</span><span class="select-wrap"><select id="container"><option value="mp4">MP4</option><option value="mkv">MKV</option><option value="webm">WebM</option></select>${icons.chevron}</span></label>
          </div>
          <div class="format-access-note">
            <span class="format-access-icon">${icons.settings}</span>
            <span id="format-access-copy">Missing qualities or dubbed audio? Browser cookies can reveal more YouTube formats.</span>
            <button id="format-cookie-settings" type="button">Cookie settings</button>
          </div>

          <div class="option-row hidden" id="playlist-controls">
            <label class="select-field grow playlist-option" id="playlist-option">
              <span>Playlist</span>
              <span class="select-wrap"><select id="playlist-mode"><option value="all">Download entire playlist</option><option value="single">Only this video</option><option value="range">Selected items</option></select>${icons.chevron}</span>
            </label>
            <label class="select-field range-field hidden" id="range-field">
              <span>Items</span>
              <input id="playlist-items" type="text" placeholder="1:10,15" />
            </label>
            <button class="estimate-size-button" id="estimate-size-button" type="button">
              ${icons.calculator}<span>Estimate Size</span>
            </button>
          </div>

          <details class="extras" id="extras">
            <summary><span>Download options</span><span class="extras-summary">Subtitles, metadata, artwork & more</span>${icons.chevron}</summary>
            <div class="extras-body">
              <div class="toggle-grid">
                <label class="toggle-row"><span><strong>Subtitles</strong><small>Embed creator-provided captions</small></span><input id="subtitles" type="checkbox" /><i></i></label>
                <label class="toggle-row"><span><strong>Automatic captions</strong><small>Use generated captions if needed</small></span><input id="auto-subtitles" type="checkbox" /><i></i></label>
                <label class="toggle-row"><span><strong>Metadata</strong><small>Title, artist, chapters and date</small></span><input id="metadata" type="checkbox" checked /><i></i></label>
                <label class="toggle-row"><span><strong>Cover artwork</strong><small>Embed the video thumbnail</small></span><input id="thumbnail" type="checkbox" checked /><i></i></label>
                <label class="toggle-row"><span><strong>SponsorBlock</strong><small>Remove sponsor and self-promo segments</small></span><input id="sponsorblock" type="checkbox" /><i></i></label>
                <label class="toggle-row"><span><strong>Archive playlist</strong><small>Skip items downloaded before</small></span><input id="use-archive" type="checkbox" /><i></i></label>
              </div>
              <div class="extras-fields">
                <label><span>Subtitle languages (optional)</span><input id="subtitle-languages" type="text" placeholder="e.g. en, en.*, tr, ja, all,-live_chat" /></label>
                <label><span>Available subtitles</span><span class="select-wrap"><select id="available-subtitles"><option value="">Inspect a link first</option></select>${icons.chevron}</span></label>
                <label><span>Concurrent fragments</span><input id="fragments" type="number" min="1" max="16" value="4" /></label>
                <label class="wide"><span>Advanced yt-dlp arguments</span><input id="advanced-args" type="text" placeholder="--limit-rate 5M --sleep-requests 1" /></label>
              </div>
            </div>
          </details>

          <details class="extras customize" id="customize">
            <summary><span>Customize</span><span class="extras-summary">Output, editing, captions & playlists</span>${icons.chevron}</summary>
            <div class="customize-body">
              <section class="customize-section">
                <h3>Output</h3>
                <div class="customize-grid">
                  <label class="audio-format-setting hidden"><span>Audio format</span><span class="select-wrap"><select id="audio-format"><option value="mp3">MP3</option><option value="m4a">M4A</option><option value="opus">Opus</option><option value="flac">FLAC</option><option value="wav">WAV</option><option value="aac">AAC</option></select>${icons.chevron}</span></label>
                  <label><span>Audio quality</span><span class="select-wrap"><select id="audio-quality"><option value="0">Best</option><option value="5">Balanced</option><option value="9">Smallest</option></select>${icons.chevron}</span></label>
                  <label><span>Existing files</span><span class="select-wrap"><select id="overwrite-mode"><option value="skip">Skip</option><option value="resume">Resume partial</option><option value="overwrite">Overwrite</option></select>${icons.chevron}</span></label>
                  <label><span>Filename compatibility</span><span class="select-wrap"><select id="filename-mode"><option value="unicode">Standard Unicode</option><option value="windows">Windows-safe</option><option value="ascii">ASCII only</option></select>${icons.chevron}</span></label>
                  <label><span>Maximum filename length</span><input id="trim-filenames" type="number" min="0" max="240" placeholder="No limit" /></label>
                  <label class="compact-toggle"><span><strong>Remux final video</strong><small>Guarantee the selected container when possible</small></span><input id="remux-video" type="checkbox" checked /><i></i></label>
                  <label class="wide"><span>Filename template</span><input id="output-template" type="text" placeholder="Use yt-dlp-ui’s playlist-aware default" /><small class="template-preview" id="template-preview"></small></label>
                </div>
              </section>
              <section class="customize-section">
                <h3>Captions and editing</h3>
                <div class="customize-grid">
                  <label><span>Subtitle handling</span><span class="select-wrap"><select id="subtitle-mode"><option value="embed">Embed in video</option><option value="sidecar">Keep as separate file</option></select>${icons.chevron}</span></label>
                  <label><span>Subtitle format</span><span class="select-wrap"><select id="subtitle-format"><option value="best">Original/best</option><option value="srt">SRT</option><option value="vtt">VTT</option><option value="ass">ASS</option><option value="lrc">LRC</option></select>${icons.chevron}</span></label>
                  <label><span>Start time</span><input id="download-start" type="text" placeholder="00:00:00" /></label>
                  <label><span>End time</span><input id="download-end" type="text" placeholder="Until the end" /></label>
                  <label class="compact-toggle"><span><strong>Split chapters</strong><small>Create one file per chapter</small></span><input id="split-chapters" type="checkbox" /><i></i></label>
                  <label class="wide"><span>SponsorBlock categories</span><input id="sponsorblock-categories" type="text" value="sponsor,selfpromo,interaction" /></label>
                </div>
              </section>
              <section class="customize-section playlist-customization hidden" id="playlist-customization">
                <h3>Playlist filters</h3>
                <div class="customize-grid four">
                  <label><span>Order</span><span class="select-wrap"><select id="playlist-order"><option value="default">Original</option><option value="reverse">Reverse</option><option value="random">Random</option></select>${icons.chevron}</span></label>
                  <label><span>Uploaded after</span><input id="date-after" type="date" /></label>
                  <label><span>Uploaded before</span><input id="date-before" type="date" /></label>
                  <label><span>Maximum items</span><input id="max-downloads" type="number" min="1" placeholder="No limit" /></label>
                </div>
              </section>
            </div>
          </details>
        </section>

        <aside class="download-panel card">
          <div class="section-heading panel-heading">
            <div>
              <span class="step-number">03</span>
              <h2>Download</h2>
            </div>
          </div>

          <label class="destination-label" for="destination">Destination</label>
          <button class="destination" id="destination" type="button">
            <span class="destination-icon">${icons.folder}</span>
            <span class="destination-copy"><strong>Downloads</strong><small id="destination-path">Choose a folder</small></span>
            <span class="change-label">Change</span>
          </button>

          <section class="download-summary" aria-label="Download summary">
            <div class="summary-heading"><span>Download summary</span><span id="summary-readiness">Add a link</span></div>
            <dl>
              <div><dt>Media</dt><dd id="summary-media">Not inspected</dd></div>
              <div><dt>Quality</dt><dd id="summary-quality">Best available</dd></div>
              <div><dt>Size</dt><dd id="summary-size">—</dd></div>
              <div><dt>Extras</dt><dd id="summary-extras">Metadata, artwork</dd></div>
            </dl>
          </section>

          <div class="download-state idle" id="download-state">
            <div class="state-orbit">
              <span class="orbit-icon" id="state-icon">${icons.download}</span>
              <svg class="progress-ring" viewBox="0 0 120 120" aria-hidden="true"><circle class="ring-track" cx="60" cy="60" r="53"/><circle class="ring-value" cx="60" cy="60" r="53"/></svg>
            </div>
            <strong id="state-title">Ready to download</strong>
            <p id="state-detail">Your download activity will appear here.</p>
            <div class="linear-progress hidden" id="linear-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="progress-bar"></i></div>
            <div class="byte-progress hidden" id="byte-progress">Waiting for size information…</div>
            <div class="progress-meta hidden" id="progress-meta">
              <span><small>Overall</small><b id="progress-percent">0%</b></span>
              <span><small>Speed</small><b id="progress-speed">—</b></span>
              <span><small>ETA</small><b id="progress-eta">—</b></span>
            </div>
          </div>

          <button class="primary-action" id="download-button" type="button">
            <span>Start download</span>${icons.download}
          </button>
          <button class="primary-action resume-action hidden" id="resume-button" type="button">
            <span>Resume download</span>${icons.play}
          </button>
          <div class="running-actions hidden" id="running-actions">
            <button class="pause-action" id="pause-button" type="button">${icons.pause}<span>Pause</span></button>
            <button class="cancel-action" id="cancel-button" type="button">${icons.stop}<span>Cancel</span></button>
          </div>
          <div class="result-actions hidden" id="result-actions">
            <button class="ghost-action" id="reveal-button" type="button">${icons.reveal}<span>Show in folder</span></button>
            <button class="ghost-action hidden" id="open-file-button" type="button">${icons.file}<span>Open file</span></button>
          </div>

          <div class="download-hint hidden" id="download-hint">
            <span class="download-hint-icon">${icons.settings}</span>
            <span id="download-hint-copy"></span>
            <button id="download-hint-action" type="button">Cookie settings</button>
          </div>

          <details class="extras log-panel" id="log-panel">
            <summary><span>Activity log</span><span class="extras-summary" id="log-summary">No activity yet</span>${icons.chevron}</summary>
            <div class="log-body" id="log-body"><p class="log-empty">Activity from yt-dlp will appear here.</p></div>
          </details>
        </aside>
      </div>
    </main>
  </div>

  <dialog class="settings-dialog" id="settings-dialog">
    <form method="dialog">
      <div class="dialog-heading">
        <div><h2>Settings</h2></div>
        <button class="icon-button" value="cancel" aria-label="Close settings">${icons.close}</button>
      </div>
      <div class="settings-section">
        <label><span>Appearance</span><small>Follow your system appearance or keep yt-dlp-ui in one theme.</small></label>
        <div class="settings-grid">
          <label class="wide"><span>Theme</span><span class="select-wrap"><select id="settings-theme"><option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option></select>${icons.chevron}</span></label>
        </div>
      </div>
      <div class="settings-section update-settings">
        <label><span>yt-dlp &amp; ffmpeg</span><small id="ytdlp-managed-version">Downloaded and kept up to date automatically.</small></label>
        <div class="binaries-actions">
          <button class="secondary-button" id="update-ytdlp" type="button">Update yt-dlp</button>
          <button class="secondary-button danger hidden" id="remove-binaries" type="button">Remove</button>
        </div>
      </div>
      <div class="settings-section">
        <label><span>Advanced: custom executable</span><small>Point at a specific yt-dlp to override auto-management. Leave blank to use the managed copy.</small></label>
        <div class="path-picker"><input id="yt-dlp-path" type="text" placeholder="Automatically detected" /><button id="choose-binary" type="button">Browse</button></div>
      </div>
      <div class="tool-checks">
        <div><span class="status-dot checking" id="yt-dot"></span><span><strong>yt-dlp</strong><small id="yt-version">Checking…</small></span></div>
        <div><span class="status-dot checking" id="ff-dot"></span><span><strong>ffmpeg</strong><small id="ff-version">Checking…</small></span></div>
      </div>
      <div class="settings-section">
        <label><span>Authentication</span><small>Use a signed-in browser profile or a Netscape cookie file.</small></label>
        <div class="settings-grid">
          <label><span>Browser</span><span class="select-wrap"><select id="settings-cookies-browser"><option value="">None</option><option>chrome</option><option>firefox</option><option>edge</option><option>brave</option><option>safari</option><option>vivaldi</option></select>${icons.chevron}</span></label>
          <label><span>Browser profile</span><input id="settings-cookies-profile" type="text" placeholder="Default" /></label>
          <label class="wide"><span>Cookie file</span><div class="path-picker inline"><input id="settings-cookies-file" type="text" placeholder="Optional cookies.txt" /><button id="choose-cookies" type="button">Browse</button></div></label>
        </div>
      </div>
      <div class="settings-section">
        <label><span>Network</span><small>Leave these empty unless the site or connection requires them.</small></label>
        <div class="settings-grid">
          <label class="wide"><span>Proxy</span><input id="settings-proxy" type="text" placeholder="http://host:port or socks5://host:port" /></label>
          <label><span>Rate limit</span><input id="settings-limit-rate" type="text" placeholder="Unlimited (e.g. 5M)" /></label>
          <label><span>Socket timeout</span><input id="settings-socket-timeout" type="number" min="0" placeholder="Default" /></label>
          <label class="wide"><span>Impersonate client</span><input id="settings-impersonate" type="text" placeholder="Automatic (e.g. chrome)" /></label>
        </div>
      </div>
      <div class="settings-section update-settings">
        <label><span>Application updates</span><small id="update-status">Checking version…</small></label>
        <button class="secondary-button" id="check-updates" type="button">Check for updates</button>
      </div>
      <div class="dialog-actions"><button class="secondary-button" value="cancel">Cancel</button><button class="primary-small" id="save-settings" value="default">Save settings</button></div>
    </form>
  </dialog>

  <dialog class="settings-dialog history-dialog" id="history-dialog">
    <div class="dialog-heading">
      <div><h2>Download history</h2></div>
      <div class="history-heading-actions">
        <button class="secondary-button" id="clear-history" type="button">Clear</button>
        <button class="icon-button" id="close-history" aria-label="Close history">${icons.close}</button>
      </div>
    </div>
    <div class="history-list" id="history-list"></div>
  </dialog>

  <dialog class="settings-dialog update-dialog" id="update-dialog">
    <div class="dialog-heading">
      <div><h2>Update available</h2></div>
    </div>
    <p class="update-dialog-lead" id="update-dialog-lead"></p>
    <pre class="update-dialog-notes hidden" id="update-dialog-notes"></pre>
    <div class="dialog-actions">
      <button class="secondary-button" id="update-later" type="button">Later</button>
      <button class="primary-small" id="update-install" type="button">Install &amp; restart</button>
    </div>
  </dialog>

  <div class="toast-region" id="toast-region" aria-live="polite"></div>
`;

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const settingsDialog = $("#settings-dialog") as HTMLDialogElement;
const urlsInput = $("#urls") as HTMLTextAreaElement;
const destinationPath = $("#destination-path");
const downloadButton = $("#download-button") as HTMLButtonElement;
const ring = document.querySelector<SVGCircleElement>(".ring-value")!;
const ringLength = 2 * Math.PI * 53;

let dependencies: DependencyStatus | null = null;
let mediaInfo: MediaInfo | null = null;
let selectedFormat = "video";
let selectedVideoContainer = "mp4";
let currentJobId: string | null = null;
let completedPath: string | null = null;
let tabCounter = 0;
let activeTabId = "";
let checkingForUpdates = false;
const tabs: DownloadTab[] = [];

const defaultSettings: Settings = {
  theme: "system",
  ytDlpPath: "",
  outputDir: "",
  cookiesBrowser: "",
  cookiesProfile: "",
  cookiesFile: "",
  proxy: "",
  limitRate: "",
  socketTimeout: 0,
  impersonate: "",
};
const stored = localStorage.getItem("yt-dlp-ui.settings");
const settings: Settings = stored
  ? { ...defaultSettings, ...(JSON.parse(stored) as Partial<Settings>) }
  : { ...defaultSettings };

function applyTheme(theme: ThemePreference): void {
  document.documentElement.dataset.theme = theme;
  if (isTauri()) {
    void getCurrentWindow().setTheme(theme === "system" ? null : theme).catch(() => undefined);
  }
}

applyTheme(settings.theme);

ring.style.strokeDasharray = `${ringLength}`;
ring.style.strokeDashoffset = `${ringLength}`;

function freshDownloadView(): DownloadView {
  return {
    status: "idle",
    title: "Ready to download",
    detail: "Add a link to begin.",
    progress: 0,
    speed: "—",
    eta: "—",
    bytes: "Waiting for size information…",
  };
}

function captureControls(): Record<string, ControlValue> {
  const values: Record<string, ControlValue> = {};
  document.querySelectorAll<HTMLInputElement | HTMLSelectElement>(".composer input[id], .composer select[id]").forEach((control) => {
    if (control.id === "urls") return;
    values[control.id] = control instanceof HTMLInputElement && control.type === "checkbox"
      ? { checked: control.checked }
      : { value: control.value };
  });
  document.querySelectorAll<HTMLDetailsElement>(".composer details[id]").forEach((details) => {
    values[details.id] = { open: details.open };
  });
  return values;
}

function createDownloadTab(controls: Record<string, ControlValue> = captureControls()): DownloadTab {
  tabCounter += 1;
  const format = controls["media-type"]?.value ?? "video";
  const container = controls.container?.value;
  return {
    id: `tab-${tabCounter}`,
    url: "",
    mediaInfo: null,
    selectedFormat: format,
    selectedVideoContainer: format === "video" && ["mp4", "mkv", "webm"].includes(container ?? "") ? container! : "mp4",
    jobId: null,
    completedPath: null,
    inspecting: false,
    inspectionKind: "inspect",
    inspectionId: null,
    inspectionCurrent: 0,
    inspectionTotal: 0,
    sizeEstimated: false,
    controls: structuredClone(controls),
    download: freshDownloadView(),
    log: [],
    lastRequest: null,
    paused: false,
  };
}

function activeTab(): DownloadTab {
  return tabs.find((tab) => tab.id === activeTabId) ?? tabs[0];
}

function tabLabel(tab: DownloadTab): string {
  if (tab.mediaInfo?.title) return tab.mediaInfo.title;
  if (tab.url) {
    try {
      return new URL(tab.url).hostname.replace(/^www\./, "");
    } catch {
      return tab.url;
    }
  }
  return `Download ${tabs.indexOf(tab) + 1}`;
}

function renderTabs(): void {
  const tabList = $("#download-tabs");
  tabList.innerHTML = tabs.map((tab) => {
    const active = tab.id === activeTabId;
    const progress = Math.round(tab.download.progress);
    const progressLabel = tab.download.status === "idle" ? "" : `<b>${progress}%</b>`;
    return `
      <div class="download-tab-item ${active ? "active" : ""} ${tab.download.status}" data-tab-id="${tab.id}">
        <button class="download-tab" type="button" role="tab" aria-selected="${active}" title="${escapeHtml(tabLabel(tab))}">
          <span>${escapeHtml(tabLabel(tab))}</span>
          ${progressLabel}
          <i style="width:${progress}%"></i>
        </button>
        <button class="close-tab-button" type="button" aria-label="Close ${escapeHtml(tabLabel(tab))}" title="Close tab">×</button>
      </div>`;
  }).join("");
}

function saveActiveTab(): void {
  const tab = activeTab();
  if (!tab) return;
  tab.url = urlsInput.value.trim();
  tab.mediaInfo = mediaInfo;
  tab.selectedFormat = selectedFormat;
  tab.selectedVideoContainer = selectedVideoContainer;
  tab.jobId = currentJobId;
  tab.completedPath = completedPath;
  tab.controls = captureControls();
}

function applyControls(tab: DownloadTab): void {
  for (const [id, stored] of Object.entries(tab.controls)) {
    const control = document.getElementById(id);
    if (control instanceof HTMLDetailsElement) {
      control.open = stored.open ?? false;
    } else if (control instanceof HTMLInputElement && control.type === "checkbox") {
      control.checked = stored.checked ?? false;
    } else if (control instanceof HTMLInputElement) {
      control.value = stored.value ?? "";
    } else if (control instanceof HTMLSelectElement && stored.value !== undefined) {
      if ([...control.options].some((option) => option.value === stored.value)) control.value = stored.value;
    }
  }
}

const AUTH_ERROR_PATTERNS = /\b403\b|forbidden|sign in to confirm|confirm you.?re not a bot|\bnot a bot\b|use --cookies|cookies-from-browser|members-only|private video|join this channel|age-restricted|sign in to confirm your age|this video is only available|login required|requires (?:a )?login/i;
const RATE_LIMIT_PATTERNS = /\b429\b|too many requests|rate.?limit|retry.?after|temporarily blocked|\bslow down\b|try again later/i;

function hasCookies(): boolean {
  return Boolean(settings.cookiesBrowser || settings.cookiesFile);
}

/** Which kind of "cookies would help" block a message looks like, if any. */
function cookieBlockKind(message: string): "rate-limit" | "auth" | null {
  if (RATE_LIMIT_PATTERNS.test(message)) return "rate-limit";
  if (AUTH_ERROR_PATTERNS.test(message)) return "auth";
  return null;
}

/** Very-visible top banner prompting cookies. Only shown when no cookies are set. */
function showCookieAlert(kind: "rate-limit" | "auth"): void {
  if (hasCookies()) return;
  const rateLimited = kind === "rate-limit";
  $("#cookie-alert-title").textContent = rateLimited
    ? "You’re being rate-limited"
    : "This site wants you signed in";
  $("#cookie-alert-text").textContent = rateLimited
    ? "The server is throttling anonymous requests. Turn on browser cookies in Settings — signing in usually lifts the limit and keeps downloads working."
    : "This looks like a sign-in or anti-bot block. Turn on browser cookies in Settings to download it.";
  $("#cookie-alert").classList.remove("hidden");
}

function hideCookieAlert(): void {
  $("#cookie-alert").classList.add("hidden");
}

/** Surface the banner if a message indicates throttling/blocking and no cookies are set. */
function maybePromptCookies(message: string): void {
  if (hasCookies()) return;
  const kind = cookieBlockKind(message);
  if (kind) showCookieAlert(kind);
}

function downloadFailureHint(tab: DownloadTab): string | null {
  const errors = tab.log.filter((entry) => entry.tone === "error");
  const rateLimited = errors.some((entry) => RATE_LIMIT_PATTERNS.test(entry.message));
  const authBlocked = errors.some((entry) => AUTH_ERROR_PATTERNS.test(entry.message));
  if (!rateLimited && !authBlocked) return null;
  if (rateLimited && !authBlocked) {
    return hasCookies()
      ? "You’re being rate-limited. Set a Rate limit in Settings to slow requests, or wait a while and try again."
      : "You’re being rate-limited by the server. Turning on browser cookies in Settings usually lifts the limit.";
  }
  return hasCookies()
    ? "This looks like a sign-in or anti-bot block. Your cookies may have expired — sign in to that browser again, or try the Impersonate client option in Settings."
    : "This looks like a sign-in or anti-bot block (e.g. HTTP 403). Turning on browser cookies in Settings often fixes it.";
}

function renderDownloadView(tab: DownloadTab): void {
  const view = tab.download;
  const panel = $("#download-state");
  panel.className = `download-state ${view.status}${view.phase ? ` phase-${view.phase}` : ""}`;
  $("#state-icon").innerHTML = view.phase ? icons[view.phase] : icons.download;
  $("#state-title").textContent = view.title;
  $("#state-detail").textContent = view.detail;
  $("#progress-meta").classList.toggle("hidden", view.status !== "running");
  $("#linear-progress").classList.toggle("hidden", view.status !== "running" && view.status !== "complete" && view.status !== "partial");
  $("#byte-progress").classList.toggle("hidden", view.status !== "running");
  ring.style.strokeDashoffset = `${ringLength * (1 - view.progress / 100)}`;
  $("#progress-bar").style.width = `${view.progress}%`;
  $("#linear-progress").setAttribute("aria-valuenow", view.progress.toFixed(1));
  $("#progress-percent").textContent = `${Math.round(view.progress)}%`;
  $("#progress-speed").textContent = view.speed;
  $("#progress-eta").textContent = view.eta;
  $("#byte-progress").textContent = view.bytes;
  const running = Boolean(tab.jobId);
  const paused = tab.paused && !running;
  const finished = view.status === "complete" || view.status === "partial" || view.status === "skipped";
  const hint = downloadFailureHint(tab);
  const showHint = !running && (view.status === "failed" || view.status === "partial") && Boolean(hint);
  $("#download-hint").classList.toggle("hidden", !showHint);
  if (showHint) $("#download-hint-copy").textContent = hint!;
  downloadButton.classList.toggle("hidden", running || paused);
  $("#resume-button").classList.toggle("hidden", !paused);
  $("#running-actions").classList.toggle("hidden", !running);
  $("#result-actions").classList.toggle("hidden", running || paused || !finished);
  $("#open-file-button").classList.toggle("hidden", !tab.completedPath);
  downloadButton.querySelector("span")!.textContent =
    finished || view.status === "failed" ? "Download again" : "Start download";
  renderLog(tab);
}

function restoreTab(tab: DownloadTab): void {
  mediaInfo = tab.mediaInfo;
  selectedFormat = tab.selectedFormat;
  selectedVideoContainer = tab.selectedVideoContainer;
  currentJobId = tab.jobId;
  completedPath = tab.completedPath;
  urlsInput.value = tab.url;
  autosizeUrls();
  updateUrlHint();
  (document.querySelector("#media-type") as HTMLSelectElement).value = selectedFormat;
  configureOutputFormat(selectedFormat === "audio");
  resetMediaPreview();
  if (tab.inspecting) renderInspectionProgress(tab);
  else if (mediaInfo) renderMedia(mediaInfo);
  applyControls(tab);
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  const audio = document.querySelector("#audio-track") as HTMLSelectElement;
  video.disabled = selectedFormat === "audio";
  audio.disabled = selectedFormat !== "audio" && video.selectedOptions[0]?.dataset.hasAudio === "true";
  (document.querySelector("#audio-format") as HTMLSelectElement).disabled = selectedFormat !== "audio";
  (document.querySelector("#audio-quality") as HTMLSelectElement).disabled = selectedFormat !== "audio";
  $("#playlist-controls").classList.toggle("hidden", !isPlaylist());
  $("#playlist-customization").classList.toggle("hidden", !isPlaylist());
  $("#range-field").classList.toggle("hidden", !isPlaylist() || (document.querySelector("#playlist-mode") as HTMLSelectElement).value !== "range");
  const inspectButton = $("#inspect-button") as HTMLButtonElement;
  const estimating = tab.inspecting && tab.inspectionKind === "estimate";
  inspectButton.disabled = tab.inspecting;
  inspectButton.classList.toggle("loading", tab.inspecting && !estimating);
  inspectButton.querySelector("svg")!.outerHTML = tab.inspecting && !estimating ? icons.spinner : icons.search;
  inspectButton.querySelector("span")!.textContent = tab.inspecting && !estimating ? "Inspecting" : "Inspect";
  syncEstimateButton(tab);
  renderDownloadView(tab);
  updateSummary();
  renderTabs();
}

function switchTab(tabId: string): void {
  if (tabId === activeTabId) return;
  saveActiveTab();
  activeTabId = tabId;
  restoreTab(activeTab());
}

function addDownloadTab(): void {
  saveActiveTab();
  const controls = captureControls();
  controls["video-format"] = { value: "" };
  controls["audio-track"] = { value: "" };
  controls["available-subtitles"] = { value: "" };
  controls["playlist-mode"] = { value: "single" };
  const tab = createDownloadTab(controls);
  tabs.push(tab);
  activeTabId = tab.id;
  restoreTab(tab);
  urlsInput.focus();
}

function closeDownloadTab(tabId: string): void {
  const tab = tabs.find((item) => item.id === tabId);
  if (!tab) return;
  if (tab.jobId) {
    toast("Cancel the download before closing this tab.", "error");
    return;
  }
  const index = tabs.indexOf(tab);
  const wasActive = tab.id === activeTabId;
  tabs.splice(index, 1);
  if (!tabs.length) tabs.push(createDownloadTab());
  if (wasActive) {
    activeTabId = tabs[Math.min(index, tabs.length - 1)].id;
    restoreTab(activeTab());
  } else {
    renderTabs();
  }
}

applyStoredDefaults();
const initialTab = createDownloadTab();
tabs.push(initialTab);
activeTabId = initialTab.id;
renderTabs();

function cleanVersion(version?: string): string {
  if (!version) return "Not found";
  return version.replace(/^ffmpeg version\s+/i, "").split(" Copyright")[0];
}

function baseName(path: string): string {
  const parts = path.replaceAll("\\", "/").split("/").filter(Boolean);
  return parts.at(-1) ?? path;
}

function escapeHtml(value: string): string {
  const element = document.createElement("div");
  element.textContent = value;
  return element.innerHTML;
}

function formatDuration(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds)) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return hours > 0
    ? `${hours}:${minutes.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`
    : `${minutes}:${secs.toString().padStart(2, "0")}`;
}

function formatRemainingTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 1) return "Finishing…";
  const totalSeconds = Math.ceil(seconds);
  if (totalSeconds < 60) return `~${totalSeconds}s`;
  if (totalSeconds < 3600) {
    const minutes = Math.floor(totalSeconds / 60);
    const remainingSeconds = totalSeconds % 60;
    return `~${minutes}m ${remainingSeconds}s`;
  }
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.ceil((totalSeconds % 3600) / 60);
  return `~${hours}h ${minutes}m`;
}

function transferEtaSeconds(event: DownloadEvent): number | null {
  const downloaded = event.downloadedBytes;
  const total = event.totalBytes;
  const speed = event.speedBytesPerSecond;
  if (
    downloaded === undefined ||
    total === undefined ||
    speed === undefined ||
    !Number.isFinite(downloaded) ||
    !Number.isFinite(total) ||
    !Number.isFinite(speed) ||
    total <= 0 ||
    speed <= 0
  ) {
    return null;
  }
  return Math.max(0, total - downloaded) / speed;
}

function formatBytes(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** exponent;
  return `${value >= 100 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

function formatCount(value?: number): string {
  if (!value || !Number.isFinite(value)) return "";
  return new Intl.NumberFormat(undefined, { notation: value >= 10_000 ? "compact" : "standard" }).format(value);
}

function isPlaylist(info: MediaInfo | null = mediaInfo): boolean {
  return Boolean(info && (info._type === "playlist" || Array.isArray(info.entries)));
}

function representativeMedia(info: MediaInfo): MediaInfo {
  return isPlaylist(info) ? info.entries?.find((entry) => Boolean(entry)) ?? info : info;
}

function lastThumbnailUrl(info: MediaInfo): string | undefined {
  const thumbnails = info.thumbnails ?? [];
  for (let index = thumbnails.length - 1; index >= 0; index -= 1) {
    if (thumbnails[index].url) return thumbnails[index].url;
  }
  return undefined;
}

function mediaThumbnail(info: MediaInfo): string | undefined {
  const firstVideo = representativeMedia(info);
  return firstVideo.thumbnail
    ?? lastThumbnailUrl(firstVideo)
    ?? info.thumbnail
    ?? lastThumbnailUrl(info);
}

function selectedQualityLabel(): string {
  const audioLabel = selectedAudioTrackLabel();
  if (selectedFormat === "audio") {
    const output = (document.querySelector("#audio-format") as HTMLSelectElement)?.value?.toUpperCase() || "Audio";
    return `${output} · ${audioLabel}`;
  }
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  const videoLabel = selectedVideoQualityLabel();
  return video?.selectedOptions[0]?.dataset.hasAudio === "true" ? videoLabel : `${videoLabel} + ${audioLabel}`;
}

function selectedVideoQualityLabel(): string {
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  return video?.selectedOptions[0]?.dataset.shortLabel || "Best available";
}

function selectedAudioTrackLabel(): string {
  const audio = document.querySelector("#audio-track") as HTMLSelectElement;
  return audio?.selectedOptions[0]?.dataset.shortLabel || "Best / original audio";
}

function videoQualityLabel(format: MediaFormat): string {
  const note = format.format_note?.trim();
  if (note && /\d{3,4}p/i.test(note)) return note;
  if (format.height) {
    const fps = format.fps && format.fps > 30 ? Math.round(format.fps) : 0;
    const range = format.dynamic_range && format.dynamic_range !== "SDR" ? ` ${format.dynamic_range}` : "";
    return `${format.height}p${fps || ""}${range}`;
  }
  return format.resolution ?? note ?? "Video";
}

function audioLanguageLabel(format: MediaFormat): string {
  const code = format.language?.trim();
  if (code && code !== "und") {
    try {
      return new Intl.DisplayNames(undefined, { type: "language" }).of(code) ?? code;
    } catch {
      return code;
    }
  }
  return "";
}

function audioTrackRole(format: MediaFormat, originalLanguages?: ReadonlySet<string>): { key: string; label: string; rank: number } {
  const note = format.format_note?.trim() ?? "";
  if (/dubbed-auto|auto(?:matically)?[- ]dubbed|auto dub/i.test(note)) return { key: "auto-dub", label: "Auto-dubbed", rank: 2 };
  if (/dubbed|\bdub\b/i.test(note)) return { key: "dub", label: "Dubbed", rank: 1 };
  if (/description|descriptive/i.test(note)) return { key: "description", label: "Audio description", rank: 3 };
  if (/original/i.test(note)) return { key: "original", label: "Original", rank: 0 };
  const language = format.language?.trim().toLocaleLowerCase();
  if (language && originalLanguages?.size && !originalLanguages.has(language)) return { key: "dub", label: "Dubbed", rank: 1 };
  return { key: "standard", label: /default/i.test(note) ? "Default" : "Audio", rank: 4 };
}

function audioTrackKey(format: MediaFormat, originalLanguages?: ReadonlySet<string>): string {
  const language = format.language?.trim().toLocaleLowerCase() || "und";
  const role = audioTrackRole(format, originalLanguages).key;
  if (language !== "und") return `${language}|${role}`;
  const note = (format.format_note ?? "")
    .toLocaleLowerCase()
    .replace(/\b(?:ultra)?low\b|\bmedium\b|\bhigh\b|\bdefault\b/g, "")
    .replace(/[,()\s-]+/g, " ")
    .trim();
  return `${language}|${role}|${note}`;
}

function audioTrackLabel(format: MediaFormat, originalLanguages?: ReadonlySet<string>): string {
  const language = audioLanguageLabel(format);
  const role = audioTrackRole(format, originalLanguages).label;
  const qualityMatch = format.format_note?.match(/\b(ultralow|low|medium|high)\b/i)?.[1];
  const quality = qualityMatch ? qualityMatch.charAt(0).toLocaleUpperCase() + qualityMatch.slice(1).toLocaleLowerCase() : "";
  const track = language ? `${language} · ${role}` : role === "Audio" ? "Original audio" : role;
  return quality ? `${track} · ${quality}` : track;
}

function audioStreamScore(format: MediaFormat): number {
  const bitrate = format.abr ?? format.tbr ?? 0;
  const codecPreference = /^opus/i.test(format.acodec ?? "") ? 2 : /^mp4a/i.test(format.acodec ?? "") ? 1 : 0;
  return bitrate * 10 + codecPreference;
}

function estimatedStreamBytes(format: MediaFormat, duration?: number): { bytes?: number; approximate: boolean } {
  if (format.filesize) return { bytes: format.filesize, approximate: false };
  if (format.filesize_approx) return { bytes: format.filesize_approx, approximate: true };
  const bitrate = format.tbr;
  if (duration && bitrate && bitrate > 0) return { bytes: duration * bitrate * 1000 / 8, approximate: true };
  return { approximate: true };
}

function equivalentStreamFormat(reference: MediaFormat, entry: MediaInfo): MediaFormat | undefined {
  const formats = entry.formats ?? [];
  const exact = formats.find((candidate) => candidate.format_id === reference.format_id);
  if (exact && estimatedStreamBytes(exact, entry.duration).bytes) return exact;

  const referenceHasVideo = Boolean(reference.vcodec && reference.vcodec !== "none");
  const referenceHasAudio = Boolean(reference.acodec && reference.acodec !== "none");
  let candidates = formats.filter((candidate) => {
    const hasVideo = Boolean(candidate.vcodec && candidate.vcodec !== "none");
    const hasAudio = Boolean(candidate.acodec && candidate.acodec !== "none");
    return hasVideo === referenceHasVideo && hasAudio === referenceHasAudio;
  });
  if (referenceHasVideo) {
    if (reference.height) candidates = candidates.filter((candidate) => candidate.height === reference.height);
    if (reference.fps) candidates = candidates.filter((candidate) => Math.round(candidate.fps ?? 0) === Math.round(reference.fps!));
    if (reference.dynamic_range) candidates = candidates.filter((candidate) => candidate.dynamic_range === reference.dynamic_range);
  } else if (referenceHasAudio) {
    const language = reference.language?.trim().toLocaleLowerCase();
    if (language && language !== "und") {
      candidates = candidates.filter((candidate) => candidate.language?.trim().toLocaleLowerCase() === language);
    }
    const role = audioTrackRole(reference).key;
    const roleMatches = candidates.filter((candidate) => audioTrackRole(candidate).key === role);
    if (roleMatches.length) candidates = roleMatches;
  }
  const referenceBitrate = reference.abr ?? reference.tbr ?? 0;
  return candidates.sort((a, b) => {
    const aHasSize = Boolean(estimatedStreamBytes(a, entry.duration).bytes);
    const bHasSize = Boolean(estimatedStreamBytes(b, entry.duration).bytes);
    if (aHasSize !== bHasSize) return aHasSize ? -1 : 1;
    const aBitrate = a.abr ?? a.tbr ?? 0;
    const bBitrate = b.abr ?? b.tbr ?? 0;
    return Math.abs(aBitrate - referenceBitrate) - Math.abs(bBitrate - referenceBitrate);
  })[0];
}

function playlistFormatCoverage(format: MediaFormat, info: MediaInfo): number {
  if (!isPlaylist(info)) return 0;
  return (info.entries ?? []).reduce((score, entry) => {
    const matching = entry.formats?.find((candidate) => candidate.format_id === format.format_id);
    if (!matching) return score;
    return score + (estimatedStreamBytes(matching, entry.duration).bytes ? 2 : 1);
  }, 0);
}

function streamSizeForMedia(format: MediaFormat, info: MediaInfo): { bytes?: number; approximate: boolean } {
  if (!isPlaylist(info)) return estimatedStreamBytes(format, info.duration);
  const entries = info.entries ?? [];
  if (!entries.length || !format.format_id) return { approximate: true };
  const estimates = entries.map((entry) => {
    const matchingFormat = equivalentStreamFormat(format, entry);
    return matchingFormat ? estimatedStreamBytes(matchingFormat, entry.duration) : { approximate: true };
  });
  if (!estimates.every((estimate) => estimate.bytes)) return { approximate: true };
  return {
    bytes: estimates.reduce((sum, estimate) => sum + (estimate.bytes ?? 0), 0),
    approximate: estimates.some((estimate) => estimate.approximate),
  };
}

function streamOptionLabel(format: MediaFormat, shortLabel: string, info: MediaInfo): string {
  const size = streamSizeForMedia(format, info);
  const sizeLabel = size.bytes
    ? `${size.approximate ? "≈ " : ""}${formatBytes(size.bytes)}`
    : "Unavailable for some items";
  return [shortLabel, sizeLabel].join(" · ");
}

function populateInspectionChoices(info: MediaInfo): void {
  const representative = representativeMedia(info);
  const formats = (representative.formats ?? []).filter((format) => format.format_id);
  const requested = representative.requested_formats ?? representative.requested_downloads ?? [];
  const requestedVideo = requested.find((format) => format.vcodec && format.vcodec !== "none")?.format_id;
  const requestedAudio = requested.find((format) => format.acodec && format.acodec !== "none" && (!format.vcodec || format.vcodec === "none"))?.format_id;

  const allVideoFormats = formats.filter((item) => item.vcodec && item.vcodec !== "none");
  const videoOnlyFormats = allVideoFormats.filter((item) => !item.acodec || item.acodec === "none");
  const selectableVideoFormats = videoOnlyFormats.length ? videoOnlyFormats : allVideoFormats;
  const videoGroups = new Map<string, MediaFormat>();
  for (const format of selectableVideoFormats) {
    const key = `${format.height ?? format.resolution ?? format.format_note}|${Math.round(format.fps ?? 0)}|${format.dynamic_range ?? ""}`;
    const existing = videoGroups.get(key);
    const isVideoOnly = !format.acodec || format.acodec === "none";
    const existingVideoOnly = existing && (!existing.acodec || existing.acodec === "none");
    const betterCoverage = existing && playlistFormatCoverage(format, info) > playlistFormatCoverage(existing, info);
    const sameCoverage = existing && playlistFormatCoverage(format, info) === playlistFormatCoverage(existing, info);
    const betterBitrate = (format.tbr ?? 0) > (existing?.tbr ?? 0);
    if (!existing || (isVideoOnly && !existingVideoOnly) || (isVideoOnly === existingVideoOnly && (betterCoverage || (sameCoverage && betterBitrate)))) {
      videoGroups.set(key, format);
    }
  }
  const videoFormats = [...videoGroups.values()].sort((a, b) => (b.height ?? 0) - (a.height ?? 0) || (b.fps ?? 0) - (a.fps ?? 0));
  const videoSelect = document.querySelector("#video-format") as HTMLSelectElement;
  videoSelect.innerHTML = "";
  for (const format of videoFormats) {
    const shortLabel = videoQualityLabel(format);
    const option = new Option(streamOptionLabel(format, shortLabel, info), format.format_id!);
    option.dataset.shortLabel = shortLabel;
    option.dataset.hasAudio = String(Boolean(format.acodec && format.acodec !== "none"));
    option.dataset.height = String(format.height ?? "");
    option.dataset.fps = String(Math.round(format.fps ?? 0) || "");
    videoSelect.add(option);
  }
  if (!videoFormats.length) {
    const option = new Option("Best available", "");
    option.dataset.shortLabel = "Best available";
    videoSelect.add(option);
  }
  if (requestedVideo && [...videoSelect.options].some((option) => option.value === requestedVideo)) videoSelect.value = requestedVideo;

  const rawAudioFormats = formats.filter((item) => item.acodec && item.acodec !== "none" && (!item.vcodec || item.vcodec === "none"));
  const originalLanguages = new Set(rawAudioFormats
    .filter((format) => /original/i.test(format.format_note ?? ""))
    .map((format) => format.language?.trim().toLocaleLowerCase())
    .filter((language): language is string => Boolean(language)));
  const audioGroups = new Map<string, MediaFormat>();
  for (const format of rawAudioFormats) {
    const key = audioTrackKey(format, originalLanguages);
    const existing = audioGroups.get(key);
    const betterCoverage = existing && playlistFormatCoverage(format, info) > playlistFormatCoverage(existing, info);
    const sameCoverage = existing && playlistFormatCoverage(format, info) === playlistFormatCoverage(existing, info);
    if (!existing || betterCoverage || (sameCoverage && audioStreamScore(format) > audioStreamScore(existing))) audioGroups.set(key, format);
  }
  const audioFormats = [...audioGroups.entries()].sort(([, a], [, b]) => {
    const roleOrder = audioTrackRole(a, originalLanguages).rank - audioTrackRole(b, originalLanguages).rank;
    return roleOrder || audioLanguageLabel(a).localeCompare(audioLanguageLabel(b));
  });
  const audioSelect = document.querySelector("#audio-track") as HTMLSelectElement;
  audioSelect.innerHTML = "";
  for (const [trackKey, format] of audioFormats) {
    const shortLabel = audioTrackLabel(format, originalLanguages);
    const option = new Option(streamOptionLabel(format, shortLabel, info), format.format_id!);
    option.dataset.shortLabel = shortLabel;
    option.dataset.trackKey = trackKey;
    option.dataset.language = format.language ?? "";
    audioSelect.add(option);
  }
  if (!audioFormats.length) {
    const option = new Option("Best / original audio", "");
    option.dataset.shortLabel = "Best / original audio";
    audioSelect.add(option);
  }
  if (requestedAudio) {
    const requestedFormat = formats.find((format) => format.format_id === requestedAudio);
    const requestedTrack = requestedFormat ? audioTrackKey(requestedFormat, originalLanguages) : "";
    const matchingOption = [...audioSelect.options].find((option) => option.value === requestedAudio || option.dataset.trackKey === requestedTrack);
    if (matchingOption) audioSelect.value = matchingOption.value;
  }
  audioSelect.disabled = videoSelect.selectedOptions[0]?.dataset.hasAudio === "true" && selectedFormat !== "audio";

  const subtitles = document.querySelector("#available-subtitles") as HTMLSelectElement;
  const manual = Object.keys(representative.subtitles ?? {}).sort();
  const automatic = Object.keys(representative.automatic_captions ?? {}).filter((language) => !manual.includes(language)).sort();
  subtitles.innerHTML = `<option value="">Choose from inspection…</option>${manual
    .map((language) => `<option value="${escapeHtml(language)}" data-auto="false">${escapeHtml(language)} · creator</option>`)
    .join("")}${automatic
    .map((language) => `<option value="${escapeHtml(language)}" data-auto="true">${escapeHtml(language)} · automatic</option>`)
    .join("")}`;
}

function audioOutputBitrate(): number {
  const audioFormat = (document.querySelector("#audio-format") as HTMLSelectElement)?.value ?? "mp3";
  return ({ mp3: 245_000, m4a: 160_000, opus: 160_000, flac: 900_000, wav: 1_411_000, aac: 192_000 } as Record<string, number>)[audioFormat] ?? 245_000;
}

function selectedStreamFormats(info: MediaInfo): MediaFormat[] {
  const formats = info.formats ?? [];
  const videoSelect = document.querySelector("#video-format") as HTMLSelectElement;
  const audioSelect = document.querySelector("#audio-track") as HTMLSelectElement;
  if (selectedFormat === "audio") {
    const audio = formats.find((format) => format.format_id === audioSelect?.value);
    return audio ? [audio] : (info.requested_formats ?? info.requested_downloads ?? []).filter((format) => format.acodec && format.acodec !== "none");
  }
  const video = formats.find((format) => format.format_id === videoSelect?.value);
  const selected: MediaFormat[] = video ? [video] : [];
  if (!video || !video.acodec || video.acodec === "none") {
    const audio = formats.find((format) => format.format_id === audioSelect?.value);
    if (audio) selected.push(audio);
  }
  return selected.length ? selected : (info.requested_formats ?? info.requested_downloads ?? []);
}

function selectedFormatExpression(): string {
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  const audio = document.querySelector("#audio-track") as HTMLSelectElement;
  const audioId = audio?.value || "ba";
  if (selectedFormat === "audio") {
    if (!isPlaylist()) return audioId;
    const language = audio?.selectedOptions[0]?.dataset.language;
    return language ? `${audioId}/ba[language=${language}]/ba` : `${audioId}/ba`;
  }
  const videoId = video?.value || "bv*";
  if (!isPlaylist()) {
    if (video?.selectedOptions[0]?.dataset.hasAudio === "true") return videoId;
    return `${videoId}+${audioId}/b`;
  }
  const option = video?.selectedOptions[0];
  const height = Number(option?.dataset.height) || 0;
  const fps = Number(option?.dataset.fps) || 0;
  const constraints = `${height ? `[height<=${height}]` : ""}${fps ? `[fps<=${fps}]` : ""}`;
  const videoFallback = `bv*${constraints}`;
  if (option?.dataset.hasAudio === "true") return `${videoId}/b*${constraints}/b`;
  return `${videoId}+${audioId}/${videoFallback}+${audioId}/${videoId}+ba/${videoFallback}+ba/b`;
}

function parsePlaylistItems(entries: MediaInfo[], specification: string): MediaInfo[] | null {
  const selectedIndexes: number[] = [];
  for (const rawPart of specification.split(",")) {
    const part = rawPart.trim();
    if (!part) continue;
    if (/^\d+$/.test(part)) {
      selectedIndexes.push(Number(part));
      continue;
    }
    const range = part.match(/^(\d*):(\d*)(?::(\d+))?$/);
    if (!range) return null;
    const start = Number(range[1] || 1);
    const end = Number(range[2] || entries.length);
    const step = Number(range[3] || 1);
    if (start < 1 || end < start || step < 1) return null;
    for (let index = start; index <= end; index += step) selectedIndexes.push(index);
  }
  return [...new Set(selectedIndexes)]
    .map((index) => entries[index - 1])
    .filter((entry): entry is MediaInfo => Boolean(entry));
}

function selectedPlaylistEntries(info: MediaInfo): MediaInfo[] | null {
  let entries = [...(info.entries ?? [])];
  const mode = (document.querySelector("#playlist-mode") as HTMLSelectElement)?.value ?? "all";
  if (mode === "single") return entries.slice(0, 1);
  if ((document.querySelector("#use-archive") as HTMLInputElement)?.checked) return null;
  if (mode === "range") {
    const specification = (document.querySelector("#playlist-items") as HTMLInputElement)?.value.trim() ?? "";
    if (specification) {
      const selected = parsePlaylistItems(entries, specification);
      if (!selected) return null;
      entries = selected;
    }
  }

  const after = (document.querySelector("#date-after") as HTMLInputElement)?.value.replaceAll("-", "") ?? "";
  const before = (document.querySelector("#date-before") as HTMLInputElement)?.value.replaceAll("-", "") ?? "";
  if ((after || before) && entries.some((entry) => !entry.upload_date)) return null;
  if (after) entries = entries.filter((entry) => entry.upload_date! >= after);
  if (before) entries = entries.filter((entry) => entry.upload_date! <= before);

  const order = (document.querySelector("#playlist-order") as HTMLSelectElement)?.value;
  const maximum = Number((document.querySelector("#max-downloads") as HTMLInputElement)?.value) || 0;
  if (maximum && order === "random") return null;
  if (order === "reverse") entries.reverse();
  if (maximum) entries = entries.slice(0, maximum);
  return entries;
}

function estimateMediaSize(info: MediaInfo): { bytes?: number; approximate: boolean } {
  if (isPlaylist(info)) {
    const entries = selectedPlaylistEntries(info);
    if (!entries?.length) return { approximate: true };
    const estimates = entries.map((entry) => estimateSingleMediaSize(entry));
    if (!estimates.every((estimate) => estimate.bytes)) return { approximate: true };
    return {
      bytes: estimates.reduce((sum, estimate) => sum + (estimate.bytes ?? 0), 0),
      approximate: estimates.some((estimate) => estimate.approximate),
    };
  }

  return estimateSingleMediaSize(info);
}

function estimateSingleMediaSize(info: MediaInfo): { bytes?: number; approximate: boolean } {
  if (selectedFormat === "audio" && info.duration) {
    return { bytes: info.duration * audioOutputBitrate() / 8, approximate: true };
  }
  const streams = selectedStreamFormats(info);
  if (streams.length) {
    const estimates = streams.map((format) => estimatedStreamBytes(format, info.duration));
    if (estimates.every((estimate) => estimate.bytes)) {
      return {
        bytes: estimates.reduce((sum, estimate) => sum + (estimate.bytes ?? 0), 0),
        approximate: estimates.some((estimate) => estimate.approximate),
      };
    }
  }
  const bytes = info.filesize ?? info.filesize_approx;
  return { bytes, approximate: !info.filesize };
}

function totalDuration(info: MediaInfo): number | undefined {
  if (!isPlaylist(info)) return info.duration;
  const entries = selectedPlaylistEntries(info);
  if (!entries) return undefined;
  const duration = entries.reduce((sum, entry) => sum + (entry.duration ?? 0), 0);
  return duration || undefined;
}

function mediaStatsFor(info: MediaInfo): Array<{ label: string; value: string }> {
  const count = info.playlist_count ?? info.entries?.length;
  const duration = totalDuration(info);
  const size = isPlaylist(info) && !activeTab().sizeEstimated
    ? { approximate: true }
    : estimateMediaSize(info);
  const audioOnly = selectedFormat === "audio";
  return [
    { label: "Type", value: isPlaylist(info) ? "Playlist" : audioOnly ? "Audio" : info.is_live ? "Live video" : "Video" },
    ...(count ? [{ label: "Items", value: formatCount(count) }] : []),
    ...(duration ? [{ label: "Duration", value: formatDuration(duration) }] : []),
    ...(!audioOnly ? [{ label: "Video", value: selectedVideoQualityLabel() }] : []),
    { label: "Audio", value: selectedAudioTrackLabel() },
    ...(audioOnly ? [{ label: "Output", value: (document.querySelector("#audio-format") as HTMLSelectElement).value.toUpperCase() }] : []),
    { label: size.approximate ? "Est. size" : "Size", value: size.bytes ? `${size.approximate ? "≈ " : ""}${formatBytes(size.bytes)}` : isPlaylist(info) ? "Not estimated" : "At download" },
  ];
}

function mediaStatsHtml(info: MediaInfo): string {
  return mediaStatsFor(info).map((stat) => {
    const className = `stat-${stat.label.toLowerCase().replace(/[^a-z]+/g, "-")}`;
    return `<span class="${className}"><small>${escapeHtml(stat.label)}</small><b title="${escapeHtml(stat.value)}">${escapeHtml(stat.value)}</b></span>`;
  }).join("");
}

function refreshMediaStats(): void {
  const node = document.querySelector<HTMLElement>("#media-preview .media-stats");
  if (node && mediaInfo) node.innerHTML = mediaStatsHtml(mediaInfo);
}

function fillOutputTemplate(template: string, values: Record<string, string>): string {
  return template.replace(/%\(([a-z_]+)(?:,[^)]*)?\)([0-9]*)([sd])/gi, (_match, key: string, pad: string, type: string) => {
    const value = values[key] ?? key;
    if (type === "d") {
      const number = Number(value) || 0;
      return pad ? String(number).padStart(Number(pad), "0") : String(number);
    }
    return value;
  });
}

function renderTemplatePreview(): void {
  const element = document.querySelector<HTMLElement>("#template-preview");
  if (!element) return;
  const input = document.querySelector("#output-template") as HTMLInputElement;
  const template = input.value.trim() || (isPlaylist()
    ? "%(playlist_title,playlist|Downloads)s/%(playlist_index)03d - %(title)s [%(id)s].%(ext)s"
    : "%(title)s [%(id)s].%(ext)s");
  const ext = selectedFormat === "audio"
    ? (document.querySelector("#audio-format") as HTMLSelectElement).value
    : selectedVideoContainer;
  const representative = mediaInfo ? representativeMedia(mediaInfo) : null;
  const info = representative as (MediaInfo & { id?: string }) | null;
  const title = mediaInfo?.title ?? info?.title ?? "Never Gonna Give You Up";
  const values: Record<string, string> = {
    title,
    id: info?.id ?? "dQw4w9WgXcQ",
    ext,
    uploader: mediaInfo?.uploader ?? info?.uploader ?? "Rick Astley",
    channel: mediaInfo?.channel ?? info?.channel ?? "Rick Astley",
    playlist_title: mediaInfo?.title ?? "My Playlist",
    playlist: mediaInfo?.title ?? "My Playlist",
    playlist_index: "1",
  };
  element.textContent = `Example: ${fillOutputTemplate(template, values)}`;
}

function updateSummary(): void {
  const quality = selectedQualityLabel();
  $("#summary-quality").textContent = quality;
  $("#summary-quality").setAttribute("title", quality);
  if (!mediaInfo) {
    $("#summary-media").textContent = "Not inspected";
    $("#summary-size").textContent = "Inspect first";
    $("#summary-readiness").textContent = getUrls().length ? "Ready to inspect" : "Add a link";
  } else {
    const count = mediaInfo.playlist_count ?? mediaInfo.entries?.length;
    $("#summary-media").textContent = isPlaylist() ? `${count ?? "?"} item playlist` : "Single video";
    const size = isPlaylist() && !activeTab().sizeEstimated
      ? { approximate: true }
      : estimateMediaSize(mediaInfo);
    $("#summary-size").textContent = size.bytes
      ? `${size.approximate ? "≈ " : ""}${formatBytes(size.bytes)}`
      : isPlaylist() ? "Not estimated" : "Calculated later";
    $("#summary-readiness").textContent = "Inspected";
  }
  const extras = [
    (document.querySelector("#subtitles") as HTMLInputElement)?.checked ? "Subtitles" : "",
    (document.querySelector("#metadata") as HTMLInputElement)?.checked ? "Metadata" : "",
    (document.querySelector("#thumbnail") as HTMLInputElement)?.checked ? "Artwork" : "",
    (document.querySelector("#sponsorblock") as HTMLInputElement)?.checked ? "SponsorBlock" : "",
  ].filter(Boolean);
  $("#summary-extras").textContent = extras.length ? extras.join(", ") : "None";
  refreshMediaStats();
  renderTemplatePreview();
  persistDefaults();
}

function toast(message: string, tone: "default" | "error" | "success" = "default"): void {
  const node = document.createElement("div");
  node.className = `toast ${tone}`;
  node.textContent = message;
  $("#toast-region").append(node);
  window.setTimeout(() => node.classList.add("show"), 10);
  window.setTimeout(() => {
    node.classList.remove("show");
    window.setTimeout(() => node.remove(), 240);
  }, 3600);
}

const MAX_LOG_ENTRIES = 400;

function appendLog(tab: DownloadTab, message: string, tone: LogTone = "default"): void {
  const text = message.trim();
  if (!text) return;
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  tab.log.push({ message: text, tone, time });
  if (tab.log.length > MAX_LOG_ENTRIES) tab.log.splice(0, tab.log.length - MAX_LOG_ENTRIES);
  if (tab.id === activeTabId) renderLog(tab);
}

function log(message: string, tone: LogTone = "default"): void {
  appendLog(activeTab(), message, tone);
}

function renderLog(tab: DownloadTab): void {
  const body = $("#log-body");
  const summary = $("#log-summary");
  if (!tab.log.length) {
    body.innerHTML = `<p class="log-empty">Activity from yt-dlp will appear here.</p>`;
    summary.textContent = "No activity yet";
    return;
  }
  const atBottom = body.scrollHeight - body.scrollTop - body.clientHeight < 48;
  body.innerHTML = tab.log
    .map((entry) => `<div class="log-line ${entry.tone}"><span class="log-time">${escapeHtml(entry.time)}</span><span class="log-text">${escapeHtml(entry.message)}</span></div>`)
    .join("");
  const errors = tab.log.filter((entry) => entry.tone === "error").length;
  summary.textContent = errors
    ? `${tab.log.length} lines · ${errors} error${errors === 1 ? "" : "s"}`
    : `${tab.log.length} lines`;
  if (atBottom) body.scrollTop = body.scrollHeight;
}

const HISTORY_KEY = "yt-dlp-ui.history";
let downloadHistory: HistoryEntry[] = loadHistory();

function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
  } catch {
    return [];
  }
}

function saveHistory(): void {
  downloadHistory = downloadHistory.slice(0, 100);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(downloadHistory));
}

function addHistoryEntry(tab: DownloadTab): void {
  if (!tab.completedPath) return;
  downloadHistory.unshift({
    title: tab.mediaInfo?.title ?? baseName(tab.completedPath),
    path: tab.completedPath,
    kind: tab.selectedFormat === "audio" ? "audio" : "video",
    status: tab.download.status,
    date: Date.now(),
  });
  saveHistory();
}

const DEFAULTS_KEY = "yt-dlp-ui.defaults";
const NON_DEFAULT_CONTROLS = new Set([
  "video-format", "audio-track", "available-subtitles", "playlist-items",
  "playlist-mode", "date-after", "date-before", "max-downloads",
]);

function loadDefaults(): Record<string, ControlValue> | null {
  try {
    const raw = localStorage.getItem(DEFAULTS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, ControlValue>) : null;
  } catch {
    return null;
  }
}

function persistDefaults(): void {
  const controls = captureControls();
  for (const id of NON_DEFAULT_CONTROLS) delete controls[id];
  localStorage.setItem(DEFAULTS_KEY, JSON.stringify(controls));
}

function applyStoredDefaults(): void {
  const defaults = loadDefaults();
  if (!defaults) return;
  for (const [id, stored] of Object.entries(defaults)) {
    if (NON_DEFAULT_CONTROLS.has(id)) continue;
    const control = document.getElementById(id);
    if (control instanceof HTMLInputElement && control.type === "checkbox") {
      if (stored.checked !== undefined) control.checked = stored.checked;
    } else if (control instanceof HTMLInputElement) {
      if (stored.value !== undefined) control.value = stored.value;
    } else if (control instanceof HTMLSelectElement && stored.value !== undefined) {
      if ([...control.options].some((option) => option.value === stored.value)) control.value = stored.value;
    }
  }
  const mediaType = (document.querySelector("#media-type") as HTMLSelectElement).value;
  selectedFormat = mediaType;
  const audioOnly = mediaType === "audio";
  const container = (document.querySelector("#container") as HTMLSelectElement).value;
  if (!audioOnly && ["mp4", "mkv", "webm"].includes(container)) selectedVideoContainer = container;
  configureOutputFormat(audioOnly);
  (document.querySelector("#video-format") as HTMLSelectElement).disabled = audioOnly;
  (document.querySelector("#audio-format") as HTMLSelectElement).disabled = !audioOnly;
  (document.querySelector("#audio-quality") as HTMLSelectElement).disabled = !audioOnly;
}

let setupActive = false;

function setToolStatus(status: DependencyStatus): void {
  dependencies = status;
  if (!settings.outputDir) {
    settings.outputDir = status.defaultDownloadDir;
  }
  destinationPath.textContent = settings.outputDir;
  destinationPath.previousElementSibling!.textContent = baseName(settings.outputDir) || "Downloads";

  const pill = $("#tool-status");
  const dot = pill.querySelector(".status-dot")!;
  const label = pill.querySelector("span:last-child")!;
  // While a first-run download is in flight, leave the pill showing setup progress.
  if (!setupActive) {
    dot.className = `status-dot ${status.ytDlp.found ? "ready" : "missing"}`;
    label.textContent = status.ytDlp.found ? "Tools ready" : "Setup needed";
  }
  [$("#yt-dot"), $("#ff-dot")].forEach((item) => (item.className = "status-dot"));
  $("#yt-dot").classList.add(status.ytDlp.found ? "ready" : "missing");
  $("#ff-dot").classList.add(status.ffmpeg.found ? "ready" : "missing");
  $("#yt-version").textContent = status.ytDlp.found
    ? `${cleanVersion(status.ytDlp.version)} · ${status.ytDlp.path}`
    : "Not found — choose the executable";
  $("#ff-version").textContent = status.ffmpeg.found
    ? cleanVersion(status.ffmpeg.version)
    : "Not found — high-quality merges may be unavailable";
}

async function checkTools(): Promise<void> {
  if (!isTauri()) {
    setToolStatus({
      ytDlp: { found: true, path: "Preview mode", version: "UI preview" },
      ffmpeg: { found: true, path: "Preview mode", version: "UI preview" },
      defaultDownloadDir: "/Users/you/Downloads",
    });
    return;
  }
  try {
    const status = await invoke<DependencyStatus>("check_dependencies", {
      ytDlpPath: settings.ytDlpPath || null,
    });
    setToolStatus(status);
  } catch (error) {
    toast(String(error), "error");
  }
}

function handleBinaryInstall(payload: BinaryInstallEvent): void {
  const pill = $("#tool-status");
  const dot = pill.querySelector(".status-dot")!;
  const label = pill.querySelector("span:last-child")!;
  const tool = payload.tool === "yt-dlp" ? "yt-dlp" : "ffmpeg";
  if (payload.kind === "downloading" || payload.kind === "extracting") {
    setupActive = true;
    dot.className = "status-dot checking";
    const verb = payload.kind === "extracting" ? "Unpacking" : "Downloading";
    const pct = payload.percent != null ? ` ${Math.round(payload.percent)}%` : "";
    label.textContent = `${verb} ${tool}${pct}`;
  } else if (payload.kind === "failed") {
    toast(`Could not set up ${tool}: ${payload.message ?? "download failed"}`, "error");
  }
}

async function handleBinariesReady(): Promise<void> {
  const wasInstalling = setupActive;
  setupActive = false;
  await checkTools();
  await refreshManagedVersions();
  if (wasInstalling && dependencies?.ytDlp.found) {
    toast("yt-dlp-ui is ready to go.", "success");
  }
}

let managedInstalled = false;

async function refreshManagedVersions(): Promise<void> {
  const target = $("#ytdlp-managed-version");
  const primary = $("#update-ytdlp") as HTMLButtonElement;
  const remove = $("#remove-binaries") as HTMLButtonElement;
  if (!isTauri()) {
    target.textContent = "Preview mode";
    return;
  }
  try {
    const status = await invoke<BinariesStatus>("binaries_status");
    managedInstalled = status.ytDlp.installed || status.ffmpeg.installed;
    if (status.ytDlp.installed) {
      target.textContent = status.ytDlp.version
        ? `Managed · yt-dlp ${status.ytDlp.version} · kept up to date`
        : "Managed automatically.";
      primary.textContent = "Update yt-dlp";
    } else {
      target.textContent = managedInstalled
        ? "ffmpeg managed. yt-dlp removed — using a system copy if available."
        : "Removed. Using system-installed tools if available.";
      primary.textContent = "Download tools";
    }
    remove.classList.toggle("hidden", !managedInstalled);
  } catch {
    /* leave the default copy in place */
  }
}

async function primaryBinaryAction(): Promise<void> {
  if (managedInstalled) {
    await updateManagedYtDlp();
  } else {
    await installManagedTools();
  }
}

async function runBinaryTask(
  button: HTMLButtonElement,
  busyLabel: string,
  task: () => Promise<void>,
): Promise<void> {
  const previous = button.textContent;
  button.disabled = true;
  button.textContent = busyLabel;
  try {
    await task();
    await refreshManagedVersions();
    await checkTools();
  } catch (error) {
    toast(String(error), "error");
  } finally {
    button.disabled = false;
    button.textContent = previous;
  }
}

async function updateManagedYtDlp(): Promise<void> {
  if (!isTauri()) return;
  await runBinaryTask($("#update-ytdlp") as HTMLButtonElement, "Updating…", async () => {
    const version = await invoke<string>("update_yt_dlp");
    toast(`yt-dlp updated to ${version}.`, "success");
  });
}

async function installManagedTools(): Promise<void> {
  if (!isTauri()) return;
  await runBinaryTask($("#update-ytdlp") as HTMLButtonElement, "Downloading…", async () => {
    await invoke("install_binaries");
    toast("Downloaded yt-dlp and ffmpeg.", "success");
  });
}

let removeArmed = false;
let removeArmTimer: number | undefined;

function resetRemoveButton(button: HTMLButtonElement): void {
  window.clearTimeout(removeArmTimer);
  removeArmed = false;
  button.classList.remove("armed");
  button.textContent = "Remove";
}

async function removeManagedTools(): Promise<void> {
  if (!isTauri()) return;
  const button = $("#remove-binaries") as HTMLButtonElement;
  // Two-step confirm on the button itself — no dialog permission needed.
  if (!removeArmed) {
    removeArmed = true;
    button.classList.add("armed");
    button.textContent = "Confirm remove?";
    window.clearTimeout(removeArmTimer);
    removeArmTimer = window.setTimeout(() => resetRemoveButton(button), 4000);
    return;
  }
  resetRemoveButton(button);
  await runBinaryTask(button, "Removing…", async () => {
    await invoke("remove_binaries");
    toast("Downloaded tools removed. Get them back anytime from Settings.", "success");
  });
}

function getUrls(): string[] {
  return urlsInput.value.split(/\s+/).map((url) => url.trim()).filter(Boolean);
}

function autosizeUrls(): void {
  urlsInput.style.height = "auto";
  urlsInput.style.height = `${Math.min(urlsInput.scrollHeight, 132)}px`;
}

function updateUrlHint(): void {
  const count = getUrls().length;
  const hint = $("#url-hint");
  if (count > 1) {
    hint.classList.remove("hidden");
    hint.textContent = `${count} links queued — inspection previews the first; download fetches all.`;
  } else {
    hint.classList.add("hidden");
    hint.textContent = "";
  }
}

function renderMedia(info: MediaInfo): void {
  const preview = $("#media-preview");
  const count = info.playlist_count ?? info.entries?.length;
  const source = info.uploader ?? info.channel ?? info.extractor_key ?? info.webpage_url_domain ?? "Media";
  const representative = representativeMedia(info);
  const thumbnail = mediaThumbnail(info);
  populateInspectionChoices(info);
  preview.classList.remove("is-empty", "loading");
  preview.innerHTML = `
    <div class="thumbnail ${thumbnail ? "has-image" : ""}">
      ${thumbnail ? `<img src="${escapeHtml(thumbnail)}" alt="" />` : icons.sparkle}
      ${representative.duration ? `<span>${formatDuration(representative.duration)}</span>` : ""}
    </div>
    <div class="preview-copy populated">
      <span class="preview-kicker">${count ? "Playlist found" : "Media found"}</span>
      <strong>${escapeHtml(info.title ?? "Untitled media")}</strong>
      <p>${escapeHtml(source)}${info.view_count ? ` · ${escapeHtml(formatCount(info.view_count))} views` : ""}</p>
      <div class="media-stats">${mediaStatsHtml(info)}</div>
    </div>
    <span class="inspection-check">✓</span>
  `;
  const thumbImg = preview.querySelector<HTMLImageElement>(".thumbnail img");
  if (thumbImg) {
    thumbImg.addEventListener("error", () => {
      const holder = thumbImg.closest(".thumbnail");
      if (!holder) return;
      holder.classList.remove("has-image");
      holder.innerHTML = `${icons.sparkle}${representative.duration ? `<span>${formatDuration(representative.duration)}</span>` : ""}`;
    }, { once: true });
  }
  const playlistFound = isPlaylist(info);
  $("#playlist-controls").classList.toggle("hidden", !playlistFound);
  $("#playlist-customization").classList.toggle("hidden", !playlistFound);
  if (!playlistFound) {
    (document.querySelector("#playlist-mode") as HTMLSelectElement).value = "single";
    $("#range-field").classList.add("hidden");
  } else if ((document.querySelector("#playlist-mode") as HTMLSelectElement).value === "single") {
    (document.querySelector("#playlist-mode") as HTMLSelectElement).value = "all";
  }
  syncEstimateButton(activeTab());
  renderPlaylistEstimation(activeTab());
  updateSummary();
}

function renderInspectionProgress(tab: DownloadTab): void {
  const preview = $("#media-preview");
  if (tab.inspectionKind === "inspect") {
    $("#playlist-estimation").classList.add("hidden");
    preview.className = "media-preview inspecting";
    preview.innerHTML = `
      <div class="preview-art inspection-art">${icons.spinner}</div>
      <div class="preview-copy inspection-copy">
        <span class="preview-kicker">Inspecting link</span>
        <strong>Checking what’s inside…</strong>
        <p>Reading the media details.</p>
      </div>
    `;
    return;
  }
  if (tab.mediaInfo) renderMedia(tab.mediaInfo);
}

function renderPlaylistEstimation(tab: DownloadTab): void {
  const panel = $("#playlist-estimation");
  if (!tab.inspecting || tab.inspectionKind !== "estimate" || !tab.mediaInfo) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  const { inspectionCurrent: current, inspectionTotal: total } = tab;
  const completed = total > 0 ? Math.max(0, current - 1) : 0;
  const percent = total > 0 ? completed / total * 100 : 0;
  const itemLabel = total > 0
    ? current > 0 ? `Analyzing item ${current} of ${total}` : `Preparing ${total} items`
    : "Preparing playlist…";
  panel.classList.remove("hidden");
  panel.innerHTML = `
    <span class="estimation-icon">${icons.calculator}</span>
    <div class="estimation-copy">
      <div class="estimation-heading"><strong>Estimating playlist size</strong><span>${itemLabel}</span></div>
      <div class="inspection-progress" role="progressbar" aria-label="Playlist size estimation progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}">
        <i style="width:${percent}%"></i>
      </div>
      <p>${total > 0 ? `${completed} of ${total} items analyzed` : "Finding playlist items…"}</p>
    </div>
  `;
}

function syncEstimateButton(tab: DownloadTab = activeTab()): void {
  const button = $("#estimate-size-button") as HTMLButtonElement;
  const estimating = tab.inspecting && tab.inspectionKind === "estimate";
  button.disabled = tab.inspecting;
  button.classList.toggle("loading", estimating);
  button.querySelector("span")!.textContent = estimating ? "Estimating" : "Estimate Size";
}

function inspectionRequest(tab: DownloadTab, url: string) {
  return {
    inspectionId: tab.inspectionId,
    url,
    ytDlpPath: settings.ytDlpPath || null,
    cookiesBrowser: settings.cookiesBrowser || null,
    cookiesProfile: settings.cookiesProfile || null,
    cookiesFile: settings.cookiesFile || null,
    proxy: settings.proxy || null,
    impersonate: settings.impersonate || null,
    format: "best",
    container: (document.querySelector("#container") as HTMLSelectElement).value,
  };
}

function handleInspectionProgress(event: InspectionProgressEvent): void {
  const tab = tabs.find((item) => item.inspectionId === event.inspectionId);
  if (!tab) return;
  tab.inspectionCurrent = event.current;
  tab.inspectionTotal = event.total;
  if (tab.id === activeTabId) renderInspectionProgress(tab);
}

async function inspectFirstUrl(): Promise<void> {
  const [url] = getUrls();
  if (!url) {
    toast("Paste a video or playlist URL first.", "error");
    urlsInput.focus();
    return;
  }
  if (!dependencies?.ytDlp.found && isTauri()) {
    toast("Choose your yt-dlp executable in Settings first.", "error");
    settingsDialog.showModal();
    return;
  }
  hideCookieAlert();
  const tab = activeTab();
  tab.url = url;
  resetDownloadView("Inspection updated. Ready for a new download.");
  const button = $("#inspect-button") as HTMLButtonElement;
  tab.inspecting = true;
  tab.inspectionKind = "inspect";
  tab.inspectionId = `inspection-${Date.now()}-${tab.id}`;
  tab.inspectionCurrent = 0;
  tab.inspectionTotal = 0;
  button.disabled = true;
  button.classList.add("loading");
  button.querySelector("svg")!.outerHTML = icons.spinner;
  button.querySelector("span")!.textContent = "Inspecting";
  renderInspectionProgress(tab);
  try {
    let inspected: MediaInfo;
    if (!isTauri()) {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      inspected = {
        _type: "playlist",
        title: "A beautifully organized playlist",
        uploader: "yt-dlp-ui preview",
        playlist_count: 12,
        entries: Array.from({ length: 12 }, () => ({ duration: 240 })),
      };
    } else {
      inspected = await invoke<MediaInfo>("inspect_url", {
        request: inspectionRequest(tab, url),
      });
    }
    tab.sizeEstimated = !isPlaylist(inspected);
    tab.mediaInfo = inspected;
    if (tab.id === activeTabId) {
      mediaInfo = inspected;
      renderMedia(inspected);
      tab.controls = captureControls();
    }
    renderTabs();
    log(`Inspected ${inspected.title ?? url}`);
  } catch (error) {
    if (tab.id === activeTabId) {
      if (tab.mediaInfo) renderMedia(tab.mediaInfo);
      else resetMediaPreview();
    }
    toast(String(error), "error");
    log(String(error), "error");
    maybePromptCookies(String(error));
  } finally {
    tab.inspecting = false;
    tab.inspectionId = null;
    if (tab.id === activeTabId) {
      button.disabled = false;
      button.classList.remove("loading");
      button.querySelector("svg")!.outerHTML = icons.search;
      button.querySelector("span")!.textContent = "Inspect";
      syncEstimateButton(tab);
    }
  }
}

async function estimatePlaylistSize(): Promise<void> {
  const tab = activeTab();
  const info = tab.mediaInfo;
  if (!info || !isPlaylist(info) || tab.inspecting) return;
  const url = tab.url || getUrls()[0];
  tab.inspecting = true;
  tab.inspectionKind = "estimate";
  tab.inspectionId = `estimate-${Date.now()}-${tab.id}`;
  tab.inspectionCurrent = 0;
  tab.inspectionTotal = info.playlist_count ?? info.entries?.length ?? 0;
  syncEstimateButton(tab);
  ($("#inspect-button") as HTMLButtonElement).disabled = true;
  renderInspectionProgress(tab);
  try {
    let enriched: MediaInfo;
    if (!isTauri()) {
      const total = tab.inspectionTotal || 12;
      for (let current = 1; current <= total; current += 1) {
        tab.inspectionCurrent = current;
        renderInspectionProgress(tab);
        await new Promise((resolve) => window.setTimeout(resolve, 80));
      }
      enriched = {
        ...info,
        entries: Array.from({ length: total }, () => ({ duration: 240, filesize_approx: 24_000_000 })),
      };
    } else {
      enriched = await invoke<MediaInfo>("estimate_playlist_size", {
        request: inspectionRequest(tab, url),
      });
    }
    tab.mediaInfo = enriched;
    tab.sizeEstimated = true;
    if (tab.id === activeTabId) {
      mediaInfo = enriched;
      renderMedia(enriched);
      tab.controls = captureControls();
    }
    toast("Playlist size estimated.", "success");
  } catch (error) {
    if (tab.id === activeTabId) renderMedia(info);
    toast(String(error), "error");
    log(String(error), "error");
    maybePromptCookies(String(error));
  } finally {
    tab.inspecting = false;
    tab.inspectionId = null;
    if (tab.id === activeTabId) {
      ($("#inspect-button") as HTMLButtonElement).disabled = false;
      syncEstimateButton(tab);
      renderPlaylistEstimation(tab);
    }
  }
}

function setProgress(percent: number, tab: DownloadTab = activeTab()): void {
  const normalized = Math.max(0, Math.min(100, percent));
  tab.download.progress = normalized;
  if (tab.id === activeTabId) renderDownloadView(tab);
  renderTabs();
}

function setDownloadState(
  state: DownloadStatus,
  title: string,
  detail: string,
  phase?: DownloadPhase,
  tab: DownloadTab = activeTab(),
): void {
  tab.download.status = state;
  tab.download.title = title;
  tab.download.detail = detail;
  tab.download.phase = phase;
  if (tab.id === activeTabId) renderDownloadView(tab);
  renderTabs();
}

function resetDownloadView(detail?: string): void {
  const tab = activeTab();
  if (tab.jobId) return;
  completedPath = null;
  tab.completedPath = null;
  tab.download.speed = "—";
  tab.download.eta = "—";
  tab.download.bytes = "Waiting for size information…";
  setProgress(0, tab);
  setDownloadState(
    "idle",
    "Ready to download",
    detail ?? (getUrls().length ? "Your new selection is ready." : "Add a link to begin."),
    undefined,
    tab,
  );
}

function resetMediaPreview(): void {
  const preview = $("#media-preview");
  preview.className = "media-preview is-empty";
  preview.innerHTML = `
    <div class="preview-art">
      <div class="preview-glow"></div>
      <span>${icons.sparkle}</span>
    </div>
    <div class="preview-copy">
      <span class="preview-kicker">Ready to inspect</span>
      <strong>${getUrls().length ? "A new link is waiting." : "Paste a link to see what’s inside."}</strong>
      <p>Inspection reveals type, duration, quality, and size.</p>
    </div>
  `;
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  const audio = document.querySelector("#audio-track") as HTMLSelectElement;
  video.innerHTML = `<option value="">Best available</option>`;
  video.options[0].dataset.shortLabel = "Best available";
  audio.innerHTML = `<option value="">Best / original audio</option>`;
  audio.options[0].dataset.shortLabel = "Best / original audio";
  audio.disabled = false;
}

function handleDownloadEvent(event: DownloadEvent): void {
  const tab = tabs.find((item) => item.jobId === event.jobId);
  if (!tab) return;
  switch (event.kind) {
    case "started":
      setDownloadState("running", "Starting download", "yt-dlp is preparing your media…", undefined, tab);
      appendLog(tab, event.message);
      break;
    case "progress": {
      const itemPercent = event.percent ?? 0;
      const itemIndex = Number(event.itemIndex);
      const itemCount = Number(event.itemCount);
      const overallPercent = Number.isFinite(itemIndex) && Number.isFinite(itemCount) && itemCount > 0
        ? ((itemIndex - 1) + itemPercent / 100) / itemCount * 100
        : itemPercent;
      setProgress(overallPercent, tab);
      const item = event.itemIndex && event.itemIndex !== "NA"
        ? `Item ${event.itemIndex}${event.itemCount && event.itemCount !== "NA" ? ` of ${event.itemCount}` : ""}`
        : "Downloading";
      const phase: DownloadPhase = event.phase === "audio" ? "audio" : "video";
      const phaseTitle = phase === "audio" ? "Downloading audio" : "Downloading video";
      const mediaTitle = event.title && event.title !== "NA" ? event.title : item;
      setDownloadState("running", phaseTitle, `${mediaTitle}${item !== "Downloading" ? ` · ${item}` : ""}`, phase, tab);
      tab.download.speed = event.speed && event.speed !== "NA" ? event.speed : "—";
      const etaSeconds = transferEtaSeconds(event);
      tab.download.eta = etaSeconds === null ? "Calculating…" : formatRemainingTime(etaSeconds);
      tab.download.bytes = event.downloadedBytes
        ? `${formatBytes(event.downloadedBytes)}${event.totalBytes ? ` of ${formatBytes(event.totalBytes)}` : " transferred"}${Number.isFinite(itemCount) ? ` · current item ${Math.round(itemPercent)}%` : ""}`
        : "Calculating transferred size…";
      if (tab.id === activeTabId) renderDownloadView(tab);
      break;
    }
    case "phase": {
      if (tab.selectedFormat === "audio") {
        setDownloadState("running", "Processing audio", event.title ?? "Creating the final audio file…", "audio", tab);
      } else {
        setDownloadState("running", "Merging", event.title ? `Combining tracks for ${event.title}…` : "Combining the selected video and audio tracks…", "merge", tab);
      }
      break;
    }
    case "file":
      if (event.path) {
        tab.completedPath = event.path;
        if (tab.id === activeTabId) completedPath = event.path;
      }
      appendLog(tab, `Saved ${event.path ? baseName(event.path) : "file"}`, "success");
      break;
    case "error-line":
      appendLog(tab, event.message, "error");
      maybePromptCookies(event.message);
      break;
    case "log":
      if (/\[Merger\]/.test(event.message)) {
        setDownloadState("running", "Merging", "Combining the selected video and audio tracks…", "merge", tab);
      } else if (/\[ExtractAudio\]/.test(event.message)) {
        setDownloadState("running", "Processing audio", "Converting the selected audio track…", "audio", tab);
      }
      if (/\[(download|Merger|ExtractAudio|Metadata|EmbedThumbnail)\]/.test(event.message)) appendLog(tab, event.message);
      break;
    case "completed":
      setProgress(100, tab);
      setDownloadState("complete", "Download complete", tab.completedPath ? baseName(tab.completedPath) : "Everything was saved successfully.", undefined, tab);
      finishDownload(tab);
      addHistoryEntry(tab);
      toast("Download complete.", "success");
      appendLog(tab, event.message, "success");
      break;
    case "partial":
      setDownloadState("partial", "Partially complete", event.message, undefined, tab);
      finishDownload(tab);
      addHistoryEntry(tab);
      toast(event.message, "error");
      appendLog(tab, event.message, "error");
      break;
    case "skipped":
      setDownloadState("skipped", "Already downloaded", "The existing file was left unchanged.", undefined, tab);
      finishDownload(tab);
      toast(event.message);
      appendLog(tab, event.message);
      break;
    case "failed":
      setDownloadState("failed", "Download stopped", event.message, undefined, tab);
      finishDownload(tab);
      toast(event.message, "error");
      appendLog(tab, event.message, "error");
      break;
    case "cancelled":
      if (tab.paused) {
        setDownloadState("paused", "Download paused", "Resume to continue from your partial files.", undefined, tab);
      } else {
        setDownloadState("idle", "Download cancelled", "Your partial files were left in place so you can resume.", undefined, tab);
      }
      finishDownload(tab);
      appendLog(tab, tab.paused ? "Download paused" : event.message);
      break;
  }
}

function finishDownload(tab: DownloadTab): void {
  tab.jobId = null;
  if (tab.id === activeTabId) {
    currentJobId = null;
    renderDownloadView(tab);
  }
  renderTabs();
}

function simulatePreviewDownload(tab: DownloadTab, jobId: string): void {
  let percent = 0;
  const timer = window.setInterval(() => {
    percent += 4;
    handleDownloadEvent({ jobId, kind: "progress", message: "Downloading", percent, downloadedBytes: percent * 1_200_000, totalBytes: 120_000_000, speed: "6.4 MiB/s", eta: `${Math.max(0, 25 - Math.floor(percent / 4))}s`, title: tab.mediaInfo?.title ?? "Preview download" });
    if (percent >= 100) {
      window.clearInterval(timer);
      handleDownloadEvent({ jobId, kind: "file", message: "File completed", path: `${settings.outputDir}/${tab.mediaInfo?.title ?? "Preview download"}.mp4` });
      handleDownloadEvent({ jobId, kind: "completed", message: "Download complete" });
    }
  }, 160);
}

async function startDownload(): Promise<void> {
  const tab = activeTab();
  const urls = getUrls();
  if (!urls.length) {
    toast("Paste at least one URL first.", "error");
    urlsInput.focus();
    return;
  }

  hideCookieAlert();
  saveActiveTab();
  if (!dependencies?.ytDlp.found && isTauri()) {
    toast("Choose your yt-dlp executable in Settings first.", "error");
    settingsDialog.showModal();
    return;
  }
  if (!settings.outputDir) {
    toast("Choose a destination folder.", "error");
    return;
  }

  const playlistMode = isPlaylist()
    ? (document.querySelector("#playlist-mode") as HTMLSelectElement).value
    : "single";
  const archivePath = (document.querySelector("#use-archive") as HTMLInputElement).checked
    ? `${settings.outputDir.replace(/[\\/]$/, "")}/.yt-dlp-ui-download-archive.txt`
    : null;
  const request = {
    jobId: null as string | null,
    urls,
    ytDlpPath: settings.ytDlpPath || null,
    outputDir: settings.outputDir,
    format: selectedFormat === "audio" ? "audio" : "custom",
    customFormat: selectedFormatExpression(),
    audioFormat: (document.querySelector("#audio-format") as HTMLSelectElement).value,
    audioQuality: (document.querySelector("#audio-quality") as HTMLSelectElement).value,
    container: (document.querySelector("#container") as HTMLSelectElement).value,
    remuxVideo: (document.querySelector("#remux-video") as HTMLInputElement).checked,
    outputTemplate: (document.querySelector("#output-template") as HTMLInputElement).value || null,
    filenameMode: (document.querySelector("#filename-mode") as HTMLSelectElement).value,
    trimFilenames: Number((document.querySelector("#trim-filenames") as HTMLInputElement).value) || null,
    overwriteMode: (document.querySelector("#overwrite-mode") as HTMLSelectElement).value,
    playlistMode,
    playlistItems: playlistMode === "range" ? (document.querySelector("#playlist-items") as HTMLInputElement).value : null,
    playlistOrder: (document.querySelector("#playlist-order") as HTMLSelectElement).value,
    dateAfter: (document.querySelector("#date-after") as HTMLInputElement).value.replaceAll("-", "") || null,
    dateBefore: (document.querySelector("#date-before") as HTMLInputElement).value.replaceAll("-", "") || null,
    maxDownloads: Number((document.querySelector("#max-downloads") as HTMLInputElement).value) || null,
    subtitles: (document.querySelector("#subtitles") as HTMLInputElement).checked,
    autoSubtitles: (document.querySelector("#auto-subtitles") as HTMLInputElement).checked,
    subtitleLanguages: (document.querySelector("#subtitle-languages") as HTMLInputElement).value,
    subtitleMode: (document.querySelector("#subtitle-mode") as HTMLSelectElement).value,
    subtitleFormat: (document.querySelector("#subtitle-format") as HTMLSelectElement).value,
    embedMetadata: (document.querySelector("#metadata") as HTMLInputElement).checked,
    embedThumbnail: (document.querySelector("#thumbnail") as HTMLInputElement).checked,
    sponsorblock: (document.querySelector("#sponsorblock") as HTMLInputElement).checked,
    sponsorblockCategories: (document.querySelector("#sponsorblock-categories") as HTMLInputElement).value,
    splitChapters: (document.querySelector("#split-chapters") as HTMLInputElement).checked,
    downloadStart: (document.querySelector("#download-start") as HTMLInputElement).value || null,
    downloadEnd: (document.querySelector("#download-end") as HTMLInputElement).value || null,
    cookiesBrowser: settings.cookiesBrowser || null,
    cookiesProfile: settings.cookiesProfile || null,
    cookiesFile: settings.cookiesFile || null,
    proxy: settings.proxy || null,
    limitRate: settings.limitRate || null,
    socketTimeout: settings.socketTimeout || null,
    impersonate: settings.impersonate || null,
    concurrentFragments: Number((document.querySelector("#fragments") as HTMLInputElement).value) || 4,
    archivePath,
    advancedArgs: (document.querySelector("#advanced-args") as HTMLInputElement).value || null,
  };

  tab.completedPath = null;
  completedPath = null;
  tab.paused = false;
  tab.log = [];
  tab.download.speed = "—";
  tab.download.eta = "—";
  tab.download.bytes = "Waiting for size information…";
  setProgress(0, tab);
  setDownloadState("running", "Preparing download", `${urls.length} link${urls.length === 1 ? "" : "s"} queued`, undefined, tab);
  const jobId = `${isTauri() ? "job" : "preview-job"}-${Date.now()}-${tab.id}`;
  tab.jobId = jobId;
  currentJobId = jobId;
  request.jobId = jobId;
  tab.lastRequest = { ...request };
  appendLog(tab, `Queued ${urls.length} link${urls.length === 1 ? "" : "s"} for download.`);
  renderDownloadView(tab);
  renderTabs();
  try {
    if (!isTauri()) {
      simulatePreviewDownload(tab, jobId);
    } else {
      await invoke<string>("start_download", { request });
    }
  } catch (error) {
    setDownloadState("failed", "Couldn’t start", String(error), undefined, tab);
    finishDownload(tab);
    toast(String(error), "error");
  }
}

async function resumeDownload(tab: DownloadTab): Promise<void> {
  const request = tab.lastRequest;
  if (!request) {
    void startDownload();
    return;
  }
  tab.paused = false;
  tab.download.speed = "—";
  tab.download.eta = "—";
  const jobId = `${isTauri() ? "job" : "preview-job"}-${Date.now()}-${tab.id}`;
  tab.jobId = jobId;
  tab.lastRequest = { ...request, jobId };
  if (tab.id === activeTabId) currentJobId = jobId;
  setDownloadState("running", "Resuming download", "Continuing from your partial files…", undefined, tab);
  appendLog(tab, "Resuming download…");
  renderDownloadView(tab);
  renderTabs();
  try {
    if (!isTauri()) {
      simulatePreviewDownload(tab, jobId);
    } else {
      await invoke<string>("start_download", { request: { ...request, jobId } });
    }
  } catch (error) {
    setDownloadState("failed", "Couldn’t resume", String(error), undefined, tab);
    finishDownload(tab);
    toast(String(error), "error");
  }
}

async function pauseActiveDownload(): Promise<void> {
  const tab = activeTab();
  if (!tab.jobId) return;
  const jobId = tab.jobId;
  tab.paused = true;
  if (!isTauri()) {
    handleDownloadEvent({ jobId, kind: "cancelled", message: "Download paused" });
    return;
  }
  try {
    await invoke("cancel_download", { jobId });
  } catch (error) {
    tab.paused = false;
    toast(String(error), "error");
  }
}

async function revealOutput(target: string | null, folder: string): Promise<void> {
  if (!isTauri()) {
    toast("Opening files is available in the desktop app.");
    return;
  }
  try {
    if (target) await revealItemInDir(target);
    else if (folder) await openPath(folder);
  } catch (error) {
    toast(String(error), "error");
  }
}

async function openFile(path: string | null): Promise<void> {
  if (!path) return;
  if (!isTauri()) {
    toast("Opening files is available in the desktop app.");
    return;
  }
  try {
    await openPath(path);
  } catch (error) {
    toast(String(error), "error");
  }
}

function formatHistoryDate(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.toLocaleDateString([], { month: "short", day: "numeric" })} · ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function renderHistory(): void {
  const list = $("#history-list");
  $("#clear-history").classList.toggle("hidden", !downloadHistory.length);
  if (!downloadHistory.length) {
    list.innerHTML = `<p class="history-empty">No downloads yet. Completed files will appear here.</p>`;
    return;
  }
  list.innerHTML = downloadHistory
    .map((entry, index) => `
      <div class="history-item ${entry.status}" data-index="${index}">
        <span class="history-icon">${entry.kind === "audio" ? icons.audio : icons.video}</span>
        <span class="history-copy">
          <strong title="${escapeHtml(entry.title)}">${escapeHtml(entry.title)}</strong>
          <small title="${escapeHtml(entry.path)}">${escapeHtml(entry.path)}</small>
        </span>
        <span class="history-meta">${escapeHtml(formatHistoryDate(entry.date))}</span>
        <span class="history-actions">
          <button class="icon-button" data-action="reveal" type="button" aria-label="Show in folder" title="Show in folder">${icons.reveal}</button>
          <button class="icon-button" data-action="open" type="button" aria-label="Open file" title="Open file">${icons.file}</button>
        </span>
      </div>`)
    .join("");
}

async function pruneMissingHistory(): Promise<boolean> {
  if (!isTauri() || !downloadHistory.length) return false;
  try {
    const exists = await invoke<boolean[]>("paths_exist", { paths: downloadHistory.map((entry) => entry.path) });
    const kept = downloadHistory.filter((_, index) => exists[index]);
    if (kept.length === downloadHistory.length) return false;
    downloadHistory = kept;
    saveHistory();
    return true;
  } catch {
    return false;
  }
}

function openHistoryDialog(): void {
  renderHistory();
  ($("#history-dialog") as HTMLDialogElement).showModal();
  // Drop entries whose files were deleted or moved, then refresh the list.
  void pruneMissingHistory().then((changed) => {
    if (changed) renderHistory();
  });
}

async function chooseDestination(): Promise<void> {
  if (!isTauri()) {
    settings.outputDir = "/Users/you/Downloads/yt-dlp-ui";
  } else {
    const selection = await open({ directory: true, multiple: false, defaultPath: settings.outputDir || undefined });
    if (typeof selection !== "string") return;
    settings.outputDir = selection;
  }
  destinationPath.textContent = settings.outputDir;
  destinationPath.previousElementSibling!.textContent = baseName(settings.outputDir);
  localStorage.setItem("yt-dlp-ui.settings", JSON.stringify(settings));
  resetDownloadView("Destination changed. Ready for a new download.");
}

async function chooseBinary(): Promise<void> {
  if (!isTauri()) {
    (document.querySelector("#yt-dlp-path") as HTMLInputElement).value = "/usr/local/bin/yt-dlp";
    return;
  }
  const selection = await open({ multiple: false, title: "Choose the yt-dlp executable" });
  if (typeof selection === "string") {
    (document.querySelector("#yt-dlp-path") as HTMLInputElement).value = selection;
  }
}

async function chooseCookiesFile(): Promise<void> {
  if (!isTauri()) {
    (document.querySelector("#settings-cookies-file") as HTMLInputElement).value = "/path/to/cookies.txt";
    return;
  }
  const selection = await open({ multiple: false, title: "Choose a Netscape cookies.txt file" });
  if (typeof selection === "string") {
    (document.querySelector("#settings-cookies-file") as HTMLInputElement).value = selection;
  }
}

function fillSettingsDialog(): void {
  (document.querySelector("#settings-theme") as HTMLSelectElement).value = settings.theme;
  (document.querySelector("#yt-dlp-path") as HTMLInputElement).value = settings.ytDlpPath;
  (document.querySelector("#settings-cookies-browser") as HTMLSelectElement).value = settings.cookiesBrowser;
  (document.querySelector("#settings-cookies-profile") as HTMLInputElement).value = settings.cookiesProfile;
  (document.querySelector("#settings-cookies-file") as HTMLInputElement).value = settings.cookiesFile;
  (document.querySelector("#settings-proxy") as HTMLInputElement).value = settings.proxy;
  (document.querySelector("#settings-limit-rate") as HTMLInputElement).value = settings.limitRate;
  (document.querySelector("#settings-socket-timeout") as HTMLInputElement).value = settings.socketTimeout ? String(settings.socketTimeout) : "";
  (document.querySelector("#settings-impersonate") as HTMLInputElement).value = settings.impersonate;
}

function openSettingsDialog(): void {
  fillSettingsDialog();
  void refreshManagedVersions();
  settingsDialog.showModal();
}

function updateFormatAccessNotice(): void {
  if (hasCookies()) hideCookieAlert();
  const copy = $("#format-access-copy");
  const button = $("#format-cookie-settings") as HTMLButtonElement;
  if (settings.cookiesFile) {
    copy.textContent = "Using a cookie file to reveal additional YouTube qualities and audio tracks.";
    button.textContent = "Change";
  } else if (settings.cookiesBrowser) {
    const browser = settings.cookiesBrowser.charAt(0).toLocaleUpperCase() + settings.cookiesBrowser.slice(1);
    copy.textContent = `Using ${browser} cookies to reveal additional YouTube qualities and audio tracks.`;
    button.textContent = "Change";
  } else {
    copy.textContent = "Missing qualities or dubbed audio? Browser cookies can reveal more YouTube formats.";
    button.textContent = "Cookie settings";
  }
}

function openCookieSettings(): void {
  openSettingsDialog();
  window.setTimeout(() => (document.querySelector("#settings-cookies-browser") as HTMLSelectElement).focus(), 0);
}

function configureOutputFormat(audioOnly: boolean): void {
  const output = document.querySelector("#container") as HTMLSelectElement;
  const audioFormat = document.querySelector("#audio-format") as HTMLSelectElement;
  if (audioOnly) {
    output.innerHTML = `<option value="mp3">MP3</option><option value="m4a">M4A</option><option value="opus">Opus</option><option value="flac">FLAC</option><option value="wav">WAV</option><option value="aac">AAC</option>`;
    output.value = audioFormat.value;
  } else {
    output.innerHTML = `<option value="mp4">MP4</option><option value="mkv">MKV</option><option value="webm">WebM</option>`;
    output.value = selectedVideoContainer;
  }
}

async function saveSettings(): Promise<void> {
  settings.theme = (document.querySelector("#settings-theme") as HTMLSelectElement).value as ThemePreference;
  settings.ytDlpPath = (document.querySelector("#yt-dlp-path") as HTMLInputElement).value.trim();
  settings.cookiesBrowser = (document.querySelector("#settings-cookies-browser") as HTMLSelectElement).value;
  settings.cookiesProfile = (document.querySelector("#settings-cookies-profile") as HTMLInputElement).value.trim();
  settings.cookiesFile = (document.querySelector("#settings-cookies-file") as HTMLInputElement).value.trim();
  settings.proxy = (document.querySelector("#settings-proxy") as HTMLInputElement).value.trim();
  settings.limitRate = (document.querySelector("#settings-limit-rate") as HTMLInputElement).value.trim();
  settings.socketTimeout = Number((document.querySelector("#settings-socket-timeout") as HTMLInputElement).value) || 0;
  settings.impersonate = (document.querySelector("#settings-impersonate") as HTMLInputElement).value.trim();
  localStorage.setItem("yt-dlp-ui.settings", JSON.stringify(settings));
  applyTheme(settings.theme);
  updateFormatAccessNotice();
  await checkTools();
  toast("Settings saved.", "success");
}

function confirmUpdate(version: string, notes: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = $("#update-dialog") as HTMLDialogElement;
    const installButton = $("#update-install") as HTMLButtonElement;
    const laterButton = $("#update-later") as HTMLButtonElement;
    const notesEl = $("#update-dialog-notes");
    $("#update-dialog-lead").textContent = `yt-dlp-ui ${version} is available. Download, install, and restart now?`;
    notesEl.textContent = notes.trim();
    notesEl.classList.toggle("hidden", !notes.trim());
    const finish = (accepted: boolean) => {
      installButton.removeEventListener("click", onInstall);
      laterButton.removeEventListener("click", onLater);
      dialog.removeEventListener("cancel", onCancel);
      dialog.close();
      resolve(accepted);
    };
    const onInstall = () => finish(true);
    const onLater = () => finish(false);
    const onCancel = () => finish(false);
    installButton.addEventListener("click", onInstall);
    laterButton.addEventListener("click", onLater);
    dialog.addEventListener("cancel", onCancel);
    dialog.showModal();
  });
}

async function checkForUpdates(interactive = true): Promise<void> {
  if (checkingForUpdates) return;
  const button = $("#check-updates") as HTMLButtonElement;
  const status = $("#update-status");

  if (!isTauri()) {
    status.textContent = "Updates are available in the installed desktop app.";
    if (interactive) toast("Update checks are available in the desktop app.");
    return;
  }

  checkingForUpdates = true;
  button.disabled = true;
  button.textContent = "Checking…";
  status.textContent = "Checking GitHub Releases…";

  try {
    const update = await check({ timeout: 15_000 });
    if (!update) {
      const version = await getVersion();
      status.textContent = `Version ${version} is up to date.`;
      if (interactive) toast("You’re up to date.", "success");
      return;
    }

    status.textContent = `Version ${update.version} is available.`;
    const accepted = await confirmUpdate(update.version, update.body ?? "");
    if (!accepted) {
      await update.close();
      status.textContent = `Version ${update.version} is available when you’re ready.`;
      return;
    }

    let downloaded = 0;
    let total = 0;
    await update.downloadAndInstall((event) => {
      if (event.event === "Started") {
        total = event.data.contentLength ?? 0;
        status.textContent = "Downloading update…";
      } else if (event.event === "Progress") {
        downloaded += event.data.chunkLength;
        status.textContent = total > 0
          ? `Downloading update… ${Math.min(100, Math.round((downloaded / total) * 100))}%`
          : "Downloading update…";
      } else {
        status.textContent = "Installing update…";
      }
    });
    status.textContent = "Update installed. Restarting…";
    await relaunch();
  } catch (error) {
    status.textContent = "Could not check for updates.";
    if (interactive) toast(`Update failed: ${String(error)}`, "error");
  } finally {
    checkingForUpdates = false;
    button.disabled = false;
    button.textContent = "Check for updates";
  }
}

$("#media-type").addEventListener("change", (event) => {
  selectedFormat = (event.currentTarget as HTMLSelectElement).value;
  const audioOnly = selectedFormat === "audio";
  const video = document.querySelector("#video-format") as HTMLSelectElement;
  const audio = document.querySelector("#audio-track") as HTMLSelectElement;
  video.disabled = audioOnly;
  audio.disabled = !audioOnly && video.selectedOptions[0]?.dataset.hasAudio === "true";
  configureOutputFormat(audioOnly);
  (document.querySelector("#audio-format") as HTMLSelectElement).disabled = !audioOnly;
  (document.querySelector("#audio-quality") as HTMLSelectElement).disabled = !audioOnly;
  resetDownloadView("Format changed. Ready for a new download.");
  updateSummary();
});

$("#video-format").addEventListener("change", (event) => {
  const select = event.currentTarget as HTMLSelectElement;
  (document.querySelector("#audio-track") as HTMLSelectElement).disabled = select.selectedOptions[0]?.dataset.hasAudio === "true";
  resetDownloadView("Video quality changed.");
  updateSummary();
});

$("#audio-track").addEventListener("change", () => {
  resetDownloadView("Audio track changed.");
  updateSummary();
});

$("#playlist-mode").addEventListener("change", (event) => {
  const value = (event.currentTarget as HTMLSelectElement).value;
  $("#range-field").classList.toggle("hidden", value !== "range");
  resetDownloadView("Playlist selection changed.");
  updateSummary();
});
$("#inspect-button").addEventListener("click", inspectFirstUrl);
$("#estimate-size-button").addEventListener("click", estimatePlaylistSize);
$("#download-button").addEventListener("click", startDownload);
$("#destination").addEventListener("click", chooseDestination);
$("#choose-binary").addEventListener("click", chooseBinary);
$("#choose-cookies").addEventListener("click", chooseCookiesFile);
$("#save-settings").addEventListener("click", saveSettings);
$("#check-updates").addEventListener("click", () => void checkForUpdates());
$("#update-ytdlp").addEventListener("click", () => void primaryBinaryAction());
$("#remove-binaries").addEventListener("click", () => void removeManagedTools());
$("#format-cookie-settings").addEventListener("click", openCookieSettings);
$("#settings-button").addEventListener("click", openSettingsDialog);
$("#tool-status").addEventListener("click", openSettingsDialog);
$("#history-button").addEventListener("click", openHistoryDialog);
$("#close-history").addEventListener("click", () => ($("#history-dialog") as HTMLDialogElement).close());
$("#clear-history").addEventListener("click", () => {
  downloadHistory = [];
  saveHistory();
  renderHistory();
});
$("#history-list").addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
  const item = (event.target as HTMLElement).closest<HTMLElement>(".history-item");
  if (!item?.dataset.index) return;
  const entry = downloadHistory[Number(item.dataset.index)];
  if (!entry) return;
  if (button?.dataset.action === "open") void openFile(entry.path);
  else void revealOutput(entry.path, settings.outputDir);
});
$("#resume-button").addEventListener("click", () => void resumeDownload(activeTab()));
$("#pause-button").addEventListener("click", () => void pauseActiveDownload());
$("#download-hint-action").addEventListener("click", openCookieSettings);
$("#cookie-alert-action").addEventListener("click", () => {
  hideCookieAlert();
  openCookieSettings();
});
$("#cookie-alert-dismiss").addEventListener("click", hideCookieAlert);
$("#reveal-button").addEventListener("click", () => void revealOutput(activeTab().completedPath, settings.outputDir));
$("#open-file-button").addEventListener("click", () => void openFile(activeTab().completedPath));
$("#cancel-button").addEventListener("click", async () => {
  const tab = activeTab();
  if (!tab.jobId) return;
  const jobId = tab.jobId;
  if (!isTauri()) {
    handleDownloadEvent({ jobId, kind: "cancelled", message: "Download cancelled" });
    return;
  }
  try {
    await invoke("cancel_download", { jobId });
  } catch (error) {
    toast(String(error), "error");
  }
});
$("#add-download-tab").addEventListener("click", addDownloadTab);
$("#download-tabs").addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const item = target.closest<HTMLElement>(".download-tab-item");
  if (!item?.dataset.tabId) return;
  if (target.closest(".close-tab-button")) closeDownloadTab(item.dataset.tabId);
  else switchTab(item.dataset.tabId);
});
$("#download-state").addEventListener("dblclick", () => {
  if (!settings.outputDir && !activeTab().completedPath) return;
  void revealOutput(activeTab().completedPath, settings.outputDir);
});
urlsInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    void inspectFirstUrl();
  }
});
urlsInput.addEventListener("paste", () => {
  window.setTimeout(() => {
    autosizeUrls();
    updateUrlHint();
    activeTab().url = urlsInput.value.trim();
    if (getUrls().length === 1) void inspectFirstUrl();
  }, 0);
});
urlsInput.addEventListener("input", () => {
  autosizeUrls();
  updateUrlHint();
  activeTab().url = urlsInput.value.trim();
  mediaInfo = null;
  activeTab().mediaInfo = null;
  activeTab().sizeEstimated = false;
  $("#playlist-controls").classList.add("hidden");
  $("#range-field").classList.add("hidden");
  resetMediaPreview();
  resetDownloadView("Link changed. Inspect it when ready.");
  updateSummary();
  renderTabs();
});
document.querySelectorAll<HTMLInputElement>(".extras input[type='checkbox']").forEach((input) => {
  input.addEventListener("change", () => {
    resetDownloadView("Download options changed.");
    updateSummary();
  });
});
$("#container").addEventListener("change", () => {
  const value = (document.querySelector("#container") as HTMLSelectElement).value;
  if (selectedFormat === "audio") {
    (document.querySelector("#audio-format") as HTMLSelectElement).value = value;
  } else {
    selectedVideoContainer = value;
  }
  resetDownloadView("Format changed. Ready for a new download.");
  updateSummary();
});
document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("#subtitle-languages, #fragments, #advanced-args, #playlist-items, #audio-format, #audio-quality, #overwrite-mode, #filename-mode, #trim-filenames, #output-template, #subtitle-mode, #subtitle-format, #download-start, #download-end, #sponsorblock-categories, #playlist-order, #date-after, #date-before, #max-downloads").forEach((control) => {
  control.addEventListener("change", () => {
    resetDownloadView("Download options changed.");
    updateSummary();
  });
});
$("#subtitle-languages").addEventListener("input", (event) => {
  const languages = (event.currentTarget as HTMLInputElement).value.trim();
  if (!languages) return;

  // A language filter is an affirmative request for captions. Enable both
  // sources so creator subtitles are preferred and automatic captions remain
  // available when the requested language has no creator-provided track.
  (document.querySelector("#subtitles") as HTMLInputElement).checked = true;
  (document.querySelector("#auto-subtitles") as HTMLInputElement).checked = true;
  resetDownloadView("Subtitle languages selected.");
  updateSummary();
});
$("#available-subtitles").addEventListener("change", (event) => {
  const select = event.currentTarget as HTMLSelectElement;
  const option = select.selectedOptions[0];
  if (!select.value) return;
  (document.querySelector("#subtitle-languages") as HTMLInputElement).value = select.value;
  const automatic = option.dataset.auto === "true";
  (document.querySelector(automatic ? "#auto-subtitles" : "#subtitles") as HTMLInputElement).checked = true;
  resetDownloadView("Subtitle selection changed.");
  updateSummary();
});
document.querySelectorAll<HTMLInputElement>("#remux-video, #split-chapters").forEach((control) => {
  control.addEventListener("change", () => resetDownloadView("Download options changed."));
});

async function initialize(): Promise<void> {
  (document.querySelector("#audio-format") as HTMLSelectElement).disabled = selectedFormat !== "audio";
  (document.querySelector("#audio-quality") as HTMLSelectElement).disabled = selectedFormat !== "audio";
  autosizeUrls();
  updateUrlHint();
  updateFormatAccessNotice();
  updateSummary();
  if (isTauri()) {
    await listen<InspectionProgressEvent>("inspection-progress", ({ payload }) => handleInspectionProgress(payload));
    await listen<DownloadEvent>("download-event", ({ payload }) => handleDownloadEvent(payload));
    await listen<BinaryInstallEvent>("binary-install", ({ payload }) => handleBinaryInstall(payload));
    await listen("binaries-ready", () => void handleBinariesReady());
  }
  await checkTools();
  if (isTauri()) {
    const version = await getVersion();
    $("#update-status").textContent = `Version ${version}. Updates are checked automatically.`;
    window.setTimeout(() => void checkForUpdates(false), 1_500);
  } else {
    $("#update-status").textContent = "Updates are available in the installed desktop app.";
  }
}

void initialize();
