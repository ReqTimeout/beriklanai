/**
 * whatsapp-briefing-messages.js
 * 
 * WhatsApp Briefing Messages - REAL DATA
 * - No dashes/lines
 * - Emojis for bullets only
 * - Per BRIEF-UPGRADE.MD spec
 */

'use strict';

const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    return db;
}

function all(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
    });
}

function get(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row || null);
        });
    });
}

function safeNum(v) { return Number(v || 0); }

function fmtRp(n) {
    const val = Math.round(safeNum(n));
    if (val >= 1000000) return `Rp${(val / 1000000).toFixed(1)}jt`;
    if (val >= 1000) return `Rp${Math.round(val / 1000)}K`;
    return `Rp${val}`;
}

function fmtNum(n) {
    return safeNum(n).toLocaleString('id-ID');
}

function getGreeting() {
    const hour = new Date().getHours();
    if (hour < 12) return 'Selamat Pagi';
    if (hour < 15) return 'Selamat Siang';
    if (hour < 18) return 'Selamat Sore';
    return 'Selamat Malam';
}

// ─── GOOGLE ADS ─────────────────────────────────────────────────────────────
async function getGoogleAdsData(db, clientId, dateYmd) {
    const row = await get(db, `
        SELECT 
            date(timestamp) as dt,
            SUM(spend) as spend,
            SUM(clicks) as clicks,
            SUM(impressions) as impr,
            SUM(conversions) as conv
        FROM ads_snapshots
        WHERE client_id = ? AND date(timestamp) = ?
        GROUP BY date(timestamp)
    `, [clientId, dateYmd]);
    
    if (!row || (safeNum(row.spend) === 0 && safeNum(row.clicks) === 0)) {
        return null;
    }
    
    const spend = safeNum(row.spend);
    const clicks = safeNum(row.clicks);
    const impr = safeNum(row.impr);
    const conv = safeNum(row.conv);
    
    return {
        date: row.dt,
        spend,
        clicks,
        impressions: impr,
        conversions: conv,
        ctr: impr > 0 ? ((clicks / impr) * 100).toFixed(1) + '%' : '0%',
        cpa: conv > 0 ? spend / conv : null
    };
}

// ─── ANALYTICS ───────────────────────────────────────────────────────────────
async function getAnalyticsData(db, clientId, dateYmd) {
    const row = await get(db, `
        SELECT 
            audit_date, users, sessions, conversions,
            avg_duration_seconds, organic_users, paid_users
        FROM daily_funnel_audit
        WHERE client_id = ? AND audit_date = ?
    `, [clientId, dateYmd]);
    
    if (!row || row.users === 0) return null;
    
    const mins = Math.floor(safeNum(row.avg_duration_seconds) / 60);
    const secs = Math.round(safeNum(row.avg_duration_seconds) % 60);
    
    return {
        date: row.audit_date,
        users: row.users,
        sessions: row.sessions,
        duration: `${mins}m ${secs}s`,
        organic: row.organic_users,
        paid: row.paid_users
    };
}

// ─── SEO ────────────────────────────────────────────────────────────────
async function getSEOData(db, clientId) {
    const k = await get(db, `
        SELECT COUNT(*) as total,
               SUM(CASE WHEN status IN ('published','indexed') THEN 1 ELSE 0 END) as indexed,
               AVG(CAST(gsc_position AS REAL)) as avg_pos
        FROM keywords WHERE client_id = ?
    `, [clientId]);
    
    const articles = await get(db, `
        SELECT COUNT(*) as cnt FROM article_publications
        WHERE client_id = ? AND published_at >= date('now', '-7 days')
    `, [clientId]);
    
    if (!k || safeNum(k.total) === 0) return null;
    
    return {
        total: k.total,
        indexed: k.indexed || 0,
        avg_position: k.avg_pos ? Math.round(k.avg_pos) : null,
        articles_week: articles?.cnt || 0
    };
}

// ─── GSC ────────────────────────────────────────────────────────────────
async function getGSCData(db, clientId) {
    const row = await get(db, `
        SELECT 
            SUM(gsc_impressions_30d) as impr,
            SUM(gsc_clicks_30d) as clicks,
            AVG(CAST(gsc_position AS REAL)) as avg_pos,
            COUNT(CASE WHEN CAST(gsc_position AS REAL) BETWEEN 1 AND 10 THEN 1 END) as top10
        FROM keywords WHERE client_id = ? AND gsc_impressions_30d > 0
    `, [clientId]);
    
    if (!row || safeNum(row.impr) === 0) return null;
    
    return {
        impressions: row.impr || 0,
        clicks: row.clicks || 0,
        avg_position: row.avg_pos ? Math.round(row.avg_pos) : null,
        top10: row.top10 || 0
    };
}

// ─── KPI TARGETS ─────────────────────────────────────────────────────────
async function getKPIs(db, clientId) {
    const row = await get(db, `
        SELECT target_cpa, daily_budget FROM client_ads_profile WHERE client_id = ?
    `, [clientId]);
    return {
        target_cpa: row?.target_cpa || 150000,
        daily_budget: row?.daily_budget || 0
    };
}

// ─── CURRENT STRATEGY ──────────────────────────────────────────────────
async function getCurrentStrategy(db, clientId) {
    // Get active strategy from playbooks
    const playbook = await get(db, `
        SELECT pb.name, pa.status 
        FROM playbook_applications pa
        JOIN playbook_bank pb ON pa.playbook_id = pb.id
        WHERE pa.client_id = ? AND pa.status = 'active'
        ORDER BY pa.applied_at DESC LIMIT 1
    `, [clientId]);
    
    if (playbook) {
        return {
            name: playbook.name,
            status: 'active'
        };
    }
    
    // Fallback: get from strategy patterns with highest success
    const pattern = await get(db, `
        SELECT pattern_text, success_count, evidence_count
        FROM strategy_patterns
        WHERE client_id = ? AND evidence_count > 0 AND pattern_status = 'winning'
        ORDER BY success_count DESC, evidence_count DESC LIMIT 1
    `, [clientId]);
    
    if (pattern) {
        return {
            name: pattern.pattern_text,
            status: 'winning',
            success_rate: pattern.evidence_count > 0 
                ? Math.round((pattern.success_count / pattern.evidence_count) * 100) : 0
        };
    }
    
    return null;
}

// ─── WORK PLAN TODAY ────────────────────────────────────────────────────
async function getWorkPlanToday(db, clientId) {
    const today = new Date().toISOString().split('T')[0];
    const rows = await all(db, `
        SELECT division, task, reason, priority
        FROM work_plan_queue
        WHERE client_id = ? AND date_ymd = ?
        AND status IN ('pending', 'in_progress')
        ORDER BY 
            CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
            created_at
    `, [clientId, today]);
    
    return rows;
}

// ─── WORK COMPLETION TODAY ─────────────────────────────────────────────
async function getWorkCompletion(db, clientId) {
    const today = new Date().toISOString().split('T')[0];
    const rows = await all(db, `
        SELECT division, task, status, evidence
        FROM work_completion_log
        WHERE client_id = ? AND date_ymd = ?
    `, [clientId, today]);
    
    return rows;
}

// ─── NEXT WORK PLAN ────────────────────────────────────────────────────
async function getNextWorkPlan(db, clientId) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowStr = tomorrow.toISOString().split('T')[0];
    
    const rows = await all(db, `
        SELECT division, task, priority
        FROM work_plan_queue
        WHERE client_id = ? AND date_ymd = ?
        AND status = 'pending'
        ORDER BY 
            CASE priority WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
        LIMIT 5
    `, [clientId, tomorrowStr]);
    
    return rows;
}

// ─── ASSESS ADS STATUS ──────────────────────────────────────────────────
function assessAds(ads, kpis) {
    if (!ads) return { badge: 'STALE', text: 'Tidak ada data kemarin' };
    if (ads.spend === 0 && ads.clicks === 0) {
        return { badge: 'ZERO', text: 'Iklan jalan tapi tidak ada yang klik' };
    }
    if (ads.conversions === 0 && ads.spend > 0) {
        return { badge: 'ALERT', text: 'Budget terpakai tapi belum ada konversi' };
    }
    if (ads.cpa && ads.cpa > kpis.target_cpa) {
        return { badge: 'ALERT', text: `CPA Rp${fmtRp(ads.cpa)} di atas target` };
    }
    return { badge: 'OK', text: 'Performance normal' };
}

// ─── GENERATE KONDISI BISNIS ─────────────────────────────────────────────
function generateKondisiBisnis(ads, analytics) {
    if (!ads) return 'Tim Beriklan Agency bekerja untuk bisnis Anda.';
    
    const { spend, clicks, conversions, cpa } = ads;
    
    if (conversions > 0) {
        const convRate = ((conversions / clicks) * 100).toFixed(1);
        return `Google Ads kemarin berjalan baik. ` +
            `${convRate}% dari yang klik jadi leads. ` +
            `Tim akan pertahankan performa ini dan cari peluang tambahan.`;
    }
    
    if (ads.spend > 0 && clicks > 0) {
        const ctr = ((clicks / ads.impressions) * 100).toFixed(1);
        if (parseFloat(ctr) < 3) {
            return `Tingkat klik iklan kemarin ${ctr}% — ` +
                `di bawah ideal 5%. ` +
                `Tim akan evaluasi headline agar lebih menarik.`;
        }
        return `Google Ads kemarin aktif. ` +
            `${clicks} orang klik iklan. ` +
            `Tim akan optimasi untuk tingkatkan conversions.`;
    }
    
    return 'Tim Beriklan Agency bekerja untuk bisnis Anda.';
}

// ─── MORNING BRIEF ──────────────────────────────────────────────────────
async function buildMorningBrief(db, client, dateYmd) {
    const services = JSON.parse(client.layanan || '[]');
    const greeting = getGreeting();
    
    const [ads, analytics, seo, gsc, kpis, strategy, workPlan] = await Promise.all([
        services.includes('google-ads') ? getGoogleAdsData(db, client.client_id, dateYmd) : null,
        services.includes('analytics') ? getAnalyticsData(db, client.client_id, dateYmd) : null,
        services.includes('seo') ? getSEOData(db, client.client_id) : null,
        services.some(s => s.includes('gsc')) ? getGSCData(db, client.client_id) : null,
        getKPIs(db, client.client_id),
        getCurrentStrategy(db, client.client_id),
        getWorkPlanToday(db, client.client_id)
    ]);
    
    const adsStatus = assessAds(ads, kpis);
    const kondisiBisnis = generateKondisiBisnis(ads, analytics);
    const lines = [];
    
    // Header
    lines.push(`${greeting}, ${client.nama}`);
    lines.push('');
    lines.push(`Ringkasan kemarin dan rencana hari ini untuk bisnis Anda:`);
    lines.push('');
    
    // KINERJA KEMARIN
    lines.push('📊 KINERJA KEMARIN');
    lines.push('');
    
    // GOOGLE ADS
    if (services.includes('google-ads')) {
        lines.push('📱 Google Ads');
        if (ads) {
            lines.push(`💰 Budget: ${fmtRp(ads.spend)}`);
            lines.push(`👆 Klik: ${fmtNum(ads.clicks)}`);
            lines.push(`👀 Lihat: ${fmtNum(ads.impressions)}`);
            if (ads.conversions > 0) {
                lines.push(`🎯 Aksi: ${fmtNum(ads.conversions)}`);
                lines.push(`💵 Per aksi: ${fmtRp(ads.cpa)}`);
            }
            lines.push(`📈 CTR: ${ads.ctr}`);
            
            const icon = adsStatus.badge === 'OK' ? '✅' : adsStatus.badge === 'ALERT' ? '⚠️' : '❌';
            lines.push(`${icon} Status: ${adsStatus.text}`);
        } else {
            lines.push(`⚠️ ${adsStatus.text}`);
        }
        lines.push('');
    }
    
    // ANALYTICS
    if (services.includes('analytics') && analytics) {
        lines.push('📶 Website');
        lines.push(`👥 Pengunjung: ${fmtNum(analytics.users)}`);
        lines.push(`📄 Sesi: ${fmtNum(analytics.sessions)}`);
        lines.push(`⏱️ Durasi: ${analytics.duration}`);
        lines.push('');
    }
    
    // SEO
    if (services.includes('seo') && seo) {
        lines.push('📝 SEO & Konten');
        lines.push(`🔍 Keyword tracking: ${fmtNum(seo.total)}`);
        lines.push(`✅ Indexed: ${fmtNum(seo.indexed)}`);
        if (seo.avg_position) {
            lines.push(`📊 Posisi rata: #${seo.avg_position}`);
        }
        if (seo.articles_week > 0) {
            lines.push(`📄 Artikel 7 hari: ${seo.articles_week}`);
        }
        lines.push('');
    }
    
    // KONDISI BISNIS
    lines.push('🏥 KONDISI BISNIS');
    lines.push(kondisiBisnis);
    lines.push('');
    
    // RENCANA HARI INI
    if (workPlan.length > 0) {
        lines.push('📋 RENCANA HARI INI');
        lines.push('');
        
        const byDiv = {};
        workPlan.forEach(t => {
            if (!byDiv[t.division]) byDiv[t.division] = [];
            byDiv[t.division].push(t);
        });
        
        Object.entries(byDiv).slice(0, 4).forEach(([div, tasks]) => {
            lines.push(`📱 ${div.toUpperCase()}`);
            tasks.slice(0, 3).forEach(t => {
                lines.push(`✅ ${t.task}`);
                if (t.reason) {
                    lines.push(`   Alasan: ${t.reason}`);
                }
            });
            lines.push('');
        });
    } else {
        lines.push('📋 RENCANA HARI INI');
        lines.push('✅ Tidak ada task scheduled untuk hari ini');
        lines.push('');
    }
    
    // STRATEGY
    if (strategy) {
        lines.push('🎯 STRATEGY SAAT INI');
        lines.push(strategy.name);
        lines.push('');
    }
    
    // Footer
    lines.push('💪 Tim Beriklan Agency siap membantu bisnis Anda tumbuh!');
    
    return lines.join('\n');
}

// ─── EVENING BRIEF ─────────────────────────────────────────────────────
async function buildEveningBrief(db, client, dateYmd) {
    const greeting = getGreeting();
    
    const [strategy, workCompletion, workPlan, nextPlan] = await Promise.all([
        getCurrentStrategy(db, client.client_id),
        getWorkCompletion(db, client.client_id),
        getWorkPlanToday(db, client.client_id),
        getNextWorkPlan(db, client.client_id)
    ]);
    
    const lines = [];
    
    // Header
    lines.push(`${greeting}, ${client.nama}`);
    lines.push('');
    lines.push(`Laporan pekerjaan hari ini:`);
    lines.push('');
    
    // PEKERJAAN HARI INI
    lines.push('✅ PEKERJAAN HARI INI');
    lines.push('');
    
    if (workCompletion.length > 0) {
        const done = workCompletion.filter(w => w.status === 'done').length;
        const total = workCompletion.length;
        const pct = total > 0 ? Math.round((done / total) * 100) : 0;
        
        lines.push(`📊 Total: ${done}/${total} selesai (${pct}%)`);
        lines.push('');
        
        const byDiv = {};
        workCompletion.forEach(t => {
            if (!byDiv[t.division]) byDiv[t.division] = [];
            byDiv[t.division].push(t);
        });
        
        Object.entries(byDiv).forEach(([div, tasks]) => {
            const divDone = tasks.filter(t => t.status === 'done').length;
            const divTotal = tasks.length;
            const pct = divTotal > 0 ? Math.round((divDone / divTotal) * 100) : 0;
            
            const bar = pct >= 100 ? '██████████' : pct >= 80 ? '████████░░' : pct >= 50 ? '██████░░░░' : pct >= 25 ? '████░░░░░░' : '██░░░░░░░░';
            lines.push(`📱 ${div.toUpperCase()} [${bar}] ${pct}%`);
        });
        lines.push('');
    } else {
        lines.push('⏳ Sedang dalam proses...');
        lines.push('');
    }
    
    // NEXT STEPS
    const pending = workPlan.filter(w => w.status !== 'done');
    if (pending.length > 0 || nextPlan.length > 0) {
        lines.push('🔮 NEXT STEPS');
        lines.push('');
        
        if (pending.length > 0) {
            lines.push('📌 Carry over:');
            pending.slice(0, 3).forEach(t => {
                lines.push(`• ${t.task}`);
            });
            lines.push('');
        }
        
        if (nextPlan.length > 0) {
            lines.push('📌 Besok:');
            nextPlan.slice(0, 3).forEach(t => {
                lines.push(`• ${t.task}`);
            });
            lines.push('');
        }
    }
    
    // STRATEGY
    if (strategy) {
        lines.push('🎯 STRATEGY SAAT INI');
        lines.push(strategy.name);
        lines.push('');
    }
    
    // Footer
    lines.push('💪 Tim Beriklan Agency bekerja untuk bisnis Anda!');
    
    return lines.join('\n');
}

// ─── CLI ───────────────────────────────────────────────────────────────
if (require.main === module) {
    const db = openDb();
    const clientId = process.argv[2] || 'client_1774638038094';
    const dateYmd = process.argv[3] || '2026-04-22';
    const mode = process.argv[4] || 'morning';
    
    get(db, 'SELECT * FROM clients WHERE client_id = ?', [clientId])
        .then(client => {
            if (!client) throw new Error('Client not found');
            if (mode === 'morning') return buildMorningBrief(db, client, dateYmd);
            return buildEveningBrief(db, client, dateYmd);
        })
        .then(msg => {
            console.log(msg);
            db.close();
        })
        .catch(e => {
            console.error('Error:', e.message);
            db.close();
        });
}

module.exports = { buildMorningBrief, buildEveningBrief };
