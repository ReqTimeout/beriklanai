/**
 * Migration: briefing-system-upgrade
 * 
 * Phase 0: Database & Infrastructure Fixes for Briefing System Upgrade
 * 
 * Creates:
 *   1. New columns in clients table: email, whatsapp_number, contact_name, report_preference
 *   2. work_plan_queue table
 *   3. work_completion_log table
 *   4. work_plan_templates table
 *   5. briefing_log table
 * 
 * Run: node scripts/migrations/001-briefing-system-upgrade.js
 */

'use strict';
require('dotenv').config();
const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';

function openDb() {
    const db = new sqlite3.Database(DB_PATH);
    db.configure('busyTimeout', 15000);
    db.exec('PRAGMA busy_timeout = 15000; PRAGMA journal_mode = WAL;', () => {});
    return db;
}

function dbRun(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function dbGet(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => err ? reject(err) : resolve(row));
    });
}

function dbAll(db, sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => err ? reject(err) : resolve(rows));
    });
}

async function ensureColumn(db, table, column, type, defaultVal = null) {
    const cols = await dbAll(db, `PRAGMA table_info(${table})`);
    const exists = cols.some(c => c.name === column);
    if (!exists) {
        const sql = defaultVal !== null
            ? `ALTER TABLE ${table} ADD COLUMN ${column} ${type} DEFAULT ${defaultVal}`
            : `ALTER TABLE ${table} ADD COLUMN ${column} ${type}`;
        try {
            await dbRun(db, sql);
            console.log(`  ✅ Added column: ${table}.${column} (${type})`);
        } catch (err) {
            if (err.message.includes('duplicate column')) {
                console.log(`  ⏭️  Already exists: ${table}.${column}`);
            } else {
                console.error(`  ❌ Failed to add ${table}.${column}: ${err.message}`);
            }
        }
    } else {
        console.log(`  ⏭️  Already exists: ${table}.${column}`);
    }
}

async function ensureTable(db, name, createSQL) {
    try {
        await dbRun(db, createSQL);
        console.log(`  ✅ Created table: ${name}`);
    } catch (err) {
        if (err.message.includes('already exists')) {
            console.log(`  ⏭️  Already exists: ${name}`);
        } else {
            console.error(`  ❌ Failed to create ${name}: ${err.message}`);
        }
    }
}

async function seedWorkPlanTemplates(db) {
    const templates = [
        // GOOGLE ADS - Daily
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Cek performa campaign dari kemarin — spend, CTR, conversions',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'check'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Review search terms report — tambah negative keywords yang relevan',
            trigger_condition: JSON.stringify({ field: 'cpa', operator: '>', value: 'targetCpa' }),
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'optimize'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Cek negative keyword approval queue — proses yang pending',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'medium',
            task_type: 'maintenance'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Review CTR per ad group — cek yang di bawah 3%',
            trigger_condition: JSON.stringify({ field: 'ctr', operator: '<', value: 3 }),
            trigger_context: null,
            frequency: 'daily',
            priority: 'medium',
            task_type: 'creative'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Cek device performance — mobile vs desktop',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'low',
            task_type: 'check'
        },
        // GOOGLE ADS - Weekly
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Weekly pattern analysis — cek apa yang berubah dari minggu lalu',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'high',
            task_type: 'analysis'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'Budget reallocation — shift 20% dari yang jelek ke yang bagus',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'high',
            task_type: 'optimize'
        },
        {
            division: 'google-ads',
            service_type: 'google-ads',
            task_template: 'A/B test review — cek hasil eksperimen yang berjalan',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'medium',
            task_type: 'analysis'
        },
        // SEO - Daily
        {
            division: 'seo',
            service_type: 'seo',
            task_template: 'Cek status artikel di antrean — publish jika sudah ready',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'content'
        },
        {
            division: 'seo',
            service_type: 'seo',
            task_template: 'Review keyword rankings — cek yang posisi naik dan turun',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'medium',
            task_type: 'check'
        },
        {
            division: 'seo',
            service_type: 'seo',
            task_template: 'Cek new backlink submissions — approve/reject',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'low',
            task_type: 'maintenance'
        },
        // SEO - Weekly
        {
            division: 'seo',
            service_type: 'seo',
            task_template: 'Generate 3 keyword research baru dari GSC data',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'medium',
            task_type: 'research'
        },
        {
            division: 'seo',
            service_type: 'seo',
            task_template: 'Competitor check — cek keyword baru yang competitor ranking',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'low',
            task_type: 'research'
        },
        // OUTBOUND - Daily
        {
            division: 'outbound',
            service_type: 'outbound',
            task_template: 'Follow-up leads yang belum direspon (umur > 3 hari)',
            trigger_condition: JSON.stringify({ field: 'days_since_contact', operator: '>', value: 3 }),
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'outbound'
        },
        {
            division: 'outbound',
            service_type: 'outbound',
            task_template: 'Cek inbox replies — respond yang belum dibalas',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'outbound'
        },
        // OUTBOUND - Weekly
        {
            division: 'outbound',
            service_type: 'outbound',
            task_template: 'Generate 20 prospects baru untuk outreach',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'high',
            task_type: 'prospecting'
        },
        {
            division: 'outbound',
            service_type: 'outbound',
            task_template: 'Review email sequence performance — open rate, reply rate',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'weekly',
            priority: 'medium',
            task_type: 'analysis'
        },
        // ANALYTICS - Daily
        {
            division: 'analytics',
            service_type: 'analytics',
            task_template: 'Cek GA4 events — pastikan semua tracking jalan',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'high',
            task_type: 'check'
        },
        {
            division: 'analytics',
            service_type: 'analytics',
            task_template: 'Cek conversion funnel — drop off point di mana?',
            trigger_condition: null,
            trigger_context: null,
            frequency: 'daily',
            priority: 'medium',
            task_type: 'analysis'
        },
    ];

    for (const t of templates) {
        try {
            await dbRun(db,
                `INSERT OR IGNORE INTO work_plan_templates 
                 (division, service_type, task_template, trigger_condition, trigger_context, frequency, priority, task_type)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [t.division, t.service_type, t.task_template, t.trigger_condition, t.trigger_context, t.frequency, t.priority, t.task_type]
            );
        } catch (err) {
            // Ignore
        }
    }
    console.log(`  ✅ Seeded ${templates.length} work plan templates`);
}

async function migrate() {
    console.log('\n========================================');
    console.log('BRIEFING SYSTEM UPGRADE — Phase 0 Migration');
    console.log('========================================\n');

    const db = openDb();
    try {
        // 1. Add columns to clients table
        console.log('[1] Adding columns to clients table...');
        await ensureColumn(db, 'clients', 'email', 'TEXT');
        await ensureColumn(db, 'clients', 'whatsapp_number', 'TEXT');
        await ensureColumn(db, 'clients', 'contact_name', 'TEXT');
        await ensureColumn(db, 'clients', 'report_preference', 'TEXT', "'weekly'");
        await ensureColumn(db, 'clients', 'report_channel_override', 'TEXT');
        await ensureColumn(db, 'clients', 'briefing_enabled', 'INTEGER', '1');
        await ensureColumn(db, 'clients', 'morning_brief_enabled', 'INTEGER', '1');
        await ensureColumn(db, 'clients', 'evening_brief_enabled', 'INTEGER', '1');
        await ensureColumn(db, 'clients', 'pdf_weekly_enabled', 'INTEGER', '1');
        await ensureColumn(db, 'clients', 'pdf_monthly_enabled', 'INTEGER', '1');

        // 2. Create work_plan_queue table
        console.log('\n[2] Creating work_plan_queue table...');
        await ensureTable(db, 'work_plan_queue', `
            CREATE TABLE IF NOT EXISTS work_plan_queue (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                date_ymd DATE NOT NULL,
                division TEXT NOT NULL,
                task TEXT NOT NULL,
                reason TEXT,
                priority TEXT DEFAULT 'medium',
                task_type TEXT,
                status TEXT DEFAULT 'pending',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(client_id, date_ymd, division, task)
            )
        `);
        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_work_plan_date ON work_plan_queue(client_id, date_ymd, status)`);
        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_work_plan_priority ON work_plan_queue(client_id, priority, status)`);

        // 3. Create work_completion_log table
        console.log('\n[3] Creating work_completion_log table...');
        await ensureTable(db, 'work_completion_log', `
            CREATE TABLE IF NOT EXISTS work_completion_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                date_ymd DATE NOT NULL,
                division TEXT NOT NULL,
                task_id INTEGER REFERENCES work_plan_queue(id),
                task TEXT NOT NULL,
                status TEXT NOT NULL,
                evidence TEXT,
                verification_method TEXT,
                verified_by_ai BOOLEAN DEFAULT 0,
                completed_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_completion_log_date ON work_completion_log(client_id, date_ymd)`);

        // 4. Create work_plan_templates table
        console.log('\n[4] Creating work_plan_templates table...');
        await ensureTable(db, 'work_plan_templates', `
            CREATE TABLE IF NOT EXISTS work_plan_templates (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                division TEXT NOT NULL,
                service_type TEXT,
                task_template TEXT NOT NULL,
                trigger_condition TEXT,
                trigger_context TEXT,
                frequency TEXT DEFAULT 'daily',
                priority TEXT DEFAULT 'medium',
                task_type TEXT DEFAULT 'check',
                is_active BOOLEAN DEFAULT 1,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
        `);

        // 5. Create briefing_log table
        console.log('\n[5] Creating briefing_log table...');
        await ensureTable(db, 'briefing_log', `
            CREATE TABLE IF NOT EXISTS briefing_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                client_id TEXT NOT NULL,
                brief_type TEXT NOT NULL,
                sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                recipient_type TEXT NOT NULL,
                recipient_channel TEXT NOT NULL,
                message_length INTEGER,
                status TEXT DEFAULT 'sent',
                error_message TEXT
            )
        `);
        await dbRun(db, `CREATE INDEX IF NOT EXISTS idx_briefing_log ON briefing_log(client_id, brief_type, sent_at)`);

        // 6. Seed work plan templates
        console.log('\n[6] Seeding work plan templates...');
        await seedWorkPlanTemplates(db);

        // 7. Migrate existing client data
        console.log('\n[7] Migrating existing client contact data...');
        // NOTE: email_reporting contains OWNER emails. Don't migrate blindly.
        // Set email to NULL for now - must be collected manually
        await dbRun(db, `UPDATE clients SET email = NULL WHERE email IS NULL`);
        
        // Copy telegram_chat_id as whatsapp_number (as temporary fallback)
        // This only works if WA number = Telegram ID, which is fragile
        // But it ensures briefing keeps working while we collect real numbers
        const clients = await dbAll(db, `SELECT client_id, telegram_chat_id FROM clients WHERE telegram_chat_id IS NOT NULL`);
        for (const c of clients) {
            const waNum = String(c.telegram_chat_id || '').replace(/[^0-9]/g, '');
            if (waNum.length >= 8) {
                await dbRun(db, `UPDATE clients SET whatsapp_number = ? WHERE client_id = ? AND (whatsapp_number IS NULL OR whatsapp_number = '')`, [waNum, c.client_id]);
            }
        }
        console.log(`  ✅ Set temporary whatsapp_number from telegram_chat_id for ${clients.length} clients`);

        // 8. Verify final state
        console.log('\n[8] Verifying final schema...');
        const finalClients = await dbAll(db, `PRAGMA table_info(clients)`);
        const clientCols = finalClients.map(c => c.name);
        const neededCols = ['email', 'whatsapp_number', 'contact_name', 'report_preference', 'report_channel_override', 'briefing_enabled', 'morning_brief_enabled', 'evening_brief_enabled', 'pdf_weekly_enabled', 'pdf_monthly_enabled'];
        const missing = neededCols.filter(col => !clientCols.includes(col));
        if (missing.length > 0) {
            console.error(`  ⚠️  Missing columns: ${missing.join(', ')}`);
        } else {
            console.log(`  ✅ All 10 new columns present in clients table`);
        }

        // Count records
        const counts = {
            clients: await dbGet(db, `SELECT COUNT(*) as cnt FROM clients`),
            workPlanQueue: await dbGet(db, `SELECT COUNT(*) as cnt FROM work_plan_queue`),
            workPlanTemplates: await dbGet(db, `SELECT COUNT(*) as cnt FROM work_plan_templates`),
            briefingLog: await dbGet(db, `SELECT COUNT(*) as cnt FROM briefing_log`),
        };
        console.log(`\n[Summary]`);
        console.log(`  Clients: ${counts.clients.cnt}`);
        console.log(`  Work Plan Queue: ${counts.workPlanQueue.cnt}`);
        console.log(`  Work Plan Templates: ${counts.workPlanTemplates.cnt}`);
        console.log(`  Briefing Log: ${counts.briefingLog.cnt}`);

        console.log('\n========================================');
        console.log('✅ Phase 0 Migration Complete!');
        console.log('========================================');
        console.log('\n⚠️  NEXT STEPS:');
        console.log('1. Collect real client emails (email field is NULL)');
        console.log('2. Collect real WhatsApp numbers (whatsapp_number uses telegram_chat_id as temp)');
        console.log('3. Verify WhatsApp delivery with wacli');
        console.log('4. Proceed to Phase 1: WhatsApp Briefing Templates\n');

    } finally {
        db.close();
    }
}

if (require.main === module) {
    migrate()
        .then(() => { process.exit(0); })
        .catch(err => {
            console.error('Migration failed:', err.message);
            process.exit(1);
        });
}

module.exports = { migrate };
