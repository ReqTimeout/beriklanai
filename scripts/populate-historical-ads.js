// scripts/populate-historical-ads.js
const { GoogleAdsApi, GoogleDriveClient } = require('./middleware/skill-bridge');
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('/root/.openclaw/workspace/agency.db');
db.configure('busyTimeout', 5000);
require('dotenv').config();

const adsApi = new GoogleAdsApi();
const drive = new GoogleDriveClient();

async function populateMarchData() {
    const sql = `
        SELECT c.*, s.sheet_id 
        FROM clients c
        JOIN service_sheets s ON c.client_id = s.client_id
        WHERE s.service = 'google-ads' AND c.status = 'active'
    `;
    db.all(sql, async (err, clients) => {
        if (err || !clients) return;
        for (const client of clients) {
            const { google_ads_customer_id, sheet_id, nama } = client;
            
            // 1. Fetch Campaign Data
            const query = `
                SELECT 
                    segments.date,
                    campaign.id,
                    campaign.name,
                    metrics.impressions, 
                    metrics.clicks, 
                    metrics.cost_micros, 
                    metrics.conversions
                FROM campaign 
                WHERE segments.date DURING MARCH_2026
            `;
            
            // 2. Fetch Converting Keywords
            const kwQuery = `
                SELECT 
                    segments.date,
                    campaign.id,
                    ad_group_criterion.keyword.text,
                    metrics.conversions
                FROM keyword_view 
                WHERE segments.date DURING MARCH_2026
                AND metrics.conversions > 0
            `;
            
            const [result, kwResult] = await Promise.all([
                adsApi.query(google_ads_customer_id, query),
                adsApi.query(google_ads_customer_id, kwQuery)
            ]);
            
            const rows = result.results || [];
            const kwRows = kwResult.results || [];
            
            // Map keywords
            const kwMap = {};
            for (const row of kwRows) {
                const date = row.segments.date;
                const campId = row.campaign.id;
                const key = `${date}_${campId}`;
                if (!kwMap[key]) kwMap[key] = new Set();
                kwMap[key].add(row.adGroupCriterion.keyword.text);
            }
            
            const monthTab = "March_2026";
            const adsHeaders = ['Tanggal', 'Tayangan', 'Klik', 'Konversi', 'Keyword Konversi', 'Ad Spend (Rp)', 'Waste (Zero Conv Spend) (Rp)', 'CPA (Rp)', 'TOTAL IMPR', 'TOTAL CLICKS', 'TOTAL CONV', 'TOTAL SPEND', 'OVERALL CPA', 'TOTAL WASTE', 'Status Kesehatan', 'Analisis Manager'];
            await drive.appendToSheet(sheet_id, `${monthTab}!A1`, adsHeaders);
            
            for (const row of rows) {
                const metrics = row.metrics;
                const date = row.segments.date;
                const campaign = row.campaign;
                const spend = parseFloat(metrics.costMicros) / 1000000;
                const conv = parseFloat(metrics.conversions) || 0;
                const cpa = conv > 0 ? spend / conv : 0;
                const waste = conv === 0 ? spend : 0;
                
                const keywords = Array.from(kwMap[`${date}_${campaign.id}`] || []).slice(0, 3).join(', ');
                const formatRp = (val) => val.toLocaleString('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
                
                await drive.appendToSheet(sheet_id, `${monthTab}!A1`, [
                    date, metrics.impressions, metrics.clicks, conv, keywords, formatRp(spend), formatRp(waste), formatRp(cpa),
                    metrics.impressions, metrics.clicks, conv, formatRp(spend), formatRp(cpa), formatRp(waste), "Manual Import", "Imported"
                ]);
            }
            console.log(`[Historical] Data populated for ${nama}`);
        }
        db.close();
    });
}
populateMarchData();
