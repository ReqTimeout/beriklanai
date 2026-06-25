// scripts/outbound/engagement-worker.js
// Worker: outbound-engagement
// Performs warming actions (like, follow) on target_users with engagement_status='not_contacted'.
// Caps: IG max 30/day, TikTok max 30/day (from task spec 10.3).
// Actual platform actions stubbed — wired in Phase 3 via skill dispatch.
//
// Usage:
//   node scripts/outbound/engagement-worker.js <clientId> [--dry-run]

'use strict';

const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, logRun, isDryRun, isDNC,
} = require('./_base');

const WORKER = 'outbound-engagement';

// Platform warming caps (task spec 10.3)
const PLATFORM_CAPS = {
    instagram: 30,
    tiktok: 30,
    default: 20,
};

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);

        console.log(`[${WORKER}] client=${clientId} dryRun=${dryRun}`);

                // target_users does not have updated_at, so cap is enforced per run (cron is daily).
                const used = {};

        // Compute remaining slots per platform
        const platformSlots = {};
        for (const [plat, cap] of Object.entries(PLATFORM_CAPS)) {
            if (plat === 'default') continue;
            platformSlots[plat] = Math.max(0, cap - (used[plat] || 0));
        }
        console.log(`[${WORKER}] Remaining warming slots: IG=${platformSlots.instagram} TT=${platformSlots.tiktok}`);

        // Pull not_contacted users to warm up
        const totalNeeded = Object.values(platformSlots).reduce((a, b) => a + b, 0);
        if (totalNeeded === 0) {
            const msg = 'All platform warming caps reached';
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { caps: platformSlots });
            return { status: 'skipped', reason: msg };
        }

        const users = await dbAll(db,
            `SELECT id, platform, username, fit_score
             FROM target_users
             WHERE client_id=? AND engagement_status='not_contacted' AND fit_score >= 50
             ORDER BY fit_score DESC
             LIMIT ?`,
            [clientId, totalNeeded * 2]   // over-fetch, filter per platform cap below
        );

        let acted = 0;
        let skipped = 0;
        const actionsByPlatform = {};

        for (const u of users) {
            const cap = PLATFORM_CAPS[u.platform] || PLATFORM_CAPS.default;
            const alreadyActed = actionsByPlatform[u.platform] || 0;
            const remaining = cap - (used[u.platform] || 0) - alreadyActed;

            if (remaining <= 0) {
                skipped++;
                continue;
            }

            // DNC check
            const blocked = await isDNC(db, clientId, u.username, u.platform);
            if (blocked) {
                if (!dryRun) {
                    await dbRun(db,
                        `UPDATE target_users SET engagement_status='do_not_contact' WHERE id=?`,
                        [u.id]
                    );
                }
                skipped++;
                continue;
            }

            const action = chooseAction(u);

            if (dryRun) {
                console.log(`[${WORKER}]   [DRY-RUN] Would ${action} ${u.platform}:@${u.username} (score=${u.fit_score})`);
                actionsByPlatform[u.platform] = alreadyActed + 1;
                acted++;
                continue;
            }

            // Phase 3: dispatch to skill platform-engage-action
            try {
                // Update target_users — the warming count query above reads from this table
                await dbRun(db,
                    `UPDATE target_users SET engagement_status='warming' WHERE id=?`,
                    [u.id]
                );
                actionsByPlatform[u.platform] = alreadyActed + 1;
                acted++;
            } catch (e) {
                console.error(`[${WORKER}]   Action error for @${u.username}: ${e.message}`);
            }
        }

        const metrics = { acted, skipped, platformSlots, dryRun };
        console.log(`[${WORKER}] Done: acted=${acted} skipped=${skipped}`);
        await logRun(db, WORKER, clientId, 'success', null, metrics);
        return { status: 'success', ...metrics };

    } catch (err) {
        console.error(`[${WORKER}] ERROR: ${err.message}`);
        await logRun(db, WORKER, clientId, 'failed', err.message, {});
        throw err;
    } finally {
        db.close();
    }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function chooseAction(user) {
    // Hot users get a follow; warm users get a like
    return user.fit_score >= 80 ? 'follow' : 'like';
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/engagement-worker.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).catch(() => process.exit(1));
}

module.exports = { run };
