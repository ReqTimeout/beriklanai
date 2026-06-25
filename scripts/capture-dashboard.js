const { chromium } = require('playwright');

const BASE_URL = 'http://5.189.151.218:3000/beriklan-agency';
const SCREENSHOT_DIR = '/root/.openclaw/workspace/docs/screenshots';

async function run() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  await page.goto(BASE_URL + '/dashboard', { timeout: 15000 });
  await page.waitForLoadState('networkidle', { timeout: 10000 });
  await page.waitForTimeout(2000);

  await page.screenshot({ path: `${SCREENSHOT_DIR}/dashboard.png`, fullPage: false });
  console.log('📸 Dashboard screenshot saved');

  await browser.close();
  process.exit(0);
}

run().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
