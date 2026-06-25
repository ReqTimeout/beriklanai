// filepath: backend/shared/metrics.js
// Phase 2 — In-memory metrics store (Prometheus-compatible shape).
// Counters + Histograms + Gauges. Exported text format for /api/admin/metrics.
//
// Usage:
//   const { metrics } = require('../shared/metrics');
//   metrics.inc('http_requests_total', { method: 'GET', route: '/api/admin/clients', status: '200' });
//   metrics.observe('http_request_duration_ms', { method: 'GET', route: '/api/admin/clients' }, 42);
//   metrics.set('process_uptime_seconds', {}, 1234.5);
//
// Label values are coerced to strings (Prometheus label contract).
// Histogram buckets are predefined per metric name; default is the
// standard latency ladder: 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000 ms.

const DEFAULT_BUCKETS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

function labelKey(labels) {
    if (!labels) return '';
    const keys = Object.keys(labels).sort();
    return keys.map((k) => `${k}=${labels[k]}`).join(',');
}

class Counter {
    constructor(name, help) {
        this.name = name;
        this.help = help || name;
        this.values = new Map(); // key -> { labels, value }
    }
    inc(labels = {}, v = 1) {
        const key = labelKey(labels);
        const cur = this.values.get(key) || { labels, value: 0 };
        cur.value += v;
        this.values.set(key, cur);
    }
}

class Gauge {
    constructor(name, help) {
        this.name = name;
        this.help = help || name;
        this.values = new Map();
    }
    set(labels = {}, v = 0) {
        const key = labelKey(labels);
        this.values.set(key, { labels, value: v });
    }
}

class Histogram {
    constructor(name, help, buckets = DEFAULT_BUCKETS) {
        this.name = name;
        this.help = help || name;
        this.buckets = buckets.slice().sort((a, b) => a - b);
        this.values = new Map(); // key -> { labels, buckets: Map<b, c>, count, sum }
    }
    observe(labels = {}, v = 0) {
        const key = labelKey(labels);
        let cur = this.values.get(key);
        if (!cur) {
            cur = { labels, buckets: new Map(), count: 0, sum: 0 };
            this.buckets.forEach((b) => cur.buckets.set(b, 0));
            this.values.set(key, cur);
        }
        cur.count += 1;
        cur.sum += v;
        for (const b of this.buckets) {
            if (v <= b) cur.buckets.set(b, cur.buckets.get(b) + 1);
        }
    }
}

class MetricsRegistry {
    constructor() {
        this.counters = new Map();
        this.gauges = new Map();
        this.histograms = new Map();
    }
    _counter(name, help) {
        if (!this.counters.has(name)) this.counters.set(name, new Counter(name, help));
        return this.counters.get(name);
    }
    _gauge(name, help) {
        if (!this.gauges.has(name)) this.gauges.set(name, new Gauge(name, help));
        return this.gauges.get(name);
    }
    _histogram(name, help, buckets) {
        if (!this.histograms.has(name)) this.histograms.set(name, new Histogram(name, help, buckets));
        return this.histograms.get(name);
    }
    inc(name, labels = {}, v = 1, help) {
        this._counter(name, help).inc(labels, v);
    }
    set(name, labels = {}, v = 0, help) {
        this._gauge(name, help).set(labels, v);
    }
    observe(name, labels = {}, v = 0, help, buckets) {
        this._histogram(name, help, buckets).observe(labels, v);
    }
    reset() {
        this.counters.clear();
        this.gauges.clear();
        this.histograms.clear();
    }
    /** Prometheus text exposition format */
    toPrometheus() {
        const out = [];
        for (const c of this.counters.values()) {
            out.push(`# HELP ${c.name} ${c.help}`);
            out.push(`# TYPE ${c.name} counter`);
            for (const { labels, value } of c.values.values()) {
                out.push(formatLine(c.name, labels, value));
            }
        }
        for (const g of this.gauges.values()) {
            out.push(`# HELP ${g.name} ${g.help}`);
            out.push(`# TYPE ${g.name} gauge`);
            for (const { labels, value } of g.values.values()) {
                out.push(formatLine(g.name, labels, value));
            }
        }
        for (const h of this.histograms.values()) {
            out.push(`# HELP ${h.name} ${h.help}`);
            out.push(`# TYPE ${h.name} histogram`);
            for (const { labels, buckets, count, sum } of h.values.values()) {
                let cumulative = 0;
                for (const b of h.buckets) {
                    cumulative = buckets.get(b); // already cumulative due to observe logic
                    out.push(formatLine(`${h.name}_bucket`, { ...labels, le: b }, cumulative));
                }
                out.push(formatLine(`${h.name}_bucket`, { ...labels, le: '+Inf' }, count));
                out.push(formatLine(`${h.name}_count`, labels, count));
                out.push(formatLine(`${h.name}_sum`, labels, sum));
            }
        }
        return out.join('\n') + '\n';
    }
}

function formatLine(name, labels, value) {
    const keys = Object.keys(labels);
    if (keys.length === 0) return `${name} ${value}`;
    const labelStr = keys.map((k) => `${k}="${String(labels[k]).replace(/"/g, '\\"')}"`).join(',');
    return `${name}{${labelStr}} ${value}`;
}

// Pre-register the canonical HTTP metrics so the latency middleware can
// just call .observe() without a setup step.
const metrics = new MetricsRegistry();
metrics._histogram('http_request_duration_ms', 'HTTP request duration in ms');
metrics._counter('http_requests_total', 'Total HTTP requests');
metrics._counter('http_errors_total', 'Total HTTP requests with status >= 500');

module.exports = { metrics, MetricsRegistry, DEFAULT_BUCKETS };
