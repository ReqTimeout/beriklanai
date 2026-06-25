#!/usr/bin/env bash
set -euo pipefail

echo "=== OpenClaw Cron Status ==="
openclaw cron status || true

echo
echo "=== OpenClaw Cron Jobs ==="
openclaw cron list --all || true

echo
echo "=== Executor Smoke Tests ==="
cd /root/.openclaw/workspace
node -c scripts/executor.js
node scripts/executor.js watchdog >/tmp/openclaw-watchdog-smoke.log 2>&1 || true
tail -20 /tmp/openclaw-watchdog-smoke.log || true

echo
echo "=== PM2 Processes (overlap risk) ==="
if command -v pm2 >/dev/null 2>&1; then
  pm2 list || true
else
  echo "pm2 not installed"
fi

echo
echo "Validation complete. Review overlap before disabling PM2 scheduled workers."