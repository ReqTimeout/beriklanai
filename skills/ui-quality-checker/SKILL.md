---
name: ui-quality-checker
slug: ui-quality-checker
version: 1.0.0
license: MIT
description: |
  Use when: you need to verify UI consistency across the AgencyOS frontend
  against shadboard-inspired design patterns. Run after any batch of changes
  to catch regressions in AdminBadge usage, PageHeader compliance, semantic
  color tokens, font conventions, and localization.
  Don't use when: you only need to build a new page (use wire-builder instead).
  Output: a structured report of violations grouped by file and rule.
metadata:
  openclaw:
    emoji: "🎨"
---

# UI Quality Checker — Shadboard Compliance

Verifies that all admin pages follow the `ADMIN_DESIGN_SYSTEM.md` conventions
established from the shadboard study (`/tmp/opencode/research/shadboard`).

## Rules Checked

| # | Rule | Severity | Auto-fix |
|---|------|----------|----------|
| 1 | AdminBadge used instead of inline badges | error | no |
| 2 | AdminBadge uses valid tones (no "green") | error | yes |
| 3 | PageHeader with breadcrumbs instead of `<h1>` | error | no |
| 4 | HeroKpi for dashboard KPI sections | warn | no |
| 5 | Semantic OKLCH colors (no hardcoded hex/rgb) | error | no |
| 6 | `font-mono tabular-nums` on numeric values | warn | no |
| 7 | Bahasa Indonesia for all visible UI copy | warn | no |
| 8 | No emoji characters in JSX (lucide only) | error | no |
| 9 | AdminTable for data tables (not raw `<table>`) | warn | no |

## Usage

```bash
node skills/ui-quality-checker/scripts/check.js [--fix] [--report path/to/report.md]
```

### Options
- `--fix` — auto-fix AdminBadge tone violations (e.g. "green" → "emerald")
- `--report` — write full report to specified path (default: `reports/ui-quality-check-<date>.md`)

### Exit codes
- `0` — no violations
- `1` — warnings only
- `2` — errors found (blocking)

## When to run
- After every batch of UI changes
- Before marking a P0-P5 phase as complete
- After adding a new admin page
