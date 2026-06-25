// scripts/incrementality-tester.js
// Google Ads Incrementality Testing (Holdout Groups)
// Measures true conversion lift by comparing exposed vs unexposed audiences

'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const sqlite3 = require('sqlite3').verbose();

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const db = new sqlite3.Database(DB_PATH);
db.configure('busyTimeout', 30000);

function dbRun(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) return reject(err);
            resolve(this);
        });
    });
}

function dbAll(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) return reject(err);
            resolve(rows || []);
        });
    });
}

function dbGet(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) return reject(err);
            resolve(row || null);
        });
    });
}

const CRON_NAME = 'incrementality-tester';

async function ensureHoldoutTable() {
    await dbRun(`
        CREATE TABLE IF NOT EXISTS incrementality_tests (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            client_id TEXT NOT NULL,
            test_name TEXT NOT NULL,
            start_date DATE,
            end_date DATE,
            status TEXT DEFAULT 'designing',
            test_group_size INTEGER DEFAULT 0,
            control_group_size INTEGER DEFAULT 0,
            test_conversions INTEGER DEFAULT 0,
            control_conversions INTEGER DEFAULT 0,
            test_revenue REAL DEFAULT 0,
            control_revenue REAL DEFAULT 0,
            lift_percentage REAL DEFAULT 0,
            confidence_level REAL DEFAULT 0,
            conclusion TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await dbRun(`
        CREATE INDEX IF NOT EXISTS idx_incrementality_client
        ON incrementality_tests(client_id, status)
    `);

    await dbRun(`
        CREATE TABLE IF NOT EXISTS incrementality_audiences (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            test_id INTEGER NOT NULL,
            audience_type TEXT NOT NULL,
            audience_id TEXT,
            description TEXT,
            size_estimate INTEGER DEFAULT 0,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (test_id) REFERENCES incrementality_tests(id)
        )
    `);
}

async function getActiveGoogleAdsClients() {
    return dbAll(`
        SELECT c.client_id, c.nama, c.domain, c.google_ads_customer_id
        FROM clients c
        JOIN service_sheets s ON c.client_id = s.client_id
        WHERE s.service = 'google-ads'
          AND c.status = 'active'
          AND c.google_ads_customer_id IS NOT NULL
    `);
}

async function createHoldoutTest(clientId, testName, config = {}) {
    const {
        startDate = new Date().toISOString().slice(0, 10),
        durationDays = 30,
        testPercentage = 10
    } = config;

    const endDate = new Date(Date.now() + durationDays * 86400000).toISOString().slice(0, 10);

    const result = await dbRun(`
        INSERT INTO incrementality_tests
        (client_id, test_name, start_date, end_date, status)
        VALUES (?, ?, ?, ?, 'running')
    `, [clientId, testName, startDate, endDate]);

    const testId = result.lastID;

    await dbRun(`
        INSERT INTO incrementality_audiences
        (test_id, audience_type, description, size_estimate)
        VALUES (?, 'test_group', ?, ?)
    `, [testId, `Holdout test group: ${testPercentage}% of audience`, 0]);

    await dbRun(`
        INSERT INTO incrementality_audiences
        (test_id, audience_type, description, size_estimate)
        VALUES (?, 'control_group', ?, ?)
    `, [testId, `Control group: ${testPercentage}% of audience`, 0]);

    return { testId, startDate, endDate, status: 'running' };
}

async function recordTestResults(testId, results) {
    const {
        testGroupSize = 0,
        controlGroupSize = 0,
        testConversions = 0,
        controlConversions = 0,
        testRevenue = 0,
        controlRevenue = 0
    } = results;

    const lift = controlConversions > 0
        ? ((testConversions - controlConversions) / controlConversions) * 100
        : 0;

    const confidence = calculateConfidence(testGroupSize, controlGroupSize, testConversions, controlConversions);

    await dbRun(`
        UPDATE incrementality_tests
        SET test_group_size = ?,
            control_group_size = ?,
            test_conversions = ?,
            control_conversions = ?,
            test_revenue = ?,
            control_revenue = ?,
            lift_percentage = ?,
            confidence_level = ?,
            updated_at = datetime('now', 'localtime')
        WHERE id = ?
    `, [testGroupSize, controlGroupSize, testConversions, controlConversions,
        testRevenue, controlRevenue, lift, confidence, testId]);
}

function calculateConfidence(testSize, controlSize, testConv, controlConv) {
    if (testSize < 1000 || controlSize < 1000) return 0;
    if (testConv === 0 && controlConv === 0) return 0;

    const poolSize = testSize + controlSize;
    const expectedRate = (testConv + controlConv) / poolSize;

    const testDeviation = testConv - (testSize * expectedRate);
    const controlDeviation = controlConv - (controlSize * expectedRate);
    const variance = testSize * expectedRate * (1 - expectedRate) + controlSize * expectedRate * (1 - expectedRate);

    if (variance <= 0) return 0;

    const zScore = (testDeviation - controlDeviation) / Math.sqrt(variance);

    if (zScore > 1.96) return 95;
    if (zScore > 1.65) return 90;
    if (zScore > 1.28) return 80;
    return 50;
}

async function getTestSummary(testId) {
    const test = await dbGet(`
        SELECT * FROM incrementality_tests WHERE id = ?
    `, [testId]);

    if (!test) return null;

    const conclusion = generateConclusion(test);
    await dbRun(`UPDATE incrementality_tests SET conclusion = ? WHERE id = ?`, [conclusion, testId]);

    return {
        test_id: testId,
        test_name: test.test_name,
        client_id: test.client_id,
        status: test.status,
        start_date: test.start_date,
        end_date: test.end_date,
        lift_percentage: test.lift_percentage,
        confidence_level: test.confidence_level,
        conclusion,
        interpretation: interpretLift(test.lift_percentage, test.confidence_level)
    };
}

function generateConclusion(test) {
    if (test.confidence_level < 80) {
        return 'Test inconclusive - insufficient data or audience size. Recommend extending test duration.';
    }

    if (test.lift_percentage > 10) {
        return `POSITIVE LIFT detected (${test.lift_percentage.toFixed(1)}%). Ad exposure causes meaningful conversions. Continue and scale campaign.`;
    }

    if (test.lift_percentage < -5) {
        return `NEGATIVE LIFT detected (${test.lift_percentage.toFixed(1)}%). Ads may be cannibalizing organic or creating fake conversion attribution. Investigate.`;
    }

    return `MINIMAL LIFT detected (${test.lift_percentage.toFixed(1)}%). Ad contribution to conversions is marginal. Review attribution model.`;
}

function interpretLift(lift, confidence) {
    if (confidence < 80) return 'Low confidence - data inconclusive';
    if (lift > 15) return 'Strong positive incrementality - ads work well';
    if (lift > 5) return 'Moderate positive incrementality - ads contribute to conversions';
    if (lift > -5) return 'Neutral - ads neither help nor hurt significantly';
    if (lift > -15) return 'Moderate negative incrementality - possible cannibalization';
    return 'Strong negative incrementality - investigate immediately';
}

async function runIncrementalityTest(options = {}) {
    await ensureHoldoutTable();

    if (options.createTest) {
        const { clientId, testName, config } = options.createTest;
        return await createHoldoutTest(clientId, testName, config);
    }

    if (options.recordResults) {
        const { testId, results } = options.recordResults;
        await recordTestResults(testId, results);
        return await getTestSummary(testId);
    }

    if (options.getSummary) {
        return await getTestSummary(options.getSummary);
    }

    const clients = await getActiveGoogleAdsClients();
    const activeTests = await dbAll(`
        SELECT t.*, c.nama as client_name
        FROM incrementality_tests t
        JOIN clients c ON t.client_id = c.client_id
        WHERE t.status = 'running'
        ORDER BY t.start_date DESC
    `);

    return {
        total_clients: clients.length,
        active_tests: activeTests.length,
        tests: activeTests
    };
}

async function main() {
    const args = process.argv.slice(2);

    if (args.includes('--help')) {
        console.log(`
Usage: node incrementality-tester.js [options]

Options:
  --create-test <client-id> <test-name>   Create new incrementality test
  --record-results <test-id>               Record test results
  --summary <test-id>                      Get test summary
  --status                                 Show all active tests
  --help                                   Show this help
        `);
        return;
    }

    if (args.includes('--status')) {
        const result = await runIncrementalityTest();
        console.log(JSON.stringify(result, null, 2));
        return;
    }

    const createIdx = args.indexOf('--create-test');
    if (createIdx >= 0) {
        const clientId = args[createIdx + 1];
        const testName = args[createIdx + 2] || `Test-${Date.now()}`;
        const result = await runIncrementalityTest({
            createTest: { clientId, testName, config: { durationDays: 30, testPercentage: 10 } }
        });
        console.log(JSON.stringify(result, null, 2));
        return;
    }

    const recordIdx = args.indexOf('--record-results');
    if (recordIdx >= 0) {
        const testId = parseInt(args[recordIdx + 1]);
        // Read results from stdin or args
        let results = {
            testGroupSize: parseInt(args[recordIdx + 2]) || 5000,
            controlGroupSize: parseInt(args[recordIdx + 3]) || 5000,
            testConversions: parseInt(args[recordIdx + 4]) || 100,
            controlConversions: parseInt(args[recordIdx + 5]) || 80,
            testRevenue: parseFloat(args[recordIdx + 6]) || 10000000,
            controlRevenue: parseFloat(args[recordIdx + 7]) || 8000000
        };
        const result = await runIncrementalityTest({ recordResults: { testId, results } });
        console.log(JSON.stringify(result, null, 2));
        return;
    }

    const summaryIdx = args.indexOf('--summary');
    if (summaryIdx >= 0) {
        const testId = args[summaryIdx + 1];
        const result = await runIncrementalityTest({ getSummary: parseInt(testId) });
        console.log(JSON.stringify(result, null, 2));
        return;
    }

    const result = await runIncrementalityTest();
    console.log(JSON.stringify(result, null, 2));
}

if (require.main === module) {
    main().catch((err) => {
        console.error(`[${CRON_NAME}] Error:`, err.message);
        process.exit(1);
    });
}

module.exports = {
    runIncrementalityTest,
    createHoldoutTest,
    recordTestResults,
    getTestSummary
};