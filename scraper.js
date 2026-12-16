#!/usr/bin/env node
'use strict';
/*
  Daily scraper for prepaid (Simpa) phones on hrvatskitelekom.hr
    node scraper.js              normal run (headless, writes DB)
    node scraper.js --headed     watch the browser
    node scraper.js --dry        scrape + print, don't write DB
    node scraper.js --debug      save screenshot + HTML to data/debug/
*/
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const cfg = require('./config.json');
const { cleanName, fold, parsePrice, slugFromHref, cleanUrl, buildExcluder } = require('./lib');
const { extractInPage } = require('./extract');
const dbm = require('./db');

const args = new Set(process.argv.slice(2));
const HEADED = args.has('--headed');
const DRY = args.has('--dry');
const DEBUG = args.has('--debug');
const CARD = 'article[data-deviceid]';
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- popups ----------
const POPUPS = [
  // cookie consent: accept only the necessary cookies
  { name: 'cookie banner',
    locator: (p) => p.locator('button, a, [role="button"]').filter({ hasText: /^\s*Samo nužno\s*$/i }) },
  // livechat "Imate pitanje?" modal
  { name: 'livechat popup',
    locator: (p) => p.locator('button[data-testid="close-icon"]') },
];

// Playwright runs these automatically whenever the popup shows up during an action.
async function armPopupHandlers(page) {
  for (const pop of POPUPS) {
    await page.addLocatorHandler(
      pop.locator(page).first(),
      async (loc) => { log(`closing ${pop.name}`); await loc.click({ timeout: 3000 }).catch(() => {}); },
      { times: 10 },
    );
  }
}

// Manual sweep, used between steps (handlers only fire during actions).
async function dismissPopups(page) {
  for (const pop of POPUPS) {
    const loc = pop.locator(page);
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) {
        log(`closing ${pop.name}`);
        await el.click({ timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(300);
      }
    }
  }
}

// ---------- load all products ----------
const cardCount = (page) => page.locator(CARD).count();

async function findLoadMore(page) {
  if (cfg.loadMoreSelector) {
    const loc = page.locator(cfg.loadMoreSelector).first();
    return (await loc.isVisible().catch(() => false)) ? loc : null;
  }
  const handle = await page.evaluateHandle((re) => {
    const rx = new RegExp(re, 'i');
    return Array.from(document.querySelectorAll('button, a.btn, a[role="button"]')).find((el) =>
      !el.closest('article, header, nav, footer') && el.offsetParent !== null && rx.test(el.textContent || '')) || null;
  }, cfg.loadMorePattern);
  return handle.asElement();
}

async function loadAll(page) {
  let count = await cardCount(page);
  let stagnant = 0;
  for (let i = 0; i < cfg.maxLoadMoreClicks && stagnant < 2; i++) {
    await dismissPopups(page);
    await page.mouse.wheel(0, 100000);
    await page.waitForTimeout(400);
    const btn = await findLoadMore(page);
    if (btn) {
      await btn.scrollIntoViewIfNeeded().catch(() => {});
      await btn.click({ timeout: 5000 }).catch((e) => log('load-more click failed:', e.message.split('\n')[0]));
    }
    await page.waitForFunction(([sel, n]) => document.querySelectorAll(sel).length > n, [CARD, count], { timeout: 8000 })
      .catch(() => {});
    const now = await cardCount(page);
    log(`cards: ${now}${btn ? ' (clicked load more)' : ' (no load-more button)'}`);
    stagnant = now > count ? 0 : stagnant + 1;
    count = now;
  }
  return count;
}

// ---------- raw cards -> clean items ----------
function toItems(raw) {
  const isExcluded = buildExcluder(cfg.exclude);
  const excluded = [];
  const items = new Map();
  for (const r of raw) {
    const name = cleanName(r.title);
    if (!name) continue;
    const why = isExcluded(name);
    if (why) { excluded.push({ name, why }); continue; }
    const key = slugFromHref(r.href, cfg.url) || r.deviceId || fold(name);
    const price = parsePrice(r.priceText);
    if (price == null) log(`warning: no price parsed for "${name}" (text: "${r.priceText}")`);
    items.set(key, {
      key, deviceId: r.deviceId, name,
      url: cleanUrl(r.href, cfg.url), image: r.image ? new URL(r.image, cfg.url).href : null,
      price, basePrice: parsePrice(r.basePriceText),
    });
  }
  return { items: [...items.values()], excluded };
}

async function dumpDebug(page, label) {
  const dir = path.join(path.dirname(cfg.dbPath), 'debug');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  await page.screenshot({ path: path.join(dir, `${stamp}-${label}.png`), fullPage: true }).catch(() => {});
  fs.writeFileSync(path.join(dir, `${stamp}-${label}.html`), await page.content().catch(() => ''));
  log(`debug files saved in ${dir}`);
}

// ---------- main ----------
(async () => {
  const db = DRY ? null : dbm.open(cfg.dbPath);
  const runId = db ? dbm.startRun(db) : null;
  const browser = await chromium.launch({ headless: HEADED ? false : cfg.headless });
  let page;
  try {
    const context = await browser.newContext({
      locale: 'hr-HR', timezoneId: 'Europe/Zagreb', viewport: { width: 1366, height: 900 },
    });
    page = await context.newPage();
    page.setDefaultTimeout(15000);
    await armPopupHandlers(page);

    log('opening', cfg.url);
    await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: cfg.navTimeoutMs });
    await page.waitForSelector(CARD, { timeout: 30000 });
    await dismissPopups(page);

    const total = await loadAll(page);
    if (DEBUG) await dumpDebug(page, 'after-load');

    const raw = await page.evaluate(extractInPage);
    const { items, excluded } = toItems(raw);
    log(`${raw.length} cards -> ${items.length} phones kept, ${excluded.length} excluded`);
    for (const e of excluded) log(`  skipped: ${e.name} (${e.why})`);
    if (!items.length) throw new Error(`no phones extracted (cards on page: ${total})`);

    if (DRY) {
      for (const it of items) console.log(`${String(it.price ?? '?').padStart(8)}  ${it.name}`);
      return;
    }

    // Safety net: if far fewer phones than usual, don't mass-mark things as "removed".
    const prevActive = db.prepare('SELECT COUNT(*) AS n FROM products WHERE active=1').get().n;
    const suspicious = prevActive >= 6 && items.length < prevActive * cfg.minItemsSanityRatio;
    if (suspicious) log(`warning: only ${items.length} phones vs ${prevActive} before, skipping "removed" detection`);

    const { changes } = dbm.saveRun(db, items, { allowRemovals: !suspicious });
    for (const c of changes) log(`change: ${c.type.padEnd(10)} ${c.name} ${c.old_price ?? ''} -> ${c.new_price ?? ''}`);
    dbm.finishRun(db, runId, {
      status: suspicious ? 'partial' : 'ok', found: items.length, excluded: excluded.length,
      changes: changes.length,
      message: suspicious ? `only ${items.length} phones vs ${prevActive} before; removals skipped` : null,
    });
    log(`done, ${changes.length} change(s)`);
  } catch (err) {
    console.error('SCRAPE FAILED:', err.message);
    if (page) await dumpDebug(page, 'error');
    if (db) dbm.finishRun(db, runId, { status: 'error', message: err.message });
    process.exitCode = 1;
  } finally {
    await browser.close();
    if (db) db.close();
  }
})();
