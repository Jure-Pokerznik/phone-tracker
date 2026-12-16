// Fills a SEPARATE demo database with fake data so you can preview the dashboard:
//   node scripts/seed-demo.js && DB_PATH=data/demo.db node server.js
const fs = require('fs');
const dbm = require('../db');
const file = 'data/demo.db';
for (const f of [file, file + '-wal', file + '-shm']) fs.rmSync(f, { force: true });
const db = dbm.open(file);
const phones = [
  ['Demo Phone A', [89, 89, 79, 79, 79, 69]],
  ['Demo Phone B', [149, 149, 149, 149, 159, 159]],
  ['Demo Phone C', [59, 59, 59, 59, 59, 59]],
  ['Demo Phone D (gone later)', [199, 189, 189, null, null, null]],
];
for (let i = 0; i < 6; i++) {
  const now = new Date(Date.now() - (5 - i) * 86400000);
  const items = phones.filter(([, s]) => s[i] != null).map(([name, s]) => ({
    key: name.toLowerCase().replace(/\W+/g, '-'), deviceId: 'demo', name, url: null, image: null, price: s[i], basePrice: s[0] + 20 }));
  dbm.saveRun(db, items, { now });
}
const id = dbm.startRun(db); dbm.finishRun(db, id, { status: 'ok', found: 3, excluded: 0, changes: 2 });
console.log('Demo DB ready:', file);
