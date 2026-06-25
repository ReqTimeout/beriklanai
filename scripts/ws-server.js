/**
 * WebSocket Real-Time Server
 * Broadcasts events to connected admin/client dashboards
 * 
 * Subscriptions:
 *   - subscribe:dashboard → dashboard metrics updates
 *   - subscribe:workers → worker status changes
 *   - subscribe:queues → queue item updates
 *   - subscribe:notifications → alerts/notifications
 *   - subscribe:learning → learning pattern updates
 */

const WebSocket = require('ws');
const crypto = require('crypto');
const url = require('url');

let wss = null;
const clients = new Map(); // ws → { id, role, clientId, connectedAt, subscriptions: Set, lastPing }
const subscriptionChannels = new Map(); // channel → Set<ws>

// Supported subscription types
const SUBSCRIPTION_TYPES = new Set(['dashboard', 'workers', 'queues', 'notifications', 'learning', 'events']);
const PING_INTERVAL = 30000; // 30 seconds
const PING_TIMEOUT = 60000; // 60 seconds

/**
 * Attach WebSocket server to existing HTTP server
 */
function attachWebSocket(server) {
  wss = new WebSocket.Server({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const params = new url.URL(req.url, 'http://localhost').searchParams;
    const role = params.get('role') || 'viewer';
    const clientId = params.get('clientId') || null;
    const token = params.get('token') || (req.headers['sec-websocket-protocol'] || '').replace(/^bearer,\s*/i, '');
    const connId = crypto.randomBytes(8).toString('hex');

    // Auth gate (2026-06-15): require ADMIN_TOKEN env or matching session token
    // Default policy: localhost OR matching ADMIN_TOKEN/CHAT_ID accepted.
    // Open internet IPs require token=ADMIN_TOKEN.
    const remoteAddr = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const isLocal = ['127.0.0.1', '::1', '::ffff:127.0.0.1', 'localhost', ''].includes(remoteAddr);
    const expectedToken = process.env.ADMIN_TOKEN || process.env.OPENCLAW_WS_TOKEN || '';
    const tokenOk = expectedToken && token === expectedToken;
    if (!isLocal && !tokenOk) {
      console.warn(`[WS] Rejected unauth connection from ${remoteAddr} role=${role} clientId=${clientId}`);
      try { ws.send(JSON.stringify({ type: 'error', message: 'unauthorized', ts: Date.now() })); } catch (_) {}
      ws.close(4401, 'unauthorized');
      return;
    }

    const clientMeta = {
      id: connId,
      role,
      clientId,
      remoteAddr,
      authed: tokenOk || isLocal,
      connectedAt: new Date().toISOString(),
      subscriptions: new Set(),
      lastPing: Date.now(),
    };

    clients.set(ws, clientMeta);
    console.log(`[WS] Connected: ${connId} role=${role} clientId=${clientId} from=${remoteAddr} authed=${clientMeta.authed}`);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        clientMeta.lastPing = Date.now();

        switch (msg.type) {
          case 'ping':
            ws.send(JSON.stringify({ type: 'pong', ts: Date.now() }));
            break;

          case 'subscribe':
            handleSubscribe(ws, msg.channel, clientMeta);
            break;

          case 'unsubscribe':
            handleUnsubscribe(ws, msg.channel, clientMeta);
            break;

          default:
            // Ignore unknown message types
        }
      } catch (e) {
        console.error(`[WS] Message error from ${connId}:`, e.message);
      }
    });

    ws.on('close', () => {
      // Remove from all subscription channels
      for (const [channel, subscribers] of subscriptionChannels) {
        subscribers.delete(ws);
      }
      clients.delete(ws);
      console.log(`[WS] Disconnected: ${connId}`);
    });

    ws.on('error', (err) => {
      console.error(`[WS] Error from ${connId}:`, err.message);
      clients.delete(ws);
    });

    // Welcome message
    ws.send(JSON.stringify({
      type: 'connected',
      id: connId,
      ts: Date.now(),
      supportedChannels: Array.from(SUBSCRIPTION_TYPES),
    }));
  });

  // Start ping timer
  startPingInterval();

  console.log('[WS] WebSocket server attached on /ws');
  return wss;
}

/**
 * Handle subscription request
 */
function handleSubscribe(ws, channel, clientMeta) {
  if (!SUBSCRIPTION_TYPES.has(channel)) {
    ws.send(JSON.stringify({
      type: 'error',
      message: `Unknown channel: ${channel}`,
      ts: Date.now(),
    }));
    return;
  }

  clientMeta.subscriptions.add(channel);

  if (!subscriptionChannels.has(channel)) {
    subscriptionChannels.set(channel, new Set());
  }
  subscriptionChannels.get(channel).add(ws);

  ws.send(JSON.stringify({
    type: 'subscribed',
    channel,
    ts: Date.now(),
  }));

  console.log(`[WS] ${clientMeta.id} subscribed to ${channel}`);
}

/**
 * Handle unsubscription request
 */
function handleUnsubscribe(ws, channel, clientMeta) {
  clientMeta.subscriptions.delete(channel);

  if (subscriptionChannels.has(channel)) {
    subscriptionChannels.get(channel).delete(ws);
  }

  ws.send(JSON.stringify({
    type: 'unsubscribed',
    channel,
    ts: Date.now(),
  }));

  console.log(`[WS] ${clientMeta.id} unsubscribed from ${channel}`);
}

/**
 * Start periodic ping to detect dead connections
 */
function startPingInterval() {
  setInterval(() => {
    const now = Date.now();
    for (const [ws, meta] of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        if (now - meta.lastPing > PING_TIMEOUT) {
          console.log(`[WS] Closing unresponsive connection: ${meta.id}`);
          ws.close();
        } else {
          ws.send(JSON.stringify({ type: 'ping', ts: now }));
        }
      }
    }
  }, PING_INTERVAL);
}

/**
 * Broadcast event to subscribers of a specific channel
 * @param {string} channel - Channel name (dashboard, workers, queues, notifications, learning)
 * @param {object} data - Payload to broadcast
 * @param {object} options - { role, clientId } optional filters
 */
function broadcastToChannel(channel, data = {}, options = {}) {
  if (!wss || !subscriptionChannels.has(channel)) return;

  const message = JSON.stringify({
    type: 'update',
    channel,
    data,
    ts: Date.now(),
  });

  const subscribers = subscriptionChannels.get(channel);
  for (const ws of subscribers) {
    if (ws.readyState !== WebSocket.OPEN) continue;

    const meta = clients.get(ws);
    if (!meta) continue;

    // Apply optional filters
    if (options.role && meta.role !== options.role) continue;
    if (options.clientId && meta.clientId && meta.clientId !== options.clientId) continue;

    try {
      ws.send(message);
    } catch (err) {
      console.error(`[WS] Send error to ${meta.id}:`, err.message);
    }
  }
}

/**
 * Broadcast event to matching clients (legacy support)
 * @param {string} eventType - Event name
 * @param {object} data - Payload
 * @param {object} filter - { role, clientId } optional filters
 */
function broadcast(eventType, data = {}, filter = {}) {
  if (!wss) return;

  const message = JSON.stringify({ type: eventType, data, ts: Date.now() });

  for (const [ws, meta] of clients) {
    if (ws.readyState !== WebSocket.OPEN) continue;
    if (filter.role && meta.role !== filter.role) continue;
    if (filter.clientId && meta.clientId && meta.clientId !== filter.clientId) continue;

    try { ws.send(message); } catch { /* ignore send errors */ }
  }
}

/**
 * Get count of connected WebSocket clients
 */
function getConnectionCount() {
  if (!wss) return 0;
  let count = 0;
  for (const [ws] of clients) {
    if (ws.readyState === WebSocket.OPEN) count++;
  }
  return count;
}

/**
 * Get connection details
 */
function getConnections() {
  const result = [];
  for (const [ws, meta] of clients) {
    if (ws.readyState === WebSocket.OPEN) {
      result.push({
        ...meta,
        subscriptions: Array.from(meta.subscriptions),
      });
    }
  }
  return result;
}

/**
 * Get subscriber count for a channel
 */
function getChannelSubscriberCount(channel) {
  if (!subscriptionChannels.has(channel)) return 0;
  let count = 0;
  for (const ws of subscriptionChannels.get(channel)) {
    if (ws.readyState === WebSocket.OPEN) count++;
  }
  return count;
}

/**
 * Get all active channels and subscriber counts
 */
function getChannelStats() {
  const stats = {};
  for (const channel of SUBSCRIPTION_TYPES) {
    stats[channel] = getChannelSubscriberCount(channel);
  }
  return stats;
}

module.exports = {
  attachWebSocket,
  broadcast,
  broadcastToChannel,
  getConnectionCount,
  getConnections,
  getChannelSubscriberCount,
  getChannelStats,
  SUBSCRIPTION_TYPES,
};
