---
name: google-search
description: Search the web using Google Custom Search Engine (PSE). Use this when you need live information, documentation, or to research topics and the built-in web_search is unavailable.
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- worker_status.status = 'error' AND worker_status consecutive_failures > 0
- worker_status.last_error LIKE '%timeout%' OR worker_status.last_error LIKE '%network%'
- worker_status.updated_at < datetime('now', '-2 hours') AND worker_status.status = 'running' (worker stuck)
- ads_snapshots staleness > 24 hours (data采集terlambat)
- rank_tracking data missing > 48 hours
- competitor_snapshots staleness > 7 days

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

# Google Search Skill

This skill allows OpenClaw agents to perform web searches via Google's Custom Search API (PSE).

## Setup

1.  **Google Cloud Console:** Create a project and enable the "Custom Search API".
2.  **API Key:** Generate an API Key.
3.  **Search Engine ID (CX):** Create a Programmable Search Engine at [cse.google.com](https://cse.google.com/cse/all), and get your CX ID.
4.  **Environment:** Store your credentials in a `.env` file in your workspace:
    ```
    GOOGLE_API_KEY=your_key_here
    GOOGLE_CSE_ID=your_cx_id_here
    ```

## Workflow
... (rest of file)

## Example Usage

```bash
GOOGLE_API_KEY=xxx GOOGLE_CSE_ID=yyy python3 skills/google-search/scripts/search.py "OpenClaw documentation"
```
