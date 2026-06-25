/**
 * Server-Side Validation Middleware for chat-server.js
 * Mirrors frontend validate.ts schemas for consistent validation
 */

function validateRequired(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    return `${fieldName} is required`;
  }
  return null;
}

function validateString(value, fieldName, options = {}) {
  if (typeof value !== 'string') {
    return `${fieldName} must be a string`;
  }
  if (options.minLength && value.length < options.minLength) {
    return `${fieldName} must be at least ${options.minLength} characters`;
  }
  if (options.maxLength && value.length > options.maxLength) {
    return `${fieldName} must be at most ${options.maxLength} characters`;
  }
  if (options.pattern && !options.pattern.test(value)) {
    return `${fieldName} format is invalid`;
  }
  return null;
}

function validateEmail(value) {
  if (typeof value !== 'string') return 'Email must be a string';
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(value)) return 'Invalid email format';
  return null;
}

function validateNumber(value, fieldName, options = {}) {
  if (typeof value !== 'number' || isNaN(value)) {
    return `${fieldName} must be a valid number`;
  }
  if (options.integer && !Number.isInteger(value)) {
    return `${fieldName} must be an integer`;
  }
  if (options.min !== undefined && value < options.min) {
    return `${fieldName} must be at least ${options.min}`;
  }
  if (options.max !== undefined && value > options.max) {
    return `${fieldName} must be at most ${options.max}`;
  }
  return null;
}

function validateEnum(value, fieldName, allowed) {
  if (!allowed.includes(value)) {
    return `${fieldName} must be one of: ${allowed.join(', ')}`;
  }
  return null;
}

function validateUrl(value, fieldName) {
  if (typeof value !== 'string') return `${fieldName} must be a string`;
  try {
    new URL(value);
    return null;
  } catch {
    return `${fieldName} must be a valid URL`;
  }
}

function validateSchema(data, schema) {
  const errors = [];
  const sanitized = {};

  for (const [field, validator] of Object.entries(schema)) {
    // Pass full data so validators can peek at sibling fields
    const error = validator(data[field], data);
    if (error) {
      errors.push(error);
    } else {
      sanitized[field] = data[field];
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    sanitized,
  };
}

// Express middleware
function validateBody(schema) {
  return (req, res, next) => {
    const result = validateSchema(req.body || {}, schema);
    if (!result.valid) {
      return res.status(400).json({
        error: 'Validation failed',
        details: result.errors,
      });
    }
    req.validatedBody = result.sanitized;
    next();
  };
}

// Common schemas
const schemas = {
  clientOnboard: {
    nama: (v) => validateRequired(v, 'Nama'),
    email: (v) => validateRequired(v, 'Email') || validateEmail(v),
    domain: (v) => validateRequired(v, 'Domain') || validateUrl(v, 'Domain'),
    layanan: (v) => validateRequired(v, 'Layanan'),
    status: (v) => validateEnum(v, 'Status', ['active', 'inactive', 'pending']),
  },
  clientUpdate: {
    nama: (v) => v !== undefined ? validateString(v, 'Nama', { maxLength: 100 }) : null,
    email: (v) => v !== undefined ? validateEmail(v) : null,
    domain: (v) => v !== undefined ? validateUrl(v, 'Domain') : null,
    status: (v) => v !== undefined ? validateEnum(v, 'Status', ['active', 'inactive', 'pending']) : null,
  },
  actionTrigger: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    action_type: (v) => validateRequired(v, 'Action type'),
    params: (v) => {
      if (v && typeof v !== 'object') return 'Params must be an object';
      return null;
    },
  },
  workerAction: {
    worker_id: (v) => validateRequired(v, 'Worker ID'),
    action: (v) => validateEnum(v, 'Action', ['run', 'pause', 'reset']),
  },
  queueAction: {
    action: (v) => validateRequired(v, 'Action'),
    reason: (v) => {
      if (v && typeof v !== 'string') return 'Reason must be a string';
      return null;
    },
  },
  lpAuditRun: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    url: (v) => v ? validateUrl(v, 'URL') : null,
  },
  whatsappUpdate: {
    phone_number_id: (v) => v !== undefined ? validateString(v, 'Phone Number ID', { minLength: 1 }) : null,
    token: (v) => v !== undefined ? validateString(v, 'Token', { minLength: 1 }) : null,
  },
  marketSearch: {
    keyword: (v) => validateRequired(v, 'Keyword'),
    max_results: (v) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Max Results', { min: 1, max: 50, integer: true });
    },
  },
  pagination: {
    page: (v) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Page', { min: 1, integer: true });
    },
    limit: (v) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Limit', { min: 1, max: 100, integer: true });
    },
  },
  syncAds: {
    daysBack: (v) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Days Back', { min: 1, max: 365, integer: true });
    },
  },
  campaignStatus: {
    status: (v) => validateEnum(v, 'Status', ['pause', 'resume']),
    dryRun: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Dry run must be a boolean';
      return null;
    },
  },
  credentialUpsert: {
    platform: (v) => validateRequired(v, 'Platform'),
    account_id: (v) => v !== undefined ? validateString(v, 'Account ID', { minLength: 1 }) : null,
    refresh_token: (v) => v !== undefined ? validateString(v, 'Refresh Token', { minLength: 1 }) : null,
    google_email: (v) => v !== undefined ? validateEmail(v) : null,
    notes: (v) => v !== undefined ? validateString(v, 'Notes', { maxLength: 500 }) : null,
  },
  credentialToggle: {
    is_active: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'is_active must be a boolean';
      return null;
    },
  },
  cronRun: {
    // Accept either `name` or `job_name` for client compatibility.
    // If either is present, validation passes (handler reads from either).
    name: (v, data) => (v || data?.job_name) ? null : validateRequired(v, 'Job Name'),
    job_name: (v, data) => (v || data?.name) ? null : validateRequired(v, 'Job Name'),
  },
  cronToggle: {
    job_name: (v, data) => (v || data?.name) ? null : validateRequired(v, 'Job Name'),
    name: (v, data) => (v || data?.job_name) ? null : validateRequired(v, 'Job Name'),
    enabled: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Enabled must be a boolean';
      return null;
    },
  },
  playbookGenerate: {
    niche: (v) => validateRequired(v, 'Niche'),
    template: (v) => v !== undefined ? validateString(v, 'Template', { maxLength: 100 }) : null,
  },
  outboundPipeline: {
    step: (v) => v !== undefined ? validateEnum(v, 'Step', ['orchestrator', 'research', 'maps_scrape', 'web_enrich', 'social', 'score', 'email_send', 'report']) : null,
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
    dryRun: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Dry run must be a boolean';
      return null;
    },
  },
  outboundCampaign: {
    name: (v) => validateRequired(v, 'Name'),
    client_id: (v) => validateRequired(v, 'Client ID'),
    status: (v) => v !== undefined ? validateEnum(v, 'Status', ['active', 'paused', 'completed']) : null,
  },
  outboundCampaignStatus: {
    status: (v) => validateRequired(v, 'Status'),
  },
  outboundDNC: {
    email: (v) => v !== undefined ? validateEmail(v) : null,
    phone: (v) => v !== undefined ? validateString(v, 'Phone', { minLength: 10 }) : null,
    reason: (v) => v !== undefined ? validateString(v, 'Reason', { maxLength: 500 }) : null,
  },
  skillToggle: {
    skill_id: (v) => validateRequired(v, 'Skill ID'),
    enabled: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Enabled must be a boolean';
      return null;
    },
  },
  aiExecute: {
    prompt: (v) => validateRequired(v, 'Prompt'),
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
  },
  briefSend: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    type: (v) => v !== undefined ? validateEnum(v, 'Type', ['morning', 'evening', 'weekly']) : null,
  },
  reportSend: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    report_type: (v) => v !== undefined ? validateEnum(v, 'Report Type', ['weekly', 'monthly']) : null,
  },
  competitorsAdd: {
    domain: (v) => validateRequired(v, 'Domain') || validateUrl(v, 'Domain'),
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
  },
  queueBulk: {
    items: (v) => {
      if (v === undefined) return 'Items is required';
      if (!Array.isArray(v)) return 'Items must be an array';
      if (v.length === 0) return 'Items cannot be empty';
      return null;
    },
  },
  diagnosisRun: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    question: (v) => v !== undefined ? validateString(v, 'Question', { minLength: 5, maxLength: 500 }) : null,
  },
  clientServiceStop: {
    service: (v) => validateRequired(v, 'Service'),
  },
  gscResubmit: {
    urls: (v) => {
      if (v === undefined) return null;
      if (!Array.isArray(v)) return 'URLs must be an array';
      return null;
    },
  },
  skillsMatrix: {
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
  },
  provisionDrive: {
    drive_type: (v) => v !== undefined ? validateEnum(v, 'Drive Type', ['ads', 'seo', 'analytics', 'meta', 'docs']) : null,
  },
  reportSettings: {
    schedule: (v) => v !== undefined ? validateEnum(v, 'Schedule', ['daily', 'weekly', 'monthly']) : null,
    channel: (v) => v !== undefined ? validateEnum(v, 'Channel', ['email', 'whatsapp', 'telegram']) : null,
  },
  clientContact: {
    name: (v) => v !== undefined ? validateString(v, 'Name', { maxLength: 100 }) : null,
    email: (v) => v !== undefined ? validateEmail(v) : null,
    phone: (v) => v !== undefined ? validateString(v, 'Phone', { minLength: 10 }) : null,
  },
  settings: {
    key: (v) => v !== undefined ? validateString(v, 'Key', { maxLength: 100 }) : null,
    value: (v) => v !== undefined ? validateString(v, 'Value', { maxLength: 500 }) : null,
  },
  seoKeywords: {
    keywords: (v) => {
      if (v === undefined) return null;
      if (!Array.isArray(v)) return 'Keywords must be an array';
      return null;
    },
  },
  outboundScrape: {
    query: (v) => validateRequired(v, 'Query'),
    location: (v) => v !== undefined ? validateString(v, 'Location', { maxLength: 100 }) : null,
  },
  outboundImport: {
    source: (v) => v !== undefined ? validateEnum(v, 'Source', ['csv', 'sheet', 'manual']) : null,
  },
  oauthExchange: {
    platform: (v) => validateRequired(v, 'Platform'),
    code: (v) => v !== undefined ? validateString(v, 'Code', { minLength: 1 }) : null,
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
  },
  credentialCheck: {
    platform: (v) => v !== undefined ? validateEnum(v, 'Platform', ['google_ads', 'ga4', 'gsc', 'meta_ads']) : null,
    client_id: (v) => v !== undefined ? validateString(v, 'Client ID', { minLength: 1 }) : null,
  },
  promptsUpdate: {
    content: (v) => v !== undefined ? validateString(v, 'Content', { maxLength: 10000 }) : null,
  },
  lpAuditPush: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    queue_type: (v) => v !== undefined ? validateEnum(v, 'Queue Type', ['brain', 'human', 'worker']) : null,
  },
  lpAuditAI: {
    client_id: (v) => validateRequired(v, 'Client ID'),
    prompt: (v) => v !== undefined ? validateString(v, 'Prompt', { maxLength: 1000 }) : null,
  },
  supervisionReset: {
    worker: (v) => validateRequired(v, 'Worker'),
  },
  clientPullLatest: {
    daysBack: (v) => {
      if (v === undefined) return null;
      return validateNumber(v, 'Days Back', { min: 1, max: 90, integer: true });
    },
  },
  aiLearn: {
    job_type: (v) => v !== undefined ? validateString(v, 'Job Type', { maxLength: 50 }) : null,
  },
  learningTrigger: {
    force: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Force must be a boolean';
      return null;
    },
  },
  outboundCampaignUpdate: {
    name: (v) => v !== undefined ? validateString(v, 'Name', { maxLength: 100 }) : null,
    offer: (v) => v !== undefined ? validateString(v, 'Offer', { maxLength: 500 }) : null,
    status: (v) => v !== undefined ? validateEnum(v, 'Status', ['draft', 'active', 'paused', 'completed']) : null,
  },
  outboundSchedule: {
    scheduled_at: (v) => v !== undefined ? validateString(v, 'Scheduled At', { minLength: 10 }) : null,
    timezone: (v) => v !== undefined ? validateString(v, 'Timezone', { maxLength: 50 }) : null,
  },
  marketAutoRun: {
    force: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'Force must be a boolean';
      return null;
    },
  },
  smtpActivate: {
    is_active: (v) => {
      if (v === undefined) return null;
      if (typeof v !== 'boolean') return 'is_active must be a boolean';
      return null;
    },
  },
  outboundClientActivate: {
    sender_name: (v) => v !== undefined ? validateString(v, 'Sender Name', { maxLength: 100 }) : null,
    sender_email: (v) => v !== undefined ? validateEmail(v) : null,
  },
};

module.exports = {
  validateBody,
  validateSchema,
  schemas,
  validateRequired,
  validateString,
  validateEmail,
  validateNumber,
  validateEnum,
  validateUrl,
};