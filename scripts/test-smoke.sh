#!/bin/bash
# ===================================================
# E1 Smoke Test Suite — Agency OS API Endpoints
# Tests all critical endpoints for availability
# Usage: bash scripts/test-smoke.sh
# ===================================================

set -euo pipefail

BASE="http://localhost:3000"
PASS=0
FAIL=0
TOTAL=0
ERRORS=""

# Colors
GREEN='\033[0;32m'
RED='\033[0;31m'
YELLOW='\033[0;33m'
NC='\033[0m'

# Auth
ACCESS_KEY="E4im9pT8YODGHYo8kBJLfAC1B_50cEO1GOnmopkhzUQ"
TOKEN=$(curl -s -X POST "$BASE/api/admin/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"access_key\":\"$ACCESS_KEY\"}" | grep -o '"token":"[^"]*"' | cut -d'"' -f4)

if [[ -z "$TOKEN" ]]; then
  echo -e "${RED}FATAL: Could not obtain auth token${NC}"
  exit 1
fi

echo "====================================="
echo "  AGENCY OS — SMOKE TEST SUITE (E1)"
echo "====================================="
echo "Token: ${TOKEN:0:12}..."
echo ""

check() {
  local method=$1
  local path=$2
  local expected=$3
  local label=${4:-"$method $path"}
  local body=${5:-""}
  TOTAL=$((TOTAL + 1))

  local args=(-s -o /dev/null -w "%{http_code}" -X "$method" "$BASE$path" -H "X-Admin-Token: $TOKEN")
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" -d "$body")
  fi

  local code
  code=$(curl "${args[@]}" 2>/dev/null || echo "000")

  if [[ "$code" == "$expected" ]]; then
    PASS=$((PASS + 1))
    echo -e "  ${GREEN}✓${NC} [$code] $label"
  else
    FAIL=$((FAIL + 1))
    ERRORS="${ERRORS}\n  ✗ [$code] $label (expected $expected)"
    echo -e "  ${RED}✗${NC} [$code] $label (expected $expected)"
  fi
}

# ─── Public / Static ──────────────────────────────
echo "── Public Routes ──"
check GET "/" 302 "GET / (landing redirect)"
check GET "/index.html" 302 "GET /index.html (redirect)"
check GET "/admin.html" 200 "GET /admin.html (with valid token)"

# ─── Auth ──────────────────────────────────────────
echo ""
echo "── Auth ──"
check POST "/api/admin/auth/login" 200 "POST admin login" "{\"access_key\":\"$ACCESS_KEY\"}"
check GET "/api/admin/auth/status" 200 "GET auth status"
check POST "/api/admin/auth/logout" 200 "POST admin logout"

# ─── Health ────────────────────────────────────────
echo ""
echo "── Health ──"
check GET "/api/health/workers-status" 200 "GET workers status"
check GET "/api/health/ws-status" 200 "GET WebSocket status"

# ─── Admin Dashboard ───────────────────────────────
echo ""
echo "── Dashboard / Comprehensive ──"
check GET "/api/admin/dashboard" 200 "GET admin dashboard"
check GET "/api/admin/comprehensive" 200 "GET comprehensive"
check GET "/api/admin/access-readiness" 200 "GET access readiness"

# ─── Clients ───────────────────────────────────────
echo ""
echo "── Clients ──"
check GET "/api/admin/clients" 200 "GET clients list"

# ─── Crons / Workers ──────────────────────────────
echo ""
echo "── Crons & Workers ──"
check GET "/api/admin/cron/status" 200 "GET cron status"
check GET "/api/admin/crons" 200 "GET crons list"

# ─── Approvals / Queue ─────────────────────────────
echo ""
echo "── Approvals & Queue ──"
check GET "/api/admin/approvals" 200 "GET approvals list"
check GET "/api/admin/approvals?status=pending" 200 "GET pending approvals"
check GET "/api/admin/queues/stale-triage" 200 "GET stale approval triage summary"

# ─── Alerts ────────────────────────────────────────
echo ""
echo "── Alerts ──"
check GET "/api/admin/alerts" 200 "GET alerts"

# ─── Skills ────────────────────────────────────────
echo ""
echo "── Skills ──"
check GET "/api/admin/skills" 200 "GET skills list"
check GET "/api/admin/skill-compliance" 200 "GET skill compliance"

# ─── Credentials ───────────────────────────────────
echo ""
echo "── Credentials ──"
check GET "/api/admin/credentials" 200 "GET credentials"

# ─── Logs / Insights ──────────────────────────────
echo ""
echo "── Logs & Insights ──"
check GET "/api/admin/logs" 200 "GET logs"
check GET "/api/admin/insights" 200 "GET insights"

# ─── Brain / Chat ──────────────────────────────────
echo ""
echo "── Brain & Chat ──"
check GET "/api/admin/brain/status" 200 "GET brain status"
check GET "/api/admin/brain/memory" 200 "GET brain memory"
check GET "/api/admin/chat-terminal/history" 200 "GET chat history"

# ─── Prompts ───────────────────────────────────────
echo ""
echo "── Prompts ──"
check GET "/api/admin/prompts" 200 "GET prompts"

# ─── Sheet / Import ───────────────────────────────
echo ""
echo "── Sheets ──"
check GET "/api/admin/sheet-audit" 200 "GET sheet audit"
check GET "/api/admin/sheet-columns/catalog" 200 "GET sheet columns catalog"
check GET "/api/admin/import-history" 200 "GET import history"
check GET "/api/admin/clients-data-status" 200 "GET clients data status"

# ─── Maton Connections ─────────────────────────────
echo ""
echo "── Maton ──"
check GET "/api/admin/maton/connections" 200 "GET maton connections"

# ─── 404 / Invalid ─────────────────────────────────
echo ""
echo "── Error Handling ──"
check GET "/api/this-does-not-exist" 404 "GET nonexistent route"
check POST "/api/admin/auth/login" 401 "POST login bad key" '{"access_key":"wrong"}'

# ─── Summary ───────────────────────────────────────
echo ""
echo "====================================="
RATE=$((PASS * 100 / TOTAL))
if [[ $FAIL -eq 0 ]]; then
  echo -e "  ${GREEN}ALL PASS: $PASS/$TOTAL ($RATE%)${NC}"
else
  echo -e "  ${YELLOW}RESULT: $PASS/$TOTAL passed ($RATE%), $FAIL failed${NC}"
  echo -e "${RED}$ERRORS${NC}"
fi
echo "====================================="
exit $FAIL
