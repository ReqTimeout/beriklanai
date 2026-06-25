'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const MEMORY_CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');

function normalizeClientDomain(rawDomain) {
    let value = String(rawDomain || '').trim().toLowerCase();
    if (!value) return '';

    value = value.replace(/^sc-domain:/i, '');
    value = value.replace(/^https?:\/\//i, '');
    value = value.replace(/^https?[_:.-]+/i, '');
    value = value.replace(/^https?www[._-]/i, 'www.');
    value = value.replace(/\/.*$/, '');
    value = value.replace(/_/g, '.');
    value = value.replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '');
    value = value.replace(/^www\./i, '');

    if (/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(value)) {
        return value;
    }

    try {
        const parsed = new URL(String(rawDomain || '').trim().match(/^[a-z][a-z0-9+.-]*:\/\//i)
            ? String(rawDomain || '').trim()
            : `https://${String(rawDomain || '').trim()}`);
        const host = String(parsed.hostname || '').replace(/^www\./i, '').toLowerCase();
        return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(host) ? host : '';
    } catch {
        return '';
    }
}

function buildCanonicalSiteUrl(rawDomain) {
    const host = normalizeClientDomain(rawDomain);
    return host ? `https://${host}` : '';
}

function toMemorySlug(rawDomain) {
    const host = normalizeClientDomain(rawDomain);
    const base = host || String(rawDomain || '').trim().toLowerCase();
    const slug = base.replace(/[^a-z0-9.-]/g, '_').replace(/^_+|_+$/g, '');
    return slug || 'client';
}

function normalizeGoogleAdsCustomerId(rawValue) {
    const digits = String(rawValue || '').replace(/[^0-9]/g, '');
    return digits || null;
}

function normalizeGa4PropertyId(rawValue) {
    const digits = String(rawValue || '')
        .trim()
        .replace(/^properties\//i, '')
        .replace(/[^0-9]/g, '');
    return digits || null;
}

function normalizeMetaAdAccountId(rawValue) {
    const value = String(rawValue || '').trim();
    return value || null;
}

function normalizeGscSiteUrl(rawValue) {
    const value = String(rawValue || '').trim();
    if (!value) return null;

    if (/^sc-domain:/i.test(value)) {
        const host = normalizeClientDomain(value.slice('sc-domain:'.length));
        return host ? `sc-domain:${host}` : null;
    }

    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && /^[a-z0-9.-]+$/i.test(value)) {
        const host = normalizeClientDomain(value);
        return host ? `sc-domain:${host}` : null;
    }

    try {
        const parsed = new URL(value);
        const protocol = /^https?$/i.test(parsed.protocol.replace(/:$/, '')) ? parsed.protocol : 'https:';
        const pathname = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '/';
        return `${protocol}//${parsed.host.toLowerCase()}${pathname.endsWith('/') ? pathname : `${pathname}/`}`;
    } catch {
        return null;
    }
}

function buildClientMemoryArtifacts(rawDomain) {
    const canonicalDomain = normalizeClientDomain(rawDomain);
    const slug = toMemorySlug(rawDomain);
    return {
        canonicalDomain,
        slug,
        profilePath: path.join(MEMORY_CLIENTS_DIR, `${slug}_profile.md`),
        goalsPath: path.join(MEMORY_CLIENTS_DIR, `${slug}_goals.md`),
        ragDir: path.join(MEMORY_CLIENTS_DIR, `${slug}_rag`),
        rawPath: path.join(MEMORY_CLIENTS_DIR, `${slug}_scraped_raw.txt`),
    };
}

function buildDomainCandidates(rawDomain) {
    const raw = String(rawDomain || '').trim();
    const canonical = normalizeClientDomain(raw);
    const slug = toMemorySlug(raw);
    const withoutProtocol = raw.replace(/^https?:\/\//i, '');
    const hostOnly = withoutProtocol.split('/')[0] || withoutProtocol;
    const noWww = hostOnly.replace(/^www\./i, '');

    return [...new Set([
        canonical,
        slug,
        raw,
        withoutProtocol,
        hostOnly,
        noWww,
        String(raw).toLowerCase(),
        String(hostOnly).toLowerCase(),
        String(noWww).toLowerCase(),
        String(raw).replace(/[^a-zA-Z0-9]/g, ''),
        String(hostOnly).replace(/[^a-zA-Z0-9]/g, ''),
        String(noWww).replace(/[^a-zA-Z0-9]/g, ''),
        String(raw).replace(/[^a-z0-9.-]/gi, '_'),
        String(hostOnly).replace(/[^a-z0-9.-]/gi, '_'),
        String(noWww).replace(/[^a-z0-9.-]/gi, '_'),
    ].map((item) => String(item || '').trim()).filter(Boolean))];
}

function normalizeStoredPath(rawPath) {
    const value = String(rawPath || '').trim();
    if (!value) return '';
    if (path.isAbsolute(value)) return value;
    return path.join(WORKSPACE, value.replace(/^\/+/, ''));
}

function firstExistingPath(candidates) {
    for (const candidate of candidates) {
        if (!candidate) continue;
        try {
            if (fs.existsSync(candidate)) return candidate;
        } catch {
            // ignore invalid candidates
        }
    }
    return '';
}

function resolveClientMemoryArtifacts(client = {}) {
    const artifacts = buildClientMemoryArtifacts(client.domain || client.nama || client.client_id || 'client');
    const candidates = buildDomainCandidates(client.domain || client.nama || client.client_id || 'client');

    const storedProfilePath = normalizeStoredPath(client.memory_path);
    const storedRagPath = normalizeStoredPath(client.rag_path);

    const profileCandidates = [artifacts.profilePath];
    const goalsCandidates = [artifacts.goalsPath];
    const ragCandidates = [artifacts.ragDir];

    for (const candidate of candidates) {
        profileCandidates.push(
            path.join(MEMORY_CLIENTS_DIR, `${candidate}_profile.md`),
            path.join(MEMORY_CLIENTS_DIR, `${candidate}.md`),
            path.join(MEMORY_CLIENTS_DIR, candidate, 'profile.md'),
        );
        goalsCandidates.push(
            path.join(MEMORY_CLIENTS_DIR, `${candidate}_goals.md`),
            path.join(MEMORY_CLIENTS_DIR, candidate, 'goals.md'),
        );
        ragCandidates.push(
            path.join(MEMORY_CLIENTS_DIR, `${candidate}_rag`),
            path.join(MEMORY_CLIENTS_DIR, candidate, 'rag'),
        );
    }

    if (storedProfilePath) {
        profileCandidates.push(storedProfilePath);
        goalsCandidates.push(
            storedProfilePath.replace(/_profile\.md$/i, '_goals.md'),
            storedProfilePath.replace(/\.md$/i, '_goals.md'),
        );
    }
    if (storedRagPath) {
        ragCandidates.push(storedRagPath);
    }

    return {
        canonicalDomain: artifacts.canonicalDomain,
        slug: artifacts.slug,
        profilePath: firstExistingPath(profileCandidates) || artifacts.profilePath,
        goalsPath: firstExistingPath(goalsCandidates) || artifacts.goalsPath,
        ragDir: firstExistingPath(ragCandidates) || artifacts.ragDir,
        rawPath: artifacts.rawPath,
    };
}

module.exports = {
    WORKSPACE,
    MEMORY_CLIENTS_DIR,
    normalizeClientDomain,
    buildCanonicalSiteUrl,
    toMemorySlug,
    normalizeGoogleAdsCustomerId,
    normalizeGa4PropertyId,
    normalizeGscSiteUrl,
    normalizeMetaAdAccountId,
    buildClientMemoryArtifacts,
    buildDomainCandidates,
    resolveClientMemoryArtifacts,
};