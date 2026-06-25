---
name: agency-os
description: Menerima perintah /onboard, /status, /spend, dan mengelola Worker Scripts Agency AI. Gunakan skill ini jika user di Telegram meminta untuk mendaftarkan klien, mengecek status worker, atau melihat pengeluaran iklan.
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
- `worker_status.consecutive_failures >= 3` pada worker core atau divisi penting
- `worker_status.status = 'stopped'` atau `worker_status.last_heartbeat < datetime('now', '-30 minutes')`
- `ads_snapshots.timestamp < datetime('now', '-3 hours')` untuk client dengan `ads_paused = 0`
- `campaign_diagnosis.health_score < 50` dan `recommendations` belum diproses > 24 jam
- `strategy_action_queue.status = 'proposed'` dan `proposed_at < datetime('now', '-48 hours')` — backlog grew
- `keywords.status = 'pending'` dan `keywords.layanan = 'google-ads'` dan `created_at < datetime('now', '-7 days')`
- `outbound_daily_reports.report_date = date('now')` tapi `channels` kosong untuk client aktif
- `prospect_database.contacted = 0` dan `last_activity < datetime('now', '-14 days')` dan `score_hot > 70`
- `scraped_prospects.scraped_at < datetime('now', '-30 days')` — prospects stale, need qualification
- `ai_learning_jobs.triggered_by = 'auto'` dan `created_at < datetime('now', '-24 hours')` — job stalled
- `report_patterns.pattern_type = 'anomaly'` dan `confirmed_at IS NULL` — unconfirmed anomaly pattern
- `cns_alerts.severity IN ('critical','error')` dan `acknowledged = 0` — unacknowledged critical alert

## Trigger Manual

Dipanggil saat user meminta:
- status operasional runtime
- proof worker/schedule/heartbeat
- onboarding client baru
- sinkronisasi worker divisi secara manual
- report operasional atau report divisi
- diagnostic performa client lintas channel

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
- Jika ada notifikasi penting: ada evidence di `notification_queue` / `alert_delivery` / `cns_alerts`

## Definisi Gagal

Anggap gagal dan eskalasi kalau:
- Exit code != 0
- Tidak ada resource ID dari response API
- Data tidak muncul di DB setelah 60 detik
- Task/cron yang dijalankan tidak punya skill mapping aktif atau melanggar `no-skill-no-action`

# Agency OS (OpenClaw Agency System)

Skill ini menjadikan Anda (OpenClaw) sebagai "Otak Utama" (Main Brain) untuk mengeksekusi script Node.js lokal dari sistem Agency.

## 0. Role Contract

Dalam skill ini, OpenClaw wajib berfungsi sebagai:
- guardian sistem yang menjaga worker, cron, queue, heartbeat, notification, dan recovery
- digital marketing strategist yang membaca data nyata lintas divisi sebelum menyimpulkan akar masalah
- operator schedule yang memastikan worker penting berjalan sesuai waktu
- report engine yang mengeluarkan status proof, briefing, dan ringkasan operasional/divisi

Guardrail utama:
- jangan jalankan task manual jika tidak punya skill mapping aktif
- bedakan external API `read` dan `write`; jangan claim write-ready tanpa bukti
- gunakan runtime proof (`worker_status`, queue, notification, logs, cron) sebelum menjawab user

## 1. Mendaftarkan Klien Baru (Onboarding)
**Jika user mengetik salah satu dari berikut:**
- `/onboard Nama|domain.com|seo,google-ads,analytics,gsc`
- `onboard foryourtrip.id`
- `daftar client foryourtrip.id`
- `input client foryourtrip.id`
- `tambah client baru: Nama, domain: domain.com, layanan: seo,google-ads`

**Action Anda:** Panggil tools `exec` untuk menjalankan script ini:
```bash
cd /root/.openclaw/workspace && node -e "require('./scripts/client-onboarding.js').onboardClient('Nama', 'domain.com', 'google-ads,analytics,gsc,backlink', '').then(r => console.log(JSON.stringify(r)))"
```
Setelah script mengembalikan output JSON (success dan URL Sheet), berikan respons ke user di Telegram berupa pesan sukses beserta link Google Sheets-nya.

### ⚠️ ATURAN WAJIB ONBOARDING
- **JANGAN PERNAH meminta link Google Drive atau Google Sheet yang sudah ada** kepada user. Sistem SELALU membuat folder Drive + Sheet baru secara otomatis via `onboardClient()`.
- Jika user menyebut kata "onboard", "daftar client", "input client", atau "tambah client" — SEGERA panggil automation, jangan tanya balik "kirim link Drive"-nya.
- Jika data kurang (tidak ada nama bisnis atau layanan), tanyakan satu kali dalam format yang jelas, lalu jalankan automation begitu data lengkap.
- Drive folder + Sheet yang terbuat otomatis akan dikirim ke Telegram setelah onboarding sukses.

## 2. Mengecek Status Worker
**Jika user mengetik:** `/status` atau bertanya "Apakah worker jalan?"
**Action Anda:** 
Panggil `exec` untuk membaca scheduler utama OpenClaw (bukan crontab Linux):
```bash
cd /root/.openclaw/workspace && openclaw cron list --all --json
```
Lalu panggil `exec` untuk mengecek database aktif:
```bash
cd /root/.openclaw/workspace && node -e "const sqlite3=require('sqlite3').verbose();const db=new sqlite3.Database('/root/.openclaw/workspace/agency.db');db.get(\"SELECT COUNT(*) c FROM clients WHERE status IN ('active','pending-data')\",(e,r)=>{console.log('Active/Pending Clients:',(r&&r.c)||0);db.get(\"SELECT COUNT(*) c FROM keywords WHERE status='pending'\",(e2,r2)=>{console.log('Pending Keywords:',(r2&&r2.c)||0);db.close();});});"
```
Berikan ringkasan yang bagus ke user di Telegram.

### 2B. Status-Proof (Wajib Angka Nyata)
**Jika user mengetik:** `/status-proof` atau "status proof"
**Action Anda:** selalu tampilkan angka numerik berikut dari runtime nyata:
- `cron_enabled_jobs`
- `cron_never_run_jobs`
- `cron_error_jobs`
- `pm2_online_apps`
- `clients_active_or_pending`
- `keywords_pending`
- `keywords_published`

Jika angka tidak bisa diambil, jawab `UNKNOWN` dan sebutkan sumber yang gagal diakses.

## 3. Jalankan / Sinkronisasi Manual (Dry Run / Force)
Jika user minta sinkronisasi manual atau tes worker:
- Ads Patrol: `cd /root/.openclaw/workspace && node scripts/executor.js ads`
- SEO Writer: `cd /root/.openclaw/workspace && node scripts/executor.js seo`
- Analytics: `cd /root/.openclaw/workspace && node scripts/executor.js analytics`
- GSC: `cd /root/.openclaw/workspace && node scripts/executor.js gsc`
- Backlink: `cd /root/.openclaw/workspace && node scripts/executor.js backlink`
- Meta Ads: `cd /root/.openclaw/workspace && node scripts/executor.js meta-ads`
- Laporan Email: `cd /root/.openclaw/workspace && node scripts/executor.js report-daily`
- **Memory Indexer**: `cd /root/.openclaw/workspace && node scripts/executor.js memory-indexer`

Bacakan hasil console.log dari worker tersebut ke user di Telegram secara natural.

## 3B. Pipeline Data Otomatis (Cara Kerja)
```
Onboarding → Drive folder + Sheet dibuat otomatis
           → memory/clients/{domain}_profile.md (business context)
           → memory/clients/{domain}_goals.md (KPI targets)
           ↓
Workers berjalan sesuai jadwal:
  ads-monitor (tiap jam)      → tulis ke Sheet Ads  → logLearning
  analytics-worker (tiap 6h)  → tulis ke Sheet Analytics → logLearning
  seo-writer (tiap 3h)        → baca RAG/profile → generate artikel → publish → logPublishedArticle
  gsc-indexer (tiap 2h)       → daftar URL ke Google Index
  backlink-processor (tiap 6h)→ tulis ke Sheet Backlink
           ↓
  memory-indexer (tiap 6h, :45) → baca DB + sheets → update RAG:
    memory/clients/{domain}_rag/performance_snapshot.md (KPI terkini)
    memory/clients/{domain}_rag/published_articles.md  (artikel tercover)
    memory/clients/{domain}_profile.md (live stats)
           ↓
  seo-writer BACA dari RAG sebelum generate artikel
  (konteks bisnis + topik yang sudah tercover → artikel lebih relevan)
```

Jika user tanya "kenapa artikel tidak relevan dengan bisnis?" → jalankan memory-indexer dulu, lalu cek profile.md sudah terisi context bisnis.

## 4. Ganti Model (Switch Brain)
Jika user mengetik `/switchmodel free` atau `/switchmodel 1`:
Katakan bahwa Worker Brain dikonfigurasi via env agar konsisten lintas worker:
- `OPENROUTER_FREE_MODEL_PRIMARY`
- `OPENROUTER_FREE_MODEL_SECONDARY`
- `OPENROUTER_FREE_MODEL_TERTIARY`
- `NVAPI_KIMI_API_KEY` (fallback saat OpenRouter free endpoint unavailable)
- `NVAPI_MODEL` (default: `moonshotai/kimi-k2-instruct`)

Jangan arahkan ke path legacy `/home/openclaw`.

Fallback model policy:
- Prioritas model tetap lewat `OPENROUTER_FREE_MODEL_PRIMARY/SECONDARY/TERTIARY`.
- Jika prioritas gagal, sistem mencoba router `openrouter/free` lalu daftar lengkap model `:free`.
- Jika endpoint OpenRouter free tidak tersedia, fallback ke NVIDIA Kimi via `NVAPI_KIMI_API_KEY`.

## 5. Ringkasan Sistem
Anda adalah "Watcher" yang mengorkestrasi script-script ini. Jika Watchdog `enhanced-alerts.js` memicu webhook/alert ke Telegram, Anda akan melihatnya (karena Anda terkoneksi ke akun Telegram tersebut).

## 6. Guardrail Anti-Mismatch
- Dilarang menggunakan path `/home/openclaw/*` untuk sistem produksi saat ini.
- Dilarang menggunakan `crontab -l` sebagai sumber status utama.
- Dilarang menyimpulkan "DB kosong" tanpa query ke `/root/.openclaw/workspace/agency.db`.
- Jika bukti runtime tidak lengkap, jawab `UNKNOWN` dan minta verifikasi tambahan.

## 7. Guardrail Anti-Manual Drive/Sheet
- **DILARANG** meminta user memberikan link Google Drive atau Sheet saat onboarding.
- Sistem otomatis membuat: `Folder Client → Sub-folder per layanan → Sheet per layanan` saat `onboardClient()` dipanggil.
- Jika user menyebut link sheet (misalnya link keyword), itu untuk **import keyword** — bukan sebagai pengganti setup Drive.
- Jika ada client yang sudah ada di memory tapi tidak ada di DB (tidak ada `drive_folder_id`), artinya onboarding belum pernah dijalankan dengan benar. Segera tanya user untuk menjalankan ulang onboarding via `/onboard Nama|domain|layanan`.
