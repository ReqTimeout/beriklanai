#!/bin/bash
# Rotate agency-cron.log if > 50MB
LOG=/root/.openclaw/workspace/logs/agency-cron.log
MAX_SIZE=$((50 * 1024 * 1024))
if [ -f "$LOG" ] && [ $(stat -c %s "$LOG") -gt $MAX_SIZE ]; then
  tail -c 10485760 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
  echo "[rotate] Truncated $LOG to last 10MB"
fi
