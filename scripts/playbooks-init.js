#!/usr/bin/env node
/**
 * playbooks-init.js
 * Initialize Playbook Bank with 4 industry-specific playbooks
 * Based on google-ads-upgrade.md Master Plan
 * 
 * Usage: node playbooks-init.js
 */
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const BetterSQLite3 = require('better-sqlite3');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new BetterSQLite3(DB_PATH);

const PLAYBOOKS = [
    // ── Playbook #1: Property Agent Listing (Best Property) ─────────────────
    {
        name: 'Property Agent Listing - Malaysia',
        industry: 'real-estate-b2b',
        geography: 'Malaysia',
        budget_range: 'Rp50-200 juta/bulan',
        phases_json: JSON.stringify({
            learning: {
                duration: '14 hari',
                bidding: 'Maximize Clicks',
                cpa_target: null,
                focus: 'Collect data, build Quality Score'
            },
            growth: {
                duration: '30 hari',
                bidding: 'Maximize Conversions',
                cpa_target: 'Rp60,000',
                focus: 'Scale winners, add negative keywords'
            },
            mature: {
                duration: 'ongoing',
                bidding: 'Target CPA',
                cpa_target: 'Rp40,000',
                focus: 'Fine-tune, expand to new cities'
            }
        }),
        winning_patterns_json: JSON.stringify([
            {
                pattern: 'WhatsApp CTA outperforms form CTA by 3x',
                evidence: 'Best Property historical data',
                confidence: 85,
                action: 'Use "WhatsApp FREE Listing" as primary CTA'
            },
            {
                pattern: 'Specific city targeting > national targeting',
                evidence: 'Best Property ID geo targeting error → 0 conversions',
                confidence: 90,
                action: 'Target Kuala Lumpur, Penang, Johor Bahru only'
            },
            {
                pattern: 'CTR > 5% = Quality Score 8+ → CPC drops 40%',
                evidence: 'ForYourTrip CTR 21.08%',
                confidence: 75,
                action: 'A/B test headline "FREE Listing - No Commission"'
            },
            {
                pattern: 'Long-tail "property agent [city] malaysia" = low CPC',
                evidence: 'Best Property experiment',
                confidence: 70,
                action: 'Bid on city-specific long-tail keywords'
            }
        ]),
        failed_patterns_json: JSON.stringify([
            {
                pattern: 'National Indonesia targeting for Malaysia client',
                reason: 'Wrong audience, 0 conversions',
                lesson: 'Always verify geo targeting matches client market'
            },
            {
                pattern: 'Generic copy "Property Portal Malaysia"',
                reason: 'No differentiation, low CTR',
                lesson: 'Lead with "FREE" + specific city name'
            }
        ]),
        kpi_targets_json: JSON.stringify({
            cpa_target: 'Rp40,000 - Rp60,000',
            ctr_target: '>5%',
            conv_rate: '>3%',
            roas_target: '>3x',
            monthly_conversions: '50+'
        }),
        success_rate: 0,
        times_applied: 0,
        version: '1.0',
        status: 'active'
    },

    // ── Playbook #2: Pariwisata Transport (ForYourTrip) ─────────────────────
    {
        name: 'Pariwisata Transport - Indonesia',
        industry: 'travel-transport',
        geography: 'Indonesia (Bandung focus)',
        budget_range: 'Rp30-100 juta/bulan',
        phases_json: JSON.stringify({
            learning: {
                duration: '14 hari',
                bidding: 'Maximize Clicks',
                cpa_target: null,
                focus: '19:00-21:00 dayparting active'
            },
            growth: {
                duration: '30 hari',
                bidding: 'Maximize Conversions',
                cpa_target: 'Rp70,000',
                focus: 'Viral loop "Tag teman dapat diskon"'
            },
            mature: {
                duration: 'ongoing',
                bidding: 'Target CPA',
                cpa_target: 'Rp50,000',
                focus: 'Expand to Jakarta, Yogyakarta, Bali'
            }
        }),
        winning_patterns_json: JSON.stringify([
            {
                pattern: 'CTR 21.08% = extraordinary → Quality Score builds fast',
                evidence: 'ForYourTrip historical data',
                confidence: 95,
                action: 'Never pause working ads - CTR is proven'
            },
            {
                pattern: 'WhatsApp CTA "Harga Terjangkau - Armada Terbaru"',
                evidence: '21% CTR with WhatsApp CTA',
                confidence: 90,
                action: 'Use WhatsApp as primary conversion path'
            },
            {
                pattern: 'Dayparting 19:00-21:00 = highest conversion rate',
                evidence: 'Experiments log - what_works.md',
                confidence: 85,
                action: 'Schedule ads 19:00-21:00 only for transport clients'
            },
            {
                pattern: '"sewa bus pensiun" = long-tail, CPC Rp200 (vs Rp2,000)',
                evidence: 'ForYourTrip experiment',
                confidence: 80,
                action: 'Bid on "occasion" keywords: pensiun, karyawan, sekolah'
            },
            {
                pattern: 'Viral loop: "Book 5 orang dapat 1 gratis"',
                evidence: 'growth-hacker skill viral-loops.md',
                confidence: 75,
                action: 'Implement referral incentive post-booking'
            }
        ]),
        failed_patterns_json: JSON.stringify([
            {
                pattern: 'Pausing ads during low season without data',
                reason: 'CTR proven but campaign paused → 0 conversions',
                lesson: 'Never pause proven CTR ads without A/B test evidence'
            },
            {
                pattern: 'Generic copy "Sewa Bus Murah"',
                reason: 'Competition high, CPC expensive',
                lesson: 'Use occasion-specific long-tail keywords'
            }
        ]),
        kpi_targets_json: JSON.stringify({
            cpa_target: 'Rp50,000 - Rp70,000',
            ctr_target: '>10%',
            conv_rate: '>5%',
            roas_target: '>4x',
            monthly_conversions: '30+'
        }),
        success_rate: 0,
        times_applied: 0,
        version: '1.0',
        status: 'active'
    },

    // ── Playbook #3: B2B Cosmetic Packaging (Lisaboy) ───────────────────────
    {
        name: 'B2B Cosmetic Packaging - Indonesia',
        industry: 'b2b-manufacturing',
        geography: 'Indonesia (national)',
        budget_range: 'Rp20-80 juta/bulan',
        phases_json: JSON.stringify({
            learning: {
                duration: '21 hari',
                bidding: 'Maximize Clicks',
                cpa_target: null,
                focus: 'Correct business context, build keyword relevance'
            },
            growth: {
                duration: '30 hari',
                bidding: 'Target CPA',
                cpa_target: 'Rp100,000',
                focus: 'Scale when context is verified'
            },
            mature: {
                duration: 'ongoing',
                bidding: 'Target CPA',
                cpa_target: 'Rp75,000',
                focus: 'MOQ-focused landing pages, catalog ads'
            }
        }),
        winning_patterns_json: JSON.stringify([
            {
                pattern: 'B2B = high ticket, low volume, MOQ matters',
                evidence: 'Lisaboy = cosmetic packaging distributor',
                confidence: 90,
                action: 'Landing page must show MOQ 100+, catalog, years in business'
            },
            {
                pattern: 'Business context wrong = wrong keywords = 0 conversions',
                evidence: 'Lisaboy was targeting Fashion instead of B2B Packaging',
                confidence: 95,
                action: 'ALWAYS scrape website before generating business context'
            },
            {
                pattern: 'WhatsApp Business "Konsultasi Gratis" > Contact Form for B2B',
                evidence: 'B2B buyers prefer WhatsApp for quick inquiry',
                confidence: 85,
                action: 'Primary CTA: WhatsApp, Secondary: Catalog download'
            },
            {
                pattern: '"kemasan kosmetik [city]" long-tail = cheaper CPC',
                evidence: 'Generic "kemasan kosmetik" has high competition',
                confidence: 80,
                action: 'Bid "kemasan kosmetik jakarta", "supplier skincare bandung"'
            }
        ]),
        failed_patterns_json: JSON.stringify([
            {
                pattern: 'Fashion industry keywords for B2B packaging client',
                reason: 'Wrong business context = irrelevant traffic',
                lesson: 'Scrape website first, verify industry before keyword targeting'
            },
            {
                pattern: 'Campaign paused without fixing business context first',
                reason: 'Keywords were wrong, not the campaign',
                lesson: 'Fix root cause (context) before pausing campaigns'
            }
        ]),
        kpi_targets_json: JSON.stringify({
            cpa_target: 'Rp75,000 - Rp100,000',
            ctr_target: '>3%',
            conv_rate: '>2%',
            roas_target: '>5x',
            monthly_conversions: '10+'
        }),
        success_rate: 0,
        times_applied: 0,
        version: '1.0',
        status: 'active'
    },

    // ── Playbook #4: Tourism Vehicle Premium (ForYouTour) ─────────────────
    {
        name: 'Tourism Vehicle Premium - Indonesia',
        industry: 'travel-premium',
        geography: 'Indonesia (national)',
        budget_range: 'Rp50-150 juta/bulan',
        phases_json: JSON.stringify({
            learning: {
                duration: '14 hari',
                bidding: 'Maximize Clicks',
                cpa_target: null,
                focus: 'Fix conversion tracking BEFORE scaling spend'
            },
            growth: {
                duration: '30 hari',
                bidding: 'Maximize Conversions',
                cpa_target: 'Rp80,000',
                focus: 'Verify tracking, then scale budget'
            },
            mature: {
                duration: 'ongoing',
                bidding: 'Target CPA',
                cpa_target: 'Rp60,000',
                focus: 'Corporate contracts, WhatsApp + form dual CTA'
            }
        }),
        winning_patterns_json: JSON.stringify([
            {
                pattern: 'Rp400k+ spend with 0 conversions = TRACKING BROKEN',
                evidence: 'ForYouTour historical data',
                confidence: 98,
                action: 'Fix WhatsApp click tracking + GA4 event verification FIRST'
            },
            {
                pattern: 'Corporate clients prefer form, leisure clients prefer WhatsApp',
                evidence: 'ForYouTour target = corporate + premium events',
                confidence: 85,
                action: 'Dual CTA: WhatsApp for leisure + Contact Form for corporate'
            },
            {
                pattern: '"sewa bus executive jakarta" = premium pricing, high intent',
                evidence: 'Premium search intent',
                confidence: 80,
                action: 'Bid premium keywords with premium landing pages'
            },
            {
                pattern: 'CTR 6% valid but 0 conversions = tracking issue, NOT traffic issue',
                evidence: 'ForYouTour data - CTR valid, conversions 0',
                confidence: 95,
                action: 'Do NOT stop ads - fix tracking instead'
            }
        ]),
        failed_patterns_json: JSON.stringify([
            {
                pattern: 'Scaling spend without conversion tracking verification',
                reason: 'Rp400k spend → 0 conversions = wasted budget',
                lesson: 'NEVER scale spend without first verifying tracking works'
            },
            {
                pattern: 'Single CTA (form only) for mixed audience',
                reason: 'Corporate wants form, leisure wants WhatsApp',
                lesson: 'Use dual CTA to capture both segments'
            }
        ]),
        kpi_targets_json: JSON.stringify({
            cpa_target: 'Rp60,000 - Rp80,000',
            ctr_target: '>5%',
            conv_rate: '>3%',
            roas_target: '>3x',
            monthly_conversions: '20+'
        }),
        success_rate: 0,
        times_applied: 0,
        version: '1.0',
        status: 'active'
    }
];

function ensurePlaybookTables() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS playbook_bank (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            industry TEXT,
            geography TEXT,
            budget_range TEXT,
            phases_json TEXT,
            winning_patterns_json TEXT,
            failed_patterns_json TEXT,
            kpi_targets_json TEXT,
            success_rate REAL DEFAULT 0,
            times_applied INTEGER DEFAULT 0,
            version TEXT DEFAULT '1.0',
            status TEXT DEFAULT 'active',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    db.exec(`
        CREATE TABLE IF NOT EXISTS playbook_applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            playbook_id INTEGER NOT NULL,
            client_id TEXT NOT NULL,
            applied_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            result_score REAL,
            status TEXT DEFAULT 'pending',
            notes TEXT,
            FOREIGN KEY(playbook_id) REFERENCES playbook_bank(id)
        )
    `);
}

function insertPlaybooks() {
    ensurePlaybookTables();

    const insert = db.prepare(`
        INSERT OR IGNORE INTO playbook_bank
        (name, industry, geography, budget_range, phases_json,
         winning_patterns_json, failed_patterns_json, kpi_targets_json,
         success_rate, times_applied, version, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let inserted = 0;
    for (const pb of PLAYBOOKS) {
        try {
            insert.run(
                pb.name, pb.industry, pb.geography, pb.budget_range,
                pb.phases_json, pb.winning_patterns_json, pb.failed_patterns_json,
                pb.kpi_targets_json, pb.success_rate, pb.times_applied,
                pb.version, pb.status
            );
            inserted++;
            console.log(`✓ Playbook "${pb.name}" initialized`);
        } catch (err) {
            if (String(err.message).includes('UNIQUE')) {
                console.log(`↺ Playbook "${pb.name}" already exists, skipping`);
            } else {
                console.error(`✗ Error for "${pb.name}":`, err.message);
            }
        }
    }

    // Show all playbooks
    const all = db.prepare(`SELECT id, name, industry, success_rate, times_applied, status FROM playbook_bank ORDER BY id`).all();
    console.log(`\n📋 Playbook Bank (${all.length} playbooks):`);
    for (const pb of all) {
        console.log(`  [${pb.id}] ${pb.name} — ${pb.industry} — Applied: ${pb.times_applied}x — Success: ${pb.success_rate}% — ${pb.status}`);
    }

    return { inserted, total: all.length };
}

insertPlaybooks();

module.exports = { insertPlaybooks, PLAYBOOKS };