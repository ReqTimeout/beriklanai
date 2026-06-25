---
name: keyword-miner
description: Daily keyword mining for Google Ads from live snapshots and decision logs. Find positive expansion keywords, negative keyword candidates, and handoff to approval queue.
version: 1.1.0
license: agpl-3.0
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `keywords.status = 'pending'` dan `keywords.layanan` terisi (batch baru siap di-process)
- `worker_status.last_keyword_mining` lebih dari 24 jam lalu
- `ads_snapshots` ada data baru 7 hari dan `worker_status.keyword_mining_queued = 1`
- Kondisi manual: user minta "mining keyword hari ini"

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

# Keyword Miner

Skill ini menambang keyword dari data real, bukan tebakan.

## Kapan Dipakai

- Harian setelah ads-monitor selesai
- Saat CPA naik dan butuh isolasi query boros
- Saat diminta ekspansi keyword yang sudah terbukti konversi

## Data Utama (Runtime)

- `ads_snapshots.keyword`
- `ads_snapshots.campaign_name`
- `negative_keyword_approval_queue`
- `negative_keyword_decision_log`
- `client_ads_profile.target_cpa`

## Tujuan

1. Temukan keyword potensial untuk scale (positive candidates).
2. Temukan keyword boros untuk negative queue (negative candidates).
3. Hindari duplikasi keyword yang sudah pernah diputuskan.

## Rule Mining

### Positive Candidate

- keyword tidak kosong
- `conv >= 2` dalam 7 hari
- CPA keyword <= `target_cpa`
- CTR keyword sehat (misalnya >= 1.5%)

### Negative Candidate

- keyword tidak kosong
- `clicks >= 20` dan `conv = 0`, atau
- spend keyword > `1.5 * target_cpa` tanpa conversion

## Query Dasar

```sql
SELECT
  client_id,
  keyword,
  SUM(COALESCE(clicks,0)) AS clicks_7d,
  SUM(COALESCE(impressions,0)) AS impr_7d,
  SUM(COALESCE(spend,0)) AS spend_7d,
  SUM(COALESCE(conversions,0)) AS conv_7d,
  CASE WHEN SUM(COALESCE(impressions,0)) > 0
       THEN (100.0 * SUM(COALESCE(clicks,0)) / SUM(COALESCE(impressions,0)))
       ELSE 0 END AS ctr_7d,
  CASE WHEN SUM(COALESCE(conversions,0)) > 0
       THEN (SUM(COALESCE(spend,0)) / SUM(COALESCE(conversions,0)))
       ELSE NULL END AS cpa_7d
FROM ads_snapshots
WHERE client_id = ?
  AND platform = 'google_ads'
  AND keyword IS NOT NULL
  AND TRIM(keyword) != ''
  AND date(timestamp) BETWEEN date('now','-6 day') AND date('now')
GROUP BY client_id, keyword
ORDER BY spend_7d DESC;
```

## Handoff ke Approval Queue

Negative candidate dimasukkan ke `negative_keyword_approval_queue` (status pending), format:

```text
client_id: {client_id}
date_ymd: {today}
search_term: {keyword}
clicks: {clicks_7d}
spend: {spend_7d}
reason: High spend/no conversion over 7d
status: pending
```

Sebelum insert, cek apakah keyword sudah ada pada queue/log keputusan.

## Output Ringkas

```text
KEYWORD MINING DAILY
Client: {client_name}

Positive candidates:
- {kw_1} (conv={c1}, cpa=Rp {p1})
- {kw_2} (conv={c2}, cpa=Rp {p2})

Negative candidates queued:
- {kw_a} (clicks={k1}, spend=Rp {s1})
- {kw_b} (clicks={k2}, spend=Rp {s2})
```

## Guardrails

- Jangan auto-approve negative keyword; tetap lewat approval flow.
- Jangan menambah keyword dengan data conversion terlalu kecil (noise).
- Gunakan normalisasi huruf kecil dan trim spasi untuk deduplikasi.

## Integrasi Lanjut

- Ke `ads-strategist`: jadikan input weekly recommendation.
- Ke `campaign-optimizer`: jadikan bahan action recommendation campaign level.
