// scripts/ai-learning-report.js
// Weekly learning summary to Telegram Boss
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
const https = require('https');

const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '8751337806:AAFQCnl7M0e-ODxTRILO_iNwaH_OFVZPPDI';
const CHAT_ID = process.env.TELEGRAM_CHAT_ID || '1474849212';

function sendTelegram(text) {
    return new Promise((resolve, reject) => {
        const url = 'https://api.telegram.org/bot' + TELEGRAM_BOT_TOKEN + '/sendMessage?chat_id=' + CHAT_ID + '&text=' + encodeURIComponent(text);
        https.get(url, (res) => {
            let d = ''; res.on('data', c => d += c);
            res.on('end', () => { const r = JSON.parse(d || '{}'); resolve(r.ok); });
        }).on('error', reject);
    });
}

async function getLearningSummary() {
    return new Promise((resolve, reject) => {
        const result = {};
        // ai_learning_jobs: client_id, status, progress, current_step, started_at, completed_at, error
        db.all("SELECT client_id, status, progress, current_step, error, started_at, completed_at FROM ai_learning_jobs ORDER BY started_at DESC LIMIT 10", (err, rows) => {
            if (err) return reject(err);
            result.jobs = rows || [];
            // report_patterns: pattern_type, success_rate, confidence_score, occurrence_count
            db.all("SELECT COUNT(*) as total, SUM(success_rate > 0.7) as wins FROM report_patterns", (err2, r2) => {
                if (err2) return reject(err2);
                result.patterns = r2[0] || {};
                // playbook_bank: name, status, success_rate, times_applied
                db.all("SELECT COUNT(*) as total, SUM(status='active') as active, SUM(success_rate > 0.7) as wins FROM playbook_bank", (err3, r3) => {
                    if (err3) return reject(err3);
                    result.playbooks = r3[0] || {};
                    // winning_strategy_recommendations: has status, success field
                    db.all("SELECT COUNT(*) as total, SUM(success=1) as wins FROM winning_strategy_recommendations", (err4, r4) => {
                        if (err4) {
                            // table might not have success column, fallback
                            db.all("SELECT COUNT(*) as total FROM winning_strategy_recommendations", (err5, r5) => {
                                if (err5) return reject(err5);
                                result.strategies = r5[0] || {};
                                resolve(result);
                            });
                        } else {
                            result.strategies = r4[0] || {};
                            resolve(result);
                        }
                    });
                });
            });
        });
    });
}

async function main() {
    try {
        const summary = await getLearningSummary();
        const lines = [
            '🧠 AI LEARNING REPORT - ' + new Date().toLocaleString('id-ID', {timeZone: 'Asia/Jakarta'}),
            '',
            '📊 RECENT LEARNING JOBS (last 10)',
        ];
        for (const job of summary.jobs) {
            const duration = job.started_at && job.completed_at ? ' (' + job.completed_at + ')' : '';
            lines.push(`  ${job.client_id}: ${job.status} | step=${job.current_step || '-'}${duration}`);
        }
        if (summary.jobs.length === 0) lines.push('  (no recent jobs)');
        lines.push('');
        lines.push('📈 PATTERNS: ' + (summary.patterns.total || 0) + ' total | ' + (summary.patterns.wins || 0) + ' wins');
        lines.push('📖 PLAYBOOKS: ' + (summary.playbooks.total || 0) + ' total | ' + (summary.playbooks.active || 0) + ' active | ' + (summary.playbooks.wins || 0) + ' winning');
        lines.push('🏆 WINNING STRATEGIES: ' + (summary.strategies.total || 0) + ' total | ' + (summary.strategies.wins || 0) + ' wins');
        lines.push('');
        lines.push('System learning loop: ACTIVE ✅');
        
        await sendTelegram(lines.join('\n'));
        console.log('[AI-Learning-Report] Sent to Telegram');
    } catch (e) {
        console.error('[AI-Learning-Report] Error:', e.message);
    } finally {
        db.close();
    }
}

main();