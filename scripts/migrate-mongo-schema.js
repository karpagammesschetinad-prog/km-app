require('dotenv').config();
require('dotenv').config({ path: '.env.production', override: true });

const fs = require('node:fs');
const path = require('node:path');

async function main() {
  process.env.NODE_ENV = 'production';
  process.env.DATA_STORE = 'mongodb';

  const apply = process.argv.includes('--yes');
  const mongo = require('../services/mongoStore');
  const { MONGO_SCHEMA_MIGRATIONS } = require('./mongo-schema-migrations');

  await mongo.initializeSheets();
  const database = await mongo.getDatabase();
  const migrationCollection = database.collection('_MongoSchemaMigrations');

  const appliedDocuments = await migrationCollection.find({}).sort({ appliedAt: 1 }).toArray();
  const appliedIds = new Set(appliedDocuments.map(document => document.id));
  const pending = MONGO_SCHEMA_MIGRATIONS.filter(migration => !appliedIds.has(migration.id));

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = path.join(__dirname, '..', 'backups', `mongodb-schema-${timestamp}.json`);
  fs.mkdirSync(path.dirname(backupPath), { recursive: true });

  const schemaBefore = { collections: [], migrations: [...appliedIds] };
  const collections = await database.listCollections({}, { nameOnly: true }).toArray();
  for (const collectionInfo of collections) {
    if (String(collectionInfo.name).startsWith('dev_') || collectionInfo.name === '_MongoSchemaMigrations') continue;
    const collection = database.collection(collectionInfo.name);
    schemaBefore.collections.push({
      name: collectionInfo.name,
      count: await collection.estimatedDocumentCount(),
      indexes: await collection.indexes()
    });
  }
  fs.writeFileSync(backupPath, JSON.stringify({ exportedAt: new Date().toISOString(), environment: 'production', schemaBefore, pending: pending.map(item => ({ id: item.id, description: item.description })) }, null, 2));

  if (!pending.length) {
    console.log('Production MongoDB schema is up to date.');
    console.log(`Schema snapshot: ${backupPath}`);
    await mongo.closeMongoStore();
    return;
  }

  console.log(apply ? 'Applying pending production MongoDB migrations:' : 'Pending production MongoDB migrations (dry run):');
  pending.forEach(migration => console.log(`- ${migration.id}: ${migration.description}`));

  if (!apply) {
    console.log('\nNo changes applied. Re-run with --yes to apply them.');
    console.log(`Schema snapshot: ${backupPath}`);
    await mongo.closeMongoStore();
    return;
  }

  for (const migration of pending) {
    const result = await migration.apply({ mongo, database });
    await migrationCollection.insertOne({ id: migration.id, description: migration.description, appliedAt: new Date(), result: result || {} });
    console.log(`Applied ${migration.id}`);
  }

  console.log(`Production MongoDB schema updated. Snapshot: ${backupPath}`);
  await mongo.closeMongoStore();
}

main().catch(async err => {
  console.error('MongoDB schema migration failed:', err.message);
  try { const mongo = require('../services/mongoStore'); await mongo.closeMongoStore(); } catch (_) {}
  process.exit(1);
});
