const sqlite3 = require('sqlite3').verbose();
const fs = require('fs');
const path = require('path');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { logDecisionAudit } = require('./middleware/decision-audit');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

async function ensureReportingArtifactsTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS reporting_artifacts_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            report_type TEXT NOT NULL,
            snapshot_id INTEGER,
            sheet_id TEXT,
            sheet_url TEXT,
            doc_id TEXT,
            doc_url TEXT,
            status TEXT NOT NULL DEFAULT 'ok',
            error_msg TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

function uniqueNonEmpty(values) {
    return [...new Set((values || []).map((value) => String(value || '').trim()).filter(Boolean))];
}

function getReportingFolderCandidates(client) {
    return uniqueNonEmpty([
        client?.drive_docs_id,
        client?.drive_folder_id,
        process.env.PORTFOLIO_SUMMARY_FOLDER_ID,
    ]);
}

function classifyDriveArtifactError(error) {
    const message = String(error?.message || error || '').trim() || 'unknown_error';
    const lower = message.toLowerCase();
    const permissionDenied = lower.includes('403') && (
        lower.includes('does not have permission')
        || lower.includes('permission denied')
        || lower.includes('forbidden')
    );
    const apiDisabled = lower.includes('has not been used in project')
        || lower.includes('enable it by visiting')
        || (lower.includes('google') && lower.includes('it is disabled'));
    const quotaExceeded = lower.includes('quota') || lower.includes('storage quota');
    const rateLimited = lower.includes('429') || lower.includes('rate-limit') || lower.includes('rate limit');

    if (permissionDenied) {
        return { external: true, code: 'permission_denied', status: 'fallback', message };
    }
    if (apiDisabled) {
        return { external: true, code: 'api_disabled', status: 'fallback', message };
    }
    if (quotaExceeded) {
        return { external: true, code: 'quota_exceeded', status: 'fallback', message };
    }
    if (rateLimited) {
        return { external: true, code: 'rate_limited', status: 'fallback', message };
    }
    return { external: false, code: 'internal_error', status: 'failed', message };
}

async function createSheetWithFolderFallback(client, title) {
    const candidates = getReportingFolderCandidates(client);
    if (!candidates.length) {
        throw new Error('Client reporting folder tidak tersedia.');
    }

    let lastError = null;
    for (const folderId of candidates) {
        try {
            const created = await drive.createSheet(title, folderId);
            return { created, folderId };
        } catch (error) {
            lastError = new Error(`folder ${folderId}: ${error.message}`);
        }
    }

    throw lastError || new Error('Sheet create failed on all configured folders.');
}

async function createDocWithFolderFallback(client, title) {
    const candidates = getReportingFolderCandidates(client);
    if (!candidates.length) {
        throw new Error('Client reporting folder tidak tersedia.');
    }

    let lastError = null;
    for (const folderId of candidates) {
        try {
            const created = await drive.createDoc(title, folderId);
            return { created, folderId };
        } catch (error) {
            lastError = new Error(`folder ${folderId}: ${error.message}`);
        }
    }

    throw lastError || new Error('Doc create failed on all configured folders.');
}

function toCurrency(value) {
    return `Rp${Math.round(Number(value || 0)).toLocaleString('id-ID')}`;
}

function parseJsonArray(raw) {
    if (Array.isArray(raw)) return raw;
    if (typeof raw !== 'string' || !raw.trim()) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return raw.split(',').map((item) => item.trim()).filter(Boolean);
    }
}

function parseJsonObject(raw) {
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
    if (typeof raw !== 'string' || !raw.trim()) return {};
    try {
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function safeRead(filePath) {
    try {
        return fs.readFileSync(filePath, 'utf8');
    } catch {
        return '';
    }
}

function extractBulletValue(markdown, label) {
    const re = new RegExp(`- \\*\\*${label}\\*\\*: (.+)`);
    const match = String(markdown || '').match(re);
    return match ? match[1].trim() : '';
}

function extractNumberedGoals(markdown) {
    return String(markdown || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^\d+\.\s+/.test(line))
        .map((line) => line.replace(/^\d+\.\s+/, '').replace(/\*\*/g, '').trim());
}

function mapRecommendationRows(strategy, actionStatusMap = new Map()) {
    const recommendations = strategy?.recommendations || {};
    const mapping = [
        ['google_ads', 'Ads-Patrol', 'Google Ads'],
        ['meta_ads', 'Meta-Patrol', 'Meta Ads'],
        ['ui_ux', 'Landing-Page-Audit', 'UI/UX'],
        ['content_promo', 'SEO-Writer', 'Content/Promo'],
        ['seo_gsc_backlink', 'GSC-Indexer', 'SEO/GSC/Backlink'],
    ];

    return mapping.flatMap(([key, worker, area]) =>
        (recommendations[key] || []).map((item, index) => {
            const statusInfo = actionStatusMap.get(item) || {};
            return [
                area,
                index === 0 ? 'high' : 'medium',
                item,
                worker,
                strategy?.metrics?.kpi?.totalConversions > 0 ? 'scale conversions' : 'fix conversion bottleneck',
                key === 'ui_ux' ? 'bounce rate / funnel conversion' : 'conversion / ranking / CPA',
                statusInfo.status || 'proposed',
                statusInfo.lastResult || '-',
                statusInfo.updatedAt || '-',
            ];
        })
    );
}

async function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

async function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function getLatestActionStatusMap(clientId) {
    const rows = await dbAll(
        `SELECT recommendation, status, COALESCE(last_result, '') AS last_result,
                COALESCE(last_run_at, updated_at, created_at, '') AS updated_at
         FROM strategy_action_queue
         WHERE client_id = ?
         ORDER BY id DESC`,
        [clientId]
    );

    const map = new Map();
    for (const row of rows) {
        const key = String(row.recommendation || '').trim();
        if (!key || map.has(key)) continue;
        map.set(key, {
            status: String(row.status || '').trim() || 'proposed',
            lastResult: String(row.last_result || '').trim() || '-',
            updatedAt: String(row.updated_at || '').trim() || '-',
        });
    }
    return map;
}

async function getClientContext(client, strategy) {
    const safeDomain = String(client.domain || client.client_id).replace(/[^a-zA-Z0-9.-]/g, '_');
    const memoryRoot = '/root/.openclaw/workspace/memory/clients';
    const profilePath = path.join(memoryRoot, `${safeDomain}_profile.md`);
    const goalsPath = path.join(memoryRoot, `${safeDomain}_goals.md`);
    const ragPath = path.join(memoryRoot, `${safeDomain}_rag`, 'baseline_strategy.md');

    const profile = safeRead(profilePath);
    const goals = safeRead(goalsPath);
    const rag = safeRead(ragPath);
    const objectiveRows = await dbAll(
        `SELECT objective_type, objective_value, kpi_name, kpi_target
         FROM client_objectives
         WHERE client_id = ?
         ORDER BY id ASC`,
        [client.client_id]
    );

    return {
        profile,
        goals,
        rag,
        objectiveRows,
        businessType: extractBulletValue(profile, 'Type'),
        products: extractBulletValue(profile, 'Products'),
        targetMarket: extractBulletValue(profile, 'Target Market'),
        valueProposition: extractBulletValue(profile, 'Value Proposition'),
        goalsList: extractNumberedGoals(goals),
        services: strategy?.metrics?.services || parseJsonArray(client.layanan),
        kpiTargets: parseJsonObject(client.kpi_targets),
        conversionGoals: parseJsonArray(client.conversion_goals),
        profilePath,
        goalsPath,
        ragPath,
    };
}

function buildOnboardingReasoning(strategy, context) {
    const metrics = strategy?.metrics || {};
    const kpi = metrics.kpi || {};
    const reasons = [];

    if (metrics.funnel?.sessions > 0 && kpi.totalConversions === 0) {
        reasons.push(`Traffic ${metrics.funnel.sessions} sesi tanpa conversion, jadi prioritas pertama adalah audit funnel/CTA sebelum scale budget.`);
    }
    if (metrics.googleAds?.spend > 0 && metrics.googleAds?.conversions === 0) {
        reasons.push(`Google Ads sudah spend ${toCurrency(metrics.googleAds.spend)} tanpa conversion, jadi negative keyword dan audit intent wajib didahulukan.`);
    }
    if ((metrics.seo?.indexedKeywords || 0) < (metrics.seo?.totalKeywords || 0)) {
        reasons.push(`SEO sudah punya ${metrics.seo?.indexedKeywords || 0}/${metrics.seo?.totalKeywords || 0} keyword indexed; worker GSC/backlink tetap perlu dorong money page untuk ranking dan landing intent.`);
    }
    if (context.targetMarket || context.valueProposition) {
        reasons.push(`Keputusan diikat ke target audience '${context.targetMarket || '-'}' dan value proposition '${context.valueProposition || '-'}', bukan hanya angka channel.`);
    }

    return reasons;
}

async function dbAllSafe(sql, params = []) {
    try {
        return await dbAll(sql, params);
    } catch {
        return [];
    }
}

async function dbGetSafe(sql, params = []) {
    try {
        return await dbGet(sql, params);
    } catch {
        return null;
    }
}

function compactText(value, maxLen = 180) {
    return String(value || '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

async function buildMonthlySections(clientId, allRec = []) {
    const [executedRows, learningRows, playbookRows, finance] = await Promise.all([
        dbAllSafe(
            `SELECT recommendation, status, COALESCE(last_result, '') AS last_result,
                    COALESCE(last_run_at, updated_at, created_at) AS action_time
             FROM strategy_action_queue
             WHERE client_id = ?
               AND datetime(COALESCE(last_run_at, updated_at, created_at)) >= datetime('now', '-30 days')
             ORDER BY datetime(COALESCE(last_run_at, updated_at, created_at)) DESC
             LIMIT 12`,
            [clientId]
        ),
        dbAllSafe(
            `SELECT detail, next_step, status, severity, source_ref, created_at
             FROM client_learning_audit_log
             WHERE client_id = ?
               AND datetime(created_at) >= datetime('now', '-30 days')
             ORDER BY id DESC
             LIMIT 8`,
            [clientId]
        ),
        dbAllSafe(
            `SELECT pa.status, pa.applied_at, pb.name, pb.version, pb.success_rate
             FROM playbook_applications pa
             LEFT JOIN playbook_bank pb ON pb.id = pa.playbook_id
             WHERE pa.client_id = ?
               AND datetime(pa.applied_at) >= datetime('now', '-90 days')
             ORDER BY datetime(pa.applied_at) DESC
             LIMIT 6`,
            [clientId]
        ),
        dbGetSafe(
            `SELECT SUM(COALESCE(spend, 0)) AS spend,
                    SUM(COALESCE(conversions, 0)) AS conversions,
                    SUM(COALESCE(clicks, 0)) AS clicks,
                    SUM(COALESCE(impressions, 0)) AS impressions
             FROM ads_snapshots
             WHERE client_id = ?
               AND datetime(timestamp) >= datetime('now', '-30 days')`,
            [clientId]
        ),
    ]);

    const doneRows = executedRows.filter((row) => String(row.status || '').toLowerCase() === 'done');
    const strategyExecuted = executedRows
        .slice(0, 6)
        .map((row, idx) => {
            const recommendation = compactText(row.recommendation || 'Action tanpa deskripsi', 130);
            const status = String(row.status || 'proposed').toLowerCase();
            const result = compactText(row.last_result || '', 90);
            return `${idx + 1}. ${recommendation} [${status}]${result ? ` - ${result}` : ''}`;
        });

    const wins = [];
    if (Number(finance?.conversions || 0) > 0) {
        wins.push(`Conversion bulan ini: ${Number(finance.conversions || 0).toLocaleString('id-ID')} dengan spend ${toCurrency(finance.spend || 0)}.`);
    }
    if (Number(finance?.impressions || 0) > 0 && Number(finance?.clicks || 0) > 0) {
        const ctr = (Number(finance.clicks || 0) / Number(finance.impressions || 0)) * 100;
        wins.push(`CTR agregat 30 hari: ${ctr.toFixed(2)}% dari ${Number(finance.clicks || 0).toLocaleString('id-ID')} klik.`);
    }
    if (doneRows.length > 0) {
        wins.push(`Eksekusi berhasil: ${doneRows.length} action selesai pada 30 hari terakhir.`);
    }
    if (wins.length === 0) {
        wins.push('Belum ada win dominan yang tervalidasi bulan ini. Fokus pada quality data dan iterasi funnel.');
    }

    const learnings = learningRows
        .map((row) => compactText(row.detail || row.next_step || row.source_ref || '', 180))
        .filter(Boolean)
        .slice(0, 5);
    if (learnings.length === 0) {
        learnings.push('Belum ada learning terstruktur bulan ini; pastikan setiap action terminal menulis hasil ke learning audit.');
    }

    const nextMonthPlan = allRec.length > 0
        ? allRec.slice(0, 5).map((item) => compactText(item, 150))
        : ['Prioritaskan eksperimen low-risk untuk menaikkan conversion rate dan menurunkan CPA.'];

    const playbookUpdates = playbookRows.length > 0
        ? playbookRows.map((row, idx) => {
            const name = compactText(row.name || 'Playbook', 80);
            const version = row.version ? `v${row.version}` : 'v-';
            const status = String(row.status || 'pending').toLowerCase();
            const successRate = Number(row.success_rate || 0) > 0
                ? `success ${Number(row.success_rate).toFixed(2)}`
                : 'success n/a';
            return `${idx + 1}. ${name} ${version} [${status}] (${successRate})`;
        })
        : ['1. Belum ada playbook update pada 90 hari terakhir.'];

    const spend = Number(finance?.spend || 0);
    const conv = Number(finance?.conversions || 0);
    const clicks = Number(finance?.clicks || 0);
    const cpa = conv > 0 ? spend / conv : 0;
    const roasProxy = spend > 0 ? conv / spend : 0;

    const executiveSummary = conv > 0
        ? `30 hari terakhir menghasilkan ${conv.toLocaleString('id-ID')} conversion dengan spend ${toCurrency(spend)} (CPA ${cpa > 0 ? toCurrency(cpa) : '-'}) dan fokus scale pada action ber-status done.`
        : `30 hari terakhir belum menghasilkan conversion dari spend ${toCurrency(spend)}; prioritas bulan depan adalah audit funnel, intent traffic, dan quality execution.`;

    const financialSummary = [
        `- Spend 30 hari: ${toCurrency(spend)}`,
        `- Conversions 30 hari: ${conv.toLocaleString('id-ID')}`,
        `- Clicks 30 hari: ${clicks.toLocaleString('id-ID')}`,
        `- CPA: ${cpa > 0 ? toCurrency(cpa) : '-'}`,
        `- ROAS Proxy: ${roasProxy.toFixed(4)}`,
    ];

    return {
        executiveSummary,
        strategyExecuted,
        wins,
        learnings,
        playbookUpdates,
        nextMonthPlan,
        financialSummary,
    };
}

async function buildDocBody(client, reportType, strategy) {
    const metrics = strategy?.metrics || {};
    const kpi = metrics.kpi || {};
    const rec = strategy?.recommendations || {};
    const context = await getClientContext(client, strategy);

    const allRec = [
        ...(rec.google_ads || []),
        ...(rec.meta_ads || []),
        ...(rec.ui_ux || []),
        ...(rec.content_promo || []),
        ...(rec.seo_gsc_backlink || []),
    ].slice(0, 8);

    const reasoning = buildOnboardingReasoning(strategy, context);
    const objectiveLines = context.objectiveRows.map((row) => {
        const kpiTarget = row.kpi_name ? `${row.kpi_name}${row.kpi_target ? `=${row.kpi_target}` : ''}` : row.objective_type;
        return `- ${row.objective_value || row.objective_type} (${kpiTarget})`;
    });

    const actionStatusMap = await getLatestActionStatusMap(client.client_id);
    const delegationRows = mapRecommendationRows(strategy, actionStatusMap);
    const monthlySections = reportType === 'monthly'
        ? await buildMonthlySections(client.client_id, allRec)
        : null;
    const summaryText = monthlySections?.executiveSummary || strategy?.executiveSummary || 'Summary belum tersedia.';

    const lines = [
        `${reportType.toUpperCase()} REPORT SUMMARY`,
        `Client: ${client.nama} (${client.client_id})`,
        `Generated: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`,
        `Snapshot ID: ${strategy?.snapshotId || '-'}`,
        '',
        'Business Context',
        `- Type: ${context.businessType || '-'}`,
        `- Target Audience: ${context.targetMarket || '-'}`,
        `- Value Proposition: ${context.valueProposition || '-'}`,
        `- Services Active: ${(context.services || []).join(', ') || '-'}`,
        `- Primary Goals: ${(context.goalsList.length ? context.goalsList : context.conversionGoals).join(' | ') || '-'}`,
        '',
        'Executive Summary',
        summaryText,
        '',
        'Evidence 90 Hari',
        `- Sessions: ${Number(metrics.funnel?.sessions || 0).toLocaleString('id-ID')}`,
        `- Top Source: ${metrics.funnel?.topSource || '-'}`,
        `- Top Landing: ${metrics.funnel?.topLanding || '-'}`,
        `- Google Ads Spend: ${toCurrency(metrics.googleAds?.spend || 0)} | Clicks: ${Number(metrics.googleAds?.clicks || 0).toLocaleString('id-ID')} | Conv: ${metrics.googleAds?.conversions || 0}`,
        `- SEO Indexed: ${metrics.seo?.indexedKeywords || 0}/${metrics.seo?.totalKeywords || 0} | Best Rank: ${metrics.seo?.bestPosition || '-'}`,
        '',
        'KPI Ringkas',
        `- Total Conversion: ${kpi.totalConversions || 0}`,
        `- Paid Conversion: ${kpi.paidConversions || 0}`,
        `- Total Spend: ${toCurrency(kpi.totalSpend || 0)}`,
        `- CPA: ${kpi.cpa > 0 ? toCurrency(kpi.cpa) : '-'}`,
        `- ROAS Proxy: ${Number(kpi.roas || 0).toFixed(2)}`,
        '',
        'OpenClaw Reasoning',
        ...(reasoning.length ? reasoning.map((item, idx) => `${idx + 1}. ${item}`) : ['1. Reasoning belum lengkap karena context bisnis belum tersedia.']),
        '',
        'Action Items',
        ...(allRec.length ? allRec.map((item, idx) => `${idx + 1}. ${item}`) : ['1. Data belum cukup, lanjutkan monitoring.']),
        '',
        'Delegation Plan',
        ...(delegationRows.length
            ? delegationRows.map((row, idx) => `${idx + 1}. [${row[0]}] ${row[2]} -> Worker: ${row[3]} | Status: ${row[6]} | Outcome: ${row[4]}`)
            : ['1. Belum ada delegasi.']),
        '',
        ...(monthlySections ? [
            'Monthly Strategy Sections (Vision Parity)',
            'Strategy Executed',
            ...(monthlySections.strategyExecuted.length
                ? monthlySections.strategyExecuted
                : ['1. Belum ada strategy execution bulan ini.']),
            '',
            'Wins',
            ...monthlySections.wins.map((item, idx) => `${idx + 1}. ${item}`),
            '',
            'Learnings',
            ...monthlySections.learnings.map((item, idx) => `${idx + 1}. ${item}`),
            '',
            'Playbook Updates',
            ...monthlySections.playbookUpdates,
            '',
            'Next Month Plan',
            ...monthlySections.nextMonthPlan.map((item, idx) => `${idx + 1}. ${item}`),
            '',
            'Financial Summary',
            ...monthlySections.financialSummary,
            '',
        ] : []),
        'Reference Files',
        `- Profile: ${context.profilePath}`,
        `- Goals: ${context.goalsPath}`,
        `- RAG: ${context.ragPath}`,
    ];

    return lines.join('\n');
}

async function getLatestArtifact(clientId, reportType) {
    return dbGet(
        `SELECT sheet_id, sheet_url, doc_id, doc_url
         FROM reporting_artifacts_log
         WHERE client_id = ? AND report_type = ? AND status = 'ok'
         ORDER BY id DESC
         LIMIT 1`,
        [clientId, reportType]
    );
}

async function getOrCreateReportingSheet(client, existingArtifact = null) {
    if (existingArtifact?.sheet_id) {
        return {
            id: existingArtifact.sheet_id,
            url: existingArtifact.sheet_url || `https://docs.google.com/spreadsheets/d/${existingArtifact.sheet_id}`,
        };
    }

    const title = `Reporting Hub - ${client.nama} - ${new Date().toISOString().split('T')[0]}`;
    const { created } = await createSheetWithFolderFallback(client, title);
    return {
        id: created.spreadsheetId || created.id,
        url: created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${created.spreadsheetId || created.id}`,
    };
}

async function ensureSheetTab(sheetId, tabName) {
    try {
        await drive.addSheet(sheetId, tabName);
    } catch (error) {
        const msg = String(error.message || '').toLowerCase();
        if (!msg.includes('already exists') && !msg.includes('duplicate') && !msg.includes('sudah ada')) {
            throw error;
        }
    }
}

function buildSummaryRow(client, strategy, context) {
    const metrics = strategy?.metrics || {};
    const kpi = metrics.kpi || {};
    return [
        new Date().toISOString(),
        strategy?.snapshotId || '',
        client.client_id,
        client.nama,
        client.domain,
        context.businessType || '-',
        context.targetMarket || '-',
        context.valueProposition || '-',
        (context.services || []).join(', '),
        (context.goalsList.length ? context.goalsList : context.conversionGoals).join(' | '),
        metrics.sinceIso || '-',
        Number(metrics.funnel?.sessions || 0),
        Number(kpi.totalConversions || 0),
        Number(kpi.paidConversions || 0),
        Number(kpi.totalSpend || 0),
        Number(kpi.cpa || 0),
        Number(kpi.roas || 0),
        metrics.funnel?.topSource || '-',
        metrics.funnel?.topLanding || '-',
        metrics.funnel?.topKeyword || '-',
        Number(metrics.seo?.indexedKeywords || 0),
        Number(metrics.seo?.totalKeywords || 0),
        Number(metrics.seo?.bestPosition || 0),
        Number(strategy?.confidenceScore || 0),
        strategy?.executiveSummary || '-',
    ];
}

function buildContextRows(context) {
    const rows = [
        ['business', 'type', context.businessType || '-', 'profile'],
        ['business', 'target_market', context.targetMarket || '-', 'profile'],
        ['business', 'value_proposition', context.valueProposition || '-', 'profile'],
        ['business', 'products', context.products || '-', 'profile'],
        ['operations', 'services_active', (context.services || []).join(', ') || '-', 'strategy'],
    ];

    (context.goalsList.length ? context.goalsList : context.conversionGoals).forEach((goal, index) => {
        rows.push(['goal', `goal_${index + 1}`, goal, 'goals']);
    });

    Object.entries(context.kpiTargets || {}).forEach(([key, value]) => {
        rows.push(['kpi_target', key, String(value), 'client.kpi_targets']);
    });

    context.objectiveRows.forEach((row, index) => {
        rows.push(['objective', `objective_${index + 1}`, `${row.objective_value || row.objective_type}${row.kpi_name ? ` | ${row.kpi_name}` : ''}${row.kpi_target ? `=${row.kpi_target}` : ''}`, 'client_objectives']);
    });

    return rows;
}

async function rewriteSheetArtifact(sheetId, client, reportType, strategy) {
    const context = await getClientContext(client, strategy);
    const summaryHeaders = [[
        'generated_at', 'snapshot_id', 'client_id', 'client_name', 'domain',
        'business_type', 'target_market', 'value_proposition', 'services_active', 'primary_goals',
        'window_start_iso', 'sessions_90d', 'total_conversions', 'paid_conversions', 'total_spend',
        'cpa', 'roas_proxy', 'top_source', 'top_landing', 'top_keyword',
        'indexed_keywords', 'total_keywords', 'best_rank', 'confidence_score', 'executive_summary'
    ]];
    const summaryRow = buildSummaryRow(client, strategy, context);
    const summaryRows = [summaryRow];
    const actionStatusMap = await getLatestActionStatusMap(client.client_id);
    const recommendationHeaders = [['action_area', 'priority', 'recommendation', 'delegated_worker', 'expected_outcome', 'primary_metric', 'worker_status', 'daily_result', 'last_update']];
    const recommendationRows = mapRecommendationRows(strategy, actionStatusMap);
    const contextHeaders = [['section', 'key', 'value', 'source']];
    const contextRows = buildContextRows(context);
    const historyTab = 'Snapshot_History';

    await ensureSheetTab(sheetId, 'Recommendations');
    await ensureSheetTab(sheetId, 'Business_Context');
    await ensureSheetTab(sheetId, historyTab);
    await drive.updateSheetRange(sheetId, 'Sheet1!A1:Y2', [...summaryHeaders, ...summaryRows]);
    await drive.updateSheetRange(sheetId, `Recommendations!A1:I${Math.max(2, recommendationRows.length + 1)}`, [...recommendationHeaders, ...(recommendationRows.length ? recommendationRows : [['-', '-', 'No recommendation', '-', '-', '-', 'proposed', '-', '-']])]);
    await drive.updateSheetRange(sheetId, `Business_Context!A1:D${Math.max(2, contextRows.length + 1)}`, [...contextHeaders, ...(contextRows.length ? contextRows : [['-', '-', '-', '-']])]);

    let hasHistoryHeader = false;
    try {
        const headerRead = await drive.getSheetValues(sheetId, `${historyTab}!A1:Y1`);
        const first = Array.isArray(headerRead?.values?.[0]) ? headerRead.values[0] : [];
        hasHistoryHeader = first[0] === 'generated_at' && first[1] === 'snapshot_id';
    } catch {
        hasHistoryHeader = false;
    }

    if (!hasHistoryHeader) {
        await drive.updateSheetRange(sheetId, `${historyTab}!A1:Y1`, summaryHeaders);
    }
    await drive.appendRowsToSheet(sheetId, `${historyTab}!A1:Y`, [summaryRow]);
}

async function appendSheetRow(sheetId, reportType, strategy) {
    await rewriteSheetArtifact(sheetId, strategy.client || {}, reportType, strategy);
}

async function createDocArtifact(client, reportType, strategy, existingArtifact = null) {
    let doc = existingArtifact?.doc_id
        ? { id: existingArtifact.doc_id }
        : null;

    if (!doc) {
        const docTitle = `${reportType.toUpperCase()} Summary - ${client.nama} - ${new Date().toISOString().split('T')[0]}`;
        const created = await createDocWithFolderFallback(client, docTitle);
        doc = created.created;
    }

    await drive.replaceDoc(doc.id, await buildDocBody(client, reportType, strategy));

    return {
        id: doc.id,
        url: `https://docs.google.com/document/d/${doc.id}`,
    };
}

async function generateDualReportingArtifacts(client, reportType, strategy) {
    await ensureReportingArtifactsTable();

    const result = {
        ok: false,
        sheetId: null,
        sheetUrl: null,
        docId: null,
        docUrl: null,
        error: null,
    };

    try {
        const existingArtifact = await getLatestArtifact(client.client_id, reportType);
        let sheet;
        let doc;
        try {
            sheet = await getOrCreateReportingSheet(client, existingArtifact);
        } catch (error) {
            throw new Error(`sheet_setup_failed: ${error.message}`);
        }

        try {
            strategy.client = client;
            await appendSheetRow(sheet.id, reportType, strategy);
        } catch (error) {
            throw new Error(`sheet_append_failed: ${error.message}`);
        }

        try {
            doc = await createDocArtifact(client, reportType, strategy, existingArtifact);
        } catch (error) {
            throw new Error(`doc_publish_failed: ${error.message}`);
        }

        result.ok = true;
        result.sheetId = sheet.id;
        result.sheetUrl = sheet.url;
        result.docId = doc.id;
        result.docUrl = doc.url;

        await dbRun(
            `INSERT INTO reporting_artifacts_log
             (client_id, report_type, snapshot_id, sheet_id, sheet_url, doc_id, doc_url, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'ok')`,
            [client.client_id, reportType, strategy?.snapshotId || null, sheet.id, sheet.url, doc.id, doc.url]
        );

        await logDecisionAudit({
            clientId: client.client_id,
            decisionType: 'dual_reporting_publish',
            reportType,
            decisionPayload: {
                snapshotId: strategy?.snapshotId || null,
                sheetId: sheet.id,
                docId: doc.id,
            },
            skillExpected: 'google-sheets-api,google-docs-skill',
            skillUsed: 'google-sheets-api,google-docs-skill',
            complianceStatus: 'ok',
            fallbackUsed: false,
            confidenceScore: Number(strategy?.confidenceScore || 0),
        });

        return result;
    } catch (error) {
        const failure = classifyDriveArtifactError(error);
        result.error = failure.message;
        result.errorCode = failure.code;
        result.status = failure.status;

        await dbRun(
            `INSERT INTO reporting_artifacts_log
             (client_id, report_type, snapshot_id, status, error_msg)
             VALUES (?, ?, ?, ?, ?)`,
            [client.client_id, reportType, strategy?.snapshotId || null, failure.status, failure.message]
        );

        await logDecisionAudit({
            clientId: client.client_id,
            decisionType: 'dual_reporting_publish',
            reportType,
            decisionPayload: {
                snapshotId: strategy?.snapshotId || null,
                error: failure.message,
                errorCode: failure.code,
            },
            skillExpected: 'google-sheets-api,google-docs-skill',
            skillUsed: 'google-sheets-api,google-docs-skill',
            complianceStatus: 'fallback',
            fallbackUsed: true,
            confidenceScore: Number(strategy?.confidenceScore || 0),
        });

        return result;
    }
}

module.exports = {
    ensureReportingArtifactsTable,
    generateDualReportingArtifacts,
};
