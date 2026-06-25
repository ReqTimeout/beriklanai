---
name: wire-builder
slug: wire-builder
version: 1.0.0
license: MIT
description: |
  Use when: you want to wire a new admin page from a backend division
  to the frontend — connecting cron → worker → DB → API → UI.
  Don't use when: the backend API already has a working page, or you
  only need a backend change without UI.
  Output: a working /admin/<page>/route.tsx wired to real backend endpoints,
  following AgencyOS conventions (Server Component fetch, AdminBadge tones,
  HeroKpi strip, AdminTable for data, AdminEmptyState for empty).
metadata:
  openclaw:
    emoji: "🔌"
---

# Wire Builder — Backend Division → Admin Page

Standard recipe for connecting a backend division to a new admin page
in AgencyOS. Follow this checklist for every new wire.

## 1. Audit the Backend (10 min)

Before touching frontend, run:

```bash
# Find all endpoints in monolith
grep -E "app\.(get|post)\(['\"]\/api\/admin\/<your-division>" \
  /root/.openclaw/workspace/scripts/chat-server.js \
  /root/.openclaw/workspace/scripts/api-p2-routes.js

# Find executor task + cron cadence
grep -E "<task-name>" /root/.openclaw/workspace/scripts/executor.js
grep -E "<task-name>" /etc/cron.d/agency-os

# Verify data shape via curl
TOKEN=$(curl -s -X POST http://localhost:3000/api/admin/auth/login \
  -H "Content-Type: application/json" \
  -d '{"access_key":"E4im9pT8YODGHYo8kBJLfAC1B_50cEO1GOnmopkhzUQ"}' \
  | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
curl -s http://localhost:3000/api/admin/<endpoint> \
  -H "X-Admin-Token: $TOKEN" -H "Cookie: admin_token=$TOKEN" | python3 -m json.tool | head -50
```

Document:
- Endpoint paths + methods
- Real response shape (top-level keys, arrays, totals)
- Empty / error cases (what does API return when no data?)

## 2. Define Metrics (5 min)

Ask: "What 4 numbers does an admin want FIRST when they open this page?"
Write them in Indonesian with English keywords mixed (admin prefers natural mix).

Examples from existing pages:
- Brain: Strategy Queue · Worker Health · Active Clients · Memory Entries
- Outbound: Total Prospects · Email Sent · Open Rate · Reply Rate
- Meta Ads: Spend · Conversions · Avg CPA · Spend Trend

Each metric:
- Use the REAL field name from API (no fake numbers)
- Sub-text must be actionable ("5 disabled", not "...")
- Color via HeroKpi tone: ok/warn/bad/neutral

## 3. Add TypeScript Types (10 min)

In `lib/api/types.ts`, append:

```typescript
export interface YourDivisionDashboardResponse {
  total?: number;
  hot?: number;
  // ...
}

export interface YourEntity {
  id?: string;
  name?: string;
  // ... match exact API response shape
}
```

Types should mirror the API 1:1. Optional fields, lowercase strings,
`null` allowed — match what backend actually returns.

## 4. Add API Helpers (10 min)

In `lib/api/admin.ts`, append:

```typescript
export async function getYourDivision(): Promise<YourDivisionResponse | null> {
  try {
    return await serverFetch<YourDivisionResponse>("/api/admin/your-division");
  } catch (err) {
    console.error("[admin] getYourDivision failed:", err);
    return null;
  }
}
```

Conventions:
- Try/catch always, return `null` on failure (no throws up the tree)
- Use `serverFetch` (RSC) — auto-forwards cookies
- One helper per endpoint; don't combine
- Add `?query` params via URLSearchParams

## 5. Build the Page (30 min)

Create `app/(admin)/admin/<your-division>/page.tsx`:

```typescript
import { PageHeader } from "@/components/admin/page-header";
import { HeroKpi } from "@/components/admin/hero-kpi";
import { AdminBadge } from "@/components/admin/admin-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AdminTable } from "@/components/admin/admin-table";
import { EmptyState } from "@/components/admin/empty-state";

export const dynamic = "force-dynamic";
export const metadata = { title: "Your Division" };

export default async function YourDivisionPage() {
  await requireAdmin();
  const data = await getYourDivision();
  
  // 1. Derive metrics (always with ?? 0 fallback)
  const total = data?.total ?? 0;
  
  // 2. Pre-render table rows on server (functions stay here)
  const tableRows: React.ReactNode[][] = data?.items?.map((r) => [
    <div>{r.name}</div>,
    <AdminBadge tone="emerald" label="active" />,
    formatIDR(r.spend),
  ]) ?? [];
  
  // 3. Layout: PageHeader → 4 HeroKpi → Cards → Tables
  return (
    <div className="space-y-5">
      <PageHeader title="Your Division" description="..." />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <HeroKpi label="..." value={...} icon={...} sub={...} hint={...} tone="..." />
        ...
      </div>
      <Card>
        <CardHeader><CardTitle>Table</CardTitle></CardHeader>
        <CardContent>
          {tableRows.length === 0 ? (
            <EmptyState icon={<Icon />} title="..." description="..." />
          ) : (
            <AdminTable headers={[...]} rows={tableRows} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
```

### Critical rules

1. **`force-dynamic`** — page must be dynamic (uses cookies, real-time data)
2. **`requireAdmin()`** — always first, gates unauthorized access
3. **Pre-render table rows on server** — pass `React.ReactNode[][]` to AdminTable,
   NEVER pass column definitions with function cells (won't serialize)
4. **`?? 0` fallback** — every derived number uses fallback to prevent NaN/undefined
5. **EmptyState for empty data** — never show blank card
6. **HeroKpi tone** — `ok` / `warn` / `bad` / `neutral` based on threshold
7. **AdminBadge everywhere** — no inline `bg-emerald-500/15` style

## 6. Sidebar Link (2 min)

In `components/layout/admin-sidebar.tsx`:

```typescript
{ href: "/admin/your-division", label: "Your Division", icon: YourIcon, group: "OVERVIEW" },
```

Pick the right group: OVERVIEW (Brain, Dashboard), CLIENT OPS, WORK,
CHANNELS, OPS, INTEL, SYSTEM.

## 7. Build & Verify (5 min)

```bash
cd /root/.openclaw/workspace/frontend-v2
npx tsc --noEmit
npx eslint app/\(admin\)/admin/<your-division>/
rm -rf .next && npx next build
pm2 restart agency-web
sleep 5
TOKEN="..."
curl -s -o /dev/null -w "%{http_code}" \
  http://127.0.0.1:3001/admin/your-division \
  -H "Cookie: admin_token=$TOKEN"
# Must return 200
```

## 8. Anti-Patterns

- ❌ Don't use `DataTable` (TanStack) in Server Component — functions don't serialize
- ❌ Don't hardcode numbers — always use `?? 0` fallback on derived values
- ❌ Don't show "—" without context — explain WHY (e.g., "Belum ada ingest 6h")
- ❌ Don't use emojis — use lucide icons only
- ❌ Don't use inline badges — use `<AdminBadge tone="...">`
- ❌ Don't use `Date.now()` in render — wrap in `useEffect` or `generatedAt`
- ❌ Don't call backend twice — `Promise.all` for parallel, single fetch for sequential
- ❌ Don't use `Bar`/`BarChart` with hand-rolled color — use semantic tokens (`text-success`)

## 9. Reference Implementations

- `/admin/brain` — chat panel + memory viewer (most complex)
- `/admin/outbound` — multi-table pipeline (best data-table example)
- `/admin/meta-ads` — campaign table with sparkline
- `/admin/analytics` — funnel + sources
- `/admin/ops/integrations` — credential status table

## 10. Completion Checklist

- [ ] Backend endpoints audited, real shape documented
- [ ] 4 HeroKpi metrics are REAL (not invented)
- [ ] Types in `lib/api/types.ts`
- [ ] Helpers in `lib/api/admin.ts` with try/catch
- [ ] Page uses `force-dynamic` + `requireAdmin()`
- [ ] HeroKpi uses AdminBadge tone (ok/warn/bad/neutral)
- [ ] EmptyState for empty data
- [ ] Pre-rendered table rows (no function cells in props)
- [ ] Sidebar link added
- [ ] TSC + ESLint clean
- [ ] Build clean
- [ ] HTTP 200 on dev server
- [ ] Real data shown (not placeholder)