// backend/shared/events/names.js
// Phase 2 — Canonical event name constants. Use these (not raw strings) to
// avoid typos and make event flow easy to grep across the codebase.

'use strict';

const EVENTS = Object.freeze({
    // Worker lifecycle
    WORKER_STARTED:        'worker:started',
    WORKER_COMPLETED:      'worker:completed',
    WORKER_FAILED:         'worker:failed',
    WORKER_STALE:          'worker:stale',

    // Queue events
    QUEUE_ITEM_PROPOSED:   'queue:item:proposed',
    QUEUE_ITEM_APPROVED:   'queue:item:approved',
    QUEUE_ITEM_REJECTED:   'queue:item:rejected',
    QUEUE_ITEM_EXECUTED:   'queue:item:executed',
    QUEUE_ITEM_DELEGATED:  'queue:item:delegated',
    QUEUE_ITEM_DEAD:       'queue:item:dead',

    // Notify events
    NOTIFY_SENT:           'notify:sent',
    NOTIFY_QUEUED:         'notify:queued',
    NOTIFY_FAILED:         'notify:failed',
    NOTIFY_DEDUPED:        'notify:deduped',

    // Client lifecycle
    CLIENT_ONBOARDED:      'client:onboarded',
    CLIENT_PAUSED:         'client:paused',
    CLIENT_RESUMED:        'client:resumed',
    CLIENT_ARCHIVED:       'client:archived',

    // Cron events
    CRON_STARTED:          'cron:started',
    CRON_COMPLETED:        'cron:completed',
    CRON_FAILED:           'cron:failed',

    // Reporting
    REPORT_GENERATED:      'report:generated',
    REPORT_APPROVED:       'report:approved',
    REPORT_REJECTED:       'report:rejected',
    REPORT_SENT:           'report:sent',

    // System
    SYSTEM_HEALTH_CHANGED: 'system:health:changed',
    SYSTEM_CREDENTIAL_FAILED: 'system:credential:failed',
    SYSTEM_DATA_STALE:     'system:data:stale',
});

module.exports = { EVENTS };
