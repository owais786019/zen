#!/usr/bin/env bash
set -euo pipefail

REPO="owais786019/zen"
BIN_DIR="${ZEN_INSTALL_DIR:-$HOME/.local/bin}"
VERSION="${ZEN_VERSION:-latest}"

os="$(uname -s | tr '[:upper:]' '[:lower:]')"
arch="$(uname -m)"
case "$os" in
  linux|darwin) ;;
  *) echo "error: unsupported OS: $os (supported: linux, darwin)" >&2; exit 1 ;;
esac
case "$arch" in
  x86_64|amd64) arch="x64" ;;
  aarch64|arm64) arch="arm64" ;;
  *) echo "error: unsupported architecture: $arch" >&2; exit 1 ;;
esac

if ! command -v curl >/dev/null 2>&1; then
  echo "error: curl is required" >&2
  exit 1
fi

asset="zen-${os}-${arch}"
if [ "$VERSION" = "latest" ]; then
  url="https://github.com/${REPO}/releases/latest/download/${asset}"
else
  url="https://github.com/${REPO}/releases/download/${VERSION}/${asset}"
fi

mkdir -p "$BIN_DIR"
tmp="$(mktemp "${TMPDIR:-/tmp}/zen.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
echo "Downloading ${asset}..."
if ! curl -fL --retry 3 --connect-timeout 15 -o "$tmp" "$url"; then
  echo "error: failed to download ${asset} from ${url}" >&2
  exit 1
fi
chmod +x "$tmp"
mv "$tmp" "$BIN_DIR/zen"
echo "Installed zen to $BIN_DIR/zen"
case ":$PATH:" in
  *":$BIN_DIR:"*) ;;
  *) echo "Add it to PATH: export PATH=\"$BIN_DIR:\$PATH\"" ;;
esac
