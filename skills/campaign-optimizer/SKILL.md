---
name: campaign-optimizer
description: Campaign-level optimization planner. Recommend budget/bid adjustments and pause/keep actions based on CPA, conversion, CTR, and client budget policy.
version: 1.1.0
license: agpl-3.0
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `campaign_diagnosis.health_score < 60` AND `campaign_diagnosis.updated_at` > 24h ago
- `ads_snapshots.staleness > 20 hours` (no fresh data for active campaign)
- `worker_status.status = 'failing'` AND `worker_status.consecutive_failures > 2` (worker degraded)
- `strategy_action_queue.status = 'pending'` for same campaign_id > 48h (action stale in queue)
- `campaign_diagnosis.spend_7d > 3 * client_ads_profile.daily_budget` AND `campaign_diagnosis.conversions_7d = 0` (overspend no conversion)
- `ads_snapshots.ctr < 1%` AND `ads_snapshots.impressions > 1000` AND `campaign_diagnosis.conversions_7d < 3` (low CTR waste)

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

# Campaign Optimizer

Skill ini menghasilkan rekomendasi optimasi campaign berbasis data terbaru.

## Kapan Dipakai

- On-demand saat Bos minta action optimization
- Setelah weekly review dari `ads-strategist`
- Saat ada alert boros/no conversion dari ads-monitor

## Data Utama (Runtime)

- `ads_snapshots` (3/7 hari)
- `client_ads_profile` (`target_cpa`, `daily_budget`, `budget_change_policy`)
- `ads_briefing` (winning/losing context)
- `strategy_action_queue` (untuk cek action existing agar tidak duplikat)

## Objective

1. Rekomendasi budget shift per campaign.
2. Rekomendasi bid adjustment per campaign.
3. Rekomendasi pause/keep dengan alasan kuantitatif.
4. Menyiapkan action list siap approval Bos.

## Action Matrix

### Scale (+10% s/d +25%)

- Campaign dengan conversion konsisten, CPA <= target.
- Tidak melanggar `budget_change_policy`.

### Reduce (-10% s/d -20%)

- Campaign masih ada conversion tapi CPA > target.

### Pause Candidate

- Spend tinggi, conversion 0 selama beberapa hari berturut.
- Contoh rule: spend 7d > 3 * target_cpa dan conv 7d = 0.

### Keep / Hold

- Data belum cukup atau performa stabil dalam band target.

## Rekomendasi Siap Queue

Format rekomendasi action yang dihasilkan skill:

```text
Action: budget-optimization
Campaign: {campaign_name}
Recommendation: Increase budget +15% due to CPA below target and stable conversions
Delegated Worker: Google-Ads-Execute
Priority: high|medium|low
Primary Metric: CPA
Expected Outcome: More conversions while maintaining CPA target
```

## Output ke Bos

```text
CAMPAIGN OPTIMIZATION PLAN
Client: {client_name}
Date: {today}

Scale:
- {campaign_a}: +15% budget (CPA sehat)

Reduce:
- {campaign_b}: -15% bid (CPA tinggi)

Pause Candidate:
- {campaign_c}: 0 conversion, spend tinggi 7d

Approval Needed:
- {n} actions ready in queue
```

## Guardrails

- Tidak boleh auto-execute di skill ini.
- Semua action mutasi harus masuk approval flow.
- Batasi perubahan budget per siklus agar tidak agresif.
- Selalu cek action serupa yang masih `pending/proposed/running` agar tidak duplikat.

## Integrasi

- Input utama dari `ads-strategist`.
- Input keyword dari `keyword-miner`.
- Eksekusi akhir lewat worker executor setelah approval.
