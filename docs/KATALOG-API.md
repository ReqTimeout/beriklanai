# 🔌 KATALOG API ENDPOINTS — Division Dashboard

> Dokumentasi 230+ REST API endpoint untuk membangun Division Dashboard.
> Semua endpoint berada di bawah `/api/admin/` dan membutuhkan autentikasi.

---

## 1. DASHBOARD & OVERVIEW

| Method | Path | Deskripsi | Parameter |
|--------|------|-----------|-----------|
| GET | `/api/admin/dashboard` | Main dashboard data | — |
| GET | `/api/admin/dashboard-lite` | Lightweight dashboard | — |
| GET | `/api/admin/dashboard/overview` | Ringkasan overview | — |
| GET | `/api/admin/dashboard/daily-changes` | Perubahan harian | — |
| GET | `/api/admin/dashboard-combined` | Dashboard gabungan | — |
| GET | `/api/admin/division-health` | Kesehatan divisi | — |
| GET | `/api/admin/division-scores` | Skor 5 divisi per client | — |
| GET | `/api/admin/action-center` | Action center overview | — |
| GET | `/api/admin/sidebar-counts` | Badge counts sidebar | — |
| GET | `/api/admin/insights` | AI-generated insights | — |

---

## 2. CLIENTS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/clients` | List semua client |
| GET | `/api/admin/clients/:id` | Detail client |
| POST | `/api/admin/clients` | Create client |
| PUT | `/api/admin/clients/:id` | Update client |
| DELETE | `/api/admin/clients/:id` | Delete client |
| GET | `/api/admin/clients/:id/dashboard` | Dashboard specific client |
| GET | `/api/admin/clients/:id/divisional-data` | Data divisi per client |
| GET | `/api/admin/clients/:id/completeness` | Setup completeness |
| GET | `/api/admin/clients/:id/data-status` | Data sync status |
| GET | `/api/admin/clients/:id/credentials` | Credential client |
| GET | `/api/admin/clients/:id/ads-detail` | Ads detail |
| GET | `/api/admin/clients/:id/seo-detail` | SEO detail |
| GET | `/api/admin/clients/:id/articles` | Articles list |
| GET | `/api/admin/clients/:id/workers` | Workers per client |
| POST | `/api/admin/clients/:id/sync-ads` | Sync ads data |
| POST | `/api/admin/clients/:id/ai-learn` | Trigger AI learning |
| GET | `/api/admin/clients/:id/ai-learn-status` | Status learning |
| GET | `/api/admin/clients/:id/ai-insights` | AI insights |
| GET | `/api/admin/clients/:id/learning` | Learning data |
| GET | `/api/admin/clients/:id/playbooks` | Playbooks per client |
| GET | `/api/admin/comprehensive` | Comprehensive client data |

---

## 3. CHANNELS (Per Divisi)

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/channels/google-ads/summary` | Google Ads summary |
| GET | `/api/admin/channels/meta-ads/summary` | Meta Ads summary |
| GET | `/api/admin/channels/seo/summary` | SEO summary |
| GET | `/api/admin/channels/whatsapp/summary` | WhatsApp summary |
| GET | `/api/admin/channels/email/summary` | Email summary |
| GET | `/api/admin/analytics/:clientId` | Analytics data |
| GET | `/api/admin/ads-profile/:clientRef` | Ads profile |
| POST | `/api/admin/ads-profile/:clientRef` | Update ads profile |
| GET | `/api/admin/gsc/indexing-status` | GSC indexing status |
| POST | `/api/admin/gsc/resubmit` | Resubmit URL ke GSC |
| POST | `/api/admin/campaign/diagnosis` | Campaign diagnosis |

---

## 4. QUEUES & APPROVALS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/queues` | List all queues |
| GET | `/api/admin/queues/stats` | Queue statistics |
| GET | `/api/admin/queues/count` | Count by type |
| GET | `/api/admin/queues/brain` | Brain-generated queues |
| GET | `/api/admin/queues/human` | Human-input queues |
| GET | `/api/admin/queues/worker` | Worker-generated queues |
| GET | `/api/admin/queues/ads-approvals` | Ads approval queues |
| GET | `/api/admin/queues/stale-triage` | Stale queue triage |
| GET | `/api/admin/queues/dead-letter` | Dead letter queue |
| GET | `/api/admin/queues/:id/execution-status` | Execution status |
| POST | `/api/admin/queues/:id/approve` | Approve queue item |
| POST | `/api/admin/queues/:id/reject` | Reject queue item |
| POST | `/api/admin/queues/bulk` | Bulk action |
| POST | `/api/admin/queues/process` | Process queues |
| POST | `/api/admin/queues/dispatch` | Dispatch queues |
| POST | `/api/admin/queues/dead-letter/:id/retry` | Retry dead letter |
| POST | `/api/admin/queues/dead-letter/:id/dismiss` | Dismiss dead letter |
| GET | `/api/admin/approvals` | Approvals list |
| POST | `/api/admin/approvals/:id/action` | Approval action |

---

## 5. STRATEGY & LEARNING

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/strategy` | Strategy overview |
| GET | `/api/admin/strategy/history` | Strategy history |
| GET | `/api/admin/strategy/timeline` | Strategy timeline |
| GET | `/api/admin/strategy/compare` | Strategy comparison |
| POST | `/api/admin/strategy/execute` | Execute strategy |
| GET | `/api/admin/strategy-actions` | Strategy actions list |
| GET | `/api/admin/actions/by-division` | Actions by division |
| POST | `/api/admin/action/score` | Score an action |
| POST | `/api/admin/action/strategy` | Trigger strategy |
| POST | `/api/admin/action/run-task` | Run a task |
| POST | `/api/admin/action/run-cron-job` | Run cron job |
| GET | `/api/admin/ai-learning/status` | AI learning status |
| GET | `/api/admin/ai-learning/result/:jobId` | Learning result |
| POST | `/api/admin/learning/trigger/:clientId` | Trigger learning |
| GET | `/api/admin/learning/monthly` | Monthly learning |
| GET | `/api/admin/learning/patterns` | Learning patterns |
| GET | `/api/admin/learning/confidence` | Learning confidence |
| GET | `/api/admin/playbooks` | List playbooks |
| POST | `/api/admin/playbooks/generate` | Generate playbook |
| POST | `/api/admin/playbooks/apply` | Apply playbook |

---

## 6. WORKERS & CRON

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/workers` | List workers |
| GET | `/api/admin/workers/status` | Workers health status |
| POST | `/api/admin/workers/run` | Run worker |
| POST | `/api/admin/workers/pause` | Pause worker |
| POST | `/api/admin/workers/reset` | Reset worker |
| GET | `/api/admin/worker-logs` | Worker logs |
| GET | `/api/admin/skills` | List skills |
| GET | `/api/admin/skills/usage` | Skills usage stats |
| POST | `/api/admin/skills/toggle` | Toggle skill |
| GET | `/api/admin/crons` | List cron jobs |
| GET | `/api/admin/cron/status` | Cron service status |
| GET | `/api/admin/cron/linux` | Linux crontab status |
| POST | `/api/admin/crons/run` | Run a cron |

---

## 7. ALERTS & NOTIFICATIONS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/alerts` | List alerts |
| GET | `/api/admin/alerts/count` | Alert count |
| GET | `/api/admin/alerts/summary` | Alert summary |
| GET | `/api/admin/alerts/recent` | Recent alerts |
| GET | `/api/admin/alerts/types` | Alert types |
| POST | `/api/admin/alerts/:id/dismiss` | Dismiss alert |
| POST | `/api/admin/alerts/:id/acknowledge` | Acknowledge alert |
| POST | `/api/admin/alerts/:id/snooze` | Snooze alert |
| POST | `/api/admin/alerts/:id/resolve-with-note` | Resolve with note |
| POST | `/api/admin/alerts/bulk` | Bulk alert action |
| GET | `/api/admin/notifications` | List notifications |
| GET | `/api/admin/notifications/stats` | Notification stats |
| POST | `/api/admin/notifications/read-all` | Mark all read |
| GET | `/api/admin/notification/preferences` | Get preferences |
| POST | `/api/admin/notification/preferences` | Update preferences |

---

## 8. REPORTS & BRIEFING

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/reports` | List reports |
| GET | `/api/admin/reports/available` | Available reports |
| GET | `/api/admin/reports/status` | Report generation status |
| POST | `/api/admin/reports/send-all` | Send all reports |
| GET | `/api/admin/clients/:id/report/download` | Download report |
| POST | `/api/admin/clients/:id/report/send` | Send report |
| GET | `/api/admin/briefing` | Get briefing |
| GET | `/api/admin/briefing/history` | Briefing history |
| POST | `/api/admin/briefing/send` | Send briefing |
| GET | `/api/admin/history` | History list |
| GET | `/api/admin/activity` | Activity list |

---

## 9. OUTBOUND

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/outbound/dashboard` | Outbound dashboard |
| GET | `/api/admin/outbound/prospects` | Prospects list |
| GET | `/api/admin/outbound/emails` | Emails list |
| GET | `/api/admin/outbound/log` | Activity log |
| GET | `/api/admin/outbound/campaigns` | Campaigns list |
| POST | `/api/admin/outbound/campaigns` | Create campaign |
| POST | `/api/admin/outbound/pipeline/run` | Run pipeline step |
| POST | `/api/admin/outbound/prospects/scrape` | Scrape prospects |
| GET | `/api/admin/outbound/templates` | Email templates |
| POST | `/api/admin/outbound/prospects/import` | Import prospects |

---

## 10. CREDENTIALS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/credentials` | List credentials |
| GET | `/api/admin/credentials/rich` | Credentials with extra info |
| GET | `/api/admin/credentials/quota` | API quota status |
| POST | `/api/admin/credentials/check` | Check credential validity |
| POST | `/api/admin/credentials/test-all` | Test all credentials |
| PUT | `/api/admin/credentials/:credId/toggle` | Toggle credential |
| DELETE | `/api/admin/credentials/:credId` | Delete credential |
| POST | `/api/admin/credentials/oauth/url` | OAuth URL |
| POST | `/api/admin/credentials/oauth/exchange` | Exchange OAuth code |

---

## 11. COMPETITORS & MARKET

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/competitors/:clientId` | Competitors list |
| GET | `/api/admin/competitors/:clientId/trends` | Competitor trends |
| POST | `/api/admin/competitors/:clientId/add` | Add competitor |
| POST | `/api/admin/competitors/:clientId/remove` | Remove competitor |
| GET | `/api/admin/competitive-alerts` | Competitive alerts |
| GET | `/api/admin/market-research/:clientId` | Market research |
| GET | `/api/admin/niche-benchmarks` | Niche benchmarks |
| GET | `/api/admin/niche-comparison/:clientId` | Niche comparison |

---

## 12. AI & BRAIN

| Method | Path | Deskripsi |
|--------|------|-----------|
| POST | `/api/admin/ask-brain` | Ask AI Brain |
| POST | `/api/admin/rag/query` | RAG query |
| POST | `/api/admin/rag/learn` | RAG learn |
| GET | `/api/admin/rag/status` | RAG status |
| POST | `/api/admin/command` | System command |
| GET | `/api/admin/brain/status` | Brain status |
| GET | `/api/admin/brain/providers` | AI providers + models |
| GET | `/api/admin/brain/config` | Brain configuration |
| PUT | `/api/admin/brain/config` | Update brain config |
| POST | `/api/admin/brain/test` | Test brain with prompt |

---

## 13. DIAGNOSIS & LP AUDIT

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/diagnosis/:id/status` | Diagnosis status |
| GET | `/api/admin/diagnosis/:id/report` | Diagnosis report |
| POST | `/api/admin/diagnosis/:id/run` | Run diagnosis |
| GET | `/api/admin/lp-audit/summary` | LP audit summary |
| GET | `/api/admin/lp-audit/pages` | LP audit pages |
| POST | `/api/admin/lp-audit/run` | Run LP audit |
| POST | `/api/admin/lp-audit/ai-analysis` | AI analysis of LP |

---

## 14. SETTINGS & CONFIG

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/settings` | App settings |
| PUT | `/api/admin/settings` | Update settings |
| GET | `/api/admin/shortcuts` | Keyboard shortcuts |
| GET | `/api/admin/prompts` | AI prompts list |
| PUT | `/api/admin/prompts/:task` | Update prompt |

---

## 15. KEYWORDS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/keywords/intelligence` | AI keyword intelligence |
| GET | `/api/admin/keywords/seo` | SEO keyword tracking |
| GET | `/api/admin/keywords/zero-cpc` | Zero-CPC opportunities |
| POST | `/api/admin/keywords/bulk-action` | Bulk keyword action |
| POST | `/api/admin/clients/:id/seo-keywords` | Update SEO keywords |

---

## 16. SYSTEM HEALTH

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/health` | Basic health check |
| GET | `/api/health/workers-status` | Worker status health |
| GET | `/api/health/ws-status` | WebSocket status |
| GET | `/api/admin/health-summary` | Health summary |
| GET | `/api/admin/health-score` | System health score |
| GET | `/api/admin/external-api-health` | External API health |
| GET | `/api/admin/skill-compliance` | Skill compliance audit |

---

## 17. OPENCLAW CONTROLLER

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/openclaw-controller/status` | Controller status |
| GET | `/api/admin/openclaw-controller/recent-runs` | Recent runs |
| GET | `/api/admin/openclaw-controller/stages` | Stages manifest |
| GET | `/api/admin/openclaw-controller/clients` | Per-client impact |
| GET | `/api/admin/openclaw-controller/queue-impact` | Queue impact |
| POST | `/api/admin/openclaw-controller/run` | Run controller manually |

---

## 18. INVOICING & TEAMS & TAGS

| Method | Path | Deskripsi |
|--------|------|-----------|
| GET | `/api/admin/invoicing` | List invoices |
| POST | `/api/admin/invoicing` | Create invoice |
| PATCH | `/api/admin/invoicing/:id` | Update invoice |
| GET | `/api/admin/teams` | List teams |
| POST | `/api/admin/teams` | Create team |
| POST | `/api/admin/teams/:id/members` | Add team member |
| GET | `/api/admin/tags` | List tags |
| POST | `/api/admin/tags` | Create tag |
| POST | `/api/admin/tags/:id/assign` | Assign tag |

---

## 19. CLIENT-FACING API (No Admin Auth)

| Method | Path | Deskripsi |
|--------|------|-----------|
| POST | `/api/auth/login` | Client login |
| GET | `/api/client/dashboard` | Client dashboard |
| GET | `/api/client/roi` | Client ROI |
| GET | `/api/client/feedback` | Get feedback |
| POST | `/api/client/feedback` | Submit feedback |
| GET | `/api/client/report/download` | Download report |

---

## 20. WEBSOCKET EVENTS

| Channel | Event | Payload |
|---------|-------|---------|
| `dashboard` | `score-update` | `{ clientId, scores }` |
| `dashboard` | `alert-new` | `{ alertId, level, message }` |
| `workers` | `worker-status` | `{ workerName, status }` |
| `queues` | `queue-change` | `{ queueId, status }` |
| `notifications` | `notification` | `{ type, message }` |
| `learning` | `learning-update` | `{ clientId, status }` |

```javascript
// Connect to WebSocket
const ws = new WebSocket('ws://localhost:3000');

// Subscribe to channel
ws.send(JSON.stringify({
    channel: 'dashboard',
    event: 'subscribe'
}));

// Handle events
ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    console.log(data.channel, data.type, data.payload);
};
```
