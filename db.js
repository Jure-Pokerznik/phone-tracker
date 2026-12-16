'use strict';
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');   // built into Node 22.13+, no native build needed

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id          INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,   -- slug from the product URL
  device_id   TEXT,
  name        TEXT NOT NULL,
  url         TEXT,
  image       TEXT,
  price       REAL,                   -- latest price
  base_price  REAL,                   -- "Cijena na <datum>" reference price
  first_seen  TEXT NOT NULL,
  last_seen   TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS price_history (
  id          INTEGER PRIMARY KEY,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  day         TEXT NOT NULL,          -- YYYY-MM-DD (Europe/Zagreb), one row per day
  price       REAL NOT NULL,
  base_price  REAL,
  scraped_at  TEXT NOT NULL,
  UNIQUE (product_id, day)
);
CREATE TABLE IF NOT EXISTS changes (
  id           INTEGER PRIMARY KEY,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  product_name TEXT NOT NULL,
  type         TEXT NOT NULL,         -- new | removed | returned | price_down | price_up
  old_price    REAL,
  new_price    REAL,
  created_at   TEXT NOT NULL,
  notified     INTEGER NOT NULL DEFAULT 0   -- for the Telegram step later
);
CREATE TABLE IF NOT EXISTS runs (
  id          INTEGER PRIMARY KEY,
  started_at  TEXT NOT NULL,
  finished_at TEXT,
  status      TEXT NOT NULL DEFAULT 'running',  -- running | ok | partial | error
  found       INTEGER,
  excluded    INTEGER,
  changes     INTEGER,
  message     TEXT
);
CREATE INDEX IF NOT EXISTS idx_hist_product ON price_history(product_id, day);
CREATE INDEX IF NOT EXISTS idx_changes_created ON changes(created_at);
`;

function open(file) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  return db;
}

const dayInZagreb = (d) => d.toLocaleDateString('sv-SE', { timeZone: 'Europe/Zagreb' });

function startRun(db, now = new Date()) {
  return Number(db.prepare('INSERT INTO runs (started_at) VALUES (?)').run(now.toISOString()).lastInsertRowid);
}

function finishRun(db, id, { status, found = null, excluded = null, changes = null, message = null }) {
  db.prepare(`UPDATE runs SET finished_at=?, status=?, found=?, excluded=?, changes=?, message=? WHERE id=?`)
    .run(new Date().toISOString(), status, found, excluded, changes, message, id);
}

// items: [{ key, deviceId, name, url, image, price, basePrice }]
// Stores today's snapshot and returns the list of detected changes.
function saveRun(db, items, { now = new Date(), allowRemovals = true } = {}) {
  const ts = now.toISOString();
  const day = dayInZagreb(now);
  const changes = [];

  const insP = db.prepare(`INSERT INTO products (key, device_id, name, url, image, price, base_price, first_seen, last_seen, active)
                           VALUES (?,?,?,?,?,?,?,?,?,1)`);
  const updP = db.prepare(`UPDATE products SET device_id=?, name=?, url=?, image=?,
                           price=COALESCE(?, price), base_price=?, last_seen=?, active=1 WHERE id=?`);
  const deactP = db.prepare('UPDATE products SET active=0 WHERE id=?');
  const histP = db.prepare(`INSERT INTO price_history (product_id, day, price, base_price, scraped_at) VALUES (?,?,?,?,?)
                            ON CONFLICT(product_id, day) DO UPDATE SET price=excluded.price,
                            base_price=excluded.base_price, scraped_at=excluded.scraped_at`);
  const chgP = db.prepare(`INSERT INTO changes (product_id, product_name, type, old_price, new_price, created_at) VALUES (?,?,?,?,?,?)`);
  const log = (id, name, type, o, n) => {
    chgP.run(id, name, type, o ?? null, n ?? null, ts);
    changes.push({ product_id: id, name, type, old_price: o, new_price: n });
  };

  db.exec('BEGIN');
  try {
    const existing = new Map(db.prepare('SELECT * FROM products').all().map((p) => [p.key, p]));
    const seen = new Set();

    for (const it of items) {
      seen.add(it.key);
      const ex = existing.get(it.key);
      let id;
      if (!ex) {
        id = Number(insP.run(it.key, it.deviceId ?? null, it.name, it.url ?? null, it.image ?? null, it.price ?? null, it.basePrice ?? null, ts, ts).lastInsertRowid);
        log(id, it.name, 'new', null, it.price);
      } else {
        id = ex.id;
        updP.run(it.deviceId ?? null, it.name, it.url ?? null, it.image ?? null, it.price ?? null, it.basePrice ?? null, ts, id);
        if (!ex.active) {
          log(id, it.name, 'returned', ex.price, it.price);
        } else if (ex.price != null && it.price != null && Math.abs(ex.price - it.price) >= 0.005) {
          log(id, it.name, it.price < ex.price ? 'price_down' : 'price_up', ex.price, it.price);
        }
      }
      if (it.price != null) histP.run(id, day, it.price, it.basePrice ?? null, ts);
    }

    if (allowRemovals) {
      for (const ex of existing.values()) {
        if (ex.active && !seen.has(ex.key)) {
          deactP.run(ex.id);
          log(ex.id, ex.name, 'removed', ex.price, null);
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  return { changes, day };
}

module.exports = { open, saveRun, startRun, finishRun, dayInZagreb };
