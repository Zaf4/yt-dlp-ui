use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    env,
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};
use tauri::{Emitter, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, BufReader},
    process::Command,
    sync::{mpsc, watch, Mutex},
};

mod binaries;

#[derive(Default)]
struct AppState {
    jobs: Mutex<HashMap<String, watch::Sender<bool>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolStatus {
    found: bool,
    path: Option<String>,
    version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DependencyStatus {
    yt_dlp: ToolStatus,
    ffmpeg: ToolStatus,
    default_download_dir: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InspectRequest {
    inspection_id: String,
    url: String,
    yt_dlp_path: Option<String>,
    cookies_browser: Option<String>,
    cookies_profile: Option<String>,
    cookies_file: Option<String>,
    proxy: Option<String>,
    impersonate: Option<String>,
    format: String,
    container: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectionProgressEvent {
    inspection_id: String,
    current: u64,
    total: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DownloadRequest {
    job_id: Option<String>,
    urls: Vec<String>,
    yt_dlp_path: Option<String>,
    output_dir: String,
    format: String,
    custom_format: Option<String>,
    audio_format: String,
    audio_quality: String,
    container: String,
    remux_video: bool,
    output_template: Option<String>,
    filename_mode: String,
    trim_filenames: Option<u16>,
    overwrite_mode: String,
    playlist_mode: String,
    playlist_items: Option<String>,
    playlist_order: String,
    date_after: Option<String>,
    date_before: Option<String>,
    max_downloads: Option<u32>,
    subtitles: bool,
    auto_subtitles: bool,
    subtitle_languages: String,
    subtitle_mode: String,
    subtitle_format: String,
    embed_metadata: bool,
    embed_thumbnail: bool,
    sponsorblock: bool,
    sponsorblock_categories: String,
    split_chapters: bool,
    download_start: Option<String>,
    download_end: Option<String>,
    cookies_browser: Option<String>,
    cookies_profile: Option<String>,
    cookies_file: Option<String>,
    proxy: Option<String>,
    limit_rate: Option<String>,
    socket_timeout: Option<u32>,
    impersonate: Option<String>,
    concurrent_fragments: u8,
    archive_path: Option<String>,
    advanced_args: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadEvent {
    job_id: String,
    kind: String,
    message: String,
    phase: Option<String>,
    percent: Option<f64>,
    downloaded_bytes: Option<f64>,
    total_bytes: Option<f64>,
    speed: Option<String>,
    speed_bytes_per_second: Option<f64>,
    eta: Option<String>,
    item_index: Option<String>,
    item_count: Option<String>,
    title: Option<String>,
    path: Option<String>,
}

fn tool_missing() -> ToolStatus {
    ToolStatus {
        found: false,
        path: None,
        version: None,
    }
}

fn executable_names(name: &str) -> Vec<String> {
    if cfg!(windows) {
        vec![format!("{name}.exe"), name.to_string()]
    } else {
        vec![name.to_string()]
    }
}

fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let path_var = env::var_os("PATH")?;
    for directory in env::split_paths(&path_var) {
        for executable in executable_names(name) {
            let candidate = directory.join(executable);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

fn common_candidates(name: &str) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    let names = executable_names(name);
    let home = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);

    if let Some(home) = &home {
        for executable in &names {
            paths.push(home.join(".local/bin").join(executable));
            paths.push(home.join("bin").join(executable));
            paths.push(home.join("scoop/shims").join(executable));
            paths.push(home.join("AppData/Roaming/Python/Scripts").join(executable));
        }
        if name == "yt-dlp" {
            for version in ["3.9", "3.10", "3.11", "3.12", "3.13", "3.14"] {
                paths.push(
                    home.join(format!("Library/Python/{version}/bin"))
                        .join("yt-dlp"),
                );
            }
        }
    }

    for base in [
        "/opt/homebrew/bin",
        "/usr/local/bin",
        "/usr/bin",
        "C:\\ProgramData\\chocolatey\\bin",
    ] {
        for executable in &names {
            paths.push(PathBuf::from(base).join(executable));
        }
    }
    paths
}

/// Resolution order: explicit override → app-managed copy → PATH → common dirs.
fn resolve_executable(
    name: &str,
    preferred: Option<&str>,
    managed_dir: Option<&Path>,
) -> Option<PathBuf> {
    if let Some(preferred) = preferred.filter(|value| !value.trim().is_empty()) {
        let path = PathBuf::from(preferred.trim());
        if is_executable_file(&path) {
            return Some(path);
        }
    }
    if let Some(dir) = managed_dir {
        for executable in executable_names(name) {
            let candidate = dir.join(executable);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }
    find_on_path(name).or_else(|| {
        common_candidates(name)
            .into_iter()
            .find(|path| is_executable_file(path))
    })
}

async fn probe_tool(name: &str, preferred: Option<&str>, managed_dir: Option<&Path>) -> ToolStatus {
    let Some(path) = resolve_executable(name, preferred, managed_dir) else {
        return tool_missing();
    };
    let version_arg = if name == "ffmpeg" {
        "-version"
    } else {
        "--version"
    };
    match Command::new(&path).arg(version_arg).output().await {
        Ok(output) if output.status.success() => {
            let text = String::from_utf8_lossy(&output.stdout);
            let version = text
                .lines()
                .next()
                .unwrap_or("Installed")
                .trim()
                .to_string();
            ToolStatus {
                found: true,
                path: Some(path.to_string_lossy().into_owned()),
                version: Some(version),
            }
        }
        _ => tool_missing(),
    }
}

fn default_download_dir() -> String {
    let home = env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    home.join("Downloads").to_string_lossy().into_owned()
}

#[tauri::command]
async fn check_dependencies(
    app: tauri::AppHandle,
    yt_dlp_path: Option<String>,
) -> DependencyStatus {
    let managed = binaries::bin_dir(&app).ok();
    let managed = managed.as_deref();
    let (yt_dlp, ffmpeg) = tokio::join!(
        probe_tool("yt-dlp", yt_dlp_path.as_deref(), managed),
        probe_tool("ffmpeg", None, managed)
    );
    DependencyStatus {
        yt_dlp,
        ffmpeg,
        default_download_dir: default_download_dir(),
    }
}

#[tauri::command]
async fn inspect_url(
    app: tauri::AppHandle,
    request: InspectRequest,
) -> Result<serde_json::Value, String> {
    let managed = binaries::bin_dir(&app).ok();
    let path = resolve_executable("yt-dlp", request.yt_dlp_path.as_deref(), managed.as_deref())
        .ok_or_else(|| {
            "yt-dlp could not be found. Choose its executable in Settings.".to_string()
        })?;
    inspect_metadata(&app, &path, &request, true).await
}

#[tauri::command]
async fn estimate_playlist_size(
    app: tauri::AppHandle,
    request: InspectRequest,
) -> Result<serde_json::Value, String> {
    let managed = binaries::bin_dir(&app).ok();
    let path = resolve_executable("yt-dlp", request.yt_dlp_path.as_deref(), managed.as_deref())
        .ok_or_else(|| {
            "yt-dlp could not be found. Choose its executable in Settings.".to_string()
        })?;
    inspect_metadata(&app, &path, &request, false).await
}

async fn inspect_metadata(
    app: &tauri::AppHandle,
    path: &Path,
    request: &InspectRequest,
    flat_playlist: bool,
) -> Result<serde_json::Value, String> {
    let mut command = Command::new(path);
    command.args(inspection_args(flat_playlist));
    add_access_args(
        &mut command,
        request.cookies_browser.as_deref(),
        request.cookies_profile.as_deref(),
        request.cookies_file.as_deref(),
        request.proxy.as_deref(),
        request.impersonate.as_deref(),
    );
    command.args(format_args(&request.format, &request.container));
    command.arg("--").arg(request.url.trim());
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| format!("Could not start yt-dlp: {error}"))?;

    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Could not read yt-dlp metadata.".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Could not read yt-dlp progress.".to_string())?;
    let stdout_task = tokio::spawn(async move {
        let mut bytes = Vec::new();
        stdout.read_to_end(&mut bytes).await.map(|_| bytes)
    });
    let mut stderr_lines = BufReader::new(stderr).lines();
    let mut error_output = String::new();
    while let Some(line) = stderr_lines
        .next_line()
        .await
        .map_err(|error| format!("Could not read yt-dlp progress: {error}"))?
    {
        if let Some((current, total)) = parse_inspection_progress(&line) {
            let _ = app.emit(
                "inspection-progress",
                InspectionProgressEvent {
                    inspection_id: request.inspection_id.clone(),
                    current,
                    total,
                },
            );
        }
        error_output.push_str(&line);
        error_output.push('\n');
    }
    let status = child
        .wait()
        .await
        .map_err(|error| format!("Could not wait for yt-dlp: {error}"))?;
    let output = stdout_task
        .await
        .map_err(|error| format!("Could not join yt-dlp metadata reader: {error}"))?
        .map_err(|error| format!("Could not read yt-dlp metadata: {error}"))?;
    if !status.success() {
        let message = error_output.trim().to_string();
        return Err(if message.is_empty() {
            "yt-dlp could not inspect this URL.".to_string()
        } else {
            message
        });
    }
    serde_json::from_slice(&output)
        .map_err(|error| format!("yt-dlp returned invalid metadata: {error}"))
}

fn inspection_args(flat_playlist: bool) -> Vec<&'static str> {
    let mut args = vec![
        "--dump-single-json",
        "--skip-download",
        "--no-warnings",
        "--no-color",
        "--verbose",
    ];
    if flat_playlist {
        args.push("--flat-playlist");
    }
    args
}

fn parse_inspection_progress(line: &str) -> Option<(u64, u64)> {
    if let Some(value) = line.strip_prefix("[download] Downloading item ") {
        let (current, total) = value.split_once(" of ")?;
        return Some((current.trim().parse().ok()?, total.trim().parse().ok()?));
    }
    let value = line.split(": Downloading ").nth(1)?;
    let (selected, total) = value.split_once(" items of ")?;
    let selected: u64 = selected.trim().parse().ok()?;
    let total: u64 = total.trim().parse().ok()?;
    Some((0, selected.min(total)))
}

fn parse_advanced_args(value: Option<&str>) -> Result<Vec<String>, String> {
    let Some(value) = value.filter(|value| !value.trim().is_empty()) else {
        return Ok(Vec::new());
    };
    let args = shell_words::split(value).map_err(|error| format!("Advanced arguments: {error}"))?;
    const BLOCKED: &[&str] = &[
        "--exec",
        "--exec-before-download",
        "--progress-template",
        "--newline",
        "--no-newline",
        "--progress",
        "--no-progress",
        "--quiet",
        "-q",
        "--simulate",
        "-s",
        "--skip-download",
        "--print",
        "-O",
        "--print-to-file",
        "--dump-json",
        "--dump-single-json",
        "-j",
        "-J",
    ];
    if let Some(argument) = args.iter().find(|argument| {
        let name = argument.split('=').next().unwrap_or(argument);
        BLOCKED.contains(&name)
    }) {
        return Err(format!(
            "{argument} is managed or blocked by yt-dlp-ui and cannot be used as an advanced argument."
        ));
    }
    Ok(args)
}

fn format_args(preset: &str, container: &str) -> Vec<String> {
    let mut args = match preset {
        "1080" => vec!["-f".into(), "bv*[height<=1080]+ba/b[height<=1080]".into()],
        "720" => vec!["-f".into(), "bv*[height<=720]+ba/b[height<=720]".into()],
        "480" => vec!["-f".into(), "bv*[height<=480]+ba/b[height<=480]".into()],
        "audio-mp3" => vec![
            "-x".into(),
            "--audio-format".into(),
            "mp3".into(),
            "--audio-quality".into(),
            "0".into(),
        ],
        "audio-m4a" => vec![
            "-x".into(),
            "--audio-format".into(),
            "m4a".into(),
            "--audio-quality".into(),
            "0".into(),
        ],
        _ => vec!["-f".into(), "bv*+ba/b".into()],
    };
    if !preset.starts_with("audio-") && ["mp4", "mkv", "webm"].contains(&container) {
        args.extend(["--merge-output-format".into(), container.into()]);
    }
    args
}

fn add_access_args(
    command: &mut Command,
    cookies_browser: Option<&str>,
    cookies_profile: Option<&str>,
    cookies_file: Option<&str>,
    proxy: Option<&str>,
    impersonate: Option<&str>,
) {
    if let Some(file) = cookies_file.filter(|value| !value.trim().is_empty()) {
        command.args(["--cookies", file.trim()]);
    } else if let Some(browser) = cookies_browser.filter(|value| !value.trim().is_empty()) {
        let browser = match cookies_profile.filter(|value| !value.trim().is_empty()) {
            Some(profile) => format!("{}:{}", browser.trim(), profile.trim()),
            None => browser.trim().to_string(),
        };
        command.args(["--cookies-from-browser", &browser]);
    }
    if let Some(proxy) = proxy.filter(|value| !value.trim().is_empty()) {
        command.args(["--proxy", proxy.trim()]);
    }
    if let Some(client) = impersonate.filter(|value| !value.trim().is_empty()) {
        command.args(["--impersonate", client.trim()]);
    }
}

fn append_access_args(args: &mut Vec<String>, request: &DownloadRequest) {
    if let Some(file) = request
        .cookies_file
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        args.extend(["--cookies".into(), file.trim().into()]);
    } else if let Some(browser) = request
        .cookies_browser
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        let browser = match request
            .cookies_profile
            .as_deref()
            .filter(|value| !value.trim().is_empty())
        {
            Some(profile) => format!("{}:{}", browser.trim(), profile.trim()),
            None => browser.trim().to_string(),
        };
        args.extend(["--cookies-from-browser".into(), browser]);
    }
    if let Some(proxy) = request.proxy.as_deref().filter(|value| !value.trim().is_empty()) {
        args.extend(["--proxy".into(), proxy.trim().into()]);
    }
    if let Some(rate) = request
        .limit_rate
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        args.extend(["--limit-rate".into(), rate.trim().into()]);
    }
    if let Some(timeout) = request.socket_timeout.filter(|value| *value > 0) {
        args.extend(["--socket-timeout".into(), timeout.to_string()]);
    }
    if let Some(client) = request
        .impersonate
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        args.extend(["--impersonate".into(), client.trim().into()]);
    }
}

fn build_download_args(request: &DownloadRequest) -> Result<Vec<String>, String> {
    if request.urls.is_empty() {
        return Err("Add at least one URL.".to_string());
    }
    if request.output_dir.trim().is_empty() {
        return Err("Choose a download folder.".to_string());
    }
    let mut args = vec![
        "--newline".into(),
        "--no-color".into(),
        // Force atomic saves: yt-dlp writes to a `.part` file and only renames
        // it to the final name once the download finishes. Passing `--part`
        // explicitly guarantees this even if the user's yt-dlp config sets
        // `--no-part`, so a cancelled or failed download never leaves a
        // truncated file at the final path.
        "--part".into(),
        // `--print after_move:...` enables yt-dlp's quiet mode. Explicitly
        // restore progress output so the structured progress template is
        // emitted while the download is running.
        "--progress".into(),
        "--ignore-errors".into(),
        "--retries".into(),
        "10".into(),
        "--fragment-retries".into(),
        "10".into(),
        "--progress-template".into(),
        "download:YT_DLP_UI_PROGRESS|%(progress._percent_str)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress._speed_str)s|%(progress._eta_str)s|%(info.playlist_index)s|%(info.playlist_count)s|%(progress.speed)s|%(info.vcodec)s|%(info.acodec)s|%(info.format_id)s|%(info.title)s".into(),
        "--progress-template".into(),
        "postprocess:YT_DLP_UI_POSTPROCESS|%(info.title)s".into(),
        "--print".into(),
        "after_move:YT_DLP_UI_FILE|%(filepath)s".into(),
        "-P".into(),
        request.output_dir.trim().into(),
    ];

    if request.format == "custom" {
        let custom = request
            .custom_format
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .ok_or_else(|| "Choose a custom format after inspecting the URL.".to_string())?;
        args.extend(["-f".into(), custom.trim().into()]);
    } else if request.format == "audio" {
        const AUDIO_FORMATS: &[&str] = &["mp3", "m4a", "opus", "flac", "wav", "aac"];
        let audio_format = if AUDIO_FORMATS.contains(&request.audio_format.as_str()) {
            request.audio_format.as_str()
        } else {
            "mp3"
        };
        let source_format = request
            .custom_format
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .unwrap_or("ba");
        args.extend([
            "-f".into(),
            source_format.trim().into(),
            "-x".into(),
            "--audio-format".into(),
            audio_format.into(),
            "--audio-quality".into(),
            request.audio_quality.trim().into(),
        ]);
    } else {
        args.extend(format_args(&request.format, &request.container));
    }
    if !request.format.starts_with("audio") && request.remux_video {
        args.extend(["--remux-video".into(), request.container.clone()]);
    }

    match request.overwrite_mode.as_str() {
        "overwrite" => args.push("--force-overwrites".into()),
        "resume" => args.extend(["--continue".into(), "--no-force-overwrites".into()]),
        _ => args.extend(["--continue".into(), "--no-overwrites".into()]),
    }
    args.extend([
        "-N".into(),
        request.concurrent_fragments.clamp(1, 16).to_string(),
    ]);

    match request.playlist_mode.as_str() {
        "single" => args.push("--no-playlist".into()),
        "range" => {
            args.push("--yes-playlist".into());
            if let Some(items) = request
                .playlist_items
                .as_deref()
                .filter(|v| !v.trim().is_empty())
            {
                args.extend(["--playlist-items".into(), items.trim().into()]);
            }
        }
        _ => args.push("--yes-playlist".into()),
    }

    match request.playlist_order.as_str() {
        "reverse" => args.push("--playlist-reverse".into()),
        "random" => args.push("--playlist-random".into()),
        _ => {}
    }
    if let Some(date) = request.date_after.as_deref().filter(|value| !value.trim().is_empty()) {
        args.extend(["--dateafter".into(), date.trim().into()]);
    }
    if let Some(date) = request.date_before.as_deref().filter(|value| !value.trim().is_empty()) {
        args.extend(["--datebefore".into(), date.trim().into()]);
    }
    if let Some(maximum) = request.max_downloads.filter(|value| *value > 0) {
        args.extend(["--max-downloads".into(), maximum.to_string()]);
    }

    let default_output_template = if request.playlist_mode == "single" {
        "%(title)s [%(id)s].%(ext)s"
    } else {
        "%(playlist_title,playlist|Downloads)s/%(playlist_index)03d - %(title)s [%(id)s].%(ext)s"
    };
    let output_template = request
        .output_template
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(default_output_template);
    if output_template.contains("../") || output_template.contains("..\\") {
        return Err("The filename template cannot write outside the destination folder.".into());
    }
    args.extend(["-o".into(), output_template.trim().into()]);
    match request.filename_mode.as_str() {
        "ascii" => args.push("--restrict-filenames".into()),
        "windows" => args.push("--windows-filenames".into()),
        _ => {}
    }
    if let Some(length) = request.trim_filenames.filter(|value| *value > 0) {
        args.extend(["--trim-filenames".into(), length.to_string()]);
    }

    if request.subtitles || request.auto_subtitles {
        if request.subtitles {
            args.push("--write-subs".into());
        }
        if request.auto_subtitles {
            args.push("--write-auto-subs".into());
        }
        let languages = request.subtitle_languages.trim();
        if !languages.is_empty() {
            args.extend(["--sub-langs".into(), languages.into()]);
        }
        if request.subtitle_mode == "embed" {
            args.push("--embed-subs".into());
        }
        if ["srt", "vtt", "ass", "lrc"].contains(&request.subtitle_format.as_str()) {
            args.extend(["--convert-subs".into(), request.subtitle_format.clone()]);
        }
    }
    if request.embed_metadata {
        args.push("--embed-metadata".into());
    }
    if request.embed_thumbnail {
        args.push("--embed-thumbnail".into());
    }
    if request.sponsorblock {
        let categories = request.sponsorblock_categories.trim();
        args.extend([
            "--sponsorblock-remove".into(),
            if categories.is_empty() {
                "sponsor,selfpromo,interaction".into()
            } else {
                categories.into()
            },
        ]);
    }
    if request.split_chapters {
        args.push("--split-chapters".into());
    }
    let start = request.download_start.as_deref().unwrap_or("").trim();
    let end = request.download_end.as_deref().unwrap_or("").trim();
    if !start.is_empty() || !end.is_empty() {
        args.extend([
            "--download-sections".into(),
            format!("*{}-{}", if start.is_empty() { "0" } else { start }, if end.is_empty() { "inf" } else { end }),
        ]);
    }
    append_access_args(&mut args, request);
    if let Some(archive) = request
        .archive_path
        .as_deref()
        .filter(|v| !v.trim().is_empty())
    {
        args.extend(["--download-archive".into(), archive.trim().into()]);
    }
    args.extend(parse_advanced_args(request.advanced_args.as_deref())?);
    args.push("--".into());
    args.extend(request.urls.iter().map(|url| url.trim().to_string()));
    Ok(args)
}

fn base_event(job_id: &str, kind: &str, message: impl Into<String>) -> DownloadEvent {
    DownloadEvent {
        job_id: job_id.into(),
        kind: kind.into(),
        message: message.into(),
        phase: None,
        percent: None,
        downloaded_bytes: None,
        total_bytes: None,
        speed: None,
        speed_bytes_per_second: None,
        eta: None,
        item_index: None,
        item_count: None,
        title: None,
        path: None,
    }
}

fn parse_output_event(job_id: &str, line: &str) -> DownloadEvent {
    if let Some(marker) = line.find("YT_DLP_UI_PROGRESS|") {
        let rest = &line[marker + "YT_DLP_UI_PROGRESS|".len()..];
        let parts: Vec<&str> = rest.splitn(13, '|').collect();
        let downloaded_bytes = parts
            .get(1)
            .and_then(|value| value.trim().parse::<f64>().ok());
        let reported_total = parts
            .get(2)
            .and_then(|value| value.trim().parse::<f64>().ok());
        let estimated_total = parts
            .get(3)
            .and_then(|value| value.trim().parse::<f64>().ok());
        let total_bytes = reported_total.or(estimated_total);
        let percent = parts
            .first()
            .and_then(|value| value.trim().trim_end_matches('%').parse::<f64>().ok())
            .or_else(|| match (downloaded_bytes, total_bytes) {
                (Some(downloaded), Some(total)) if total > 0.0 => Some(downloaded / total * 100.0),
                _ => None,
            });
        return DownloadEvent {
            job_id: job_id.into(),
            kind: "progress".into(),
            message: "Downloading".into(),
            percent,
            downloaded_bytes,
            total_bytes,
            speed: parts.get(4).map(|v| v.trim().to_string()),
            speed_bytes_per_second: parts
                .get(8)
                .and_then(|value| value.trim().parse::<f64>().ok()),
            eta: parts.get(5).map(|v| v.trim().to_string()),
            item_index: parts.get(6).map(|v| v.trim().to_string()),
            item_count: parts.get(7).map(|v| v.trim().to_string()),
            title: parts.get(12).map(|v| v.trim().to_string()),
            phase: match (
                parts.get(9).map(|value| value.trim()),
                parts.get(10).map(|value| value.trim()),
            ) {
                (Some("none"), Some(audio)) if audio != "none" && audio != "NA" => Some("audio".into()),
                (Some(video), _) if video != "none" && video != "NA" => Some("video".into()),
                _ => None,
            },
            path: None,
        };
    }
    if let Some(marker) = line.find("YT_DLP_UI_FILE|") {
        let path = &line[marker + "YT_DLP_UI_FILE|".len()..];
        let mut event = base_event(job_id, "file", "File completed");
        event.path = Some(path.trim().to_string());
        return event;
    }
    if let Some(marker) = line.find("YT_DLP_UI_POSTPROCESS|") {
        let title = &line[marker + "YT_DLP_UI_POSTPROCESS|".len()..];
        let mut event = base_event(job_id, "phase", "Post-processing");
        event.phase = Some("merge".into());
        event.title = Some(title.trim().to_string());
        return event;
    }
    let kind = if line.to_ascii_lowercase().contains("error") {
        "error-line"
    } else {
        "log"
    };
    base_event(job_id, kind, line)
}

async fn stream_lines<R>(reader: R, sender: mpsc::UnboundedSender<String>)
where
    R: tokio::io::AsyncRead + Unpin,
{
    let mut lines = BufReader::new(reader).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        let _ = sender.send(line);
    }
}

static JOB_COUNTER: AtomicU64 = AtomicU64::new(1);

#[tauri::command]
async fn start_download(
    app: tauri::AppHandle,
    state: State<'_, Arc<AppState>>,
    request: DownloadRequest,
) -> Result<String, String> {
    let managed = binaries::bin_dir(&app).ok();
    let executable =
        resolve_executable("yt-dlp", request.yt_dlp_path.as_deref(), managed.as_deref())
            .ok_or_else(|| {
                "yt-dlp could not be found. Choose its executable in Settings.".to_string()
            })?;
    let mut args = build_download_args(&request)?;
    // yt-dlp only finds ffmpeg via PATH; point it at the managed copy explicitly
    // (and prepend the dir to PATH so ffprobe is found too).
    let ffmpeg_dir = binaries::managed_path(&app, "ffmpeg")
        .and_then(|path| path.parent().map(|dir| dir.to_path_buf()));
    if let Some(dir) = &ffmpeg_dir {
        args.push("--ffmpeg-location".to_string());
        args.push(dir.to_string_lossy().into_owned());
    }
    let job_id = request
        .job_id
        .clone()
        .filter(|value| value.starts_with("job-") && value.len() <= 80)
        .unwrap_or_else(|| format!("job-{}", JOB_COUNTER.fetch_add(1, Ordering::Relaxed)));
    let (cancel_tx, mut cancel_rx) = watch::channel(false);
    state.jobs.lock().await.insert(job_id.clone(), cancel_tx);

    let task_job_id = job_id.clone();
    let task_state = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        let mut command = Command::new(executable);
        command
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(dir) = &ffmpeg_dir {
            if let Some(existing) = env::var_os("PATH") {
                let mut paths = vec![dir.clone()];
                paths.extend(env::split_paths(&existing));
                if let Ok(joined) = env::join_paths(paths) {
                    command.env("PATH", joined);
                }
            }
        }
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                let _ = app.emit(
                    "download-event",
                    base_event(
                        &task_job_id,
                        "failed",
                        format!("Could not start yt-dlp: {error}"),
                    ),
                );
                task_state.jobs.lock().await.remove(&task_job_id);
                return;
            }
        };

        let (line_tx, mut line_rx) = mpsc::unbounded_channel();
        if let Some(stdout) = child.stdout.take() {
            tokio::spawn(stream_lines(stdout, line_tx.clone()));
        }
        if let Some(stderr) = child.stderr.take() {
            tokio::spawn(stream_lines(stderr, line_tx));
        }
        let _ = app.emit(
            "download-event",
            base_event(&task_job_id, "started", "yt-dlp started"),
        );

        let mut error_count = 0_u32;
        let mut file_count = 0_u32;
        let mut saw_progress = false;
        let mut skipped_count = 0_u32;
        let exit_status: Option<std::process::ExitStatus> = loop {
            tokio::select! {
                biased;
                _ = cancel_rx.changed() => {
                    if *cancel_rx.borrow() {
                        let _ = child.kill().await;
                        break None;
                    }
                }
                Some(line) = line_rx.recv() => {
                    let event = parse_output_event(&task_job_id, &line);
                    match event.kind.as_str() {
                        "error-line" => error_count += 1,
                        "file" => file_count += 1,
                        "progress" => saw_progress = true,
                        _ => {}
                    }
                    let lower = line.to_ascii_lowercase();
                    if lower.contains("already been downloaded")
                        || lower.contains("already been recorded in the archive")
                    {
                        skipped_count += 1;
                    }
                    let _ = app.emit("download-event", event);
                }
                result = child.wait() => break result.ok(),
            }
        };

        // The process can exit while its pipe-reader tasks still have buffered
        // lines. Drain them before deciding whether the result was complete,
        // partial, or skipped.
        while let Some(line) = line_rx.recv().await {
            let event = parse_output_event(&task_job_id, &line);
            match event.kind.as_str() {
                "error-line" => error_count += 1,
                "file" => file_count += 1,
                "progress" => saw_progress = true,
                _ => {}
            }
            let lower = line.to_ascii_lowercase();
            if lower.contains("already been downloaded")
                || lower.contains("already been recorded in the archive")
            {
                skipped_count += 1;
            }
            let _ = app.emit("download-event", event);
        }

        let event = match exit_status {
            None => base_event(&task_job_id, "cancelled", "Download cancelled"),
            Some(status) if !status.success() && file_count > 0 => base_event(
                &task_job_id,
                "partial",
                format!("Saved {file_count} file(s), but some items failed"),
            ),
            Some(status) if status.success() && error_count > 0 => base_event(
                &task_job_id,
                "partial",
                format!("Saved {file_count} file(s), but {error_count} error(s) were reported"),
            ),
            Some(status)
                if status.success() && skipped_count > 0 && file_count == 0 && !saw_progress =>
            {
                base_event(&task_job_id, "skipped", "Already downloaded — nothing changed")
            }
            Some(status) if status.success() => {
                base_event(&task_job_id, "completed", "Download complete")
            }
            Some(status) => base_event(
                &task_job_id,
                "failed",
                format!("yt-dlp exited with {status}"),
            ),
        };
        let _ = app.emit("download-event", event);
        task_state.jobs.lock().await.remove(&task_job_id);
    });
    Ok(job_id)
}

#[tauri::command]
fn paths_exist(paths: Vec<String>) -> Vec<bool> {
    paths.iter().map(|path| Path::new(path).exists()).collect()
}

#[tauri::command]
async fn cancel_download(state: State<'_, Arc<AppState>>, job_id: String) -> Result<(), String> {
    let jobs = state.jobs.lock().await;
    let sender = jobs
        .get(&job_id)
        .ok_or_else(|| "This download is no longer running.".to_string())?;
    sender
        .send(true)
        .map_err(|_| "Could not cancel this download.".to_string())
}

#[tauri::command]
fn binaries_status(app: tauri::AppHandle) -> binaries::BinariesStatus {
    binaries::status(&app)
}

#[tauri::command]
async fn install_binaries(app: tauri::AppHandle) -> Result<(), String> {
    binaries::set_optout(&app, false);
    binaries::install_yt_dlp(&app).await?;
    binaries::install_ffmpeg(&app).await?;
    Ok(())
}

#[tauri::command]
async fn update_yt_dlp(app: tauri::AppHandle) -> Result<String, String> {
    binaries::set_optout(&app, false);
    binaries::install_yt_dlp(&app).await
}

#[tauri::command]
fn remove_binaries(app: tauri::AppHandle) -> Result<(), String> {
    binaries::remove_all(&app)
}

#[tauri::command]
async fn check_yt_dlp_update(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    let latest = binaries::latest_yt_dlp_version().await?;
    let current = binaries::installed_yt_dlp_version(&app);
    let update_available = current.as_deref().map(|value| value != latest).unwrap_or(true);
    Ok(serde_json::json!({
        "latest": latest,
        "current": current,
        "updateAvailable": update_available,
    }))
}

/// Best-effort first-run setup: managed yt-dlp for everyone (fresh + self-updating);
/// ffmpeg only when neither a managed nor a system copy is present. Failures (e.g.
/// offline) are ignored so the app still works with any system tools / preview mode.
async fn ensure_binaries(app: tauri::AppHandle) {
    // Respect an explicit removal — don't silently re-download what the user deleted.
    if binaries::is_optout(&app) {
        let _ = app.emit("binaries-ready", ());
        return;
    }
    if binaries::managed_path(&app, "yt-dlp").is_none() {
        let _ = binaries::install_yt_dlp(&app).await;
    }
    let has_ffmpeg = binaries::managed_path(&app, "ffmpeg").is_some()
        || resolve_executable("ffmpeg", None, None).is_some();
    if !has_ffmpeg {
        let _ = binaries::install_ffmpeg(&app).await;
    }
    let _ = app.emit("binaries-ready", ());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Arc::new(AppState::default()))
        .invoke_handler(tauri::generate_handler![
            check_dependencies,
            inspect_url,
            estimate_playlist_size,
            start_download,
            cancel_download,
            paths_exist,
            binaries_status,
            install_binaries,
            update_yt_dlp,
            remove_binaries,
            check_yt_dlp_update
        ])
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
            }
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(ensure_binaries(handle));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running yt-dlp-ui");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request() -> DownloadRequest {
        DownloadRequest {
            job_id: None,
            urls: vec!["https://example.com/watch?v=1".into()],
            yt_dlp_path: None,
            output_dir: "/tmp/downloads".into(),
            format: "1080".into(),
            custom_format: None,
            audio_format: "mp3".into(),
            audio_quality: "0".into(),
            container: "mp4".into(),
            remux_video: true,
            output_template: None,
            filename_mode: "unicode".into(),
            trim_filenames: None,
            overwrite_mode: "skip".into(),
            playlist_mode: "range".into(),
            playlist_items: Some("1:5".into()),
            playlist_order: "default".into(),
            date_after: None,
            date_before: None,
            max_downloads: None,
            subtitles: true,
            auto_subtitles: false,
            subtitle_languages: "en.*".into(),
            subtitle_mode: "embed".into(),
            subtitle_format: "best".into(),
            embed_metadata: true,
            embed_thumbnail: true,
            sponsorblock: false,
            sponsorblock_categories: "sponsor,selfpromo,interaction".into(),
            split_chapters: false,
            download_start: None,
            download_end: None,
            cookies_browser: None,
            cookies_profile: None,
            cookies_file: None,
            proxy: None,
            limit_rate: None,
            socket_timeout: None,
            impersonate: None,
            concurrent_fragments: 4,
            archive_path: None,
            advanced_args: None,
        }
    }

    #[test]
    fn builds_playlist_and_format_arguments() {
        let args = build_download_args(&request()).unwrap();
        assert!(args.contains(&"--progress".to_string()));
        assert!(args.contains(&"--part".to_string()));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--playlist-items", "1:5"]));
        assert!(args
            .windows(2)
            .any(|pair| pair == ["--merge-output-format", "mp4"]));
        assert!(args.contains(&"--write-subs".to_string()));
        assert_eq!(args.last().unwrap(), "https://example.com/watch?v=1");
    }

    #[test]
    fn blocks_exec_advanced_argument() {
        let result = parse_advanced_args(Some("--exec 'open {}'"));
        assert!(result.is_err());
    }

    #[test]
    fn blocks_arguments_that_break_managed_progress() {
        assert!(parse_advanced_args(Some("--no-progress")).is_err());
        assert!(parse_advanced_args(Some("-q")).is_err());
        assert!(parse_advanced_args(Some("--simulate")).is_err());
    }

    #[test]
    fn builds_custom_output_editing_and_network_arguments() {
        let mut request = request();
        request.format = "custom".into();
        request.custom_format = Some("137+140".into());
        request.output_template = Some("%(uploader)s/%(title)s.%(ext)s".into());
        request.filename_mode = "windows".into();
        request.trim_filenames = Some(120);
        request.overwrite_mode = "overwrite".into();
        request.download_start = Some("00:01:00".into());
        request.download_end = Some("00:02:30".into());
        request.split_chapters = true;
        request.playlist_order = "reverse".into();
        request.date_after = Some("20250101".into());
        request.max_downloads = Some(12);
        request.cookies_browser = Some("firefox".into());
        request.cookies_profile = Some("work".into());
        request.proxy = Some("socks5://127.0.0.1:1080".into());
        request.limit_rate = Some("5M".into());

        let args = build_download_args(&request).unwrap();
        for pair in [
            ["-f", "137+140"],
            ["-o", "%(uploader)s/%(title)s.%(ext)s"],
            ["--trim-filenames", "120"],
            ["--download-sections", "*00:01:00-00:02:30"],
            ["--dateafter", "20250101"],
            ["--max-downloads", "12"],
            ["--cookies-from-browser", "firefox:work"],
            ["--proxy", "socks5://127.0.0.1:1080"],
            ["--limit-rate", "5M"],
        ] {
            assert!(args.windows(2).any(|values| values == pair));
        }
        assert!(args.contains(&"--windows-filenames".to_string()));
        assert!(args.contains(&"--force-overwrites".to_string()));
        assert!(args.contains(&"--split-chapters".to_string()));
        assert!(args.contains(&"--playlist-reverse".to_string()));
    }

    #[test]
    fn uses_the_selected_audio_track_for_audio_extraction() {
        let mut request = request();
        request.format = "audio".into();
        request.custom_format = Some("251".into());
        request.audio_format = "opus".into();
        let args = build_download_args(&request).unwrap();
        assert!(args.windows(2).any(|values| values == ["-f", "251"]));
        assert!(args
            .windows(2)
            .any(|values| values == ["--audio-format", "opus"]));
    }

    #[test]
    fn parses_structured_progress() {
        let event = parse_output_event(
            "job-1",
            "[download] YT_DLP_UI_PROGRESS| 42.3%|423000|1000000|NA|2.1MiB/s|00:12|3|10|2200000.5|av01.0.12M.08|none|401|A useful title",
        );
        assert_eq!(event.kind, "progress");
        assert_eq!(event.percent, Some(42.3));
        assert_eq!(event.downloaded_bytes, Some(423000.0));
        assert_eq!(event.total_bytes, Some(1000000.0));
        assert_eq!(event.speed_bytes_per_second, Some(2200000.5));
        assert_eq!(event.item_index.as_deref(), Some("3"));
        assert_eq!(event.title.as_deref(), Some("A useful title"));
        assert_eq!(event.phase.as_deref(), Some("video"));
    }

    #[test]
    fn identifies_audio_progress() {
        let event = parse_output_event(
            "job-1",
            "YT_DLP_UI_PROGRESS|50.0%|500|1000|NA|128KiB/s|00:01|NA|NA|131072|none|opus|251|Turkish audio",
        );
        assert_eq!(event.phase.as_deref(), Some("audio"));
    }

    #[test]
    fn identifies_post_processing_phase() {
        let event = parse_output_event("job-1", "YT_DLP_UI_POSTPROCESS|A useful title");
        assert_eq!(event.kind, "phase");
        assert_eq!(event.phase.as_deref(), Some("merge"));
        assert_eq!(event.title.as_deref(), Some("A useful title"));
    }

    #[test]
    fn reports_existing_and_missing_paths() {
        let existing = env!("CARGO_MANIFEST_DIR").to_string();
        let missing = format!("{existing}/definitely-not-a-real-file-xyz.mp4");
        assert_eq!(paths_exist(vec![existing, missing]), vec![true, false]);
    }

    #[test]
    fn parses_playlist_inspection_progress() {
        assert_eq!(
            parse_inspection_progress("[download] Downloading item 17 of 63"),
            Some((17, 63))
        );
        assert_eq!(
            parse_inspection_progress(
                "[youtube:tab] Playlist Example: Downloading 63 items of 63"
            ),
            Some((0, 63))
        );
    }

    #[test]
    fn keeps_playlist_inspection_flat_until_size_is_requested() {
        assert!(inspection_args(true).contains(&"--flat-playlist"));
        assert!(!inspection_args(false).contains(&"--flat-playlist"));
    }
}
