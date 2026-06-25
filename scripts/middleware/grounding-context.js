const fs = require('fs');
const path = require('path');
const { getSelfEvolvingRoot } = require('../utils/memory-paths');

const CACHE_TTL_MS = 5 * 60 * 1000;
let cache = { expiresAt: 0, value: '' };

const GROUNDING_FILES = [
    path.resolve(__dirname, '..', '..', 'MEMORY.md'),
    path.resolve(__dirname, '..', '..', 'SOP-OPENCLAW.md'),
    path.resolve(__dirname, '..', '..', 'docs', 'openclaw-operator-guidelines.md'),
    path.join(getSelfEvolvingRoot(), 'memory.md'),
];

function compact(text) {
    return String(text || '')
        .replace(/\r/g, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function readSnippet(filePath, maxChars) {
    try {
        if (!fs.existsSync(filePath)) return '';
        const raw = fs.readFileSync(filePath, 'utf8');
        return compact(raw).slice(0, maxChars);
    } catch {
        return '';
    }
}

function getGroundingContext() {
    const now = Date.now();
    if (cache.expiresAt > now && cache.value) {
        return cache.value;
    }

    const parts = [];
    const snippets = [1600, 4000, 1200, 1200];
    for (let i = 0; i < GROUNDING_FILES.length; i++) {
        const snippet = readSnippet(GROUNDING_FILES[i], snippets[i]);
        if (snippet) {
            parts.push(`SOURCE ${i + 1}: ${path.basename(GROUNDING_FILES[i])}\n${snippet}`);
        }
    }

    cache = {
        expiresAt: now + CACHE_TTL_MS,
        value: parts.join('\n\n').slice(0, 7600),
    };
    return cache.value;
}

module.exports = { getGroundingContext };