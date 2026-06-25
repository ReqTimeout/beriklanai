const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const CHAT_SERVER = path.join(WORKSPACE, 'scripts', 'chat-server.js');

let content = fs.readFileSync(CHAT_SERVER, 'utf8');

// 1. Update BERIKLANOS_DIST path
content = content.replace(
  "const BERIKLANOS_DIST = path.join(WORKSPACE, 'public', 'beriklanos-dist');",
  "const BERIKLANOS_DIST = path.join(WORKSPACE, 'public', 'beriklanos', 'out');"
);

// 2. Replace all /beriklanos with /beriklan-agency
content = content.replace(/\/beriklanos/g, '/beriklan-agency');

// 3. Fix the subdirectory index.html logic
const oldBlock = `    const requestPath = String(req.path || '/');
    if (isBlockedBeriklanosPath(requestPath)) {
        res.status(404).send('Not found');
        return;
    }

    // Keep missing static assets as 404 instead of returning index.html.
    if (path.extname(requestPath)) {
        res.status(404).send('Not found');
        return;
    }

    const indexPath = path.join(BERIKLANOS_DIST, 'index.html');
    if (!fs.existsSync(indexPath)) {`;

const newBlock = `    const requestPath = String(req.path || '/');
    if (isBlockedBeriklanosPath(requestPath)) {
        res.status(404).send('Not found');
        return;
    }

    // Handle subdirectory index.html (Next.js uses trailingSlash: true)
    let filePath = path.join(BERIKLANOS_DIST, requestPath, 'index.html');
    if (!fs.existsSync(filePath)) {
        filePath = path.join(BERIKLANOS_DIST, 'index.html');
    }
    if (!fs.existsSync(filePath)) {`;

content = content.replace(oldBlock, newBlock);

fs.writeFileSync(CHAT_SERVER, content);
console.log('Done!');