'use strict';

const fs = require('fs');
const path = require('path');

const WORKSPACE_ROOT = process.env.OPENCLAW_WORKSPACE_ROOT || path.resolve(__dirname, '..', '..');
const DAILY_MEMORY_ROOT = path.join(WORKSPACE_ROOT, 'memory');
const MEMORY_CLIENTS_ROOT = path.join(DAILY_MEMORY_ROOT, 'clients');
const MEMORY_TIERING_ROOT = process.env.MEMORY_TIERING_ROOT || '/root/memory-tiering';
const SELF_EVOLVING_ROOT = process.env.SELF_EVOLVING_ROOT || '/root/self-evolving';

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
    return dirPath;
}

function getHotDir() {
    return path.join(MEMORY_TIERING_ROOT, 'HOT');
}

function getWarmDir() {
    return path.join(MEMORY_TIERING_ROOT, 'WARM');
}

function getColdDir() {
    return path.join(MEMORY_TIERING_ROOT, 'COLD');
}

function getSelfEvolvingRoot() {
    return SELF_EVOLVING_ROOT;
}

function getSelfEvolvingDailyDir() {
    return path.join(SELF_EVOLVING_ROOT, 'daily');
}

function getSelfEvolvingWeeklyDir() {
    return path.join(SELF_EVOLVING_ROOT, 'weekly');
}

function getSelfEvolvingPatternsDir() {
    return path.join(SELF_EVOLVING_ROOT, 'patterns');
}

function ensureCanonicalMemoryRoots() {
    [
        DAILY_MEMORY_ROOT,
        MEMORY_CLIENTS_ROOT,
        getHotDir(),
        getWarmDir(),
        getColdDir(),
        SELF_EVOLVING_ROOT,
        getSelfEvolvingDailyDir(),
        getSelfEvolvingWeeklyDir(),
        getSelfEvolvingPatternsDir(),
    ].forEach(ensureDir);
}

module.exports = {
    WORKSPACE_ROOT,
    DAILY_MEMORY_ROOT,
    MEMORY_CLIENTS_ROOT,
    MEMORY_TIERING_ROOT,
    SELF_EVOLVING_ROOT,
    ensureDir,
    ensureCanonicalMemoryRoots,
    getHotDir,
    getWarmDir,
    getColdDir,
    getSelfEvolvingRoot,
    getSelfEvolvingDailyDir,
    getSelfEvolvingWeeklyDir,
    getSelfEvolvingPatternsDir,
};