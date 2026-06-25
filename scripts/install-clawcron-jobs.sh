#!/usr/bin/env bash
set -euo pipefail

WORKSPACE="/root/.openclaw/workspace"
TZ_NAME="Asia/Jakarta"
OPENCLAW_URL="${OPENCLAW_URL:-${OPENCLAW_GATEWAY_URL:-}}"
OPENCLAW_TOKEN="${OPENCLAW_TOKEN:-${OPENCLAW_ACCESS_TOKEN:-}}"
OUTBOUND_ENABLE="${OUTBOUND_ENABLE:-0}"
OUTBOUND_CLIENT_ID="${OUTBOUND_CLIENT_ID:-}"
OUTBOUND_ONLY="${OUTBOUND_ONLY:-0}"
OPENCLAW_ARGS=()

if [[ -n "$OPENCLAW_URL" ]]; then
  OPENCLAW_ARGS+=(--url "$OPENCLAW_URL")
fi

if [[ -n "$OPENCLAW_TOKEN" ]]; then
  OPENCLAW_ARGS+=(--token "$OPENCLAW_TOKEN")
fi

require_cmd() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "Missing required command: $1" >&2
    exit 1
  }
}

require_cmd openclaw
require_cmd node

job_id_by_name() {
  local target_name="$1"
  openclaw cron list --all --json "${OPENCLAW_ARGS[@]}" 2>/dev/null | node -e '
    const fs = require("fs");
    const input = fs.readFileSync(0, "utf8").trim();
    if (!input) process.exit(0);
    const payload = JSON.parse(input);
    const jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
    const name = process.argv[1];
    const found = jobs.find((job) => job.name === name);
    if (found?.id) process.stdout.write(String(found.id));
  ' "$target_name"
}

remove_if_exists() {
  local target_name="$1"
  local job_id
  job_id="$(job_id_by_name "$target_name")"
  if [[ -n "$job_id" ]]; then
    echo "Removing existing job: $target_name ($job_id)"
    openclaw cron rm "$job_id" "${OPENCLAW_ARGS[@]}" >/dev/null
  fi
}

add_executor_job() {
  local name="$1"
  local cron_expr="$2"
  local task_name="$3"
  local description="$4"

  remove_if_exists "$name"

  openclaw cron add \
    --name "$name" \
    --description "$description" \
    --cron "$cron_expr" \
    --tz "$TZ_NAME" \
    --session main \
    --system-event "cd $WORKSPACE && node scripts/executor.js $task_name" \
    "${OPENCLAW_ARGS[@]}" >/dev/null

  echo "Installed: $name -> $cron_expr -> $task_name"
}

echo "Installing OpenClaw cron jobs for lightweight executor runtime..."

if [[ "$OUTBOUND_ONLY" != "1" ]]; then
remove_if_exists "seo-writer-hourly"

add_executor_job "seo-writer" "0 */2 * * *" "seo --live" "SEO writer every 2 hours"
add_executor_job "gsc-hourly" "0 * * * *" "gsc" "GSC hourly routine checker"
add_executor_job "gsc-indexer" "0 */2 * * *" "gsc" "GSC routine/index checker"
add_executor_job "backlink-processor" "0 */6 * * *" "backlink" "Backlink batch processor"
add_executor_job "analytics-daily" "0 */6 * * *" "analytics-daily" "Analytics daily log"
add_executor_job "analytics-morning" "30 6 * * *" "analytics-daily" "Analytics morning refresh"
add_executor_job "analytics-weekly" "0 8 * * 1" "analytics-weekly" "Weekly analytics audit"
add_executor_job "analytics-funnel" "30 */6 * * *" "analytics-funnel" "Conversion funnel diagnostics"
add_executor_job "seo-competitor" "0 11 * * 1" "seo-competitor" "Weekly SEO competitor analysis"
add_executor_job "competitor-intelligence" "0 2 * * *" "competitor-intelligence" "Daily competitor and market intelligence tracking"
add_executor_job "ads-monitor" "0 */2 * * *" "ads" "Google Ads patrol (2-hour cadence)"
add_executor_job "ads-daily-report" "0 7 * * *" "ads-daily-report" "Google Ads daily report"
add_executor_job "ads-health-daily" "0 7 * * *" "ads-health-daily" "Google Ads daily health check + anomaly alerts"
add_executor_job "ads-performance-controller" "20 * * * *" "ads-performance-controller --all" "Google Ads hourly maintenance + negative keyword controller"
add_executor_job "strategist-daily" "40 6 * * *" "strategist-daily" "Daily per-client optimization strategist"
add_executor_job "strategist-action-runner" "55 6 * * *" "strategist-action-runner" "Execute approved/safe strategist actions after daily strategist"
add_executor_job "conversion-verification" "15 */6 * * *" "conversion-verification" "Verify conversion tracking health and log critical issues"
add_executor_job "data-freshness-check" "0 0,6,12,18 * * *" "data-freshness-check" "Check per-client data freshness and raise stale-data alerts"
add_executor_job "competitor-research" "0 10 * * 1" "competitor-research" "Weekly competitor and positioning research"
add_executor_job "subagent-pool-manager" "*/15 * * * *" "subagent-pool-manager" "Maintain strategist sub-agent pool capacity"
add_executor_job "ads-weekly-insight" "0 9 * * 1" "ads-weekly-insight" "Google Ads weekly insight"
add_executor_job "ads-weekly-strategy" "30 8 * * 1" "ads-weekly-strategy" "Weekly Ads strategist (recommendations + approval queue)"
add_executor_job "meta-ads-monitor" "5,35 * * * *" "meta-ads" "Meta Ads patrol"
add_executor_job "meta-daily-report" "0 7 * * *" "meta-daily-report" "Meta Ads daily report"
add_executor_job "meta-weekly-insight" "0 9 * * 1" "meta-weekly-insight" "Meta Ads weekly insight"
add_executor_job "meta-campaign-audit" "30 7 * * *" "meta-campaign-audit" "Meta campaign mapping audit + auto draft"
add_executor_job "watchdog-monitor" "0 9 * * *" "watchdog" "Daily watchdog health check"
add_executor_job "cns-watcher" "*/10 * * * *" "cns-watcher" "Heartbeat and cron health monitor"
add_executor_job "dashboard-gen" "*/10 * * * *" "dashboard" "Regenerate dashboard data every 10 min"
add_executor_job "notification-dispatcher" "*/30 * * * *" "notification-dispatcher" "Dispatch queued notifications every 30 min"
add_executor_job "memory-log-sync" "0 * * * *" "strategy-log-sync" "Sync strategy logs to memory every hour"
add_executor_job "budget-pacing-daily" "0 8 * * *" "budget-pacing" "Daily budget pacing check"
add_executor_job "openclaw-controller" "10 */4 * * *" "openclaw-controller --skip-memory" "OpenClaw central controller (learning + strategy + queue)"
add_executor_job "memory-indexer" "0 */6 * * *" "memory-indexer" "Periodic memory indexer"
add_executor_job "service-sheets-sync" "10 3 * * *" "service-sheets-sync" "Sync service_sheets targets with client services"
add_executor_job "reconciliation-daily" "30 3 * * *" "reconciliation-daily" "Daily reconciliation source vs sheet consistency"
add_executor_job "division-scorecard-daily" "20 7 * * *" "division-scorecard-daily" "Daily division scorecard for strategy coverage"
add_executor_job "skill-worker-wire-audit" "50 7 * * *" "skill-worker-wire-audit" "Audit cron->task->skill wiring before briefing AM"
remove_if_exists "owner-brief-am"
remove_if_exists "owner-brief-pm"
remove_if_exists "daily-brief"
# FIXED: WIB → UTC (WIB = UTC+7)
# Morning briefing: 08:00 WIB = 01:00 UTC
# Evening briefing: 17:00 WIB = 10:00 UTC
# Ads AM: 07:00 WIB = 00:00 UTC
# Ads PM: 16:00 WIB = 09:00 UTC
add_executor_job "briefing-orchestrator-am"     "0 1 * * *" "briefing-orchestrator-am"        "Unified morning owner+client briefing (08:00 WIB)"
add_executor_job "briefing-orchestrator-pm"     "0 10 * * *" "briefing-orchestrator-pm --force-prerun" "Unified evening owner+client briefing (17:00 WIB)"
add_executor_job "briefing-orchestrator-am-retry" "5 1 * * *" "briefing-orchestrator-am --dispatch-only"   "Retry morning briefing dispatch (pending/failed only)"
add_executor_job "briefing-orchestrator-pm-retry" "5 10 * * *" "briefing-orchestrator-pm --dispatch-only"   "Retry evening briefing dispatch (pending/failed only)"
add_executor_job "ads-briefing-am"              "0 0 * * *" "ads-briefing-am"                "Google Ads morning brief (07:00 WIB)"
add_executor_job "ads-briefing-pm"              "0 9 * * *" "ads-briefing-pm"                "Google Ads evening brief (16:00 WIB)"
add_executor_job "portfolio-weekly-summary" "30 7 * * 1" "portfolio-weekly-summary" "Weekly portfolio intelligence summary"
add_executor_job "report-daily" "30 6 * * *" "report-daily" "Daily email reports"
add_executor_job "report-weekly" "0 8 * * 1" "report-weekly" "Weekly email reports"
add_executor_job "report-monthly" "0 9 1 * *" "report-monthly" "Monthly email reports"
else
  echo "OUTBOUND_ONLY=1 set: skipping non-outbound cron installation."
fi

# DD6 canonical outbound runtime names. Kept opt-in until Phase 2/4 is approved.
if [[ "$OUTBOUND_ENABLE" == "1" ]]; then
  if [[ -z "$OUTBOUND_CLIENT_ID" ]]; then
    echo "Outbound cron jobs not installed (set OUTBOUND_CLIENT_ID=<client_id> along with OUTBOUND_ENABLE=1)."
  else
    add_executor_job "outbound-prospect-research" "0 6 * * *" "outbound-prospect-research $OUTBOUND_CLIENT_ID" "Outbound prospect research"
    add_executor_job "outbound-email-sender" "0 2 * * *" "outbound-email-sender $OUTBOUND_CLIENT_ID" "Outbound email sender"
    add_executor_job "outbound-form-submitter" "0 3 * * *" "outbound-form-submitter $OUTBOUND_CLIENT_ID" "Outbound contact form submitter"
    add_executor_job "outbound-social-search" "0 4 * * *" "outbound-social-search $OUTBOUND_CLIENT_ID" "Outbound social audience discovery"
    add_executor_job "outbound-dm-sender" "0 5 * * *" "outbound-dm-sender $OUTBOUND_CLIENT_ID" "Outbound social DM sender"
    add_executor_job "outbound-engagement" "30 6 * * *" "outbound-engagement $OUTBOUND_CLIENT_ID" "Outbound social engagement warm-up"
    add_executor_job "outbound-content-learner" "0 20 * * *" "outbound-content-learner $OUTBOUND_CLIENT_ID" "Outbound content learning loop"
    add_executor_job "outbound-weekly-report" "0 18 * * 0" "outbound-weekly-report $OUTBOUND_CLIENT_ID" "Outbound weekly report"
  fi
else
  echo "Outbound cron jobs not installed (set OUTBOUND_ENABLE=1 to enable canonical outbound jobs)."
fi

echo
echo "Installed jobs:"
openclaw cron list --all "${OPENCLAW_ARGS[@]}"