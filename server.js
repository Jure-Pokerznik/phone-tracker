#!/usr/bin/env node
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const cfg = require('./config.json');
const dbm = require('./db');

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '127.0.0.1';   // set HOST=0.0.0.0 to open it to your network
const db = dbm.open(process.env.DB_PATH || cfg.dbPath);
const INDEX = path.join(__dirname, 'public', 'index.html');

const json = (res, data, code = 200) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};

function products() {
  const rows = db.prepare(`
    SELECT p.*,
      (SELECT MIN(price) FROM price_history h WHERE h.product_id = p.id) AS lowest,
      (SELECT MAX(price) FROM price_history h WHERE h.product_id = p.id) AS highest,
      (SELECT price FROM price_history h WHERE h.product_id = p.id ORDER BY day DESC LIMIT 1 OFFSET 1) AS prev_price
    FROM products p ORDER BY p.active DESC, p.price ASC`).all();
  const series = new Map();
  for (const h of db.prepare(`SELECT product_id, day, price FROM price_history
                              WHERE day >= date('now','-120 day') ORDER BY day`).all()) {
    if (!series.has(h.product_id)) series.set(h.product_id, []);
    series.get(h.product_id).push([h.day, h.price]);
  }
  return rows.map((p) => ({ ...p, series: series.get(p.id) || [] }));
}

const routes = {
  '/api/products': () => products(),
  '/api/status': () => db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 1').get() || null,
  '/api/changes': (u) => {
    const limit = Math.min(Number(u.searchParams.get('limit')) || 300, 1000);
    return db.prepare('SELECT * FROM changes ORDER BY created_at DESC, id DESC LIMIT ?').all(limit);
  },
};

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/' || u.pathname === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(INDEX));
  }
  const hist = u.pathname.match(/^\/api\/history\/(\d+)$/);
  if (hist) {
    return json(res, db.prepare('SELECT day, price, base_price FROM price_history WHERE product_id=? ORDER BY day').all(Number(hist[1])));
  }
  if (routes[u.pathname]) return json(res, routes[u.pathname](u));
  json(res, { error: 'not found' }, 404);
}).listen(PORT, HOST, () => console.log(`Dashboard: http://${HOST}:${PORT}`));
