#!/bin/bash
# Ads Monitor - Lightweight Bash (Hourly)
source /root/.openclaw/workspace/.env
GATEWAY_URL="${OPENCLAW_GATEWAY_URL:-http://127.0.0.1:18789}"
GATEWAY_TOKEN="${OPENCLAW_TOKEN:-${OPENCLAW_ACCESS_TOKEN:-}}"

curl -s -H "Authorization: Bearer $GATEWAY_TOKEN" -H "Content-Type: application/json" -X POST "$GATEWAY_URL/google-ads/v23/customers/5727966750/googleAds:search" -d '{"query": "SELECT campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE campaign.status = '\''ENABLED'\'' AND segments.date DURING TODAY"}'
