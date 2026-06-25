// scripts/middleware/activity-ledger.js
// Catat aktivitas worker untuk "Kesadaran" AI
const fs = require('fs');
const path = require('path');

const LOG_FILE = path.join(__dirname, '../../ACTIVITY.log');

function logActivity(moduleName, status, message) {
    const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const logEntry = `[${timestamp}] [${moduleName}] [${status}] ${message}\n`;
    
    try {
        fs.appendFileSync(LOG_FILE, logEntry);
        
        // Batasi log tetap ringkas (terakhir 50 baris saja untuk hemat disk)
        const content = fs.readFileSync(LOG_FILE, 'utf8').split('\n').filter(l => l.length > 0);
        if (content.length > 50) {
            fs.writeFileSync(LOG_FILE, content.slice(-50).join('\n') + '\n');
        }
    } catch (e) {
        console.error("Failed to log activity:", e.message);
    }
}

module.exports = { logActivity };
