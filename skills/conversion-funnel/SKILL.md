---
name: "转化漏斗优化"
description: "提供转化漏斗优化的可落地指南与SOP。在开展转化漏斗优化相关工作时调用。"
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `conversion_funnel_snapshots.funnel_leak_detected = 1` (leak terdeteksi di salah satu tahap)
- `conversion_funnel_snapshots.stage_drop_rate > 25%` dibanding 7 hari sebelumnya
- `conversion_funnel_snapshots.last_updated < NOW - 24h` (data funnel tidak update)
- `analytics_metrics.conversion_rate CHANGE > 15%` dalam 48 jam (naik atau turun signifikan)
- `analytics_metrics.bounce_rate > 75%` atau `< 35%` (signifikan dari baseline client)
- `lp_audit_snapshots.health_score < 60` (landing page bermasalah)
- `lp_audit_snapshots.lp_status = 'down' OR lp_status = 'degraded'`
- `worker_status.name LIKE '%funnel%' AND worker_status.last_success < NOW - 2h` (worker macet)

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
# 转化漏斗优化 (conversion-funnel)
## 目标与场景
- 明确业务目标、核心指标与应用场景；设定落地时限与负责人。

## 操作步骤
1. 明确范围与资源；2. 制定SOP；3. 数据接入与看板搭建；
4. 小流量试点；5. 复盘优化；6. 标准化沉淀与知识库更新。

## 指标
- 主指标与守护指标成体系；定义口径并固定报表节奏。

## 风险与合规
- 遵守中国本地法规与平台规则；个人信息保护与数据最小化。

## 可复用清单
- 模板、脚本、Checklist、报表与会议纪要结构。

生成日期：2026-03-17
