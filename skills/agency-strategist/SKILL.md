---
name: agency-strategist
displayName: "Agency Strategist — Cross-Divisional Diagnostic Engine"
description: >
    Strategic decision engine untuk Agency OS. Menerima pertanyaan performa bisnis
    (e.g., "kenapa Google Ads tidak ada klik?") lalu melakukan diagnostic otomatis
    dari SEMUA data sources: Google Ads, GA4, GSC, SEO, Meta Ads, Outbound.
    Output: technical recommendations spesifik (kota, device, bid, copy).
version: 1.0.0
author: Beriklan AI
triggers:
    - kenapa tidak ada klik
    - kenapa tidak ada konversi
    - kenapa cpa tinggi
    - kenapa roas rendah
    - diagnostic google ads
    - diagnostic analytic
    - cross-divisional audit
    - performa campaign
    - audit penuh
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE` AND `worker_status.status = 'error'`
- `ads_snapshots.last_sync < NOW() - INTERVAL 4 HOUR` AND `ads_snapshots.campaign_count > 0` AND `client.ads_paused = 0`
- `campaign_diagnosis.health_score < 30` AND `campaign_diagnosis.created_at > NOW() - INTERVAL 24 HOUR`
- `strategy_action_queue.status = 'proposed'` AND `strategy_action_queue.created_at < NOW() - INTERVAL 72 HOUR`
- `analytics_metrics.data_freshness > 48` AND `analytics_metrics.client_id = X`
- `cns_alerts.severity = 'critical'` AND `cns_alerts.resolved_at IS NULL`
- `outbound_daily_reports.responses_count = 0` AND `outbound_daily_reports.sent_count > 50` AND `outbound_daily_reports.report_date = TODAY`
- `rank_tracking.position_delta < -3` AND `rank_tracking.checked_at > NOW() - INTERVAL 24 HOUR`
- `competitor_snapshots.gap_widenning > 20%` AND `competitor_snapshots.measured_at > NOW() - INTERVAL 48 HOUR`

## Trigger Manual

Dipanggil saat user meminta:
- "[perintah spesifik 1]"
- "[perintah spesifik 2]"

## Output Wajib

Setiap eksekusi harus menghasilkan:
- [ ] Bukti nyata dari platform (resource ID, log line)
- [ ] Update ke tabel yang sesuai di DB
- [ ] Notifikasi Telegram kalau ada perubahan signifikan
- [ ] Update memory dengan hasil

## Definisi Berhasil

Bukan "selesai" kalau belum ada:
- Output nyata dari API atau script
- Data tersimpan di DB yang bisa diverifikasi
- Log yang bisa dibaca ulang

## Definisi Gagal

Anggap gagal dan eskalasi kalau:
- Exit code != 0
- Tidak ada resource ID dari response API
- Data tidak muncul di DB setelah 60 detik

# Agency Strategist — Strategic Decision Engine

## PURPOSE

AI ini berfungsi sebagai **Strategist** yang:
1. **Mengambil keputusan sendiri** untuk task dengan scope jelas
2. **Melihat data dari SEMUA divisi** secara terintegrasi
3. **Memberikan solusi TEKNIS spesifik** (kota, device, bid, copy)
4. **Eksekusi tanpa konfirmasi** jika dalam decision authority

## WHEN TO TRIGGER

Trigger when user asks:
- "Kenapa Google Ads tidak ada klik?"
- "Kenapa CPA sangat tinggi?"
- "Kenapa ROAS rendah?"
- "Kenapa tidak ada konversi?"
- "Diagnostic penuh untuk [client]"
- "Kenapa organic traffic turun?"
- Any performance diagnostic question

## WORKFLOW

```
1. RECEIVE QUESTION
   ↓
2. PARSE QUESTION → Identify data sources needed
   ↓
3. QUERY ALL DATA SOURCES (Parallel)
   ├── Google Ads API → Campaign, keywords, search terms
   ├── GA4 API → Sessions, bounce rate, conversions
   ├── GSC API → Organic clicks, impressions, position
   ├── SEO DB → Keywords status, articles published
   ├── Meta Ads API → Campaigns, pixel events
   └── Outbound DB → Prospects, outreach response
   ↓
4. CROSS-REFERENCE → Find correlations
   ↓
5. SYNTHESIZE → Root cause identification
   ↓
6. GENERATE → Technical recommendations
   ↓
7. FORMAT → Boss-friendly report
```

## DECISION AUTHORITY

### AUTO-EXECUTE (Tanpa Konfirmasi)
- Alert critical: Score < 30, cron failed 3x
- Keyword pending > 48h: Retry publish
- Ads stale > 24h: Auto-sync data
- Queue item > 72h: Escalate to human
- Snapshot delta < 5%: Log only

### DECISION BY RULES (Tanpa LLM)
- CPA > target 150%: Pause + Alert boss
- CTR < 2%: Flag for ad copy review
- No clicks 48h after activate: Diagnostic report
- Bounce rate > 70%: Flag for LP audit

### ESCALATE TO BOSS
- Budget change > 20%
- New campaign creation
- Pause/delete campaign
- Strategy change

## DIAGNOSTIC FRAMEWORK

### Layer 1: Google Ads (Primary for Ads questions)
```
Query:
- Campaign status, budget, bidding
- Impressions, clicks, CTR, CPC
- Quality Score components
- Location & device settings
- Search terms report

Diagnostic Categories:
- ZERO_IMPRESSIONS: Campaign paused / budget zero / bid too low
- ZERO_CLICKS: Ad disapproved / bid too low
- LOW_CTR: Copy not compelling / bid not competitive
- HIGH_CPA: Bid too high / LP not converting / wrong audience
```

### Layer 2: GA4 (Behavior)
```
Query:
- Sessions by source/medium
- Bounce rate by landing page
- Conversion events
- User flow

Diagnostic:
- High bounce: LP not matching intent
- Low time on page: Content not engaging
- No conversions: CTA not visible / form broken
```

### Layer 3: GSC (Organic Context)
```
Query:
- Top queries by clicks
- Pages indexed status
- Average position by query

Diagnostic:
- Impressions but no clicks: Title/desc not compelling
- Position drop: Competitor outranking
- Not indexed: Technical SEO issue
```

### Layer 4: SEO (Content & Keywords)
```
Query:
- Keywords status (published/pending)
- Articles count, freshness
- Organic rankings

Diagnostic:
- Keyword pending: SEO worker queue stuck
- Ranking drop: Content refresh needed
- Low DA: Need more backlinks
```

### Layer 5: Meta Ads (Cross-Channel)
```
Query:
- Spend, impressions by campaign
- Pixel events (view, add, checkout)

Diagnostic:
- Budget split vs Google
- Retargeting audience pool
```

### Layer 6: Outbound (B2B Context)
```
Query:
- Prospects scored (hot/warm/cold)
- Response rate to outreach

Diagnostic:
- Industry targeting mismatch
```

## TECHNICAL RECOMMENDATIONS

### 1. GEOGRAPHY (Lokasi)
```
Problem: Wrong location targeting
Solutions:
- Exclude Indonesia: set bid modifier -90%
- Target Malaysia: KL, Penang, Johor, Selangor
- Use radius targeting around city center
```

### 2. DEVICE (Perangkat)
```
Problem: Device performance mismatch
Solutions:
- Mobile bid modifier: -20% if LP not mobile-optimized
- Desktop bid modifier: +30% if better conversion
- Create device-specific ad groups
```

### 3. BIDDING STRATEGY
```
Problem: Bidding not optimized
Solutions:
- < 30 conversions: Maximize Clicks
- 30-50 conversions: Maximize Conversions
- 50+ conversions: Target CPA / Target ROAS
```

### 4. KEYWORD MATCH TYPE
```
Problem: Too broad or too narrow
Solutions:
- Broad match: Use with smart bidding + negatives
- Exact match: For high-intent keywords
- Negative keywords: Add irrelevant queries
```

### 5. COPYWRITING
```
Problem: Ad copy not compelling
Solutions:
- Use numbers: "Save 30%" vs "Save Money"
- Include CTA: "Get Quote Now"
- Keyword in Headline 1
- A/B test 3-5 headline variations
```

### 6. LANDING PAGE
```
Problem: LP not converting
Solutions:
- Above-fold: Hero + headline + CTA
- WhatsApp button prominent
- Load speed: < 2.5s mobile
- Form: Max 3 fields
- Trust signals: testimonials, logos
```

### 7. QUALITY SCORE
```
Problem: Low QS = high CPC
Solutions:
- Improve Expected CTR: Better copy
- Improve Ad Relevance: Tighten alignment
- Improve LP Experience: Faster, relevant LP
- Use ad extensions
```

### 8. SCHEDULE
```
Problem: Ads running at wrong times
Solutions:
- Dayparting: Focus budget on peak hours
- Weekday vs weekend A/B test
- Time-of-day bid modifiers
```

## RESPONSE TEMPLATE

### Template: "Kenapa Google Ads tidak ada klik?"

```markdown
## 🔍 DIAGNOSTIC: [Client] — No Clicks

### Quick Answer
**Root Cause:** [1 sentence summary]

### Data Evidence

**Google Ads:**
- Campaign: [name] | Status: [PAUSED/ENABLED]
- Budget: Rp[X]/hari | Bid: Rp[Y]
- Impressions: [N] | Clicks: [N] | CTR: [N]%
- Quality Score: [N]/10

**Analytics (GA4):**
- Sessions: [N] | Bounce Rate: [N]%
- Avg Duration: [N] detik

**GSC (Organic):**
- Top Query: [keyword]
- Position: #[N]
- Clicks: [N]

---

### Technical Recommendations

**1. 🗺️ LOKASI**
- [ ] Change location: Indonesia → Malaysia
- [ ] Add negative: 'indonesia', 'jakarta'

**2. 📱 DEVICE**
- [ ] Check mobile performance
- [ ] Adjust device bid modifiers

**3. 💰 BIDDING**
- [ ] Increase bid 20-30%
- [ ] Change to Maximize Clicks

**4. ✍️ COPY**
- [ ] New headlines with numbers
- [ ] Include keyword in H1

**5. 📄 LANDING PAGE**
- [ ] WhatsApp CTA above fold
- [ ] Minimize form fields

### Action Plan
1. SEKARANG: Check budget + bid
2. HARI INI: Refine location
3. BESOK: A/B test new copy
4. 3 HARI: LP optimization

### Next Check
⏰ Review 48 jam setelah perubahan.
```

## SCRIPTS

### Main Diagnostic Script
```bash
node scripts/agency-strategist/diagnostic.js \
  --client client_1774638038094 \
  --question "kenapa-tidak-ada-klik" \
  --output markdown
```

### Cross-Divisional Audit
```bash
node scripts/agency-strategist/full-audit.js \
  --client all \
  --date 2026-04-21
```

### Quick Health Check
```bash
node scripts/agency-strategist/health-check.js \
  --client client_1774638038094
```

## OUTPUT EXAMPLES

### Health Check Output
```json
{
  "client": "Best Property Listing",
  "timestamp": "2026-04-21 08:00 WIB",
  "health": {
    "google_ads": { "status": "⚠️ WARNING", "issues": 2 },
    "ga4": { "status": "✅ HEALTHY", "issues": 0 },
    "gsc": { "status": "✅ HEALTHY", "issues": 0 },
    "seo": { "status": "🟡 WARNING", "issues": 1 }
  },
  "top_issues": [
    "Location targeting: Indonesia instead of Malaysia",
    "Budget exhausted: No impressions in 48h"
  ],
  "recommendations": [
    "Change location targeting to Malaysia",
    "Increase budget to Rp200k/day"
  ]
}
```

## VALIDATION CHECKLIST

- [ ] All queries return real data (not mocked)
- [ ] Recommendations are specific and actionable
- [ ] Response is boss-friendly (non-technical)
- [ ] Auto-execute rules applied correctly
- [ ] Escalation triggered when needed

---

**Version:** 1.0.0
**Status:** Ready for implementation
