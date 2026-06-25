/**
 * Admin Panel Comprehensive Test
 * Tests all 24 tabs for: load success, key elements, no console errors
 */
const { chromium } = require('playwright');

const BASE = 'http://5.189.151.218:3000/beriklan-agency';
const PASSWORD = 'Beriklan@2025!';
const TIMEOUT = 15000;

async function getBrowser() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  
  const errors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', err => errors.push(err.message));
  
  // Login
  await page.goto(`${BASE}/login.html`, { timeout: TIMEOUT });
  await page.waitForTimeout(1000);
  const pwInput = await page.$('input[type="password"]');
  if (pwInput) {
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForTimeout(3000);
  } else {
    console.log('No password field - trying direct access');
  }
  
  return { browser, context, page, errors };
}

const TABS = [
  { name: 'Dashboard',       url: '/dashboard.html' },
  { name: 'Clients',         url: '/clients.html' },
  { name: 'Workers',         url: '/workers.html' },
  { name: 'Queues',          url: '/queues.html' },
  { name: 'Ads',             url: '/ads.html' },
  { name: 'SEO',             url: '/seo.html' },
  { name: 'Analytics',       url: '/analytics.html' },
  { name: 'Reporting',       url: '/reporting.html' },
  { name: 'Learning',        url: '/learning.html' },
  { name: 'Credentials',     url: '/credentials.html' },
  { name: 'Supervision',     url: '/supervision.html' },
  { name: 'Outbound',        url: '/outbound.html' },
  { name: 'Briefing',       url: '/briefing.html' },
  { name: 'Keyword Miner',   url: '/keyword-miner.html' },
  { name: 'Market',         url: '/market.html' },
  { name: 'Notifications', url: '/notifications.html' },
  { name: 'Logs',           url: '/logs.html' },
  { name: 'History',        url: '/history.html' },
  { name: 'Terminal',       url: '/terminal.html' },
  { name: 'API Health',     url: '/api-health.html' },
  { name: 'Skills',         url: '/skills.html' },
];

async function runTests() {
  console.log('🚀 Starting Admin Panel Test...\n');
  const { browser, context, page } = await getBrowser();
  
  const results = [];
  
  for (const tab of TABS) {
    const tabErrors = [];
    const listener = msg => { if (msg.type() === 'error') tabErrors.push(msg.text()); };
    page.on('console', listener);
    
    try {
      await page.goto(`${BASE}${tab.url}`, { timeout: TIMEOUT, waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2500);
      
      const url = page.url();
      
      // Check sidebar nav exists
      const navExists = await page.$('.sidebar, nav, .side-nav, [class*="sidebar"], [class*="side-nav"], .nav-sidebar').then(el => !!el).catch(() => false);
      
      // Get first heading
      const heading = await page.$eval('h1, h2, .page-title, [class*="title"], .tab-title', el => el.textContent.trim().substring(0, 80)).catch(() => '(no heading)');
      
      const status = url.includes('login') ? '⚠️ LOGIN' : '✅ LOADED';
      
      results.push({
        tab: tab.name,
        status,
        heading: heading,
        nav: navExists ? '✅' : '⚠️',
        errors: tabErrors.length,
        errorMsg: tabErrors.length > 0 ? tabErrors[0].substring(0, 100) : '-'
      });
    } catch (e) {
      results.push({
        tab: tab.name,
        status: '❌ FAILED',
        heading: '-',
        nav: '-',
        errors: 0,
        errorMsg: e.message.substring(0, 100)
      });
    }
    
    page.removeListener('console', listener);
    console.log(`  ${results[results.length-1].status} ${tab.name}`);
  }
  
  const passed = results.filter(r => r.status === '✅ LOADED').length;
  const loginReq = results.filter(r => r.status === '⚠️ LOGIN').length;
  const failed = results.filter(r => r.status === '❌ FAILED').length;
  const withNav = results.filter(r => r.nav === '✅').length;
  const totalErrors = results.reduce((a, r) => a + r.errors, 0);
  
  console.log('\n' + '='.repeat(80));
  console.log('📊 SUMMARY');
  console.log('='.repeat(80));
  console.log(`Loaded: ${passed}/${TABS.length} | Login: ${loginReq} | Failed: ${failed}`);
  console.log(`Sidebar nav: ${withNav}/${TABS.length}`);
  console.log(`Console errors: ${totalErrors}`);
  console.log('='.repeat(80));
  
  console.log('\n🔴 FAILED:');
  results.filter(r => r.status === '❌ FAILED').forEach(r => console.log(`  ${r.tab}: ${r.errorMsg}`));
  
  console.log('\n⚠️ LOGIN REQUIRED:');
  results.filter(r => r.status === '⚠️ LOGIN').forEach(r => console.log(`  ${r.tab}`));
  
  console.log('\n🟡 TABS WITH ERRORS:');
  results.filter(r => r.errors > 0).forEach(r => console.log(`  ${r.tab}: ${r.errorMsg}`));
  
  console.log('\n🟢 PASSED:');
  results.filter(r => r.status === '✅ LOADED').forEach(r => console.log(`  ${r.tab} | "${r.heading}" | nav:${r.nav}`));
  
  await browser.close();
}

runTests().catch(console.error);
