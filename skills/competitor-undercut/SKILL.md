

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `competitor_snapshots.last_updated < NOW() - 24h` (competitor data stale)
- `ads_snapshots.cpc > competitor_snapshots.avg_cpc * 1.2` (our CPC 20% higher than competitor)
- `rank_tracking.position > 3 AND competitor_snapshots.position < 3` (competitor outranking us on keywords we want)
- `ads_snapshots.conversion_rate < 0.02 AND competitor_snapshots.conversion_rate > 0.03` (competitor converting better)
- `worker_status.name = 'competitor-analysis' AND worker_status.status = 'idle' AND HOUR(NOW()) BETWEEN 6 AND 18` (business hours, analyzer idle)
- `competitor_snapshots.impression_share < 0.3 AND ads_snapshots.spend_daily > 500000` (low share but high spend - opportunity)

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
# Competitor Undercut Skill

## Purpose
Target competitor keywords to steal their high-intent audience at lower CPC

## What This Skill Does
1. Analyze competitor ad headlines in auction insights
2. Identify "vs [Competitor]" search terms
3. Create "Better than [Competitor] + [benefit]" ad copy
4. Bid strategically on competitor brand terms

## Google Ads Integration
- Used by: `google-ads-strategist-agent.js`, ad copy generator
- Formula: #8 Competitor Spy → Competitor Steal

## Key Methods
```
analyzeCompetitorBrands(clientId) → competitor_list
findCompetitorKeywords(clientId) → competitor_terms
generateCompetitorAdCopy(competitorName, benefits) → headlines/descriptions
estimateCompetitorBid(competitorKeyword) → recommended_bid
```

## Competitor Keywords by Client

### ForYourTrip → vs ForYouTour
```
Competitor keywords: "foryoutour", "for you tour", "sewa bus executive"
Ad angle: "Better than ForYouTour + Free WhatsApp consultation"
Bid strategy: CPC Rp1000-2000 (steal their audience)
```

### Best Property → vs iProperty/MyProperty
```
Competitor keywords: "iproperty malaysia", "propertyagent malaysia"
Ad angle: "Free listing + No commission + Malaysia-wide coverage"
Bid strategy: CPC Rp500-1000 (lower than them)
```

## Implementation
```javascript
// In winning-engine.js
const { findCompetitorKeywords, generateCompetitorAdCopy } = require('./skills/competitor-undercut');
const competitorTerms = await findCompetitorKeywords(clientId);

for (const term of competitorTerms) {
  const adCopy = generateCompetitorAdCopy(term.competitor, client.benefits);
  // Create campaign/ad group for competitor targeting
}
```

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `competitor-analysis.md` - Analysis methods
- `ad-copy-templates.md` - Competitor-beating copy
