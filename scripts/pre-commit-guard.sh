#!/usr/bin/env bash
set -euo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

staged_files="$(git diff --cached --name-only --diff-filter=ACMR)"
if [[ -z "$staged_files" ]]; then
  echo "[guard] No staged files."
  exit 0
fi

mapfile -t js_files < <(printf '%s\n' "$staged_files" | awk '
  /\.js$|\.cjs$|\.mjs$/ {
    if ($0 !~ /^node_modules\// && $0 !~ /^go\/pkg\/mod\// && $0 !~ /^logs\//) {
      print $0
    }
  }
')

if [[ ${#js_files[@]} -eq 0 ]]; then
  echo "[guard] No staged JavaScript files."
  exit 0
fi

echo "[guard] Running staged JS syntax checks (${#js_files[@]} files)..."
if ! node scripts/syntax-gate.js "${js_files[@]}"; then
  echo "[guard] Commit blocked by syntax gate."
  exit 1
fi

fail=0

for file in "${js_files[@]}"; do
  if [[ ! -f "$file" ]]; then
    continue
  fi

  staged_content="$(git show ":$file" 2>/dev/null || true)"
  if [[ -n "$staged_content" ]] && printf '%s\n' "$staged_content" | grep -Eq '\{[^}]*\bmain[[:space:]]+as[[:space:]]+[A-Za-z_$][A-Za-z0-9_$]*[^}]*\}'; then
    echo "[guard] FAIL CommonJS alias pattern in $file: { main as ... }"
    fail=1
  fi
done

if [[ $fail -ne 0 ]]; then
  echo "[guard] Commit blocked. Fix syntax/CommonJS alias issues first."
  exit 1
fi

echo "[guard] PASS"
