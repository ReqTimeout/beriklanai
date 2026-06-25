#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: '/root/.openclaw/workspace/.env' });

const BetterSqlite = require('better-sqlite3');
const { ensureStrategistTables, markActionApprovalStatus } = require('./pipeline-strategist');

const DB_PATH = '/root/.openclaw/workspace/agency.db';
const SYSTEM_ACTOR = 'system:queue-backlog-maintenance';

function hasFlag(flag) {
  return process.argv.slice(2).includes(flag);
}

async function main() {
  const apply = hasFlag('--apply');
  const db = new BetterSqlite(DB_PATH, { readonly: true });

  try {
    await ensureStrategistTables();

    const junkRows = db.prepare(`
      SELECT id, client_id, action_area, delegated_worker, recommendation, created_at
      FROM strategy_action_queue
      WHERE approval_status='pending'
        AND status='proposed'
        AND (
          lower(COALESCE(recommendation,'')) LIKE '%temporarily overloaded%'
          OR lower(COALESCE(recommendation,'')) LIKE '%please try again in a moment%'
        )
      ORDER BY datetime(created_at) ASC
    `).all();

    const duplicateGroups = db.prepare(`
      SELECT client_id, action_area, delegated_worker, recommendation,
             COUNT(*) AS cnt,
             GROUP_CONCAT(id, ',') AS ids,
             MIN(datetime(created_at)) AS oldest_created_at,
             MAX(datetime(created_at)) AS newest_created_at
      FROM strategy_action_queue
      WHERE approval_status='pending'
        AND status='proposed'
      GROUP BY client_id, action_area, delegated_worker, recommendation
      HAVING COUNT(*) > 1
      ORDER BY cnt DESC, oldest_created_at ASC
    `).all();

    const duplicateActions = duplicateGroups.map((group) => {
      const ids = String(group.ids || '')
        .split(',')
        .map((id) => Number(id))
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      return {
        clientId: group.client_id,
        actionArea: group.action_area,
        delegatedWorker: group.delegated_worker,
        recommendation: String(group.recommendation || ''),
        keepId: ids[0] || null,
        rejectIds: ids.slice(1),
        count: Number(group.cnt || 0),
        oldestCreatedAt: group.oldest_created_at,
        newestCreatedAt: group.newest_created_at,
      };
    }).filter((group) => group.keepId && group.rejectIds.length > 0);

    const actions = [];
    for (const row of junkRows) {
      actions.push({
        id: Number(row.id),
        reason: 'reject_junk_row',
        note: 'Queue maintenance: rejected junk recommendation produced by upstream overload/error response.',
      });
    }

    for (const group of duplicateActions) {
      for (const id of group.rejectIds) {
        actions.push({
          id,
          reason: 'reject_exact_duplicate',
          note: `Queue maintenance: rejected exact duplicate pending action; canonical keep_id=${group.keepId}.`,
        });
      }
    }

    const summary = {
      apply,
      junkRows: junkRows.length,
      duplicateGroups: duplicateActions.length,
      duplicateRowsToReject: duplicateActions.reduce((sum, group) => sum + group.rejectIds.length, 0),
      totalActions: actions.length,
      preview: {
        junkRows: junkRows.map((row) => ({
          id: Number(row.id),
          clientId: row.client_id,
          createdAt: row.created_at,
          recommendation: String(row.recommendation || '').slice(0, 180),
        })),
        duplicateGroups: duplicateActions.map((group) => ({
          clientId: group.clientId,
          actionArea: group.actionArea,
          delegatedWorker: group.delegatedWorker,
          keepId: group.keepId,
          rejectIds: group.rejectIds,
          recommendation: group.recommendation.slice(0, 180),
        })),
      },
      results: [],
    };

    if (!apply) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    for (const action of actions) {
      const result = await markActionApprovalStatus(action.id, 'rejected', SYSTEM_ACTOR, action.note);
      summary.results.push({
        id: Number(result?.id || action.id),
        approvalStatus: result?.approval_status || 'rejected',
        status: result?.status || 'rejected',
        reason: action.reason,
      });
    }

    console.log(JSON.stringify(summary, null, 2));
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error('[queue-backlog-maintenance] fatal:', error.message);
  process.exit(1);
});