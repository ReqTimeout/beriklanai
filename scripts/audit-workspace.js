const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STATE_FILE = '/root/.openclaw/workspace/memory/workspace-state.json';
const WATCH_DIRS = ['/root/.openclaw/workspace/scripts', '/root/.openclaw/workspace/skills'];

function getFiles(dir, fileList = []) {
    fs.readdirSync(dir).forEach(file => {
        const filePath = path.join(dir, file);
        if (fs.statSync(filePath).isDirectory()) getFiles(filePath, fileList);
        else if (file.endsWith('.js') || file === 'SKILL.md') fileList.push(filePath);
    });
    return fileList;
}

function calculateHash(filePath) {
    const content = fs.readFileSync(filePath);
    return crypto.createHash('md5').update(content).digest('hex');
}

async function auditWorkspace() {
    const currentState = {};
    for (const dir of WATCH_DIRS) {
        getFiles(dir).forEach(f => currentState[f] = calculateHash(f));
    }

    let previousState = {};
    if (fs.existsSync(STATE_FILE)) {
        previousState = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    }

    const changes = [];
    for (const file in currentState) {
        if (!previousState[file]) changes.push(`FILE_CREATED: ${file}`);
        else if (previousState[file] !== currentState[file]) changes.push(`FILE_MODIFIED: ${file}`);
    }
    for (const file in previousState) {
        if (!currentState[file]) changes.push(`FILE_DELETED: ${file}`);
    }

    if (changes.length > 0) {
        console.log("Workspace changes detected:", changes);
        fs.writeFileSync(STATE_FILE, JSON.stringify(currentState, null, 2));
        return changes;
    }
    return null;
}

auditWorkspace().then(c => {
    if (c) console.log("Changes found:", c);
    else console.log("No changes detected.");
});
