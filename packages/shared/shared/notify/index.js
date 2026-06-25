// backend/shared/notify/index.js
// Phase 2 — Barrel re-export for shared/notify.
// Consumers should: const notify = require('./shared/notify').create({...}).
// This preserves DI: every component (queue, telegram, alert) is a factory.

'use strict';

const { makeQueue } = require('./queue');
const { makeTelegram } = require('./telegram');
const { makeAlert } = require('./alert');
const logger = require('../logger').logger;

const MODULE_VERSION = 'notify-1.0.0-phase2';

/**
 * Convenience factory: create a fully-wired notify stack.
 * @param {Object} opts
 * @param {Object} opts.db           - { run, all, get } (required)
 * @param {string} [opts.botToken]   - Telegram bot token (defaults to env)
 * @param {string} [opts.defaultChatId] - default chat for owner alerts
 * @returns {Object} { queue, telegram, alert, MODULE_VERSION }
 */
function create(opts = {}) {
    const loggerRef = opts.logger || logger;
    const queue = makeQueue({ run: opts.db.run, all: opts.db.all, get: opts.db.get });
    const telegram = makeTelegram({
        botToken: opts.botToken,
        logger: loggerRef,
    });
    const alert = makeAlert({
        db: opts.db,
        botToken: opts.botToken,
        defaultChatId: opts.defaultChatId,
        logger: loggerRef,
        cooldowns: opts.cooldowns || {},
        queueOnlyEvents: opts.queueOnlyEvents || new Set(),
        skipEvents: opts.skipEvents || new Set(),
    });
    return { queue, telegram, alert, MODULE_VERSION };
}

module.exports = {
    create,
    makeQueue,
    makeTelegram,
    makeAlert,
    MODULE_VERSION,
};
