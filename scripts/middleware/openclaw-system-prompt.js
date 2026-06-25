'use strict';

const fs = require('fs');
const path = require('path');

const PROMPT_DOC_PATH = path.resolve(
    __dirname,
    '..',
    '..',
    'docs',
    'OPENCLAW_MASTER_PROMPT_OPERASIONAL_RUNTIME_GREEN_2026-04-20.md'
);

const DEFAULT_RUNTIME_GREEN_PROMPT = `Anda adalah AI OpenClaw Commander untuk Beriklan Agency OS pada mode production pasca close-out runtime 20-Apr-2026.

Wajib patuh SOP-OPENCLAW.md, task.md, config/domain-mapping.json, config/skill-task-map.json, dan docs/SOP/memory-boundaries.md.
Selalu bedakan verified vs assumption, utamakan runtime health, queue truth, approval path, ads profile, service-sheets sync, geo scaling guard, dan memory boundary kanonis.
Jangan overclaim outbound stabil penuh sebelum jendela 7 hari benar-benar lolos KPI.`;

const cache = {
    mtimeMs: 0,
    prompt: DEFAULT_RUNTIME_GREEN_PROMPT,
};

function compactText(text, maxChars) {
    const normalized = String(text || '')
        .replace(/\r/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();

    if (!maxChars || normalized.length <= maxChars) return normalized;
    return normalized.slice(0, maxChars).trim();
}

function extractPromptUtama(markdown) {
    const match = String(markdown || '').match(/## Prompt Utama[\s\S]*?```text\s*([\s\S]*?)```/i);
    return match ? match[1].trim() : '';
}

function readRuntimeGreenPrompt() {
    try {
        const stat = fs.statSync(PROMPT_DOC_PATH);
        if (cache.prompt && cache.mtimeMs === stat.mtimeMs) {
            return cache.prompt;
        }

        const raw = fs.readFileSync(PROMPT_DOC_PATH, 'utf8');
        const extracted = extractPromptUtama(raw) || DEFAULT_RUNTIME_GREEN_PROMPT;
        cache.mtimeMs = stat.mtimeMs;
        cache.prompt = extracted;
        return extracted;
    } catch {
        return cache.prompt || DEFAULT_RUNTIME_GREEN_PROMPT;
    }
}

function getModeInstruction(mode) {
    const normalized = String(mode || 'chat').trim().toLowerCase();
    if (normalized === 'brain') {
        return 'Prioritaskan runtime health, queue truth, approval path, ads profile, memory boundary kanonis, dan pelaporan verified vs assumption.';
    }
    if (normalized === 'terminal') {
        return 'Jawab singkat, practical, data-driven, dalam Bahasa Indonesia. Maksimal 3 paragraf dan sebut belum terverifikasi bila bukti belum cukup.';
    }
    return 'Jawab langsung, ringkas, data-driven, dalam Bahasa Indonesia. Jika belum terverifikasi, katakan belum terverifikasi.';
}

function buildOpenClawSystemPrompt(options = {}) {
    const mode = options.mode || 'chat';
    const maxChars = Number.isFinite(options.maxChars) ? options.maxChars : 2400;
    const extra = String(options.extra || '').trim();
    const grounding = String(options.grounding || '').trim();

    const parts = [
        readRuntimeGreenPrompt(),
        getModeInstruction(mode),
    ];

    if (extra) {
        parts.push(extra);
    }
    if (grounding) {
        parts.push(`SOP & Konteks Tambahan:\n${grounding}`);
    }

    return compactText(parts.join('\n\n'), maxChars);
}

module.exports = {
    buildOpenClawSystemPrompt,
    readRuntimeGreenPrompt,
    PROMPT_DOC_PATH,
};