#!/bin/bash
# Safe screenshot script — no browser session, no VS Code coupling
# Usage: ./safe-screenshot.sh <url> <output.png> [width] [height] [cookie]

URL="${1:-http://127.0.0.1:3001/admin/dashboard}"
OUT="${2:-/tmp/screenshot.png}"
WIDTH="${3:-1600}"
HEIGHT="${4:-2400}"
COOKIE="${5:-admin_token=eyJyb2xlIjoiYWRtaW4iLCJpYXQiOjE3ODE4NTUxODAsImV4cCI6MTc4MTg5ODM4MH0.ed8b06d5b240f19d285f481a6a2327b222faadb486a6027d90e048f5febacd21}"

mkdir -p "$(dirname "$OUT")"

# Use chromium headless directly (no Playwright session, no VS Code coupling)
chromium-browser \
  --headless=new \
  --no-sandbox \
  --disable-gpu \
  --hide-scrollbars \
  --disable-dev-shm-usage \
  --virtual-time-budget=8000 \
  --window-size=${WIDTH},${HEIGHT} \
  --screenshot="$OUT" \
  --user-data-dir=/tmp/chrome-screenshot-data \
  "$URL" \
  2>/dev/null

if [ -f "$OUT" ]; then
  size=$(stat -c %s "$OUT")
  echo "✅ Screenshot saved: $OUT ($size bytes, ${WIDTH}x${HEIGHT})"
else
  echo "❌ Screenshot failed"
  exit 1
fi
