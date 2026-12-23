require('dotenv').config();
require('dotenv').config({ path: '.env.production', override: true });

const fs = require('node:fs');
const path = require('node:path');

async function main() {
  const yes = process.argv.includes('--yes');
  if (!yes) throw new Error('Refusing migration without --yes. This is a destructive MongoDB replacement operation.');

  process.env.NODE_ENV = 'production';
  process.env.DATA_STORE = 'google-sheets';
  const sheets = require('../services/googleSheets');
  const mongo = require('../services/mongoStore');

  if (!process.env.SPREADSHEET_ID_PRODUCTION) throw new Error('SPREADSHEET_ID_PRODUCTION is required for source migration.');
  await sheets.initializeSheets();
  await mongo.initializeSheets();

  const snapshot = {};
  for (const [key, name] of Object.entries(sheets.SHEETS)) {
    const rows = await sheets.getAllRows(name);
    snapshot[key] = rows;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(__dirname, '..', 'backups', `mongodb-migration-${timestamp}.json`);
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });
  fs.writeFileSync(backupPath, JSON.stringify({ exportedAt: new Date().toISOString(), source: 'Google Sheets', collections: snapshot }, null, 2));

  for (const [key, name] of Object.entries(sheets.SHEETS)) {
    await mongo.replaceAllRows(name, snapshot[key]);
  }

  console.log(`Migration complete. Snapshot: ${backupPath}`);
  await mongo.closeMongoStore();
}

main().catch(async err => {
  console.error('MongoDB migration failed:', err.message);
  try { const mongo = require('./../services/mongoStore'); await mongo.closeMongoStore(); } catch (_) {}
  process.exit(1);
});
