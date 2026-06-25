#!/usr/bin/env node
/**
 * UI Quality Checker — Shadboard Compliance
 * Scans the AgencyOS frontend for design system violations.
 *
 * Usage: node skills/ui-quality-checker/scripts/check.js [--fix] [--report path]
 */

const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const FRONTEND_DIR = path.resolve(__dirname, "../../../frontend-v2");
const ADMIN_DIR = path.join(FRONTEND_DIR, "app/(admin)");
const COMPONENTS_DIR = path.join(FRONTEND_DIR, "components");

// Valid AdminBadge tones
const VALID_TONES = new Set([
  "emerald", "rose", "red", "amber", "blue",
  "violet", "purple", "cyan", "slate",
]);

// Tones that look like badges but are INVALID (common mistakes)
const INVALID_TONES = new Map([
  ["green", "emerald"],
  ["orange", "amber"],
  ["yellow", "amber"],
  ["red", "rose"],
  ["teal", "cyan"],
  ["indigo", "violet"],
  ["pink", "rose"],
]);

// Common emoji characters (codepoints)
const EMOJI_SET = new Set([
  0x1F600, 0x1F601, 0x1F602, 0x1F603, 0x1F604, 0x1F605, 0x1F606, 0x1F607,
  0x1F608, 0x1F609, 0x1F60A, 0x1F60B, 0x1F60C, 0x1F60D, 0x1F60E, 0x1F60F,
  0x1F610, 0x1F44D, 0x1F44E, 0x2705, 0x26A0, 0x274C, 0x2B50, 0x2764,
]);

const args = process.argv.slice(2);
const FLAG_FIX = args.includes("--fix");
const REPORT_PATH =
  args.find((a) => a.startsWith("--report="))?.split("=")[1] ||
  path.resolve(__dirname, `../../../reports/ui-quality-check-${new Date().toISOString().slice(0, 10)}.md`);

function getAllTsxFiles(dir) {
  const files = [];
  function walk(d) {
    const entries = fs.readdirSync(d, { withFileTypes: true });
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && !e.name.startsWith(".") && e.name !== "node_modules" && e.name !== ".next") walk(p);
      else if (e.isFile() && (e.name.endsWith(".tsx") || e.name.endsWith(".ts"))) files.push(p);
    }
  }
  walk(dir);
  return files;
}

function readFile(p) {
  return fs.readFileSync(p, "utf-8");
}

function relativePath(p) {
  return path.relative(FRONTEND_DIR, p);
}

// ── Checks ──

// Rule 1 + 2: AdminBadge tone validity and inline badges
function checkAdminBadge(file, content) {
  const violations = [];
  // Check for inline badge patterns (className with badge-like tones without AdminBadge)
  // This is fuzzy — we look for patterns that should use AdminBadge
  const inlineBadgeRe = /className=["'][^"']*bg-(?:emerald|rose|red|amber|blue|violet|purple|cyan|slate|green|orange|yellow)-[45]\d\d[^"']*["'][^>]*>\s*(?:{[^}]+}|[A-Z][A-Za-z\s]+)\s*<\/span>/g;
  let m;
  while ((m = inlineBadgeRe.exec(content)) !== null) {
    const lineNum = content.slice(0, m.index).split("\n").length;
    violations.push({ rule: "inline-badge", line: lineNum, severity: "error", message: `Inline badge detected — use <AdminBadge> instead`, snippet: m[0].slice(0, 80) });
  }

  // Check for invalid tones in AdminBadge usage
  for (const [invalid, suggestion] of INVALID_TONES) {
    const re = new RegExp(`AdminBadge\\s+tone=["']${invalid}["']`, "g");
    while ((m = re.exec(content)) !== null) {
      const lineNum = content.slice(0, m.index).split("\n").length;
      violations.push({
        rule: "invalid-tone",
        line: lineNum,
        severity: "error",
        message: `AdminBadge tone="${invalid}" is invalid — use "${suggestion}" instead`,
        snippet: `tone="${invalid}"`,
        fix: { old: `tone="${invalid}"`, new: `tone="${suggestion}"` },
      });
    }
  }

  return violations;
}

// Rule 3: Inline <h1> without PageHeader
function checkPageHeader(file, content) {
  const violations = [];
  // Only check admin page files (not components)
  if (!file.startsWith(ADMIN_DIR)) return violations;
  // Check if file uses PageHeader
  const hasPageHeader = content.includes("PageHeader");
  // Check for <h1> elements
  const h1Re = /<h1[^>]*>/g;
  let m;
  while ((m = h1Re.exec(content)) !== null) {
    if (!hasPageHeader) {
      const lineNum = content.slice(0, m.index).split("\n").length;
      violations.push({
        rule: "missing-pageheader",
        line: lineNum,
        severity: "error",
        message: `<h1> found without PageHeader — use <PageHeader> with breadcrumbs instead`,
        snippet: m[0],
      });
    }
  }
  return violations;
}

// Rule 4: HeroKpi for dashboard KPI sections
function checkHeroKpi(file, content) {
  const violations = [];
  if (!file.includes("dashboard") && !file.includes("overview") && !file.includes("ops")) return violations;
  if (file.includes("_components") || file.includes("/ops/")) return violations; // skip component files
  // Check if there's a KPI strip without HeroKpi
  const hasHeroKpi = content.includes("HeroKpi");
  const hasKpiPattern = /grid.*grid-cols-[234]/;
  if (hasKpiPattern.test(content) && !hasHeroKpi) {
    violations.push({
      rule: "missing-herokpi",
      line: 1,
      severity: "warn",
      message: `KPI grid found without HeroKpi component — use <HeroKpi> for KPI display`,
    });
  }
  return violations;
}

// Rule 5: Hardcoded color values
function checkHardcodedColors(file, content) {
  const violations = [];
  // Skip CSS files, globals
  const hexRe = /(?:fill|stroke|color|backgroundColor|background|borderColor)=["']#[0-9a-fA-F]{3,8}["']/g;
  let m;
  while ((m = hexRe.exec(content)) !== null) {
    // Skip if inside a comment or CSS variable definition
    const line = content.slice(0, m.index).split("\n").pop();
    if (line.includes("*") || line.includes("//") || line.includes("--")) continue;
    const lineNum = content.slice(0, m.index).split("\n").length;
    violations.push({
      rule: "hardcoded-color",
      line: lineNum,
      severity: "warn",
      message: `Hardcoded hex color "${m[0]}" — use semantic OKLCH tokens instead`,
      snippet: m[0],
    });
  }
  return violations;
}

// Rule 6: font-mono tabular-nums on numbers
function checkFontMono(file, content) {
  const violations = [];
  // Look for number formatting patterns that might be missing font-mono tabular-nums
  const numPatterns = [
    /tabular-nums/,
    /text-(?:2xl|3xl|4xl).*font-bold/,
    /formatIDR/,
    /toLocaleString/,
    /\.toFixed\(/,
  ];
  const hasTabularNums = content.includes("tabular-nums");
  const hasFontMono = content.includes("font-mono");
  // Check for formatIDR usage
  if (content.includes("formatIDR") && !hasTabularNums) {
    violations.push({
      rule: "missing-tabular-nums",
      line: 1,
      severity: "warn",
      message: `formatIDR used but file may be missing font-mono tabular-nums on the parent element`,
    });
  }
  // Check for KPI values without tabular-nums
  if (content.includes("text-2xl") && content.includes("font-bold") && !hasTabularNums && !file.includes(".css")) {
    violations.push({
      rule: "missing-tabular-nums",
      line: 1,
      severity: "info",
      message: `Large bold text found — consider adding font-mono tabular-nums for numeric values`,
    });
  }
  return violations;
}

// Rule 7: English UI text check (Bahasa Indonesia required)
function checkLocalization(file, content) {
  const violations = [];
  // Only check page files
  if (!file.startsWith(ADMIN_DIR)) return violations;
  // Skip files that already have Indonesian
  const hasIndonesian = /Notifikasi|Pintasan|Pengaturan|Bantuan|Dashboard|Halaman|Kesehatan|Status/.test(content);
  if (hasIndonesian) return violations;

  // Check for common English-only patterns in visible UI
  const englishPatterns = [
    /\b(?:Loading|Error|Success|Failed|Pending|Active|Inactive)\b(?!["'])/g,
  ];
  for (const re of englishPatterns) {
    let m;
    while ((m = re.exec(content)) !== null) {
      // Skip if inside import, type, or variable name
      const before = content.slice(Math.max(0, m.index - 40), m.index);
      if (/import|export|interface|type |const |let |var |function/.test(before)) continue;
      const lineNum = content.slice(0, m.index).split("\n").length;
      violations.push({
        rule: "english-ui",
        line: lineNum,
        severity: "info",
        message: `English UI text "${m[0]}" — use Bahasa Indonesia for visible labels`,
        snippet: m[0],
      });
    }
  }

  return violations;
}

// Rule 8: No emoji characters in JSX
function checkEmoji(file, content) {
  const violations = [];
  if (file.endsWith(".md")) return violations;
  // Quick scan: check every character for emoji codepoints
  for (let i = 0; i < content.length; i++) {
    const cp = content.codePointAt(i);
    if (cp && cp > 0x1F000 && cp <= 0x1FAFF) {
      if (EMOJI_SET.has(cp)) {
        const lineNum = content.slice(0, i).split("\n").length;
        violations.push({
          rule: "emoji-in-ui",
          line: lineNum,
          severity: "error",
          message: `Emoji character (U+${cp.toString(16).toUpperCase()}) found — use lucide icons instead`,
        });
      }
    }
  }
  return violations;
}

// Rule 9: AdminTable vs raw <table>
function checkAdminTable(file, content) {
  const violations = [];
  if (!file.startsWith(ADMIN_DIR)) return violations;

  const hasAdminTable = content.includes("AdminTable");
  const hasRawTable = /<table[^>]*>/.test(content);
  if (hasRawTable && !hasAdminTable) {
    violations.push({
      rule: "missing-admintable",
      line: 1,
      severity: "warn",
      message: `Raw <table> found — consider <AdminTable> for server-renderable tables`,
    });
  }

  return violations;
}

function applyFixes(file, content, violations) {
  let fixed = content;
  for (const v of violations) {
    if (v.fix) {
      fixed = fixed.replace(v.fix.old, v.fix.new);
    }
  }
  return fixed;
}

// ── Main ──
async function main() {
  console.log("🔍 UI Quality Checker — Shadboard Compliance\n");
  console.log(`Scanning: ${FRONTEND_DIR}\n`);

  const files = getAllTsxFiles(FRONTEND_DIR).filter(
    (f) => !f.includes("/node_modules/") && !f.includes("/.next/")
  );
  console.log(`Files scanned: ${files.length}\n`);

  const allViolations = [];
  const fileSummary = new Map();

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (i % 20 === 0) process.stdout.write(`  Scanning ${i + 1}/${files.length}...\r`);
    const content = readFile(file);
    const isAdminFile = file.startsWith(ADMIN_DIR);
    const checks = [
      ...checkAdminBadge(file, content),
    ];
    if (isAdminFile) {
      checks.push(
        ...checkPageHeader(file, content),
        ...checkLocalization(file, content),
        ...checkAdminTable(file, content),
      );
    }
    checks.push(
      ...checkEmoji(file, content),
    );
    if (file.includes("dashboard") || file.includes("overview")) {
      checks.push(...checkHeroKpi(file, content));
    }
    checks.push(
      ...checkHardcodedColors(file, content),
      ...checkFontMono(file, content),
    );

    if (checks.length > 0) {
      allViolations.push(...checks.map((v) => ({ ...v, file: relativePath(file) })));
      fileSummary.set(file, checks.length);
    }
  }

  // Sort violations by severity: error > warn > info
  const severityOrder = { error: 0, warn: 1, info: 2 };
  allViolations.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  // Stats
  const errors = allViolations.filter((v) => v.severity === "error").length;
  const warnings = allViolations.filter((v) => v.severity === "warn").length;
  const infos = allViolations.filter((v) => v.severity === "info").length;
  const uniqueFiles = fileSummary.size;

  // Report
  const reportLines = [
    `# UI Quality Check Report`,
    `**Date:** ${new Date().toISOString()}`,
    `**Files scanned:** ${files.length}`,
    `**Total violations:** ${allViolations.length} (${errors} errors, ${warnings} warnings, ${infos} info)`,
    `**Files with issues:** ${uniqueFiles}`,
    ``,
    `## Summary by Rule`,
    ``,
  ];

  const byRule = new Map();
  for (const v of allViolations) {
    if (!byRule.has(v.rule)) byRule.set(v.rule, { count: 0, severity: v.severity });
    byRule.get(v.rule).count++;
  }

  reportLines.push(`| Rule | Severity | Count |`);
  reportLines.push(`|------|----------|-------|`);
  for (const [rule, meta] of byRule) {
    reportLines.push(`| ${rule} | ${meta.severity} | ${meta.count} |`);
  }

  reportLines.push(``, `## Detailed Violations`, ``);

  // Group by file
  const byFile = new Map();
  for (const v of allViolations) {
    if (!byFile.has(v.file)) byFile.set(v.file, []);
    byFile.get(v.file).push(v);
  }

  for (const [file, violations] of byFile) {
    reportLines.push(`### ${file}`);
    for (const v of violations) {
      const badge = v.severity === "error" ? "🔴" : v.severity === "warn" ? "🟡" : "ℹ️";
      reportLines.push(`- ${badge} Line ${v.line}: ${v.message}`);
      if (v.snippet) reportLines.push(`  \`${v.snippet}\``);
    }
    reportLines.push("");
  }

  // Write report
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, reportLines.join("\n"));

  // Console output
  console.log("## Results\n");
  console.log(`  ✔ Files scanned: ${files.length}`);
  console.log(`  ${errors > 0 ? "✘" : "✔"} Errors: ${errors}`);
  console.log(`  ${warnings > 0 ? "⚠" : "✔"} Warnings: ${warnings}`);
  console.log(`  ${infos > 0 ? "ℹ" : "✔"} Info: ${infos}`);
  console.log(`  Files with violations: ${uniqueFiles}`);
  console.log(`\nReport: ${REPORT_PATH}`);

  // Auto-fix
  if (FLAG_FIX) {
    console.log("\n-- Auto-fix mode enabled --\n");
    let fixCount = 0;
    for (const file of files) {
      const content = readFile(file);
      const fileViolations = [
        ...checkAdminBadge(file, content),
      ].filter((v) => v.fix && v.severity === "error");
      if (fileViolations.length > 0) {
        const fixed = applyFixes(file, content, fileViolations);
        if (fixed !== content) {
          fs.writeFileSync(file, fixed);
          fixCount += fileViolations.length;
          console.log(`  Fixed ${relativePath(file)}: ${fileViolations.map((v) => v.message).join(", ")}`);
        }
      }
    }
    console.log(`\nTotal fixes applied: ${fixCount}`);
  }

  // Exit code
  if (errors > 0) process.exit(2);
  if (warnings > 0) process.exit(1);
  process.exit(0);
}

main().catch(console.error);
