

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `article_publications.published_at` baru (≤24h) DAN `rank_tracking.position` 1-3 (keyword organic ranking bagus)
- `analytics_metrics.conversions` naik >20% dibanding 7 hari sebelumnya (momentum konversi)
- `lp_audit_snapshots.score` <70 (landing page perlu perbaikan, opportunity konversi)
- `article_publications.clients_id` baru publish artikel + `analytics_metrics.session_quality` naik
- `keywords` baru ranking posisi 1-3 di GSC tanpa campaign Ads对应 (organic opportunity)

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
# Content-to-Conversion Skill

## Purpose
Bridge SEO organic traffic to paid ads for Quality Score 10/10 at 50-70% lower CPC

## What This Skill Does
1. Identify keywords where SEO article ranks position 1-3
2. Create Google Ads targeting SAME keywords
3. Leverage organic Quality Score for paid ads
4. Track cross-channel attribution

## Google Ads Integration
- Used by: SEO writer, keyword intelligence
- Formula: #5 Organic-to-Paid Bridge

## Key Methods
```
findRankingKeywords(clientId) → {keyword, position, ctr, volume}
identifyBridgeOpportunities(clientId) → bridge_candidates
createBridgeCampaign(clientId, keyword, seoArticleUrl) → campaign_created
trackCrossChannelAttribution(clientId, keyword) → attribution_data
```

## Process Flow
```
Step 1: GSC data → Keywords with position 1-3
Step 2: Check if we have SEO article for those keywords
Step 3: If yes → Create Ads for SAME keyword
Step 4: Google sees consistency (SEO + Ads) → Quality Score 10/10
Step 5: CPC drops 50-70% vs competitors bidding same keyword
```

## Example

### ForYourTrip
```
SEO Article: "Sewa Bus Pariwisata Jakarta" → ranks #1
GSC shows: position 1, CTR 30%, 1000 impressions/day
Ads: Target same keyword "sewa bus pariwisata jakarta"
Result: Quality Score 10/10 → CPC Rp200-500 (vs Rp2,000 competitors)
```

### Best Property
```
SEO Article: "Property Agent Malaysia" → ranks #3
Ads: Target same keyword "property agent malaysia"
Result: Quality Score 8-10 → CPC reduced significantly
```

## Integration
```javascript
// In seo_writer.js or gsc-submission.js
const { findRankingKeywords } = require('./skills/content-to-conversion');
const rankingKeywords = await findRankingKeywords(clientId, { minPosition: 3 });

for (const kw of rankingKeywords) {
  // Check if Ads campaign exists for this keyword
  // If not, queue recommendation to create one
}
```

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `bridge-process.md` - Implementation process
- `attribution-tracking.md` - Cross-channel tracking
