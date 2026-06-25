// scripts/middleware/gemini-strategist.js
// Dedicated Gemini client untuk deep strategic analysis + learning engine
// ==========================================================================
// Model per tugas (token-efficient):
//   BRAIN (deep analysis, strategy)   → gemini-2.5-flash  (terbaik yang tersedia)
//   FAST  (classify, enrich, JSON)    → gemini-2.0-flash   (cepat, hemat token)
//   NANO  (single-field, label pick)  → gemini-2.0-flash-lite (paling hemat)
// Key priority: BRAIN key utama → BACKUP 1-4 → STRATEGY key (AQ — quota terbatas)
// ==========================================================================

'use strict';

const { callLLM } = require('./llm-bridge');
const https = require('https');
require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const OPENCLAW_BRAIN_FIRST = process.env.OPENCLAW_BRAIN_FIRST !== '0';
const ALLOW_LLM_BRIDGE_FALLBACK = process.env.ALLOW_LLM_BRIDGE_FALLBACK !== '0';
const ALLOW_DIRECT_GEMINI_FALLBACK =
    process.env.ALLOW_DIRECT_GEMINI_FALLBACK === '1' && !OPENCLAW_BRAIN_FIRST;

// ─── Key pool ─────────────────────────────────────────────────────────────────
// GEMINI_API_KEY_BRAIN = key khusus dari user untuk intelligent tasks (prioritas utama)
// Diikuti key backup, strategy key terakhir (AQ format, quota sering habis)
function buildKeyPool() {
    const keys = [
        process.env.GEMINI_API_KEY_BRAIN,
        process.env.GEMINI_API_KEY,
        process.env.GEMINI_API_KEY_BACKUP_1,
        process.env.GEMINI_API_KEY_BACKUP_2,
        process.env.GEMINI_API_KEY_BACKUP_3,
        process.env.GEMINI_API_KEY_BACKUP_4,
        process.env.GEMINI_API_KEY_STRATEGY,
    ].filter(k => k && k !== 'disabled' && !k.startsWith('AQ.')); // Skip paid AQ keys
    return keys;
}

// ─── Model ladders per task type ──────────────────────────────────────────────
// Strategy / deep learning: butuh reasoning panjang
const STRATEGY_MODEL_LADDER = ['gemini-2.5-flash'];
// Fast tasks: enrichment, JSON fix, short analysis
const FAST_MODEL_LADDER     = ['gemini-2.0-flash', 'gemini-2.5-flash'];
// Nano tasks: single field classification, label selection (paling hemat)
const NANO_MODEL_LADDER     = ['gemini-2.0-flash-lite', 'gemini-2.0-flash'];

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function isRetriable(code) { return code === 500 || code === 502 || code === 503 || code === 504; }
function isQuotaError(code) { return code === 429 || code === 403; }

function compactText(text, maxChars) {
    const normalized = String(text || '')
        .replace(/\r/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (!maxChars || normalized.length <= maxChars) return normalized;
    return normalized.slice(0, maxChars);
}

async function callOpenClawBrain(systemPrompt, userPrompt, opts = {}) {
    const { callBrainStrategy } = require('./brain-bridge');
    const result = await callBrainStrategy(
        compactText(systemPrompt, opts.maxSystemChars || 1200),
        compactText(userPrompt, opts.maxUserChars || 7000),
        {
            thinking: opts.thinking || 'low',
            timeout: opts.timeout || 90,
            groundingChars: opts.groundingChars || 1000,
            maxSystemChars: opts.maxSystemChars || 1200,
            maxUserChars: opts.maxUserChars || 7000,
            maxInputChars: opts.maxInputChars || 10000,
            includeGrounding: opts.includeGrounding !== false,
        }
    );
    return result;
}

/**
 * Build HTTP request options.
 * AIzaSy... keys → ?key= query param (v1beta REST)
 * AQ. / other    → x-goog-api-key header
 */
function buildRequestOptions(model, apiKey, payloadLength) {
    const isLegacyKey = String(apiKey || '').startsWith('AIza');
    const urlPath = isLegacyKey
        ? `/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `/v1beta/models/${model}:generateContent`;
    const headers = { 'Content-Type': 'application/json', 'Content-Length': payloadLength };
    if (!isLegacyKey) headers['x-goog-api-key'] = apiKey;
    return { hostname: 'generativelanguage.googleapis.com', path: urlPath, method: 'POST', headers };
}

function makePayload(systemPrompt, userPrompt, maxOutputTokens, temperature) {
    return Buffer.from(JSON.stringify({
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: { temperature, maxOutputTokens, topP: 0.92, topK: 40 },
        safetySettings: [
            { category: 'HARM_CATEGORY_HARASSMENT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_SEXUALLY_EXPLICIT', threshold: 'BLOCK_NONE' },
            { category: 'HARM_CATEGORY_DANGEROUS_CONTENT', threshold: 'BLOCK_NONE' },
        ],
    }));
}

async function trySingleRequest(model, apiKey, payload) {
    return new Promise((resolve, reject) => {
        const options = buildRequestOptions(model, apiKey, payload.length);
        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', (c) => { data += c; });
            res.on('end', () => {
                let json;
                try { json = JSON.parse(data); } catch (e) {
                    reject(new Error(`JSON parse: ${data.slice(0, 200)}`));
                    return;
                }
                if (res.statusCode >= 200 && res.statusCode < 300) {
                    const text = json.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('\n').trim();
                    if (text) { resolve({ success: true, content: text, model }); return; }
                    const reason = json.candidates?.[0]?.finishReason || 'EMPTY';
                    const err = new Error(`Empty response (${reason})`);
                    err.statusCode = 200;
                    reject(err);
                    return;
                }
                const msg = json.error?.message || `HTTP ${res.statusCode}`;
                const err = new Error(msg);
                err.statusCode = res.statusCode;
                reject(err);
            });
        });
        req.on('error', reject);
        req.setTimeout(45000, () => req.destroy(new Error(`Gemini timeout 45s on ${model}`)));
        req.write(payload);
        req.end();
    });
}

/**
 * Core call with model ladder + key rotation.
 * @param {string[]} modelLadder - ordered list of models to try
 */
async function callGeminiWithLadder(modelLadder, systemPrompt, userPrompt, maxOutputTokens, temperature) {
    const keys = buildKeyPool();
    if (!keys.length) {
        return { success: false, error: 'No Gemini API keys configured', content: null, model: null };
    }

    const payload = makePayload(systemPrompt, userPrompt, maxOutputTokens, temperature);
    let lastError = null;

    for (const model of modelLadder) {
        let allKeysQuota = true;
        for (const apiKey of keys) {
            for (let attempt = 1; attempt <= 2; attempt++) {
                try {
                    const result = await trySingleRequest(model, apiKey, payload);
                    console.log(`[gemini-strategist] ✅ ${model} OK (${result.content.length} chars)`);
                    return result;
                } catch (err) {
                    lastError = err;
                    if (isQuotaError(err.statusCode)) { break; } // next key
                    allKeysQuota = false;
                    if (attempt < 2 && isRetriable(err.statusCode)) { await sleep(1500); continue; }
                    if (err.statusCode === 404) { allKeysQuota = false; break; } // model not found → next model
                    break;
                }
            }
        }
        if (!allKeysQuota) {
            // Only log "exhausted" if quota was the reason, not model 404
        }
        console.warn(`[gemini-strategist] ⚠️ ${model}: moving to next model...`);
    }

    console.error(`[gemini-strategist] ❌ All models+keys failed. Last: ${lastError?.message}`);
    return { success: false, error: lastError?.message || 'All Gemini models failed', content: null, model: null };
}

// ─── Public API ────────────────────────────────────────────────────────────────

/**
 * callGeminiStrategy — Deep strategic analysis, learning engine, insights
 * Model: gemini-2.5-flash (best available, hemat vs 2.5-pro)
 * Default maxTokens 2000 (cukup untuk ringkasan strategis)
 */
async function callGeminiStrategy(systemPrompt, userPrompt, opts = {}) {
    const preferBrain = opts.preferBrain !== false && OPENCLAW_BRAIN_FIRST;

    if (preferBrain) {
        console.log('[gemini-strategist] 🧠 Strategy: OpenClaw Brain first (MiniMax config-aware)...');
        try {
            const brainResult = await callOpenClawBrain(systemPrompt, userPrompt, {
                thinking: opts.thinking || 'low',
                timeout: opts.timeout || 90,
                groundingChars: opts.groundingChars || 1000,
                maxInputChars: opts.maxInputChars || 10000,
                maxUserChars: opts.maxUserChars || 7000,
                maxSystemChars: opts.maxSystemChars || 1200,
            });
            if (brainResult.success && brainResult.content) {
                console.log(`[gemini-strategist] ✅ Strategy via OpenClaw Brain (${brainResult.content.length} chars)`);
                return { success: true, content: brainResult.content, model: brainResult.model || 'openclaw-brain' };
            }
            console.warn('[gemini-strategist] Brain returned empty/fail, trying brain-lite retry...');
        } catch (brainErr) {
            console.warn('[gemini-strategist] Brain failed:', brainErr.message, '— trying brain-lite retry...');
        }

        try {
            const brainLite = await callOpenClawBrain(systemPrompt, userPrompt, {
                thinking: 'low',
                timeout: Math.min(60, opts.timeout || 60),
                groundingChars: 650,
                maxInputChars: 6500,
                maxUserChars: 4500,
                maxSystemChars: 900,
            });
            if (brainLite.success && brainLite.content) {
                console.log(`[gemini-strategist] ✅ Strategy via OpenClaw Brain-lite (${brainLite.content.length} chars)`);
                return { success: true, content: brainLite.content, model: brainLite.model || 'openclaw-brain' };
            }
        } catch (brainRetryErr) {
            console.warn('[gemini-strategist] Brain-lite retry failed:', brainRetryErr.message);
        }
    }

    if (ALLOW_LLM_BRIDGE_FALLBACK && opts.allowWorkerFallback !== false) {
        console.log('[gemini-strategist] 🤖 Strategy fallback: LLM-Bridge (OpenRouter/Groq, task=strategy)...');
        try {
            const result = await callLLM(userPrompt, {
                system: systemPrompt,
                maxTokens: opts.maxOutputTokens || 1400,
                taskType: 'strategy'
            });
            if (result.success) {
                console.log('[gemini-strategist] ✅ Strategy success via LLM-Bridge');
                return { success: true, content: result.result, model: result.model || 'llm-bridge' };
            }
        } catch (err) {
            console.warn('[gemini-strategist] LLM-Bridge fallback failed:', err.message);
        }
    }

    if (preferBrain) {
        try {
            const finalBrain = await callOpenClawBrain(systemPrompt, userPrompt, {
                thinking: 'low',
                timeout: 45,
                includeGrounding: false,
                maxInputChars: 4200,
                maxUserChars: 3200,
                maxSystemChars: 800,
            });
            if (finalBrain.success && finalBrain.content) {
                console.log(`[gemini-strategist] ✅ Strategy via OpenClaw Brain final retry (${finalBrain.content.length} chars)`);
                return { success: true, content: finalBrain.content, model: finalBrain.model || 'openclaw-brain' };
            }
        } catch (_) {
            // ignore final retry failure
        }
    }

    if (!ALLOW_DIRECT_GEMINI_FALLBACK) {
        return {
            success: false,
            error: 'Strategy failed on OpenClaw brain and worker fallbacks; direct Gemini disabled (brain-first mode).',
            content: null,
            model: null,
        };
    }

    return callGeminiWithLadder(
        STRATEGY_MODEL_LADDER,
        systemPrompt,
        userPrompt,
        opts.maxOutputTokens || 1400,
        opts.temperature || 0.35
    );
}

/**
 * callGeminiFast — Enrichment, JSON rationale fix, short analysis
 */
async function callGeminiFast(systemPrompt, userPrompt, opts = {}) {
    const preferBrain = opts.preferBrain === true || (OPENCLAW_BRAIN_FIRST && opts.brainFirst !== false);

    if (preferBrain) {
        console.log('[gemini-strategist] ⚡ Fast path via OpenClaw Brain (token-lite profile)...');
        try {
            const brainResult = await callOpenClawBrain(systemPrompt, userPrompt, {
                thinking: opts.thinking || 'low',
                timeout: opts.timeout || 60,
                groundingChars: opts.groundingChars || 700,
                maxInputChars: opts.maxInputChars || 7000,
                maxUserChars: opts.maxUserChars || 4800,
                maxSystemChars: opts.maxSystemChars || 900,
            });
            if (brainResult.success && brainResult.content) {
                return { success: true, content: brainResult.content, model: brainResult.model || 'openclaw-brain' };
            }
        } catch (err) {
            console.warn('[gemini-strategist] Fast brain path failed:', err.message);
        }
    }

    if (ALLOW_LLM_BRIDGE_FALLBACK && opts.allowWorkerFallback !== false) {
        console.log('[gemini-strategist] ⚡ Fast fallback via LLM-Bridge (analysis)...');
        try {
            const result = await callLLM(userPrompt, {
                system: systemPrompt,
                maxTokens: opts.maxOutputTokens || 600,
                taskType: opts.taskType || 'analysis'
            });
            if (result.success) return { success: true, content: result.result, model: result.model || 'llm-bridge' };
        } catch (err) {
            console.warn('[gemini-strategist] LLM-Bridge (Fast) failed:', err.message);
        }
    }

    if (!ALLOW_DIRECT_GEMINI_FALLBACK) {
        return {
            success: false,
            error: 'Fast route failed on brain/worker fallback and direct Gemini disabled (brain-first mode).',
            content: null,
            model: null,
        };
    }

    return callGeminiWithLadder(
        opts.models || FAST_MODEL_LADDER,
        systemPrompt,
        userPrompt,
        opts.maxOutputTokens || 600,
        opts.temperature || 0.35
    );
}

/**
 * callGeminiNano — Single field picks, label selection, quick classification
 */
async function callGeminiNano(systemPrompt, userPrompt, opts = {}) {
    console.log('[gemini-strategist] 🤖 Strategizing (Nano) with LLM-Bridge (OpenRouter/Groq priority, task=utility)...');
    try {
        const result = await callLLM(userPrompt, {
            system: systemPrompt,
            maxTokens: opts.maxOutputTokens || 150,
            taskType: 'utility'
        });
        if (result.success) return { success: true, content: result.result, model: result.model || 'llm-bridge' };
    } catch (err) {
        console.warn('[gemini-strategist] LLM-Bridge (Nano) failed, falling back...');
    }
    if (!ALLOW_DIRECT_GEMINI_FALLBACK) {
        return { success: false, error: 'LLM-Bridge failed and direct Gemini fallback is disabled', content: null, model: null };
    }
    return callGeminiWithLadder(opts.models || NANO_MODEL_LADDER, systemPrompt, userPrompt, opts.maxOutputTokens || 150, opts.temperature || 0.2);
}

/**
 * callGeminiStrategyJSON — Strategy call + JSON parse result
 */
async function callGeminiStrategyJSON(systemPrompt, userPrompt, opts = {}) {
    const result = await callGeminiStrategy(systemPrompt, userPrompt, opts);
    return parseJsonResult(result);
}

/**
 * callGeminiFastJSON — Fast call + JSON parse result
 */
async function callGeminiFastJSON(systemPrompt, userPrompt, opts = {}) {
    const result = await callGeminiFast(systemPrompt, userPrompt, opts);
    return parseJsonResult(result);
}

function parseJsonResult(result) {
    if (!result.success || !result.content) return { ...result, data: null };
    let cleaned = result.content
        .replace(/^```json\s*/im, '').replace(/^```\s*/im, '').replace(/```\s*$/g, '').trim();
    const jsonMatch = cleaned.match(/(\[[\s\S]*?\]|\{[\s\S]*\})/s);
    if (jsonMatch) cleaned = jsonMatch[1];
    try {
        return { ...result, data: JSON.parse(cleaned) };
    } catch (e) {
        return { ...result, data: null, parseError: e.message };
    }
}

module.exports = {
    callGeminiStrategy,
    callGeminiStrategyJSON,
    callGeminiFast,
    callGeminiFastJSON,
    callGeminiNano,
    STRATEGY_MODEL_LADDER,
    FAST_MODEL_LADDER,
    NANO_MODEL_LADDER,
};
