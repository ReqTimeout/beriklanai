# 🤖 KATALOG AI/LLM PIPELINE

> Dokumentasi lengkap pipeline AI/LLM untuk pengambilan keputusan,
> strategi, dan eksekusi otomatis di Beriklan Agency OS.

---

## 1. ARSITEKTUR AI PIPELINE

```
┌─────────────────────────────────────────────────────────────────┐
│                    INPUT LAYER                                   │
│  User Question │ System Trigger │ Cron Schedule │ Webhook       │
└───────────────────────────┬─────────────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────────┐
│                    ORCHESTRATION LAYER                            │
│                                                                   │
│  ┌──────────────────────┐  ┌──────────────────────────────────┐  │
│  │  agency-strategist   │  │  openclaw-controller              │  │
│  │  diagnostic.js       │  │  (Main loop, runs every 4h)       │  │
│  │  6-Layer Diagnostic  │  │  AI Learning → Strategist → Queue │  │
│  └──────────┬───────────┘  │  → Memory Indexer → Ads Loop      │  │
│             │              └──────────────────────────────────┘  │
└─────────────┼────────────────────────────────────────────────────┘
              │
┌─────────────▼────────────────────────────────────────────────────┐
│                    AI/LLM ROUTING LAYER                            │
│                                                                   │
│  ┌────────────────────┐  ┌────────────────┐  ┌───────────────┐  │
│  │  BRAIN-BRIDGE      │  │  OPENROUTER    │  │  GEMINI       │  │
│  │  (GPT-4.1 via      │  │  (Free Models)  │  │  (API Key)   │  │
│  │   OpenClaw Agent)  │  │  Gemini/Llama  │  │  BRAIN/FAST  │  │
│  │  → Strategy        │  │  → Worker/SEO  │  │  → Deep       │  │
│  │  → Decision        │  │  → Daily tasks │  │  → Analysis   │  │
│  └────────────────────┘  └────────────────┘  └───────────────┘  │
└───────────────────────────┬─────────────────────────────────────┘
                            │
┌───────────────────────────▼─────────────────────────────────────┐
│                    OUTPUT LAYER                                   │
│                                                                   │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────────────┐   │
│  │ Strategy │ │ Queue    │ │ Auto-    │ │ Report/Brief     │   │
│  │ Actions  │ │ (Approv) │ │ Execute  │ │ Generate & Send  │   │
│  └──────────┘ └──────────┘ └──────────┘ └──────────────────┘   │
└──────────────────────────────────────────────────────────────────┘
```

---

## 2. MODEL ROUTING (4-TIER)

| Tier | Model | Provider | Use Case | Cost | Script |
|------|-------|----------|----------|------|--------|
| **1** | GPT-4.1 (via OpenClaw) | OpenClaw Brain | Strategy, Decision, Complex analysis | ✅ Paid (key) | `brain-bridge.js` |
| **2** | Gemini 2.0 Flash | OpenRouter (Free) | Worker tasks, SEO, Reports | ✅ Free | `openrouter-client.js` |
| **3** | Llama 3.1 8B / Qwen 72B | OpenRouter (Free) | Fallback tier 1 | ✅ Free | `openrouter-client.js` |
| **4** | Gemini 1.5 Flash | Google AI | Deep analysis, strategist | ✅ Key | `gemini-strategist.js` |

### Routing Logic:

```javascript
// brain-bridge.js — Priority routing
if (task === 'strategy' || task === 'decision') {
    return callBrainStrategy(systemPrompt, userPrompt);
    // → OpenClaw Agent → GPT-4.1
} else {
    return callOpenRouterWithFallback(prompt);
    // → Gemini 2.0 Flash → Llama 3.1 → Qwen → Mistral
}
```

### Model Configuration:

```bash
# OpenRouter Free Models (configured via .env)
OPENROUTER_FREE_MODEL_PRIMARY=google/gemini-2.0-flash-exp:free
OPENROUTER_FREE_MODEL_SECONDARY=meta-llama/llama-3.1-8b-instruct:free
OPENROUTER_FREE_MODEL_TERTIARY=openrouter/free
OPENROUTER_FREE_MODEL_QUATERNARY=qwen/qwen-2.5-72b-instruct:free
OPENROUTER_FREE_MODEL_QUINARY=mistralai/mistral-7b-instruct:free

# Gemini API (for strategist)
GEMINI_API_KEY=...

# OpenClaw Brain Model (configured in openclaw.json)
# Default: GPT-4.1
```

---

## 3. KEY AI SCRIPTS

### 3.1 Brain Bridge (`scripts/middleware/brain-bridge.js`)

**Fungsi**: Jembatan utama ke OpenClaw Brain (GPT-4.1) untuk strategi & keputusan.

```javascript
// Call pattern:
const result = await callBrainStrategy(systemPrompt, userPrompt, {
    thinking: 'medium',    // low | medium | high
    timeout: 120,          // seconds
    includeGrounding: true // include SOP context
});
// Returns: { success, content, model, elapsed }
```

### 3.2 OpenRouter Client (`scripts/openrouter-client.js`)

**Fungsi**: Multi-model fallback chain untuk worker tasks.

**Fallback Chain:**
1. `google/gemini-2.0-flash-exp:free` (primary)
2. `meta-llama/llama-3.1-8b-instruct:free`
3. `openrouter/free`
4. `qwen/qwen-2.5-72b-instruct:free`
5. `mistralai/mistral-7b-instruct:free`
6. `google/gemini-flash-1.5-8b-exp:free`
7. `nvidia/llama-3.1-nemotron-70b-instruct:free`
8. `huggingfaceh4/zephyr-7b-beta:free`

### 3.3 Gemini Strategist (`scripts/middleware/gemini-strategist.js`)

**Fungsi**: Deep strategic analysis via Gemini API.

**Tiers:**
- `BRAIN` — Full analysis with all data
- `FAST` — Quick analysis for daily tasks
- `NANO` — Minimal analysis for simple decisions

### 3.4 Agency Strategist (`skills/agency-strategist/`)

**Fungsi**: Cross-divisional diagnostic engine. Trigger untuk pertanyaan performa.

```bash
# Run diagnostic:
node skills/agency-strategist/scripts/diagnostic.js \
  --client <client_id> \
  --question "kenapa-tidak-ada-klik" \
  --verbose
```

**6-Layer Diagnostic:**
1. **Google Ads** — Campaign, budget, CTR, keywords
2. **GA4** — Sessions, bounce rate, conversions
3. **GSC** — Top queries, position, clicks
4. **SEO** — Keywords, articles, rankings
5. **Meta Ads** — Campaigns, spend, pixel events
6. **Outbound** — Prospects, response rate

---

## 4. DECISION AUTHORITY MATRIX

| Level | Authority | Examples | Action |
|-------|-----------|----------|--------|
| 🔴 **AUTO-EXECUTE** | No confirmation | Alert critical, retry pending keywords | Execute langsung |
| 🟡 **RULES-BASED** | Rules + AI | CPA > 150% target, CTR < 2%, Bounce > 70% | Diagnostic → Rules-based fix |
| 🟢 **ESCALATE** | Boss approval | Budget > 20% change, new campaign | Queue for approval |

### Implementation:

```javascript
// config/skill-task-map.json — Skill mapping per task
"ads-health-daily": ["digital-marketing", "campaign-optimizer", "policy-compliance-skill"]
```

---

## 5. AI LEARNING ENGINE

### Pipeline:

```
Data Collection → RAG Context → Marketing Analysis → Strategy Generation → Queue → Execute → Learn
```

### Key Components:

| Component | File | Function |
|-----------|------|----------|
| AI Learning Engine | `scripts/middleware/ai-learning-engine.js` | Core learning, reads all client data |
| RAG Pattern Learner | `scripts/rag-pattern-learner.js` | Extract & store strategy patterns |
| RAG Query Engine | `scripts/rag-query-engine.js` | Semantic search for similar patterns |
| Pattern Analyzer | `scripts/google-ads-pattern-analyzer.js` | Campaign pattern extraction |
| Playbook Generator | `scripts/playbook-generator.js` | Generate playbooks from winning patterns |

### Data Flow:

```
ads_snapshots → ai-learning-engine → RAG Context → Strategy → Queue
     ↓                                                 ↓
gsc_snapshots                                    approval_status
     ↓                                                 ↓
keywords                                          execute → report
```

---

## 6. SELF-EVOLVING SYSTEM

| Loop | Schedule | Script | Function |
|------|----------|--------|----------|
| **Daily** | 06:00 WIB | `scripts/self-evolving/daily-observer.js` | Collect metrics, detect anomalies |
| **Weekly** | Sunday 20:00 | `scripts/self-evolving/weekly-analyzer.js` | Deep analysis, generate insights |
| **Session** | Startup | `scripts/self-evolving/startup-review.js` | Health check, refresh division map |

### Memory Tiering:

```
HOT  → /root/memory-tiering/HOT/    — Active issues, current KPIs
WARM → /root/memory-tiering/WARM/   — Emerging patterns (3x repeats)
COLD → /root/memory-tiering/COLD/   — Proven strategies, validated learnings
```

---

## 7. AI SCRIPTS DETAIL

| Script | Path | Lines | Fungsi |
|--------|------|-------|--------|
| Brain Bridge | `scripts/middleware/brain-bridge.js` | 344 | OpenClaw Brain integration |
| OpenRouter Client | `scripts/openrouter-client.js` | 1,225 | Multi-model fallback routing |
| Gemini Strategist | `scripts/middleware/gemini-strategist.js` | ~500 | Deep strategic analysis |
| AI Learning Engine | `scripts/middleware/ai-learning-engine.js` | 1,231 | Core learning & strategy |
| LLM Bridge | `scripts/middleware/llm-bridge.js` | ~300 | Generic LLM provider bridge |
| RAG Pattern Learner | `scripts/rag-pattern-learner.js` | ~600 | Pattern extraction & storage |
| RAG Query Engine | `scripts/rag-query-engine.js` | ~400 | Semantic pattern search |
| Agency Strategist | `skills/agency-strategist/scripts/diagnostic.js` | ~800 | 6-layer diagnostic engine |
| Self-Improving | `scripts/self-improving.js` | ~500 | Memory & learning system |
| Pipeline Strategist | `scripts/pipeline-strategist.js` | 4,721 | Cross-channel strategist |

---

## 8. INTEGRASI UNTUK DIVISION DASHBOARD

### Cara Memanggil AI dari Frontend:

```javascript
// 1. Via API - Ask Brain
const response = await fetch('/api/admin/ask-brain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        message: "Analisa performa Google Ads client X",
        context: { clientId: "client_xxx" }
    })
});

// 2. Via API - Run Diagnostic
const diagnosis = await fetch('/api/admin/diagnosis/:id/run', {
    method: 'POST'
});

// 3. Via API - Get AI Insights
const insights = await fetch('/api/admin/clients/:id/ai-insights');

// 4. Via WebSocket (real-time)
ws.send(JSON.stringify({
    channel: 'ai-learning',
    event: 'subscribe'
}));
```

### Data yang Disediakan AI untuk Dashboard:

| Data | API Endpoint | Format |
|------|-------------|--------|
| Division Scores | `GET /api/admin/division-scores` | JSON Array |
| AI Insights | `GET /api/admin/clients/:id/ai-insights` | JSON |
| Strategy Actions | `GET /api/admin/strategy-actions` | JSON Array |
| Learning Status | `GET /api/admin/ai-learning/status` | JSON |
| Worker Health | `GET /api/admin/workers/status` | JSON Array |
| Campaign Diagnosis | `POST /api/admin/campaign/diagnosis` | JSON |

---

## 9. DIAGNOSTIC OUTPUT FORMAT

```json
{
    "rootCause": "Kampanye tidak mendapatkan impressions karena lokasi targeting terlalu sempit",
    "dataEvidence": {
        "googleAds": {
            "campaigns": 3,
            "totalSpend": 250000,
            "ctr": 1.2,
            "cpa": 45000
        },
        "ga4": {
            "sessions": 1250,
            "bounceRate": 68,
            "conversions": 8
        }
    },
    "recommendations": [
        {
            "category": "🗺️ GEOGRAPHY",
            "action": "Ubah lokasi dari Jakarta saja → Jabodetabek + Bandung",
            "priority": "HIGH"
        },
        {
            "category": "💰 BIDDING",
            "action": "Ganti Maximize Clicks → Target CPA Rp 35,000",
            "priority": "MEDIUM"
        }
    ],
    "timeline": {
        "now": "Perluas lokasi targeting",
        "today": "Optimasi bidding strategy",
        "besok": "Review ad copy"
    }
}
```

---

## 10. SKILL AI YANG TERINSTAL

| Skill | Lokasi | Fungsi |
|-------|--------|--------|
| agency-strategist | `skills/agency-strategist/` | Cross-divisional diagnostic |
| agency-os | `skills/agency-os/` | Agency OS operations |
| google-ads-strategist | `skills/google-ads-strategist/` | Google Ads strategy |
| campaign-optimizer | `skills/campaign-optimizer/` | Campaign optimization |
| keyword-miner | `skills/keyword-miner/` | Keyword research & mining |
| portfolio-strategy-skill | `skills/portfolio-strategy-skill/` | Portfolio-level strategy |
| causal-attribution-skill | `skills/causal-attribution-skill/` | Attribution modeling |
| executive-narrative-skill | `skills/executive-narrative-skill/` | Report narrative generation |
| digital-marketing | `skills/digital-marketing/` | Cross-channel orchestration |
| playbook-system | `skills/playbook-system/` | Playbook generation |
| self-improving | `skills/self-improving/` | Self-learning system |
| experimentation-skill | `skills/experimentation-skill/` | A/B test framework |
| conversion-verification | `skills/conversion-verification/` | Conversion tracking audit |

---

## 11. QUICK START — DASHBOARD AI

### Step 1: Dapatkan Data Divisi
```javascript
const res = await fetch('/api/admin/division-scores');
const scores = await res.json();
// → [{ client_id, seo_score, google_ads_score, meta_ads_score, analytics_score, overall_score }]
```

### Step 2: Dapatkan AI Insights
```javascript
const res = await fetch('/api/admin/clients/:id/ai-insights');
const insights = await res.json();
// → { analysis, recommendations, confidence }
```

### Step 3: Dapatkan Real-time Updates via WebSocket
```javascript
const ws = new WebSocket('ws://localhost:3000');
ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    // → { channel: 'dashboard', type: 'score-update', payload: {...} }
};
```

### Step 4: Trigger AI Analysis
```javascript
const res = await fetch('/api/admin/clients/:id/ai-learn', { method: 'POST' });
const result = await res.json();
// → { success: true, jobId: '...', status: 'running' }
```
