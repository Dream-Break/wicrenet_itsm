const fs = require('node:fs');
const { DB_PATH, closeDb } = (() => {
  const cfg = require('../config');
  const db = require('./index');
  return { DB_PATH: cfg.DB_PATH, closeDb: db.closeDb };
})();
const { seedIfEmpty } = require('./seed');

closeDb();
for (const suffix of ['', '-wal', '-shm']) {
  const p = `${DB_PATH}${suffix}`;
  if (fs.existsSync(p)) fs.rmSync(p, { force: true });
}
seedIfEmpty();
console.log('ITSM database reset & re-seeded at:', DB_PATH);
