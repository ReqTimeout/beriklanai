// scripts/outbound/dm-sender.js
// Worker: outbound-dm-sender
// Sends DMs to warm/hot target_users on Instagram, TikTok, or WhatsApp.
// Observes daily DM cap + DNC list + minimum fit-score threshold.
// Actual platform send calls are stubbed — wired in Phase 3 via skill dispatch.
//
// Usage:
//   node scripts/outbound/dm-sender.js <clientId> [--dry-run]

'use strict';

const { v4: uuidv4 } = require('uuid');
const {
    getDB, dbGet, dbAll, dbRun,
    enforceGuardrails, getSettings, checkRateLimit, logRun, isDryRun, isDNC,
    getActiveApprovedCampaign, campaignAllowsChannel,
    markCampaignTargetBlocked,
} = require('./_base');

const WORKER = 'outbound-dm-sender';
const MIN_SCORE_FOR_DM = 60;

async function run(clientId, options = {}) {
    const dryRun = options.dryRun || isDryRun();
    const db = getDB();

    try {
        await enforceGuardrails(db, clientId, WORKER);
        const settings = await getSettings(db, clientId);
        const dailyCap = settings.daily_dm_limit || 30;

        console.log(`[${WORKER}] client=${clientId} dryRun=${dryRun} cap=${dailyCap}`);

        // Rate limit check
        const rateCheck = await checkRateLimit(db, clientId, 'dm', dailyCap);
        if (!rateCheck.allowed) {
            const msg = `Daily DM cap reached (${rateCheck.used}/${rateCheck.cap})`;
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

        const hasDmChannel = ['instagram', 'tiktok', 'whatsapp']
            .some((channel) => campaignAllowsChannel(activeCampaign, channel));
        if (!hasDmChannel) {
            const msg = `Active campaign '${activeCampaign.id}' does not include DM channels`;
            console.log(`[${WORKER}] ${msg}`);
            await logRun(db, WORKER, clientId, 'skipped', msg, { campaign_id: activeCampaign.id });
            return { status: 'skipped', reason: msg };
        }

        // Pull queued campaign targets for DM channels.
        // Supports both social_user targets and WhatsApp-ready prospect targets.
        const users = await dbAll(db,
            `WITH social_targets AS (
                SELECT
                    t.id AS target_id,
                    t.campaign_id,
                    t.platform AS target_platform,
                    t.priority,
                    u.id AS target_user_id,
                    NULL AS prospect_id,
                    u.platform,
                    u.username AS contact_key,
                    u.display_name,
                    u.fit_score,
                    u.segment,
                    u.engagement_status,
                    'social_user' AS source_type
                FROM outbound_campaign_targets t
                JOIN target_users u ON u.id = t.target_ref_id
                WHERE u.client_id=?
                  AND t.campaign_id=?
                  AND t.target_type='social_user'
                  AND t.platform IN ('instagram','tiktok','whatsapp')
                  AND t.state='not_contacted'
                  AND u.fit_score >= ?
                  AND u.engagement_status IN ('not_contacted','warming')
            ), whatsapp_prospect_targets AS (
                SELECT
                    t.id AS target_id,
                    t.campaign_id,
                    t.platform AS target_platform,
                    t.priority,
                    NULL AS target_user_id,
                    p.id AS prospect_id,
                    'whatsapp' AS platform,
                    p.phone AS contact_key,
                    p.business_name AS display_name,
                    CASE
                        WHEN p.score_hot = 1 THEN 90
                        WHEN p.score_warm = 1 THEN 70
                        ELSE 60
                    END AS fit_score,
                    'prospect' AS segment,
                    'not_contacted' AS engagement_status,
                    'prospect' AS source_type
                FROM outbound_campaign_targets t
                JOIN prospect_database p ON p.id = t.target_ref_id
                WHERE p.client_id=?
                  AND t.campaign_id=?
                  AND t.target_type='prospect'
                  AND t.platform='whatsapp'
                  AND t.state='not_contacted'
                  AND p.phone IS NOT NULL
                  AND TRIM(p.phone) <> ''
            )
            SELECT *
            FROM (
                SELECT * FROM social_targets
                UNION ALL
                SELECT * FROM whatsapp_prospect_targets
            ) candidates
            ORDER BY priority DESC, fit_score DESC
            LIMIT ?`,
            [clientId, activeCampaign.id, MIN_SCORE_FOR_DM, clientId, activeCampaign.id, remaining]
        );

        console.log(`[${WORKER}] Eligible users: ${users.length}`);

        let sent = 0;
        let skipped = 0;

        for (const u of users) {
            const dncChannel = u.target_platform || u.platform;
            const contactKey = String(u.contact_key || '').trim();

            // DNC check using channel contact key (username for social, phone for WhatsApp prospect).
            const blocked = await isDNC(db, clientId, contactKey, dncChannel);
            if (blocked) {
                console.log(`[${WORKER}]   DNC skip: ${formatRecipientForLog(u)}`);
                if (!dryRun) {
                    await markCampaignTargetBlocked(db, u.target_id, `dnc_${dncChannel}`);
                    if (u.source_type === 'social_user' && u.target_user_id) {
                        await dbRun(db,
                            `UPDATE target_users SET engagement_status='do_not_contact' WHERE id=?`,
                            [u.target_user_id]
                        );
                    }
                }
                skipped++;
                continue;
            }

            const message = buildDMMessage(u);

            if (dryRun) {
                console.log(`[${WORKER}]   [DRY-RUN] Would DM ${dncChannel}:${formatRecipientForLog(u)} — "${message.slice(0, 60)}..."`);
                sent++;
                continue;
            }

            // Phase 3: dispatch to skill send-dm-instagram / send-dm-whatsapp
            try {
                await dbRun(db,
                    `INSERT INTO dm_sent_log
                     (id, client_id, target_user_id, campaign_id, platform, message_content, sent_at, status)
                     VALUES (?,?,?,?,?,?,?,?)`,
                    [uuidv4(), clientId, u.target_user_id || null, u.campaign_id, dncChannel, message, new Date().toISOString(), 'sent']
                );
                if (u.source_type === 'social_user' && u.target_user_id) {
                    await dbRun(db,
                        `UPDATE target_users SET engagement_status='dm_sent' WHERE id=?`,
                        [u.target_user_id]
                    );
                }
                if (u.source_type === 'prospect' && u.prospect_id) {
                    await dbRun(db,
                        `UPDATE prospect_database SET contacted=1, contacted_at=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
                        [new Date().toISOString(), u.prospect_id]
                    );
                }
                await dbRun(db,
                    `UPDATE outbound_campaign_targets
                     SET state='sent', last_contact_at=?, updated_at=CURRENT_TIMESTAMP
                     WHERE id=?`,
                    [new Date().toISOString(), u.target_id]
                );
                sent++;
            } catch (e) {
                console.error(`[${WORKER}]   Log error for ${formatRecipientForLog(u)}: ${e.message}`);
            }
        }

        const metrics = {
            campaign_id: activeCampaign.id,
            sent,
            skipped,
            eligible: users.length,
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

// ─── Deterministic message template ──────────────────────────────────────────

function buildDMMessage(user) {
    const recipient = formatRecipientForMessage(user);
    return `Halo ${recipient}, kami tertarik untuk berkolaborasi dengan Anda. Apakah ada waktu untuk ngobrol sebentar?`;
}

function formatRecipientForLog(user) {
    if (!user) return '-';
    if (user.source_type === 'social_user') {
        return `@${String(user.contact_key || '').trim()}`;
    }
    const label = String(user.display_name || '').trim();
    return label || String(user.contact_key || '').trim() || '-';
}

function formatRecipientForMessage(user) {
    if (!user) return 'tim Anda';
    if (user.source_type === 'social_user') {
        const handle = String(user.contact_key || '').trim();
        return handle ? `@${handle}` : 'tim Anda';
    }
    return String(user.display_name || '').trim() || 'tim Anda';
}

// ─── CLI entry ────────────────────────────────────────────────────────────────

if (require.main === module) {
    const clientId = process.argv[2];
    if (!clientId) {
        console.error(`Usage: node scripts/outbound/dm-sender.js <clientId> [--dry-run]`);
        process.exit(1);
    }
    run(clientId).catch(() => process.exit(1));
}

module.exports = { run };
