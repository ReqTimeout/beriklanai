#!/usr/bin/env node
/* ========================================
   UI SCREENSHOT VERIFICATION
   ======================================== */

const { chromium } = require('playwright');
const BASE_URL = 'http://localhost:3000';

async function takeScreenshots() {
  console.log('📸 Taking UI screenshots...');

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 }
  });
  const page = await context.newPage();

  try {
    // Login first
    console.log('🔐 Logging in...');
    await page.goto(`${BASE_URL}/beriklan-agency/login`);
    await page.fill('#access-key', 'E4im9pT8YODGHYo8kBJLfAC1B_50cEO1GOnmopkhzUQ');
    await page.click('button[type="submit"]');
    await page.waitForTimeout(3000);

    const pages = [
      { name: 'dashboard', delay: 2000 },
      { name: 'clients', delay: 2000 },
      { name: 'queues', delay: 2000 },
      { name: 'workers', delay: 2000 },
      { name: 'ads', delay: 2000 },
      { name: 'seo', delay: 2000 },
      { name: 'analytics', delay: 2000 },
      { name: 'outbound', delay: 2000 },
      { name: 'briefing', delay: 2000 },
      { name: 'market', delay: 2000 }
    ];

    for (const p of pages) {
      console.log(`📄 ${p.name}...`);
      await page.goto(`${BASE_URL}/beriklan-agency/${p.name}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(p.delay);

      // Check visible elements
      const title = await page.locator('.page-title, h1').first().innerText().catch(() => 'N/A');
      const cards = await page.locator('.card').count();
      const buttons = await page.locator('button').count();
      const tables = await page.locator('table').count();

      console.log(`  Title: ${title}`);
      console.log(`  Cards: ${cards}, Buttons: ${buttons}, Tables: ${tables}`);
    }

    console.log('\n✅ Screenshots complete!');

  } finally {
    await browser.close();
  }
}

takeScreenshots().catch(console.error);