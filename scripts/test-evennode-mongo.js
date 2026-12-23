require('dotenv').config();
const { MongoClient } = require('mongodb');

async function testHost(host, options = {}) {
  const appConfig = JSON.parse(process.env.APP_CONFIG || '{}');
  const mongo = appConfig.mongo || {};
  const dbName = process.env.MONGODB_DATABASE || mongo.db;
  const user = encodeURIComponent(mongo.user);
  const password = encodeURIComponent(process.env.MONGODB_PASSWORD || mongo.password || '');
  const uri = `mongodb://${user}:${password}@${host}/${dbName}?authSource=${encodeURIComponent(dbName)}&serverSelectionTimeoutMS=8000`;
  const client = new MongoClient(uri, { ...options, serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const ping = await client.db(dbName).admin().ping();
    console.log(`${host}: connected (${ping.ok ? 'ping ok' : 'ping failed'})`);
  } catch (err) {
    console.error(`${host}: ${err.name}: ${err.message}`);
  } finally {
    await client.close();
  }
}

(async () => {
  const appConfig = JSON.parse(process.env.APP_CONFIG || '{}');
  const hostString = appConfig.mongo?.hostString;
  if (!hostString) throw new Error('APP_CONFIG.mongo.hostString is missing');
  const hosts = hostString.includes(',')
    ? hostString.split(',').map(value => value.trim())
    : [hostString.replace(/^mongodb:\/\//, '').replace(/^mongodb\+srv:\/\//, '')];

  if (hosts.length > 1) {
    await testHost(hosts.join(','), { tls: true, tlsAllowInvalidCertificates: true });
  } else {
    for (const host of hosts) {
      await testHost(host, { directConnection: true });
    }
  }
  for (const host of hosts) {
    await testHost(host, { directConnection: true, tls: true });
  }
})();
