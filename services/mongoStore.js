const { MongoClient } = require('mongodb');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const { environment } = require('../config/environment');

const SHEETS = {
  EXPENSES: 'Expenses', SALES: 'Sales', SALES_ENTRIES: 'SalesEntries', EMPLOYEES: 'Employees',
  SALARIES: 'Salaries', EXPENSE_CATEGORIES: 'ExpenseCategories', EXPENSE_CATEGORY_TYPES: 'ExpenseCategoryTypes',
  EXPENSE_QUANTITY_CATEGORIES: 'ExpenseQuantityCategories', EXPENSE_QUANTITIES: 'ExpenseQuantities',
  QUANTITY_CONSUMPTIONS: 'QuantityConsumptions', UNPAID_RECEIPTS: 'UnpaidReceipts',
  UNPAID_RECEIPT_ITEMS: 'UnpaidReceiptItems', RECEIPT_PAYMENTS: 'ReceiptPayments', SETTINGS: 'Settings',
  USERS: 'Users', LEAVES: 'Leaves', RESTAURANT_HOLIDAYS: 'RestaurantHolidays',
  SALARY_PAYMENTS: 'SalaryPayments', PETTA_HISTORY: 'PettaHistory', SALARY_HISTORY: 'SalaryHistory',
  EVENT_ORDERS: 'EventOrders', EVENT_PAYMENTS: 'EventPayments'
};

const HEADERS = {
  EXPENSES: ['ID','Date','Category','Description','Amount','EmployeeID','EmployeeName','SubmittedBy','ApprovalStatus','ApprovedBy','ApprovedAt','RejectionReason','CreatedAt','CategoryTypeID','IsOnSpot','PaymentID','Shift','ExpenseMode','UpdatedBy','UpdatedAt'],
  USERS: ['ID','Username','DisplayName','Role','PasswordHash','Status','CreatedAt','Permissions'],
  SETTINGS: ['Key','Value']
};

const DEFAULT_SETTINGS = [
  ['FY_START_MONTH','4'], ['FY_START_DAY','1'], ['FY_START_DATE',''], ['FY_END_DATE',''],
  ['IDLE_TIMEOUT_MINUTES','15'], ['AUTO_SAVE_ENABLED','true'], ['AUTO_APPROVAL_ENABLED','true'],
  ['AUTO_APPROVAL_DAYS','2'], ['PAYMENT_TYPES','Cash'], ['ONLINE_VENDORS','']
];

let client = null;
let db = null;

function databaseNameFromUri(uri) {
  try {
    const parsed = new URL(uri);
    const name = decodeURIComponent(parsed.pathname.replace(/^\//, '').split('/')[0] || '');
    return name || '';
  } catch (_) {
    return (String(uri).split('/').pop() || '').split('?')[0];
  }
}

function mongoConfig() {
  if (process.env.MONGODB_URI) {
    const dbName = process.env.MONGODB_DATABASE || databaseNameFromUri(process.env.MONGODB_URI);
    if (!dbName) throw new Error('MongoDB database name is missing. Set MONGODB_DATABASE_DEVELOPMENT or MONGODB_DATABASE_PRODUCTION.');
    const uri = replaceDatabaseNameInUri(process.env.MONGODB_URI, dbName);
    return { uri: appendEvenNodeMongoOptions(uri, dbName), dbName };
  }

  let appConfig;
  try { appConfig = process.env.APP_CONFIG ? JSON.parse(process.env.APP_CONFIG) : null; }
  catch (err) { throw new Error('APP_CONFIG is not valid JSON: ' + err.message); }

  const mongo = appConfig?.mongo;
  if (!mongo) throw new Error('MongoDB configuration is missing. Set MONGODB_URI or EvenNode APP_CONFIG.');
  if (!mongo.hostString) throw new Error('EvenNode MongoDB APP_CONFIG must contain mongo.hostString.');

  const hostString = String(mongo.hostString).trim();
  const dbName = process.env.MONGODB_DATABASE || mongo.db || mongo.database || databaseNameFromUri(hostString);
  if (!dbName) throw new Error('MongoDB database name is missing. Set MONGODB_DATABASE_DEVELOPMENT or MONGODB_DATABASE_PRODUCTION.');

  const isMongoUri = /^mongodb(?:\+srv)?:\/\//i.test(hostString);
  if (isMongoUri) {
    const authority = hostString.match(/^mongodb(?:\+srv)?:\/\/([^/?]+)/i)?.[1] || '';
    if (authority.includes('@')) return { uri: appendEvenNodeMongoOptions(hostString, dbName), dbName };

    const password = process.env.MONGODB_PASSWORD || process.env.MONGO_PASSWORD || mongo.password;
    if (!password) throw new Error('MongoDB password is missing. Set MONGODB_PASSWORD, MONGO_PASSWORD, or APP_CONFIG.mongo.password.');
    if (!mongo.user) throw new Error('EvenNode MongoDB APP_CONFIG must contain mongo.user.');
    const scheme = /^mongodb\+srv:/i.test(hostString) ? 'mongodb+srv://' : 'mongodb://';
    const uri = hostString.replace(/^mongodb(?:\+srv)?:\/\//i, `${scheme}${encodeURIComponent(mongo.user)}:${encodeURIComponent(password)}@`);
    return { uri: appendEvenNodeMongoOptions(uri, dbName), dbName };
  }

  if (!mongo.user) throw new Error('EvenNode MongoDB APP_CONFIG must contain mongo.user.');
  const password = process.env.MONGODB_PASSWORD || process.env.MONGO_PASSWORD || mongo.password;
  if (!password) throw new Error('MongoDB password is missing. Set MONGODB_PASSWORD, MONGO_PASSWORD, or APP_CONFIG.mongo.password.');
  const hostWithDatabase = hostString.includes('/') ? hostString : `${hostString}/${dbName}`;
  return {
    uri: appendEvenNodeMongoOptions(`mongodb://${encodeURIComponent(mongo.user)}:${encodeURIComponent(password)}@${hostWithDatabase}`, dbName),
    dbName
  };
}

function appendEvenNodeMongoOptions(uri, dbName) {
  const separator = uri.includes('?') ? '&' : '?';
  const params = [];
  if (!/(?:[?&])authSource=/i.test(uri)) params.push(`authSource=${encodeURIComponent(dbName)}`);
  if (!/(?:[?&])tls=/i.test(uri) && !/(?:[?&])ssl=/i.test(uri)) params.push('tls=true');
  if (!/(?:[?&])tlsAllowInvalidCertificates=/i.test(uri)) params.push('tlsAllowInvalidCertificates=true');
  return params.length ? `${uri}${separator}${params.join('&')}` : uri;
}

function replaceDatabaseNameInUri(uri, dbName) {
  const schemeMatch = uri.match(/^mongodb(?:\+srv)?:\/\//i);
  if (!schemeMatch) return uri;
  const scheme = schemeMatch[0];
  const rest = uri.slice(scheme.length);
  const [authorityAndPath, ...queryParts] = rest.split('?');
  const slashIndex = authorityAndPath.indexOf('/');
  const authority = slashIndex >= 0 ? authorityAndPath.slice(0, slashIndex) : authorityAndPath;
  const query = queryParts.length ? `?${queryParts.join('?')}` : '';
  return `${scheme}${authority}/${encodeURIComponent(dbName)}${query}`;
}

async function getDb() {
  if (db) return db;
  const config = mongoConfig();
  client = new MongoClient(config.uri, { serverSelectionTimeoutMS: 10000 });
  await client.connect();
  db = client.db(config.dbName);
  if (!db.databaseName) throw new Error('MongoDB database name is missing. Set MONGODB_DATABASE.');
  return db;
}

async function initializeMongoStore() {
  const database = await getDb();
  await database.command({ ping: 1 });
  for (const name of Object.values(SHEETS)) {
    const collectionName = mongoCollectionName(name);
    await database.collection(collectionName).createIndex({ _recordId: 1 });
    await database.collection(collectionName).createIndex({ _order: 1 });
  }

  const users = database.collection(mongoCollectionName(SHEETS.USERS));
  if (await users.countDocuments() === 0) {
    const now = new Date().toISOString();
    const defaults = [
      ['admin','Admin','superuser','Admin@123'], ['karthi','Karthi','superuser','Karthi@123'],
      ['chemban','Chemban','superuser','Chemban@123'], ['cashier','Cashier','cashier','Cashier@123']
    ];
    await users.insertMany(await Promise.all(defaults.map(async ([username, displayName, role, password]) => ({
      _recordId: uuidv4(), _order: username === 'admin' ? 1 : username === 'karthi' ? 2 : username === 'chemban' ? 3 : 4,
      _values: [uuidv4(), username, displayName, role, await bcrypt.hash(password, 10), 'Active', now, '']
    }))));
  }

  const settings = database.collection(mongoCollectionName(SHEETS.SETTINGS));
  if (await settings.countDocuments() === 0) {
    await settings.insertMany(DEFAULT_SETTINGS.map((values, index) => ({ _recordId: values[0], _order: index + 1, _values: values })));
  }

  const types = database.collection(mongoCollectionName(SHEETS.EXPENSE_CATEGORY_TYPES));
  if (await types.countDocuments() === 0) {
    await types.insertOne({ _recordId: uuidv4(), _order: 1, _values: [uuidv4(), 'General', 1, 'Active', 'All', '', 'General', 'Daily Cash'] });
  }

  const categories = database.collection(mongoCollectionName(SHEETS.EXPENSE_CATEGORIES));
  if (await categories.countDocuments() === 0) {
    const names = ['Milk','Kadeswara','Jeyadevi','Illai','Oil','Egg','Water','Vegetables','Medicine','Electricity','Other'];
    await categories.insertMany(names.map((name, index) => ({ _recordId: uuidv4(), _order: index + 1, _values: [uuidv4(), name, index + 1, 'Active'] })));
  }
}

async function orderedDocuments(sheetName) {
  const database = await getDb();
  return database.collection(mongoCollectionName(sheetName)).find({}).sort({ _order: 1, _id: 1 }).toArray();
}

function timestampOf(values) {
  return values.map(value => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(String(value)) ? new Date(String(value)).getTime() : 0)
    .reduce((latest, value) => Math.max(latest, value), 0);
}

async function getAllRows(sheetName) {
  const documents = await orderedDocuments(sheetName);
  const latestById = new Map();
  for (const document of documents) {
    const values = Array.isArray(document._values) ? document._values : [];
    const id = String(values[0] || document._recordId || '');
    if (!id) continue;
    const existing = latestById.get(id);
    if (!existing || timestampOf(values) >= timestampOf(existing._values)) latestById.set(id, document);
  }
  return [...latestById.values()].sort((a, b) => (a._order || 0) - (b._order || 0)).map(document => [...document._values]);
}

async function appendRow(sheetName, values) {
  const database = await getDb();
  const documents = await orderedDocuments(sheetName);
  const nextOrder = documents.reduce((max, document) => Math.max(max, Number(document._order) || 0), 0) + 1;
  await database.collection(mongoCollectionName(sheetName)).insertOne({ _recordId: String(values[0] || ''), _order: nextOrder, _values: [...values] });
}

async function updateRow(sheetName, rowIndex, values) {
  const database = await getDb();
  const documents = await orderedDocuments(sheetName);
  const position = Math.max(0, Number(rowIndex) - 2);
  let target = documents[position];
  const id = String(values[0] || '');
  if (id && (!target || String(target._recordId || target._values?.[0] || '') !== id)) {
    target = documents.find(document => String(document._recordId || document._values?.[0] || '') === id);
  }
  if (!target) throw new Error(`Row ${rowIndex} not found in MongoDB collection "${sheetName}".`);
  await database.collection(mongoCollectionName(sheetName)).updateOne({ _id: target._id }, { $set: { _recordId: id, _values: [...values], _updatedAt: new Date() } });
}

async function deleteRow(sheetName, rowIndex) {
  const database = await getDb();
  const documents = await orderedDocuments(sheetName);
  const position = Math.max(0, Number(rowIndex) - 2);
  const target = documents[position];
  if (!target) throw new Error(`Row ${rowIndex} not found in MongoDB collection "${sheetName}".`);
  await database.collection(mongoCollectionName(sheetName)).deleteOne({ _id: target._id });
}

async function findRowById(sheetName, id) {
  const rows = await getAllRows(sheetName);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0]) === String(id)) return { row: rows[i], index: i + 2 };
  }
  return null;
}

async function replaceAllRows(sheetName, rows) {
  const database = await getDb();
  const collection = database.collection(mongoCollectionName(sheetName));
  await collection.deleteMany({});
  if (!rows.length) return;
  await collection.insertMany(rows.map((values, index) => ({
    _recordId: String(values[0] || ''), _order: index + 1, _values: [...values]
  })));
}

async function closeMongoStore() {
  if (client) await client.close();
  client = null;
  db = null;
}

function trackSheetUsage(handler) { return handler(); }
function getSheetUsage() { return { reads: 0, writes: 0, cacheHits: 0, coalesced: 0, sheets: {} }; }

function setDatabaseForTests(database) {
  db = database;
  client = null;
}

function resetDatabaseForTests() {
  db = null;
  client = null;
}

function mongoCollectionName(sheetName) {
  return environment === 'development' ? `dev_${sheetName}` : sheetName;
}

async function getDatabase() {
  return getDb();
}

module.exports = {
  SHEETS, HEADERS, initializeSheets: initializeMongoStore, getAllRows, appendRow, updateRow, deleteRow,
  findRowById, replaceAllRows, closeMongoStore, trackSheetUsage, getSheetUsage, mongoConfig,
  setDatabaseForTests, resetDatabaseForTests, mongoCollectionName, getDatabase,
  DEFAULT_SETTINGS
};
