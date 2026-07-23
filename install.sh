#!/bin/sh
set -eu

REPOSITORY="Zaf4/yt-dlp-ui"
RELEASE_API="${YT_DLP_UI_RELEASE_API:-https://api.github.com/repos/${REPOSITORY}/releases/latest}"
OS_NAME="${YT_DLP_UI_OS:-$(uname -s)}"
MACHINE="${YT_DLP_UI_ARCH:-$(uname -m)}"
TEMP_DIR="$(mktemp -d "${TMPDIR:-/tmp}/yt-dlp-ui-install.XXXXXX")"

cleanup() {
  rm -rf "$TEMP_DIR"
}
trap cleanup EXIT INT TERM

fail() {
  printf 'yt-dlp-ui installer: %s\n' "$1" >&2
  exit 1
}

command -v curl >/dev/null 2>&1 || fail "curl is required."

RELEASE_JSON="$TEMP_DIR/release.json"
curl -LsSf "$RELEASE_API" -o "$RELEASE_JSON" || fail "could not read the latest GitHub release."

asset_urls() {
  sed -n 's/.*"browser_download_url":[[:space:]]*"\([^"]*\)".*/\1/p' "$RELEASE_JSON"
}

select_asset() {
  pattern="$1"
  asset_urls | grep -E "$pattern" | head -n 1 || true
}

case "$OS_NAME" in
  Darwin)
    case "$MACHINE" in
      arm64|aarch64)
        ASSET_URL="$(select_asset '_(aarch64|arm64)\.app\.tar\.gz$')" ;;
      x86_64|amd64)
        ASSET_URL="$(select_asset '_(x86_64|x64|amd64)\.app\.tar\.gz$')" ;;
      *)
        fail "unsupported macOS architecture: $MACHINE" ;;
    esac

    [ -n "$ASSET_URL" ] || fail "the latest release has no macOS archive for $MACHINE."
    ARCHIVE="$TEMP_DIR/yt-dlp-ui.app.tar.gz"
    STAGING="$TEMP_DIR/app"
    INSTALL_ROOT="${YT_DLP_UI_INSTALL_ROOT:-$HOME/Applications}"
    BIN_DIR="${YT_DLP_UI_BIN_DIR:-$HOME/.local/bin}"

    curl -LsSf "$ASSET_URL" -o "$ARCHIVE" || fail "could not download the macOS application."
    mkdir -p "$STAGING" "$INSTALL_ROOT" "$BIN_DIR"
    tar -xzf "$ARCHIVE" -C "$STAGING"
    [ -d "$STAGING/yt-dlp-ui.app" ] || fail "the macOS archive is invalid."

    rm -rf "$INSTALL_ROOT/yt-dlp-ui.app"
    mv "$STAGING/yt-dlp-ui.app" "$INSTALL_ROOT/yt-dlp-ui.app"

    LAUNCHER="$BIN_DIR/yt-dlp-ui"
    {
      printf '%s\n' '#!/bin/sh'
      printf 'exec open %s\n' "\"$INSTALL_ROOT/yt-dlp-ui.app\""
    } > "$LAUNCHER"
    chmod +x "$LAUNCHER"

    printf 'Installed yt-dlp-ui in %s\n' "$INSTALL_ROOT/yt-dlp-ui.app"
    ;;

  Linux)
    case "$MACHINE" in
      x86_64|amd64)
        ASSET_URL="$(select_asset '_(x86_64|x64|amd64)\.AppImage$')" ;;
      arm64|aarch64)
        ASSET_URL="$(select_asset '_(aarch64|arm64)\.AppImage$')" ;;
      *)
        fail "unsupported Linux architecture: $MACHINE" ;;
    esac

    [ -n "$ASSET_URL" ] || fail "the latest release has no Linux AppImage for $MACHINE."
    BIN_DIR="${YT_DLP_UI_BIN_DIR:-$HOME/.local/bin}"
    DATA_DIR="${YT_DLP_UI_DATA_DIR:-$HOME/.local/share}"
    APP_PATH="$BIN_DIR/yt-dlp-ui"
    DESKTOP_FILE="$DATA_DIR/applications/yt-dlp-ui.desktop"

    mkdir -p "$BIN_DIR" "$DATA_DIR/applications"
    curl -LsSf "$ASSET_URL" -o "$TEMP_DIR/yt-dlp-ui.AppImage" || fail "could not download the Linux AppImage."
    chmod +x "$TEMP_DIR/yt-dlp-ui.AppImage"
    mv "$TEMP_DIR/yt-dlp-ui.AppImage" "$APP_PATH"

    {
      printf '%s\n' '[Desktop Entry]'
      printf '%s\n' 'Type=Application'
      printf '%s\n' 'Name=yt-dlp-ui'
      printf '%s\n' 'Comment=A desktop interface for yt-dlp'
      printf 'Exec=%s\n' "$APP_PATH"
      printf '%s\n' 'Terminal=false'
      printf '%s\n' 'Categories=Utility;AudioVideo;'
    } > "$DESKTOP_FILE"

    if command -v update-desktop-database >/dev/null 2>&1; then
      update-desktop-database "$DATA_DIR/applications" >/dev/null 2>&1 || true
    fi

    printf 'Installed yt-dlp-ui at %s\n' "$APP_PATH"
    ;;

  *)
    fail "unsupported operating system: $OS_NAME" ;;
esac

case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *)
    printf 'Add %s to PATH to launch yt-dlp-ui from a terminal.\n' "$BIN_DIR" ;;
esac

printf 'Run: yt-dlp-ui\n'
