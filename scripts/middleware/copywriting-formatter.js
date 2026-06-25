// scripts/middleware/copywriting-formatter.js
// Dynamic copywriting template engine for WhatsApp + Telegram briefs
// Replaces {VARIABLE} with actual metrics + client data

const { getDashboardUrlForClient } = require('../utils/runtime-targets');

const templates = {
  // CLIENT — MORNING BRIEF
  client_morning_a: `📊 *{CLIENT_NAME}* — Daily Brief {DATE}

🎯 *Yesterday Performance*
{YESTERDAY_PERFORMANCE}

📈 *Divisi Scores* (vs last week)
{DIVISION_SCORE_LINES}

💡 *AI Recommendations Today*
1. {TOP_RECOMMENDATION}

⚠️ *Needs Attention*
• {NEEDS_ATTENTION}

🧪 *C7 Diagnostic Snapshot*
{C7_SUMMARY}

⏰ *Pending Approvals: {PENDING_COUNT}*
[Review Now] → {DASHBOARD_URL}`,

  // CLIENT — EVENING BRIEF
  client_evening_a: `📊 *{CLIENT_NAME}* — Evening Brief {DATE}

🎯 *Yesterday Performance*
{YESTERDAY_PERFORMANCE}

📈 *Divisi Scores* (vs last week)
{DIVISION_SCORE_LINES}

💡 *AI Recommendations Today*
1. {TOP_RECOMMENDATION}

⚠️ *Needs Attention*
• {NEEDS_ATTENTION}

🧪 *C7 Diagnostic Snapshot*
{C7_SUMMARY}

⏰ *Pending Approvals: {PENDING_COUNT}*
[Review Now] → {DASHBOARD_URL}`,

  // ────────────────────────────────────────────────────────────
  // CLIENT — MORNING BRIEF (UPGRADE v2 per BRIEF-UPGRADE.MD)
  // ────────────────────────────────────────────────────────────
  client_morning_upgrade: `{MORNING_HEADER}

{MORNING_METRICS}

{MORNING_KONDISI}

{MORNING_RENCANA}

{MORNING_FOOTER}`,

  // ────────────────────────────────────────────────────────────
  // CLIENT — EVENING BRIEF (UPGRADE v2 per BRIEF-UPGRADE.MD)
  // ────────────────────────────────────────────────────────────
  client_evening_upgrade: `{EVENING_HEADER}

{EVENING_TASKS}

{EVENING_SCORE}

{EVENING_SUMMARY}

{EVENING_PREVIEW}

{EVENING_STRATEGY}

{EVENING_FOOTER}`,

  // OWNER — MORNING BRIEF
  owner_morning_a: `🌅 *Pagi Bos!*

📊 *Performa Kemarin (All Clients):*
{CLIENTS_SUMMARY}

📋 *Rencana Hari Ini:*
{DAILY_PLANS}

💪 Team siap eksekusi. Report jam 17:00 ya!`,

  // OWNER — EVENING BRIEF
  owner_evening_a: `🌇 *Laporan Hari Ini, Bos*

📈 *Hasil Performa Semua Klien:*
{CLIENTS_REPORT}

💰 *Total Hari Ini:* Rp {TOTAL_SPEND} | {TOTAL_CONV} konversi

✅ *Selesai Hari Ini:*
{COMPLETED_TASKS}

⭐ *Score: {OVERALL_SCORE}/10* — {SENTIMENT}

Besok plan: {TOMORROW_PLAN} 🚀`,

  // OWNER — EVENING EXECUTIVE SUMMARY
  owner_evening_exec: `🌇 Daily Wrap-Up, Bos

💵 Revenue Metrics:
{REVENUE_SUMMARY}

🎯 Action Stats:
✓ Completed: {COMPLETED_ACTIONS}
⏳ In Progress: {IN_PROGRESS}
🔴 Issues: {ISSUES}

📊 Metric Trend:
{METRIC_TRENDS}

Tomorrow: {TOMORROW_PRIORITY} 💪`,

  // ALERTS
  alert_degraded: `🚨 METRIC DEGRADED — Needs Review

Action: {ACTION_NAME} ({WORKER_NAME})
Client: {CLIENT_NAME}
Metric: {METRIC_NAME}
Before: {METRIC_BEFORE} ✅
After: {METRIC_AFTER} ❌
Change: {DELTA_PCT}% (worse)

⚠️ Recommendation: Review or revert if >20% degradation`,

  alert_approval: `📋 Approval Queue Alert

{PENDING_COUNT} pending actions waiting:
{PENDING_ITEMS}

Approve? Dashboard → Antrian Approval`,
};

// ────────────────────────────────────────────────────────────
// Format number to Rp currency
// ────────────────────────────────────────────────────────────
function formatRp(n) {
  const num = Number(n || 0);
  return num.toLocaleString('id-ID');
}

function formatRpShort(n) {
  const val = Math.round(Number(n || 0));
  if (val >= 1000000000) return `${(val / 1000000000).toFixed(1)}M`;
  if (val >= 1000000) return `${(val / 1000000).toFixed(1)}Jt`;
  if (val >= 1000) return `${Math.round(val / 1000)}K`;
  return String(val);
}

// ────────────────────────────────────────────────────────────
// Format percentage
// ────────────────────────────────────────────────────────────
function formatPct(n) {
  const raw = Number(n || 0);
  const num = raw <= 1 ? raw * 100 : raw;
  return Math.round(num) + '%';
}

// ────────────────────────────────────────────────────────────
// Format time duration (seconds → "Xm Ys")
// ────────────────────────────────────────────────────────────
function formatDuration(seconds) {
  const s = Math.round(Number(seconds || 0));
  if (s <= 0) return 'minus';
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}m ${rem}s`;
}

// ────────────────────────────────────────────────────────────
// Get sentiment based on score
// ────────────────────────────────────────────────────────────
function getSentiment(score) {
  const s = Number(score || 0);
  if (s >= 8) return '🟢 Sangat Baik';
  if (s >= 6) return '🟡 Baik';
  return '🔴 Perlu Perbaikan';
}

function truncateWords(text, maxWords = 6) {
  let s = String(text || '')
    .replace(/REVIEW NEEDED:/gi, '')
    .replace(/AUTO\s*-\s*/gi, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/^\s*(OK|FAIL)\s*:\s*/i, '')
    .replace(/[–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  s = s.split(/[.!?]/)[0].trim();
  const words = s.split(' ').filter(Boolean);
  let out = words.slice(0, maxWords).join(' ');
  if (out) out = out.charAt(0).toUpperCase() + out.slice(1);
  return out;
}

function divisionLabel(action) {
  const worker = String(action?.delegated_worker || action?.worker || '').toLowerCase();
  const area = String(action?.action_area || action?.area || '').toLowerCase();
  const division = String(action?.division || '').toLowerCase();
  const hay = `${division} ${worker} ${area}`;

  if (hay.includes('seo') || hay.includes('gsc') || hay.includes('backlink') || hay.includes('keyword')) return 'Divisi SEO';
  if (hay.includes('ads') || hay.includes('google') || hay.includes('campaign') || hay.includes('meta')) return 'Divisi Ads';
  if (hay.includes('ui') || hay.includes('ux') || hay.includes('landing') || hay.includes('website') || hay.includes('web')) return 'Divisi Website';
  if (hay.includes('sosmed') || hay.includes('social')) return 'Divisi Sosmed';
  return 'Divisi Umum';
}

function cleanDomain(raw) {
  const s = String(raw || '').trim();
  if (!s) return '-';
  return s
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split(/[/?#]/)[0]
    .trim() || '-';
}

function normalizeServices(client) {
  if (Array.isArray(client?.activeServices)) {
    return client.activeServices.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  }
  const raw = client?.layanan;
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((s) => String(s || '').trim().toLowerCase()).filter(Boolean);
  } catch {}
  return String(raw)
    .split(',')
    .map((s) => String(s || '').trim().toLowerCase())
    .filter(Boolean);
}

function servicesText(client) {
  const services = normalizeServices(client);
  if (services.length === 0) return '-';
  const map = {
    'google-ads': 'Ads',
    'meta-ads': 'Meta',
    'meta ads': 'Meta',
    seo: 'SEO',
    analytics: 'Analytics',
    ga4: 'Analytics',
    gsc: 'GSC',
    backlink: 'Backlink',
  };
  const label = (s) => map[s] || s.toUpperCase();
  const unique = [...new Set(services.map(label))];
  return unique.slice(0, 5).join(', ');
}

function healthBadge({ spend = 0, conv = 0, users = 0, bounceRate = 0, page1 = 0 } = {}) {
  let points = 0;
  const spendNum = Number(spend || 0);
  const convNum = Number(conv || 0);
  const usersNum = Number(users || 0);
  const page1Num = Number(page1 || 0);

  if (spendNum > 0 && convNum > 0) points += 2;
  if (usersNum > 0) points += 1;
  if (page1Num > 0) points += 1;

  const bouncePct = Number(bounceRate || 0) <= 1 ? Number(bounceRate || 0) * 100 : Number(bounceRate || 0);
  if (bouncePct > 0 && bouncePct < 60) points += 1;

  if (points >= 4) return '🟢 Sehat';
  if (points >= 2) return '🟡 Perlu perhatian';
  return '🔴 Butuh tindakan cepat';
}

function formatTrendPct(deltaPct) {
  const delta = Number(deltaPct || 0);
  if (Math.abs(delta) < 0.5) return '→ stabil';
  if (delta > 0) return `↑ +${delta.toFixed(1)}%`;
  return `↓ ${Math.abs(delta).toFixed(1)}%`;
}

function formatScoreDelta(current, previous) {
  const cur = Number(current || 0);
  const prev = Number(previous || 0);
  const delta = cur - prev;
  if (Math.abs(delta) < 0.5) return '→';
  if (delta > 0) return `↑ +${Math.round(delta)}`;
  return `↓ ${Math.round(delta)}`;
}

function resolvePendingCount(actions = {}) {
  const explicit = Number(actions?.pendingApprovalCount || 0);
  if (explicit > 0) return explicit;
  if (Array.isArray(actions?.pendingApprovalRows)) return actions.pendingApprovalRows.length;
  return 0;
}

function isSystemNoiseRecommendation(value) {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return true;
  return [
    'system is currently experiencing',
    'server is temporarily busy',
    'please try again shortly',
    'peak-hour surge',
    'rate limit',
    'timeout',
    'service unavailable',
    'temporary busy',
  ].some((fragment) => text.includes(fragment));
}

function resolveTopRecommendation(actions = {}) {
  if (actions?.topRecommendation && !isSystemNoiseRecommendation(actions.topRecommendation)) {
    return String(actions.topRecommendation).trim();
  }

  const pools = [
    actions?.pendingApprovalRows,
    actions?.planRows,
    actions?.nextRows,
    actions?.doneRows,
  ];

  for (const rows of pools) {
    if (!Array.isArray(rows)) continue;
    const hit = rows.find((row) => {
      const recommendation = String(row?.recommendation || '').trim();
      return recommendation.length > 0 && !isSystemNoiseRecommendation(recommendation);
    });
    if (hit) return truncateWords(hit.recommendation, 16);
  }

  return 'Lanjutkan optimasi sesuai prioritas antrian dan data terbaru.';
}

function resolveNeedsAttention(metrics = {}, actions = {}) {
  const explicitAlerts = Array.isArray(metrics?.alerts) ? metrics.alerts.filter(Boolean) : [];
  if (explicitAlerts.length > 0) return String(explicitAlerts[0]);

  const spend = Number(metrics?.ads24h?.spend ?? metrics?.adsToday?.spend ?? 0);
  const conv = Number(metrics?.ads24h?.conv ?? metrics?.ads24h?.conversions ?? metrics?.adsToday?.conv ?? metrics?.adsToday?.conversions ?? 0);
  const bounceRaw = Number(metrics?.analyticsYesterday?.bounce_rate ?? metrics?.analyticsYesterday?.bounceRate ?? metrics?.analyticsToday?.bounce_rate ?? metrics?.analyticsToday?.bounceRate ?? 0);
  const bouncePct = bounceRaw > 1 ? bounceRaw : bounceRaw * 100;
  const pendingCount = resolvePendingCount(actions);
  const page1 = Number(metrics?.keywordStats?.page1 || 0);

  if (spend > 0 && conv === 0) {
    return 'Spend berjalan tetapi konversi belum masuk; review intent keyword + CTA landing page.';
  }

  if (bouncePct >= 70) {
    return `Bounce rate tinggi (${Math.round(bouncePct)}%); perlu evaluasi relevansi traffic dan konten halaman.`;
  }

  if (page1 === 0) {
    return 'Belum ada keyword halaman 1; prioritaskan konten SEO + indexing URL prioritas.';
  }

  if (pendingCount > 0) {
    return `${pendingCount} action prioritas masih menunggu approval.`;
  }

  return 'Tidak ada alert kritikal. Fokus pada eksekusi rekomendasi prioritas hari ini.';
}

function resolveC7Summary(actions = {}) {
  const c7 = actions?.c7Summary || {};
  const criticalIssues = Number(c7?.criticalIssues || 0);
  const approvedActions = Number(c7?.approvedActions || 0);
  const evidenceCount = Number(c7?.beforeAfterEvidenceCount || 0);
  const improvedCount = Number(c7?.improvedCount || 0);
  const degradedCount = Number(c7?.degradedCount || 0);
  const noChangeCount = Number(c7?.noChangeCount || 0);

  const impactLine = evidenceCount > 0
    ? `• Impact yesterday: ${improvedCount} improved, ${degradedCount} degraded, ${noChangeCount} stable (${evidenceCount} evidence).`
    : '• Impact yesterday: belum tervalidasi (evidence before/after belum tersedia).';

  const winningLine = evidenceCount > 0
    ? (improvedCount > degradedCount
      ? '• Winning claim: validasi evidence tersedia, bisa ditampilkan hati-hati.'
      : '• Winning claim: belum dominan, lanjutkan validasi evidence.')
    : '• Winning claim: diblok sampai evidence before/after tersedia.';

  return [
    `• Critical issues: ${criticalIssues}`,
    `• Approved actions: ${approvedActions}`,
    impactLine,
    winningLine,
  ].join('\n');
}

function resolveDashboardUrl(client = {}, actions = {}) {
  const explicit = String(actions?.dashboardUrl || '').trim();
  return getDashboardUrlForClient(client, explicit);
}

function buildDivisionScoreLines(metrics = {}) {
  const current = metrics?.divisionScores?.current || {};
  const previous = metrics?.divisionScores?.previous || {};

  const defs = [
    { key: 'seo', label: 'SEO' },
    { key: 'google_ads', label: 'Google Ads' },
    { key: 'meta_ads', label: 'Meta' },
  ];

  const rows = defs.map((def) => {
    const cur = Number(current?.[def.key] ?? 0);
    const prev = Number(previous?.[def.key] ?? cur);
    return `• ${def.label}: ${Math.round(cur)}/100 ${formatScoreDelta(cur, prev)}`;
  });

  return rows.join('\n');
}

function buildPerformanceLines(metrics = {}, mode = 'yesterday') {
  const ads = mode === 'today'
    ? (metrics?.adsToday || {})
    : (metrics?.ads24h || {});
  const analyticsNow = mode === 'today'
    ? (metrics?.analyticsToday || {})
    : (metrics?.analyticsYesterday || {});
  const analyticsPrev = mode === 'today'
    ? (metrics?.analyticsYesterday || {})
    : (metrics?.analyticsPrev || {});

  const spend = Number(ads?.spend || 0);
  const conv = Number(ads?.conv ?? ads?.conversions ?? 0);
  const cpa = conv > 0 ? Math.round(spend / conv) : 0;

  const roasRaw = Number(ads?.roas ?? metrics?.roasCurrent ?? 0);
  const roasText = roasRaw > 0 ? `${roasRaw.toFixed(2)}x` : '-';

  const organicNow = Number(analyticsNow?.organic_users ?? analyticsNow?.users ?? 0);
  const organicPrev = Number(analyticsPrev?.organic_users ?? analyticsPrev?.users ?? 0);
  const organicDeltaPct = organicPrev > 0
    ? ((organicNow - organicPrev) / organicPrev) * 100
    : 0;

  return [
    `• Spend: Rp ${formatRp(spend)}`,
    `• Conversions: ${Math.round(conv)} (CPA: ${conv > 0 ? `Rp ${formatRp(cpa)}` : '-'})`,
    `• ROAS: ${roasText}`,
    `• Organic Traffic: ${Math.round(organicNow).toLocaleString('id-ID')} (${formatTrendPct(organicDeltaPct)})`,
  ].join('\n');
}

function formatQueueActionLines(rows = [], { mode = 'plan', prefix = '-', maxLines = 3, fallback = 'Monitoring rutin harian' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const lines = [];
  const seen = new Set();

  for (const row of list) {
    const sourceText = mode === 'done'
      ? (row?.recommendation || row?.last_result || 'Selesai')
      : (row?.recommendation || row?.last_result || 'Monitoring');
    const text = truncateWords(sourceText, 6);
    if (!text) continue;

    const line = `${prefix} ${divisionLabel(row)}: ${text}`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
    if (lines.length >= maxLines) break;
  }

  if (lines.length === 0) return `${prefix} ${fallback}`;
  return lines.join('\n');
}

function buildMetricLines(client, {
  spend = 0,
  conv = 0,
  clicks = 0,
  impressions = 0,
  metaSpend = 0,
  metaConv = 0,
  users = 0,
  bounceRate = 0,
  page1 = 0,
} = {}) {
  const serviceSet = new Set(normalizeServices(client));
  const showAds = serviceSet.has('google-ads') || serviceSet.has('ads');
  const showMeta = serviceSet.has('meta-ads') || serviceSet.has('meta ads');
  const showAnalytics = serviceSet.has('analytics') || serviceSet.has('ga4');
  const showSeo = serviceSet.has('seo') || serviceSet.has('gsc') || serviceSet.has('backlink');
  const fallbackShowAll = !(showAds || showMeta || showAnalytics || showSeo);

  const out = [];
  const spendNum = Number(spend || 0);
  const convNum = Number(conv || 0);
  const clicksNum = Number(clicks || 0);
  const impressionsNum = Number(impressions || 0);
  const metaSpendNum = Number(metaSpend || 0);
  const metaConvNum = Number(metaConv || 0);
  const usersNum = Number(users || 0);
  const page1Num = Number(page1 || 0);

  if (showAds || fallbackShowAll) {
    if (spendNum > 0 || convNum > 0 || clicksNum > 0 || impressionsNum > 0) {
      const cpa = convNum > 0 ? Math.round(spendNum / convNum) : 0;
      const cpaText = convNum > 0 ? ` | CPA Rp ${formatRpShort(cpa)}` : '';
      out.push(`✓ Google Ads: Spend Rp ${formatRpShort(spendNum)} | Tayangan ${Math.round(impressionsNum).toLocaleString('id-ID')} | Klik ${Math.round(clicksNum).toLocaleString('id-ID')} | Konversi ${Math.round(convNum)}${cpaText}`);
    } else {
      out.push('✓ Google Ads: -');
    }
  }

  if (showMeta || fallbackShowAll) {
    if (metaSpendNum > 0 || metaConvNum > 0) {
      out.push(`✓ Meta Ads: Rp ${formatRpShort(metaSpendNum)}, ${Math.round(metaConvNum)} konversi`);
    } else {
      out.push('✓ Meta Ads: -');
    }
  }

  if (showAnalytics || fallbackShowAll) {
    if (usersNum > 0 || Number(bounceRate || 0) > 0) {
      out.push(`✓ Analytics: ${Math.round(usersNum)} pengunjung, Bounce: ${formatPct(bounceRate || 0)}`);
    } else {
      out.push('✓ Analytics: -');
    }
  }

  if (showSeo || fallbackShowAll) {
    if (page1Num > 0) {
      out.push(`✓ SEO: ${Math.round(page1Num)} keyword halaman 1`);
    } else {
      out.push('✓ SEO: -');
    }
  }

  return out.length > 0 ? out.join('\n') : '✓ Layanan: belum ada data';
}

// ────────────────────────────────────────────────────────────
// Replace all {VARIABLE} with values
// ────────────────────────────────────────────────────────────
function substituteTemplate(template, vars = {}) {
  let result = template;
  
  Object.entries(vars).forEach(([key, value]) => {
    const placeholder = `{${key}}`;
    const regex = new RegExp(placeholder, 'g');
    const safeValue = String(value !== null && value !== undefined ? value : '—').trim();
    result = result.replace(regex, safeValue);
  });

  // Clean up any remaining unreplaced variables
  result = result.replace(/{[A-Z_]+}/g, '—');
  
  return result;
}

// ────────────────────────────────────────────────────────────
// Format client morning brief
// ────────────────────────────────────────────────────────────
function formatClientMorningBrief(client, metrics, actions, template = 'client_morning_a') {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const dateStr = yesterday.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', timeZone: 'Asia/Jakarta' });

  const spend = Number(metrics?.ads24h?.spend || 0);
  const conv = Number(metrics?.ads24h?.conv ?? metrics?.ads24h?.conversions ?? 0);
  const clicks = Number(metrics?.ads24h?.clicks || 0);
  const impressions = Number(metrics?.ads24h?.impressions || 0);
  const metaSpend = Number(metrics?.metaYesterday?.spend || 0);
  const metaConv = Number(metrics?.metaYesterday?.conv ?? metrics?.metaYesterday?.conversions ?? 0);
  const users = Number(metrics?.analyticsYesterday?.users || 0);
  const bounce = metrics?.analyticsYesterday?.bounce_rate ?? 0;
  const page1 = Number(metrics?.keywordStats?.page1 || 0);

  const metricsLines = buildMetricLines(client, {
    spend,
    conv,
    clicks,
    impressions,
    metaSpend,
    metaConv,
    users,
    bounceRate: bounce,
    page1,
  });
  const planLines = Array.isArray(actions?.planRows)
    ? formatQueueActionLines(actions.planRows, { mode: 'plan', prefix: '-', maxLines: 3, fallback: 'Monitoring rutin harian' })
    : String(actions?.planLines || '').trim() || '- Monitoring rutin harian';
  const nextRows = Array.isArray(actions?.nextRows) ? actions.nextRows : [];
  const nextLines = nextRows.length > 0
    ? formatQueueActionLines(nextRows, { mode: 'plan', prefix: '-', maxLines: 2, fallback: 'Laporan sore + optimasi lanjutan' })
    : String(actions?.nextLines || '').trim() || '- Laporan sore + optimasi lanjutan';

  const vars = {
    CLIENT_NAME: client?.nama || '—',
    DOMAIN_CLEAN: cleanDomain(client?.domain || client?.Domain || ''),
    SERVICES_TEXT: servicesText(client),
    HEALTH_BADGE: healthBadge({ spend, conv, users, bounceRate: bounce, page1 }),
    DATE: dateStr,
    METRICS_YESTERDAY: metricsLines,
    PLAN_LINES: planLines,
    NEXT_LINES: nextLines,
    YESTERDAY_PERFORMANCE: buildPerformanceLines(metrics, 'yesterday'),
    DIVISION_SCORE_LINES: buildDivisionScoreLines(metrics),
    TOP_RECOMMENDATION: resolveTopRecommendation(actions),
    NEEDS_ATTENTION: resolveNeedsAttention(metrics, actions),
    C7_SUMMARY: resolveC7Summary(actions),
    PENDING_COUNT: resolvePendingCount(actions),
    DASHBOARD_URL: resolveDashboardUrl(client, actions),
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// Format client evening brief
// ────────────────────────────────────────────────────────────
function formatClientEveningBrief(client, metrics, actions, template = 'client_evening_a') {
  const today = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'short', timeZone: 'Asia/Jakarta' });

  const spend = Number(metrics?.adsToday?.spend || 0);
  const conv = Number(metrics?.adsToday?.conv ?? metrics?.adsToday?.conversions ?? 0);
  const clicks = Number(metrics?.adsToday?.clicks || 0);
  const impressions = Number(metrics?.adsToday?.impressions || 0);
  const metaSpend = Number(metrics?.metaToday?.spend || 0);
  const metaConv = Number(metrics?.metaToday?.conv ?? metrics?.metaToday?.conversions ?? 0);
  const users = Number(metrics?.analyticsToday?.users || 0);
  const bounce = metrics?.analyticsToday?.bounce_rate ?? 0;
  const page1 = Number(metrics?.keywordStats?.page1 || 0);

  const metricsLines = buildMetricLines(client, {
    spend,
    conv,
    clicks,
    impressions,
    metaSpend,
    metaConv,
    users,
    bounceRate: bounce,
    page1,
  });

  const doneRows = Array.isArray(actions?.doneRows) ? actions.doneRows : [];
  const nextRows = Array.isArray(actions?.nextRows) ? actions.nextRows : [];

  const doneLines = doneRows.length > 0
    ? formatQueueActionLines(doneRows, { mode: 'done', prefix: '✓', maxLines: 4, fallback: 'Monitoring berjalan' })
    : String(actions?.doneLines || '').trim() || '✓ Monitoring berjalan';
  const nextLines = nextRows.length > 0
    ? formatQueueActionLines(nextRows, { mode: 'plan', prefix: '-', maxLines: 3, fallback: 'Optimasi lanjutan otomatis' })
    : String(actions?.nextLines || '').trim() || '- Optimasi lanjutan otomatis';

  const doneCount = Number(actions?.doneCount || doneRows.length || 0);
  const score = Number(actions?.score || calculateScore(metrics, { doneCount }));
  const scoreText = String(actions?.scoreText || `${score.toFixed(1)}/10 (${getSentiment(score)})`);

  const vars = {
    CLIENT_NAME: client?.nama || '—',
    DOMAIN_CLEAN: cleanDomain(client?.domain || client?.Domain || ''),
    SERVICES_TEXT: servicesText(client),
    DATE: today,
    METRICS_TODAY: metricsLines,
    DONE_LINES: doneLines,
    NEXT_LINES: nextLines,
    SCORE_TEXT: scoreText,
    YESTERDAY_PERFORMANCE: buildPerformanceLines(metrics, 'yesterday'),
    DIVISION_SCORE_LINES: buildDivisionScoreLines(metrics),
    TOP_RECOMMENDATION: resolveTopRecommendation(actions),
    NEEDS_ATTENTION: resolveNeedsAttention(metrics, actions),
    C7_SUMMARY: resolveC7Summary(actions),
    PENDING_COUNT: resolvePendingCount(actions),
    DASHBOARD_URL: resolveDashboardUrl(client, actions),
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// BRIEF-UPGRADE.MD v2 — Client Morning Brief (Upgrade)
// ────────────────────────────────────────────────────────────
function buildUpgradeMorningBrief(client, metrics, actions, template = 'client_morning_upgrade') {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const dateStr = yesterday.toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });

  const ads = metrics?.ads24h || {};
  const ga4 = metrics?.analyticsYesterday || {};
  const seo = metrics?.seoYesterday || {};
  const outbound = metrics?.outboundYesterday || {};
  const services = normalizeServices(client);

  // Assess performance
  const spend = Number(ads.spend || 0);
  const clicks = Number(ads.clicks || 0);
  const impressions = Number(ads.impressions || 0);
  const conv = Number(ads.conv ?? ads.conversions ?? 0);
  const ctr = impressions > 0 ? clicks / impressions : 0;
  const cpa = conv > 0 ? spend / conv : 0;

  const ctrOk = ctr >= 0.05;
  const targetCpa = 150000;
  const cpaOk = cpa > 0 && cpa <= targetCpa * 1.2;
  const convOk = conv > 0;

  let kondisiBisnis = '';
  if (ctrOk && cpaOk && convOk) {
    kondisiBisnis = `Google Ads kemarin berjalan baik. ${(conv > 0 ? (conv / clicks * 100).toFixed(1) : 0)} dari 100 orang yang klik jadi leads — tingkat keberhasilan ini bagus untuk bisnis Anda. Tim akan pertahankan performa ini dan cari peluang tambahan.`;
  } else if (cpa > 0 && cpa > targetCpa * 1.2) {
    kondisiBisnis = `Google Ads kemarin aktif tapi biaya naik ${Math.round((cpa / targetCpa - 1) * 100)}% dari biasanya. Tim akan cek keyword yang kurang efisien dan optimasi targeting hari ini.`;
  } else if (ctr < 0.03) {
    kondisiBisnis = `Tingkat klik iklan kemarin ${(ctr * 100).toFixed(1)}% — di bawah rata-rata ideal 5%. Banyak orang lihat tapi tidak tertarik klik. Tim akan evaluasi headline dan deskripsi iklan.`;
  } else if (spend > 0 && conv === 0) {
    kondisiBisnis = `Google Ads kemarin aktif tapi belum ada konversi. Tim akan cek keyword intent, landing page, dan search terms untuk perbaiki performa.`;
  } else {
    kondisiBisnis = `Google Ads kemarin berjalan stabil. Tim akan lanjut monitoring dan optimasi hari ini.`;
  }

  // Metrics section
  const metricLines = [];
  if (services.includes('google-ads')) {
    metricLines.push('📱 Google Ads:');
    metricLines.push(`   💰 Budget kemarin: Rp${spend >= 1000000 ? (spend/1000000).toFixed(1)+'jt' : Math.round(spend/1000)+'K'}`);
    metricLines.push(`   👆 Klik iklan: ${Math.round(clicks).toLocaleString('id-ID')}`);
    metricLines.push(`   👀 Orang lihat iklan: ${Math.round(impressions).toLocaleString('id-ID')}`);
    metricLines.push(`   🎯 Aksi (hubungi/pesan): ${Math.round(conv).toLocaleString('id-ID')}`);
    if (cpa > 0) metricLines.push(`   💵 Biaya per aksi: Rp${Math.round(cpa).toLocaleString('id-ID')}`);
    const condEmoji = (ctrOk && cpaOk && convOk) ? '✅' : cpa > 0 && cpa > targetCpa * 1.2 ? '⚠️' : '🔴';
    metricLines.push(`   📈 Kondisi: ${condEmoji} ${(ctrOk && cpaOk && convOk) ? 'Bagus' : cpa > 0 && cpa > targetCpa * 1.2 ? 'Perlu Perhatian' : conv === 0 && spend > 0 ? 'Alert' : 'Stabil'}`);
    metricLines.push('');
    // Simple explanation
    const expl = [];
    if (impressions > 0) expl.push(`Kemarin ${Math.round(impressions).toLocaleString('id-ID')} orang lihat iklan.`);
    if (clicks > 0) expl.push(`Dari jumlah tersebut ${Math.round(clicks)} orang klik.`);
    if (conv > 0) expl.push(`Dan ${Math.round(conv)} orang ambil tindakan.`);
    if (cpa > 0) expl.push(`Biaya per aksi sekitar Rp${Math.round(cpa).toLocaleString('id-ID')}.`);
    if (expl.length > 0) metricLines.push('   💡 Penjelasan: ' + expl.join(' '));
    metricLines.push('');
  }
  if (services.includes('analytics') && (ga4.users > 0 || ga4.sessions > 0)) {
    metricLines.push('📶 Website:');
    metricLines.push(`   👀 Pengunjung: ${Math.round(ga4.users || 0).toLocaleString('id-ID')}`);
    if ((ga4.pages_per_session || 0) > 0) metricLines.push(`   📄 Halaman dilihat: ${(ga4.pages_per_session || 0).toFixed(1)} per sesi`);
    const bouncePct = (ga4.bounce_rate || 0) > 1 ? ga4.bounce_rate : (ga4.bounce_rate || 0) * 100;
    if (bouncePct > 0) metricLines.push(`   🚪 Langsung keluar: ${Math.round(bouncePct)}%`);
    metricLines.push('');
    metricLines.push(`   💡 Website kemarin dikunjungi ${Math.round(ga4.users || 0).toLocaleString('id-ID')} orang.`);
    if (bouncePct > 0) metricLines.push(`   ${Math.round(bouncePct)}% langsung keluar (ideal < 50%).`);
    metricLines.push('');
  }
  if (services.includes('seo') && (seo.published > 0 || seo.best_rank)) {
    metricLines.push('📝 Konten & SEO:');
    metricLines.push(`   📄 Artikel baru kemarin: ${seo.published || 0}`);
    if (seo.best_rank) metricLines.push(`   🏆 Ranking terbaik: #${Math.round(seo.best_rank)}`);
    metricLines.push('');
  }
  if (services.includes('outbound') && outbound.sent > 0) {
    metricLines.push('📧 Email/Outbound:');
    metricLines.push(`   ✉️ Email terkirim: ${Math.round(outbound.sent || 0).toLocaleString('id-ID')}`);
    metricLines.push(`   💬 Ada yang balas: ${Math.round(outbound.replies || 0).toLocaleString('id-ID')}`);
    metricLines.push('');
  }

  // Work plan section
  const planLines = [];
  const workPlan = Array.isArray(actions?.workPlanRows) ? actions.workPlanRows : [];
  if (workPlan.length > 0) {
    const byDiv = {};
    for (const t of workPlan) {
      const d = t.division || 'general';
      if (!byDiv[d]) byDiv[d] = [];
      byDiv[d].push(t);
    }
    const divLabels = { 'google-ads': '📱 Google Ads', 'seo': '📝 SEO & Konten', 'outbound': '📧 Outbound', 'analytics': '📶 Analytics', 'meta-ads': '📘 Meta Ads' };
    for (const [div, tasks] of Object.entries(byDiv)) {
      const label = divLabels[div] || `📋 ${div}`;
      planLines.push(`${label}:`);
      for (const t of tasks.slice(0, 3)) {
        const short = t.task.length > 65 ? t.task.slice(0, 62) + '...' : t.task;
        planLines.push(`   ✅ ${short}`);
        if (t.reason) {
          const shortR = t.reason.length > 60 ? t.reason.slice(0, 57) + '...' : t.reason;
          planLines.push(`      Alasan: ${shortR}`);
        }
      }
      planLines.push('');
    }
  } else {
    planLines.push('   Tim sedang menyusun rencana kerja. Detail tersedia besok pagi.');
    planLines.push('');
  }

  // Pending approvals
  const pendingApprovals = actions?.pendingApprovalRows || [];
  let pendingSection = '   Tidak ada keputusan mendesak hari ini.';
  if (pendingApprovals.length > 0) {
    pendingSection = pendingApprovals.slice(0, 3).map((a, i) =>
      `${i + 1}. ${(a.recommendation || a.task || 'Task').slice(0, 70)}`
    ).join('\n');
  }

  const vars = {
    MORNING_HEADER: `🌅 ${client?.nama || '—'} — Pagi!\n\nBerikut ringkasan kemarin dan rencana hari ini untuk bisnis Anda:`,
    MORNING_METRICS: `═══════════════════════════════════\n📊 KINERJA KEMARIN\n═══════════════════════════════════\n\n${metricLines.join('\n')}`,
    MORNING_KONDISI: `═══════════════════════════════════\n🏥 KONDISI BISNIS\n═══════════════════════════════════\n\n${kondisiBisnis}`,
    MORNING_RENCANA: `═══════════════════════════════════\n📋 RENCANA HARI INI\n═══════════════════════════════════\n\n${planLines.join('\n')}`,
    MORNING_FOOTER: `═══════════════════════════════════\n\n💪 Tim Beriklan Agency siap membantu\nbisnis Anda tumbuh!\n\n⚠️ BUTUH KEPUTUSAN DARI ANDA:\n${pendingSection}`,
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// BRIEF-UPGRADE.MD v2 — Client Evening Brief (Upgrade)
// ────────────────────────────────────────────────────────────
function buildUpgradeEveningBrief(client, metrics, actions, template = 'client_evening_upgrade') {
  const today = new Date().toLocaleDateString('id-ID', { day: '2-digit', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });

  const workPlan = Array.isArray(actions?.workPlanRows) ? actions.workPlanRows : [];
  const completionLog = Array.isArray(actions?.completionLog) ? actions.completionLog : [];

  const total = completionLog.length;
  const done = completionLog.filter(c => c.status === 'done').length;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const scoreEmoji = pct >= 80 ? '✅' : pct >= 50 ? '⚠️' : '🔴';

  // Task section
  const taskLines = [];
  if (completionLog.length > 0) {
    const byDiv = {};
    for (const c of completionLog) {
      const d = c.division || 'general';
      if (!byDiv[d]) byDiv[d] = [];
      byDiv[d].push(c);
    }
    const divLabels = { 'google-ads': '📱 Google Ads', 'seo': '📝 SEO & Konten', 'outbound': '📧 Outbound', 'analytics': '📶 Analytics', 'meta-ads': '📘 Meta Ads' };
    for (const [div, tasks] of Object.entries(byDiv)) {
      const label = divLabels[div] || `📋 ${div}`;
      const dDone = tasks.filter(t => t.status === 'done').length;
      const dTotal = tasks.length;
      const dPct = dTotal > 0 ? Math.round((dDone / dTotal) * 100) : 0;
      const bar = '█'.repeat(Math.ceil(dPct / 10)) + '░'.repeat(10 - Math.ceil(dPct / 10));
      taskLines.push(`${label}:`);
      taskLines.push(`   [${bar}] ${dPct}% selesai`);
      for (const t of tasks.slice(0, 3)) {
        const short = (t.task || t.recommendation || '').slice(0, 65);
        if (t.status === 'done') {
          taskLines.push(`   ✅ ${short}`);
          if (t.evidence) {
            const shortEv = String(t.evidence).slice(0, 80);
            taskLines.push(`      → Bukti: ${shortEv}`);
          }
        } else {
          taskLines.push(`   ⏳ ${short}`);
          taskLines.push(`      → Estimasi: besok pagi`);
        }
      }
      taskLines.push('');
    }
  } else {
    taskLines.push('   ⏳ Tim sedang memproses verifikasi pekerjaan.');
    taskLines.push('   Progress akan tersedia di laporan besok.');
    taskLines.push('');
  }

  // Preview besok
  const previewLines = workPlan.length > 0
    ? workPlan.slice(0, 4).map(t => `• ${(t.task || '').slice(0, 80)}`).join('\n')
    : '• Cek performa campaign terbaru\n• Lanjut optimasi yang belum selesai';

  // Summary
  let summary = '';
  if (pct >= 80) summary = `Tim berhasil menyelesaikan sebagian besar pekerjaan. Performa ontem baik. Optimasi akan dilanjutkan besok.`;
  else if (pct >= 50) summary = `Tim menyelesaikan setengah dari pekerjaan. Yang perlu perhatian khusus akan diutamakan besok.`;
  else summary = `Banyak pekerjaan belum selesai. Tim akan evaluasi dan maksimalkan waktu besok.`;

  // Strategy update
  let strategy = `Tim bekerja sesuai rencana. Besok akan difokuskan ke optimasi lanjutan dan preparation.`;
  if (done > 0) {
    strategy = `Tim berhasil menyelesaikan ${done} pekerjaan dengan verifikasi sistem. Besok akan difokuskan ke optimasi lanjutan dan preparation minggu depan.`;
  }

  const vars = {
    EVENING_HEADER: `🌙 ${client?.nama || '—'} — Sore!\n\nBerikut hasil pekerjaan hari ini:`,
    EVENING_TASKS: `═══════════════════════════════════\n✅ PEKERJAAN HARI INI\n═══════════════════════════════════\n\n${taskLines.join('\n')}`,
    EVENING_SCORE: `═══════════════════════════════════\n📊 TOTAL KELANJUTAN: ${pct}%\n═══════════════════════════════════\n\n${done} dari ${total} pekerjaan selesai hari ini.${done < total ? '\nYang masih proses akan dilanjut besok pagi.' : ''}`,
    EVENING_SUMMARY: `Ringkasan: "${summary}"`,
    EVENING_PREVIEW: `═══════════════════════════════════\n🔮 PREVIEW BESOK\n═══════════════════════════════════\n\n${previewLines}`,
    EVENING_STRATEGY: `═══════════════════════════════════\n🎯 STRATEGY UPDATE\n═══════════════════════════════════\n\n${strategy}`,
    EVENING_FOOTER: `═══════════════════════════════════\n\n💪 Tim Beriklan Agency bekerja untuk\nbisnis Anda!\n\n⚠️ BUTUH TINDAKAN DARI ANDA:\n   Tidak ada keputusan mendesak hari ini.`,
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// Calculate overall performance score (1-10)
// ────────────────────────────────────────────────────────────
function calculateScore(metrics, { doneCount = 0 } = {}) {
  let score = 5;

  const spend = Number(metrics?.adsToday?.spend || 0);
  const conv = Number(metrics?.adsToday?.conv ?? metrics?.adsToday?.conversions ?? 0);
  if (spend > 0) {
    if (conv > 0) score += 2;
    else score -= 0.5;
  }

  const users = Number(metrics?.analyticsToday?.users || 0);
  if (users > 0) score += 1;

  const bounceRaw = Number(metrics?.analyticsToday?.bounce_rate || 0);
  const bounce = bounceRaw > 1 ? bounceRaw / 100 : bounceRaw;
  if (bounce > 0 && bounce <= 0.3) score += 1;
  else if (bounce >= 0.7) score -= 0.5;

  const page1 = Number(metrics?.keywordStats?.page1 || 0);
  if (page1 > 0) score += 1;

  if (doneCount > 0) score += 0.6 + (Math.min(doneCount, 3) * 0.2);

  score = Math.min(Math.max(score, 3), 10);
  return score;
}

// ────────────────────────────────────────────────────────────
// Format owner morning brief with all clients
// ────────────────────────────────────────────────────────────
function formatOwnerMorningBrief(clients, metricsMap, template = 'owner_morning_a') {
  const summaries = clients
    .filter(c => metricsMap[c.client_id])
    .slice(0, 5)
    .map(c => {
      const m = metricsMap[c.client_id];
      const conv = Number(m.ads24h?.conv ?? m.ads24h?.conversions ?? 0);
      const cpa = conv > 0
        ? Math.round(Number(m.ads24h?.spend || 0) / conv)
        : 0;
      return `🎯 ${c.nama}: Rp ${formatRp(m.ads24h?.spend || 0)}, ${conv} konversi | ${m.analyticsYesterday?.users || 0} visitor`;
    })
    .join('\n');

  const plans = [
    '✓ Optimasi Google Ads',
    '✓ Perbaikan landing page',
    '✓ Publikasi konten SEO',
  ].join('\n');

  const vars = {
    CLIENTS_SUMMARY: summaries || '—',
    DAILY_PLANS: plans,
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// Format owner evening brief
// ────────────────────────────────────────────────────────────
function formatOwnerEveningBrief(clients, metricsMap, actions, template = 'owner_evening_a') {
  const reports = clients
    .filter(c => metricsMap[c.client_id])
    .slice(0, 5)
    .map(c => {
      const m = metricsMap[c.client_id];
      const conv = Number(m.adsToday?.conv ?? m.adsToday?.conversions ?? 0);
      const cpa = conv > 0
        ? Math.round(Number(m.adsToday?.spend || 0) / conv)
        : 0;
      return `✓ ${c.nama}: Rp ${formatRp(m.adsToday?.spend || 0)} | ${conv} konversi | CPA ${formatRp(cpa)}`;
    })
    .join('\n');

  const totalSpend = clients.reduce((sum, c) => sum + (metricsMap[c.client_id]?.adsToday?.spend || 0), 0);
  const totalConv = clients.reduce((sum, c) => sum + Number(metricsMap[c.client_id]?.adsToday?.conv ?? metricsMap[c.client_id]?.adsToday?.conversions ?? 0), 0);

  const completed = [
    '• Optimasi bid Google Ads',
    '• Audit landing page',
    '• 2 artikel SEO dipublis',
  ].join('\n');

  const score = calculateScore(metricsMap[clients[0]?.client_id] || {});

  const vars = {
    CLIENTS_REPORT: reports || '—',
    TOTAL_SPEND: formatRp(totalSpend),
    TOTAL_CONV: totalConv,
    COMPLETED_TASKS: completed,
    OVERALL_SCORE: score.toFixed(1),
    SENTIMENT: getSentiment(score),
    TOMORROW_PLAN: 'Scale successful campaigns',
  };

  return substituteTemplate(templates[template], vars);
}

// ────────────────────────────────────────────────────────────
// Format degradation alert
// ────────────────────────────────────────────────────────────
function formatDegradationAlert(action, metricBefore, metricAfter) {
  const delta = metricAfter - metricBefore;
  const deltaPct = ((delta / Math.abs(metricBefore || 1)) * 100).toFixed(1);
  const worse = String(metricBefore).includes('CPA') || String(metricBefore).includes('bounce') 
    ? delta > 0 : delta < 0;

  const vars = {
    ACTION_NAME: action.action_area || '—',
    WORKER_NAME: action.delegated_worker || '—',
    CLIENT_NAME: action.client_id || '—',
    METRIC_NAME: action.primary_metric || '—',
    METRIC_BEFORE: metricBefore.toFixed(2),
    METRIC_AFTER: metricAfter.toFixed(2),
    DELTA_PCT: (worse ? '+' : '') + deltaPct,
  };

  return substituteTemplate(templates.alert_degraded, vars);
}

module.exports = {
  templates,
  formatRp,
  formatRpShort,
  formatPct,
  formatDuration,
  getSentiment,
  substituteTemplate,
  formatQueueActionLines,
  buildMetricLines,
  formatClientMorningBrief,
  formatClientEveningBrief,
  calculateScore,
  formatOwnerMorningBrief,
  formatOwnerEveningBrief,
  formatDegradationAlert,
  buildUpgradeMorningBrief,
  buildUpgradeEveningBrief,
};
