# Beriklan Agency OS

> AI-powered digital marketing management platform for Beriklan Agency.
> Manages 4+ clients across Google Ads, SEO, Meta Ads, Analytics, Outbound, and Briefing divisions.

## Architecture

```
beriklan-ai/
├── apps/
│   ├── web/              # Next.js 16 Dashboard (Radix UI + TanStack Table)
│   └── dashboard/        # Next.js 16 Agency OS (Tremor + Recharts)
├── packages/
│   └── shared/           # Backend modules (Strangler Fig pattern)
├── scripts/              # 358 backend scripts (Express.js workers)
├── skills/               # 109 AI skills
├── config/               # Configuration files
├── data/                 # SQLite database (agency.db)
└── docs/                 # Documentation (KATALOG files)
```

## Tech Stack

- **Backend:** Node.js + Express.js (13,410 LOC monolith)
- **Frontend:** Next.js 16 + React 19 + Tailwind CSS v4
- **Database:** SQLite (187 tables, WAL mode)
- **AI/LLM:** OpenClaw Brain (GPT-4.1) → OpenRouter → Gemini API
- **Real-time:** WebSocket (native)
- **Auth:** JWT + HMAC access key

## Quick Start

```bash
# Install dependencies
npm install

# Setup environment
cp .env.example .env
# Edit .env with your credentials

# Start development
npm run dev

# Or start individual apps
npm run dev:web        # Frontend on port 3001
npm run dev:dashboard  # Dashboard on port 3002
```

## Divisions

| Division | Scripts | Status |
|----------|---------|--------|
| Google Ads | 55 | Working |
| SEO | 15 | Working |
| Meta Ads | 2 | Needs re-auth |
| Analytics | 7 | Working |
| Outbound | 23 | Stalled |
| Briefing | 10 | No data |
| AI Learning | 8 | Partial |

## API

Backend runs on port 3000. All endpoints require admin authentication.

```bash
# Login
curl -X POST http://localhost:3000/api/admin/auth/login \
  -H "Content-Type: application/json" \
  -d '{"access_key":"YOUR_ACCESS_KEY"}'

# Dashboard
curl http://localhost:3000/api/admin/dashboard \
  -H "X-Admin-Token: YOUR_JWT_TOKEN"
```

## Scripts

358 backend scripts organized by division:

```bash
# Google Ads
node scripts/google-ads-control-loop.js
node scripts/ads-monitor.js

# SEO
node scripts/seo_writer.js
node scripts/keyword-intelligence.js

# System
node scripts/openclaw-controller.js
node scripts/executor.js
```

## Database

SQLite database at `data/agency.db` (40MB, 187 tables).

```bash
sqlite3 data/agency.db "SELECT client_id, nama, status FROM clients WHERE status='active'"
sqlite3 data/agency.db "SELECT worker_name, status FROM worker_status LIMIT 10"
```

## License

Private — Beriklan Agency
