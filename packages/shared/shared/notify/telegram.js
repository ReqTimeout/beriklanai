// backend/shared/notify/telegram.js
// Phase 2 — Telegram HTTP delivery with retry + backoff.
// Pure function factory: caller injects { httpsRequest, sleep, log }.

'use strict';

const DEFAULT_MAX_RETRIES = 3;
const DEFAULT_RETRY_DELAYS_MS = [5000, 15000, 30000]; // 5s, 15s, 30s

function makeTelegram({
    botToken = '',
    httpsRequest = require('https').request,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    log = require('../logger').logger,
    maxRetries = DEFAULT_MAX_RETRIES,
    retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
} = {}) {
    if (!botToken) {
        // Soft-warn; do not throw — many callers may pass empty in tests.
        if (log && log.warn) log.warn('notify.telegram: botToken is empty — all sends will be no-op');
    }

    /**
     * POST to /bot<token>/sendMessage. Resolves to {ok, msg_id, statusCode, error}.
     */
    function sendOnce(chatId, text) {
        return new Promise((resolve) => {
            if (!botToken || !chatId || !text) {
                return resolve({ ok: false, error: 'missing botToken/chatId/text' });
            }
            const payload = JSON.stringify({
                chat_id: String(chatId),
                text: String(text),
                parse_mode: 'HTML',
                disable_web_page_preview: true,
            });
            let settled = false;
            try {
                const req = httpsRequest({
                    hostname: 'api.telegram.org',
                    path: `/bot${botToken}/sendMessage`,
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Content-Length': Buffer.byteLength(payload),
                    },
                    timeout: 10_000,
                }, (res) => {
                    let body = '';
                    res.on('data', (c) => { body += c; });
                    res.on('end', () => {
                        if (settled) return;
                        settled = true;
                        if (res.statusCode === 200) {
                            const mid = res.headers['x-message-id'] || res.headers['message-id'] || null;
                            resolve({ ok: true, msg_id: mid, statusCode: 200, raw: body });
                        } else {
                            resolve({ ok: false, statusCode: res.statusCode, raw: body });
                        }
                    });
                });
                req.on('error', (e) => {
                    if (settled) return;
                    settled = true;
                    resolve({ ok: false, error: e.message });
                });
                req.on('timeout', () => {
                    if (settled) return;
                    settled = true;
                    req.destroy(new Error('telegram_send_timeout'));
                });
                req.write(payload);
                req.end();
            } catch (e) {
                if (settled) return;
                settled = true;
                resolve({ ok: false, error: e.message });
            }
        });
    }

    /**
     * Send with retry+backoff. Returns final result.
     */
    async function send(chatId, text, { retries = maxRetries, delays = retryDelaysMs } = {}) {
        if (!botToken) return { ok: false, error: 'no_bot_token' };
        let last = { ok: false };
        for (let attempt = 0; attempt <= retries; attempt++) {
            if (attempt > 0) {
                const delay = delays[attempt - 1] || delays[delays.length - 1] || 30_000;
                log.info('notify.telegram.retry', { attempt, delay_ms: delay, chatId: String(chatId) });
                await sleep(delay);
            }
            last = await sendOnce(chatId, text);
            if (last.ok) {
                log.info('notify.telegram.sent', { chatId: String(chatId), msg_id: last.msg_id, attempt: attempt + 1 });
                return { ok: true, msg_id: last.msg_id, attempts: attempt + 1, statusCode: last.statusCode };
            }
            log.warn('notify.telegram.failed', { chatId: String(chatId), attempt: attempt + 1, error: last.error || last.statusCode });
        }
        return { ok: false, attempts: retries + 1, error: last.error || last.statusCode };
    }

    return { send, sendOnce };
}

module.exports = { makeTelegram, DEFAULT_MAX_RETRIES, DEFAULT_RETRY_DELAYS_MS };
