const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('expense capture omits the received receipts tab and retains inline quantities and pending payments', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/expenses.html'), 'utf8');
  const script = fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8');
  assert.doesNotMatch(html, /Received receipts|expenseQuantitiesTab|expenseQuantitiesPane|receiptsOnDateDaily/);
  assert.doesNotMatch(script, /expenseQuantitiesTab|expenseQuantitiesPane|receiptsOnDateDaily/);
  assert.match(html, /id="categoryInputs"/);
  assert.match(html, /id="quantityInputsBody"/);
  assert.match(html, /id="pendingPaymentPane"/);
});

function page() {
  const body = { innerHTML: '', querySelectorAll: () => [] };
  const container = { querySelectorAll: () => [] };
  const elements = { quantityInputsBody: body, categoryInputs: container, expDate: { value: '2026-12-03' } };
  const inputs = [];
  const context = vm.createContext({
    document: {
      addEventListener() {}, activeElement: null,
      getElementById: id => elements[id],
      querySelectorAll: selector => selector === '.cat-amount' ? inputs : []
    },
    CSS: { escape: value => value },
    canAccess: () => true,
    formatCurrency: value => `INR ${value}`
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8'), context);
  const set = (name, value) => {
    context.testValue = value;
    vm.runInContext(`${name} = testValue`, context);
  };
  set('allCategories', [{ id: 'milk', name: 'Milk', typeId: 'daily' }]);
  set('allQuantityCategories', [{ id: 'volume', categoryId: 'milk', name: 'Volume', unit: 'Litre', defaultQuantity: 2 }]);
  context.refreshQuantityValues = () => {};
  context.mountInlineQuantityRows = () => {};
  const input = { dataset: { category: 'Milk', type: 'daily', onspot: 'false' }, value: '', readOnly: false, closest: () => null };
  inputs.push(input);
  return { context, body, container, inputs, input, set };
}

test('daily quantity fields render collapsed inline before a payment is entered', () => {
  const { context, body } = page();
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /class="quantity-section-cell expense-quantity-cell" hidden/);
  assert.match(body.innerHTML, /expense-quantity-overview/);
  assert.match(body.innerHTML, /quantity-section-toggle[^]*aria-expanded="false"/);
  assert.match(body.innerHTML, /data-quantity-category-id="volume"/);
  assert.match(body.innerHTML, /value="2"/);
  assert.doesNotMatch(body.innerHTML, /data-label="Category/);
  assert.doesNotMatch(body.innerHTML, /saveDailyQuantities/); // Auto-save needs no extra save action.
});

test('manual-save inline editors rely on the common expense save action', () => {
  const { context, body, set } = page();
  set('expenseAutoSaveEnabled', false);
  context.renderQuantityInputs();
  assert.doesNotMatch(body.innerHTML, /saveDailyQuantities|title="Save/);
  const html = fs.readFileSync(path.join(__dirname, '../public/expenses.html'), 'utf8');
  assert.match(html, /id="btnSaveExpense"/);
});

test('daily details expand and collapse without losing drafts and retain state after save', () => {
  const { context, body, input } = page();
  const key = JSON.stringify(['2026-12-03', 'daily', 'daily', 'milk', false]);
  const cell = { hidden: true };
  const attributes = {};
  const button = {
    dataset: { quantitySectionKey: key, quantityCategory: 'Milk' },
    closest: () => ({ querySelector: () => cell }),
    setAttribute: (name, value) => { attributes[name] = value; },
    querySelector: () => ({ textContent: '' })
  };
  context.toggleQuantitySection(button);
  assert.equal(cell.hidden, false);
  assert.equal(attributes['aria-expanded'], 'true');
  input.dataset.id = 'saved-expense';
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /aria-expanded="true"/);
  assert.doesNotMatch(body.innerHTML, /expense-quantity-cell" hidden/);
  assert.match(body.innerHTML, /value="2"/);
  context.toggleQuantitySection(button);
  assert.equal(cell.hidden, true);
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /expense-quantity-cell" hidden/);
  assert.match(body.innerHTML, /value="2"/);
  // Another date must not inherit the previous date's expanded state.
  context.document.getElementById('expDate').value = '2026-12-02';
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /aria-expanded="false"/);
});

test('quantity summaries have no highlight and collapsed editors take no space', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');
  const overview = css.match(/\.expense-quantity-overview\s*\{[^}]*\}/)[0];
  assert.doesNotMatch(overview, /background:|border:|box-shadow:/);
  assert.match(css, /\.expense-category-row:not\(:has\(\.quantity-section-toggle\[aria-expanded="true"\]\)\) > \.expense-inline-quantities\s*\{ display: none/);
  assert.doesNotMatch(css, /\.expense-category-row:has\(\.quantity-section-toggle\[aria-expanded="true"\]\)\s*\{/);
  assert.match(css, /td\.quantity-section-cell\[hidden\]\s*\{\s*display: none/);
});

test('selecting an expense row expands quantities without interfering with controls or the editor', () => {
  const { context } = page();
  let expanded = 0;
  const toggle = {};
  context.toggleQuantitySection = button => {
    assert.equal(button, toggle);
    expanded++;
  };
  const row = { querySelector: () => toggle };
  context.expandExpenseRowQuantities({ target: { closest: selector => selector === '.expense-category-row' ? row : null } });
  assert.equal(expanded, 1);
  context.expandExpenseRowQuantities({ target: { closest: () => ({}) } });
  assert.equal(expanded, 1);
  row.querySelector = () => null;
  context.expandExpenseRowQuantities({ target: { closest: selector => selector === '.expense-category-row' ? row : null } });
  assert.equal(expanded, 1);
});

test('mobile hides the Show control and row selection expands quantities', () => {
  const css = fs.readFileSync(path.join(__dirname, '../public/css/styles.css'), 'utf8');
  assert.match(css, /@media \(max-width: 991\.98px\)\s*\{\s*\.expenses-page #categoryInputs \.expense-quantity-overview\s*\{\s*display: none;/);
  const { context } = page();
  context.matchMedia = () => ({ matches: true });
  let expanded = 0;
  const toggle = {};
  context.toggleQuantitySection = button => { assert.equal(button, toggle); expanded++; };
  const row = { querySelector: () => toggle };
  context.expandExpenseRowQuantities({ target: { closest: selector => selector === '.expense-category-row' ? row : null } });
  assert.equal(expanded, 1);
});

function mobileRows(context, isMobile = true) {
  context.matchMedia = () => ({ matches: isMobile });
  const collapsed = [];
  context.toggleQuantitySection = button => collapsed.push(button);
  const makeRow = name => {
    const toggle = { name };
    const children = new Set();
    return { toggle, children, contains: el => children.has(el), querySelector: () => toggle };
  };
  const rows = { a: makeRow('a'), b: makeRow('b') };
  context.setTimeout = setTimeout;
  context.document.querySelectorAll = selector => selector === '#categoryInputs .expense-category-row' ? Object.values(rows) : [];
  context.document.querySelector = () => null;
  return { rows, collapsed };
}

test('mobile tap outside a row collapses its quantity details', () => {
  const { context } = page();
  const { rows, collapsed } = mobileRows(context);
  const inside = { closest: () => null };
  rows.a.children.add(inside);
  context.collapseExpenseRowsOutside(inside);
  assert.deepEqual(collapsed, [rows.b.toggle]);
  collapsed.length = 0;
  context.collapseExpenseRowsOutside({ closest: () => ({}) }); // modal or Tamil keyboard
  assert.equal(collapsed.length, 0);
});

test('desktop keeps quantity details open when tapping elsewhere', () => {
  const { context } = page();
  const { collapsed } = mobileRows(context, false);
  context.collapseExpenseRowsOutside({ closest: () => null });
  assert.equal(collapsed.length, 0);
});

test('Tab skips icon buttons and moves between visible entry fields', () => {
  const { context } = page();
  let focused = null;
  const field = name => ({ name, getClientRects: () => [1], focus() { focused = name; } });
  const first = field('first');
  const hidden = { ...field('hidden'), getClientRects: () => [] };
  const second = field('second');
  const container = { querySelectorAll: () => [first, hidden, second] };
  let prevented = 0;
  const press = (target, shiftKey = false) => context.focusAdjacentExpenseField({
    key: 'Tab', shiftKey, target, currentTarget: container, preventDefault: () => { prevented++; }
  });
  press(first);
  assert.equal(focused, 'second');
  press(second, true);
  assert.equal(focused, 'first');
  focused = null;
  press(second);
  assert.equal(focused, null, 'last field lets Tab leave the expense list');
  press({ name: 'icon' });
  assert.equal(focused, null, 'focus on an icon keeps default Tab behaviour');
  assert.equal(prevented, 2);
});

test('desktop two-per-row quantity overlay closes when clicking outside its row', () => {
  const { context } = page();
  const { rows, collapsed } = mobileRows(context, false);
  rows.b.closest = selector => selector === '.expense-columns-2' ? {} : null;
  context.collapseExpenseRowsOutside({ closest: () => null });
  assert.deepEqual(collapsed, [rows.b.toggle]);
});

test('mobile focus leaving a row collapses it, but not within the row or to the body', async () => {
  const { context } = page();
  const { rows, collapsed } = mobileRows(context);
  context.document.hasFocus = () => true;
  context.document.body = {};
  const event = { target: { closest: () => rows.a } };
  const inside = { closest: () => null };
  rows.a.children.add(inside);
  const settle = () => new Promise(resolve => setTimeout(resolve, 5));

  context.document.activeElement = inside;
  context.collapseExpenseRowOnFocusOut(event);
  await settle();
  assert.equal(collapsed.length, 0);

  context.document.activeElement = context.document.body;
  context.collapseExpenseRowOnFocusOut(event);
  await settle();
  assert.equal(collapsed.length, 0);

  context.document.activeElement = { closest: () => null };
  context.collapseExpenseRowOnFocusOut(event);
  await settle();
  assert.deepEqual(collapsed, [rows.a.toggle]);
});

test('collapsed expense summary includes unit prices and explicit goods totals', () => {
  const { context } = page();
  const target = {};
  const price = { value: '30' };
  const total = { value: '89.99' };
  const group = { querySelector: selector => ({
    '.expense-quantity, input[readonly]': { value: '3', dataset: { name: 'Milk', unit: 'Litre' } },
    '.expense-quantity-price': price,
    '.expense-quantity-total': total
  })[selector] };
  const row = { closest: () => ({ querySelector: () => target }), querySelectorAll: () => [group] };
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, 'Milk: 3 Litre @ INR 30/Litre = INR 89.99');
  total.value = '';
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, 'Milk: 3 Litre @ INR 30/Litre = INR 90');
  price.value = '';
  total.value = '80';
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, 'Milk: 3 Litre = INR 80');
});

test('expense row shows all entered quantities even when details are collapsed and updates on edits', () => {
  const { context } = page();
  const target = { textContent: '' };
  const quantity = { value: '3', dataset: { name: '<Milk>', unit: 'Litre' } };
  const group = { querySelector: selector => selector === '.expense-quantity, input[readonly]' ? quantity : null };
  const hidden = { hidden: true };
  const linked = { querySelector: selector => ({
    '.expense-quantity, input[readonly]': { value: '2' },
    '.quantity-item-name': { textContent: 'Bottles' },
    '.quantity-unit': { textContent: 'Count' }
  })[selector] };
  const row = {
    closest: () => ({ querySelector: () => target }),
    querySelectorAll: () => [group, hidden, linked]
  };
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, '<Milk>: 3 Litre · Bottles: 2 Count');
  quantity.value = '5';
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, '<Milk>: 5 Litre · Bottles: 2 Count');
  row.querySelectorAll = () => [];
  context.updateInlineQuantitySummary(row);
  assert.equal(target.textContent, 'Add quantities');
});

test('inline editor preserves unsaved quantity, price and total when the payment changes', () => {
  const { context, body, container } = page();
  const draft = {
    value: '7', dataset: { quantityCategoryId: 'volume', unit: 'Litre' },
    closest: selector => selector === 'tr' ? { dataset: { rowKey: 'daily|Milk|milk|false' } }
      : selector === '.quantity-price-group' ? { querySelector: selector => ({ value: selector === '.expense-quantity-price' ? '30' : '210' }) } : null
  };
  container.querySelectorAll = selector => selector === '.expense-quantity' ? [draft] : [];
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /value="7"/);
  assert.match(body.innerHTML, /value="30"/);
  assert.match(body.innerHTML, /value="210"/);
});

test('handpicked quantities stay selectable beside the payment and exclude unchecked fields', () => {
  const { context, body, set } = page();
  set('allCategories', [{ id: 'milk', name: 'Milk', typeId: 'daily', handpickQuantities: true }]);
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /Choose quantities/);
  assert.match(body.innerHTML, /configured-quantity-field" hidden/);
  assert.match(body.innerHTML, /expense-quantity-cell" hidden/);
});

test('on-spot category can capture quantities without entering a payment first', () => {
  const { context, body, input } = page();
  input.dataset = { category: '', type: 'daily', onspot: 'true', quantityKey: 'new-1' };
  input.closest = selector => selector === '.onspot-row' ? { querySelector: () => ({ value: 'Vegetables' }) } : null;
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /data-picker-category="Vegetables"/);
  assert.match(body.innerHTML, /Add Quantity/);
  assert.equal(input.dataset.quantityRowKey, 'new-1|vegetables|true');
});

test('saved additional quantities remain visible on a zero-payment category', () => {
  const { context, body, input, set } = page();
  input.dataset.id = 'expense';
  set('allQuantityCategories', []);
  set('allExpenseQuantities', [{ expenseId: 'expense', quantityCategoryId: 'extra', name: 'Bottles', unit: 'Count', amount: 3 }]);
  context.linkedQuantityInputHtml = item => `<div>${item.name}</div>`;
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /Additional quantities/);
  assert.match(body.innerHTML, /Bottles/);
});

test('approved configured fields stay disabled and focused quantity fields are not rebuilt', () => {
  const { context, body, input } = page();
  input.readOnly = true;
  context.renderQuantityInputs();
  assert.match(body.innerHTML, /readonly disabled/);
  assert.doesNotMatch(body.innerHTML, /saveDailyQuantities/);
  body.innerHTML = 'draft being typed';
  context.document.activeElement = { closest: () => ({}) };
  context.renderQuantityInputs();
  assert.equal(body.innerHTML, 'draft being typed');
});

test('quantity collector reads the inline category editor, not the hidden rendering workspace', () => {
  const { context, input } = page();
  let selector;
  context.document.querySelector = value => {
    selector = value;
    return { querySelectorAll: () => [{
      value: '4', dataset: { quantityCategoryId: 'volume', name: 'Volume', unit: 'Litre' },
      closest: () => null
    }] };
  };
  const quantities = context.collectQuantitiesFor(input);
  assert.match(selector, /^#categoryInputs tr\[data-row-key=/);
  assert.equal(quantities.length, 1);
  assert.equal(quantities[0].amount, '4');
});

test('on-spot quantity-only entries are complete and not duplicated as unfinished rows after save', () => {
  const { context } = page();
  const row = {
    querySelector: selector => ({ value: selector === '.onspot-name' ? 'Vegetables' : '0' }),
    querySelectorAll: () => [{ value: '3', closest: () => null }]
  };
  assert.equal(context.isIncompleteOnSpotRow(row), false);
  row.querySelectorAll = () => [];
  assert.equal(context.isIncompleteOnSpotRow(row), true);
});

test('mounting moves each editor into its own payment row and locks custom approved controls', () => {
  const { context, body, container, inputs, input } = page();
  // Restore the actual mounting implementation rather than the render-test stub.
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8')
    .match(/function mountInlineQuantityRows\(body, container, inputs\) \{[\s\S]*?\n\}/)[0], context);
  const controls = [{ disabled: false }, { disabled: false }];
  const overview = {};
  let headingRemoved = false;
  const heading = { firstElementChild: overview, remove: () => { headingRemoved = true; } };
  const row = { dataset: { rowKey: 'row', pickerCategory: 'Milk' }, querySelector: () => heading, querySelectorAll: selector => {
    assert.equal(selector, 'input, select, button:not(.quantity-section-toggle)');
    return controls;
  } };
  const mounted = [];
  const attributes = {};
  const table = { setAttribute: (key, value) => { attributes[key] = value; }, createTBody: () => ({ appendChild: value => mounted.push(value) }) };
  let removed = false;
  container.querySelectorAll = () => [{ remove: () => { removed = true; } }];
  body.querySelectorAll = () => [row];
  context.document.createElement = () => table;
  input.dataset.quantityRowKey = 'row';
  input.readOnly = true;
  const amountGroup = {};
  input.closest = selector => selector === '.expense-amount-input' ? amountGroup : {
    insertBefore: (value, before) => {
      assert.equal(value, overview);
      assert.equal(before, amountGroup);
    },
    appendChild: value => mounted.push(value)
  };
  context.mountInlineQuantityRows(body, container, inputs);
  assert.equal(removed, true);
  assert.equal(headingRemoved, true);
  assert.equal(mounted[0], row);
  assert.equal(mounted[1], table);
  assert.equal(attributes['aria-label'], 'Quantities for Milk');
  assert.ok(controls.every(field => field.disabled));
});