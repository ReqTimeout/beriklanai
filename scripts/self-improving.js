// scripts/self-improving.js
// TASK 7 — Memory Permanen Sistem + Self-Improving Loop
'use strict';

const fs = require('fs');
const path = require('path');

const sqlite3 = require('sqlite3').verbose();
const DB_PATH = '/root/.openclaw/workspace/agency.db';
let _db;
function getDb() {
    if (!_db) _db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);
    return _db;
}
function dbAll(sql, params = []) {
    return new Promise((r, j) => getDb().all(sql, params, (e, rows) => e ? j(e) : r(rows || [])));
}

const MEMORY_FILE = '/root/.openclaw/workspace/MEMORY.md';
const MEMORY_DIR  = '/root/.openclaw/workspace/memory';

// ---------------------------------------------------------------------------
// appendDailyLog — append learning/correction ke file daily memory
// ---------------------------------------------------------------------------
function appendDailyLog(section, content) {
    const today = new Date().toISOString().split('T')[0];
    const filePath = path.join(MEMORY_DIR, `${today}.md`);
    const time = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const entry = `\n## [${time} WIB] ${section}\n${content}\n`;

    try {
        if (!fs.existsSync(MEMORY_DIR)) fs.mkdirSync(MEMORY_DIR, { recursive: true });
        if (!fs.existsSync(filePath)) {
            fs.writeFileSync(filePath, `# Memory - ${today}\n`, 'utf8');
        }
        fs.appendFileSync(filePath, entry, 'utf8');
        console.log(`[self-improving] Appended to ${filePath}`);
        return true;
    } catch (e) {
        console.error('[self-improving] appendDailyLog failed:', e.message);
        return false;
    }
}

// ---------------------------------------------------------------------------
// writeToMemory — upsert section block di MEMORY.md
// Jika section sudah ada, update nilainya. Jika belum ada, append di akhir.
// ---------------------------------------------------------------------------
function writeToMemory(section, content) {
    try {
        let memContent = '';
        if (fs.existsSync(MEMORY_FILE)) {
            memContent = fs.readFileSync(MEMORY_FILE, 'utf8');
        }

        const header = `## ${section}`;
        const newBlock = `${header}\n${content}\n`;

        if (memContent.includes(header)) {
            // Replace existing section block until next ## header
            const sectionRegex = new RegExp(
                `(## ${escapeRegex(section)}\\n)[\\s\\S]*?(?=\\n## |$)`,
                'g'
            );
            memContent = memContent.replace(sectionRegex, newBlock);
        } else {
            // Append new section
            memContent = memContent.trimEnd() + '\n\n' + newBlock;
        }

        // Update timestamp in first line
        memContent = memContent.replace(
            /^# Terakhir diperbarui:.*/m,
            `# Terakhir diperbarui: ${new Date().toLocaleDateString('id-ID', { timeZone: 'Asia/Jakarta' })}`
        );

        fs.writeFileSync(MEMORY_FILE, memContent, 'utf8');
        appendDailyLog(`MEMORY UPDATE: ${section}`, content);
        console.log(`[self-improving] writeToMemory: section "${section}" updated`);
        return true;
    } catch (e) {
        console.error('[self-improving] writeToMemory failed:', e.message);
        return false;
    }
}

// ---------------------------------------------------------------------------
// logCorrection — tulis koreksi operator ke memory harian
// Dipanggil saat operator memperbaiki kesalahan sistem
// ---------------------------------------------------------------------------
function logCorrection(context, before, after) {
    const body = `- **Context:** ${context}\n- **Before:** ${before}\n- **After:** ${after}`;
    appendDailyLog('KOREKSI OPERATOR', body);
}

// ---------------------------------------------------------------------------
// logLearning — tulis learning baru dari analysis/insight
// ---------------------------------------------------------------------------
function logLearning(source, insight) {
    const body = `- **Source:** ${source}\n- **Insight:** ${insight}`;
    appendDailyLog('LEARNING BARU', body);
}

// ---------------------------------------------------------------------------
// readMemory — load MEMORY.md sebagai string (untuk dipakai otak)
// ---------------------------------------------------------------------------
function readMemory() {
    try {
        if (!fs.existsSync(MEMORY_FILE)) return '';
        return fs.readFileSync(MEMORY_FILE, 'utf8');
    } catch (e) {
        console.error('[self-improving] readMemory failed:', e.message);
        return '';
    }
}

// ---------------------------------------------------------------------------
// selfAudit — cek konsistensi staus task vs kondisi aktual
// Tanpa LLM, deterministic checks only
// ---------------------------------------------------------------------------
async function selfAudit() {
    console.log('[self-improving] Running self audit...');
    const checks = [];

    // 1. Cek MEMORY.md ada dan tidak kosong
    if (!fs.existsSync(MEMORY_FILE) || fs.statSync(MEMORY_FILE).size < 100) {
        checks.push('WARN: MEMORY.md tidak ada atau kosong');
    } else {
        checks.push('OK: MEMORY.md tersedia');
    }

    // 2. Cek memory daily log hari ini
    const today = new Date().toISOString().split('T')[0];
    const dailyPath = path.join(MEMORY_DIR, `${today}.md`);
    if (fs.existsSync(dailyPath)) {
        checks.push(`OK: Daily log ${today} tersedia`);
    } else {
        checks.push(`INFO: Daily log ${today} belum ada (normal jika belum ada koreksi hari ini)`);
    }

    // 3. Cek directory clients memory
    const clientsDir = path.join(MEMORY_DIR, 'clients');
    if (fs.existsSync(clientsDir)) {
        const clientFiles = fs.readdirSync(clientsDir).length;
        checks.push(`OK: Memory clients tersedia (${clientFiles} file)`);
    } else {
        checks.push('WARN: Directory memory/clients tidak ditemukan');
    }

    const report = checks.join('\n');
    console.log('[self-improving] Audit result:\n' + report);
    appendDailyLog('SELF AUDIT', report);
    return checks;
}

function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}


/**
 * Ukur pencapaian tujuan konversi client vs KPI target yang tersimpan di DB.
 * Dipanggil setelah conversion funnel audit selesai untuk setiap client.
 * @param {string|number} clientId
 * @param {string} clientName
 * @param {number} actualConversions - Jumlah konversi aktual dari audit terbaru
 */
async function measureConversionGoals(clientId, clientName, actualConversions) {
    try {
        const rows = await dbAll(
            `SELECT kpi_name, kpi_target, objective_type FROM client_objectives
             WHERE client_id = ? AND status = 'active'
               AND (LOWER(kpi_name) LIKE '%conv%' OR objective_type = 'conversion')
             ORDER BY created_at DESC LIMIT 5`,
            [clientId]
        );

        if (!rows.length) return; // Tidak ada KPI konversi tersimpan

        const lines = [];
        for (const obj of rows) {
            const pct = obj.kpi_target > 0 ? ((actualConversions / obj.kpi_target) * 100).toFixed(1) : 'N/A';
            const status = obj.kpi_target > 0
                ? (actualConversions >= obj.kpi_target ? '✅ TERCAPAI' : actualConversions / obj.kpi_target >= 0.5 ? '⚠️ BELUM' : '🔴 KRITIS')
                : 'N/A';
            lines.push(`${obj.kpi_name}: aktual=${actualConversions} target=${obj.kpi_target} (${pct}%) → ${status}`);
        }
        appendDailyLog(`GOAL TRACKING - ${clientName}`, lines.join('\n'));

    } catch (e) {
        appendDailyLog(`GOAL TRACKING ERROR - ${clientName}`, e.message);
    }
}

module.exports = { writeToMemory, appendDailyLog, logCorrection, logLearning, readMemory, selfAudit, measureConversionGoals };

// Jika dijalankan langsung
if (require.main === module) {
    selfAudit().then(() => process.exit(0));
}
