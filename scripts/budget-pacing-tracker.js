// scripts/budget-pacing-tracker.js
// TASK 8: Budget pacing alert + A/B test detector + lead response tracker (no LLM, deterministic)

const sqlite3 = require('sqlite3').verbose();
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { logLearning } = require('./self-improving');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function isoDate(d) { return d.toISOString().split('T')[0]; }

function formatRp(n) { return Number(n || 0).toLocaleString('id-ID'); }

// ─── Budget Pacing ────────────────────────────────────────────────────────────
// Compares MTD spend vs expected pace (linear) across all clients/platforms
async function checkBudgetPacing() {
    const now = new Date();
    const dayOfMonth = now.getDate();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const expectedPacePct = (dayOfMonth / daysInMonth) * 100;

    const spendRows = await dbAll(
        `SELECT client_id, platform, SUM(spend) as mtd_spend
         FROM ads_snapshots
         WHERE date(timestamp) >= ?
         GROUP BY client_id, platform`,
        [monthStart]
    );

    if (!spendRows.length) return [];

    const clients = await dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active'`);
    const clientMap = new Map(clients.map(c => [c.client_id, c.nama]));

    const insights = [];

    for (const row of spendRows) {
        const clientName = clientMap.get(row.client_id) || row.client_id;
        const spent = row.mtd_spend || 0;
        if (spent < 1000) continue; // ignore negligible spend

        // Project monthly total at current daily pace
        const dailyAvg = spent / dayOfMonth;
        const projectedTotal = dailyAvg * daysInMonth;
        // Effective pace: what % of projected total is spent so far
        const spendPacePct = (dayOfMonth / daysInMonth) * 100; // linear reference = expectedPacePct
        // Deviation: actual spend fraction of projected vs expected time fraction
        const actualFraction = projectedTotal > 0 ? (spent / projectedTotal) * 100 : 0;
        const delta = actualFraction - expectedPacePct;

        if (delta > 20) {
            await sendAlert('WARNING', 'BUDGET_PACING_OVER', clientName,
                `⚡ Budget pacing OVER — ${row.platform.toUpperCase()}. Terpakai ${actualFraction.toFixed(0)}% dari proyeksi (hari ${dayOfMonth}/${daysInMonth}). MTD spend: Rp${formatRp(spent)}. Pertimbangkan lower bid atau daily cap.`);
            insights.push(`${clientName} ${row.platform}: over-pace +${delta.toFixed(0)}%`);
        } else if (delta < -25) {
            await sendAlert('INFO', 'BUDGET_PACING_UNDER', clientName,
                `📉 Budget pacing UNDER — ${row.platform.toUpperCase()}. Baru ${actualFraction.toFixed(0)}% dari proyeksi (hari ${dayOfMonth}/${daysInMonth}). MTD spend: Rp${formatRp(spent)}. Cek bid strategy atau extend delivery window.`);
            insights.push(`${clientName} ${row.platform}: under-pace ${delta.toFixed(0)}%`);
        }
    }

    return insights;
}

// ─── A/B Test Detector ────────────────────────────────────────────────────────
// Detects campaigns with significantly diverging CTR within a client+platform group
async function detectABTests() {
    const since = isoDate(new Date(Date.now() - 7 * 86400000));

    const campaigns = await dbAll(
        `SELECT client_id, campaign_name, platform,
                AVG(CASE WHEN impressions > 0 THEN CAST(clicks AS REAL) / impressions ELSE 0 END) AS avg_ctr,
                SUM(impressions) AS total_impressions,
                SUM(conversions) AS total_conv
         FROM ads_snapshots
         WHERE date(timestamp) >= ?
         GROUP BY client_id, campaign_name, platform
         HAVING total_impressions > 500`,
        [since]
    );

    const clients = await dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active'`);
    const clientMap = new Map(clients.map(c => [c.client_id, c.nama]));

    // Group by (client_id, platform)
    const groups = {};
    for (const c of campaigns) {
        const key = `${c.client_id}|${c.platform}`;
        if (!groups[key]) groups[key] = { clientId: c.client_id, platform: c.platform, items: [] };
        groups[key].items.push(c);
    }

    const findings = [];

    for (const { clientId, platform, items } of Object.values(groups)) {
        if (items.length < 2) continue;

        const withCTR = items.filter(i => i.avg_ctr > 0).sort((a, b) => b.avg_ctr - a.avg_ctr);
        if (withCTR.length < 2) continue;

        const best = withCTR[0];
        const worst = withCTR[withCTR.length - 1];
        const diffPct = best.avg_ctr > 0 ? ((best.avg_ctr - worst.avg_ctr) / best.avg_ctr) * 100 : 0;

        if (diffPct >= 30) {
            const clientName = clientMap.get(clientId) || clientId;
            await sendAlert('INFO', 'AB_TEST_DETECTED', clientName,
                `🧪 Variasi performa campaign terdeteksi (${platform.toUpperCase()}):\n` +
                `Top: "${best.campaign_name}" CTR ${(best.avg_ctr * 100).toFixed(2)}% conv ${best.total_conv}\n` +
                `Low: "${worst.campaign_name}" CTR ${(worst.avg_ctr * 100).toFixed(2)}% conv ${worst.total_conv}\n` +
                `Selisih CTR: ${diffPct.toFixed(0)}%. Pause low performer atau jadikan A/B test terukur.`);
            findings.push(`${clientName}: ${platform} CTR spread ${diffPct.toFixed(0)}% — best "${best.campaign_name}"`);
        }
    }

    return findings;
}

// ─── Lead Response Tracker ────────────────────────────────────────────────────
// Detects 3 consecutive daily drops in conversions from funnel snapshots
async function trackLeadResponse() {
    const clients = await dbAll(`SELECT client_id, nama FROM clients WHERE status = 'active'`);
    const alerts = [];

    for (const client of clients) {
        const rows = await dbAll(
            `SELECT date(audit_date) AS day, SUM(conversions) AS total_conv
             FROM conversion_funnel_snapshots
             WHERE client_id = ? AND date(audit_date) >= date('now', '-7 days')
             GROUP BY day
             ORDER BY day DESC
             LIMIT 7`,
            [client.client_id]
        );

        if (rows.length < 3) continue;

        const d = rows.slice(0, 3); // [most recent, day-2, day-3]
        const isDropping = d[0].total_conv < d[1].total_conv && d[1].total_conv < d[2].total_conv;

        if (isDropping && d[2].total_conv > 0) {
            const pctDrop = Math.abs(((d[0].total_conv - d[2].total_conv) / d[2].total_conv) * 100).toFixed(0);
            await sendAlert('WARNING', 'LEAD_RESPONSE_DROP', client.nama,
                `📉 Konversi turun 3 hari berturut-turut: ${d[2].total_conv} → ${d[1].total_conv} → ${d[0].total_conv}. ` +
                `Drop ${pctDrop}% — cek LP, form validation, WA response time, dan budget pace.`);
            alerts.push(`${client.nama}: 3-day conv drop ${pctDrop}%`);
        }
    }

    return alerts;
}

// ─── Main Runner ──────────────────────────────────────────────────────────────
async function runBudgetPacingCheck() {
    console.log('[Budget-Pacing] Starting daily intelligence check...');

    const [pacing, abTests, leadAlerts] = await Promise.all([
        checkBudgetPacing().catch(e => { console.error('[Budget-Pacing] pacing error:', e.message); return []; }),
        detectABTests().catch(e => { console.error('[Budget-Pacing] A/B error:', e.message); return []; }),
        trackLeadResponse().catch(e => { console.error('[Budget-Pacing] lead error:', e.message); return []; })
    ]);

    await trackActivity('analytics', 1);

    const allInsights = [...pacing, ...abTests, ...leadAlerts];
    if (allInsights.length > 0) {
        logLearning('Budget Pacing & A/B Check', allInsights.slice(0, 5).join(' | '));
    }

    const result = { pacing: pacing.length, abTests: abTests.length, leadAlerts: leadAlerts.length };
    console.log('[Budget-Pacing] Done:', result);
    return result;
}

module.exports = { runBudgetPacingCheck };

if (require.main === module) {
    runBudgetPacingCheck().then(r => {
        console.log('[Budget-Pacing] Result:', r);
        process.exit(0);
    }).catch(e => {
        console.error('[Budget-Pacing] Fatal:', e);
        process.exit(1);
    });
}
