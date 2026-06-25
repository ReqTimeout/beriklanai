

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `keywords.status = 'pending'` AND `keywords.longtail_score IS NULL` lebih dari 50 rows (belum dianalisis longtail)
- `worker_status.name = 'keyword-intelligence'` AND `worker_status.last_success` lebih dari 48 jam lalu (stale intelligence)
- `keywords.search_volume > 100` AND `keywords.competition = 'low'` AND `keywords.longtail_candidates < 5` (oposrtunity tinggi tapi kurang kandidat)
- `worker_status.name = 'longtail-dominator'` AND `worker_status.status = 'idle'` lebih dari 7 hari (belum pernah run)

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
# Longtail Dominator Skill

## Purpose
Own 100 long-tail keywords = 1 big keyword at 95% cheaper CPC

## What This Skill Does
1. Generate long-tail keyword clusters (5-7 words)
2. Create targeted landing pages for each cluster
3. Bid conservatively on long-tails (high intent, low competition)
4. Scale volume across many long-tail terms

## Google Ads Integration
- Used by: keyword intelligence, campaign setup
- Formula: #6 Long-tail Domination

## Key Methods
```
generateLongtailClusters(seedKeyword, count) → keyword_clusters
analyzeLongtailOpportunity(keyword) → {volume, competition, intent}
createLongtailCampaign(clientId, cluster) → campaign_config
estimateLongtailVolume(clusters) → total_volume
```

## Example

### Instead of bidding on "sewa bus jakarta" (Rp2,000 CPC)
Target: "sewa bus pariwisata jakarta untuk karyawan perusahaan" (Rp200 CPC)
- 100 long-tail × 10 searches/day = 1,000/day total reach
- Same total reach, 95% cheaper

### Long-tail Patterns

| Pattern | Example | CPC Est. |
|---------|---------|----------|
| [service] + [location] + [for] + [audience] | "sewa bus jakarta untuk karyawan" | Rp200 |
| [service] + [type] + [purpose] | "rental mobil premium untuk pernikahan" | Rp300 |
| [product] + [specs] + [use case] | "jar kosmetik 50ml untuk skincare brand" | Rp500 |

## Implementation
```javascript
// In keyword-intelligence.js
const { generateLongtailClusters } = require('./skills/longtail-dominator');
const clusters = await generateLongtailClusters('sewa bus', { count: 50 });

for (const cluster of clusters) {
  // Create ad group for each long-tail
  // Bid: Rp200-500 (not high competition)
  // Expected CTR: 5-10% (high intent)
}
```

## Volume Calculation
```javascript
// Estimate total search volume for long-tail cluster
// Source: GSC data + keyword planner estimates
async function estimateLongtailVolume(clusters) {
  let totalVolume = 0;
  for (const cluster of clusters) {
    const gscData = await getGscKeywordData(cluster.keyword);
    totalVolume += gscData.impressions * 0.3; // CTR estimate
  }
  return {
    cluster_count: clusters.length,
    total_volume_daily: totalVolume,
    average_per_keyword: totalVolume / clusters.length
  };
}
```

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `cluster-generator.md` - Long-tail generation logic
- `bidding-strategy.md` - Long-tail bidding approach
