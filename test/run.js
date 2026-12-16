const assert = require('assert');
const fs = require('fs');
const { JSDOM } = require('jsdom');
const { cleanName, parsePrice, slugFromHref, buildExcluder } = require('../lib');
const { extractInPage } = require('../extract');
const dbm = require('../db');
const cfg = require('../config.json');

// parsing
assert.strictEqual(parsePrice('50,17 EUR'), 50.17);
assert.strictEqual(parsePrice('1.234,50 EUR'), 1234.5);
assert.strictEqual(parsePrice('148,00\u00a0EUR'), 148);
assert.strictEqual(parsePrice('Rasprodano'), null);
assert.strictEqual(cleanName('  Samsung\u00a0Galaxy   A17™ '), 'Samsung Galaxy A17');
assert.strictEqual(slugFromHref('/simpa-mobitel/tcl-onetouch-4042s?entityid=1', cfg.url), 'tcl-onetouch-4042s');

// exclusion
const ex = buildExcluder(cfg.exclude);
for (const n of ['TCL MOVETIME Family Watch MT46X', '360 Botslab Kids Watch E3 Pro', 'T Tablet 2 5G uz Flip Case',
  'TCL Linkhub HH515LM 5G', 'Samsung Galaxy Tab A11+ 5G', 'TCL OneTouch 4042S', 'Some Kids Smartwatch', 'tcl  onetouch 4042s'])
  assert.ok(ex(n), 'should exclude ' + n);
for (const n of ['Samsung Galaxy A17', 'Xiaomi Redmi 14C', 'Motorola moto g05', 'Honor X6b'])
  assert.strictEqual(ex(n), null, 'should keep ' + n);

// extraction from the real card markup
global.document = new JSDOM(fs.readFileSync(__dirname + '/card.html', 'utf8')).window.document;
const raw = extractInPage();
assert.strictEqual(raw.length, 3);
assert.strictEqual(raw[0].title, 'TCL OneTouch 4042S');
assert.strictEqual(raw[0].priceText, '50,17 EUR');
assert.strictEqual(raw[0].basePriceText, '148,00 EUR');
assert.strictEqual(parsePrice(raw[1].priceText), 1234.5);

// db: new -> price change -> removal -> return
fs.rmSync('data/test.db', { force: true });
const db = dbm.open('data/test.db');
const item = (key, price) => ({ key, deviceId: 'd', name: key, url: null, image: null, price, basePrice: null });
const d = (n) => new Date(Date.UTC(2026, 11, n, 6));
let r = dbm.saveRun(db, [item('a', 100), item('b', 50)], { now: d(1) });
assert.deepStrictEqual(r.changes.map((c) => c.type), ['new', 'new']);
r = dbm.saveRun(db, [item('a', 100), item('b', 50)], { now: d(2) });
assert.strictEqual(r.changes.length, 0, 'no change -> no entries');
r = dbm.saveRun(db, [item('a', 90), item('b', 55)], { now: d(3) });
assert.deepStrictEqual(r.changes.map((c) => c.type), ['price_down', 'price_up']);
r = dbm.saveRun(db, [item('a', 90)], { now: d(4) });
assert.deepStrictEqual(r.changes.map((c) => c.type), ['removed']);
r = dbm.saveRun(db, [item('a', 90)], { now: d(5), allowRemovals: false });
assert.strictEqual(r.changes.length, 0);
r = dbm.saveRun(db, [item('a', 90), item('b', 60)], { now: d(6) });
assert.deepStrictEqual(r.changes.map((c) => c.type), ['returned']);
r = dbm.saveRun(db, [item('a', 90), item('b', 60)], { now: d(6) });  // same-day re-run
assert.strictEqual(db.prepare('SELECT COUNT(*) n FROM price_history WHERE product_id=1').get().n, 6, 'one row per day');
db.close(); fs.rmSync('data/test.db', { force: true });
console.log('all tests passed');
