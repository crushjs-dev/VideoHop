#!/bin/bash
# Plays sample clips in a separate, temporary VS Code window (your settings are untouched).
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
tmp="$(mktemp -d /tmp/vhop.XXXX)"
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/clips"
make() { ffmpeg -v error -f lavfi -i testsrc=d=20:s=640x360 -f lavfi -i sine=d=20 -pix_fmt yuv420p "$@"; }
make -c:v libx264 -c:a aac "$tmp/clips/aac.mp4"
make -c:v hevc_videotoolbox -c:a aac "$tmp/clips/hevc.mov"
make -c:v libx264 -c:a ac3 "$tmp/clips/h264.mkv"
make -c:v mpeg4 -c:a libmp3lame "$tmp/clips/old.avi"
make -c:v libvpx-vp9 -c:a libopus "$tmp/clips/vp9.webm"
port="$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')"
app="${VSCODE_APP:-/Applications/Visual Studio Code.app}"
bin="$(find "$app/Contents/MacOS" -type f -perm +111 | head -1)"
env -u ELECTRON_RUN_AS_NODE VIDEOHOP_CLIPS="$tmp/clips" VIDEOHOP_PORT="$port" "$bin" \
  --remote-debugging-port="$port" \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding --disable-background-timer-throttling \
  --user-data-dir="$tmp/user" --extensions-dir="$tmp/ext" --disable-workspace-trust \
  --skip-welcome --skip-release-notes --disable-updates \
  --extensionDevelopmentPath="$root" --extensionTestsPath="$root/test/e2e/index.js" >"$tmp/log" 2>&1 || true
cat "$tmp/clips/result.txt" 2>/dev/null || { tail -40 "$tmp/log"; exit 1; }
grep -q '^PASS$' "$tmp/clips/result.txt"
