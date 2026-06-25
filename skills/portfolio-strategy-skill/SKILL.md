---
name: portfolio-strategy-skill
description: Cross-client strategy skill for budget allocation, priority scoring, and portfolio-level decisioning in digital marketing operations.
user-invocable: true
argument-hint: "Provide cross-client KPI snapshots, budget constraints, and owner priorities."
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `ads_snapshots.last_sync_at` older than 48 hours for any active client
- `campaign_diagnosis.health_score < 50` for any campaign lasting more than 7 days
- `worker_status.status = 'failing'` OR `worker_status.consecutive_failures > 2`
- `campaign_diagnosis.cpa_trend` increases >30% week-over-week on any client
- WeekendFriday 16:00 WIB: generate portfolio summary before weekend
- Monthly on 25th: trigger portfolio review for next month budget planning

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

# portfolio-strategy-skill

## When to use
Gunakan skill ini saat perlu memutuskan prioritas lintas client: siapa yang harus dipercepat, dipertahankan, atau dihemat budgetnya.

## Required input
- Snapshot 7-30 hari per client: spend, conversion, CPA, ROAS proxy, trend conversion, trend spend.
- Constraint operasional: kapasitas eksekusi, SLA, approval requirement, risk limit.
- Prioritas owner: growth aggressive, efficiency, atau stability-first.

## Decision framework
1. Hitung score pertumbuhan: trend conversion + kualitas funnel + opportunity channel.
2. Hitung score efisiensi: CPA vs target, waste spend, conversion reliability.
3. Hitung score risiko: data quality, connector health, volatility.
4. Priority Score $= 0.45 * growth + 0.35 * efficiency - 0.20 * risk$.
5. Mapping action:
- Score >= 75: scale.
- Score 50-74: selective optimization.
- Score < 50: protect budget and fix bottleneck.

## Output contract
- Priority score 0-100 per client.
- Alokasi budget rekomendasi per client/channel.
- Top 3 action 24 jam dan 7 hari.
- Ringkasan eksekutif untuk approval owner.

## Guardrails
- Wajib sertakan confidence score.
- Jika data kurang, downgrade menjadi monitoring-only.
- Aksi high-risk wajib approval gate.
- Jangan memindahkan budget besar tanpa bukti kontribusi channel.

## Task mapping
Selaras dengan task.md: strategist pipeline, portfolio-weekly-summary, owner brief, dan report planning lintas client.
