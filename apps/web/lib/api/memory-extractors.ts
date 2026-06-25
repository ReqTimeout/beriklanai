/**
 * Pure extractors for client memory markdown files.
 * No Node-only dependencies — safe to import from client components.
 */

export interface MemoryFileMeta {
  filename: string;
  size: number;
  updated_at: string;
}

/**
 * Extract a "primary keywords" guess from a profile.md by looking at the
 * "Top keywords:" line (format used by client-business-context.js).
 */
export function extractPrimaryKeywords(profileMd: string | null): string[] {
  if (!profileMd) return [];
  const m = profileMd.match(/Top keywords:\s*(.+)/i);
  if (!m) return [];
  return m[1]
    .split(/,\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/**
 * Extract a business "type" guess from profile.md (looks for "**Type**:" line).
 */
export function extractBusinessType(profileMd: string | null): string {
  if (!profileMd) return "Unknown";
  const m = profileMd.match(/\*\*Type\*\*:\s*([^*\n]+)/i);
  return m ? m[1].trim() : "Unknown";
}

/**
 * Extract KPI targets from goals.md. Looks for common target patterns:
 *  - Conversion Rate | X% | ...
 *  - CPA/CPL        | TBD | ...
 *  - ROAS           | 3:1 | ...
 * Returns object with whatever fields are found.
 */
export interface GoalsKPIs {
  conversion_rate?: string;
  cpa?: string;
  cpl?: string;
  roas?: string;
  lead_quality?: string;
}

export function extractGoalsKPIs(goalsMd: string | null): GoalsKPIs {
  const out: GoalsKPIs = {};
  if (!goalsMd) return out;
  const patterns: Array<[keyof GoalsKPIs, RegExp]> = [
    ["conversion_rate", /Conversion Rate\s*\|\s*([^|]+)/i],
    ["cpa", /CPA\/CPL\s*\|\s*([^|]+)/i],
    ["cpl", /CPL\s*\|\s*([^|]+)/i],
    ["roas", /ROAS\s*\|\s*([^|]+)/i],
    ["lead_quality", /Lead Quality\s*\|\s*([^|]+)/i],
  ];
  for (const [k, re] of patterns) {
    const m = goalsMd.match(re);
    if (m) out[k] = m[1].trim();
  }
  return out;
}

/**
 * Identify competitors from the scraped raw text (very lightweight:
 * looks for "competitor" mentions in business_context.md).
 */
export function extractCompetitors(contextMd: string | null): string[] {
  if (!contextMd) return [];
  const lines = contextMd.split("\n");
  const comps: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const m = line.match(/competitor[:\s]+([^\n,;]+)/i);
    if (m) {
      const name = m[1].trim();
      if (name && name.length < 60 && !seen.has(name.toLowerCase())) {
        seen.add(name.toLowerCase());
        comps.push(name);
      }
    }
  }
  return comps.slice(0, 20);
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}