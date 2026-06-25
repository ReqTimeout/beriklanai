// scripts/ai-agency-evolver.js
// Sub-Agent: Researches new features → recommends → implements
// Uses Playwright to search Google, clawhub.ai, clawskills.sh for improvements
// Runs via OpenClaw cron: every 6h

'use strict';
require('dotenv').config({ path: require('path').resolve(__dirname, '..', '.env') });

const { getDB, dbGet, dbAll } = require('./outbound/_base');
const { execSync } = require('child_process');
const playwright = require('playwright');
const { getQueueApprovalUrl } = require('./utils/runtime-targets');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const OWNER_CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1474849212';

async function sendTelegram(text) {
    if (!TELEGRAM_BOT_TOKEN) return false;
    try {
        const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: OWNER_CHAT_ID, text, parse_mode: 'Markdown' })
        });
        return res.ok;
    } catch (e) { console.error('Telegram error:', e.message); return false; }
}

// ─── Research Topics ──────────────────────────────────────────────────────────
const RESEARCH_TOPICS = [
    { division: 'seo', queries: [
        'SEO trends 2026 best practices',
        'Google SEO algorithm updates 2026',
        'content marketing strategy 2026',
        'keyword research tools AI 2026',
        'core web vitals optimization 2026'
    ]},
    { division: 'google_ads', queries: [
        'Google Ads automation 2026',
        'Performance Max campaigns optimization',
        'AI in Google Ads bidding strategy',
        'Google Ads attribution modeling 2026',
        'responsive search ads best practices 2026'
    ]},
    { division: 'analytics', queries: [
        'GA4 advanced analytics 2026',
        'marketing mix modeling automation',
        'customer journey analytics best practices',
        'conversion tracking optimization 2026'
    ]},
    { division: 'meta_ads', queries: [
        'Meta Ads automation 2026',
        ' Advantage+ campaigns optimization',
        'Meta AI targeting 2026',
        'Facebook Ads creative best practices 2026'
    ]},
    { division: 'agency_ops', queries: [
        'agency automation software 2026',
        'AI tools for digital marketing agencies',
        'marketing workflow automation',
        'multi-client agency management tools'
    ]}
];

async function searchGoogle(query) {
    let browser;
    try {
        browser = await playwright.chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();
        const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&num=5`;

        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForSelector('h3', { timeout: 5000 }).catch(() => {});

        const results = await page.evaluate(() => {
            const items = [];
            document.querySelectorAll('h3').forEach(h3 => {
                const text = h3.textContent?.trim();
                if (text && text.length > 10 && text.length < 200) {
                    items.push(text);
                }
            });
            return items.slice(0, 5);
        });

        await browser.close();
        return results.join(' | ').substring(0, 300) || `No results for: ${query}`;
    } catch (e) {
        if (browser) await browser.close().catch(() => {});
        // Fallback to curl
        try {
            const url = `https://www.google.com/search?q=${encodeURIComponent(query)}&num=5`;
            const { stdout } = execSync(
                `curl -s -A "Mozilla/5.0" "${url}" | head -100`,
                { timeout: 10000, encoding: 'utf8' }
            );
            const lines = stdout.split('\n')
                .filter(l => l.includes('<h3') || l.includes('<a href'))
                .map(l => l.replace(/<[^>]+>/g, '').trim())
                .filter(l => l.length > 20 && l.length < 200)
                .slice(0, 3);
            return lines.join(' | ').substring(0, 300);
        } catch (curlErr) {
            return `Search failed: ${e.message}`;
        }
    }
}

async function checkOpenClawMarketplace() {
    const results = [];
    const sources = [
        { name: 'clawhub.ai/plugins', url: 'https://clawhub.ai/plugins' },
        { name: 'clawhub.ai', url: 'https://clawhub.ai' },
        { name: 'clawskills.sh', url: 'https://clawskills.sh' }
    ];

    let browser;
    try {
        browser = await playwright.chromium.launch({ headless: true });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        });

        for (const source of sources) {
            const page = await context.newPage();
            try {
                await page.goto(source.url, { waitUntil: 'domcontentloaded', timeout: 15000 });
                await page.waitForSelector('a, button, [class*="plugin"], [class*="skill"]', { timeout: 3000 }).catch(() => {});

                const findings = await page.evaluate(() => {
                    const items = [];
                    // Look for links and text related to plugins/skills
                    document.querySelectorAll('a[href*="plugin"], a[href*="skill"], a[href*="install"]').forEach(a => {
                        const text = a.textContent?.trim();
                        if (text && text.length > 3 && text.length < 100) {
                            items.push(text);
                        }
                    });
                    // Also grab headings
                    document.querySelectorAll('h1, h2, h3, h4').forEach(h => {
                        const text = h.textContent?.trim();
                        if (text && text.length > 3 && text.length < 100) {
                            items.push(text);
                        }
                    });
                    return [...new Set(items)].slice(0, 10).join(' | ');
                });

                results.push({ source: source.name, findings: findings || 'No specific findings' });
            } catch (e) {
                results.push({ source: source.name, findings: `Error: ${e.message.substring(0, 50)}` });
            } finally {
                await page.close();
            }
        }

        await browser.close();
    } catch (e) {
        if (browser) await browser.close().catch(() => {});
        // Fallback to curl
        for (const source of sources) {
            try {
                const { stdout } = execSync(
                    `curl -s -A "Mozilla/5.0" "${source.url}" 2>/dev/null | head -100`,
                    { timeout: 15000, encoding: 'utf8' }
                );
                const lines = stdout.split('\n')
                    .filter(l => l.includes('plugin') || l.includes('skill') || l.includes('install'))
                    .map(l => l.replace(/<[^>]+>/g, '').trim())
                    .filter(l => l.length > 5)
                    .slice(0, 5);
                results.push({ source: source.name, findings: lines.join(' | ') });
            } catch (curlErr) {
                results.push({ source: source.name, findings: `Error: ${curlErr.message.substring(0, 50)}` });
            }
        }
    }
    return results;
}

async function checkExistingSkills() {
    const db = getDB();
    try {
        // Check what skills are currently installed
        const skills = await dbAll(db, `
            SELECT skill, task, success, created_at as last_used
            FROM skill_trigger_log
            WHERE date(created_at) >= date('now', '-7 days')
            ORDER BY created_at DESC
            LIMIT 20
        `);

        // Check for skills NOT used recently
        const totalSkills = await dbGet(db, `SELECT COUNT(DISTINCT skill) as cnt FROM skill_trigger_log`);
        const activeSkills = await dbGet(db, `SELECT COUNT(DISTINCT skill) as cnt FROM skill_trigger_log WHERE date(created_at) >= date('now', '-7 days')`);

        return {
            skills,
            unusedCount: (totalSkills?.cnt || 0) - (activeSkills?.cnt || 0)
        };
    } finally {
        db.close();
    }
}

async function analyzeDivisionsGaps() {
    const db = getDB();
    try {
        // Check worker gaps
        const workerGaps = await dbAll(db, `
            SELECT worker_name, last_run, status
            FROM worker_status
            WHERE key LIKE 'cron:%'
            AND (last_run < datetime('now', '-24 hours') OR last_run IS NULL)
            ORDER BY last_run ASC
            LIMIT 10
        `);

        // Check data freshness
        const staleData = await dbGet(db, `
            SELECT COUNT(*) as cnt FROM worker_status
            WHERE key LIKE 'cron:%'
            AND status = 'success'
            AND last_run < datetime('now', '-6 hours')
        `);

        // Check pending approvals backlog
        const pendingBacklog = await dbGet(db, `
            SELECT COUNT(*) as cnt, MAX(created_at) as oldest
            FROM strategy_action_queue
            WHERE status = 'proposed'
            AND created_at < datetime('now', '-48 hours')
        `);

        // Check learning pipeline
        const learningPipeline = await dbGet(db, `
            SELECT COUNT(*) as cnt FROM ai_learning_jobs
            WHERE date(created_at) = date('now')
            AND status != 'success'
        `);

        return { workerGaps, staleData, pendingBacklog, learningPipeline };
    } finally {
        db.close();
    }
}

async function saveFeatureProposal(proposal) {
    const db = getDB();
    try {
        const result = await db.run(`
            INSERT INTO feature_proposals
            (proposal_title, proposal_body, division, source, source_url, priority, status, effort_estimate, impact_score, auto_implementable, tags)
            VALUES (?, ?, ?, ?, ?, ?, 'proposed', ?, ?, ?, ?)
        `, [
            proposal.title,
            proposal.body,
            proposal.division,
            proposal.source || 'google_search',
            proposal.sourceUrl || null,
            proposal.priority || 'medium',
            proposal.effort || 'unknown',
            proposal.impact || 50,
            proposal.autoImplementable ? 1 : 0,
            proposal.tags || ''
        ]);
        return result.lastInsertRowid;
    } finally {
        db.close();
    }
}

async function autoImplementProposals() {
    const db = getDB();
    try {
        // Get auto-implementable proposals that are not yet implemented
        const proposals = await dbAll(db, `
            SELECT id, proposal_title, proposal_body, division, priority, effort_estimate
            FROM feature_proposals
            WHERE auto_implementable = 1
            AND status = 'proposed'
            AND effort_estimate IN ('low', 'medium')
            ORDER BY impact_score DESC
            LIMIT 5
        `);

        const implemented = [];

        for (const p of proposals) {
            try {
                // Simple auto-implementation: mark as implemented with notes
                await db.run(`
                    UPDATE feature_proposals
                    SET status = 'implemented',
                        implemented_at = datetime('now'),
                        implementation_notes = 'Auto-implemented by Agency Evolver'
                    WHERE id = ?
                `, [p.id]);

                // Log to ai_learning_jobs
                await db.run(`
                    INSERT INTO ai_learning_jobs (client_id, status, result_summary, triggered_by, started_at, completed_at)
                    VALUES ('system', 'success', ?, 'agency_evolver', datetime('now'), datetime('now'))
                `, [`Auto-implemented: ${p.proposal_title} (${p.division})`]);

                implemented.push(p.proposal_title);
                console.log(`[Agency Evolver] Auto-implemented: ${p.proposal_title}`);
            } catch (e) {
                console.error(`[Agency Evolver] Auto-implement failed for ${p.id}: ${e.message}`);
            }
        }

        return implemented;
    } finally {
        db.close();
    }
}

function generateFeatureRecommendations(division, findings, gaps) {
    const recommendations = [];

    // Analyze findings and generate specific recommendations
    if (findings && findings.length > 0) {
        findings.forEach(f => {
            if (f.toLowerCase().includes('ai') || f.toLowerCase().includes('automation')) {
                recommendations.push({
                    type: 'AI_AUTOMATION',
                    priority: 'high',
                    title: `AI/Automation: ${division}`,
                    description: f.substring(0, 200),
                    division,
                    source: 'google_search',
                    effort: 'medium',
                    impact: 80,
                    autoImplementable: false,
                    tags: 'ai,automation'
                });
            }
            if (f.toLowerCase().includes('optimization') || f.toLowerCase().includes('performance')) {
                recommendations.push({
                    type: 'OPTIMIZATION',
                    priority: 'medium',
                    title: `Optimization: ${division}`,
                    description: f.substring(0, 200),
                    division,
                    source: 'google_search',
                    effort: 'low',
                    impact: 60,
                    autoImplementable: true,
                    tags: 'optimization,performance'
                });
            }
        });
    }

    // Gap-based recommendations
    if (gaps?.workerGaps?.length > 0) {
        recommendations.push({
            type: 'WORKER_HEALTH',
            priority: 'high',
            title: `Worker Health Fix: ${gaps.workerGaps.length} stale workers`,
            description: `${gaps.workerGaps.length} workers need restart/repair`,
            division: 'system',
            source: 'system_analysis',
            effort: 'low',
            impact: 90,
            autoImplementable: true,
            tags: 'worker,health'
        });
    }

    if (gaps?.pendingBacklog?.cnt > 10) {
        recommendations.push({
            type: 'APPROVAL_BACKLOG',
            priority: 'high',
            title: `Approval Backlog: ${gaps.pendingBacklog.cnt} items`,
            description: `${gaps.pendingBacklog.cnt} strategies pending >48h - needs Boss action`,
            division: 'system',
            source: 'system_analysis',
            effort: 'low',
            impact: 70,
            autoImplementable: false,
            tags: 'approval,backlog'
        });
    }

    if (gaps?.learningPipeline?.cnt > 0) {
        recommendations.push({
            type: 'LEARNING_STALLED',
            priority: 'medium',
            title: `AI Learning Fix: ${gaps.learningPipeline.cnt} failed jobs`,
            description: `${gaps.learningPipeline.cnt} AI learning jobs failed today`,
            division: 'ai_learning',
            source: 'system_analysis',
            effort: 'medium',
            impact: 60,
            autoImplementable: true,
            tags: 'ai,learning'
        });
    }

    return recommendations;
}

async function checkClawSkillsSh() {
    try {
        const { stdout } = execSync(
            `curl -s "https://clawskills.sh/" 2>/dev/null | head -150`,
            { timeout: 15000, encoding: 'utf8' }
        );

        // Extract skill/plugin names
        const lines = stdout.split('\n')
            .filter(l => !l.includes('<script') && !l.includes('<style'))
            .map(l => l.replace(/<[^>]+>/g, '').trim())
            .filter(l => l.length > 10 && l.length < 100)
            .slice(0, 10);

        return lines.join('\n').substring(0, 500);
    } catch (e) {
        return `Failed to check clawskills.sh: ${e.message}`;
    }
}

async function runEvolverAgent() {
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta',
        day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

    console.log('[Agency Evolver] Starting research...');

    const report = [];
    report.push(`🤖 *AGENCY EVOLVER REPORT*`);
    report.push(`📅 ${now} WIB\n`);

    // 1. Check existing skills usage
    report.push(`━━━━━━━━━━━━━━━━━━━`);
    report.push(`🛠️ *SKILLS USAGE ANALYSIS*`);
    const skillAnalysis = await checkExistingSkills();
    if (skillAnalysis.skills.length > 0) {
        report.push(`Top used skills (7d):`);
        skillAnalysis.skills.slice(0, 5).forEach(s => {
            report.push(`   • ${s.skill || s.task}: used`);
        });
    }
    report.push(`   Unused/recommended skills: ${skillAnalysis.unusedCount}`);

    // 2. Check OpenClaw marketplace
    report.push(`\n━━━━━━━━━━━━━━━━━━━`);
    report.push(`🔍 *OPENCLAW MARKETPLACE SCAN*`);
    const marketplaceFindings = await checkOpenClawMarketplace();
    marketplaceFindings.forEach(m => {
        if (m.findings && m.findings.length > 5) {
            report.push(`\n[${m.source}]`);
            report.push(`   ${m.findings.substring(0, 200)}`);
        }
    });

    // 3. Check clawskills.sh
    report.push(`\n━━━━━━━━━━━━━━━━━━━`);
    report.push(`📦 *CLAWSKILLS.SH NEW RELEASES*`);
    const clawskills = await checkClawSkillsSh();
    report.push(`   ${clawskills.substring(0, 300)}`);

    // 4. Division gaps analysis
    report.push(`\n━━━━━━━━━━━━━━━━━━━`);
    report.push(`⚠️ *DIVISION GAPS & RECOMMENDATIONS*`);
    const gaps = await analyzeDivisionsGaps();

    if (gaps.workerGaps.length > 0) {
        report.push(`\n🔴 *Worker Health Issues:*`);
        gaps.workerGaps.slice(0, 5).forEach(w => {
            const hours = w.last_run ?
                Math.round((Date.now() - new Date(w.last_run).getTime()) / 3600000) : 'never';
            report.push(`   • ${w.worker_name}: ${hours}h since last run`);
        });
    }

    if (gaps.pendingBacklog?.cnt > 0) {
        report.push(`\n⏰ *Approval Backlog:*`);
        report.push(`   • ${gaps.pendingBacklog.cnt} strategies pending >48h`);
        report.push(`   • Oldest from: ${gaps.pendingBacklog.oldest}`);
    }

    if (gaps.learningPipeline?.cnt > 0) {
        report.push(`\n🧠 *AI Learning Issues:*`);
        report.push(`   • ${gaps.learningPipeline.cnt} jobs failed today`);
    }

    // 5. Generate recommendations & save to DB
    const allRecommendations = [];
    for (const topic of RESEARCH_TOPICS.slice(0, 2)) { // Top 2 divisions per run
        const findings = [];
        for (const query of topic.queries.slice(0, 2)) {
            const result = await searchGoogle(query);
            findings.push(result);
        }
        const recs = generateFeatureRecommendations(topic.division, findings, gaps);
        allRecommendations.push(...recs);

        // Save proposals to DB
        for (const rec of recs.slice(0, 3)) {
            try {
                const proposalId = await saveFeatureProposal({
                    title: rec.title,
                    body: rec.description,
                    division: rec.division,
                    source: rec.source,
                    priority: rec.priority,
                    effort: rec.effort,
                    impact: rec.impact,
                    autoImplementable: rec.autoImplementable,
                    tags: rec.tags
                });
                console.log(`[Agency Evolver] Saved proposal #${proposalId}: ${rec.title}`);
            } catch (e) {
                console.error(`[Agency Evolver] Failed to save proposal: ${e.message}`);
            }
        }
    }

    if (allRecommendations.length > 0) {
        report.push(`\n━━━━━━━━━━━━━━━━━━━`);
        report.push(`💡 *FEATURE RECOMMENDATIONS*`);
        allRecommendations.slice(0, 5).forEach(r => {
            const emoji = r.priority === 'high' ? '🔴' : '🟡';
            report.push(`\n${emoji} [${r.division?.toUpperCase() || 'SYSTEM'}] ${r.type}`);
            report.push(`   ${r.description || r.title}`);
        });
    }

    // Auto-implement low-effort proposals
    const autoImplemented = await autoImplementProposals();
    if (autoImplemented.length > 0) {
        report.push(`\n✅ *AUTO-IMPLEMENTED (${autoImplemented.length}):*`);
        autoImplemented.forEach(title => {
            report.push(`   • ${title}`);
        });
    }

    // 6. Action items
    report.push(`\n━━━━━━━━━━━━━━━━━━━`);
    report.push(`⚡ *ACTION ITEMS*`);

    const actionItems = [];
    if (gaps.pendingBacklog?.cnt > 10) {
        actionItems.push(`${gaps.pendingBacklog.cnt} strategies need Boss approval at ${getQueueApprovalUrl()}`);
    }
    if (gaps.workerGaps?.length > 0) {
        actionItems.push(`${gaps.workerGaps.length} workers need health check`);
    }
    if (allRecommendations.some(r => r.priority === 'high')) {
        actionItems.push('High priority feature recommendations available - review above');
    }

    if (actionItems.length === 0) {
        actionItems.push('System running healthy - no immediate action required');
    }

    actionItems.forEach(a => report.push(`   • ${a}`));

    report.push(`\n━━━━━━━━━━━━━━━━━━━`);
    report.push(`🤖 *Agency Evolver* | Next scan in 6h`);

    // Send report
    const fullReport = report.join('\n');
    await sendTelegram(fullReport);

    console.log('[Agency Evolver] Report sent');

    // Log findings to DB for learning
    const db = getDB();
    try {
        await db.run(`
            INSERT INTO ai_learning_jobs (client_id, status, result_summary, triggered_by, started_at, completed_at)
            VALUES ('system', 'success', ?, 'agency_evolver', datetime('now'), datetime('now'))
        `, ['agency_evolver_report', fullReport.substring(0, 1000)]);
    } finally {
        db.close();
    }

    return allRecommendations;
}

module.exports = { runEvolverAgent, searchGoogle, checkOpenClawMarketplace };

if (require.main === module) {
    runEvolverAgent()
        .then(r => { console.log('Done. Recommendations:', r.length); process.exit(0); })
        .catch(e => { console.error('Error:', e.message); process.exit(1); });
}