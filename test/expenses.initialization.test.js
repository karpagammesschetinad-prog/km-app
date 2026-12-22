const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('expense page initializes and binds the daily save handler', async () => {
  const elements = new Map();
  let initialize;
  const notifications = [];
  const requests = [];
  const document = {
    addEventListener(event, handler) {
      if (event === 'DOMContentLoaded') initialize = handler;
    },
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        value: '', style: {}, classList: { add() {}, remove() {}, toggle() {} },
        listeners: {}, addEventListener(event, handler) { this.listeners[event] = handler; },
        setAttribute() {}, closest() { return null; }
      });
      return elements.get(id);
    },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({
    document, today: '2026-12-22', requireLogin: async () => ({}), canAccess: () => true,
    configReady: Promise.resolve(), autoSaveEnabled: false, trackUnsavedChanges() {},
    api: async (method, endpoint) => { requests.push(endpoint); return []; },
    showNotification: message => notifications.push(message)
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/expenses.js'), 'utf8'), context);
  context.loadDateIntoForm = () => {};
  context.renderUnpaidQuantities = () => {};

  await initialize();
  assert.equal(requests.length, 6, 'initialization reaches the data-loading step');
  const button = elements.get('btnSaveExpense');
  assert.equal(button.listeners.click, context.save);
  assert.equal(button.style.display, '');
  elements.get('expDate').value = '';
  await button.listeners.click({});
  assert.deepEqual(notifications, ['Please select a date.']);
});