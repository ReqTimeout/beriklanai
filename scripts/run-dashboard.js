const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sqlite3 = require('sqlite3').verbose();
const { generateClientData } = require('./generate-client-data');

try {
    require('dotenv').config({ path: '/root/.openclaw/workspace/.env', override: false });
} catch {}

const ROOT = '/root/.openclaw/workspace';
const DB_PATH = path.join(ROOT, 'agency.db');
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');
const CLIENTS_DIR = path.join(PUBLIC_DIR, 'clients');
const TEMPLATE_PATH = path.join(PUBLIC_DIR, 'client_template.html');

function resolveAccessKeySalt() {
    const configured = String(process.env.ACCESS_KEY_SALT || '').trim();
    if (configured) return configured;

    const adminSecret = String(process.env.ADMIN_TOKEN_SECRET || '').trim();
    if (adminSecret) {
        return crypto.createHash('sha256').update(`client-access-key-salt:${adminSecret}`).digest('hex');
    }

    throw new Error('Missing ACCESS_KEY_SALT. Set ACCESS_KEY_SALT or ADMIN_TOKEN_SECRET.');
}

const ACCESS_KEY_SALT = resolveAccessKeySalt();

function slugify(input) {
    return String(input || '')
        .toLowerCase()
        .replace(/https?:\/\//g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'client';
}

function hashAccessKey(accessKey) {
    return crypto
        .createHash('sha256')
        .update(`${ACCESS_KEY_SALT}:${String(accessKey || '').trim()}`)
        .digest('hex');
}

function writeJson(filePath, payload) {
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
}

function ensureDirs() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(CLIENTS_DIR, { recursive: true });
}

function buildClientHtml(template, slug) {
    return template.replace(/__CLIENT_SLUG__/g, slug);
}

async function updateAllDashboards() {
    ensureDirs();
    if (!fs.existsSync(TEMPLATE_PATH)) {
        throw new Error(`Missing template file: ${TEMPLATE_PATH}`);
    }

    const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');
    const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 5000);

    const all = (sql, params = []) => new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });

    try {
        const clients = await all(`SELECT * FROM clients WHERE status = 'active' ORDER BY nama ASC`);
        const summaries = [];

        for (const clientRow of clients) {
            const slug = slugify(clientRow.domain || clientRow.nama || clientRow.client_id);
            const payload = await generateClientData(clientRow, { slug });
            const accessKeyHash = hashAccessKey(clientRow.access_key);

            const publicPayload = {
                ...payload,
                accessKeyHash,
            };

            writeJson(path.join(DATA_DIR, `${slug}.json`), publicPayload);
            writeJson(path.join(DATA_DIR, `${clientRow.client_id}.json`), publicPayload);
            writeJson(path.join(DATA_DIR, `${clientRow.client_id}_public.json`), publicPayload);

            const html = buildClientHtml(template, slug);
            fs.writeFileSync(path.join(CLIENTS_DIR, `${slug}.html`), html);
            fs.writeFileSync(path.join(CLIENTS_DIR, `${clientRow.client_id}.html`), html);

            summaries.push({
                id: clientRow.client_id,
                slug,
                nama: clientRow.nama,
                domain: clientRow.domain,
                href: `/clients/${slug}.html`,
                status: payload.serviceContinuity.label,
                statusTone: payload.serviceContinuity.tone,
                generatedAt: payload.generatedAt,
            });
        }

        writeJson(path.join(DATA_DIR, 'dashboard.json'), {
            generatedAt: new Date().toISOString(),
            clients: summaries,
        });

        console.log(`Dashboards updated for ${summaries.length} client(s).`);
    } finally {
        db.close();
    }
}

module.exports = { updateAllDashboards };

if (require.main === module) {
    updateAllDashboards().catch((error) => {
        console.error('Dashboard generation failed:', error);
        process.exitCode = 1;
    });
}
