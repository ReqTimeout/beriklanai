const fs = require('fs');

let html = fs.readFileSync('/root/.openclaw/workspace/public/client_template.html', 'utf8');

const injectionCode = `
    const aiInsightMap = {
      'q1_google_ads_perform': 'Google Ads Performance',
      'q2_konversi': 'Conversion Existent',
      'q3_winning_campaign_channels': 'Winning Campaigns',
      'q4_roas': 'Estimated ROAS / CPL',
      'q5_improvement': 'Key Improvements',
      'demographics': 'Audience Demographics'
    };
    if (DATA.deepInsights && Object.keys(DATA.deepInsights).length > 0 && !DATA.deepInsights.raw) {
        document.getElementById('aiInsightsContainer').style.display = 'block';
        let gridHtml = '';
        for (const [key, value] of Object.entries(DATA.deepInsights)) {
            if (aiInsightMap[key] || key === 'raw_analysis') {
                 let title = aiInsightMap[key] || 'General Output';
                 gridHtml += \`<div class="insight-card">
                    <div class="insight-header">\${title}</div>
                    <div class="insight-body">\${value}</div>
                 </div>\`;
            }
        }
        document.getElementById('aiInsightsGrid').innerHTML = gridHtml;
    } else if (DATA.deepInsights && DATA.deepInsights.raw) {
        document.getElementById('aiInsightsContainer').style.display = 'block';
        document.getElementById('aiInsightsGrid').innerHTML = \`<div class="insight-card"><div class="insight-header">Raw Analysis</div><div class="insight-body">\${DATA.deepInsights.raw}</div></div>\`;
    }
`;

if (!html.includes('aiInsightMap')) {
    html = html.replace("renderIntegration(DATA);", "renderIntegration(DATA);\n" + injectionCode);
    fs.writeFileSync('/root/.openclaw/workspace/public/client_template.html', html);
    console.log("Successfully injected AI Insights handler.");
} else {
    console.log("Already injected.");
}
