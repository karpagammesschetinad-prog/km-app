const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function page() {
  const elements = {};
  const calls = [];
  const notifications = [];
  const modal = { show() { calls.push('show'); }, hide() { calls.push('hide'); } };
  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById: id => elements[id] || (elements[id] = { value: '', innerHTML: '', classList: { contains: () => false } }),
      querySelectorAll: () => []
    },
    isSuperUser: () => true,
    canAccess: () => true,
    confirmUnsavedChanges: async () => true,
    formatCurrency: value => String(value),
    formatDate: value => value,
    bootstrap: { Modal: { getOrCreateInstance: () => modal, getInstance: () => modal } },
    showNotification: message => notifications.push(message),
    api: async (method, url, body) => { calls.push({ method, url, body }); return []; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8'), context);
  context.renderOccasionalExpenses = () => { calls.push('render'); };
  const set = (name, value) => { context.testValue = value; vm.runInContext(`${name} = testValue`, context); };
  return { context, elements, calls, notifications, set };
}

const expense = (id, status = 'Pending', amount = 100) => ({
  id, date: '2026-12-22', category: 'Repair', mode: 'Occasional', approvalStatus: status, amount
});

test('only superusers see eligible per-expense buttons', () => {
  const { context } = page();
  const pending = context.occasionalApprovalButtons(expense('first'));
  assert.match(pending, /data-occasional-approval="approve" data-expense-id="first"/);
  assert.match(pending, /data-occasional-approval="reject" data-expense-id="first"/);
  assert.doesNotMatch(context.occasionalApprovalButtons(expense('unpaid', 'Pending', 0)), /approval="approve"/);
  assert.match(context.occasionalApprovalButtons(expense('unpaid', 'Pending', 0)), /approval="reject"/);
  for (const status of ['Approved', 'AutoApproved']) {
    assert.doesNotMatch(context.occasionalApprovalButtons(expense('done', status)), /approval="approve"/);
    assert.match(context.occasionalApprovalButtons(expense('done', status)), /approval="reject"/);
  }
  assert.equal(context.occasionalApprovalButtons(expense('rejected', 'Rejected')), '');
  assert.match(context.occasionalApprovalButtons(expense('id"quoted')), /id&quot;quoted/);
  context.isSuperUser = () => false;
  assert.equal(context.occasionalApprovalButtons(expense('first')), '');
});

test('approving a single expense calls its endpoint and refreshes the list and open report', async () => {
  const { context, elements, calls } = page();
  elements.reportModal = { classList: { contains: () => true } };
  context.loadSelectedExpenseReport = async () => { calls.push('report'); };
  await context.approveOccasionalExpense('one/2');
  assert.equal(calls[0].url, '/expenses/approve-expense/one%2F2');
  assert.equal(calls[1].url, '/expenses');
  assert.deepEqual(calls.slice(2), ['render', 'report']);
});

test('individual rejection requires a reason and targets only the selected expense', async () => {
  const { context, elements, calls, notifications, set } = page();
  set('allExpenses', [expense('one'), expense('two')]);
  await context.openOccasionalRejectModal('two');
  assert.match(elements.rejectTargets.innerHTML, /Repair/);
  assert.equal(calls[0], 'show');
  await context.confirmReject();
  assert.match(notifications[0], /reason/);
  assert.equal(calls.length, 1);
  elements.rejectReason.value = 'Incorrect amount';
  await context.confirmReject();
  assert.equal(calls[1].url, '/expenses/reject-expense/two');
  assert.equal(calls[1].body.reason, 'Incorrect amount');
  assert.equal(calls[2], 'hide');
  assert.equal(calls[3].url, '/expenses');
  assert.equal(calls[4], 'render');
});

test('cancelled unsaved-change prompt and non-superuser prevent individual actions', async () => {
  const { context, calls, set } = page();
  set('allExpenses', [expense('one')]);
  context.confirmUnsavedChanges = async () => false;
  await context.approveOccasionalExpense('one');
  await context.openOccasionalRejectModal('one');
  context.isSuperUser = () => false;
  context.confirmUnsavedChanges = () => assert.fail('Non-superuser should not be prompted');
  await context.approveOccasionalExpense('one');
  await context.openOccasionalRejectModal('one');
  assert.equal(calls.length, 0);
});