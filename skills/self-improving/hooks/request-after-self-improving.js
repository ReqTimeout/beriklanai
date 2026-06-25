// skills/self-improving/hooks/request-after-self-improving.js
// OpenClaw Hook: Request After — logs learnings from every agent action
//
// This hook runs AFTER each agent request completes.
// It logs corrections, patterns, and learnings to self-improving memory.
//
// Trigger: Every OpenClaw agent turn that completes
// Output:   /root/.openclaw/workspace/memory/self-improving/corrections.md
//           /root/.openclaw/workspace/memory/self-improving/reflections.md

'use strict';

const fs = require('fs');
const path = require('path');

// Self-improving directory
const SI_DIR = '/root/.openclaw/workspace/memory/self-improving';
const CORRECTIONS_FILE = path.join(SI_DIR, 'corrections.md');
const REFLECTIONS_FILE = path.join(SI_DIR, 'reflections.md');
const HOT_MEMORY_FILE = path.join(SI_DIR, 'hot.md');

// Ensure directory exists
function ensureDir() {
    if (!fs.existsSync(SI_DIR)) {
        fs.mkdirSync(SI_DIR, { recursive: true });
    }
}

// Format timestamp
function ts() {
    return new Date().toISOString();
}

// Log a correction (error, rejection, or mistake)
async function logCorrection(type, context, lesson, metadata = {}) {
    ensureDir();
    const entry = [
        `## [${ts()}] ${type}`,
        `CONTEXT: ${context}`,
        `LESSON: ${lesson}`,
        metadata.error ? `ERROR: ${metadata.error}` : '',
        metadata.action ? `ACTION: ${metadata.action}` : '',
        metadata.agent ? `AGENT: ${metadata.agent}` : '',
        `---`
    ].filter(Boolean).join('\n') + '\n';

    fs.appendFileSync(CORRECTIONS_FILE, entry);
    console.log(`[self-improving-hook] 📝 Correction: ${type} → ${lesson}`);
}

// Log a successful reflection
async function logReflection(task, outcome, improvement, metrics = {}) {
    ensureDir();
    const entry = [
        `## [${ts()}] ${task}`,
        `OUTCOME: ${outcome}`,
        `IMPROVEMENT: ${improvement}`,
        metrics.successRate ? `SUCCESS_RATE: ${metrics.successRate}` : '',
        metrics.count ? `COUNT: ${metrics.count}` : '',
        `---`
    ].filter(Boolean).join('\n') + '\n';

    fs.appendFileSync(REFLECTIONS_FILE, entry);
    console.log(`[self-improving-hook] 🤔 Reflection: ${task} → ${improvement}`);
}

// Log winning pattern (after 3+ successful occurrences)
async function logWinningPattern(pattern, evidence, clientId = 'system') {
    ensureDir();
    const entry = [
        `## [${ts()}] WINNING PATTERN`,
        `PATTERN: ${pattern}`,
        `EVIDENCE: ${evidence}`,
        `CLIENT: ${clientId}`,
        `CONFIDENCE: confirmed`,
        `---`
    ].join('\n') + '\n';

    fs.appendFileSync(HOT_MEMORY_FILE, entry);
    console.log(`[self-improving-hook] 🏆 Winning pattern: ${pattern}`);
}

// Check for pattern repetition (3+ = winning)
function checkPatternRepetition(type) {
    try {
        if (!fs.existsSync(CORRECTIONS_FILE)) return 0;
        const content = fs.readFileSync(CORRECTIONS_FILE, 'utf8');
        const regex = new RegExp(`## \\[.*\\] ${type}`, 'g');
        const matches = content.match(regex);
        return matches ? matches.length : 0;
    } catch {
        return 0;
    }
}

// ─── Main Hook Function ────────────────────────────────────────────────────────
export default async function requestAfterSelfImproving(context) {
    try {
        const { request, response, session, agent } = context;

        // Skip if no request/response
        if (!request || !response) return;

        // Determine outcome
        const wasSuccessful = response.status !== 'error' && !response.error;
        const responseText = response.content || response.text || response.message || '';
        const hasContent = responseText.length > 50;

        // Extract request metadata
        const requestType = request.kind || request.type || 'general';
        const prompt = request.message || request.text || request.prompt || '';

        // Analyze what happened
        if (!wasSuccessful || response.error) {
            // Log error/correction
            await logCorrection(
                'error',
                `Request type: ${requestType}`,
                response.error || 'Unknown error',
                { action: 'error_logged' }
            );
        } else if (hasContent) {
            // Check if this is a repeated pattern
            const count = checkPatternRepetition(requestType);
            if (count >= 3) {
                await logWinningPattern(
                    `${requestType}: ${prompt.substring(0, 100)}`,
                    `Occurred ${count}+ times successfully`,
                    session?.clientId || 'unknown'
                );
            }
        }

        // Log the interaction for learning
        if (wasSuccessful && hasContent) {
            // Extract potential lessons
            const words = prompt.toLowerCase().split(/\s+/);
            const hasCorrection = words.some(w => ['fix', 'error', 'bug', 'wrong', 'improve', 'correct'].includes(w));

            if (hasCorrection) {
                await logCorrection(
                    'pattern_detected',
                    `Prompt contains improvement signal: ${prompt.substring(0, 100)}`,
                    'Action completed with correction — possible new pattern',
                    { agent: agent || 'unknown' }
                );
            }
        }

        console.log(`[self-improving-hook] ✅ Request completed: ${requestType}`);
    } catch (error) {
        // Don't fail the request if hook fails
        console.error(`[self-improving-hook] ❌ Hook error: ${error.message}`);
    }
}
