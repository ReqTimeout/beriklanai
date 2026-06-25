---
name: proactive-agent-lite
description: Transform AI agents from task-followers into proactive partners with memory architecture, reverse prompting, and self-healing patterns. Lightweight version focused on core proactive capabilities.
metadata:
  {
    "openclaw":
      {
        "requires": {},
        "install": []
      }
  }
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:

| Tabel | Kondisi | Ambang |
|-------|---------|--------|
| `worker_status` | `consecutive_failures` > 2 | 3 kali gagal beruntun |
| `worker_status` | `last_heartbeat` > 15 menit lalu | Worker tidak respond |
| `cns_alerts` | `severity` = 'critical' | Alert critical masuk |
| `cns_alerts` | `status` = 'unacknowledged' + `created_at` > 30 menit | Alert belum di-ack > 30 menit |
| `heartbeat_state` | `status` != 'ok' | Heartbeat bermasalah |
| `heartbeat_state` | `missed_pulses` > 3 | 3+ pulse terlewat |
| `worker_status` | `status` = 'stuck' | Worker stuck |
| `cns_alerts` | `alert_type` = 'data_stale' + `client_id` teridentifikasi | Data client stale |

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

# Proactive Agent Lite

Transform your AI agents from passive task-followers into proactive partners that anticipate needs and continuously improve.

## Core Features

- **Memory Architecture**: Pre-compaction flush ensures context survives when window fills
- **Reverse Prompting**: Surfaces ideas you didn't know to ask for
- **Security Hardening**: Built-in security considerations and safe defaults
- **Self-Healing Patterns**: Diagnoses and fixes its own issues automatically
- **Alignment Systems**: Stays on mission and remembers who it serves

## Key Benefits

✅ **Anticipates Needs**: Proactively suggests solutions before you ask  
✅ **Continuous Learning**: Improves from every interaction without explicit training  
✅ **Mission-Focused**: Never loses sight of the core objective  
✅ **Self-Maintaining**: Automatically recovers from errors and inconsistencies  
✅ **Value Creation**: Generates insights and opportunities without being prompted  

## Usage

This skill enhances any OpenClaw agent by providing proactive behavior patterns. Simply install and the agent will automatically begin exhibiting proactive characteristics.

## Integration

Works seamlessly with all OpenClaw agents and can be combined with other skills for enhanced functionality.

## Requirements

- OpenClaw v1.0 or higher
- Standard agent configuration

## Customization

The proactive behavior can be tuned through configuration parameters to match your preferred level of initiative and communication style.