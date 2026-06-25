# K-Factor Tracker

## Formula
```
K = (invites_sent × conversion_rate) / referrals_per_user

Simplified: K = invites_sent × conversions / total_referrals
```

## K-Factor Interpretation

| K Value | Status | Action |
|---------|--------|--------|
| K > 1.0 | 🔥 VIRAL | Scale rapidly, CAC dropping |
| K = 1.0 | ✅ Break-even | Organic growth stable |
| 0.7 < K < 1.0 | 📈 Growing | Optimize to reach viral |
| 0.5 < K < 0.7 | ⚠️ Slow | Improve referral mechanic |
| K < 0.5 | ❌ Fading | Redesign loop |

## Tracking Implementation

### Daily KPI Calculation
```javascript
async function trackDailyKpi(clientId) {
  const today = toJakartaYmd(new Date());
  
  // Count invites sent yesterday
  const invites = await dbGet(`
    SELECT COUNT(*) as cnt FROM viral_referrals
    WHERE client_id = ? AND DATE(created_at) = ?
  `, [clientId, today]);

  // Count conversions yesterday
  const conversions = await dbGet(`
    SELECT COUNT(*) as cnt FROM viral_referrals
    WHERE client_id = ? AND status = 'converted' AND DATE(conversion_credited_at) = ?
  `, [clientId, today]);

  const k = invites.cnt > 0 ? conversions.cnt / invites.cnt : 0;

  await dbRun(`
    INSERT INTO viral_kpi (client_id, period_ymd, invites_sent, conversions, k_factor, calculated_at)
    VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
  `, [clientId, today, invites.cnt, conversions.cnt, k]);

  return { invites: invites.cnt, conversions: conversions.cnt, k_factor: k };
}
```

### Weekly Trend Analysis
```javascript
async function getWeeklyKTrend(clientId) {
  const rows = await dbAll(`
    SELECT period_ymd, k_factor, invites_sent, conversions
    FROM viral_kpi
    WHERE client_id = ? AND period_ymd >= DATE('now', '-7 days')
    ORDER BY period_ymd ASC
  `);

  // Calculate trend
  const avgK = rows.reduce((sum, r) => sum + r.k_factor, 0) / rows.length;
  const trend = rows.length >= 2 
    ? rows[rows.length-1].k_factor - rows[0].k_factor 
    : 0;

  return {
    weekly_data: rows,
    average_k: avgK,
    trend: trend > 0.1 ? 'Improving' : trend < -0.1 ? 'Declining' : 'Stable',
    recommendation: avgK < 0.7 ? 'Optimize referral mechanic' : 'Maintain and scale'
  };
}
```

## Alert Thresholds

```javascript
const K_THRESHOLDS = {
  CRITICAL_LOW: 0.3,    // Immediate action needed
  WARNING: 0.5,          // Optimization recommended
  GOOD: 0.7,            // Growing
  VIRAL: 1.0            // Scale rapidly
};

// Alert if K drops below 0.5 for 3 consecutive days
if (currentK < 0.5 && consecutiveLowDays >= 3) {
  await sendAlert('WARNING', 'VIRAL_LOOP_WEAK', client.nama,
    `K-factor drops to ${currentK} for 3 days. Consider redesigning referral loop.`,
    'Growth hacking: viral loop underperforming',
    'Review referral message and incentive structure');
}
```

## Target K by Industry

| Industry | Target K | Rationale |
|----------|----------|-----------|
| Travel (ForYourTrip) | 0.8-1.2 | High volume, fast decisions |
| Real Estate (BestProperty) | 0.6-0.9 | B2B, slower but high value |
| B2B Manufacturing (Lisaboy) | 0.4-0.7 | Long B2B cycle |
| Premium Travel (ForYouTour) | 0.3-0.5 | Corporate, very high value |
