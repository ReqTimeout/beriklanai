// backend/shared/logger/worker.js
// Phase 2 slice 6 — Helper for migrating workers (watchdog, analytics, etc.)
// from raw console.log to structured JSON logging while preserving file output.
//
// Usage:
//   const { createLogger } = require('../backend/shared/logger/worker');
//   const log = createLogger({
//       name: 'agency-os-watchdog',     // module label
//       file: '/root/logs/agency-watchdog.log',  // optional, file path
//   });
//   log('INFO: starting up');
//   log('ERROR: failed to restart agency-os');
//   log('CRITICAL: 5 crash-loops in 5min');
//
// The helper detects prefix and routes to the right level:
//   ERROR / CRITICAL → error
//   WARN / COOLDOWN / ALERT → warn
//   SUCCESS / INFO → info
//   DEBUG → debug
//   (default) → info

'use strict';

const fs = require('node:fs');
const path = require('node:path');

function detectLevel(msg) {
    if (typeof msg !== 'string') return 'info';
    if (/^ERROR:/.test(msg)) return 'error';
    if (/^CRITICAL:/.test(msg)) return 'error';
    if (/^WARN:/.test(msg)) return 'warn';
    if (/^COOLDOWN:/.test(msg)) return 'warn';
    if (/^ALERT:/.test(msg)) return 'warn';
    if (/^DEBUG:/.test(msg)) return 'debug';
    return 'info';
}

function stripPrefix(msg) {
    return String(msg).replace(/^(ERROR|CRITICAL|WARN|COOLDOWN|ALERT|SUCCESS|INFO|DEBUG):\s*/, '');
}

/**
 * Create a dual-write logger for a worker.
 *
 * @param {Object} opts
 * @param {string} opts.name - Module label (used for event name)
 * @param {string} [opts.file] - Optional file path (e.g. /root/logs/foo.log)
 * @param {Object} [opts.logger] - Injected structured logger (for tests)
 * @param {Object} [opts.fs] - Injected fs (for tests)
 * @returns {Function} log(msg)
 */
function createLogger({ name, file = null, logger = null, fs: fsInject = null } = {}) {
    if (!name) throw new Error('[logger.worker] name is required');

    // Lazy-load default logger so tests can mock it
    const _logger = logger;
    const _fs = fsInject || fs;

    return function log(msg) {
        const ts = new Date().toISOString();
        const line = `[${ts}] ${msg}\n`;

        // File write (best-effort)
        if (file) {
            try {
                _fs.appendFileSync(file, line);
            } catch (_) { /* swallow — file logging is non-critical */ }
        }

        // Console (legacy) — strip newlines
        // eslint-disable-next-line no-console
        console.log(line.trim());

        // Structured logger
        const level = detectLevel(msg);
        const cleaned = stripPrefix(msg);
        const ref = _logger || (() => {
            // eslint-disable-next-line global-require
            return require(path.join(__dirname, '..', 'logger')).logger;
        })();
        if (ref && typeof ref[level] === 'function') {
            ref[level](`worker.${name}.${level}`, { msg: cleaned });
        }
    };
}

module.exports = { createLogger, detectLevel, stripPrefix };
