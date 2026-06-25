/* ═══════════════════════════════════════════════════════
   LLM Bridge — Multi-Provider with Task-Type Routing
   OpenRouter (tiered) → Groq (fast/fallback)
   ═══════════════════════════════════════════════════════ */

const https = require('https');
const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env'), quiet: true });
const { buildOpenClawSystemPrompt } = require('./openclaw-system-prompt');

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const GROQ_API_KEY = process.env.GROQ_API_KEY;
const ACTIVE_PROVIDER = process.env.LLM_PROVIDER || 'openrouter';

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── Task-Type Model Ladders ─────────────────────────────────────────────────
// STRATEGY tier: high reasoning, long context (strategy composition, competitive analysis)
// Priority MUST follow OpenClaw config first, then authoritative free-model fallbacks.
const STRATEGY_MODELS = [
    process.env.OPENROUTER_FREE_MODEL_PRIMARY,
    process.env.OPENROUTER_FREE_MODEL_SECONDARY,
    process.env.OPENROUTER_FREE_MODEL_TERTIARY,
    process.env.OPENROUTER_FREE_MODEL_QUATERNARY,
    process.env.OPENROUTER_FREE_MODEL_QUINARY,
    'openrouter/free',
    'nvidia/nemotron-3-super-120b-a12b:free',
    'qwen/qwen3-next-80b-a3b-instruct:free',
    'nousresearch/hermes-3-llama-3.1-405b:free',
    'meta-llama/llama-3.3-70b-instruct:free',
].filter(Boolean);

// CONTENT tier: creativity, good Indonesian (article writing, briefings, reports)
const CONTENT_MODELS = [
    process.env.OPENROUTER_FREE_MODEL_PRIMARY,         // gemini-2.0-flash-exp:free
    'mistralai/mistral-small-3.1-24b-instruct:free',
    'qwen/qwen3-coder:free',
    process.env.OPENROUTER_FREE_MODEL_SECONDARY,       // gemini-2.0-flash-lite:free
    'google/gemma-3-27b-it:free',
    process.env.OPENROUTER_FREE_MODEL_TERTIARY,        // qwen-2.5-72b:free
    'meta-llama/llama-3.3-70b-instruct:free',
].filter(Boolean);

// ANALYSIS tier: structured output, accuracy (scoring, anomaly detection, audits)
const ANALYSIS_MODELS = [
    process.env.OPENROUTER_FREE_MODEL_SECONDARY,       // gemini-2.0-flash-lite:free
    process.env.OPENROUTER_FREE_MODEL_PRIMARY,         // gemini-2.0-flash-exp:free
    'meta-llama/llama-3.3-70b-instruct:free',
    process.env.OPENROUTER_FREE_MODEL_TERTIARY,        // qwen-2.5-72b:free
    'google/gemma-3-12b-it:free',
].filter(Boolean);

// UTILITY tier: speed, low latency (classification, chat, simple parsing)
const UTILITY_MODELS = [
    'google/gemma-3-4b-it:free',
    'meta-llama/llama-3.2-3b-instruct:free',
    process.env.OPENROUTER_FREE_MODEL_SENARY,          // phi-3:free
    process.env.OPENROUTER_FREE_MODEL_SECONDARY,       // gemini-flash-lite:free
    'google/gemma-3n-e4b-it:free',
].filter(Boolean);

// DEFAULT: original general-purpose ladder
const DEFAULT_MODELS = [
    process.env.OPENROUTER_FREE_MODEL_PRIMARY,
    process.env.OPENROUTER_FREE_MODEL_SECONDARY,
    process.env.OPENROUTER_FREE_MODEL_TERTIARY,
    process.env.OPENROUTER_FREE_MODEL_QUATERNARY,
    process.env.OPENROUTER_FREE_MODEL_QUINARY,
    'meta-llama/llama-3.3-70b-instruct:free',
    'google/gemini-flash-1.5-8b-exp:free',
    'mistralai/mistral-7b-instruct:free',
    'qwen/qwen-2-72b-instruct:free',
].filter(Boolean);

// Worker → task type mapping
const WORKER_TASK_TYPE = {
    'Budget-Optimizer': 'strategy',
    'Conversion-Optimizer': 'strategy',
    'Ads-Optimizer': 'analysis',
    'Meta-Winning-Strategy': 'strategy',
    'SEO-Writer': 'content',
    'Performance-Reporter': 'content',
    'Daily-Accountability': 'content',
    'Ads-Patrol': 'analysis',
    'Meta-Patrol': 'analysis',
    'Keyword-Optimizer': 'analysis',
    'Landing-Page-Audit': 'analysis',
    'Analytics-Execute': 'analysis',
    'Google-Ads-Execute': 'utility',
    'Meta-Ads-Execute': 'utility',
    'GSC-Indexer': 'utility',
    'GSC-Execute': 'utility',
    'SEO-Execute': 'utility',
    'Sheets-Execute': 'utility',
    'Autopilot-Ads': 'analysis',
    'Creative-Tester': 'analysis',
};

function getModelLadder(taskType) {
    switch (String(taskType || '').toLowerCase()) {
        case 'strategy': return STRATEGY_MODELS;
        case 'content':  return CONTENT_MODELS;
        case 'analysis': return ANALYSIS_MODELS;
        case 'utility':  return UTILITY_MODELS;
        default:         return DEFAULT_MODELS;
    }
}

function getGroqModel(taskType) {
    const t = String(taskType || '').toLowerCase();
    if (t === 'strategy' || t === 'content') return 'llama-3.3-70b-versatile';
    return 'llama-3.1-8b-instant';
}

// ── OpenRouter Call ──────────────────────────────────────────────────────────

async function callOpenRouterChat(messages, maxTokens = 600, taskType = '') {
    const ladder = getModelLadder(taskType);
    let lastErr = null;
    for (const model of ladder) {
        try {
            const result = await new Promise((resolve, reject) => {
                const payload = JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.7 });
                const req = https.request({
                    hostname: 'openrouter.ai',
                    path: '/api/v1/chat/completions',
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                        'Content-Type': 'application/json',
                        ...require('../utils/runtime-targets').getOpenRouterHeaders('ClawBot Agency OS')
                    }
                }, (res) => {
                    let d = '';
                    res.on('data', c => d += c);
                    res.on('end', () => {
                        try {
                            const j = JSON.parse(d);
                            if (j.error) { const e = new Error(j.error.message || String(j.error)); e.statusCode = res.statusCode; reject(e); return; }
                            const text = j.choices?.[0]?.message?.content;
                            if (!text) { reject(new Error('empty response')); return; }
                            resolve({ success: true, result: text, model, provider: 'openrouter', taskType: taskType || 'default', inputTokens: j.usage?.prompt_tokens || 0, outputTokens: j.usage?.completion_tokens || 0 });
                        } catch (e) { reject(e); }
                    });
                });
                req.on('error', reject);
                req.setTimeout(30000, () => req.destroy(new Error('timeout')));
                req.write(payload);
                req.end();
            });
            return result;
        } catch (err) {
            lastErr = err;
            if (err.statusCode === 429 || err.statusCode >= 500) continue;
            if (err.statusCode >= 400) continue;
            await sleep(500);
        }
    }
    throw lastErr || new Error('all openrouter models failed');
}

// ── Groq Call ────────────────────────────────────────────────────────────────

async function callGroqChat(messages, maxTokens = 600, taskType = '') {
    const fetch = require('node-fetch');
    const model = getGroqModel(taskType);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages, max_tokens: maxTokens, temperature: 0.7 }),
        timeout: 25000
    });
    if (!res.ok) throw new Error(`Groq ${res.status}`);
    const j = await res.json();
    const text = j.choices?.[0]?.message?.content;
    if (!text) throw new Error('Groq empty response');
    return { success: true, result: text, model, provider: 'groq', taskType: taskType || 'default' };
}

// ── Main Entry Point ─────────────────────────────────────────────────────────

async function callLLM(prompt, options = {}) {
    const system = options.system || buildOpenClawSystemPrompt({ mode: 'chat', maxChars: 2400 });
    const messages = Array.isArray(options.messages) ? options.messages : [
        { role: 'system', content: system },
        { role: 'user', content: prompt }
    ];
    const maxTokens = options.maxTokens || 600;
    const taskType = options.taskType || WORKER_TASK_TYPE[options.worker] || '';

    // Try OpenRouter with task-type-aware model ladder
    if (OPENROUTER_API_KEY && ACTIVE_PROVIDER !== 'groq') {
        try {
            return await callOpenRouterChat(messages, maxTokens, taskType);
        } catch (err) {
            console.warn('[LLM] OpenRouter failed (task=' + (taskType || 'default') + '), falling back to Groq:', err.message);
        }
    }

    // Fallback: Groq with task-appropriate model
    if (GROQ_API_KEY) {
        try {
            return await callGroqChat(messages, maxTokens, taskType);
        } catch (err) {
            console.error('[LLM] Groq also failed:', err.message);
            return { error: err.message, provider: 'groq' };
        }
    }

    return { error: 'No LLM provider available', provider: 'none' };
}

module.exports = { callLLM, ACTIVE_PROVIDER, WORKER_TASK_TYPE, getModelLadder };
