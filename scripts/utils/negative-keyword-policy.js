'use strict';

const DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS = {
  minSpend: Math.max(0, Number(process.env.NEGATIVE_KW_MIN_SPEND || 30000)),
  minClicks: Math.max(1, Number(process.env.NEGATIVE_KW_MIN_CLICKS || 3)),
};

function parseStoredKeywordList(raw) {
  if (Array.isArray(raw)) {
    return raw.map((value) => String(value || '').trim()).filter(Boolean);
  }

  const text = String(raw || '').trim();
  if (!text) return [];

  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) {
      return parsed.map((value) => String(value || '').trim()).filter(Boolean);
    }
  } catch {
    // Fall through to CSV mode.
  }

  return text.split(',').map((value) => value.trim()).filter(Boolean);
}

function normalizeTerm(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toKeywordTokens(text) {
  return normalizeTerm(text)
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length >= 3);
}

function domainToKeywordTokens(domain) {
  const host = String(domain || '')
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .trim();

  if (!host) return [];

  const parts = host.split('.').filter(Boolean);
  const coreParts = parts[0] === 'www' ? parts.slice(1) : parts;
  const tokens = [];

  for (const part of coreParts) {
    tokens.push(...part.split(/[-_]/g));
  }

  return tokens
    .map((token) => token.trim())
    .filter((token) => token.length >= 3 && !['com', 'net', 'org', 'co', 'id', 'biz'].includes(token));
}

function uniqueNormalizedKeywords(values) {
  const seen = new Set();
  const result = [];

  for (const value of values || []) {
    const normalized = normalizeTerm(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

function containsHighIntentSignals(searchTerm) {
  const norm = normalizeTerm(searchTerm);
  if (!norm) return false;

  const signals = [
    'jasa', 'harga', 'biaya', 'paket', 'promo', 'beli', 'order', 'booking',
    'vendor', 'supplier', 'resmi', 'terdekat', 'company', 'service', 'tour',
    'travel', 'agent', 'agen', 'call', 'hubungi', 'konsultan',
  ];

  return signals.some((keyword) => norm.includes(keyword));
}

function findKeywordMatch(searchTerm, keywords) {
  const normTerm = normalizeTerm(searchTerm);
  if (!normTerm) return null;

  for (const keyword of keywords || []) {
    const normKeyword = normalizeTerm(keyword);
    if (!normKeyword || normKeyword.length < 3) continue;
    if (normTerm.includes(normKeyword)) return normKeyword;
  }

  return null;
}

function buildClientNegativeKeywordContext(input = {}) {
  const rawProtectedKeywords = [
    ...parseStoredKeywordList(input.protectedKeywords),
    ...toKeywordTokens(input.clientName),
    ...toKeywordTokens(input.product),
    ...domainToKeywordTokens(input.clientDomain),
  ];

  const competitorDomainValues = parseStoredKeywordList(input.competitorDomains);
  const rawCompetitorKeywords = [
    ...parseStoredKeywordList(input.competitorKeywords),
    ...competitorDomainValues,
    ...competitorDomainValues.flatMap((domain) => domainToKeywordTokens(domain)),
  ];

  return {
    protectedKeywords: uniqueNormalizedKeywords(rawProtectedKeywords),
    competitorKeywords: uniqueNormalizedKeywords(rawCompetitorKeywords),
  };
}

function classifyNegativeKeywordRow(row, context = {}, thresholds = DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS) {
  const clicks = Number(row?.clicks || 0);
  const spend = Number(row?.spend || 0);
  const searchTerm = String(row?.searchTerm || '').trim();
  const reason = String(row?.reason || 'Waste tanpa konversi');
  const minSpend = Math.max(0, Number(thresholds?.minSpend || DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS.minSpend));
  const minClicks = Math.max(1, Number(thresholds?.minClicks || DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS.minClicks));

  const protectedMatch = findKeywordMatch(searchTerm, context.protectedKeywords);
  if (protectedMatch) {
    return {
      bucket: 'approval',
      row: {
        ...row,
        riskLevel: 'brand_or_protected',
        riskReason: protectedMatch,
        reason: `${reason}; high-risk protected term: ${protectedMatch}`,
      },
    };
  }

  const competitorMatch = findKeywordMatch(searchTerm, context.competitorKeywords);
  if (competitorMatch) {
    return {
      bucket: 'approval',
      row: {
        ...row,
        riskLevel: 'competitor_term',
        riskReason: competitorMatch,
        reason: `${reason}; high-risk competitor term: ${competitorMatch}`,
      },
    };
  }

  if (containsHighIntentSignals(searchTerm)) {
    return {
      bucket: 'approval',
      row: {
        ...row,
        riskLevel: 'high_intent',
        riskReason: 'buying_intent',
        reason: `${reason}; high-risk buying-intent term`,
      },
    };
  }

  const hasStrongEvidence = spend >= minSpend || clicks >= minClicks;
  if (!hasStrongEvidence) {
    return {
      bucket: 'observe',
      row: {
        ...row,
        riskLevel: 'low_evidence',
        riskReason: 'low_evidence',
        reason: `${reason}; monitor only (low evidence)`,
      },
    };
  }

  return {
    bucket: 'auto_apply',
    row: {
      ...row,
      riskLevel: 'low_risk_generic',
      riskReason: 'generic_waste',
      reason: `${reason}; auto-apply low-risk generic waste`,
    },
  };
}

function classifyNegativeKeywordRows(rows, context = {}, thresholds = DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS) {
  const autoApplyRows = [];
  const approvalRows = [];
  const observeRows = [];

  for (const row of rows || []) {
    const classified = classifyNegativeKeywordRow(row, context, thresholds);
    if (classified.bucket === 'approval') {
      approvalRows.push(classified.row);
      continue;
    }
    if (classified.bucket === 'observe') {
      observeRows.push(classified.row);
      continue;
    }
    autoApplyRows.push(classified.row);
  }

  return {
    autoApplyRows,
    approvalRows,
    observeRows,
  };
}

module.exports = {
  DEFAULT_NEGATIVE_KEYWORD_THRESHOLDS,
  buildClientNegativeKeywordContext,
  classifyNegativeKeywordRow,
  classifyNegativeKeywordRows,
  containsHighIntentSignals,
  findKeywordMatch,
  normalizeTerm,
  parseStoredKeywordList,
};