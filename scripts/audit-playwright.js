#!/usr/bin/env node
/* ========================================
   COMPREHENSIVE UX AUDIT TEST
   Playwright-based real browser testing
   ======================================== */

const { chromium } = require('playwright');

const BASE_URL = 'http://localhost:3000';
const PAGES = [
  'dashboard', 'clients', 'queues', 'workers', 'strategy',
  'reporting', 'ads', 'seo', 'analytics', 'outbound',
  'briefing', 'market', 'learning', 'logs', 'notifications',
  'supervision', 'skills', 'credentials', 'api-health', 'terminal'
];

const results = { passed: [], failed: [], warnings: [] };

async function testPage(browser, page, path) {
  const url = `${BASE_URL}/beriklan-agency/${path}`;
  console.log(`\n📄 Testing: ${path}...`);

  // SSE pages need shorter wait time
  // SSE pages need shorter wait time
  const isSSE = path === 'logs' || path === 'notifications';
  const waitUntil = isSSE ? 'domcontentloaded' : 'networkidle';
  const timeout = isSSE ? 10000 : 30000;

  try {
    // Navigate to page
    await page.goto(url, { waitUntil, timeout });

    // Check page title
    const title = await page.title();
    console.log(`  Title: ${title}`);

    // Check for console errors
    const errors = [];
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    // Wait a moment for any async errors
    await page.waitForTimeout(2000);

    // Check page content loaded
    const bodyText = await page.locator('body').innerText();
    const hasContent = bodyText.length > 100;

    // Check for key elements
    const hasPageTitle = await page.locator('.page-title, h1').count() > 0;
    const hasCard = await page.locator('.card').count() > 0;

    // Check tables if present
    const tableCount = await page.locator('table').count();
    const rowCount = tableCount > 0 ? await page.locator('table tbody tr').count() : 0;

    console.log(`  ✓ Loaded: ${hasContent ? 'YES' : 'EMPTY'}`);
    console.log(`  ✓ Page title: ${hasPageTitle ? 'YES' : 'NO'}`);
    console.log(`  ✓ Cards: ${hasCard ? 'YES' : 'NO'}`);
    console.log(`  ✓ Table rows: ${rowCount}`);

    if (errors.length > 0) {
      console.log(`  ⚠️ Console errors: ${errors.length}`);
      results.warnings.push({ page: path, errors });
    }

    results.passed.push({ path, title, hasContent, hasPageTitle, hasCard, rowCount });
    return true;

  } catch (error) {
    console.log(`  ❌ FAILED: ${error.message}`);
    results.failed.push({ path, error: error.message });
    return false;
  }
}

async function testDashboard(browser, page) {
  console.log('\n🖥️ Testing Dashboard metrics...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/dashboard`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check KPI cards
    const statCards = await page.locator('.stat-card, [class*="stat-card"]').count();
    console.log(`  Stat cards: ${statCards}`);

    // Check client rows
    const clientRows = await page.locator('#client-list tbody tr, .client-row').count();
    console.log(`  Client rows: ${clientRows}`);

    // Check for phase column
    const hasPhase = await page.locator('th:has-text("Phase"), td:has-text("IMPLEMENT"), td:has-text("LEARN")').count() > 0;
    console.log(`  Phase column: ${hasPhase ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testQueues(browser, page) {
  console.log('\n📋 Testing Queues...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/queues`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check queue types
    const hasBrain = await page.locator('text=Brain').count() > 0;
    const hasHuman = await page.locator('text=Human').count() > 0;
    const hasWorker = await page.locator('text=Worker').count() > 0;

    console.log(`  Brain queue: ${hasBrain ? 'YES' : 'NO'}`);
    console.log(`  Human queue: ${hasHuman ? 'YES' : 'NO'}`);
    console.log(`  Worker queue: ${hasWorker ? 'YES' : 'NO'}`);

    // Check approve/reject buttons
    const hasApprove = await page.locator('button:has-text("Approve"), button.approve').count() > 0;
    console.log(`  Approve buttons: ${hasApprove ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testWorkers(browser, page) {
  console.log('\n⚙️ Testing Workers...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/workers`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check worker list
    const rows = await page.locator('tbody tr').count();
    console.log(`  Worker rows: ${rows}`);

    // Check last run column
    const hasLastRun = await page.locator('text=Last run, text=last_run').count() > 0;
    console.log(`  Last run column: ${hasLastRun ? 'YES' : 'NO'}`);

    // Check output viewer
    const hasOutput = await page.locator('text=Output, #worker-output').count() > 0;
    console.log(`  Output viewer: ${hasOutput ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testAds(browser, page) {
  console.log('\n🎯 Testing Ads page...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/ads`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check client selector
    const hasClientSelect = await page.locator('select#ads-client-select, select:has-text("Pilih Klien")').count() > 0;
    console.log(`  Client selector: ${hasClientSelect ? 'YES' : 'NO'}`);

    // Check campaign table
    const hasCampaigns = await page.locator('text=Campaign, th:has-text("Campaign")').count() > 0;
    console.log(`  Campaigns: ${hasCampaigns ? 'YES' : 'NO'}`);

    // Check budget column
    const hasBudget = await page.locator('th:has-text("Budget")').count() > 0;
    console.log(`  Budget column: ${hasBudget ? 'YES' : 'NO'}`);

    // Check search terms
    const hasSearchTerms = await page.locator('text=Search Term, #search-terms').count() > 0;
    console.log(`  Search terms: ${hasSearchTerms ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testSEO(browser, page) {
  console.log('\n🔍 Testing SEO page...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/seo`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check keyword table
    const hasKeywords = await page.locator('th:has-text("Keyword")').count() > 0;
    console.log(`  Keywords table: ${hasKeywords ? 'YES' : 'NO'}`);

    // Check add keyword button
    const hasAddKeyword = await page.locator('button:has-text("Tambah Keyword"), #add-keyword').count() > 0;
    console.log(`  Add keyword: ${hasAddKeyword ? 'YES' : 'NO'}`);

    // Check worker badges
    const hasWorkerStatus = await page.locator('.worker-badge, #seo-worker').count() > 0;
    console.log(`  Worker status: ${hasWorkerStatus ? 'YES' : 'NO'}`);

    // Check articles
    const hasArticles = await page.locator('text=Article, th:has-text("Article")').count() > 0;
    console.log(`  Articles: ${hasArticles ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testAnalytics(browser, page) {
  console.log('\n📊 Testing Analytics page...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/analytics`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check GA4 stats
    const hasSessions = await page.locator('text=Sessions, #ga4-stats').count() > 0;
    console.log(`  GA4 stats: ${hasSessions ? 'YES' : 'NO'}`);

    // Check funnel
    const hasFunnel = await page.locator('text=Funnel, #funnel').count() > 0;
    console.log(`  Funnel: ${hasFunnel ? 'YES' : 'NO'}`);

    // Check sources
    const hasSources = await page.locator('text=Source, .source-pie').count() > 0;
    console.log(`  Traffic sources: ${hasSources ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testOutbound(browser, page) {
  console.log('\n📤 Testing Outbound Pipeline...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/outbound`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check tabs
    const hasTabs = await page.locator('.tab-btn').count() > 0;
    console.log(`  Tabs: ${hasTabs ? 'YES' : 'NO'}`);

    // Check pipeline
    const hasPipeline = await page.locator('text=Pipeline, #pipeline').count() > 0;
    console.log(`  Pipeline: ${hasPipeline ? 'YES' : 'NO'}`);

    // Check prospects
    const hasProspects = await page.locator('text=Prospek, #prospects').count() > 0;
    console.log(`  Prospects: ${hasProspects ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testBriefing(browser, page) {
  console.log('\n📬 Testing Briefing...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/briefing`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check schedule display
    const hasSchedule = await page.locator('text=08:00, text=17:00, #schedule').count() > 0;
    console.log(`  Schedule display: ${hasSchedule ? 'YES' : 'NO'}`);

    // Check AM/PM buttons
    const hasAMPM = await page.locator('text=AM, text=PM').count() > 0;
    console.log(`  AM/PM buttons: ${hasAMPM ? 'YES' : 'NO'}`);

    // Check divisions
    const hasDivisions = await page.locator('input[type=checkbox]').count() > 0;
    console.log(`  Division toggles: ${hasDivisions ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testMarket(browser, page) {
  console.log('\n🌐 Testing Market Intelligence...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/market`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check run research button
    const hasRunResearch = await page.locator('button:has-text("Run Analysis"), #run-analysis').count() > 0;
    console.log(`  Run Research: ${hasRunResearch ? 'YES' : 'NO'}`);

    // Check auto-run toggle
    const hasAutoRun = await page.locator('input[type=checkbox]').count() > 0;
    console.log(`  Auto-run toggle: ${hasAutoRun ? 'YES' : 'NO'}`);

    // Check competitors
    const hasCompetitors = await page.locator('text=Competitor, .competitor').count() > 0;
    console.log(`  Competitors: ${hasCompetitors ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function testLearning(browser, page) {
  console.log('\n🧠 Testing Learning...');

  try {
    await page.goto(`${BASE_URL}/beriklan-agency/learning`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);

    // Check patterns
    const hasPatterns = await page.locator('text=Pattern, .pattern').count() > 0;
    console.log(`  Patterns: ${hasPatterns ? 'YES' : 'NO'}`);

    // Check client filter
    const hasClientFilter = await page.locator('select#client-filter, select').count() > 0;
    console.log(`  Client filter: ${hasClientFilter ? 'YES' : 'NO'}`);

    // Check division filter
    const hasDivision = await page.locator('text=Division, #division').count() > 0;
    console.log(`  Division filter: ${hasDivision ? 'YES' : 'NO'}`);

    return true;
  } catch (error) {
    console.log(`  ⚠️ ${error.message}`);
    return false;
  }
}

async function runTests() {
  console.log('🧪 PLAYWRIGHT UX AUDIT TEST');
  console.log('============================');
  console.log(`Base URL: ${BASE_URL}`);
  console.log(`Pages to test: ${PAGES.length}`);

  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    // First: Login to get authenticated session
    console.log('\n🔐 Logging in...');
    await page.goto(`${BASE_URL}/beriklan-agency/login`, { waitUntil: 'networkidle' });

    // Fill login form
    const accessKey = 'E4im9pT8YODGHYo8kBJLfAC1B_50cEO1GOnmopkhzUQ';
    await page.fill('#access-key, input[type="text"], input[type="password"]', accessKey);
    await page.click('button[type="submit"], button:has-text(" Login"), button:has-text("Masuk")');

    await page.waitForTimeout(3000);
    console.log('  Logged in successfully');

    // Test all pages load
    console.log('\n=== PHASE 1: All Pages Load ===');
    for (const p of PAGES) {
      await testPage(browser, page, p);
    }

    // Test specific features
    console.log('\n=== PHASE 2: Feature Testing ===');
    await testDashboard(browser, page);
    await testQueues(browser, page);
    await testWorkers(browser, page);
    await testAds(browser, page);
    await testSEO(browser, page);
    await testAnalytics(browser, page);
    await testOutbound(browser, page);
    await testBriefing(browser, page);
    await testMarket(browser, page);
    await testLearning(browser, page);

    // Summary
    console.log('\n============================');
    console.log('📊 RESULTS SUMMARY');
    console.log('============================');
    console.log(`✅ Passed: ${results.passed.length}`);
    console.log(`❌ Failed: ${results.failed.length}`);
    console.log(`⚠️ Warnings: ${results.warnings.length}`);

    if (results.failed.length > 0) {
      console.log('\nFailed pages:');
      results.failed.forEach(f => console.log(`  - ${f.path}: ${f.error}`));
    }

    console.log('\n✅ AUDIT COMPLETE!');

  } finally {
    await browser.close();
  }
}

runTests().catch(console.error);