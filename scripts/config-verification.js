// scripts/config-verification.js
const { sendAlert } = require('./middleware/alert');
const fs = require('fs');

async function verifyAll() {
    const workers = [
        'ads-monitor.js', 'meta-ads-monitor.js', 'wordpress-integration.js',
        'gsc-submission.js', 'email-reporting.js', 'backlink-processor.js',
        'seo_writer.js'
    ];
    
    let report = "🚀 *Agency Configuration Success:*\n\n";
    
    for (const worker of workers) {
        const content = fs.readFileSync(`/root/.openclaw/workspace/scripts/${worker}`, 'utf8');
        const isTest = content.includes('TEST_MODE = true');
        report += `${isTest ? '⚠️' : '✅'} *${worker}*: ${isTest ? 'Test Mode' : 'Live Mode'}\n`;
    }
    
    await sendAlert(report);
    console.log("Configuration verification alert sent.");
}

verifyAll();
