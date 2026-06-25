#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();
const { logNotification, NOTIF_TYPES, LEVELS } = require('./ads-notification-logger');
const { updateWorkerStatus } = require('./shared/worker-status');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const GOOGLE_ADS_PLATFORMS = new Set(['google_ads', 'google-ads', 'googleads']);

function openDb() {
    return new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function closeDb(db) {
    return new Promise((resolve) => db.close(() => resolve()));
}

function toNumber(value, fallback = 0) {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
}

function safeDivide(num, den) {
    const numerator = toNumber(num, 0);
    const denominator = toNumber(den, 0);
    if (denominator <= 0) return 0;
    return numerator / denominator;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, toNumber(value, min)));
}

function normalizeText(value, maxLen = 200) {
    return String(value || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, Math.max(1, Number(maxLen || 200)));
}

function normalizeToken(value, maxLen = 80) {
    return normalizeText(value, maxLen)
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, Math.max(1, Number(maxLen || 80)));
}

function parseJsonSafe(raw, fallback = {}) {
    try {
        if (raw === null || raw === undefined || raw === '') return fallback;
        const parsed = JSON.parse(raw);
        if (parsed === null || parsed === undefined) return fallback;
        return parsed;
    } catch (_) {
        return fallback;
    }
}

function parseJsonArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (raw === null || raw === undefined) return [];
    const text = String(raw || '').trim();
    if (!text) return [];
    try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return text
            .split(',')
            .map((item) => String(item || '').trim())
            .filter(Boolean);
    }
}

function hasGoogleAdsService(layananRaw) {
    const items = parseJsonArray(layananRaw).map((item) => String(item || '').toLowerCase().trim());
    if (items.some((item) => ['google-ads', 'google_ads', 'googleads'].includes(item))) return true;

    const text = String(layananRaw || '').toLowerCase();
    if (!text) return false;
    return text.includes('google-ads') || text.includes('google_ads') || text.includes('google ads');
}

function buildCampaignKey(campaignId, campaignName) {
    const id = normalizeText(campaignId, 120);
    if (id) return id;
    const byName = normalizeToken(campaignName, 80);
    return byName ? `name:${byName}` : 'name:unknown';
}

function statusFromScore(score) {
    const value = toNumber(score, 50);
    if (value >= 80) return 'healthy';
    if (value >= 60) return 'warning';
    return 'critical';
}

function makeDimension(score, status, detail) {
    return {
        score: Math.round(clamp(score, 0, 100)),
        status,
        detail: normalizeText(detail, 260),
    };
}

function unknownDimension(detail) {
    return makeDimension(50, 'unknown', detail);
}

function toPctText(value, digits = 2) {
    const pct = toNumber(value, 0) * 100;
    return `${pct.toFixed(digits)}%`;
}

function median(values = []) {
    const nums = values
        .map((v) => toNumber(v, NaN))
        .filter((v) => Number.isFinite(v))
        .sort((a, b) => a - b);

    if (nums.length === 0) return 0;
    const mid = Math.floor(nums.length / 2);
    if (nums.length % 2 === 0) return (nums[mid - 1] + nums[mid]) / 2;
    return nums[mid];
}

function resolveTargetCpa(clientRow = {}, dnaRow = {}, fallbackTargetCpa = 50000) {
    const dnaTarget = toNumber(dnaRow.target_cpa, 0);
    if (dnaTarget > 0) return dnaTarget;

    const profileTarget = toNumber(clientRow.target_cpa, 0);
    if (profileTarget > 0) return profileTarget;

    const kpi = parseJsonSafe(clientRow.kpi_targets, {});
    const directCandidates = [kpi.target_cpa, kpi.cpa, kpi.ads_target_cpa];
    for (const candidate of directCandidates) {
        const n = toNumber(candidate, 0);
        if (n > 0) return n;
    }

    const adsNode = (kpi && typeof kpi === 'object') ? (kpi.google_ads || kpi.ads || null) : null;
    if (adsNode && typeof adsNode === 'object') {
        const nestedCandidates = [adsNode.target_cpa, adsNode.cpa, adsNode.ads_target_cpa];
        for (const candidate of nestedCandidates) {
            const n = toNumber(candidate, 0);
            if (n > 0) return n;
        }
    }

    return Math.max(1, toNumber(fallbackTargetCpa, 50000));
}

function deriveBenchmarks(campaignRows = []) {
    const totalImpressions = campaignRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.impressions, 0)), 0);
    const totalClicks = campaignRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.clicks, 0)), 0);
    const totalConversions = campaignRows.reduce((sum, row) => sum + Math.max(0, toNumber(row.conversions, 0)), 0);

    const ctr = safeDivide(totalClicks, totalImpressions);
    const cvr = safeDivide(totalConversions, totalClicks);

    return {
        ctrBenchmark: clamp(ctr || 0.03, 0.015, 0.05),
        cvrBenchmark: clamp(cvr || 0.03, 0.01, 0.08),
    };
}

function evaluateImpressionShare(metrics, competitorSummary) {
    const impressions = Math.max(0, toNumber(metrics.impressions, 0));
    let score = 0;
    let detail = '';

    if (impressions <= 0) {
        score = 20;
        detail = 'Impressions 0, campaign tidak mendapatkan distribusi.';
    } else if (impressions < 1000) {
        score = 58;
        detail = `Impressions ${impressions}, coverage masih rendah.`;
    } else if (impressions < 5000) {
        score = 70;
        detail = `Impressions ${impressions}, coverage cukup namun belum dominan.`;
    } else {
        score = 86;
        detail = `Impressions ${impressions}, coverage kuat.`;
    }

    if (competitorSummary) {
        const ourPos = toNumber(competitorSummary.avg_our_position, 0);
        const compPos = toNumber(competitorSummary.avg_comp_position, 0);
        if (ourPos > 0 && compPos > 0 && ourPos > compPos) {
            score -= 12;
            detail += ` Posisi rata-rata (${ourPos.toFixed(1)}) tertinggal dari kompetitor (${compPos.toFixed(1)}).`;
        }
    }

    const finalScore = clamp(score, 0, 100);
    return makeDimension(finalScore, statusFromScore(finalScore), detail);
}

function evaluateClickRate(metrics) {
    const impressions = Math.max(0, toNumber(metrics.impressions, 0));
    const ctr = toNumber(metrics.ctr, 0);
    const benchmark = Math.max(0.01, toNumber(metrics.ctrBenchmark, 0.03));

    if (impressions < 150) {
        return unknownDimension(`Sample impressions ${impressions} terlalu kecil untuk menilai CTR.`);
    }

    let score = 0;
    if (ctr >= benchmark) {
        score = clamp(82 + ((ctr - benchmark) / benchmark) * 12, 82, 96);
    } else if (ctr >= benchmark * 0.6) {
        score = clamp(62 - ((benchmark - ctr) / benchmark) * 10, 58, 74);
    } else {
        score = clamp(30 + (ctr / benchmark) * 25, 20, 55);
    }

    const detail = `CTR ${toPctText(ctr)} vs benchmark ${toPctText(benchmark)}.`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateConversionRate(metrics) {
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cvr = toNumber(metrics.cvr, 0);
    const benchmark = Math.max(0.005, toNumber(metrics.cvrBenchmark, 0.03));

    if (clicks < 10) {
        return unknownDimension(`Sample clicks ${clicks} terlalu kecil untuk menilai CVR.`);
    }

    let score = 0;
    if (conversions <= 0 && clicks >= 20) {
        score = 22;
    } else if (cvr >= benchmark) {
        score = clamp(84 + ((cvr - benchmark) / benchmark) * 10, 84, 97);
    } else if (cvr >= benchmark * 0.5) {
        score = clamp(60 - ((benchmark - cvr) / benchmark) * 8, 54, 72);
    } else {
        score = clamp(28 + (cvr / benchmark) * 24, 20, 54);
    }

    const detail = `CVR ${toPctText(cvr)} dari ${clicks} clicks (benchmark ${toPctText(benchmark)}).`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateCostEfficiency(metrics) {
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cpa = toNumber(metrics.cpa, 0);
    const targetCpa = Math.max(1, toNumber(metrics.targetCpa, 50000));

    if (clicks < 10 && conversions <= 0) {
        return unknownDimension(`Clicks ${clicks} masih rendah untuk evaluasi CPA.`);
    }

    if (conversions <= 0 || cpa <= 0) {
        const score = 42;
        return makeDimension(score, statusFromScore(score), `Belum ada konversi stabil; CPA efektif belum terbentuk (target Rp ${Math.round(targetCpa)}).`);
    }

    const ratio = cpa / targetCpa;
    let score = 0;
    if (ratio <= 1.0) {
        score = clamp(85 + (1 - ratio) * 10, 85, 96);
    } else if (ratio <= 1.3) {
        score = clamp(76 - (ratio - 1.0) * 50, 60, 76);
    } else {
        score = clamp(52 - (ratio - 1.3) * 35, 18, 59);
    }

    const detail = `CPA Rp ${Math.round(cpa)} vs target Rp ${Math.round(targetCpa)} (ratio ${ratio.toFixed(2)}x).`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateBudgetUtilization(metrics) {
    const dailyBudget = Math.max(0, toNumber(metrics.dailyBudget, 0));
    const spend = Math.max(0, toNumber(metrics.spend, 0));
    const impressions = Math.max(0, toNumber(metrics.impressions, 0));
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));

    if (dailyBudget <= 0) {
        if (impressions >= 2000 && clicks < 10) {
            return makeDimension(58, 'warning', `Budget target belum diset; distribusi tinggi tapi klik rendah (${clicks}/${impressions}).`);
        }
        return unknownDimension('Daily budget belum tersedia di profile, gunakan review manual pacing.');
    }

    const spendRatio = safeDivide(spend, dailyBudget);
    let score = 0;
    let detail = '';

    if (spendRatio < 0.35 && impressions > 500) {
        score = 60;
        detail = `Spend Rp ${Math.round(spend)} terlihat underspend terhadap daily budget Rp ${Math.round(dailyBudget)}.`;
    } else if (spendRatio > 1.5) {
        score = 62;
        detail = `Spend Rp ${Math.round(spend)} jauh di atas daily budget Rp ${Math.round(dailyBudget)} (cek pacing).`;
    } else {
        score = 82;
        detail = `Spend Rp ${Math.round(spend)} berada di kisaran pacing budget Rp ${Math.round(dailyBudget)}.`;
    }

    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateBidCompetitiveness(metrics, competitorSummary) {
    if (!competitorSummary) {
        return unknownDimension('Data kompetitor belum tersedia, bid competitiveness perlu baseline mingguan.');
    }

    const ourPos = toNumber(competitorSummary.avg_our_position, 0);
    const compPos = toNumber(competitorSummary.avg_comp_position, 0);
    const theyWin = Math.max(0, toNumber(competitorSummary.keywords_they_win, 0));
    const weWin = Math.max(0, toNumber(competitorSummary.keywords_we_win, 0));

    if (ourPos <= 0 || compPos <= 0) {
        return unknownDimension('Posisi kompetitor belum lengkap untuk evaluasi bid competitiveness.');
    }

    const gap = ourPos - compPos;
    let score = 0;
    if (gap <= 0 && weWin >= theyWin) {
        score = 84;
    } else if (gap <= 1.5) {
        score = 66;
    } else {
        score = 36;
    }

    const detail = `Avg posisi kita ${ourPos.toFixed(1)} vs kompetitor ${compPos.toFixed(1)} (we_win=${weWin}, they_win=${theyWin}).`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateKeywordQuality(metrics) {
    const search = metrics.searchSummary;
    if (!search || toNumber(search.impressions, 0) <= 0) {
        return unknownDimension('Search term snapshot belum cukup untuk evaluasi kualitas keyword.');
    }

    const totalImpr = Math.max(0, toNumber(search.impressions, 0));
    const overallCtr = safeDivide(toNumber(search.clicks, 0), totalImpr);
    const broadImpr = Math.max(0, toNumber(search.broad_impressions, 0));
    const broadClicks = Math.max(0, toNumber(search.broad_clicks, 0));
    const broadCtr = safeDivide(broadClicks, broadImpr);
    const broadRatio = safeDivide(broadImpr, totalImpr);
    const wasteTerms = Math.max(0, toNumber(search.waste_terms, 0));

    let score = 0;
    if (wasteTerms >= 3 || (broadRatio > 0.45 && broadCtr < overallCtr * 0.6)) {
        score = 34;
    } else if (overallCtr >= metrics.ctrBenchmark * 0.8) {
        score = 82;
    } else {
        score = 62;
    }

    const detail = `Search terms CTR ${toPctText(overallCtr)}, broad ratio ${toPctText(broadRatio)}, waste_terms ${wasteTerms}.`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateNegativeSaturation(metrics) {
    const search = metrics.searchSummary;
    if (!search || toNumber(search.impressions, 0) <= 0) {
        return unknownDimension('Belum ada sinyal search terms untuk menilai saturasi negative keywords.');
    }

    const wasteTerms = Math.max(0, toNumber(search.waste_terms, 0));
    const score = wasteTerms === 0 ? 84 : wasteTerms <= 2 ? 62 : 30;
    const detail = `Waste terms tanpa konversi: ${wasteTerms}.`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateAudienceRelevance(metrics) {
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cvr = toNumber(metrics.cvr, 0);

    if (clicks < 10) {
        return unknownDimension(`Clicks ${clicks} terlalu kecil untuk menilai audience relevance.`);
    }

    let score = 0;
    if (conversions <= 0 && clicks >= 30) {
        score = 24;
    } else if (cvr >= metrics.cvrBenchmark * 0.9) {
        score = 82;
    } else {
        score = 58;
    }

    const detail = `Audience proxy berdasarkan CVR ${toPctText(cvr)} dan volume clicks ${clicks}.`;
    return makeDimension(score, statusFromScore(score), detail);
}

function evaluateLandingPageMatch(metrics) {
    const finalUrl = normalizeText(metrics.finalUrl, 300);
    const clicks = Math.max(0, toNumber(metrics.clicks, 0));
    const conversions = Math.max(0, toNumber(metrics.conversions, 0));
    const cvr = toNumber(metrics.cvr, 0);

    if (!finalUrl) {
        return makeDimension(34, 'critical', 'Final URL tidak tersedia pada snapshot; validasi LP wajib.');
    }

    const urlLower = finalUrl.toLowerCase();
    let score = 0;

    if (clicks >= 20 && conversions <= 0) {
        score = 28;
    } else if ((urlLower.includes('/blog') || urlLower.includes('/artikel')) && clicks >= 20 && conversions <= 1) {
        score = 44;
    } else if (cvr >= metrics.cvrBenchmark * 0.9) {
        score = 82;
    } else if (cvr >= metrics.cvrBenchmark * 0.5) {
        score = 62;
    } else {
        score = 42;
    }

    const detail = `LP ${finalUrl.slice(0, 80)} | clicks ${clicks}, conversions ${conversions}, CVR ${toPctText(cvr)}.`;
    return makeDimension(score, statusFromScore(score), detail);
}

function buildIssuesAndPrescriptions(metrics, dimensions) {
    const issues = [];
    const prescriptions = [];
    const seenPrescription = new Set();

    function addIssue({ dimension, severity, symptom, rootCause, evidence, confidence }) {
        issues.push({
            dimension,
            severity,
            symptom: normalizeText(symptom, 220),
            root_cause: normalizeText(rootCause, 260),
            evidence: normalizeText(evidence, 320),
            confidence: Number(clamp(confidence, 0, 1).toFixed(2)),
        });
    }

    function addPrescription({ priority, actionArea, action, expectedImpact, effort, risk, approvalNeeded }) {
        const key = `${actionArea}::${action}`;
        if (seenPrescription.has(key)) return;
        seenPrescription.add(key);
        prescriptions.push({
            priority,
            action_area: actionArea,
            action,
            expected_impact: normalizeText(expectedImpact, 220),
            effort,
            risk,
            approval_needed: Boolean(approvalNeeded),
        });
    }

    if (metrics.impressions > 1000 && metrics.clicks <= 0) {
        addIssue({
            dimension: 'click_rate',
            severity: 'critical',
            symptom: `Impressions ${metrics.impressions} tetapi clicks 0.`,
            rootCause: 'Bid terlalu rendah atau relevansi iklan rendah.',
            evidence: `CTR ${toPctText(metrics.ctr)} dengan benchmark ${toPctText(metrics.ctrBenchmark)}.`,
            confidence: 0.86,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'bid_strategy',
            action: 'Naikkan bid 10-20% pada keyword inti yang dilindungi.',
            expectedImpact: 'Meningkatkan ad rank dan peluang klik pada slot utama.',
            effort: 'low',
            risk: 'medium',
            approvalNeeded: true,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'ad_creative',
            action: 'Uji 3 headline baru dengan CTA lebih tegas.',
            expectedImpact: 'CTR meningkat menuju benchmark campaign.',
            effort: 'medium',
            risk: 'low',
            approvalNeeded: true,
        });
    }

    if (metrics.clicks >= 10 && metrics.conversions <= 0) {
        addIssue({
            dimension: 'conversion_rate',
            severity: 'critical',
            symptom: `Clicks ${metrics.clicks} tetapi conversions 0.`,
            rootCause: 'Kemungkinan mismatch landing page, tracking, atau audience intent.',
            evidence: `Final URL ${metrics.finalUrl || 'n/a'} | CVR ${toPctText(metrics.cvr)}.`,
            confidence: 0.82,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'landing_page',
            action: 'Audit landing page: kecepatan, CTA above-the-fold, trust signal.',
            expectedImpact: 'Mengurangi bounce dan membuka conversion path.',
            effort: 'medium',
            risk: 'low',
            approvalNeeded: true,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'tracking',
            action: 'Verifikasi conversion tracking GA4/Google Ads/GTM.',
            expectedImpact: 'Memastikan atribusi konversi akurat sebelum scaling.',
            effort: 'low',
            risk: 'low',
            approvalNeeded: true,
        });
        addPrescription({
            priority: 'medium',
            actionArea: 'audience',
            action: 'Persempit audience ke intent tinggi dan exclusion low-intent.',
            expectedImpact: 'Meningkatkan kualitas traffic klik.',
            effort: 'medium',
            risk: 'medium',
            approvalNeeded: true,
        });
    }

    if (metrics.conversions > 0 && metrics.cpa > metrics.targetCpa * 1.3) {
        addIssue({
            dimension: 'cost_efficiency',
            severity: 'warning',
            symptom: `CPA Rp ${Math.round(metrics.cpa)} di atas target Rp ${Math.round(metrics.targetCpa)}.`,
            rootCause: 'Term boros atau bid pressure pada jam/lokasi kurang efisien.',
            evidence: `Ratio CPA ${safeDivide(metrics.cpa, metrics.targetCpa).toFixed(2)}x target.`,
            confidence: 0.79,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'keyword_optimization',
            action: 'Tambahkan negative keywords dari term boros tanpa konversi.',
            expectedImpact: 'Menurunkan spend waste dan memperbaiki CPA.',
            effort: 'low',
            risk: 'low',
            approvalNeeded: false,
        });
        addPrescription({
            priority: 'medium',
            actionArea: 'dayparting',
            action: 'Kurangi bid pada jam ber-CPA tinggi, boost jam performa terbaik.',
            expectedImpact: 'Efisiensi biaya meningkat tanpa kehilangan volume utama.',
            effort: 'medium',
            risk: 'medium',
            approvalNeeded: true,
        });
    }

    if (metrics.searchSummary && toNumber(metrics.searchSummary.waste_terms, 0) >= 3) {
        addIssue({
            dimension: 'negative_saturation',
            severity: 'warning',
            symptom: `Waste terms >= ${toNumber(metrics.searchSummary.waste_terms, 0)}.`,
            rootCause: 'Negative keyword list belum menutup intent irrelevan.',
            evidence: `Search terms boros terdeteksi dari snapshot harian.`,
            confidence: 0.77,
        });
        addPrescription({
            priority: 'high',
            actionArea: 'keyword_optimization',
            action: 'Review term report dan tambah negative list kategori low-intent.',
            expectedImpact: 'Mengurangi klik tidak relevan dan memperbaiki kualitas traffic.',
            effort: 'low',
            risk: 'low',
            approvalNeeded: false,
        });
    }

    const problematicDimensions = Object.entries(dimensions)
        .filter(([, d]) => d.status === 'critical' || d.status === 'warning')
        .sort((a, b) => toNumber(a[1].score, 0) - toNumber(b[1].score, 0));

    if (issues.length === 0 && problematicDimensions.length > 0) {
        const [worstName, worstDim] = problematicDimensions[0];
        addIssue({
            dimension: worstName,
            severity: worstDim.status === 'critical' ? 'critical' : 'warning',
            symptom: worstDim.detail,
            rootCause: 'Perlu investigasi lanjutan berdasarkan dimensi terlemah.',
            evidence: `Score dimensi ${worstName} = ${worstDim.score}.`,
            confidence: 0.6,
        });
        addPrescription({
            priority: 'medium',
            actionArea: 'manual_review',
            action: `Lakukan review manual untuk dimensi ${worstName} sebelum scaling.`,
            expectedImpact: 'Menghindari keputusan scaling pada sinyal yang belum sehat.',
            effort: 'medium',
            risk: 'low',
            approvalNeeded: true,
        });
    }

    return { issues, prescriptions };
}

function computeOverall(dimensions = {}) {
    const items = Object.values(dimensions);
    if (items.length === 0) {
        return { score: 0, status: 'unknown' };
    }

    const score = Math.round(items.reduce((sum, item) => sum + toNumber(item.score, 0), 0) / items.length);
    const criticalCount = items.filter((item) => item.status === 'critical').length;
    const warningCount = items.filter((item) => item.status === 'warning').length;
    const unknownCount = items.filter((item) => item.status === 'unknown').length;

    let status = 'healthy';
    if (unknownCount === items.length) {
        status = 'unknown';
    } else if (criticalCount >= 2 || score < 55) {
        status = 'critical';
    } else if (criticalCount >= 1 || warningCount >= 2 || score < 75) {
        status = 'warning';
    }

    return { score, status };
}

function buildCorrelationTexts(metrics, competitorSummary, hasGscSnapshots, hasGa4Snapshots) {
    const competitiveCorrelation = competitorSummary
        ? `Kompetitor ${competitorSummary.competitor_domain || 'unknown'}: avg posisi kita ${toNumber(competitorSummary.avg_our_position, 0).toFixed(1)} vs mereka ${toNumber(competitorSummary.avg_comp_position, 0).toFixed(1)}.`
        : 'Data competitor metrics belum tersedia untuk campaign ini.';

    const gscCorrelation = hasGscSnapshots
        ? 'GSC snapshot tersedia, korelasi query dapat dianalisis di fase lanjutan.'
        : 'Sumber GSC snapshot belum tersedia di DB saat run ini.';

    const ga4Correlation = hasGa4Snapshots
        ? 'GA4 snapshot tersedia, korelasi bounce/session dapat dianalisis di fase lanjutan.'
        : 'Sumber GA4 snapshot belum tersedia di DB saat run ini.';

    if (metrics.clicks >= 20 && metrics.conversions <= 0) {
        return {
            gscCorrelation,
            ga4Correlation,
            competitiveCorrelation,
        };
    }

    return {
        gscCorrelation,
        ga4Correlation,
        competitiveCorrelation,
    };
}

async function tableExists(db, tableName) {
    const row = await dbGet(
        db,
        `SELECT 1 AS ok FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
        [tableName]
    );
    return Boolean(row && row.ok === 1);
}

async function ensureDiagnosisTable(db) {
    await dbRun(
        db,
        `CREATE TABLE IF NOT EXISTS campaign_diagnosis (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            campaign_id TEXT NOT NULL,
            campaign_name TEXT,
            diagnosed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
            data_range_from DATE,
            data_range_to DATE,
            overall_score INTEGER,
            overall_status TEXT,
            dimensions_json TEXT,
            issues_json TEXT,
            prescriptions_json TEXT,
            gsc_correlation TEXT,
            ga4_correlation TEXT,
            competitive_correlation TEXT,
            diagnosis_version TEXT DEFAULT 'v1',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY(client_id) REFERENCES clients(client_id)
        )`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_diagnosis_client_campaign_time
         ON campaign_diagnosis(client_id, campaign_id, diagnosed_at DESC)`
    );

    await dbRun(
        db,
        `CREATE INDEX IF NOT EXISTS idx_campaign_diagnosis_status_time
         ON campaign_diagnosis(overall_status, diagnosed_at DESC)`
    );
}

async function collectCampaignRows(db, clientId, lookbackDays) {
    const rows = await dbAll(
        db,
        `SELECT
            client_id,
            campaign_id,
            campaign_name,
            platform,
            timestamp,
            impressions,
            clicks,
            spend,
            conversions,
            cpa,
            campaign_status,
            final_url
         FROM ads_snapshots
         WHERE client_id = ?
           AND LOWER(COALESCE(platform, '')) IN ('google_ads', 'google-ads', 'googleads')
           AND datetime(timestamp) >= datetime('now', ?)
         ORDER BY datetime(timestamp) DESC`,
        [clientId, `-${lookbackDays} day`]
    );

    const grouped = new Map();
    for (const row of rows) {
        const key = buildCampaignKey(row.campaign_id, row.campaign_name);
        if (!grouped.has(key)) {
            grouped.set(key, {
                campaignKey: key,
                campaignId: normalizeText(row.campaign_id, 120) || key,
                campaignName: normalizeText(row.campaign_name, 220) || key,
                latestRow: row,
                sampleCount: 0,
            });
        }
        const bucket = grouped.get(key);
        bucket.sampleCount += 1;
    }

    return [...grouped.values()];
}

async function collectDnaMap(db, clientId) {
    const rows = await dbAll(
        db,
        `SELECT
            client_id,
            campaign_id,
            campaign_name,
            target_cpa,
            impressions_total,
            clicks_total,
            spend_total,
            conversions_total,
            ctr,
            cvr,
            cpa,
            top_final_url,
            signal_quality,
            dna_signature,
            performance_bucket
         FROM campaign_dna
         WHERE client_id = ?`,
        [clientId]
    );

    const map = new Map();
    for (const row of rows) {
        const key = buildCampaignKey(row.campaign_id, row.campaign_name);
        map.set(key, row);
    }
    return map;
}

async function collectSearchSummaryMap(db, clientId, lookbackDays) {
    const rows = await dbAll(
        db,
        `SELECT
            COALESCE(NULLIF(TRIM(campaign_id), ''), '') AS campaign_id,
            COALESCE(NULLIF(TRIM(campaign_name), ''), '') AS campaign_name,
            SUM(COALESCE(impressions, 0)) AS impressions,
            SUM(COALESCE(clicks, 0)) AS clicks,
            SUM(COALESCE(spend, 0)) AS spend,
            SUM(COALESCE(conversions, 0)) AS conversions,
            SUM(CASE WHEN LOWER(COALESCE(match_type, '')) = 'broad' THEN COALESCE(impressions, 0) ELSE 0 END) AS broad_impressions,
            SUM(CASE WHEN LOWER(COALESCE(match_type, '')) = 'broad' THEN COALESCE(clicks, 0) ELSE 0 END) AS broad_clicks,
            SUM(CASE WHEN COALESCE(conversions, 0) <= 0 AND COALESCE(spend, 0) >= 50000 THEN 1 ELSE 0 END) AS waste_terms
         FROM ads_search_terms
         WHERE client_id = ?
           AND datetime(timestamp) >= datetime('now', ?)
         GROUP BY COALESCE(NULLIF(TRIM(campaign_id), ''), ''), COALESCE(NULLIF(TRIM(campaign_name), ''), '')`,
        [clientId, `-${lookbackDays} day`]
    );

    const map = new Map();
    for (const row of rows) {
        const key = buildCampaignKey(row.campaign_id, row.campaign_name);
        map.set(key, row);
    }
    return map;
}

async function collectLatestCompetitorSummary(db, clientId) {
    return dbGet(
        db,
        `SELECT
            competitor_domain,
            metric_date,
            avg_our_position,
            avg_comp_position,
            keywords_we_win,
            keywords_they_win,
            keyword_overlap,
            opportunity_score
         FROM competitor_metrics
         WHERE client_id = ?
         ORDER BY date(metric_date) DESC, datetime(created_at) DESC
         LIMIT 1`,
        [clientId]
    );
}

function buildMetrics(clientRow, campaignEntry, dnaRow, searchSummary, benchmarks, fallbackTargetCpa) {
    const latest = campaignEntry.latestRow || {};

    const latestImpressions = Math.max(0, toNumber(latest.impressions, 0));
    const latestClicks = Math.max(0, toNumber(latest.clicks, 0));
    const latestSpend = Math.max(0, toNumber(latest.spend, 0));
    const latestConversions = Math.max(0, toNumber(latest.conversions, 0));

    const dnaImpressions = Math.max(0, toNumber(dnaRow?.impressions_total, 0));
    const dnaClicks = Math.max(0, toNumber(dnaRow?.clicks_total, 0));
    const dnaSpend = Math.max(0, toNumber(dnaRow?.spend_total, 0));
    const dnaConversions = Math.max(0, toNumber(dnaRow?.conversions_total, 0));

    const impressions = Math.max(latestImpressions, dnaImpressions);
    const clicks = Math.max(latestClicks, dnaClicks);
    const spend = Math.max(latestSpend, dnaSpend);
    const conversions = Math.max(latestConversions, dnaConversions);

    const ctr = safeDivide(clicks, impressions);
    const cvr = safeDivide(conversions, clicks);

    const cpaFromSignals = conversions > 0 ? safeDivide(spend, conversions) : 0;
    const cpa = cpaFromSignals > 0
        ? cpaFromSignals
        : Math.max(0, toNumber(latest.cpa, 0), toNumber(dnaRow?.cpa, 0));

    const targetCpa = resolveTargetCpa(clientRow, dnaRow || {}, fallbackTargetCpa);

    return {
        campaignId: campaignEntry.campaignId,
        campaignName: campaignEntry.campaignName,
        campaignStatus: normalizeText(latest.campaign_status, 80) || normalizeText(dnaRow?.performance_bucket, 40) || 'unknown',
        sampleCount: campaignEntry.sampleCount,
        impressions,
        clicks,
        spend,
        conversions,
        ctr,
        cvr,
        cpa,
        targetCpa,
        dailyBudget: toNumber(clientRow.daily_budget, 0),
        finalUrl: normalizeText(latest.final_url, 300) || normalizeText(dnaRow?.top_final_url, 300) || '',
        ctrBenchmark: benchmarks.ctrBenchmark,
        cvrBenchmark: benchmarks.cvrBenchmark,
        searchSummary: searchSummary || null,
    };
}

function evaluateDimensions(metrics, competitorSummary) {
    return {
        impression_share: evaluateImpressionShare(metrics, competitorSummary),
        click_rate: evaluateClickRate(metrics),
        conversion_rate: evaluateConversionRate(metrics),
        cost_efficiency: evaluateCostEfficiency(metrics),
        budget_utilization: evaluateBudgetUtilization(metrics),
        bid_competitiveness: evaluateBidCompetitiveness(metrics, competitorSummary),
        keyword_quality: evaluateKeywordQuality(metrics),
        negative_saturation: evaluateNegativeSaturation(metrics),
        audience_relevance: evaluateAudienceRelevance(metrics),
        landing_page_match: evaluateLandingPageMatch(metrics),
    };
}

async function runCampaignDiagnosis(options = {}) {
    const db = openDb();
    const lookbackDays = Math.max(1, Math.min(30, toNumber(options.lookbackDays, 7)));
    const dryRun = Boolean(options.dryRun);

    try {
        await ensureDiagnosisTable(db);

        const hasGscSnapshots = await tableExists(db, 'gsc_snapshots');
        const hasGa4Snapshots = await tableExists(db, 'ga4_snapshots');

        const whereClient = options.clientId ? 'AND c.client_id = ?' : '';
        const params = options.clientId ? [String(options.clientId).trim()] : [];

        const clients = await dbAll(
            db,
            `SELECT
                c.client_id,
                c.nama,
                c.layanan,
                c.kpi_targets,
                COALESCE(cap.target_cpa, 0) AS target_cpa,
                COALESCE(cap.daily_budget, 0) AS daily_budget
             FROM clients c
             LEFT JOIN client_ads_profile cap ON cap.client_id = c.client_id
             WHERE c.status IN ('active', 'pending-data') ${whereClient}
             ORDER BY c.client_id`,
            params
        );

        const googleAdsClients = clients.filter((client) => hasGoogleAdsService(client.layanan));

        const now = new Date();
        const diagnosedAt = now.toISOString();
        const rangeTo = diagnosedAt.slice(0, 10);
        const rangeFromDate = new Date(now.getTime() - (lookbackDays * 24 * 60 * 60 * 1000));
        const rangeFrom = rangeFromDate.toISOString().slice(0, 10);

        const summary = {
            dryRun,
            lookbackDays,
            clientsScanned: clients.length,
            clientsWithGoogleAds: googleAdsClients.length,
            clientsProcessed: 0,
            clientsSkippedNoCampaign: 0,
            campaignsDiagnosed: 0,
            rowsWritten: 0,
            generatedAt: diagnosedAt,
            details: [],
        };

        for (const client of googleAdsClients) {
            const clientId = String(client.client_id || '').trim();
            if (!clientId) continue;

            const campaignEntries = await collectCampaignRows(db, clientId, lookbackDays);
            if (campaignEntries.length === 0) {
                summary.clientsSkippedNoCampaign += 1;
                summary.details.push({
                    clientId,
                    clientName: client.nama || null,
                    campaigns: 0,
                    rowsWritten: 0,
                    skipped: true,
                    reason: 'no_ads_campaign_snapshots',
                });
                continue;
            }

            const dnaMap = await collectDnaMap(db, clientId);
            const searchSummaryMap = await collectSearchSummaryMap(db, clientId, lookbackDays);
            const competitorSummary = await collectLatestCompetitorSummary(db, clientId);

            const benchmarkRows = campaignEntries.map((entry) => {
                const row = entry.latestRow || {};
                const dna = dnaMap.get(entry.campaignKey);
                return {
                    impressions: Math.max(toNumber(row.impressions, 0), toNumber(dna?.impressions_total, 0)),
                    clicks: Math.max(toNumber(row.clicks, 0), toNumber(dna?.clicks_total, 0)),
                    conversions: Math.max(toNumber(row.conversions, 0), toNumber(dna?.conversions_total, 0)),
                };
            });

            const benchmarks = deriveBenchmarks(benchmarkRows);
            const fallbackTargetCpa = median(
                campaignEntries
                    .map((entry) => {
                        const dna = dnaMap.get(entry.campaignKey);
                        const row = entry.latestRow || {};
                        const spend = Math.max(toNumber(row.spend, 0), toNumber(dna?.spend_total, 0));
                        const conv = Math.max(toNumber(row.conversions, 0), toNumber(dna?.conversions_total, 0));
                        const cpa = conv > 0 ? safeDivide(spend, conv) : toNumber(row.cpa, 0);
                        return cpa > 0 ? cpa : null;
                    })
                    .filter((v) => v !== null)
            ) || 50000;

            let writtenForClient = 0;
            let diagnosedForClient = 0;
            let warningOrCriticalCount = 0;

            for (const campaignEntry of campaignEntries) {
                const dnaRow = dnaMap.get(campaignEntry.campaignKey) || null;
                const searchSummary = searchSummaryMap.get(campaignEntry.campaignKey) || null;

                const metrics = buildMetrics(client, campaignEntry, dnaRow, searchSummary, benchmarks, fallbackTargetCpa);
                const dimensions = evaluateDimensions(metrics, competitorSummary);
                const { score, status } = computeOverall(dimensions);
                const { issues, prescriptions } = buildIssuesAndPrescriptions(metrics, dimensions);

                if ((status === 'warning' || status === 'critical') && (issues.length > 0 && prescriptions.length > 0)) {
                    warningOrCriticalCount += 1;
                }

                const correlations = buildCorrelationTexts(metrics, competitorSummary, hasGscSnapshots, hasGa4Snapshots);

                if (!dryRun) {
                    await dbRun(
                        db,
                        `INSERT INTO campaign_diagnosis (
                            client_id,
                            campaign_id,
                            campaign_name,
                            diagnosed_at,
                            data_range_from,
                            data_range_to,
                            overall_score,
                            overall_status,
                            dimensions_json,
                            issues_json,
                            prescriptions_json,
                            gsc_correlation,
                            ga4_correlation,
                            competitive_correlation,
                            diagnosis_version
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'v1')`,
                        [
                            clientId,
                            metrics.campaignId,
                            metrics.campaignName,
                            diagnosedAt,
                            rangeFrom,
                            rangeTo,
                            score,
                            status,
                            JSON.stringify(dimensions),
                            JSON.stringify(issues),
                            JSON.stringify(prescriptions),
                            correlations.gscCorrelation,
                            correlations.ga4Correlation,
                            correlations.competitiveCorrelation,
                        ]
                    );
                    writtenForClient += 1;
                }

                diagnosedForClient += 1;
            }

            summary.clientsProcessed += 1;
            summary.campaignsDiagnosed += diagnosedForClient;
            summary.rowsWritten += writtenForClient;
            summary.details.push({
                clientId,
                clientName: client.nama || null,
                campaigns: diagnosedForClient,
                rowsWritten: writtenForClient,
                warningOrCriticalWithActions: warningOrCriticalCount,
                skipped: false,
            });

            // Log health check notification to DB for AI learning
            if (warningOrCriticalCount > 0) {
                await logNotification({
                    clientId: clientId,
                    clientName: client.nama || null,
                    notificationType: NOTIF_TYPES.HEALTH_CHECK,
                    level: LEVELS.HIGH,
                    title: `Campaign Health Alert - ${warningOrCriticalCount} issues`,
                    message: `Campaign diagnosis found ${warningOrCriticalCount} warning/critical issues for ${client.nama}`,
                    data: {
                        campaignsDiagnosed: diagnosedForClient,
                        issuesFound: warningOrCriticalCount
                    },
                    sourceScript: 'campaign-diagnosis-engine'
                }).catch(() => {});
            }
        }

        return summary;
    } finally {
        await closeDb(db);
    }
}

function parseArgs(argv = process.argv) {
    const args = argv.slice(2);
    const options = {
        clientId: null,
        lookbackDays: 7,
        dryRun: false,
    };

    for (let i = 0; i < args.length; i += 1) {
        const token = args[i];

        if (token === '--client-id' && args[i + 1]) {
            options.clientId = String(args[i + 1]).trim();
            i += 1;
            continue;
        }

        if (token === '--lookback-days' && args[i + 1]) {
            options.lookbackDays = toNumber(args[i + 1], options.lookbackDays);
            i += 1;
            continue;
        }

        if (token === '--dry-run') {
            options.dryRun = true;
        }
    }

    return options;
}

async function main() {
    const options = parseArgs(process.argv);
    const result = await runCampaignDiagnosis(options);
    console.log(JSON.stringify({ ok: true, mode: 'campaign-diagnosis-engine', result }, null, 2));
}

module.exports = {
    runCampaignDiagnosis,
};

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('campaign-diagnosis-engine', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (err) => {
            await updateWorkerStatus('campaign-diagnosis-engine', 'error', err.message).catch(() => {});
            console.error('[campaign-diagnosis-engine] fatal:', err.message);
            process.exit(1);
        });
}
