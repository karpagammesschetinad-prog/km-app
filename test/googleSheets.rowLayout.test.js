const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SPREADSHEET_ID_DEVELOPMENT = 'test-spreadsheet';
process.env.GOOGLE_SERVICE_ACCOUNT_KEY = JSON.stringify({ client_email: 'test@example.com', private_key: 'key' });

// Sheet rows 2.. ; rows 3 and 4 were cleared by hand, leaving blanks.
let sheetValues = [];
const updates = [];
const deletes = [];

const sheetsApi = {
  spreadsheets: {
    get: async () => ({ data: { sheets: [{ properties: { title: 'Expenses', sheetId: 7 } }] } }),
    batchUpdate: async ({ resource }) => { deletes.push(resource.requests[0].deleteDimension.range.startIndex + 1); },
    values: {
      get: async () => ({ data: { values: sheetValues.map(row => [...row]) } }),
      update: async ({ range, resource }) => { updates.push({ range, values: resource.values[0] }); },
      append: async () => {}
    }
  }
};

require.cache[require.resolve('googleapis')] = {
  id: 'googleapis',
  filename: 'googleapis',
  loaded: true,
  exports: { google: { auth: { JWT: function () {} }, sheets: () => sheetsApi } },
  children: [],
  paths: []
};

const { getAllRows, updateRow, deleteRow, findRowById, appendRow } = require('../services/googleSheets');

test.beforeEach(async () => {
  sheetValues = [['a', '1'], [], [''], ['b', '2'], ['c', '3']];
  updates.length = 0;
  deletes.length = 0;
  await appendRow('Expenses', ['reset']);
});

test('updates after blank rows write to the real sheet row', async () => {
  const rows = await getAllRows('Expenses');
  const index = rows.findIndex(row => row[0] === 'c');
  await updateRow('Expenses', index + 2, ['c', '30']);
  assert.equal(updates[0].range, 'Expenses!A6:Z6');
});

test('findRowById indexes still resolve to the matching row', async () => {
  const found = await findRowById('Expenses', 'b');
  await updateRow('Expenses', found.index, ['b', '20']);
  assert.equal(updates[0].range, 'Expenses!A5:Z5');
});

test('a stale index is redirected by row ID instead of overwriting another record', async () => {
  await getAllRows('Expenses');
  await updateRow('Expenses', 3, ['c', '30']);
  assert.equal(updates[0].range, 'Expenses!A6:Z6');
});

test('deletes after blank rows remove the real sheet row', async () => {
  const rows = await getAllRows('Expenses');
  await deleteRow('Expenses', rows.findIndex(row => row[0] === 'b') + 2);
  assert.deepEqual(deletes, [5]);
});

test('duplicate IDs return only their newest timestamped copy', async () => {
  sheetValues = [
    ['dup-id', '2026-12-18', 'Old', '', '100', '', '', '', 'Pending', '', '', '', '2026-12-21T13:11:12.223Z', '', '', '', '', 'Occasional', '', '2026-12-21T13:11:12.223Z'],
    ['unique-id', '2026-12-18', 'Unique', '', '200', '', '', '', 'Pending'],
    ['dup-id', '2026-12-18', 'Paid on 21/12', '', '100', '', '', '', 'Pending', '', '', '', '2026-12-21T13:11:12.223Z', '', '', '', '', 'Occasional', '', '2026-12-21T13:11:58.806Z']
  ];
  const rows = await getAllRows('Expenses');
  const dupes = rows.filter(row => row[0] === 'dup-id');
  assert.equal(dupes.length, 1);
  assert.equal(dupes[0][2], 'Paid on 21/12');
});
