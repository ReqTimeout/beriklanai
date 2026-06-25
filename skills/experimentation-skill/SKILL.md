---
name: experimentation-skill
description: Practical A/B experimentation framework across ads, landing pages, and content with simple statistical checks and rollout/rollback rules.
user-invocable: true
argument-hint: "Provide hypothesis, variants, KPI target, sample target, and test duration."
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- worker_status.consecutive_failures > 2
- ai_learning_jobs.status = 'failed'
- ai_learning_jobs.status = 'pending' AND datetime(started_at) < datetime('now', '-24 hours')
- report_patterns.success_rate < 0.3 AND report_patterns.occurrence_count > 5
- report_patterns.confidence_score < 0.4 AND report_patterns.occurrence_count > 3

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

# experimentation-skill

## When to use
Gunakan skill ini saat ada hipotesis optimasi ads, LP, atau content dan keputusan harus berbasis hasil eksperimen, bukan opini.

## Required input
- Hipotesis dan metric utama (CTR, CVR, CPA, lead quality).
- Definisi varian A/B yang jelas (copy, visual, audience, CTA, section LP).
- Baseline dan target uplift.
- Minimum sample, durasi minimum, dan stop condition.

## Decision framework
1. Pre-check: traffic cukup atau tidak.
2. Jalankan A/B minimal hingga sample tercapai.
3. Evaluasi uplift utama + guard metric.
4. Significance proxy:
- strong: uplift konsisten >= 2 interval dan sample memadai.
- weak: uplift kecil atau volatil.
5. Keputusan:
- rollout jika strong dan guard metric aman.
- iterate jika weak.
- rollback jika guard metric rusak.

## Output contract
- Rencana test terstruktur.
- Hasil uplift + confidence.
- Keputusan rollout/iterate/rollback.
- Next test backlog prioritas.

## Guardrails
- Dilarang rollout bila sample belum cukup.
- Traffic rendah wajib deterministic fallback.
- Catat risiko false positive dan novelty effect.
- Satu eksperimen hanya satu perubahan utama untuk isolasi dampak.

## Task mapping
Selaras dengan task.md: ads executor, LP optimization, creative refresh, dan tactical improvement harian.
