const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function page() {
  const salary = { dataset: { paymentId: 'payment/1' }, removed: false, remove() { this.removed = true; } };
  const other = { dataset: { paymentId: 'payment-2' }, removed: false, remove() { this.removed = true; } };
  const amount = { value: '250', dataset: { type: 'cash' } };
  const salaryAmount = { value: '100', dataset: { type: 'cash' } };
  const otherSalaryAmount = { value: '50', dataset: { type: 'cash' } };
  const total = { dataset: { typeTotal: 'cash' }, textContent: '' };
  const cashTotal = { textContent: '' };
  const remarks = { value: 'unsaved remarks', dataset: { unsavedOriginal: '' }, classList: { contains: () => true } };
  const calls = [];
  const context = vm.createContext({
    document: {
      addEventListener() {},
      getElementById: id => ({ expDate: { value: '2026-12-22' }, expRemarks: remarks, dailyCashSectionTotal: cashTotal }[id] || null),
      querySelectorAll: selector => {
        if (selector === '#categoryInputs .salary-expense-row') return [salary, other];
        if (selector === '.cat-amount') return [amount, ...(!salary.removed ? [salaryAmount] : []), ...(!other.removed ? [otherSalaryAmount] : [])];
        if (selector === '[data-type-total]') return [total];
        return [];
      }
    },
    confirm: () => true,
    formatCurrency: value => String(value),
    showNotification: (message, type) => calls.push({ message, type }),
    api: async (method, url) => { calls.push({ method, url }); return []; }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8'), context);
  vm.runInContext("allCategoryTypes = [{ id: 'cash', workflow: 'Daily Cash' }];", context);
  context.updateDateStatusColor = () => {};
  context.renderExpenseDatePicker = () => {};
  context.refreshCategoryPendingBadges = () => {};
  context.loadDateIntoForm = () => assert.fail('Expense form must not be rebuilt');
  context.renderOccasionalExpenses = () => assert.fail('Occasional drafts must not be rebuilt');
  context.renderQuantityInputs = () => assert.fail('Quantity drafts must not be rebuilt');
  return { context, salary, other, amount, total, cashTotal, remarks, calls };
}

test('deleting salary removes only its row and preserves live expense and quantity drafts', async () => {
  const { context, salary, other, amount, total, cashTotal, remarks, calls } = page();
  await context.deleteEmployeePayment('payment/1');
  assert.equal(calls[0].url, '/payments/payment%2F1');
  assert.equal(salary.removed, true);
  assert.equal(other.removed, false);
  assert.equal(amount.value, '250');
  assert.equal(remarks.value, 'unsaved remarks');
  assert.equal(remarks.dataset.unsavedOriginal, '');
  assert.equal(total.textContent, '300');
  assert.equal(cashTotal.textContent, '300');
});

test('delete failure and cancellation leave the row and form untouched', async () => {
  const { context, salary, amount, calls } = page();
  context.api = async () => { throw new Error('not allowed'); };
  await context.deleteEmployeePayment('payment/1');
  assert.equal(salary.removed, false);
  assert.equal(amount.value, '250');
  assert.match(calls[0].message, /Delete failed/);
  context.confirm = () => false;
  await context.deleteEmployeePayment('payment/1');
  assert.equal(calls.length, 1);
});

test('refresh failure does not restore an already deleted salary payment', async () => {
  const { context, salary, calls } = page();
  context.api = async method => { if (method === 'GET') throw new Error('offline'); };
  await context.deleteEmployeePayment('payment/1');
  assert.equal(salary.removed, true);
  assert.match(calls[1].message, /deleted.*could not be refreshed/);
});

test('deleting an on-spot expense removes only its row and pending links', async () => {
  const { context, amount, remarks } = page();
  const deletedInput = { dataset: { id: 'spot-1', quantityRowKey: 'row-1' } };
  const keepInput = { dataset: { id: 'spot-2', quantityRowKey: 'row-2' } };
  const deleted = { removed: false, querySelector: () => deletedInput, remove() { this.removed = true; } };
  const keep = { removed: false, querySelector: () => keepInput, remove() { this.removed = true; } };
  const originalQuery = context.document.querySelectorAll;
  context.document.querySelectorAll = selector => selector === '#categoryInputs .onspot-row' ? [deleted, keep] : originalQuery(selector);
  vm.runInContext(`pendingUnpaidLinks = new Map([
    ['receipt-1::row-1', { rowKey: 'row-1' }],
    ['receipt-2::row-2', { rowKey: 'row-2' }]
  ]);`, context);
  await context.deleteOnSpotExpense('spot-1');
  assert.equal(deleted.removed, true);
  assert.equal(keep.removed, false);
  assert.equal(amount.value, '250');
  assert.equal(remarks.value, 'unsaved remarks');
  assert.equal(vm.runInContext('pendingUnpaidLinks.has("receipt-1::row-1")', context), false);
  assert.equal(vm.runInContext('pendingUnpaidLinks.has("receipt-2::row-2")', context), true);
});