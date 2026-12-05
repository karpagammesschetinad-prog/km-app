const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { SHEETS, getAllRows, appendRow, updateRow, deleteRow, findRowById } = require('../services/googleSheets');
const { requireAuth, requireSuperUser } = require('../middleware/authMiddleware');

const SHEET = SHEETS.EXPENSE_CATEGORIES;
const TYPE_SHEET = SHEETS.EXPENSE_CATEGORY_TYPES;
const QUANTITY_SHEET = SHEETS.EXPENSE_QUANTITY_CATEGORIES;
const C = { ID: 0, NAME: 1, ORDER: 2, STATUS: 3, TYPE_ID: 4, EXCLUDE_CASH: 5, OPENING_BALANCE: 6, BALANCE_UPDATED_BY: 7, BALANCE_UPDATED_AT: 8, HANDPICK_QUANTITIES: 9, PAYMENT_PENDING: 10 };
const T = { ID: 0, NAME: 1, ORDER: 2, STATUS: 3, ACCESS_MODE: 4, ALLOWED_USERS: 5, DISPLAY_TEXT: 6, WORKFLOW: 7, CASH_ENABLED: 8, EXPENSES_PER_ROW: 9 };
const Q = { ID: 0, CATEGORY_ID: 1, NAME: 2, UNIT: 3, ORDER: 4, STATUS: 5, AUTO_CONSUME: 6, DEFAULT_QUANTITY: 7 };
const EXPENSE_C = { CATEGORY: 2, EMPLOYEE_ID: 5, TYPE_ID: 13, ON_SPOT: 14 };
const QUANTITY_UNITS = new Set(['KG', 'Grams', 'Litre', 'Count']);

function normalizeWorkflow(value) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'occasional cash' || normalized === 'occasional_cash') return 'Occasional Cash';
  if (normalized === 'day / online' || normalized === 'day online' || normalized === 'daily online' || normalized === 'daily_online') return 'Daily Online';
  if (normalized === 'occasional' || normalized === 'occasional_excluded') return 'Occasional';
  if (normalized === 'daily non cash' || normalized === 'daily_non_cash' || normalized === 'dailycashexcluded') return 'Daily Non Cash';
  return 'Daily Cash';
}

function normalizeExpensesPerRow(value) {
  return parseInt(value) === 2 ? 2 : 1;
}

function typeRowValues(type) {
  return [type.id, type.name, type.sortOrder, type.status, type.accessMode, type.allowedUserIds.join(','), type.displayText || type.name, type.workflow, type.cashEnabled ? 'TRUE' : 'FALSE', type.expensesPerRow];
}

function typeRowToObj(row) {
  const workflow = normalizeWorkflow(row[T.WORKFLOW]);
  const cashEnabled = row[T.CASH_ENABLED] === undefined || row[T.CASH_ENABLED] === ''
    ? ['Daily Cash', 'Daily Non Cash', 'Occasional Cash'].includes(workflow)
    : String(row[T.CASH_ENABLED]).toLowerCase() === 'true';
  return {
    id: row[T.ID] || '', name: row[T.NAME] || '', displayText: row[T.DISPLAY_TEXT] || row[T.NAME] || '', sortOrder: parseInt(row[T.ORDER]) || 0,
    status: row[T.STATUS] || 'Active', accessMode: row[T.ACCESS_MODE] === 'Limited' ? 'Limited' : 'All',
    workflow,
    cashEnabled,
    expensesPerRow: normalizeExpensesPerRow(row[T.EXPENSES_PER_ROW]),
    allowedUserIds: String(row[T.ALLOWED_USERS] || '').split(',').map(v => v.trim()).filter(Boolean)
  };
}

function canUseType(type, user, manage = false) {
  if (user.role === 'superuser') return true;
  if (type.status !== 'Active') return false;
  if (type.accessMode === 'Limited' && !type.allowedUserIds.includes(user.id)) return false;
  return !manage || !!(user.permissions?.categories?.manage);
}

async function getTypes() {
  const rows = await getAllRows(TYPE_SHEET);
  return rows.map(typeRowToObj).sort((a, b) => a.sortOrder - b.sortOrder);
}

function getLegacyDefaultType(types) {
  return types.find(t => t.name === 'General') || types.find(t => t.sortOrder === 1) || types[0] || {
    id: '', name: 'General', sortOrder: 0, status: 'Active', accessMode: 'All', allowedUserIds: []
  };
}

function rowToObj(row) {
  return {
    id: row[C.ID] || '',
    name: row[C.NAME] || '',
    sortOrder: parseInt(row[C.ORDER]) || 0,
    status: row[C.STATUS] || 'Active',
    typeId: row[C.TYPE_ID] || '',
    excludeDailyCashSales: String(row[C.EXCLUDE_CASH] || '').toLowerCase() === 'true',
    openingBalance: parseFloat(row[C.OPENING_BALANCE]) || 0,
    balanceUpdatedBy: row[C.BALANCE_UPDATED_BY] || '',
    balanceUpdatedAt: row[C.BALANCE_UPDATED_AT] || '',
    handpickQuantities: String(row[C.HANDPICK_QUANTITIES] || '').toLowerCase() === 'true',
    paymentPending: String(row[C.PAYMENT_PENDING] || '').toLowerCase() === 'true'
  };
}

function objToRow(o) {
  return [o.id, o.name, o.sortOrder, o.status, o.typeId || '', o.excludeDailyCashSales ? 'TRUE' : '', o.openingBalance || 0, o.balanceUpdatedBy || '', o.balanceUpdatedAt || '', o.handpickQuantities ? 'TRUE' : '', o.paymentPending === true ? 'TRUE' : ''];
}

function quantityRowToObj(row) {
  return {
    id: row[Q.ID] || '', categoryId: row[Q.CATEGORY_ID] || '', name: row[Q.NAME] || '',
    unit: row[Q.UNIT] || 'Count', sortOrder: parseInt(row[Q.ORDER]) || 0, status: row[Q.STATUS] || 'Active',
    autoConsume: String(row[Q.AUTO_CONSUME] || '').toLowerCase() === 'true',
    defaultQuantity: row[Q.DEFAULT_QUANTITY] === undefined || row[Q.DEFAULT_QUANTITY] === '' ? '' : Number(row[Q.DEFAULT_QUANTITY])
  };
}

function quantityObjToRow(quantity) {
  return [quantity.id, quantity.categoryId, quantity.name, quantity.unit, quantity.sortOrder, quantity.status,
    quantity.autoConsume ? 'TRUE' : '', quantity.defaultQuantity ?? ''];
}

// GET all (sorted by order)
router.get('/', requireAuth, async (req, res) => {
  try {
    const rows = await getAllRows(SHEET);
    const types = await getTypes();
      const general = getLegacyDefaultType(types);
    const visibleTypes = types.filter(t => canUseType(t, req.session.user));
    const visibleIds = new Set(visibleTypes.map(t => t.id));
    const cats = rows.map(rowToObj)
      .filter(c => !c.typeId ? canUseType(general, req.session.user) : visibleIds.has(c.typeId))
      .map(c => ({ ...c, typeId: c.typeId || general.id, typeName: c.typeId ? (types.find(t => t.id === c.typeId)?.displayText || types.find(t => t.id === c.typeId)?.name || general.displayText || general.name) : (general.displayText || general.name) }))
      .sort((a, b) => a.sortOrder - b.sortOrder);
    res.json({ success: true, data: cats });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// GET by ID
router.get('/:id([0-9a-fA-F-]{36})', requireAuth, async (req, res) => {
  try {
    const found = await findRowById(SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category not found.' });
    const category = rowToObj(found.row);
    const types = await getTypes();
    const legacyType = getLegacyDefaultType(types);
    const type = category.typeId ? types.find(t => t.id === category.typeId) : legacyType;
    if (!type || !canUseType(type, req.session.user)) return res.status(403).json({ success: false, message: 'Access denied for this category type.' });
    res.json({ success: true, data: { ...category, typeId: category.typeId || legacyType.id, typeName: type.displayText || type.name } });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST create
router.post('/', requireSuperUser, async (req, res) => {
  try {
    const { name, sortOrder, status = 'Active', typeId = '', excludeDailyCashSales = false } = req.body;
    if (!name) return res.status(400).json({ success: false, message: 'name is required.' });
    const rows = await getAllRows(SHEET);
    const maxOrder = rows.reduce((m, r) => Math.max(m, parseInt(r[C.ORDER]) || 0), 0);
    const obj = {
      id: uuidv4(),
      name: String(name).trim(),
      sortOrder: parseInt(sortOrder) || maxOrder + 1,
      status, typeId,
      excludeDailyCashSales: !!excludeDailyCashSales,
      handpickQuantities: req.body.handpickQuantities === true,
      paymentPending: req.body.paymentPending === true
    };
    await appendRow(SHEET, objToRow(obj));
    res.status(201).json({ success: true, data: obj });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.put('/:id/opening-balance', requireAuth, async (req, res) => {
  try {
    const user = req.session.user;
    if (user.role !== 'superuser' && !user.permissions?.expenses?.add) {
      return res.status(403).json({ success: false, message: 'Expense editing permission is required.' });
    }
    const amount = req.body.openingBalance;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || Math.abs(amount * 100 - Math.round(amount * 100)) > 1e-6) {
      return res.status(400).json({ success: false, message: 'Opening balance must be a valid amount with at most two decimal places.' });
    }
    const found = await findRowById(SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category not found.' });
    const existing = rowToObj(found.row);
    if (!existing.paymentPending) {
      return res.status(400).json({ success: false, message: 'Payment pending is not enabled for this category.' });
    }
    const types = await getTypes();
    const type = existing.typeId ? types.find(item => item.id === existing.typeId) : getLegacyDefaultType(types);
    if (!type || !canUseType(type, user)) return res.status(403).json({ success: false, message: 'Access denied for this category type.' });
    const updated = { ...existing, openingBalance: amount, balanceUpdatedBy: user.username || user.displayName || user.id, balanceUpdatedAt: new Date().toISOString() };
    await updateRow(SHEET, found.index, objToRow(updated));
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// PUT update
router.put('/:id([0-9a-fA-F-]{36})', requireSuperUser, async (req, res) => {
  try {
    const found = await findRowById(SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category not found.' });
    const existing = rowToObj(found.row);
    const updated = { ...existing, ...req.body, id: existing.id, openingBalance: existing.openingBalance,
      balanceUpdatedBy: existing.balanceUpdatedBy, balanceUpdatedAt: existing.balanceUpdatedAt };
    if (updated.typeId) {
      const types = await getTypes();
      if (!types.some(type => type.id === updated.typeId)) {
        return res.status(400).json({ success: false, message: 'Selected category type does not exist.' });
      }
    }
    updated.sortOrder = parseInt(updated.sortOrder) || existing.sortOrder;
    updated.paymentPending = updated.paymentPending === true;
    await updateRow(SHEET, found.index, objToRow(updated));
    if (updated.name !== existing.name) {
      const expenseRows = await getAllRows(SHEETS.EXPENSES);
      for (let index = 0; index < expenseRows.length; index++) {
        const row = expenseRows[index];
        const isOnSpot = String(row[EXPENSE_C.ON_SPOT] || '').toLowerCase() === 'true';
        if (row[EXPENSE_C.CATEGORY] !== existing.name ||
            row[EXPENSE_C.TYPE_ID] !== existing.typeId ||
            row[EXPENSE_C.EMPLOYEE_ID] || isOnSpot) continue;
        const updatedRow = [...row];
        updatedRow[EXPENSE_C.CATEGORY] = updated.name;
        await updateRow(SHEETS.EXPENSES, index + 2, updatedRow);
      }
    }
    res.json({ success: true, data: updated });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// DELETE
router.delete('/:id([0-9a-fA-F-]{36})', requireSuperUser, async (req, res) => {
  try {
    const found = await findRowById(SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category not found.' });
    await deleteRow(SHEET, found.index);
    res.json({ success: true, message: 'Category deleted.' });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

router.get('/:id([0-9a-fA-F-]{36})/quantities', requireAuth, async (req, res) => {
  try {
    const category = await findRowById(SHEET, req.params.id);
    if (!category) return res.status(404).json({ success: false, message: 'Category not found.' });
    const quantities = (await getAllRows(QUANTITY_SHEET)).map(quantityRowToObj)
      .filter(quantity => quantity.categoryId === req.params.id && quantity.status === 'Active')
      .sort((first, second) => first.sortOrder - second.sortOrder);
    res.json({ success: true, data: quantities });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.get('/quantities/all', requireAuth, async (req, res) => {
  try {
    const visibleCategories = new Set((await getAllRows(SHEET)).map(rowToObj).map(category => category.id));
    const quantities = (await getAllRows(QUANTITY_SHEET)).map(quantityRowToObj)
      .filter(quantity => quantity.status === 'Active' && visibleCategories.has(quantity.categoryId))
      .sort((first, second) => first.sortOrder - second.sortOrder);
    res.json({ success: true, data: quantities });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.put('/:id([0-9a-fA-F-]{36})/quantities', requireSuperUser, async (req, res) => {
  try {
    const category = await findRowById(SHEET, req.params.id);
    if (!category) return res.status(404).json({ success: false, message: 'Category not found.' });
    const quantities = Array.isArray(req.body.quantities) ? req.body.quantities : [];
    const names = new Set();
    const normalized = quantities.map((quantity, index) => {
      const name = String(quantity.name || '').trim();
      const unit = String(quantity.unit || '');
      if (!name || !QUANTITY_UNITS.has(unit) || names.has(name.toLowerCase())) throw new Error('Each quantity needs a unique name and a valid unit.');
      names.add(name.toLowerCase());
      const defaultQuantity = quantity.defaultQuantity === undefined || quantity.defaultQuantity === null || quantity.defaultQuantity === '' ? '' : Number(quantity.defaultQuantity);
      if (defaultQuantity !== '' && (!Number.isFinite(defaultQuantity) || defaultQuantity < 0 || Math.abs(defaultQuantity * 100 - Math.round(defaultQuantity * 100)) > 1e-6)) {
        return null;
      }
      return {
        id: String(quantity.id || uuidv4()), categoryId: req.params.id, name, unit,
        sortOrder: index + 1, status: 'Active', autoConsume: !!quantity.autoConsume, defaultQuantity
      };
    });
    if (normalized.some(quantity => !quantity)) return res.status(400).json({ success: false, message: 'Default quantity must be non-negative with up to two decimals.' });
    const existing = await getAllRows(QUANTITY_SHEET);
    const oldRows = existing.map((row, index) => ({ row: quantityRowToObj(row), index: index + 2 }))
      .filter(item => item.row.categoryId === req.params.id);
    const byId = new Map(oldRows.map(item => [item.row.id, item]));
    const submittedIds = new Set(normalized.map(quantity => quantity.id));
    for (const quantity of normalized) {
      if (byId.has(quantity.id)) await updateRow(QUANTITY_SHEET, byId.get(quantity.id).index, quantityObjToRow(quantity));
      else await appendRow(QUANTITY_SHEET, quantityObjToRow(quantity));
    }
    for (const item of oldRows.filter(item => !submittedIds.has(item.row.id)).sort((first, second) => second.index - first.index)) {
      await deleteRow(QUANTITY_SHEET, item.index);
    }
    res.json({ success: true, data: normalized });
  } catch (err) { res.status(400).json({ success: false, message: err.message }); }
});

router.get('/types/all', requireAuth, async (req, res) => {
  try {
    const types = await getTypes();
    res.json({ success: true, data: req.session.user.role === 'superuser' ? types : types.filter(t => canUseType(t, req.session.user)) });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.post('/types', requireSuperUser, async (req, res) => {
  try {
    const { name, displayText, sortOrder, status = 'Active', accessMode = 'All', allowedUserIds = [], workflow = 'Daily Cash' } = req.body;
    if (!name || !String(name).trim()) return res.status(400).json({ success: false, message: 'Type name is required.' });
    const rows = await getAllRows(TYPE_SHEET);
    const normalizedWorkflow = normalizeWorkflow(workflow);
    const obj = { id: uuidv4(), name: String(name).trim(), displayText: String(displayText || name).trim(), sortOrder: parseInt(sortOrder) || rows.length + 1, status, accessMode: accessMode === 'Limited' ? 'Limited' : 'All', allowedUserIds: Array.isArray(allowedUserIds) ? allowedUserIds : [], workflow: normalizedWorkflow, cashEnabled: req.body.cashEnabled === undefined ? ['Daily Cash', 'Daily Non Cash', 'Occasional Cash'].includes(normalizedWorkflow) : req.body.cashEnabled === true, expensesPerRow: normalizeExpensesPerRow(req.body.expensesPerRow) };
    await appendRow(TYPE_SHEET, typeRowValues(obj));
    res.status(201).json({ success: true, data: obj });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.put('/types/:id', requireSuperUser, async (req, res) => {
  try {
    const found = await findRowById(TYPE_SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category type not found.' });
    const existing = typeRowToObj(found.row);
    const updated = { ...existing, ...req.body, id: existing.id, accessMode: req.body.accessMode === 'Limited' ? 'Limited' : (req.body.accessMode || existing.accessMode), allowedUserIds: Array.isArray(req.body.allowedUserIds) ? req.body.allowedUserIds : existing.allowedUserIds };
    updated.workflow = normalizeWorkflow(updated.workflow);
    updated.cashEnabled = req.body.cashEnabled === undefined ? existing.cashEnabled : req.body.cashEnabled === true;
    updated.expensesPerRow = req.body.expensesPerRow === undefined ? existing.expensesPerRow : normalizeExpensesPerRow(req.body.expensesPerRow);
    updated.sortOrder = parseInt(updated.sortOrder) || existing.sortOrder;
    await updateRow(TYPE_SHEET, found.index, typeRowValues(updated));
    if (updated.name !== existing.name) {
      const expenseRows = await getAllRows(SHEETS.EXPENSES);
      for (let index = 0; index < expenseRows.length; index++) {
        const row = expenseRows[index];
        if (row[EXPENSE_C.TYPE_ID] !== existing.id || row[EXPENSE_C.CATEGORY] !== existing.name) continue;
        const updatedRow = [...row];
        updatedRow[EXPENSE_C.CATEGORY] = updated.name;
        await updateRow(SHEETS.EXPENSES, index + 2, updatedRow);
      }
    }
    res.json({ success: true, data: updated });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

router.delete('/types/:id', requireSuperUser, async (req, res) => {
  try {
    const found = await findRowById(TYPE_SHEET, req.params.id);
    if (!found) return res.status(404).json({ success: false, message: 'Category type not found.' });
    if (found.row[T.NAME] === 'General') return res.status(400).json({ success: false, message: 'The General category type cannot be deleted.' });
    const categoryRows = await getAllRows(SHEET);
    for (let i = 0; i < categoryRows.length; i++) {
      if (categoryRows[i][C.TYPE_ID] === req.params.id) {
        const category = rowToObj(categoryRows[i]);
        category.typeId = '';
        await updateRow(SHEET, i + 2, objToRow(category));
      }
    }
    await deleteRow(TYPE_SHEET, found.index);
    res.json({ success: true, message: 'Category type deleted.' });
  } catch (err) { res.status(500).json({ success: false, message: err.message }); }
});

module.exports = router;
