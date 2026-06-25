# Agency OS - Agent Onboarding Manual

## 1. System Overview
Agency OS adalah sistem automasi mandiri untuk manajemen klien (SEO, Ads, Analytics, Backlinks).

## 2. Core Worker Architecture
Runtime produksi menggunakan **OpenClaw Cron + `scripts/executor.js`**.
- PM2 hanya menjaga proses utama (`agency-os`, `agency-web`), bukan menjalankan worker satu per satu.
- Kontrak PM2 resmi disimpan di `ecosystem.config.js` dan harus memuat kedua proses inti tersebut.
- Source of truth scheduler: `openclaw cron list --all --json`.
- Eksekusi worker dilakukan via task executor (`node scripts/executor.js <task>`), dan status worker dicatat ke `worker_status` di `agency.db`.
- Hindari `nohup`/manual long-running worker untuk operasi normal; gunakan hanya untuk debugging terkontrol.

### Kontrak Runtime Inti
1. `agency-os` menjalankan orchestrator utama (`scripts/agency-commander.js`) dan auto-run `scripts/self-evolving/startup-review.js` sekali saat boot.
2. `agency-web` menjalankan UI/API (`scripts/chat-server.js`).
3. Jalur `/beriklanos` harus tetap hidup setelah perubahan config atau deploy.
4. Jangan menambah worker cron ke PM2; worker tetap dieksekusi melalui `openclaw cron` + `scripts/executor.js`.

## 3. Notifikasi & Pelaporan
- **Template**: Gunakan format HTML (tag `<b>`, `<i>`, `<a>` untuk link Drive).
- **Independensi**: Setiap worker memiliki akses ke `sendAlert` yang secara otomatis melampirkan link Folder Drive klien berdasarkan `client_id`.

## 4. Monitoring & Dashboard
- **Web Dashboard**: File ada di `/public/`. Data JSON di `/public/data/`.
- **Status Health**: `watchdog-monitor.js` memantau `sheet_write_audit` di DB. Jika ada klien tidak update > 6 jam, kirim alert URGENT.

## 5. Memory Management (Wajib Baca Pertama)
- `/root/self-evolving/memory.md` (self-evolving baseline): aturan dasar dan insight runtime.
- `/root/memory-tiering/HOT/current_issues.md` (HOT): issue aktif yang harus dicek sebelum eksekusi.
- `memory/YYYY-MM-DD.md` (Daily): log perubahan real-time dan incident report sesi terbaru.
- `task.md` (root workspace): tracker eksekusi live.
- `agency.db`: Source of truth untuk konfigurasi klien.

## 6. Protokol Perubahan (Jika Edit Kode)
1. Edit file.
2. Jalankan `node --check <file>` (wajib).
3. Jika menyentuh runtime inti, verifikasi PM2 `agency-os` + `agency-web` dan cek `/beriklanos` tetap hidup.
4. Commit via Git (jika sudah tersedia).
5. Notify Agent Utama (saya) bahwa ada perubahan.
