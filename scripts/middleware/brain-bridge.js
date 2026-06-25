/* ═══════════════════════════════════════════════════════
   AI BRAIN BRIDGE — OpenClaw Gateway Strategy Router
   Strategy/Decision → OpenClaw Brain (GPT-4.1 via Gateway)
   Workers → OpenRouter (free models via llm-bridge)
   ═══════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const WORKSPACE = process.env.WORKSPACE || '/root/.openclaw/workspace';
const OPENCLAW_AGENT_ID = process.env.OPENCLAW_AGENT_ID || 'main';
const OPENCLAW_CONFIG_PATH = process.env.OPENCLAW_CONFIG_PATH || '/root/.openclaw/openclaw.json';

const { getGroundingContext } = require('./grounding-context');
const { buildOpenClawSystemPrompt } = require('./openclaw-system-prompt');

function toPositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function compactText(text, maxChars) {
  const normalized = String(text || '')
    .replace(/\r/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!maxChars || normalized.length <= maxChars) return normalized;
  return normalized.slice(0, maxChars);
}

const modelCache = {
  expiresAt: 0,
  value: 'openclaw-brain',
};

function getConfiguredBrainModel() {
  const now = Date.now();
  if (modelCache.expiresAt > now && modelCache.value) {
    return modelCache.value;
  }

  let resolved = process.env.OPENCLAW_MODEL || 'openclaw-brain';
  try {
    if (fs.existsSync(OPENCLAW_CONFIG_PATH)) {
      const raw = fs.readFileSync(OPENCLAW_CONFIG_PATH, 'utf8');
      const parsed = JSON.parse(raw);
      const model = parsed?.agents?.defaults?.model?.primary;
      if (model) resolved = model;
    }
  } catch (_) {
    // keep fallback value
  }

  modelCache.expiresAt = now + 60 * 1000;
  modelCache.value = resolved;
  return resolved;
}

// ── Log interaction untuk audit ──
function logBrainInteraction(type, data) {
  try {
    const logPath = path.join(WORKSPACE, 'logs', 'brain-interaction.jsonl');
    const logDir = path.dirname(logPath);
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(logPath, JSON.stringify({
      timestamp: new Date().toISOString(), type, data
    }) + '\n');
  } catch (e) {
    console.error('[Brain] Log error:', e.message);
  }
}

// ── Call OpenClaw Brain for strategy/decision thinking ──
// Uses: openclaw agent --json --message "..." --thinking <level>
// Model: GPT-4.1 (configured in openclaw.json as primary)
async function callBrainStrategy(systemPrompt, userPrompt, opts = {}) {
  const thinking = opts.thinking || 'medium';
  const timeout = opts.timeout || 120;
  const resolvedModel = getConfiguredBrainModel();
  const includeGrounding = opts.includeGrounding !== false;
  const groundingChars = toPositiveInt(opts.groundingChars, 1200);
  const maxSystemChars = toPositiveInt(opts.maxSystemChars, 2400);
  const maxUserChars = toPositiveInt(opts.maxUserChars, 8000);
  const maxInputChars = toPositiveInt(opts.maxInputChars, 16000);

  const normalizedSystem = compactText(systemPrompt, maxSystemChars);
  const normalizedUser = compactText(userPrompt, maxUserChars);
  const sopContext = includeGrounding ? getGroundingContext().slice(0, groundingChars) : '';
  const sopPreamble = includeGrounding
    ? `Kamu adalah AI otak utama Beriklan Agency OS. WAJIB patuh SOP-OPENCLAW.md.\nSemua keputusan dan strategi HARUS berbasis data dan sesuai SOP.\n\n${sopContext}\n\n`
    : 'Kamu adalah AI otak utama Beriklan Agency OS. Semua keputusan wajib berbasis data yang tersedia.\n\n';

  let combinedMessage = `${sopPreamble}[SYSTEM] ${normalizedSystem}\n\n[DATA & REQUEST]\n${normalizedUser}`;
  if (combinedMessage.length > maxInputChars) {
    combinedMessage = combinedMessage.slice(0, maxInputChars);
  }

  const start = Date.now();
  console.log(`[Brain] 🧠 Calling OpenClaw brain (thinking=${thinking})...`);

  return new Promise((resolve) => {
    const args = [
      'agent',
      '--agent', OPENCLAW_AGENT_ID,
      '--json',
      '--thinking', thinking,
      '--timeout', String(timeout),
      '--message', combinedMessage,
    ];
    const proc = execFile('openclaw', args, {
      timeout: (timeout + 15) * 1000,
      maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, NO_COLOR: '1' }
    }, (err, stdout, stderr) => {
      const elapsed = Date.now() - start;

      if (err) {
        console.warn(`[Brain] ❌ OpenClaw agent failed (${elapsed}ms):`, err.message);
        logBrainInteraction('brain-error', { error: err.message, elapsed });
        resolve({ success: false, error: err.message, content: null, model: resolvedModel });
        return;
      }

      try {
        // Parse JSON output from openclaw agent --json
        const output = stdout.trim();
        let result;
        // Try parsing the full output as JSON first
        try { result = JSON.parse(output); } catch {
          // Sometimes output has preamble text before JSON
          const jsonMatch = output.match(/\{[\s\S]*\}$/);
          if (jsonMatch) {
            result = JSON.parse(jsonMatch[0]);
          } else {
            // Use raw text as content
            result = { text: output };
          }
        }

        const payloadText = Array.isArray(result?.result?.payloads)
          ? result.result.payloads
            .map((item) => (item && typeof item.text === 'string' ? item.text.trim() : ''))
            .filter(Boolean)
            .join('\n')
            .trim()
          : '';
        const content = payloadText || result.text || result.reply || result.content || result.message || output;
        if (!content || content.length < 10) {
          resolve({ success: false, error: 'Brain returned empty response', content: null, model: 'openclaw-brain' });
          return;
        }

        console.log(`[Brain] ✅ Brain responded (${content.length} chars, ${elapsed}ms)`);
        logBrainInteraction('brain-success', {
          model: resolvedModel,
          chars: content.length,
          elapsed,
          thinking
        });

        resolve({
          success: true,
          content,
          model: resolvedModel,
          elapsed,
          thinking,
          provider: 'openclaw'
        });
      } catch (parseErr) {
        console.warn(`[Brain] ⚠️ Parse failed, using raw:`, parseErr.message);
        const raw = stdout.trim();
        if (raw.length > 10) {
          resolve({ success: true, content: raw, model: resolvedModel, elapsed, provider: 'openclaw' });
        } else {
          resolve({ success: false, error: 'Brain empty/unparseable', content: null, model: resolvedModel });
        }
      }
    });
  });
}

// ── Send message to brain (fire-and-forget for notifications) ──
async function sendToBrain(message, source = 'dashboard-terminal') {
  const entry = { timestamp: new Date().toISOString(), message: String(message).trim(), source, id: 'msg-' + Date.now() };
  logBrainInteraction('send', entry);

  // Also write to inbox file for backward compatibility
  const inboxPath = path.join(WORKSPACE, 'chat-inbox.json');
  try {
    let inbox = [];
    try { inbox = JSON.parse(fs.readFileSync(inboxPath, 'utf8') || '[]'); } catch {}
    if (!Array.isArray(inbox)) inbox = [];
    inbox.push(entry);
    if (inbox.length > 500) inbox = inbox.slice(-500);
    fs.writeFileSync(inboxPath, JSON.stringify(inbox, null, 2));
  } catch {}

  return { success: true, id: entry.id, queued: true };
}

// ── Get brain status ──
async function getBrainStatus() {
  try {
    const resolvedModel = getConfiguredBrainModel();
    const memoryPath = path.join(WORKSPACE, 'MEMORY.md');
    const memorySize = fs.existsSync(memoryPath) ? fs.statSync(memoryPath).size : 0;
    const logPath = path.join(WORKSPACE, 'logs', 'brain-interaction.jsonl');
    let lastActivity = null;
    let totalCalls = 0;
    if (fs.existsSync(logPath)) {
      const lines = fs.readFileSync(logPath, 'utf8').trim().split('\n');
      totalCalls = lines.length;
      try { lastActivity = JSON.parse(lines[lines.length - 1]).timestamp; } catch {}
    }
    return { status: 'online', model: resolvedModel, provider: 'openclaw-gateway', memoryBytes: memorySize, totalCalls, lastActivity };
  } catch (err) {
    return { error: err.message };
  }
}

// ── callBrainChat — Brain-first chat with LLM fallback ──
// For Telegram/Dashboard chat: try OpenClaw Brain → fallback to LLM-Bridge
async function callBrainChat(userMessage, opts = {}) {
  const explicitSystem = opts.system || (Array.isArray(opts.messages)
    ? (opts.messages.find((item) => item && item.role === 'system' && typeof item.content === 'string') || {}).content
    : '');
  const systemPrompt = explicitSystem || buildOpenClawSystemPrompt({ mode: 'chat', maxChars: 2400 });
  const maxTokens = opts.maxTokens || 800;

  // TIER 0: Try OpenClaw Brain (dynamic model — follows openclaw config)
  try {
    console.log('[Brain] 💬 Chat: trying OpenClaw Brain first...');
    const brainResult = await callBrainStrategy(systemPrompt, userMessage, {
      thinking: 'low',
      timeout: 30,
    });
    if (brainResult.success && brainResult.content && brainResult.content.length > 10) {
      console.log(`[Brain] ✅ Chat via Brain (${brainResult.content.length} chars)`);
      return {
        success: true,
        result: brainResult.content,
        model: brainResult.model || 'openclaw-brain',
        provider: 'openclaw',
      };
    }
    console.warn('[Brain] Chat brain returned empty/short, falling back to LLM-Bridge...');
  } catch (err) {
    console.warn('[Brain] Chat brain failed:', err.message, '— falling back to LLM-Bridge...');
  }

  // TIER 1: Fallback to LLM-Bridge (OpenRouter/Groq free models)
  try {
    const { callLLM } = require('./llm-bridge');
    const messages = Array.isArray(opts.messages) ? opts.messages : [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userMessage },
    ];
    const result = await callLLM(userMessage, { messages, maxTokens, taskType: opts.taskType || '' });
    return {
      success: !!result.result || !!result.text,
      result: result.result || result.text || result.error || 'Tidak ada respons.',
      model: result.model || 'llm-bridge',
      provider: result.provider || 'openrouter',
    };
  } catch (err) {
    console.error('[Brain] LLM-Bridge also failed:', err.message);
    return { success: false, result: 'Maaf, AI sedang sibuk. Coba lagi nanti.', model: null, provider: 'none' };
  }
}

async function getConversationHistory(limit = 100) {
  try {
    const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
    const logPath = path.join(WORKSPACE, 'logs', 'brain-interaction.jsonl');
    if (!fs.existsSync(logPath)) {
      return { history: [], count: 0, source: 'brain-interaction-log' };
    }

    const rows = fs.readFileSync(logPath, 'utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-safeLimit)
      .map((line) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return {
      history: rows,
      count: rows.length,
      source: 'brain-interaction-log',
    };
  } catch (err) {
    return { history: [], count: 0, error: err.message };
  }
}

async function getFromBrain(pollId) {
  const id = String(pollId || '').trim();
  if (!id) return { found: false, status: 'invalid_poll_id' };

  try {
    const inboxPath = path.join(WORKSPACE, 'chat-inbox.json');
    if (!fs.existsSync(inboxPath)) {
      return { found: false, status: 'pending', pollId: id };
    }

    let inbox = [];
    try { inbox = JSON.parse(fs.readFileSync(inboxPath, 'utf8') || '[]'); } catch {}
    if (!Array.isArray(inbox)) inbox = [];

    const match = inbox.find((entry) => entry && String(entry.id || '') === id);
    if (!match) {
      return { found: false, status: 'pending', pollId: id };
    }

    return {
      found: true,
      status: 'queued',
      pollId: id,
      response: 'Permintaan sudah masuk antrean Brain. Respons async belum tersedia via outbox.',
      model: getConfiguredBrainModel(),
    };
  } catch (err) {
    return { found: false, status: 'error', pollId: id, error: err.message };
  }
}

module.exports = {
  callBrainStrategy,
  callBrainChat,
  sendToBrain,
  getFromBrain,
  getBrainStatus,
  getConversationHistory,
  logBrainInteraction
};
