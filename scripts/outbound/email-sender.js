// scripts/outbound/email-sender.js
// Worker: outbound-email-sender
// Sends personalized outbound emails to hot/warm prospects observing daily cap + cooldown + DNC.
// Strategy: deterministic prospect filter + template fill first, LLM copywriting only for body generation.
//
// Usage:
//   node scripts/outbound/email-sender.js <clientId> [--dry-run]

'use strict';

const { v4: uuidv4 } = require('uuid');
const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun, isDNC,
    getActiveApprovedCampaign, campaignAllowsChannel,
    markCampaignTargetBlocked,
} = require('./_base');

const WORKER = 'outbound-email-sender';

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);
        const dailyCap = settings.daily_email_limit || 50;
        const cooldownHours = settings.email_cooldown_hours || 72;

        console.log(`[${WORKER}] client=${clientId} dryRun=${dryRun} cap=${dailyCap} cooldown=${cooldownHours}h`);

        // Check daily rate limit
        const rateCheck = await checkRateLimit(db, clientId, 'email', dailyCap);
        if (!rateCheck.allowed) {
            const msg = `Daily email cap reached (${rateCheck.used}/${rateCheck.cap})`;
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { cap_hit: true });
            return { status: 'skipped', reason: msg };
        }

        const remaining = dailyCap - rateCheck.used;
        console.log(`[${WORKER}] Remaining slots today: ${remaining}`);

        const activeCampaign = await getActiveApprovedCampaign(db, clientId);
        if (!activeCampaign) {
            const msg = 'No active approved campaign found';
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { cap_hit: false });
            return { status: 'skipped', reason: msg };
        }

        if (!campaignAllowsChannel(activeCampaign, 'email')) {
            const msg = `Active campaign '${activeCampaign.id}' does not include email channel`;
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { campaign_id: activeCampaign.id });
            return { status: 'skipped', reason: msg };
        }

        // Pull queued campaign targets for email channel.
        const cutoff = new Date(Date.now() - cooldownHours * 3600_000).toISOString();
        const prospects = await dbAll(db,
            `SELECT
                t.id AS target_id,
                t.campaign_id,
                t.priority,
                p.id,
                p.business_name,
                p.contact_name,
                p.email,
                p.industry,
                p.location,
                p.score_hot,
                p.score_warm
             FROM outbound_campaign_targets t
             JOIN prospect_database p ON p.id = t.target_ref_id
             WHERE p.client_id=?
               AND t.campaign_id=?
               AND t.target_type='prospect'
               AND t.platform='email'
               AND t.state='not_contacted'
               AND p.email IS NOT NULL AND TRIM(p.email) <> ''
               AND (p.score_hot=1 OR p.score_warm=1)
               AND (t.last_contact_at IS NULL OR t.last_contact_at < ?)
             ORDER BY t.priority DESC, p.score_hot DESC, p.score_warm DESC
             LIMIT ?`,
            [clientId, activeCampaign.id, cutoff, remaining]
        );

        console.log(`[${WORKER}] Eligible prospects: ${prospects.length}`);

        let sent = 0;
        let skipped = 0;

        for (const p of prospects) {
            // DNC check
            const blocked = await isDNC(db, clientId, p.email, 'email');
            if (blocked) {
                console.log(`[${WORKER}]   DNC skip: ${p.email}`);
                if (!dryRun) {
                    await markCampaignTargetBlocked(db, p.target_id, 'dnc_email');
                }
                skipped++;
                continue;
            }

            const subject = buildSubject(p);
            const body = buildBody(p, settings);

            if (dryRun) {
                console.log(`[${WORKER}]   [DRY-RUN] Would send to: ${p.email} — subject="${subject}"`);
                sent++;
                continue;
            }

            // Log the email record (actual SMTP send wired in Phase 3 via gmail/email-mail-master skill)
            try {
                await dbRun(db,
                    `INSERT INTO sent_emails (id, client_id, prospect_id, campaign_id, subject, body, sent_at)
                     VALUES (?,?,?,?,?,?,?)`,
                    [uuidv4(), clientId, p.id, p.campaign_id, subject, body, new Date().toISOString()]
                );
                await dbRun(db,
                    `UPDATE prospect_database SET contacted=1, contacted_at=? WHERE id=?`,
                    [new Date().toISOString(), p.id]
                );
                await dbRun(db,
                    `UPDATE outbound_campaign_targets
                     SET state='sent', last_contact_at=?, updated_at=CURRENT_TIMESTAMP
                     WHERE id=?`,
                    [new Date().toISOString(), p.target_id]
                );
                sent++;
            } catch (e) {
                console.error(`[${WORKER}]   Failed to log email for ${p.email}: ${e.message}`);
            }
        }

        const metrics = {
            campaign_id: activeCampaign.id,
            sent,
            skipped,
            eligible: prospects.length,
            dryRun,
        };
        console.log(`[${WORKER}] Done: sent=${sent} skipped=${skipped}`);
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

// ─── Deterministic template builders ─────────────────────────────────────────

function buildSubject(prospect) {
    return `Halo ${prospect.business_name || 'Tim'}, ada yang bisa kami bantu?`;
}

function buildBody(prospect, settings) {
    const senderName = settings.sender_name || 'Tim Kami';
    return [
        `Halo ${prospect.contact_name || 'Bapak/Ibu'},`,
        ``,
        `Kami dari ${senderName} ingin memperkenalkan layanan kami yang relevan untuk bisnis Anda di bidang ${prospect.industry || 'bisnis'}.`,
        ``,
        `Apakah ada waktu luang untuk diskusi singkat minggu ini?`,
        ``,
        `Salam,`,
        senderName,
    ].join('\n');
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/email-sender.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).catch(() => process.exit(1));
}

module.exports = { run };
