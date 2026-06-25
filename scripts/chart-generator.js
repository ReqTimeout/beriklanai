/**
 * chart-generator.js
 * Generates chart PNGs using Chart.js + canvas for embedding in PDFs
 * Beriklan Agency OS - PDF Report System
 */

const { createCanvas } = require('canvas');
const { Chart, registerables } = require('chart.js');

// Register all Chart.js components
Chart.register(...registerables);

// Color palette (Beriklan brand)
const COLORS = {
  primary: '#059669',      // emerald
  secondary: '#0D9488',    // teal
  accent: '#0891B2',      // cyan
  warning: '#F59E0B',      // amber
  danger: '#EF4444',       // red
  success: '#10B981',     // emerald light
  neutral: '#64748B',      // slate
  light: '#F1F5F9',        // slate-100
  dark: '#1E293B',         // slate-800
  white: '#FFFFFF',
  
  // Chart specific
  chartLine1: '#059669',
  chartLine2: '#0891B2',
  chartLine3: '#F59E0B',
  chartBar1: '#059669',
  chartBar2: '#0891B2',
  chartBar3: '#F59E0B',
  chartPie1: '#059669',
  chartPie2: '#0891B2',
  chartPie3: '#F59E0B',
  chartPie4: '#8B5CF6',
};

function createChart(width, height) {
  const canvas = createCanvas(width, height);
  return canvas;
}

function renderLineChart(canvas, data, options = {}) {
  const ctx = canvas.getContext('2d');
  const chart = new Chart(ctx, {
    type: 'line',
    data: {
      labels: data.labels || [],
      datasets: data.datasets.map((ds, i) => ({
        ...ds,
        borderColor: ds.borderColor || Object.values(COLORS)[i % 6],
        backgroundColor: ds.backgroundColor || 'transparent',
        tension: ds.tension || 0.4,
        pointRadius: ds.pointRadius || 4,
        pointBackgroundColor: ds.pointBackgroundColor || Object.values(COLORS)[i % 6],
        borderWidth: ds.borderWidth || 2,
        fill: ds.fill || false,
      }))
    },
    options: {
      responsive: false,
      animation: { duration: 0 },
      plugins: {
        legend: {
          display: options.showLegend !== false,
          position: options.legendPosition || 'top',
          labels: {
            color: '#64748B',
            font: { size: 10, family: 'Arial' },
            boxWidth: 12,
            padding: 8,
          }
        },
        tooltip: {
          backgroundColor: '#1E293B',
          titleColor: '#FFFFFF',
          bodyColor: '#94A3B8',
          padding: 8,
          cornerRadius: 4,
        }
      },
      scales: {
        x: {
          grid: { color: '#F1F5F9' },
          ticks: { color: '#64748B', font: { size: 9 } }
        },
        y: {
          grid: { color: '#F1F5F9' },
          ticks: { color: '#64748B', font: { size: 9 } }
        }
      },
      ...options.chartOptions
    }
  });
  return chart;
}

function renderBarChart(canvas, data, options = {}) {
  const ctx = canvas.getContext('2d');
  const chart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.labels || [],
      datasets: data.datasets.map((ds, i) => ({
        ...ds,
        backgroundColor: ds.backgroundColor || Object.values(COLORS)[i % 6] + 'CC',
        borderColor: ds.borderColor || Object.values(COLORS)[i % 6],
        borderWidth: 1,
        borderRadius: 4,
      }))
    },
    options: {
      responsive: false,
      animation: { duration: 0 },
      plugins: {
        legend: {
          display: options.showLegend !== false,
          position: options.legendPosition || 'top',
          labels: {
            color: '#64748B',
            font: { size: 10, family: 'Arial' },
            boxWidth: 12,
            padding: 8,
          }
        },
        tooltip: {
          backgroundColor: '#1E293B',
          titleColor: '#FFFFFF',
          bodyColor: '#94A3B8',
          padding: 8,
          cornerRadius: 4,
        }
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { color: '#64748B', font: { size: 9 } }
        },
        y: {
          grid: { color: '#F1F5F9' },
          ticks: { color: '#64748B', font: { size: 9 } }
        }
      },
      ...options.chartOptions
    }
  });
  return chart;
}

function renderHorizontalBarChart(canvas, data, options = {}) {
  const ctx = canvas.getContext('2d');
  const chart = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: data.labels || [],
      datasets: data.datasets.map((ds, i) => ({
        ...ds,
        backgroundColor: ds.backgroundColor || Object.values(COLORS)[i % 6] + 'CC',
        borderColor: ds.borderColor || Object.values(COLORS)[i % 6],
        borderWidth: 1,
        borderRadius: 4,
      }))
    },
    options: {
      indexAxis: 'y',
      responsive: false,
      animation: { duration: 0 },
      plugins: {
        legend: {
          display: options.showLegend !== false,
          position: options.legendPosition || 'top',
          labels: {
            color: '#64748B',
            font: { size: 10, family: 'Arial' },
            boxWidth: 12,
            padding: 8,
          }
        },
        tooltip: {
          backgroundColor: '#1E293B',
          backgroundColor: '#1E293B',
          titleColor: '#FFFFFF',
          bodyColor: '#94A3B8',
          padding: 8,
          cornerRadius: 4,
        }
      },
      scales: {
        x: {
          grid: { color: '#F1F5F9' },
          ticks: { color: '#64748B', font: { size: 9 } }
        },
        y: {
          grid: { display: false },
          ticks: { color: '#64748B', font: { size: 9 } }
        }
      },
      ...options.chartOptions
    }
  });
  return chart;
}

function renderPieChart(canvas, data, options = {}) {
  const ctx = canvas.getContext('2d');
  const chart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: data.labels || [],
      datasets: [{
        data: data.datasets[0]?.data || [],
        backgroundColor: data.datasets[0]?.backgroundColor || [
          '#059669', '#0891B2', '#F59E0B', '#8B5CF6', '#EC4899', '#64748B'
        ],
        borderWidth: 2,
        borderColor: '#FFFFFF',
      }]
    },
    options: {
      responsive: false,
      animation: { duration: 0 },
      plugins: {
        legend: {
          display: options.showLegend !== false,
          position: options.legendPosition || 'right',
          labels: {
            color: '#64748B',
            font: { size: 10, family: 'Arial' },
            boxWidth: 12,
            padding: 8,
          }
        },
        tooltip: {
          backgroundColor: '#1E293B',
          titleColor: '#FFFFFF',
          bodyColor: '#94A3B8',
          padding: 8,
          cornerRadius: 4,
        }
      },
      cutout: options.cutout || '50%',
      ...options.chartOptions
    }
  });
  return chart;
}

function renderScoreGauge(canvas, value, options = {}) {
  const ctx = canvas.getContext('2d');
  const centerX = canvas.width / 2;
  const centerY = canvas.height / 2;
  const radius = Math.min(centerX, centerY) - 10;
  
  // Background arc
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, Math.PI * 0.75, Math.PI * 2.25);
  ctx.lineWidth = 20;
  ctx.strokeStyle = '#E2E8F0';
  ctx.stroke();
  
  // Value arc
  const endAngle = Math.PI * 0.75 + (value / 100) * Math.PI * 1.5;
  ctx.beginPath();
  ctx.arc(centerX, centerY, radius, Math.PI * 0.75, endAngle);
  ctx.lineWidth = 20;
  ctx.strokeStyle = value >= 80 ? '#059669' : value >= 60 ? '#F59E0B' : '#EF4444';
  ctx.stroke();
  
  return null;
}

// Generate PNG buffer from canvas
function canvasToBuffer(canvas) {
  return canvas.toBuffer('image/png');
}

function canvasToDataURL(canvas) {
  return canvas.toDataURL('image/png');
}

// Pre-built chart generators for PDF report
function generateDailyTrendChart(data) {
  // data: { days: [7], spend: [], clicks: [], conversions: [] }
  const canvas = createChart(600, 250);
  renderLineChart(canvas, {
    labels: data.days || ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],
    datasets: [
      {
        label: 'Spend (Rp)',
        data: data.spend || [],
        borderColor: '#059669',
        backgroundColor: 'transparent',
        yAxisID: 'y',
      },
      {
        label: 'Clicks',
        data: data.clicks || [],
        borderColor: '#0891B2',
        backgroundColor: 'transparent',
        yAxisID: 'y1',
      },
      {
        label: 'Conversions',
        data: data.conversions || [],
        borderColor: '#F59E0B',
        backgroundColor: 'transparent',
        yAxisID: 'y1',
      }
    ]
  }, {
    showLegend: true,
    legendPosition: 'top',
    chartOptions: {
      scales: {
        y: {
          type: 'linear',
          position: 'left',
          title: { display: true, text: 'Spend (Rp)', color: '#64748B' },
          grid: { color: '#F1F5F9' }
        },
        y1: {
          type: 'linear',
          position: 'right',
          title: { display: true, text: 'Count', color: '#64748B' },
          grid: { display: false }
        }
      }
    }
  });
  return canvasToBuffer(canvas);
}

function generateCPABarChart(data) {
  // data: { campaigns: [], cpa: [] }
  const canvas = createChart(500, 280);
  renderBarChart(canvas, {
    labels: data.campaigns || [],
    datasets: [{
      label: 'CPA (Rp)',
      data: data.cpa || [],
      backgroundColor: data.cpa?.map(v => v > 150000 ? '#EF4444CC' : v > 100000 ? '#F59E0BCC' : '#059669CC'),
    }]
  }, {
    showLegend: false,
    chartOptions: {
      scales: {
        y: {
          beginAtZero: true,
          ticks: {
            callback: v => 'Rp' + v.toLocaleString()
          }
        }
      }
    }
  });
  return canvasToBuffer(canvas);
}

function generateConversionBarChart(data) {
  // data: { campaigns: [], conversions: [] }
  const canvas = createChart(500, 280);
  renderBarChart(canvas, {
    labels: data.campaigns || [],
    datasets: [{
      label: 'Conversions',
      data: data.conversions || [],
      backgroundColor: '#059669CC',
    }]
  }, {
    showLegend: false,
  });
  return canvasToBuffer(canvas);
}

function generateTrafficSourcePie(data) {
  // data: { labels: [], values: [] }
  const canvas = createChart(400, 280);
  renderPieChart(canvas, {
    labels: data.labels || [],
    datasets: [{
      data: data.values || [],
      backgroundColor: ['#059669CC', '#0891B2CC', '#F59E0BCC', '#8B5CF6CC'],
    }]
  }, {
    showLegend: true,
    legendPosition: 'right',
    cutout: '45%',
  });
  return canvasToBuffer(canvas);
}

function generateScoreBarChart(scores) {
  // scores: { label: string, value: number, color?: string }[]
  const canvas = createChart(500, 200);
  renderHorizontalBarChart(canvas, {
    labels: scores.map(s => s.label),
    datasets: [{
      data: scores.map(s => s.value),
      backgroundColor: scores.map(s => {
        if (s.value >= 80) return '#059669CC';
        if (s.value >= 60) return '#F59E0BCC';
        return '#EF4444CC';
      }),
    }]
  }, {
    showLegend: false,
    chartOptions: {
      scales: {
        x: {
          beginAtZero: true,
          max: 100,
          ticks: { callback: v => v + '%' }
        }
      }
    }
  });
  return canvasToBuffer(canvas);
}

function generateFunnelChart(data) {
  // data: { stages: [], values: [] }
  const canvas = createChart(600, 350);
  const ctx = canvas.getContext('2d');
  
  const stages = data.stages || ['Visitors', 'WhatsApp Click', 'Form Fill', 'Leads', 'Conversions'];
  const values = data.values || [15200, 892, 234, 426, 245];
  const maxVal = Math.max(...values);
  
  const barWidth = (canvas.width - 80) / stages.length;
  const maxHeight = canvas.height - 60;
  
  stages.forEach((stage, i) => {
    const x = 40 + i * barWidth + barWidth / 2;
    const barHeight = (values[i] / maxVal) * maxHeight;
    const y = canvas.height - 30 - barHeight;
    
    // Bar
    ctx.fillStyle = i === stages.length - 1 ? '#059669CC' : '#0891B2CC';
    ctx.fillRect(x - barWidth / 2 + 4, y, barWidth - 8, barHeight);
    
    // Value label
    ctx.fillStyle = '#1E293B';
    ctx.font = 'bold 11px Arial';
    ctx.textAlign = 'center';
    ctx.fillText(values[i].toLocaleString(), x, y - 8);
    
    // Stage label
    ctx.fillStyle = '#64748B';
    ctx.font = '9px Arial';
    ctx.fillText(stage, x, canvas.height - 10);
    
    // Percentage
    const pct = ((values[i] / values[0]) * 100).toFixed(1);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '8px Arial';
    ctx.fillText(pct + '%', x, y + barHeight / 2);
  });
  
  return canvasToBuffer(canvas);
}

// ─── Report PDF Generator Chart Functions ───────────────────────────────────────

// Simple line chart with title
async function lineChart({ title, labels, datasets }) {
  const canvas = createChart(600, 280);
  const ctx = canvas.getContext('2d');
  
  new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels || [],
      datasets: datasets.map((ds, i) => ({
        label: ds.label || `Dataset ${i + 1}`,
        data: ds.data || [],
        borderColor: COLORS.chartLine1,
        backgroundColor: 'transparent',
        tension: 0.4,
        pointRadius: 3,
        fill: false,
      }))
    },
    options: {
      responsive: false,
      animation: false,
      plugins: {
        legend: { display: true, position: 'top' },
        title: { display: true, text: title || '', font: { size: 14, weight: 'bold' } },
      },
      scales: {
        x: { grid: { color: '#f0f0f0' } },
        y: { grid: { color: '#f0f0f0' } }
      }
    }
  });
  
  return canvasToBuffer(canvas);
}

// Simple bar chart with title
async function barChart({ title, labels, datasets }) {
  const canvas = createChart(600, 280);
  const ctx = canvas.getContext('2d');
  
  new Chart(ctx, {
    type: 'bar',
    data: {
      labels: labels || [],
      datasets: datasets.map((ds, i) => ({
        label: ds.label || `Dataset ${i + 1}`,
        data: ds.data || [],
        backgroundColor: COLORS.chartBar1 + 'CC',
        borderColor: COLORS.chartBar1,
        borderWidth: 1,
      }))
    },
    options: {
      responsive: false,
      animation: false,
      plugins: {
        legend: { display: true, position: 'top' },
        title: { display: true, text: title || '', font: { size: 14, weight: 'bold' } },
      },
      scales: {
        x: { grid: { display: false } },
        y: { grid: { color: '#f0f0f0' } }
      }
    }
  });
  
  return canvasToBuffer(canvas);
}

// Spend vs Conversion dual-axis chart
async function spendConversionChart({ title, labels, spend, conversions }) {
  const canvas = createChart(600, 280);
  const ctx = canvas.getContext('2d');
  
  new Chart(ctx, {
    type: 'line',
    data: {
      labels: labels || [],
      datasets: [
        {
          label: 'Spend (Rp)',
          data: spend || [],
          borderColor: COLORS.primary,
          backgroundColor: COLORS.primary + '20',
          fill: true,
          yAxisID: 'y',
        },
        {
          label: 'Conversions',
          data: conversions || [],
          borderColor: COLORS.accent,
          backgroundColor: 'transparent',
          yAxisID: 'y1',
        }
      ]
    },
    options: {
      responsive: false,
      animation: false,
      plugins: {
        legend: { display: true, position: 'top' },
        title: { display: true, text: title || '', font: { size: 14, weight: 'bold' } },
      },
      scales: {
        x: { grid: { color: '#f0f0f0' } },
        y: {
          type: 'linear',
          position: 'left',
          grid: { color: '#f0f0f0' },
          ticks: { callback: v => 'Rp' + (v / 1000000).toFixed(1) + 'jt' }
        },
        y1: {
          type: 'linear',
          position: 'right',
          grid: { display: false },
        }
      }
    }
  });
  
  return canvasToBuffer(canvas);
}

// Doughnut/Pie chart
async function doughnutChart({ title, labels, data }) {
  const canvas = createChart(400, 300);
  const ctx = canvas.getContext('2d');
  
  new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: labels || [],
      datasets: [{
        data: data || [],
        backgroundColor: [
          COLORS.primary,
          COLORS.secondary,
          COLORS.accent,
          COLORS.warning,
          COLORS.danger,
        ],
        borderWidth: 2,
        borderColor: '#ffffff',
      }]
    },
    options: {
      responsive: false,
      animation: false,
      plugins: {
        legend: { display: true, position: 'right' },
        title: { display: true, text: title || '', font: { size: 14, weight: 'bold' } },
      },
      cutout: '50%',
    }
  });
  
  return canvasToBuffer(canvas);
}

module.exports = {
  generateDailyTrendChart,
  generateCPABarChart,
  generateConversionBarChart,
  generateTrafficSourcePie,
  generateScoreBarChart,
  generateFunnelChart,
  canvasToBuffer,
  canvasToDataURL,
  createChart,
  renderLineChart,
  renderBarChart,
  renderPieChart,
  renderHorizontalBarChart,
  renderScoreGauge,
  canvasToBuffer,
  COLORS,
  // Added for report-pdf-generator.js compatibility
  lineChart,
  barChart,
  spendConversionChart,
  doughnutChart,
};