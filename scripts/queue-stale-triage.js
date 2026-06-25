#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const { ensureStrategistTables, markActionApprovalStatus } = require('./pipeline-strategist');
const {
  ensureQueueSchema,
  buildStaleApprovalReport,
  buildStaleApprovalTriageReport,
  writeStaleApprovalReport,
  writeStaleApprovalTriageReport,
} = require('./queue-system');

const SYSTEM_ACTOR = 'system:queue-stale-triage';

function hasFlag(flag) {
  return process.argv.slice(2).includes(flag);
}

async function main() {
  const apply = hasFlag('--apply-safe-reject');

  await ensureStrategistTables();
  await ensureQueueSchema();

  const report = await buildStaleApprovalTriageReport({ staleHours: 72, itemLimit: 200, clientLimit: 20 });
  const safeCandidates = (report.items || []).filter(
    (item) => item.triageFamily === 'safe_to_close' && item.recommendedAction === 'reject'
  );

  const summary = {
    apply,
    total: Number(report.summary?.total || 0),
    safeToClose: Number(report.summary?.safeToClose || 0),
    needsOwner: Number(report.summary?.needsOwner || 0),
    needsRefresh: Number(report.summary?.needsRefresh || 0),
    safeRejectIds: safeCandidates.map((item) => item.id),
    safeCandidates: safeCandidates.map((item) => ({
      id: item.id,
      clientId: item.clientId,
      clientName: item.clientName,
      actionArea: item.actionArea,
      ageHours: item.ageHours,
      recommendation: item.recommendation,
    })),
    results: [],
  };

  if (!apply) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  for (const item of safeCandidates) {
    const result = await markActionApprovalStatus(
      item.id,
      'rejected',
      SYSTEM_ACTOR,
      'Stale triage: rejected time-sensitive recommendation older than 72h; regenerate from fresh diagnosis if still needed.'
    );
    summary.results.push({
      id: Number(result?.id || item.id),
      approvalStatus: result?.approval_status || 'rejected',
      status: result?.status || 'rejected',
    });
  }

  const backlog = await writeStaleApprovalReport({ staleHours: 72, itemLimit: 25, duplicateLimit: 15 });
  const triage = await writeStaleApprovalTriageReport({ staleHours: 72, itemLimit: 200, clientLimit: 20 });

  summary.after = {
    backlogTotal: Number(backlog.summary?.total || 0),
    safeToClose: Number(triage.summary?.safeToClose || 0),
    needsOwner: Number(triage.summary?.needsOwner || 0),
    needsRefresh: Number(triage.summary?.needsRefresh || 0),
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((error) => {
  console.error('[queue-stale-triage] fatal:', error.message);
  process.exit(1);
});