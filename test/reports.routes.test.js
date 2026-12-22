const test = require('node:test');
const assert = require('node:assert/strict');

const { installSheetsStub, SHEETS } = require('./helpers/sheets-stub');
const sheets = installSheetsStub();

const { startTestServer } = require('./helpers/test-server');
const reportsRouter = require('../routes/reports');

const CASHIER = { id: 'user-cashier', username: 'cashier', role: 'cashier' };
const SUPERUSER = { id: 'user-super', username: 'admin', role: 'superuser' };

const CATEGORY_TYPES = [
  ['type-cash', 'General', 1, 'Active', 'All', '', 'General', 'Daily Cash'],
  ['type-market', 'Market', 2, 'Active', 'All', '', 'Market', 'Daily Non Cash'],
  ['type-occasional', 'Occasional', 3, 'Active', 'All', '', 'Occasional', 'Occasional']
];

function expenseRow(overrides = {}) {
  const o = {
    id: 'exp-1', date: '2026-02-02', category: 'Milk', description: '', amount: 100,
    employeeId: '', employeeName: '', submittedBy: 'cashier', approvalStatus: 'Pending',
    approvedBy: '', approvedAt: '', rejectionReason: '', createdAt: '2026-02-02T10:00:00.000Z',
    typeId: 'type-cash', onSpot: false, paymentId: '', shift: '', mode: 'Daily Cash',
    ...overrides
  };
  return [
    o.id, o.date, o.category, o.description, o.amount, o.employeeId, o.employeeName,
    o.submittedBy, o.approvalStatus, o.approvedBy, o.approvedAt, o.rejectionReason,
    o.createdAt, o.typeId, o.onSpot ? 'TRUE' : '', o.paymentId, o.shift, o.mode
  ];
}

function entryRow(overrides = {}) {
  const o = {
    id: 'entry-1', date: '2026-02-02', shift: 'Morning', paymentType: 'Cash', vendor: '',
    amount: 1000, enteredBy: 'cashier', createdAt: '2026-02-02T11:00:00.000Z', updatedAt: '2026-02-02T11:00:00.000Z',
    ...overrides
  };
  return [o.id, o.date, o.shift, o.paymentType, o.vendor, o.amount, o.enteredBy, o.createdAt, o.updatedAt];
}

function employeeRow(overrides = {}) {
  const o = {
    id: 'emp-1', name: 'Ravi', address: '', phone: '', start: '2026-01-01',
    perDay: 500, petta: 100, status: 'Active', dailyPay: 'false', temporary: 'false',
    ...overrides
  };
  return [o.id, o.name, o.address, o.phone, o.start, o.perDay, o.petta, o.status, o.dailyPay, o.temporary];
}

const server = startTestServer('/api/reports', reportsRouter);
const url = (from, to) => `/api/reports/profit-loss?from=${from}&to=${to}`;

test.beforeEach(() => {
  sheets.reset();
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, CATEGORY_TYPES);
  sheets.setRows(SHEETS.EXPENSES, []);
  sheets.setRows(SHEETS.SALES_ENTRIES, []);
  sheets.setRows(SHEETS.SALES, []);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, []);
  sheets.setRows(SHEETS.EMPLOYEES, []);
  sheets.setRows(SHEETS.LEAVES, []);
  sheets.setRows(SHEETS.PETTA_HISTORY, []);
  sheets.setRows(SHEETS.SALARY_HISTORY, []);
  server.loginAs(SUPERUSER);
});

test.after(() => server.close());

test('the report is restricted to super users', async () => {
  server.logout();
  assert.equal((await server.request('GET', url('2026-02-01', '2026-02-03'))).status, 401);

  server.loginAs(CASHIER);
  assert.equal((await server.request('GET', url('2026-02-01', '2026-02-03'))).status, 403);
});

test('the date range is validated', async () => {
  assert.equal((await server.request('GET', '/api/reports/profit-loss?from=2026-02-01')).status, 400);
  assert.equal((await server.request('GET', url('2026-02-05', '2026-02-01'))).status, 400);
  assert.equal((await server.request('GET', url('2020-01-01', '2026-02-01'))).status, 400);
});

test('sales come from all payment types and shifts', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'e1', amount: 1000 }),
    entryRow({ id: 'e2', shift: 'Night', paymentType: 'Card', amount: 400 }),
    entryRow({ id: 'e3', shift: 'Day', paymentType: 'OnlineVendor', vendor: 'Swiggy', amount: 250 })
  ]);

  const res = await server.request('GET', url('2026-02-02', '2026-02-02'));
  assert.equal(res.status, 200);
  assert.equal(res.body.data.totals.sales, 1650);
  assert.equal(res.body.data.days[0].cashSales, 1000);
  assert.equal(res.body.data.days[0].onlineSales, 650);
});

test('direct transfer counts as online while pay later is receivable sales only', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'e1', amount: 1000 }),
    entryRow({ id: 'e2', paymentType: 'Direct Transfer', amount: 400 }),
    entryRow({ id: 'e3', shift: 'Night', paymentType: 'Pay Later', amount: 250 })
  ]);

  const res = await server.request('GET', url('2026-02-02', '2026-02-02'));
  const [day] = res.body.data.days;
  assert.equal(day.sales, 1650);
  assert.equal(day.cashSales, 1000);
  assert.equal(day.onlineSales, 400);
  assert.equal(day.payLaterSales, 250);
  assert.equal(day.cashInHand, 1000);
  assert.equal(day.onlineInHand, 400);
  assert.equal(day.profit, 1650);
  assert.equal(res.body.data.totals.payLaterSales, 250);
});

test('event orders are sales on the event date; advances move cash/online on the day received', async () => {
  sheets.setRows(SHEETS.EVENT_ORDERS, [
    ['ev1', 'Priya', '', '2026-02-03', '18:00', 5000, '', 'Booked', '', 'cashier', '', '', ''],
    ['ev2', 'Ravi', '', '2026-02-03', '12:00', 800, '', 'Cancelled', '', 'cashier', '', '', '']
  ]);
  sheets.setRows(SHEETS.EVENT_PAYMENTS, [
    ['p1', 'ev1', '2026-02-02', 2000, 'Cash', 'Advance', '', 'cashier', ''],
    ['p2', 'ev1', '2026-02-03', 1000, 'Online', 'Balance', '', 'cashier', '']
  ]);

  const res = await server.request('GET', url('2026-02-02', '2026-02-03'));
  const [advanceDay, eventDay] = res.body.data.days;
  assert.equal(advanceDay.sales, 0, 'advance is not a sale');
  assert.equal(advanceDay.cashInHand, 2000);
  assert.equal(eventDay.eventSales, 5000, 'cancelled orders are excluded');
  assert.equal(eventDay.sales, 5000);
  assert.equal(eventDay.profit, 5000);
  assert.equal(eventDay.cashInHand, 2000);
  assert.equal(eventDay.onlineInHand, 1000);
  assert.equal(res.body.data.totals.eventCashReceived, 2000);
});

test('market expenses are attributed to the previous day that funded them', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 1000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'market', date: '2026-02-03', typeId: 'type-market', mode: 'Daily Non Cash', amount: 300 })
  ]);

  const res = await server.request('GET', url('2026-02-02', '2026-02-03'));
  const [first, second] = res.body.data.days;

  assert.equal(first.marketExpense, 300, 'market spend belongs to the funding day');
  assert.equal(second.marketExpense, 0);
  assert.equal(first.profit, 700);
});

test('each expense mode lands on its own line', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 2000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'cash', amount: 100 }),
    expenseRow({ id: 'occ', typeId: 'type-occasional', mode: 'Occasional', amount: 50 }),
    expenseRow({ id: 'market', date: '2026-02-03', typeId: 'type-market', mode: 'Daily Non Cash', amount: 200 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.dailyCashExpense, 100);
  assert.equal(day.occasionalExpense, 50);
  assert.equal(day.marketExpense, 200);
  assert.equal(day.totalCost, 300, 'daily cash and market are operating costs; occasional is excluded');
  assert.equal(day.profit, 1700);
  assert.equal(day.profitBalance, 1650, 'occasional payout reduces the accumulated profit balance');
});

test('salary accrues day-wise and reports paid, petta and pending', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow()]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-1', 'Ravi', '2026-02-02', 700, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);

  const totals = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data.totals;
  assert.equal(totals.salaryGross, 1000, 'two days at 500 per day');
  assert.equal(totals.pettaTotal, 200, 'two days of 100 petta');
  assert.equal(totals.salaryPaid, 700);
  assert.equal(totals.salaryPending, 400, 'day one is 400 pending; day two is settled, not negative');
});

test('restaurant holidays exclude salary and petta for all employees without erasing payments or bonuses', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow(), employeeRow({ id: 'daily', dailyPay: 'true' })]);
  sheets.setRows(SHEETS.RESTAURANT_HOLIDAYS, [['holiday', '2026-02-02', '2026-02-03', 'Festival']]);
  sheets.setRows(SHEETS.LEAVES, [['overlap', 'emp-1', 'Ravi', '2026-02-02T00:00', '2026-02-02T12:00']]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [['bonus', 'emp-1', 'Ravi', '2026-02-02', 50, '', 'admin', '', '', '', 50]]);
  const result = await server.request('GET', url('2026-02-01', '2026-02-04'));
  assert.equal(result.status, 200);
  assert.equal(result.body.data.totals.salaryGross, 2050);
  assert.equal(result.body.data.totals.pettaTotal, 400);
  const day = result.body.data.days.find(row => row.date === '2026-02-02');
  assert.equal(day.salaryGross, 50);
  assert.equal(day.pettaTotal, 0);
  assert.equal(day.salaryPaid, 50);
  assert.equal(day.salaryPending, 0);
});

test('settlement bonus counts toward salary earnings once, including on leave days', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow()]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['settlement', 'emp-1', 'Ravi', '2026-02-02', 600, '', 'admin', '', '2026-02-02', '2026-02-02', 200]
  ]);
  let totals = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.totals;
  assert.equal(totals.salaryGross, 700);
  assert.equal(totals.salaryPaid, 600);
  assert.equal(totals.salaryPending, 0);
  sheets.setRows(SHEETS.LEAVES, [['leave', 'emp-1', 'Ravi', '2026-02-02T00:00', '2026-02-03T00:00']]);
  totals = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.totals;
  assert.equal(totals.salaryGross, 200);
  assert.equal(totals.pettaTotal, 0);
});

test('daily-pay staff are settled the same day and count as salary received', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [
    employeeRow({ id: 'emp-daily', name: 'Daily', dailyPay: 'true', perDay: 400, petta: 50 })
  ]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 3000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'daily-salary-expense', category: 'Daily', employeeId: 'emp-daily', amount: 350 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.salaryGross, 400);
  assert.equal(day.salaryPaid, 350, 'no payment recorded, so the day earning (400 - 50 petta) is received');
  assert.equal(day.salaryDaySaleCash, 350, 'automatic Daily Pay salary is classified as Day Sale Cash');
  assert.equal(day.cashExpenses, 350, 'automatic Daily Pay salary is deducted from the cash balance');
  assert.equal(day.salaryPending, 0, 'daily-pay staff are settled the same evening');
  assert.equal(day.totalCost, 350, 'the recorded expense is counted once; salary received does not add a second cost');
  assert.equal(day.profit, 2650);
});

test('a recorded payment for a daily-pay employee is not double counted', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [
    employeeRow({ id: 'emp-daily', name: 'Daily', dailyPay: 'true', perDay: 400, petta: 50 })
  ]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-daily', 'Daily', '2026-02-02', 350, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.salaryPaid, 350, 'the recorded payment is the received amount, not payment + earning');
  assert.equal(day.salaryPending, 0);
  assert.equal(day.cashExpenses, 0, 'salary payment rows alone do not reduce cash when the expense is tracked separately');
});

test('salary received is split by Day Sale Cash, Cash In Hand, Online, and auto-settled daily pay', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow({ id: 'daily', name: 'Daily', dailyPay: 'true', perDay: 400, petta: 50 })]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['sale-cash', 'regular-1', 'Cash from sales', '2026-02-02', 100, '', '', '', '', '', 0, 'Cash', 'Day Sale Cash'],
    ['cash-in-hand', 'regular-2', 'Cash in hand', '2026-02-02', 200, '', '', '', '', '', 0, 'Cash', 'Cash In Hand'],
    ['online', 'regular-3', 'Online', '2026-02-02', 300, '', '', '', '', '', 0, 'Online', 'Online']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'day-sale-cash-expense', date: '2026-02-02', category: 'Cash from sales', employeeId: 'regular-1', paymentId: 'sale-cash', amount: 100 }),
    expenseRow({ id: 'cash-in-hand-expense', date: '2026-02-02', category: 'Cash in hand', employeeId: 'regular-2', paymentId: 'cash-in-hand', amount: 200 }),
    expenseRow({ id: 'online-salary-expense', date: '2026-02-02', category: 'Online', employeeId: 'regular-3', paymentId: 'online', typeId: 'type-occasional', amount: 300 }),
    expenseRow({ id: 'daily-pay-expense', date: '2026-02-02', category: 'Daily', employeeId: 'daily', amount: 350 })
  ]);
  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.salaryPaid, 950);
  assert.equal(day.salaryDaySaleCash, 450);
  assert.equal(day.salaryCashInHand, 200);
  assert.equal(day.salaryOnline, 300);
  assert.equal(day.cashExpenses, 650);
  assert.equal(day.onlineExpenses, 300);
});

test('legacy salary payments linked to Expenses are shown as Day Sale Cash, not Cash In Hand', async () => {
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['legacy-expense-pay', 'emp-legacy', 'Employee', '2026-02-02', 500, '', '', '', '', '', 0, 'Cash']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'legacy-expense', date: '2026-02-02', category: 'Employee', employeeId: 'emp-legacy', paymentId: 'legacy-expense-pay', amount: 500 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.salaryDaySaleCash, 500);
  assert.equal(day.salaryCashInHand, 0);
  assert.equal(day.cashExpenses, 500, 'the linked expense is counted once for Cash In Hand');
});

test('pending is clamped per employee so an advance does not cancel another dues', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [
    employeeRow({ id: 'emp-adv', name: 'Advance', perDay: 1100, petta: 0 }),
    employeeRow({ id: 'emp-due', name: 'Due', perDay: 750, petta: 450 })
  ]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-adv', 'Advance', '2026-02-02', 2000, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  // Advance: 1100 - 2000 = -900 (clamped to 0). Due: 750 - 450 - 0 = 300.
  assert.equal(day.salaryPending, 300, 'the advance must not offset the other employee dues');
});

test('an employee on full-day leave contributes no salary and no petta', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [
    employeeRow({ id: 'emp-off', name: 'Away', perDay: 500, petta: 150 }),
    employeeRow({ id: 'emp-on', name: 'Present', perDay: 700, petta: 200 })
  ]);
  sheets.setRows(SHEETS.LEAVES, [
    ['leave-1', 'emp-off', 'Away', '2026-02-02T00:00', '2026-02-03T00:00', '', 'admin', '']
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.salaryGross, 700, 'only the working employee accrues salary');
  assert.equal(day.pettaTotal, 200, 'only the working employee accrues petta');
  assert.equal(day.salaryPending, 500, '700 - 200 petta for the working employee');
});

test('operating profit excludes occasional payouts and profit balance deducts them', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow()]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'cash', amount: 4000 }),
    entryRow({ id: 'online', paymentType: 'Card', amount: 1000 })
  ]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-1', 'Ravi', '2026-02-02', 300, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'daily', amount: 600 }),
    expenseRow({ id: 'occ', typeId: 'type-occasional', mode: 'Occasional', amount: 150 }),
    expenseRow({ id: 'salary', category: 'Ravi', employeeId: 'emp-1', paymentId: 'pay-1', amount: 300 }),
    expenseRow({ id: 'market', date: '2026-02-03', typeId: 'type-market', mode: 'Daily Non Cash', amount: 400 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];

  assert.equal(day.sales, 5000);
  assert.equal(day.dailyCashExpense, 900, 'daily cash includes the salary payment row');
  assert.equal(day.occasionalExpense, 150);
  assert.equal(day.marketExpense, 400);
  assert.equal(day.salaryPending, 100, 'salary 500 - petta 100 - received 300');
  assert.equal(day.totalCost, 1400, 'operating cost excludes occasional expenses');
  assert.equal(day.profit, 3600, '5000 - 900 - 100 - 400');
  assert.equal(day.profitBalance, 3450, 'operating profit less occasional payout');
});

test('occasional expense on a no-sales day reduces carried profit balance, not daily profit', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ date: '2026-02-01', amount: 1000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'daily', date: '2026-02-01', amount: 200 }),
    expenseRow({ id: 'occasional', date: '2026-02-02', typeId: 'type-occasional', mode: 'Occasional', amount: 300 })
  ]);
  const { days, totals } = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data;
  assert.equal(days[0].profit, 800);
  assert.equal(days[0].profitBalance, 800);
  assert.equal(days[1].sales, 0);
  assert.equal(days[1].totalCost, 0);
  assert.equal(days[1].profit, 0);
  assert.equal(days[1].profitBalance, 500);
  assert.equal(totals.profit, 800);
  assert.equal(totals.profitBalance, 500);
});

test('Day Online and Occasional Cash reduce profit balance but not operating profit', async () => {
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, [
    ...CATEGORY_TYPES,
    ['type-day-online', 'Online stock', 4, 'Active', 'All', '', 'Online Stock', 'Daily Online'],
    ['type-occ-cash', 'Cash occasional', 5, 'Active', 'All', '', 'Cash Occasional', 'Occasional Cash']
  ]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'day-one-cash', date: '2026-02-02', paymentType: 'Cash', amount: 1200 }),
    entryRow({ id: 'day-one-online', date: '2026-02-02', paymentType: 'Card', amount: 800 }),
    entryRow({ id: 'day-two', date: '2026-02-03', amount: 1000 })
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'daily-cash', date: '2026-02-02', amount: 100 }),
    expenseRow({ id: 'daily-online', date: '2026-02-02', typeId: 'type-day-online', mode: 'Daily Online', amount: 200 }),
    expenseRow({ id: 'occasional-online', date: '2026-02-02', typeId: 'type-occasional', mode: 'Occasional', amount: 300 }),
    expenseRow({ id: 'occasional-cash', date: '2026-02-02', typeId: 'type-occ-cash', mode: 'Occasional Cash', amount: 400 }),
    expenseRow({ id: 'second-daily', date: '2026-02-03', amount: 200 })
  ]);
  const { days, totals } = (await server.request('GET', url('2026-02-02', '2026-02-03'))).body.data;
  assert.equal(days[0].dailyCashExpense, 100);
  assert.equal(days[0].dailyOnlineExpense, 200);
  assert.equal(days[0].occasionalExpense, 300);
  assert.equal(days[0].occasionalCashExpense, 400);
  assert.equal(days[0].totalCost, 100);
  assert.equal(days[0].profit, 1900);
  assert.equal(days[0].profitBalancePayments, 900);
  assert.equal(days[0].profitBalance, 1000);
  assert.equal(days[1].profit, 800);
  assert.equal(days[1].profitBalance, 1800);
  assert.equal(totals.profitBalancePayments, 900);
});

test('Profit & Loss applies the current category workflow to existing expense records', async () => {
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, [
    ...CATEGORY_TYPES,
    ['type-renamed', 'Renamed workflow', 4, 'Active', 'All', '', 'Online Stock', 'Daily Online']
  ]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ id: 'sale', date: '2026-10-19', amount: 1000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'reclassified', date: '2026-10-19', typeId: 'type-renamed', mode: 'Daily Non Cash', amount: 250 })
  ]);

  const { days, totals } = (await server.request('GET', url('2026-10-19', '2026-10-19'))).body.data;
  assert.equal(days[0].marketExpense, 0, 'old saved mode must not retain previous-day attribution');
  assert.equal(days[0].dailyOnlineExpense, 250, 'the current Day / Online workflow is used');
  assert.equal(days[0].profit, 1000, 'Day / Online is not charged to operating profit');
  assert.equal(days[0].profitBalance, 750, 'Day / Online reduces the profit balance');
  assert.equal(totals.profitBalancePayments, 250);
});

test('cash in hand subtracts only expenses configured as cash enabled', async () => {
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, [
    ['type-cash', 'Day Sale', 1, 'Active', 'All', '', 'Day Sale', 'Daily Cash', 'TRUE'],
    ['type-online', 'Online', 2, 'Active', 'All', '', 'Online', 'Daily Online', 'FALSE'],
    ['type-cash-online', 'Cash purchase', 3, 'Active', 'All', '', 'Cash purchase', 'Daily Online', 'TRUE']
  ]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'cash-day-one', date: '2026-02-01', paymentType: 'Cash', amount: 1000 }),
    entryRow({ id: 'online-day-one', date: '2026-02-01', paymentType: 'Card', amount: 500 }),
    entryRow({ id: 'cash-day-two', date: '2026-02-02', paymentType: 'Cash', amount: 300 })
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'day-sale', date: '2026-02-01', typeId: 'type-cash', mode: 'Daily Cash', amount: 100 }),
    expenseRow({ id: 'online-only', date: '2026-02-01', typeId: 'type-online', mode: 'Daily Online', amount: 250 }),
    expenseRow({ id: 'cash-enabled-online-workflow', date: '2026-02-01', typeId: 'type-cash-online', mode: 'Daily Online', amount: 50 }),
    expenseRow({ id: 'cash-salary-expense', date: '2026-02-02', category: 'Cash employee', employeeId: 'employee-cash', paymentId: 'salary-cash', typeId: 'type-cash', amount: 100 }),
    expenseRow({ id: 'online-salary-expense', date: '2026-02-02', category: 'Online employee', employeeId: 'employee-online', paymentId: 'salary-online', typeId: 'type-online', amount: 200 })
  ]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['salary-cash', 'employee-cash', 'Cash employee', '2026-02-02', 100, '', '', '', '', '', 0, 'Cash'],
    ['salary-online', 'employee-online', 'Online employee', '2026-02-02', 200, '', '', '', '', '', 0, 'Online']
  ]);
  const { days, totals } = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data;
  assert.equal(days[0].cashExpenses, 150, 'cash-enabled expenses reduce cash');
  assert.equal(days[0].onlineExpenses, 250);
  assert.equal(days[0].cashInHand, 850);
  assert.equal(days[0].onlineInHand, 250);
  assert.equal(days[0].salaryCashInHand, 0);
  assert.equal(days[1].cashInHand, 1050);
  assert.equal(days[1].onlineExpenses, 200, 'the recorded online salary expense reduces online balance');
  assert.equal(days[1].onlineInHand, 50);
  assert.equal(days[1].salaryDaySaleCash, 100, 'legacy cash payments linked to Expenses are classified as Day Sale Cash');
  assert.equal(days[1].salaryCashInHand, 0);
  assert.equal(days[1].salaryOnline, 200);
  assert.equal(days[1].salaryPaid, 300);
  assert.equal(totals.cashExpenses, 250);
  assert.equal(totals.onlineExpenses, 450);
  assert.equal(totals.cashInHand, 1050);
  assert.equal(totals.onlineInHand, 50);
  assert.equal(days[0].profitBalance, 1100, 'online workflow reduces profit balance independently of cash enablement');
});

test('previous day cash-enabled expenses reduce cash in hand on the funding day', async () => {
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, [
    ['type-prev', 'Previous Day Cash', 1, 'Active', 'All', '', 'Previous Day Cash', 'Daily Non Cash', 'TRUE']
  ]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ date: '2026-02-01', paymentType: 'Cash', amount: 1000 })]);
  sheets.setRows(SHEETS.EXPENSES, [expenseRow({ id: 'prev-purchase', date: '2026-02-02', typeId: 'type-prev', mode: 'Daily Non Cash', amount: 250 })]);
  const day = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data.days[0];
  assert.equal(day.marketExpense, 250);
  assert.equal(day.cashExpenses, 250);
  assert.equal(day.cashInHand, 750);
});

test('Occasional report includes both cash and online occasional workflows', async () => {
  sheets.setRows(SHEETS.EXPENSE_CATEGORY_TYPES, [
    ...CATEGORY_TYPES,
    ['type-occ-cash', 'Cash occasional', 5, 'Active', 'All', '', 'Cash Occasional', 'Occasional Cash']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'online', date: '2026-02-02', typeId: 'type-occasional', mode: 'Occasional', amount: 100 }),
    expenseRow({ id: 'cash', date: '2026-02-02', category: 'Snacks', typeId: 'type-occ-cash', mode: 'Occasional Cash', amount: 50 })
  ]);
  const res = await server.request('GET', '/api/reports/occasional?from=2026-02-01&to=2026-02-03');
  assert.equal(res.body.data.entries.length, 2);
  assert.deepEqual(res.body.data.entries.map(entry => entry.paymentMode).sort(), ['Cash', 'Online']);
});

test('paying arrears does not make a day look more profitable', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow()]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-1', 'Ravi', '2026-02-02', 700, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'salary-expense', category: 'Ravi', employeeId: 'emp-1', paymentId: 'pay-1', amount: 700 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.dailyCashExpense, 700);
  assert.equal(day.salaryPending, 0, 'the day owes nothing further; earlier dues stay on earlier days');
  assert.equal(day.totalCost, 700);
});

test('leave days reduce accrued salary and inactive staff do not accrue', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [
    employeeRow(),
    employeeRow({ id: 'emp-2', name: 'Old', status: 'Inactive' })
  ]);
  sheets.setRows(SHEETS.LEAVES, [
    ['leave-1', 'emp-1', 'Ravi', '2026-02-02T00:00', '2026-02-03T00:00', '', 'admin', '']
  ]);

  const totals = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.totals;
  assert.equal(totals.salaryGross, 0, 'a full leave day accrues nothing');
  assert.equal(totals.pettaTotal, 0);
});

test('temporary staff cost stays with their expense row', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow({ id: 'emp-temp', name: 'Kumar', temporary: 'true', perDay: 0, petta: 0 })]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-2', 'emp-temp', 'Kumar', '2026-02-02', 250, '', 'cashier', '2026-02-02T12:00:00.000Z']
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'temp-expense', category: 'Kumar', employeeId: 'emp-temp', paymentId: 'pay-2', amount: 250 })
  ]);

  const day = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.days[0];
  assert.equal(day.dailyCashExpense, 250);
  assert.equal(day.salaryPending, 0, 'the payment already sits in expenses');
  assert.equal(day.totalCost, 250);
});

test('a salary payment missing from expenses is flagged', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow()]);
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 2000 })]);
  sheets.setRows(SHEETS.SALARY_PAYMENTS, [
    ['pay-1', 'emp-1', 'Ravi', '2026-02-02', 300, '', 'admin', '2026-02-02T12:00:00.000Z']
  ]);

  const analytics = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.analytics;
  const flagged = analytics.dayIssues.find(item => item.issue === 'Salary payment not recorded as an expense');
  assert.ok(flagged, 'unmirrored payments must be reported');
  assert.equal(flagged.amount, 300);
});

test('profit and margin summarise the whole range', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'e1', date: '2026-02-01', amount: 1000 }),
    entryRow({ id: 'e2', date: '2026-02-02', amount: 1000 })
  ]);
  sheets.setRows(SHEETS.EXPENSES, [expenseRow({ date: '2026-02-01', amount: 200 })]);

  const totals = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data.totals;
  assert.equal(totals.sales, 2000);
  assert.equal(totals.profit, 1800);
  assert.equal(totals.margin, 90);
});

test('analytics does not flag same-user approval and still reports outliers and on-spot usage', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 5000 })]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'a', category: 'Oil', amount: 100 }),
    expenseRow({ id: 'b', category: 'Oil', amount: 100 }),
    expenseRow({ id: 'c', category: 'Oil', amount: 100 }),
    expenseRow({ id: 'd', category: 'Oil', amount: 1200 }),
    expenseRow({ id: 'e', category: 'Auto fare', onSpot: true, amount: 300 }),
    expenseRow({ id: 'f', approvalStatus: 'Approved', approvedBy: 'cashier', submittedBy: 'cashier', amount: 100 })
  ]);

  const analytics = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.analytics;

  assert.deepEqual(analytics.selfApproved, []);
  assert.deepEqual(analytics.outliers.map(item => item.id), ['d']);
  assert.equal(analytics.onSpot.count, 1);
  assert.equal(analytics.onSpot.total, 300);
});

test('analytics flags sales entered or edited after the day', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'ok', amount: 1000 }),
    entryRow({ id: 'late', amount: 900, createdAt: '2026-02-05T09:00:00.000Z', updatedAt: '2026-02-05T09:00:00.000Z' })
  ]);

  const analytics = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.analytics;
  assert.equal(analytics.lateSalesEdits.length, 1);
  assert.equal(analytics.lateSalesEdits[0].daysLate, 3);
  assert.equal(analytics.lateSalesEdits[0].action, 'Entered later');
});

test('analytics flags days where costs do not track sales', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [
    entryRow({ id: 'e1', date: '2026-02-01', amount: 1000 }),
    entryRow({ id: 'e2', date: '2026-02-02', amount: 1000 }),
    entryRow({ id: 'e3', date: '2026-02-03', amount: 1000 })
  ]);
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'x1', date: '2026-02-01', amount: 100 }),
    expenseRow({ id: 'x2', date: '2026-02-02', amount: 100 }),
    expenseRow({ id: 'x3', date: '2026-02-03', amount: 900 })
  ]);

  const analytics = (await server.request('GET', url('2026-02-01', '2026-02-03'))).body.data.analytics;
  assert.deepEqual(analytics.ratio.flagged.map(item => item.date), ['2026-02-03']);
  assert.equal(analytics.ratio.flagged[0].direction, 'Cost too high for sales');
});

test('analytics flags expenses recorded with no sales', async () => {
  sheets.setRows(SHEETS.EXPENSES, [expenseRow({ amount: 400 })]);

  const analytics = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.analytics;
  assert.deepEqual(analytics.dayIssues, [{ date: '2026-02-02', issue: 'Expenses recorded with no sales', amount: 400 }]);
});

test('analytics flags cash expenses exceeding cash sales', async () => {
  sheets.setRows(SHEETS.SALES_ENTRIES, [entryRow({ amount: 100 })]);
  sheets.setRows(SHEETS.EXPENSES, [expenseRow({ amount: 400 })]);

  const analytics = (await server.request('GET', url('2026-02-02', '2026-02-02'))).body.data.analytics;
  assert.equal(analytics.dayIssues[0].issue, 'Cash expenses exceed cash sales');
  assert.equal(analytics.dayIssues[0].amount, -300);
});

test('a salary revision applies only from its effective date', async () => {
  sheets.setRows(SHEETS.EMPLOYEES, [employeeRow({ petta: 0 })]);
  sheets.setRows(SHEETS.SALARY_HISTORY, [
    ['sal-1', 'emp-1', 'Ravi', '2026-01-01', 500, '', 'admin', ''],
    ['sal-2', 'emp-1', 'Ravi', '2026-02-02', 700, 'Increment', 'admin', '']
  ]);

  const days = (await server.request('GET', url('2026-02-01', '2026-02-02'))).body.data.days;
  assert.equal(days[0].salaryGross, 500, 'the day before the revision keeps the old rate');
  assert.equal(days[1].salaryGross, 700);
});

test('the occasional report lists only occasional expenses grouped by date', async () => {
  sheets.setRows(SHEETS.EXPENSES, [
    expenseRow({ id: 'daily', amount: 100 }),
    expenseRow({ id: 'occ-1', date: '2026-02-02', category: 'Repair', typeId: 'type-occasional', mode: 'Occasional', amount: 400 }),
    expenseRow({ id: 'occ-2', date: '2026-02-02', category: 'Repair', typeId: 'type-occasional', mode: 'Occasional', amount: 100 }),
    expenseRow({ id: 'occ-3', date: '2026-02-03', category: 'Licence', typeId: 'type-occasional', mode: 'Occasional', amount: 250 }),
    expenseRow({ id: 'occ-out', date: '2026-02-09', typeId: 'type-occasional', mode: 'Occasional', amount: 999 })
  ]);

  const res = await server.request('GET', '/api/reports/occasional?from=2026-02-01&to=2026-02-03');
  assert.equal(res.status, 200);
  const data = res.body.data;

  assert.deepEqual(data.entries.map(entry => entry.id), ['occ-3', 'occ-1', 'occ-2']);
  assert.deepEqual(data.days, [
    { date: '2026-02-03', count: 1, amount: 250 },
    { date: '2026-02-02', count: 2, amount: 500 }
  ]);
  assert.deepEqual(data.categories, [{ category: 'Repair', amount: 500 }, { category: 'Licence', amount: 250 }]);
  assert.deepEqual(data.totals, { count: 3, amount: 750, days: 2 });
});

test('the occasional report is restricted and validates the range', async () => {
  server.loginAs(CASHIER);
  assert.equal((await server.request('GET', '/api/reports/occasional?from=2026-02-01&to=2026-02-03')).status, 403);

  server.loginAs(SUPERUSER);
  assert.equal((await server.request('GET', '/api/reports/occasional?from=2026-02-05&to=2026-02-01')).status, 400);
});
