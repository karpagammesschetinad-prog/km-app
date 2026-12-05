/* =============================================
   main.js — Shared utilities for all pages
   ============================================= */

const API_BASE = '/api';
let CURRENCY = 'USD';
let idleLogoutTimer = null;
let idleWarningTimer = null;
let idleLogoutInProgress = false;
let idleTimeoutMinutes = null;
let autoSaveEnabled = true;
const IDLE_WARNING_SECONDS = 30;

function preventNumberInputWheel(event) {
  if (event.target?.matches?.('input[type="number"]') && event.target === document.activeElement) {
    event.preventDefault();
  }
}

document.addEventListener('wheel', preventNumberInputWheel, { passive: false, capture: true });

// Load config from server (currency and security settings)
const configReady = (async () => {
  try {
    const r = await fetch(`${API_BASE}/config`);
    const response = await r.json();
    const cfg = response.data || response;
    CURRENCY = cfg.currency || 'USD';
    idleTimeoutMinutes = Number(cfg.idleTimeoutMinutes) || null;
    autoSaveEnabled = cfg.autoSaveEnabled !== false;
  } catch (_) {}
})();

// Cached employees list
const _cache = { employees: null };

/* ---------- Formatting helpers ---------- */

function formatCurrency(amount) {
  const n = parseFloat(amount) || 0;
  return new Intl.NumberFormat('en-US', {
    style: 'currency', currency: CURRENCY,
    minimumFractionDigits: 0, maximumFractionDigits: 2
  }).format(n);
}

function formatDate(str) {
  if (!str) return '—';
  try {
    const d = new Date(str.includes('T') ? str : str + 'T00:00:00');
    return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
  } catch (_) { return str; }
}

function formatMonth(month, year) {
  return new Date(parseInt(year), parseInt(month) - 1)
    .toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

/* ---------- Status badge ---------- */
function statusBadge(status) {
  const map = {
    Pending: 'warning', Approved: 'success', Rejected: 'danger',
    Active: 'success', Inactive: 'secondary', Paid: 'success'
  };
  const c = map[status] || 'secondary';
  return `<span class="badge bg-${c}-subtle text-${c} border border-${c}-subtle">${status || '—'}</span>`;
}

/* ---------- Table helpers ---------- */
function loadingRow(cols) {
  return `<tr><td colspan="${cols}" class="text-center py-4 text-muted">
    <div class="spinner-border spinner-border-sm text-primary me-2" role="status"></div>Loading…
  </td></tr>`;
}

function emptyRow(cols, msg = 'No records found') {
  return `<tr><td colspan="${cols}" class="text-center py-5 text-muted">
    <i class="bi bi-inbox fs-3 d-block mb-2 opacity-50"></i>${msg}
  </td></tr>`;
}

/* ---------- Toast notifications ---------- */
function showNotification(message, type = 'success') {
  let box = document.getElementById('_toastBox');
  if (!box) {
    box = document.createElement('div');
    box.id = '_toastBox';
    box.className = 'toast-container position-fixed bottom-0 end-0 p-3';
    box.style.zIndex = 9999;
    document.body.appendChild(box);
  }
  const icons = { success: 'check-circle-fill', danger: 'x-circle-fill', warning: 'exclamation-triangle-fill', info: 'info-circle-fill' };
  const id = '_t' + Date.now();
  box.insertAdjacentHTML('beforeend', `
    <div id="${id}" class="toast align-items-center border-0 bg-${type} text-white" role="alert">
      <div class="d-flex">
        <div class="toast-body"><i class="bi bi-${icons[type] || 'info-circle-fill'} me-2"></i>${message}</div>
        <button class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
      </div>
    </div>`);
  const el = document.getElementById(id);
  new bootstrap.Toast(el, { delay: 3500 }).show();
  el.addEventListener('hidden.bs.toast', () => el.remove());
}

/* ---------- Unsaved changes guard ---------- */
const UNSAVED_FIELD_SELECTOR = 'input:not([type="hidden"]):not([type="button"]):not([type="submit"]):not([type="reset"]):not([type="file"]):not([type="search"]), select, textarea';
const unsavedRoots = new Set();
let unsavedSaveHandler = null;
let unsavedBypass = false;

function unsavedFieldValue(field) {
  return field.type === 'checkbox' || field.type === 'radio' ? String(field.checked) : field.value;
}

function isUnsavedTrackedField(field) {
  return field instanceof HTMLElement && field.matches(UNSAVED_FIELD_SELECTOR) &&
    !field.closest('.modal, [data-unsaved-ignore]') &&
    [...unsavedRoots].some(root => root.isConnected && root.contains(field));
}

// Pages register the containers holding editable data and the function that saves them.
function trackUnsavedChanges(roots, { onSave } = {}) {
  [].concat(roots).filter(Boolean).forEach(root => unsavedRoots.add(root));
  if (onSave) unsavedSaveHandler = onSave;
}

function hasUnsavedChanges() {
  return [...unsavedRoots].some(root => root.isConnected && root.querySelector('.unsaved-change'));
}

function markUnsavedChangesSaved(scope = null) {
  const roots = scope ? [scope] : [...unsavedRoots];
  roots.forEach(root => root.querySelectorAll('[data-unsaved-original]').forEach(field => {
    field.dataset.unsavedOriginal = unsavedFieldValue(field);
    field.classList.remove('unsaved-change');
  }));
}

function rememberUnsavedBaseline(event) {
  const field = event.target;
  if (isUnsavedTrackedField(field) && !('unsavedOriginal' in field.dataset)) {
    field.dataset.unsavedOriginal = unsavedFieldValue(field);
  }
}

function refreshUnsavedField(event) {
  const field = event.target;
  if (!isUnsavedTrackedField(field) || !('unsavedOriginal' in field.dataset)) return;
  field.classList.toggle('unsaved-change', unsavedFieldValue(field) !== field.dataset.unsavedOriginal);
}

document.addEventListener('focusin', rememberUnsavedBaseline, true);
document.addEventListener('pointerdown', rememberUnsavedBaseline, true);
document.addEventListener('input', refreshUnsavedField, true);
document.addEventListener('change', refreshUnsavedField, true);

function unsavedPromptElement() {
  let el = document.getElementById('_unsavedChangesModal');
  if (el) return el;
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade" id="_unsavedChangesModal" tabindex="-1" aria-labelledby="_unsavedChangesTitle" aria-hidden="true" data-bs-backdrop="static">
      <div class="modal-dialog modal-dialog-centered"><div class="modal-content">
        <div class="modal-header"><h5 class="modal-title" id="_unsavedChangesTitle"><i class="bi bi-exclamation-triangle-fill text-danger me-2"></i>Unsaved changes</h5><button type="button" class="btn-close" data-unsaved-action="stay" aria-label="Stay on this page"></button></div>
        <div class="modal-body">You have unsaved changes (highlighted in red). Do you want to save them before continuing?</div>
        <div class="modal-footer"><button type="button" class="btn btn-light" data-unsaved-action="stay">Stay</button><button type="button" class="btn btn-outline-danger" data-unsaved-action="discard">Discard changes</button><button type="button" class="btn btn-primary" data-unsaved-action="save"><i class="bi bi-check-lg me-1"></i>Save</button></div>
      </div></div>
    </div>`);
  return document.getElementById('_unsavedChangesModal');
}

// Resolves true when it is safe to continue (nothing unsaved, saved, or discarded).
function confirmUnsavedChanges() {
  if (unsavedBypass || !hasUnsavedChanges()) return Promise.resolve(true);
  const el = unsavedPromptElement();
  const modal = bootstrap.Modal.getOrCreateInstance(el);
  const buttons = el.querySelectorAll('[data-unsaved-action]');
  el.querySelector('[data-unsaved-action="save"]').hidden = !unsavedSaveHandler;
  return new Promise(resolve => {
    let proceed = false;
    const onClick = async event => {
      const action = event.target.closest('[data-unsaved-action]')?.dataset.unsavedAction;
      if (!action) return;
      if (action === 'discard') {
        markUnsavedChangesSaved();
        proceed = true;
      } else if (action === 'save') {
        buttons.forEach(button => { button.disabled = true; });
        try {
          await unsavedSaveHandler();
        } catch (err) {
          showNotification('Save failed: ' + err.message, 'danger');
        } finally {
          buttons.forEach(button => { button.disabled = false; });
        }
        proceed = !hasUnsavedChanges();
        if (!proceed) showNotification('Some changes could not be saved. Please review the highlighted fields.', 'warning');
      }
      modal.hide();
    };
    el.addEventListener('click', onClick);
    el.addEventListener('hidden.bs.modal', () => {
      el.removeEventListener('click', onClick);
      resolve(proceed);
    }, { once: true });
    modal.show();
  });
}

// Date/filter inputs marked with this guard revert and prompt before their change handlers run.
function guardUnsavedChanges(input) {
  input.dataset.unsavedGuard = input.value;
  input.addEventListener('focus', () => { input.dataset.unsavedGuard = input.value; });
}

document.addEventListener('change', async event => {
  const input = event.target;
  if (!(input instanceof HTMLInputElement) || !('unsavedGuard' in input.dataset)) return;
  const next = input.value;
  const previous = input.dataset.unsavedGuard;
  if (next === previous || !hasUnsavedChanges()) {
    input.dataset.unsavedGuard = next;
    return;
  }
  event.stopImmediatePropagation();
  input.value = previous;
  if (!(await confirmUnsavedChanges())) return;
  input.value = next;
  input.dataset.unsavedGuard = next;
  input.dispatchEvent(new Event('change', { bubbles: true }));
}, true);

document.addEventListener('click', async event => {
  if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  const link = event.target.closest?.('a[href]');
  const href = link?.getAttribute('href') || '';
  if (!link || !href || href.startsWith('#') || href.startsWith('javascript:')) return;
  if ((link.target && link.target !== '_self') || link.hasAttribute('download')) return;
  if (!hasUnsavedChanges()) return;
  event.preventDefault();
  if (await confirmUnsavedChanges()) window.location.href = link.href;
}, true);

window.addEventListener('beforeunload', event => {
  if (unsavedBypass || !hasUnsavedChanges()) return;
  event.preventDefault();
  event.returnValue = '';
});

/* ---------- API helper ---------- */
async function api(method, path, body = null) {
  const opts = { method, headers: { 'Content-Type': 'application/json' } };
  if (body) opts.body = JSON.stringify(body);
  const res = await fetch(API_BASE + path, opts);
  const data = await res.json();
  if (!data.success) throw new Error(data.message || 'Request failed');
  return data.data ?? data;
}

/* ---------- Employee helpers (shared) ---------- */
async function fetchEmployees(forceRefresh = false) {
  if (_cache.employees && !forceRefresh) return _cache.employees;
  _cache.employees = await api('GET', '/employees');
  return _cache.employees;
}

function populateEmployeeSelect(selectEl, employees, selectedId = null) {
  selectEl.innerHTML = '<option value="">— Select Employee —</option>';
  (employees || []).forEach(emp => {
    const opt = document.createElement('option');
    opt.value = emp.id;
    opt.textContent = emp.name;
    opt.dataset.salary = emp.baseSalary;
    if (selectedId && emp.id === selectedId) opt.selected = true;
    selectEl.appendChild(opt);
  });
}

/* ---------- Auth state (loaded once per page) ---------- */
let currentUser = null;

/* ---------- Optional Tamil virtual keyboard ---------- */
const TAMIL_KEY_ROWS = [
  ['அ', 'ஆ', 'இ', 'ஈ', 'உ', 'ஊ', 'எ', 'ஏ', 'ஐ', 'ஒ', 'ஓ', 'ஔ'],
  ['க்', 'க', 'ங', 'ச', 'ஞ', 'ட', 'ண', 'த', 'ந', 'ப', 'ம', 'ய', 'ர', 'ல', 'வ', 'ழ', 'ள', 'ற', 'ன'],
  ['ா', 'ி', 'ீ', 'ு', 'ூ', 'ெ', 'ே', 'ை', 'ொ', 'ோ', 'ௌ', '்', 'ஂ', 'ஃ']
];
let tamilKeyboardTarget = null;
const NATIVE_KEYBOARD_STORAGE_KEY = 'biztracker-use-native-keyboard';

function usesNativeKeyboard() {
  return localStorage.getItem(NATIVE_KEYBOARD_STORAGE_KEY) === 'true';
}

function applyKeyboardMode(element) {
  if (!isTamilKeyboardTarget(element)) return;
  const mode = usesNativeKeyboard() ? 'text' : 'none';
  if (element.getAttribute('inputmode') !== mode) element.setAttribute('inputmode', mode);
}

function applyKeyboardModeToTree(node) {
  if (!(node instanceof HTMLElement)) return;
  applyKeyboardMode(node);
  node.querySelectorAll('input, textarea').forEach(applyKeyboardMode);
}

// The device keyboard reads inputmode at focus time, so re-focus once to dismiss it.
function dismissNativeKeyboard(element) {
  if (element.dataset.keyboardModeFixed === 'true') return;
  element.dataset.keyboardModeFixed = 'true';
  const start = element.selectionStart;
  const end = element.selectionEnd;
  element.blur();
  requestAnimationFrame(() => {
    element.focus();
    if (start !== null && start !== undefined && element.setSelectionRange) {
      try { element.setSelectionRange(start, end); } catch (_) {}
    }
  });
}

function applyKeyboardModeToInputs() {
  document.querySelectorAll('input, textarea').forEach(applyKeyboardMode);
}

function isTamilKeyboardTarget(element) {
  if (!element || element.disabled || element.readOnly) return false;
  if (element.tagName === 'TEXTAREA') return true;
  return element.tagName === 'INPUT' && ['text', 'search', 'email', 'tel', 'password'].includes(element.type);
}

function insertTamilText(value) {
  const target = tamilKeyboardTarget;
  if (!isTamilKeyboardTarget(target)) return;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  target.setRangeText(value, start, end, 'end');
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.focus();
}

function deleteTamilText() {
  const target = tamilKeyboardTarget;
  if (!isTamilKeyboardTarget(target)) return;
  const start = target.selectionStart ?? target.value.length;
  const end = target.selectionEnd ?? target.value.length;
  if (start !== end) target.setRangeText('', start, end, 'end');
  else if (start > 0) target.setRangeText('', start - 1, start, 'end');
  target.dispatchEvent(new Event('input', { bubbles: true }));
  target.focus();
}

function setupTamilKeyboard() {
  if (document.getElementById('_tamilKeyboardToggle')) return;
  const toggle = document.createElement('button');
  toggle.id = '_tamilKeyboardToggle';
  toggle.type = 'button';
  toggle.className = 'tamil-keyboard-toggle';
  toggle.title = 'Toggle Tamil virtual keyboard';
  toggle.setAttribute('aria-label', 'Toggle Tamil virtual keyboard');
  toggle.innerHTML = '<span>தமிழ்</span><i class="bi bi-keyboard"></i>';

  const panel = document.createElement('section');
  panel.id = '_tamilKeyboardPanel';
  panel.className = 'tamil-keyboard-panel';
  panel.setAttribute('aria-label', 'Tamil virtual keyboard');
  panel.innerHTML = '<div class="tamil-keyboard-header"><strong>Tamil keyboard</strong><label class="small d-flex align-items-center gap-1" title="Allow the device keyboard for text fields"><input type="checkbox" id="_useNativeKeyboard"> Device keyboard</label><button type="button" class="tamil-keyboard-close" aria-label="Close Tamil keyboard"><i class="bi bi-x-lg"></i></button></div>' +
    TAMIL_KEY_ROWS.map(row => '<div class="tamil-keyboard-row">' + row.map(key => `<button type="button" class="tamil-key" data-tamil-key="${key}">${key}</button>`).join('') + '</div>').join('') +
    '<div class="tamil-keyboard-row tamil-keyboard-actions"><button type="button" class="tamil-key tamil-key-wide" data-tamil-key=" ">Space</button><button type="button" class="tamil-key" data-tamil-action="backspace" aria-label="Backspace"><i class="bi bi-backspace"></i></button><button type="button" class="tamil-key" data-tamil-action="clear">Clear</button></div>';

  document.body.append(toggle, panel);
  const hideKeyboardIfFocusMoved = () => {
    const active = document.activeElement;
    if (isTamilKeyboardTarget(active) || panel.contains(active) || toggle.contains(active)) return;
    document.body.classList.remove('tamil-keyboard-ready');
    panel.classList.remove('show');
    toggle.classList.remove('active');
  };
  const nativeKeyboardCheckbox = panel.querySelector('#_useNativeKeyboard');
  nativeKeyboardCheckbox.checked = usesNativeKeyboard();
  nativeKeyboardCheckbox.addEventListener('change', () => {
    localStorage.setItem(NATIVE_KEYBOARD_STORAGE_KEY, String(nativeKeyboardCheckbox.checked));
    applyKeyboardModeToInputs();
    if (nativeKeyboardCheckbox.checked) {
      panel.classList.remove('show');
      toggle.classList.remove('active');
    } else if (isTamilKeyboardTarget(tamilKeyboardTarget)) {
      panel.classList.add('show');
      toggle.classList.add('active');
    }
  });
  applyKeyboardModeToInputs();
  new MutationObserver(records => {
    records.forEach(record => record.addedNodes.forEach(applyKeyboardModeToTree));
  }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('focusin', event => {
    if (isTamilKeyboardTarget(event.target)) {
      const wasUnset = event.target.getAttribute('inputmode') !== (usesNativeKeyboard() ? 'text' : 'none');
      applyKeyboardMode(event.target);
      if (wasUnset && !usesNativeKeyboard()) dismissNativeKeyboard(event.target);
      tamilKeyboardTarget = event.target;
      document.body.classList.add('tamil-keyboard-ready');
      if (!usesNativeKeyboard()) {
        panel.classList.add('show');
        toggle.classList.add('active');
      }
    }
  });
  document.addEventListener('focusout', () => setTimeout(hideKeyboardIfFocusMoved, 0));
  document.addEventListener('pointerdown', event => {
    if (isTamilKeyboardTarget(event.target) || panel.contains(event.target) || toggle.contains(event.target)) return;
    document.body.classList.remove('tamil-keyboard-ready');
    panel.classList.remove('show');
    toggle.classList.remove('active');
  });
  toggle.addEventListener('click', () => {
    panel.classList.toggle('show');
    toggle.classList.toggle('active', panel.classList.contains('show'));
  });
  panel.querySelector('.tamil-keyboard-close').addEventListener('click', () => {
    panel.classList.remove('show');
    toggle.classList.remove('active');
  });
  panel.addEventListener('mousedown', event => event.preventDefault());
  panel.addEventListener('click', event => {
    const key = event.target.closest('[data-tamil-key]');
    const action = event.target.closest('[data-tamil-action]')?.dataset.tamilAction;
    if (key) insertTamilText(key.dataset.tamilKey);
    if (action === 'backspace') deleteTamilText();
    if (action === 'clear' && isTamilKeyboardTarget(tamilKeyboardTarget)) {
      tamilKeyboardTarget.setRangeText('', 0, tamilKeyboardTarget.value.length, 'end');
      tamilKeyboardTarget.dispatchEvent(new Event('input', { bubbles: true }));
      tamilKeyboardTarget.focus();
    }
  });
}

document.addEventListener('DOMContentLoaded', setupTamilKeyboard);

async function loadCurrentUser() {
  try {
    const res = await fetch('/api/auth/me', { cache: 'no-store' });
    const data = await res.json();
    if (data.success) {
      currentUser = data.data;
      return currentUser;
    }
  } catch (_) {}
  return null;
}

function isSuperUser() {
  return currentUser && currentUser.role === 'superuser';
}

function canAccess(screen, sub = null) {
  if (!currentUser) return false;
  if (currentUser.role === 'superuser') return true;
  const perms = currentUser.permissions;
  if (!perms || typeof perms !== 'object') {
    // No permissions stored: cashier default
    if (screen === 'expenses') return sub ? (sub === 'view' || sub === 'add') : true;
    return false;
  }
  const sp = perms[screen];
  if (!sp) return false;
  // Old flat boolean format (migration)
  if (typeof sp === 'boolean') return sp;
  // New nested format
  if (!sp.enabled) return false;
  if (sub === null) return true;
  return !!sp[sub];
}

function setupIdleLogout() {
  if (idleLogoutTimer) clearTimeout(idleLogoutTimer);
  if (idleWarningTimer) clearInterval(idleWarningTimer);
  let warning = document.getElementById('_idleLogoutWarning');
  if (!warning) {
    warning = document.createElement('div');
    warning.id = '_idleLogoutWarning';
    warning.className = 'idle-logout-warning';
    warning.setAttribute('role', 'alert');
    document.body.appendChild(warning);
  }
  warning.classList.remove('show');
  const resetIdleLogout = () => {
    if (idleLogoutInProgress) return;
    clearTimeout(idleLogoutTimer);
    clearInterval(idleWarningTimer);
    warning.classList.remove('show');
    const timeoutMs = idleTimeoutMinutes * 60 * 1000;
    const warningAt = Math.max(0, timeoutMs - IDLE_WARNING_SECONDS * 1000);
    idleWarningTimer = setTimeout(() => {
      let secondsLeft = IDLE_WARNING_SECONDS;
      warning.innerHTML = `<i class="bi bi-exclamation-triangle-fill me-2"></i><strong>Session expiring:</strong> You will be logged out in <strong>${secondsLeft}</strong> seconds.`;
      warning.classList.add('show');
      idleWarningTimer = setInterval(() => {
        secondsLeft -= 1;
        if (secondsLeft <= 0) return clearInterval(idleWarningTimer);
        warning.querySelector('strong:last-child').textContent = secondsLeft;
      }, 1000);
    }, warningAt);
    idleLogoutTimer = setTimeout(async () => {
      clearInterval(idleWarningTimer);
      idleLogoutInProgress = true;
      unsavedBypass = true;
      try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (_) {}
      window.location.href = '/login.html?reason=timeout';
    }, idleTimeoutMinutes * 60 * 1000);
  };
  ['click', 'keydown', 'pointerdown', 'touchstart', 'scroll'].forEach(eventName => {
    document.addEventListener(eventName, resetIdleLogout, { passive: true });
  });
  resetIdleLogout();
}

async function requireLogin() {
  const user = await loadCurrentUser();
  if (!user) {
    window.location.href = '/login.html';
    return null;
  }

  // Show nav items based on role or per-user permissions
  if (user.role === 'superuser') {
    // Superuser sees everything
    document.querySelectorAll('.su-only').forEach(el => el.classList.remove('su-only'));
  } else {
    // For other roles: show only permitted screens
    const perms = user.permissions || {};
    document.querySelectorAll('[data-screen]').forEach(el => {
      const screen = el.dataset.screen;
      const sub    = el.dataset.sub || null;
      const sp = perms[screen];
      // Support both old boolean and new nested format
      const screenEnabled = sp && (typeof sp === 'boolean' ? sp : sp.enabled);
      if (!screenEnabled) {
        el.classList.add('su-only'); // hide if screen not enabled
        return;
      }
      if (sub) {
        // sub-level check (e.g. data-sub="add" on Add Expense link)
        const subEnabled = typeof sp === 'boolean' ? sp : !!sp[sub];
        if (!subEnabled) { el.classList.add('su-only'); return; }
      }
      el.classList.remove('su-only');
    });
  }
  // Inject user badge + logout into all top navbars
  const navbar = document.querySelector('.top-navbar');
  if (navbar && !document.getElementById('_userBadge')) {
    const div = document.createElement('div');
    div.id = '_userBadge';
    div.className = 'd-flex align-items-center gap-2 ms-auto';
    div.innerHTML =
      `<span class="badge ${user.role === 'superuser' ? 'bg-primary' : 'bg-secondary'} px-2 py-1">
        <i class="bi bi-person-fill me-1"></i>${user.displayName}
      </span>
      <button class="btn btn-sm btn-outline-danger" id="btnLogout" title="Logout">
        <i class="bi bi-box-arrow-right"></i>
      </button>`;
    navbar.appendChild(div);
    const settings = document.createElement('a');
    settings.className = 'btn btn-sm btn-outline-secondary';
    settings.href = '/settings.html';
    settings.title = 'Settings';
    settings.innerHTML = '<i class="bi bi-gear"></i>';
    div.prepend(settings);
    document.getElementById('btnLogout').addEventListener('click', async () => {
      const proceed = hasUnsavedChanges()
        ? await confirmUnsavedChanges()
        : confirm('Are you sure you want to logout?');
      if (!proceed) return;
      await fetch('/api/auth/logout', { method: 'POST' });
      window.location.href = '/login.html';
    });
  }
  await configReady;
  if (idleTimeoutMinutes) setupIdleLogout();
  return user;
}

/* ---------- Active nav + mobile sidebar ---------- */
document.addEventListener('DOMContentLoaded', () => {
  // Highlight active nav link
  const page = location.pathname.split('/').pop() || 'index.html';
  document.querySelectorAll('.sidebar .nav-link').forEach(link => {
    const href = (link.getAttribute('href') || '').split('/').pop();
    if (href === page || (page === '' && href === 'index.html')) {
      link.classList.add('active');
    }
  });

  // Mobile sidebar toggle
  const btn = document.getElementById('sidebarToggle');
  const sidebar = document.getElementById('sidebar');
  const overlay = document.getElementById('sidebarOverlay');

  if (btn && sidebar && overlay) {
    btn.setAttribute('aria-label', 'Toggle navigation');
    btn.setAttribute('aria-controls', sidebar.id);
    const setSidebarOpen = open => {
      sidebar.classList.toggle('show', open);
      overlay.classList.toggle('show', open);
      btn.setAttribute('aria-expanded', String(open));
    };
    setSidebarOpen(false);
    btn.addEventListener('click', () => setSidebarOpen(!sidebar.classList.contains('show')));
    overlay.addEventListener('click', () => setSidebarOpen(false));
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && sidebar.classList.contains('show')) {
        setSidebarOpen(false);
        btn.focus();
      }
    });
    window.matchMedia('(min-width: 992px)').addEventListener('change', event => {
      if (event.matches) setSidebarOpen(false);
    });
  }
});
