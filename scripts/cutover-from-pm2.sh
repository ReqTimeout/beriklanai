#!/usr/bin/env bash
set -euo pipefail

if ! command -v pm2 >/dev/null 2>&1; then
  echo "pm2 not found; nothing to cut over"
  exit 0
fi

echo "Stopping PM2 scheduled workers to avoid duplicate execution..."

for app in analytics-daily analytics-morning analytics-weekly analytics-funnel seo-competitor seo-writer worker-seo worker-ads enhanced-alerts agency-commander ads-monitor meta-ads-monitor watchdog-monitor; do
  if pm2 describe "$app" >/dev/null 2>&1; then
    echo "Stopping: $app"
    pm2 stop "$app" || true
    pm2 delete "$app" || true
  fi
done

echo "Saving PM2 state after cutover..."
pm2 save || true

echo "Cutover complete. Verify OpenClaw cron jobs are running before considering telegram-bot changes."