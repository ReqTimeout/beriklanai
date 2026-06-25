// /scripts/middleware/data-import-audit.js
// Data Import Handler — Test CSV/Excel upload pipeline
// Auto-detects format, maps columns, validates data quality

const fs = require('fs');
const path = require('path');

/**
 * Audit CSV/Excel file for compatibility
 * @param {string} filePath - Path to CSV/Excel file
 * @returns {object} - { success, format, columns, rowCount, quality, recommendations, errors }
 */
async function auditDataImport(filePath) {
  try {
    // Check file exists
    if (!fs.existsSync(filePath)) {
      return { error: `File not found: ${filePath}` };
    }

    const fileExt = path.extname(filePath).toLowerCase();
    const fileName = path.basename(filePath);

    // Parse file based on extension
    let data = [];
    let format = null;

    if (fileExt === '.csv') {
      format = 'CSV';
      data = parseCSV(fs.readFileSync(filePath, 'utf-8'));
    } else if (fileExt === '.xlsx' || fileExt === '.xls') {
      format = 'Excel';
      // Would need xlsx library, for now return error
      return { 
        error: 'Excel import requires npm install xlsx',
        recommendation: 'Convert to CSV first or install xlsx library'
      };
    } else {
      return { error: `Unsupported format: ${fileExt}` };
    }

    if (data.length === 0) {
      return { error: 'File is empty or unparseable' };
    }

    // Analyze data
    const columns = Object.keys(data[0]);
    const rowCount = data.length;

    // Detect data types + quality
    const quality = analyzeDataQuality(data, columns);

    // Map to known schemas
    const mapping = mapToKnownSchema(columns);

    // Generate recommendations
    const recommendations = generateRecommendations(quality, mapping);

    return {
      success: true,
      fileName,
      format,
      columns,
      rowCount,
      dataTypes: quality.dataTypes,
      missingValues: quality.missingValues,
      dataQuality: quality.score, // 0-100
      mapping,
      recommendations,
      readyToImport: recommendations.filter(r => r.type === 'error').length === 0
    };

  } catch (error) {
    console.error('[data-import-audit] Error:', error.message);
    return { error: error.message };
  }
}

/**
 * Parse CSV string into array of objects
 */
function parseCSV(csv) {
  const lines = csv.split('\n').filter(line => line.trim());
  if (lines.length < 2) return [];

  const headers = lines[0].split(',').map(h => h.trim());
  const data = [];

  for (let i = 1; i < lines.length; i++) {
    const obj = {};
    const values = lines[i].split(',').map(v => v.trim());
    headers.forEach((header, idx) => {
      obj[header] = values[idx] || null;
    });
    data.push(obj);
  }

  return data;
}

/**
 * Analyze data quality
 */
function analyzeDataQuality(data, columns) {
  const dataTypes = {};
  const missingValues = {};
  let qualityScore = 100;

  columns.forEach(col => {
    dataTypes[col] = detectType(data, col);
    const missing = data.filter(row => !row[col] || row[col] === '').length;
    missingValues[col] = {
      count: missing,
      percentage: ((missing / data.length) * 100).toFixed(1)
    };

    // Penalize for missing values
    if (missing > data.length * 0.1) { // >10% missing
      qualityScore -= 5;
    }
  });

  return {
    dataTypes,
    missingValues,
    score: Math.max(0, qualityScore)
  };
}

/**
 * Detect data type of column
 */
function detectType(data, column) {
  const samples = data.slice(0, 10).map(row => row[column]).filter(v => v);
  
  if (samples.length === 0) return 'unknown';

  const isDate = samples.every(s => {
    const d = new Date(s);
    return d instanceof Date && !isNaN(d);
  });
  if (isDate) return 'date';

  const isNumber = samples.every(s => !isNaN(parseFloat(s)));
  if (isNumber) return 'number';

  const isBoolean = samples.every(s => ['true', 'false', '0', '1', 'yes', 'no'].includes(s.toLowerCase()));
  if (isBoolean) return 'boolean';

  return 'text';
}

/**
 * Map columns to known schemas
 */
function mapToKnownSchema(columns) {
  const schemas = {
    googleAds: ['date', 'campaign', 'clicks', 'impressions', 'cost', 'conversions'],
    analytics: ['date', 'users', 'sessions', 'pageviews', 'bounce_rate', 'conversion_rate'],
    gsc: ['query', 'pages', 'impressions', 'clicks', 'ctr', 'position'],
    metaAds: ['date', 'campaign', 'impressions', 'clicks', 'spend', 'conversions']
  };

  const mapping = {};

  for (const [schemaName, schemaColumns] of Object.entries(schemas)) {
    const matches = schemaColumns.filter(col => 
      columns.some(c => c.toLowerCase().includes(col.toLowerCase()))
    );
    
    mapping[schemaName] = {
      matchPercentage: ((matches.length / schemaColumns.length) * 100).toFixed(0),
      matchedColumns: matches,
      missingColumns: schemaColumns.filter(col => !matches.includes(col))
    };
  }

  return mapping;
}

/**
 * Generate recommendations
 */
function generateRecommendations(quality, mapping) {
  const recommendations = [];

  // Data quality recommendations
  if (quality.score < 70) {
    recommendations.push({
      type: 'warning',
      message: 'Data quality is low. Review for missing/invalid values.'
    });
  }

  // Schema mapping recommendations
  const bestMatch = Object.entries(mapping).sort(
    (a, b) => parseInt(b[1].matchPercentage) - parseInt(a[1].matchPercentage)
  )[0];

  if (bestMatch && parseInt(bestMatch[1].matchPercentage) > 60) {
    recommendations.push({
      type: 'info',
      message: `Best match: ${bestMatch[0]} schema (${bestMatch[1].matchPercentage}% match)`
    });
  } else {
    recommendations.push({
      type: 'error',
      message: 'Could not identify data schema. Check column names.'
    });
  }

  // Specific issues
  if (Object.values(quality.missingValues).some(m => m.count > 0)) {
    recommendations.push({
      type: 'warning',
      message: 'Some columns have missing values. Review before import.'
    });
  }

  return recommendations;
}

module.exports = { auditDataImport };
