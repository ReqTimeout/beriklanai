# Zero-CPC Keyword Mining Logic

## Strategy
Find keywords where:
- Impressions > 10
- Clicks = 0 or CTR < 5%
- These = users searching but NO competitors bidding

## Mining Process

### Step 1: Source Data
```javascript
// From ads_search_terms table
SELECT search_term, SUM(impressions) as impressions, SUM(clicks) as clicks
FROM ads_search_terms
WHERE client_id = ?
GROUP BY search_term
HAVING impressions >= 10 AND clicks < 5
```

### Step 2: Classify Competition Level
```javascript
function classifyCompetition(keyword, impressions, clicks, competitors = 0) {
  const ctr = clicks / impressions;
  const wordCount = keyword.split(' ').length;

  if (competitors <= 2 && wordCount >= 4) return 'very-low';
  if (competitors <= 5 && wordCount >= 3) return 'low';
  if (competitors <= 10) return 'medium';
  return 'high';
}
```

### Step 3: Estimate CPC
```javascript
const cpcEstimates = {
  'very-low': 500,      // Rp500-1500
  'low': 1500,         // Rp1000-3000
  'medium': 3000,      // Rp3000+
  'high': 5000         // Avoid
};
```

### Step 4: Output to zero_cpc_keywords table
```javascript
INSERT INTO zero_cpc_keywords (client_id, keyword, competition_level, estimated_cpc, impressions, ctr, status)
VALUES (?, ?, ?, ?, ?, ?, 'pending')
```

## Real Examples from System

### ForYourTrip Pariwisata
- "sewa bus pensiun jakarta" → very-low competition, CPC ~Rp200
- "rental bus untuk karyawan kantor" → low competition, CPC ~Rp500

### Best Property Malaysia
- "property agent [city] malaysia" → very-low, CPC ~Rp300
- "free listing property malaysia" → low, CPC ~Rp800

## Integration with Winning Engine
The `google-ads-winning-engine.js` reads from `zero_cpc_keywords` and creates recommendations:
```
RECOMMENDATION: Add keyword "[keyword]" - estimated CPC Rp[amount]
```
