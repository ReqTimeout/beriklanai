---
name: google-ads-pattern-skill
description: Build and apply Google Ads campaign DNA patterns from live evidence, then sync proven winners into playbooks.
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
- `ads_snapshots` staleness > 20 hours per client
- `worker_status`.status = 'error' pada google-ads-pattern-analyzer atau extract-campaign-dna
- `report_patterns`.confidence >= 85 AND status = 'learning' (promosi ke winning)
- `report_patterns`.status = 'losing' teridentifikasi ulang lintas 3+ hari
- `ads_snapshots`.cost_micros meningkat > 30% vs rata-rata 7 hari tanpa konversi proporsional
- CTR < 2% pada campaign dengan impressions > 1000 dalam 48 jam terakhir
- Quality score rata-rata < 5 pada keyword dengan spend > Rp 500.000/hr
- Pattern winning baru di `playbook_bank` yang belum di-apply ke client aktif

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

# Google Ads Pattern Skill

Gunakan skill ini untuk:
- ekstrak DNA campaign dari `ads_snapshots`
- deteksi pattern winning/losing lintas client
- promosi pattern winning ke `playbook_bank` jika evidence sudah kuat
- apply pattern ke client aktif sebagai rekomendasi di `strategy_action_queue`

## Inputs Minimum
- `client_id` opsional (untuk mode per-client), atau semua client aktif
- data Google Ads terbaru di `ads_snapshots`
- baseline profile di `client_ads_profile` (jika ada), terutama `target_cpa` dan `industri`

## Output Minimum
- upsert `campaign_dna` + `campaign_dna_snapshot`
- upsert `google_ads_patterns` (status: learning/winning/losing)
- sinkron pattern winning ke `playbook_bank` saat evidence memenuhi ambang
- rekomendasi action ke `strategy_action_queue` dengan report type `ads-pattern-application`

## Commands
- Extract DNA:
  - `node scripts/executor.js extract-campaign-dna`
- Analyze + promote + apply:
  - `node scripts/executor.js google-ads-pattern-analyzer`
- Apply only (tanpa analisa ulang):
  - `node scripts/executor.js google-ads-pattern-application`

## Guardrails
- Ambang promosi playbook minimal evidence `>= 3`.
- Jangan langsung ubah budget live dari skill ini; hasil wajib masuk sebagai recommendation queue.
- Cegah rekomendasi duplikat dalam window 24 jam per client.
- Semua rekomendasi harus punya expected outcome yang jelas untuk evaluasi siklus berikutnya.
