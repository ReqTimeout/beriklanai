// /scripts/middleware/action-prioritizer.js
// Sort strategy_action_queue items by strategic phase + criticality
// Input: All 192 actions + strategy phases
// Output: Prioritized list with phase assignment

const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);

/**
 * Prioritize actions based on strategy phases
 * @param {string} clientId - Client ID
 * @param {array} strategyPhases - Recommended phases from strategy-composer
 * @returns {object} - { prioritized: [], summary: {} }
 */
async function prioritizeActions(clientId, strategyPhases) {
  try {
    // Fetch all pending actions for client
    const actions = await dbAll(
      `SELECT * FROM strategy_action_queue 
       WHERE client_id = ? AND status = 'proposed'
       ORDER BY priority DESC, created_at ASC`,
      [clientId]
    );

    if (!actions || actions.length === 0) {
      return { actions: [], summary: { total: 0, critical: 0, high: 0 } };
    }

    // Assign phase to each action based on action_area
    const prioritized = actions.map(action => {
      const phase = assignPhase(action, strategyPhases);
      return {
        ...action,
        assignedPhase: phase,
        phaseStart: getPhaseStartDate(phase),
        sequence: getSequence(phase, action.priority)
      };
    });

    // Sort by phase, then by priority
    prioritized.sort((a, b) => {
      if (a.assignedPhase !== b.assignedPhase) {
        return a.assignedPhase - b.assignedPhase;
      }
      return getPriorityValue(b.priority) - getPriorityValue(a.priority);
    });

    // Create summary
    const summary = {
      total: actions.length,
      byPhase: {
        phase1: prioritized.filter(a => a.assignedPhase === 1).length,
        phase2: prioritized.filter(a => a.assignedPhase === 2).length,
        phase3: prioritized.filter(a => a.assignedPhase === 3).length,
        unassigned: prioritized.filter(a => !a.assignedPhase).length
      },
      byCriticality: {
        critical: prioritized.filter(a => a.priority === 'critical' || a.priority === 'high').length,
        medium: prioritized.filter(a => a.priority === 'medium').length,
        low: prioritized.filter(a => a.priority === 'low').length
      },
      topActions: prioritized.slice(0, 5).map(a => ({
        id: a.id,
        title: a.recommendation.substring(0, 60),
        phase: a.assignedPhase,
        priority: a.priority
      }))
    };

    return {
      prioritized,
      summary,
      topThisWeek: prioritized.filter(a => a.assignedPhase === 1).slice(0, 5),
      nextPhase: prioritized.filter(a => a.assignedPhase === 2).slice(0, 3)
    };

  } catch (error) {
    console.error('[action-prioritizer] Error:', error.message);
    return { error: error.message };
  }
}

/**
 * Assign action to phase based on action_area
 */
function assignPhase(action, strategyPhases) {
  if (!strategyPhases || strategyPhases.length === 0) {
    return null;
  }

  const actionArea = (action.action_area || '').toLowerCase();

  // Map action areas to phases
  const phaseMap = {
    'ui/ux': 1,
    'landing-page': 1,
    'conversion': 1,
    'funnel': 1,
    'google-ads': 2,
    'ads': 2,
    'google ads': 2,
    'meta-ads': 3,
    'meta': 3,
    'seo': 2,
    'content': 2,
    'keyword': 2,
    'backlink': 2,
    'gsc': 2,
    'google search console': 2,
    'tracking': 1,
    'analytics': 1,
    'strategy': 1
  };

  // Find best match
  for (const [key, phaseNum] of Object.entries(phaseMap)) {
    if (actionArea.includes(key)) {
      return phaseNum;
    }
  }

  // Default to phase 2 if not matched
  return 2;
}

/**
 * Get phase start date (estimated)
 */
function getPhaseStartDate(phase) {
  const today = new Date();
  const phaseStartDays = {
    1: 0,      // Phase 1 starts now
    2: 14,     // Phase 2 starts in 2 weeks
    3: 42      // Phase 3 starts in 6 weeks
  };

  const startDate = new Date(today);
  startDate.setDate(startDate.getDate() + (phaseStartDays[phase] || 0));
  return startDate.toISOString().split('T')[0];
}

/**
 * Get sequence number for sorting
 */
function getSequence(phase, priority) {
  const priorityValues = { critical: 1, high: 2, medium: 3, low: 4 };
  return (phase * 100) + (priorityValues[priority] || 5);
}

/**
 * Get numeric value for priority
 */
function getPriorityValue(priority) {
  const values = { critical: 4, high: 3, medium: 2, low: 1 };
  return values[priority] || 0;
}

// Helper function
function dbAll(sql, params) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows);
    });
  });
}

module.exports = { prioritizeActions };
