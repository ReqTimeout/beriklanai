// scripts/middleware/auto-context.js
const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const MEMORY_PATH = path.join(WORKSPACE, 'MEMORY.md');
const CLIENTS_DIR = path.join(WORKSPACE, 'memory', 'clients');
const DIGITAL_MARKETING_MEMORY_PATH = '/root/digital-marketing/memory.md';

function readTextIfExists(filePath, maxLen = 2000) {
    try {
        if (!fs.existsSync(filePath)) return '';
        return fs.readFileSync(filePath, 'utf8').slice(0, maxLen);
    } catch {
        return '';
    }
}

function normalizeSlug(value) {
    return String(value || '').replace(/[^a-zA-Z0-9.-]/g, '_');
}

function buildContextCandidates(contextName) {
    const raw = String(contextName || '').trim();
    if (!raw) return [];

    const withoutProtocol = raw.replace(/^https?:\/\//i, '');
    const hostOnly = withoutProtocol.split('/')[0] || withoutProtocol;
    const noWww = hostOnly.replace(/^www\./i, '');

    const variants = [
        raw,
        withoutProtocol,
        hostOnly,
        noWww,
        raw.toLowerCase(),
        hostOnly.toLowerCase(),
        noWww.toLowerCase(),
        raw.replace(/[^a-zA-Z0-9]/g, ''),
        hostOnly.replace(/[^a-zA-Z0-9]/g, ''),
        normalizeSlug(raw),
        normalizeSlug(hostOnly),
        normalizeSlug(noWww),
        normalizeSlug(raw).replace(/\./g, '_'),
        normalizeSlug(hostOnly).replace(/\./g, '_'),
        normalizeSlug(noWww).replace(/\./g, '_'),
    ];

    return [...new Set(variants.map((v) => String(v || '').trim()).filter(Boolean))];
}

function collectClientContext(contextName) {
    const parts = [];
    const candidates = buildContextCandidates(contextName);
    if (!fs.existsSync(CLIENTS_DIR) || candidates.length === 0) return parts;

    const seen = new Set();
    const pushFile = (filePath, maxLen = 2500) => {
        const key = path.resolve(filePath);
        if (seen.has(key)) return;
        const text = readTextIfExists(filePath, maxLen);
        if (!text) return;
        seen.add(key);
        parts.push(text);
    };

    const topEntries = fs.readdirSync(CLIENTS_DIR);

    for (const candidate of candidates) {
        // Common legacy flat files: <slug>_profile.md, <slug>_goals.md, <slug>_rag/
        pushFile(path.join(CLIENTS_DIR, `${candidate}_profile.md`), 2600);
        pushFile(path.join(CLIENTS_DIR, `${candidate}_goals.md`), 1800);

        const ragDir = path.join(CLIENTS_DIR, `${candidate}_rag`);
        if (fs.existsSync(ragDir)) {
            const ragFiles = fs.readdirSync(ragDir).filter((f) => f.endsWith('.md')).sort();
            for (const file of ragFiles.slice(0, 8)) {
                pushFile(path.join(ragDir, file), 1200);
            }
        }

        // Directory style context: <domain>/
        const dirStyle = path.join(CLIENTS_DIR, candidate);
        if (fs.existsSync(dirStyle) && fs.statSync(dirStyle).isDirectory()) {
            pushFile(path.join(dirStyle, 'profile.md'), 2600);
            pushFile(path.join(dirStyle, 'goals.md'), 1800);
            const nestedRagDir = path.join(dirStyle, 'rag');
            if (fs.existsSync(nestedRagDir) && fs.statSync(nestedRagDir).isDirectory()) {
                const ragFiles = fs.readdirSync(nestedRagDir).filter((f) => f.endsWith('.md')).sort();
                for (const file of ragFiles.slice(0, 8)) {
                    pushFile(path.join(nestedRagDir, file), 1200);
                }
            }
        }
    }

    // Fuzzy fallback for folders like https___www.foryoutour.co.id_rag
    for (const entry of topEntries) {
        const lowerEntry = String(entry || '').toLowerCase();
        const matched = candidates.some((c) => lowerEntry.includes(String(c || '').toLowerCase()));
        if (!matched) continue;

        const fullPath = path.join(CLIENTS_DIR, entry);
        try {
            const stat = fs.statSync(fullPath);
            if (stat.isFile() && /_(profile|goals)\.md$/i.test(entry)) {
                pushFile(fullPath, /_profile\.md$/i.test(entry) ? 2600 : 1800);
            }
            if (stat.isDirectory() && /_rag$/i.test(entry)) {
                const ragFiles = fs.readdirSync(fullPath).filter((f) => f.endsWith('.md')).sort();
                for (const file of ragFiles.slice(0, 8)) {
                    pushFile(path.join(fullPath, file), 1200);
                }
            }
        } catch {
            // ignore invalid entries
        }
    }

    return parts;
}

/**
 * Returns context for a given clientId/domain.
 * Priority: per-client profile + RAG files → fallback to global MEMORY.md
 * @param {string} contextName — client domain or client_id
 */
function getReleventContext(contextName) {
    try {
        const parts = [];

        parts.push(...collectClientContext(contextName));

        // Always append global memory as baseline (truncated)
        if (fs.existsSync(MEMORY_PATH)) {
            const global = fs.readFileSync(MEMORY_PATH, 'utf8').slice(0, 1500);
            parts.push(`\n--- MEMORY GLOBAL ---\n${global}`);
        }

        // Append digital-marketing memory to strengthen campaign context continuity.
        if (fs.existsSync(DIGITAL_MARKETING_MEMORY_PATH)) {
            const dmMemory = fs.readFileSync(DIGITAL_MARKETING_MEMORY_PATH, 'utf8').slice(0, 1500);
            parts.push(`\n--- DIGITAL MARKETING MEMORY ---\n${dmMemory}`);
        }

        return parts.join('\n').trim() || '';
    } catch (e) {
        console.error('[auto-context] Error reading context:', e.message);
        return '';
    }
}

module.exports = { getReleventContext };
