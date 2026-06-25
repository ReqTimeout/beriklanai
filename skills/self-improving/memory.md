# Agency OS Permanent Memory - Core Patterns

## April 17, 2026 Sync
- Pattern: After checklist milestone update, immediately propagate updates to MEMORY, AGENTS/agent, SOP, and memory-tier files.
- Rule: Cron health claims require run-history evidence per critical job, not only scheduler list status.
- Rule: For weekly jobs, evaluate stability in weekly horizon to avoid false negative DoD decisions.
- Pattern: Google Ads DNA roadmap closure must include 3-step proof (baseline evidence, signature/evidence tuning, threshold comparison).
- Rule: Calibration run with relaxed threshold is allowed only in controlled mode and must be followed by production-state restore.
- Rule: If calibration causes low-evidence promotion, rollback both table flags (`google_ads_patterns`) and playbook payload side-effects.

## Communication & Notifications
- Pattern: Always configure cron jobs with `delivery: { mode: "announce" }` for real-time Telegram feedback.
- Rule: Proactive alerts over reactive logs. If an error occurs, send alert immediately to Telegram.

## Worker Development
- Pattern: Use `if (require.main === module)` guard in all script files to prevent unwanted execution when imported by `executor.js`.
- Rule: All workers must implement a "health-check" endpoint or log to `agency.db` via `logTaskStatus`.

## API Integration & Error Handling
- Pattern: Always use batch writes (`appendRowsToSheet`) for Google Sheets to avoid "Quota Exceeded" (429) errors.
- Rule: If DNS resolution fails (EAI_AGAIN), force system to use 8.8.8.8 for API stability.

## Monitoring
- Rule: Use `watchdog-monitor.js` to verify sheet freshness across multiple potential tabs.
- Rule: Any failure in `audit-logs.js` triggers immediate system alert for manual or auto-re-run.
