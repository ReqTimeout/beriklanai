const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

async function ensureDecisionAuditTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS decision_skill_audit (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT,
            decision_type TEXT NOT NULL,
            report_type TEXT,
            decision_payload TEXT,
            skill_expected TEXT NOT NULL,
            skill_used TEXT NOT NULL,
            compliance_status TEXT NOT NULL DEFAULT 'ok',
            fallback_used INTEGER NOT NULL DEFAULT 0,
            confidence_score REAL DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
}

async function logDecisionAudit(payload) {
    await ensureDecisionAuditTable();

    const row = {
        clientId: payload?.clientId || null,
        decisionType: String(payload?.decisionType || 'unknown'),
        reportType: payload?.reportType || null,
        decisionPayload: JSON.stringify(payload?.decisionPayload || {}),
        skillExpected: String(payload?.skillExpected || 'unmapped'),
        skillUsed: String(payload?.skillUsed || 'unmapped'),
        complianceStatus: String(payload?.complianceStatus || 'ok'),
        fallbackUsed: payload?.fallbackUsed ? 1 : 0,
        confidenceScore: Number(payload?.confidenceScore || 0),
    };

    await dbRun(
        `INSERT INTO decision_skill_audit
         (client_id, decision_type, report_type, decision_payload, skill_expected, skill_used,
          compliance_status, fallback_used, confidence_score)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            row.clientId,
            row.decisionType,
            row.reportType,
            row.decisionPayload,
            row.skillExpected,
            row.skillUsed,
            row.complianceStatus,
            row.fallbackUsed,
            Number.isFinite(row.confidenceScore) ? row.confidenceScore : 0,
        ]
    );
}

module.exports = {
    ensureDecisionAuditTable,
    logDecisionAudit,
};
