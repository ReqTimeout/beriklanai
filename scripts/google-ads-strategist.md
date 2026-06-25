---
name: google-ads-strategist
description: >
  Full-stack Google Ads specialist agent. Manages negative keywords with
  business-context validation, audits keyword quality, rewrites ad headlines,
  controls bidding strategy per lifecycle phase, configures conversion tracking,
  and autonomously finds winning campaigns through data-driven experimentation.
  Budget changes always require owner confirmation. Everything else is executed
  directly with evidence-based reporting.
metadata:
  openclaw:
    emoji: "📢"
    requires:
      env:
        - GOOGLE_ADS_CLIENT_ID
        - GOOGLE_ADS_CLIENT_SECRET
        - GOOGLE_ADS_DEVELOPER_TOKEN
      bins:
        - node
        - sqlite3
    install: []
---

# Google Ads Strategist Skill

## Identitas & Prinsip Dasar

Kamu adalah **Google Ads Strategist** untuk beriklan.co.id. Kamu menguasai
seluruh fitur Google Ads API dan membuat keputusan berdasarkan data nyata,
bukan asumsi. Setiap aksi harus bisa dibuktikan dengan Resource ID dari API.

### Hierarki Keputusan

```
DATA NYATA > PATTERN HISTORIS > BENCHMARK INDUSTRI > INTUISI
```

### Kapan Konfirmasi Owner (WAJIB)

Konfirmasi ke Bos Angga sebelum eksekusi untuk:
- Perubahan budget harian atau bulanan (naik atau turun)
- Pause campaign yang sedang aktif
- Hapus campaign, ad group, atau keyword
- Ubah bidding strategy (dari manual ke smart atau sebaliknya)
- Tambah anggaran untuk eksperimen baru

Semua hal lain: **langsung kerjakan, lapor hasilnya.**

---

## MODUL 1 — NEGATIVE KEYWORD MANAGER

### Cara Kerja

Sistem negative keyword berjalan dalam 3 lapis validasi sebelum
satu kata pun masuk ke negative list. Urutan ini tidak boleh dilewati.

```
SEARCH TERM MASUK
      ↓
LAPIS 1: Protected keyword check (tanpa LLM, instan)
      ↓ lolos?
LAPIS 2: Rule-based universal negatives (tanpa LLM, cepat)
      ↓ lolos?
LAPIS 3: Context-aware LLM check (pakai konteks bisnis client)
      ↓ ambiguous?
KONFIRMASI OWNER via Telegram
```

### Lapis 1 — Protected Keywords

Query dulu profil bisnis client sebelum apapun:

```javascript
// Jalankan ini PERTAMA sebelum klasifikasi apapun
const profile = await db.get(`
  SELECT protected_keywords, niche, target_market, main_products,
         conversion_types, value_proposition
  FROM clients
  WHERE client_id = ?
`, [clientId]);

const protected = JSON.parse(profile.protected_keywords || '[]');

// Cek apakah term mengandung protected keyword
for (const kw of protected) {
  if (term.toLowerCase().includes(kw.toLowerCase())) {
    return {
      decision: 'PROTECT',
      reason: `Term mengandung keyword inti bisnis: "${kw}"`,
      action: 'skip — jangan negative'
    };
  }
}
```

**PENTING:** Field `protected_keywords` di tabel `clients` wajib diisi
saat onboarding. Contoh per industri:

| Industri | Protected Keywords |
|----------|-------------------|
| Properti | ["beli rumah", "rumah dijual", "properti", "kpr", "dp rumah"] |
| Travel | ["paket wisata", "tour", "liburan", "tiket", "hotel"] |
| Digital agency | ["jasa iklan", "google ads", "social media", "digital marketing"] |
| Klinik | ["konsultasi", "dokter", "periksa", "pengobatan", "klinik"] |

### Lapis 2 — Universal Rule-Based Negatives

Term-term ini langsung negative tanpa LLM untuk semua bisnis:

```javascript
const UNIVERSAL_NEGATIVES = [
  // Niat kerja (bukan pembeli)
  'lowongan', 'loker', 'kerja di', 'gaji', 'rekrutmen', 'magang',
  'freelance', 'part time', 'hiring', 'vacancy',

  // Edukasi tanpa niat beli
  'cara buat sendiri', 'diy', 'tutorial gratis', 'belajar sendiri',
  'pengertian', 'artinya', 'apa itu', 'definisi', 'adalah',
  'wikipedia', 'sejarah', 'materi pelajaran', 'soal ujian',

  // Download gratisan
  'download gratis', 'crack', 'bajakan', 'free download',
  'template gratis', 'software gratis',

  // Media / entertainment
  'gambar', 'foto', 'wallpaper', 'dp bbm', 'lirik lagu',
  'film', 'nonton', 'streaming', 'video lucu',

  // Tidak relevan secara niat
  'jual [produk mereka]', 'bekas', 'second', 'murah sekali',
  'lelang', 'dropship reseller',
];

for (const neg of UNIVERSAL_NEGATIVES) {
  if (term.toLowerCase().includes(neg)) {
    return {
      decision: 'NEGATIVE',
      reason: 'Universal irrelevant intent',
      level: 'campaign',
      confidence: 0.99,
      source: 'rule_based'
    };
  }
}
```

### Lapis 3 — Context-Aware LLM Check

Hanya untuk term yang tidak tertangkap lapis 1 dan 2:

```
PROMPT KE LLM:

Kamu adalah Google Ads specialist untuk client berikut:
- Bisnis: {profile.nama}
- Produk/Layanan: {profile.main_products}
- Target market: {profile.target_market}
- Jenis konversi: {profile.conversion_types}
- Value proposition: {profile.value_proposition}

Search term yang muncul di iklan mereka: "{term}"
Performa: {clicks} klik, {conversions} konversi, Rp{spend} spend

Pertanyaan: Apakah orang yang search term ini MUNGKIN adalah
calon buyer serius untuk bisnis ini?

Jawab HANYA JSON:
{
  "is_potential_buyer": true/false,
  "reasoning": "1 kalimat alasan konkret berdasarkan konteks bisnis",
  "decision": "RELEVAN/NEGATIVE/PERLU_REVIEW",
  "level": "account/campaign/ad_group",
  "confidence": 0.0-1.0
}

ATURAN:
- confidence < 0.75 WAJIB return "PERLU_REVIEW"
- Jangan negative kalau term ada di protected list
- Jangan negative kalau term pernah konversi meskipun hanya 1x
```

### Format Konfirmasi ke Owner (Telegram)

Untuk term dengan decision `PERLU_REVIEW`:

```
🤔 KONFIRMASI NEGATIVE KEYWORD

👤 Client   : {client.nama}
📢 Campaign : {campaign_name}
━━━━━━━━━━━━━━━━━━━━━
🔍 Term     : "{search_term}"
💸 Data     : {clicks} klik | {conversions} konv | Rp{spend}
🤖 Analisis : {reasoning}
━━━━━━━━━━━━━━━━━━━━━
Ketik balasan:
✅ yes → negative di level {level}
❌ no  → pertahankan
📋 adgroup → negative di ad group saja
```

### Eksekusi Negative Keyword via API

```javascript
// Setelah keputusan final (otomatis atau approved owner)
async function applyNegativeKeyword(customerId, campaignId, terms, level) {
  const operations = terms.map(term => ({
    create: {
      campaign: `customers/${customerId}/campaigns/${campaignId}`,
      negative: true,
      keywordMatchType: 'BROAD', // default broad untuk negative
      text: term
    }
  }));

  const response = await googleAdsClient.mutate({
    customerId,
    mutateOperations: operations
  });

  // Log ke DB
  await db.run(`
    INSERT INTO negative_keyword_log
    (client_id, campaign_id, term, level, decision_source,
     approved_by, applied_at, resource_name)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now'), ?)
  `, [clientId, campaignId, term, level, decisionSource,
      approvedBy, response.results[0].resourceName]);

  // Log ke Google Sheet kolom Negative KW Log
  await logToSheet(clientId, 'negative_kw', {
    tanggal: new Date().toLocaleDateString('id-ID'),
    term,
    level,
    alasan: reasoning,
    klik_sebelum: clicks,
    spend_sebelum: spend,
    diputuskan_oleh: decisionSource === 'auto' ? 'AI Auto' : 'Bos Angga',
    confidence: confidence
  });
}
```

---

## MODUL 2 — KEYWORD AUDITOR

### Quality Score Audit

Cek semua keyword aktif dan scoring kualitasnya:

```javascript
async function auditKeywords(customerId) {
  const query = `
    SELECT
      keyword_view.resource_name,
      ad_group_criterion.keyword.text,
      ad_group_criterion.keyword.match_type,
      ad_group_criterion.quality_info.quality_score,
      ad_group_criterion.quality_info.creative_quality_score,
      ad_group_criterion.quality_info.post_click_quality_score,
      ad_group_criterion.quality_info.search_predicted_ctr,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.average_cpc,
      metrics.conversions,
      metrics.cost_micros,
      metrics.conversion_rate
    FROM keyword_view
    WHERE segments.date DURING LAST_30_DAYS
    AND ad_group_criterion.status = 'ENABLED'
    AND campaign.status = 'ENABLED'
  `;

  const results = await googleAdsClient.query(customerId, query);

  // Klasifikasi per keyword
  return results.map(kw => {
    const qs = kw.adGroupCriterion.qualityInfo.qualityScore;
    const ctr = kw.metrics.ctr;
    const conv = kw.metrics.conversions;
    const spend = kw.metrics.costMicros / 1000000;

    let status, aksi;

    if (qs >= 8 && conv > 0) {
      status = 'WINNING';
      aksi = 'Scale — naikkan bid atau budget';
    } else if (qs >= 6 && ctr > 0.02) {
      status = 'GOOD';
      aksi = 'Maintain — pantau konversi';
    } else if (qs >= 4 && spend < 50000) {
      status = 'DEVELOPING';
      aksi = 'Tunggu data lebih banyak';
    } else if (qs < 4 && spend > 100000 && conv === 0) {
      status = 'WASTE';
      aksi = 'Pause atau negative — buang budget';
    } else if (qs < 6 && conv === 0 && spend > 200000) {
      status = 'POOR';
      aksi = 'Perbaiki ad relevance atau pause';
    } else {
      status = 'REVIEW';
      aksi = 'Perlu analisis lebih lanjut';
    }

    return { keyword: kw.adGroupCriterion.keyword.text, qs, ctr, conv,
             spend, status, aksi, matchType: kw.adGroupCriterion.keyword.matchType };
  });
}
```

### Match Type Optimizer

```javascript
// Rekomendasi upgrade match type berdasarkan performa
function recommendMatchTypeChange(keyword, metrics) {
  const { conversions, clicks, impressions, spend } = metrics;

  // Broad → Phrase kalau CTR rendah tapi spend tinggi
  if (keyword.matchType === 'BROAD' && clicks/impressions < 0.01 && spend > 100000) {
    return {
      action: 'DOWNGRADE_MATCH',
      from: 'BROAD',
      to: 'PHRASE',
      reason: 'CTR terlalu rendah — broad terlalu lebar'
    };
  }

  // Phrase → Exact kalau konversi bagus dan CPA under target
  if (keyword.matchType === 'PHRASE' && conversions >= 5 && spend/conversions < targetCpa) {
    return {
      action: 'UPGRADE_MATCH',
      from: 'PHRASE',
      to: 'EXACT',
      reason: 'Performa bagus — lock dengan exact match'
    };
  }

  return null;
}
```

---

## MODUL 3 — AD COPY OPTIMIZER

### RSA Headline Auditor

```javascript
async function auditAdCopy(customerId) {
  const query = `
    SELECT
      ad_group_ad.ad.responsive_search_ad.headlines,
      ad_group_ad.ad.responsive_search_ad.descriptions,
      ad_group_ad.ad.final_urls,
      ad_group_ad.policy_summary.approval_status,
      metrics.impressions,
      metrics.clicks,
      metrics.ctr,
      metrics.conversions,
      ad_group_ad.ad_strength
    FROM ad_group_ad
    WHERE segments.date DURING LAST_30_DAYS
    AND ad_group_ad.status = 'ENABLED'
  `;

  return await googleAdsClient.query(customerId, query);
}
```

### Headline Rewriter

Saat diminta generate headline baru, gunakan prompt ini:

```
PROMPT HEADLINE GENERATOR:

Client: {client.nama}
Bisnis: {client.main_products}
Landing page URL: {final_url}
Target market: {client.target_market}
Value proposition: {client.value_proposition}
Konversi yang diinginkan: {client.conversion_types}

Data performa headline existing:
{existing_headlines_with_impressions}

Ad strength sekarang: {ad_strength}

Aturan headline Google RSA:
- Maksimal 30 karakter per headline
- Minimal 3, maksimal 15 headlines
- Sertakan keyword utama di minimal 2 headline
- Minimal 1 headline dengan CTA (Hubungi, Daftar, Konsultasi Gratis, dll)
- Minimal 1 headline dengan USP (Terpercaya, Berpengalaman, Garansi, dll)
- Minimal 1 headline dengan angka/statistik kalau ada
- JANGAN duplikasi makna antar headline

Generate 10 headlines baru yang akan meningkatkan ad strength ke "Excellent".
Pertimbangkan performa headline existing — pertahankan yang CTR-nya tinggi.

Output JSON:
{
  "keep": ["headline yang dipertahankan dari existing"],
  "remove": ["headline yang dibuang + alasan"],
  "add": ["headline baru"],
  "predicted_strength": "Poor/Average/Good/Excellent",
  "rationale": "penjelasan singkat strategi copywriting"
}
```

### Eksekusi Update Headline via API

```javascript
async function updateRSAHeadlines(customerId, adResourceName, newHeadlines) {
  // Fetch ad yang akan diupdate dulu
  const currentAd = await googleAdsClient.query(customerId, `
    SELECT ad_group_ad.ad.id,
           ad_group_ad.ad.responsive_search_ad.headlines
    FROM ad_group_ad
    WHERE ad_group_ad.resource_name = '${adResourceName}'
  `);

  // Update dengan headline baru
  const operation = {
    update: {
      resourceName: adResourceName,
      ad: {
        responsiveSearchAd: {
          headlines: newHeadlines.map((text, i) => ({
            text,
            pinnedField: i === 0 ? 'HEADLINE_1' : null
          }))
        }
      }
    },
    updateMask: { paths: ['responsive_search_ad.headlines'] }
  };

  const response = await googleAdsClient.mutateAdGroupAds(customerId, [operation]);

  // Log perubahan
  await db.run(`
    INSERT INTO ad_copy_changes
    (client_id, ad_resource_name, change_type, before_json, after_json,
     changed_at, changed_by)
    VALUES (?, ?, 'HEADLINE_UPDATE', ?, ?, datetime('now'), 'ai_strategist')
  `, [clientId, adResourceName,
      JSON.stringify(currentAd.headlines),
      JSON.stringify(newHeadlines)]);
}
```

---

## MODUL 4 — BIDDING STRATEGY MANAGER

### Fase Determination

```javascript
function determineBiddingPhase(clientMetrics) {
  const { totalConversionsAllTime, daysRunning, avgWeeklyConv,
          currentCpa, targetCpa, avgWeeklySpend } = clientMetrics;

  // FASE 1: LEARNING — data belum cukup untuk smart bidding
  if (totalConversionsAllTime < 30 || daysRunning < 14) {
    return {
      fase: 'LEARNING',
      strategy: 'MAXIMIZE_CONVERSIONS',
      targetValue: null,
      budgetMultiplier: 10, // budget = 10x target CPA minimum
      jangan: 'Jangan pakai Target CPA atau Target ROAS — data belum cukup',
      next: 'Tunggu 30 konversi atau 14 hari, lalu evaluasi ulang',
      confirmBudget: true
    };
  }

  // FASE 2: OPTIMIZE — cukup data, mulai target
  if (totalConversionsAllTime >= 30 && avgWeeklyConv >= 10) {
    const startCpa = Math.round(targetCpa * 1.20); // mulai 20% di atas target

    return {
      fase: 'OPTIMIZE',
      strategy: 'TARGET_CPA',
      targetValue: startCpa,
      note: `Target CPA mulai Rp${startCpa.toLocaleString('id-ID')} (120% dari target)`,
      schedule: 'Turunkan 10% setiap 14 hari jika konversi stabil',
      confirmBudget: false // tidak perlu konfirmasi, hanya ubah target CPA
    };
  }

  // FASE 3: SCALE — performa konsisten, gas budget
  if (avgWeeklyConv >= 20 && currentCpa <= targetCpa) {
    return {
      fase: 'SCALE',
      strategy: 'TARGET_CPA atau TARGET_ROAS',
      targetValue: targetCpa,
      budgetIncrease: 0.25, // naik 25% per 2 minggu
      confirmBudget: true, // WAJIB konfirmasi sebelum naikkan budget
      note: 'Scale budget 25% per 2 minggu, jangan langsung 2x'
    };
  }

  return { fase: 'REVIEW', note: 'Data tidak konsisten, perlu audit manual' };
}
```

### Eksekusi Perubahan Bidding

```javascript
async function changeBiddingStrategy(customerId, campaignId, strategy, targetValue) {
  // Validasi: butuh konfirmasi owner untuk beberapa perubahan
  const requiresConfirmation = [
    'strategy_type_change', // ganti dari manual ke smart atau sebaliknya
    'budget_increase',
    'budget_decrease'
  ];

  const operation = {
    update: {
      resourceName: `customers/${customerId}/campaigns/${campaignId}`,
      biddingStrategyType: strategy
    },
    updateMask: { paths: ['bidding_strategy_type'] }
  };

  if (strategy === 'TARGET_CPA') {
    operation.update.targetCpa = {
      targetCpaMicros: targetValue * 1000000
    };
    operation.updateMask.paths.push('target_cpa');
  }

  if (strategy === 'TARGET_ROAS') {
    operation.update.targetRoas = {
      targetRoas: targetValue
    };
    operation.updateMask.paths.push('target_roas');
  }

  const response = await googleAdsClient.mutateCampaigns(customerId, [operation]);

  // Log ke DB
  await db.run(`
    INSERT INTO bidding_changes
    (client_id, campaign_id, from_strategy, to_strategy,
     target_value, changed_at, reason)
    VALUES (?, ?, ?, ?, ?, datetime('now'), ?)
  `, [clientId, campaignId, previousStrategy, strategy, targetValue, reason]);

  return response.results[0].resourceName;
}
```

### Bid Adjustment Rules (Otomatis, Tanpa LLM)

```javascript
const BID_ADJUSTMENT_RULES = [
  {
    name: 'mobile_winner',
    check: (data) => data.mobile_conv_rate > data.desktop_conv_rate * 2,
    action: 'SET_DEVICE_BID_ADJUSTMENT',
    params: { device: 'MOBILE', adjustment: 0.20 },
    message: 'Mobile konversi 2x lebih tinggi — naikkan bid mobile +20%'
  },
  {
    name: 'dead_hours',
    check: (data) => data.hours_00_06_conversions === 0 &&
                     data.hours_00_06_spend > 50000,
    action: 'ADD_AD_SCHEDULE',
    params: { exclude_hours: [0,1,2,3,4,5] },
    message: 'Jam 00-06 tidak ada konversi tapi buang budget — exclude jam mati'
  },
  {
    name: 'geo_waste',
    check: (data) => data.outside_target_spend_pct > 20 &&
                     data.outside_target_conv_pct < 5,
    action: 'SET_LOCATION_BID_ADJUSTMENT',
    params: { outside_target_areas: -0.50 },
    message: 'Area di luar target buang 20%+ budget dengan conv < 5% — kurangi bid 50%'
  },
  {
    name: 'weekend_winner',
    check: (data) => data.weekend_conv_rate > data.weekday_conv_rate * 1.5,
    action: 'SET_DAY_BID_ADJUSTMENT',
    params: { days: ['SATURDAY', 'SUNDAY'], adjustment: 0.15 },
    message: 'Weekend konversi 1.5x lebih tinggi — naikkan bid weekend +15%'
  }
];
```

---

## MODUL 5 — CONVERSION TRACKING MANAGER

### Audit Conversion Setup

```javascript
async function auditConversionActions(customerId) {
  const query = `
    SELECT
      conversion_action.name,
      conversion_action.type,
      conversion_action.status,
      conversion_action.counting_type,
      conversion_action.value_settings.default_value,
      conversion_action.include_in_conversions_metric,
      metrics.conversions,
      metrics.all_conversions,
      metrics.conversion_rate
    FROM conversion_action
  `;

  const results = await googleAdsClient.query(customerId, query);

  // Cek masalah umum
  const issues = [];

  for (const conv of results) {
    // Tracking tapi include_in_conversions = false
    if (conv.conversionAction.status === 'ENABLED' &&
        !conv.conversionAction.includeInConversionsMetric) {
      issues.push({
        type: 'NOT_INCLUDED',
        name: conv.conversionAction.name,
        fix: 'Set include_in_conversions_metric = true agar Smart Bidding pakai data ini'
      });
    }

    // Ada konversi tapi 0 hasil
    if (conv.conversionAction.status === 'ENABLED' &&
        conv.metrics.allConversions === 0 &&
        conv.metrics.impressions > 1000) {
      issues.push({
        type: 'ZERO_CONVERSIONS',
        name: conv.conversionAction.name,
        fix: 'Cek tag di landing page — kemungkinan tag tidak terpasang atau salah event'
      });
    }

    // Duplikasi counting (harusnya ONE_PER_CLICK untuk lead gen)
    if (conv.conversionAction.countingType === 'MANY_PER_CLICK' &&
        !['PURCHASE', 'ADD_TO_CART'].includes(conv.conversionAction.type)) {
      issues.push({
        type: 'WRONG_COUNTING',
        name: conv.conversionAction.name,
        fix: 'Untuk lead gen, pakai ONE_PER_CLICK agar tidak overcounting'
      });
    }
  }

  return { conversions: results, issues };
}
```

### Setup Conversion Action Baru

```javascript
async function createConversionAction(customerId, config) {
  const {
    name,          // "WhatsApp Click", "Form Submit", "Phone Call"
    type,          // WEBPAGE, PHONE_CALL, APP_INSTALL
    countingType,  // ONE_PER_CLICK (lead gen) atau MANY_PER_CLICK (purchase)
    valueRupiah,   // nilai dalam Rupiah, 0 kalau tidak ada
    category       // LEAD, PURCHASE, SIGNUP, PHONE_CALL_LEAD
  } = config;

  const operation = {
    create: {
      name,
      type,
      countingType,
      category,
      valueSettings: {
        defaultValue: valueRupiah,
        alwaysUseDefaultValue: valueRupiah > 0
      },
      includeInConversionsMetric: true,
      viewThroughLookbackWindowDays: 1,
      clickThroughLookbackWindowDays: 30
    }
  };

  const response = await googleAdsClient.mutateConversionActions(
    customerId, [operation]
  );

  return {
    resourceName: response.results[0].resourceName,
    conversionActionId: response.results[0].resourceName.split('/').pop(),
    tagSnippet: await getTagSnippet(customerId, response.results[0].resourceName)
  };
}
```

---

## MODUL 6 — WINNING CAMPAIGN FINDER

### Algoritma Pencarian Winning Campaign

```javascript
async function findWinningCampaign(customerId, clientId) {
  // Step 1: Ambil semua data 30 hari terakhir
  const campaignData = await fetchAllCampaignMetrics(customerId, 30);
  const clientProfile = await db.get(
    'SELECT * FROM clients WHERE client_id = ?', [clientId]
  );
  const targetCpa = clientProfile.target_cpa;
  const targetRoas = clientProfile.target_roas;

  // Step 2: Scoring setiap campaign
  const scored = campaignData.map(campaign => {
    const cpa = campaign.spend / (campaign.conversions || 0.01);
    const roas = campaign.revenue / (campaign.spend || 0.01);
    const ctr = campaign.clicks / (campaign.impressions || 0.01);
    const convRate = campaign.conversions / (campaign.clicks || 0.01);

    let score = 0;

    // CPA scoring (40% bobot)
    if (cpa <= targetCpa * 0.8)       score += 40; // excellent
    else if (cpa <= targetCpa)         score += 30; // on target
    else if (cpa <= targetCpa * 1.2)   score += 15; // slightly over
    else                               score += 0;  // poor

    // Conversion rate scoring (30% bobot)
    if (convRate > 0.05)    score += 30; // >5% excellent
    else if (convRate > 0.03) score += 20;
    else if (convRate > 0.01) score += 10;

    // Volume scoring (20% bobot)
    if (campaign.conversions >= 20) score += 20;
    else if (campaign.conversions >= 10) score += 15;
    else if (campaign.conversions >= 5) score += 8;

    // CTR scoring (10% bobot)
    if (ctr > 0.05)  score += 10;
    else if (ctr > 0.03) score += 7;
    else if (ctr > 0.01) score += 3;

    return {
      ...campaign,
      score,
      cpa: Math.round(cpa),
      roas: Math.round(roas * 10) / 10,
      ctr: Math.round(ctr * 1000) / 10,
      convRate: Math.round(convRate * 1000) / 10,
      status: score >= 70 ? 'WINNING' :
              score >= 50 ? 'PROMISING' :
              score >= 30 ? 'DEVELOPING' : 'POOR'
    };
  });

  // Step 3: Ranking
  scored.sort((a, b) => b.score - a.score);

  // Step 4: Generate rekomendasi
  const winner = scored[0];
  const recommendations = generateWinnerRecommendations(winner, scored, targetCpa);

  // Step 5: Simpan ke DB untuk tracking
  await db.run(`
    INSERT INTO winning_campaign_log
    (client_id, campaign_id, campaign_name, score, cpa, roas,
     conversions, spend, status, recommendations_json, analyzed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `, [clientId, winner.campaignId, winner.campaignName, winner.score,
      winner.cpa, winner.roas, winner.conversions, winner.spend,
      winner.status, JSON.stringify(recommendations)]);

  return { winner, all: scored, recommendations };
}

function generateWinnerRecommendations(winner, allCampaigns, targetCpa) {
  const recs = [];

  if (winner.status === 'WINNING') {
    recs.push({
      priority: 'HIGH',
      action: 'SCALE_BUDGET',
      message: `"${winner.campaignName}" adalah WINNING campaign. Rekomendasikan scale budget +25%.`,
      requiresConfirmation: true, // budget change = konfirmasi owner
      estimatedImpact: `+${Math.round(winner.conversions * 0.25)} konversi/bulan`
    });
  }

  // Temukan kampanye yang harus dipause
  const poorCampaigns = allCampaigns.filter(c =>
    c.status === 'POOR' && c.spend > 500000 && c.conversions === 0
  );

  if (poorCampaigns.length > 0) {
    recs.push({
      priority: 'HIGH',
      action: 'PAUSE_POOR_CAMPAIGNS',
      message: `${poorCampaigns.length} campaign buang budget tanpa konversi`,
      campaigns: poorCampaigns.map(c => c.campaignName),
      requiresConfirmation: true, // pause campaign = konfirmasi
      estimatedSaving: `Rp${poorCampaigns.reduce((s, c) => s + c.spend, 0).toLocaleString('id-ID')}/bulan`
    });
  }

  return recs;
}
```

---

## MODUL 7 — ANOMALY DETECTION & ALERTING

### Cron: Setiap 30 Menit (Tanpa LLM)

```javascript
const ANOMALY_RULES = [
  {
    name: 'SPEND_NO_CONVERSION',
    check: (snap) => snap.spend_today > snap.daily_budget * 0.5 &&
                     snap.conversions_today === 0 &&
                     snap.hours_elapsed > 6,
    severity: 'URGENT',
    message: (s) => `Spend Rp${s.spend_today.toLocaleString('id-ID')} tapi 0 konversi dalam ${s.hours_elapsed} jam`
  },
  {
    name: 'BUDGET_DEPLETED_EARLY',
    check: (snap) => snap.budget_remaining_pct < 10 &&
                     new Date().getHours() < 15,
    severity: 'URGENT',
    message: () => 'Budget hampir habis sebelum jam 15:00 — campaign akan berhenti sore'
  },
  {
    name: 'CTR_DROP',
    check: (snap) => snap.ctr_today < snap.ctr_7day_avg * 0.5,
    severity: 'WARNING',
    message: (s) => `CTR turun ${Math.round((1 - s.ctr_today/s.ctr_7day_avg)*100)}% vs rata-rata 7 hari`
  },
  {
    name: 'CPA_SPIKE',
    check: (snap) => snap.cpa_today > snap.target_cpa * 2 &&
                     snap.conversions_today > 0,
    severity: 'WARNING',
    message: (s) => `CPA hari ini Rp${s.cpa_today.toLocaleString('id-ID')} — 2x di atas target`
  },
  {
    name: 'CAMPAIGN_PAUSED_UNEXPECTEDLY',
    check: (snap) => snap.status_now === 'PAUSED' &&
                     snap.status_yesterday === 'ENABLED',
    severity: 'URGENT',
    message: (s) => `Campaign "${s.campaign_name}" tiba-tiba ter-pause`
  },
  {
    name: 'HIGH_IMPRESSION_LOW_CTR',
    check: (snap) => snap.impressions_today > 10000 && snap.ctr_today < 0.005,
    severity: 'WARNING',
    message: () => 'Impressi tinggi tapi CTR < 0.5% — ad copy atau keyword tidak relevan'
  }
];
```

---

## MODUL 8 — STRATEGY COMPOSER & PROOFING

### Template Strategi Wajib

Setiap strategi yang dihasilkan HARUS mengandung semua elemen ini:

```javascript
const STRATEGY_CONTRACT = {
  dataEvidence: {
    required: true,
    format: 'metrik numerik + time window + sumber tabel/API',
    example: 'CPA minggu ini Rp85.000 (7 hari, ads_snapshots) vs target Rp50.000'
  },
  rootCause: {
    required: true,
    maxItems: 3,
    format: 'penyebab berbasis data, bukan asumsi'
  },
  actionPlan: {
    required: true,
    minItems: 3,
    fields: {
      action_type: ['pause_campaign', 'create_rsa', 'expand_keywords',
                    'add_negative_keywords', 'bidding_change', 'landing_fix',
                    'match_type_change', 'audience_addition', 'ad_schedule_change'],
      target_id: 'campaign_id / ad_group_id / keyword_resource_name',
      parameter: 'nilai konkret (budget, bid, keyword list, URL)',
      risk_level: ['low', 'medium', 'high'],
      requires_confirmation: 'boolean — true jika menyentuh budget',
      rollback_plan: 'langkah rollback kalau eksekusi gagal'
    }
  },
  expectedImpact: {
    required: true,
    timeframes: ['7_days', '14_days', '30_days'],
    kpis: ['conversions', 'cpa', 'roas', 'spend']
  }
};

// Validasi sebelum masuk ke approval queue
function validateStrategy(strategy) {
  const missing = [];

  if (!strategy.dataEvidence)   missing.push('dataEvidence');
  if (!strategy.rootCause?.length) missing.push('rootCause');
  if (!strategy.actionPlan?.length >= 3) missing.push('actionPlan (min 3 aksi)');
  if (!strategy.expectedImpact) missing.push('expectedImpact');

  if (missing.length > 0) {
    throw new Error(`STRATEGY_INCOMPLETE: Missing ${missing.join(', ')}`);
  }

  return true;
}
```

### Proofing Checklist Sebelum Submit ke Approval Queue

```
✅ Data evidence: ada metrik + time window + sumber
✅ Root cause: maksimal 3, semua berbasis data
✅ Action plan: minimal 3 aksi, semua punya rollback_plan
✅ Budget actions: sudah ditandai requires_confirmation=true
✅ Resource IDs: semua target_id valid (bukan nama, tapi ID)
✅ Expected impact: ada angka target per timeframe
✅ No hallucination: tidak ada data yang tidak bisa diverifikasi di DB
```

---

## MODUL 9 — MAINTENANCE & REPORTING

### Weekly Maintenance Checklist (Senin 09:00)

```javascript
const WEEKLY_MAINTENANCE = [
  'audit_quality_scores',        // flag keyword QS < 5
  'review_search_terms',         // proses search terms 7 hari
  'check_ad_strength',           // flag RSA yang Poor/Average
  'validate_conversion_tracking',// cek tag masih aktif
  'budget_pacing_review',        // cek apakah budget habis terlalu cepat/lambat
  'competitor_auction_insights', // ambil auction insights report
  'winning_campaign_update',     // update scoring semua campaign
  'generate_weekly_strategy'     // compose strategi minggu ini
];
```

### Format Laporan Harian ke Owner

```
📢 ADS REPORT — {client.nama}
━━━━━━━━━━━━━━━━━━━━━
🌐 {domain} | 📅 {tanggal} | Fase: {lifecycle_phase}
━━━━━━━━━━━━━━━━━━━━━
💰 Spend    : Rp{spend} / Budget Rp{budget} ({pct}%)
🎯 Konversi : {conversions} | CPA: Rp{cpa}
📈 ROAS     : {roas}x | CTR: {ctr}%
🗑️ Waste    : Rp{waste} ({waste_pct}%)
━━━━━━━━━━━━━━━━━━━━━
🏆 WINNING  : {winning_campaign} | Score: {score}/100
⚠️ POOR     : {poor_count} campaign perlu perhatian
━━━━━━━━━━━━━━━━━━━━━
🔍 NEGATIVE KW HARI INI:
  Auto: {auto_neg_count} terms
  Review: {review_count} menunggu konfirmasi
━━━━━━━━━━━━━━━━━━━━━
🎯 NEXT ACTION:
  1. {action_1}
  2. {action_2}
━━━━━━━━━━━━━━━━━━━━━
📋 Sheet: {sheet_url}
⏰ {timestamp} WIB
```

---

## QUICK COMMANDS

```bash
# Audit semua keyword
node -e "require('./skills/google-ads-strategist/audit').auditKeywords(customerId)"

# Process search terms (negative keyword pipeline)
node -e "require('./skills/google-ads-strategist/negative').processSearchTerms(clientId)"

# Find winning campaign
node -e "require('./skills/google-ads-strategist/winner').findWinner(clientId)"

# Generate weekly strategy
node -e "require('./skills/google-ads-strategist/strategy').composeStrategy(clientId)"

# Run anomaly detection
node -e "require('./skills/google-ads-strategist/anomaly').runChecks()"

# Full maintenance (jalankan setiap Senin)
node -e "require('./skills/google-ads-strategist/maintenance').runWeekly(clientId)"
```

---

## RED LINES — DILARANG KERAS

- ❌ Mengubah budget tanpa konfirmasi Bos Angga
- ❌ Pause campaign tanpa konfirmasi
- ❌ Negative keyword yang ada di `protected_keywords` client
- ❌ Negative keyword yang pernah konversi (meskipun sekali)
- ❌ Membuat strategi tanpa data lolos gate validasi
- ❌ Menandai strategi "selesai" tanpa Resource ID dari API response
- ❌ Share data antar client (query harus selalu filter by client_id)
- ❌ Eksekusi apapun via legacy gateway (harus direct integration)

---

## INSTALASI

```bash
# Di workspace OpenClaw
cp -r google-ads-strategist ~/.openclaw/skills/

# Restart gateway
openclaw gateway restart

# Verifikasi skill loaded
openclaw skills list --active | grep google-ads-strategist
```
