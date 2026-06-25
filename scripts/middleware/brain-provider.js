/* ════════════════════════════════════════════════════════════════════════════════
   BRAIN PROVIDER — Unified multi-provider LLM gateway for Agency OS

   Replaces the dead-code `gemini-brain.js` with a flexible provider abstraction.

   Behavior:
   - Reads active provider + API key from `app_settings` table (60s cache).
   - Tries the configured primary provider first, then falls back through chain:
       openrouter   → gemini → openclaw_brain
       gemini       → openrouter → openclaw_brain
       openclaw_brain → openrouter → gemini
   - Each provider call is wrapped in timeout + retry on transient 5xx/429.
   - Public API: `BrainProvider` class + `PROVIDERS` registry + `getFallbackChain()`.

   Self-contained: opens its own sqlite3 connection to `agency.db` so it can be
   required from workers, routes, or cron jobs without sharing globals.
   ════════════════════════════════════════════════════════════════════════════════ */

'use strict';

const path = require('path');
const https = require('https');
const sqlite3 = require('sqlite3').verbose();
const dotenv = require('dotenv');

const WORKSPACE = process.env.WORKSPACE || '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

dotenv.config({ path: path.join(WORKSPACE, '.env'), override: false, quiet: true });
dotenv.config({ path: '/root/.env', override: false, quiet: true });

// ─── Provider Registry ─────────────────────────────────────────────────────────
// Ordered by Boss preference: OpenRouter (free) primary, Gemini secondary,
// OpenClaw Brain (GPT-4.1) tertiary.
const PROVIDERS = {
    openrouter: {
        name: 'OpenRouter (Free)',
        id: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        chatPath: '/chat/completions',
        envKey: 'OPENROUTER_API_KEY',
        apiKeyPrefix: 'sk-or-',
        requiresAuth: true,
        protocol: 'openai',
        models: [
            'meta-llama/llama-3.3-70b-instruct:free',
            'google/gemini-2.0-flash-exp:free',
            'mistralai/mistral-small-3.1-24b-instruct:free',
            'openrouter/free',
        ],
        defaultModel: 'meta-llama/llama-3.3-70b-instruct:free',
    },
    gemini: {
        name: 'Google Gemini',
        id: 'gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        envKey: 'GEMINI_API_KEY',
        apiKeyPrefix: 'AIza',
        requiresAuth: true,
        protocol: 'gemini',
        models: [
            'gemini-2.0-flash',
            'gemini-1.5-flash',
            'gemini-1.5-flash-8b',
        ],
        defaultModel: 'gemini-2.0-flash',
    },
    openclaw_brain: {
        name: 'OpenClaw Brain (GPT-4.1)',
        id: 'openclaw_brain',
        baseUrl: process.env.OPENCLAW_BRAIN_URL || 'https://brain.openclaw.ai/v1',
        envKey: 'OPENCLAW_BRAIN_TOKEN',
        requiresAuth: true,
        protocol: 'openai',
        models: ['gpt-4.1', 'openclaw-brain'],
        defaultModel: 'gpt-4.1',
    },
};

// ─── Fallback chains per primary ───────────────────────────────────────────────
const FALLBACK_CHAINS = {
    openrouter: ['openrouter', 'gemini', 'openclaw_brain'],
    gemini: ['gemini', 'openrouter', 'openclaw_brain'],
    openclaw_brain: ['openclaw_brain', 'openrouter', 'gemini'],
};

function getFallbackChain(primaryId) {
    return FALLBACK_CHAINS[primaryId] || FALLBACK_CHAINS.openrouter;
}

// ─── Tiny sqlite3 helpers (own connection, no globals needed) ─────────────────
let _db = null;
function getDb() {
    if (_db) return _db;
    _db = new sqlite3.Database(DB_PATH);
    return _db;
}
function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().all(sql, params, (err, rows) => err ? reject(err) : resolve(rows || []));
    });
}
function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().get(sql, params, (err, row) => err ? reject(err) : resolve(row || null));
    });
}
function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        getDb().run(sql, params, function onRun(err) {
            err ? reject(err) : resolve(this);
        });
    });
}

// ─── Settings helpers ─────────────────────────────────────────────────────────
async function getSetting(key) {
    const row = await dbGet(`SELECT value FROM app_settings WHERE key = ?`, [key]);
    return row ? row.value : null;
}

async function setSetting(key, value) {
    await dbRun(
        `INSERT INTO app_settings (key, value, updated_at)
         VALUES (?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
        [key, String(value == null ? '' : value)]
    );
}

async function getAllBrainSettings() {
    const rows = await dbAll(`SELECT key, value FROM app_settings WHERE key LIKE 'brain_%'`);
    const map = {};
    for (const r of rows) map[r.key] = r.value;
    return map;
}

async function ensureBrainDefaults() {
    const existing = await getAllBrainSettings();
    if (!('brain_provider' in existing)) {
        await setSetting('brain_provider', 'openrouter');
    }
    if (!('brain_api_key' in existing)) {
        await setSetting('brain_api_key', '');
    }
    if (!('brain_model' in existing)) {
        await setSetting('brain_model', PROVIDERS.openrouter.defaultModel);
    }
}

// ─── BrainProvider class ──────────────────────────────────────────────────────
class BrainProvider {
    constructor(opts = {}) {
        this.cacheTtlMs = opts.cacheTtlMs || 60_000;
        this.requestTimeoutMs = opts.requestTimeoutMs || 45_000;
        this.maxRetries = opts.maxRetries || 1;
        this.cache = { provider: null, api_key: null, model: null, expires: 0 };
    }

    invalidateCache() {
        this.cache = { provider: null, api_key: null, model: null, expires: 0 };
    }

    async getConfig() {
        const now = Date.now();
        if (this.cache.expires > now && this.cache.provider) {
            return this.cache;
        }
        await ensureBrainDefaults();
        const provider = (await getSetting('brain_provider')) || 'openrouter';
        const api_key = (await getSetting('brain_api_key')) || '';
        const model = (await getSetting('brain_model')) || (PROVIDERS[provider] || PROVIDERS.openrouter).defaultModel;
        this.cache = { provider, api_key, model, expires: now + this.cacheTtlMs };
        return this.cache;
    }

    /**
     * Main entry: send prompt with optional systemPrompt.
     * @param {string} prompt
     * @param {object} options
     *   - provider?: 'openrouter' | 'gemini' | 'openclaw_brain' (override)
     *   - model?: string (override model id)
     *   - maxTokens?: number (default 2000)
     *   - temperature?: number (default 0.7)
     *   - systemPrompt?: string|null
     *   - skipFallback?: boolean (only try the override provider)
     * @returns {Promise<{content:string, provider:string, model:string, fallback_used:boolean, latency_ms:number}>}
     */
    async call(prompt, options = {}) {
        const { provider: overrideProvider = null, model: overrideModel = null, maxTokens = 2000, temperature = 0.7, systemPrompt = null, skipFallback = false } = options;

        if (!prompt || typeof prompt !== 'string') {
            throw new Error('BrainProvider.call: prompt must be a non-empty string');
        }

        const cfg = await this.getConfig();
        const primary = PROVIDERS[overrideProvider || cfg.provider] ? (overrideProvider || cfg.provider) : 'openrouter';
        const chain = skipFallback ? [primary] : getFallbackChain(primary);

        const errors = [];
        for (const provName of chain) {
            const prov = PROVIDERS[provName];
            if (!prov) continue;

            // Prefer override-key, then DB key for the configured primary, then env fallback.
            let apiKey = null;
            if (provName === primary && overrideProvider && options.apiKey) {
                apiKey = options.apiKey;
            } else if (provName === cfg.provider && cfg.api_key) {
                apiKey = cfg.api_key;
            } else {
                apiKey = process.env[prov.envKey] || null;
            }
            if (prov.requiresAuth && !apiKey) {
                errors.push({ provider: provName, error: `no API key (env ${prov.envKey} empty, app_settings empty)` });
                continue;
            }

            const model = (provName === primary && overrideModel) ? overrideModel
                : (provName === cfg.provider && cfg.model) ? cfg.model
                : prov.defaultModel;

            const start = Date.now();
            try {
                const content = await this._callProvider(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature);
                return {
                    content,
                    provider: provName,
                    model,
                    fallback_used: provName !== primary,
                    latency_ms: Date.now() - start,
                };
            } catch (err) {
                errors.push({ provider: provName, model, error: err.message || String(err), status: err.statusCode || null });
                // Non-retriable client error: skip remaining tries of this provider only
            }
        }

        const e = new Error(`All brain providers failed: ${JSON.stringify(errors)}`);
        e.errors = errors;
        throw e;
    }

    // ── Internal: per-protocol dispatch ────────────────────────────────────────
    async _callProvider(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature) {
        if (prov.protocol === 'openai') {
            return this._callOpenAICompat(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature);
        }
        if (prov.protocol === 'gemini') {
            return this._callGemini(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature);
        }
        throw new Error(`Unknown protocol: ${prov.protocol}`);
    }

    // ── OpenAI-compatible (OpenRouter, OpenClaw Brain) ────────────────────────
    async _callOpenAICompat(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature) {
        const url = new URL(prov.baseUrl + prov.chatPath);
        const messages = [];
        if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
        messages.push({ role: 'user', content: prompt });

        const body = JSON.stringify({
            model,
            messages,
            max_tokens: maxTokens,
            temperature,
        });

        const headers = {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
            'Authorization': `Bearer ${apiKey}`,
        };
        if (prov.id === 'openrouter') {
            headers['HTTP-Referer'] = 'https://agency.openclaw.local';
            headers['X-Title'] = 'Beriklan Agency OS';
        }

        const result = await this._httpsPost(url, headers, body);
        const text = result?.choices?.[0]?.message?.content;
        if (!text) {
            const e = new Error(`empty response from ${prov.id}: ${JSON.stringify(result).slice(0, 300)}`);
            e.statusCode = 200;
            throw e;
        }
        return String(text).trim();
    }

    // ── Gemini (REST v1beta generateContent) ──────────────────────────────────
    async _callGemini(prov, model, apiKey, prompt, systemPrompt, maxTokens, temperature) {
        const url = new URL(`${prov.baseUrl}/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`);
        const bodyObj = {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { temperature, maxOutputTokens: maxTokens, topP: 0.92, topK: 40 },
            safetySettings: [
                { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
                { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
            ],
        };
        if (systemPrompt) {
            bodyObj.system_instruction = { parts: [{ text: systemPrompt }] };
        }
        const body = JSON.stringify(bodyObj);
        const headers = {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(body),
        };

        const result = await this._httpsPost(url, headers, body);
        const candidate = result?.candidates?.[0];
        const text = candidate?.content?.parts?.map((p) => p.text || '').join('\n').trim();
        if (!text) {
            const reason = candidate?.finishReason || 'EMPTY';
            const e = new Error(`empty Gemini response (${reason})`);
            e.statusCode = 200;
            throw e;
        }
        return text;
    }

    // ── HTTPS POST with timeout + single retry on transient failure ────────────
    _httpsPost(url, headers, body) {
        const opts = {
            hostname: url.hostname,
            port: url.port || 443,
            path: url.pathname + url.search,
            method: 'POST',
            headers,
        };

        const attempt = () => new Promise((resolve, reject) => {
            const req = https.request(opts, (res) => {
                let data = '';
                res.on('data', (c) => { data += c; });
                res.on('end', () => {
                    let json = null;
                    try { json = JSON.parse(data); } catch (_) { /* non-json */ }
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve(json || data);
                        return;
                    }
                    const msg = (json && json.error && (json.error.message || json.error)) || data || `HTTP ${res.statusCode}`;
                    const err = new Error(`${opts.hostname} ${res.statusCode}: ${String(msg).slice(0, 400)}`);
                    err.statusCode = res.statusCode;
                    err.body = json || data;
                    reject(err);
                });
            });
            req.on('error', reject);
            req.setTimeout(this.requestTimeoutMs, () => req.destroy(new Error(`timeout after ${this.requestTimeoutMs}ms`)));
            req.write(body);
            req.end();
        });

        return (async () => {
            try {
                return await attempt();
            } catch (err) {
                if (err.statusCode === 429 || (err.statusCode >= 500 && err.statusCode < 600)) {
                    // single retry on transient
                    await new Promise((r) => setTimeout(r, 600));
                    return await attempt();
                }
                throw err;
            }
        })();
    }

    // ── Diagnostics: list providers + chain without calling ────────────────────
    async describe() {
        await ensureBrainDefaults();
        const cfg = await this.getConfig();
        const chain = getFallbackChain(cfg.provider);
        const envKeys = {};
        for (const id of Object.keys(PROVIDERS)) {
            envKeys[id] = !!process.env[PROVIDERS[id].envKey];
        }
        return {
            configured: {
                provider: cfg.provider,
                model: cfg.model,
                api_key_set: !!cfg.api_key,
                api_key_suffix: cfg.api_key ? `...${cfg.api_key.slice(-4)}` : null,
            },
            fallback_chain: chain,
            env_keys: envKeys,
            providers: Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [
                id,
                {
                    name: p.name,
                    protocol: p.protocol,
                    requiresAuth: p.requiresAuth,
                    models: p.models,
                    defaultModel: p.defaultModel,
                    envKey: p.envKey,
                    envKeySet: !!process.env[p.envKey],
                },
            ])),
        };
    }
}

// ─── Helpers for route layer ──────────────────────────────────────────────────
async function listProvidersPublic() {
    await ensureBrainDefaults();
    return Object.entries(PROVIDERS).map(([id, p]) => ({
        id,
        name: p.name,
        protocol: p.protocol,
        models: p.models,
        defaultModel: p.defaultModel,
        envKey: p.envKey,
    }));
}

function validateApiKeyFormat(provider, key) {
    if (!key) return 'API key is required';
    const prov = PROVIDERS[provider];
    if (!prov) return `Unknown provider: ${provider}`;
    if (provider === 'openrouter' && !key.startsWith('sk-or-')) {
        return 'OpenRouter keys must start with "sk-or-"';
    }
    if (provider === 'gemini' && !key.startsWith('AIza')) {
        return 'Gemini keys must start with "AIza"';
    }
    if (key.length < 12) return 'API key looks too short';
    return null;
}

module.exports = {
    BrainProvider,
    PROVIDERS,
    FALLBACK_CHAINS,
    getFallbackChain,
    getSetting,
    setSetting,
    getAllBrainSettings,
    ensureBrainDefaults,
    listProvidersPublic,
    validateApiKeyFormat,
};