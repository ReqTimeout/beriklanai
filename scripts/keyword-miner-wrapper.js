#!/usr/bin/env node
'use strict';

/**
 * keyword-miner-wrapper.js
 * Node.js wrapper for keyword_miner_v3.py (Python)
 * Integrates into Google Ads Division keyword intelligence flow
 *
 * Usage: node scripts/keyword-miner-wrapper.js [--mine-all] [--domain DOMAIN]
 */

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const { updateWorkerStatus } = require('./shared/worker-status');

const PYTHON_SCRIPT = '/root/keyword_miner_v3.py';
const WORKSPACE = '/root/.openclaw/workspace';

function execPython(args) {
    return new Promise((resolve, reject) => {
        const child = spawn('python3', [PYTHON_SCRIPT, ...args], {
            cwd: WORKSPACE,
            env: { ...process.env }
        });

        let stdout = '';
        let stderr = '';

        child.stdout.on('data', (data) => { stdout += data.toString(); });
        child.stderr.on('data', (data) => { stderr += data.toString(); });

        child.on('close', (code) => {
            if (code === 0) {
                resolve({ stdout, stderr });
            } else {
                reject(new Error(`Python script exited with code ${code}: ${stderr}`));
            }
        });

        child.on('error', (err) => reject(err));
    });
}

async function mineAllClients() {
    console.log('[KeywordMinerWrapper] Mining all clients via keyword_miner_v3.py...');
    const result = await execPython(['--mine-all']);
    return result.stdout;
}

async function mineClientDomain(domain) {
    console.log(`[KeywordMinerWrapper] Mining domain: ${domain}...`);
    const result = await execPython(['--domain', domain]);
    return result.stdout;
}

async function main() {
    const args = process.argv.slice(2);

    try {
        if (args.includes('--mine-all')) {
            const output = await mineAllClients();
            console.log(output);
            console.log('[KeywordMinerWrapper] Done.');
        } else if (args.includes('--domain')) {
            const domainIdx = args.indexOf('--domain');
            const domain = args[domainIdx + 1];
            if (!domain) throw new Error('--domain requires value');
            const output = await mineClientDomain(domain);
            console.log(output);
            console.log('[KeywordMinerWrapper] Done.');
        } else {
            console.log('Usage: node keyword-miner-wrapper.js [--mine-all] [--domain DOMAIN]');
            console.log('  --mine-all    Mine all configured clients');
            console.log('  --domain DOMAIN  Mine specific domain');
        }
    } catch (err) {
        console.error('[KeywordMinerWrapper] Error:', err.message);
        process.exit(1);
    }
}

module.exports = { mineAllClients, mineClientDomain };

if (require.main === module) {
    main()
        .then(async () => {
            await updateWorkerStatus('keyword-miner-wrapper', 'success').catch(() => {});
            process.exit(0);
        })
        .catch(async (err) => {
            await updateWorkerStatus('keyword-miner-wrapper', 'error', err.message).catch(() => {});
            process.exit(1);
        });
}
