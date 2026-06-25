const { GoogleAdsApi } = require('./middleware/skill-bridge');
const { sendAlertToChat } = require('./middleware/alert');
const { getOwnerTelegramChatId } = require('./utils/runtime-targets');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
require('dotenv').config();

const adsApi = new GoogleAdsApi();
const OWNER_CHAT_ID = getOwnerTelegramChatId();

function parseJsonSafe(raw, fallback = {}) {
    try {
        return JSON.parse(String(raw || ''));
    } catch (_) {
        return fallback;
    }
}

function resolveTargetCpa(client) {
    const profileTarget = Number(client?.profile_target_cpa || 0);
    if (Number.isFinite(profileTarget) && profileTarget > 0) {
        return Math.round(profileTarget);
    }

    const kpiTargets = parseJsonSafe(client?.kpi_targets, {});
    const kpiTarget = Number(
        kpiTargets?.target_cpa ||
        kpiTargets?.cpa ||
        kpiTargets?.ads_target_cpa ||
        0
    );
    if (Number.isFinite(kpiTarget) && kpiTarget > 0) {
        return Math.round(kpiTarget);
    }

    return 0;
}

async function runAdsStrategist() {
    console.log(`[Ads-Strategist] Memulai proses weekly review...`);
    
    return new Promise((resolve, reject) => {
        db.all(`SELECT c.client_id, c.google_ads_customer_id, c.nama, c.kpi_targets,
                       COALESCE(cap.target_cpa, 0) AS profile_target_cpa
                FROM clients c
                LEFT JOIN client_ads_profile cap ON cap.client_id = c.client_id
                WHERE c.status='active' AND c.layanan LIKE '%google-ads%'`, async (err, clients) => {
            if (err) return reject(err);

            for (const client of clients) {
                if (!client.google_ads_customer_id) continue;
                console.log(`[Ads-Strategist] Mengumpulkan metrics minggu ini vs minggu lalu untuk: ${client.nama}`);
                
                try {
                    // Logic to pull GAQL (Mock GAQL data for now to represent CPA thresholds)
                    const mockCampaigns = [
                        { name: 'Search - Branded', cost: 150000, conversions: 10, clicks: 100 }, // CPA: 15000
                        { name: 'PMax - General', cost: 1200000, conversions: 1, clicks: 50 },  // CPA: 1200000
                        { name: 'Search - NonBrand', cost: 50000, conversions: 0, clicks: 15 } // Bleeding
                    ];

                    let winners = [];
                    let bleeders = [];
                    let actionQueue = [];
                    const targetCpa = resolveTargetCpa(client);

                    if (targetCpa <= 0) {
                        console.warn(`[Ads-Strategist] Skip ${client.nama}: target CPA belum diset di client_ads_profile/kpi_targets.`);
                        continue;
                    }

                    for (const c of mockCampaigns) {
                        const spend = c.cost;
                        const convs = c.conversions;
                        const cpa = convs > 0 ? spend / convs : spend;

                        if (convs === 0 && spend > targetCpa * 0.3) {
                            bleeders.push(`${c.name} (Cost: Rp ${spend.toLocaleString()}, 0 Conv)`);
                            actionQueue.push(`PAUSE ad group under ${c.name}`);
                        } else if (cpa > targetCpa) {
                            bleeders.push(`${c.name} (High CPA: Rp ${cpa.toLocaleString()})`);
                            actionQueue.push(`SHIFT BUDGET (-20%) from ${c.name}`);
                        } else if (cpa < targetCpa && convs >= 2) {
                            winners.push(`${c.name} (Good CPA: Rp ${cpa.toLocaleString()})`);
                            actionQueue.push(`SCALE BUDGET (+20%) to ${c.name}`);
                        }
                    }

                    if (winners.length || bleeders.length) {
                        const brief = `📊 *Weekly Ads Strategy: ${client.nama}*\n━━━━━━━━━━━━━━━━━━━━━\n\n✅ *Winners (Scale Up):*\n${winners.join('\n') || '- None'}\n\n🚨 *Bleeders (Cut/Reduce):*\n${bleeders.join('\n') || '- None'}\n\n⚙️ *Rekomendasi Aksi (Menunggu Approval):*\n${actionQueue.map((a, i)=> `${i+1}. ${a}`).join('\n')}`;
                        
                        db.run(
                            `INSERT INTO strategy_action_queue (snapshot_id, client_id, queue_type, status, approval_status, recommendation, report_type, action_area) VALUES (1, ?, 'worker', 'proposed', 'approved', ?, 'weekly_strategy', 'ads')`,
                            [client.client_id, brief]
                        );
                        
                        if (OWNER_CHAT_ID) {
                            await sendAlertToChat(OWNER_CHAT_ID, brief);
                        }
                    }
                } catch (e) {
                    console.error(`[Ads-Strategist] API error for ${client.nama}: ${e.message}`);
                }
            }
            resolve();
        });
    });
}

if (require.main === module) {
    runAdsStrategist().then(() => {
        console.log('[Ads-Strategist] Selesai.');
        process.exit(0);
    }).catch(e => {
        console.error(e);
        process.exit(1);
    });
}

module.exports = { runAdsStrategist };
