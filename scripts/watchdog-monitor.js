// scripts/watchdog-monitor.js
// Watchdog System (SOP Agency OS v2) - NO LLM
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { sendAlert } = require('./middleware/alert');
const { GoogleDriveClient } = require('./middleware/skill-bridge');

const drive = new GoogleDriveClient();

function ageHours(ts) {
    if (!ts || ts === 0) return Number.POSITIVE_INFINITY;
    return (Date.now() - ts) / (1000 * 60 * 60);
}

function parseSheetDate(dateStr) {
    if (!dateStr) return null;
    // Handle formats: "29/3/2026, 07:16:39", "29/03/2026 07:16:39", "Maret 29", "2026-03-29 07:16"
    const parts = dateStr.match(/(\d+)\/(\d+)\/(\d+),? (\d+):(\d+)/);
    if (parts) {
        const [_, d, m, y, h, min] = parts;
        return new Date(`${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}T${h.padStart(2, '0')}:${min.padStart(2, '0')}:00+07:00`).getTime();
    }
    
    // ISO-ish format "2026-03-29 07:16"
    const isoParts = dateStr.match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
    if (isoParts) {
        const [_, y, m, d, h, min] = isoParts;
        return new Date(`${y}-${m}-${d}T${h}:${min}:00+07:00`).getTime();
    }

    // Handle "Maret 29" style if present
    if (dateStr.includes(' ')) {
        const d = new Date(dateStr + ' ' + new Date().getFullYear() + ' GMT+0700');
        if (!isNaN(d.getTime())) return d.getTime();
    }

    const d2 = new Date(dateStr);
    return isNaN(d2.getTime()) ? null : d2.getTime();
}

function getPossibleTabs(service) {
    const now = new Date();
    const monthYear = now.toLocaleString('id-ID', {
        month: 'long',
        year: 'numeric',
        timeZone: 'Asia/Jakarta',
    }).replace(/\s+/g, '_');

    const mapping = {
        'google-ads': [`Ads_Log_${monthYear}`],
        'analytics': ['Analysis'],
        'gsc': ['GSC Index Log', 'GSC_Index_Log_Publish', 'GSC_Index_Log_Sitemap'],
        'backlink': ['Backlink_Log_Publish', 'Backlink_Log_Sitemap', 'Backlink Log'],
        'seo': ['Analysis']
    };

    return mapping[service] || ['Analysis'];
}

async function checkSheetFreshness(sheetId, service) {
    const tabs = getPossibleTabs(service);
    for (const tabName of tabs) {
        try {
            const range = `${tabName}!A2:A`;
            // Range segment must be URL-encoded for tab names containing spaces.
            const encodedRange = encodeURIComponent(range);
            const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${encodedRange}`, 'GET');
            if (res.values && res.values.length > 0) {
                // Check multiple columns for date
                const lastRow = res.values[res.values.length - 1];
                for (const cell of lastRow) {
                    const lastDate = parseSheetDate(cell);
                    if (lastDate) return lastDate;
                }
            }
        } catch (e) {
            // Only log if it's not a range error
            const msg = e.message || '';
            if (!msg.includes('Unable to parse range')) {
                console.warn(`[Watchdog] Sheet check failed for ${service} tab ${tabName}: ${msg}`);
            }
        }
    }
    return null;
}

async function runWatchdog() {
    console.log("[Watchdog] Starting system health check...");
    
    try {
        const clients = await new Promise(resolve => {
            db.all(`SELECT c.nama, c.client_id, s.service, s.sheet_id 
                    FROM clients c 
                    JOIN service_sheets s ON c.client_id = s.client_id 
                    WHERE c.status = 'active'`, (err, rows) => resolve(rows || []));
        });

        let issues = [];
        for (const c of clients) {
            const lastUpdate = await checkSheetFreshness(c.sheet_id, c.service);
            const age = ageHours(lastUpdate);
            const limit = c.service === 'google-ads' ? 26 : 8; 

            if (age > limit) {
                issues.push(`• ${c.nama} (${c.service}): Update terakhir ${age.toFixed(1)} jam lalu`);
            }
        }

        const status = issues.length === 0 ? 'success' : 'warning';
        const statusLabel = issues.length === 0 ? 'All sheets updated' : `Issues detected: ${issues.length}`;
        await sendAlert(
            'INFO',
            'SYSTEM_HEALTH_DAILY',
            'System',
            statusLabel,
            `Status Update Sheet:\n${issues.length > 0 ? issues.join('\n') : 'Semua sheet klien terupdate sesuai jadwal.'}`,
            'Jika sheet tertinggal, sistem akan mencoba sinkronisasi ulang secara otomatis.'
        );
    } catch (e) {
        console.error("[Watchdog] Failed:", e);
    } finally {
        db.close();
    }
}

module.exports = { runWatchdog };

if (require.main === module) { 
    runWatchdog().catch(console.error); 
}
