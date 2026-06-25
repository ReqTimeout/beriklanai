---
name: causal-attribution-skill
description: Causal-lite attribution to estimate channel contribution beyond correlation using time split, holdout proxy, and incremental checks.
user-invocable: true
argument-hint: "Provide channel-level time series with intervention timeline and conversion outcomes."
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `conversion_funnel_snapshots.conversion_rate` berubah >20% dalam 7 hari (breakdown signifikan)
- `ads_snapshots.spend` berubah >30% vs 7 hari sebelumnya (intervensi bid/budget terdeteksi)
- `ads_snapshots.conversions` turun >15% padahal spend naik (ineffisiensi channel)
- `analytics_metrics.sessions` vs `ads_snapshots.clicks` rasio anomali >2x atau <0.5x
- `conversion_funnel_snapshots.funnel_stage` mix shift >25% (perubahan pola funnel)
- Campaign baru dilaunch atau campaign di-pause (via `campaign_diagnosis` atau audit log)
- Budget reallocation disetujui Boss via `strategy_action_queue`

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

# causal-attribution-skill

## When to use
Gunakan saat perlu estimasi kontribusi channel untuk keputusan budget reallocation dan prioritas campaign lintas funnel.

## Required input
- Time series channel-level: spend, clicks, sessions, conversions.
- Timeline intervensi (launch, pause, bid shift, creative refresh).
- Data kontrol proxy bila ada (geo, segment, non-exposed group).

## Decision framework
1. Baseline window vs intervention window.
2. Uji perubahan conversion dengan kontrol noise minimum.
3. Hitung incremental-likelihood score per channel (0-1).
4. Klasifikasi kontribusi:
- high (>= 0.7), medium (0.4-0.69), low (< 0.4).
5. Budget reallocation mengikuti kontribusi dan risk constraint.

## Output contract
- Skor kontribusi per channel.
- Ringkasan before/after intervensi.
- Saran reallocation budget.
- Penjelasan batasan analisis.

## Guardrails
- Jika variasi data tidak cukup: downgrade ke correlation-only.
- Wajib laporkan confidence dan limitation.
- Tidak boleh klaim kausal absolut.
- Hindari reallocation agresif saat data unstable.

## Task mapping
Selaras dengan task.md: funnel diagnosis, source mix shift, weekly strategist, dan budget allocation lintas channel.
