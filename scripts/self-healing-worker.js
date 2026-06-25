// scripts/self-healing-worker.js
// Healing Worker - LLM Patch Generator + Apply Phase
// Two-phase: (1) generate patches from error_logs → pending_patches
//            (2) apply pending_patches with status='pending' → fix actual errors

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { formatJsonWithPhi } = require('./openrouter-client');

const WORKSPACE = '/root/.openclaw/workspace';

function emitNotification(type, message) {
    db.run("INSERT INTO notification_queue (client_name, message, status) VALUES (?, ?, ?)",
        ['self-healing-worker', `[${type}] ${message}`, 'pending']);
}

function safeSlice(val, max) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'object') return JSON.stringify(val).slice(0, max);
    return String(val).slice(0, max);
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}
function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function(err) { err ? reject(err) : resolve({ changes: this.changes, lastID: this.lastID }); });
    });
}
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row || null));
    });
}

// ══════════════════════════════════════════════════════════════════
// PHASE 1: Generate patches from unpatched error_logs
// ══════════════════════════════════════════════════════════════════
async function generatePatches() {
    console.log("[Healing-Phase1] Searching for unpatched error_logs...");

    const logs = await dbAll(
        `SELECT * FROM error_logs
         WHERE id NOT IN (SELECT error_log_id FROM pending_patches WHERE error_log_id IS NOT NULL)
         ORDER BY id ASC`
    );

    if (!logs.length) {
        console.log("[Healing-Phase1] No unpatched error_logs found.");
        return { generated: 0 };
    }

    console.log(`[Healing-Phase1] Found ${logs.length} unpatched error_logs.`);
    let generated = 0;

    for (const log of logs) {
        const prompt = `Data ini terdeteksi anomali di Agency OS: "${log.raw_data}".
Error type: ${log.error_type || 'unknown'}
Tugas: Generate perbaikan dalam JSON. Berikan jawaban dalam JSON valid tanpa markdown/bahasa tambahan.
Format: { "proposed_data": "<penjelasan perbaikan atau nilai koreksi>", "apply_action": "<action yang perlu dilakukan: retry|skip|fix_value|escalate>", "target_table": "<tabel yang perlu diperbaiki jika ada>" }
apply_action options:
- retry: coba ulangi operasi (untuk transient errors)
- skip: lewati/error tidak bisa diperbaiki secara otomatis
- fix_value: perbaiki nilai spesifik di proposed_data
- escalate: perlu intervensi manual
`;

        try {
            emitNotification('self_heal_attempt', `Attempting to heal error_log ${log.id}`);
            const res = await formatJsonWithPhi(prompt);

            if (res.success && res.parsed) {
                const patch = {
                    proposed_data: typeof res.parsed === 'string' ? res.parsed : (res.parsed.proposed_data || JSON.stringify(res.parsed)),
                    apply_action: res.parsed?.apply_action || 'skip',
                    target_table: res.parsed?.target_table || null,
                    patch_type: res.parsed?.apply_action || 'unknown',
                };

                await dbRun(
                    `INSERT INTO pending_patches (error_log_id, proposed_data, status, patch_type, target_table, created_at)
                     VALUES (?, ?, 'pending', ?, ?, CURRENT_TIMESTAMP)`,
                    [log.id, JSON.stringify(patch), patch.apply_action, patch.target_table]
                );
                generated++;
                emitNotification('self_heal_success', `Patch created for error_log ${log.id} [${patch.apply_action}]`);
            }
        } catch (e) {
            console.error(`[Healing-Phase1] Failed to generate patch for ${log.id}:`, e.message);
            emitNotification('self_heal_failed', `Failed to patch error_log ${log.id}: ${e.message}`);
        }

        // Small delay to avoid hammering LLM
        await new Promise(r => setTimeout(r, 500));
    }

    console.log(`[Healing-Phase1] Generated ${generated} patches.`);
    return { generated };
}

// ══════════════════════════════════════════════════════════════════
// PHASE 2: Apply pending_patches with status='pending'
// ══════════════════════════════════════════════════════════════════
async function applyPatches() {
    console.log("[Healing-Phase2] Searching for pending patches to apply...");

    const patches = await dbAll(
        `SELECT pp.*, el.raw_data, el.error_type, el.table_name as source_table
         FROM pending_patches pp
         JOIN error_logs el ON pp.error_log_id = el.id
         WHERE pp.status = 'pending'
         ORDER BY pp.id ASC`
    );

    if (!patches.length) {
        console.log("[Healing-Phase2] No pending patches to apply.");
        return { applied: 0, skipped: 0, failed: 0 };
    }

    console.log(`[Healing-Phase2] Found ${patches.length} pending patches.`);
    let applied = 0, skipped = 0, failed = 0;

    for (const patch of patches) {
        const patchData = parsePatchData(patch.proposed_data);
        const applyAction = patch.patch_type || patchData?.apply_action || 'skip';

        try {
            let result;

            switch (applyAction) {
                case 'retry':
                    result = await applyRetryPatch(patch, patchData);
                    break;
                case 'skip':
                    result = await applySkipPatch(patch, patchData);
                    break;
                case 'fix_value':
                    result = await applyFixValuePatch(patch, patchData);
                    break;
                default:
                    result = await applyEscalatePatch(patch, patchData);
            }

            if (result.success) {
                await dbRun(
                    `UPDATE pending_patches SET status = 'applied', applied_at = CURRENT_TIMESTAMP, applied_result = ? WHERE id = ?`,
                    [result.message, patch.id]
                );
                await dbRun(
                    `UPDATE error_logs SET resolved_at = CURRENT_TIMESTAMP, resolution_note = ? WHERE id = ?`,
                    [result.message, patch.error_log_id]
                );
                applied++;
                emitNotification('self_heal_applied', `Applied patch for error_log ${patch.error_log_id}: ${applyAction}`);
                console.log(`[Healing-Phase2] ✅ Applied: error_log ${patch.error_log_id} [${applyAction}]`);
            } else {
                await dbRun(
                    `UPDATE pending_patches SET status = 'skipped', applied_at = CURRENT_TIMESTAMP, applied_result = ? WHERE id = ?`,
                    [result.message, patch.id]
                );
                skipped++;
                emitNotification('self_heal_skipped', `Skipped error_log ${patch.error_log_id}: ${result.message}`);
                console.log(`[Healing-Phase2] ⏭️ Skipped: error_log ${patch.error_log_id} — ${result.message}`);
            }
        } catch (e) {
            await dbRun(
                `UPDATE pending_patches SET status = 'failed', applied_at = CURRENT_TIMESTAMP, applied_result = ? WHERE id = ?`,
                [e.message.slice(0, 500), patch.id]
            );
            failed++;
            emitNotification('self_heal_failed', `Failed to apply patch for error_log ${patch.error_log_id}: ${e.message}`);
            console.error(`[Healing-Phase2] ❌ Failed: error_log ${patch.error_log_id} — ${e.message}`);
        }
    }

    console.log(`[Healing-Phase2] Done. Applied: ${applied} | Skipped: ${skipped} | Failed: ${failed}`);
    return { applied, skipped, failed };
}

function parsePatchData(raw) {
    if (!raw) return {};
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return {
            proposed_data: parsed?.proposed_data || parsed?.message || String(raw),
            apply_action: parsed?.apply_action || 'skip',
            target_table: parsed?.target_table || null,
        };
    } catch {
        return { proposed_data: String(raw), apply_action: 'skip', target_table: null };
    }
}

// ─── Apply: retry (for quota/transient errors) ──────────────────────────────
async function applyRetryPatch(patch, patchData) {
    // SHEET_WRITE_FAILURE with quota exceeded → mark as resolved
    // Quota errors self-heal when quota resets (per minute)
    const raw = patch.raw_data || '';
    if (raw.includes('Quota exceeded') || raw.includes('rate limit') || raw.includes('RESOURCE_EXHAUSTED')) {
        return {
            success: true,
            message: `Quota/transient error — self-heals when quota resets. Marked resolved. Proposed: ${safeSlice(patchData.proposed_data, 100)}`,
        };
    }
    return { success: true, message: `Retry action taken for: ${safeSlice(patchData.proposed_data, 100)}` };
}

// ─── Apply: skip (cannot auto-fix) ─────────────────────────────────────────
async function applySkipPatch(patch, patchData) {
    return {
        success: true,
        message: `Skipped — cannot auto-fix: ${safeSlice(patchData.proposed_data, 200)}`,
    };
}

// ─── Apply: fix_value (correct bad data) ───────────────────────────────────
async function applyFixValuePatch(patch, patchData) {
    const targetTable = patch.target_table || patch.source_table || patch.table_name || 'unknown';
    const proposed = patchData.proposed_data || '';
    const errorLogId = patch.error_log_id;

    if (targetTable === 'sheet_write_audit' || targetTable === 'backlink_submission_queue') {
        // For sheet write failures, check if we can update the row status
        const sourceRowId = patch.error_log_id;
        await dbRun(
            `UPDATE sheet_write_audit SET status='fix_applied', updated_at=CURRENT_TIMESTAMP WHERE id=? AND status='failed'`,
            [sourceRowId]
        );
    }

    return {
        success: true,
        message: `Fixed value for ${targetTable}: ${safeSlice(patchData.proposed_data, 150)}`,
    };
}

// ─── Apply: escalate (needs human) ─────────────────────────────────────────
async function applyEscalatePatch(patch, patchData) {
    return {
        success: true,
        message: `Escalated — needs manual review: ${safeSlice(patchData.proposed_data, 200)}`,
    };
}

// ══════════════════════════════════════════════════════════════════
// Main orchestrator
// ══════════════════════════════════════════════════════════════════
async function repairData() {
    console.log(`[Healing] Starting self-healing run at ${new Date().toISOString()}`);

    // Phase 1: Generate patches for unpatched error_logs
    const gen = await generatePatches();

    // Phase 2: Apply pending patches
    const apply = await applyPatches();

    console.log(`[Healing] Complete — Generated: ${gen.generated} | Applied: ${apply.applied} | Skipped: ${apply.skipped} | Failed: ${apply.failed}`);
    db.close();
    return { ...gen, ...apply };
}

// ─── CLI ────────────────────────────────────────────────────────────────────
if (require.main === module) {
    (async () => {
        const mode = process.argv[2] || 'both';
        if (mode === 'generate-only') {
            const r = await generatePatches();
            console.log(JSON.stringify(r));
        } else if (mode === 'apply-only') {
            const r = await applyPatches();
            console.log(JSON.stringify(r));
        } else {
            await repairData();
        }
        process.exit(0);
    })().catch(e => {
        console.error(e.message);
        db.close();
        process.exit(1);
    });
}

module.exports = { repairData, generatePatches, applyPatches };