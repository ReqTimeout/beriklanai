---
name: jina-reader
description: Fetch clean, AI-friendly Markdown content from any URL using Jina.ai Reader. Bypasses paywalls, handles Twitter/X posts, renders JavaScript-heavy pages, returns structured content with titles and metadata. Use this when you need to read or extract content from web pages after search, or when dealing with paywalled sites, Twitter/X, or SPA pages that need JS rendering.
metadata: {"clawdbot":{"emoji":"📄","requires":{"bins":["node"]}}}
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- worker_status.last_heartbeat IS NULL AND worker_name LIKE '%reader%'
- worker_status.consecutive_failures > 2 AND worker_name LIKE '%content%'
- worker_status.status = 'error' AND last_error LIKE '%fetch%'
- Ads/SEO worker needs to verify published content (URL content mismatch suspected)
- Rank tracker finds unexpected content on ranking page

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

# Jina.ai Reader

Fetch clean, AI-friendly Markdown content from any URL. No API key required.

## Features

- ✅ Bypasses paywalls (tested with Every.to, Medium, etc.)
- ✅ Handles Twitter/X posts and threads
- ✅ Renders JavaScript-heavy pages (optional wait)
- ✅ Returns clean Markdown format
- ✅ **Free, no API key needed**

## Basic Usage

```bash
node {baseDir}/scripts/jina-reader.mjs "https://example.com/article"
```

## Options

| Option | Description |
|--------|-------------|
| `--wait-ms N` | Wait N milliseconds for JavaScript to render |
| `--with-images` | Include image captions in output |
| `--with-links` | Include all links in output |

## Examples

```bash
# Basic fetch
node {baseDir}/scripts/jina-reader.mjs "https://every.to/article"

# Twitter/X post
node {baseDir}/scripts/jina-reader.mjs "https://twitter.com/user/status/123456"

# Wait for JavaScript rendering
node {baseDir}/scripts/jina-reader.mjs "https://spa-site.com/page" --wait-ms 5000

# With images and links
node {baseDir}/scripts/jina-reader.mjs "https://blog.example.com/post" --with-images --with-links
```

## When to Use

- **Search + Read**: After Tavily/desearch finds URLs, use this to read the actual content
- **Twitter/X**: Most tools can't handle Twitter, this one can
- **Paywalled sites**: Works on many sites that require login
- **SPA/JS-heavy pages**: Use `--wait-ms` to let scripts run

## Notes

- No API key required
- Rate limits may apply for heavy usage
- For pagination, you may need to fetch multiple pages manually
