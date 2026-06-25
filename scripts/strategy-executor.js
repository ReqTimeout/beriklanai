/**
 * strategy-executor.js
 * 
 * Otak eksekusi nyata strategi dari strategy_action_queue.
 * Alur: queue (approved) → parse recommendation → API call → log hasil
 *
 * Supported:
 *  - Google Ads: budget, bidding strategy, pause keywords/adgroups, add negatives
 *  - Meta Ads:   budget, pause campaign/adset, creative status
 *  - SEO/GSC:    delegate ke GSC worker
 *  - Content:    delegate ke SEO writer
 *  - Advisory:   mark as noted (tidak ada API call)
 */

'use strict';
require('dotenv').config({ override: true });

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const { GoogleAdsApi, MetaAdsClient } = require('./middleware/skill-bridge');
const { getMetricValue } = require('./metric-monitor');
const { callLLM } = require('./middleware/llm-bridge');
const { sendAlert } = require('./middleware/alert');

const adsApi = new GoogleAdsApi();
const metaApi = new MetaAdsClient();

// ─── DB helpers ──────────────────────────────────────────────────────────────
const dbGet = (sql, p = []) => new Promise((res, rej) => db.get(sql, p, (e, r) => e ? rej(e) : res(r)));
const dbAll = (sql, p = []) => new Promise((res, rej) => db.all(sql, p, (e, r) => e ? rej(e) : res(r)));
const dbRun = (sql, p = []) => new Promise((res, rej) => db.run(sql, p, function(e) { e ? rej(e) : res(this); }));

// ─── Which action_area routes where ─────────────────────────────────────────
const GOOGLE_ADS_AREAS = new Set([
    'Google Ads', 'Google Ads Pattern', 'budget-optimization', 'bidding-strategy',
    'keyword-optimization', 'conversion-optimization', 'creative-testing',
    'audience-targeting', 'negative-keyword', 'tracking-setup',
]);
const META_AREAS = new Set(['Meta Ads', 'meta-ads']);
const SEO_AREAS  = new Set(['SEO/GSC/Backlink', 'seo', 'backlink']);
const CONTENT_AREAS = new Set(['Content/Promo', 'content']);
const ADVISORY_AREAS = new Set(['UI/UX', 'landing-page', 'general-strategy', 'General']);

// ─── Groq direct call (free tier — bypass OpenRouter credit issue) ────────────
async function callGroq(prompt) {
    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey) throw new Error('GROQ_API_KEY not set');
    const body = JSON.stringify({
        model: 'llama-3.3-70b-versatile',
        messages: [
            { role: 'system', content: 'You are a JSON-only response bot. Always respond with valid JSON, no markdown, no explanation.' },
            { role: 'user', content: prompt }
        ],
        temperature: 0.1,
        max_tokens: 300,
    });
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body,
    });
    if (!resp.ok) {
        const err = await resp.text();
        throw new Error(`Groq ${resp.status}: ${err.slice(0, 100)}`);
    }
    const data = await resp.json();
    return data.choices?.[0]?.message?.content || '';
}

// ─── LLM: Parse recommendation → structured operation ────────────────────────
async function parseRecommendationToOp(recommendation, context = {}) {
    const prompt = `Kamu adalah sistem eksekutor strategi iklan.
Tugasmu: ubah rekomendasi strategi bahasa Indonesia berikut menjadi operasi API yang konkret.

Rekomendasi: "${recommendation}"
Platform: ${context.platform || 'google_ads'}
Data konteks: ${JSON.stringify(context.stats || {})}

Balas HANYA dengan JSON valid (tanpa markdown/penjelasan):
{
  "operation": "<satu dari: pause_adgroup|pause_campaign|change_budget|change_bidding|add_negative_keywords|pause_keywords|update_ad_copy|info_only>",
  "target": "<campaign_name atau keyword text atau 'all'... bisa kosong jika info_only>",
  "value": <nilai baru jika ada, misalnya budget dalam Rupiah, atau null>,
  "rationale": "<1 kalimat alasan>",
  "safe": <true jika operasi reversibel dan low-risk, false jika perlu ekstra hati-hati>
}

Jika rekomendasi adalah saran umum tanpa aksi API spesifik, gunakan operation: "info_only".
Jika ada kata "pause", "stop", atau "hentikan" → operation: pause_adgroup atau pause_campaign.
Jika ada kata "budget" atau "anggaran" → operation: change_budget.
Jika ada kata "bidding", "maximize", "target CPA" → operation: change_bidding.
Jika ada kata "negative" atau "negatif" atau "buang keyword" → operation: add_negative_keywords.
Jika ada kata "match type" atau tipe pencocokan → operation: pause_keywords (untuk restrukturisasi).`;

    try {
        const raw = await callGroq(prompt);
        const cleaned = raw.replace(/```json?|```/g, '').trim();
        return JSON.parse(cleaned);
    } catch (e) {
        return { operation: 'info_only', target: '', value: null, rationale: 'Parser gagal — catat saja', safe: true };
    }
}

// ─── Google Ads Executor ──────────────────────────────────────────────────────
async function executeGoogleAdsAction(queueItem, customerId) {
    const rec = queueItem.recommendation;

    // Fetch live campaign data to give LLM context
    let stats = {};
    try {
        const rows = await adsApi.query(customerId,
            `SELECT campaign.id, campaign.name, campaign.status, campaign.bidding_strategy_type,
                    campaign_budget.amount_micros, metrics.cost_micros, metrics.conversions
             FROM campaign
             WHERE segments.date DURING LAST_30_DAYS
             ORDER BY metrics.cost_micros DESC
             LIMIT 10`);
        stats.campaigns = (rows.results || []).map(r => ({
            id: r.campaign?.id,
            name: r.campaign?.name,
            status: r.campaign?.status,
            bidding: r.campaign?.biddingStrategyType,
            budget_rp: Math.round((r.campaignBudget?.amountMicros || 0) / 1_000_000 * 15000 / 1_000_000), // micros→IDR approx
            spend_30d: Math.round((r.metrics?.costMicros || 0) / 1_000_000),
            conversions: r.metrics?.conversions || 0,
        }));
    } catch (e) {
        stats.error = e.message;
    }

    const op = await parseRecommendationToOp(rec, { platform: 'google_ads', stats });
    const log = { op, customerId, rec };

    if (op.operation === 'info_only' || op.operation === 'advisory') {
        return { success: true, skipped: true, reason: 'Rekomendasi saran umum — dicatat, tidak ada API call', log };
    }

    // Find target campaign(s)
    let targetCampaigns = stats.campaigns || [];
    if (op.target && op.target !== 'all') {
        const t = op.target.toLowerCase();
        targetCampaigns = targetCampaigns.filter(c => c.name && c.name.toLowerCase().includes(t));
    }
    if (!targetCampaigns.length && stats.campaigns?.length) {
        // Fallback: operate on highest-spend campaign
        targetCampaigns = [stats.campaigns[0]];
    }

    const results = [];

    for (const campaign of targetCampaigns) {
        try {
            if (op.operation === 'pause_campaign') {
                await adsApi.call('google-ads',
                    `v20/customers/${customerId}/campaigns:mutate`, 'POST', {
                    operations: [{ update: { resourceName: `customers/${customerId}/campaigns/${campaign.id}`, status: 'PAUSED' }, updateMask: 'status' }]
                });
                results.push(`✅ Campaign "${campaign.name}" di-pause`);

            } else if (op.operation === 'change_budget' && op.value) {
                // Get campaign budget resource name
                const budgetRows = await adsApi.query(customerId,
                    `SELECT campaign.id, campaign_budget.id, campaign_budget.resource_name, campaign_budget.amount_micros
                     FROM campaign WHERE campaign.id = ${campaign.id} LIMIT 1`);
                const budgetRes = budgetRows.results?.[0];
                if (!budgetRes?.campaignBudget?.resourceName) {
                    results.push(`⚠️ Budget resource tidak ditemukan untuk "${campaign.name}"`);
                    continue;
                }
                // Convert Rupiah → micros (1 IDR = 1,000,000 micros / approximate 15,500 IDR per USD)
                const newMicros = Math.round(Number(op.value) * 15500 * 1_000_000 / 1_000_000) * 1_000_000;
                // Safety: max 3x current or 2M micros change
                const currentMicros = Number(budgetRes.campaignBudget.amountMicros || 0);
                const safeMicros = Math.min(newMicros, currentMicros * 3);
                await adsApi.call('google-ads',
                    `v20/customers/${customerId}/campaignBudgets:mutate`, 'POST', {
                    operations: [{ update: { resourceName: budgetRes.campaignBudget.resourceName, amountMicros: String(safeMicros) }, updateMask: 'amount_micros' }]
                });
                results.push(`✅ Budget campaign "${campaign.name}" diupdate`);

            } else if (op.operation === 'change_bidding') {
                // Parse bidding strategy from recommendation
                let biddingType = 'MAXIMIZE_CONVERSIONS';
                if (/target.cpa/i.test(rec)) biddingType = 'TARGET_CPA';
                else if (/maximize.conversion.value/i.test(rec)) biddingType = 'MAXIMIZE_CONVERSION_VALUE';
                else if (/target.roas/i.test(rec)) biddingType = 'TARGET_ROAS';
                else if (/manual.cpc/i.test(rec) || /manual/i.test(rec)) biddingType = 'MANUAL_CPC';
                await adsApi.call('google-ads',
                    `v20/customers/${customerId}/campaigns:mutate`, 'POST', {
                    operations: [{ update: { resourceName: `customers/${customerId}/campaigns/${campaign.id}`, biddingStrategyType: biddingType }, updateMask: 'bidding_strategy_type' }]
                });
                results.push(`✅ Bidding campaign "${campaign.name}" → ${biddingType}`);

            } else if (op.operation === 'add_negative_keywords') {
                // Get zero-conversion search terms directly from Google Ads API
                const stResp = await adsApi.query(customerId,
                    `SELECT search_term_view.search_term, metrics.conversions, metrics.cost_micros
                     FROM search_term_view
                     WHERE segments.date DURING LAST_30_DAYS
                       AND campaign.id = ${campaign.id}
                       AND metrics.conversions = 0
                       AND metrics.cost_micros > 50000000
                     ORDER BY metrics.cost_micros DESC LIMIT 15`).catch(() => ({ results: [] }));
                const termSet = new Set();
                (stResp.results || []).forEach(r => {
                    const term = r.searchTermView?.searchTerm;
                    if (term && term !== '--') termSet.add(term.toLowerCase());
                });
                const negatives = [...termSet].slice(0, 10);
                if (!negatives.length) {
                    results.push('ℹ️ Tidak ada search term buang budget ditemukan di Google Ads (30 hari)');
                    continue;
                }
                const operations = negatives.map(term => ({
                    create: {
                        campaign: `customers/${customerId}/campaigns/${campaign.id}`,
                        negative: true,
                        keyword: { text: term, matchType: 'BROAD' },
                    }
                }));
                await adsApi.call('google-ads',
                    `v20/customers/${customerId}/campaignCriteria:mutate`, 'POST', { operations });
                results.push(`✅ ${negatives.length} negative keyword ditambahkan ke "${campaign.name}": ${negatives.slice(0,3).join(', ')}...`);

            } else if (op.operation === 'pause_adgroup') {
                // Pause ad groups with high spend + zero conversions
                const adGroupRows = await adsApi.query(customerId,
                    `SELECT ad_group.id, ad_group.name, metrics.cost_micros, metrics.conversions
                     FROM ad_group
                     WHERE campaign.id = ${campaign.id} AND segments.date DURING LAST_30_DAYS
                       AND metrics.cost_micros > 100000000 AND metrics.conversions = 0
                     ORDER BY metrics.cost_micros DESC LIMIT 5`);
                const poorGroups = adGroupRows.results || [];
                if (!poorGroups.length) {
                    results.push(`ℹ️ Tidak ada ad group boros tanpa konversi di "${campaign.name}"`);
                    continue;
                }
                const ops = poorGroups.map(r => ({
                    update: { resourceName: `customers/${customerId}/adGroups/${r.adGroup.id}`, status: 'PAUSED' },
                    updateMask: 'status',
                }));
                await adsApi.call('google-ads',
                    `v20/customers/${customerId}/adGroups:mutate`, 'POST', { operations: ops });
                results.push(`✅ ${poorGroups.length} ad group di-pause di "${campaign.name}": ${poorGroups.map(r => r.adGroup?.name).join(', ')}`);

            } else {
                results.push(`ℹ️ Operasi "${op.operation}" belum didukung untuk campaign ini`);
            }
        } catch (e) {
            results.push(`❌ Error pada "${campaign.name}": ${e.message.slice(0, 100)}`);
        }
    }

    return { success: results.some(r => r.startsWith('✅')), results, op, log };
}

// ─── Meta Ads Executor ───────────────────────────────────────────────────────
async function executeMetaAction(queueItem, adAccountId) {
    const rec = queueItem.recommendation;
    const cleanAccId = String(adAccountId).startsWith('act_') ? adAccountId : `act_${adAccountId}`;

    // Fetch current campaigns
    let stats = {};
    try {
        const data = await metaApi.call('meta-ads',
            `${cleanAccId}/campaigns?fields=id,name,status,daily_budget,lifetime_budget,objective&limit=10`);
        stats.campaigns = (data.data || []).map(c => ({
            id: c.id, name: c.name, status: c.status,
            daily_budget_rp: Math.round((c.daily_budget || 0) / 100),
        }));
    } catch (e) {
        stats.error = e.message;
    }

    const op = await parseRecommendationToOp(rec, { platform: 'meta_ads', stats });

    if (op.operation === 'info_only') {
        return { success: true, skipped: true, reason: 'Saran umum — dicatat', op };
    }

    let targetCampaigns = stats.campaigns || [];
    if (op.target && op.target !== 'all') {
        const t = op.target.toLowerCase();
        targetCampaigns = targetCampaigns.filter(c => c.name?.toLowerCase().includes(t));
    }
    if (!targetCampaigns.length && stats.campaigns?.length) {
        targetCampaigns = [stats.campaigns[0]];
    }

    const results = [];
    for (const campaign of targetCampaigns) {
        try {
            if (op.operation === 'pause_campaign') {
                await metaApi.call('meta-ads', `${campaign.id}`, 'POST', { status: 'PAUSED' });
                results.push(`✅ Meta campaign "${campaign.name}" di-pause`);
            } else if (op.operation === 'change_budget' && op.value) {
                // Meta budget in cents (IDR × 100 for cents representation, but Meta uses currency's smallest unit)
                // For IDR: Meta uses integer IDR (no cents). daily_budget unit = IDR.
                const newBudget = Math.max(10000, Math.round(Number(op.value)));
                await metaApi.call('meta-ads', `${campaign.id}`, 'POST', { daily_budget: String(newBudget) });
                results.push(`✅ Meta budget "${campaign.name}" → Rp ${newBudget.toLocaleString('id-ID')}/hari`);
            } else {
                results.push(`ℹ️ Operasi "${op.operation}" — dicatat untuk Meta`);
            }
        } catch (e) {
            results.push(`❌ Meta error "${campaign.name}": ${e.message.slice(0, 100)}`);
        }
    }

    return { success: results.some(r => r.startsWith('✅')), results, op };
}

// ─── Main Dispatcher ─────────────────────────────────────────────────────────
async function dispatchQueueItem(queueItem) {
    const { id, client_id, action_area, recommendation, approval_status } = queueItem;

    if (approval_status !== 'approved') return { skipped: true, reason: 'Belum diapprove' };

    // Mark as in-progress
    await dbRun(`UPDATE strategy_action_queue SET status='executing', worker_assigned_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP WHERE id=?`, [id]);

    let result = { success: false, results: [], skipped: false, reason: '' };

    try {
        if (ADVISORY_AREAS.has(action_area)) {
            result = { success: true, skipped: true, reason: `Saran ${action_area} — dicatat di playbook, tidak ada API call` };

        } else if (SEO_AREAS.has(action_area)) {
            // SEO actions are handled by existing GSC/backlink workers — mark delegated
            await dbRun(`UPDATE strategy_action_queue SET status='delegated', delegated_worker='GSC-Indexer', updated_at=CURRENT_TIMESTAMP WHERE id=?`, [id]);
            return { success: true, delegated: true, worker: 'GSC-Indexer' };

        } else if (CONTENT_AREAS.has(action_area)) {
            await dbRun(`UPDATE strategy_action_queue SET status='delegated', delegated_worker='SEO-Writer', updated_at=CURRENT_TIMESTAMP WHERE id=?`, [id]);
            return { success: true, delegated: true, worker: 'SEO-Writer' };

        } else if (META_AREAS.has(action_area)) {
            // Resolve Meta ad account
            const client = await dbGet(`SELECT meta_ad_account_id FROM clients WHERE client_id=?`, [client_id]);
            const adAccountId = client?.meta_ad_account_id || process.env.DEFAULT_META_AD_ACCOUNT_ID || process.env.META_AD_ACCOUNT_ID;
            if (!adAccountId) throw new Error('Meta ad account ID tidak ditemukan untuk client ini');
            result = await executeMetaAction(queueItem, adAccountId);

        } else if (GOOGLE_ADS_AREAS.has(action_area)) {
            // Resolve Google Ads customer ID: prefer client-specific, fallback global
            const cred = await dbGet(`SELECT account_id FROM client_credentials WHERE client_id=? AND platform='google_ads' AND is_active=1 LIMIT 1`, [client_id]);
            const client = await dbGet(`SELECT google_ads_customer_id FROM clients WHERE client_id=?`, [client_id]);
            const customerId = (cred?.account_id || client?.google_ads_customer_id || '').replace(/-/g, '');
            if (!customerId) throw new Error('Google Ads customer ID tidak ditemukan untuk client ini');
            result = await executeGoogleAdsAction(queueItem, customerId);

        } else {
            result = { success: true, skipped: true, reason: `Action area "${action_area}" belum dipetakan — dicatat` };
        }

        const outputSummary = result.results?.join(' | ') || result.reason || (result.delegated ? `Delegated ke ${result.worker}` : 'OK');
        const newStatus = result.delegated ? 'delegated' : result.skipped ? 'noted' : result.success ? 'executed' : 'failed';

        await dbRun(`
            UPDATE strategy_action_queue
            SET status=?, execution_output=?, worker_completed_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP
            WHERE id=?`, [newStatus, outputSummary.slice(0, 1000), id]);

        // ── Capture metric AFTER execution ──
        try {
          const row = await dbGet(`SELECT client_id, primary_metric, metric_value_before FROM strategy_action_queue WHERE id=?`, [id]);
          if (row && row.client_id && row.primary_metric) {
            const metricAfter = await getMetricValue(row.client_id, row.primary_metric).catch(() => null);
            let metricDelta = null;
            let metricDeltaPct = null;
            if (metricAfter !== null && row.metric_value_before !== null && row.metric_value_before !== 0) {
              metricDelta = metricAfter - row.metric_value_before;
              metricDeltaPct = ((metricAfter - row.metric_value_before) / Math.abs(row.metric_value_before)) * 100;
            }
            await dbRun(`
              UPDATE strategy_action_queue
              SET metric_value_after=?, metric_delta=?, metric_delta_pct=?,
                  metric_checked_at=CURRENT_TIMESTAMP,
                  metric_status=CASE WHEN ? IS NOT NULL THEN 'completed' ELSE metric_status END
              WHERE id=?`, [metricAfter, metricDelta, metricDeltaPct, metricAfter, id]);
          }
        } catch (me) {
          console.warn(`[Executor] metric after capture failed for action ${id}: ${me.message}`);
        }
        // ── End metric capture ──


        return result;

    } catch (err) {
        const errMsg = err.message.slice(0, 500);
        await dbRun(`UPDATE strategy_action_queue SET status='failed', last_result=?, execution_output=?, updated_at=CURRENT_TIMESTAMP WHERE id=?`,
            [errMsg, errMsg, id]);
        return { success: false, error: errMsg };
    }
}

// ─── Run all approved items ───────────────────────────────────────────────────
async function runPendingApproved({ limit = 20, dryRun = false } = {}) {
    const items = await dbAll(`
        SELECT * FROM strategy_action_queue
        WHERE approval_status = 'approved'
          AND (status = 'proposed' OR status = 'pending' OR status IS NULL)
        ORDER BY
          CASE priority WHEN 'urgent' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END,
          created_at ASC
        LIMIT ?`, [limit]);

    if (!items.length) {
        console.log('[Executor] Tidak ada item approved yang perlu dieksekusi.');
        return [];
    }

    console.log(`[Executor] ${items.length} item siap dieksekusi${dryRun ? ' (DRY RUN)' : ''}...`);

    const results = [];
    for (const item of items) {
        console.log(`[Executor] → #${item.id} ${item.action_area} | ${item.recommendation.slice(0,60)}...`);

        if (dryRun) {
            const op = await parseRecommendationToOp(item.recommendation, { platform: GOOGLE_ADS_AREAS.has(item.action_area) ? 'google_ads' : 'meta_ads' });
            console.log(`   [DRY RUN] op:`, JSON.stringify(op));
            results.push({ id: item.id, dryRun: true, op });
            continue;
        }

        const res = await dispatchQueueItem(item);
        results.push({ id: item.id, client_id: item.client_id, action_area: item.action_area, ...res });

        // Brief Telegram update for each execution
        if (!res.skipped && !res.delegated) {
            const icon = res.success ? '✅' : '❌';
            const summary = res.results?.join('\n') || res.error || 'Selesai';
            await sendAlert(`${icon} Eksekusi Strategi\nKlien: ${item.client_id}\nArea: ${item.action_area}\n\n${summary.slice(0,300)}`);
        }

        // Small delay between executions to respect rate limits
        await new Promise(r => setTimeout(r, 1000));
    }

    console.log(`[Executor] Selesai: ${results.filter(r => r.success).length}/${results.length} berhasil.`);
    return results;
}

// ─── Approve + execute single item ───────────────────────────────────────────
async function approveAndExecute(queueId) {
    await dbRun(`UPDATE strategy_action_queue SET approval_status='approved', approved_at=CURRENT_TIMESTAMP, approval_note='Manual approve via CLI' WHERE id=?`, [queueId]);
    const item = await dbGet('SELECT * FROM strategy_action_queue WHERE id=?', [queueId]);
    if (!item) throw new Error(`Queue item #${queueId} tidak ditemukan`);
    return dispatchQueueItem(item);
}

module.exports = { runPendingApproved, dispatchQueueItem, approveAndExecute, parseRecommendationToOp };

// ─── CLI ──────────────────────────────────────────────────────────────────────
if (require.main === module) {
    const [cmd, arg] = process.argv.slice(2);
    (async () => {
        if (cmd === 'run') {
            const results = await runPendingApproved({ limit: 20 });
            console.log(JSON.stringify(results, null, 2));
        } else if (cmd === 'dry') {
            const results = await runPendingApproved({ limit: 20, dryRun: true });
            console.log(JSON.stringify(results, null, 2));
        } else if (cmd === 'approve' && arg) {
            const res = await approveAndExecute(Number(arg));
            console.log(JSON.stringify(res, null, 2));
        } else if (cmd === 'parse' && arg) {
            const op = await parseRecommendationToOp(arg);
            console.log(JSON.stringify(op, null, 2));
        } else {
            console.log(`Usage:
  node scripts/strategy-executor.js dry          — preview semua item approved (tanpa eksekusi)
  node scripts/strategy-executor.js run          — eksekusi semua item approved
  node scripts/strategy-executor.js approve <id> — approve + eksekusi 1 item spesifik
  node scripts/strategy-executor.js parse "<rec>"— test parse 1 rekomendasi ke operasi`);
        }
        process.exit(0);
    })().catch(e => { console.error(e.message); process.exit(1); });
}
