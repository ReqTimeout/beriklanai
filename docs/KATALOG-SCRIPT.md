# KATALOG SCRIPT — 358 Script Backend + 54 Middleware + 23 Outbound

> Dokumentasi lengkap semua script di `scripts/` yang terverifikasi.
> **Metodologi:** ls + static analysis + config/skill-task-map.json + remote API test
> **Terakhir diupdate:** 25 Juni 2026

---

## CARA BACA

- ✅ = Script verified ada di filesystem
- 🔗 = Sudah ter-wiring ke cron/task (dari skill-task-map.json)
- 📊 = Ada data di DB (dari remote API test)
- ⚠️ = Partial/broken
- ❌ = Tidak ada data/broken

---

## 1. GOOGLE ADS DIVISION (55 script)

### Core Pipeline (24 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `google-ads-manager.js` | ✅🔗 | - | Manager utama Google Ads API operations |
| `google-ads-control-loop.js` | ✅🔗 | ✅ | Patrol → Strategist → Batch → Action Runner |
| `google-ads-strategist-agent.js` | ✅🔗 | - | AI analysis per campaign |
| `google-ads-strategist-v2.js` | ✅🔗 | - | Strategist v2 dengan pattern learning |
| `google-ads-pattern-analyzer.js` | ✅🔗 | ✅ | Analyze winning/losing patterns |
| `google-ads-pattern-application.js` | ✅🔗 | ✅ | Apply learned patterns ke campaigns |
| `google-ads-daily-brief.js` | ✅🔗 | ✅ | Daily brief untuk owner |
| `google-ads-anomaly-detector.js` | ✅🔗 | ✅ | Detect anomali spend/performa |
| `google-ads-winning-engine.js` | ✅🔗 | ✅ | Identify & scale winning campaigns |
| `google-ads-quality-score-audit.js` | ✅🔗 | ✅ | Audit quality scores |
| `google-ads-bidding-strategy.js` | ✅🔗 | - | Smart bidding recommendations |
| `google-ads-phase-aware-bidding.js` | ✅🔗 | ✅ | Phase-aware bidding (awareness→conversion) |
| `google-ads-business-context-refresh.js` | ✅🔗 | ✅ | Refresh business context per client |
| `google-ads-mcc-verification.js` | ✅🔗 | ✅ | Verify MCC account access |
| `google-ads-token-refresh.js` | ✅🔗 | ✅ | Refresh OAuth tokens |
| `google-ads-oauth-setup.js` | ✅ | - | Setup OAuth flow |
| `google-ads-oauth-generate.js` | ✅ | - | Generate OAuth URLs |
| `google-ads-execution-test.js` | ✅ | - | Test execution pipeline |
| `google-ads-upgrade-test.js` | ✅ | - | Test upgrade path |
| `google-ads-audience-setup.js` | ✅🔗 | ✅ | Setup audience targeting |
| `google-ads-display-campaign.js` | ✅🔗 | - | Display campaign creation |
| `google-ads-shopping.js` | ✅🔗 | - | Shopping campaign management |
| `google-ads-video-campaign.js` | ✅🔗 | - | Video campaign management |
| `google-ads-webhook-handler.js` | ✅ | - | Webhook event processing |

### Ads Monitoring & Optimization (16 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `ads-monitor.js` | ✅🔗 | ✅ | Main ads monitoring |
| `ads-monitor-patrol-patch.js` | ✅ | - | Patrol patch |
| `ads-health-daily.js` | ✅🔗 | ✅ | Daily health check |
| `ads-performance-controller.js` | ✅🔗 | ✅ | Performance controller |
| `ads-briefing.js` | ✅🔗 | ✅ | Ads briefing generator |
| `ads-strategist.js` | ✅🔗 | - | Ads strategy engine |
| `ads-creative-generator.js` | ✅🔗 | - | Generate ad creatives |
| `ads-notification-logger.js` | ✅ | - | Log notifications |
| `ads-auto-detector.js` | ✅ | - | Auto-detect issues |
| `ads-march-composio-backfill.js` | ✅ | - | Historical data backfill |
| `ad-creative-tracker.js` | ✅🔗 | ✅ | Track creative performance |
| `auto-optimizer-ads.js` | ✅ | - | Auto-optimize campaigns |
| `campaign-optimizer.js` | ✅🔗 | - | Campaign optimization |
| `campaign-diagnosis-engine.js` | ✅ | - | Deep campaign diagnosis |
| `campaign-dna-extractor.js` | ✅🔗 | ✅ | Extract winning patterns |
| `extract-campaign-dna.js` | ✅🔗 | ✅ | DNA extraction for patterns |

### Negative Keywords (7 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `negative-keyword-approval.js` | ✅🔗 | - | Approve negative keywords |
| `negative-keyword-controller.js` | ✅ | - | Controller for neg KW flow |
| `negative-keyword-daily-report.js` | ✅ | - | Daily neg KW report |
| `negative-keyword-learner.js` | ✅ | - | Learn from neg KW data |
| `negative-keyword-log.js` | ✅ | - | Log neg KW changes |
| `negative-keyword-queue-clearer.js` | ✅🔗 | ✅ | Clear neg KW queue |
| `zero-cpc-keyword-miner.js` | ✅🔗 | ✅ | Mine zero-CPC keywords |

### Bidding & Optimization (7 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `phase-aware-bidding.js` | ✅ | - | Phase-aware bidding logic |
| `phase-aware-bidding-executor.js` | ✅🔗 | ✅ | Execute phase-aware bids |
| `dayparting-optimizer.js` | ✅🔗 | ✅ | Optimize ad scheduling |
| `dayparting-precision.js` | ✅🔗 | - | Precision dayparting |
| `device-optimizer.js` | ✅🔗 | ✅ | Device bid optimization |
| `location-optimizer.js` | ✅🔗 | ✅ | Location bid optimization |
| `geo-performance-collector.js` | ✅ | - | Collect geo performance data |

### Supporting (1 script)

| Script | Status | Fungsi |
|--------|--------|--------|
| `winning-campaign-executor.js` | ✅🔗 | Execute winning campaign changes |
| `winning-campaign-executor-test.js` | ✅ | Test winning executor |
| `winning-engine-alert.js` | ✅ | Alert for winning engine |
| `landing-page-correlation.js` | ✅🔗 | ✅ | Correlate LP with ads |
| `budget-pacing-tracker.js` | ✅ | - | Track budget pacing |
| `auction-insights-full.js` | ✅🔗 | - | Full auction insights |

---

## 2. SEO DIVISION (15 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `seo_writer.js` | ✅🔗 | ✅ | AI article writer |
| `seo-competitor-analysis.js` | ✅🔗 | ✅ | Competitor SEO analysis |
| `seo-backlink-orchestrator.js` | ✅🔗 | ✅ | Backlink building orchestrator |
| `backlink-processor.js` | ✅🔗 | ✅ | Process backlink queue |
| `gsc-submission.js` | ✅🔗 | ✅ | Google Search Console submit |
| `rank-math-schema-builder.js` | ✅ | - | RankMath schema builder |
| `rank-tracker.js` | ✅🔗 | ✅ | Track keyword rankings |
| `keyword-intelligence.js` | ✅🔗 | ✅ | Keyword research engine |
| `keyword-miner-wrapper.js` | ✅🔗 | ✅ | Mine new keywords |
| `keyword-input-handler.js` | ✅ | - | Handle keyword inputs |
| `keyword-sheet-tracker.js` | ✅ | - | Track keywords in sheets |
| `keyword-to-seo-sync.js` | ✅ | - | Sync keywords to SEO |
| `wordpress-integration.js` | ✅ | - | WordPress publish integration |
| `backfill-ads.js` | ✅ | - | Backfill ads data |
| `landing-page-optimizer.js` | ✅ | - | LP optimization |

---

## 3. META ADS DIVISION (2 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `meta-ads-monitor.js` | ✅🔗 | ✅ | Meta Ads monitoring |
| `audience-setup.js` | ✅🔗 | ✅ | Meta audience setup |

**Status: ❌ Token invalid, 0 division score, 0 data**

---

## 4. ANALYTICS DIVISION (7 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `analytics-worker.js` | ✅🔗 | ✅ | Main analytics worker |
| `analytics-audit.js` | ✅ | - | Analytics audit |
| `analytics-backfill.js` | ✅ | - | Historical data backfill |
| `conversion-funnel-worker.js` | ✅🔗 | ✅ | Conversion funnel analysis |
| `conversion-optimizer.js` | ✅🔗 | ✅ | Conversion optimization |
| `conversion-verification.js` | ✅🔗 | ✅ | Verify conversions |
| `hourly-metrics-collector.js` | ✅🔗 | ✅ | Collect hourly metrics |

**Status: ✅ Division score 56%, working**

---

## 5. OUTBOUND DIVISION (23 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `outbound/prospect-research.js` | ✅🔗 | ✅ | Prospect research |
| `outbound/prospect-score.js` | ✅🔗 | ✅ | Score prospects |
| `outbound/email-sender.js` | ✅🔗 | ✅ | Send outbound emails |
| `outbound/email-sender-with-pdf.js` | ✅ | - | Email with PDF attachment |
| `outbound/transfer-to-prospect-db.js` | ✅ | - | Transfer to prospect DB |

**Status: ⚠️ 1371 prospects but stalled, 0 score**

---

## 6. BRIEFING DIVISION (10 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `briefing-orchestrator.js` | ✅🔗 | ✅ | Main briefing orchestrator |
| `daily-client-brief.js` | ✅ | - | Daily client brief |
| `daily-client-brief-v2.js` | ✅🔗 | ✅ | Daily brief v2 |
| `daily-morning-brief-v2.js` | ✅ | - | Morning brief v2 |
| `owner-brief.js` | ✅ | - | Owner brief |
| `whatsapp-briefing-messages.js` | ✅ | - | WA briefing messages |
| `whatsapp-morning-client.js` | ✅ | - | WA morning brief |
| `whatsapp-evening-client.js` | ✅ | - | WA evening brief |
| `send-telegram-brief-v2.js` | ✅ | - | Telegram brief |
| `email-renderer.js` | ✅ | - | Email template renderer |

**Status: ⚠️ 0 division score**

---

## 7. STRATEGY & QUEUE (5 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `strategy-executor.js` | ✅🔗 | - | Execute approved strategies |
| `strategy-logger.js` | ✅🔗 | ✅ | Log strategies to Sheet+RAG |
| `queue-system.js` | ✅🔗 | ✅ | Queue management system |
| `queue-processor.runner.js` | ✅🔗 | ✅ | Process queue items |
| `queue-stale-triage.js` | ✅🔗 | - | Triage stale queue items |
| `queue-backlog-maintenance.js` | ✅🔗 | ✅ | Maintain queue backlog |
| `c7-queue-guardrails.js` | ✅🔗 | ✅ | Queue guardrails |

---

## 8. SYSTEM & ORCHESTRATION (25 script)

| Script | Status | Cron | Fungsi |
|--------|--------|------|--------|
| `openclaw-controller.js` | ✅🔗 | ✅ | Main orchestration loop |
| `executor.js` | ✅🔗 | ✅ | Task executor (1,271 LOC) |
| `unified-worker.js` | ✅🔗 | - | Unified worker runner |
| `worker-ads.js` | ✅🔗 | - | Google Ads worker |
| `worker-seo.js` | ✅🔗 | - | SEO worker |
| `worker-main.js` | ✅🔗 | - | Main worker |
| `agency-commander.js` | ✅🔗 | - | Agency commander (PM2 process) |
| `agency-os-supervisor.js` | ✅🔗 | ✅ | OS supervisor |
| `agency-os-watchdog.js` | ✅ | - | OS watchdog |
| `agency-self-heal.js` | ✅ | - | Self-healing script |
| `watchdog-monitor.js` | ✅🔗 | ✅ | Watchdog monitoring |
| `self-healing-worker.js` | ✅ | - | Self-healing worker |
| `self-improving.js` | ✅ | - | Self-improving system |
| `self-improving-wrapper.js` | ✅ | - | Self-improving wrapper |
| `heartbeat-self-improving.js` | ✅ | - | Heartbeat monitor |
| `supervision-layer.js` | ✅🔗 | ✅ | Supervision layer |
| `subagent-dispatcher.js` | ✅🔗 | ✅ | Subagent dispatcher |
| `subagent-pool-manager.js` | ✅🔗 | ✅ | Subagent pool manager |
| `subagent-strategy-composer.js` | ✅🔗 | ✅ | Strategy composer |
| `memory-indexer.js` | ✅🔗 | ✅ | Memory indexer |
| `memory-auto-sync.js` | ✅ | - | Auto-sync memory |
| `memory-tier-populator.js` | ✅ | - | Populate memory tiers |
| `cns-watcher.js` | ✅🔗 | ✅ | CNS watcher |
| `notification-dispatcher.js` | ✅🔗 | ✅ | Dispatch notifications |
| `data-freshness-check.js` | ✅🔗 | ✅ | Check data freshness |

---

## 9. MIDDLEWARE (54 script)

Core middleware di `scripts/middleware/`:

| Script | Fungsi |
|--------|--------|
| `brain-bridge.js` | OpenClaw Brain (GPT-4.1) integration |
| `openrouter-client.js` | Multi-model fallback (8 models) |
| `gemini-strategist.js` | Gemini API strategist |
| `llm-bridge.js` | LLM bridge layer |
| `skill-bridge.js` | Skill execution bridge |
| `skill-executor.js` | Skill executor |
| `credential-resolver.js` | Credential management |
| `credential-vault.js` | Credential vault |
| `division-scorer.js` | Division score calculator |
| `notification-system.js` | Notification system |
| `cron-watcher.js` | Cron monitoring |
| `action-prioritizer.js` | Queue action prioritizer |
| `strategy-composer.js` | Strategy composition |
| `ai-learning-engine.js` | AI learning engine (1,231 LOC) |
| `terminal-chat.js` | Terminal chat interface |
| `invoicing-routes.js` | Invoice management |
| `tags-routes.js` | Tag management |
| `teams-routes.js` | Team management |
| `brain-config-routes.js` | Brain configuration |
| `openclaw-controller-routes.js` | Controller routes |
| `data-importer.js` | Data import |
| `data-validator.js` | Data validation |
| `drive-manager.js` | Google Drive management |
| `mailer.js` | Email sending |
| `work-logger.js` | Work logging |

---

## 10. SUPPORTING SCRIPTS

### API Routes (4 script)

| Script | Fungsi |
|--------|--------|
| `chat-server.js` | Main Express server (13,410 LOC) |
| `api-p2-routes.js` | Phase 2 API routes |
| `api-diagnosis-routes.js` | Diagnosis API routes |
| `api-client-diagnosis-routes.js` | Client diagnosis routes |
| `api-admin-comprehensive.js` | Comprehensive admin API |
| `api-admin-dashboard.js` | Dashboard API |

### Data & Backfill (10 script)

| Script | Fungsi |
|--------|--------|
| `backfill-ads.js` | Backfill ads data |
| `backfill_bestproperty.js` | Backfill BestProperty data |
| `backfill_nov.js` | Backfill November data |
| `sync_all_data.js` | Sync all data |
| `sync_all_history.js` | Sync all history |
| `sync_last_30_days.js` | Sync last 30 days |
| `populate-historical-ads.js` | Populate historical ads |
| `google-sheets-keyword-importer.js` | Import keywords from Sheets |
| `service-sheets-sync.js` | Sync service sheets |
| `sheets_native_sync.js` | Native sheets sync |

### Report & PDF (7 script)

| Script | Fungsi |
|--------|--------|
| `pdf-weekly-report.js` | Weekly PDF report |
| `pdf-weekly-report-v2.js` | Weekly PDF v2 |
| `pdf-monthly-report.js` | Monthly PDF report |
| `pdf-weekly-orchestrator.js` | Weekly PDF orchestrator |
| `pdf-template-layout.js` | PDF template |
| `report-generator.js` | Report generator |
| `report-pdf-generator.js` | PDF report generator |

### Utility & Check (20+ script)

| Script | Fungsi |
|--------|--------|
| `check-credentials.js` | Check API credentials |
| `check-clients.js` | Check client status |
| `check-api-status.js` | Check API status |
| `health-audit.js` | Health audit |
| `db-backup.js` | Database backup |
| `db-init.js` | Database init |
| `db-migrate.js` | Database migration |
| `admin-cli.js` | Admin CLI |
| `gen-admin-token.js` | Generate admin token |
| `auth-generator.js` | Auth generator |

---

## SKILL-TASK MAPPING (dari config/skill-task-map.json)

130+ task-to-skill mappings. Contoh:

```
google-ads-control-loop → digital-marketing, campaign-optimizer, keyword-miner
seo-writer → seo-research-master, portfolio-strategy-skill
meta-ads-monitor → experimentation-skill
analytics-daily → causal-attribution-skill
outbound-email-sender → gmail, email-mail-master, copywriting-pro
briefing-orchestrator → executive-narrative-skill
memory-indexer → policy-compliance-skill
```

85+ cronTaskMap entries menghubungkan cron jobs ke scripts:
```
ads-monitor → ads task
seo-writer → seo task
analytics-weekly → analytics task
outbound-prospect-research → outbound task
strategist-action-runner → strategy task
```
