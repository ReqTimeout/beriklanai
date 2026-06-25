

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- analytics_metrics.conversion_rate < 2% DAN visitor_count > 500/week
- ai_learning_jobs.last_activity > 72 hours AND job_type = 'viral_loop'
- worker_status.status = 'stalled' AND last_error LIKE '%viral%'
- analytics_metrics.k_factor < 1.0 AND campaign_active = 1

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
# VIRAL LOOP SKILL

## Purpose
Let users bring users FOR FREE → Viral coefficient > 1.0 = CAC goes NEGATIVE

## What This Skill Does
1. Design viral loops for each client industry
2. Implement referral incentive mechanics
3. Track K-factor metrics
4. Automate WhatsApp referral messages

## Google Ads Integration
- Used by: outbound campaigns, WhatsApp automation
- Formula: #2 Viral Loop (Zero-CPA Acquisition)

## Key Methods
```
designViralLoop(clientId, industry) → viral_loop_config
calculateKFactor(invites, conversions) → k_factor
generateReferralMessage(clientId, template) → message_text
trackReferralConversion(referral_id) → conversion credited
```

## Viral Loop Templates by Industry

### ForYourTrip Pariwisata (Travel)
```
Template: "Tag teman dapat diskon 10%"
Mechanic: Share trip booking → Tag 3 friends → Each gets 5% off
K-factor: 0.8-1.2 (viral threshold = 1.0)
```

### Best Property Malaysia (Real Estate)
```
Template: "Share listing get 1 free bump"
Mechanic: Agent shares property → 5 contacts view → 1 free bump
K-factor: 0.6-0.9
```

### PT Lisaboy (B2B Manufacturing)
```
Template: "Referral bonus program"
Mechanic: Refer colleague → Both get 10% discount first order
K-factor: 0.4-0.7
```

## K-Factor Formula
```
K = invites_sent × conversion_rate

Target: K > 1.0 (viral)
- K > 1.0: CAC decreases over time
- K = 1.0: CAC stays flat
- K < 1.0: CAC increases
```

## Integration with OpenClaw Outbound Division
Wire to: `scripts/outbound/orchestrator.js`
- Trigger: After conversion confirmed
- Channel: WhatsApp auto-message
- Track: `viral_referrals` table

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `viral-loops.md` - Implementation templates
- `k-factor-tracker.md` - Metrics tracking
