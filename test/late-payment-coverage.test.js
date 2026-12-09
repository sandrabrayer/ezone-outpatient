'use strict';
// «חידוש ותשלום» refused a LATE payment — 2026-12-03, CHANGELOG-late-payment-coverage.md.
//   Reported case (shape only, synthetic data): payment date 03/12/2026, «מקדמה או תקופת כיסוי מפורשת»,
//   coverage 25/11/2026–25/12/2026 → «תאריך תשלום לא תקין»; nothing saved. The browser
//   (renewalCoverageSelection) and the source (_finIntentError / _finPinPrior) both refused any explicit
//   period that started before the payment date. Now a payment date before, inside or after the period is
//   valid; the refusals that remain each say what to fix.
const test = require('node:test');
const assert = require('node:assert/strict');
const CL = require('../public/credits-ledger');
const Charges = require('../public/charges-logic');
const { sandbox } = require('../test-support/apps-script-sandbox');

const TODAY = '2026-12-03';
const base = { intent: 'advance', today: TODAY, clientId: 'c1', paymentId: 'pay::c1::base::2026-11-25', payments: [] };
const check = (o) => CL.renewalCoverageCheck(Object.assign({}, base, o));

test('reported case: paid 03/12/2026 for 25/11/2026–25/12/2026 is valid; next collection 26/12/2026', () => {
  assert.deepEqual(check({ paymentDate: '2026-12-03', start: '2026-11-25', end: '2026-12-25' }),
    { coverage: { start: '2026-11-25', end: '2026-12-25', next: '2026-12-26' } });
});

test('payment date before, inside and after the explicit period are all valid', () => {
  for (const paid of ['2026-11-01', '2026-11-25', '2026-12-01', '2026-12-03']) {
    assert.ok(check({ paymentDate: paid, start: '2026-11-25', end: '2026-12-25' }).coverage, paid);
  }
  // after the whole period ended (paid on 03/12 for October)
  assert.deepEqual(check({ paymentDate: '2026-12-03', start: '2026-10-01', end: '2026-10-31' }).coverage,
    { start: '2026-10-01', end: '2026-10-31', next: '2026-11-01' });
});

test('each refusal names what to fix', () => {
  const r = (o) => check(Object.assign({ paymentDate: '2026-12-03', start: '2026-11-25', end: '2026-12-25' }, o));
  assert.deepEqual(r({ paymentDate: '' }), { code: 'payment_date_missing', error: 'חסר תאריך תשלום — יש לבחור את התאריך שבו התקבל התשלום.' });
  assert.equal(r({ paymentDate: '2026-02-30' }).code, 'payment_date_invalid');
  assert.equal(r({ paymentDate: '03/12/2026' }).code, 'payment_date_invalid');
  assert.deepEqual(r({ paymentDate: '2026-12-04' }), { code: 'payment_date_future', error: 'תאריך התשלום בעתיד — יש לבחור את היום או תאריך שכבר עבר.' });
  assert.equal(r({ intent: '' }).code, 'coverage_intent_missing');
  assert.equal(r({ end: '' }).code, 'coverage_missing');
  assert.deepEqual(r({ start: '2026-12-25', end: '2026-11-25' }),
    { code: 'coverage_invalid', error: 'תאריך הסיום מוקדם מתאריך ההתחלה — יש לתקן את תקופת הכיסוי.' });
  assert.equal(r({ end: '2026-11-31' }).code, 'coverage_invalid');
  const prior = { id: base.paymentId, status: 'partial', coverageStart: '2026-11-20', coverageEnd: '2026-12-19' };
  assert.deepEqual(r({ prior }), { code: 'coverage_recorded_changed',
    error: 'לחודש הזה כבר רשומה תקופת כיסוי 20/11/2026–19/12/2026 — יש להשאיר אותה כפי שהיא (או לבדוק את הרשומה בגבייה).' });
  assert.ok(r({ prior, start: '2026-11-20', end: '2026-12-19' }).coverage, 'the recorded period itself is accepted, even when paid late');
  const paid = { id: 'pay::c1::base::2026-10-25', clientId: 'c1', billingType: 'monthly', status: 'paid', dueDate: '2026-10-25', coverageStart: '2026-10-25', coverageEnd: '2026-11-30' };
  assert.deepEqual(r({ payments: [paid] }), { code: 'coverage_overlap',
    error: 'תקופת הכיסוי חופפת לתקופה ששולמה כבר (25/10/2026–30/11/2026) — יש לבחור תקופה שמתחילה ב-01/12/2026 או אחריו.' });
});

test('overlap counts only this client\'s PAID monthly rows, never the row being settled, extras or one-time sessions', () => {
  const row = (o) => Object.assign({ clientId: 'c1', billingType: 'monthly', status: 'paid', dueDate: '2026-11-01' }, o);
  const ok = (payments) => check({ paymentDate: TODAY, start: '2026-11-25', end: '2026-12-25', payments }).coverage;
  assert.ok(ok([row({ id: 'a', clientId: 'other' })]));
  assert.ok(ok([row({ id: 'a', status: 'partial' }), row({ id: 'b', status: 'unpaid' })]));
  assert.ok(ok([row({ id: 'a', billingType: 'extra' }), row({ id: 'b', billingType: 'one_time' })]));
  assert.ok(ok([row({ id: base.paymentId })]), 'the row being settled');
  assert.ok(ok([row({ id: 'a', dueDate: '2026-10-25' })]), 'inferred 25/10–24/11 ends the day before');
  assert.equal(ok([row({ id: 'a', dueDate: '2026-10-26' })]), undefined, 'inferred 26/10–25/11 overlaps by one day');
  assert.equal(ok([row({ id: 'a', billingType: '' })]), undefined, 'a legacy blank type is monthly');
});

test('ordinary receipts are unchanged: the period starts on the payment date', () => {
  assert.deepEqual(check({ intent: 'ordinary', paymentDate: '2026-12-03' }).coverage, CL.paymentDateCoverage('2026-12-03'));
  assert.equal(check({ intent: 'ordinary', paymentDate: '2026-12-09' }).code, 'payment_date_future');
});

test('source parity: _finPaidCoverageOverlap mirrors CL.paidCoverageOverlap', () => {
  const sb = sandbox([], []);
  const rows = [];
  const dues = ['2026-09-30', '2026-10-25', '2026-10-31', '2026-11-25', '2026-12-26', '2027-01-31'];
  dues.forEach((d, i) => rows.push({ id: 'r' + i, clientId: 'c1', billingType: i === 4 ? 'extra' : 'monthly', status: i === 2 ? 'partial' : 'paid', dueDate: d,
    coverageStart: i === 3 ? '2026-11-20' : '', coverageEnd: i === 3 ? '2026-12-01' : '' }));
  sb.seed('Payments', sb.ctx.PAYMENTS_HEADERS, rows);
  const days = [];
  for (let d = new Date(2026, 8, 20); d <= new Date(2027, 1, 10); d.setDate(d.getDate() + 6)) days.push(CL.isoFromLocalDate(d));
  let n = 0;
  for (const s of days) for (const e of days) {
    if (e < s) continue;
    const browser = CL.paidCoverageOverlap(rows, 'c1', s, e, 'r1');
    const source = sb.ctx._finPaidCoverageOverlap('c1', s, e, 'r1');
    assert.deepEqual(JSON.parse(JSON.stringify(source)), browser, s + '..' + e); n++;
  }
  assert.ok(n > 200);
});

test('source: the reported late payment is reserved, applied and recorded as chosen', () => {
  const client = { id: 'late-fixture', name: 'Synthetic', status: 'פעיל', serviceType: 'פרטני', sessionsPerWeek: '{"פרטני":1}',
    pricePerSession: 2400, startDate: '2026-10-25', billingDay: 25, nextBillingDate: '2026-11-25', paymentDate: '2026-10-25' };
  const sb = sandbox([], [client]); sb.ctx._todayISODate = () => TODAY;
  sb.seed('Payments', sb.ctx.PAYMENTS_HEADERS, [{ id: 'pay::late-fixture::base::2026-10-25', clientId: client.id, billingType: 'monthly',
    dueDate: '2026-10-25', status: 'paid', amountDue: 2400, amountPaid: 2400, paymentDate: '2026-10-25', coverageStart: '2026-10-25', coverageEnd: '2026-11-24' }]);
  const state = sb.post({ action: 'getRenewalState', clientId: client.id });
  assert.equal(state.ok, true, JSON.stringify(state));
  const req = { action: 'reserveRenewal', opId: 'late-operation-0001', clientId: client.id, snapshot: state.snapshot, cycleDate: state.cycleDate,
    coverageIntent: 'advance', patch: { pricePerSession: 2400, paymentDate: TODAY, nextBillingDate: '2026-12-26' },
    payment: { ...Charges.basePaymentPaidOn(client, state.cycleDate, 2400, TODAY, ''), id: state.paymentId, coverageStart: '2026-11-25', coverageEnd: '2026-12-25' } };
  const reserved = sb.post(req); assert.equal(reserved.ok, true, JSON.stringify(reserved));
  assert.equal(sb.post({ action: 'applyRenewal', opId: req.opId }).operation.state, 'done');
  const p = sb.rows('Payments')[1];
  assert.deepEqual([p.paymentDate, p.coverageStart, p.coverageEnd, p.dueDate], [TODAY, '2026-11-25', '2026-12-25', '2026-11-25']);
  assert.equal(sb.rows('Clients')[0].nextBillingDate, '2026-12-26');
  // a future payment date is still refused at the source
  const sb2 = sandbox([], [client]); sb2.ctx._todayISODate = () => TODAY;
  const st2 = sb2.post({ action: 'getRenewalState', clientId: client.id });
  const fut = JSON.parse(JSON.stringify(req)); fut.snapshot = st2.snapshot; fut.patch.paymentDate = fut.payment.paymentDate = '2026-12-04';
  assert.equal(sb2.post(fut).error, 'invalid_renewal_payment');
  assert.equal(sb2.rows('FinancialOps').length, 0);
});
