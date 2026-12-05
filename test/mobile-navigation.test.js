const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function element(id) {
  const classes = new Set();
  const listeners = {};
  const attributes = {};
  return {
    id, listeners, attributes,
    classList: {
      contains: name => classes.has(name),
      add: name => classes.add(name),
      toggle(name, force) {
        const enabled = force === undefined ? !classes.has(name) : force;
        if (enabled) classes.add(name); else classes.delete(name);
        return enabled;
      }
    },
    setAttribute: (name, value) => { attributes[name] = value; },
    addEventListener: (name, handler) => { listeners[name] = handler; },
    focus() { this.focused = true; }
  };
}

function createNavigation() {
  const elements = Object.fromEntries(['sidebarToggle', 'sidebar', 'sidebarOverlay'].map(id => [id, element(id)]));
  const listeners = {};
  const media = { addEventListener(name, handler) { this[name] = handler; } };
  const document = {
    addEventListener(name, handler) { (listeners[name] ||= []).push(handler); },
    getElementById: id => elements[id],
    querySelectorAll: () => []
  };
  const context = vm.createContext({
    document, location: { pathname: '/expenses.html' },
    window: { matchMedia: () => media, addEventListener() {} },
    fetch: async () => ({ json: async () => ({}) })
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/main.js'), 'utf8'), context);
  listeners.DOMContentLoaded.at(-1)();
  return { elements, listeners, media };
}

test('mobile navigation stays in sync and closes on overlay or Escape', () => {
  const { elements: { sidebarToggle: button, sidebar, sidebarOverlay: overlay }, listeners } = createNavigation();
  assert.equal(button.attributes['aria-expanded'], 'false');
  assert.equal(button.attributes['aria-controls'], 'sidebar');
  button.listeners.click();
  assert.equal(sidebar.classList.contains('show'), true);
  assert.equal(overlay.classList.contains('show'), true);
  assert.equal(button.attributes['aria-expanded'], 'true');
  overlay.listeners.click();
  assert.equal(sidebar.classList.contains('show'), false);
  assert.equal(button.attributes['aria-expanded'], 'false');
  button.listeners.click();
  listeners.keydown[0]({ key: 'Escape' });
  assert.equal(sidebar.classList.contains('show'), false);
  assert.equal(overlay.classList.contains('show'), false);
  assert.equal(button.focused, true);
});

test('mobile navigation closes when switching to desktop width', () => {
  const { elements: { sidebarToggle: button, sidebar, sidebarOverlay: overlay }, media } = createNavigation();
  button.listeners.click();
  media.change({ matches: true });
  assert.equal(sidebar.classList.contains('show'), false);
  assert.equal(overlay.classList.contains('show'), false);
  assert.equal(button.attributes['aria-expanded'], 'false');
});