# KATALOG FRONTEND — 2 Apps + 1 Legacy

> Dokumentasi lengkap semua frontend apps yang ada.
> **Terakhir diupdate:** 25 Juni 2026
> **Metodologi:** Source code reading + package.json analysis + component inventory

---

## OVERVIEW: 3 FRONTEND APPS

| App | Lokasi | Framework | Port | Pages | Components | LOC | Status |
|-----|--------|-----------|------|-------|------------|-----|--------|
| **agency-os** | `apps/agency-os/` | Next.js 16.2.4 | 3002 | 36 | 24 | 205K | ✅ Running |
| **frontend-v2** | `frontend/` | Next.js 16.2.9 | 3001 | 40+ | 77 | 116K | 🔧 Development |
| **Vite SPA** | `public/beriklanos/` | Vite 6 + React 19 | - | 33 | 28 | 10K | 📦 Legacy |

---

## APP 1: agency-os (CURRENT DASHBOARD)

### Tech Stack
```
Framework:    Next.js 16.2.4
React:        19.2.4
UI Library:   @tremor/react + recharts
Data:         @tanstack/react-query v5
State:        zustand v5
CSS:          Tailwind CSS v4
Auth:         Custom JWT (zustand store + localStorage)
Real-time:    WebSocket (native, auto-reconnect)
Deploy:       Static export → basePath /beriklanos
```

### Pages (36 total)
```
Root:           / → redirect /beriklanos/dashboard

Admin Layout:   /beriklanos/(admin)/layout.tsx
                AuthGuard + Sidebar + Header + ToastProvider

Dashboard:      /beriklanos/dashboard
                KPI widgets, division health bars, AI brain status,
                client table with filters, recent alerts

Clients:        /beriklanos/clients
                Client grid cards, tier badges, status, score

Clients Detail: /beriklanos/clients/detail
                Client detail view

Clients Onboard:/beriklanos/clients/onboard
                Onboarding form

Divisions:      /beriklanos/divisions
                Division grid cards, health scores

Divisions Sub:
  - google-ads     /beriklanos/divisions/google-ads
  - seo            /beriklanos/divisions/seo
  - meta-ads       /beriklanos/divisions/meta-ads
  - analytics      /beriklanos/divisions/analytics
  - outbound       /beriklanos/divisions/outbound
  - briefing       /beriklanos/divisions/briefing
  - ai-learning    /beriklanos/divisions/ai-learning
  - keyword-miner  /beriklanos/divisions/keyword-miner

Queues:         /beriklanos/queues
                Brain/Human/Worker queue tabs

Workers:        /beriklanos/workers
                Worker status grid

Strategy:       /beriklanos/strategy
                Strategy overview

Alerts:         /beriklanos/alerts
                Alert list with severity

Credentials:    /beriklanos/credentials
                Credential status grid

Settings:       /beriklanos/settings
                System settings

Health:         /beriklanos/health
                System health score

Logs:           /beriklanos/logs
                System logs viewer

Terminal:       /beriklanos/terminal
                AI terminal interface

Skills:         /beriklanos/skills
                Skills matrix

LP Audit:       /beriklanos/lp-audit
                Landing page audit

Market:         /beriklanos/market
                Market research

Reporting:      /beriklanos/reporting
                Report generation

Supervision:    /beriklanos/supervision
                System supervision

Login:          /beriklanos/login
                Auth page

Client Portal:  /beriklanos/client/*
  - dashboard, analytics, google-ads, seo, reports, login
```

### Components (24)
```
Admin:      auth-guard, breadcrumb, confirmation-dialog, empty-state,
            error-boundary, header, sidebar, skeleton, toast-provider
Charts:     sparkline
UI:         avatar, badge, button, card, dialog, dropdown-menu,
            input, progress, scroll-area, select, skeleton, table,
            tabs, textarea
```

### Key Features
- ✅ WebSocket real-time updates
- ✅ Auto-refresh (60s interval)
- ✅ Auth guard with JWT
- ✅ Responsive sidebar (collapsible)
- ✅ Badge counts via WebSocket
- ✅ Division health visualization
- ✅ KPI widgets with sparklines
- ✅ Client table with filters
- ✅ Alert severity badges

---

## APP 2: frontend-v2 (NEW DASHBOARD IN DEVELOPMENT)

### Tech Stack
```
Framework:    Next.js 16.2.9
React:        19.2.4
UI Library:   Radix UI + custom Magic UI
Data:         SWR (plan: migrate to TanStack Query)
State:        zustand v5
CSS:          Tailwind CSS v4
Forms:        react-hook-form + zod
Tables:       @tanstack/react-table v8
Animation:    framer-motion
Auth:         Custom (AuthProvider + guards)
Real-time:    WebSocket (WSProvider)
Theme:        next-themes (dark/light)
Command:      cmdk (command palette)
```

### Pages (40+ total)
```
Root:           / → redirect /admin/dashboard

Admin Layout:   /(admin)/layout.tsx
                AdminLayoutContent (auth check + sidebar)

Dashboard:      /admin/dashboard
                21 components, 7 endpoints wired, Sentry.io style

Clients:        /admin/clients
                Client grid with tier/status filters

Client Detail:  /admin/clients/[id]
                Client 360° view

Client Onboard: /admin/clients/onboard
                Onboarding form

Queues:         /admin/queues
                Brain/Human/Worker/Stale/Dead Letter tabs

Workers:        /admin/workers
                Worker status cards

Alerts:         /admin/alerts
                Alert feed

Analytics:      /admin/analytics
                Analytics overview

Brain:          /admin/brain
                AI brain interface (8 files, redesigned 2026-06-24)

Briefing:       /admin/briefing
                Briefing system

Channels:
  - google-ads  /admin/channels/google-ads
  - seo         /admin/channels/seo
  - email       /admin/channels/email
  - whatsapp    /admin/channels/whatsapp

Meta Ads:       /admin/meta-ads
                Meta Ads management

Outbound:       /admin/outbound
                Outbound pipeline

Reports:        /admin/reports
                Report generation

Strategy:       /admin/intel/strategy
                Strategy management

Playbooks:      /admin/intel/playbooks
                Playbook library

Winning:        /admin/intel/winning
                Winning campaigns

Keywords:       /admin/intel/keywords
                Keyword management

Competitors:    /admin/intel/competitors
                Competitor intelligence

AI Learning:    /admin/intel/ai-learning
                AI learning jobs

LLM Brain:      /admin/intel/llm-brain
                LLM brain management

Market Research:/admin/intel/market-research
                Market research

Intel Hub:      /admin/intel
                Intelligence hub

Action Center:  /admin/action-center
                Action center

Activity:       /admin/activity
                Activity feed

Dead Letter:    /admin/dead-letter
                Dead letter queue

Drive:          /admin/drive
                Google Drive integration

Invoicing:      /admin/invoicing
                Invoice management

Jobs:           /admin/jobs
                Job management

Schedules:      /admin/schedules
                Schedule management

Settings:       /admin/settings
                System settings

System Health:  /admin/system/health
                System health

RAG:            /admin/system/rag
                RAG management

Tags:           /admin/tags
                Tag management

Teams:          /admin/teams
                Team management

Terminal:       /admin/terminal
                AI terminal

OpenClaw:       /admin/openclaw
                OpenClaw management

OPS:            /admin/ops
                Operations overview

Credentials:    /admin/ops/credentials
                Credential management

Integrations:   /admin/ops/integrations
                Integration management

Notifications:  /admin/ops/notifications
                Notification preferences

Client Feedback:/admin/client-feedback
                Client feedback

Help:           /admin/help
                Help center

LP Audit:       /admin/lp-audit
                Landing page audit

Login:          /login
                Auth page
```

### Components (77 total)
```
Admin (26):     admin-badge, admin-table, breadcrumbs, channel-workflow-header,
                confirm-dialog, dashboard-card, empty-state, error-boundary,
                error-state, footer, hero-kpi, index, kpi-card, motion,
                oauth-reauth-dialog, page-header, page-patterns, page-skeleton,
                percentage-change-badge, relative-time, search-input,
                shared-visuals, skeleton, toast, v3-extras, workflow-patterns

Charts (1):     v3-charts

Layout (14):    admin-shell, admin-sidebar, admin-topbar, connection-status,
                data-freshness, empty-state, health-score, health-score-badge,
                keyboard-shortcuts-help, page-header, scroll-to-top,
                stat-card, theme-toggle, user-menu

Providers (5):  auth-provider, providers, theme-provider, toast-provider,
                ws-provider

UI (18):        alert, avatar, badge, bar-chart, button, card, collapsible,
                command-palette, data-table, dialog, donut-chart,
                dropdown-menu, input, label, line-chart, progress,
                separator, sheet, skeleton, sparkline, switch, tooltip

Magic (12):     animated-gradient-text, bento-grid, blur-fade, border-beam,
                dot-pattern, magic-card, marquee, number-ticker,
                pulsating-button, shimmer-button, shine-border, sparkles-text
```

### API Layer (7,613 LOC)
```
lib/api/admin.ts         4,371 LOC   135+ API functions
lib/api/types.ts         3,080 LOC   2,600+ TypeScript types
lib/api/client.ts        162 LOC     fetch wrapper with auth
lib/api/ai-learning-types.ts  AI learning types
lib/api/brain-stats.server.ts Brain stats
lib/api/llm-types.ts     LLM types
lib/api/memory.ts        Memory API
lib/api/memory-extractors.ts Memory extractors
lib/api/winning-types.ts Winning types
```

---

## APP 3: Vite SPA (LEGACY)

### Tech Stack
```
Framework:    Vite 6 + React 19
Routing:      react-router-dom v7
CSS:          Tailwind CSS v4
UI:           Custom Magic UI components
Build:        Static → public/beriklanos/dist/
```

### Pages (33)
Dashboard, Clients, Queues, Workers, Strategy, Alerts, Settings, Skills,
Terminal, Google Ads, SEO, Meta Ads, Analytics, Outbound, Briefing, AI Learning,
LP Audit, Market, Logs, Health, Supervision, Credentials, Reporting

**Status: 📦 Built but superseded by Next.js apps**

---

## REKOMENDASI

### Untuk Division Dashboard Baru:

**GUNAKAN: frontend-v2** (`frontend/`)

Alasan:
1. **40+ pages** sudah ada dengan routing lengkap
2. **77 components** termasuk Magic UI (number-ticker, bento-grid, marquee)
3. **7,613 LOC API layer** sudah typed (135+ functions, 2,600+ types)
4. **Architecture lebih baik**: Radix UI, framer-motion, command palette
5. **Server-side rendering** capability (RSC ready)
6. **Dark/light theme** built-in

Yang perlu di-upgrade:
1. SWR → TanStack Query (sudah ada plan di REBUILD-PHASES.md)
2. Tambah Tremor charts (sudah ada plan)
3. Streaming SSR untuk performance
4. Optimistic updates untuk approve/reject
