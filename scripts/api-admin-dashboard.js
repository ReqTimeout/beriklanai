/**
 * ADMIN DASHBOARD API
 * 
 * File: /scripts/api-admin-dashboard.js
 * 
 * Endpoints:
 * - GET /api/admin/dashboard (main stats)
 * - GET /api/admin/clients (list clients)
 * - GET /api/admin/client/:id (client details)
 * - GET /api/admin/logs (system logs)
 * - POST /api/admin/action/:action (trigger actions)
 */

require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();

const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const app = express();

const LEGACY_ADMIN_TOKEN = String(process.env.ADMIN_TOKEN || '').trim();
const ADMIN_TOKEN_SECRET = String(process.env.ADMIN_TOKEN_SECRET || '').trim();

if (!LEGACY_ADMIN_TOKEN && !ADMIN_TOKEN_SECRET) {
  throw new Error('FATAL: ADMIN_TOKEN or ADMIN_TOKEN_SECRET must be set.');
}

function base64UrlDecode(value) {
  const normalized = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4;
  const padded = padding ? normalized + '='.repeat(4 - padding) : normalized;
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signAdminPayload(encodedPayload) {
  if (!ADMIN_TOKEN_SECRET) return '';
  return crypto.createHmac('sha256', ADMIN_TOKEN_SECRET).update(encodedPayload).digest('hex');
}

function verifyAdminToken(token) {
  const raw = String(token || '').trim();
  if (!raw.includes('.') || !ADMIN_TOKEN_SECRET) return null;

  const [encodedPayload, signature] = raw.split('.');
  if (!encodedPayload || !signature) return null;
  if (signAdminPayload(encodedPayload) !== signature) return null;

  try {
    const payload = JSON.parse(base64UrlDecode(encodedPayload));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
    if (payload.role !== 'admin') return null;
    return payload;
  } catch {
    return null;
  }
}

function isAuthorizedAdminToken(token) {
  const raw = String(token || '').trim();
  if (!raw) return false;
  if (LEGACY_ADMIN_TOKEN && raw === LEGACY_ADMIN_TOKEN) return true;
  return Boolean(verifyAdminToken(raw));
}

app.use(express.json());

// Middleware: Admin auth
app.use((req, res, next) => {
  const token = req.headers['x-admin-token'] || req.query.token;

  if (!isAuthorizedAdminToken(token)) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
});

// ============= API ENDPOINTS =============

/**
 * GET /api/admin/dashboard
 * Main dashboard stats
 */
app.get('/api/admin/dashboard', async (req, res) => {
  try {
    const system = await getSystemStatus();
    const clients = await getClientsOverview();
    const llm = await getLLMMetrics();
    const queue = await getQueueMetrics();
    const alerts = await getRecentAlerts(5);
    const clientsList = await getClientsList();

    res.json({
      timestamp: new Date().toISOString(),
      system,
      clients,
      llm,
      queue,
      alerts,
      clientsList
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/admin/clients
 * List all clients with scores
 */
app.get('/api/admin/clients', async (req, res) => {
  try {
    const clients = await getClientsList();
    res.json({ clients });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/admin/client/:id
 * Client details
 */
app.get('/api/admin/client/:id', async (req, res) => {
  try {
    const client = await getClientDetails(req.params.id);
    if (!client) {
      return res.status(404).json({ error: 'Client not found' });
    }
    
    const scores = await getClientScores(req.params.id);
    const strategies = await getClientStrategies(req.params.id);
    const alerts = await getClientAlerts(req.params.id, 20);

    res.json({
      client,
      scores,
      strategies,
      alerts
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/admin/logs
 * System logs/events
 */
app.get('/api/admin/logs', async (req, res) => {
  try {
    const limit = parseInt(req.query.limit) || 50;
    const severity = req.query.severity;
    const component = req.query.component;

    let query = 'SELECT * FROM watchdog_events WHERE 1=1';
    const params = [];

    if (severity) {
      query += ' AND severity = ?';
      params.push(severity);
    }
    if (component) {
      query += ' AND component = ?';
      params.push(component);
    }

    query += ' ORDER BY created_at DESC LIMIT ?';
    params.push(limit);

    const logs = await queryAsync(query, params);
    res.json({ logs, count: logs.length });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/admin/action/:action
 * Trigger actions
 */
app.post('/api/admin/action/:action', async (req, res) => {
  const { action } = req.params;
  const { clientId, params: actionParams } = req.body;

  try {
    let result;

    switch (action) {
      case 'score':
        result = await triggerScoring(clientId);
        break;
      case 'strategy':
        result = await triggerStrategy(clientId);
        break;
      case 'test':
        result = await runTestWorkflow(clientId);
        break;
      case 'sync':
        result = await syncClientData(clientId);
        break;
      default:
        return res.status(400).json({ error: 'Unknown action' });
    }

    res.json({ status: 'success', result });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ============= HELPER FUNCTIONS =============

function queryAsync(query, params = []) {
  return new Promise((resolve, reject) => {
    db.all(query, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

function getAsync(query, params = []) {
  return new Promise((resolve, reject) => {
    db.get(query, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

async function getSystemStatus() {
  return {
    apiStatus: '🟢 Ready',
    uptime: Math.floor(process.uptime() / 60) + ' min',
    database: 'Connected',
    lastCheck: new Date().toISOString()
  };
}

async function getClientsOverview() {
  const total = await getAsync('SELECT COUNT(*) as count FROM clients');
  const active = await getAsync("SELECT COUNT(*) as count FROM clients WHERE status = 'active'");
  const avgScore = await getAsync('SELECT AVG(overall_score) as avg FROM clients');

  return {
    total: total?.count || 0,
    active: active?.count || 0,
    avgScore: avgScore?.avg || 0
  };
}

async function getLLMMetrics() {
  const metrics = await getAsync(
    `SELECT 
      COUNT(*) as calls,
      SUM(cost_usd) as cost,
      COUNT(CASE WHEN source = 'cache' THEN 1 END) as cacheHits
     FROM llm_calls 
     WHERE requested_at > datetime('now', '-1 hour')`
  );

  const calls = metrics?.calls || 0;
  const cacheHits = metrics?.cacheHits || 0;

  return {
    cost: metrics?.cost || 0,
    calls,
    cacheHits,
    cacheHitRate: calls > 0 ? cacheHits / calls : 0
  };
}

async function getQueueMetrics() {
  const metrics = await getAsync(
    `SELECT processed, cached, errors FROM queue_stats 
     WHERE logged_at > datetime('now', '-1 hour')
     ORDER BY logged_at DESC LIMIT 1`
  );

  return {
    processed: metrics?.processed || 0,
    cached: metrics?.cached || 0,
    errors: metrics?.errors || 0
  };
}

async function getRecentAlerts(limit = 5) {
  const alerts = await queryAsync(
    `SELECT component, severity, message FROM watchdog_events 
     WHERE event_type = 'alert'
     ORDER BY created_at DESC LIMIT ?`,
    [limit]
  );

  return alerts;
}

async function getClientsList() {
  const clients = await queryAsync(
    `SELECT id, name, status, overall_score, created_at FROM clients 
     ORDER BY overall_score DESC`
  );

  return clients.map(c => {
    // In real system, would fetch individual scores
    return {
      id: c.id,
      name: c.name,
      status: c.status,
      overall: c.overall_score || 0,
      seo: Math.random() * 100,        // Mock
      ads: Math.random() * 100,        // Mock
      meta: Math.random() * 100,       // Mock
      analytics: Math.random() * 100,  // Mock
      bi: Math.random() * 100          // Mock
    };
  });
}

async function getClientDetails(clientId) {
  return await getAsync('SELECT * FROM clients WHERE id = ?', [clientId]);
}

async function getClientScores(clientId) {
  const scores = await getAsync(
    `SELECT seo_score, google_ads_score, meta_ads_score, analytics_score, bi_score, overall_score
     FROM division_scores 
     WHERE client_id = ? 
     ORDER BY created_at DESC LIMIT 1`,
    [clientId]
  );

  return scores || {
    seo: 0, googleAds: 0, metaAds: 0, analytics: 0, bi: 0, overall: 0
  };
}

async function getClientStrategies(clientId) {
  return await queryAsync(
    `SELECT * FROM client_strategies WHERE client_id = ? ORDER BY generated_at DESC LIMIT 5`,
    [clientId]
  );
}

async function getClientAlerts(clientId, limit = 20) {
  return await queryAsync(
    `SELECT * FROM watchdog_events 
     WHERE data_json LIKE ? 
     ORDER BY created_at DESC LIMIT ?`,
    [`%${clientId}%`, limit]
  );
}

async function triggerScoring(clientId) {
  // In Phase B, would trigger subagent
  return {
    status: 'triggered',
    clientId,
    message: 'Scoring in progress...'
  };
}

async function triggerStrategy(clientId) {
  // In Phase B, would trigger subagent
  return {
    status: 'triggered',
    clientId,
    message: 'Strategy generation in progress...'
  };
}

async function runTestWorkflow(clientId) {
  return {
    status: 'running',
    steps: [
      'Gathering data',
      'Calculating scores',
      'Generating strategy',
      'Validating results',
      'Storing to database'
    ],
    message: 'Full workflow test started'
  };
}

async function syncClientData(clientId) {
  return {
    status: 'started',
    clientId,
    message: 'Data sync in progress...',
    eta: '5-10 minutes'
  };
}

// ============= SERVER =============

const PORT = process.env.ADMIN_API_PORT || 3001;

app.listen(PORT, () => {
  console.log(`\n🔐 Admin Dashboard API running on port ${PORT}`);
  console.log(`   http://localhost:${PORT}/api/admin/dashboard`);
  console.log(`\n⚠️  Remember to set ADMIN_TOKEN in .env for production!\n`);
});

module.exports = { app };
