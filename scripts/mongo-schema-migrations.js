const MONGO_SCHEMA_MIGRATIONS = [
  {
    id: '20261223-001-core-indexes',
    description: 'Ensure production collections have _recordId and _order indexes.',
    apply: async ({ mongo, database }) => {
      let ensured = 0;
      for (const name of Object.values(mongo.SHEETS)) {
        const collection = database.collection(name);
        const indexes = await collection.indexes();
        const keyNames = new Set(indexes.map(index => JSON.stringify(index.key)));

        if (!keyNames.has(JSON.stringify({ _recordId: 1 }))) {
          await collection.createIndex({ _recordId: 1 });
          ensured++;
        }
        if (!keyNames.has(JSON.stringify({ _order: 1 }))) {
          await collection.createIndex({ _order: 1 });
          ensured++;
        }
      }
      return { ensured };
    }
  },
  {
    id: '20261223-002-missing-settings',
    description: 'Append missing default Settings keys without changing configured values.',
    apply: async ({ mongo }) => {
      const existing = await mongo.getAllRows(mongo.SHEETS.SETTINGS);
      const existingKeys = new Set(existing.map(row => String(row[0] || '').trim()).filter(Boolean));
      let added = 0;
      for (const setting of mongo.DEFAULT_SETTINGS) {
        if (existingKeys.has(setting[0])) continue;
        await mongo.appendRow(mongo.SHEETS.SETTINGS, [...setting]);
        existingKeys.add(setting[0]);
        added++;
      }
      return { added };
    }
  }
];

module.exports = { MONGO_SCHEMA_MIGRATIONS };
