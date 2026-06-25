/**
 * TOKEN OPTIMIZER v2
 * Updated: 2026-04-02 20:40 CET
 * 
 * Wraps all LLM calls dengan compression, caching, smart routing
 * Models: OpenRouter (free) → Gemini (fallback)
 */

require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();
const { v4: uuid } = require('uuid');
const fetch = require('node-fetch');

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

class TokenOptimizer {
  constructor() {
    this.cache = new Map();
    this.models = {
      minimax: {
        url: 'https://api.minimax.io/anthropic/v1/messages',
        key: process.env.ANTHROPIC_AUTH_TOKEN || process.env.MINIMAX_API_KEY,
        modelId: 'MiniMax-M2.7',
        cost: 0,
        free: true,
        authType: 'anthropic'
      },
      openrouter: {
        url: 'https://openrouter.ai/api/v1/chat/completions',
        key: process.env.OPENROUTER_API_KEY,
        modelId: 'openrouter/auto:free',
        cost: 0,
        free: true
      },
      gemini: {
        url: 'https://generativelanguage.googleapis.com/v1/models/gemini-2.0-flash:generateContent',
        key: process.env.GEMINI_API_KEY,
        modelId: 'gemini-2.0-flash',
        cost: 0.0005 / 1000,
        free: false
      },
      groq: {
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: process.env.GROQ_API_KEY,
        modelId: 'llama-3-70b-instruct',  // Updated from decommissioned model
        cost: 0,
        free: true
      }
    };
  }

  async ask(prompt, data = {}, options = {}) {
    const requestId = uuid();
    const startTime = Date.now();

    try {
      await this.logRequest(requestId, prompt, data);
      console.log(`[TokenOptimizer] ${requestId}: Starting...`);

      // Compress prompt
      const compressed = this.compressPrompt(prompt);
      const compressionRatio = prompt.length / compressed.length;
      console.log(`[TokenOptimizer] ${requestId}: Compressed ${compressionRatio.toFixed(1)}x`);

      // Summarize data
      const summary = this.summarizeData(data);
      console.log(`[TokenOptimizer] ${requestId}: Data summary ready`);

      // Check cache
      const cacheKey = this.hashKey(compressed, summary);
      const cached = await this.getCache(cacheKey);
      if (cached) {
        console.log(`[TokenOptimizer] ${requestId}: Cache hit!`);
        await this.logHit(requestId, 'cache', Date.now() - startTime);
        return cached;
      }

      // Choose model
      let model = options.model || (await this.chooseModel());
      console.log(`[TokenOptimizer] ${requestId}: Using model: ${model}`);

      // Call LLM
      let response;
      let attempts = 0;
      const maxAttempts = 4;
      const triedModels = new Set([model]);

      while (attempts < maxAttempts) {
        try {
          response = await this.callLLM(model, compressed, summary);
          break;
        } catch (e) {
          attempts++;
          triedModels.add(model);
          const isFallbackWorthy =
            e.status === 429 ||
            e.status === 0 ||
            e.status === 404 ||
            e.status === 401 ||
            e.status === 403 ||
            e.status >= 500 ||
            e.isRateLimit ||
            e.isDNS ||
            (e.message && (e.message.includes('rate limit') || e.message.includes('usage limit') || e.message.includes('DNS') || e.message.includes('ENOTFOUND') || e.message.includes('FailoverError') || e.message.includes('model_not_found') || e.message.includes('does not exist')));

          console.warn(`[TokenOptimizer] ${requestId}: ${model} failed (status=${e.status || 'n/a'}), isFallback=${isFallbackWorthy}`);

          if (!isFallbackWorthy) throw e;
          if (attempts >= maxAttempts) {
            throw new Error(`All LLM providers failed after ${attempts} attempts. Last error: ${e.message}`);
          }

          // Pick next untried model
          const candidates = ['minimax', 'groq', 'openrouter', 'gemini'];
          const fallback = candidates.find(m => !triedModels.has(m));
          if (!fallback) {
            throw new Error(`All LLM providers exhausted. Last: ${e.message}`);
          }
          console.warn(`[TokenOptimizer] ${requestId}: Falling back to ${fallback}...`);
          model = fallback;
          await this.logFallback(requestId, model, fallback);
        }
      }

      // Cache result
      await this.setCache(cacheKey, response, 24 * 3600);

      // Log metrics
      const duration = Date.now() - startTime;
      const responseTokens = this.estimateTokens(response);
      const cost = this.estimateCost(model, responseTokens);

      await this.logResult(requestId, {
        originalTokens: this.estimateTokens(prompt),
        compressedTokens: this.estimateTokens(compressed),
        responseTokens,
        model,
        cost,
        duration,
        cache: false
      });

      console.log(`[TokenOptimizer] ${requestId}: Complete! Cost: $${cost.toFixed(4)}, Time: ${duration}ms`);
      return response;

    } catch (error) {
      console.error(`[TokenOptimizer] ${requestId}: ERROR`, error.message);
      await this.logError(requestId, error, Date.now() - startTime);
      throw error;
    }
  }

  compressPrompt(prompt) {
    if (!prompt || typeof prompt !== 'string') return '';
    // Skip compression for JSON-like content - punctuation is essential
    if (prompt.includes('":[{"') || prompt.includes('[{')) return prompt.substring(0, 500);
    return prompt
      .toLowerCase()
      .replace(/\b(the|a|an|and|or|but|in|of|to|for|is|are|was|were|be|been|have|has|had)\b/gi, '')
      .replace(/\s+/g, ' ')
      .replace(/[.,;:!?]+/g, '')
      .trim()
      .substring(0, 300);
  }

  summarizeData(data) {
    if (!data || typeof data !== 'object') return '';
    let summary = '';
    if (data.type === 'google_ads' || data.spend !== undefined) {
      summary += `Ads: spend=${this.format(data.spend)}, conversions=${data.conversions || 0}, cpa=${this.format(data.cpa)}.`;
    }
    if (data.type === 'analytics' || data.bounce_rate !== undefined) {
      summary += ` Analytics: users=${data.users || 0}, bounce=${data.bounce_rate || 0}%, conversion=${data.conversion_rate || 0}%.`;
    }
    if (data.type === 'seo' || data.avg_rank !== undefined) {
      summary += ` SEO: indexed=${data.indexed || 0}, rank=${data.avg_rank || 0}, velocity=${data.articles_per_week || 0}/week.`;
    }
    return summary.trim();
  }

  format(value) {
    if (typeof value !== 'number') return value;
    if (value > 1000000) return (value / 1000000).toFixed(1) + 'M';
    if (value > 1000) return (value / 1000).toFixed(1) + 'K';
    return value.toString();
  }

  estimateTokens(text) {
    if (!text) return 0;
    return Math.ceil(text.length / 4);
  }

  hashKey(prompt, data) {
    return require('crypto')
      .createHash('md5')
      .update(prompt + data)
      .digest('hex');
  }

  async getCache(key) {
    if (this.cache.has(key)) {
      const cached = this.cache.get(key);
      if (cached.expiresAt > Date.now()) {
        return cached.data;
      } else {
        this.cache.delete(key);
      }
    }
    return new Promise((resolve) => {
      db.get(
        `SELECT data FROM api_cache WHERE key = ? AND expires_at > datetime('now')`,
        [key],
        (err, row) => {
          if (row) resolve(JSON.parse(row.data));
          else resolve(null);
        }
      );
    });
  }

  async setCache(key, data, expirySeconds) {
    const expiresAt = Date.now() + expirySeconds * 1000;
    this.cache.set(key, { data, expiresAt });
    return new Promise((resolve) => {
      db.run(
        `INSERT OR REPLACE INTO api_cache (key, data, expires_at, source, fetched_at) 
         VALUES (?, ?, datetime('now', '+' || ? || ' seconds'), 'token-optimizer', datetime('now'))`,
        [key, JSON.stringify(data), expirySeconds],
        resolve
      );
    });
  }

  async chooseModel() {
    // MiniMax Anthropic-compatible (primary - has working key)
    if (process.env.ANTHROPIC_AUTH_TOKEN || process.env.MINIMAX_API_KEY) return 'minimax';
    // Groq (free tier)
    if (process.env.GROQ_API_KEY) return 'groq';
    // OpenRouter (needs credits)
    if (process.env.OPENROUTER_API_KEY) return 'openrouter';
    // Gemini (quota exceeded)
    if (process.env.GEMINI_API_KEY) return 'gemini';
    // Last resort
    return 'minimax';
  }

  getSecondaryModel(primary) {
    const order = ['minimax', 'groq', 'openrouter', 'gemini'];
    const index = order.indexOf(primary);
    return order[index + 1] || 'minimax';
  }

  async callLLM(model, prompt, summary) {
    const config = this.models[model];
    if (!config) throw new Error(`Unknown model: ${model}`);
    const fullPrompt = `${prompt}\n\n${summary}`;
    console.log(`[TokenOptimizer] Calling ${model}...`);

    if (model === 'minimax') {
      return await this.callMiniMax(config, fullPrompt);
    } else if (model === 'openrouter') {
      return await this.callOpenRouter(config, fullPrompt);
    } else if (model === 'groq') {
      return await this.callGroq(config, fullPrompt);
    } else if (model === 'gemini') {
      return await this.callGemini(config, fullPrompt);
    }
  }

  async callMiniMax(config, prompt) {
    // Use Anthropic-compatible API format
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.key}`,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: config.modelId,
        max_tokens: 4000,
        messages: [{ role: 'user', content: prompt }]
      })
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[MiniMax] ${response.status}: ${text.substring(0, 200)}`);
      // Pass status + body so upstream fallback handler can detect 429 / quota / DNS
      const err = new Error(`MiniMax API error: ${response.status} - rate limit/quota detected: ${text.substring(0, 100)}`);
      err.status = response.status;
      err.body = text;
      err.isRateLimit = response.status === 429 || text.includes('rate_limit') || text.includes('usage limit');
      err.isDNS = response.status === 0 || text.includes('DNS') || text.includes('ENOTFOUND');
      throw err;
    }

    const data = await response.json();
    // Anthropic format: content is array of blocks - find text block (not thinking)
    const textBlock = data.content?.find(b => b.type === 'text');
    return textBlock?.text || '';
  }

  async callOpenRouter(config, prompt) {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.key}`,
        'Content-Type': 'application/json',
        ...require('../utils/runtime-targets').getOpenRouterHeaders('Agency OS - Token Optimizer')
      },
      body: JSON.stringify({
        model: config.modelId,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.5,
        max_tokens: 30
      })
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[OpenRouter] ${response.status}: ${text.substring(0, 200)}`);
      const error = new Error(`OpenRouter API error: ${response.status}`);
      error.status = response.status;
      throw error;
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || 'No response';
  }

  async callGroq(config, prompt) {
    const response = await fetch(config.url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${config.key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: config.modelId,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.5,
        max_tokens: 30
      })
    });

    if (!response.ok) {
      const text = await response.text();
      console.error(`[Groq] ${response.status}: ${text.substring(0, 200)}`);
      const error = new Error(`Groq API error: ${response.status}`);
      error.status = response.status;
      throw error;
    }

    const data = await response.json();
    return data.choices?.[0]?.message?.content || 'No response';
  }

  async callGemini(config, prompt) {
    const response = await fetch(
      `${config.url}?key=${config.key}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [{ text: prompt }]
          }]
        })
      }
    );

    if (!response.ok) {
      const text = await response.text();
      console.error(`[Gemini] ${response.status}: ${text.substring(0, 200)}`);
      const error = new Error(`Gemini API error: ${response.status}`);
      error.status = response.status;
      throw error;
    }

    const data = await response.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || 'No response';
  }

  estimateCost(model, responseTokens) {
    const costPerToken = this.models[model]?.cost || 0;
    return responseTokens * costPerToken;
  }

  async logRequest(requestId, prompt, data) {
    return new Promise((resolve) => {
      db.run(
        `INSERT INTO llm_calls (id, prompt_tokens, requested_at) 
         VALUES (?, ?, datetime('now'))`,
        [requestId, this.estimateTokens(prompt)],
        () => resolve()
      );
    });
  }

  async logHit(requestId, source, duration) {
    return new Promise((resolve) => {
      db.run(
        `UPDATE llm_calls SET source = ?, completed_at = datetime('now'), duration_ms = ? 
         WHERE id = ?`,
        [source, duration, requestId],
        () => resolve()
      );
    });
  }

  async logResult(requestId, metrics) {
    return new Promise((resolve) => {
      db.run(
        `UPDATE llm_calls SET 
          response_tokens = ?, 
          model = ?, 
          cost_usd = ?, 
          source = 'api',
          duration_ms = ?, 
          completed_at = datetime('now')
         WHERE id = ?`,
        [metrics.responseTokens, metrics.model, metrics.cost, metrics.duration, requestId],
        () => resolve()
      );
    });
  }

  async logFallback(requestId, primaryModel, secondaryModel) {
    return new Promise((resolve) => {
      db.run(
        `UPDATE llm_calls SET error = ? WHERE id = ?`,
        [`Fallback: ${primaryModel} → ${secondaryModel}`, requestId],
        () => resolve()
      );
    });
  }

  async logError(requestId, error, duration) {
    return new Promise((resolve) => {
      db.run(
        `UPDATE llm_calls SET 
          error = ?, 
          duration_ms = ?, 
          completed_at = datetime('now')
         WHERE id = ?`,
        [error.message, duration, requestId],
        () => resolve()
      );
    });
  }
}

// Convenience wrapper for legacy callers: optimizeRequest(prompt, data, label, options)
const _instance = new TokenOptimizer();
async function optimizeRequest(prompt, data = {}, label = '', options = {}) {
  try {
    const result = await _instance.ask(prompt, data, { label, ...options });
    return { prompt: result || '' };
  } catch (e) {
    console.warn(`[TokenOptimizer] optimizeRequest fallback for ${label}:`, e.message);
    return { prompt: _instance.compressPrompt(prompt) };
  }
}

module.exports = { TokenOptimizer, optimizeRequest };

// ============= TESTING =============
if (require.main === module) {
  (async () => {
    const optimizer = new TokenOptimizer();
    console.log('\n=== TOKEN OPTIMIZER v2 TEST ===\n');

    // Test 1: Compression
    const longPrompt = 'Please analyze this data about our advertising campaign performance and provide recommendations';
    const compressed = optimizer.compressPrompt(longPrompt);
    console.log(`Test 1: Compression`);
    console.log(`  Original: ${longPrompt.length} chars`);
    console.log(`  Compressed: ${compressed.length} chars`);
    console.log(`  Ratio: ${(longPrompt.length / compressed.length).toFixed(1)}x`);

    // Test 2: Data summarization
    const testData = {
      type: 'google_ads',
      spend: 1000000,
      conversions: 5,
      cpa: 200000
    };
    const summary = optimizer.summarizeData(testData);
    console.log(`\nTest 2: Data Summarization`);
    console.log(`  Summary: ${summary}`);

    // Test 3: Token estimation
    const tokens = optimizer.estimateTokens(compressed);
    console.log(`\nTest 3: Token Estimation`);
    console.log(`  Compressed tokens: ${tokens}`);

    // Test 4: Cache test
    console.log(`\nTest 4: Cache Test`);
    const cacheKey = optimizer.hashKey('test', 'data');
    await optimizer.setCache(cacheKey, 'cached response', 3600);
    const cached = await optimizer.getCache(cacheKey);
    console.log(`  Cached value: ${cached}`);

    // Test 5: Cost estimation
    console.log(`\nTest 5: Cost Estimation`);
    const cost1 = optimizer.estimateCost('openrouter', 500);
    const cost2 = optimizer.estimateCost('groq', 500);
    const cost3 = optimizer.estimateCost('gemini', 500);
    console.log(`  OpenRouter 500 tokens: $${cost1.toFixed(4)} (FREE)`);
    console.log(`  Groq 500 tokens: $${cost2.toFixed(4)} (FREE)`);
    console.log(`  Gemini 500 tokens: $${cost3.toFixed(4)}`);

    // Test 6: Model selection
    console.log(`\nTest 6: Model Selection`);
    const selectedModel = await optimizer.chooseModel();
    console.log(`  Selected model: ${selectedModel}`);

    console.log(`\n=== TESTS COMPLETE ===\n`);
    process.exit(0);
  })();
}
