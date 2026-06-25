const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const WORKSPACE = '/root/.openclaw/workspace';
const CONFIG_DIR = path.join(WORKSPACE, 'config');
const SKILLS_DIR = path.join(WORKSPACE, 'skills');
const MAP_PATH = path.join(CONFIG_DIR, 'skill-task-map.json');
const TOGGLES_PATH = path.join(CONFIG_DIR, 'skill-toggles.json');

const TASK_ALIASES = {
  'outbound:prospect-research': 'outbound-prospect-research',
  'outbound:email-send': 'outbound-email-sender',
  'outbound:form-submit': 'outbound-form-submitter',
  'outbound:social-search': 'outbound-social-search',
  'outbound:dm-send': 'outbound-dm-sender',
  'outbound:engagement': 'outbound-engagement',
  'outbound:content-learner': 'outbound-content-learner',
  'outbound:weekly-report': 'outbound-weekly-report',
};

const SKILL_ALIASES = {
  'google-sheets': ['google-sheets-api', 'google-sheets'],
  'google-drive': ['skill-gws', 'google-drive'],
  'google-docs-skill': ['google-docs-skill', 'skill-gws'],
};

function readJson(filePath, fallback) {
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw || '{}');
  } catch {
    return fallback;
  }
}

function normalizeTask(taskName) {
  const key = String(taskName || '').trim();
  return TASK_ALIASES[key] || key;
}

function getSkillCandidates(skillName) {
  const key = String(skillName || '').trim();
  const aliases = SKILL_ALIASES[key] || [];
  return [...new Set([...aliases, key].filter(Boolean))];
}

function getInstalledCandidates(skillName) {
  return getSkillCandidates(skillName).filter((candidate) => {
    return fs.existsSync(path.join(SKILLS_DIR, candidate));
  });
}

function run() {
  const map = readJson(MAP_PATH, { globalRequiredSkills: [], tasks: {}, cronTaskMap: {} });
  const toggles = readJson(TOGGLES_PATH, {});

  const payload = JSON.parse(execSync('openclaw cron list --all --json', {
    cwd: WORKSPACE,
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 120000,
  }) || '{}');

  const jobs = Array.isArray(payload) ? payload : (payload.jobs || []);
  const issues = [];
  const ok = [];

  for (const job of jobs) {
    if (job.enabled === false) continue;

    const cronName = String(job.name || '').trim();
    const mapped = map.cronTaskMap && map.cronTaskMap[cronName] ? map.cronTaskMap[cronName] : null;
    if (!mapped) {
      issues.push(`[cron-unmapped] ${cronName} has no cronTaskMap entry`);
      continue;
    }

    const taskName = normalizeTask(mapped);
    const taskSkills = Array.isArray(map.tasks && map.tasks[taskName]) ? map.tasks[taskName] : null;
    if (!taskSkills) {
      issues.push(`[task-unmapped] ${cronName} -> ${taskName} missing in tasks map`);
      continue;
    }

    const requiredSkills = [...new Set([...(map.globalRequiredSkills || []), ...taskSkills])];

    const missingSkills = [];
    const disabledSkills = [];

    for (const skill of requiredSkills) {
      const installed = getInstalledCandidates(skill);
      if (installed.length === 0) {
        missingSkills.push(skill);
        continue;
      }

      const isEnabled = installed.some((candidate) => toggles[candidate] !== false);
      if (!isEnabled) {
        disabledSkills.push(skill);
      }
    }

    if (missingSkills.length || disabledSkills.length) {
      issues.push(`[policy-fail] ${cronName} -> ${taskName} missing=${missingSkills.join(',') || '-'} disabled=${disabledSkills.join(',') || '-'}`);
      continue;
    }

    ok.push(`[ok] ${cronName} -> ${taskName} skills=${requiredSkills.length}`);
  }

  console.log('=== Skill Worker Wire Audit ===');
  console.log(`enabled_crons_checked=${ok.length + issues.length}`);
  console.log(`ok=${ok.length}`);
  console.log(`issues=${issues.length}`);

  if (issues.length) {
    console.log('\nIssues:');
    issues.forEach((line) => console.log(`- ${line}`));
  }

  if (ok.length) {
    console.log('\nSample OK:');
    ok.slice(0, 15).forEach((line) => console.log(`- ${line}`));
  }

  if (issues.length > 0) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  try {
    run();
  } catch (err) {
    console.error(`[wire-audit] failed: ${err.message}`);
    process.exit(1);
  }
}
