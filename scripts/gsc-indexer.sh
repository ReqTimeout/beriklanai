#!/bin/bash
# GSC Indexer - Native Bash (Uses Curl)
source /root/.openclaw/workspace/.env

GATEWAY_URL="${OPENCLAW_GATEWAY_URL:-http://127.0.0.1:18789}"
GATEWAY_TOKEN="${OPENCLAW_TOKEN:-${OPENCLAW_ACCESS_TOKEN:-}}"

URL=$1
echo "[GSC-Indexer] Submitting URL: $URL"

# Submit to Google Indexing API using curl
curl -s -H "Authorization: Bearer $GATEWAY_TOKEN" \
  -H "Content-Type: application/json" \
  -X POST \
  "$GATEWAY_URL/google-indexing/v3/urlNotifications:publish" \
  -d "{\"url\": \"$URL\", \"type\": \"URL_UPDATED\"}"
