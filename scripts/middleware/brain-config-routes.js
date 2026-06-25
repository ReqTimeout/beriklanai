/* ════════════════════════════════════════════════════════════════════════════════
   BRAIN CONFIG ROUTES — Admin endpoints to view/swap brain provider + test it

   GET  /api/admin/brain/config        → current provider, model, masked key, chain
   PUT  /api/admin/brain/config        → update provider + api_key (+ optional model)
   POST /api/admin/brain/test          → run a prompt through current config
   GET  /api/admin/brain/providers     → list of available providers + models

   Self-contained: opens its own sqlite3 connection so it can mount anywhere.
   ════════════════════════════════════════════════════════════════════════════════ */

'use strict';

const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const {
    BrainProvider,
    PROVIDERS,
    ensureBrainDefaults,
    setSetting,
    getSetting,
    getAllBrainSettings,
    listProvidersPublic,
    validateApiKeyFormat,
    getFallbackChain,
} = require('./brain-provider');

const WORKSPACE = process.env.WORKSPACE || '/root/.openclaw/workspace';
const DB_PATH = path.join(WORKSPACE, 'agency.db');

function _openDb() {
    return new sqlite3.Database(DB_PATH);
}
function _dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => db.all(sql, params, (e, r) => e ? reject(e) : resolve(r || [])));
}
function _dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => db.get(sql, params, (e, r) => e ? reject(e) : resolve(r || null)));
}
function _dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => db.run(sql, params, function onRun(err) { err ? reject(err) : resolve(this); }));
}

function mountBrainConfigRoutes(app, { requireAdminAuth } = {}) {
    const _bp = new BrainProvider();
    let _sharedDb = null;
    function sharedDb() {
        if (!_sharedDb) _sharedDb = _openDb();
        return _sharedDb;
    }

    // ─── GET /api/admin/brain/providers ────────────────────────────────────────
    app.get('/api/admin/brain/providers', requireAdminAuth, async (_req, res) => {
        try {
            const providers = await listProvidersPublic();
            res.json({ providers });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // ─── GET /api/admin/brain/config ───────────────────────────────────────────
    app.get('/api/admin/brain/config', requireAdminAuth, async (_req, res) => {
        try {
            await ensureBrainDefaults();
            const settings = await getAllBrainSettings();
            const provider = settings.brain_provider || 'openrouter';
            const api_key = settings.brain_api_key || '';
            const model = settings.brain_model || (PROVIDERS[provider] || PROVIDERS.openrouter).defaultModel;

            const chain = getFallbackChain(provider);
            const provMeta = PROVIDERS[provider] || PROVIDERS.openrouter;

            res.json({
                provider,
                provider_name: provMeta.name,
                model,
                available_models: provMeta.models,
                default_model: provMeta.defaultModel,
                api_key_set: !!api_key,
                api_key_suffix: api_key ? `...${api_key.slice(-4)}` : null,
                api_key_source: api_key ? 'app_settings' : (process.env[provMeta.envKey] ? 'env' : 'none'),
                fallback_chain: chain,
                fallback_chain_detail: chain.map((id) => ({
                    id,
                    name: (PROVIDERS[id] || {}).name || id,
                    env_key_set: !!process.env[(PROVIDERS[id] || {}).envKey || ''],
                })),
                updated_at: new Date().toISOString(),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // ─── PUT /api/admin/brain/config ───────────────────────────────────────────
    app.put('/api/admin/brain/config', requireAdminAuth, async (req, res) => {
        try {
            const body = req.body || {};
            const clearKey = body.clear_api_key === true;
            const apiKeyProvided = Object.prototype.hasOwnProperty.call(body, 'api_key');
            const apiKey = apiKeyProvided ? String(body.api_key || '').trim() : null;

            // Provider is required UNLESS the request is purely a key clear.
            let provider = null;
            if (body.provider) {
                provider = String(body.provider).trim().toLowerCase();
                if (!PROVIDERS[provider]) {
                    return res.status(400).json({
                        error: `Unknown provider "${provider}". Allowed: ${Object.keys(PROVIDERS).join(', ')}`,
                    });
                }
            } else if (!clearKey && !apiKeyProvided && !body.model) {
                return res.status(400).json({
                    error: `Missing required field "provider". Allowed: ${Object.keys(PROVIDERS).join(', ')}`,
                });
            } else {
                // Keep current provider when only clearing/updating key/model
                provider = (await getSetting('brain_provider')) || 'openrouter';
            }

            // Validate key format only when supplying a new key (allow empty to keep current)
            if (apiKeyProvided && apiKey && apiKey !== '') {
                const validationErr = validateApiKeyFormat(provider, apiKey);
                if (validationErr) {
                    return res.status(400).json({ error: validationErr });
                }
            }

            // Persist provider (only when explicitly provided)
            if (body.provider) {
                await setSetting('brain_provider', provider);
            }

            // Persist api_key if provided or explicitly cleared
            if (clearKey) {
                await setSetting('brain_api_key', '');
            } else if (apiKeyProvided && apiKey) {
                await setSetting('brain_api_key', apiKey);
            }

            // Optional model override
            let savedModel = null;
            if (body.model) {
                const model = String(body.model).trim();
                if (!PROVIDERS[provider].models.includes(model)) {
                    return res.status(400).json({
                        error: `Model "${model}" not available for provider "${provider}". Allowed: ${PROVIDERS[provider].models.join(', ')}`,
                    });
                }
                await setSetting('brain_model', model);
                savedModel = model;
            } else if (!await getSetting('brain_model')) {
                await setSetting('brain_model', PROVIDERS[provider].defaultModel);
            }

            _bp.invalidateCache();

            const settings = await getAllBrainSettings();
            res.json({
                success: true,
                provider: settings.brain_provider,
                model: settings.brain_model,
                api_key_set: !!settings.brain_api_key,
                api_key_suffix: settings.brain_api_key ? `...${settings.brain_api_key.slice(-4)}` : null,
                saved_model: savedModel,
                updated_at: new Date().toISOString(),
            });
        } catch (err) {
            res.status(500).json({ error: err.message });
        }
    });

    // ─── POST /api/admin/brain/test ────────────────────────────────────────────
    app.post('/api/admin/brain/test', requireAdminAuth, async (req, res) => {
        try {
            const body = req.body || {};
            const prompt = String(body.prompt || 'Reply with the single word: OK').slice(0, 4000);
            const systemPrompt = body.systemPrompt ? String(body.systemPrompt).slice(0, 4000) : null;
            const maxTokens = Math.min(Math.max(Number(body.maxTokens) || 200, 16), 4000);
            const temperature = Number.isFinite(Number(body.temperature)) ? Number(body.temperature) : 0.3;
            const provider = body.provider ? String(body.provider) : null;
            const model = body.model ? String(body.model) : null;
            const apiKey = body.apiKey ? String(body.apiKey) : null;

            const start = Date.now();
            const result = await _bp.call(prompt, {
                provider,
                model,
                apiKey,
                maxTokens,
                temperature,
                systemPrompt,
            });
            const totalMs = Date.now() - start;

            res.json({
                success: true,
                prompt,
                response: result.content,
                provider: result.provider,
                model: result.model,
                fallback_used: result.fallback_used,
                latency_ms: result.latency_ms,
                total_ms: totalMs,
                timestamp: new Date().toISOString(),
            });
        } catch (err) {
            res.status(500).json({
                success: false,
                error: err.message,
                errors: err.errors || null,
                timestamp: new Date().toISOString(),
            });
        }
    });
}

module.exports = { mountBrainConfigRoutes };