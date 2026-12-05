/* employee-detail.js */

let empId = null;
let empData = null;
let empLeaves = [];
let empPayments = [];
let empPettaHistory = [];
let empSalaryHistory = [];
let expenseCategoryTypes = [];
let fiscalYearConfig = null;
let returningLeaveId = null;
let savingSettlement = false;
let historySettlementId = null;
let editingPaymentId = null;

document.addEventListener('DOMContentLoaded', async () => {
  const user = await requireLogin();
  if (!user) return;
  if (!canAccess('employees')) { window.location.href = '/index.html'; return; }

  empId = new URLSearchParams(location.search).get('id');
  if (!empId) { location.href = '/employees.html'; return; }

  await loadAll();
  setupModals();
  const editButton = document.getElementById('btnEditEmployee');
  if (canAccess('employees', 'add')) {
    editButton.addEventListener('click', openEdit);
  } else {
    editButton.remove();
  }
});

async function loadAll() {
  try {
    [empData, empLeaves, empPayments, empPettaHistory, empSalaryHistory, expenseCategoryTypes, fiscalYearConfig] = await Promise.all([
      api('GET', `/employees/${empId}`),
      api('GET', `/leaves?employeeId=${empId}`),
      api('GET', `/payments?employeeId=${empId}`),
      api('GET', `/petta?employeeId=${empId}`),
      api('GET', `/salary-history?employeeId=${empId}`),
      api('GET', '/categories/types/all'),
      api('GET', '/config')
    ]);
    sortHistoriesByDateAsc();
    render();
  } catch (err) {
    document.getElementById('detailContent').innerHTML =
      `<div class="alert alert-danger">Failed to load employee: ${err.message}</div>`;
  }
}

/* ── Salary calculation (date-wise petta + carry-forward) ── */
function sortHistoriesByDateAsc() {
  const byDateAsc = key => (first, second) => String(first[key] || '').localeCompare(String(second[key] || ''));
  empLeaves.sort(byDateAsc('startDateTime'));
  empPayments.sort(byDateAsc('paymentDate'));
  empPettaHistory.sort(byDateAsc('effectiveDate'));
  empSalaryHistory.sort(byDateAsc('effectiveDate'));
}

function parseDateOnly(value) {
  if (!value) return null;
  if (value instanceof Date) {
    const d = new Date(value);
    d.setHours(0, 0, 0, 0);
    return d;
  }
  const s = String(value).slice(0, 10);
  const parts = s.split('-').map(Number);
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  d.setHours(0, 0, 0, 0);
  return d;
}

function dateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function getDefaultCalculationDates() {
  const today = parseDateOnly(new Date());
  const configuredStart = parseDateOnly(fiscalYearConfig?.fiscalYear?.start);
  // Current payroll must include today's payments even when the reporting fiscal period has ended.
  return { start: configuredStart || parseDateOnly(empData.startDate), end: today };
}

// Leave is counted by calendar date only: a half day is 0.5, any other covered date is a full day.
function leaveSpan(leave) {
  const start = parseDateOnly(leave.startDateTime);
  if (!start) return null;
  const rawEnd = leave.endDateTime ? new Date(leave.endDateTime) : null;
  if (!rawEnd || Number.isNaN(rawEnd.getTime())) return { start, end: parseDateOnly(new Date()), fraction: 1 };
  const spanHours = (rawEnd - new Date(leave.startDateTime)) / 3600000;
  // Ends stored at midnight mean "up to the previous day".
  const end = parseDateOnly(new Date(rawEnd.getTime() - 1));
  if (spanHours > 0 && spanHours <= 12 && dateKey(end) === dateKey(start)) return { start, end: start, fraction: 0.5 };
  return { start, end: end < start ? start : end, fraction: 1 };
}

function leaveFractionOn(dayStart, leaves) {
  const key = dateKey(dayStart);
  let fraction = 0;
  (leaves || []).forEach(leave => {
    const span = leaveSpan(leave);
    if (!span) return;
    if (key < dateKey(span.start) || key > dateKey(span.end)) return;
    fraction += span.fraction;
  });
  return Math.max(0, Math.min(1, fraction));
}

function getLeaveFractionForDay(dayStart) {
  return leaveFractionOn(dayStart, empLeaves);
}

function buildPettaTimeline() {
  const base = parseFloat(empData.dailyPetta) || 0;
  const entries = (empPettaHistory || [])
    .map(p => ({
      date: parseDateOnly(p.effectiveDate),
      amount: parseFloat(p.amount) || 0
    }))
    .filter(x => x.date)
    .sort((a, b) => a.date - b.date);
  return { base, entries };
}

function buildSalaryTimeline() {
  const base = parseFloat(empData.perDaySalary) || 0;
  const entries = (empSalaryHistory || [])
    .map(record => ({
      date: parseDateOnly(record.effectiveDate),
      amount: parseFloat(record.amount) || 0
    }))
    .filter(item => item.date)
    .sort((a, b) => a.date - b.date);
  return { base, entries };
}

function getPettaForDate(day, timeline) {
  let amt = timeline.base;
  for (const p of timeline.entries) {
    if (p.date <= day) amt = p.amount;
    else break;
  }
  return amt;
}

function calcSalary(fiscalStart = null, fiscalEnd = null) {
  const fiscalDates = getDefaultCalculationDates();
  return calculateEmployeeDetailSalary({
    employee: empData, leaves: empLeaves, payments: empPayments,
    pettaHistory: empPettaHistory, salaryHistory: empSalaryHistory,
    start: fiscalStart || fiscalDates.start, end: fiscalEnd || fiscalDates.end
  });
}

function isOnLeave() {
  const now = new Date();
  return empLeaves.some(l => !l.isRestaurantHoliday && new Date(l.startDateTime) <= now && now <= new Date(l.endDateTime));
}

function employeeSettlements() {
  return empPayments.map(payment => {
    const legacy = String(payment.remarks || '').match(/^Salary settlement: (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2}) \(includes opening pending\/advance\)/);
    return { ...payment, settlementStart: payment.settlementStart || legacy?.[1], settlementEnd: payment.settlementEnd || legacy?.[2] };
  }).filter(payment => payment.settlementStart && payment.settlementEnd && payment.settlementEnd === payment.paymentDate)
    .sort((a, b) => a.settlementEnd.localeCompare(b.settlementEnd));
}

function employeePeriodView() {
  const settlements = isSuperUser() ? employeeSettlements() : [];
  const latest = settlements[settlements.length - 1];
  const selected = settlements.find(payment => payment.id === historySettlementId);
  const defaults = getDefaultCalculationDates();
  if (latest && historySettlementId === 'all') return { settlements, latest, history: true, start: parseDateOnly(empData.startDate), end: parseDateOnly(latest.settlementEnd) };
  if (selected) return { settlements, latest, history: true, start: parseDateOnly(selected.settlementStart), end: parseDateOnly(selected.settlementEnd) };
  const currentStart = latest ? addDays(parseDateOnly(latest.settlementEnd), 1) : defaults.start;
  return { settlements, latest, history: false, start: currentStart, end: latest ? parseDateOnly(new Date()) : defaults.end };
}

function recordInPeriod(record, field, view) {
  if (!view.latest) return true;
  const key = String(record[field] || '').slice(0, 10);
  return key >= dateKey(view.start) && key <= dateKey(view.end);
}

/* ── Render entire detail view ── */
function render() {
  const onLeave = isOnLeave();
  const showSalary = canAccess('salaries') || canAccess('employees', 'add'); // superuser or admin sees salary info

  const view = employeePeriodView();
  const sal = showSalary ? calcSalary(view.start, view.end) : null;
  const todayKey = dateKey(parseDateOnly(new Date()));
  const visiblePayments = (isSuperUser()
    ? empPayments
    : empPayments.filter(p => dateKey(parseDateOnly(p.paymentDate)) === todayKey))
    .filter(payment => recordInPeriod(payment, 'paymentDate', view));
  const visiblePetta = (isSuperUser() ? empPettaHistory : empPettaHistory.filter(p => p.createdBy === currentUser.displayName))
    .filter(record => recordInPeriod(record, 'effectiveDate', view));
  const visibleRevisions = empSalaryHistory.filter(record => recordInPeriod(record, 'effectiveDate', view));
  const visibleLeaves = empLeaves.filter(leave => {
    if (!view.latest) return true;
    const span = leaveSpan(leave);
    return span && span.start <= view.end && span.end >= view.start;
  });

  const balanceIsNeg = sal && sal.balance < 0;
  const balanceAbs = sal ? Math.abs(sal.balance) : 0;
  const balanceLabel = balanceIsNeg ? 'Salary Advance' : 'Salary Pending';
  const balanceColor = balanceIsNeg ? 'warning' : (sal && sal.balance > 0 ? 'danger' : 'success');
  const balanceIcon  = balanceIsNeg ? 'bi-arrow-up-circle' : (sal && sal.balance > 0 ? 'bi-hourglass-split' : 'bi-check-circle');

  const statusBadgeHtml = onLeave
    ? '<span class="badge bg-primary">🔵 On Leave</span>'
    : (empData.status === 'Active'
        ? '<span class="badge bg-success">🟢 Active</span>'
        : '<span class="badge bg-secondary">Inactive</span>');
  const dailyPayBadge = empData.dailySalaryEnabled
    ? '<span class="badge bg-info-subtle text-info border border-info-subtle ms-1"><i class="bi bi-calendar-day me-1"></i>Daily Pay</span>'
    : '';
  const dailyPayLabel = empData.temporaryEmployee ? 'Dynamic Daily Pay' : 'Per Day Salary';
  const dailyPayValue = empData.temporaryEmployee ? 'Based on recorded payments' : formatCurrency(sal.currentPerDay ?? empData.perDaySalary);
  const dailyPettaLabel = empData.temporaryEmployee ? 'Total Paid' : 'Current Petta';
  const dailyPettaValue = empData.temporaryEmployee ? formatCurrency(sal.totalPaid) : formatCurrency(sal.currentPetta);
  const dailyNetLabel = empData.temporaryEmployee ? 'Salary Status' : 'Current Net Per Day';
  const dailyNetValue = empData.temporaryEmployee ? 'Paid amount is final' : formatCurrency((sal.currentPerDay ?? (parseFloat(empData.perDaySalary) || 0)) - sal.currentPetta);
  const periodsExpanded = !!document.getElementById('consolidatedSalaryPeriods')?.open;
  const paymentsExpanded = !!document.getElementById('salaryPaymentsSection')?.open;
  const revisionsExpanded = !!document.getElementById('salaryRevisionsSection')?.open;
  const pettaExpanded = !!document.getElementById('pettaHistorySection')?.open;

  document.getElementById('detailContent').innerHTML = `

    ${view.latest ? `
    <div class="card-panel mb-3">
      <div class="card-panel-body d-flex align-items-center justify-content-between gap-3 flex-wrap">
        <div>
          <div class="fw-semibold">${view.history ? 'Settled Period History' : 'Current Period'}</div>
          <div class="text-muted small">${view.history ? `${formatDate(dateKey(view.start))} – ${formatDate(dateKey(view.end))}` : `Account settled through ${formatDate(view.latest.settlementEnd)}. Current records start ${formatDate(dateKey(view.start))}.`}</div>
          <div class="text-muted small">Previous records are preserved in history. Earlier salary and petta rates still apply to calculations.</div>
        </div>
        <div class="d-flex gap-2 align-items-center flex-wrap">
          <button type="button" class="btn btn-sm btn-outline-primary" id="btnToggleEmployeeHistory">${view.history ? 'Back to current period' : 'View history'}</button>
          ${view.history ? `<select class="form-select form-select-sm w-auto" id="employeeHistoryPeriod" aria-label="Settled period"><option value="all"${historySettlementId === 'all' ? ' selected' : ''}>All settled history</option>${[...view.settlements].reverse().map(payment => `<option value="${payment.id}"${payment.id === historySettlementId ? ' selected' : ''}>${formatDate(payment.settlementStart)} – ${formatDate(payment.settlementEnd)}</option>`).join('')}</select>` : ''}
        </div>
      </div>
    </div>` : ''}

    <!-- Employee Info -->
    <div class="card-panel mb-3">
      <div class="card-panel-header">
        <h6 class="card-panel-title"><i class="bi bi-person-circle me-2"></i>Employee Information</h6>
        <div class="d-flex gap-1">${statusBadgeHtml}${dailyPayBadge}</div>
      </div>
      <div class="card-panel-body">
        <div class="row g-3">
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">Full Name</div>
            <div class="info-value fw-semibold">${empData.name}</div>
          </div>
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">Phone</div>
            <div class="info-value">${empData.phone || '—'}</div>
          </div>
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">Start Date</div>
            <div class="info-value">${formatDate(empData.startDate)}</div>
          </div>
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">Status</div>
            <div class="info-value">${empData.status}</div>
          </div>
          <div class="col-12">
            <div class="info-label">Address</div>
            <div class="info-value">${empData.address || '—'}</div>
          </div>
          ${showSalary ? `
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">${dailyPayLabel}</div>
            <div class="info-value fw-semibold text-success">${dailyPayValue}</div>
          </div>
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">${dailyPettaLabel}</div>
            <div class="info-value text-warning">${dailyPettaValue}</div>
          </div>
          <div class="col-sm-6 col-lg-3">
            <div class="info-label">${dailyNetLabel}</div>
            <div class="info-value fw-semibold">${dailyNetValue}</div>
          </div>` : ''}
        </div>
      </div>
    </div>

    <!-- Salary Summary -->
    ${showSalary ? `
    <div class="card-panel mb-3">
      <div class="card-panel-header">
        <h6 class="card-panel-title"><i class="bi bi-calculator me-2"></i>${empData.temporaryEmployee ? 'Temporary Pay Summary' : (empData.dailySalaryEnabled ? 'Daily Pay Summary' : 'Salary Summary')}</h6>
        <span class="badge bg-${balanceColor}-subtle text-${balanceColor} border border-${balanceColor}-subtle px-3 py-2 fs-6">
          <i class="bi ${balanceIcon} me-1"></i>${balanceLabel}: ${formatCurrency(balanceAbs)}
        </span>
      </div>
      <div class="card-panel-body">
        <div class="row g-3 text-center">
          <div class="col-6 col-md-3">
            <div class="salary-stat-box">
              <div class="salary-stat-val">${sal.totalDays}</div>
              <div class="salary-stat-lbl">Total Days</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="salary-stat-box text-warning">
              <div class="salary-stat-val">${sal.leaveDays}</div>
              <div class="salary-stat-lbl">Leave Days</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="salary-stat-box text-primary">
              <div class="salary-stat-val">${sal.workedDays}</div>
              <div class="salary-stat-lbl">Days Worked</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="salary-stat-box text-success">
              <div class="salary-stat-val">${formatCurrency(sal.earnedSalary)}</div>
              <div class="salary-stat-lbl">Earned${sal.totalBonus ? ` (includes ${formatCurrency(sal.totalBonus)} bonus)` : ''}</div>
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="salary-stat-box text-info">
              <div class="salary-stat-val">${formatCurrency(sal.totalPaid + (sal.totalPetta || 0))}</div>
              <div class="salary-stat-lbl">Total Paid</div>
              ${empData.temporaryEmployee ? '' : `<div class="small text-muted mt-1">Petta ${formatCurrency(sal.totalPetta || 0)}<br>Salary payments ${formatCurrency(sal.totalPaid)}</div>`}
            </div>
          </div>
          <div class="col-6 col-md-3">
            <div class="salary-stat-box text-${balanceColor}">
              <div class="salary-stat-val">${formatCurrency(balanceAbs)}</div>
              <div class="salary-stat-lbl">${balanceLabel}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
    ` : ''}

    <!-- Consolidated Period Summary -->
    ${showSalary ? `
    <details class="card-panel mb-3" id="consolidatedSalaryPeriods"${periodsExpanded ? ' open' : ''}>
      <summary class="card-panel-header" style="cursor:pointer">
        <h6 class="card-panel-title"><i class="bi bi-collection me-2"></i>Consolidated Salary Periods</h6>
        <span class="text-muted small">${empData.temporaryEmployee ? 'Each recorded payment is the final amount for that work day.' : (empData.dailySalaryEnabled ? 'Fixed per-day salary paid daily; each payment closes the period.' : 'Opening balance of each period includes previous pending/advance')}</span>
        <span class="text-primary small"><i class="bi bi-chevron-expand me-1"></i>Expand / Collapse</span>
      </summary>
      <div class="table-responsive">
        <table class="table mobile-grid-table">
          <thead>
            <tr>
              <th>Period</th><th>Salary / Day</th><th>Petta / Day</th><th>Days Worked</th><th>Earned</th><th>Paid</th><th>Opening</th><th>Closing</th>
            </tr>
          </thead>
          <tbody>${renderPeriodRows(sal.periods)}</tbody>
        </table>
      </div>
    </details>
    ` : ''}

    <!-- Salary Payments -->
    <details class="card-panel mb-3" id="salaryPaymentsSection"${paymentsExpanded ? ' open' : ''}>
      <summary class="card-panel-header" style="cursor:pointer">
        <h6 class="card-panel-title"><i class="bi bi-cash-coin me-2"></i>Salary Payments</h6>
        <span class="text-primary small"><i class="bi bi-chevron-expand me-1"></i>Expand / Collapse</span>
        <div class="d-flex gap-2 flex-wrap">
          ${!view.history && canSettleSalary() ? '<button class="btn btn-sm btn-outline-success" id="btnSettleSalary"><i class="bi bi-check2-circle me-1"></i>Settle Period</button>' : ''}
          ${canAccess('employees','payments') ? `<button class="btn btn-sm btn-primary" id="btnAddPayment"><i class="bi bi-plus-lg me-1"></i>Record Payment</button>` : ''}
        </div>
      </summary>
      <div class="table-responsive">
        <table class="table mobile-grid-table">
          <thead><tr><th>Date</th><th>Amount</th><th>Paid From</th><th>Remarks</th><th>Recorded By</th><th></th></tr></thead>
          <tbody id="paymentsBody">${renderPaymentsRows(visiblePayments)}</tbody>
        </table>
      </div>
    </details>

    <!-- Salary Revisions -->
    ${showSalary && !empData.temporaryEmployee ? `
    <details class="card-panel mb-3" id="salaryRevisionsSection"${revisionsExpanded ? ' open' : ''}>
      <summary class="card-panel-header" style="cursor:pointer">
        <h6 class="card-panel-title"><i class="bi bi-graph-up-arrow me-2"></i>Salary Revisions</h6>
        <span class="text-primary small"><i class="bi bi-chevron-expand me-1"></i>Expand / Collapse</span>
        ${canAccess('employees','add') ? `<button class="btn btn-sm btn-outline-primary" id="btnAddSalaryRevision"><i class="bi bi-plus-lg me-1"></i>Add Revision</button>` : ''}
      </summary>
      <div class="table-responsive">
        <table class="table mobile-grid-table">
          <thead><tr><th>Effective Date</th><th>Salary / Day</th><th>Remarks</th><th>Recorded By</th><th></th></tr></thead>
          <tbody id="salaryHistoryBody">${renderSalaryHistoryRows(visibleRevisions)}</tbody>
        </table>
      </div>
    </details>
    ` : ''}

    <!-- Petta History -->
    <details class="card-panel mb-3" id="pettaHistorySection"${pettaExpanded ? ' open' : ''}>
      <summary class="card-panel-header" style="cursor:pointer">
        <h6 class="card-panel-title"><i class="bi bi-calendar-week me-2"></i>Petta History</h6>
        <span class="text-primary small"><i class="bi bi-chevron-expand me-1"></i>Expand / Collapse</span>
        ${canAccess('employees','payments') ? `<button class="btn btn-sm btn-outline-primary" id="btnAddPetta"><i class="bi bi-plus-lg me-1"></i>Add Petta Date</button>` : ''}
      </summary>
      <div class="table-responsive">
        <table class="table mobile-grid-table">
          <thead><tr><th>Effective Date</th><th>Petta Amount</th><th>Remarks</th><th>Recorded By</th><th></th></tr></thead>
          <tbody id="pettaBody"><tr><td colspan="5" class="text-center text-muted py-3">Loading...</td></tr></tbody>
        </table>
      </div>
    </details>

    <!-- Leave History -->
    <div class="card-panel mb-3">
      <div class="card-panel-header">
        <h6 class="card-panel-title"><i class="bi bi-calendar-x me-2"></i>Leave History</h6>
        ${canAccess('employees','leaves') ? `<button class="btn btn-sm btn-outline-primary" id="btnAddLeave"><i class="bi bi-plus-lg me-1"></i>Add Leave</button>` : ''}
      </div>
      <div class="table-responsive">
        <table class="table mobile-grid-table">
          <thead><tr><th>From</th><th>To</th><th>Duration</th><th>Remarks</th><th></th></tr></thead>
          <tbody id="leavesBody">${renderLeaveRows(visibleLeaves)}</tbody>
        </table>
      </div>
    </div>
  `;

  const btnLeave   = document.getElementById('btnAddLeave');
  const btnPayment  = document.getElementById('btnAddPayment');
  const btnPetta    = document.getElementById('btnAddPetta');
  document.getElementById('btnSettleSalary')?.addEventListener('click', openSalarySettlement);
  document.getElementById('btnToggleEmployeeHistory')?.addEventListener('click', () => {
    historySettlementId = view.history ? null : 'all';
    render();
  });
  document.getElementById('employeeHistoryPeriod')?.addEventListener('change', event => {
    historySettlementId = event.target.value;
    render();
  });
  if (btnLeave)   btnLeave.addEventListener('click',   () => bootstrap.Modal.getOrCreateInstance(document.getElementById('leaveModal')).show());
  if (btnPayment) btnPayment.addEventListener('click', () => {
    editingPaymentId = null;
    document.getElementById('paymentForm').reset();
    document.getElementById('payMethod').value = (empData.temporaryEmployee || empData.dailySalaryEnabled) ? 'Day Sale Cash' : 'Online';
    document.getElementById('paymentModalTitle').textContent = 'Record Salary Payment';
    document.getElementById('btnSavePayment').innerHTML = '<i class="bi bi-check-lg me-1"></i>Save Payment';
    bootstrap.Modal.getOrCreateInstance(document.getElementById('paymentModal')).show();
  });
  if (btnPetta)   btnPetta.addEventListener('click',   () => {
    document.getElementById('pettaForm').reset();
    document.getElementById('pettaDate').value = new Date().toISOString().split('T')[0];
    bootstrap.Modal.getOrCreateInstance(document.getElementById('pettaModal')).show();
  });
  const btnSalaryRevision = document.getElementById('btnAddSalaryRevision');
  if (btnSalaryRevision) btnSalaryRevision.addEventListener('click', () => {
    document.getElementById('salaryRevisionForm').reset();
    document.getElementById('salaryRevisionDate').value = new Date().toISOString().split('T')[0];
    bootstrap.Modal.getOrCreateInstance(document.getElementById('salaryRevisionModal')).show();
  });

  const pettaBody = document.getElementById('pettaBody');
  if (pettaBody) pettaBody.innerHTML = renderPettaRows(visiblePetta);
}

function renderLeaveRows(leaves = empLeaves) {
  leaves = leaves.filter(leave => !leave.isRestaurantHoliday);
  if (!leaves.length) return `<tr><td colspan="5" class="text-center text-muted py-3">No leave records</td></tr>`;
  const now = new Date();
  return leaves.map(l => {
    const span = leaveSpan(l);
    const days = (span.fraction === 0.5 ? 0.5 : ((span.end - span.start) / 86400000) + 1).toFixed(1);
    const active = new Date(l.startDateTime) <= now && (!l.endDateTime || now <= new Date(l.endDateTime));
    return `<tr class="${active ? 'table-info' : ''}">
      <td data-label="From">${formatDateTime(l.startDateTime)}</td>
      <td data-label="To">${l.endDateTime ? formatDateTime(l.endDateTime) : '<span class="badge bg-warning-subtle text-warning border border-warning-subtle">Ongoing</span>'}</td>
      <td data-label="Duration"><span class="badge bg-secondary-subtle text-secondary border">${days} day(s)</span>${active ? ' <span class="badge bg-primary ms-1">On Leave</span>' : ''}</td>
      <td data-label="Remarks">${l.isRestaurantHoliday ? String(l.remarks || '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])) : (l.remarks || '—')}</td>
      <td data-label="Actions">${l.isRestaurantHoliday ? '<span class="badge bg-secondary-subtle text-secondary">Restaurant holiday · Unpaid</span>' : `${!l.endDateTime ? `<button class="btn btn-sm btn-outline-success btn-action" onclick="closeLeave('${l.id}')" title="Record return"><i class="bi bi-person-check me-1"></i>Return</button>` : ''}<button class="btn btn-sm btn-outline-danger btn-action" onclick="deleteLeave('${l.id}')"><i class="bi bi-trash"></i></button>`}</td>
    </tr>`;
  }).join('');
}

function renderPaymentsRows(payments) {
  if (!payments || !payments.length) return `<tr><td colspan="6" class="text-center text-muted py-3">No payments recorded</td></tr>`;
  const latestFirst = [...payments].sort((first, second) =>
    String(second.paymentDate || '').localeCompare(String(first.paymentDate || '')) ||
    String(second.createdAt || '').localeCompare(String(first.createdAt || '')));
  return latestFirst.map(p => `
    <tr>
      <td data-label="Date">${formatDate(p.paymentDate)}</td>
      <td data-label="Amount" class="fw-semibold text-success">${formatCurrency(p.amount)}</td>
      <td data-label="Paid from"><span class="badge ${p.paymentMethod === 'Online' ? 'bg-primary-subtle text-primary' : 'bg-success-subtle text-success'}">${p.amount === 0 && p.settlementEnd ? 'No payment · Period closed' : (p.paymentSource || (p.paymentMethod === 'Online' ? 'Online' : 'Cash In Hand'))}</span></td>
      <td data-label="Remarks">${p.remarks || '—'}${p.bonusAmount ? `<div class="text-success small">Bonus awarded: ${formatCurrency(p.bonusAmount)} (included in earnings)</div>` : ''}</td>
      <td data-label="Recorded by" class="text-muted small">${p.createdBy || '—'}</td>
      <td data-label="Actions" class="text-nowrap">${canAccess('employees', 'payments') && !(p.amount === 0 && p.settlementEnd) ? `<button class="btn btn-sm btn-outline-primary btn-action me-1" onclick="editPayment('${p.id}')" title="Edit payment"><i class="bi bi-pencil"></i></button>` : ''}<button class="btn btn-sm btn-outline-danger btn-action" onclick="deletePayment('${p.id}')"><i class="bi bi-trash"></i></button></td>
    </tr>
  `).join('');
}

function renderPettaRows(records) {
  if (!records || !records.length) return `<tr><td colspan="5" class="text-center text-muted py-3">No petta history</td></tr>`;
  return records.map(p => {
    const canDelete = isSuperUser() || p.createdBy === currentUser.displayName;
    return `
    <tr>
      <td data-label="Effective date">${formatDate(p.effectiveDate)}</td>
      <td data-label="Petta amount" class="fw-semibold text-warning">${formatCurrency(p.amount)}</td>
      <td data-label="Remarks">${p.remarks || '—'}</td>
      <td data-label="Recorded by" class="text-muted small">${p.createdBy || '—'}</td>
      <td data-label="Actions">${canDelete ? `<button class="btn btn-sm btn-outline-danger btn-action" onclick="deletePetta('${p.id}')"><i class="bi bi-trash"></i></button>` : ''}</td>
    </tr>
  `;
  }).join('');
}

function renderSalaryHistoryRows(records) {
  if (!records || !records.length) return `<tr><td colspan="5" class="text-center text-muted py-3">No revisions; the recorded per day salary applies from the start date</td></tr>`;
  return records.map(record => `
    <tr>
      <td data-label="Effective date">${formatDate(record.effectiveDate)}</td>
      <td data-label="Salary / day" class="fw-semibold text-success">${formatCurrency(record.amount)}</td>
      <td data-label="Remarks">${record.remarks || '—'}</td>
      <td data-label="Recorded by" class="text-muted small">${record.createdBy || '—'}</td>
      <td data-label="Actions">${isSuperUser() ? `<button class="btn btn-sm btn-outline-danger btn-action" onclick="deleteSalaryRevision('${record.id}')"><i class="bi bi-trash"></i></button>` : ''}</td>
    </tr>
  `).join('');
}

function renderPeriodRows(periods) {
  if (!periods || !periods.length) {
    return `<tr><td colspan="8" class="text-center text-muted py-3">No calculated periods yet</td></tr>`;
  }

  return periods.map((p) => {
    const isAdvance = p.closing < 0;
    const closeColor = isAdvance ? 'warning' : (p.closing > 0 ? 'danger' : 'success');
    const closeLabel = isAdvance ? 'Advance' : (p.closing > 0 ? 'Pending' : 'Settled');
    return `
      <tr>
        <td data-label="Period">${formatDate(dateKey(p.start))} - ${formatDate(dateKey(p.end))}</td>
        <td data-label="Salary / day" class="fw-semibold">${formatCurrency(p.perDay ?? empData.perDaySalary)}</td>
        <td data-label="Petta / day" class="text-warning fw-semibold">${formatCurrency(p.petta)}</td>
        <td data-label="Days worked">${p.workedDays.toFixed(1)} / ${p.totalDays.toFixed(1)}</td>
        <td data-label="Earned" class="text-success fw-semibold">${formatCurrency(p.earned)}</td>
        <td data-label="Paid" class="text-info fw-semibold">${formatCurrency(p.paid)}</td>
        <td data-label="Opening">${formatCurrency(p.opening)}</td>
        <td data-label="Closing"><span class="badge bg-${closeColor}-subtle text-${closeColor} border border-${closeColor}-subtle">${formatCurrency(Math.abs(p.closing))} ${closeLabel}</span></td>
      </tr>
    `;
  }).join('');
}

function formatDateTime(str) {
  if (!str) return '—';
  try {
    return new Date(str).toLocaleString('en-IN', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
  } catch (_) { return str; }
}

/* ── Modals ── */
function setupModals() {
  const temporaryToggle = document.getElementById('editTemporary');
  const perDayInput = document.getElementById('editPerDay');
  const pettaInput = document.getElementById('editPetta');
  temporaryToggle.addEventListener('change', () => {
    const temporary = temporaryToggle.checked;
    perDayInput.disabled = temporary;
    pettaInput.disabled = temporary;
    if (temporary) { perDayInput.value = ''; pettaInput.value = ''; }
  });
  document.getElementById('btnSaveLeave').addEventListener('click', saveLeave);
  document.getElementById('returnLeaveForm').addEventListener('submit', event => {
    event.preventDefault();
    saveLeaveReturn();
  });
  document.getElementById('btnSavePayment').addEventListener('click', savePayment);
  document.getElementById('btnSaveEdit').addEventListener('click', saveEdit);
  document.getElementById('btnSavePetta').addEventListener('click', savePetta);
  document.getElementById('btnSaveSalaryRevision').addEventListener('click', saveSalaryRevision);
  document.getElementById('settlementStart').addEventListener('change', updateSettlementPreview);
  document.getElementById('settlementEnd').addEventListener('change', updateSettlementPreview);
  document.getElementById('settlementBonus').addEventListener('input', updateSettlementPreview);
  document.getElementById('settlementAction')?.addEventListener('change', updateSettlementPreview);
  document.getElementById('settlementAddAsExpense').addEventListener('change', () => {
    const enabled = document.getElementById('settlementAddAsExpense').checked;
    document.getElementById('settlementExpenseTypeWrap').hidden = !enabled;
    document.getElementById('settlementExpenseType').required = enabled;
  });
  document.getElementById('settlementForm').addEventListener('submit', event => {
    event.preventDefault();
    saveSalarySettlement();
  });
  document.getElementById('leaveStartDate').addEventListener('change', syncLeaveDateFields);
  document.getElementById('leaveHalfDay').addEventListener('change', syncLeaveDateFields);
  document.getElementById('leaveModal').addEventListener('show.bs.modal', () => {
    const now = new Date();
    document.getElementById('leaveStartDate').value = dateKey(now);
    document.getElementById('leaveEndDate').value = '';
    document.getElementById('leaveHalfDay').checked = false;
    syncLeaveDateFields();
  });
  const expenseToggle = document.getElementById('payAddAsExpense');
  expenseToggle.addEventListener('change', togglePaymentExpenseType);
  populatePaymentExpenseTypes();
  togglePaymentExpenseType();

  // Default date for payment modal
  document.getElementById('paymentModal').addEventListener('show.bs.modal', () => {
    const now = new Date();
    const currentDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const paymentDate = document.getElementById('payDate');
    paymentDate.max = currentDate;
    if (!editingPaymentId) {
      paymentDate.value = currentDate;
      paymentDate.disabled = !isSuperUser();
      document.getElementById('payMethod').value = (empData.temporaryEmployee || empData.dailySalaryEnabled) ? 'Day Sale Cash' : 'Online';
      expenseToggle.checked = !!empData.temporaryEmployee;
      expenseToggle.disabled = !!empData.temporaryEmployee;
      document.getElementById('payAddAsExpense').closest('.col-12').hidden = false;
      document.getElementById('payExpenseTypeWrap').hidden = false;
      togglePaymentExpenseType();
      expenseToggle.closest('.form-check')?.querySelector('label span')?.replaceChildren(document.createTextNode(empData.temporaryEmployee
        ? ' — Temporary employee payments are always recorded as expenses for the selected shift'
        : ' — Record this payment as an expense entry'));
    } else {
      document.getElementById('payAddAsExpense').closest('.col-12').hidden = true;
      document.getElementById('payExpenseTypeWrap').hidden = true;
    }
    // Pre-fill today's date automatically for daily-pay employees
    if (empData.dailySalaryEnabled && !editingPaymentId) {
      document.getElementById('payDate').value = currentDate;
      const amountEl = document.getElementById('payAmount');
      if (!amountEl.value) amountEl.value = empData.perDaySalary || '';
    }
  });
  document.getElementById('paymentModal').addEventListener('hidden.bs.modal', () => {
    editingPaymentId = null;
    document.getElementById('payDate').disabled = false;
    document.getElementById('paymentModalTitle').textContent = 'Record Salary Payment';
    document.getElementById('btnSavePayment').innerHTML = '<i class="bi bi-check-lg me-1"></i>Save Payment';
    document.getElementById('payAddAsExpense').closest('.col-12').hidden = false;
    document.getElementById('payExpenseTypeWrap').hidden = false;
  });
}

function canSettleSalary() {
  // Other users only receive today's payments, which is not enough to settle historical balances.
  return isSuperUser() && canAccess('employees', 'payments') &&
    !!empData;
}

function salarySettlement(startKey, endKey, bonusAmount = 0, action = 'carry') {
  if (!canSettleSalary()) throw new Error('Period settlement is available to superusers only.');
  if (!['carry', 'pay'].includes(action)) throw new Error('Choose a valid settlement action.');
  if (!Number.isFinite(bonusAmount) || bonusAmount < 0 || Math.abs(bonusAmount * 100 - Math.round(bonusAmount * 100)) > 0.000001) {
    throw new Error('Bonus must be a non-negative amount with up to two decimal places.');
  }
  const dailyPay = !!(empData.temporaryEmployee || empData.dailySalaryEnabled);
  const validDate = key => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const date = parseDateOnly(key);
    return date && dateKey(date) === key;
  };
  if (!validDate(startKey) || !validDate(endKey)) throw new Error('Select valid start and closing dates.');
  if (startKey > endKey) throw new Error('Closing date must be on or after the period start.');
  if (startKey < String(empData.startDate).slice(0, 10)) throw new Error('Period cannot start before employment.');
  if (endKey > dateKey(new Date())) throw new Error('Closing date cannot be in the future.');
  const latest = employeeSettlements().at(-1);
  if (latest && startKey <= latest.settlementEnd) throw new Error('Choose a period after the last settlement closing date.');
  const salary = calcSalary(parseDateOnly(startKey), parseDateOnly(endKey));
  const round = amount => Math.round((amount + Number.EPSILON) * 100) / 100;
  return {
    startKey, endKey, action: dailyPay ? 'carry' : action,
    opening: round(salary.periods[0]?.opening || 0),
    workedDays: salary.workedDays,
    earned: round(salary.earnedSalary),
    bonusAmount,
    paid: round(salary.totalPaid),
    balance: round(salary.balance),
    paymentDue: dailyPay ? bonusAmount : round((action === 'pay' ? Math.max(0, salary.balance) : 0) + bonusAmount)
  };
}

function openSalarySettlement() {
  if (!canSettleSalary()) return;
  document.getElementById('settlementForm').reset();
  const dailyPay = !!(empData.temporaryEmployee || empData.dailySalaryEnabled);
  const action = document.getElementById('settlementAction');
  if (action) { action.value = 'carry'; action.disabled = dailyPay; }
  document.getElementById('settlementBonus').disabled = false;
  const today = dateKey(new Date());
  const start = document.getElementById('settlementStart');
  const end = document.getElementById('settlementEnd');
  start.min = String(empData.startDate).slice(0, 10);
  const latest = employeeSettlements().at(-1);
  if (latest) start.min = dateKey(addDays(parseDateOnly(latest.settlementEnd), 1));
  start.max = end.max = today;
  const defaultStart = dateKey(getDefaultCalculationDates().start);
  start.value = defaultStart > start.min ? defaultStart : start.min;
  end.value = latest ? today : dateKey(getDefaultCalculationDates().end);
  const expenseType = document.getElementById('settlementExpenseType');
  expenseType.innerHTML = document.getElementById('payExpenseType').innerHTML;
  expenseType.required = false;
  document.getElementById('settlementExpenseTypeWrap').hidden = true;
  updateSettlementPreview();
  bootstrap.Modal.getOrCreateInstance(document.getElementById('settlementModal')).show();
}

function updateSettlementPreview() {
  const start = document.getElementById('settlementStart');
  const end = document.getElementById('settlementEnd');
  end.min = start.value || start.min;
  const preview = document.getElementById('settlementPreview');
  const button = document.getElementById('btnSaveSettlement');
  button.disabled = true;
  try {
    const settlement = salarySettlement(start.value, end.value, Number(document.getElementById('settlementBonus').value), document.getElementById('settlementAction')?.value || 'carry');
    const needsPayment = settlement.paymentDue > 0;
    const expenseToggle = document.getElementById('settlementAddAsExpense');
    const expenseType = document.getElementById('settlementExpenseType');
    const expenseTypeWrap = document.getElementById('settlementExpenseTypeWrap');
    if (expenseToggle) expenseToggle.disabled = !needsPayment;
    if (expenseType) {
      expenseType.disabled = !needsPayment;
      expenseType.required = needsPayment && !!expenseToggle?.checked;
    }
    if (expenseTypeWrap) expenseTypeWrap.hidden = !needsPayment || !expenseToggle?.checked;
    const rows = [
      ['Opening pending / advance', settlement.opening],
      [`Salary earned (${settlement.workedDays} days worked, after petta)`, settlement.earned],
      ['Settlement bonus (additional payout)', settlement.bonusAmount],
      ['Already paid in this period', settlement.paid],
      [settlement.balance < 0 ? 'Salary advance carried forward (unchanged by bonus)' : (settlement.action === 'carry' ? 'Unpaid salary carried forward' : 'Salary payment due (excluding bonus)'), Math.abs(settlement.balance)],
      ['Total settlement payment due (including bonus)', settlement.paymentDue]
    ];
    preview.innerHTML = rows.map(([label, amount]) => `<div class="d-flex justify-content-between gap-3 border-bottom py-2"><span>${label}</span><strong>${formatCurrency(amount)}</strong></div>`).join('') +
      (!needsPayment ? '<div class="text-muted small mt-2">Close this period without another salary payment. Unpaid pending salary or advance carries into the latest period. Daily-pay staff remain settled.</div>' : '');
    button.innerHTML = !needsPayment ? '<i class="bi bi-check2-circle me-1"></i>Close Period Without Payment' : '<i class="bi bi-check2-circle me-1"></i>Record Settlement Payment';
    button.disabled = savingSettlement;
  } catch (err) {
    preview.textContent = err.message;
  }
}

async function saveSalarySettlement() {
  if (savingSettlement || !canSettleSalary()) return;
  const form = document.getElementById('settlementForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  let selected;
  try {
    selected = salarySettlement(document.getElementById('settlementStart').value, document.getElementById('settlementEnd').value, Number(document.getElementById('settlementBonus').value), document.getElementById('settlementAction')?.value || 'carry');
  } catch (err) {
    showNotification(err.message, 'danger');
    return;
  }
  savingSettlement = true;
  const button = document.getElementById('btnSaveSettlement');
  button.disabled = true;
  button.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  // Capture form values before refreshing the latest balances.
  const note = document.getElementById('settlementRemarks').value.trim();
  const paymentSource = document.getElementById('settlementPaymentMethod').value;
  const addAsExpense = document.getElementById('settlementAddAsExpense').checked;
  const expenseTypeId = document.getElementById('settlementExpenseType').value;
  try {
    [empData, empLeaves, empPayments, empPettaHistory, empSalaryHistory] = await Promise.all([
      api('GET', `/employees/${empId}`), api('GET', `/leaves?employeeId=${empId}`),
      api('GET', `/payments?employeeId=${empId}`), api('GET', `/petta?employeeId=${empId}`),
      api('GET', `/salary-history?employeeId=${empId}`)
    ]);
    const fresh = salarySettlement(selected.startKey, selected.endKey, selected.bonusAmount, selected.action);
    if (JSON.stringify(fresh) !== JSON.stringify(selected)) {
      showNotification('Salary data changed. Review the updated settlement before saving again.', 'warning');
      return;
    }
    await api('POST', '/payments', {
      employeeId: empId,
      employeeName: empData.name,
      paymentDate: selected.endKey,
      settlementStart: selected.startKey,
      settlementEnd: selected.endKey,
      amount: selected.paymentDue,
      bonusAmount: selected.bonusAmount,
      paymentMethod: paymentSource === 'Online' ? 'Online' : 'Cash',
      paymentSource,
      remarks: `Salary settlement: ${selected.startKey} to ${selected.endKey} (includes opening pending/advance)${note ? ' — ' + note : ''}`,
      addAsExpense: selected.paymentDue > 0 && addAsExpense,
      expenseTypeId
    });
    bootstrap.Modal.getInstance(document.getElementById('settlementModal')).hide();
    historySettlementId = null;
    showNotification((selected.paymentDue > 0 ? 'Settlement payment recorded through ' : 'Salary period closed without payment through ') + formatDate(selected.endKey) + '.');
    await loadAll();
  } catch (err) {
    showNotification('Settlement failed: ' + err.message, 'danger');
  } finally {
    savingSettlement = false;
    button.innerHTML = '<i class="bi bi-check2-circle me-1"></i>Record Settlement Payment';
    updateSettlementPreview();
  }
}

function populatePaymentExpenseTypes() {
  const select = document.getElementById('payExpenseType');
  if (!select) return;
  select.innerHTML = '<option value="">Select category type</option>' + expenseCategoryTypes
    .filter(type => type.status === 'Active')
    .map(type => `<option value="${type.id}">${type.name}</option>`).join('');
}

function togglePaymentExpenseType() {
  const toggle = document.getElementById('payAddAsExpense');
  const wrapper = document.getElementById('payExpenseTypeWrap');
  const select = document.getElementById('payExpenseType');
  const enabled = !!toggle?.checked;
  wrapper.style.display = enabled ? '' : 'none';
  select.required = enabled;
}

function syncLeaveDateFields() {
  const startDate = document.getElementById('leaveStartDate');
  const endDate = document.getElementById('leaveEndDate');
  const halfDay = document.getElementById('leaveHalfDay').checked;
  endDate.min = startDate.value;
  endDate.disabled = halfDay;
  if (halfDay) endDate.value = '';
}

function openEdit() {
  document.getElementById('editName').value        = empData.name;
  document.getElementById('editPhone').value       = empData.phone;
  document.getElementById('editAddress').value     = empData.address;
  document.getElementById('editStartDate').value   = empData.startDate;
  document.getElementById('editPerDay').value      = empData.perDaySalary;
  document.getElementById('editPetta').value       = empData.dailyPetta;
  document.getElementById('editStatus').value      = empData.status;
  document.getElementById('editOpeningBalance').value = empData.openingBalance || 0;
  document.getElementById('editDailyPay').checked  = !!empData.dailySalaryEnabled;
  document.getElementById('editTemporary').checked  = !!empData.temporaryEmployee;
  document.getElementById('editTemporary').dispatchEvent(new Event('change'));
  bootstrap.Modal.getOrCreateInstance(document.getElementById('editEmpModal')).show();
}

async function saveEdit() {
  const form = document.getElementById('editEmpForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const btn = document.getElementById('btnSaveEdit');
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    await api('PUT', `/employees/${empId}`, {
      name:               document.getElementById('editName').value.trim(),
      phone:              document.getElementById('editPhone').value.trim(),
      address:            document.getElementById('editAddress').value.trim(),
      startDate:          document.getElementById('editStartDate').value,
      perDaySalary:       parseFloat(document.getElementById('editPerDay').value) || 0,
      dailyPetta:         parseFloat(document.getElementById('editPetta').value) || 0,
      status:             document.getElementById('editStatus').value,
      dailySalaryEnabled: document.getElementById('editDailyPay').checked,
      temporaryEmployee:  document.getElementById('editTemporary').checked,
      openingBalance:     parseFloat(document.getElementById('editOpeningBalance').value) || 0
    });
    bootstrap.Modal.getInstance(document.getElementById('editEmpModal')).hide();
    showNotification('Employee updated.');
    await loadAll();
  } catch (err) {
    showNotification('Save failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Save';
  }
}

async function saveLeave() {
  const form = document.getElementById('leaveForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const startDate = document.getElementById('leaveStartDate').value;
  const endDate = document.getElementById('leaveEndDate').value;
  const halfDay = document.getElementById('leaveHalfDay').checked;
  const leaveStart = `${startDate}T00:00`;
  const leaveEnd = halfDay
    ? `${startDate}T12:00`
    : endDate ? `${dateKey(addDays(parseDateOnly(endDate), 1))}T00:00` : '';
  const btn = document.getElementById('btnSaveLeave');
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    await api('POST', '/leaves', {
      employeeId:    empId,
      employeeName:  empData.name,
      startDateTime: leaveStart,
      endDateTime:   leaveEnd,
      remarks:       document.getElementById('leaveRemarks').value.trim()
    });
    form.reset();
    bootstrap.Modal.getInstance(document.getElementById('leaveModal')).hide();
    showNotification('Leave added.');
    await loadAll();
  } catch (err) {
    showNotification('Save failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Save Leave';
  }
}

function editPayment(id) {
  if (!canAccess('employees', 'payments')) return;
  const payment = empPayments.find(item => item.id === id);
  if (!payment) return;
  editingPaymentId = payment.id;
  const form = document.getElementById('paymentForm');
  form.reset();
  document.getElementById('payDate').value = payment.paymentDate;
  document.getElementById('payDate').max = dateKey(new Date());
  document.getElementById('payDate').disabled = !isSuperUser() || !!(payment.settlementStart || payment.settlementEnd);
  document.getElementById('payAmount').value = payment.amount;
  document.getElementById('payMethod').value = payment.paymentSource || (payment.paymentMethod === 'Online' ? 'Online' : 'Cash In Hand');
  document.getElementById('payRemarks').value = payment.remarks || '';
  document.getElementById('paymentModalTitle').textContent = 'Edit Salary Payment';
  document.getElementById('btnSavePayment').innerHTML = '<i class="bi bi-check-lg me-1"></i>Update Payment';
  bootstrap.Modal.getOrCreateInstance(document.getElementById('paymentModal')).show();
}

async function savePayment() {
  const form = document.getElementById('paymentForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const paymentId = editingPaymentId;
  const btn = document.getElementById('btnSavePayment');
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    await api(paymentId ? 'PUT' : 'POST', paymentId ? `/payments/${paymentId}` : '/payments', {
      employeeId:   empId,
      employeeName: empData.name,
      paymentDate:  document.getElementById('payDate').value,
      amount:       parseFloat(document.getElementById('payAmount').value),
      paymentMethod: document.getElementById('payMethod').value === 'Online' ? 'Online' : 'Cash',
      paymentSource: document.getElementById('payMethod').value,
      remarks:      document.getElementById('payRemarks').value.trim(),
      ...(paymentId ? {} : {
        addAsExpense: document.getElementById('payAddAsExpense').checked,
        expenseTypeId: document.getElementById('payExpenseType').value
      })
    });
    form.reset();
    editingPaymentId = null;
    bootstrap.Modal.getInstance(document.getElementById('paymentModal')).hide();
    showNotification(paymentId ? 'Payment updated.' : 'Payment recorded.');
    await loadAll();
  } catch (err) {
    showNotification((paymentId ? 'Update' : 'Save') + ' failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false;
    btn.innerHTML = editingPaymentId ? '<i class="bi bi-check-lg me-1"></i>Update Payment' : '<i class="bi bi-check-lg me-1"></i>Save Payment';
  }
}

async function savePetta() {
  const form = document.getElementById('pettaForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const btn = document.getElementById('btnSavePetta');
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    await api('POST', '/petta', {
      employeeId: empId,
      employeeName: empData.name,
      effectiveDate: document.getElementById('pettaDate').value,
      amount: parseFloat(document.getElementById('pettaAmount').value),
      remarks: document.getElementById('pettaRemarks').value.trim()
    });
    form.reset();
    bootstrap.Modal.getInstance(document.getElementById('pettaModal')).hide();
    showNotification('Petta record added.');
    await loadAll();
  } catch (err) {
    showNotification('Save failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Save Petta';
  }
}

async function saveSalaryRevision() {
  const form = document.getElementById('salaryRevisionForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const btn = document.getElementById('btnSaveSalaryRevision');
  const amount = parseFloat(document.getElementById('salaryRevisionAmount').value);
  const effectiveDate = document.getElementById('salaryRevisionDate').value;
  const remarks = document.getElementById('salaryRevisionRemarks').value.trim();
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    // The employee record keeps the current rate; the PUT seeds the earlier rate on the timeline.
    await api('PUT', `/employees/${empId}`, {
      perDaySalary: amount,
      salaryEffectiveDate: effectiveDate,
      salaryRevisionRemarks: remarks
    });
    form.reset();
    bootstrap.Modal.getInstance(document.getElementById('salaryRevisionModal')).hide();
    showNotification('Salary revision saved.');
    await loadAll();
  } catch (err) {
    showNotification('Save failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Save Revision';
  }
}

async function deleteSalaryRevision(id) {
  if (!confirm('Delete this salary revision? Earlier days will fall back to the previous rate.')) return;
  try {
    await api('DELETE', `/salary-history/${id}`);
    showNotification('Salary revision deleted.');
    await loadAll();
  } catch (err) {
    showNotification('Delete failed: ' + err.message, 'danger');
  }
}

async function deleteLeave(id) {
  if (!confirm('Delete this leave record?')) return;
  try {
    await api('DELETE', `/leaves/${id}`);
    showNotification('Leave deleted.');
    await loadAll();
  } catch (err) {
    showNotification('Delete failed: ' + err.message, 'danger');
  }
}

function closeLeave(id) {
  const leave = empLeaves.find(record => record.id === id);
  if (!leave || leave.endDateTime) return;
  returningLeaveId = id;
  const input = document.getElementById('leaveReturnDate');
  document.getElementById('returnLeaveForm').reset();
  input.min = dateKey(addDays(parseDateOnly(leave.startDateTime), 1));
  const today = dateKey(new Date());
  input.value = today >= input.min ? today : '';
  bootstrap.Modal.getOrCreateInstance(document.getElementById('returnLeaveModal')).show();
}

async function saveLeaveReturn() {
  const form = document.getElementById('returnLeaveForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  if (!returningLeaveId) return;
  const endDateTime = `${document.getElementById('leaveReturnDate').value}T00:00`;
  const btn = document.getElementById('btnSaveReturnLeave');
  btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm me-1"></span>Saving…';
  try {
    await api('PUT', `/leaves/${returningLeaveId}`, { endDateTime });
    bootstrap.Modal.getInstance(document.getElementById('returnLeaveModal')).hide();
    returningLeaveId = null;
    showNotification('Leave closed with return date.');
    await loadAll();
  } catch (err) {
    showNotification('Update failed: ' + err.message, 'danger');
  } finally {
    btn.disabled = false; btn.innerHTML = '<i class="bi bi-person-check me-1"></i>Record Return';
  }
}

async function deletePayment(id) {
  if (!confirm('Delete this payment record?')) return;
  try {
    await api('DELETE', `/payments/${id}`);
    showNotification('Payment deleted.');
    await loadAll();
  } catch (err) {
    showNotification('Delete failed: ' + err.message, 'danger');
  }
}

async function deletePetta(id) {
  if (!confirm('Delete this petta record?')) return;
  try {
    await api('DELETE', `/petta/${id}`);
    showNotification('Petta record deleted.');
    await loadAll();
  } catch (err) {
    showNotification('Delete failed: ' + err.message, 'danger');
  }
}
