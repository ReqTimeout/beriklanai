---
name: executive-narrative-skill
description: Convert technical insights into concise executive decisions that are fast to review and approve.
user-invocable: true
argument-hint: "Provide technical insights, risks, and decisions needed for owner/client approval."
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- analytics_metrics staleness > 24 hours (data tidak fresh per client)
- ads_snapshots staleness > 24 hours per customer_id (Google Ads belum ter-pull)
- campaign_diagnosis health_score < 50 (kampanye bermasalah)
- campaign_diagnosis consecutive_days_below_threshold > 3 (performa drop 3 hari berturut-turut)
- analytics_metrics.conversions_rate dropped > 20% vs 7-day average
- campaign_diagnosis has new recommendations for budget reallocation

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

# executive-narrative-skill

## When to use
Gunakan saat output teknis harus disampaikan sebagai keputusan bisnis ringkas untuk owner/client.

## Required input
- Insight terverifikasi dari worker (ads, funnel, seo, analytics, ops).
- Prioritas aksi, risiko, dan dependency.
- Daftar hal yang butuh approval sekarang.

## Output contract
Format wajib:
1. What happened
2. Why it matters
3. What OpenClaw proposes
4. What needs approval now

Tambahan wajib:
- Top risk + mitigation.
- Confidence level.
- Deadline keputusan jika sensitif waktu.

## Guardrails
- Hindari jargon teknis berlebihan.
- Dilarang membuat narasi tanpa data pendukung.
- Wajib tampilkan confidence + fallback notice jika data lemah.
- Jangan sembunyikan trade-off biaya vs hasil.

## Task mapping
Selaras dengan task.md: owner/client briefing, report daily/weekly/monthly, dan executive recap.
