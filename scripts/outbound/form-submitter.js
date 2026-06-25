// scripts/outbound/form-submitter.js
// Worker: outbound-form-submitter
// Submits contact forms on prospect websites using deterministic templates.
// Observes daily form submission cap + DNC list.
// Actual playwright/form-fill skill dispatch wired in Phase 3.
//
// Usage:
//   node scripts/outbound/form-submitter.js <clientId> [--dry-run]

'use strict';

const { v4: uuidv4 } = require('uuid');
const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun, isDNC,
    getActiveApprovedCampaign, campaignAllowsChannel,
    markCampaignTargetBlocked,
} = require('./_base');

const WORKER = 'outbound-form-submitter';

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);
        const dailyCap = settings.daily_form_limit || 20;

        console.log(`[${WORKER}] client=${clientId} dryRun=${dryRun} cap=${dailyCap}`);

        // Rate limit check
        const rateCheck = await checkRateLimit(db, clientId, 'form', dailyCap);
        if (!rateCheck.allowed) {
            const msg = `Daily form cap reached (${rateCheck.used}/${rateCheck.cap})`;
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { cap_hit: true });
            return { status: 'skipped', reason: msg };
        }

        const remaining = dailyCap - rateCheck.used;

        const activeCampaign = await getActiveApprovedCampaign(db, clientId);
        if (!activeCampaign) {
            const msg = 'No active approved campaign found';
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { cap_hit: false });
            return { status: 'skipped', reason: msg };
        }

        if (!campaignAllowsChannel(activeCampaign, 'contact_form')) {
            const msg = `Active campaign '${activeCampaign.id}' does not include contact_form channel`;
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { campaign_id: activeCampaign.id });
            return { status: 'skipped', reason: msg };
        }

        // Pull campaign targets that are queued for contact form outreach.
        const prospects = await dbAll(db,
            `SELECT
                t.id AS target_id,
                t.campaign_id,
                t.priority,
                p.id,
                p.business_name,
                p.contact_name,
                p.website,
                p.industry,
                p.location,
                p.score_hot,
                p.score_warm
             FROM outbound_campaign_targets t
             JOIN prospect_database p ON p.id = t.target_ref_id
             WHERE p.client_id=?
               AND t.campaign_id=?
               AND t.target_type='prospect'
               AND t.platform='contact_form'
               AND t.state='not_contacted'
               AND p.website IS NOT NULL AND TRIM(p.website) <> ''
             ORDER BY t.priority DESC, p.score_hot DESC, p.score_warm DESC
             LIMIT ?`,
            [clientId, activeCampaign.id, remaining]
        );

        console.log(`[${WORKER}] Eligible prospects: ${prospects.length}`);

        let submitted = 0;
        let skipped = 0;

        for (const p of prospects) {
            // DNC check by website domain
            const domain = extractDomain(p.website);
            const blocked = await isDNC(db, clientId, domain, 'contact_form');
            if (blocked) {
                console.log(`[${WORKER}]   DNC skip: ${domain}`);
                if (!dryRun) {
                    await markCampaignTargetBlocked(db, p.target_id, 'dnc_contact_form');
                }
                skipped++;
                continue;
            }

            const formData = buildFormData(p, settings);

            if (dryRun) {
                console.log(`[${WORKER}]   [DRY-RUN] Would submit to: ${p.website} (${p.business_name || domain})`);
                submitted++;
                continue;
            }

            // Phase 3: dispatch to skill scrape-submit-contact-form
            try {
                await dbRun(db,
                    `INSERT INTO contact_form_submissions
                     (id, client_id, prospect_id, campaign_id, website_url, form_url, message_submitted, submitted_at, status)
                     VALUES (?,?,?,?,?,?,?,?,?)`,
                    [uuidv4(), clientId, p.id, p.campaign_id, p.website, p.website, JSON.stringify(formData), new Date().toISOString(), 'submitted']
                );
                await dbRun(db,
                    `UPDATE outbound_campaign_targets
                     SET state='sent', last_contact_at=?, updated_at=CURRENT_TIMESTAMP
                     WHERE id=?`,
                    [new Date().toISOString(), p.target_id]
                );
                submitted++;
            } catch (e) {
                if (/UNIQUE constraint failed/i.test(e.message)) {
                    skipped++;
                } else {
                    console.error(`[${WORKER}]   Log error for ${p.website}: ${e.message}`);
                }
            }
        }

        const metrics = {
            campaign_id: activeCampaign.id,
            submitted,
            skipped,
            eligible: prospects.length,
            dryRun,
        };
        console.log(`[${WORKER}] Done: submitted=${submitted} skipped=${skipped}`);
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

function buildFormData(prospect, settings) {
    return {
        name: settings.sender_name || 'Tim Kami',
        email: settings.sender_email || '',
        subject: `Kerjasama dengan ${prospect.business_name || 'bisnis Anda'}`,
        message: `Halo, kami tertarik untuk berkolaborasi dengan ${prospect.business_name || 'tim Anda'}. Apakah ada waktu untuk diskusi?`,
    };
}

function extractDomain(url) {
    try {
        return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.toLowerCase();
    } catch {
        return String(url || '').toLowerCase();
    }
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/form-submitter.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).catch(() => process.exit(1));
}

module.exports = { run };
