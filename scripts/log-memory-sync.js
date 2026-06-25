const fs = require('fs');
const path = require('path');

const LOGS_DIR = '/root/.openclaw/workspace/logs';
const MEMORY_FILE = '/root/.openclaw/workspace/memory/job-logs.md';

function syncLogs() {
    const now = new Date().toISOString();
    let content = `## [${now}] LOG SYNC\n`;

    try {
        const files = fs.readdirSync(LOGS_DIR);
        files.forEach(file => {
            const filePath = path.join(LOGS_DIR, file);
            if (fs.statSync(filePath).isFile()) {
                const stats = fs.statSync(filePath);
                // Only take logs updated in the last hour
                if (Date.now() - stats.mtimeMs < 3600000) {
                    const data = fs.readFileSync(filePath, 'utf8').split('\n').slice(-10).join('\n');
                    content += `- **Log:** ${file}\n\`\`\`\n${data}\n\`\`\`\n`;
                }
            }
        });
        
        if (content.length > 50) {
            fs.appendFileSync(MEMORY_FILE, content + '\n');
            console.log(`[MemorySync] Updated ${MEMORY_FILE}`);
        } else {
            console.log(`[MemorySync] No recent logs found.`);
        }
    } catch (err) {
        console.error(`[MemorySync] Error:`, err);
    }
}

syncLogs();
