

## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `clients.created_at` < 7 days AND `clients.onboarding_completed` = 0 (new client, not yet audited)
- `clients.last_audit_at` is NULL OR `clients.last_audit_at` < 90 days ago (client needs first audit or quarterly review)
- `clients.status` = 'active' AND `worker_status.status` = 'healthy' AND no audit record exists in last 7 days
- Worker `client-audit-onboarding` `worker_status.last_run` < 24h with `worker_status.consecutive_failures` > 2 (stuck audit)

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
# SKILL: Client Audit Onboarding System

## Purpose
Comprehensive initial audit for new clients that collects business context, performs keyword research, competitor analysis, social media audit, and generates marketing PDF reports with actionable recommendations.

## When to Use
- **New client onboarding** - Mandatory first step before any division runs
- **Quarterly review** - Re-audit existing clients for updated strategy
- **Client request** - When client wants comprehensive assessment
- **Campaign refresh** - When performance drops and new strategy needed

## How It Works

### Input
- `clientId` - Domain/identifier for the client (e.g., `foryourtrip.id`)
- `--full` flag - Run all modules (website, keywords, social, ads, seo, competitors)

### Output
1. **Marketing PDF Report** - Saved to `reports/audit/{clientId}/AUDIT_REPORT_{timestamp}.md`
2. **Audit JSON** - Saved to `memory/clients/{clientId}/audit_latest.json`
3. **Audit MD Summary** - Saved to `memory/clients/{clientId}/audit_latest.md`

### Audit Modules

| Module | Data Collected | Source |
|--------|---------------|--------|
| Website | Title, meta description, H1 tags | Direct scrape |
| Keywords | Seed keywords, researched results | Google Search API |
| Social | Platform presence, engagement metrics | Web search |
| Google Ads | Campaigns, spend, performance | Database |
| SEO | Organic keywords, indexed pages, backlinks | GSC API (if available) |
| Competitors | Business name, rating, location | Google Search API |

### Report Sections
1. Executive Summary (marketing language)
2. Current Condition (website, ads, SEO)
3. Competitor Analysis
4. Strategy Recommendations (Short/Medium/Long term)
5. Priority Actions with deadlines
6. Budget Recommendations with ROI expectations
7. Next Steps checklist

## Run Command
```bash
node scripts/skill-client-audit-onboarding.js --client=foryourtrip.id --full
```

## OpenClaw Awareness
This skill makes OpenClaw aware of:
- Client business context (not just campaign performance)
- Market landscape (competitors, keywords)
- Budget allocation recommendations
- Strategic priorities

After running, OpenClaw should read:
- `memory/clients/{clientId}/audit_latest.json` - Full audit data
- `memory/clients/{clientId}/audit_latest.md` - Marketing report
- `reports/audit/{clientId}/AUDIT_REPORT_{timestamp}.md` - Detailed report

## Integration with Other Skills
- **client-onboarding** - Runs this audit as first step
- **google-ads-strategist** - Uses audit data for campaign planning
- **seo-optimizer** - Uses keyword research from audit
- **competitor-watch** - Uses competitor data from audit
- **reporting** - Includes audit findings in client reports

## Status Tracking
Audit status stored in `auditData.status`:
- `in_progress` - Audit running
- `completed` - Audit done, report generated
- `error` - Audit failed with error message

## Marketing Language
Reports are written in Indonesian business language:
- "Kekuatan" (Strengths), "Kelemahan" (Weaknesses), "Kesempatan" (Opportunities)
- Actionable recommendations with ROI expectations
- Budget recommendations in Indonesian Rupiah (IDR)

## Cron Integration
```bash
# Run audit for new clients (detected from client_onboarding_queue)
0 */6 * * * root cd /root/.openclaw/workspace && /usr/bin/node scripts/skill-client-audit-onboarding.js --auto

# Manual trigger for specific client
node scripts/skill-client-audit-onboarding.js --client=foryourtrip.id --full
```

## Notes
- Google Search API requires valid API key in credentials
- Social media audit collects publicly available info
- Google Ads data requires read access to campaign_analysis table
- SEO data requires GSC API integration
- Competitor analysis uses Google Places API (if available)

Built by Agency OS Berlanos