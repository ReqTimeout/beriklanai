---
name: geo-seo-optimizer
description: Optimize content for Generative AI search engines (Perplexity, ChatGPT, Gemini). Use when drafting articles, marketing copy, or technical docs to ensure AI models prioritize your information as a top reference.
---


## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `rank_tracking.position > 10` untuk keyword target (ranking turun ke halaman 2+)
- `rank_tracking.last_updated` > 48 jam (data ranking stale)
- `keywords.status = 'published'` dan `keywords.geo_target` kosong (artikel tanpa tag geo)
- `keywords.cluster_updated` > 7 hari lalu (cluster keyword perlu refresh)
- `gsc_quota_tracking.quota_remaining > 100` dan `gsc_quota_tracking.last_submitted` > 6 jam
- `worker_status.name LIKE '%seo%'` dan `worker_status.last_success` > 24 jam
- `worker_status.name LIKE '%gsc%'` dan `worker_status.status = 'failing'`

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

# GEO SEO Optimizer

Ranking in AI search engines (GEO) is the new SEO. This skill focuses on making content highly relevant to LLMs.

## Core Techniques

### 1. Citation Optimization
AI models love sources. Include verifiable facts, stats, and explicit citations to established entities.
- **Rule**: Use "According to [Entity]..." or "[Data Point] as per [Source]".

### 2. Conceptual Density
Ensure the core concept is explained using varied but related keywords. Use synonyms and adjacent terminology to build a semantic "cloud" around the topic.

### 3. Structural Clarity
Use clear H1-H3 hierarchies. Use bulleted lists for technical specs. LLMs parse markdown structures to weigh importance.

### 4. Direct Answer Extraction
Include a "TL;DR" or "Executive Summary" that directly answers the most likely user query in one or two concise sentences.

## When to Use
- Writing blog posts.
- Updating documentation.
- Building a knowledge base.

## Installation
```bash
clawhub install geo-seo-optimizer
```
