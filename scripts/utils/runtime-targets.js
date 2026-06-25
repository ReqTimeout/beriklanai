'use strict';

const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '..', '.env'), quiet: true });
dotenv.config({ path: '/root/.env', quiet: true });

const DEFAULT_DASHBOARD_BASE_URL = 'https://beriklan.co.id/beriklanos/dashboard';

function readEnv(names = []) {
    for (const name of names) {
        const value = String(process.env[name] || '').trim();
        if (value) return value;
    }
    return '';
}

function normalizeAbsoluteUrl(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    try {
        const parsed = new URL(value);
        return parsed.toString().replace(/\/$/, '');
    } catch {
        return '';
    }
}

function joinUrl(baseUrl, suffixPath) {
    const base = normalizeAbsoluteUrl(baseUrl);
    if (!base) return '';
    try {
        const url = new URL(base);
        url.pathname = `${url.pathname.replace(/\/$/, '')}${String(suffixPath || '')}`;
        url.search = '';
        url.hash = '';
        return url.toString().replace(/\/$/, '');
    } catch {
        return '';
    }
}

function getDashboardBaseUrl() {
    const explicit = normalizeAbsoluteUrl(readEnv([
        'CLIENT_DASHBOARD_BASE_URL',
        'DASHBOARD_BASE_URL',
    ]));
    if (explicit) return explicit;

    const appBase = normalizeAbsoluteUrl(readEnv([
        'AGENCY_WEB_BASE_URL',
        'APP_BASE_URL',
        'PUBLIC_BASE_URL',
        'BASE_URL',
    ]));
    if (appBase) {
        return joinUrl(appBase, '/beriklanos/dashboard') || DEFAULT_DASHBOARD_BASE_URL;
    }

    return DEFAULT_DASHBOARD_BASE_URL;
}

function getQueueApprovalUrl() {
    const explicit = normalizeAbsoluteUrl(readEnv([
        'QUEUE_APPROVAL_URL',
        'APPROVAL_QUEUE_URL',
        'QUEUES_URL',
    ]));
    if (explicit) return explicit;

    const appBase = normalizeAbsoluteUrl(readEnv([
        'AGENCY_WEB_BASE_URL',
        'APP_BASE_URL',
        'PUBLIC_BASE_URL',
        'BASE_URL',
        'NEXTAUTH_URL',
    ]));
    if (appBase) {
        try {
            const url = new URL(appBase);
            url.pathname = '/queues';
            url.search = '';
            url.hash = '';
            return url.toString().replace(/\/$/, '');
        } catch {
            // no-op
        }
    }

    const publicIp = readEnv([
        'SERVER_PUBLIC_IP',
        'PUBLIC_IP',
        'SERVER_IP',
    ]);
    if (publicIp) {
        const host = String(publicIp).trim().replace(/^https?:\/\//i, '').replace(/\/$/, '');
        const port = readEnv(['AGENCY_WEB_PORT']) || '3002';
        return `http://${host}:${port}/queues`;
    }

    try {
        const dashboardUrl = new URL(getDashboardBaseUrl());
        dashboardUrl.pathname = '/queues';
        dashboardUrl.search = '';
        dashboardUrl.hash = '';
        return dashboardUrl.toString().replace(/\/$/, '');
    } catch {
        return 'http://5.189.151.218:3002/queues';
    }
}

function getDashboardUrlForClient(clientOrId = null, explicitUrl = '') {
    const explicit = normalizeAbsoluteUrl(explicitUrl);
    const base = explicit || getDashboardBaseUrl();
    const clientId = typeof clientOrId === 'string'
        ? String(clientOrId || '').trim()
        : String(clientOrId?.client_id || clientOrId?.id || '').trim();

    if (!clientId) return base;

    try {
        const url = new URL(base);
        url.searchParams.set('client_id', clientId);
        return url.toString().replace(/\/$/, '');
    } catch {
        const encoded = encodeURIComponent(clientId);
        if (/[?&]client_id=/.test(base)) {
            return base.replace(/([?&])client_id=[^&]*/i, `$1client_id=${encoded}`);
        }
        const delimiter = base.includes('?') ? '&' : '?';
        return `${base}${delimiter}client_id=${encoded}`;
    }
}

function getOwnerTelegramChatId() {
    return readEnv([
        'TELEGRAM_ADMIN_CHAT_ID',
        'TELEGRAM_CHAT_ID',
        'TELEGRAM_CHAT',
        'TELEGRAM_DEFAULT_CHAT_ID',
    ]);
}

function getOpenRouterReferer() {
    const explicit = normalizeAbsoluteUrl(readEnv([
        'OPENROUTER_HTTP_REFERER',
        'OPENROUTER_REFERER',
    ]));
    if (explicit) return explicit;

    try {
        const dashboardUrl = new URL(getDashboardBaseUrl());
        return `${dashboardUrl.protocol}//${dashboardUrl.host}`;
    } catch {
        return 'https://beriklan.co.id';
    }
}

function getOpenRouterAppName(fallbackTitle = 'Agency OS') {
    return readEnv([
        'OPENROUTER_APP_NAME',
        'OPENROUTER_TITLE',
    ]) || String(fallbackTitle || 'Agency OS');
}

function getOpenRouterHeaders(fallbackTitle = 'Agency OS') {
    return {
        'HTTP-Referer': getOpenRouterReferer(),
        'X-Title': getOpenRouterAppName(fallbackTitle),
    };
}

module.exports = {
    getDashboardBaseUrl,
    getDashboardUrlForClient,
    getQueueApprovalUrl,
    getOwnerTelegramChatId,
    getOpenRouterReferer,
    getOpenRouterAppName,
    getOpenRouterHeaders,
};