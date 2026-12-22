const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function page() {
  const elements = {
    occasionalExpenseType: { value: 'type-a' },
    occasionalExpenseCategory: { value: 'Repair' },
    occasionalExpenseDate: { value: '2026-12-22' },
    occasionalExpenseAmount: { value: '150' },
    occasionalExpenseRemarks: { value: 'Parts' },
    occasionalExpenseForm: { checkValidity: () => true },
    btnAddOccasionalModalQuantity: {},
    btnSaveOccasionalExpense: {},
    occasionalModalQuantities: { innerHTML: '', querySelectorAll: () => [] }
  };
  const requests = [];
  const messages = [];
  const context = vm.createContext({
    document: { addEventListener() {}, getElementById: id => elements[id] || null, querySelectorAll: () => [] },
    bootstrap: { Modal: { getInstance: () => ({ hide() {} }) } },
    api: async (method, url, payload) => { requests.push({ method, url, payload }); return []; },
    showNotification: message => messages.push(message)
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8'), context);
  const set = (name, value) => { context.testValue = value; vm.runInContext(`${name} = testValue`, context); };
  set('allCategories', [{ id: 'repair', typeId: 'type-a', name: 'Repair', handpickQuantities: true }]);
  set('allQuantityCategories', [{ id: 'parts', categoryId: 'repair', name: 'Parts', unit: 'Count', defaultQuantity: 2 }]);
  context.renderOccasionalExpenses = () => {};
  return { context, elements, requests, messages, set };
}

function quantityInput({ id, name, unit = 'Count', amount = '2', price = '25', total = '50', hidden = false, custom = false }) {
  const group = { querySelector: selector => selector === '.expense-quantity-price' ? { value: price } : { value: total } };
  const customGroup = { querySelector: selector => selector === '.expense-quantity-name' ? { value: name } : { value: unit } };
  return {
    value: amount, dataset: { quantityCategoryId: id, name, unit },
    closest: selector => selector === '.onspot-quantity' ? (custom ? customGroup : null)
      : selector === '.configured-quantity-field' ? (custom ? null : { hidden }) : group
  };
}

test('popup displays configured handpick fields and existing custom quantities on edit', () => {
  const { context, elements, set } = page();
  set('editingOccasionalExpenseId', 'expense-1');
  set('allExpenses', [{ id: 'expense-1', typeId: 'type-a', category: 'Repair' }]);
  set('allExpenseQuantities', [
    { expenseId: 'expense-1', quantityCategoryId: 'parts', name: 'Parts', unit: 'Count', amount: 3, unitPrice: 40, totalAmount: 120 },
    { expenseId: 'expense-1', quantityCategoryId: 'custom', name: 'Labour', unit: 'Count', amount: 1, unitPrice: 30 },
    { expenseId: 'expense-1', quantityCategoryId: 'linked', name: 'Receipt', unit: 'Count', amount: 1, sourceReceiptId: 'r' }
  ]);
  context.renderOccasionalModalQuantities();
  const html = elements.occasionalModalQuantities.innerHTML;
  assert.match(html, /modal-quantity-select" value="parts" checked/);
  assert.match(html, /occasional-tab-quantity[^>]*value="3"/);
  assert.match(html, /value="40"/);
  assert.match(html, /value="120"/);
  assert.match(html, /value="Labour"/);
  assert.doesNotMatch(html, /Receipt/);
  assert.equal(elements.btnAddOccasionalModalQuantity.disabled, false);
});

test('creating and editing submit configured and custom quantities and omit unchecked fields', async () => {
  const { context, elements, requests, set } = page();
  const inputs = [quantityInput({ id: 'parts', name: 'Parts' }), quantityInput({ id: 'hidden', name: 'Hidden', hidden: true }),
    quantityInput({ id: '', name: 'Labour', amount: '1', custom: true })];
  elements.occasionalModalQuantities.querySelectorAll = () => inputs;
  await context.saveOccasionalExpense();
  assert.equal(requests[0].method, 'POST');
  assert.deepEqual(JSON.parse(JSON.stringify(requests[0].payload.quantities)), [
    { quantityCategoryId: 'parts', name: 'Parts', unit: 'Count', amount: '2', unitPrice: '25', totalAmount: '50' },
    { quantityCategoryId: 'onspot:type-a:Labour', name: 'Labour', unit: 'Count', amount: '1', unitPrice: '25', totalAmount: '50' }
  ]);
  requests.length = 0;
  set('editingOccasionalExpenseId', 'expense-1');
  await context.saveOccasionalExpense();
  assert.equal(requests[0].method, 'PUT');
  assert.equal(requests[0].url, '/expenses/occasional/expense-1');
  assert.equal(requests[0].payload.quantities.length, 2);
});

test('a quantity with no item name is not silently discarded', async () => {
  const { context, elements, requests, messages } = page();
  elements.occasionalModalQuantities.querySelectorAll = () => [quantityInput({ id: '', name: '', custom: true })];
  await context.saveOccasionalExpense();
  assert.equal(requests.length, 0);
  assert.match(messages[0], /item name/);
});

test('category switches restore unsaved quantities and handpick selection', () => {
  const { context, elements, set } = page();
  set('allCategories', [
    { id: 'repair', typeId: 'type-a', name: 'Repair', handpickQuantities: true },
    { id: 'other', typeId: 'type-a', name: 'Other' }
  ]);
  context.renderOccasionalModalQuantities();
  const root = elements.occasionalModalQuantities;
  root.querySelectorAll = selector => selector.includes(':checked') ? [{ value: 'parts' }] : [quantityInput({ id: 'parts', name: 'Parts', amount: '8' })];
  elements.occasionalExpenseCategory.value = 'Other';
  context.renderOccasionalModalQuantities();
  root.querySelectorAll = () => [];
  elements.occasionalExpenseCategory.value = 'Repair';
  context.renderOccasionalModalQuantities();
  assert.match(root.innerHTML, /value="parts" checked/);
  assert.match(root.innerHTML, /occasional-tab-quantity[^>]*value="8"/);
});