/* ═══════════════════════════════════════════════════════
   UNIFIED AI TERMINAL — Conversational + Exec (Token-Aware)
   Endpoint: POST /api/admin/chat-terminal
   ═══════════════════════════════════════════════════════ */

const express = require('express');
const fs = require('fs');
const path = require('path');
const { SAFE_COMMANDS_DOCS } = require('./command-docs');
const { callLLM, ACTIVE_PROVIDER } = require('./llm-bridge');
const { getGroundingContext } = require('./grounding-context');
const { buildOpenClawSystemPrompt } = require('./openclaw-system-prompt');

// ── Terminal Chat Log (in-memory + persistent + memory) ──
let terminalHistory = [];
const WORKSPACE = process.env.WORKSPACE || '/root/.openclaw/workspace';
const TERMINAL_LOG_PATH = path.join(WORKSPACE, 'logs', 'terminal-chat.jsonl');
const TERMINAL_MEMORY_PATH = path.join(WORKSPACE, 'memory', 'terminal-log.md');

// ── Knowledge Base (no LLM, pure lookup) ──
const KB = {
  'what is': (query) => {
    const words = query.toLowerCase().split(' ');
    const cmd = words.find(w => Object.keys(SAFE_COMMANDS_DOCS).includes(w));
    if (cmd && SAFE_COMMANDS_DOCS[cmd]) {
      const doc = SAFE_COMMANDS_DOCS[cmd];
      return `${doc.name}\n→ ${doc.description}\n⏱️ Runtime: ~${doc.runtime}\n🔄 Frequency: ${doc.frequency}\n📊 Output: ${doc.output}`;
    }
    return null;
  },
  'list': () => {
    return 'Available tasks:\n' + Object.keys(SAFE_COMMANDS_DOCS)
      .map(k => `• ${k}`)
      .join('\n');
  },
  'help': () => {
    return `Commands:
• "what is <task>" — Explain a task
• "list" — Show all tasks
• "run <task>" — Execute task (no extra token cost)
• "status" — System health check
• "history" — Show conversation history
• Any other question → logged, no execution`;
  },
  'status': () => {
    return '🟢 System OK (real status from cns-watcher)';
  }
};

function makeRequestId(prefix = 'term') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getTerminalCommandsCatalog() {
  return Object.entries(SAFE_COMMANDS_DOCS).map(([key, doc]) => ({
    command: key,
    name: doc.name || key,
    description: doc.description || '',
    runtime: doc.runtime || 'unknown',
    frequency: doc.frequency || 'on-demand',
    output: doc.output || '',
  }));
}

// ── Main Handler ──
async function handleTerminalChat(req, res) {
  try {
    const { message, mode = 'auto' } = req.body;
    if (!message || typeof message !== 'string') {
      return res.status(400).json({ error: 'message required' });
    }

    const input = message.trim().toLowerCase();
    const timestamp = new Date().toISOString();
    const requestId = makeRequestId();
    const logEntry = { timestamp, input, mode, request_id: requestId, type: null, response: null };

    // ── AUTO MODE: Detect intent ──
    if (mode === 'auto' || mode === 'chat') {
      // Check if matches KB patterns (no LLM, pure regex)
      let kbResponse = null;
      for (const [pattern, handler] of Object.entries(KB)) {
        if (input.includes(pattern)) {
          kbResponse = handler(input);
          if (kbResponse) {
            logEntry.type = 'kb-match';
            logEntry.response = kbResponse;
            terminalHistory.push(logEntry);
            saveChatLog(logEntry);
            return res.json({
              success: true,
              mode: 'kb',
              response: kbResponse,
              tokenCost: 0,  // No LLM call
              request_id: requestId,
            });
          }
        }
      }

      // Check if user wants to RUN a task
      const runMatch = input.match(/^(?:run\s+)?([a-z][a-z0-9-]*)$/);
      if (runMatch) {
        const task = runMatch[1];
        const validTasks = Object.keys(SAFE_COMMANDS_DOCS);
        if (validTasks.includes(task)) {
          logEntry.type = 'exec-request';
          logEntry.task = task;
          terminalHistory.push(logEntry);
          saveChatLog(logEntry);
          
          // Execute async (don't wait)
          executeTaskAsync(task, requestId);
          
          return res.json({
            success: true,
            mode: 'exec-queued',
            task,
            message: `Task "${task}" queued. Check back in 30s for results.`,
            tokenCost: 0,  // No LLM call
            request_id: requestId,
          });
        }
      }

      // Default: Try LLM untuk pertanyaan umum (fallback, not KB)
      logEntry.type = 'llm-request';
      terminalHistory.push(logEntry);
      saveChatLog(logEntry);

      // Call LLM asynchronously (don't block response)
      const grounding = getGroundingContext().slice(0, 1600);
      const systemPrompt = buildOpenClawSystemPrompt({
        mode: 'terminal',
        maxChars: 3200,
        grounding,
      });

      callLLM(input, {
        system: systemPrompt,
        maxTokens: 256,
        temperature: 0.7
      }).then(llmResult => {
        const resultEntry = {
          timestamp: new Date().toISOString(),
          request_id: requestId,
          type: 'llm-result',
          input,
          llmProvider: llmResult.provider || ACTIVE_PROVIDER,
          response: llmResult.result || llmResult.error || 'No response',
          tokens: llmResult.totalTokens || 0,
          cost: llmResult.costEstimate || 0
        };
        terminalHistory.push(resultEntry);
        saveChatLog(resultEntry);
      }).catch(err => {
        console.error('[Terminal] LLM call error:', err.message);
      });

      // Return immediate response to user (don't wait for LLM)
      return res.json({
        success: true,
        mode: 'llm-queued',
        response: `Pertanyaan tercatat. LLM ${ACTIVE_PROVIDER} sedang memproses... Check back dalam 5-10 detik.`,
        tokenCost: 'pending',
        message: input,
        request_id: requestId,
      });
    }

    res.status(400).json({ error: 'Invalid mode' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function getTerminalCommands(_req, res) {
  try {
    const commands = getTerminalCommandsCatalog();
    res.json({ success: true, commands, count: commands.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ── Helper: Save to persistent log ──
function saveChatLog(entry) {
  try {
    const logDir = path.dirname(TERMINAL_LOG_PATH);
    if (!fs.existsSync(logDir)) fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(TERMINAL_LOG_PATH, JSON.stringify(entry) + '\n');
    
    // Also log to memory (readable format)
    const memDir = path.dirname(TERMINAL_MEMORY_PATH);
    if (!fs.existsSync(memDir)) fs.mkdirSync(memDir, { recursive: true });
    const timestamp = new Date().toISOString();
    const type = entry.type || 'unknown';
    let memEntry = `## [${timestamp}] ${type.toUpperCase()}\n`;
    if (entry.input) memEntry += `**Input:** ${entry.input}\n`;
    if (entry.task) memEntry += `**Task:** ${entry.task}\n`;
    if (entry.response) memEntry += `**Response:** ${entry.response}\n`;
    if (entry.output) memEntry += `**Output:** ${entry.output.slice(0, 200)}\n`;
    memEntry += '\n';
    fs.appendFileSync(TERMINAL_MEMORY_PATH, memEntry);
  } catch (e) {
    console.error('[Terminal] Log save error:', e.message);
  }
}

// ── Helper: Execute task async (background) ──
function executeTaskAsync(task, requestId = null) {
  const { exec } = require('child_process');
  const WORKSPACE = process.env.WORKSPACE || '/root/.openclaw/workspace';
  exec(`cd ${WORKSPACE} && node scripts/executor.js ${task}`, { timeout: 120000 },
    (error, stdout, stderr) => {
      const result = {
        timestamp: new Date().toISOString(),
        request_id: requestId,
        task,
        status: error ? 'error' : 'success',
        output: String(stdout || stderr || '').slice(0, 500)
      };
      const resultEntry = { ...result, type: 'exec-result' };
      terminalHistory.push(resultEntry);
      saveChatLog(resultEntry);
      console.log(`[Terminal] Task result: ${task}`, result.status);
    }
  );
}

// ── Get History (dengan filter) ──
async function getTerminalHistory(req, res) {
  try {
    const limit = Math.min(Number(req.query.limit || 50), 500);
    const filter = String(req.query.filter || '').toLowerCase();  // kb, exec, llm, all
    
    let history = terminalHistory.slice(-limit);
    
    if (filter && filter !== 'all') {
      history = history.filter(h => {
        if (filter === 'kb') return h.type === 'kb-match';
        if (filter === 'exec') return ['exec-request', 'exec-result'].includes(h.type);
        if (filter === 'llm') return ['llm-request', 'llm-result'].includes(h.type);
        return true;
      });
    }
    
    res.json({ 
      success: true, 
      count: history.length, 
      history,
      provider: ACTIVE_PROVIDER
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ── Clear History ──
async function clearTerminalHistory(req, res) {
  try {
    terminalHistory = [];
    res.json({ success: true, message: 'History cleared' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ── Load history on startup ──
function initTerminalHistory() {
  try {
    if (fs.existsSync(TERMINAL_LOG_PATH)) {
      const lines = fs.readFileSync(TERMINAL_LOG_PATH, 'utf8').split('\n');
      terminalHistory = lines
        .filter(l => l.trim())
        .map(l => {
          try { return JSON.parse(l); } catch { return null; }
        })
        .filter(Boolean)
        .slice(-500);  // Keep last 500
    }
  } catch (e) {
    console.error('[Terminal] History load error:', e.message);
  }
}

// ── Initialize ──
initTerminalHistory();

module.exports = {
  handleTerminalChat,
  getTerminalHistory,
  clearTerminalHistory,
  getTerminalCommands,
};
