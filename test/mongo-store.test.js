const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function withEnv(values, action) {
  const original = {};
  for (const [key, value] of Object.entries(values)) {
    original[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { return action(); }
  finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test('production defaults to MongoDB and sheets can be selected explicitly', () => {
  withEnv({ NODE_ENV: 'production', DATA_STORE: undefined }, () => {
    delete require.cache[require.resolve('../config/environment')];
    const config = require('../config/environment');
    assert.equal(config.getDataStore(), 'mongodb');
  });

  withEnv({ NODE_ENV: 'production', DATA_STORE: 'google-sheets' }, () => {
    delete require.cache[require.resolve('../config/environment')];
    const config = require('../config/environment');
    assert.equal(config.getDataStore(), 'google-sheets');
  });

  withEnv({ NODE_ENV: 'development', DATA_STORE: undefined }, () => {
    delete require.cache[require.resolve('../config/environment')];
    const config = require('../config/environment');
    assert.equal(config.getDataStore(), 'google-sheets');
  });
});

test('production Google Sheets module proxy exports MongoDB initialization', () => {
  withEnv({ NODE_ENV: 'production', DATA_STORE: 'mongodb' }, () => {
    const envPath = require.resolve('../config/environment');
    const sheetsPath = require.resolve('../services/googleSheets');
    const mongoPath = require.resolve('../services/mongoStore');
    delete require.cache[envPath];
    delete require.cache[sheetsPath];
    const sheets = require('../services/googleSheets');
    assert.equal(typeof sheets.initializeSheets, 'function');
    assert.equal(typeof sheets.replaceAllRows, 'function');
    assert.equal(typeof sheets.getAllRows, 'function');
    delete require.cache[sheetsPath];
    delete require.cache[envPath];
    delete require.cache[mongoPath];
  });
});

test('EvenNode APP_CONFIG builds a MongoDB URI for mongo hostString', () => {
  const originalUri = process.env.MONGODB_URI;
  const originalPassword = process.env.MONGODB_PASSWORD;
  const originalConfig = process.env.APP_CONFIG;
  delete process.env.MONGODB_URI;
  process.env.MONGODB_PASSWORD = 'p@ss word';
  process.env.APP_CONFIG = JSON.stringify({ mongo: { hostString: 'mongodb:27017/biztracker', user: 'app user', db: 'biztracker' } });
  try {
    delete require.cache[require.resolve('../services/mongoStore')];
    const mongo = require('../services/mongoStore');
    const config = mongo.mongoConfig();
    assert.equal(config.dbName, 'biztracker');
    assert.equal(config.uri, 'mongodb://app%20user:p%40ss%20word@mongodb:27017/biztracker?authSource=biztracker&tls=true&tlsAllowInvalidCertificates=true');
  } finally {
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
    if (originalPassword === undefined) delete process.env.MONGODB_PASSWORD;
    else process.env.MONGODB_PASSWORD = originalPassword;
    if (originalConfig === undefined) delete process.env.APP_CONFIG;
    else process.env.APP_CONFIG = originalConfig;
  }
});

test('development MongoDB selection uses the MongoDB adapter', () => {
  withEnv({ NODE_ENV: 'development', DATA_STORE: 'mongodb' }, () => {
    delete require.cache[require.resolve('../config/environment')];
    delete require.cache[require.resolve('../services/googleSheets')];
    const config = require('../config/environment');
    assert.equal(config.getDataStore(), 'mongodb');
    const sheets = require('../services/googleSheets');
    assert.equal(typeof sheets.initializeSheets, 'function');
    assert.equal(typeof sheets.replaceAllRows, 'function');
  });
});

test('EvenNode hostString can be a complete MONGODB_URI', () => {
  const originalUri = process.env.MONGODB_URI;
  const originalPassword = process.env.MONGODB_PASSWORD;
  const originalDatabase = process.env.MONGODB_DATABASE;
  const originalConfig = process.env.APP_CONFIG;
  delete process.env.MONGODB_URI;
  delete process.env.MONGODB_PASSWORD;
  delete process.env.MONGODB_DATABASE;
  process.env.APP_CONFIG = JSON.stringify({
    mongo: {
      hostString: 'mongodb://appuser:secret@mongodb:27017/biztracker',
      user: 'appuser',
      db: 'biztracker'
    }
  });
  try {
    delete require.cache[require.resolve('../services/mongoStore')];
    const mongo = require('../services/mongoStore');
    const config = mongo.mongoConfig();
    assert.equal(config.dbName, 'biztracker');
    assert.equal(config.uri, 'mongodb://appuser:secret@mongodb:27017/biztracker?authSource=biztracker&tls=true&tlsAllowInvalidCertificates=true');
  } finally {
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
    if (originalPassword === undefined) delete process.env.MONGODB_PASSWORD;
    else process.env.MONGODB_PASSWORD = originalPassword;
    if (originalDatabase === undefined) delete process.env.MONGODB_DATABASE;
    else process.env.MONGODB_DATABASE = originalDatabase;
    if (originalConfig === undefined) delete process.env.APP_CONFIG;
    else process.env.APP_CONFIG = originalConfig;
  }
});

test('bare EvenNode host list receives the database name', () => {
  const originalUri = process.env.MONGODB_URI;
  const originalPassword = process.env.MONGODB_PASSWORD;
  const originalDatabase = process.env.MONGODB_DATABASE;
  const originalConfig = process.env.APP_CONFIG;
  delete process.env.MONGODB_URI;
  process.env.MONGODB_PASSWORD = 'secret';
  delete process.env.MONGODB_DATABASE;
  process.env.APP_CONFIG = JSON.stringify({ mongo: {
    hostString: '17a.mongo.evennode.com:27031,17b.mongo.evennode.com:27031',
    user: 'user', db: 'database'
  } });
  try {
    delete require.cache[require.resolve('../services/mongoStore')];
    const mongo = require('../services/mongoStore');
    const config = mongo.mongoConfig();
    assert.equal(config.uri, 'mongodb://user:secret@17a.mongo.evennode.com:27031,17b.mongo.evennode.com:27031/database?authSource=database&tls=true&tlsAllowInvalidCertificates=true');
  } finally {
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
    if (originalPassword === undefined) delete process.env.MONGODB_PASSWORD;
    else process.env.MONGODB_PASSWORD = originalPassword;
    if (originalDatabase === undefined) delete process.env.MONGODB_DATABASE;
    else process.env.MONGODB_DATABASE = originalDatabase;
    if (originalConfig === undefined) delete process.env.APP_CONFIG;
    else process.env.APP_CONFIG = originalConfig;
  }
});

function createMockMongoDatabase() {
  const collections = new Map();
  function collection(name) {
    if (!collections.has(name)) collections.set(name, []);
    const rows = collections.get(name);
    return {
      find() {
        return {
          sort() {
            return {
              toArray: async () => [...rows].sort((a, b) => (a._order || 0) - (b._order || 0)).map(row => ({ ...row, _values: [...row._values] }))
            };
          }
        };
      },
      async insertOne(document) {
        const inserted = { _id: String(document._id || `mock-${rows.length + 1}`), ...document };
        rows.push(inserted);
        return { insertedId: inserted._id, acknowledged: true };
      },
      async insertMany(documents) {
        documents.forEach(document => rows.push({ _id: `mock-${rows.length + 1}`, ...document }));
        return { acknowledged: true };
      },
      async updateOne(filter, update) {
        const row = rows.find(item => String(item._id) === String(filter._id));
        if (!row) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(row, update.$set || {});
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async deleteOne(filter) {
        const index = rows.findIndex(item => String(item._id) === String(filter._id));
        if (index >= 0) rows.splice(index, 1);
        return { deletedCount: index >= 0 ? 1 : 0 };
      },
      async deleteMany() {
        const deletedCount = rows.length;
        rows.splice(0, rows.length);
        return { deletedCount };
      },
      async countDocuments() { return rows.length; },
      async createIndex() { return 'mock_index'; }
    };
  }
  return {
    collection,
    async command() { return { ok: 1 }; }
  };
}

test('MongoDB store appends, reads, updates and deletes rows', async () => {
  const mongo = require('../services/mongoStore');
  const database = createMockMongoDatabase();
  mongo.setDatabaseForTests(database);
  try {
    await mongo.appendRow(mongo.SHEETS.SETTINGS, ['TEST_SETTING', 'initial']);
    assert.deepEqual(await mongo.getAllRows(mongo.SHEETS.SETTINGS), [['TEST_SETTING', 'initial']]);

    const found = await mongo.findRowById(mongo.SHEETS.SETTINGS, 'TEST_SETTING');
    assert.equal(found.index, 2);
    await mongo.updateRow(mongo.SHEETS.SETTINGS, found.index, ['TEST_SETTING', 'updated']);
    assert.deepEqual(await mongo.getAllRows(mongo.SHEETS.SETTINGS), [['TEST_SETTING', 'updated']]);

    await mongo.deleteRow(mongo.SHEETS.SETTINGS, 2);
    assert.deepEqual(await mongo.getAllRows(mongo.SHEETS.SETTINGS), []);
  } finally {
    mongo.resetDatabaseForTests();
  }
});

test('MongoDB replacement preserves row order and replaces rather than merges collections', async () => {
  const mongo = require('../services/mongoStore');
  const database = createMockMongoDatabase();
  mongo.setDatabaseForTests(database);
  try {
    await mongo.replaceAllRows(mongo.SHEETS.USERS, [['old-user'], ['other-old-user']]);
    await mongo.replaceAllRows(mongo.SHEETS.USERS, [['new-user'], ['another-user']]);
    assert.deepEqual(await mongo.getAllRows(mongo.SHEETS.USERS), [['new-user'], ['another-user']]);
  } finally {
    mongo.resetDatabaseForTests();
  }
});

test('MongoDB store keeps the latest duplicate record by audit timestamp', async () => {
  const mongo = require('../services/mongoStore');
  const database = createMockMongoDatabase();
  mongo.setDatabaseForTests(database);
  try {
    await mongo.replaceAllRows(mongo.SHEETS.EXPENSES, [
      ['expense-1', '2026-12-20', 'Old', 'old', '10', '', '', '', 'Pending', '', '', '', '2026-12-20T10:00:00.000Z'],
      ['expense-1', '2026-12-21', 'New', 'new', '20', '', '', '', 'Approved', '', '', '', '2026-12-21T10:00:00.000Z']
    ]);
    const rows = await mongo.getAllRows(mongo.SHEETS.EXPENSES);
    assert.equal(rows.length, 1);
    assert.equal(rows[0][2], 'New');
  } finally {
    mongo.resetDatabaseForTests();
  }
});

test('development and production use isolated collection prefixes in one database', () => {
  withEnv({ NODE_ENV: 'development' }, () => {
    delete require.cache[require.resolve('../config/environment')];
    delete require.cache[require.resolve('../services/mongoStore')];
    const mongo = require('../services/mongoStore');
    assert.equal(mongo.mongoCollectionName(mongo.SHEETS.EXPENSES), 'dev_Expenses');
  });

  withEnv({ NODE_ENV: 'production' }, () => {
    delete require.cache[require.resolve('../config/environment')];
    delete require.cache[require.resolve('../services/mongoStore')];
    const mongo = require('../services/mongoStore');
    assert.equal(mongo.mongoCollectionName(mongo.SHEETS.EXPENSES), 'Expenses');
  });
});

test('production MongoDB migration registry has unique ordered migration IDs', () => {
  const { MONGO_SCHEMA_MIGRATIONS } = require('../scripts/mongo-schema-migrations');
  assert.equal(MONGO_SCHEMA_MIGRATIONS.length, 2);
  assert.equal(new Set(MONGO_SCHEMA_MIGRATIONS.map(migration => migration.id)).size, MONGO_SCHEMA_MIGRATIONS.length);
  assert.ok(MONGO_SCHEMA_MIGRATIONS.every(migration => typeof migration.apply === 'function'));
});
