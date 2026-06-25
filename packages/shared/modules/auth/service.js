// filepath: backend/modules/auth/service.js
// Business logic for auth module.
// Phase 1 of master.md rebuild, slice 5.
// Wraps shared/auth/admin.js helpers + optional repository for audit logging.

const sharedAdmin = require('../../shared/auth/admin');
const repository = require('./repository');

function getClientIp(req) {
    // X-Forwarded-For is the standard reverse-proxy header.
    const fwd = String(req.get('X-Forwarded-For') || '').split(',')[0].trim();
    if (fwd) return fwd;
    return String(req.ip || req.socket?.remoteAddress || 'unknown');
}

async function login({ access_key, req, skipAudit = false }) {
    if (!sharedAdmin.validateAccessKey(access_key)) {
        if (!skipAudit && req) {
            // Best-effort audit; don't block login flow on audit failure.
            repository.recordLoginAttempt({
                ip: getClientIp(req),
                success: false,
                userAgent: req.get('User-Agent'),
            }).catch(() => null);
        }
        return {
            ok: false,
            error: { code: 'INVALID_CREDENTIALS', message: 'Admin access key tidak valid.' },
        };
    }
    const token = sharedAdmin.createAdminToken();
    if (!skipAudit && req) {
        repository.recordLoginAttempt({
            ip: getClientIp(req),
            success: true,
            userAgent: req.get('User-Agent'),
        }).catch(() => null);
    }
    return {
        ok: true,
        data: {
            success: true,
            message: 'Admin authenticated.',
            token,
            expiresInSeconds: sharedAdmin.TOKEN_TTL_SECONDS,
        },
    };
}

async function logout() {
    return {
        ok: true,
        data: { success: true, message: 'Admin session ended.' },
    };
}

async function status({ token }) {
    // If a token is provided in query (rare), use it; otherwise use the
    // token-extraction logic that reads cookie + X-Admin-Token header.
    const effective = token || null;
    const verified = effective
        ? sharedAdmin.verifyAdminToken(effective)
        : null;
    return {
        ok: true,
        data: {
            authenticated: Boolean(verified),
            // Only expose the role + exp from a verified token.
            role: verified?.role || null,
            expiresAt: verified?.exp
                ? new Date(verified.exp * 1000).toISOString()
                : null,
        },
    };
}

async function statusFromRequest(req) {
    const token = sharedAdmin.extractToken(req);
    const verified = sharedAdmin.verifyAdminToken(token);
    return {
        ok: true,
        data: {
            authenticated: Boolean(verified),
            role: verified?.role || null,
            expiresAt: verified?.exp
                ? new Date(verified.exp * 1000).toISOString()
                : null,
        },
    };
}

module.exports = {
    login,
    logout,
    status,
    statusFromRequest,
    getClientIp,
};
