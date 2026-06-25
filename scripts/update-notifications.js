// Update system-notification-standard.js with detailed notifications
const fs = require('fs');
let content = fs.readFileSync('scripts/system-notification-standard.js', 'utf8');

// New detailed sendSuccessNotification function
const newFunction = `async function sendSuccessNotification(client, divisi, task, details = '') {
    const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const taskLower = task.toLowerCase();
    
    // Determine emoji based on task type
    let emoji = '✅';
    if (taskLower.includes('patrol') || taskLower.includes('monitor') || taskLower.includes('analysis')) emoji = '📊';
    else if (taskLower.includes('mining') || taskLower.includes('discovery')) emoji = '⛏️';
    else if (taskLower.includes('optimization') || taskLower.includes('optimizer')) emoji = '⚙️';
    else if (taskLower.includes('error') || taskLower.includes('fail')) emoji = '🚨';
    
    const lines = [
        \`\${emoji} \${divisi.toUpperCase()} — \${task}\`,
        \`Klien: \${client}\`,
        \`\${now} WIB\`,
        '',
        details ? \`📋 Results:\\n\${details}\` : '',
        '',
        '— Tim Beriklan Agency'
    ].filter(Boolean).join('\n');

    await sendAlertToChat(OWNER_CHAT_ID, lines);
    return { ok: true, client, divisi, task };
}`;

// Replace the old function
const oldPattern = /async function sendSuccessNotification\(client, divisi, task, details = ''\) \{[\s\S]*?return \{ ok: true, client, divisi, task \};[\s\S]*?\}/;
content = content.replace(oldPattern, newFunction);

fs.writeFileSync('scripts/system-notification-standard.js', content);
console.log('Updated sendSuccessNotification with detailed format');
