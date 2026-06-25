---
name: playbook-system
description: Generate, maintain, and apply strategy playbooks from verified cross-client patterns.
metadata:
  {
    "openclaw":
      {
        "requires": { "bins": ["node"] },
        "install": []
      }
  }
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `worker_status.status = 'error'` ATAU `worker_status.consecutive_failures > 2`
- `cns_alerts.severity = 'critical'` ATAU `cns_alerts.severity = 'warning'`
- `worker_status.last_heartbeat` > 10 menit tanpa update
- `cns_alerts.resolved = 0` DAN `cns_alerts.created_at` > 30 menit lalu
- Pattern baru di `playbook_bank` dengan `confidence >= 80%` dan `success_count >= 3`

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

# Playbook System

Gunakan skill ini untuk:
- menghasilkan playbook dari pattern yang sudah terbukti
- memperbarui confidence/success rate playbook
- menerapkan playbook ke client baru dengan profil mirip

## Inputs Minimum
- client_id atau niche
- data performa lintas division (ads, seo, analytics)
- evidence pattern yang bisa diverifikasi

## Output Minimum
- playbook_bank entry baru atau update
- rekomendasi action yang siap masuk strategy_action_queue
- catatan evidence dan confidence

## Guardrails
- Jangan membuat playbook tanpa evidence memadai.
- Jangan overwrite playbook aktif tanpa version bump.
- Semua apply harus tercatat di playbook_applications.
