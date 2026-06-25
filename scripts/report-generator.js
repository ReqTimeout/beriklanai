const fs = require("fs");
const { Document, Packer, Paragraph, HeadingLevel, ImageRun, Table, TableRow, TableCell, WidthType, BorderStyle } = require("docx");
const { sendEmail } = require("./middleware/mailer");
const { lineChart, barChart, spendConversionChart, WIDTH, HEIGHT } = require("./chart-generator");

/**
 * Generate a rich Word doc with embedded charts for client reporting.
 * @param {string} clientId
 * @param {string} email
 * @param {string} nama - Client display name
 * @param {string} analysis - Text analysis (line-separated)
 * @param {object} [chartData] - Optional chart data for embedding charts
 * @param {object} [chartData.traffic] - { labels: string[], datasets: [{label, data}] }
 * @param {object} [chartData.spendConversion] - { labels, spend, conversions }
 * @param {object} [chartData.rankings] - { labels, datasets: [{label, data}] }
 * @returns {Promise<string>} Path to generated .docx file
 */
async function generateAndSendDoc(clientId, email, nama, analysis, chartData = {}) {
    console.log(`[Report-Gen] Generating Word Doc for ${clientId}...`);
    
    const children = [
        new Paragraph({ text: `Weekly Insight: ${nama}`, heading: HeadingLevel.HEADING_1 }),
        new Paragraph({ text: `Generated: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })}`, spacing: { after: 200 } }),
    ];

    // Add analysis text
    for (const line of analysis.split('\n')) {
        if (line.startsWith('## ')) {
            children.push(new Paragraph({ text: line.replace('## ', ''), heading: HeadingLevel.HEADING_2 }));
        } else if (line.startsWith('### ')) {
            children.push(new Paragraph({ text: line.replace('### ', ''), heading: HeadingLevel.HEADING_3 }));
        } else {
            children.push(new Paragraph({ text: line }));
        }
    }

    // Embed charts if data is provided
    if (chartData.traffic) {
        try {
            const buf = await lineChart({ title: 'Traffic Trend', ...chartData.traffic });
            children.push(new Paragraph({ text: '', spacing: { before: 300 } }));
            children.push(new Paragraph({ text: 'Traffic Trend', heading: HeadingLevel.HEADING_2 }));
            children.push(new Paragraph({ children: [new ImageRun({ data: buf, transformation: { width: WIDTH, height: HEIGHT }, type: 'png' })] }));
        } catch (e) { console.error('[Report-Gen] Traffic chart error:', e.message); }
    }

    if (chartData.spendConversion) {
        try {
            const buf = await spendConversionChart({ title: 'Spend vs Conversions', ...chartData.spendConversion });
            children.push(new Paragraph({ text: '', spacing: { before: 300 } }));
            children.push(new Paragraph({ text: 'Ad Spend vs Conversions', heading: HeadingLevel.HEADING_2 }));
            children.push(new Paragraph({ children: [new ImageRun({ data: buf, transformation: { width: WIDTH, height: HEIGHT }, type: 'png' })] }));
        } catch (e) { console.error('[Report-Gen] Spend chart error:', e.message); }
    }

    if (chartData.rankings) {
        try {
            const buf = await barChart({ title: 'Keyword Rankings', ...chartData.rankings });
            children.push(new Paragraph({ text: '', spacing: { before: 300 } }));
            children.push(new Paragraph({ text: 'Keyword Rankings', heading: HeadingLevel.HEADING_2 }));
            children.push(new Paragraph({ children: [new ImageRun({ data: buf, transformation: { width: WIDTH, height: HEIGHT }, type: 'png' })] }));
        } catch (e) { console.error('[Report-Gen] Rankings chart error:', e.message); }
    }

    const doc = new Document({
        sections: [{
            properties: {},
            children,
        }],
    });

    const buffer = await Packer.toBuffer(doc);
    const docPath = `/tmp/Insight_${clientId}_${Date.now()}.docx`;
    fs.writeFileSync(docPath, buffer);

    // Send Email via Nodemailer
    console.log(`[Report-Gen] Sending email to ${email}...`);
    await sendEmail(email, `Weekly Insight Report: ${nama}`, "Silahkan temukan laporan mingguan anda terlampir.", docPath);
    
    return docPath;
}
module.exports = { generateAndSendDoc };
