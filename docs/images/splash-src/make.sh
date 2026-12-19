#!/bin/sh
# 重新生成 docs/images/splash-icon.gif。需要：Node 22、本机 Chrome、ffmpeg。
# 首次在本目录执行一次：npm i --no-save playwright
set -e
cd "$(dirname "$0")"
TMP=$(mktemp -d)
node build.mjs
node shoot.mjs "$TMP/frames"
ffmpeg -y -loglevel error -framerate 25 -i "$TMP/frames/f%04d.png" -vf "palettegen=max_colors=256:stats_mode=diff" "$TMP/pal.png"
ffmpeg -y -loglevel error -framerate 25 -i "$TMP/frames/f%04d.png" -i "$TMP/pal.png" \
  -lavfi "paletteuse=dither=sierra2_4a:diff_mode=rectangle" -loop 0 ../splash-icon.gif
ffmpeg -y -loglevel error -i "$TMP/frames/f%04d.png" \
  -vf "select='eq(n\,12)+eq(n\,35)+eq(n\,52)+eq(n\,80)',tile=2x2:padding=8:color=white" -frames:v 1 "$TMP/preview.png"
rm -rf "$TMP/frames"
ls -l ../splash-icon.gif
echo "四帧预览：$TMP/preview.png"
