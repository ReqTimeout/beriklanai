---
name: policy-compliance-skill
description: Governance enforcement for no-skill-no-action, approval gate, and complete audit trail.
user-invocable: true
argument-hint: "Provide task name, expected skills, skill toggle state, and risk level for compliance verdict."
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- worker_status.consecutive_failures > 2
- worker_status.last_heartbeat < NOW() - INTERVAL 10 MINUTE
- cns_alerts.severity = 'critical' AND cns_alerts.resolved = 0
- cns_alerts.alert_type = 'SQLITE_BUSY' AND cns_alerts.resolved = 0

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

# policy-compliance-skill

## When to use
Gunakan pada semua jalur action execution untuk memverifikasi compliance sebelum aksi jalan.

## Required input
- Task/action yang akan dieksekusi.
- Skill policy map (expected skills).
- Status skill install + toggle enable/disable.
- Kategori risiko action (low/medium/high).

## Output contract
- Compliance verdict: allow, fallback, blocked.
- Detail alasan: missing skill, disabled skill, unmapped task, approval required.
- Audit payload wajib: skill_expected, skill_used, compliance_status, fallback_used.

## Guardrails
- No skill, no action (hard block).
- Semua block/fallback wajib tercatat ke audit.
- Aksi high-risk wajib approval gate sebelum eksekusi.
- Policy map harus explicit; task unmapped dianggap non-compliant.

## Task mapping
Selaras dengan task.md: hard enforcement, auditability, owner transparency, dan KPI skill compliance.
