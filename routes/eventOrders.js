const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { SHEETS, getAllRows, appendRow, updateRow, deleteRow, findRowById } = require('../services/googleSheets');
const { requireAuth, requireSuperUser } = require('../middleware/authMiddleware');
const { saveBillImage, deleteBillImage, billImagePath, billImageMime } = require('../services/billImages');

const C = { ID: 0, CUSTOMER: 1, PHONE: 2, EVENT_DATE: 3, DELIVERY_TIME: 4, ORDER_AMOUNT: 5, DESCRIPTION: 6, STATUS: 7, BILL_IMAGE: 8, CREATED_BY: 9, CREATED_AT: 10, UPDATED_BY: 11, UPDATED_AT: 12 };
const P = { ID: 0, ORDER_ID: 1, DATE: 2, AMOUNT: 3, MODE: 4, KIND: 5, REMARKS: 6, CREATED_BY: 7, CREATED_AT: 8 };
const STATUSES = ['Booked', 'Delivered', 'Cancelled'];
const MODES = ['Cash', 'Online'];

const localDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kolkata' }).format(new Date());
const round = value => Math.round(value * 100) / 100;
const text = (value, max) => String(value ?? '').trim().slice(0, max);
const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
const isTime = value => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const isAmount = value => typeof value === 'number' && Number.isFinite(value) && Math.abs(Math.round(value * 100) - value * 100) < 1e-6;

function canUseSales(user) {
  if (user?.role === 'superuser') return true;
  const sales = user?.permissions?.sales;
  return typeof sales === 'boolean' ? sales : !!sales?.enabled;
}

function requireSales(req, res, next) {
  if (!canUseSales(req.session.user)) return res.status(403).json({ success: false, message: 'Sales access is required.' });
  next();
}

function orderFromRow(row) {
  return {
    id: row[C.ID] || '', customerName: row[C.CUSTOMER] || '', phone: row[C.PHONE] || '',
    eventDate: row[C.EVENT_DATE] || '', deliveryTime: row[C.DELIVERY_TIME] || '',
    orderAmount: parseFloat(row[C.ORDER_AMOUNT]) || 0, description: row[C.DESCRIPTION] || '',
    status: STATUSES.includes(row[C.STATUS]) ? row[C.STATUS] : 'Booked', billImage: row[C.BILL_IMAGE] || '',
    createdBy: row[C.CREATED_BY] || '', createdAt: row[C.CREATED_AT] || '', updatedBy: row[C.UPDATED_BY] || '', updatedAt: row[C.UPDATED_AT] || ''
  };
}

function paymentFromRow(row) {
  return {
    id: row[P.ID] || '', orderId: row[P.ORDER_ID] || '', date: row[P.DATE] || '', amount: parseFloat(row[P.AMOUNT]) || 0,
    mode: MODES.includes(row[P.MODE]) ? row[P.MODE] : 'Cash', kind: row[P.KIND] || 'Advance', remarks: row[P.REMARKS] || '',
    createdBy: row[P.CREATED_BY] || '', createdAt: row[P.CREATED_AT] || ''
  };
}

const orderValues = order => [order.id, order.customerName, order.phone, order.eventDate, order.deliveryTime, order.orderAmount, order.description, order.status, order.billImage, order.createdBy, order.createdAt, order.updatedBy, order.updatedAt];
const paymentValues = payment => [payment.id, payment.orderId, payment.date, payment.amount, payment.mode, payment.kind, payment.remarks, payment.createdBy, payment.createdAt];

function withPayments(order, payments) {
  const own = payments.filter(payment => payment.orderId === order.id).sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const paid = round(own.reduce((sum, payment) => sum + payment.amount, 0));
  const balance = order.status === 'Cancelled' ? 0 : round(order.orderAmount - paid);
  const paymentStatus = paid <= 0 ? 'Unpaid' : balance > 0 ? 'Partially paid' : 'Paid';
  const { billImage, ...rest } = order;
  return { ...rest, hasBill: !!billImage, payments: own, paid, balance, paymentStatus, completed: isCompleted(order, balance) };
}

const isCompleted = (order, balance) => order.status === 'Delivered' && balance <= 0;
const COMPLETED_MESSAGE = 'Delivered and fully paid event orders cannot be deleted.';

function validateOrder(body, { partial = false } = {}) {
  const order = {};
  const has = key => !partial || body[key] !== undefined;
  if (has('customerName')) {
    order.customerName = text(body.customerName, 100);
    if (!order.customerName) return { error: 'Customer name is required.' };
  }
  if (has('phone')) {
    order.phone = text(body.phone, 20);
    if (order.phone && !/^[0-9+\-\s()]+$/.test(order.phone)) return { error: 'Phone number is invalid.' };
  }
  if (has('eventDate')) {
    order.eventDate = text(body.eventDate, 10);
    if (!isDate(order.eventDate)) return { error: 'A valid event date is required.' };
  }
  if (has('deliveryTime')) {
    order.deliveryTime = text(body.deliveryTime, 5);
    if (!isTime(order.deliveryTime)) return { error: 'A valid delivery time is required.' };
  }
  if (has('orderAmount')) {
    order.orderAmount = body.orderAmount;
    if (!isAmount(order.orderAmount) || order.orderAmount <= 0) return { error: 'Order amount must be greater than zero.' };
  }
  if (has('description')) order.description = text(body.description, 500);
  return { order };
}

function validatePayment(body, user, balance) {
  const amount = body?.amount;
  const date = text(body?.date || localDate(), 10);
  const mode = text(body?.mode, 10);
  if (!isAmount(amount) || amount <= 0) return { error: 'Payment amount must be greater than zero.' };
  if (amount > balance + 0.005) return { error: 'Payment amount cannot exceed the balance due.' };
  if (!MODES.includes(mode)) return { error: 'Payment mode must be Cash or Online.' };
  if (!isDate(date) || date > localDate()) return { error: 'A valid payment date (not in the future) is required.' };
  if (user.role !== 'superuser' && date !== localDate()) return { error: 'Cashiers can record payments only for today.' };
  return { payment: { amount, mode, date, remarks: text(body?.remarks, 200) } };
}

async function loadAll() {
  const [orderRows, paymentRows] = await Promise.all([getAllRows(SHEETS.EVENT_ORDERS), getAllRows(SHEETS.EVENT_PAYMENTS)]);
  return { orders: orderRows.map(orderFromRow), payments: paymentRows.map(paymentFromRow) };
}

async function findOrder(id) {
  const found = await findRowById(SHEETS.EVENT_ORDERS, id);
  if (!found) return null;
  const payments = (await getAllRows(SHEETS.EVENT_PAYMENTS)).map(paymentFromRow);
  return { found, order: orderFromRow(found.row), payments };
}

router.use(requireAuth, requireSales);

router.get('/', async (req, res) => {
  try {
    const { orders, payments } = await loadAll();
    const all = orders.map(order => withPayments(order, payments));
    const view = req.query.view === 'all' ? 'all' : 'open';
    const data = view === 'all'
      ? all.sort((a, b) => b.eventDate.localeCompare(a.eventDate))
      : all.filter(order => order.status !== 'Cancelled' && (order.status !== 'Delivered' || order.balance > 0))
        .sort((a, b) => a.eventDate.localeCompare(b.eventDate) || a.deliveryTime.localeCompare(b.deliveryTime));
    res.json({ success: true, data });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/', async (req, res) => {
  let billImage = '';
  try {
    const { order: fields, error } = validateOrder(req.body || {});
    if (error) return res.status(400).json({ success: false, message: error });
    const user = req.session.user;
    const advanceAmount = req.body.advance?.amount ?? 0;
    let advance = null;
    if (advanceAmount) {
      const result = validatePayment(req.body.advance, user, fields.orderAmount);
      if (result.error) return res.status(400).json({ success: false, message: `Advance: ${result.error}` });
      advance = result.payment;
    }
    if (req.body.billImage) billImage = await saveBillImage(req.body.billImage);
    const now = new Date().toISOString();
    const order = { id: uuidv4(), ...fields, status: 'Booked', billImage, createdBy: user.username, createdAt: now, updatedBy: user.username, updatedAt: now };
    await appendRow(SHEETS.EVENT_ORDERS, orderValues(order));
    const payments = [];
    if (advance) {
      const payment = { id: uuidv4(), orderId: order.id, ...advance, kind: 'Advance', createdBy: user.username, createdAt: now };
      await appendRow(SHEETS.EVENT_PAYMENTS, paymentValues(payment));
      payments.push(payment);
    }
    res.status(201).json({ success: true, data: withPayments(order, payments) });
  } catch (err) {
    if (billImage) await deleteBillImage(billImage).catch(() => {});
    const status = /Bill image/.test(err.message) ? 400 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
});

router.put('/:id', async (req, res) => {
  let newImage = '';
  try {
    const current = await findOrder(req.params.id);
    if (!current) return res.status(404).json({ success: false, message: 'Event order not found.' });
    if (current.order.status === 'Cancelled') return res.status(400).json({ success: false, message: 'Cancelled orders cannot be edited.' });
    const { order: fields, error } = validateOrder(req.body || {}, { partial: true });
    if (error) return res.status(400).json({ success: false, message: error });
    const paid = withPayments(current.order, current.payments).paid;
    if (fields.orderAmount !== undefined && fields.orderAmount < paid) {
      return res.status(400).json({ success: false, message: 'Order amount cannot be less than the amount already paid.' });
    }
    if (req.body.billImage) newImage = await saveBillImage(req.body.billImage);
    const updated = { ...current.order, ...fields, billImage: newImage || current.order.billImage, updatedBy: req.session.user.username, updatedAt: new Date().toISOString() };
    await updateRow(SHEETS.EVENT_ORDERS, current.found.index, orderValues(updated));
    if (newImage && current.order.billImage) await deleteBillImage(current.order.billImage).catch(() => {});
    res.json({ success: true, data: withPayments(updated, current.payments) });
  } catch (err) {
    if (newImage) await deleteBillImage(newImage).catch(() => {});
    const status = /Bill image/.test(err.message) ? 400 : 500;
    res.status(status).json({ success: false, message: err.message });
  }
});

router.post('/:id/payments', async (req, res) => {
  try {
    const current = await findOrder(req.params.id);
    if (!current) return res.status(404).json({ success: false, message: 'Event order not found.' });
    if (current.order.status === 'Cancelled') return res.status(400).json({ success: false, message: 'Cancelled orders cannot take payments.' });
    const { balance } = withPayments(current.order, current.payments);
    const { payment: fields, error } = validatePayment(req.body, req.session.user, balance);
    if (error) return res.status(400).json({ success: false, message: error });
    const payment = {
      id: uuidv4(), orderId: current.order.id, ...fields,
      kind: current.order.status === 'Booked' ? 'Advance' : 'Balance',
      createdBy: req.session.user.username, createdAt: new Date().toISOString()
    };
    await appendRow(SHEETS.EVENT_PAYMENTS, paymentValues(payment));
    res.status(201).json({ success: true, data: withPayments(current.order, [...current.payments, payment]) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.patch('/:id/status', async (req, res) => {
  try {
    const status = text(req.body?.status, 20);
    if (!STATUSES.includes(status)) return res.status(400).json({ success: false, message: 'Invalid status.' });
    const current = await findOrder(req.params.id);
    if (!current) return res.status(404).json({ success: false, message: 'Event order not found.' });
    // Cancelling removes the order from sales, so only super users may cancel or reopen.
    const touchesCancel = status === 'Cancelled' || current.order.status === 'Cancelled';
    if (touchesCancel && req.session.user.role !== 'superuser') {
      return res.status(403).json({ success: false, message: 'Only a super user can cancel or reopen an order.' });
    }
    const updated = { ...current.order, status, updatedBy: req.session.user.username, updatedAt: new Date().toISOString() };
    await updateRow(SHEETS.EVENT_ORDERS, current.found.index, orderValues(updated));
    res.json({ success: true, data: withPayments(updated, current.payments) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.get('/:id/bill', async (req, res) => {
  try {
    const found = await findRowById(SHEETS.EVENT_ORDERS, req.params.id);
    const fileName = found ? orderFromRow(found.row).billImage : '';
    const filePath = billImagePath(fileName);
    if (!filePath) return res.status(404).json({ success: false, message: 'No bill image for this order.' });
    res.setHeader('Content-Type', billImageMime(fileName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.sendFile(filePath, err => {
      if (err && !res.headersSent) res.status(404).json({ success: false, message: 'Bill image file is missing.' });
    });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/:id/payments/:paymentId', requireSuperUser, async (req, res) => {
  try {
    const found = await findRowById(SHEETS.EVENT_PAYMENTS, req.params.paymentId);
    if (!found || paymentFromRow(found.row).orderId !== req.params.id) return res.status(404).json({ success: false, message: 'Payment not found.' });
    const current = await findOrder(req.params.id);
    if (current && withPayments(current.order, current.payments).completed) return res.status(409).json({ success: false, message: COMPLETED_MESSAGE });
    await deleteRow(SHEETS.EVENT_PAYMENTS, found.index);
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/:id', requireSuperUser, async (req, res) => {
  try {
    const current = await findOrder(req.params.id);
    if (!current) return res.status(404).json({ success: false, message: 'Event order not found.' });
    if (withPayments(current.order, current.payments).completed) return res.status(409).json({ success: false, message: COMPLETED_MESSAGE });
    const paymentRows = await getAllRows(SHEETS.EVENT_PAYMENTS);
    const indexes = paymentRows.map((row, index) => row[P.ORDER_ID] === current.order.id ? index + 2 : null).filter(Boolean).sort((a, b) => b - a);
    for (const index of indexes) await deleteRow(SHEETS.EVENT_PAYMENTS, index);
    await deleteRow(SHEETS.EVENT_ORDERS, current.found.index);
    await deleteBillImage(current.order.billImage).catch(() => {});
    res.json({ success: true });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
