#!/usr/bin/env node
/**
 * seo-backlink-orchestrator.js
 * 
 * Comprehensive SEO & Backlink Management System
 * 
 * Features:
 * 1. GSC Indexing API - Fast submission for unindexed URLs
 * 2. Auto sitemap regeneration & resubmit
 * 3. Backlink distribution to ALL directories
 * 4. Telegram reports
 * 
 * Cron: Every 4 hours
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });
const path = require('path');
const fs = require('fs');
const https = require('https');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = require('better-sqlite3')(DB_PATH);

// Google APIs
const { google } = require('googleapis');
const saPath = path.join(__dirname, '..', 'config', 'service_account.json');
const auth = new google.auth.GoogleAuth({
    keyFile: saPath,
    scopes: [
        'https://www.googleapis.com/auth/indexing',
        'https://www.googleapis.com/auth/webmasters.readonly',
        'https://www.googleapis.com/auth/spreadsheets'
    ]
});
const indexing = google.indexing({ version: 'v3', auth });
const webmasters = google.webmasters({ version: 'v3', auth });

// Telegram
const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID || process.env.TELEGRAM_OWNER_ID;

// ============= UTILITIES =============

async function sendTelegram(message) {
    if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
        console.log('[Telegram] Not configured, skipping...');
        return;
    }
    try {
        const resp = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                chat_id: TELEGRAM_CHAT_ID,
                text: message,
                parse_mode: 'HTML'
            })
        });
        return resp.ok;
    } catch (e) {
        console.log('[Telegram] Error:', e.message);
        return false;
    }
}

function log(msg) {
    const ts = new Date().toISOString();
    console.log(`[${ts}] ${msg}`);
}

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

// ============= GSC INDEXING =============

/**
 * Submit URL to Google Indexing API
 * This is the FAST way to get indexed
 */
async function submitToIndexingAPI(url) {
    try {
        await indexing.urlNotifications.publish({
            requestBody: {
                url: url,
                type: 'URL_UPDATED'
            }
        });
        return { success: true };
    } catch (e) {
        // If URL_NOT_INDEXED error, try URL_DELETED then URL_UPDATED
        if (e.message.includes('URL_NOT_INDEXED') || e.message.includes('cannot submit')) {
            try {
                // Try deleting first
                await indexing.urlNotifications.publish({
                    requestBody: { url, type: 'URL_DELETED' }
                });
                await sleep(1000);
                // Then re-submit
                await indexing.urlNotifications.publish({
                    requestBody: { url, type: 'URL_UPDATED' }
                });
                return { success: true, method: 'delete-resubmit' };
            } catch (e2) {
                return { success: false, error: e2.message };
            }
        }
        return { success: false, error: e.message };
    }
}

/**
 * Submit sitemap to GSC
 */
async function submitSitemap(siteUrl) {
    try {
        const normalized = String(siteUrl || '').replace(/\/$/, '');
        const feedpath = `${normalized}sitemap.xml`;
        await webmasters.sitemaps.submit({
            siteUrl: normalized,
            feedpath
        });
        return { success: true, feedpath };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

// ============= BACKLINK DISTRIBUTION =============

/**
 * Submit article to a single directory
 */
async function submitToDirectory(articleUrl, keyword, directory) {
    const { source_name, source_url, source_type, niche } = directory;
    
    try {
        // Different submission methods based on source type
        if (source_type === 'bookmark') {
            // Social bookmarking - usually GET request with URL parameter
            const submitUrl = source_url.includes('?') 
                ? `${source_url}&url=${encodeURIComponent(articleUrl)}`
                : `${source_url}?url=${encodeURIComponent(articleUrl)}&title=${encodeURIComponent(keyword)}`;
            
            await fetch(submitUrl, { 
                method: 'GET',
                timeout: 10000
            });
        } else if (source_type === 'directory') {
            // Directories - may need POST form
            await fetch(source_url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: `url=${encodeURIComponent(articleUrl)}&title=${encodeURIComponent(keyword)}`,
                timeout: 10000
            });
        } else {
            // Generic submission
            await fetch(source_url, { method: 'GET', timeout: 10000 });
        }
        
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

/**
 * Get all active directories from database
 */
function getAllDirectories(niche = null) {
    const sql = niche 
        ? `SELECT * FROM backlink_directories WHERE active = 1 AND niche = ? ORDER BY da_hint DESC, quality_score DESC`
        : `SELECT * FROM backlink_directories WHERE active = 1 ORDER BY da_hint DESC, quality_score DESC`;
    
    return niche ? db.prepare(sql).all(niche) : db.prepare(sql).all();
}

/**
 * Get articles ready for backlink distribution
 */
function getArticlesForBacklinks(clientId, limit = 10) {
    // Get recent published articles that haven't had backlinks distributed yet
    const sql = `
        SELECT k.*, ap.article_url, ap.title as article_title
        FROM keywords k
        LEFT JOIN article_publications ap ON ap.keyword_id = k.id
        WHERE k.client_id = ?
        AND k.status = 'published'
        AND k.gsc_verdict != '✅ Indexed'
        AND (k.backlink_submitted IS NULL OR k.backlink_submitted < 3)
        ORDER BY k.published_at DESC
        LIMIT ?
    `;
    return db.prepare(sql).all(clientId, limit);
}

// ============= MAIN ORCHESTRATOR =============

async function runIndexingFix() {
    log('=== INDEXING FIX ===');
    
    const clients = db.prepare(`
        SELECT client_id, nama, domain, gsc_site_url
        FROM clients WHERE status = 'active'
    `).all();
    
    let totalSubmitted = 0;
    let totalFixed = 0;
    
    for (const client of clients) {
        const siteUrl = client.gsc_site_url || `sc-domain:${client.domain}`;
        log(`Processing ${client.nama} (${siteUrl})`);
        
        // Get unindexed articles
        const unindexed = db.prepare(`
            SELECT k.*, ap.article_url
            FROM keywords k
            JOIN article_publications ap ON ap.keyword_id = k.id
            WHERE k.client_id = ?
            AND k.status = 'published'
            AND (k.gsc_verdict LIKE '%Not Indexed%' OR k.gsc_verdict IS NULL OR k.gsc_verdict = '')
            ORDER BY k.published_at DESC
            LIMIT 20
        `).all(client.client_id);
        
        log(`  Found ${unindexed.length} unindexed articles`);
        
        for (const article of unindexed) {
            if (!article.article_url) continue;
            
            // Submit to Indexing API
            const result = await submitToIndexingAPI(article.article_url);
            
            if (result.success) {
                // Update DB
                db.prepare(`
                    UPDATE keywords 
                    SET gsc_submitted = COALESCE(gsc_submitted, 0) + 1,
                        last_gsc_check = datetime('now')
                    WHERE id = ?
                `).run(article.id);
                
                totalSubmitted++;
                log(`  ✅ Submitted: ${article.article_url}`);
            } else {
                log(`  ❌ Failed: ${result.error}`);
            }
            
            await sleep(1000); // Rate limit
        }
        
        // Re-submit sitemap
        const sitemapResult = await submitSitemap(siteUrl);
        if (sitemapResult.success) {
            log(`  ✅ Sitemap re-submitted: ${sitemapResult.feedpath}`);
            totalFixed++;
        }
        
        await sleep(2000);
    }
    
    return { submitted: totalSubmitted, sitemaps: totalFixed };
}

async function runBacklinkDistribution() {
    log('=== BACKLINK DISTRIBUTION ===');
    
    // Get all directories
    const directories = getAllDirectories();
    log(`Found ${directories.length} active directories`);
    
    const clients = db.prepare(`
        SELECT client_id, nama, domain 
        FROM clients WHERE status = 'active'
    `).all();
    
    let totalSubmitted = 0;
    let totalArticles = 0;
    
    for (const client of clients) {
        log(`Processing ${client.nama}...`);
        
        // Get articles needing backlinks
        const articles = getArticlesForBacklinks(client.client_id, 5);
        log(`  ${articles.length} articles to distribute`);
        
        for (const article of articles) {
            const url = article.article_url || article.url_publikasi;
            const keyword = article.keyword || article.article_title;
            
            if (!url) continue;
            
            // Submit to top directories (limit to avoid spam detection)
            const topDirs = directories.slice(0, 50); // Top 50 DA directories
            
            for (const dir of topDirs) {
                // Check if already submitted
                const existing = db.prepare(`
                    SELECT id FROM backlink_submissions 
                    WHERE url_publikasi = ? AND source_name = ?
                `).get(url, dir.source_name);
                
                if (existing) continue; // Skip if already submitted
                
                const result = await submitToDirectory(url, keyword, dir);
                
                if (result.success) {
                    // Record submission — keyword_id may be NULL if no SEO keywords setup for this client
                    const keywordId = article.id || null;
                    db.prepare(`
                        INSERT INTO backlink_submissions 
                        (keyword_id, client_id, keyword, url_publikasi, niche, source_name, source_url, submission_status, submitted_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', datetime('now'))
                    `).run(keywordId, client.client_id, keyword, url, dir.niche, dir.source_name, dir.source_url);
                    
                    totalSubmitted++;
                }
                
                await sleep(500); // Rate limit between directories
            }
            
            // Mark as backlink submitted (only if we have a valid keyword id)
            if (article.id) {
                db.prepare(`
                    UPDATE keywords SET backlink_submitted = COALESCE(backlink_submitted, 0) + 1 WHERE id = ?
                `).run(article.id);
            }
            
            totalArticles++;
            log(`  ✅ ${url} → ${topDirs.length} directories`);
            
            await sleep(2000);
        }
    }
    
    return { submitted: totalSubmitted, articles: totalArticles };
}

async function generateReport() {
    log('=== GENERATING TELEGRAM REPORT ===');
    
    // SEO Stats
    const seoStats = db.prepare(`
        SELECT 
            c.nama,
            COUNT(*) as total,
            SUM(CASE WHEN k.status = 'published' THEN 1 ELSE 0 END) as published,
            SUM(CASE WHEN k.gsc_verdict = '✅ Indexed' THEN 1 ELSE 0 END) as indexed,
            SUM(CASE WHEN k.gsc_verdict LIKE '%Not Indexed%' THEN 1 ELSE 0 END) as not_indexed,
            ROUND(AVG(CASE WHEN k.gsc_position > 0 THEN k.gsc_position ELSE NULL END), 1) as avg_position,
            SUM(COALESCE(k.gsc_clicks_30d, 0)) as total_clicks,
            SUM(COALESCE(k.gsc_impressions_30d, 0)) as total_impressions
        FROM keywords k
        JOIN clients c ON c.client_id = k.client_id
        GROUP BY c.nama
    `).all();
    
    // Backlink Stats
    const backlinkStats = db.prepare(`
        SELECT 
            c.nama,
            COUNT(*) as total_submissions,
            SUM(CASE WHEN submission_status = 'submitted' THEN 1 ELSE 0 END) as submitted,
            SUM(CASE WHEN verification_status = 'success' THEN 1 ELSE 0 END) as verified
        FROM backlink_submissions bs
        JOIN clients c ON c.client_id = bs.client_id
        GROUP BY c.nama
    `).all();
    
    // Build Telegram message
    let message = `📊 <b>SEO & Backlink Report</b>\n`;
    message += `📅 ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n\n`;
    
    message += `🔍 <b>SEO & INDEXING</b>\n`;
    message += `${'─'.repeat(30)}\n`;
    
    for (const stat of seoStats) {
        const indexedRate = stat.published > 0 
            ? Math.round((stat.indexed / stat.published) * 100) 
            : 0;
        const ctr = stat.total_impressions > 0 
            ? ((stat.total_clicks / stat.total_impressions) * 100).toFixed(2)
            : '0.00';
        
        message += `\n🏢 <b>${stat.nama}</b>\n`;
        message += `   📝 Published: ${stat.published} | ✅ Indexed: ${stat.indexed} (${indexedRate}%) | ❌ Not: ${stat.not_indexed}\n`;
        message += `   📊 Avg Position: ${stat.avg_position || 'N/A'} | CTR: ${ctr}%\n`;
        message += `   📈 Clicks: ${stat.total_clicks} | Impressions: ${stat.total_impressions}\n`;
    }
    
    message += `\n\n🔗 <b>BACKLINKS</b>\n`;
    message += `${'─'.repeat(30)}\n`;
    
    for (const stat of backlinkStats) {
        message += `\n🏢 <b>${stat.nama}</b>\n`;
        message += `   📤 Submitted: ${stat.submitted} | ✅ Verified: ${stat.verified}\n`;
    }
    
    // Directory count
    const dirCount = db.prepare(`SELECT COUNT(*) as c FROM backlink_directories WHERE active = 1`).get();
    const queueCount = db.prepare(`SELECT COUNT(*) as c FROM backlink_submission_queue`).get();
    message += `\n📁 Available Directories: ${dirCount.c}\n`;
    message += `⏳ Queue Pending: ${queueCount?.c || 0}\n`;
    
    // Send to Telegram
    await sendTelegram(message);
    log('✅ Report sent to Telegram');
    
    return { seo: seoStats, backlink: backlinkStats };
}

// ============= MAIN =============

async function main() {
    log('Starting SEO & Backlink Orchestrator...');
    
    const startTime = Date.now();
    
    try {
        // 1. Run Indexing Fix
        const indexingResult = await runIndexingFix();
        log(`Indexing: ${indexingResult.submitted} submitted, ${indexingResult.sitemaps} sitemaps re-submitted`);
        
        // 2. Run Backlink Distribution
        const backlinkResult = await runBacklinkDistribution();
        log(`Backlinks: ${backlinkResult.submitted} to ${backlinkResult.articles} articles`);
        
        // 3. Generate & Send Report
        await generateReport();
        
        const duration = Math.round((Date.now() - startTime) / 1000);
        log(`✅ Complete in ${duration}s`);
        
    } catch (e) {
        log(`❌ Error: ${e.message}`);
        console.error(e);
    }
    
    db.close();
}

// Run
main().catch(console.error);
