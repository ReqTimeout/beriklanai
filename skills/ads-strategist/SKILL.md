---
name: ads-strategist
description: Weekly Google Ads strategic review for Bos. Analyze campaign CPA/CTR/conversion trends, classify winners vs underperformers, and generate action recommendations (scale, reduce, pause, keyword focus).
version: 1.1.0
license: agpl-3.0
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `campaign_diagnosis.health_score < 70` → weekly review needed
- `strategy_action_queue.division = 'google_ads' AND status = 'proposed'` → ada action pending Boss approval
- `ads_snapshots.timestamp < datetime('now', '-7 days')` → weekly data snapshot due
- `campaign_diagnosis.winners_count < campaign_diagnosis.underperformers_count` → more losers than winners
- User bertanya weekly strategic review, campaign performance, atau scaling recommendations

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

# Ads Strategist

Skill ini fokus untuk analisis strategi Ads mingguan, bukan monitoring mentah.

## Kapan Dipakai

- Brief strategi mingguan untuk Bos (disarankan Senin pagi)
- Saat diminta review performa campaign minggu ini vs minggu lalu
- Saat butuh keputusan budget shift antar campaign

## Data Utama (Runtime)

- `ads_snapshots` (source metric campaign)
- `ads_briefing` (winning, losing, recommendations harian)
- `client_ads_profile` (target_cpa, daily_budget, budget_change_policy)
- `ads_daily_learning` (signal pembelajaran per hari)

## Analisis Wajib

1. Bandingkan performa 7 hari terakhir vs 7 hari sebelumnya per campaign.
2. Hitung metrik inti: Spend, Clicks, Impressions, CTR, Conversions, CPA.
3. Klasifikasikan campaign:
   - Winner
   - Stable
   - Watchlist
   - Underperformer
4. Hasilkan rekomendasi per campaign (spesifik, bukan generik).

## Query Dasar

Gunakan query agregasi campaign seperti ini:

```sql
WITH current_7d AS (
  SELECT
    client_id,
    campaign_id,
    campaign_name,
    SUM(COALESCE(spend,0)) AS spend,
    SUM(COALESCE(clicks,0)) AS clicks,
    SUM(COALESCE(impressions,0)) AS impressions,
    SUM(COALESCE(conversions,0)) AS conv
  FROM ads_snapshots
  WHERE client_id = ?
    AND platform = 'google_ads'
    AND date(timestamp) BETWEEN date('now','-6 day') AND date('now')
  GROUP BY client_id, campaign_id, campaign_name
), prev_7d AS (
  SELECT
    client_id,
    campaign_id,
    SUM(COALESCE(spend,0)) AS spend,
    SUM(COALESCE(clicks,0)) AS clicks,
    SUM(COALESCE(impressions,0)) AS impressions,
    SUM(COALESCE(conversions,0)) AS conv
  FROM ads_snapshots
  WHERE client_id = ?
    AND platform = 'google_ads'
    AND date(timestamp) BETWEEN date('now','-13 day') AND date('now','-7 day')
  GROUP BY client_id, campaign_id
)
SELECT
  c.client_id,
  c.campaign_id,
  c.campaign_name,
  c.spend AS spend_7d,
  c.clicks AS clicks_7d,
  c.impressions AS impr_7d,
  c.conv AS conv_7d,
  CASE WHEN c.impressions > 0 THEN (100.0 * c.clicks / c.impressions) ELSE 0 END AS ctr_7d,
  CASE WHEN c.conv > 0 THEN (c.spend / c.conv) ELSE NULL END AS cpa_7d,
  p.spend AS spend_prev,
  p.conv AS conv_prev,
  CASE WHEN p.impressions > 0 THEN (100.0 * p.clicks / p.impressions) ELSE 0 END AS ctr_prev,
  CASE WHEN p.conv > 0 THEN (p.spend / p.conv) ELSE NULL END AS cpa_prev
FROM current_7d c
LEFT JOIN prev_7d p
  ON p.client_id = c.client_id
 AND p.campaign_id = c.campaign_id;
```

## Rules Klasifikasi

- Winner:
  - `conv_7d >= 3`, dan
  - `cpa_7d <= target_cpa` (dari `client_ads_profile`) atau `cpa_7d <= cpa_prev`.
- Underperformer:
  - `spend_7d > 0` dan `conv_7d = 0`, atau
  - `cpa_7d > target_cpa * 1.3`.
- Watchlist:
  - CTR turun >20% vs minggu lalu, atau
  - Conversions turun >30% vs minggu lalu.

## Rules Rekomendasi Per Campaign

- Scale Budget (+10% s/d +25%):
  - hanya untuk Winner dengan CPA sehat dan trend stabil.
- Reduce Bid/Budget (-10% s/d -20%):
  - untuk campaign CPA tinggi tapi masih ada conversion.
- Pause Candidate:
  - spend signifikan, conversion 0 selama 7 hari.
- Keyword Focus:
  - gunakan handoff ke `keyword-miner` untuk ekspansi/negative keywords.

## Output Format ke Bos

Wajib ringkas, action-first:

```text
ADS STRATEGIC REVIEW (Weekly)
Client: {client_name}
Period: {period_label}

Summary:
- Spend 7d: Rp {spend_7d}
- Conv 7d: {conv_7d}
- Avg CPA 7d: Rp {avg_cpa_7d}
- WoW: {wow_signal}

Winners:
1) {campaign_a} -> Keep + scale +15%
2) {campaign_b} -> Keep + scale +10%

Underperformers:
1) {campaign_c} -> Reduce budget -20%
2) {campaign_d} -> Pause candidate

Action Queue (for approval):
- {campaign_a}: increase budget +15%
- {campaign_c}: reduce bid -15%
- {campaign_d}: pause if no conversion 3 hari lanjut
```

## Guardrails

- Jangan langsung mutasi campaign dari skill ini.
- Mutasi hanya via workflow approval (Bos) lalu eksekusi worker.
- Hormati `budget_change_policy` pada `client_ads_profile`.
- Jika data kurang (`impressions=0` semua), keluarkan status "insufficient data".

## Handoff

- Ke `campaign-optimizer`: untuk action plan yang siap dimasukkan queue.
- Ke `keyword-miner`: untuk ide keyword baru dan negative keyword candidate.
