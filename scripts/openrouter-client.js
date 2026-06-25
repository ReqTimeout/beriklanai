// scripts/openrouter-client.js
// OpenRouter LLM integration dengan failover untuk free models

const https = require('https');
const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
dotenv.config({ path: '/root/.env', quiet: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
const { getGroundingContext } = require('./middleware/grounding-context');
const { callBrainStrategy } = require('./middleware/brain-bridge');
const { mergeFallbackModels } = require('./middleware/openrouter-free-models');
const { getOpenRouterHeaders } = require('./utils/runtime-targets');
const NVAPI_KIMI_API_KEY = process.env.NVAPI_KIMI_API_KEY || process.env.NVIDIA_API_KEY || '';
const NVAPI_BASE_URL = process.env.NVAPI_BASE_URL || 'https://integrate.api.nvidia.com/v1';
const NVAPI_MODEL = process.env.NVAPI_MODEL || 'meta/llama-3.1-8b-instruct';

/**
 * Models dengan prioritas free/paid tier dari berbagai provider
 * NOTE: microsoft/phi-3-mini-128k-instruct:free was removed (no longer available)
 */
const FREE_MODEL_PRIMARY = process.env.OPENROUTER_FREE_MODEL_PRIMARY || 'google/gemini-2.0-flash-exp:free';
const FREE_MODEL_SECONDARY = process.env.OPENROUTER_FREE_MODEL_SECONDARY || 'meta-llama/llama-3.1-8b-instruct:free';
const FREE_MODEL_TERTIARY = process.env.OPENROUTER_FREE_MODEL_TERTIARY || 'openrouter/free';
const FREE_MODEL_QUATERNARY = process.env.OPENROUTER_FREE_MODEL_QUATERNARY || 'qwen/qwen-2.5-72b-instruct:free';
const FREE_MODEL_QUINARY = process.env.OPENROUTER_FREE_MODEL_QUINARY || 'mistralai/mistral-7b-instruct:free';
const FREE_MODEL_SENARY = process.env.OPENROUTER_FREE_MODEL_SENARY || 'google/gemini-flash-1.5-8b-exp:free';
const FREE_MODEL_SEPTENARY = process.env.OPENROUTER_FREE_MODEL_SEPTENARY || 'nvidia/llama-3.1-nemotron-70b-instruct:free';
const FREE_MODEL_OCTONARY = process.env.OPENROUTER_FREE_MODEL_OCTONARY || 'huggingfaceh4/zephyr-7b-beta:free';

const FREE_MODELS = [
    {
        id: FREE_MODEL_PRIMARY,
        name: FREE_MODEL_PRIMARY,
        costPer1kTokens: 0.25,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_SECONDARY,
        name: FREE_MODEL_SECONDARY,
        costPer1kTokens: 0.15,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_TERTIARY,
        name: FREE_MODEL_TERTIARY,
        costPer1kTokens: 0.1,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_QUATERNARY,
        name: FREE_MODEL_QUATERNARY,
        costPer1kTokens: 0.15,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_QUINARY,
        name: FREE_MODEL_QUINARY,
        costPer1kTokens: 0.1,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_SENARY,
        name: FREE_MODEL_SENARY,
        costPer1kTokens: 0.1,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_SEPTENARY,
        name: FREE_MODEL_SEPTENARY,
        costPer1kTokens: 0.2,
        maxTokens: 4096
    },
    {
        id: FREE_MODEL_OCTONARY,
        name: FREE_MODEL_OCTONARY,
        costPer1kTokens: 2.5,
        maxTokens: 4096
    }
];

let FALLBACK_MODELS = mergeFallbackModels([
    FREE_MODEL_PRIMARY,
    FREE_MODEL_SECONDARY,
    FREE_MODEL_TERTIARY,
    FREE_MODEL_QUATERNARY,
    FREE_MODEL_QUINARY,
    FREE_MODEL_SENARY,
    FREE_MODEL_SEPTENARY,
    FREE_MODEL_OCTONARY,
]);

function uniqueModelIds(items = []) {
    return [...new Set((items || []).map((item) => String(item || '').trim()).filter(Boolean))];
}

/**
 * Check API balance/quota
 */
async function checkQuota() {
    if (!OPENROUTER_API_KEY) {
        return {
            usage: null,
            balance: null,
            creditLimit: null,
            error: 'OPENROUTER_API_KEY missing'
        };
    }

    return new Promise((resolve, reject) => {
        const options = {
            hostname: 'openrouter.ai',
            path: '/api/v1/auth/key',
            method: 'GET',
            headers: {
                'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                'Content-Type': 'application/json'
            }
        };

        https.request(options, (res) => {
            let data = '';
            res.on('data', chunk => data += chunk);
            res.on('end', () => {
                try {
                    const result = JSON.parse(data);
                    resolve({
                        usage: result.data?.usage || null,
                        balance: result.data?.balance || null,
                        creditLimit: result.data?.credit_limit || null
                    });
                } catch (err) {
                    reject(err);
                }
            });
        }).on('error', reject).end();
    });
}

/**
 * Call Gemini API directly
 */
async function callGeminiDirect(prompt, maxTokens = 2500, temperature = 0.7) {
    const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    const GEMINI_KEYS = [
        GEMINI_API_KEY,
        process.env.GEMINI_API_KEY_BACKUP_1,
        process.env.GEMINI_API_KEY_BACKUP_2,
        process.env.GEMINI_API_KEY_BACKUP_3,
        process.env.GEMINI_API_KEY_BACKUP_4,
        process.env.GEMINI_API_KEY_BACKUP_5,
        process.env.GEMINI_API_KEY_BACKUP_6,
    ].filter(Boolean);

    const models = ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-flash-latest'];

    for (const apiKey of GEMINI_KEYS) {
        for (const model of models) {
            try {
                const payload = {
                    contents: [{ parts: [{ text: prompt }] }],
                    generationConfig: {
                        temperature,
                        maxOutputTokens: maxTokens,
                    }
                };

                const result = await new Promise((resolve, reject) => {
                    const data = JSON.stringify(payload);
                    const options = {
                        hostname: 'generativelanguage.googleapis.com',
                        path: `/v1beta/models/${model}:generateContent?key=${apiKey}`,
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' }
                    };

                    const req = https.request(options, (res) => {
                        let response = '';
                        res.on('data', (d) => response += d);
                        res.on('end', () => {
                            try {
                                const json = JSON.parse(response);
                                if (res.statusCode >= 200 && res.statusCode < 300 && json.candidates && json.candidates[0]?.content) {
                                    const text = json.candidates[0].content.parts.map(p => p.text).join('');
                                    resolve({ success: true, content: text, model });
                                } else {
                                    reject(new Error(json.error?.message || `Gemini Error ${res.statusCode}`));
                                }
                            } catch {
                                reject(new Error(`Parse Error: ${response.substring(0, 100)}`));
                            }
                        });
                    });
                    req.on('error', reject);
                    req.setTimeout(30000, () => req.destroy());
                    req.write(data);
                    req.end();
                });

                return result;
            } catch (err) {
                if (err.statusCode === 429 || err.statusCode === 503) {
                    continue;
                }
            }
        }
    }
    return { success: false, error: 'All Gemini keys/models failed' };
}

/**
 * Call Groq API directly for SEO article generation
 */
async function callGroqSeo(prompt, maxTokens = 1200, temperature = 0.3) {
    const GROQ_API_KEY = process.env.GROQ_API_KEY;
    if (!GROQ_API_KEY) {
        return { success: false, error: 'GROQ_API_KEY not set' };
    }

    const payload = JSON.stringify({
        model: 'llama-3.1-8b-instant',
        messages: [
            { role: 'system', content: 'You are an SEO article writer. Output ONLY JSON with structure: {title, metaDescription, content}. Content must be HTML with H2 headings. No markdown code blocks.' },
            { role: 'user', content: prompt }
        ],
        max_tokens: maxTokens,
        temperature: temperature,
    });

    return new Promise((resolve) => {
        const req = https.request({
            hostname: 'api.groq.com',
            path: '/openai/v1/chat/completions',
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${GROQ_API_KEY}`,
                'Content-Type': 'application/json'
            }
        }, (res) => {
            let data = '';
            res.on('data', (d) => data += d);
            res.on('end', () => {
                try {
                    const json = JSON.parse(data);
                    if (json.error) {
                        resolve({ success: false, error: json.error.message });
                        return;
                    }
                    const text = json.choices?.[0]?.message?.content || '';
                    // Clean the text - remove markdown code blocks if present
                    let cleanText = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
                    // Extract JSON from response
                    const jsonMatch = cleanText.match(/\{[\s\S]*\}/);
                    if (jsonMatch) {
                        try {
                            // Replace control characters
                            const cleanedJson = jsonMatch[0].replace(/[\x00-\x1F\x7F]/g, ' ');
                            const parsed = JSON.parse(cleanedJson);
                            resolve({ success: true, content: parsed, model: 'groq/llama-3.1-8b-instant' });
                        } catch (parseErr) {
                            resolve({ success: true, content: cleanText, model: 'groq/llama-3.1-8b-instant' });
                        }
                    } else {
                        resolve({ success: true, content: cleanText, model: 'groq/llama-3.1-8b-instant' });
                    }
                } catch (err) {
                    resolve({ success: false, error: err.message });
                }
            });
        });
        req.on('error', (err) => resolve({ success: false, error: err.message }));
        req.setTimeout(30000, () => resolve({ success: false, error: 'timeout' }));
        req.write(payload);
        req.end();
    });
}

/**
 * Generate artikel dengan OpenRouter
 * - Auto-retry dengan failover models
 * - Returns artikel dalam format Rank Math compliant
 */
async function generateArticle(keyword, outline, options = {}) {
    const {
        maxTokens = 2500,
        temperature = 0.7,
        language = 'Indonesian',
        clientContext = '',
        preferredModels = null,
        disableExternalFallback = false,
        allowBrainFallback = false,
    } = options;

    let lastError = null;
    const prompt = buildArticlePrompt(keyword, outline, language, clientContext);
    const modelSequence = uniqueModelIds(Array.isArray(preferredModels) ? preferredModels : FALLBACK_MODELS);

    // Try Groq API first (fastest, most reliable free tier)
    if (!disableExternalFallback) {
        try {
            console.log('\n🚀 Attempting Groq API (llama-3.1-8b-instant)...');
            const groqResponse = await callGroqSeo(prompt, maxTokens, temperature);
            if (groqResponse.success && groqResponse.content) {
                console.log(`✅ Article generated successfully with Groq (${groqResponse.model})`);
                return {
                    success: true,
                    model: groqResponse.model,
                    provider: 'groq',
                    content: groqResponse.content,
                    tokensUsed: { total: maxTokens },
                    costEstimate: { usd: 0, status: 'FREE' }
                };
            }
            if (groqResponse.error) {
                console.warn(`  ⚠️ Groq failed: ${groqResponse.error}`);
                lastError = new Error(groqResponse.error);
            }
        } catch (groqErr) {
            console.warn(`  ⚠️ Groq exception: ${groqErr.message}`);
            lastError = groqErr;
        }
    }

    // Try Gemini API directly second
    if (!disableExternalFallback) {
        try {
            console.log('\n🚀 Attempting Gemini API directly...');
            const geminiResponse = await callGeminiDirect(prompt, maxTokens, temperature);
            if (geminiResponse.success && geminiResponse.content) {
                console.log(`✅ Article generated successfully with Gemini (${geminiResponse.model})`);
                return {
                    success: true,
                    model: geminiResponse.model,
                    provider: 'gemini',
                    content: geminiResponse.content,
                    tokensUsed: { total: 0 },
                    costEstimate: { usd: 0, status: 'FREE' }
                };
            }
            if (geminiResponse.error) {
                console.warn(`  ⚠️ Gemini failed: ${geminiResponse.error}`);
                lastError = new Error(geminiResponse.error);
            }
        } catch (geminiErr) {
            console.warn(`  ⚠️ Gemini exception: ${geminiErr.message}`);
            lastError = geminiErr;
        }
    }

    // OpenRouter as LAST RESORT (only if no credits issue in recent attempts)
    // Prioritize free external APIs: Groq → Gemini → Brain → OpenRouter
    const recentOpenRouterFailures = global._openrouterConsecutiveFailures || 0;

    // If OpenRouter failed recently, skip it and go straight to brain fallback
    const shouldSkipOpenRouter = recentOpenRouterFailures >= 2;

    if (OPENROUTER_API_KEY && !shouldSkipOpenRouter) {
        for (let i = 0; i < modelSequence.length; i++) {
            const modelId = modelSequence[i];
            const modelMeta = FREE_MODELS.find((item) => item.id === modelId);

            try {
                console.log(`\n🤖 Attempting ${modelMeta?.name || modelId}...`);
                const response = await callOpenRouterApi(modelId, prompt, maxTokens, temperature);

                if (response.success) {
                    console.log(`✅ Article generated successfully with ${modelId}`);
                    // Reset failure counter on success
                    global._openrouterConsecutiveFailures = 0;
                    return {
                        success: true,
                        model: modelId,
                        content: response.content,
                        tokensUsed: response.tokensUsed,
                        costEstimate: response.costEstimate
                    };
                }

                throw new Error(response.error || 'Unknown OpenRouter error');
            } catch (err) {
                lastError = err;
                console.warn(`  ⚠️ OpenRouter model failed: ${err.message}`);

                // Track consecutive failures for backoff
                if (err.message.includes('402') || err.message.includes('no credits') || err.message.includes('requires more credits')) {
                    global._openrouterConsecutiveFailures = (global._openrouterConsecutiveFailures || 0) + 1;
                    console.warn(`  ⚠️ OpenRouter credits issue detected - will skip OpenRouter temporarily`);
                    break; // Skip remaining OpenRouter models
                }

                if (i < modelSequence.length - 1) {
                    console.log('  ↪️ Trying next OpenRouter fallback model...');
                    await sleep(1500); // Slightly longer backoff
                }
            }
        }
    } else if (shouldSkipOpenRouter) {
        console.log('\n⏭️  Skipping OpenRouter (recent failures detected)');
    }

    // Brain fallback - True last resort after all external APIs fail
    if (allowBrainFallback) {
        try {
            console.log(`\n🧠 Attempting OpenClaw Brain fallback...`);
            const brain = await callBrainStrategy(
                'You are an expert SEO content writer. Generate professional, optimized articles following Rank Math guidelines. If a requirement cannot be satisfied, return valid JSON and note the gap instead of hallucinating. Output only JSON.',
                prompt,
                {
                    thinking: 'low',
                    timeout: 120,
                    groundingChars: 1200,
                    maxSystemChars: 600,
                    maxUserChars: 10000,
                    maxInputChars: 13000,
                }
            );

            if (brain.success && brain.content) {
                let article;
                try {
                    const jsonMatch = String(brain.content).match(/\{[\s\S]*\}/);
                    article = JSON.parse(jsonMatch?.[0] || brain.content);
                } catch {
                    article = { rawContent: brain.content };
                }

                console.log(`✅ Article generated successfully with OpenClaw Brain (${brain.model || 'openclaw-brain'})`);
                return {
                    success: true,
                    model: brain.model || 'openclaw-brain',
                    provider: 'openclaw',
                    content: article,
                    tokensUsed: null,
                    costEstimate: { usd: 0, status: 'OPENCLAW_BRAIN_FALLBACK' }
                };
            }

            lastError = new Error(brain.error || 'OpenClaw Brain returned no content');
            console.warn(`  ⚠️ OpenClaw Brain failed: ${lastError.message}`);
        } catch (brainErr) {
            lastError = brainErr;
            console.warn(`  ⚠️ OpenClaw Brain failed: ${brainErr.message}`);
        }
    }

    if (!disableExternalFallback && NVAPI_KIMI_API_KEY) {
        try {
            console.log(`\n🤖 Attempting NVAPI/Kimi fallback...`);
            const nv = await callNvApi(NVAPI_MODEL, prompt, maxTokens, temperature);
            if (nv.success) {
                console.log('✅ Article generated successfully with NVAPI/Kimi');
                return {
                    success: true,
                    model: NVAPI_MODEL,
                    content: nv.content,
                    tokensUsed: nv.tokensUsed,
                    costEstimate: { usd: 0, status: 'FALLBACK' },
                };
            }
            lastError = new Error(nv.error || 'NVAPI returned no content');
            console.warn(`  ⚠️ NVAPI/Kimi failed: ${lastError.message}`);
        } catch (nvErr) {
            lastError = nvErr;
            console.warn(`  ⚠️ NVAPI/Kimi failed: ${nvErr.message}`);
        }
    }

    const GROQ_API_KEY = process.env.GROQ_API_KEY;
    if (!disableExternalFallback && GROQ_API_KEY) {
        try {
            console.log(`\n🤖 Attempting Groq API...`);
            const groq = await callGroqApi(prompt, maxTokens, temperature);
            if (groq.success) {
                console.log(`✅ Article generated successfully with Groq API`);
                return {
                    success: true,
                    model: 'llama-3.1-8b-instant',
                    content: groq.content,
                    tokensUsed: groq.tokensUsed,
                    costEstimate: 0,
                };
            }
            lastError = new Error(groq.error || 'Groq API returned no content');
            console.warn(`  ⚠️ Groq API failed: ${lastError.message}`);
        } catch (groqErr) {
            lastError = groqErr;
            console.warn(`  ⚠️ Groq API failed: ${groqErr.message}`);
        }
    }

    console.error(`\n❌ All models exhausted. Last error: ${lastError?.message}`);
    return {
        success: false,
        error: lastError?.message || 'All models failed'
    };
}

/**
 * Call MiniMax-M3 via NVIDIA API
 * Multimodal model - supports text, images, video
 * @param {string} prompt - User prompt
 * @param {Object} options - { systemPrompt, maxTokens, temperature, images, videos }
 */
function callMiniMaxM3(prompt, options = {}) {
    const {
        systemPrompt = 'You are a helpful AI assistant.',
        maxTokens = 8192,
        temperature = 1.0,
        images = null,
        videos = null,
    } = options;

    return new Promise((resolve) => {
        const MINIMAX_API_KEY = process.env.NVAPI_MINIMAX_API_KEY || process.env.NVIDIA_API_KEY;
        if (!MINIMAX_API_KEY) {
            resolve({ success: false, error: 'NVAPI_MINIMAX_API_KEY or NVIDIA_API_KEY not set' });
            return;
        }

        let content;
        if (images || videos) {
            const parts = [{ type: 'text', text: prompt }];
            if (images) {
                (Array.isArray(images) ? images : [images]).forEach(img => {
                    parts.push({ type: 'image_url', image_url: { url: img } });
                });
            }
            if (videos) {
                (Array.isArray(videos) ? videos : [videos]).forEach(vid => {
                    parts.push({ type: 'video_url', video_url: { url: vid } });
                });
            }
            content = parts;
        } else {
            content = prompt;
        }

        const payload = JSON.stringify({
            model: 'minimaxai/minimax-m3',
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content }
            ],
            max_tokens: maxTokens,
            temperature,
            top_p: 0.95,
            stream: false,
        });

        const endpoint = `${NVAPI_BASE_URL.replace(/\/$/, '')}/chat/completions`;
        const req = https.request(endpoint, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${MINIMAX_API_KEY}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
            },
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                if (!data || !String(data).trim()) {
                    resolve({ success: false, error: `Empty response (HTTP ${res.statusCode})`, statusCode: res.statusCode });
                    return;
                }
                try {
                    const result = JSON.parse(data);
                    if (res.statusCode >= 400 || result.error) {
                        resolve({
                            success: false,
                            error: result.error?.message || `HTTP ${res.statusCode}`,
                            statusCode: res.statusCode,
                        });
                        return;
                    }
                    const content = result.choices?.[0]?.message?.content;
                    if (!content) {
                        resolve({ success: false, error: 'No content in response', statusCode: res.statusCode });
                        return;
                    }
                    resolve({
                        success: true,
                        content,
                        model: 'minimaxai/minimax-m3',
                        tokensUsed: {
                            prompt: result.usage?.prompt_tokens || 0,
                            completion: result.usage?.completion_tokens || 0,
                            total: result.usage?.total_tokens || 0,
                        },
                    });
                } catch (err) {
                    const snippet = String(data).slice(0, 220).replace(/\s+/g, ' ').trim();
                    resolve({ success: false, error: `Parse error: ${err.message}; body=${snippet}`, statusCode: res.statusCode });
                }
            });
        });

        req.on('error', (err) => resolve({ success: false, error: err.message, statusCode: 0 }));
        req.setTimeout(60000, () => req.destroy(new Error('MiniMax-M3 timeout after 60s')));
        req.write(payload);
        req.end();
    });
}

function callNvApi(modelId, prompt, maxTokens = 2500, temperature = 0.7) {
    const grounding = getGroundingContext();

    return new Promise((resolve) => {
        const payload = JSON.stringify({
            model: modelId,
            messages: [
                {
                    role: 'system',
                    content: `You are an expert SEO content writer. Generate professional, optimized articles following Rank Math guidelines. If a requirement cannot be satisfied, return valid JSON and note the gap instead of hallucinating.\n\nGrounding:\n${grounding}`,
                },
                {
                    role: 'user',
                    content: prompt,
                },
            ],
            max_tokens: maxTokens,
            temperature,
        });

        const endpoint = `${String(NVAPI_BASE_URL).replace(/\/$/, '')}/chat/completions`;
        const req = https.request(endpoint, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${NVAPI_KIMI_API_KEY}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
            },
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                if (!data || !String(data).trim()) {
                    resolve({ success: false, error: `Empty NVAPI response (HTTP ${res.statusCode})`, statusCode: res.statusCode });
                    return;
                }

                try {
                    const result = JSON.parse(data);

                    if (res.statusCode >= 400 || result.error) {
                        resolve({
                            success: false,
                            error: result.error?.message || `HTTP ${res.statusCode}`,
                            statusCode: res.statusCode,
                        });
                        return;
                    }

                    const content = result.choices?.[0]?.message?.content;
                    if (!content) {
                        resolve({ success: false, error: 'No content in response', statusCode: res.statusCode });
                        return;
                    }

                    let article;
                    try {
                        const jsonMatch = content.match(/\{[\s\S]*\}/);
                        article = JSON.parse(jsonMatch?.[0] || content);
                    } catch {
                        article = { rawContent: content };
                    }

                    resolve({
                        success: true,
                        content: article,
                        tokensUsed: {
                            prompt: result.usage?.prompt_tokens || 0,
                            completion: result.usage?.completion_tokens || 0,
                            total: result.usage?.total_tokens || 0,
                        },
                    });
                } catch (err) {
                    const snippet = String(data).slice(0, 220).replace(/\s+/g, ' ').trim();
                    resolve({ success: false, error: `NVAPI parse error: ${err.message}; body=${snippet}`, statusCode: res.statusCode });
                }
            });
        });

        req.on('error', (err) => resolve({ success: false, error: err.message, statusCode: 0 }));
        req.write(payload);
        req.end();
    });
}

function callGroqApi(prompt, maxTokens = 2500, temperature = 0.7) {
    const GROQ_API_KEY = process.env.GROQ_API_KEY;
    const grounding = getGroundingContext();

    return new Promise((resolve) => {
        const payload = JSON.stringify({
            messages: [
                {
                    role: 'system',
                    content: `You are an expert SEO content writer. Generate professional, optimized articles following Rank Math guidelines. If a requirement cannot be satisfied, return valid JSON and note the gap instead of hallucinating.\n\nGrounding:\n${grounding}`,
                },
                {
                    role: 'user',
                    content: prompt,
                },
            ],
            model: 'llama-3.1-8b-instant',
            max_tokens: maxTokens,
            temperature,
        });

        const req = https.request('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${GROQ_API_KEY}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
            },
        }, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                if (!data || !String(data).trim()) {
                    resolve({ success: false, error: `Empty Groq response (HTTP ${res.statusCode})`, statusCode: res.statusCode });
                    return;
                }

                try {
                    const result = JSON.parse(data);

                    if (res.statusCode >= 400 || result.error) {
                        resolve({
                            success: false,
                            error: result.error?.message || `HTTP ${res.statusCode}`,
                            statusCode: res.statusCode,
                        });
                        return;
                    }

                    const content = result.choices?.[0]?.message?.content;
                    if (!content) {
                        resolve({ success: false, error: 'No content in response', statusCode: res.statusCode });
                        return;
                    }

                    let article;
                    try {
                        const jsonMatch = content.match(/\{[\s\S]*\}/);
                        article = JSON.parse(jsonMatch?.[0] || content);
                    } catch {
                        article = { rawContent: content };
                    }

                    resolve({
                        success: true,
                        content: article,
                        tokensUsed: {
                            prompt: result.usage?.prompt_tokens || 0,
                            completion: result.usage?.completion_tokens || 0,
                            total: result.usage?.total_tokens || 0,
                        },
                    });
                } catch (err) {
                    const snippet = String(data).slice(0, 220).replace(/\s+/g, ' ').trim();
                    resolve({ success: false, error: `Groq parse error: ${err.message}; body=${snippet}`, statusCode: res.statusCode });
                }
            });
        });

        req.on('error', (err) => resolve({ success: false, error: err.message, statusCode: 0 }));
        req.setTimeout(20000, () => req.destroy(new Error('Groq API timeout after 20s')));
        req.write(payload);
        req.end();
    });
}

function isRetriableStatus(code) {
    return code === 429 || code === 500 || code === 502 || code === 503 || code === 504;
}

/**
 * Build article generation prompt dengan Comprehensive SEO Guidelines (Rank Math compliant)
 */
function buildArticlePrompt(keyword, outline, language = 'Indonesian', clientContext = '') {
    const contextSection = clientContext
        ? `\nBUSINESS CONTEXT (gunakan untuk menyesuaikan tone dan konten):\n${clientContext}\n`
        : '';

    const outlineStr = Array.isArray(outline) 
        ? outline.join('\n- ') 
        : (typeof outline === 'string' ? outline : 'Main content sections');

    return `You are an expert SEO content writer specializing in Indonesian market. Generate a comprehensive SEO article following EXACTLY these guidelines:

## FOCUS KEYWORD
"${keyword}"

## SEO GUIDELINES (MUST FOLLOW EXACTLY)

### 1. TITLE OPTIMIZATION
- Title must START with focus keyword
- Max 60 characters
- Format: "[Focus Keyword] - [Benefit/Description]"
- Example: "Supplier Kemasan Kosmetik Jakarta - Panduan Lengkap"

### 2. META DESCRIPTION (150-160 characters)
- Must include focus keyword at the beginning
- Include a call-to-action
- Format: "[What it is] - [Why important] - [CTA]"

### 3. URL/SLUG OPTIMIZATION
- Use focus keyword in URL, lowercase, hyphenated
- Example: "supplier-kemasan-kosmetik-jakarta"

### 4. CONTENT REQUIREMENTS
- Word count: 600-2500 words (aim for 1200+)
- Keyword density: ~1% (use keyword naturally, not forced)
- Place focus keyword in:
  * First paragraph (first 100 words)
  * At least 2-3 H2 subheadings
  * Throughout body content
  * Last paragraph

### 5. HEADING STRUCTURE (MUST FOLLOW)
Write the article with these exact H tags:

<h1>[Title with keyword]</h1>
<p>[Introduction paragraph with keyword in first sentence - 100-150 words]</p>
<h2>[Section heading with keyword]</h2>
<p>[Paragraph content]</p>
<h3>[Sub heading with keyword]</h3>
<p>[Paragraph content]</p>
<h2>[Another section with keyword]</h2>
<p>[Paragraph]</p>

### 6. FAQ SECTION (REQUIRED - Do NOT skip!)
You MUST include this FAQ section at the end of the content:
<h2>FAQ Seputar [keyword]</h2>
<h3>Apa itu [keyword]?</h3>
<p>[Answer with keyword - 50-100 words]</p>
<h3>Bagaimana cara [keyword]?</h3>
<p>[Answer with keyword - 50-100 words]</p>
<h3>Di mana bisa [keyword]?</h3>
<p>[Answer with keyword - 50-100 words]</p>
<h3>Berapa harga [keyword]?</h3>
<p>[Answer with keyword - 50-100 words]</p>
<h3>Apa tips [keyword]?</h3>
<p>[Answer with keyword - 50-100 words]</p>

<h2>Kesimpulan</h2>
<p>[Conclusion with keyword and call-to-action]</p>

### 7. EXTERNAL LINKS
- Add 2-3 external links to authoritative sources
- Use doFollow:false for general references
- Use doFollow:true for highly relevant sources

### 8. KEYWORD PLACEMENT CHECKLIST
✓ Title: Focus keyword at START
✓ Meta description: Focus keyword at START
✓ URL: Focus keyword included
✓ First paragraph: Keyword in first sentence
✓ Content: Keyword used naturally 3-5 times
✓ H2 headings: Keyword in 2-3 subheadings
✓ FAQ: Keyword in Q&A

## OUTPUT FORMAT - Return ONLY this exact JSON with HTML content:
{
  "title": "Exact title starting with keyword",
  "metaDescription": "Exact meta description 150-160 chars",
  "slug": "url-friendly-slug",
  "content": "HTML article with proper tags - MUST use <h1>, <h2>, <h3>, <p>, <ul>, <ol> tags. NO raw JSON inside!",
  "focusKeyword": "${keyword}",
  "wordCount": number,
  "keywordDensity": "1%",
  "faqs": [...],
  "externalLinks": [...]
}

## CRITICAL: The "content" field must contain ONLY valid HTML. Do NOT include JSON inside HTML content.
## Example content:
"content": "<h1>Supplier Kemasan Kosmetik Jakarta - Panduan Lengkap</h1><p>Para supplier kemasan kosmetik di Jakarta menawarkan...</p><h2>Keunggulan Supplier Jakarta</h2><p>Berikut keunggulan...</p><h2>FAQ Seputar Supplier</h2><h3>Apa itu supplier kemasan kosmetik?</h3><p>Supplier adalah...</p>"

${contextSection}
LANGUAGE: ${language}

Return ONLY the JSON object, no other text. The content must be comprehensive (1200+ words).`;
}

/**
 * Call OpenRouter API dengan request/response handling
 */
function callOpenRouterApi(modelId, prompt, maxTokens = 2500, temperature = 0.7) {
    const grounding = getGroundingContext();
    return (async () => {
        let lastError = null;
        for (let attempt = 1; attempt <= 3; attempt++) {
            const result = await new Promise((resolve) => {
                const payload = JSON.stringify({
                    model: modelId,
                    messages: [
                        {
                            role: 'system',
                            content: `You are an expert SEO content writer. Generate professional, optimized articles following Rank Math guidelines. If a requirement cannot be satisfied, return valid JSON and note the gap instead of hallucinating.\n\nGrounding:\n${grounding}`
                        },
                        {
                            role: 'user',
                            content: prompt
                        }
                    ],
                    max_tokens: maxTokens,
                    temperature: temperature,
                    top_p: 0.95
                });

                const options = {
                    hostname: 'openrouter.ai',
                    path: '/api/v1/chat/completions',
                    method: 'POST',
                    headers: {
                        'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                        'Content-Type': 'application/json',
                        'Content-Length': payload.length,
                        ...getOpenRouterHeaders('Agency OS - SEO Writer')
                    }
                };

                const req = https.request(options, (res) => {
                    let data = '';
                    res.on('data', chunk => data += chunk);
                    res.on('end', () => {
                        try {
                            const result = JSON.parse(data);

                            if (res.statusCode >= 400 || result.error) {
                                resolve({
                                    success: false,
                                    error: result.error?.message || `HTTP ${res.statusCode}`,
                                    statusCode: res.statusCode
                                });
                                return;
                            }

                            const content = result.choices?.[0]?.message?.content;
                            const refusal = result.choices?.[0]?.message?.refusal;
                            const reasoning = result.choices?.[0]?.message?.reasoning;
                            const usage = result.usage || {};

                            // Handle null content - check for refusal or reasoning as fallback
                            if (!content && refusal) {
                                resolve({ 
                                    success: false, 
                                    error: `Content refused: ${refusal}`, 
                                    statusCode: res.statusCode 
                                });
                                return;
                            }
                            
                            if (!content && reasoning) {
                                // Model returned reasoning but no content - treat as empty
                                resolve({ success: false, error: 'No content in response (reasoning only)', statusCode: res.statusCode });
                                return;
                            }
                            
                            if (!content) {
                                resolve({ success: false, error: 'No content in response', statusCode: res.statusCode });
                                return;
                            }

                            let article;
                            try {
                                const jsonMatch = content.match(/\{[\s\S]*\}/);
                                article = JSON.parse(jsonMatch?.[0] || content);
                            } catch (e) {
                                article = { rawContent: content };
                            }

                            resolve({
                                success: true,
                                content: article,
                                tokensUsed: {
                                    prompt: usage.prompt_tokens || 0,
                                    completion: usage.completion_tokens || 0,
                                    total: usage.total_tokens || 0
                                },
                                costEstimate: estimateCost(modelId, usage.total_tokens || 0)
                            });
                        } catch (err) {
                            resolve({ success: false, error: `Parse error: ${err.message}`, statusCode: 500 });
                        }
                    });
                });

                req.on('error', (err) => resolve({ success: false, error: err.message, statusCode: 500 }));
                req.setTimeout(20000, () => req.destroy(new Error('OpenRouter timeout after 20s')));
                req.write(payload);
                req.end();
            });

            if (result.success) return result;
            lastError = result;
            if (attempt < 3 && isRetriableStatus(result.statusCode)) {
                await sleep((1000 * (2 ** (attempt - 1))) + Math.floor(Math.random() * 300));
                continue;
            }
            break;
        }
        return { success: false, error: lastError?.error || 'OpenRouter request failed' };
    })();
}

/**
 * Estimate cost berdasarkan model dan tokens
 */
function estimateCost(modelId, totalTokens) {
    // Free models = 0 cost
    if (modelId.includes(':free')) {
        return { usd: 0, status: 'FREE' };
    }
    
    // Pricing estimate untuk paid models (jika diperlukan)
    const pricingMap = {
        'google/gemini-2.0-flash': 0.075 / 1000, // Per 1K tokens
        'meta-llama/llama-3.2-90b-vision-instruct': 0.27 / 1000
    };
    
    const costPer1k = pricingMap[modelId] || 0;
    const estimatedCost = (totalTokens / 1000) * costPer1k;
    
    return {
        usd: parseFloat(estimatedCost.toFixed(4)),
        tokensUsed: totalTokens,
        costPer1k: costPer1k
    };
}

/**
 * Klasifikasi teks pendek menggunakan Llama 3.1 8B (free, ringan)
 * Dipakai untuk: health classification, keyword scoring, intent detection
 * @param {string} systemPrompt - Instruksi sistem (e.g. "Classify as: HIGH|MEDIUM|LOW")
 * @param {string} userText - Teks yang diklasifikasi
 * @param {number} [maxTokens=128] - Maksimal token output (klasifikasi biasanya pendek)
 * @returns {Promise<{success: boolean, result: string, raw: string}>}
 */
async function classifyWithLlama(systemPrompt, userText, maxTokens = 128) {
    const MODEL = 'meta-llama/llama-3.1-8b-instruct:free';
    return new Promise((resolve) => {
        const payload = JSON.stringify({
            model: MODEL,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userText }
            ],
            max_tokens: maxTokens,
            temperature: 0.1,
            top_p: 0.9
        });

        const options = {
            hostname: 'openrouter.ai',
            path: '/api/v1/chat/completions',
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                ...getOpenRouterHeaders('Agency OS - Classifier')
            }
        };

        const req = https.request(options, (res) => {
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => {
                try {
                    const r = JSON.parse(data);
                    if (r.error) return resolve({ success: false, result: '', raw: r.error.message });
                    const raw = r.choices?.[0]?.message?.content || '';
                    resolve({ success: true, result: raw.trim(), raw });
                } catch (e) {
                    resolve({ success: false, result: '', raw: e.message });
                }
            });
        });
        req.on('error', e => resolve({ success: false, result: '', raw: e.message }));
        req.write(payload);
        req.end();
    });
}

/**
 * Format/validasi JSON menggunakan OpenRouter free models (with failover)
 * Dipakai untuk: normalisasi output JSON dari LLM lain, validasi struktur, format ulang
 * Tries models in sequence until one succeeds (openrouter/free first, then fallback list)
 * @param {string} rawText - Teks JSON mentah yang perlu diformat
 * @param {string} [schema] - Deskripsi schema yang diharapkan
 * @returns {Promise<{success: boolean, parsed: object|null, raw: string}>}
 */
async function formatJsonWithPhi(rawText, schema = '') {
    const systemPrompt = schema
        ? `You are a JSON formatter. Return ONLY valid JSON matching this schema: ${schema}. No explanation.`
        : 'You are a JSON formatter. Return ONLY valid JSON. No explanation, no markdown.';

    // Try models in order: openrouter/free first (auto-selects best available), then fallback list
    const modelsToTry = ['openrouter/free', ...FALLBACK_MODELS.filter(m => m !== 'openrouter/free')];

    for (const MODEL of modelsToTry) {
        const payload = JSON.stringify({
            model: MODEL,
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: rawText }
            ],
            max_tokens: 512,
            temperature: 0.0
        });

        const options = {
            hostname: 'openrouter.ai',
            path: '/api/v1/chat/completions',
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(payload),
                ...getOpenRouterHeaders('Agency OS - JSON Formatter')
            }
        };

        try {
            const result = await new Promise((resolve) => {
                const req = https.request(options, (res) => {
                    let data = '';
                    res.on('data', c => data += c);
                    res.on('end', () => {
                        try {
                            const r = JSON.parse(data);
                            if (r.error) return resolve({ ok: false, error: r.error.message, model: MODEL });
                            const raw = r.choices?.[0]?.message?.content || '';
                            try {
                                const jsonMatch = raw.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
                                const parsed = JSON.parse(jsonMatch?.[0] || raw);
                                resolve({ ok: true, parsed, raw, model: MODEL });
                            } catch {
                                resolve({ ok: false, error: 'JSON parse failed', raw, model: MODEL });
                            }
                        } catch (e) {
                            resolve({ ok: false, error: e.message, model: MODEL });
                        }
                    });
                });
                req.on('error', e => resolve({ ok: false, error: e.message, model: MODEL }));
                req.write(payload);
                req.end();
            });

            if (result.ok) {
                return { success: true, parsed: result.parsed, raw: result.raw };
            }
            // If error indicates model not available, try next model
            const errMsg = (result.error || '').toLowerCase();
            if (errMsg.includes('no endpoints found') || errMsg.includes('model not found') || errMsg.includes('not found')) {
                console.log(`[formatJson] Model ${MODEL} unavailable (${result.error}), trying next...`);
                continue;
            }
            // For other errors, return failure
            return { success: false, parsed: null, raw: result.error };
        } catch (e) {
            console.log(`[formatJson] Model ${MODEL} request failed: ${e.message}, trying next...`);
            continue;
        }
    }

    // All models failed
    return { success: false, parsed: null, raw: 'All free models failed' };
}

/**
 * CLI test
 */
if (require.main === module) {
    const keyword = process.argv[2] || 'digital marketing';
    const outline = [
        'Apa itu Digital Marketing',
        'Strategi Digital Marketing',
        'Tools dan Platform',
        'Case Studies'
    ];
    
    console.log(`🚀 Testing article generation untuk keyword: "${keyword}"\n`);
    
    generateArticle(keyword, outline, { maxTokens: 1500 })
        .then(result => {
            if (result.success) {
                console.log('\n✅ Success!');
                console.log('Model:', result.model);
                console.log('Tokens:', result.tokensUsed);
                console.log('Cost:', result.costEstimate);
                console.log('\nContent:', JSON.stringify(result.content, null, 2).substring(0, 500) + '...');
            } else {
                console.log('\n❌ Failed:', result.error);
            }
            process.exit(result.success ? 0 : 1);
        })
        .catch(err => {
            console.error('Fatal error:', err);
            process.exit(1);
        });
}

module.exports = {
    generateArticle,
    checkQuota,
    callOpenRouterApi,
    callGroqApi,
    callMiniMaxM3,
    classifyWithLlama,
    formatJsonWithPhi,
    FREE_MODELS,
    FALLBACK_MODELS
};
