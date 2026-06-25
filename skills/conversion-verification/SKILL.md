---
name: conversion-verification
description: Verify GA4, Google Ads, and GTM conversion integrity and raise alerts when mismatch exceeds threshold.
metadata:
  {
    "openclaw":
      {
        "requires": { "bins": ["node"] },
        "install": []
      }
  }
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `analytics_metrics.last_updated < NOW() - INTERVAL 24 HOUR` — data analytics mandek
- `ads_snapshots.data_freshness < NOW() - INTERVAL 24 HOUR` — data Ads mandek
- `conversion_funnel_snapshots.staleness > 48` — funnel staleness exceed 48h
- `worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE AND name = 'conversion-funnel-worker'` — funnel worker mati
- `worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE AND name = 'analytics-worker'` — analytics worker mati
- Mismatch detected antara `analytics_metrics.conversions` vs `ads_snapshots.conversions` > 15%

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

# Conversion Verification

Gunakan skill ini untuk:
- audit event konversi GA4
- validasi mismatch GA4 vs Google Ads
- cek status trigger GTM dan indikasi tracking rusak

## Inputs Minimum
- client_id
- metrik konversi 24 jam terakhir
- konfigurasi gtm_id dan kredensial ads/ga4

## Output Minimum
- record conversion_verification
- daftar issue + severity
- alert actionable saat mismatch melebihi threshold

## Guardrails
- Jangan menandai status pass jika sumber data kosong total.
- Mismatch > 15% harus masuk alert high.
- Trigger GTM tidak aktif harus masuk alert critical.
