const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function renderCards(entries) {
  const container = { innerHTML: '', querySelectorAll: () => [], insertAdjacentHTML() {} };
  const context = vm.createContext({
    document: { addEventListener() {}, getElementById: id => id === 'salesShiftCards' ? container : null, querySelectorAll: () => [] },
    formatCurrency: value => `INR ${value}`
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/sales.js'), 'utf8'), context);
  context.testEntries = entries;
  vm.runInContext('salesEntries = testEntries; salesConfig = { paymentTypes: ["Cash"], onlineVendors: [] };', context);
  context.renderSalesShiftCards();
  return { context, html: container.innerHTML };
}

test('account fields are hidden until added, with an add button for each shift', () => {
  const { html } = renderCards([]);
  assert.match(html, /data-account-field="sales-morning-direct-transfer" hidden/);
  assert.match(html, /data-account-field="sales-night-pay-later" hidden/);
  assert.match(html, /data-add-account-field="sales-morning-pay-later">.*Pay later \(account\)/);
  assert.doesNotMatch(html, /data-add-account-field="[^"]+" hidden/);
});

test('saved account amounts show their field and hide the add button', () => {
  const { html } = renderCards([{ shift: 'Afternoon', paymentType: 'Pay Later', amount: 250 }]);
  assert.match(html, /data-account-field="sales-afternoon-pay-later">/);
  assert.match(html, /data-add-account-field="sales-afternoon-pay-later" hidden/);
  assert.match(html, /data-account-field="sales-morning-pay-later" hidden/);
});

test('adding an account field reveals and focuses it', () => {
  const { context } = renderCards([]);
  let focused = false;
  const field = { hidden: true, querySelector: () => ({ focus: () => { focused = true; } }) };
  const button = { hidden: false, dataset: { addAccountField: 'sales-morning-direct-transfer' } };
  context.showAccountField({ querySelector: () => field }, button);
  assert.equal(field.hidden, false);
  assert.equal(button.hidden, true);
  assert.equal(focused, true);
});
