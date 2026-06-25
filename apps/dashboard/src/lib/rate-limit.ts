/**
 * Rate Limiter - Simple in-memory rate limiting for API endpoints
 * Usage: Apply as middleware in chat-server.js
 */

interface RateLimitStore {
  [key: string]: { count: number; resetTime: number };
}

const store: RateLimitStore = {};

export function rateLimit(options: {
  windowMs?: number;
  max?: number;
  message?: string;
} = {}) {
  const windowMs = options.windowMs || 60 * 1000; // 1 minute default
  const max = options.max || 100; // 100 requests per window
  const message = options.message || 'Too many requests, please try again later.';

  return function (req: any, res: any, next: Function) {
    const ip = req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${req.path}`;
    const now = Date.now();

    if (!store[key] || store[key].resetTime < now) {
      store[key] = { count: 1, resetTime: now + windowMs };
    } else {
      store[key].count++;
      if (store[key].count > max) {
        res.setHeader('Retry-After', Math.ceil((store[key].resetTime - now) / 1000));
        res.status(429).json({ error: message, retryAfter: Math.ceil((store[key].resetTime - now) / 1000) });
        return;
      }
    }

    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - store[key].count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(store[key].resetTime / 1000));

    // Cleanup expired entries periodically (every 100 requests)
    if (Math.random() < 0.01) {
      cleanup();
    }

    next();
  };
}

function cleanup() {
  const now = Date.now();
  Object.keys(store).forEach((key) => {
    if (store[key].resetTime < now) {
      delete store[key];
    }
  });
}

// Export store for monitoring/reset
export function getRateLimitStatus() {
  const now = Date.now();
  const active = Object.entries(store).filter(([, v]) => v.resetTime > now);
  return {
    activeEntries: active.length,
    totalEntries: Object.keys(store).length,
  };
}

export function resetRateLimit(key?: string) {
  if (key) {
    delete store[key];
  } else {
    Object.keys(store).forEach((k) => delete store[k]);
  }
}