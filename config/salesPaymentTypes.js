// Built-in account payment types captured for every shift, independent of Settings.
const DIRECT_TRANSFER = 'Direct Transfer';
const PAY_LATER = 'Pay Later';
const ACCOUNT_PAYMENT_TYPES = [DIRECT_TRANSFER, PAY_LATER];

const normalizeType = value => String(value || '').trim().toLowerCase();
const isPayLater = value => normalizeType(value) === normalizeType(PAY_LATER);
const isAccountPaymentType = value => ACCOUNT_PAYMENT_TYPES.some(type => normalizeType(type) === normalizeType(value));

module.exports = { DIRECT_TRANSFER, PAY_LATER, ACCOUNT_PAYMENT_TYPES, isPayLater, isAccountPaymentType };
