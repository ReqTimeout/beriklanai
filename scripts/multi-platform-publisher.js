// scripts/multi-platform-publisher.js
// Multi-platform article publisher: WordPress, Svelte, Headless CMS

const http = require('http');
const https = require('https');
const dns = require('dns');
const { URL } = require('url');
const sqlite3 = require('sqlite3').verbose();
const { GoogleDriveClient } = require('./middleware/skill-bridge');
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

const TRANSIENT_DNS_ERROR_CODES = new Set(['EAI_AGAIN', 'ENOTFOUND']);
const PUBLIC_DNS_SERVERS = ['1.1.1.1', '8.8.8.8'];
const publicDnsResolver = new dns.Resolver();
publicDnsResolver.setServers(PUBLIC_DNS_SERVERS);

// Global WP fallback credentials (used when per-client platform_credentials are empty)
const GLOBAL_WP_CREDENTIALS = {
    api_url: process.env.WP_API_BASE || process.env.WP_URL + '/wp-json/wp/v2',
    username: process.env.WP_USERNAME,
    app_password: process.env.WP_APP_PASSWORD,
};

function normalizeLookupOptions(options) {
    if (typeof options === 'number') return { family: options };
    return options && typeof options === 'object' ? options : {};
}

function resolveAddressesWithPublicDns(hostname, family) {
    return new Promise((resolve, reject) => {
        const finalize = (addresses, resolvedFamily) => {
            resolve((addresses || []).map((address) => ({ address, family: resolvedFamily })));
        };

        const tryResolve6 = (previousError) => {
            if (family === 4) {
                reject(previousError || new Error(`public DNS could not resolve ${hostname}`));
                return;
            }

            publicDnsResolver.resolve6(hostname, (err6, addresses6) => {
                if (!err6 && Array.isArray(addresses6) && addresses6.length > 0) {
                    finalize(addresses6, 6);
                    return;
                }

                reject(err6 || previousError || new Error(`public DNS could not resolve ${hostname}`));
            });
        };

        if (family === 6) {
            tryResolve6(null);
            return;
        }

        publicDnsResolver.resolve4(hostname, (err4, addresses4) => {
            if (!err4 && Array.isArray(addresses4) && addresses4.length > 0) {
                finalize(addresses4, 4);
                return;
            }

            tryResolve6(err4);
        });
    });
}

function lookupWithPublicDnsFallback(hostname, options, callback) {
    const lookupOptions = normalizeLookupOptions(options);

    dns.lookup(hostname, lookupOptions, async (err, address, family) => {
        if (!err) {
            if (lookupOptions.all) {
                callback(null, address);
                return;
            }

            callback(null, address, family);
            return;
        }

        const code = String(err.code || '').toUpperCase();
        if (!TRANSIENT_DNS_ERROR_CODES.has(code)) {
            callback(err);
            return;
        }

        try {
            const resolved = await resolveAddressesWithPublicDns(hostname, Number(lookupOptions.family || 0));
            if (!resolved.length) {
                throw new Error(`public DNS returned no address for ${hostname}`);
            }

            console.warn(`[dns-fallback] ${hostname} resolved via public DNS after ${code}`);

            if (lookupOptions.all) {
                callback(null, resolved);
                return;
            }

            callback(null, resolved[0].address, resolved[0].family);
        } catch (fallbackErr) {
            const wrapped = new Error(`${err.message} (public DNS fallback failed: ${fallbackErr.message})`);
            wrapped.code = err.code || fallbackErr.code;
            callback(wrapped);
        }
    });
}

function withDnsFallbackOptions(options = {}) {
    if (options.lookup) return options;
    return {
        ...options,
        lookup: lookupWithPublicDnsFallback
    };
}

/**
 * Publish artikel ke platform yang sesuai dengan konfigurasi client
 */
async function publishArticle(clientId, articleData, platformType, credentials) {
    try {
        const safeCredentials = credentials && typeof credentials === 'object' ? credentials : {};
        const useGlobalFallback = !safeCredentials.api_url;
        console.log(`\n📤 Publishing artikel ke platform: ${platformType}`);
        console.log(`   Client: ${clientId}`);
        console.log(`   Title: ${articleData.title}`);
        console.log(`   Credentials: ${useGlobalFallback ? 'GLOBAL WP (.env)' : 'per-client DB'}`);
        
        let publishResult;
        
        switch (platformType.toLowerCase()) {
            case 'wordpress':
                publishResult = await publishToWordPress(articleData, safeCredentials);
                break;
            
            case 'lisaboy_cms':
                publishResult = await publishToLisaboyCMS(articleData, safeCredentials);
                break;
            
            case 'svelte':
            case 'headless':
                publishResult = await publishToHeadlessCMS(articleData, safeCredentials);
                break;
            
            default:
                throw new Error(`Unsupported platform: ${platformType}`);
        }
        
        if (publishResult.success) {
            // Save publication record
            await savePublicationRecord(clientId, articleData, publishResult, platformType);

            // Best-effort sheet recap for SEO publication visibility.
            try {
                await appendPublicationLogToSheets(clientId, articleData, publishResult, platformType);
            } catch (sheetErr) {
                console.warn(`⚠️ Publication sheet log skipped: ${sheetErr.message}`);
            }

            console.log(`✅ Published successfully!`);
            console.log(`   URL: ${publishResult.url}`);
            console.log(`   Publication ID: ${publishResult.publicationId}`);
            
            return {
                success: true,
                platform: platformType,
                ...publishResult
            };
        } else {
            throw new Error(publishResult.error || 'Publication failed');
        }
    } catch (err) {
        console.error(`❌ Publishing failed: ${err.message}`);
        return {
            success: false,
            error: err.message
        };
    }
}

/**
 * Publish ke WordPress via REST API
 */
function publishToWordPress(articleData, credentials) {
    return (async () => {
        try {
            // Fall back to global WP credentials if per-client credentials are empty
            const hasPerClientCreds = credentials && credentials.api_url && credentials.app_password;
            const creds = hasPerClientCreds ? credentials : GLOBAL_WP_CREDENTIALS;

            if (!creds.api_url || !creds.app_password) {
                throw new Error('Missing WordPress API credentials (global WP env not configured)');
            }

            const apiBase = String(creds.api_url || '').replace(/\/+$/, '');
            const username = creds.username;
            const appPassword = creds.app_password;

            let featuredMediaId = Number.isInteger(articleData.featuredImageId)
                ? articleData.featuredImageId
                : null;

            // If SEO writer only provides an image URL, upload it first to WP media library.
            if (!featuredMediaId && articleData.featuredImage?.url) {
                try {
                    const uploadResult = await uploadWordPressFeaturedImage(
                        `${apiBase}/media`,
                        username,
                        appPassword,
                        articleData.featuredImage.url,
                        articleData.featuredImage.alt || articleData.keyword || articleData.title
                    );
                    featuredMediaId = uploadResult.id;
                    console.log(`✅ Featured image uploaded to WordPress media: ${featuredMediaId}`);
                } catch (uploadErr) {
                    console.warn(`⚠️ Featured image upload skipped: ${uploadErr.message}`);
                }
            }

            const postData = {
                title: articleData.title,
                content: articleData.content,
                excerpt: articleData.metaDescription,
                status: 'publish',
                meta: {
                    _rank_math_title: articleData.title || articleData.seoTitle || '',
                    _rank_math_description: articleData.metaDescription || articleData.seoDescription || '',
                    _rank_math_focus_keyword: articleData.keyword || articleData.focusKeyword || '',
                    _rank_math_seo_score: articleData.rankMathScore ? String(articleData.rankMathScore) : '0',
                    _rank_math_og_title: articleData.title || '',
                    _rank_math_og_description: articleData.metaDescription || '',
                    _rank_math_twitter_title: articleData.title || '',
                    _rank_math_twitter_description: articleData.metaDescription || ''
                }
            };

            if (Number.isInteger(featuredMediaId) && featuredMediaId > 0) {
                postData.featured_media = featuredMediaId;
            }

            if (Array.isArray(articleData.tagIds) && articleData.tagIds.every(Number.isInteger)) {
                postData.tags = articleData.tagIds;
            }
            if (Array.isArray(articleData.categoryIds) && articleData.categoryIds.every(Number.isInteger)) {
                postData.categories = articleData.categoryIds;
            }

            const result = await callWordPressApiPromise(
                new URL(`${apiBase}/posts`),
                username,
                appPassword,
                postData
            );

            return {
                success: true,
                publicationId: result.id,
                url: result.link,
                slug: result.slug,
                timestamp: new Date().toISOString()
            };
        } catch (err) {
            return {
                success: false,
                error: err.message
            };
        }
    })();
}

/**
 * Call WordPress REST API dengan Basic Auth
 */
function callWordPressApi(url, username, appPassword, postData, callback) {
    const payload = JSON.stringify(postData);
    
    // Create Basic Auth header
    const credentials = Buffer.from(`${username}:${appPassword}`).toString('base64');
    
    const options = {
        method: 'POST',
        headers: {
            'Authorization': `Basic ${credentials}`,
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload)
        }
    };

    const req = https.request(url, withDnsFallbackOptions(options), (res) => {
        let data = '';
        res.on('data', chunk => data += chunk);
        res.on('end', () => {
            try {
                const result = JSON.parse(data);
                
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    callback({
                        success: true,
                        data: result
                    });
                } else {
                    callback({
                        success: false,
                        error: result.message || `HTTP ${res.statusCode}`
                    });
                }
            } catch (err) {
                callback({
                    success: false,
                    error: `Parse error: ${err.message}`
                });
            }
        });
    });
    
    req.on('error', (err) => {
        callback({
            success: false,
            error: err.message
        });
    });
    
    req.write(payload);
    req.end();
}

function callWordPressApiPromise(url, username, appPassword, postData) {
    return new Promise((resolve, reject) => {
        callWordPressApi(url, username, appPassword, postData, (result) => {
            if (result.success) {
                resolve(result.data);
            } else {
                reject(new Error(result.error || 'WordPress API request failed'));
            }
        });
    });
}

function downloadBinaryFile(fileUrl) {
    return new Promise((resolve, reject) => {
        const target = new URL(fileUrl);
        const client = target.protocol === 'http:' ? http : https;

        const req = client.get(target, withDnsFallbackOptions(), (res) => {
            // Follow redirects (common for Drive and CDN URLs).
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                const redirected = new URL(res.headers.location, target).toString();
                res.resume();
                downloadBinaryFile(redirected).then(resolve).catch(reject);
                return;
            }

            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                reject(new Error(`Image download failed: HTTP ${res.statusCode}`));
                return;
            }

            const chunks = [];
            res.on('data', (chunk) => chunks.push(chunk));
            res.on('end', () => {
                resolve({
                    buffer: Buffer.concat(chunks),
                    contentType: res.headers['content-type'] || 'image/jpeg'
                });
            });
        });

        req.on('error', (err) => reject(err));
    });
}

function sanitizeFilename(name) {
    return String(name || 'featured-image')
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
        || 'featured-image';
}

function extensionFromContentType(contentType) {
    const type = String(contentType || '').toLowerCase();
    if (type.includes('png')) return 'png';
    if (type.includes('webp')) return 'webp';
    if (type.includes('gif')) return 'gif';
    if (type.includes('jpeg') || type.includes('jpg')) return 'jpg';
    return 'jpg';
}

function uploadWordPressFeaturedImage(mediaEndpoint, username, appPassword, imageUrl, imageTitle) {
    return new Promise(async (resolve, reject) => {
        try {
            const { buffer, contentType } = await downloadBinaryFile(imageUrl);
            const ext = extensionFromContentType(contentType);
            const filename = `${sanitizeFilename(imageTitle)}.${ext}`;
            const auth = Buffer.from(`${username}:${appPassword}`).toString('base64');
            const endpoint = new URL(mediaEndpoint);

            const options = {
                method: 'POST',
                headers: {
                    Authorization: `Basic ${auth}`,
                    'Content-Type': contentType,
                    'Content-Disposition': `attachment; filename="${filename}"`,
                    'Content-Length': buffer.length
                }
            };

            const req = https.request(endpoint, withDnsFallbackOptions(options), (res) => {
                let data = '';
                res.on('data', (chunk) => { data += chunk; });
                res.on('end', () => {
                    let parsed = null;
                    try {
                        parsed = data ? JSON.parse(data) : {};
                    } catch (e) {
                        reject(new Error(`Media upload parse error: ${e.message}`));
                        return;
                    }

                    if (res.statusCode >= 200 && res.statusCode < 300 && parsed?.id) {
                        resolve({ id: parsed.id, source_url: parsed.source_url });
                        return;
                    }

                    reject(new Error(parsed?.message || `Media upload failed: HTTP ${res.statusCode}`));
                });
            });

            req.on('error', (err) => reject(err));
            req.write(buffer);
            req.end();
        } catch (err) {
            reject(err);
        }
    });
}

/**
 * Publish ke Svelte / Headless CMS
 */
function publishToHeadlessCMS(articleData, credentials) {
    return new Promise((resolve) => {
        try {
            if (!credentials.api_endpoint || !credentials.api_key) {
                throw new Error('Missing Headless CMS credentials (api_endpoint, api_key)');
            }
            
            const payload = JSON.stringify({
                title: articleData.title,
                slug: articleData.slug || generateSlug(articleData.title),
                content: articleData.content,
                metaDescription: articleData.metaDescription,
                keyword: articleData.keyword,
                featuredImage: articleData.featuredImage,
                published: true,
                publishedAt: new Date().toISOString(),
                rankMathScore: articleData.rankMathScore,
                faqSchema: articleData.faqSchema,
                externalLinks: articleData.externalLinks,
                internalLinks: articleData.internalLinks,
                tags: [articleData.keyword],
                // Custom fields sesuai platform
                schema: articleData.schema
            });
            
            const options = {
                method: 'POST',
                headers: {
                    'Authorization': `Bearer ${credentials.api_key}`,
                    'Content-Type': 'application/json',
                    'Content-Length': payload.length
                }
            };
            
            // Support HTTP dan HTTPS
            const protocolClass = credentials.api_endpoint.startsWith('https') ? https : https;
            
            const req = protocolClass.request(credentials.api_endpoint, withDnsFallbackOptions(options), (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    try {
                        const result = JSON.parse(data);
                        
                        if (res.statusCode >= 200 && res.statusCode < 300) {
                            resolve({
                                success: true,
                                publicationId: result.id || result.data?.id,
                                url: result.url || result.data?.url || `${credentials.api_endpoint}/${result.slug}`,
                                slug: result.slug || result.data?.slug,
                                timestamp: new Date().toISOString()
                            });
                        } else {
                            resolve({
                                success: false,
                                error: result.message || `HTTP ${res.statusCode}`
                            });
                        }
                    } catch (err) {
                        resolve({
                            success: false,
                            error: `Parse error: ${err.message}`
                        });
                    }
                });
            });
            
            req.on('error', (err) => {
                resolve({
                    success: false,
                    error: err.message
                });
            });
            
            req.write(payload);
            req.end();
        } catch (err) {
            resolve({
                success: false,
                error: err.message
            });
        }
    });
}

/**
 * Publish ke Lisaboy Custom CMS
 * Endpoint: https://cms.lisaboygayacantika.com/api/wp-json/lisaboy/v1/
 * Auth: Basic Auth dengan username (email admin) + app_password
 */
function publishToLisaboyCMS(articleData, credentials) {
    return new Promise(async (resolve) => {
        try {
            const apiBase = String(credentials.api_url || '').replace(/\/+$/, '');
            const username = credentials.username;
            const appPassword = credentials.app_password;

            if (!apiBase || !username || !appPassword) {
                throw new Error('Missing Lisaboy CMS credentials (api_url, username, app_password)');
            }

            // 1. Verifikasi login dulu
            console.log('   🔐 Verifying Lisaboy CMS credentials...');
            const verifyResult = await lisaboyApiCall(
                `${apiBase}/posts?limit=1`,
                username,
                appPassword,
                null,
                'GET'
            );

            if (!verifyResult.success) {
                throw new Error(`Login verification failed: ${verifyResult.error}`);
            }
            console.log('   ✅ Login verified');

            // 2. Handle featured image
            let featuredImage = articleData.featuredImage?.url || null;
            let featuredImagePath = null;

            if (featuredImage && featuredImage.startsWith('http')) {
                console.log('   📷 Uploading featured image...');
                try {
                    const mediaResult = await lisaboyApiCall(
                        `${apiBase}/media`,
                        username,
                        appPassword,
                        { url: featuredImage },
                        'POST'
                    );

                    if (mediaResult.success && mediaResult.data?.path) {
                        featuredImagePath = mediaResult.data.path;
                        console.log(`   ✅ Featured image uploaded: ${featuredImagePath}`);
                    }
                } catch (mediaErr) {
                    console.warn(`   ⚠️ Featured image upload skipped: ${mediaErr.message}`);
                }
            }

            // 3. Build article payload - ALL fields supported by Lisaboy CMS
            const slug = generateSlug(articleData.title);
            
            // Determine featured image URL
            const featuredImageUrl = articleData.featuredImage?.url || featuredImage || '';
            
            const postPayload = {
                title: articleData.title,
                slug: slug,
                content: articleData.content || '',
                status: 'PUBLISHED',
                
                // Basic fields
                excerpt: articleData.metaDescription || '',
                
                // SEO fields
                meta_title: articleData.seoTitle || articleData.title,
                meta_description: articleData.metaDescription || '',
                focus_keyword: articleData.keyword || articleData.focusKeyword || '',
                robots: 'index,follow',
                
                // OG fields - use URL string directly
                og_title: articleData.title || '',
                og_description: articleData.metaDescription || '',
                og_image: featuredImageUrl
            };
            
            // Featured image - use URL directly
            if (featuredImageUrl) {
                postPayload.featured_image = featuredImageUrl;
            }
            
            // Schema JSON for Google AI Search
            if (articleData.schema) {
                postPayload.schema_json = typeof articleData.schema === 'string' 
                    ? articleData.schema 
                    : JSON.stringify(articleData.schema);
            }
            
            // SEO data object
            if (articleData.faqSchema) {
                postPayload.seo_data = {
                    faq_schema: articleData.faqSchema
                };
            }
            
            console.log('   📋 Post payload keys:', Object.keys(postPayload).join(', '));

            // 4. Publish post
            console.log('   📝 Publishing article...');
            const publishResult = await lisaboyApiCall(
                `${apiBase}/posts`,
                username,
                appPassword,
                postPayload,
                'POST'
            );

            console.log('   📋 Debug publishResult:', JSON.stringify(publishResult).substring(0, 300));

            if (!publishResult.success) {
                throw new Error(`Publishing failed: ${publishResult.error}`);
            }

            console.log('   ✅ Article published successfully!');

            // Handle nested response: { success, data: { success, data: {...} } }
            const actualData = publishResult.data?.data || publishResult.data;
            const articleSlug = actualData?.slug || slug;
            const domain = articleData.domain || 'lisaboygayacantika.com';
            
            resolve({
                success: true,
                publicationId: actualData?.id || null,
                url: actualData?.permalink || actualData?.link || `https://${domain}/${articleSlug}`,
                slug: articleSlug,
                timestamp: new Date().toISOString()
            });

        } catch (err) {
            resolve({
                success: false,
                error: err.message
            });
        }
    });
}

/**
 * Helper function untuk call Lisaboy CMS API
 */
function lisaboyApiCall(endpoint, username, appPassword, payload, method = 'POST') {
    return new Promise((resolve) => {
        try {
            const url = new URL(endpoint);
            const credentials = Buffer.from(`${username}:${appPassword}`).toString('base64');

            const bodyData = payload ? JSON.stringify(payload) : null;
            const options = {
                method: method,
                headers: {
                    'Authorization': `Basic ${credentials}`,
                    'Content-Type': 'application/json',
                    ...(bodyData ? { 'Content-Length': Buffer.byteLength(bodyData) } : {})
                }
            };

            const req = https.request(url, withDnsFallbackOptions(options), (res) => {
                let data = '';
                res.on('data', chunk => data += chunk);
                res.on('end', () => {
                    // Handle HTTP status codes
                    if (res.statusCode === 401) {
                        resolve({ success: false, error: 'Unauthorized - invalid credentials' });
                        return;
                    }

                    if (res.statusCode === 404) {
                        resolve({ success: false, error: 'Endpoint not found - check API URL' });
                        return;
                    }

                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        // Parse JSON response
                        try {
                            const parsed = data.trim() ? JSON.parse(data) : {};
                            resolve({ success: true, data: parsed });
                        } catch (parseErr) {
                            // For 204 No Content or empty response
                            resolve({ success: true, data: {} });
                        }
                    } else {
                        // Try to parse error message
                        let errorMsg = `HTTP ${res.statusCode}`;
                        try {
                            const errorData = JSON.parse(data);
                            errorMsg = errorData.message || errorData.error || errorMsg;
                        } catch (e) {}
                        resolve({ success: false, error: errorMsg });
                    }
                });
            });

            req.on('error', (err) => {
                resolve({ success: false, error: err.message });
            });

            if (bodyData) {
                req.write(bodyData);
            }
            req.end();

        } catch (err) {
            resolve({ success: false, error: err.message });
        }
    });
}

/**
 * Generate slug dari title
 */
function generateSlug(title) {
    return title
        .toLowerCase()
        .trim()
        .replace(/[^\w\s-]/g, '') // Remove special chars
        .replace(/[\s_]+/g, '-')   // Replace spaces & underscores with dash
        .replace(/-+/g, '-')        // Replace multiple dashes with single
        .substring(0, 60);          // Limit length
}

/**
 * Save publication record ke database
 */
async function savePublicationRecord(clientId, articleData, publishResult, platformType) {
    return new Promise((resolve, reject) => {
        db.run(
            `INSERT INTO article_publications (
                client_id, keyword_id, title, slug, article_url, 
                platform, published_at, status, rank_math_score
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                clientId,
                articleData.keywordId || null,
                articleData.title,
                publishResult.slug || generateSlug(articleData.title),
                publishResult.url,
                platformType,
                publishResult.timestamp,
                'published',
                articleData.rankMathScore || 0
            ],
            (err) => {
                if (err) {
                    console.warn(`Warning: Failed to save publication record: ${err.message}`);
                    // Don't reject - publication succeeded even if recording failed
                }
                resolve();
            }
        );
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

async function getPublicationSheetIds(clientId) {
    const rows = await dbAll(
        `SELECT DISTINCT sheet_id
         FROM service_sheets
         WHERE client_id = ?
           AND service IN ('seo')
           AND COALESCE(sheet_id, '') != ''`,
        [clientId]
    );

    if (rows.length > 0) {
        return rows.map((r) => r.sheet_id).filter(Boolean);
    }

    const fallback = await dbAll(
        `SELECT sheet_id FROM clients WHERE client_id = ? AND COALESCE(sheet_id, '') != '' LIMIT 1`,
        [clientId]
    );
    return fallback.map((r) => r.sheet_id).filter(Boolean);
}

async function ensurePublicationHeader(drive, sheetId) {
    const checkRanges = ['Publication_Log!A1:G1', 'Publication Log!A1:G1'];
    let hasHeader = false;

    for (const range of checkRanges) {
        try {
            const res = await drive.call('google-sheets', `v4/spreadsheets/${sheetId}/values/${range}`, 'GET');
            if (res?.values && res.values.length > 0) {
                hasHeader = true;
                break;
            }
        } catch (e) {
            // Try next range variant.
        }
    }

    if (hasHeader) return;

    try {
        await drive.addSheet(sheetId, 'Publication_Log');
    } catch (e) {
        // ignore if tab already exists
    }

    await drive.appendToSheet(sheetId, 'Publication_Log!A1', [
        'Tanggal & Jam',
        'Keyword',
        'Title',
        'URL',
        'Platform',
        'Rank Math Score',
        'Publication ID'
    ]);
}

async function appendPublicationLogToSheets(clientId, articleData, publishResult, platformType) {
    const sheetIds = await getPublicationSheetIds(clientId);
    if (sheetIds.length === 0) return;

    const drive = new GoogleDriveClient();
    const dateStr = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });
    const row = [
        dateStr,
        articleData.keyword || '-',
        articleData.title || '-',
        publishResult.url || '-',
        platformType || '-',
        Number(articleData.rankMathScore || 0),
        publishResult.publicationId || '-'
    ];

    for (const sheetId of sheetIds) {
        try {
            await ensurePublicationHeader(drive, sheetId);

            let wrote = false;
            for (const range of ['Publication_Log!A1', 'Publication Log!A1']) {
                try {
                    await drive.appendToSheet(sheetId, range, row);
                    wrote = true;
                    break;
                } catch (e) {
                    // try alternate range
                }
            }

            if (!wrote) {
                throw new Error('Unable to append publication row to sheet');
            }
            // Track sheet write in audit trail
            try {
                const { recordSheetWriteAudit } = require('./gsc-submission');
                await recordSheetWriteAudit(clientId, 'seo', sheetId, 'success', `Publication_Log append ok: ${articleData.keyword}`);
            } catch (auditErr) {
                console.warn(`[multi-platform-publisher] Sheet audit skipped: ${auditErr.message}`);
            }
        } catch (e) {
            console.warn(`[multi-platform-publisher] Publication log sheet failed (${sheetId}): ${e.message}`);
            // Record failure in audit
            try {
                const { recordSheetWriteAudit } = require('./gsc-submission');
                await recordSheetWriteAudit(clientId, 'seo', sheetId, 'failed', `Publication_Log: ${e.message}`);
            } catch (auditErr) { /* ignore */ }
        }
    }
}

/**
 * Update keyword status after successful publication
 */
async function updateKeywordStatus(keywordId, status = 'published', articleUrl = null, publishedAt = null) {
    return new Promise((resolve, reject) => {
        const now = publishedAt || new Date().toISOString();
        const url = articleUrl || '';

        db.run(
            'UPDATE keywords SET status = ?, url_publikasi = ?, published_at = ? WHERE id = ?',
            [status, url, now, keywordId],
            (err) => err ? reject(err) : resolve()
        );
    });
}

module.exports = {
    publishArticle,
    publishToWordPress,
    publishToHeadlessCMS,
    generateSlug,
    savePublicationRecord,
    updateKeywordStatus
};
