const test = require('node:test');
const assert = require('node:assert/strict');
const { installSheetsStub, SHEETS } = require('./helpers/sheets-stub');
const sheets = installSheetsStub();
const { startTestServer } = require('./helpers/test-server');
const entriesServer = startTestServer('/api/sales-entries', require('../routes/salesEntries'));
const salesServer = startTestServer('/api/sales', require('../routes/sales'));

const CASHIER = { id: 'cashier', username: 'cashier', role: 'cashier', permissions: { sales: { enabled: true } } };
const SUPERUSER = { id: 'super', username: 'admin', role: 'superuser' };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' }).format(new Date());
const entry = (id, shift, paymentType, amount) => [id, '2026-02-02', shift, paymentType, '', amount, 'cashier', '', ''];

test.beforeEach(() => {
  sheets.reset();
  sheets.setRows(SHEETS.SETTINGS, [['PAYMENT_TYPES', 'Cash,Card'], ['ONLINE_VENDORS', '']]);
  sheets.setRows(SHEETS.SALES_ENTRIES, []);
  sheets.setRows(SHEETS.SALES, []);
  sheets.setRows(SHEETS.EXPENSES, []);
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, []);
  entriesServer.loginAs(CASHIER);
  salesServer.loginAs(SUPERUSER);
});
test.after(() => Promise.all([entriesServer.close(), salesServer.close()]));

test('every shift accepts direct transfer and pay later without configuring them in Settings', async () => {
  const res = await entriesServer.request('POST', '/api/sales-entries', { date: today, entries: [
    { shift: 'Morning', paymentType: 'Direct Transfer', amount: 300 },
    { shift: 'Night', paymentType: 'pay later', amount: 150 }
  ] });
  assert.equal(res.status, 200);
  const rows = sheets.getRows(SHEETS.SALES_ENTRIES);
  assert.deepEqual(rows.map(row => [row[2], row[3], row[5]]), [['Morning', 'Direct Transfer', 300], ['Night', 'Pay Later', 150]]);
});

test('account payment types are rejected for the whole-day online vendor shift', async () => {
  const res = await entriesServer.request('POST', '/api/sales-entries', { date: today, entries: [
    { shift: 'Day', paymentType: 'Pay Later', amount: 100 }
  ] });
  assert.equal(res.status, 400);
  assert.equal(sheets.getRows(SHEETS.SALES_ENTRIES).length, 0);
});

test('pay later counts in total sales but not in remaining sales', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entry('e1', 'Morning', 'Cash', 1000),
    entry('e2', 'Morning', 'Direct Transfer', 200),
    entry('e3', 'Morning', 'Pay Later', 300)
  ]);
  const res = await salesServer.request('GET', '/api/sales?date=2026-02-02');
  assert.equal(res.status, 200);
  const { summary } = res.body.data;
  assert.equal(summary.remaining, 1200);
  assert.equal(summary.payLater, 300);
  assert.equal(summary.totalSales, 1500);
  assert.equal(summary.shiftSales.Morning, 1500);
});
