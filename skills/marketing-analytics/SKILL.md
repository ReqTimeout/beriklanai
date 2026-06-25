---
name: marketing-analytics
description: "Analyze marketing campaign data to generate performance reports and optimization recommendations"
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `analytics_metrics.last_updated < NOW() - INTERVAL 4 HOUR` — data analytics >4 jam stale
- `ads_snapshots.data_freshness < NOW() - INTERVAL 24 HOUR` — data ads >24 jam tidak update
- `worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE` — worker tidak ada heartbeat >10 menit
- `worker_status.status = 'failing' AND worker_status.consecutive_failures > 2` — worker consecutively failing
- `analytics_metrics.conversion_rate < (SELECT AVG(conversion_rate) FROM analytics_metrics WHERE client_id = ? AND recorded_at > NOW() - INTERVAL 7 DAY) * 0.7` — conversion rate drop >30% vs 7-day avg
- `ads_snapshots.cost > 0 AND ads_snapshots.impressions > 0 AND (ads_snapshots.clicks / ads_snapshots.impressions) < 0.01` — CTR <1% menandakan waste
- `worker_status.status = 'idle' AND worker_status.updated_at < NOW() - INTERVAL 2 HOUR` — worker idle >2 jam tanpa task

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

# Marketing Analytics

## Overview

This SKILL provides professional Marketing capabilities to help businesses streamline operations and improve outcomes.

## Capabilities

- Analyze marketing campaign data to generate performance reports and optimization recommendations
- Industry best practices and standardized workflows
- Data-driven insights and recommendations
- Compliance and risk management considerations

## Use Cases

### Primary Applications
- Business operations optimization
- Strategic decision support
- Process automation and standardization
- Performance monitoring and improvement

### Industry Applications
- Enterprise-level implementations
- Small and medium business solutions
- Cross-functional team collaboration
- Vendor and partner management

## Input Requirements

**COPY and paste the following content as input:**

```
[Please provide your specific business context, data, or requirements here]
```

### Required Information
- Business context and objectives
- Relevant data or documents
- Specific requirements or constraints
- Target audience or stakeholders

### Optional Information
- Historical data or benchmarks
- Competitive landscape
- Regulatory requirements
- Budget and timeline constraints

## Output Format

The SKILL will provide:

1. **Analysis & Insights** - Data-driven observations and recommendations
2. **Actionable Deliverables** - Ready-to-use documents, scripts, or plans
3. **Implementation Guidance** - Step-by-step execution instructions
4. **Best Practices** - Industry standards and proven methodologies

## Best Practices

- Always provide complete context for optimal results
- Review outputs for business-specific customization
- Validate recommendations against your specific industry standards
- Iterate based on feedback and performance metrics

## Limitations

- Requires accurate and complete input data
- Outputs should be reviewed by domain experts
- May need customization for highly specialized industries
- Does not replace professional legal, financial, or medical advice
