

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `ads_snapshots.last_sync IS NULL OR ads_snapshots.snap_date < datetime('now', '-48 hours')` — data belum terisi atau staleness > 48 jam
- `campaign_diagnosis.health_score < 50 AND campaign_diagnosis.cpa_current > campaign_diagnosis.cpa_target * 2` — CPA twice the target and poor health
- `strategy_action_queue WHERE client_id = :client_id AND action_type = 'zero_cpc_keyword' AND status = 'pending' HAVING COUNT(*) >= 5` — 5+ pending zero CPC proposals queued
- `worker_status WHERE name LIKE '%keyword%' AND consecutive_failures > 2` — keyword worker failing 3x consecutive
- `ads_snapshots WHERE campaign_status = 'ENABLED' AND cost_micros > 0 AND conversions = 0 HAVING DATEDIFF(day, snap_date, NOW()) >= 3` — campaign burning budget with zero conversions for 3+ days
- Manual trigger: user meminta analisis kata kunci zero-CPC untuk client tertentu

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
# ZERO-CPA STRATEGY SKILL

## Purpose
Find keywords competitors ignore → CPC Rp50-200 (vs Rp5,000+)

## What This Skill Does
1. Mine GSC for "impressions > 10, clicks = 0" queries = zero competition
2. Create targeted landing pages + minimal bid
3. Build quality score fast with high CTR keywords
4. Result: CPA drops 95% vs competitive keywords

## Google Ads Integration
- Used by: `zero-cpc-keyword-miner.js`
- Formula: #3 Zero-CPC Keyword Hack

## Key Methods
```
mineZeroCpcKeywords(clientId) → zero_cpc_keywords table
analyzeSearchTermZeroCpc(searchTerm, impressions, clicks) → {cpc_estimate, competition_level}
suggestZeroCpcBiddingStrategy(clientId) → bid recommendations
```

## Usage in Google Ads Division
```javascript
// In keyword-intelligence.js or winning-engine.js
const { mineZeroCpcKeywords } = require('./skills/zero-cpa-strategy');
const keywords = await mineZeroCpcKeywords(clientId, { minImpressions: 10, maxCpc: 500 });
```

## Example
- ForYourTrip: "sewa bus pensiun" = only 2 competitors bidding
- CPC = Rp200 (vs "sewa bus jakarta" = Rp2,000)
- CTR 21.08% = quality score builds FAST

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `zero-cpc-miner.md` - Mining logic
- `bidding-strategy.md` - Bidding recommendations
