'use strict';
// CHANGELOG-renewal-credit-once.md: a credit taken off a renewal is counted ONCE — in «הכנסות חודשיות» and in the
// totals EZONE FINANCE reads. Synthetic data.
process.env.TZ = 'Asia/Jerusalem';
const test = require('node:test');
const assert = require('node:assert/strict');
const FI = require('../lib/finance-income');
const MR = require('../public/monthly-revenue');

const TODAY = '2026-12-20', MONTH = '2026-12';
const client = { id: 'c1', name: 'בדיקה', status: 'פעיל', location: 'רעננה הפרדס', startDate: '2026-11-01', billingDay: 1, pricePerSession: 3000, nextBillingDate: '2027-01-01' };
// The renewal of December: 3,000 a month, 2,500 paid, 500 taken from a credit. Covers 01–31/12 exactly.
const renewal = { id: 'pay::c1::2026-12-01', clientId: 'c1', billingType: 'monthly', dueDate: '2026-12-01', paymentDate: '2026-12-01',
  amountDue: 3000, amountPaid: 2500, status: 'paid', coverageStart: '2026-12-01', coverageEnd: '2026-12-31' };
const credit = (over) => Object.assign({ id: 'credit::c1::2026-12::1', clientId: 'c1', creditType: 'discount', allocationMonth: MONTH,
  amount: 500, calculatedAmount: 500, status: 'paid', settlement: 'deduct', appliedPaymentId: renewal.id }, over || {});
const feed = (credits, payment) => FI.buildIncome({ clients: [client], payments: [payment || renewal], credits, months: [MONTH], today: TODAY }).records[0];
// Finance's rule (ezone-finance-control lib/income.js): earned − credits − overdue
const financeIncome = (r) => r.received + r.billedUnpaid + r.projected + r.unbilledPast - r.credits - r.overdue;

test('a discount taken off a renewal: 2,500 income, no debt, no second deduction', () => {
  const r = feed([credit()]);
  assert.deepEqual([r.received, r.billedUnpaid, r.overdue, r.credits], [2500, 0, 0, 0]);
  assert.equal(financeIncome(r), 2500);
  const m = MR.buildMonthlyRevenue({ month: MONTH, clients: [client], payments: [renewal], credits: [credit()], today: TODAY });
  assert.equal(m.net.inclVat, 2500);
  assert.equal(m.received.rows[0].creditOffset, 500);
});

test('a hospitalization credit used here is money already received: the full 3,000 (the Dashboard took it off the house\'s income)', () => {
  const r = feed([credit({ creditType: 'hospitalization_overpaid' })]);
  assert.deepEqual([r.received, r.billedUnpaid, r.overdue, r.credits], [3000, 0, 0, 0]);
  assert.equal(financeIncome(r), 3000);
});

test('a hospitalization credit still waiting is not a credit of this app; a waiting discount is', () => {
  const waiting = { status: 'pending', appliedPaymentId: '' };
  const full = Object.assign({}, renewal, { amountPaid: 3000 });
  assert.equal(feed([credit(Object.assign({ creditType: 'hospitalization_overpaid' }, waiting))], full).credits, 0);
  assert.equal(feed([credit(waiting)], full).credits, 500);
});

test('a real shortfall beside the credit is still a debt; a cancelled credit settles nothing', () => {
  const short = feed([credit()], Object.assign({}, renewal, { amountPaid: 2000, status: 'partial' }));
  assert.deepEqual([short.received, short.billedUnpaid, short.overdue, short.credits], [2000, 500, 500, 0]);
  const cancelled = feed([credit({ status: 'cancelled' })]);
  assert.deepEqual([cancelled.billedUnpaid, cancelled.overdue, cancelled.credits], [500, 500, 0]);
});

test('what the credit did not settle stays a credit; another payment\'s credit is not used', () => {
  const r = feed([credit()], Object.assign({}, renewal, { amountPaid: 2800 }));
  assert.deepEqual([r.billedUnpaid, r.credits], [0, 300]);
  const other = feed([credit({ appliedPaymentId: 'pay::c1::2026-11-01' })]);
  assert.deepEqual([other.billedUnpaid, other.credits], [500, 500]);
});

test('across two months the credit is settled in proportion, and the months add up', () => {
  const p = Object.assign({}, renewal, { coverageStart: '2026-11-16', coverageEnd: '2026-12-15', dueDate: '2026-11-16' });
  const { records } = FI.buildIncome({ clients: [client], payments: [p], credits: [credit()], months: ['2026-11', '2026-12'], today: TODAY });
  const sum = (k) => Math.round(records.reduce((s, r) => s + r[k], 0) * 100) / 100;
  assert.deepEqual([sum('received'), sum('billedUnpaid') , sum('credits')], [2500, 0, 0]);
});
