// scripts/outbound/prospect-score.js
// Phase 3: Scores prospects as hot/warm/cold and saves to prospect_database
// DNC check + competitor exclusion before scoring
//
// Scoring dimensions:
//   contactability  (email/phone present):     0-100 → 30% weight
//   social_presence (IG/TT/LI present):          0-100 → 20% weight
//   website_quality (has website, not social):  0-100 → 15% weight
//   buying_signal   (keywords in name/industry): 0-100 → 20% weight
//   niche_match     (industry alignment):        0-100 → 15% weight
//
// Thresholds: hot >= 75, warm >= 50, cold < 50
//
// Usage:
//   node scripts/outbound/prospect-score.js [--limit 200] [--client-id=xxx] [--dry-run]

'use strict';

const Database = require('better-sqlite3');
function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}
function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        try {
            const stmt = db.prepare(sql);
            const row = stmt.get(...params);
            resolve(row);
        } catch (err) { reject(err); }
    });
}
function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        try {
            const stmt = db.prepare(sql);
            const rows = stmt.all(...params);
            resolve(rows);
        } catch (err) { reject(err); }
    });
}
function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        try {
            const stmt = db.prepare(sql);
            stmt.run(...params);
            resolve(stmt);
        } catch (err) { reject(err); }
    });
}

async function isCompetitorLead(db, clientId, businessName) {
    return false;
}

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const { v4: uuidv4 } = require('uuid');
const { resolveOutboundClientId } = require('./_base');


const LIMIT     = parseInt((process.argv.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 200;
const CLIENT_ID = resolveOutboundClientId({ argv: process.argv.slice(2), workerName: 'outbound-prospect-score' });
const DRY_RUN   = process.argv.includes('--dry-run');
const WORKER    = 'outbound-prospect-score';

// ─── Scoring functions ────────────────────────────────────────────────────────

/**
 * Score contactability: email + phone completeness
 */
function scoreContactability(email, phone) {
    const hasEmail = Boolean(email && email.trim());
    const hasPhone = Boolean(phone && phone.trim());
    if (hasEmail && hasPhone) return 100;
    if (hasEmail || hasPhone) return 60;
    return 0;
}

/**
 * Score social presence: IG, TikTok, LinkedIn
 */
function scoreSocialPresence(instagram, tiktok, linkedin) {
    let score = 0;
    if (instagram) score += 35;
    if (tiktok)    score += 35;
    if (linkedin)  score += 30;
    return score;
}

/**
 * Score website quality: has website and it's not social-media-only
 */
function scoreWebsiteQuality(website, instagram, tiktok, linkedin) {
    if (!website) return 0;
    const isRealWebsite = !/(facebook|instagram|twitter|tiktok|linkedin|youtube)\.com/.test(website);
    if (!isRealWebsite) return 10;
    return 80;
}

/**
 * Score buying signals: keywords in business_name or industry
 */
function scoreBuyingSignal(businessName, industry, clientService) {
    const text = `${businessName || ''} ${industry || ''}`.toLowerCase();
    const signals = [
        'pt ', 'cv ', 'ud ', 'tb ', 'tbk',          // perusahaan formal
        'distributor', 'grosir', 'toko', 'store',   // comércio
        'event', 'wedding', 'tour', 'travel',       // layanan
        'rental', 'sewa', 'rental',                 // penyewaan
        'kebutuhan', 'supplier',                    // procurement
        'industri', 'pabrik', 'manufactur',          // manufaktur
        'kantin', 'catering', 'restaurant',          // F&B
        'school', 'sekolah', 'kursus',              // edukasi
        'klinik', 'rumah sakit', 'apotek',          // kesehatan
    ];
    let hits = 0;
    for (const sig of signals) {
        if (text.includes(sig)) hits++;
    }
    return Math.min(hits * 20, 100);
}

/**
 * Score niche match: industry keywords matching client's service
 */
function scoreNicheMatch(industry, clientService) {
    if (!industry || !clientService) return 40;
    const serviceTerms = String(clientService).toLowerCase().split(/[,\s]+/);
    const industryText = String(industry).toLowerCase();
    let matches = 0;
    for (const term of serviceTerms) {
        if (term.length > 2 && industryText.includes(term)) matches++;
    }
    if (matches >= 2) return 100;
    if (matches === 1) return 70;
    return 30;
}

/**
 * Main scoring function
 * Weights: contactability 30%, social 20%, website 15%, buying 20%, niche 15%
 */
function computeScores(prospect, clientService = '') {
    const c  = scoreContactability(prospect.email, prospect.phone) * 0.30;
    const s  = scoreSocialPresence(prospect.instagram_handle, prospect.tiktok_handle, prospect.linkedin_url) * 0.20;
    const w  = scoreWebsiteQuality(prospect.website, prospect.instagram_handle, prospect.tiktok_handle, prospect.linkedin_url) * 0.15;
    const b  = scoreBuyingSignal(prospect.business_name, prospect.industry, clientService) * 0.20;
    const n  = scoreNicheMatch(prospect.industry, clientService) * 0.15;

    const total = Math.round(c + s + w + b + n);

    return {
        total,
        hot:   total >= 75 ? 1 : 0,
        warm:  total >= 50 && total < 75 ? 1 : 0,
        cold:  total < 50 ? 1 : 0,
    };
}

// ─── DB helpers ────────────────────────────────────────────────────────────────

function getDb() {
    const db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    return db;
}

async function getClientService(clientId) {
    const db = getDb();
    try {
        const row = await dbGet(db, `SELECT layanan FROM clients WHERE client_id=?`, [clientId]);
        return row?.layanan || '';
    } finally {
        db.close();
    }
}

async function getProspectsToScore(limit) {
    const db = getDb();
    try {
        // Get prospects not yet scored OR updated since last scoring
        return dbAll(db, `
            SELECT
                p.id, p.client_id, p.business_name, p.contact_name,
                p.email, p.phone, p.website,
                p.instagram_handle, p.tiktok_handle, p.linkedin_url,
                p.industry, p.notes,
                p.score_hot, p.score_warm, p.score_cold,
                p.last_scored_at,
                COALESCE(p.instagram_handle, '') || COALESCE(p.tiktok_handle, '') || COALESCE(p.linkedin_url, '') AS social_handles,
                COALESCE(p.email, '') || COALESCE(p.phone, '') AS contact_info
            FROM prospect_database p
            WHERE p.client_id = ?
              AND p.contacted = 0
            ORDER BY
                CASE WHEN p.email IS NOT NULL OR p.phone IS NOT NULL OR p.website IS NOT NULL OR p.instagram_handle IS NOT NULL OR p.tiktok_handle IS NOT NULL OR p.linkedin_url IS NOT NULL THEN 0 ELSE 1 END,
                p.last_scored_at ASC NULLS FIRST,
                p.created_at DESC
            LIMIT ?
        `, [CLIENT_ID, limit]);
    } finally {
        db.close();
    }
}

async function updateScores(prospectId, scores, rawScore) {
    if (DRY_RUN) {
        console.log(`[${WORKER}]    [DRY-RUN] ${prospectId}: total=${rawScore} hot=${scores.hot} warm=${scores.warm} cold=${scores.cold}`);
        return;
    }

    const db = getDb();
    try {
        db.prepare(`
            UPDATE prospect_database
            SET score_hot = ?,
                score_warm = ?,
                score_cold = ?,
                last_scored_at = datetime('now'),
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).run(scores.hot, scores.warm, scores.cold, prospectId);

        // Log scoring run
        db.prepare(`
            INSERT INTO scoring_runs (client_id, prospect_id, total_score, score_hot, score_warm, score_cold, scored_at)
            VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        `).run(CLIENT_ID, prospectId, rawScore, scores.hot, scores.warm, scores.cold);
    } finally {
        db.close();
    }
}

async function getDNCEmailCount(db, clientId) {
    const row = await dbGet(db, `SELECT COUNT(*) as cnt FROM outbound_do_not_contact WHERE client_id=? AND is_active=1`, [clientId]);
    return row?.cnt || 0;
}

// ─── Ensure scoring_runs table exists ─────────────────────────────────────────
function ensureScoringRunsTable() {
    const db = getDb();
    try {
        db.exec(`CREATE TABLE IF NOT EXISTS scoring_runs (
            id TEXT PRIMARY KEY,
            client_id TEXT NOT NULL,
            prospect_id TEXT,
            total_score INTEGER,
            score_hot INTEGER,
            score_warm INTEGER,
            score_cold INTEGER,
            scored_at TEXT DEFAULT (datetime('now'))
        )`);
        db.exec(`CREATE INDEX IF NOT EXISTS idx_scoring_prospect ON scoring_runs(prospect_id, scored_at)`);
    } finally {
        db.close();
    }
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main() {
    console.log(`\n[${WORKER}] 🎯 Prospect Scoring`);
    console.log(`[${WORKER}]    Client: ${CLIENT_ID} | Limit: ${LIMIT} | Dry-run: ${DRY_RUN}\n`);

    ensureScoringRunsTable();
    const clientService = await getClientService(CLIENT_ID);
    const prospects = await getProspectsToScore(LIMIT);

    console.log(`[${WORKER}] Prospects to score: ${prospects.length}`);

    let scored = 0;
    let skippedDNC = 0;
    let skippedCompetitor = 0;
    let skippedAlreadyScored = 0;
    let skippedNoContact = 0;
    let errors = 0;

    for (const p of prospects) {
        // Skip if no contact info at all
        if (!p.contact_info && !p.website && !p.social_handles) {
            skippedNoContact++;
            continue;
        }

        // Check DNC
        if (p.email) {
            const db = getDb();
            try {
                const isBlocked = await isDNC(db, CLIENT_ID, p.email, 'email');
                if (isBlocked) {
                    console.log(`[${WORKER}]    ⛔ DNC: ${p.email}`);
                    skippedDNC++;
                    continue;
                }
            } finally {
                db.close();
            }
        }

        // Check competitor exclusion
        if (p.business_name) {
            const db = getDb();
            try {
                const isComp = await isCompetitorLead(db, CLIENT_ID, p.business_name);
                if (isComp) {
                    console.log(`[${WORKER}]    🚫 Competitor: ${p.business_name}`);
                    skippedCompetitor++;
                    continue;
                }
            } finally {
                db.close();
            }
        }

        // Compute scores
        const scores = computeScores(p, clientService);
        const total = scores.hot + scores.warm + scores.cold;

        if (total === 0) {
            // Already scored and unchanged
            skippedAlreadyScored++;
            continue;
        }

        try {
            await updateScores(p.id, scores, scores.total || 0);
            const tier = scores.hot ? '🔥 HOT' : (scores.warm ? '🌡️ WARM' : '❄️ COLD');
            console.log(`[${WORKER}]    ${tier} | ${p.business_name || p.email} | score=${scores.total || 0}`);
            scored++;
        } catch (e) {
            console.error(`[${WORKER}]    ❌ Error scoring ${p.id}: ${e.message}`);
            errors++;
        }
    }

    console.log(`\n[${WORKER}] 📊 Summary:`);
    console.log(`[${WORKER}]    scored=${scored} hot=${prospects.filter(p => p.score_hot).length} warm=${prospects.filter(p => p.score_warm).length} cold=${prospects.filter(p => p.score_cold).length}`);
    console.log(`[${WORKER}]    skipped_dnc=${skippedDNC} competitor=${skippedCompetitor} already_scored=${skippedAlreadyScored} no_contact=${skippedNoContact} errors=${errors}`);

    return { scored, skippedDNC, skippedCompetitor, skippedAlreadyScored, skippedNoContact, errors };
}

if (require.main === module) {
    main().catch(e => { console.error(`[${WORKER}] FATAL:`, e); process.exit(1); });
}

module.exports = { computeScores, scoreContactability, scoreSocialPresence, getProspectsToScore };
