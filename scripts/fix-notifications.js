// Update keyword-intelligence with detailed notification
const fs = require('fs');
let c = fs.readFileSync('scripts/keyword-intelligence.js', 'utf8');

const oldLine = "await sendSuccessNotification('System', 'Keyword Intelligence', `Keyword intelligence complete - ${result.clientsProcessed || 0} clients processed`).catch(() => {});";

const newCode = `const details = [
    `Total clients processed: ${result.clientsProcessed || 0}`,
    '',
    result.details && result.details.length > 0 ? result.details.slice(0, 5).map(d => {
        return \`• \${d.clientName || d.clientId}: \${d.recommendations} recommendations (inserted: \${d.inserted || 0}, updated: \${d.updated || 0})\`;
    }).join('\\n') : 'No client details'
].join('\\n');
await sendSuccessNotification('System', 'Keyword Intelligence', 'Keyword Intelligence Complete', details).catch(() => {});`;

c = c.replace(oldLine, newCode);
fs.writeFileSync('scripts/keyword-intelligence.js', c);
console.log('Updated keyword-intelligence notification');
