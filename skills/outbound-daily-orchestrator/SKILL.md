
## Trigger Otomatis (Agent WAJIB panggil tanpa diminta)

Panggil skill ini secara proaktif kalau:
- `scraped_prospects.scraped_at < datetime('now', '-24 hours')` AND `scraped_prospects.client_id = ?` → daily scraping needed (cron 06:00 WIB)
- `prospect_database.contacted = 0 AND prospect_database.last_activity < datetime('now', '-7 days')` → prospects stale, need follow-up
- `outbound_daily_reports.report_date < date('now')` → daily report not sent (cron 17:00 WIB)
- `prospect_database.score_hot > 0 AND prospect_database.contacted = 0` → hot prospects waiting for outreach
- `worker_status.name LIKE '%outbound%' AND worker_status.status = 'failed'` → outbound worker down
- User bertanya status outbound, email campaign, atau daily report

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
# OUTBOUND DAILY ORCHESTRATOR SKILL
## Skill Specification for Agent Coding

**Version:** 1.0.0  
**Date:** 2026-04-19  
**Author:** Beriklan AI (Agency OS)  
**Purpose:** Coordinate daily outbound data scraping + email marketing workflow

---

## 1. OVERVIEW

Skill ini mengorkestrasi workflow outbound marketing HARIAN:

```
RESEARCH → SCRAPE → ENRICH → SCORE → CAMPAIGN → SEND → TRACK → REPORT
    ↓         ↓        ↓        ↓         ↓         ↓       ↓       ↓
  Google    Website  Website  Hot/     Email     SMTP   Opens   Daily
  Maps      Links    Content  Warm/    Template  +PDF   Replies Report
                  + Social   Cold
```

### Scope: SCRAPING + EMAIL (NO WhatsApp/IG/TikTok DM)

---

## 2. SKILL STRUCTURE

```
~/.openclaw/workspace/skills/outbound-daily-orchestrator/
├── SKILL.md                          ← This file
├── scripts/
│   ├── orchestrator.js               ← Main daily runner
│   ├── google-maps-scraper.js        ← Maps extraction
│   ├── website-enrich.js             ← Website contact extraction
│   ├── social-handle-extract.js     ← Social handle extraction
│   ├── prospect-score.js            ← Scoring hot/warm/cold
│   ├── email-campaign-builder.js    ← Build campaign from template
│   ├── email-sender-with-pdf.js     ← Send email + attach PDF
│   ├── daily-report.js              ← Generate daily report
│   └── rate-limiter.js             ← Rate limiting middleware
├── templates/
│   ├── email-promotion.html         ← Email HTML template
│   └── offer-letter.html            ← PDF offer letter template
├── docs/
│   ├── IMPLEMENTATION-GUIDE.md      ← Developer guide
│   ├── API-SPEC.md                   ← API endpoints spec
│   └── DATABASE-SPEC.md              ← DB schema
└── README.md
```

---

## 3. DAILY WORKFLOW TIMELINE

```
06:00 WIB  → orchestrator.js START
               ├── Parse today's campaign config
               └── Check if any client needs outbound

07:00 WIB  → google-maps-scraper.js
               ├── Search: client target industry + location
               ├── Extract: name, address, phone, website
               ├── Save to: scraped_prospects
               └── Rate limit: 1 batch per domain

08:00 WIB  → website-enrich.js
               ├── Visit each website from Maps results
               ├── Extract: email, phone, contact form URL
               ├── Extract: social media links
               ├── Save to: scraped_prospects (source='web_scraping')
               └── Rate limit: 1 req/10sec per domain

09:00 WIB  → social-handle-extract.js
               ├── Search for business social handles
               ├── Extract: Instagram, TikTok, LinkedIn
               └── Save to: prospect_database.social_handle

10:00 WIB  → prospect-score.js
               ├── Score each new prospect (0-100)
               ├── Categorize: HOT (>70), WARM (40-70), COLD (<40)
               ├── DNC check
               └── Save to: prospect_database.score_*

11:00 WIB  → email-campaign-builder.js
               ├── Select HOT prospects for campaign
               ├── Load email template from DB
               ├── Personalize: {company}, {offer}, {cta_link}
               └── Prepare batch for sending

12:00 WIB  → AI REVIEW (via Brain)
               ├── Present campaign preview
               ├── Boss approves or rejects
               └── If rejected, adjust and re-preview

14:00 WIB  → email-sender-with-pdf.js (IF APPROVED)
               ├── Send emails with PDF attachment
               ├── Rate limit: 10 emails/hour per campaign
               ├── Track: sent, opened, replied
               └── Save to: sent_emails

16:00 WIB  → Track responses
               └── Check for replies (via IMAP/POP3)

17:00 WIB  → daily-report.js
               ├── Generate daily outbound report
               ├── Send to Boss via Telegram
               └── Save to: outbound_analytics
```

---

## 4. SCRIPTS SPECIFICATION

### 4.1 orchestrator.js (MAIN)

**Purpose:** Coordinate all outbound daily tasks

**Input:**
```javascript
{
  client_id: "client_1774674254550",  // ForYourTrip
  campaign_date: "2026-04-20",
  industry: "Tour & Travel",
  location: "Bandung",
  search_query: "Tour Travel Bandung",
  offer_text: "Diskon 20% untuk Paket Tour Bandung",
  pdf_offer_path: "/path/to/offer-letter.pdf"
}
```

**Output:**
```javascript
{
  success: true,
  steps_completed: {
    maps_scraped: 50,
    websites_enriched: 45,
    prospects_scored: 40,
    email_campaign_built: true,
    email_sent: 10,
    report_sent: true
  },
  errors: []
}
```

**Cron:** `outbound-daily-orchestrator` — Daily 06:00 WIB

---

### 4.2 google-maps-scraper.js

**Purpose:** Scrape business listings from Google Maps

**Input:**
```javascript
{
  search_query: "Event Organizer Bandung",
  limit: 50,
  client_id: "client_xxx"
}
```

**Output:**
```javascript
{
  businesses: [
    {
      name: "PT Contoh Indonesia",
      address: "Jl. Asia Afrika No.123, Bandung",
      phone: "+6281234567890",
      website: "https://contoh.co.id",
      google_place_id: "ChIJ..."
    }
  ],
  scraped_count: 50,
  saved_to: "scraped_prospects"
}
```

**Rate Limit:** 1 batch per client per day (avoid block)

---

### 4.3 website-enrich.js

**Purpose:** Enrich scraped websites with contact info

**Input:**
```javascript
{
  websites: [
    "https://contoh.co.id",
    "https://example.com"
  ],
  client_id: "client_xxx"
}
```

**Output:**
```javascript
{
  enriched: [
    {
      website: "https://contoh.co.id",
      emails: ["info@contoh.co.id", "contact@contoh.co.id"],
      phones: ["+6281234567890"],
      whatsapp: "+6281234567890",
      contact_forms: ["https://contoh.co.id/contact"],
      social_links: {
        instagram: "https://instagram.com/contoh",
        facebook: "https://facebook.com/contoh"
      }
    }
  ]
}
```

**Rate Limit:** 1 req/10sec per domain (avoid 429/block)

---

### 4.4 social-handle-extract.js

**Purpose:** Extract social media handles from business name

**Input:**
```javascript
{
  business_name: "PT Contoh Indonesia",
  website: "https://contoh.co.id",
  client_id: "client_xxx"
}
```

**Output:**
```javascript
{
  handles: {
    instagram: "@contohindonesia",
    tiktok: "@contoh_id",
    linkedin: "PT-Contoh-Indonesia"
  }
}
```

**Method:** 
- Google search for business name + "Instagram"
- Website social links extraction
- LinkedIn company search

**Rate Limit:** 1 req/15sec (avoid block)

---

### 4.5 prospect-score.js

**Purpose:** Score prospects hot/warm/cold

**Scoring Formula:**
```
Base Score:
+ Email present:        +30 points
+ Phone present:         +20 points
+ WhatsApp present:      +10 points
+ Website present:      +10 points
+ Industry matched:     +15 points
+ Location matched:    +10 points
+ Social handles:       +5 points
= MAX 100 points

Categorization:
HOT   (>70): Ready for immediate outreach
WARM  (40-70): Needs more enrichment
COLD  (<40): Low priority
```

**Input:**
```javascript
{
  prospects: [...],
  client_id: "client_xxx",
  target_industry: "Tour & Travel",
  target_location: "Bandung"
}
```

**Output:**
```javascript
{
  scored: [
    {
      prospect_id: "prospect_xxx",
      business_name: "PT Contoh",
      score: 85,
      category: "HOT",
      score_breakdown: {
        email: 30,
        phone: 20,
        whatsapp: 10,
        website: 10,
        industry: 15,
        location: 0,
        social: 0
      }
    }
  ]
}
```

---

### 4.6 email-campaign-builder.js

**Purpose:** Build personalized email campaign

**Input:**
```javascript
{
  client_id: "client_xxx",
  template_id: "template_promo_001",
  prospects: [...],  // HOT prospects only
  offer_text: "Diskon 20% untuk Paket Tour Bandung",
  cta_link: "https://bit.ly/promo-tour"
}
```

**Template Variables:**
```
{company}        → Business name
{contact_name}  → Contact person (if known)
{offer}         → Offer text
{cta_link}      → CTA button link
{industry}      → Business industry
{location}      → Business location
{sender_name}   → Client's business name
{sender_phone}  → Client's phone
```

**Output:**
```javascript
{
  campaign: {
    subject: "Promo Khusus untuk {company} - Diskon 20%",
    html_body: "<html>...</html>",
    attachments: ["/path/to/offer-letter.pdf"],
    recipients: 40,
    template_id: "template_promo_001"
  }
}
```

---

### 4.7 email-sender-with-pdf.js

**Purpose:** Send email with PDF attachment (offer letter)

**Input:**
```javascript
{
  campaign: {
    subject: "Promo Khusus untuk {company}",
    html_body: "<html>...</html>",
    attachments: ["/path/to/offer-letter.pdf"],
    recipients: [
      { email: "info@contoh.co.id", company: "PT Contoh" }
    ]
  },
  client_id: "client_xxx",
  campaign_id: "outbound_xxx"
}
```

**SMTP Config (from client_credentials):**
```javascript
{
  smtp_host: "smtp.gmail.com",
  smtp_port: 587,
  smtp_user: "agency@gmail.com",
  smtp_pass: "xxxx xxxx xxxx xxxx",  // App password
  from_name: "For You Tour",
  from_email: "agency@gmail.com"
}
```

**Rate Limit:** 10 emails/hour per campaign (avoid spam)

**Tracking:**
```javascript
{
  sent: 40,
  failed: 2,
  tracked: {
    opened: 12,
    replied: 3,
    bounced: 2
  }
}
```

---

### 4.8 daily-report.js

**Purpose:** Generate and send daily outbound report

**Output:**
```javascript
{
  date: "2026-04-19",
  client_id: "client_xxx",
  report: {
    scraping: {
      maps_scraped: 50,
      websites_enriched: 45,
      social_found: 12
    },
    prospects: {
      total: 45,
      hot: 15,
      warm: 20,
      cold: 10,
      dnc_blocked: 3
    },
    email: {
      sent: 10,
      opened: 4,
      replied: 1,
      bounced: 1
    },
    form_submissions: {
      submitted: 5,
      failed: 1
    }
  },
  sent_to_telegram: true
}
```

---

## 5. DATABASE SCHEMA

### 5.1 New Tables Required

```sql
-- Email templates
CREATE TABLE email_templates (
    id TEXT PRIMARY KEY,
    client_id TEXT,
    name TEXT NOT NULL,
    subject_template TEXT NOT NULL,
    body_template TEXT NOT NULL,
    offer_text TEXT,
    cta_link TEXT,
    pdf_template_path TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(client_id)
);

-- Prospect scoring
ALTER TABLE prospect_database ADD COLUMN score_hot BOOLEAN DEFAULT FALSE;
ALTER TABLE prospect_database ADD COLUMN score_warm BOOLEAN DEFAULT FALSE;
ALTER TABLE prospect_database ADD COLUMN score_cold BOOLEAN DEFAULT FALSE;
ALTER TABLE prospect_database ADD COLUMN last_scored_at DATETIME;
ALTER TABLE prospect_database ADD COLUMN instagram_handle TEXT;
ALTER TABLE prospect_database ADD COLUMN tiktok_handle TEXT;
ALTER TABLE prospect_database ADD COLUMN linkedin_url TEXT;

-- Prospect enrichment log
CREATE TABLE prospect_enrichment_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    prospect_id TEXT,
    source VARCHAR(50),
    data_added TEXT,  -- JSON
    enriched_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Outbound daily analytics
CREATE TABLE outbound_daily_analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date DATE,
    client_id TEXT,
    maps_scraped INTEGER DEFAULT 0,
    websites_enriched INTEGER DEFAULT 0,
    prospects_scored INTEGER DEFAULT 0,
    emails_sent INTEGER DEFAULT 0,
    emails_opened INTEGER DEFAULT 0,
    emails_replied INTEGER DEFAULT 0,
    forms_submitted INTEGER DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (client_id) REFERENCES clients(client_id)
);

-- Email attachments/PDF tracking
CREATE TABLE email_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email_log_id TEXT,
    file_name TEXT,
    file_path TEXT,
    file_size INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### 5.2 Existing Tables Used

| Table | Purpose |
|-------|---------|
| `prospect_database` | Store enriched prospects |
| `scraped_prospects` | Raw scraped data |
| `sent_emails` | Track email sends |
| `contact_form_submissions` | Track form submissions |
| `outbound_do_not_contact` | DNC list |
| `client_credentials` | SMTP credentials |

---

## 6. API ENDPOINTS

### 6.1 Outbound Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/admin/outbound/orchestrator/run` | POST | Run daily orchestrator |
| `/api/admin/outbound/maps/scrape` | POST | Start Maps scraping |
| `/api/admin/outbound/website/enrich` | POST | Enrich websites |
| `/api/admin/outbound/prospects/score` | POST | Score prospects |
| `/api/admin/outbound/campaign/build` | POST | Build email campaign |
| `/api/admin/outbound/campaign/send` | POST | Send campaign |
| `/api/admin/outbound/templates` | GET/POST | CRUD templates |
| `/api/admin/outbound/templates/:id` | GET/PUT/DELETE | Template detail |
| `/api/admin/outbound/analytics` | GET | Daily analytics |
| `/api/admin/outbound/report` | GET | Daily report |
| `/api/admin/outbound/prospects` | GET | List prospects |

### 6.2 Example API Calls

```bash
# Run daily orchestrator
curl -X POST http://localhost:3000/api/admin/outbound/orchestrator/run \
  -H "Content-Type: application/json" \
  -d '{
    "client_id": "client_1774674254550",
    "campaign_date": "2026-04-20",
    "offer_text": "Diskon 20%"
  }'

# Get templates
curl http://localhost:3000/api/admin/outbound/templates \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# Get analytics
curl http://localhost:3000/api/admin/outbound/analytics?date=2026-04-19 \
  -H "Authorization: Bearer $ADMIN_TOKEN"
```

---

## 7. INTEGRATION WITH EXISTING CLIENTS

### 7.1 Adding Outbound to Existing Client

**Client:** ForYourTrip (client_id: client_1774674254550)

**Steps:**

1. **Enable outbound in client record:**
```sql
UPDATE clients SET outbound_enabled = TRUE WHERE client_id = 'client_1774674254550';
```

2. **Add SMTP credentials:**
```sql
INSERT INTO client_credentials (client_id, platform, credential_json, is_active)
VALUES (
  'client_1774674254550',
  'smtp',
  '{"smtp_host":"smtp.gmail.com","smtp_port":587,"smtp_user":"foryourtrip@gmail.com","smtp_pass":"xxx","from_name":"ForYourTrip","from_email":"foryourtrip@gmail.com"}',
  TRUE
);
```

3. **Create email template:**
```sql
INSERT INTO email_templates (id, client_id, name, subject_template, body_template, offer_text, cta_link)
VALUES (
  'template_foryourtrip_promo_001',
  'client_1774674254550',
  'Promo Paket Tour Bandung',
  'Promo Spesial untuk {company} - Diskon 20%',
  '<h2>Halo {contact_name},</h2><p>Apakah Anda pemilik {company} di {location}?</p><p>Kami punya <strong>{offer}</strong>...</p>',
  'Diskon 20% untuk Paket Tour Bandung',
  'https://foryourtrip.id/promo'
);
```

4. **Register cron:**
```bash
openclaw cron register outbound-daily-orchestrator \
  --client_id=client_1774674254550 \
  --schedule="0 6 * * *" \
  --label="Outbound Daily - ForYourTrip"
```

---

### 7.2 New Client Onboarding

**For NEW client wanting outbound:**

1. Run client onboarding skill
2. Enable outbound feature
3. Configure SMTP
4. Create default template
5. Set target industry/location
6. Register daily cron
7. First scrape → enrich → score → campaign

---

## 8. EMAIL WITH PDF ATTACHMENT

### 8.1 How It Works

```
┌──────────────┐     ┌─────────────────┐     ┌──────────────┐
│   Campaign   │ ──▶ │ Email Builder   │ ──▶ │   SMTP       │
│   Config     │     │ (HTML + PDF)    │     │   Sender     │
└──────────────┘     └─────────────────┘     └──────────────┘
                           │
                           ▼
                    ┌──────────────┐
                    │ offer-letter │
                    │ .pdf         │
                    └──────────────┘
```

### 8.2 PDF Generation

**Option A: Pre-made PDF**
```javascript
// PDF already exists, just attach
const pdf_path = `/root/.openclaw/workspace/client_data/${client_id}/offers/offer-letter.pdf`;
```

**Option B: Generate on-the-fly**
```javascript
// Use template to generate PDF
const pdfKit = require('pdfkit');
// Generate offer letter PDF with dynamic data
```

### 8.3 SMTP with Attachment

```javascript
// Using nodemailer
const nodemailer = require('nodemailer');

const transporter = nodemailer.createTransport({
  host: smtp_host,
  port: smtp_port,
  secure: false,
  auth: {
    user: smtp_user,
    pass: smtp_pass
  }
});

await transporter.sendMail({
  from: `"${from_name}" <${from_email}>`,
  to: recipient_email,
  subject: subject,
  html: html_body,
  attachments: [
    {
      filename: 'Penawaran-Harga.pdf',
      path: pdf_path
    }
  ]
});
```

---

## 9. RATE LIMITING & BLOCK PREVENTION

### 9.1 Rate Limit Rules

| Source | Limit | Backoff |
|--------|-------|---------|
| Google Maps | 1 batch/day | N/A (1x per day) |
| Website | 1 req/10sec | 30sec on 429 |
| Social Search | 1 req/15sec | 60sec on 429 |
| Email Send | 10/hr | 6min between batches |
| Form Submit | 1 req/30sec | 60sec on fail |

### 9.2 Block Detection

```javascript
// Detect blocks
if (status === 429) {
  // Too many requests — wait and retry
  await sleep(30000);
} else if (status === 403) {
  // Forbidden — STOP this source
  log(`BLOCKED: ${source} - manual intervention needed`);
  alertBoss(`${source} blocked`);
}
```

### 9.3 Exponential Backoff

```javascript
async function withRetry(fn, maxRetries = 3) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      return await fn();
    } catch (e) {
      if (e.status === 429 && i < maxRetries - 1) {
        const wait = Math.pow(2, i) * 10000; // 10s, 20s, 40s
        await sleep(wait);
      } else {
        throw e;
      }
    }
  }
}
```

---

## 10. EXISTING CLIENT INTEGRATION PATH

### ForYourTrip (Priority Client)

```
CURRENT STATE:
- Domain: foryourtrip.id
- Industry: Tour & Travel
- Location: Bandung, Indonesia
- Services: SEO, Analytics, GSC
- OUTBOUND: NOT ENABLED YET

OUTBOUND ENABLEMENT:
1. Create Maps search query: "Tour Travel Bandung"
2. Configure SMTP credentials
3. Create email template: "Paket Tour Bandung Promo"
4. Set offer: "Diskon 20% untuk Paket Tour Bandung"
5. Generate PDF offer letter
6. Register cron: Daily 06:00 WIB
7. First run: Scrape 50 businesses → enrich → score → send 10 emails
```

### Best Property Listing

```
CURRENT STATE:
- Domain: bestpropertylisting.com
- Industry: Real Estate
- Services: Google Ads, Analytics
- OUTBOUND: NOT ENABLED YET

OUTBOUND ENABLEMENT:
1. Create Maps search query: "Real Estate Agent Bandung"
2. Configure SMTP credentials
3. Create email template: "Properti Bandung Promo"
4. Set offer: "Gratis listing untuk properti baru"
5. Generate PDF offer letter
6. Register cron: Daily 06:00 WIB
7. First run: Scrape 50 agents → enrich → score → send 10 emails
```

### For You Tour

```
CURRENT STATE:
- Domain: foryoutour.co.id
- Industry: Tour & Travel
- Services: Google Ads, SEO, Analytics, GSC, Backlink
- OUTBOUND: ALREADY ACTIVE (pilot client)
- Current: Email sender working, form submitter working

ENHANCEMENT NEEDED:
1. Add PDF attachment to email campaigns
2. Enhance scoring with industry match
3. Add better email template management
4. Integrate daily report to Telegram
```

---

## 11. DAILY SKILL TASKS

| Task | Cron | Skill Name | Purpose |
|------|------|------------|---------|
| Research | 07:00 | `outbound-daily-research` | Google Maps + website scrape |
| Enrich | 08:00 | `outbound-daily-enrich` | Extract contacts + social |
| Score | 09:00 | `outbound-daily-score` | Score prospects hot/warm/cold |
| Build Campaign | 11:00 | `outbound-daily-campaign` | Build email + PDF |
| Send | 14:00 | `outbound-daily-send` | Send emails (if approved) |
| Track | 16:00 | `outbound-daily-track` | Track replies |
| Report | 17:00 | `outbound-daily-report` | Report to Telegram |

---

## 12. SUCCESS METRICS

| Metric | Target | How Measured |
|--------|--------|--------------|
| Prospects scraped/day | 50-100 | Maps + web enrichment |
| Enrichment success rate | >80% | Has email or phone |
| Scoring coverage | 100% | All new prospects scored |
| Email open rate | >20% | Open tracking pixel |
| Email reply rate | >3% | Reply detection |
| PDF attachment | 100% | All promotional emails |
| Daily report sent | 100% | Telegram message sent |

---

## 13. FILES TO CREATE

```
scripts/outbound/
├── orchestrator.js              (NEW - main coordinator)
├── google-maps-scraper.js      (EXISTING - enhance)
├── website-enrich.js          (EXISTING - enhance)
├── social-handle-extract.js   (NEW)
├── prospect-score.js          (NEW)
├── email-campaign-builder.js   (NEW)
├── email-sender-with-pdf.js   (NEW - enhance existing)
├── daily-report.js           (NEW)
└── rate-limiter.js            (NEW)

skills/outbound-daily-orchestrator/
├── SKILL.md                   (THIS FILE)
├── scripts/
│   ├── orchestrator.js
│   ├── google-maps-scraper.js
│   ├── website-enrich.js
│   ├── social-handle-extract.js
│   ├── prospect-score.js
│   ├── email-campaign-builder.js
│   ├── email-sender-with-pdf.js
│   ├── daily-report.js
│   └── rate-limiter.js
├── templates/
│   ├── email-promotion.html
│   └── offer-letter.html
└── docs/
    ├── IMPLEMENTATION-GUIDE.md
    ├── API-SPEC.md
    └── DATABASE-SPEC.md
```

---

## 14. NEXT STEPS FOR AGENT CODING

1. **Create database tables** (email_templates, outbound_daily_analytics, etc.)

2. **Create rate-limiter.js** (middleware for all scrapers)

3. **Enhance google-maps-scraper.js** (save to prospect_database)

4. **Enhance website-enrich.js** (extract social handles)

5. **Create social-handle-extract.js**

6. **Create prospect-score.js**

7. **Create email-campaign-builder.js**

8. **Create email-sender-with-pdf.js** (attach PDF)

9. **Create daily-report.js**

10. **Create orchestrator.js** (tie all together)

11. **Create API endpoints**

12. **Create SKILL.md**

13. **Test with ForYourTrip**

14. **Register cron jobs**

---

**End of Specification**
