# shared/events — Phase 2 slice 3

**Version:** `events-1.0.0-phase2`
**Purpose:** In-process pub/sub for decoupled component communication.

## Why pub/sub?

Cross-cutting concerns (logging, metrics, audit, notifications) shouldn't be
hard-coded into every business module. With a bus, any module can `emit('queue:item:executed', {id, clientId})`
and any number of listeners (audit writer, notify, dashboard counter) can
react without the emitter knowing about them.

## Two layers

| File | Role |
|------|------|
| `bus.js` | `makeBus({logger})` → returns `{on, once, off, emit, emitAsync, stats, ...}` |
| `names.js` | `EVENTS` constants — use these instead of raw strings |

## Public API

```js
const { makeBus, EVENTS } = require('./shared/events');
const bus = makeBus({ logger });

// Subscribe
const unsub = bus.on(EVENTS.QUEUE_ITEM_EXECUTED, (payload) => {
    // payload = { id, clientId, actionArea, result }
});

// Emit (sync — fire & forget)
bus.emit(EVENTS.QUEUE_ITEM_EXECUTED, { id: 123, clientId: 'pt-abc', actionArea: 'GOOGLE_ADS' });

// Emit and await all async listeners
await bus.emitAsync(EVENTS.QUEUE_ITEM_EXECUTED, payload, 5_000);

// Unsubscribe
unsub();

// One-shot
bus.once(EVENTS.WORKER_FAILED, (e) => console.error(e));

// Stats for /api/admin/system-health
const stats = bus.stats();
// { total_listeners: 7, events: { 'queue:item:executed': { listeners: 3, emits: 142, errors: 0 }, ... } }
```

## Event name convention

`domain:entity:verb` — e.g. `queue:item:executed`, `worker:started`, `notify:sent`.

Defined in `names.js` (`EVENTS.WORKER_STARTED` etc.) — always import the constant, never write a string.

## Error containment

A throwing listener (sync or async) is caught and logged; **it will not** crash the emitter or other listeners.
Use `bus.stats()` to see per-event error counts.

## Limits

- `setMaxListeners(50)` per event — Node prints a warning above this. Bump if you have many subscribers.
- In-process only — does NOT cross worker/process boundaries. For multi-process, use Redis pub/sub or DB outbox.

## When NOT to use

- Long-running async work (use a queue + worker, not an event handler)
- Persistent audit (write to DB, not just emit)
- Cross-process (use a real broker)

## Tests

```bash
node --test backend/shared/events/tests/events.test.js
```
