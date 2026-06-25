---
name: scrape-web
description: "使用 Python + Scrapling 获取网页内容，支持简单选择器"
version: "1.1.0"
tags:
  - python
  - scrape
  - web
requires:
  tools: ["exec"]
  env: ["python"]
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `scraped_prospects.status = 'pending'` AND `scraped_prospects.next_scrape_at IS NULL OR datetime(scraped_prospects.next_scrape_at) <= datetime('now')`
- `worker_status.name = 'scrape-web'` AND `worker_status.status = 'idle'` AND `worker_status.last_run_at` > 24 hours ago
- `scraped_prospects.last_error IS NOT NULL` AND `scraped_prospects.retry_count < 3` (retry scrape after error)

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

# Scrape Web Skill

使用 Scrapling 获取网页内容，返回纯文本或选择器结果。

## 安装依赖

```bash
pip install "scrapling[all]"
scrapling install
pip install httpx
```

## 用法

### 1) 直接抓取纯文本

```bash
python scripts/scrape_web.py --url "https://example.com"
```

### 2) 使用 CSS 选择器

```bash
python scripts/scrape_web.py --url "https://example.com" --selector "title::text"
```

### 3) 保存到文件

```bash
python scripts/scrape_web.py --url "https://example.com" --out "output.txt"
```
