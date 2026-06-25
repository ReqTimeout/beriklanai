const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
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

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function ensurePortfolioSummaryTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS portfolio_weekly_summary_log (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            week_key TEXT NOT NULL,
            clients_count INTEGER DEFAULT 0,
            total_conversions REAL DEFAULT 0,
            total_spend REAL DEFAULT 0,
            avg_roas REAL DEFAULT 0,
            avg_confidence REAL DEFAULT 0,
            summary_text TEXT NOT NULL,
            doc_id TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

function getWeekKey() {
    const now = new Date();
    const y = now.getUTCFullYear();
    const start = new Date(Date.UTC(y, 0, 1));
    const day = Math.floor((now - start) / 86400000);
    const week = Math.ceil((day + start.getUTCDay() + 1) / 7);
    return `${y}-W${String(week).padStart(2, '0')}`;
}

async function fetchWeeklyPortfolioRows() {
    return dbAll(
        `SELECT s.client_id,
                c.nama,
                s.metrics_json,
                s.confidence_score,
                s.created_at
         FROM client_strategy_snapshots s
         JOIN clients c ON c.client_id = s.client_id
         WHERE s.report_type = 'weekly'
           AND s.created_at >= datetime('now', '-8 days')
         ORDER BY s.created_at DESC`
    );
}

function parseMetrics(raw) {
    try {
        return JSON.parse(raw || '{}');
    } catch {
        return {};
    }
}

function buildSummary(rows) {
    const latestByClient = new Map();
    for (const row of rows) {
        if (!latestByClient.has(row.client_id)) {
            latestByClient.set(row.client_id, row);
        }
    }

    const statsRows = [...latestByClient.values()].map((row) => {
        const metrics = parseMetrics(row.metrics_json);
        const kpi = metrics.kpi || {};
        return {
            clientId: row.client_id,
            name: row.nama,
            conversions: Number(kpi.totalConversions || 0),
            spend: Number(kpi.totalSpend || 0),
            roas: Number(kpi.roas || 0),
            confidence: Number(row.confidence_score || 0),
        };
    });

    const clientsCount = statsRows.length;
    const totalConversions = statsRows.reduce((acc, r) => acc + r.conversions, 0);
    const totalSpend = statsRows.reduce((acc, r) => acc + r.spend, 0);
    const avgRoas = clientsCount ? statsRows.reduce((acc, r) => acc + r.roas, 0) / clientsCount : 0;
    const avgConfidence = clientsCount ? statsRows.reduce((acc, r) => acc + r.confidence, 0) / clientsCount : 0;
    const topClients = [...statsRows]
        .sort((a, b) => b.conversions - a.conversions)
        .slice(0, 5);

    const lines = [
        `Portfolio Weekly Intelligence (${getWeekKey()})`,
        '',
        `Total client aktif (terlapor): ${clientsCount}`,
        `Total conversions: ${Math.round(totalConversions)}`,
        `Total spend: Rp${Math.round(totalSpend).toLocaleString('id-ID')}`,
        `Average ROAS proxy: ${avgRoas.toFixed(2)}`,
        `Average confidence strategist: ${avgConfidence.toFixed(2)}`,
        '',
        'Top client by conversions:',
        ...(topClients.length
            ? topClients.map((row, idx) => `${idx + 1}. ${row.name} (${row.clientId}) -> conv ${Math.round(row.conversions)}, spend Rp${Math.round(row.spend).toLocaleString('id-ID')}, roas ${row.roas.toFixed(2)}`)
            : ['1. Belum ada data snapshot weekly.']),
    ];

    return {
        stats: {
            clientsCount,
            totalConversions,
            totalSpend,
            avgRoas,
            avgConfidence,
        },
        summaryText: lines.join('\n'),
    };
}

async function maybePublishDoc(summaryText) {
    const folderId = process.env.PORTFOLIO_SUMMARY_FOLDER_ID || '';
    if (!folderId) return { docId: null };

    const title = `Portfolio Weekly Intelligence - ${getWeekKey()}`;
    const doc = await drive.createDoc(title, folderId);
    await drive.updateDoc(doc.id, summaryText);
    return { docId: doc.id };
}

async function runPortfolioWeeklySummary() {
    await ensurePortfolioSummaryTable();

    const rows = await fetchWeeklyPortfolioRows();
    const { stats, summaryText } = buildSummary(rows);
    const weekKey = getWeekKey();

    const docPayload = await maybePublishDoc(summaryText).catch((error) => ({ docId: null, error: error.message }));

    await dbRun(
        `INSERT INTO portfolio_weekly_summary_log
         (week_key, clients_count, total_conversions, total_spend, avg_roas, avg_confidence, summary_text, doc_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            weekKey,
            stats.clientsCount,
            stats.totalConversions,
            stats.totalSpend,
            stats.avgRoas,
            stats.avgConfidence,
            summaryText,
            docPayload.docId || null,
        ]
    );

    await logDecisionAudit({
        clientId: null,
        decisionType: 'portfolio_weekly_summary',
        reportType: 'weekly',
        decisionPayload: {
            weekKey,
            clientsCount: stats.clientsCount,
            totalConversions: stats.totalConversions,
            totalSpend: stats.totalSpend,
            docId: docPayload.docId || null,
            docError: docPayload.error || null,
        },
        skillExpected: 'marketing-analytics,google-docs-skill',
        skillUsed: docPayload.error ? 'marketing-analytics,google-docs-skill' : 'marketing-analytics,google-docs-skill',
        complianceStatus: docPayload.error ? 'fallback' : 'ok',
        fallbackUsed: Boolean(docPayload.error),
        confidenceScore: Number(stats.avgConfidence || 0),
    });

    await sendAlert(
        'INFO',
        'PORTFOLIO_WEEKLY_INTELLIGENCE',
        'Agency Portfolio',
        `${summaryText}${docPayload.docId ? `\n\nDoc: https://docs.google.com/document/d/${docPayload.docId}` : ''}`
    );

    return {
        weekKey,
        ...stats,
        docId: docPayload.docId || null,
        docError: docPayload.error || null,
    };
}

module.exports = {
    runPortfolioWeeklySummary,
};

if (require.main === module) {
    runPortfolioWeeklySummary()
        .then((result) => {
            console.log('[PortfolioWeeklySummary] Done:', result);
            process.exit(0);
        })
        .catch((error) => {
            console.error('[PortfolioWeeklySummary] Error:', error.message);
            process.exit(1);
        });
}
