const fs = require('fs');
const path = require('path');

const WORKSPACE = '/root/.openclaw/workspace';
const SKILLS_DIR = path.join(WORKSPACE, 'skills');
const TOGGLES_PATH = path.join(WORKSPACE, 'config', 'skill-toggles.json');
const MAP_PATH = path.join(WORKSPACE, 'config', 'skill-task-map.json');

const TASK_ALIASES = {
    'outbound:prospect-research': 'outbound-prospect-research',
    'outbound:email-send': 'outbound-email-sender',
    'outbound:form-submit': 'outbound-form-submitter',
    'outbound:social-search': 'outbound-social-search',
    'outbound:dm-send': 'outbound-dm-sender',
    'outbound:engagement': 'outbound-engagement',
    'outbound:content-learner': 'outbound-content-learner',
    'outbound:weekly-report': 'outbound-weekly-report',
    'google-ads-quality-score-audit': 'qs-audit-daily',
};

// Prefer OpenClaw-native/local skills over legacy Maton-packaged folders.
const SKILL_ALIASES = {
    'google-sheets': ['google-sheets-api', 'google-sheets'],
    'google-drive': ['skill-gws', 'google-drive'],
    'google-docs-skill': ['google-docs-skill', 'skill-gws'],
};

function readJson(filePath, fallback = {}) {
    try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const parsed = JSON.parse(raw || '{}');
        return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch {
        return fallback;
    }
}

function readSkillToggles() {
    return readJson(TOGGLES_PATH, {});
}

function readTaskSkillMap() {
    const parsed = readJson(MAP_PATH, {});
    return {
        globalRequiredSkills: Array.isArray(parsed.globalRequiredSkills) ? parsed.globalRequiredSkills : [],
        tasks: parsed.tasks && typeof parsed.tasks === 'object' ? parsed.tasks : {},
        cronTaskMap: parsed.cronTaskMap && typeof parsed.cronTaskMap === 'object' ? parsed.cronTaskMap : {},
    };
}

function skillFolderExists(skillName) {
    return fs.existsSync(path.join(SKILLS_DIR, String(skillName || '').trim()));
}

function getSkillCandidates(skillName) {
    const key = String(skillName || '').trim();
    return unique([...(SKILL_ALIASES[key] || []), key]);
}

function getInstalledSkillCandidates(skillName) {
    return getSkillCandidates(skillName).filter((candidate) => skillFolderExists(candidate));
}

function skillExists(skillName) {
    return getInstalledSkillCandidates(skillName).length > 0;
}

function isSkillEnabled(skillName, toggles) {
    const installed = getInstalledSkillCandidates(skillName);
    if (!installed.length) {
        return toggles[String(skillName || '').trim()] !== false;
    }
    return installed.some((candidate) => toggles[candidate] !== false);
}

function unique(values) {
    return [...new Set((values || []).map((v) => String(v || '').trim()).filter(Boolean))];
}

function normalizeTaskName(taskName) {
    const key = String(taskName || '').trim();
    return TASK_ALIASES[key] || key;
}

function getExpectedSkills(taskName) {
    const normalizedTask = normalizeTaskName(taskName);
    const map = readTaskSkillMap();
    if (!Object.prototype.hasOwnProperty.call(map.tasks, normalizedTask)) {
        return [];
    }
    const specific = Array.isArray(map.tasks[normalizedTask]) ? map.tasks[normalizedTask] : [];
    return unique([...(map.globalRequiredSkills || []), ...specific]);
}

function resolveTaskByCronName(cronName) {
    const map = readTaskSkillMap();
    return map.cronTaskMap[String(cronName || '').trim()] || null;
}

function evaluateTaskSkillPolicy(taskName) {
    const normalizedTask = normalizeTaskName(taskName);
    const expectedSkills = getExpectedSkills(normalizedTask);
    const toggles = readSkillToggles();

    if (!normalizedTask) {
        return {
            allowed: false,
            reason: 'missing_task',
            expectedSkills,
            missingSkills: [],
            disabledSkills: [],
        };
    }

    if (!expectedSkills.length) {
        // Unmapped task — auto-allow with policy-compliance as default skill requirement
        // Only block if the task is explicitly marked as needing skills that are missing
        return {
            allowed: true,
            reason: 'unmapped_auto_allowed',
            expectedSkills: ['policy-compliance-skill'],
            missingSkills: [],
            disabledSkills: [],
        };
    }

    const missingSkills = expectedSkills.filter((skill) => !skillExists(skill));
    const disabledSkills = expectedSkills.filter((skill) => skillExists(skill) && !isSkillEnabled(skill, toggles));

    if (missingSkills.length || disabledSkills.length) {
        return {
            allowed: false,
            reason: missingSkills.length ? 'skill_missing' : 'skill_disabled',
            expectedSkills,
            missingSkills,
            disabledSkills,
        };
    }

    return {
        allowed: true,
        reason: 'ok',
        expectedSkills,
        missingSkills: [],
        disabledSkills: [],
    };
}

module.exports = {
    normalizeTaskName,
    getExpectedSkills,
    evaluateTaskSkillPolicy,
    resolveTaskByCronName,
    readTaskSkillMap,
};
