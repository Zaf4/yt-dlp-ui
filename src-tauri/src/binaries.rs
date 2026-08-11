//! Managed-binary layer: downloads and updates `yt-dlp` and `ffmpeg`/`ffprobe`
//! into the app-data dir so the app works without the user installing anything.
//!
//! Sources (fetched at runtime, never redistributed in our installer):
//! - yt-dlp: official `yt-dlp/yt-dlp` GitHub release assets.
//! - ffmpeg: `yt-dlp/FFmpeg-Builds` on Windows/Linux; evermeet.cx on macOS
//!   (which has no FFmpeg-Builds target). The macOS build is x86_64 and runs
//!   through Rosetta 2 on Apple Silicon.

use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

const YT_DLP_BASE: &str = "https://github.com/yt-dlp/yt-dlp/releases/latest/download";
const FFMPEG_BUILDS_BASE: &str =
    "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download";
const YT_DLP_LATEST_API: &str = "https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest";
const USER_AGENT: &str = "yt-dlp-ui";

// ---------------------------------------------------------------------------
// Platform → download targets (pure, unit-tested)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq)]
enum ArchiveKind {
    Zip,
    TarXz,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum FfmpegSource {
    /// One archive containing `ffmpeg` and `ffprobe` under some `.../bin/` dir.
    Bundle { url: String, kind: ArchiveKind },
    /// Two archives, each holding a single bare binary at the root (evermeet).
    Split {
        ffmpeg_url: String,
        ffprobe_url: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Targets {
    yt_dlp_url: String,
    ffmpeg: FfmpegSource,
}

fn targets_for(os: &str, arch: &str) -> Result<Targets, String> {
    let yt_dlp_asset = match (os, arch) {
        ("macos", _) => "yt-dlp_macos", // universal2 binary
        ("windows", "aarch64") => "yt-dlp_arm64.exe",
        ("windows", _) => "yt-dlp.exe",
        ("linux", "aarch64") => "yt-dlp_linux_aarch64",
        ("linux", "x86_64") => "yt-dlp_linux",
        _ => return Err(format!("Unsupported platform for yt-dlp: {os}/{arch}")),
    };
    let yt_dlp_url = format!("{YT_DLP_BASE}/{yt_dlp_asset}");

    let ffmpeg = match (os, arch) {
        ("macos", _) => FfmpegSource::Split {
            ffmpeg_url: "https://evermeet.cx/ffmpeg/getrelease/ffmpeg/zip".into(),
            ffprobe_url: "https://evermeet.cx/ffmpeg/getrelease/ffprobe/zip".into(),
        },
        ("windows", "aarch64") => FfmpegSource::Bundle {
            url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-winarm64-gpl.zip"),
            kind: ArchiveKind::Zip,
        },
        ("windows", _) => FfmpegSource::Bundle {
            url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-win64-gpl.zip"),
            kind: ArchiveKind::Zip,
        },
        ("linux", "aarch64") => FfmpegSource::Bundle {
            url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-linuxarm64-gpl.tar.xz"),
            kind: ArchiveKind::TarXz,
        },
        ("linux", "x86_64") => FfmpegSource::Bundle {
            url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-linux64-gpl.tar.xz"),
            kind: ArchiveKind::TarXz,
        },
        _ => return Err(format!("Unsupported platform for ffmpeg: {os}/{arch}")),
    };

    Ok(Targets { yt_dlp_url, ffmpeg })
}

fn platform_targets() -> Result<Targets, String> {
    targets_for(std::env::consts::OS, std::env::consts::ARCH)
}

/// Platform executable filename (adds `.exe` on Windows).
pub fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

// ---------------------------------------------------------------------------
// Managed directory + manifest
// ---------------------------------------------------------------------------

/// `<app_data_dir>/bin`, created on demand.
pub fn bin_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("bin");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir)
}

/// Path to a managed tool if it exists on disk.
pub fn managed_path(app: &AppHandle, name: &str) -> Option<PathBuf> {
    let path = bin_dir(app).ok()?.join(exe_name(name));
    path.is_file().then_some(path)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ToolRecord {
    version: String,
    installed_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    yt_dlp: Option<ToolRecord>,
    ffmpeg: Option<ToolRecord>,
}

fn manifest_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(bin_dir(app)?.join("manifest.json"))
}

fn read_manifest(app: &AppHandle) -> Manifest {
    manifest_path(app)
        .ok()
        .and_then(|path| fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default()
}

fn record_version(app: &AppHandle, tool: &str, version: &str) -> Result<(), String> {
    let mut manifest = read_manifest(app);
    let record = ToolRecord {
        version: version.to_string(),
        installed_at: now_secs(),
    };
    match tool {
        "yt-dlp" => manifest.yt_dlp = Some(record),
        "ffmpeg" => manifest.ffmpeg = Some(record),
        _ => {}
    }
    let text = serde_json::to_string_pretty(&manifest).map_err(|error| error.to_string())?;
    fs::write(manifest_path(app)?, text).map_err(|error| error.to_string())
}

// ---------------------------------------------------------------------------
// Status reported to the frontend
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolInstall {
    installed: bool,
    version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BinariesStatus {
    managed_dir: String,
    yt_dlp: ToolInstall,
    ffmpeg: ToolInstall,
}

pub fn status(app: &AppHandle) -> BinariesStatus {
    let manifest = read_manifest(app);
    BinariesStatus {
        managed_dir: bin_dir(app)
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_default(),
        yt_dlp: ToolInstall {
            installed: managed_path(app, "yt-dlp").is_some(),
            version: manifest.yt_dlp.map(|record| record.version),
        },
        ffmpeg: ToolInstall {
            installed: managed_path(app, "ffmpeg").is_some(),
            version: manifest.ffmpeg.map(|record| record.version),
        },
    }
}

// ---------------------------------------------------------------------------
// Opt-out marker + removal
// ---------------------------------------------------------------------------

fn optout_marker(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(bin_dir(app)?.join(".optout"))
}

/// True when the user removed the managed tools and asked us not to re-fetch.
pub fn is_optout(app: &AppHandle) -> bool {
    optout_marker(app).map(|path| path.exists()).unwrap_or(false)
}

/// Record (or clear) the "don't auto-manage" preference.
pub fn set_optout(app: &AppHandle, value: bool) {
    if let Ok(path) = optout_marker(app) {
        if value {
            let _ = fs::write(&path, b"");
        } else {
            let _ = fs::remove_file(&path);
        }
    }
}

/// Delete the managed binaries + manifest and opt out of auto-management so they
/// stay gone until the user downloads them again.
pub fn remove_all(app: &AppHandle) -> Result<(), String> {
    let dir = bin_dir(app)?;
    for name in ["yt-dlp", "ffmpeg", "ffprobe"] {
        let path = dir.join(exe_name(name));
        if path.exists() {
            fs::remove_file(&path).map_err(|error| error.to_string())?;
        }
    }
    let _ = fs::remove_file(dir.join("manifest.json"));
    set_optout(app, true);
    Ok(())
}

// ---------------------------------------------------------------------------
// Install progress events
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallEvent {
    tool: String,
    kind: String,
    percent: Option<f64>,
    message: Option<String>,
}

fn emit(app: &AppHandle, tool: &str, kind: &str, percent: Option<f64>, message: Option<String>) {
    let _ = app.emit(
        "binary-install",
        InstallEvent {
            tool: tool.to_string(),
            kind: kind.to_string(),
            percent,
            message,
        },
    );
}

// ---------------------------------------------------------------------------
// Download + extraction
// ---------------------------------------------------------------------------

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .build()
        .map_err(|error| error.to_string())
}

/// Stream a URL to `dest`, emitting throttled `downloading` progress for `tool`.
async fn download_to(app: &AppHandle, tool: &str, url: &str, dest: &Path) -> Result<(), String> {
    let response = http_client()?
        .get(url)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| format!("Download failed ({error})"))?;

    let total = response.content_length();
    let mut file = tokio::fs::File::create(dest)
        .await
        .map_err(|error| error.to_string())?;
    let mut stream = response.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_percent: i32 = -1;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| error.to_string())?;
        file.write_all(&chunk)
            .await
            .map_err(|error| error.to_string())?;
        downloaded += chunk.len() as u64;
        if let Some(total) = total.filter(|total| *total > 0) {
            let percent = ((downloaded as f64 / total as f64) * 100.0).floor() as i32;
            if percent != last_percent {
                last_percent = percent;
                emit(app, tool, "downloading", Some(percent as f64), None);
            }
        }
    }
    file.flush().await.map_err(|error| error.to_string())?;
    Ok(())
}

#[cfg(unix)]
fn make_executable(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    if path.exists() {
        let mut perms = fs::metadata(path)
            .map_err(|error| error.to_string())?
            .permissions();
        perms.set_mode(0o755);
        fs::set_permissions(path, perms).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(not(unix))]
fn make_executable(_path: &Path) -> Result<(), String> {
    Ok(())
}

fn basename_matches(name: &str, wanted: &[&str]) -> bool {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    wanted.iter().any(|target| base.eq_ignore_ascii_case(target))
}

/// Pull `ffmpeg`/`ffprobe` (with platform suffix) out of a bundle archive into `dir`.
fn extract_bundle(archive: &Path, dir: &Path, kind: &ArchiveKind) -> Result<(), String> {
    let ffmpeg = exe_name("ffmpeg");
    let ffprobe = exe_name("ffprobe");
    let wanted: Vec<&str> = vec![ffmpeg.as_str(), ffprobe.as_str()];

    match kind {
        ArchiveKind::Zip => {
            let file = fs::File::open(archive).map_err(|error| error.to_string())?;
            let mut zip =
                zip::ZipArchive::new(file).map_err(|error| format!("Bad ffmpeg zip: {error}"))?;
            let mut found = 0;
            for index in 0..zip.len() {
                let mut entry = zip.by_index(index).map_err(|error| error.to_string())?;
                if entry.is_file() && basename_matches(entry.name(), &wanted) {
                    let base = entry
                        .name()
                        .rsplit(['/', '\\'])
                        .next()
                        .unwrap_or(entry.name())
                        .to_string();
                    let out = dir.join(&base);
                    let mut writer =
                        fs::File::create(&out).map_err(|error| error.to_string())?;
                    std::io::copy(&mut entry, &mut writer)
                        .map_err(|error| error.to_string())?;
                    found += 1;
                }
            }
            if found == 0 {
                return Err("ffmpeg binaries not found inside archive".into());
            }
            Ok(())
        }
        ArchiveKind::TarXz => {
            // Rely on the system `tar` (present on Linux, supports xz) to unpack,
            // then move the two binaries we care about into `dir`.
            let extract_dir = dir.join("ffmpeg-extract");
            let _ = fs::remove_dir_all(&extract_dir);
            fs::create_dir_all(&extract_dir).map_err(|error| error.to_string())?;
            let status = std::process::Command::new("tar")
                .arg("-xJf")
                .arg(archive)
                .arg("-C")
                .arg(&extract_dir)
                .status()
                .map_err(|error| format!("tar failed: {error}"))?;
            if !status.success() {
                return Err("tar extraction failed".into());
            }
            let mut found = 0;
            collect_binaries(&extract_dir, &wanted, dir, &mut found)?;
            let _ = fs::remove_dir_all(&extract_dir);
            if found == 0 {
                return Err("ffmpeg binaries not found inside archive".into());
            }
            Ok(())
        }
    }
}

fn collect_binaries(
    root: &Path,
    wanted: &[&str],
    dir: &Path,
    found: &mut u32,
) -> Result<(), String> {
    for entry in fs::read_dir(root).map_err(|error| error.to_string())? {
        let entry = entry.map_err(|error| error.to_string())?;
        let path = entry.path();
        if path.is_dir() {
            collect_binaries(&path, wanted, dir, found)?;
        } else if let Some(name) = path.file_name().and_then(|name| name.to_str()) {
            if wanted.iter().any(|target| name.eq_ignore_ascii_case(target)) {
                fs::copy(&path, dir.join(name)).map_err(|error| error.to_string())?;
                *found += 1;
            }
        }
    }
    Ok(())
}

/// Extract the single bare binary from an evermeet zip to `dest`.
fn extract_single_zip(archive: &Path, dest: &Path) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|error| error.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| format!("Bad zip: {error}"))?;
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).map_err(|error| error.to_string())?;
        if entry.is_file() {
            let mut writer = fs::File::create(dest).map_err(|error| error.to_string())?;
            std::io::copy(&mut entry, &mut writer).map_err(|error| error.to_string())?;
            return Ok(());
        }
    }
    Err("archive was empty".into())
}

async fn smoke_version(path: &Path, arg: &str) -> Option<String> {
    let output = tokio::process::Command::new(path)
        .arg(arg)
        .output()
        .await
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    Some(text.lines().next()?.trim().to_string())
}

// ---------------------------------------------------------------------------
// Public install / update entry points
// ---------------------------------------------------------------------------

/// Download the latest yt-dlp into the managed dir. Also used for updates.
pub async fn install_yt_dlp(app: &AppHandle) -> Result<String, String> {
    let targets = platform_targets()?;
    let dir = bin_dir(app)?;
    let dest = dir.join(exe_name("yt-dlp"));
    let tmp = dir.join(format!("{}.download", exe_name("yt-dlp")));

    emit(app, "yt-dlp", "downloading", Some(0.0), None);
    if let Err(error) = download_to(app, "yt-dlp", &targets.yt_dlp_url, &tmp).await {
        let _ = fs::remove_file(&tmp);
        emit(app, "yt-dlp", "failed", None, Some(error.clone()));
        return Err(error);
    }
    make_executable(&tmp)?;
    fs::rename(&tmp, &dest).map_err(|error| error.to_string())?;

    let version = smoke_version(&dest, "--version")
        .await
        .unwrap_or_else(|| "unknown".into());
    record_version(app, "yt-dlp", &version)?;
    emit(app, "yt-dlp", "done", Some(100.0), Some(version.clone()));
    Ok(version)
}

/// Download ffmpeg + ffprobe into the managed dir.
pub async fn install_ffmpeg(app: &AppHandle) -> Result<String, String> {
    let targets = platform_targets()?;
    let dir = bin_dir(app)?;

    emit(app, "ffmpeg", "downloading", Some(0.0), None);
    let result = install_ffmpeg_inner(app, &dir, &targets.ffmpeg).await;
    if let Err(error) = result {
        emit(app, "ffmpeg", "failed", None, Some(error.clone()));
        return Err(error);
    }

    let ffmpeg = dir.join(exe_name("ffmpeg"));
    make_executable(&ffmpeg)?;
    make_executable(&dir.join(exe_name("ffprobe")))?;

    let version = smoke_version(&ffmpeg, "-version")
        .await
        .map(|line| line.replace("ffmpeg version ", ""))
        .unwrap_or_else(|| "installed".into());
    record_version(app, "ffmpeg", &version)?;
    emit(app, "ffmpeg", "done", Some(100.0), Some(version.clone()));
    Ok(version)
}

async fn install_ffmpeg_inner(
    app: &AppHandle,
    dir: &Path,
    source: &FfmpegSource,
) -> Result<(), String> {
    match source {
        FfmpegSource::Split {
            ffmpeg_url,
            ffprobe_url,
        } => {
            fetch_single(app, dir, "ffmpeg", ffmpeg_url).await?;
            fetch_single(app, dir, "ffprobe", ffprobe_url).await?;
            Ok(())
        }
        FfmpegSource::Bundle { url, kind } => {
            let tmp = dir.join("ffmpeg-archive.tmp");
            download_to(app, "ffmpeg", url, &tmp).await?;
            emit(app, "ffmpeg", "extracting", None, None);
            let (tmp_c, dir_c, kind_c) = (tmp.clone(), dir.to_path_buf(), kind.clone());
            let result = tokio::task::spawn_blocking(move || {
                extract_bundle(&tmp_c, &dir_c, &kind_c)
            })
            .await
            .map_err(|error| error.to_string())?;
            let _ = fs::remove_file(&tmp);
            result
        }
    }
}

async fn fetch_single(app: &AppHandle, dir: &Path, name: &str, url: &str) -> Result<(), String> {
    let tmp = dir.join(format!("{name}.zip.tmp"));
    download_to(app, "ffmpeg", url, &tmp).await?;
    emit(app, "ffmpeg", "extracting", None, None);
    let dest = dir.join(exe_name(name));
    let tmp_c = tmp.clone();
    let result = tokio::task::spawn_blocking(move || extract_single_zip(&tmp_c, &dest))
        .await
        .map_err(|error| error.to_string())?;
    let _ = fs::remove_file(&tmp);
    result
}

/// Latest yt-dlp version tag from GitHub, for update checks.
pub async fn latest_yt_dlp_version() -> Result<String, String> {
    let body = http_client()?
        .get(YT_DLP_LATEST_API)
        .send()
        .await
        .map_err(|error| error.to_string())?
        .error_for_status()
        .map_err(|error| error.to_string())?
        .text()
        .await
        .map_err(|error| error.to_string())?;
    let value: serde_json::Value =
        serde_json::from_str(&body).map_err(|error| error.to_string())?;
    value
        .get("tag_name")
        .and_then(|tag| tag.as_str())
        .map(|tag| tag.to_string())
        .ok_or_else(|| "Could not read latest version".to_string())
}

/// Installed managed yt-dlp version from the manifest, if any.
pub fn installed_yt_dlp_version(app: &AppHandle) -> Option<String> {
    read_manifest(app).yt_dlp.map(|record| record.version)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_uses_universal_yt_dlp_and_evermeet_ffmpeg() {
        let targets = targets_for("macos", "aarch64").unwrap();
        assert!(targets.yt_dlp_url.ends_with("/yt-dlp_macos"));
        assert!(matches!(targets.ffmpeg, FfmpegSource::Split { .. }));
        // Same on Intel Macs.
        assert_eq!(targets, targets_for("macos", "x86_64").unwrap());
    }

    #[test]
    fn windows_and_linux_use_ffmpeg_builds_bundles() {
        let win = targets_for("windows", "x86_64").unwrap();
        assert!(win.yt_dlp_url.ends_with("/yt-dlp.exe"));
        assert_eq!(
            win.ffmpeg,
            FfmpegSource::Bundle {
                url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-win64-gpl.zip"),
                kind: ArchiveKind::Zip,
            }
        );

        let linux = targets_for("linux", "x86_64").unwrap();
        assert!(linux.yt_dlp_url.ends_with("/yt-dlp_linux"));
        assert_eq!(
            linux.ffmpeg,
            FfmpegSource::Bundle {
                url: format!("{FFMPEG_BUILDS_BASE}/ffmpeg-master-latest-linux64-gpl.tar.xz"),
                kind: ArchiveKind::TarXz,
            }
        );
    }

    #[test]
    fn arm_targets_select_arm_assets() {
        assert!(targets_for("windows", "aarch64")
            .unwrap()
            .yt_dlp_url
            .ends_with("/yt-dlp_arm64.exe"));
        assert!(targets_for("linux", "aarch64")
            .unwrap()
            .yt_dlp_url
            .ends_with("/yt-dlp_linux_aarch64"));
    }

    #[test]
    fn unsupported_platform_errors() {
        assert!(targets_for("plan9", "sparc").is_err());
    }

    #[test]
    fn basename_matching_is_case_insensitive_and_path_aware() {
        assert!(basename_matches("ffmpeg-x/bin/ffmpeg", &["ffmpeg"]));
        assert!(basename_matches("dir\\FFprobe.exe", &["ffprobe.exe"]));
        assert!(!basename_matches("ffmpeg/bin/ffplay", &["ffmpeg", "ffprobe"]));
    }
}
