# 🗄️ KATALOG DATABASE — Schema untuk Division Dashboard

> Dokumentasi tabel-tabel utama di `agency.db` yang relevan
> untuk membangun Division Dashboard dengan data real-time.

---

## 1. TABEL KLIEN & DIVISI

### clients — Data Master Klien

```sql
CREATE TABLE clients (
    client_id           TEXT PRIMARY KEY,      -- ID unik klien
    nama                TEXT NOT NULL,          -- Nama klien
    domain              TEXT NOT NULL,          -- Domain website
    layanan             TEXT,                   -- Layanan aktif (JSON array)
    status              TEXT DEFAULT 'active',  -- active | inactive | suspended
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    
    -- API Integration IDs
    ga4_property_id     TEXT,                   -- Google Analytics 4 Property ID
    gsc_site_url        TEXT,                   -- Google Search Console Site URL
    google_ads_customer_id TEXT,               -- Google Ads Customer ID
    meta_ad_account_id  TEXT,                   -- Meta Ads Account ID
    
    -- Credentials
    platform_credentials TEXT,                  -- JSON credential blob
    wp_api_credentials   TEXT,                  -- WordPress API credentials
    
    -- Drive & Reporting
    drive_folder_id     TEXT,                   -- Google Drive folder ID
    sheet_id            TEXT,                   -- Google Sheet ID
    report_schedule     TEXT DEFAULT 'weekly',  -- weekly | monthly
    report_enabled      INTEGER DEFAULT 0,      -- 0=disabled, 1=enabled
    
    -- Status flags
    ads_paused          INTEGER DEFAULT 0,      -- Google Ads paused
    meta_ads_paused     INTEGER DEFAULT 0,      -- Meta Ads paused
    overall_score       REAL DEFAULT 0,         -- Overall division score
    
    -- Contact
    email               TEXT,
    whatsapp_number     TEXT,
    contact_name        TEXT
);
```

### division_scores — Skor 5 Divisi per Klien

```sql
CREATE TABLE division_scores (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id           TEXT NOT NULL,           -- FK ke clients
    seo_score           REAL,                    -- SEO division score (0-100)
    google_ads_score    REAL,                    -- Google Ads score (0-100)
    meta_ads_score      REAL,                    -- Meta Ads score (0-100)
    analytics_score     REAL,                    -- Analytics score (0-100)
    bi_score            REAL,                    -- Business Intelligence score (0-100)
    overall_score       REAL,                    -- Weighted average
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP
);
-- Index: (client_id, created_at DESC), (overall_score DESC)
```

### client_credentials — Credential API per Klien

```sql
CREATE TABLE client_credentials (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id           TEXT NOT NULL,           -- FK ke clients
    platform            TEXT NOT NULL,           -- google_ads | ga4 | gsc | meta_ads
    account_id          TEXT,                    -- customer_id / property_id
    is_active           INTEGER DEFAULT 1,       -- 1=active, 0=inactive
    is_valid            INTEGER DEFAULT 0,       -- Last health check result
    last_error          TEXT,                    -- Last error message
    last_checked_at     DATETIME,               -- Last health check time
    last_data_at        DATETIME,               -- Last successful data pull
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(client_id, platform, account_id)
);
```

---

## 2. TABEL GOOGLE ADS

### ads_snapshots — Raw Google Ads Data

```sql
CREATE TABLE ads_snapshots (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id           TEXT,
    platform            TEXT,
    campaign_id         TEXT,
    campaign_name       TEXT,
    campaign_status     TEXT,                    -- ENABLED | PAUSED | REMOVED
    clicks              INTEGER,
    impressions         INTEGER,
    spend               REAL,                    -- In IDR
    conversions         REAL,
    cpa                 REAL,                    -- Cost Per Acquisition
    reach               INTEGER DEFAULT 0,
    frequency           REAL DEFAULT 0,
    cpm                 REAL DEFAULT 0,
    ad_group_name       TEXT,
    headline_1          TEXT,
    description_1       TEXT,
    final_url            TEXT,
    keyword              TEXT,
    timestamp           DATETIME DEFAULT CURRENT_TIMESTAMP
);
-- Index: (client_id, timestamp)
```

### ads_daily_health — Daily Health Check per Campaign

```sql
CREATE TABLE ads_daily_health (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id           TEXT NOT NULL,
    date_key            TEXT NOT NULL,           -- YYYY-MM-DD

    total_spend         REAL DEFAULT 0,
    total_clicks        INTEGER DEFAULT 0,
    total_impressions   INTEGER DEFAULT 0,
    total_conversions   REAL DEFAULT 0,
    avg_cpa             REAL,
    avg_ctr             REAL,

    spend_vs_yesterday_pct      REAL,
    clicks_vs_yesterday_pct     REAL,
    conversions_vs_yesterday    REAL,
    cpa_vs_yesterday_pct        REAL,

    campaigns_json      TEXT DEFAULT '[]',       -- Array of campaign details
    alerts_json         TEXT DEFAULT '[]',       -- Array of alerts

    health_score        INTEGER DEFAULT 100,     -- 0-100 health score
    status              TEXT DEFAULT 'HEALTHY',  -- HEALTHY | WARNING | CRITICAL

    recorded_at         DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(client_id, date_key)
);
-- Index: (client_id, date_key DESC), (status, date_key DESC)
```

### ads_search_terms — Search Terms Performance

```sql
CREATE TABLE ads_search_terms (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT,
    campaign_id     TEXT,
    search_term     TEXT,
    match_type      TEXT,
    clicks          INTEGER,
    impressions     INTEGER,
    spend           REAL,
    conversions     REAL,
    ctr             REAL,
    cpa             REAL,
    timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(client_id, campaign_id, search_term, timestamp)
);
```

### ads_geo_breakdown — Geographic Performance

```sql
CREATE TABLE ads_geo_breakdown (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id   TEXT,
    campaign_id TEXT,
    country     TEXT,
    region      TEXT,
    city        TEXT,
    clicks      INTEGER,
    impressions INTEGER,
    spend       REAL,
    conversions REAL
);
```

### ads_device_breakdown — Device Performance

```sql
CREATE TABLE ads_device_breakdown (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id   TEXT,
    campaign_id TEXT,
    device      TEXT,        -- MOBILE | DESKTOP | TABLET
    clicks      INTEGER,
    impressions INTEGER,
    spend       REAL,
    conversions REAL,
    ctr         REAL,
    cpa         REAL
);
```

### ads_keyword_performance — Keyword-Level Performance

```sql
CREATE TABLE ads_keyword_performance (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT,
    campaign_id     TEXT,
    keyword         TEXT,
    match_type      TEXT,
    clicks          INTEGER,
    impressions     INTEGER,
    spend           REAL,
    conversions     REAL,
    ctr             REAL,
    cpa             REAL,
    quality_score   REAL,
    timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### ads_briefing — Daily Brief Analysis

```sql
CREATE TABLE ads_briefing (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT,
    brief_type      TEXT,       -- morning | evening
    analysis_json   TEXT,       -- Full analysis JSON
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 3. TABEL META ADS

### meta_ads_snapshots — Raw Meta Ads Data

```sql
CREATE TABLE meta_ads_snapshots (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT,
    platform        TEXT DEFAULT 'meta_ads',
    campaign_id     TEXT,
    campaign_name   TEXT,
    campaign_status TEXT,
    impressions     INTEGER DEFAULT 0,
    reach           INTEGER DEFAULT 0,
    clicks          INTEGER DEFAULT 0,
    spend           REAL DEFAULT 0,
    conversions     REAL DEFAULT 0,
    cpa             REAL DEFAULT 0,
    cpm             REAL DEFAULT 0,
    frequency       REAL DEFAULT 0,
    ad_set_name     TEXT,
    ad_name         TEXT,
    timestamp       DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 4. TABEL SEO & GSC

### keywords — SEO Keywords Tracker

```sql
CREATE TABLE keywords (
    id                  TEXT,
    client_id           TEXT,
    domain              TEXT,
    keyword             TEXT,
    related_keywords    TEXT,
    status              TEXT,           -- pending | published | failed
    url_publikasi       TEXT,           -- Published article URL
    published_at        DATETIME,
    gsc_submitted       DATETIME,       -- Submitted to GSC
    gsc_verdict         TEXT,           -- Indexing verdict
    gsc_position        REAL,           -- Average position
    gsc_clicks_30d      INTEGER,        -- Clicks in last 30 days
    gsc_impressions_30d INTEGER,        -- Impressions in last 30 days
    last_gsc_check      DATETIME,
    retry_count         INTEGER DEFAULT 0,
    last_error          TEXT,
    created_at          DATETIME
);
-- Index: (client_id, status), (client_id, last_gsc_check)
```

### gsc_snapshots — Google Search Console Data

```sql
CREATE TABLE gsc_snapshots (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id   TEXT,
    site_url    TEXT,
    query       TEXT,
    page        TEXT,
    country     TEXT,
    device      TEXT,
    impressions INTEGER DEFAULT 0,
    clicks      INTEGER DEFAULT 0,
    ctr         REAL DEFAULT 0,
    position    REAL DEFAULT 0,
    timestamp   TEXT DEFAULT (datetime('now', 'localtime')),
    UNIQUE(client_id, site_url, query, page, country, device, timestamp)
);
```

### gsc_data — GSC Performance Data

```sql
CREATE TABLE gsc_data (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    query TEXT,
    page TEXT,
    clicks INTEGER,
    impressions INTEGER,
    ctr REAL,
    position REAL,
    date_key TEXT,
    UNIQUE(client_id, query, page, date_key)
);
```

### article_publications — Published Articles

```sql
CREATE TABLE article_publications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    keyword_id TEXT,
    title TEXT,
    url TEXT,
    word_count INTEGER,
    status TEXT,
    published_at DATETIME,
    gsc_submitted INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 5. TABEL ANALYTICS

### analytics_metrics — GA4 Analytics Data

```sql
CREATE TABLE analytics_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    date_key TEXT,
    sessions INTEGER DEFAULT 0,
    engaged_sessions INTEGER DEFAULT 0,
    engagement_rate REAL DEFAULT 0,
    total_users INTEGER DEFAULT 0,
    new_users INTEGER DEFAULT 0,
    bounce_rate REAL DEFAULT 0,
    session_duration REAL DEFAULT 0,
    conversions REAL DEFAULT 0,
    page_views INTEGER DEFAULT 0,
    channel TEXT,
    source TEXT,
    medium TEXT,
    UNIQUE(client_id, date_key, channel, source, medium)
);
```

### hourly_metrics — Hourly Performance Metrics

```sql
CREATE TABLE hourly_metrics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT NOT NULL,
    hour_key TEXT NOT NULL,         -- YYYY-MM-DD HH:00
    clicks INTEGER DEFAULT 0,
    impressions INTEGER DEFAULT 0,
    spend REAL DEFAULT 0,
    conversions REAL DEFAULT 0,
    sessions INTEGER DEFAULT 0,
    page_views INTEGER DEFAULT 0,
    gsc_clicks INTEGER DEFAULT 0,
    gsc_impressions INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(client_id, hour_key)
);
```

---

## 6. TABEL STRATEGY & QUEUE

### strategy_action_queue — Action Queue (Approval System)

```sql
CREATE TABLE strategy_action_queue (
    id                  INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id           TEXT NOT NULL,
    snapshot_id         INTEGER NOT NULL,
    
    -- Action Details
    report_type         TEXT NOT NULL,       -- ads | seo | meta | analytics
    action_area         TEXT NOT NULL,       -- bidding | keywords | budget | creative
    priority            TEXT DEFAULT 'medium', -- low | medium | high | critical
    recommendation      TEXT NOT NULL,       -- Action description
    delegated_worker    TEXT,                -- Assigned worker
    expected_outcome    TEXT,
    primary_metric      TEXT,               -- cpa | ctr | conversions | spend
    division            TEXT DEFAULT 'bi',   -- seo | googleAds | metaAds | analytics | bi
    
    -- Status Flow
    status              TEXT DEFAULT 'proposed',   -- proposed | running | done | failed
    approval_status     TEXT DEFAULT 'pending',    -- pending | approved | rejected
    queue_type          TEXT DEFAULT 'brain',       -- brain | human | worker
    
    -- Metrics Before/After
    metric_value_before REAL,
    metric_value_after  REAL,
    metric_delta        REAL,
    metric_delta_pct    REAL,
    metric_status       TEXT DEFAULT 'pending',
    
    -- Risk & Auto-approve
    risk_level          TEXT DEFAULT 'LOW',   -- LOW | MEDIUM | HIGH
    auto_approve_eligible INTEGER DEFAULT 0,
    
    -- Execution
    execution_skill     TEXT,
    execution_output    TEXT,
    retry_count         INTEGER DEFAULT 0,
    failure_count       INTEGER DEFAULT 0,
    
    -- Timeline
    created_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    approved_at         DATETIME,
    worker_completed_at DATETIME,
    
    -- Dead Letter
    dead_letter_reason  TEXT,
    dead_letter_at      DATETIME,
    
    FOREIGN KEY (client_id) REFERENCES clients(client_id)
);
-- Index: (client_id, source_ref, created_at DESC)
```

### client_strategies — Generated Strategies per Client

```sql
CREATE TABLE client_strategies (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id       TEXT UNIQUE,
    run_id          TEXT,
    phases_json     TEXT,           -- Strategy phases as JSON
    overall_score   REAL,
    analysis_json   TEXT,           -- Full analysis as JSON
    generated_at    DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### client_strategy_snapshots — Strategy Snapshots History

```sql
CREATE TABLE client_strategy_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    report_type TEXT,       -- daily | weekly | monthly
    status TEXT,
    snapshot_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 7. TABEL WORKERS & SYSTEM

### worker_status — Worker Health Monitoring

```sql
CREATE TABLE worker_status (
    key                 TEXT PRIMARY KEY,
    worker_name         TEXT NOT NULL,
    last_run            DATETIME,
    last_success        DATETIME,
    consecutive_failures INTEGER DEFAULT 0,
    status              TEXT DEFAULT 'unknown',  -- success | failed | running | unknown
    error_message       TEXT,
    updated_at          DATETIME DEFAULT CURRENT_TIMESTAMP,
    actual_work_done    INTEGER DEFAULT 0,
    work_marker         TEXT,
    disabled_at         DATETIME,
    disabled_reason     TEXT
);
```

### cns_alerts — Central Nervous System Alerts

```sql
CREATE TABLE cns_alerts (
    alert_id        TEXT PRIMARY KEY,
    worker_name     TEXT,
    level           TEXT,          -- info | warning | error | critical
    message         TEXT,
    created_at      DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at     DATETIME
);
```

### system_events — System Event Log

```sql
CREATE TABLE system_events (
    event_id        TEXT PRIMARY KEY,
    event_type      TEXT,
    severity        TEXT,          -- info | warning | error | critical
    source          TEXT,
    summary         TEXT,
    payload_json    TEXT,
    detected_at     DATETIME,
    last_seen_at    DATETIME
);
```

---

## 8. TABEL OUTBOUND

### prospect_database — Prospect Data

```sql
CREATE TABLE prospect_database (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    company_name TEXT,
    website TEXT,
    phone TEXT,
    email TEXT,
    whatsapp TEXT,
    industry TEXT,
    location TEXT,
    social_instagram TEXT,
    social_tiktok TEXT,
    social_linkedin TEXT,
    score_hot INTEGER DEFAULT 0,
    score_warm INTEGER DEFAULT 0,
    score_total INTEGER DEFAULT 0,
    tier TEXT DEFAULT 'UNSCORED',   -- HOT | WARM | COLD | UNSCORED
    status TEXT DEFAULT 'new',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### outbound_campaigns — Outbound Campaigns

```sql
CREATE TABLE outbound_campaigns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    campaign_name TEXT,
    offer TEXT,
    target_segment TEXT,
    message_angle TEXT,
    channels_json TEXT,
    approval_status TEXT DEFAULT 'pending',
    status TEXT DEFAULT 'draft',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME
);
```

### sent_emails — Email Send Log

```sql
CREATE TABLE sent_emails (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    campaign_id TEXT,
    prospect_id TEXT,
    from_email TEXT,
    to_email TEXT,
    subject TEXT,
    body_preview TEXT,
    status TEXT,
    delivered_at DATETIME,
    opened_at DATETIME,
    replied_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 9. TABEL AI LEARNING

### ai_learning_jobs — AI Learning Jobs

```sql
CREATE TABLE ai_learning_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    run_id TEXT UNIQUE,
    status TEXT,                    -- queued | running | completed | failed
    data_sources TEXT,              -- JSON array
    insights_generated INTEGER DEFAULT 0,
    strategies_generated INTEGER DEFAULT 0,
    started_at DATETIME,
    completed_at DATETIME,
    error_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### playbook_bank — Winning Strategy Playbooks

```sql
CREATE TABLE playbook_bank (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    niche TEXT,
    name TEXT,
    description TEXT,
    steps_json TEXT,
    metrics_json TEXT,
    source TEXT,
    confidence REAL DEFAULT 1.0,
    used_count INTEGER DEFAULT 0,
    success_count INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### rag_pattern_embeddings — Pattern Embeddings

```sql
CREATE TABLE rag_pattern_embeddings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    client_id TEXT,
    category TEXT,
    pattern_text TEXT,
    metadata_json TEXT,
    confidence REAL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### strategy_patterns — Strategy Patterns

```sql
CREATE TABLE strategy_patterns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT,
    category TEXT,
    conditions_json TEXT,
    actions_json TEXT,
    success_rate REAL,
    usage_count INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 10. TABEL MONITORING & METRICS

### credential_status — API Credential Health

```sql
CREATE TABLE credential_status (
    credential_name     TEXT PRIMARY KEY,
    is_valid            INTEGER,
    last_error          TEXT,
    last_checked_at     DATETIME,
    last_success_at     DATETIME,
    consecutive_failures INTEGER DEFAULT 0
);
```

### llm_calls — LLM Usage Tracking

```sql
CREATE TABLE llm_calls (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    model TEXT,
    provider TEXT,
    prompt_tokens INTEGER,
    completion_tokens INTEGER,
    total_tokens INTEGER,
    cost REAL,
    duration_ms INTEGER,
    success INTEGER,
    error_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

---

## 11. KEY QUERIES UNTUK DASHBOARD

```sql
-- 1. Division Scores per Client (Dashboard Utama)
SELECT c.nama, c.domain,
       ds.seo_score, ds.google_ads_score, ds.meta_ads_score,
       ds.analytics_score, ds.bi_score, ds.overall_score
FROM clients c
LEFT JOIN division_scores ds ON ds.client_id = c.client_id
WHERE c.status = 'active'
ORDER BY ds.created_at DESC;

-- 2. Ads Performance Today
SELECT client_id, SUM(clicks) as clicks, SUM(impressions) as impressions,
       SUM(spend) as spend, SUM(conversions) as conversions
FROM ads_snapshots
WHERE date(timestamp) = date('now')
GROUP BY client_id;

-- 3. Pending Queue Count
SELECT division, COUNT(*) as pending_count,
       ROUND(AVG(julianday('now') - julianday(created_at)) * 24, 1) as avg_age_hours
FROM strategy_action_queue
WHERE approval_status = 'pending'
GROUP BY division;

-- 4. Worker Health
SELECT worker_name, status, consecutive_failures,
       ROUND((julianday('now') - julianday(last_success)) * 24, 1) as hours_since_success
FROM worker_status
WHERE disabled_at IS NULL
ORDER BY consecutive_failures DESC;

-- 5. Alerts Summary
SELECT level, COUNT(*) as count
FROM cns_alerts
WHERE resolved_at IS NULL
GROUP BY level;

-- 6. Ads Daily Health Trend
SELECT date_key, health_score, status, total_spend, total_clicks, total_conversions
FROM ads_daily_health
WHERE client_id = ?
ORDER BY date_key DESC
LIMIT 30;

-- 7. SEO Keywords Status
SELECT status, COUNT(*) as count
FROM keywords
WHERE client_id = ?
GROUP BY status;

-- 8. Data Freshness per Client
SELECT c.nama,
       ROUND((julianday('now') - julianday(MAX(a.timestamp))) * 24, 2) as ads_stale_hours,
       ROUND((julianday('now') - julianday(MAX(g.timestamp))) * 24, 2) as gsc_stale_hours
FROM clients c
LEFT JOIN ads_snapshots a ON a.client_id = c.client_id
LEFT JOIN gsc_snapshots g ON g.client_id = c.client_id
WHERE c.status = 'active'
GROUP BY c.client_id;

-- 9. Learning Status
SELECT client_id, status, COUNT(*) as jobs,
       MAX(completed_at) as last_completed
FROM ai_learning_jobs
GROUP BY client_id
ORDER BY last_completed DESC;

-- 10. Campaign Health (Paused vs Active)
SELECT client_id,
       SUM(CASE WHEN campaign_status = 'ENABLED' THEN 1 ELSE 0 END) as active_campaigns,
       SUM(CASE WHEN campaign_status = 'PAUSED' THEN 1 ELSE 0 END) as paused_campaigns
FROM ads_daily_health, json_each(campaigns_json)
GROUP BY client_id;
```
