// scripts/middleware/work-logger.js
// Auto-logs completed work to daily .md file

const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const EXPERIMENTS_FILE = '/root/self-evolving/experiments.md';

// Log to experiments.md for session-level tracking
function logWork(taskName, result, metadata = {}) {
    try {
        const timestamp = new Date().toISOString().split('T')[0];
        let entry = `- [${timestamp}] **${taskName}**: ${result || 'completed'}`;
        
        if (metadata.client) entry += ` (client: ${metadata.client})`;
        if (metadata.error) entry += ` - error: ${metadata.error}`;
        entry += '\n';
        
        if (!fs.existsSync(EXPERIMENTS_FILE)) {
            fs.writeFileSync(EXPERIMENTS_FILE, '# Experiments Log\n\n');
        }
        
        fs.appendFileSync(EXPERIMENTS_FILE, entry);
        
        // Also log to daily file
        const dailyFile = path.join(WORKSPACE, 'self-evolving', 'daily', `${timestamp}.md`);
        const dailyDir = path.dirname(dailyFile);
        if (!fs.existsSync(dailyDir)) {
            fs.mkdirSync(dailyDir, { recursive: true });
        }
        
        const dailyEntry = `## ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}\n\n- **Task:** ${taskName}\n- **Status:** ${metadata.status || 'completed'}\n\n`;
        fs.appendFileSync(dailyFile, dailyEntry);
        
        return true;
    } catch (err) {
        console.error('[WorkLogger] Failed:', err.message);
        return false;
    }
}

module.exports = { logWork };