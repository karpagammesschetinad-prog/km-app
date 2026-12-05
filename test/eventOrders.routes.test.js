const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const billDir = fs.mkdtempSync(path.join(os.tmpdir(), 'event-bills-'));
process.env.EVENT_BILLS_DIR = billDir;

const { installSheetsStub, SHEETS } = require('./helpers/sheets-stub');
const sheets = installSheetsStub();
const { startTestServer } = require('./helpers/test-server');
const server = startTestServer('/api/event-orders', require('../routes/eventOrders'));

const CASHIER = { id: 'cashier', username: 'cashier', role: 'cashier', permissions: { sales: { enabled: true, view: true, add: true } } };
const SUPERUSER = { id: 'super', username: 'admin', role: 'superuser' };
const today = new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' }).format(new Date());
const jpeg = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]).toString('base64')}`;
const order = (overrides = {}) => ({
  customerName: 'Priya', phone: '98765 43210', eventDate: '2030-01-15', deliveryTime: '18:30',
  orderAmount: 5000, description: '50 biryani', ...overrides
});

test.beforeEach(() => {
  sheets.reset();
  sheets.setRows(SHEETS.EVENT_ORDERS, []);
  sheets.setRows(SHEETS.EVENT_PAYMENTS, []);
  server.loginAs(CASHIER);
});
test.after(async () => {
  await server.close();
  fs.rmSync(billDir, { recursive: true, force: true });
});

test('creates an event order with advance, bill image and computed balance', async () => {
  const res = await server.request('POST', '/api/event-orders', order({ billImage: jpeg, advance: { amount: 2000, mode: 'Online', date: today } }));
  assert.equal(res.status, 201);
  const data = res.body.data;
  assert.equal(data.paid, 2000);
  assert.equal(data.balance, 3000);
  assert.equal(data.paymentStatus, 'Partially paid');
  assert.equal(data.hasBill, true);
  assert.equal(data.billImage, undefined, 'stored file name is not exposed');
  const [row] = sheets.getRows(SHEETS.EVENT_ORDERS);
  assert.match(row[8], /^[0-9a-f-]{36}\.jpg$/);
  assert.ok(fs.existsSync(path.join(billDir, row[8])));
  assert.deepEqual(sheets.getRows(SHEETS.EVENT_PAYMENTS).map(p => [p[2], p[3], p[4], p[5]]), [[today, 2000, 'Online', 'Advance']]);

  const bill = await server.request('GET', `/api/event-orders/${data.id}/bill`);
  assert.equal(bill.status, 200);
});

test('rejects invalid orders, oversized advances and non-image bills', async () => {
  const filesBefore = fs.readdirSync(billDir).length;
  assert.equal((await server.request('POST', '/api/event-orders', order({ customerName: ' ' }))).status, 400);
  assert.equal((await server.request('POST', '/api/event-orders', order({ eventDate: '2030-02-30' }))).status, 400);
  assert.equal((await server.request('POST', '/api/event-orders', order({ deliveryTime: '25:00' }))).status, 400);
  assert.equal((await server.request('POST', '/api/event-orders', order({ advance: { amount: 6000, mode: 'Cash', date: today } }))).status, 400);
  assert.equal((await server.request('POST', '/api/event-orders', order({ advance: { amount: 100, mode: 'Cash', date: '2020-01-01' } }))).status, 400, 'cashier advance must be today');
  const fake = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;
  assert.equal((await server.request('POST', '/api/event-orders', order({ billImage: fake }))).status, 400);
  assert.equal(sheets.getRows(SHEETS.EVENT_ORDERS).length, 0);
  assert.equal(fs.readdirSync(billDir).length, filesBefore, 'rejected bills are not stored');
});

test('delivered orders with balance stay open until fully paid, later payments are balance', async () => {
  const created = (await server.request('POST', '/api/event-orders', order({ advance: { amount: 1000, mode: 'Cash', date: today } }))).body.data;
  await server.request('PATCH', `/api/event-orders/${created.id}/status`, { status: 'Delivered' });
  let open = (await server.request('GET', '/api/event-orders')).body.data;
  assert.equal(open.length, 1);
  assert.equal(open[0].status, 'Delivered');
  assert.equal(open[0].balance, 4000);

  assert.equal((await server.request('POST', `/api/event-orders/${created.id}/payments`, { amount: 4500, mode: 'Cash', date: today })).status, 400);
  const paid = await server.request('POST', `/api/event-orders/${created.id}/payments`, { amount: 4000, mode: 'Online', date: today });
  assert.equal(paid.status, 201);
  assert.equal(paid.body.data.paymentStatus, 'Paid');
  assert.equal(sheets.getRows(SHEETS.EVENT_PAYMENTS)[1][5], 'Balance');

  open = (await server.request('GET', '/api/event-orders')).body.data;
  assert.equal(open.length, 0);
  assert.equal((await server.request('GET', '/api/event-orders?view=all')).body.data.length, 1);

  server.loginAs(SUPERUSER);
  const paymentId = sheets.getRows(SHEETS.EVENT_PAYMENTS)[0][0];
  assert.equal((await server.request('DELETE', `/api/event-orders/${created.id}`)).status, 409);
  assert.equal((await server.request('DELETE', `/api/event-orders/${created.id}/payments/${paymentId}`)).status, 409);
  assert.equal(sheets.getRows(SHEETS.EVENT_ORDERS).length, 1);
  assert.equal(sheets.getRows(SHEETS.EVENT_PAYMENTS).length, 2);
});

test('order amount cannot drop below amount paid', async () => {
  const created = (await server.request('POST', '/api/event-orders', order({ advance: { amount: 3000, mode: 'Cash', date: today } }))).body.data;
  assert.equal((await server.request('PUT', `/api/event-orders/${created.id}`, { orderAmount: 2000 })).status, 400);
  const updated = await server.request('PUT', `/api/event-orders/${created.id}`, { orderAmount: 6000, deliveryTime: '19:00' });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.balance, 3000);
  assert.equal(updated.body.data.deliveryTime, '19:00');
});

test('only super users can cancel or delete; users without sales access are refused', async () => {
  const created = (await server.request('POST', '/api/event-orders', order({ billImage: jpeg }))).body.data;
  assert.equal((await server.request('PATCH', `/api/event-orders/${created.id}/status`, { status: 'Cancelled' })).status, 403);
  assert.equal((await server.request('DELETE', `/api/event-orders/${created.id}`)).status, 403);

  server.loginAs({ ...CASHIER, permissions: { sales: { enabled: false } } });
  assert.equal((await server.request('GET', '/api/event-orders')).status, 403);
  server.logout();
  assert.equal((await server.request('GET', '/api/event-orders')).status, 401);

  server.loginAs(SUPERUSER);
  assert.equal((await server.request('PATCH', `/api/event-orders/${created.id}/status`, { status: 'Cancelled' })).status, 200);
  const fileName = sheets.getRows(SHEETS.EVENT_ORDERS)[0][8];
  assert.equal((await server.request('DELETE', `/api/event-orders/${created.id}`)).status, 200);
  assert.equal(sheets.getRows(SHEETS.EVENT_ORDERS).length, 0);
  assert.equal(fs.existsSync(path.join(billDir, fileName)), false);
});
