const { chromium } = require('playwright');

const BASE_URL = 'http://5.189.151.218:3000/beriklan-agency';
const ACCESS_KEY = 'E4im9pT8YODGHYo8kBJLfAC1B_50cEO1GOnmopkhzUQ';
const SCREENSHOT_DIR = '/root/.openclaw/workspace/docs/screenshots';

const PAGES = [
  { name: 'login', path: '/' },
  { name: 'dashboard', path: '/dashboard' },
  { name: 'clients', path: '/clients' },
  { name: 'queues', path: '/queues' },
  { name: 'workers', path: '/workers' },
  { name: 'strategy', path: '/strategy' },
  { name: 'ads', path: '/ads' },
  { name: 'seo', path: '/seo' },
  { name: 'keyword-miner', path: '/keyword-miner' },
  { name: 'analytics', path: '/analytics' },
  { name: 'reporting', path: '/reporting' },
  { name: 'outbound', path: '/outbound' },
  { name: 'briefing', path: '/briefing' },
  { name: 'learning', path: '/learning' },
  { name: 'skills', path: '/skills' },
  { name: 'credentials', path: '/credentials' },
  { name: 'api-health', path: '/api-health' },
  { name: 'notifications', path: '/notifications' },
  { name: 'logs', path: '/logs' },
  { name: 'terminal', path: '/terminal' },
];

function slugify(name) {
  return name.replace(/\//g, '-');
}

async function waitForNetworkIdle(page, timeout = 5000) {
  try {
    await page.waitForLoadState('networkidle', { timeout });
  } catch (e) {
    // ignore
  }
}

async function checkLogin(page) {
  // Check if we're on a login page
  const url = page.url();
  if (url.includes('/login') || url === BASE_URL + '/') {
    return true;
  }
  // Check for login form elements
  const loginInput = await page.$('input[type="text"], input[type="email"], input[name="email"], input[name="username"]');
  return !!loginInput;
}

async function run() {
  console.log('🚀 Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const consoleErrors = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  const results = [];

  // Step 1: Login first
  console.log('🔑 Attempting login...');
  await page.goto(BASE_URL + '/', { timeout: 15000 });
  await waitForNetworkIdle(page);

  // Check if we need to login
  const needsLogin = await checkLogin(page);
  if (needsLogin) {
    console.log('📝 On login page, filling credentials...');
    // Find and fill the access key field
    const accessKeyInputs = await page.$$('input');
    for (const input of accessKeyInputs) {
      const type = await input.getAttribute('type');
      const name = await input.getAttribute('name');
      const placeholder = await input.getAttribute('placeholder');
      if (type === 'text' || type === 'password' || name === 'access_key' || placeholder === 'Access Key') {
        await input.fill(ACCESS_KEY);
        console.log('✅ Filled access key');
        break;
      }
    }
    // Look for submit button
    const submitBtn = await page.$('button[type="submit"], button:has-text("Login"), button:has-text("Sign in")');
    if (submitBtn) {
      await submitBtn.click();
      console.log('✅ Clicked submit');
      await page.waitForLoadState('networkidle', { timeout: 10000 });
    }
  } else {
    console.log('✅ Already logged in');
  }

  // Step 2: Test each page
  for (const p of PAGES) {
    if (p.path === '/') {
      // Already visited
      results.push({
        name: p.name,
        path: p.path,
        url: page.url(),
        consoleErrors: [...consoleErrors],
        status: 'skipped (login page)',
      });
      consoleErrors.length = 0;
      continue;
    }

    console.log(`\n🌐 Testing: ${p.name} (${p.path})`);
    consoleErrors.length = 0;

    try {
      await page.goto(BASE_URL + p.path, { timeout: 15000 });
      await waitForNetworkIdle(page);
      await page.waitForTimeout(1000);

      const screenshotPath = `${SCREENSHOT_DIR}/${slugify(p.name)}.png`;
      await page.screenshot({ path: screenshotPath, fullPage: false });
      console.log(`📸 Screenshot: ${screenshotPath}`);

      const url = page.url();
      const status = page.url().includes('/login') ? 'redirected-to-login' : 'ok';

      results.push({
        name: p.name,
        path: p.path,
        url,
        screenshotPath,
        consoleErrors: [...consoleErrors],
        status,
      });

      console.log(`✅ ${p.name}: ${status} | Errors: ${consoleErrors.length}`);
    } catch (err) {
      console.log(`❌ ${p.name}: ERROR - ${err.message}`);
      results.push({
        name: p.name,
        path: p.path,
        error: err.message,
        status: 'broken',
        consoleErrors: [...consoleErrors],
      });
    }
  }

  await browser.close();

  // Generate report
  let report = `# UI/UX LIVE VALIDATION REPORT\n`;
  report += `Generated: ${new Date().toISOString()}\n\n`;

  for (const r of results) {
    if (r.status === 'skipped (login page)') {
      report += `## ${r.name} — SKIPPED (Login Page)\n`;
      report += `**URL:** ${r.url}\n`;
      report += `**Status:** Already visited during login flow\n\n`;
      continue;
    }

    report += `## ${r.name} — Status: ${r.status}\n`;
    report += `**URL:** ${r.url}\n`;
    report += `**Screenshot:** ${r.screenshotPath || 'N/A'}\n`;
    report += `**Console errors:** ${r.consoleErrors.length > 0 ? r.consoleErrors.join('; ') : 'NONE'}\n`;
    if (r.error) {
      report += `**ERROR:** ${r.error}\n`;
    }
    report += `\n`;
  }

  // Write report
  const fs = require('fs');
  fs.writeFileSync('/root/.openclaw/workspace/docs/UI-UX-LIVE-VALIDATION.md', report);
  console.log('\n📄 Report written to docs/UI-UX-LIVE-VALIDATION.md');

  console.log('\n✅ All pages tested!');
  process.exit(0);
}

run().catch(err => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});
