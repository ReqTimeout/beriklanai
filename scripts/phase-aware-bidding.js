'use strict';

function safeNumber(value) {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
}

function normalizePhase(phase) {
  const value = String(phase || '').trim().toLowerCase();
  if (['learning', 'optimize', 'scale'].includes(value)) return value;
  return 'learning';
}

function normalizeBudgetChangePolicy(policy) {
  const value = String(policy || '').trim().toLowerCase();
  if (['no-change', 'no_budget_change', 'no-budget-change', 'locked'].includes(value)) return 'no-change';
  return 'flexible';
}

function choosePhaseAwareBiddingPlan(input = {}) {
  const adsProfile = input.adsProfile || {};
  const phase = normalizePhase(adsProfile.phase || input.phase);
  const budgetChangePolicy = normalizeBudgetChangePolicy(adsProfile.budget_change_policy || input.budgetChangePolicy);
  const spend = safeNumber(input.spend);
  const conversions = safeNumber(input.conversions || input.conv);
  const clicks = safeNumber(input.clicks);
  const impressions = safeNumber(input.impressions || input.impr);
  const targetCpa = safeNumber(adsProfile.target_cpa || input.targetCpa);
  const allTimeConversions = safeNumber(input.allTimeConversions);
  const cpa = conversions > 0 ? spend / conversions : 0;
  const ctr = impressions > 0 ? clicks / impressions : 0;

  let mode = 'Maximize Conversions';
  let reason = 'fase optimasi dasar, fokus kumpulkan sinyal konversi tanpa mengubah budget.';

  if (phase === 'learning') {
    if (conversions === 0 && spend >= Math.max(targetCpa > 0 ? targetCpa * 0.6 : 50000, 50000)) {
      mode = 'Maximize Clicks';
      reason = 'fase learning dengan spend tanpa conversion, jadi fokus dulu ke query intent dan volume klik berkualitas.';
    } else {
      mode = 'Maximize Conversions';
      reason = 'fase learning masih membangun sinyal conversion yang cukup untuk bidding yang lebih ketat.';
    }
  } else if (phase === 'optimize') {
    if (targetCpa > 0 && Math.max(conversions, allTimeConversions) >= 15) {
      mode = 'Target CPA';
      reason = `fase optimize dengan data conversion cukup, jadi bidding diarahkan ke target CPA ${targetCpa}.`;
    } else {
      mode = 'Maximize Conversions';
      reason = 'fase optimize tetapi data conversion belum cukup kuat untuk Target CPA yang stabil.';
    }
  } else if (phase === 'scale') {
    if (targetCpa > 0 && Math.max(conversions, allTimeConversions) >= 30) {
      mode = 'Target CPA';
      reason = `fase scale dengan evidence conversion kuat, jadi scale dikendalikan pakai target CPA ${targetCpa}.`;
    } else {
      mode = 'Maximize Conversions';
      reason = 'fase scale aktif, tetapi evidence conversion belum stabil untuk Target CPA penuh.';
    }
  }

  const canSuggestBudgetChange = budgetChangePolicy !== 'no-change';
  const budgetGuardNote = canSuggestBudgetChange
    ? 'Budget change diperbolehkan hanya pada winner yang konsisten.'
    : 'Policy aktif: no-budget-change, jadi engine hanya boleh usul bid, mode, query, dan match-type shift tanpa menaikkan budget total.';

  const recommendations = [`Mode bidding: ${mode}. Alasan: ${reason}`];

  if (phase === 'learning') {
    recommendations.push('Jangan scale budget dulu; stabilkan search term, audience, dan creative winners.');
  }
  if (phase === 'optimize') {
    recommendations.push('Alihkan tekanan bidding ke keyword atau campaign winners dan kurangi broad yang CPA-nya bocor.');
  }
  if (phase === 'scale') {
    recommendations.push('Scale coverage hanya pada campaign dengan CTR sehat dan query intent sudah tervalidasi.');
  }
  if (ctr > 0 && ctr < 0.015) {
    recommendations.push('CTR rendah, jadi refresh headline dan offer sebelum mendorong scale lebih jauh.');
  }
  if (cpa > 0 && targetCpa > 0 && cpa > targetCpa) {
    recommendations.push(`CPA saat ini di atas target (${Math.round(cpa)} > ${targetCpa}), jadi bid dan query harus diperketat.`);
  }
  if (!canSuggestBudgetChange) {
    recommendations.push('No-budget-change guard aktif: pertahankan budget total dan fokus redistribusi intent atau bid.');
  }

  return {
    phase,
    budgetChangePolicy,
    mode,
    reason,
    targetCpa,
    cpa,
    ctr,
    budgetGuardNote,
    recommendations,
    canSuggestBudgetChange,
  };
}

module.exports = {
  normalizePhase,
  normalizeBudgetChangePolicy,
  choosePhaseAwareBiddingPlan,
};