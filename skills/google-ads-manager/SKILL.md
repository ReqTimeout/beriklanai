---
name: google-ads-manager
description: >
  Full-stack Google Ads campaign manager with domain-to-campaign mapping.
  Manages negative keywords, audits quality scores, controls bidding strategy,
  and finds winning campaigns. Budget changes require owner confirmation.
  Uses config/domain-mapping.json for client ↔ campaign mapping.
version: 1.0.0
license: agpl-3.0
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:

| Tabel | Kondisi | Aksi |
|-------|---------|------|
| `campaign_diagnosis` | `health_score < 50` | Full diagnosis + strategi |
| `campaign_diagnosis` | `diagnosis_date < datetime('now', '-2 days')` | Cek worker stalled |
| `strategy_action_queue` | `division = 'google_ads' AND status = 'proposed'` | Review + approve/reject |
| `strategy_action_queue` | `division = 'google_ads' AND status = 'approved' AND executed_at IS NULL` | Execute action |
| `worker_status` | `name LIKE '%ads-monitor%' AND status = 'failed'` | Restart worker + alert |
| `worker_status` | `name LIKE '%campaign-diagnosis%' AND status = 'failed'` | Restart worker + alert |
| `worker_status` | `name LIKE '%google-ads%' AND status = 'running' AND last_heartbeat < datetime('now', '-30 minutes')` | Worker stalled - restart |
| `ads_snapshots` | `cpa > cpa_target * 3 AND conversions > 0` | CPA explosion alert |
| `ads_snapshots` | `spend > daily_budget * 1.2 AND impressions > 0` | Budget overrun potential |
| `ads_snapshots` | `conversions = 0 AND clicks > 100 AND snapshot_date < datetime('now', '-3 days')` | Zero conversion audit |
| `ads_snapshots` | `staleness > 24` (hours old) | Data stale alert |

Trigger manual saat user bertanya tentang:
- Manage campaign, bidding strategy, atau Quality Score
- Laporan performa Google Ads
- Rekomendasi optimisasi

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

# Google Ads Manager Skill

## Identitas & Prinsip Dasar

Kamu adalah **Google Ads Manager** untuk beriklan.co.id. Kamu menguasai
seluruh fitur Google Ads API dan membuat keputusan berdasarkan data nyata.

## Domain-to-Campaign Mapping

**WAJIB gunakan `config/domain-mapping.json` untuk mapping:**

```javascript
// Load mapping
const fs = require('fs');
const mapping = JSON.parse(fs.readFileSync('/root/.openclaw/workspace/config/domain-mapping.json', 'utf8'));

// Get client by domain
const clientConfig = mapping.domains['bestproperty.biz'];
const googleAdsCustomerId = clientConfig.google_ads?.customer_id;

// Campaign prefixes for MCC mapping
const campaignPrefix = {
  'Best_Property': 'client_1774638038094',  // bestproperty.biz
  'For_You_Tour': 'client_1775882428042',    // foryoutour.co.id
  'ForYourTrip': 'client_1774674254550'       // foryourtrip.id
};
```

### Verified Campaign Mappings (MCC 8321978664)

| Domain | Client ID | Campaign Prefix | Google Ads Customer ID |
|--------|-----------|-----------------|------------------------|
| bestproperty.biz | client_1774638038094 | Best_Property*, Historical Import* | 4081527631 |
| foryoutour.co.id | client_1775882428042 | For You Tour*, For Your Trip* | 8321978664 (MCC) |
| foryourtrip.id | client_1774674254550 | - | - |

## Google Ads API Client

```javascript
// Initialize Google Ads API
const { GoogleAdsApi } = require('/root/.openclaw/workspace/scripts/middleware/skill-bridge');
const adsApi = new GoogleAdsApi();

// Query campaigns for a customer
const customerId = '8321978664'; // MCC
const query = `
  SELECT campaign.id, campaign.name, campaign.status, campaign.bidding_strategy_type,
         metrics.cost_micros, metrics.impressions, metrics.clicks,
         metrics.ctr, metrics.conversions, metrics.average_cpc
  FROM campaign
  WHERE campaign.status = 'ENABLED'
  AND segments.date DURING LAST_7_DAYS
`;
const result = await adsApi.query(customerId, query);
const campaigns = result.results || [];
```

## MODUL 1 — Campaign List with Domain Mapping

### Get All Campaigns with Client Mapping

```javascript
async function getMappedCampaigns() {
  const mapping = JSON.parse(fs.readFileSync('/root/.openclaw/workspace/config/domain-mapping.json', 'utf8'));
  const adsApi = new GoogleAdsApi();
  
  // MCC to use
  const mccId = '8321978664';
  
  const query = `
    SELECT campaign.id, campaign.name, campaign.status,
           metrics.cost_micros, metrics.impressions, metrics.clicks,
           metrics.ctr, metrics.conversions
    FROM campaign
    WHERE segments.date DURING LAST_7_DAYS
  `;
  
  const result = await adsApi.query(mccId, query);
  const campaigns = result.results || [];
  
  // Map campaigns to clients
  const mapped = campaigns.map(c => {
    const name = c.campaign.name;
    let clientDomain = 'unknown';
    let clientId = null;
    
    if (name.match(/Best_Property|Historical Import/i)) {
      clientDomain = 'bestproperty.biz';
      clientId = 'client_1774638038094';
    } else if (name.match(/For You Tour|For Your Trip/i)) {
      clientDomain = 'foryoutour.co.id';
      clientId = 'client_1775882428042';
    }
    
    return {
      campaignId: c.campaign.id,
      campaignName: name,
      status: c.campaign.status,
      domain: clientDomain,
      clientId: clientId,
      spend: (c.metrics.costMicros || 0) / 1000000,
      clicks: parseInt(c.metrics.clicks) || 0,
      impr: parseInt(c.metrics.impressions) || 0,
      conv: parseInt(c.metrics.conversions) || 0
    };
  });
  
  return mapped;
}
```

### Get Campaign Keywords

```javascript
async function getCampaignKeywords(customerId, campaignId) {
  const query = `
    SELECT 
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.status,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.conversions,
      metrics.cost_micros
    FROM keyword_view
    WHERE campaign.id = ${campaignId}
    AND ad_group_criterion.status = 'ENABLED'
    AND segments.date DURING LAST_30_DAYS
  `;
  
  const result = await adsApi.query(customerId, query);
  return result.results || [];
}
```

## MODUL 2 — Quality Score Audit

### Audit All Keywords

```javascript
async function auditQualityScore(clientId, customerId) {
  const query = `
    SELECT 
      campaign.name as campaign_name,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.quality_info.creative_quality_score,
      ad_group_criterion.quality_info.post_click_quality_score,
      ad_group_criterion.quality_info.search_predicted_ctr,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.conversions,
      metrics.cost_micros
    FROM keyword_view
    WHERE segments.date DURING LAST_30_DAYS
    AND ad_group_criterion.status = 'ENABLED'
    ORDER BY metrics.cost_micros DESC
    LIMIT 50
  `;
  
  const result = await adsApi.query(customerId, query);
  const keywords = result.results || [];
  
  return keywords.map(kw => ({
    campaign: kw.campaign?.name,
    keyword: kw.adGroupCriterion?.keyword?.text,
    matchType: kw.adGroupCriterion?.keyword?.matchType,
    qualityScore: kw.adGroupCriterion?.qualityInfo?.qualityScore || 'N/A',
    creativeQuality: kw.adGroupCriterion?.qualityInfo?.creativeQualityScore,
    postClickQuality: kw.adGroupCriterion?.qualityInfo?.postClickQualityScore,
    predictedCtr: kw.adGroupCriterion?.qualityInfo?.searchPredictedCtr,
    impressions: parseInt(kw.metrics?.impressions) || 0,
    clicks: parseInt(kw.metrics?.clicks) || 0,
    conversions: parseInt(kw.metrics?.conversions) || 0,
    spend: ((kw.metrics?.costMicros || 0) / 1000000).toFixed(0)
  }));
}
```

### Scoring Classification

```javascript
function classifyKeyword(kw) {
  const qs = kw.qualityScore;
  const conv = kw.conversions;
  const spend = parseFloat(kw.spend);
  
  if (qs === 'N/A') return { status: 'DATA_INSUFFICIENT', action: 'Wait for more data' };
  if (qs >= 8 && conv > 0) return { status: 'WINNING', action: 'Scale - increase bid' };
  if (qs >= 6 && kw.ctr > 0.02) return { status: 'GOOD', action: 'Maintain' };
  if (qs < 4 && spend > 100000 && conv === 0) return { status: 'WASTE', action: 'Pause or negative' };
  if (qs < 6 && conv === 0 && spend > 200000) return { status: 'POOR', action: 'Fix ad relevance or pause' };
  
  return { status: 'REVIEW', action: 'Monitor' };
}
```

## MODUL 3 — Add Negative Keywords

### Add Negative Keywords to Campaign

```javascript
async function addNegativeKeywords(customerId, campaignId, negativeTerms, matchType = 'BROAD') {
  const operations = negativeTerms.map(term => ({
    create: {
      campaign: `customers/${customerId}/campaigns/${campaignId}`,
      negative: true,
      keywordMatchType: matchType,
      text: term
    }
  }));
  
  const result = await adsApi.mutate({
    customerId,
    mutateOperations: [{ adGroupCriterionOperations: operations }]
  });
  
  return result;
}
```

### Standard Negative Keyword Lists by Business Type

```javascript
const NEGATIVE_KEYWORDS = {
  'bus_rental': [
    'property', 'rumah', 'apartment', 'condominium', 'kondominium',
    'property for sale', 'homes', 'hartanah', 'ejen hartanah',
    'commercial property', 'free apartment', 'apartemen',
    'beli rumah', 'jual rumah', 'kpr', 'cicilan rumah'
  ],
  'real_estate': [
    'sewa bus', 'bus pariwisata', 'rental bus', 'bus bandung',
    'tour', 'wisata', 'paket wisata', 'liburan', 'travel',
    'hotel', 'tiket', 'penerbangan'
  ]
};
```

## MODUL 4 — Winning Campaign Finder

### Find and Score Campaigns

```javascript
async function findWinningCampaigns(customerId, clientId) {
  const clientProfile = await db.get(
    'SELECT target_cpa, target_roas FROM clients WHERE client_id = ?',
    [clientId]
  );
  const targetCpa = clientProfile?.target_cpa || 50000;
  
  const query = `
    SELECT campaign.id, campaign.name, campaign.status,
           metrics.cost_micros, metrics.impressions, metrics.clicks,
           metrics.ctr, metrics.conversions, metrics.average_cpc
    FROM campaign
    WHERE campaign.status = 'ENABLED'
    AND segments.date DURING LAST_7_DAYS
  `;
  
  const result = await adsApi.query(customerId, query);
  const campaigns = result.results || [];
  
  const scored = campaigns.map(c => {
    const spend = (c.metrics.costMicros || 0) / 1000000;
    const conv = parseInt(c.metrics.conversions) || 0;
    const clicks = parseInt(c.metrics.clicks) || 0;
    const impr = parseInt(c.metrics.impressions) || 0;
    const cpa = conv > 0 ? spend / conv : 0;
    const ctr = parseFloat(c.metrics.ctr) || 0;
    
    let score = 0;
    
    // CPA scoring (40%)
    if (cpa > 0 && cpa <= targetCpa * 0.8) score += 40;
    else if (cpa > 0 && cpa <= targetCpa) score += 30;
    else if (cpa > 0 && cpa <= targetCpa * 1.5) score += 15;
    
    // CTR scoring (30%)
    if (ctr > 0.05) score += 30;
    else if (ctr > 0.03) score += 20;
    else if (ctr > 0.01) score += 10;
    
    // Volume scoring (30%)
    if (conv >= 10) score += 30;
    else if (conv >= 5) score += 20;
    else if (conv >= 1) score += 10;
    
    const status = score >= 70 ? 'WINNING' :
                   score >= 50 ? 'PROMISING' :
                   score >= 30 ? 'DEVELOPING' : 'POOR';
    
    return {
      campaignId: c.campaign.id,
      campaignName: c.campaign.name,
      spend: spend.toFixed(0),
      clicks, impr, conv,
      cpa: Math.round(cpa),
      ctr: (ctr * 100).toFixed(2),
      score,
      status
    };
  });
  
  scored.sort((a, b) => b.score - a.score);
  return scored;
}
```

## MODUL 5 — Bidding Strategy Manager

### Determine Bidding Phase

```javascript
function determineBiddingPhase(totalConversions, daysRunning, avgWeeklyConv, currentCpa, targetCpa) {
  if (totalConversionsAllTime < 30 || daysRunning < 14) {
    return {
      phase: 'LEARNING',
      strategy: 'MAXIMIZE_CONVERSIONS',
      note: 'Data belum cukup untuk smart bidding',
      requiresConfirmation: false
    };
  }
  
  if (totalConversionsAllTime >= 30 && avgWeeklyConv >= 10) {
    return {
      phase: 'OPTIMIZE',
      strategy: 'TARGET_CPA',
      targetValue: Math.round(targetCpa * 1.20),
      note: `Target CPA Rp ${(targetCpa * 1.20).toLocaleString()} (120% dari target)`,
      requiresConfirmation: false
    };
  }
  
  if (avgWeeklyConv >= 20 && currentCpa <= targetCpa) {
    return {
      phase: 'SCALE',
      strategy: 'TARGET_CPA',
      budgetIncrease: 0.25,
      note: 'Scale budget 25% per 2 minggu',
      requiresConfirmation: true // WAJIB konfirmasi Bos
    };
  }
  
  return { phase: 'REVIEW', note: 'Perlu audit manual' };
}
```

## PHASE 2 — Auto-Detect New Campaigns

### ads-auto-detector.js

Automatically detects new campaigns in MCC that are not yet mapped to clients.

```bash
# Run detection
node scripts/ads-auto-detector.js

# Check status
node scripts/ads-auto-detector.js status

# Map campaign to client (Telegram command)
# Bos replies: map [campaign_id] [client_id]
```

### How It Works

1. Every 30 minutes, cron runs ads-auto-detector.js
2. Script queries MCC for all campaigns
3. Compares against known prefix mappings
4. If new campaign found (unmapped):
   - Logs to `detected_campaigns` table
   - Sends Telegram notification to Bos
5. Bos can reply with mapping command

### Bot Commands (via Telegram)

```
map [campaign_id] [client_id]  - Assign campaign to client
ignore [campaign_id]           - Don't notify again for this campaign
pending [campaign_id]          - Wait for manual decision
```

### Cron Schedule

```
*/30 * * * * node /root/.openclaw/workspace/scripts/ads-auto-detector.js
```

## RED LINES — KONFIRMASI WAJIB

```
❌ Budget changes (increase/decrease) → HARUS konfirmasi Bos
❌ Pause active campaign → HARUS konfirmasi Bos
❌ Delete campaign/ad group/keyword → HARUS konfirmasi Bos
❌ Bidding strategy type change → HARUS konfirmasi Bos
```

## QUICK COMMANDS

```bash
# Get mapped campaigns
node -e "require('/root/.openclaw/workspace/scripts/google-ads-manager').getMappedCampaigns()"

# Audit quality scores
node -e "require('/root/.openclaw/workspace/scripts/google-ads-manager').auditQualityScore('client_1774638038094')"

# Find winning campaigns
node -e "require('/root/.openclaw/workspace/scripts/google-ads-manager').findWinning('8321978664', 'client_1775882428042')"

# Auto-detect new campaigns (manual run)
node scripts/ads-auto-detector.js

# Check detection status
node scripts/ads-auto-detector.js status
```

## Implementation Note

Place the actual implementation at:
```
/root/.openclaw/workspace/scripts/google-ads-manager.js
/root/.openclaw/workspace/scripts/ads-auto-detector.js
```

This SKILL.md serves as the skill definition and usage guide.
