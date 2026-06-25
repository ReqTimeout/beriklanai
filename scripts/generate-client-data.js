const fs = require('fs');
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const JAKARTA_TZ = 'Asia/Jakarta';
const { humanizeLog } = require('./humanize-log');
const { resolveClientMemoryArtifacts } = require('./utils/client-awareness');
const { getClientByDomain } = require('./utils/domain-resolver');

function safeNumber(value) {
    const num = Number(value || 0);
    return Number.isFinite(num) ? num : 0;
}

function safeNullableNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const num = Number(value);
    return Number.isFinite(num) ? num : null;
}

function normalizeDate(value) {
    if (!value) return null;
    const raw = String(value);
    const parsed = new Date(raw.includes('T') ? raw : raw.replace(' ', 'T') + 'Z');
    if (Number.isNaN(parsed.getTime())) return null;
    return parsed.toISOString();
}

function parseJsonArray(value) {
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function toTimestamp(value) {
    if (!value) return Number.NaN;
    if (value instanceof Date) return value.getTime();

    const raw = String(value || '').trim();
    if (!raw) return Number.NaN;

    const direct = Date.parse(raw);
    if (Number.isFinite(direct)) return direct;

    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
        const dateOnly = Date.parse(`${raw}T00:00:00Z`);
        if (Number.isFinite(dateOnly)) return dateOnly;
    }

    const normalized = normalizeDate(raw);
    return normalized ? Date.parse(normalized) : Number.NaN;
}

function normalizeAdPlatform(value) {
    const platform = String(value || 'google_ads').trim().toLowerCase();
    if (['google_ads', 'google-ads', 'ads', 'google'].includes(platform)) return 'google-ads';
    if (['meta_ads', 'meta-ads', 'meta', 'facebook_ads', 'facebook-ads'].includes(platform)) return 'meta-ads';
    return platform || 'unknown';
}

function getJakartaDayKey(value) {
    const ts = toTimestamp(value);
    if (!Number.isFinite(ts)) return null;
    return new Date(ts + (7 * 60 * 60 * 1000)).toISOString().slice(0, 10);
}

function dedupeAdsRows(rows) {
    const latestByKey = new Map();

    for (const row of rows || []) {
        const dayKey = getJakartaDayKey(row.timestamp);
        const dedupeKey = [
            normalizeAdPlatform(row.platform),
            dayKey || 'unknown-day',
            String(row.campaignId || '').trim(),
            String(row.campaignName || '').trim(),
        ].join('::');

        const currentTs = toTimestamp(row.timestamp);
        const existing = latestByKey.get(dedupeKey);
        const existingTs = existing ? toTimestamp(existing.timestamp) : Number.NaN;

        if (!existing || !Number.isFinite(existingTs) || currentTs > existingTs) {
            latestByKey.set(dedupeKey, row);
        }
    }

    return [...latestByKey.values()].sort((a, b) => toTimestamp(b.timestamp) - toTimestamp(a.timestamp));
}

function aggregateAdsRows(rows, startDaysAgo, endDaysAgo = 0) {
    const now = Date.now();
    const startMs = now - (Math.max(0, Number(startDaysAgo || 0)) * 24 * 60 * 60 * 1000);
    const endMs = endDaysAgo > 0
        ? now - (Math.max(0, Number(endDaysAgo || 0)) * 24 * 60 * 60 * 1000)
        : Number.POSITIVE_INFINITY;

    return (rows || []).reduce((acc, row) => {
        const ts = toTimestamp(row.timestamp);
        if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) return acc;

        acc.spend += safeNumber(row.spend);
        acc.conversions += safeNumber(row.conversions);
        acc.clicks += safeNumber(row.clicks);
        acc.impressions += safeNumber(row.impressions);
        return acc;
    }, {
        spend: 0,
        conversions: 0,
        clicks: 0,
        impressions: 0,
    });
}

function aggregateAnalyticsRows(rows, startDaysAgo, endDaysAgo = 0) {
    const now = Date.now();
    const startMs = now - (Math.max(0, Number(startDaysAgo || 0)) * 24 * 60 * 60 * 1000);
    const endMs = endDaysAgo > 0
        ? now - (Math.max(0, Number(endDaysAgo || 0)) * 24 * 60 * 60 * 1000)
        : Number.POSITIVE_INFINITY;

    const result = (rows || []).reduce((acc, row) => {
        const ts = toTimestamp(row.auditDate || row.createdAt);
        if (!Number.isFinite(ts) || ts < startMs || ts >= endMs) return acc;

        acc.users += safeNumber(row.users);
        acc.sessions += safeNumber(row.sessions);
        acc.conversions += safeNumber(row.conversions);
        acc.bounceTotal += safeNumber(row.bounceRate);
        acc.avgDurationTotal += safeNumber(row.avgDurationSeconds);
        acc.count += 1;
        return acc;
    }, {
        users: 0,
        sessions: 0,
        conversions: 0,
        bounceTotal: 0,
        avgDurationTotal: 0,
        count: 0,
    });

    return {
        users: result.users,
        sessions: result.sessions,
        conversions: result.conversions,
        bounceRate: result.count > 0 ? result.bounceTotal / result.count : 0,
        avgDuration: result.count > 0 ? result.avgDurationTotal / result.count : 0,
    };
}

function buildMemoryStatus(clientRow) {
    const artifacts = resolveClientMemoryArtifacts(clientRow || {});
    const profileReady = Boolean(artifacts.profilePath) && fs.existsSync(artifacts.profilePath);
    const goalsReady = Boolean(artifacts.goalsPath) && fs.existsSync(artifacts.goalsPath);
    const ragReady = Boolean(artifacts.ragDir) && fs.existsSync(artifacts.ragDir);
    const readyCount = [profileReady, goalsReady, ragReady].filter(Boolean).length;

    return {
        profileReady,
        goalsReady,
        ragReady,
        readyCount,
        note: readyCount === 3
            ? 'Business profile, KPI goals, dan folder RAG client sudah siap dipakai OpenClaw sebelum menyusun rekomendasi.'
            : 'Sebagian konteks client belum lengkap. OpenClaw hanya boleh menyimpulkan dari sinyal yang benar-benar tersedia.',
    };
}

function buildClientAssurance(clientRow, services, memoryStatus) {
    const normalizedServices = new Set((services || []).map((service) => String(service || '').toLowerCase()));
    const mappedClient = getClientByDomain(clientRow.domain || '');
    const domainMapped = Boolean(mappedClient && mappedClient.client_id === clientRow.client_id);
    const adsPrefixes = Array.isArray(mappedClient?.ads?.campaign_prefixes) ? mappedClient.ads.campaign_prefixes : [];
    const sources = [];

    if (normalizedServices.has('google-ads')) {
        sources.push({
            key: 'google-ads',
            label: 'Google Ads',
            status: clientRow.google_ads_customer_id ? 'ready' : 'warning',
            source: 'ads_snapshots',
            method: 'Latest snapshot per campaign per hari dipakai sekali saja agar spend dan konversi tidak terhitung ganda.',
            purpose: 'Memantau spend, klik, konversi, CPA, dan waste budget.',
            worker: 'ads-monitor',
            note: clientRow.google_ads_customer_id
                ? `Terhubung ke customer ${String(clientRow.google_ads_customer_id)}.`
                : 'Belum ada Google Ads customer ID aktif.',
        });
    }

    if (normalizedServices.has('meta-ads')) {
        sources.push({
            key: 'meta-ads',
            label: 'Meta Ads',
            status: clientRow.meta_ad_account_id ? 'ready' : 'warning',
            source: 'ads_snapshots',
            method: 'Snapshot Meta dipakai untuk membaca spend, hasil, dan creative fatigue.',
            purpose: 'Mengukur reach, CTR, dan hasil dari iklan Meta.',
            worker: 'meta-ads-monitor',
            note: clientRow.meta_ad_account_id
                ? `Terhubung ke account ${String(clientRow.meta_ad_account_id)}.`
                : 'Layanan Meta belum punya account aktif.',
        });
    }

    if (normalizedServices.has('analytics')) {
        sources.push({
            key: 'analytics',
            label: 'Analytics',
            status: clientRow.ga4_property_id ? 'ready' : 'warning',
            source: 'daily_funnel_audit',
            method: 'Funnel harian dibaca per tanggal audit untuk sesi, user, bounce rate, dan konversi.',
            purpose: 'Melihat kualitas traffic dan bottleneck funnel.',
            worker: 'analytics-worker',
            note: clientRow.ga4_property_id
                ? `Terhubung ke GA4 property ${String(clientRow.ga4_property_id)}.`
                : 'Property Analytics belum terpasang.',
        });
    }

    if (normalizedServices.has('seo')) {
        sources.push({
            key: 'seo',
            label: 'SEO & Content',
            status: 'ready',
            source: 'keywords',
            method: 'Keyword, publish status, dan indexing signal dibaca langsung dari log SEO client.',
            purpose: 'Menjaga pertumbuhan traffic organik dan backlog konten.',
            worker: 'seo-writer',
            note: 'OpenClaw hanya menampilkan konten dan keyword yang benar-benar ada di queue/log client.',
        });
    }

    if (normalizedServices.has('gsc')) {
        sources.push({
            key: 'gsc',
            label: 'Google Search Console',
            status: clientRow.gsc_site_url ? 'ready' : 'warning',
            source: 'keywords + GSC verdict',
            method: 'Indexing, posisi, klik, dan impresi diambil dari verdict/log GSC pada keyword client.',
            purpose: 'Memvalidasi visibility organik dan status indexing.',
            worker: 'gsc-indexer',
            note: clientRow.gsc_site_url
                ? `Terhubung ke ${String(clientRow.gsc_site_url)}.`
                : 'Properti GSC belum terpasang.',
        });
    }

    if (normalizedServices.has('backlink')) {
        sources.push({
            key: 'backlink',
            label: 'Backlink',
            status: 'ready',
            source: 'backlink_submissions',
            method: 'Submission dan verifikasi backlink dibaca dari log backlink client.',
            purpose: 'Menjaga distribusi off-page dan membantu indexing.',
            worker: 'backlink-processor',
            note: 'Hanya backlink yang masuk queue/log client yang ditampilkan di dashboard.',
        });
    }

    return {
        principle: 'No Data, No Opinion',
        sources,
        memory: memoryStatus,
        mapping: {
            domainMapped,
            adsPrefixes,
            note: domainMapped
                ? 'Domain client sudah masuk canonical domain mapping. Prefix campaign dibatasi agar akun shared Ads tidak tercampur antar client.'
                : 'Domain client belum sinkron penuh ke canonical mapping dan harus dicek sebelum scale/automation.',
        },
        execution: {
            workerDriven: true,
            approvalRequired: true,
            note: 'OpenClaw menyusun rekomendasi dari data live + memory/RAG. Eksekusi hanya jalan bila worker runtime tersedia, dan aksi sensitif seperti budget, pause, delete, atau bidding tetap di belakang approval owner.',
        },
        onboarding: {
            note: 'Client baru wajib masuk lewat onboarding resmi: DB row, access key, dashboard, memory/RAG, domain mapping, dan dry run layanan aktif dibuat sebelum operasional harian berjalan.',
        },
    };
}

function parseJsonObject(value, fallback = {}) {
    try {
        const parsed = JSON.parse(value || '{}');
        return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
        return fallback;
    }
}

function derivePlaybookIndustry(serviceText) {
    const text = Array.isArray(serviceText)
        ? serviceText.map((entry) => String(entry || '').toLowerCase()).join(' ')
        : String(serviceText || '').toLowerCase();

    if (text.includes('property') || text.includes('real-estate')) return 'real-estate';
    if (text.includes('ecommerce') || text.includes('shop')) return 'e-commerce';
    if (text.includes('b2b')) return 'b2b-services';
    if (text.includes('travel')) return 'travel';
    return 'general';
}

function normalizeDivisionKey(value) {
    const text = String(value || '').trim().toLowerCase();
    if (!text) return null;

    if (['ads', 'google_ads', 'google-ads', 'paid-search'].includes(text)) return 'google-ads';
    if (['meta', 'meta_ads', 'meta-ads', 'facebook'].includes(text)) return 'meta-ads';
    if (['analytics', 'ga4'].includes(text)) return 'analytics';
    if (['gsc', 'search-console', 'search_console'].includes(text)) return 'gsc';
    if (['backlink', 'offpage', 'off-page'].includes(text)) return 'backlink';
    if (['seo', 'content'].includes(text)) return 'seo';
    if (['bi', 'strategy', 'brain', 'playbook'].includes(text)) return 'bi';

    if (text.includes('meta') || text.includes('facebook') || text.includes('instagram')) return 'meta-ads';
    if (text.includes('google ads') || text.includes('google-ads') || text.includes('campaign') || text.includes('bidding') || text.includes('budget')) return 'google-ads';
    if (text.includes('analytic') || text.includes('ga4') || text.includes('funnel') || text.includes('tracking')) return 'analytics';
    if (text.includes('search console') || text.includes('gsc') || text.includes('index')) return 'gsc';
    if (text.includes('backlink') || text.includes('offpage') || text.includes('off-page')) return 'backlink';
    if (text.includes('seo') || text.includes('keyword') || text.includes('content') || text.includes('article') || text.includes('blog')) return 'seo';
    if (text.includes('strategy') || text.includes('playbook') || text.includes('brief') || text.includes('orchestrator') || text.includes('brain')) return 'bi';

    return null;
}

function inferDivisionKey(...values) {
    for (const value of values) {
        const normalized = normalizeDivisionKey(value);
        if (normalized) return normalized;
    }
    return null;
}

function getDivisionDisplayLabel(key) {
    const labels = {
        'google-ads': 'Google Ads',
        'meta-ads': 'Meta Ads',
        seo: 'SEO & Content',
        gsc: 'Google Search Console',
        backlink: 'Backlink',
        analytics: 'Analytics',
        bi: 'Strategy & BI',
    };

    return labels[key] || key;
}

function getDivisionScore(divisionScores, key) {
    if (!divisionScores) return null;
    if (key === 'google-ads') return safeNullableNumber(divisionScores.googleAds);
    if (key === 'meta-ads') return safeNullableNumber(divisionScores.metaAds);
    if (key === 'analytics') return safeNullableNumber(divisionScores.analytics);
    if (['seo', 'gsc', 'backlink'].includes(key)) return safeNullableNumber(divisionScores.seo);
    if (key === 'bi') return safeNullableNumber(divisionScores.bi);
    return null;
}

const WORKER_ALIAS_MAP = {
    'ads-patrol': 'ads-monitor',
    'ads-patrol-worker': 'ads-monitor',
};

function normalizeWorkerKey(value) {
    const normalized = String(value || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
    return WORKER_ALIAS_MAP[normalized] || normalized;
}

function findWorkerStatus(workers, workerName) {
    const target = normalizeWorkerKey(workerName);
    if (!target) return null;

    return (workers || []).find((worker) => normalizeWorkerKey(worker.worker_name) === target)
        || (workers || []).find((worker) => {
            const current = normalizeWorkerKey(worker.worker_name);
            return current && (current.includes(target) || target.includes(current));
        })
        || null;
}

function buildWorkerPulse(clientAssurance, workers, actionRows) {
    const orderedNames = [];
    const seen = new Set();
    const pushName = (value) => {
        const name = String(value || '').trim();
        const key = normalizeWorkerKey(name);
        if (!name || !key || seen.has(key)) return;
        seen.add(key);
        orderedNames.push(name);
    };

    for (const source of clientAssurance?.sources || []) pushName(source.worker);
    for (const row of actionRows || []) pushName(row.delegated_worker);

    return orderedNames.map((workerName) => {
        const worker = findWorkerStatus(workers, workerName);
        return {
            worker: workerName,
            status: worker?.status || 'unknown',
            updatedAt: normalizeDate(worker?.updated_at),
            note: worker
                ? 'Heartbeat worker tersedia untuk layanan ini.'
                : 'Worker belum mengirim heartbeat terbaru atau belum tercatat di runtime monitor.',
        };
    }).sort((a, b) => toTimestamp(b.updatedAt) - toTimestamp(a.updatedAt));
}

function collectRelevantWorkers(clientAssurance, workers, actionRows) {
    const relevantKeys = new Set();
    const pushKey = (value) => {
        const key = normalizeWorkerKey(value);
        if (key) relevantKeys.add(key);
    };

    for (const source of clientAssurance?.sources || []) pushKey(source.worker);
    for (const row of actionRows || []) pushKey(row.delegated_worker);

    if (relevantKeys.size === 0) return [];
    return (workers || []).filter((worker) => relevantKeys.has(normalizeWorkerKey(worker.worker_name)));
}

function normalizeClientFacingPatternText(value) {
    const text = String(value || '')
        .replace(/[\r\n]+/g, ' ')
        .replace(/[\t]+/g, ' ')
        .replace(/[*`#_]+/g, '')
        .replace(/[━]{2,}/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (!text) return '';

    if (/weekly ads strategy/i.test(text)) {
        return 'Scale kampanye winner yang stabil dan pangkas kampanye yang boros dari evaluasi mingguan.';
    }

    if (/keyword miner/i.test(text)) {
        return 'Keyword miner menemukan keyword exact match potensial dan negative keyword pemboros untuk diblokir.';
    }

    if (/shutdown ads/i.test(text)) {
        return 'Matikan ads bila tracking sudah aktif tetapi tidak ada conversion dalam 7 hari.';
    }

    if (/install conversion tracking/i.test(text)) {
        return 'Pastikan conversion tracking Google Ads dan GA4 aktif untuk form submit dan klik WhatsApp.';
    }

    if (/install tracking/i.test(text)) {
        return 'Pastikan event tracking GA4 dan conversion tag aktif sebelum scaling budget.';
    }

    if (/test whatsapp/i.test(text)) {
        return 'Lakukan tes WhatsApp secara berkala untuk memastikan nomor client aktif dan respons cepat.';
    }

    return text.length > 220 ? `${text.slice(0, 217)}...` : text;
}

function isClientFacingPatternValue(value) {
    const text = normalizeClientFacingPatternText(value).toLowerCase();
    if (!text) return false;
    if (text.includes('temporarily overloaded') || text.includes('please try again')) return false;
    if (text === 'n/a' || text === 'null' || text === 'undefined') return false;
    return true;
}

function buildDivisionOperations(divisionCoverage, divisionScores, taskRows, actionRows, clientAssurance, workers) {
    const coverageMap = new Map((divisionCoverage || []).map((item) => [String(item.key || '').toLowerCase(), item]));
    const sourceMap = new Map((clientAssurance?.sources || []).map((source) => [String(source.key || '').toLowerCase(), source]));
    const divisionOrder = ['google-ads', 'meta-ads', 'seo', 'gsc', 'backlink', 'analytics', 'bi'];

    return divisionOrder
        .map((key) => {
            const coverage = coverageMap.get(key) || null;
            const configured = key === 'bi' ? true : Boolean(coverage?.configured);
            const source = sourceMap.get(key)
                || (['gsc', 'backlink'].includes(key) ? sourceMap.get(key) : null)
                || (['gsc', 'backlink'].includes(key) ? sourceMap.get('seo') : null)
                || null;

            const relatedTasks = (taskRows || []).filter((row) => inferDivisionKey(row.service, row.note) === key);
            const relatedActions = (actionRows || []).filter((row) => {
                const inferred = inferDivisionKey(row.division, row.action_area, row.delegated_worker, row.recommendation);
                if (key === 'seo' && ['gsc', 'backlink'].includes(inferred)) return false;
                return inferred === key;
            });

            const pendingCount = relatedActions.filter((row) => ['pending', 'proposed', 'approved', 'queued'].includes(String(row.status || '').toLowerCase())).length;
            const runningCount = relatedActions.filter((row) => ['running', 'in-progress'].includes(String(row.status || '').toLowerCase())).length;
            const completedTaskNotes = relatedTasks
                .filter((row) => !['failed', 'error', 'critical'].includes(String(row.status || '').toLowerCase()))
                .slice(0, 3)
                .map((row) => row.note || row.service || 'Aktivitas tersimpan.');
            const completedActionNotes = relatedActions
                .filter((row) => ['done', 'completed'].includes(String(row.status || '').toLowerCase()))
                .slice(0, 3)
                .map((row) => row.recommendation || row.action_area || 'Eksekusi selesai.');
            const doneCount = relatedActions.filter((row) => ['done', 'completed'].includes(String(row.status || '').toLowerCase())).length
                + relatedTasks.filter((row) => ['success', 'ok', 'done', 'completed'].includes(String(row.status || '').toLowerCase())).length;
            const inProgress = relatedActions
                .filter((row) => !['done', 'completed', 'failed', 'rejected'].includes(String(row.status || '').toLowerCase()))
                .slice(0, 3)
                .map((row) => row.recommendation || row.action_area || 'Masih diproses.');
            const completed = [...completedTaskNotes, ...completedActionNotes].slice(0, 3);
            const workerName = source?.worker || relatedActions[0]?.delegated_worker || null;
            const worker = workerName ? findWorkerStatus(workers, workerName) : null;

            return {
                key,
                label: coverage?.label || getDivisionDisplayLabel(key),
                configured,
                summary: coverage?.summary || source?.note || 'Divisi aktif menunggu data detail tambahan.',
                latestStatus: coverage?.latestStatus || worker?.status || 'idle',
                lastActivity: coverage?.lastActivity || normalizeDate(worker?.updated_at),
                worker: workerName,
                workerStatus: worker?.status || 'unknown',
                workerUpdatedAt: normalizeDate(worker?.updated_at),
                score: getDivisionScore(divisionScores, key),
                pendingCount,
                runningCount,
                doneCount,
                inProgress,
                completed,
                dataSources: [source?.source].filter(Boolean),
            };
        })
        .filter((item) => item.configured || item.pendingCount > 0 || item.runningCount > 0 || item.doneCount > 0 || item.inProgress.length > 0 || item.completed.length > 0);
}

function buildCompetitorSnapshot(clientRow, competitorOverviewRows, discoveredCompetitorRows, competitorResearchRow, competitorAlertRows) {
    const merged = new Map();
    const researchData = parseJsonObject(competitorResearchRow?.data_json, {});
    const researchRecommendations = Array.isArray(researchData.recommendations)
        ? researchData.recommendations
        : parseJsonArray(competitorResearchRow?.recommendations_json || '[]');

    const addCandidate = (candidate) => {
        const domain = String(candidate?.domain || '').trim().toLowerCase();
        if (!domain) return;
        if (!merged.has(domain)) {
            merged.set(domain, candidate);
            return;
        }

        const current = merged.get(domain);
        merged.set(domain, {
            ...current,
            label: current.label || candidate.label,
            opportunityScore: current.opportunityScore ?? candidate.opportunityScore,
            keywordsWeWin: Math.max(safeNumber(current.keywordsWeWin), safeNumber(candidate.keywordsWeWin)),
            keywordsTheyWin: Math.max(safeNumber(current.keywordsTheyWin), safeNumber(candidate.keywordsTheyWin)),
            avgOurPosition: current.avgOurPosition ?? candidate.avgOurPosition,
            avgCompetitorPosition: current.avgCompetitorPosition ?? candidate.avgCompetitorPosition,
            source: current.source || candidate.source,
            lastSeenAt: current.lastSeenAt || candidate.lastSeenAt,
        });
    };

    for (const row of competitorOverviewRows || []) {
        addCandidate({
            domain: row.competitor_domain,
            label: row.competitor_name || row.competitor_domain,
            opportunityScore: safeNullableNumber(row.opportunity_score),
            keywordsWeWin: safeNumber(row.keywords_we_win),
            keywordsTheyWin: safeNumber(row.keywords_they_win),
            avgOurPosition: safeNullableNumber(row.avg_our_position),
            avgCompetitorPosition: safeNullableNumber(row.avg_comp_position),
            source: String(row.notes || '').includes('auto-discovered') ? 'auto-discovered' : 'tracked',
            lastSeenAt: normalizeDate(row.metric_date),
        });
    }

    for (const row of researchData.competitors || []) {
        addCandidate({
            domain: row.competitor_domain || row.domain,
            label: row.competitor_name || row.name || row.competitor_domain || row.domain,
            opportunityScore: null,
            keywordsWeWin: 0,
            keywordsTheyWin: 0,
            avgOurPosition: null,
            avgCompetitorPosition: null,
            source: 'research',
            lastSeenAt: normalizeDate(competitorResearchRow?.research_date || competitorResearchRow?.created_at),
        });
    }

    for (const row of discoveredCompetitorRows || []) {
        addCandidate({
            domain: row.competitor_domain,
            label: row.competitor_domain,
            opportunityScore: null,
            keywordsWeWin: 0,
            keywordsTheyWin: 0,
            avgOurPosition: null,
            avgCompetitorPosition: null,
            source: 'snapshot-discovery',
            lastSeenAt: normalizeDate(row.last_seen_at),
        });
    }

    const clientDomain = String(clientRow?.domain || '').trim().toLowerCase();
    const allCompetitors = [...merged.values()]
        .filter((row) => row.domain)
        .sort((a, b) => safeNumber(b.opportunityScore) - safeNumber(a.opportunityScore));
    const realCompetitors = allCompetitors.filter((row) => row.domain !== clientDomain && !String(row.label || '').toLowerCase().includes('self-benchmark'));
    const topCompetitors = realCompetitors.slice(0, 5);
    const mode = realCompetitors.length > 0 ? 'tracked' : (allCompetitors.length > 0 ? 'benchmark' : 'empty');

    let note = 'Belum ada competitor riil yang cukup kuat untuk dibandingkan dari data yang tersimpan.';
    if (mode === 'tracked') {
        note = 'OpenClaw membandingkan keyword overlap dan gap posisi terhadap competitor terbaru yang terdaftar atau terdeteksi otomatis.';
    } else if (mode === 'benchmark') {
        note = 'Benchmark internal sudah ada, tetapi belum ada competitor riil yang cukup bersih untuk ditampilkan ke client.';
    }

    return {
        mode,
        note,
        lastResearchAt: normalizeDate(competitorResearchRow?.research_date || competitorResearchRow?.created_at),
        trackedCompetitors: realCompetitors.length,
        topCompetitors,
        alerts: (competitorAlertRows || []).slice(0, 4).map((row) => ({
            severity: row.severity || 'info',
            summary: row.summary || row.alert_type || 'Competitive alert',
            createdAt: normalizeDate(row.created_at),
        })),
        recommendations: (researchRecommendations || []).slice(0, 4).map((row) => ({
            type: row.type || 'monitoring',
            action: row.action || row.summary || 'Monitor competitor movement.',
            priority: row.priority || 'medium',
        })),
    };
}

function buildWinningPatterns(playbookRow, clientPatternRows) {
    const groups = new Map();
    const pushPattern = (key, pattern) => {
        const normalizedKey = key === 'gsc' || key === 'backlink' ? 'seo' : key;
        if (!normalizedKey) return;
        if (!isClientFacingPatternValue(pattern.pattern)) return;
        if (!groups.has(normalizedKey)) groups.set(normalizedKey, []);
        const list = groups.get(normalizedKey);
        if (list.some((entry) => entry.pattern === pattern.pattern)) return;
        list.push(pattern);
    };

    for (const row of parseJsonArray(playbookRow?.winning_patterns_json || '[]')) {
        const key = inferDivisionKey(row.pattern, row.evidence) || 'bi';
        const normalizedPattern = normalizeClientFacingPatternText(row.pattern || 'Pattern tersedia');
        pushPattern(key, {
            pattern: normalizedPattern,
            confidence: safeNullableNumber(row.confidence),
            evidence: normalizeClientFacingPatternText(row.evidence || 'Pattern ini berasal dari playbook lintas client.'),
            source: 'agency-playbook',
        });
    }

    for (const row of clientPatternRows || []) {
        const key = normalizeDivisionKey(row.division) || inferDivisionKey(row.action_area, row.recommendation) || 'bi';
        const totalCount = safeNumber(row.total_count);
        const normalizedPattern = normalizeClientFacingPatternText(row.recommendation || row.action_area || 'Pattern client');
        pushPattern(key, {
            pattern: normalizedPattern,
            confidence: totalCount > 0 ? Number(((safeNumber(row.done_count) / Math.max(1, totalCount)) * 100).toFixed(0)) : null,
            evidence: `Selesai ${safeNumber(row.done_count)}x dari ${Math.max(1, totalCount)} eksekusi terekam.`,
            source: 'client-runtime',
        });
    }

    const divisionOrder = ['google-ads', 'meta-ads', 'seo', 'analytics', 'bi'];
    const divisions = divisionOrder
        .map((key) => ({
            key,
            label: getDivisionDisplayLabel(key),
            patterns: (groups.get(key) || [])
                .sort((a, b) => safeNumber(b.confidence) - safeNumber(a.confidence))
                .slice(0, 3),
        }))
        .filter((entry) => entry.patterns.length > 0);

    return {
        note: divisions.length > 0
            ? 'Pattern di bawah berasal dari playbook lintas client sejenis dan hasil eksekusi nyata pada akun Anda.'
            : 'Belum ada cukup sinyal untuk membentuk winning pattern per divisi.',
        playbookName: playbookRow?.name || null,
        industry: playbookRow?.industry || null,
        updatedAt: normalizeDate(playbookRow?.updated_at),
        divisions,
    };
}

function buildResourceCenter(clientRow, memoryStatus, reportLogRows, docReportRows) {
    const latestPdf = (reportLogRows || [])[0] || null;
    const latestDoc = (docReportRows || []).find((row) => row.doc_url) || (docReportRows || [])[0] || null;
    const reportEnabled = Number(clientRow.report_enabled || 0) === 1;

    return {
        reportEnabled,
        pdf: {
            available: reportEnabled,
            status: latestPdf?.status || (reportEnabled ? 'ready' : 'disabled'),
            generatedAt: normalizeDate(latestPdf?.sent_at),
            channel: latestPdf?.channel || null,
            scheduleType: latestPdf?.schedule_type || null,
            note: reportEnabled
                ? (latestPdf
                    ? 'PDF report terakhir tercatat di log pengiriman dan bisa diunduh ulang dari dashboard client.'
                    : 'PDF report aktif dan bisa diunduh langsung dari dashboard client.')
                : 'Laporan otomatis belum diaktifkan untuk client ini.',
        },
        doc: {
            available: Boolean(latestDoc?.doc_url),
            status: latestDoc?.status || null,
            generatedAt: normalizeDate(latestDoc?.created_at),
            url: latestDoc?.doc_url || null,
            note: latestDoc?.doc_url
                ? 'Dokumen mingguan terbaru tersedia dari worker pelaporan.'
                : 'Dokumen mingguan belum tersedia atau belum tersimpan.',
        },
        rag: memoryStatus,
    };
}

function statusTone(label) {
    if (label === 'Stable') return 'emerald';
    if (label === 'Attention') return 'amber';
    return 'rose';
}

function getDateRange(history) {
    const allDates = [];
    for (const row of history.ads) if (row.timestamp) allDates.push(row.timestamp);
    for (const row of history.seo) {
        if (row.publishedAt) allDates.push(row.publishedAt);
        else if (row.createdAt) allDates.push(row.createdAt);
    }
    for (const row of history.backlinks) {
        if (row.submittedAt) allDates.push(row.submittedAt);
        if (row.lastVerifiedAt) allDates.push(row.lastVerifiedAt);
    }
    for (const row of history.tasks) if (row.createdAt) allDates.push(row.createdAt);

    const sorted = allDates.filter(Boolean).sort();
    return {
        minDate: sorted[0] || null,
        maxDate: sorted[sorted.length - 1] || null,
    };
}

function computeServiceContinuity(workers, taskRows) {
    const failed24h = taskRows.filter((row) => row.status === 'failed').length;
    const stalledWorkers = workers.filter((worker) => {
        if (!worker.updated_at) return false;
        const ageMs = Date.now() - new Date(normalizeDate(worker.updated_at)).getTime();
        return Number.isFinite(ageMs) ? ageMs > 15 * 60 * 1000 : false;
    }).length;

    let label = 'Stable';
    let note = 'Layanan operasional stabil dan seluruh alur utama berjalan.';

    if (stalledWorkers > 0 || failed24h > 0) {
        label = 'Attention';
        note = stalledWorkers > 0
            ? `Ada ${stalledWorkers} worker yang heartbeat-nya terlambat dan ${failed24h} job yang perlu dicek ulang.`
            : `Ada ${failed24h} job yang perlu dicek ulang, tetapi heartbeat worker utama masih terlihat.`;
    }
    if (stalledWorkers > 2 || (stalledWorkers > 0 && failed24h > 5)) {
        label = 'Critical';
        note = 'Perlu eskalasi operasional: worker utama dan log eksekusi menunjukkan gangguan berulang.';
    }

    return {
        label,
        tone: statusTone(label),
        stalledWorkers,
        failedTaskLogs24h: failed24h,
        note,
    };
}

function summarizeTopCampaigns(adsRows) {
    const map = new Map();
    for (const row of adsRows) {
        const key = row.campaignName || 'Unnamed campaign';
        if (!map.has(key)) {
            map.set(key, {
                campaignName: key,
                spend: 0,
                conversions: 0,
                clicks: 0,
                impressions: 0,
                platform: row.platform || 'google-ads',
                campaignStatus: row.campaignStatus ? String(row.campaignStatus).toUpperCase() : null,
                lastSeenAt: row.timestamp || null,
            });
        }
        const target = map.get(key);
        target.spend += safeNumber(row.spend);
        target.conversions += safeNumber(row.conversions);
        target.clicks += safeNumber(row.clicks);
        target.impressions += safeNumber(row.impressions);
        if (row.platform) {
            target.platform = row.platform;
        }
        if (row.timestamp && (!target.lastSeenAt || row.timestamp > target.lastSeenAt)) {
            target.lastSeenAt = row.timestamp;
            target.campaignStatus = row.campaignStatus ? String(row.campaignStatus).toUpperCase() : target.campaignStatus;
        }
    }

    return [...map.values()]
        .filter((row) => row.campaignName !== 'Unnamed campaign' || row.spend > 0 || row.clicks > 0 || row.conversions > 0)
        .sort((a, b) => b.spend - a.spend || b.conversions - a.conversions)
        .slice(0, 8);
}

function toDayKey(value) {
    const iso = normalizeDate(value);
    return iso ? iso.slice(0, 10) : null;
}

function ensureSeriesBucket(map, day) {
    if (!day) return null;
    if (!map.has(day)) {
        map.set(day, {
            date: day,
            spend: 0,
            leads: 0,
            clicks: 0,
            impressions: 0,
            zeroConvSpend: 0,
            users: 0,
            sessions: 0,
            conversions: 0,
            bounceWeighted: 0,
            bounceSessions: 0,
            seoPublished: 0,
            seoIndexed: 0,
            seoSubmitted: 0,
            blSubmitted: 0,
            blPending: 0,
            blFailed: 0,
        });
    }
    return map.get(day);
}

function buildDailySeries(adsRows, analyticsRows, seoRows, backlinkRows) {
    const map = new Map();

    for (const row of adsRows || []) {
        const bucket = ensureSeriesBucket(map, toDayKey(row.timestamp));
        if (!bucket) continue;
        bucket.spend += safeNumber(row.spend);
        bucket.leads += safeNumber(row.conversions);
        bucket.clicks += safeNumber(row.clicks);
        bucket.impressions += safeNumber(row.impressions);
        if (safeNumber(row.conversions) === 0) {
            bucket.zeroConvSpend += safeNumber(row.spend);
        }
    }

    for (const row of analyticsRows || []) {
        const bucket = ensureSeriesBucket(map, toDayKey(row.auditDate || row.createdAt));
        if (!bucket) continue;
        bucket.users += safeNumber(row.users);
        bucket.sessions += safeNumber(row.sessions);
        bucket.conversions += safeNumber(row.conversions);
        bucket.bounceWeighted += safeNumber(row.bounceRate) * Math.max(1, safeNumber(row.sessions));
        bucket.bounceSessions += Math.max(1, safeNumber(row.sessions));
    }

    for (const row of seoRows || []) {
        const bucket = ensureSeriesBucket(map, toDayKey(row.publishedAt || row.createdAt));
        if (!bucket) continue;
        if (['published', 'indexed'].includes(String(row.status || '').toLowerCase())) bucket.seoPublished += 1;
        if (String(row.gscVerdict || '').toLowerCase().includes('index')) bucket.seoIndexed += 1;
        if (row.gscSubmitted) bucket.seoSubmitted += 1;
    }

    for (const row of backlinkRows || []) {
        const bucket = ensureSeriesBucket(map, toDayKey(row.submittedAt || row.lastVerifiedAt));
        if (!bucket) continue;
        const subStatus = String(row.submissionStatus || '').toLowerCase();
        const verStatus = String(row.verificationStatus || '').toLowerCase();
        if (subStatus !== 'failed') bucket.blSubmitted += 1;
        if (['pending', 'submitted'].includes(verStatus)) bucket.blPending += 1;
        if (verStatus === 'failed') bucket.blFailed += 1;
    }

    return [...map.values()]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((row) => ({
            ...row,
            bounceRate: row.bounceSessions > 0 ? row.bounceWeighted / row.bounceSessions : 0,
        }));
}

function buildSeoHighlights(seoRows) {
    return {
        totalKeywords: (seoRows || []).length,
        topKeywords: (seoRows || []).slice(0, 8).map((row) => ({
            keyword: row.keyword || row.urlPublikasi || '—',
            urlPublikasi: row.urlPublikasi || null,
            status: row.status || 'pending',
        })),
    };
}

function buildDivisionCoverage(services, taskRows, adsRows, analyticsRows, seoRows, backlinkRows, actionRows) {
    const latestTaskByService = new Map();
    for (const row of taskRows || []) {
        const key = String(row.service || '').toLowerCase();
        if (!key || latestTaskByService.has(key)) continue;
        latestTaskByService.set(key, row);
    }

    const normalizedServices = new Set((services || []).map((s) => String(s || '').toLowerCase()));
    const googleAdsRows = (adsRows || []).filter((row) => normalizeAdPlatform(row.platform) === 'google-ads');
    const metaAdsRows = (adsRows || []).filter((row) => normalizeAdPlatform(row.platform) === 'meta-ads');
    const items = [
        {
            key: 'google-ads',
            label: 'Google Ads Division',
            configured: normalizedServices.has('google-ads') || googleAdsRows.length > 0,
            lastActivity: googleAdsRows[0]?.timestamp || latestTaskByService.get('ads')?.createdAt || null,
            latestStatus: latestTaskByService.get('ads')?.status || ((adsRows || []).length > 0 ? 'success' : 'idle'),
            summary: `${googleAdsRows.length} snapshot Google Ads tercatat.`,
        },
        {
            key: 'meta-ads',
            label: 'Meta Ads Division',
            configured: normalizedServices.has('meta-ads') || metaAdsRows.length > 0,
            lastActivity: metaAdsRows[0]?.timestamp || latestTaskByService.get('meta')?.createdAt || latestTaskByService.get('meta-ads')?.createdAt || null,
            latestStatus: latestTaskByService.get('meta')?.status || latestTaskByService.get('meta-ads')?.status || (metaAdsRows.length > 0 ? 'success' : 'idle'),
            summary: `${metaAdsRows.length} snapshot Meta Ads tercatat.`,
        },
        {
            key: 'analytics',
            label: 'Analytics Division',
            configured: normalizedServices.has('analytics') || (analyticsRows || []).length > 0,
            lastActivity: (analyticsRows || [])[0]?.createdAt || latestTaskByService.get('analytics')?.createdAt || latestTaskByService.get('ga4')?.createdAt || null,
            latestStatus: latestTaskByService.get('analytics')?.status || latestTaskByService.get('ga4')?.status || ((analyticsRows || []).length > 0 ? 'success' : 'idle'),
            summary: `${(analyticsRows || []).length} audit funnel tersedia.`,
        },
        {
            key: 'seo',
            label: 'SEO Division',
            configured: normalizedServices.has('seo') || (seoRows || []).length > 0,
            lastActivity: (seoRows || [])[0]?.publishedAt || (seoRows || [])[0]?.createdAt || latestTaskByService.get('seo')?.createdAt || null,
            latestStatus: latestTaskByService.get('seo')?.status || ((seoRows || []).length > 0 ? 'success' : 'idle'),
            summary: `${(seoRows || []).length} keyword/content signal tersimpan.`,
        },
        {
            key: 'gsc',
            label: 'GSC Division',
            configured: normalizedServices.has('gsc') || (seoRows || []).some((row) => row.gscSubmitted || row.gscVerdict),
            lastActivity: (seoRows || []).find((row) => row.gscSubmitted || row.gscVerdict)?.publishedAt || latestTaskByService.get('gsc')?.createdAt || null,
            latestStatus: latestTaskByService.get('gsc')?.status || ((seoRows || []).some((row) => row.gscSubmitted || row.gscVerdict) ? 'success' : 'idle'),
            summary: `${(seoRows || []).filter((row) => row.gscSubmitted || row.gscVerdict).length} record indexing/GSC aktif.`,
        },
        {
            key: 'backlink',
            label: 'Backlink Division',
            configured: normalizedServices.has('backlink') || (backlinkRows || []).length > 0,
            lastActivity: (backlinkRows || [])[0]?.submittedAt || (backlinkRows || [])[0]?.lastVerifiedAt || latestTaskByService.get('backlink')?.createdAt || null,
            latestStatus: latestTaskByService.get('backlink')?.status || ((backlinkRows || []).length > 0 ? 'success' : 'idle'),
            summary: `${(backlinkRows || []).length} submission backlink tercatat.`,
        },
        {
            key: 'bi',
            label: 'Strategy & BI Division',
            configured: true,
            lastActivity: normalizeDate((actionRows || [])[0]?.created_at) || latestTaskByService.get('strategy')?.createdAt || null,
            latestStatus: (actionRows || [])[0]?.status || latestTaskByService.get('strategy')?.status || 'idle',
            summary: `${(actionRows || []).length} strategi/action item tercatat untuk akun ini.`,
        },
    ];

    return items.filter((item) => item.configured);
}

function buildFunnelHealth(analyticsRows) {
    const rows = (analyticsRows || []).slice(0, 30);
    const totals = rows.reduce((acc, row) => {
        acc.users += safeNumber(row.users);
        acc.sessions += safeNumber(row.sessions);
        acc.conversions += safeNumber(row.conversions);
        acc.organic += safeNumber(row.organicUsers);
        acc.paid += safeNumber(row.paidUsers);
        acc.social += safeNumber(row.socialUsers);
        acc.direct += safeNumber(row.directUsers);
        acc.other += safeNumber(row.otherUsers);
        acc.bounceWeighted += safeNumber(row.bounceRate);
        return acc;
    }, {
        users: 0,
        sessions: 0,
        conversions: 0,
        organic: 0,
        paid: 0,
        social: 0,
        direct: 0,
        other: 0,
        bounceWeighted: 0,
    });

    const sourceTotal = totals.organic + totals.paid + totals.social + totals.direct + totals.other;
    const conversionRate = totals.sessions > 0 ? (totals.conversions / totals.sessions) * 100 : 0;
    const avgBounceRate = rows.length > 0 ? totals.bounceWeighted / rows.length : 0;
    const dropOffRate = totals.sessions > 0 ? ((totals.sessions - totals.conversions) / totals.sessions) * 100 : 0;

    let score = 75;
    if (conversionRate < 1) score -= 25;
    else if (conversionRate < 2) score -= 10;
    if (avgBounceRate > 0.7) score -= 20;
    else if (avgBounceRate > 0.6) score -= 10;
    if (totals.sessions < 100) score -= 10;
    score = Math.max(0, Math.min(100, Math.round(score)));

    let bottleneck = 'Funnel relatif stabil; lanjutkan scale traffic berkualitas.';
    if (avgBounceRate > 0.7) {
        bottleneck = 'Engagement rendah: bounce rate tinggi menghambat progres funnel.';
    } else if (conversionRate < 1.5) {
        bottleneck = 'Konversi rendah dibanding traffic; perlu optimasi intent dan CTA.';
    }

    const label = score >= 85 ? 'Healthy' : (score >= 70 ? 'Attention' : 'Critical');

    return {
        score,
        label,
        sessions: totals.sessions,
        users: totals.users,
        conversions: totals.conversions,
        conversionRate,
        bounceRate: avgBounceRate,
        dropOffRate,
        bottleneck,
        sourceMix: {
            organic: sourceTotal > 0 ? (totals.organic / sourceTotal) * 100 : 0,
            paid: sourceTotal > 0 ? (totals.paid / sourceTotal) * 100 : 0,
            social: sourceTotal > 0 ? (totals.social / sourceTotal) * 100 : 0,
            direct: sourceTotal > 0 ? (totals.direct / sourceTotal) * 100 : 0,
            other: sourceTotal > 0 ? (totals.other / sourceTotal) * 100 : 0,
        },
    };
}

function buildInvestmentAllocation(adsRows) {
    const byCampaign = new Map();
    const byChannel = new Map();
    let totalSpend = 0;
    let totalConversions = 0;

    for (const row of adsRows || []) {
        const campaign = row.campaignName || 'Unnamed campaign';
        const channel = row.platform || 'google-ads';
        const spend = safeNumber(row.spend);
        const conversions = safeNumber(row.conversions);
        totalSpend += spend;
        totalConversions += conversions;

        if (!byCampaign.has(campaign)) {
            byCampaign.set(campaign, { campaign, spend: 0, conversions: 0 });
        }
        if (!byChannel.has(channel)) {
            byChannel.set(channel, { channel, spend: 0, conversions: 0 });
        }

        byCampaign.get(campaign).spend += spend;
        byCampaign.get(campaign).conversions += conversions;
        byChannel.get(channel).spend += spend;
        byChannel.get(channel).conversions += conversions;
    }

    const campaigns = [...byCampaign.values()]
        .sort((a, b) => b.spend - a.spend)
        .slice(0, 6)
        .map((row) => ({
            ...row,
            spendShare: totalSpend > 0 ? (row.spend / totalSpend) * 100 : 0,
        }));

    const channels = [...byChannel.values()]
        .sort((a, b) => b.spend - a.spend)
        .map((row) => ({
            ...row,
            spendShare: totalSpend > 0 ? (row.spend / totalSpend) * 100 : 0,
        }));

    return {
        totalSpend,
        totalConversions,
        channels,
        campaigns,
    };
}

function buildHealthExplainability(adsRows, analyticsRows, seoRows, backlinkRows) {
    const totalSpend = (adsRows || []).reduce((s, r) => s + safeNumber(r.spend), 0);
    const totalConversions = (adsRows || []).reduce((s, r) => s + safeNumber(r.conversions), 0);
    const totalClicks = (adsRows || []).reduce((s, r) => s + safeNumber(r.clicks), 0);
    const totalImpr = (adsRows || []).reduce((s, r) => s + safeNumber(r.impressions), 0);
    const totalSessions = (analyticsRows || []).reduce((s, r) => s + safeNumber(r.sessions), 0);
    const totalUsers = (analyticsRows || []).reduce((s, r) => s + safeNumber(r.users), 0);
    const funnelConv = (analyticsRows || []).reduce((s, r) => s + safeNumber(r.conversions), 0);
    const avgBounce = (analyticsRows || []).length > 0
        ? (analyticsRows || []).reduce((s, r) => s + safeNumber(r.bounceRate), 0) / analyticsRows.length : 0;
    const seoPublished = (seoRows || []).filter(r => ['published', 'indexed'].includes(String(r.status || '').toLowerCase())).length;
    const seoIndexed = (seoRows || []).filter(r => String(r.gscVerdict || '').toLowerCase().includes('index')).length;
    const blSubmitted = (backlinkRows || []).filter(r => String(r.submissionStatus || '').toLowerCase() !== 'failed').length;

    const factors = [];

    // Positive factors
    if (totalConversions > 0) factors.push({ direction: 'up', label: `${totalConversions} konversi dari ads`, impact: Math.min(30, totalConversions * 3) });
    if (totalClicks > 100) factors.push({ direction: 'up', label: `${totalClicks} klik ads`, impact: 10 });
    if (funnelConv > 0) factors.push({ direction: 'up', label: `${funnelConv} konversi funnel (GA4)`, impact: Math.min(20, funnelConv * 5) });
    if (seoPublished > 5) factors.push({ direction: 'up', label: `${seoPublished} konten SEO published`, impact: 10 });
    if (seoIndexed > 3) factors.push({ direction: 'up', label: `${seoIndexed} halaman terindeks Google`, impact: 8 });
    if (blSubmitted > 3) factors.push({ direction: 'up', label: `${blSubmitted} backlink aktif`, impact: 5 });
    if (totalSessions > 500) factors.push({ direction: 'up', label: `${totalSessions} sesi traffic`, impact: 8 });

    // Negative factors
    if (avgBounce > 0.7) factors.push({ direction: 'down', label: `Bounce rate tinggi (${(avgBounce * 100).toFixed(0)}%)`, impact: -15 });
    else if (avgBounce > 0.6) factors.push({ direction: 'down', label: `Bounce rate perlu perhatian (${(avgBounce * 100).toFixed(0)}%)`, impact: -8 });
    if (totalConversions === 0 && totalSpend > 0) factors.push({ direction: 'down', label: `Spend ${totalSpend.toFixed(0)} tanpa konversi`, impact: -20 });
    if (totalSessions < 100) factors.push({ direction: 'down', label: `Traffic rendah (${totalSessions} sesi)`, impact: -10 });
    if (seoPublished === 0) factors.push({ direction: 'down', label: 'Belum ada konten SEO published', impact: -8 });

    const upFactors = factors.filter(f => f.direction === 'up').sort((a, b) => b.impact - a.impact).slice(0, 3);
    const downFactors = factors.filter(f => f.direction === 'down').sort((a, b) => a.impact - b.impact).slice(0, 3);

    return { upFactors, downFactors };
}

function buildSourceOfConversion(analyticsRows) {
    const rows = (analyticsRows || []).slice(0, 30);
    const totals = rows.reduce((acc, row) => {
        acc.organic += safeNumber(row.organicUsers);
        acc.paid += safeNumber(row.paidUsers);
        acc.social += safeNumber(row.socialUsers);
        acc.direct += safeNumber(row.directUsers);
        acc.other += safeNumber(row.otherUsers);
        return acc;
    }, { organic: 0, paid: 0, social: 0, direct: 0, other: 0 });

    const total = totals.organic + totals.paid + totals.social + totals.direct + totals.other;
    const pct = (v) => total > 0 ? Number(((v / total) * 100).toFixed(1)) : 0;

    return {
        total,
        channels: [
            { name: 'Organic Search', value: totals.organic, share: pct(totals.organic), color: '#10b981' },
            { name: 'Paid Search', value: totals.paid, share: pct(totals.paid), color: '#6366f1' },
            { name: 'Social', value: totals.social, share: pct(totals.social), color: '#3b82f6' },
            { name: 'Direct', value: totals.direct, share: pct(totals.direct), color: '#f59e0b' },
            { name: 'Other', value: totals.other, share: pct(totals.other), color: '#94a3b8' },
        ].filter(c => c.value > 0),
    };
}

function buildInsightConfidence(latestConfidenceScore, history, deepInsights) {
    const hasDeepInsights = deepInsights && Object.keys(deepInsights).length > 0;
    const nonEmptySignals = [
        (history.ads || []).length > 0,
        (history.analytics || []).length > 0,
        (history.seo || []).length > 0,
        (history.backlinks || []).length > 0,
    ].filter(Boolean).length;

    let score = Number.isFinite(latestConfidenceScore)
        ? Math.round(Math.max(0, Math.min(1, latestConfidenceScore)) * 100)
        : 0;
    if (score === 0) score = 45 + (nonEmptySignals * 10);
    if (!hasDeepInsights) score -= 10;
    score = Math.max(0, Math.min(100, score));

    const label = score >= 75 ? 'High' : (score >= 50 ? 'Medium' : 'Low');
    return {
        score,
        label,
        groundedSignals: nonEmptySignals,
        note: label === 'High'
            ? 'Insight ditopang data lintas channel yang cukup.'
            : (label === 'Medium'
                ? 'Insight cukup terarah, namun sebagian sinyal masih terbatas.'
                : 'Data pendukung terbatas; insight perlu validasi tambahan.'),
    };
}

function buildAiSummary(client, continuity) {
    const lang = client.domain === 'bestproperty.biz' ? 'en' : 'id';
    if (lang === 'en') {
        return continuity.label === 'Stable'
            ? 'Operations are stable. Next move: scale efficient campaigns and expand qualified lead coverage by segment.'
            : 'Operations need attention. Priority this week is restoring continuity, then optimizing CPA leakage points.';
    }
    return continuity.label === 'Stable'
        ? 'Operasional stabil. Fokus berikutnya adalah memperbesar kampanye efisien dan memperluas cakupan lead berkualitas.'
        : 'Operasional perlu perhatian. Prioritas minggu ini: pulihkan kontinuitas layanan lalu tekan kebocoran CPA.';
}

function toStrategyStatusText(status, approvalStatus) {
    const st = String(status || '').toLowerCase();
    const ap = String(approvalStatus || '').toLowerCase();

    if (st === 'done') return 'Selesai dieksekusi';
    if (st === 'running') return 'Sedang dieksekusi';
    if (ap === 'approved') return 'Sudah disetujui';
    if (ap === 'rejected') return 'Ditolak';
    return 'Menunggu persetujuan';
}

function toActionAreaLabel(actionArea) {
    const key = String(actionArea || '').toLowerCase();
    const map = {
        ads: 'Google Ads',
        'google-ads': 'Google Ads',
        'meta-ads': 'Meta Ads',
        meta: 'Meta Ads',
        seo: 'SEO',
        analytics: 'Analytics',
        gsc: 'Google Search Console',
        backlink: 'Backlink',
        bi: 'Business Intelligence',
    };
    return map[key] || (actionArea ? String(actionArea) : 'Growth Strategy');
}

function formatDeltaText(value, positiveText, negativeText, neutralText) {
    if (value == null || !Number.isFinite(Number(value))) return neutralText;
    const delta = Number(value);
    if (Math.abs(delta) < 0.1) return neutralText;
    if (delta > 0) return positiveText.replace('{value}', `${delta}%`);
    return negativeText.replace('{value}', `${Math.abs(delta)}%`);
}

function buildStrategyExplanation(actionRows, periodComparison, divisionScores, continuity) {
    const rows = Array.isArray(actionRows) ? actionRows : [];
    const currentAction =
        rows.find((row) => String(row.status || '').toLowerCase() === 'running') ||
        rows.find((row) => String(row.approval_status || '').toLowerCase() === 'approved') ||
        rows[0] ||
        null;

    const delta30d = periodComparison?.['30d']?.deltas || {};
    const overallScore = safeNumber(divisionScores?.overall);

    const evidence = [
        formatDeltaText(
            delta30d.conversions,
            'Konversi 30 hari naik {value}.',
            'Konversi 30 hari turun {value}.',
            'Konversi 30 hari relatif stabil.'
        ),
        formatDeltaText(
            delta30d.spend,
            'Investasi iklan 30 hari naik {value}.',
            'Investasi iklan 30 hari turun {value}.',
            'Investasi iklan 30 hari relatif stabil.'
        ),
        formatDeltaText(
            delta30d.sessions,
            'Traffic 30 hari naik {value}.',
            'Traffic 30 hari turun {value}.',
            'Traffic 30 hari relatif stabil.'
        ),
    ];

    let confidenceLabel = 'Medium';
    if (overallScore >= 80 && continuity?.label === 'Stable') confidenceLabel = 'High';
    else if (overallScore < 60 || continuity?.label === 'Critical') confidenceLabel = 'Low';

    if (!currentAction) {
        return {
            title: 'Strategi berjalan berbasis data performa terbaru',
            area: 'Growth Strategy',
            status: 'Monitoring aktif',
            why: 'Strategi disesuaikan dari perubahan spend, traffic, dan konversi untuk menjaga efisiensi growth.',
            recommendation: null,
            delegatedWorker: null,
            confidenceLabel,
            evidence,
            expectedImpact: 'Fokus menjaga pertumbuhan lead berkualitas sambil menekan inefisiensi biaya.',
            nextReview: 'Dievaluasi ulang setiap 7 hari bersama data terbaru.',
        };
    }

    const areaLabel = toActionAreaLabel(currentAction.action_area);
    return {
        title: `Fokus strategi saat ini: ${areaLabel}`,
        area: areaLabel,
        status: toStrategyStatusText(currentAction.status, currentAction.approval_status),
        why: 'Arah strategi dipilih dari sinyal performa terbaru agar budget, traffic, dan konversi tetap sinkron.',
        recommendation: currentAction.recommendation || null,
        delegatedWorker: currentAction.delegated_worker || null,
        confidenceLabel,
        evidence,
        expectedImpact: 'Ekspektasi: konversi lebih konsisten, kualitas lead membaik, dan waste budget menurun.',
        nextReview: 'Dievaluasi ulang setiap 7 hari atau saat terjadi perubahan metrik signifikan.',
    };
}

function buildFeedbackLoop(feedbackRows) {
    const rows = Array.isArray(feedbackRows) ? feedbackRows : [];
    const total = rows.length;
    const avgRating = total > 0
        ? Number((rows.reduce((sum, row) => sum + safeNumber(row.rating), 0) / total).toFixed(2))
        : null;

    return {
        total,
        averageRating: avgRating,
        latest: rows[0]
            ? {
                rating: safeNumber(rows[0].rating),
                sentiment: rows[0].sentiment || null,
                category: rows[0].category || null,
                message: rows[0].message || null,
                createdAt: normalizeDate(rows[0].created_at),
            }
            : null,
        recent: rows.slice(0, 5).map((row) => ({
            id: row.id,
            rating: safeNumber(row.rating),
            sentiment: row.sentiment || null,
            category: row.category || null,
            message: row.message || null,
            createdAt: normalizeDate(row.created_at),
        })),
    };
}

// ─── Period aggregation helpers ─────────────────────────────────────────────

async function getPeriodAds(adsRows, days) {
    return aggregateAdsRows(adsRows, days, 0);
}

async function getWindowAds(adsRows, startDaysAgo, endDaysAgo) {
    return aggregateAdsRows(adsRows, startDaysAgo, endDaysAgo);
}

async function getPeriodAnalytics(analyticsRows, days) {
    return aggregateAnalyticsRows(analyticsRows, days, 0);
}

async function getWindowAnalytics(analyticsRows, startDaysAgo, endDaysAgo) {
    return aggregateAnalyticsRows(analyticsRows, startDaysAgo, endDaysAgo);
}

function delta(current, previous) {
    if (!previous || previous === 0) return null;
    return Number(((current - previous) / previous * 100).toFixed(1));
}

function buildPeriodComparison(periodMap) {
    // periodMap: { '30d': { ads: {...}, analytics: {...}, prev: { ads, analytics } } }
    const result = {};
    for (const [key, p] of Object.entries(periodMap)) {
        result[key] = {
            ads: p.ads,
            analytics: p.analytics,
            deltas: {
                spend: delta(p.ads.spend, p.prev.ads.spend),
                conversions: delta(p.ads.conversions, p.prev.ads.conversions),
                clicks: delta(p.ads.clicks, p.prev.ads.clicks),
                sessions: delta(p.analytics.sessions, p.prev.analytics.sessions),
                users: delta(p.analytics.users, p.prev.analytics.users),
            },
        };
    }
    return result;
}

async function generateClientData(clientRow, options = {}) {
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

    const all = (sql, params = []) => new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });

    try {
        const adsRowsRaw = await all(
            `SELECT platform, campaign_id, campaign_name, campaign_status, spend, conversions, clicks, impressions, timestamp
             FROM ads_snapshots
             WHERE client_id = ?
             ORDER BY datetime(timestamp) DESC`,
            [clientRow.client_id]
        );

        const seoRowsRaw = await all(
            `SELECT keyword, status, url_publikasi, gsc_submitted, gsc_verdict, gsc_position, gsc_clicks_30d, gsc_impressions_30d, created_at, published_at
             FROM keywords
             WHERE client_id = ?
             ORDER BY datetime(COALESCE(published_at, created_at)) DESC`,
            [clientRow.client_id]
        );

        const backlinkRowsRaw = await all(
            `SELECT keyword, url_publikasi, submission_status, verification_status, verification_notes, submitted_at, last_verified_at
             FROM backlink_submissions
             WHERE client_id = ?
             ORDER BY datetime(COALESCE(submitted_at, last_verified_at)) DESC`,
            [clientRow.client_id]
        );

        const taskRowsRaw = await all(
            `SELECT service, status, note, created_at
             FROM sheet_write_audit
             WHERE client_id = ?
             ORDER BY datetime(created_at) DESC`,
            [clientRow.client_id]
        );

        const systemEventRowsRaw = await all(
            `SELECT event_type, severity, summary, source, last_seen_at, detected_at
             FROM system_events
             WHERE client_id = ?
             ORDER BY datetime(last_seen_at) DESC
             LIMIT 20`,
            [clientRow.client_id]
        );

        const integrationRowsRaw = await all(
            `SELECT service, status, note, created_at
             FROM sheet_write_audit
             WHERE client_id = ? AND service IN ('ads', 'analytics', 'gsc')
             ORDER BY datetime(created_at) DESC`,
            [clientRow.client_id]
        );

        const analyticsRowsRaw = await all(
            `SELECT audit_date, users, sessions, conversions, avg_duration_seconds, bounce_rate,
                    organic_users, paid_users, social_users, direct_users, other_users, created_at
             FROM daily_funnel_audit
             WHERE client_id = ?
             ORDER BY date(audit_date) DESC`,
            [clientRow.client_id]
        );

        const eventMappings = await all(
            `SELECT event_name, display_name
             FROM client_event_mappings
             WHERE client_id = ?
             ORDER BY event_name ASC`,
            [clientRow.client_id]
        );

        const insightRowsRaw = await all(
            `SELECT insight_data
             FROM client_deep_insights
             WHERE client_id = ?`,
            [clientRow.client_id]
        );

        const workers = await all(
            `SELECT worker_name, status, updated_at
             FROM worker_status
             ORDER BY worker_name ASC`
        );

        let actionRowsRaw = [];
        let latestSnapshotRaw = [];
        let feedbackRowsRaw = [];
        let competitorOverviewRowsRaw = [];
        let discoveredCompetitorRowsRaw = [];
        let competitorResearchRowRaw = null;
        let competitorAlertRowsRaw = [];
        let playbookRowRaw = null;
        let clientPatternRowsRaw = [];
        let reportLogRowsRaw = [];
        let docReportRowsRaw = [];
        try {
            actionRowsRaw = await all(
            `SELECT id, division, action_area, priority, recommendation, delegated_worker, status, approval_status,
                        approval_requested_at, approved_at, created_at
                 FROM strategy_action_queue
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [clientRow.client_id]
            );
        } catch {
            actionRowsRaw = [];
        }

        try {
            latestSnapshotRaw = await all(
                `SELECT confidence_score
                 FROM client_strategy_snapshots
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 1`,
                [clientRow.client_id]
            );
        } catch {
            latestSnapshotRaw = [];
        }

        try {
            feedbackRowsRaw = await all(
                `SELECT id, rating, sentiment, category, message, created_at
                 FROM client_feedback_loop
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 20`,
                [clientRow.client_id]
            );
        } catch {
            feedbackRowsRaw = [];
        }

        const playbookIndustry = derivePlaybookIndustry(clientRow.layanan);

        try {
            competitorOverviewRowsRaw = await all(
                `SELECT cr.competitor_domain, cr.competitor_name, cr.notes,
                        cm.keyword_overlap, cm.avg_our_position, cm.avg_comp_position,
                        cm.keywords_we_win, cm.keywords_they_win, cm.gap_score_total,
                        cm.opportunity_score, cm.metric_date
                 FROM competitor_registry cr
                 LEFT JOIN competitor_metrics cm ON cr.client_id = cm.client_id
                    AND cr.competitor_domain = cm.competitor_domain
                    AND cm.metric_date = (
                        SELECT MAX(metric_date) FROM competitor_metrics
                        WHERE client_id = cr.client_id AND competitor_domain = cr.competitor_domain
                    )
                 WHERE cr.client_id = ? AND cr.is_active = 1
                 ORDER BY COALESCE(cm.opportunity_score, -1) DESC, datetime(cr.created_at) DESC
                 LIMIT 8`,
                [clientRow.client_id]
            );
        } catch {
            competitorOverviewRowsRaw = [];
        }

        try {
            discoveredCompetitorRowsRaw = await all(
                `SELECT competitor_domain, COUNT(*) AS mentions, MAX(audit_date) AS last_seen_at
                 FROM competitor_snapshots
                 WHERE client_id = ?
                   AND competitor_domain IS NOT NULL
                   AND competitor_domain NOT IN ('', '-')
                 GROUP BY competitor_domain
                 ORDER BY mentions DESC, datetime(last_seen_at) DESC
                 LIMIT 8`,
                [clientRow.client_id]
            );
        } catch {
            discoveredCompetitorRowsRaw = [];
        }

        try {
            const rows = await all(
                `SELECT research_date, data_json, summary, recommendations_json, created_at
                 FROM competitor_research
                 WHERE client_id = ?
                 ORDER BY datetime(COALESCE(research_date, created_at)) DESC
                 LIMIT 1`,
                [clientRow.client_id]
            );
            competitorResearchRowRaw = rows[0] || null;
        } catch {
            competitorResearchRowRaw = null;
        }

        try {
            competitorAlertRowsRaw = await all(
                `SELECT severity, alert_type, summary, created_at
                 FROM competitive_alerts
                 WHERE client_id = ? AND is_read = 0
                 ORDER BY datetime(created_at) DESC
                 LIMIT 4`,
                [clientRow.client_id]
            );
        } catch {
            competitorAlertRowsRaw = [];
        }

        try {
            const rows = await all(
                `SELECT id, name, industry, winning_patterns_json, updated_at
                 FROM playbook_bank
                 WHERE status = 'active' AND industry IN (?, 'general')
                 ORDER BY CASE WHEN industry = ? THEN 0 ELSE 1 END,
                          success_rate DESC,
                          datetime(updated_at) DESC
                 LIMIT 1`,
                [playbookIndustry, playbookIndustry]
            );
            playbookRowRaw = rows[0] || null;
        } catch {
            playbookRowRaw = null;
        }

        try {
            clientPatternRowsRaw = await all(
                `SELECT division, action_area, recommendation,
                        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done_count,
                        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed_count,
                        SUM(CASE WHEN status IN ('done', 'failed') THEN 1 ELSE 0 END) AS total_count,
                        MAX(created_at) AS last_seen_at
                 FROM strategy_action_queue
                 WHERE client_id = ?
                 GROUP BY division, action_area, recommendation
                 HAVING SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) >= 1
                 ORDER BY done_count DESC, total_count DESC, datetime(last_seen_at) DESC
                 LIMIT 24`,
                [clientRow.client_id]
            );
        } catch {
            clientPatternRowsRaw = [];
        }

        try {
            reportLogRowsRaw = await all(
                `SELECT channel, schedule_type, status, sent_at
                 FROM client_report_log
                 WHERE client_id = ?
                 ORDER BY datetime(sent_at) DESC
                 LIMIT 5`,
                [clientRow.client_id]
            );
        } catch {
            reportLogRowsRaw = [];
        }

        try {
            docReportRowsRaw = await all(
                `SELECT week_key, doc_url, status, created_at
                 FROM weekly_doc_report_log
                 WHERE client_id = ?
                 ORDER BY datetime(created_at) DESC
                 LIMIT 5`,
                [clientRow.client_id]
            );
        } catch {
            docReportRowsRaw = [];
        }

        let deepInsights = {};
        if (insightRowsRaw && insightRowsRaw.length > 0 && insightRowsRaw[0].insight_data) {
            try {
                deepInsights = JSON.parse(insightRowsRaw[0].insight_data);
            } catch (e) {
                deepInsights = { raw: insightRowsRaw[0].insight_data };
            }
        }

        const adsRowsAll = adsRowsRaw.map((row) => ({
            platform: row.platform || null,
            campaignId: row.campaign_id || null,
            campaignName: row.campaign_name || 'Unnamed campaign',
            campaignStatus: row.campaign_status || null,
            spend: safeNumber(row.spend),
            conversions: safeNumber(row.conversions),
            clicks: safeNumber(row.clicks),
            impressions: safeNumber(row.impressions),
            timestamp: normalizeDate(row.timestamp),
        }));
        const adsRows = dedupeAdsRows(adsRowsAll);

        const seoRows = seoRowsRaw.map((row) => ({
            keyword: row.keyword || '',
            status: row.status || 'pending',
            urlPublikasi: row.url_publikasi || null,
            gscSubmitted: Number(row.gsc_submitted || 0) === 1,
            gscVerdict: row.gsc_verdict || null,
            gscPosition: safeNumber(row.gsc_position),
            gscClicks30d: safeNumber(row.gsc_clicks_30d),
            gscImpressions30d: safeNumber(row.gsc_impressions_30d),
            publishedAt: normalizeDate(row.published_at),
            createdAt: normalizeDate(row.created_at),
        }));

        const backlinkRows = backlinkRowsRaw.map((row) => ({
            keyword: row.keyword || '',
            urlPublikasi: row.url_publikasi || null,
            submissionStatus: row.submission_status || 'unknown',
            verificationStatus: row.verification_status || 'unknown',
            verificationNotes: row.verification_notes || null,
            submittedAt: normalizeDate(row.submitted_at),
            lastVerifiedAt: normalizeDate(row.last_verified_at),
        }));

        const taskRows = taskRowsRaw.map((row) => ({
            service: row.service || 'system',
            status: row.status || 'unknown',
            note: humanizeLog(row.note),
            createdAt: normalizeDate(row.created_at),
        }));

        const systemEventRows = systemEventRowsRaw.map((row) => ({
            service: row.source || 'event',
            status: row.severity || 'info',
            note: humanizeLog(row.summary || row.event_type || 'system event'),
            createdAt: normalizeDate(row.last_seen_at || row.detected_at),
        }));

        const combinedTaskRows = [...systemEventRows, ...taskRows]
            .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

        const analyticsRows = analyticsRowsRaw.map((row) => ({
            auditDate: row.audit_date || null,
            users: safeNumber(row.users),
            sessions: safeNumber(row.sessions),
            conversions: safeNumber(row.conversions),
            avgDurationSeconds: safeNumber(row.avg_duration_seconds),
            bounceRate: safeNumber(row.bounce_rate),
            organicUsers: safeNumber(row.organic_users),
            paidUsers: safeNumber(row.paid_users),
            socialUsers: safeNumber(row.social_users),
            directUsers: safeNumber(row.direct_users),
            otherUsers: safeNumber(row.other_users),
            createdAt: normalizeDate(row.created_at),
        }));

        const integration = {
            ads: integrationRowsRaw.find((row) => row.service === 'ads') || null,
            analytics: integrationRowsRaw.find((row) => row.service === 'analytics') || null,
            gsc: integrationRowsRaw.find((row) => row.service === 'gsc') || null,
        };
        const signalHistory = {
            ads: adsRows,
            seo: seoRows,
            backlinks: backlinkRows,
            tasks: combinedTaskRows,
            analytics: analyticsRows,
        };

        const history = {
            ads: adsRows,
            backlinks: backlinkRows,
            tasks: combinedTaskRows,
            analytics: analyticsRows,
        };

        const services = parseJsonArray(clientRow.layanan);
        const dailySeries = buildDailySeries(adsRows, analyticsRows, seoRows, backlinkRows);
        const seoHighlights = buildSeoHighlights(seoRows);
        const divisionCoverage = buildDivisionCoverage(services, taskRows, adsRows, analyticsRows, seoRows, backlinkRows, actionRowsRaw);

        const whatWeDid = {
            items: combinedTaskRows.slice(0, 8),
        };

        const whatWeWillDoNext = {
            items: actionRowsRaw.map((row) => ({
                id: row.id,
                actionArea: row.action_area || 'General',
                priority: row.priority || 'medium',
                recommendation: row.recommendation || '',
                delegatedWorker: row.delegated_worker || null,
                status: row.status || 'proposed',
                approvalStatus: row.approval_status || 'pending',
                approvalRequestedAt: normalizeDate(row.approval_requested_at),
                approvedAt: normalizeDate(row.approved_at),
                createdAt: normalizeDate(row.created_at),
            })),
        };

        // ─── Period comparison (30d current vs previous 30d, 90d current vs previous 90d) ──
        const [
            ads1d, ads7d, ads30d, ads90d,
            adsPrev1d, adsPrev7d, adsPrev30d, adsPrev90d,
            an1d, an7d, an30d, an90d,
            anPrev1d, anPrev7d, anPrev30d, anPrev90d,
        ] = await Promise.all([
            getPeriodAds(adsRows, 1),
            getPeriodAds(adsRows, 7),
            getPeriodAds(adsRows, 30),
            getPeriodAds(adsRows, 90),
            getWindowAds(adsRows, 2, 1),
            getWindowAds(adsRows, 14, 7),
            getWindowAds(adsRows, 60, 30),
            getWindowAds(adsRows, 180, 90),
            getPeriodAnalytics(analyticsRows, 1),
            getPeriodAnalytics(analyticsRows, 7),
            getPeriodAnalytics(analyticsRows, 30),
            getPeriodAnalytics(analyticsRows, 90),
            getWindowAnalytics(analyticsRows, 2, 1),
            getWindowAnalytics(analyticsRows, 14, 7),
            getWindowAnalytics(analyticsRows, 60, 30),
            getWindowAnalytics(analyticsRows, 180, 90),
        ]);

        const periodComparison = buildPeriodComparison({
            '1d':  { ads: ads1d,  analytics: an1d,  prev: { ads: adsPrev1d,  analytics: anPrev1d  } },
            '7d':  { ads: ads7d,  analytics: an7d,  prev: { ads: adsPrev7d,  analytics: anPrev7d  } },
            '30d': { ads: ads30d, analytics: an30d, prev: { ads: adsPrev30d, analytics: anPrev30d } },
            '90d': { ads: ads90d, analytics: an90d, prev: { ads: adsPrev90d, analytics: anPrev90d } },
        });

        // Division scores from hybrid-system-init scoring
        const divisionScoreRow = await new Promise((resolve, reject) => {
            db.get(`SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score, created_at
                    FROM division_scores WHERE client_id = ? ORDER BY created_at DESC LIMIT 1`,
                [clientRow.client_id], (err, row) => err ? reject(err) : resolve(row || null));
        });
        const divisionScores = divisionScoreRow ? {
            seo: safeNullableNumber(divisionScoreRow.seo_score),
            googleAds: safeNullableNumber(divisionScoreRow.google_ads_score),
            metaAds: safeNullableNumber(divisionScoreRow.meta_ads_score),
            analytics: safeNullableNumber(divisionScoreRow.analytics_score),
            bi: safeNullableNumber(divisionScoreRow.bi_score),
            overall: safeNumber(divisionScoreRow.overall_score),
            scoredAt: normalizeDate(divisionScoreRow.created_at),
        } : null;

        const memoryStatus = buildMemoryStatus(clientRow);
        const clientAssurance = buildClientAssurance(clientRow, services, memoryStatus);
        const continuity = computeServiceContinuity(collectRelevantWorkers(clientAssurance, workers, actionRowsRaw), taskRows);
        const workerPulse = buildWorkerPulse(clientAssurance, workers, actionRowsRaw);
        const divisionOperations = buildDivisionOperations(divisionCoverage, divisionScores, combinedTaskRows, actionRowsRaw, clientAssurance, workers);
        const competitorSnapshot = buildCompetitorSnapshot(
            clientRow,
            competitorOverviewRowsRaw,
            discoveredCompetitorRowsRaw,
            competitorResearchRowRaw,
            competitorAlertRowsRaw
        );
        const winningPatterns = buildWinningPatterns(playbookRowRaw, clientPatternRowsRaw);
        const resourceCenter = buildResourceCenter(clientRow, memoryStatus, reportLogRowsRaw, docReportRowsRaw);

        const payload = {
            id: clientRow.client_id,
            slug: options.slug,
            nama: clientRow.nama,
            domain: clientRow.domain,
            platformType: clientRow.platform_type || null,
            createdAt: normalizeDate(clientRow.created_at),
            services,
            adsPaused: Number(clientRow.ads_paused || 0) === 1,
            googleAdsCustomerId: clientRow.google_ads_customer_id || null,
            ga4PropertyId: clientRow.ga4_property_id || null,
            gscSiteUrl: clientRow.gsc_site_url || null,
            gtmId: clientRow.gtm_id || null,
            driveFolderId: clientRow.drive_folder_id || null,
            language: clientRow.domain === 'bestproperty.biz' ? 'en' : 'id',
            dataRange: getDateRange(signalHistory),
            eventMappings: eventMappings.map((row) => ({
                eventName: row.event_name,
                displayName: row.display_name,
            })),
            history,
            dailySeries,
            seoHighlights,
            divisionCoverage,
            divisionOperations,
            divisionScores,
            integration,
            topCampaigns: summarizeTopCampaigns(adsRows),
            funnelHealth: buildFunnelHealth(analyticsRows),
            sourceOfConversion: buildSourceOfConversion(analyticsRows),
            healthExplainability: buildHealthExplainability(adsRows, analyticsRows, seoRows, backlinkRows),
            investmentAllocation: buildInvestmentAllocation(adsRows),
            whatWeDid,
            whatWeWillDoNext,
            strategyExplanation: buildStrategyExplanation(actionRowsRaw, periodComparison, divisionScores, continuity),
            feedbackLoop: buildFeedbackLoop(feedbackRowsRaw),
            operationsLog: combinedTaskRows.slice(0, 5),
            serviceContinuity: continuity,
            aiAnalyst: buildAiSummary(clientRow, continuity),
            insightConfidence: buildInsightConfidence(
                safeNumber((latestSnapshotRaw[0] || {}).confidence_score),
                signalHistory,
                deepInsights
            ),
            clientAssurance,
            workerPulse,
            competitorSnapshot,
            winningPatterns,
            resourceCenter,
            deepInsights,
            periodComparison,
            generatedAt: new Date().toISOString(),
            timezone: JAKARTA_TZ,
        };

        return payload;
    } finally {
        db.close();
    }
}

module.exports = {
    generateClientData,
};
