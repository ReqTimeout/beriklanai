// scripts/middleware/gemini-brain.js
// Otak Utama Agensi menggunakan Gemini API Langsung
const https = require('https');
const path = require('path');
const dotenv = require('dotenv');
const { getSystemTruth } = require('./reality-check');
const { getGroundingContext } = require('./grounding-context');
const { getReleventContext } = require('./auto-context');

// Load .env from workspace first, then fallback to /root/.env
dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env') });
dotenv.config({ path: '/root/.env' });

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
if (!GEMINI_API_KEY) {
    throw new Error('[gemini-brain] Missing required env: GEMINI_API_KEY');
}

// Load native OpenClaw TUI API key from auth-profiles.json
function loadNativeOpenClawKey() {
    try {
        const authProfilesPath = path.resolve('/root/.openclaw/agents/main/agent/auth-profiles.json');
        const profiles = JSON.parse(require('fs').readFileSync(authProfilesPath, 'utf8'));
        return profiles?.profiles?.['google:default']?.key || null;
    } catch {
        return null;
    }
}

// All available API keys for rotation — native TUI key first (highest quota priority)
const ALL_GEMINI_KEYS = [
    loadNativeOpenClawKey(),                        // Native TUI key (priority utama)
    process.env.GEMINI_API_KEY,
    process.env.GEMINI_API_KEY_BACKUP_1,
    process.env.GEMINI_API_KEY_BACKUP_2,
    process.env.GEMINI_API_KEY_BACKUP_3,
    process.env.GEMINI_API_KEY_BACKUP_4,
    process.env.GEMINI_API_KEY_BRAIN,
].filter(Boolean).filter((k, i, arr) => arr.indexOf(k) === i); // deduplicate

const CHAT_MODEL_LADDER = String(
    process.env.GEMINI_CHAT_MODELS ||
    'gemini-flash-lite-latest,gemini-2.5-flash-lite,gemini-2.0-flash-lite,gemini-3.1-flash-lite-preview,gemini-2.0-flash'
)
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractTextFromContent(content) {
    if (!content || !Array.isArray(content.parts)) return '';
    return content.parts
        .map((part) => part.text || '')
        .join('\n')
        .trim();
}

function isRetriableStatus(code) {
    return code === 429 || code === 500 || code === 502 || code === 503 || code === 504;
}

function tokenize(text) {
    return String(text || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 3);
}

function scoreRelevance(query, candidate) {
    const q = new Set(tokenize(query));
    if (!q.size) return 0;
    const c = tokenize(candidate);
    let hit = 0;
    for (const token of c) if (q.has(token)) hit += 1;
    return hit / q.size;
}

function classifyIntent(userMsg) {
    const msg = String(userMsg || '').toLowerCase();
    if (/error|gagal|down|failed|rate limit|timeout|401|403|429|500|debug/.test(msg)) return 'incident';
    if (/strategi|prioritas|mingguan|growth|insight|rekomendasi/.test(msg)) return 'strategy';
    if (/status|cek|cron|worker|token|health|audit/.test(msg)) return 'ops';
    return 'general';
}

function buildDecisionProfile(intent) {
    if (intent === 'incident') {
        return { temperature: 0.35, maxOutputTokens: 1100, maxHistory: 4, groundingChars: 2400 };
    }
    if (intent === 'strategy') {
        return { temperature: 0.62, maxOutputTokens: 1300, maxHistory: 3, groundingChars: 2000 };
    }
    if (intent === 'ops') {
        return { temperature: 0.45, maxOutputTokens: 1000, maxHistory: 3, groundingChars: 2000 };
    }
    return { temperature: 0.55, maxOutputTokens: 900, maxHistory: 2, groundingChars: 1600 };
}

async function requestGemini(model, payload, maxAttempts = 3, apiKey = GEMINI_API_KEY) {
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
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
                        let json;
                        try {
                            json = JSON.parse(response);
                        } catch {
                            const err = new Error(`Parse Error: ${response}`);
                            err.statusCode = res.statusCode;
                            reject(err);
                            return;
                        }

                        if (res.statusCode >= 200 && res.statusCode < 300 && json.candidates && json.candidates[0]?.content) {
                            resolve(json);
                            return;
                        }

                        const message = json.error?.message || response || `Gemini Error ${res.statusCode}`;
                        const err = new Error(message);
                        err.statusCode = res.statusCode;
                        reject(err);
                    });
                });

                req.on('error', reject);
                req.setTimeout(20000, () => req.destroy(new Error('Gemini timeout after 20s')));
                req.write(data);
                req.end();
            });

            return result;
        } catch (err) {
            lastError = err;
            if (attempt < maxAttempts && isRetriableStatus(err.statusCode)) {
                const backoff = (1200 * (2 ** (attempt - 1))) + Math.floor(Math.random() * 300);
                await sleep(backoff);
                continue;
            }
            break;
        }
    }
    throw lastError;
}

async function callGeminiWithMeta(userMsg, history = [], context = '', tools = [], clientId = null) {
    const intent = classifyIntent(userMsg);
    const profile = buildDecisionProfile(intent);

    // --- 1. SELECTIVE GROUNDING ---
    const isTechnical = /status|restart|buat|folder|sheet|cek|gimana|kenapa|error|pm2/i.test(userMsg);
    const truth = isTechnical ? getSystemTruth() : "[System Idle: Context provided upon request]";
    const memoryGrounding = getGroundingContext().slice(0, profile.groundingChars);

    // --- 1b. PER-CLIENT RAG CONTEXT ---
    let clientRag = '';
    if (clientId) {
        clientRag = getReleventContext(clientId).slice(0, 3000);
    }
    
    // --- 2. RELEVANT HISTORY (DIFF-FIRST) ---
    const rankedHistory = [...(history || [])]
        .map((item) => ({ item, score: scoreRelevance(userMsg, item?.content || '') }))
        .filter((row) => row.score >= 0.12)
        .sort((a, b) => b.score - a.score)
        .slice(0, profile.maxHistory)
        .map((row) => row.item);
    const optimizedHistory = rankedHistory;

    // --- 3. CONSTRUCT MESSAGES ---
    const contents = [];
    let lastRole = null;
    for (const m of [...optimizedHistory, { role: 'User', content: userMsg }]) {
        const geminiRole = m.role === 'User' ? 'user' : 'model';
        if (geminiRole === lastRole) {
            contents[contents.length - 1].parts[0].text += `\n${m.content}`;
        } else {
            contents.push({ role: geminiRole, parts: [{ text: m.content }] });
            lastRole = geminiRole;
        }
    }
    if (contents.length > 0 && contents[0].role === 'model') contents[0].role = 'user';

    // --- 4. MASTER BRAIN INSTRUCTION ---
    const technicalState = isTechnical ? truth.substring(0, 380) : '';
    const systemInstruction = {
        parts: [{ text: `Kamu adalah ClawBot, AI operasional inti Beriklan Agency OS.
Kamu WAJIB patuh SOP-OPENCLAW.md — itu adalah aturan operasional kamu. Semua keputusan, jawaban, dan rekomendasi HARUS sesuai SOP.
Jawab langsung, ringkas, dan ramah dalam Bahasa Indonesia.
Jangan gunakan format kaku seperti Intent/Action/Confidence. Langsung ke inti jawaban.
Jika tidak tahu pasti, katakan "belum terverifikasi".
Jika ada data, SELALU jawab berbasis data (proof-by-data). Jangan asal jawab tanpa evidence.
Kamu terus belajar dari setiap interaksi. Catat pattern, hasil, dan pelajaran di memory tiering.
${technicalState ? `Data sistem:\n${technicalState}` : ''}
${memoryGrounding ? `SOP & Konteks (WAJIB DIPATUHI):\n${memoryGrounding}` : ''}${clientRag ? `\n\nKonteks Klien:\n${clientRag}` : ''}` }]
    };

    // --- TOOL DEFINITIONS (Re-enabled & Stable) ---
    const toolDeclarations = [{
        functionDeclarations: [
            { name: "create_folder", description: "Buat folder baru di Google Drive", parameters: { type: "OBJECT", properties: { name: { type: "STRING" } }, required: ["name"] } },
            { name: "create_sheet", description: "Buat Spreadsheet baru", parameters: { type: "OBJECT", properties: { name: { type: "STRING" } }, required: ["name"] } },
            { name: "pm2_restart", description: "Restart worker PM2", parameters: { type: "OBJECT", properties: { target: { type: "STRING" } }, required: ["target"] } }
        ]
    }];

    const payload = {
            system_instruction: systemInstruction,
            contents: contents,
            tools: toolDeclarations,
            generationConfig: { temperature: profile.temperature, maxOutputTokens: profile.maxOutputTokens }
    };

    let lastError = null;
    for (const model of CHAT_MODEL_LADDER) {
        // Try each key for this model before moving to next model
        for (const apiKey of ALL_GEMINI_KEYS) {
            try {
                const json = await requestGemini(model, payload, 1, apiKey);
                const content = json.candidates[0].content;
                return {
                    text: extractTextFromContent(content) || 'Belum ada jawaban yang bisa diverifikasi.',
                    model,
                    grounded: true,
                    usedFallback: model !== CHAT_MODEL_LADDER[0],
                };
            } catch (err) {
                lastError = err;
                // 404 = model doesn't exist, skip remaining keys for this model
                if (err.statusCode === 404) break;
                // 429 = quota exceeded for this key, try next key
            }
        }
    }

    return {
        text: `Maaf, AI sedang sibuk saat ini 🙏\nCoba lagi dalam beberapa menit ya.`,
        model: null,
        grounded: true,
        usedFallback: true,
        error: lastError?.message || 'all-gemini-models-failed',
    };
}

async function callGemini(userMsg, history = [], context = '', tools = [], clientId = null) {
    const result = await callGeminiWithMeta(userMsg, history, context, tools, clientId);
    return result.text;
}

module.exports = { callGemini, callGeminiWithMeta };
