

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE AND worker_status.division = 'referral'`
- `worker_status.consecutive_failures > 2 AND worker_status.division = 'referral'`
- `analytics_metrics.referral_conversion_rate < 0.01 AND analytics_metrics.sample_size > 100`
- `analytics_metrics.referral_clicks > 50 AND analytics_metrics.referral_conversions = 0`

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
# REFERRAL AUTOMATION SKILL

## Purpose
Automate referral program mechanics - track, credit, and reward referrals automatically

## What This Skill Does
1. Generate unique referral links/codes per user
2. Track referral journey (click → signup → conversion)
3. Credit referrer when referee converts
4. Trigger reward automation (discount, bonus)

## Google Ads Integration
- Used by: outbound campaigns, conversion tracking
- Formula: #2 Viral Loop + #10 Client Success Referral

## Key Methods
```
generateReferralCode(userId, clientId) → referral_code
createReferralLink(referralCode) → shareable_link
trackReferralClick(referralCode, channel) → click recorded
creditReferralConversion(referralCode, conversionData) → reward triggered
```

## Integration with OpenClaw Outbound Division
Wire to: `scripts/outbound/orchestrator.js`
- Trigger: Post-conversion automation
- Track: `referral_tracking` table

## Files
- `SKILL.md` - This file
- `_meta.json` - Skill metadata
- `automation-flows.md` - Implementation flows
- `reward-triggers.md` - Reward logic
