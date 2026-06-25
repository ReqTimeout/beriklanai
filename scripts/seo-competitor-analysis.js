// scripts/seo-competitor-analysis.js
// TASK 2E: SEO Competitor Analysis baseline + progress tracking

const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const { google } = require('googleapis');
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const { sendAlert } = require('./middleware/alert');
const { trackActivity } = require('./middleware/activity-tracker');
const { logLearning } = require('./self-improving');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
const drive = new GoogleDriveClient();

const auth = new google.auth.GoogleAuth({
    keyFile: path.resolve(__dirname, '..', 'config', 'service_account.json'),
    scopes: ['https://www.googleapis.com/auth/webmasters.readonly']
});
const webmasters = google.webmasters({ version: 'v3', auth });

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || [])));
}

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function(err) { err ? reject(err) : resolve(this); }));
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (err, row) => err ? reject(err) : resolve(row)));
}

function isoDate(d) { return d.toISOString().split('T')[0]; }

async function ensureSchema() {
    await dbRun(`CREATE TABLE IF NOT EXISTS competitor_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        audit_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        keyword TEXT,
        our_position REAL,
        our_clicks INTEGER,
        our_impressions INTEGER,
        competitor_domain TEXT,
        competitor_position REAL,
        gap_score REAL,
        source TEXT,
        raw_data TEXT,
        FOREIGN KEY(client_id) REFERENCES clients(client_id)
    )`);
}

async function ensureCompetitorTab(sheetId) {
    try {
        await drive.addSheet(sheetId, 'Competitor Analysis');
    } catch (e) {
        const msg = String(e.message || '').toLowerCase();
        if (!msg.includes('already exists') && !msg.includes('duplicate') && !msg.includes('sudah ada')) {
            throw e;
        }
    }

    const headers = [
        'Tanggal Audit', 'Keyword', 'Indexed', 'Posisi Client', 'Klik 30D', 'Impresi 30D',
        'Competitor Domain', 'Posisi Competitor', 'Gap Score', 'Catatan'
    ];

    try {
        const range = encodeURIComponent('Competitor Analysis!A1:J1');
        const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
        if (!res.values) {
            await drive.appendToSheet(sheetId, 'Competitor Analysis!A1', headers);
        }
    } catch {
        await drive.appendToSheet(sheetId, 'Competitor Analysis!A1', headers);
    }
}

function buildKeywordNote(position, indexed) {
    if (!indexed) return 'Belum terindex, prioritaskan perbaikan internal linking + submit ulang GSC.';
    if (position <= 3) return 'Posisi kuat, pertahankan freshness konten dan backlink berkualitas.';
    if (position <= 10) return 'Sudah page 1, dorong CTR dengan title/meta optimization.';
    if (position <= 20) return 'Butuh dorongan authority + refresh konten untuk naik ke page 1.';
    return 'Posisi masih rendah, evaluasi search intent dan struktur konten terhadap kompetitor.';
}

async function getGscTopQueries(siteUrl) {
    if (!siteUrl) return [];
    try {
        const end = new Date();
        const start = new Date();
        start.setDate(start.getDate() - 30);

        const res = await webmasters.searchanalytics.query({
            siteUrl,
            requestBody: {
                startDate: isoDate(start),
                endDate: isoDate(end),
                dimensions: ['query'],
                rowLimit: 20
            }
        });
        return res.data.rows || [];
    } catch {
        return [];
    }
}

// Content gap: keywords in queue with pending status that have no GSC impressions yet
async function findContentGaps(clientId) {
    const gaps = await dbAll(
        `SELECT keyword FROM keywords
         WHERE client_id = ? AND status = 'pending'
           AND (gsc_impressions_30d IS NULL OR gsc_impressions_30d = 0)
         ORDER BY created_at ASC
         LIMIT 10`,
        [clientId]
    );
    return gaps.map(g => g.keyword);
}

async function runSeoCompetitorAnalysis() {
    console.log('[SEO-Competitor] Starting audit...');
    await ensureSchema();

    const clients = await dbAll(
        `SELECT c.client_id, c.nama, c.gsc_site_url, s.sheet_id
         FROM clients c
         JOIN service_sheets s ON c.client_id = s.client_id
         WHERE s.service = 'seo' AND c.status = 'active'`
    );

    if (!clients.length) {
        console.log('[SEO-Competitor] No active SEO clients.');
        return { status: 'no_clients' };
    }

    let ok = 0;
    let failed = 0;

    for (const client of clients) {
        try {
            await ensureCompetitorTab(client.sheet_id);

            const keywords = await dbAll(
                `SELECT keyword, gsc_verdict, gsc_position, gsc_clicks_30d, gsc_impressions_30d
                 FROM keywords
                 WHERE client_id = ?
                 ORDER BY COALESCE(gsc_clicks_30d, 0) DESC, created_at DESC
                 LIMIT 20`,
                [client.client_id]
            );

            const fromGsc = await getGscTopQueries(client.gsc_site_url);
            const gscMap = new Map(fromGsc.map((r) => [r.keys?.[0], r]));

            const rows = [];
            for (const kw of keywords) {
                const ext = gscMap.get(kw.keyword);
                const ourPosition = Number(ext?.position ?? kw.gsc_position ?? 0);
                const ourClicks = Number(ext?.clicks ?? kw.gsc_clicks_30d ?? 0);
                const ourImpressions = Number(ext?.impressions ?? kw.gsc_impressions_30d ?? 0);
                const indexed = String(kw.gsc_verdict || '').toLowerCase().includes('index') || ourImpressions > 0;
                const competitorDomain = '-';
                const competitorPosition = 0;
                const gapScore = ourPosition > 0 ? Math.max(0, ourPosition - 10) : 99;
                const note = buildKeywordNote(ourPosition || 999, indexed);

                rows.push([
                    new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
                    kw.keyword,
                    indexed ? 'Yes' : 'No',
                    ourPosition || '-',
                    ourClicks,
                    ourImpressions,
                    competitorDomain,
                    competitorPosition || '-',
                    gapScore,
                    note
                ]);

                await dbRun(
                    `INSERT INTO competitor_snapshots
                     (client_id, keyword, our_position, our_clicks, our_impressions, competitor_domain, competitor_position, gap_score, source, raw_data)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        client.client_id,
                        kw.keyword,
                        ourPosition || null,
                        ourClicks,
                        ourImpressions,
                        competitorDomain,
                        competitorPosition || null,
                        gapScore,
                        'gsc+keywords',
                        JSON.stringify({ dbKeyword: kw, gsc: ext || null })
                    ]
                );
            }

            for (const row of rows) {
                await drive.appendToSheet(client.sheet_id, 'Competitor Analysis!A1', row);
            }

            const top = await dbGet(
                `SELECT keyword, our_position
                 FROM competitor_snapshots
                 WHERE client_id = ?
                 ORDER BY CASE WHEN our_position IS NULL THEN 999 ELSE our_position END ASC
                 LIMIT 1`,
                [client.client_id]
            );

            const gaps = await findContentGaps(client.client_id);
            let gapMsg = '';
            if (gaps.length > 0) {
                gapMsg = `\nContent gap (belum ranked): ${gaps.slice(0, 5).join(', ')}${gaps.length > 5 ? ` +${gaps.length - 5} lagi` : ''}.`;
                // Write gap rows to sheet
                for (const gapKw of gaps) {
                    await drive.appendToSheet(client.sheet_id, 'Competitor Analysis!A1', [
                        new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }),
                        gapKw,
                        'No',
                        '-',
                        0,
                        0,
                        '-',
                        '-',
                        99,
                        'Content gap: belum ada impressi GSC. Prioritaskan konten baru untuk keyword ini.'
                    ]);
                }
            }

            await sendAlert('INFO', 'SEO_COMPETITOR_AUDIT', client.nama,
                `Competitor analysis update selesai. Keyword dianalisis: ${rows.length}. Top saat ini: ${top?.keyword || '-'} (posisi ${top?.our_position || '-'}).${gapMsg}`);

            if (top?.keyword) {
                logLearning(`SEO Competitor Audit - ${client.nama}`,
                    `Top keyword: ${top.keyword} pos ${top.our_position || '-'}. Gaps: ${gaps.slice(0, 3).join(', ') || 'none'}.`);
            }

            // Sync ringkasan audit ke per-client memory file
            try {
                const memDir = '/root/.openclaw/workspace/memory/clients';
                const slug = (client.domain || String(client.client_id)).replace(/[^a-z0-9]/gi, '-').toLowerCase();
                const memFile = path.join(memDir, `${slug}.md`);
                const block = `\n## Competitor Audit ${new Date().toLocaleDateString('id-ID')}\n` +
                    `- Keywords dianalisis: ${rows.length}\n` +
                    `- Top keyword: ${top?.keyword || '-'} (posisi ${top?.our_position || '-'})\n` +
                    `- Content gaps: ${gaps.slice(0, 5).join(', ') || 'none'}\n`;
                if (require('fs').existsSync(memFile)) {
                    require('fs').appendFileSync(memFile, block, 'utf8');
                }
            } catch (_memErr) { /* non-fatal */ }

            await trackActivity('analytics', 1);
            ok++;
        } catch (e) {
            failed++;
            console.error(`[SEO-Competitor] Error for ${client.nama}:`, e.message);
            await sendAlert('DEGRADED', 'SEO_COMPETITOR_ERROR', client.nama, `Audit competitor gagal: ${e.message}`);
        }
    }

    return { status: failed ? 'degraded' : 'success', ok, failed };
}

module.exports = { runSeoCompetitorAnalysis };

if (require.main === module) {
    runSeoCompetitorAnalysis().then((r) => {
        console.log('[SEO-Competitor] Done:', r);
        process.exit(0);
    }).catch((e) => {
        console.error('[SEO-Competitor] Fatal:', e.message);
        process.exit(1);
    });
}
