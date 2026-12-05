/* eventOrders.js — advance-booked event orders on the Sales Capture page */

let eventOrders = [];
let editingEventOrderId = null;
let payingEventOrderId = null;
let eventBillDataUrl = '';

function escapeEventHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

const eventToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const eventAmount = value => Math.round((parseFloat(value) || 0) * 100) / 100;

async function compressBillImage(file) {
  if (!file.type.startsWith('image/')) throw new Error('Please choose an image file.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('Unable to read the image.'));
      image.src = url;
    });
    // Phone photos are large; 1600px JPEG keeps bills readable at a few hundred KB.
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function eventStatusBadge(order) {
  const status = { Booked: 'primary', Delivered: 'success', Cancelled: 'secondary' }[order.status] || 'secondary';
  const payment = { Paid: 'success', 'Partially paid': 'warning', Unpaid: 'danger' }[order.paymentStatus] || 'secondary';
  const paymentBadge = order.status === 'Cancelled' ? '' : `<span class="badge bg-${payment}-subtle text-${payment}-emphasis border border-${payment}-subtle ms-1">${escapeEventHtml(order.paymentStatus)}</span>`;
  return `<span class="badge bg-${status}-subtle text-${status}-emphasis border border-${status}-subtle">${escapeEventHtml(order.status)}</span>${paymentBadge}`;
}

function eventPaymentLines(order) {
  return order.payments.map(payment => {
    const remove = isSuperUser() && !order.completed ? ` <button type="button" class="btn btn-link btn-sm p-0 text-danger" data-event-action="delete-payment" data-order-id="${escapeEventHtml(order.id)}" data-payment-id="${escapeEventHtml(payment.id)}" title="Delete payment" aria-label="Delete payment"><i class="bi bi-x-circle"></i></button>` : '';
    return `<div class="small text-muted">${escapeEventHtml(payment.kind)} ${formatCurrency(payment.amount)} · ${escapeEventHtml(payment.mode)} · ${formatDate(payment.date)}${remove}</div>`;
  }).join('');
}

function eventOrderActions(order) {
  const id = escapeEventHtml(order.id);
  const actions = [];
  if (order.hasBill) actions.push(`<a class="btn btn-sm btn-outline-secondary" href="/api/event-orders/${encodeURIComponent(order.id)}/bill" target="_blank" rel="noopener" title="View bill"><i class="bi bi-image"></i></a>`);
  if (order.status !== 'Cancelled' && order.balance > 0) actions.push(`<button type="button" class="btn btn-sm btn-outline-success" data-event-action="pay" data-order-id="${id}"><i class="bi bi-cash-coin me-1"></i>Payment</button>`);
  if (order.status === 'Booked') actions.push(`<button type="button" class="btn btn-sm btn-outline-primary" data-event-action="deliver" data-order-id="${id}"><i class="bi bi-truck me-1"></i>Delivered</button>`);
  if (order.status !== 'Cancelled') actions.push(`<button type="button" class="btn btn-sm btn-outline-secondary" data-event-action="edit" data-order-id="${id}" title="Edit order"><i class="bi bi-pencil"></i></button>`);
  if (isSuperUser()) {
    actions.push(order.status === 'Cancelled'
      ? `<button type="button" class="btn btn-sm btn-outline-secondary" data-event-action="reopen" data-order-id="${id}">Reopen</button>`
      : `<button type="button" class="btn btn-sm btn-outline-warning" data-event-action="cancel" data-order-id="${id}">Cancel</button>`);
    if (!order.completed) actions.push(`<button type="button" class="btn btn-sm btn-outline-danger" data-event-action="delete" data-order-id="${id}" title="Delete order"><i class="bi bi-trash"></i></button>`);
  }
  return `<div class="d-flex flex-wrap gap-1">${actions.join('')}</div>`;
}

function renderEventOrders() {
  const body = document.getElementById('eventOrdersBody');
  if (!body) return;
  if (!eventOrders.length) {
    body.innerHTML = '<tr><td colspan="8" class="text-center text-muted py-3">No event orders.</td></tr>';
    return;
  }
  const today = eventToday();
  body.innerHTML = eventOrders.map(order => {
    const dueBadge = order.status === 'Booked' && order.eventDate === today ? ' <span class="badge bg-danger">Today</span>' : '';
    return `<tr>
      <td data-label="Event date" class="fw-semibold">${formatDate(order.eventDate)}${dueBadge}</td>
      <td data-label="Delivery time">${escapeEventHtml(order.deliveryTime)}</td>
      <td data-label="Customer"><div class="fw-semibold">${escapeEventHtml(order.customerName)}</div>${order.phone ? `<div class="small text-muted">${escapeEventHtml(order.phone)}</div>` : ''}${order.description ? `<div class="small text-muted">${escapeEventHtml(order.description)}</div>` : ''}</td>
      <td data-label="Order amount" class="text-end">${formatCurrency(order.orderAmount)}</td>
      <td data-label="Paid" class="text-end"><div>${formatCurrency(order.paid)}</div>${eventPaymentLines(order)}</td>
      <td data-label="Balance" class="text-end fw-semibold ${order.balance > 0 ? 'text-danger' : 'text-success'}">${formatCurrency(order.balance)}</td>
      <td data-label="Status">${eventStatusBadge(order)}</td>
      <td data-label="Actions">${eventOrderActions(order)}</td>
    </tr>`;
  }).join('');
}

async function loadEventOrders() {
  const body = document.getElementById('eventOrdersBody');
  if (!body) return;
  const view = document.getElementById('eventOrdersView')?.value || 'open';
  try {
    eventOrders = await api('GET', `/event-orders?view=${encodeURIComponent(view)}`);
    renderEventOrders();
  } catch (error) {
    body.innerHTML = `<tr><td colspan="8" class="text-center text-danger py-3">${escapeEventHtml(error.message)}</td></tr>`;
  }
}

function resetEventBillPreview() {
  eventBillDataUrl = '';
  const preview = document.getElementById('eventBillPreview');
  preview.hidden = true;
  preview.removeAttribute('src');
  document.getElementById('eventBillImage').value = '';
}

function openEventOrderModal(order = null) {
  editingEventOrderId = order?.id || null;
  const today = eventToday();
  document.getElementById('eventOrderForm').reset();
  resetEventBillPreview();
  document.getElementById('eventOrderModalTitle').textContent = order ? 'Edit event order' : 'New event order';
  document.getElementById('eventCustomer').value = order?.customerName || '';
  document.getElementById('eventPhone').value = order?.phone || '';
  document.getElementById('eventDate').value = order?.eventDate || '';
  document.getElementById('eventDeliveryTime').value = order?.deliveryTime || '';
  document.getElementById('eventOrderAmount').value = order?.orderAmount || '';
  document.getElementById('eventDescription').value = order?.description || '';
  document.getElementById('eventAdvanceSection').hidden = !!order;
  const advanceDate = document.getElementById('eventAdvanceDate');
  advanceDate.value = today;
  advanceDate.max = today;
  advanceDate.disabled = !isSuperUser();
  document.getElementById('eventBillLabel').textContent = order?.hasBill ? 'Replace bill image (optional)' : 'Bill image';
  bootstrap.Modal.getOrCreateInstance(document.getElementById('eventOrderModal')).show();
}

async function saveEventOrder() {
  const form = document.getElementById('eventOrderForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const body = {
    customerName: document.getElementById('eventCustomer').value.trim(),
    phone: document.getElementById('eventPhone').value.trim(),
    eventDate: document.getElementById('eventDate').value,
    deliveryTime: document.getElementById('eventDeliveryTime').value,
    orderAmount: eventAmount(document.getElementById('eventOrderAmount').value),
    description: document.getElementById('eventDescription').value.trim()
  };
  if (eventBillDataUrl) body.billImage = eventBillDataUrl;
  if (!editingEventOrderId) {
    const advance = eventAmount(document.getElementById('eventAdvanceAmount').value);
    if (advance > body.orderAmount) return showNotification('Advance cannot be more than the order amount.', 'warning');
    if (advance > 0) body.advance = { amount: advance, mode: document.getElementById('eventAdvanceMode').value, date: document.getElementById('eventAdvanceDate').value };
  }
  const button = document.getElementById('btnSaveEventOrder');
  button.disabled = true;
  try {
    await api(editingEventOrderId ? 'PUT' : 'POST', editingEventOrderId ? `/event-orders/${encodeURIComponent(editingEventOrderId)}` : '/event-orders', body);
    bootstrap.Modal.getInstance(document.getElementById('eventOrderModal'))?.hide();
    showNotification('Event order saved.');
    await loadEventOrders();
  } catch (error) {
    showNotification('Save failed: ' + error.message, 'danger');
  } finally {
    button.disabled = false;
  }
}

function openEventPaymentModal(order) {
  payingEventOrderId = order.id;
  const today = eventToday();
  document.getElementById('eventPaymentForm').reset();
  document.getElementById('eventPaymentSummary').textContent = `${order.customerName} · Order ${formatCurrency(order.orderAmount)} · Paid ${formatCurrency(order.paid)} · Balance ${formatCurrency(order.balance)}`;
  const amount = document.getElementById('eventPaymentAmount');
  amount.value = order.balance;
  amount.max = order.balance;
  const date = document.getElementById('eventPaymentDate');
  date.value = today;
  date.max = today;
  date.disabled = !isSuperUser();
  bootstrap.Modal.getOrCreateInstance(document.getElementById('eventPaymentModal')).show();
}

async function saveEventPayment() {
  const form = document.getElementById('eventPaymentForm');
  if (!form.checkValidity()) { form.reportValidity(); return; }
  const button = document.getElementById('btnSaveEventPayment');
  button.disabled = true;
  try {
    await api('POST', `/event-orders/${encodeURIComponent(payingEventOrderId)}/payments`, {
      amount: eventAmount(document.getElementById('eventPaymentAmount').value),
      mode: document.getElementById('eventPaymentMode').value,
      date: document.getElementById('eventPaymentDate').value,
      remarks: document.getElementById('eventPaymentRemarks').value.trim()
    });
    bootstrap.Modal.getInstance(document.getElementById('eventPaymentModal'))?.hide();
    showNotification('Payment recorded.');
    await loadEventOrders();
  } catch (error) {
    showNotification('Payment failed: ' + error.message, 'danger');
  } finally {
    button.disabled = false;
  }
}

async function handleEventOrderAction(button) {
  const order = eventOrders.find(item => item.id === button.dataset.orderId);
  if (!order) return;
  const action = button.dataset.eventAction;
  if (action === 'edit') return openEventOrderModal(order);
  if (action === 'pay') return openEventPaymentModal(order);
  const confirmations = {
    deliver: `Mark the order for ${order.customerName} as delivered?`,
    cancel: `Cancel the order for ${order.customerName}? It will be removed from sales.`,
    reopen: `Reopen the order for ${order.customerName}?`,
    delete: `Delete the order for ${order.customerName} with all its payments and bill image? This cannot be undone.`,
    'delete-payment': 'Delete this payment?'
  };
  if (!confirm(confirmations[action])) return;
  try {
    const id = encodeURIComponent(order.id);
    if (action === 'delete') await api('DELETE', `/event-orders/${id}`);
    else if (action === 'delete-payment') await api('DELETE', `/event-orders/${id}/payments/${encodeURIComponent(button.dataset.paymentId)}`);
    else await api('PATCH', `/event-orders/${id}/status`, { status: { deliver: 'Delivered', cancel: 'Cancelled', reopen: 'Booked' }[action] });
    await loadEventOrders();
  } catch (error) {
    showNotification('Action failed: ' + error.message, 'danger');
  }
}

function initEventOrders() {
  if (!document.getElementById('eventOrdersPanel')) return;
  document.getElementById('btnNewEventOrder').addEventListener('click', () => openEventOrderModal());
  document.getElementById('eventOrdersView').addEventListener('change', loadEventOrders);
  document.getElementById('btnSaveEventOrder').addEventListener('click', saveEventOrder);
  document.getElementById('btnSaveEventPayment').addEventListener('click', saveEventPayment);
  document.getElementById('eventOrdersBody').addEventListener('click', event => {
    const button = event.target.closest('[data-event-action]');
    if (button) handleEventOrderAction(button);
  });
  document.getElementById('eventBillImage').addEventListener('change', async event => {
    const file = event.target.files?.[0];
    if (!file) { resetEventBillPreview(); return; }
    try {
      eventBillDataUrl = await compressBillImage(file);
      const preview = document.getElementById('eventBillPreview');
      preview.src = eventBillDataUrl;
      preview.hidden = false;
    } catch (error) {
      resetEventBillPreview();
      showNotification(error.message, 'warning');
    }
  });
  loadEventOrders();
}
