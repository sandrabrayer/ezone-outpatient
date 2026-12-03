'use strict';

/* Credits of an ACTIVE patient — 2026-12-03, CHANGELOG-active-patient-credit.md.
 *
 * Sandra: a credit comes from money overpaid for a hospitalization the patient left early, from
 * sessions that did not take place, or from a discount. Each credit is chosen either to be taken
 * off the next payment («קיזוז») or paid back on the 15th; ורד and אורן record them.
 *
 * REAL apps-script/Code.gs (sandbox) + the shipped credits module. Synthetic data only. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox');
const CL = require('../public/credits-ledger.js');
const MS = require('../lib/money-scope');

const plain = (x) => JSON.parse(JSON.stringify(x));
const TODAY = '2026-12-03';
const CLIENT = { id: 'c1', name: 'מטופל זיכוי', phone: '0500000091', status: 'פעיל', serviceType: 'פרטני', pricePerSession: 3000,
  billingType: 'monthly', billingDay: 5, nextBillingDate: '2026-12-05', startDate: '2026-10-05', paymentDate: '2026-11-05' };

function box() {
  const sb = sandbox([], [Object.assign({}, CLIENT), Object.assign({}, CLIENT, { id: 'c2', name: 'אחר', phone: '0500000092' })]);
  sb.ctx._todayISODate = () => TODAY;
  sb.seed('Payments', plain(sb.ctx.PAYMENTS_HEADERS), []);
  sb.credit = (over, who) => sb.post({ action: 'saveCredit', user: who || 'אורן', moneyScope: 'full',
    credit: Object.assign(CL.buildActiveCredit({ id: 'c1', name: 'מטופל זיכוי' }, { creditType: 'discount', amount: 500, settlement: 'deduct', reason: '' }, TODAY), over || {}) });
  sb.renewal = (offset, cash, extra) => {
    const st = sb.post({ action: 'getRenewalState', user: 'אורן', moneyScope: 'full', clientId: 'c1' });
    const req = { action: 'reserveRenewal', user: 'אורן', moneyScope: 'full', opId: 'renew-' + Math.random().toString(36).slice(2), clientId: 'c1',
      snapshot: st.snapshot, cycleDate: st.cycleDate, coverageIntent: 'ordinary',
      patch: { pricePerSession: '3000', paymentDate: TODAY, nextBillingDate: '2027-01-03' },
      payment: { id: st.paymentId, clientId: 'c1', clientName: 'מטופל זיכוי', billingType: 'monthly', dueDate: '2026-12-05', amountDue: '3000', amountPaid: cash,
        status: 'paid', paymentDate: TODAY, method: '', notes: '', bundleSize: '', sessionsUsed: '', coverageStart: TODAY, coverageEnd: '2027-01-02', balanceDueDate: '' } };
    if (offset) req.creditOffset = offset;
    return Object.assign(req, extra || {});
  };
  sb.apply = (opId) => sb.post({ action: 'applyRenewal', user: 'אורן', moneyScope: 'full', opId });
  return sb;
}

/* ------------------------------ recording ------------------------------ */

test('source: the three reasons of an active patient (+ «אחר») are recorded with how they are given; the original types still work', () => {
  const sb = box();
  for (const t of ['sessions_not_held', 'discount']) {
    for (const s of ['deduct', 'payout']) {
      const r = sb.credit({ creditType: t, settlement: s, amount: 300, calculatedAmount: 300 });
      assert.equal(r.ok, true, t + '/' + s + ': ' + JSON.stringify(r));
      assert.deepEqual([r.credit.creditType, r.credit.settlement, r.credit.status, r.credit.appliedPaymentId, r.credit.amount], [t, s, 'pending', '', 300]);
    }
  }
  assert.equal(sb.credit({ creditType: 'other', reason: '' }).error, 'reason_required');
  assert.equal(sb.credit({ creditType: 'other', reason: 'מחווה' }).ok, true);
  assert.equal(sb.credit({ settlement: 'cash' }).error, 'bad_settlement');
  assert.equal(sb.credit({ creditType: 'gift' }).error, 'bad_creditType');
  assert.equal(sb.credit({ amount: 0, calculatedAmount: 0 }).error, 'bad_amount', 'a deduct credit of 0 is meaningless');
  // a row with no settlement (every row before today) reads as payout
  const legacy = sb.credit({ creditType: 'days_unused', settlement: undefined });
  assert.equal(legacy.credit.settlement, 'payout');
  // a hospitalization credit is never made by hand — it arrives from the Dashboard (below)
  assert.equal(sb.credit({ creditType: 'hospitalization_overpaid' }).error, 'hospitalization_credit_from_dashboard');
  assert.equal(sb.credit({ creditType: 'hospitalization_overpaid', __fromDashboard: true, fromDashboard: true }).error, 'hospitalization_credit_from_dashboard',
    'no request field can claim the Dashboard origin');
  assert.equal(sb.rows('Credits').length, 6);
  assert.equal(sb.isLocked(), false);
});

test('source: a deduct credit closes ONLY through a renewal; settlement is locked once a credit is closed; an applied credit is frozen', () => {
  const sb = box();
  const d = sb.credit().credit;
  assert.equal(sb.credit({ id: d.id, updatedAt: d.updatedAt, status: 'paid', paidDate: TODAY, method: 'מזומן' }).error, 'deduct_credit_closes_at_renewal');
  // while pending it may switch to payout (e.g. the patient leaves) and then be paid by hand
  const sw = sb.credit({ id: d.id, updatedAt: d.updatedAt, settlement: 'payout' }).credit;
  assert.equal(sw.settlement, 'payout');
  const paid = sb.credit({ id: d.id, updatedAt: sw.updatedAt, settlement: 'payout', status: 'paid', paidDate: TODAY, method: 'העברה' }).credit;
  assert.equal(paid.status, 'paid');
  assert.equal(sb.credit({ id: d.id, updatedAt: paid.updatedAt, settlement: 'deduct' }).error, 'settlement_locked');
  // cancelling works on a pending credit
  const c2 = sb.credit().credit;
  assert.equal(sb.credit({ id: c2.id, updatedAt: c2.updatedAt, status: 'cancelled' }).credit.status, 'cancelled');
  // appliedPaymentId is never taken from the browser
  const c3 = sb.credit({ appliedPaymentId: 'pay::x' }).credit;
  assert.equal(c3.appliedPaymentId, '');
});

/* ---------------------- taken off the next renewal ---------------------- */

test('renewal: a deduct credit is taken off the payment — the patient pays the sum minus the credit, and the credit closes in the same step', () => {
  const sb = box();
  const d = sb.credit().credit;
  const req = sb.renewal({ id: d.id, amount: '500' }, '2500');
  assert.equal(sb.post(req).ok, true);
  assert.equal(sb.rows('Credits')[0].status, 'pending', 'reserving alone closes nothing');
  assert.equal(sb.apply(req.opId).operation.state, 'done');
  const pay = sb.rows('Payments')[0];
  assert.deepEqual([pay.status, Number(pay.amountDue), Number(pay.amountPaid), pay.paymentDate], ['paid', 3000, 2500, TODAY]);
  const cr = sb.rows('Credits')[0];
  assert.deepEqual([cr.status, cr.paidDate, cr.method, cr.appliedPaymentId], ['paid', TODAY, 'קיזוז מתשלום', pay.id]);
  assert.match(cr.notes, /קוזז מתשלום 2026-12-03/);
  assert.equal(sb.rows('Clients')[0].nextBillingDate, '2027-01-03');
  assert.equal(Number(sb.rows('Clients')[0].pricePerSession), 3000, 'the monthly price is not touched');
  // idempotent: applying again changes nothing
  const before = JSON.stringify(sb.rows('Credits'));
  assert.equal(sb.apply(req.opId).operation.state, 'done');
  assert.equal(JSON.stringify(sb.rows('Credits')), before);
  // the closed credit is frozen and never offered again
  assert.equal(CL.openDeductCredit(sb.rows('Credits'), 'c1', 3000), null);
  assert.equal(sb.credit({ id: cr.id, updatedAt: cr.updatedAt, status: 'cancelled' }).error, 'credit_applied_to_payment');
  assert.equal(sb.isLocked(), false);
});

test('renewal: every mismatch is refused before anything is written', () => {
  const sb = box();
  const d = sb.credit().credit;
  const refuse = (offset, cash) => sb.post(sb.renewal(offset, cash)).error;
  assert.equal(refuse({ id: d.id, amount: '500' }, '3000'), 'invalid_renewal_payment', 'the cash must be the sum minus the credit');
  assert.equal(refuse({ id: d.id, amount: '400' }, '2600'), 'renewal_credit_changed', 'not the credit\'s amount');
  assert.equal(refuse({ id: 'credit::nope', amount: '500' }, '2500'), 'renewal_credit_changed');
  assert.equal(refuse({ id: d.id, amount: '3500' }, '-500'), 'invalid_renewal_payment', 'a credit larger than the month is refused');
  assert.equal(refuse({ id: d.id, amount: '0' }, '3000'), 'invalid_renewal_payment');
  const payout = sb.credit({ settlement: 'payout' }).credit;
  assert.equal(refuse({ id: payout.id, amount: '500' }, '2500'), 'renewal_credit_changed', 'a payout credit is never deducted');
  const other = sb.post({ action: 'saveCredit', user: 'אורן', moneyScope: 'full',
    credit: CL.buildActiveCredit({ id: 'c2', name: 'אחר' }, { creditType: 'discount', amount: 500, settlement: 'deduct' }, TODAY) }).credit;
  assert.equal(refuse({ id: other.id, amount: '500' }, '2500'), 'renewal_credit_changed', 'another patient\'s credit');
  const cancelled = sb.credit().credit;
  sb.credit({ id: cancelled.id, updatedAt: cancelled.updatedAt, status: 'cancelled' });
  assert.equal(refuse({ id: cancelled.id, amount: '500' }, '2500'), 'renewal_credit_changed');
  assert.equal(sb.rows('Payments').length, 0);
  assert.equal(sb.rows('FinancialOps').length, 0);
  // a credit equal to the whole month: nothing to collect, still a full paid month
  const whole = sb.credit({ amount: 3000, calculatedAmount: 3000 }).credit;
  const req = sb.renewal({ id: whole.id, amount: '3000' }, '0');
  assert.equal(sb.post(req).ok, true);
  assert.equal(sb.apply(req.opId).operation.state, 'done');
  assert.deepEqual([sb.rows('Payments')[0].status, Number(sb.rows('Payments')[0].amountPaid)], ['paid', 0]);
});

test('renewal: a credit cancelled between reserve and apply stops the renewal for review — never a silent half-offset', () => {
  const sb = box();
  const d = sb.credit().credit;
  const req = sb.renewal({ id: d.id, amount: '500' }, '2500');
  assert.equal(sb.post(req).ok, true);
  sb.credit({ id: d.id, updatedAt: d.updatedAt, status: 'cancelled' });
  const r = sb.apply(req.opId);
  assert.equal(r.operation.state, 'review');
  assert.equal(sb.rows('Credits')[0].status, 'cancelled', 'the cancelled credit is not resurrected');
});

/* ---------------------------- pure helpers ---------------------------- */

test('module: the credit a renewal may take, the form rule, and the payout list without deduct credits', () => {
  const rows = [
    { id: 'a', clientId: 'c1', status: 'pending', settlement: 'deduct', amount: 500, decidedDate: '2026-12-02', createdAt: '2026-12-02T10:00' },
    { id: 'b', clientId: 'c1', status: 'pending', settlement: 'deduct', amount: 200, decidedDate: '2026-11-20', createdAt: '2026-11-20T10:00' },
    { id: 'c', clientId: 'c1', status: 'pending', settlement: 'payout', amount: 900, decidedDate: '2026-11-01' },
    { id: 'd', clientId: 'c1', status: 'paid', settlement: 'deduct', amount: 100, appliedPaymentId: 'pay::1', decidedDate: '2026-10-01' },
    { id: 'e', clientId: 'c2', status: 'pending', settlement: 'deduct', amount: 50, decidedDate: '2026-10-01' }
  ];
  assert.equal(CL.openDeductCredit(rows, 'c1', 3000).id, 'b', 'the oldest open deduct credit');
  assert.equal(CL.openDeductCredit(rows, 'c1', 300).id, 'b');
  assert.equal(CL.openDeductCredit(rows, 'c1', 150), null, 'never more than the month');
  assert.equal(CL.openDeductCredit(rows, 'c3', 3000), null);
  assert.equal(CL.settlementOf({}), 'payout');
  const grouped = CL.pendingCreditsByPayout(rows);
  assert.deepEqual(grouped.groups.reduce((a, g) => a.concat(g.credits.map((c) => c.id)), []), ['c'], 'only payout credits wait for the 15th');
  assert.equal(grouped.total, 900);
  // the form rule
  const ok = { creditType: 'sessions_not_held', amount: '400', settlement: 'payout', reason: '' };
  assert.equal(CL.activeCreditProblem(ok), '');
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { creditType: 'days_unused' })), 'יש לבחור סיבת זיכוי');
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { creditType: 'hospitalization_overpaid' })), 'יש לבחור סיבת זיכוי', 'arrives from the Dashboard only');
  assert.deepEqual(CL.ACTIVE_CREDIT_TYPES, ['sessions_not_held', 'discount', 'other']);
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { amount: '0' })), 'יש להזין סכום זיכוי גדול מ-0');
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { amount: '10.555' })), 'סכום לא תקין');
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { settlement: '' })), 'יש לבחור איך יינתן הזיכוי');
  assert.equal(CL.activeCreditProblem(Object.assign({}, ok, { creditType: 'other' })), 'יש לכתוב את סיבת הזיכוי');
  assert.deepEqual(CL.buildActiveCredit({ id: 'c1', name: 'מ' }, ok, TODAY), {
    clientId: 'c1', clientName: 'מ', creditType: 'sessions_not_held', allocationMonth: '2026-12', calculatedAmount: 400, amount: 400,
    reason: '', decidedDate: TODAY, status: 'pending', settlement: 'payout', notes: '', basis: '{"source":"active_patient","entered":true}' });
  assert.equal(CL.CREDIT_SETTLEMENT_LABELS.deduct, 'קיזוז מהתשלום הבא');
  assert.equal(CL.CREDIT_TYPE_LABELS.hospitalization_overpaid, 'תשלום יתר באשפוז (עזב/ה מוקדם)');
});

test('scope: recording a credit is a money write — the operational session and accounting controllers are refused', () => {
  assert.equal(MS.isMoneyAction('POST', 'saveCredit'), true);
  assert.equal(MS.controllerActionAllowed('POST', 'saveCredit'), false);
});

/* -------------------- a hospitalization credit from the Dashboard -------------------- */

const HSECRET = 'hospital-credit-secret-with-at-least-32-characters!!';
function receive(sb, over) {
  return JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({
    action: 'receiveHospitalizationCredit', secret: HSECRET, creditUid: 'crd-0a1b2c3d-4e5f', amount: 1200, phone: '050-000-0091',
    patientName: 'מטופל זיכוי', approvedAt: '2026-12-02T10:00:00.000Z', approvedBy: 'סנדרה' }, over || {})) } }).getContent());
}

test('transfer: an approved Dashboard credit opens here as a deduct credit, matched by phone; idempotent; no free text copied', () => {
  const sb = box();
  sb.props.HOSPITAL_CREDIT_SECRET = HSECRET;
  const r = receive(sb);
  assert.deepEqual(r, { ok: true, creditId: 'credit::c1::2026-12::1', clientId: 'c1' });
  const row = sb.rows('Credits')[0];
  assert.deepEqual([row.creditType, row.settlement, Number(row.amount), row.status, row.approvedBy, row.createdBy, row.reason],
    ['hospitalization_overpaid', 'deduct', 1200, 'pending', 'סנדרה', 'Dashboard', 'זיכוי מאשפוז — הועבר מהדשבורד']);
  assert.deepEqual(JSON.parse(row.basis), { source: 'dashboard', creditUid: 'crd-0a1b2c3d-4e5f', approvedAt: '2026-12-02T10:00:00.000Z', approvedBy: 'סנדרה', approvedAmount: 1200 });
  // the same transfer again: the same credit, nothing new
  assert.deepEqual(receive(sb), { ok: true, already: true, creditId: 'credit::c1::2026-12::1', clientId: 'c1' });
  assert.equal(sb.rows('Credits').length, 1);
  // the same uid with another amount while pending is refused (never silently re-priced)
  assert.equal(receive(sb, { amount: 900 }).error, 'amount_mismatch');
  // and it is taken off the next renewal like any deduct credit
  const req = sb.renewal({ id: row.id, amount: '1200' }, '1800');
  assert.equal(sb.post(req).ok, true);
  assert.equal(sb.apply(req.opId).operation.state, 'done');
  assert.deepEqual([sb.rows('Credits')[0].status, Number(sb.rows('Payments')[0].amountPaid)], ['paid', 1800]);
});

test('transfer: fail closed — secret, uid, amount, phone, approval, and exactly ONE active patient', () => {
  const sb = box();
  assert.equal(receive(sb).error, 'unauthorized', 'no secret configured → nothing is accepted');
  sb.props.HOSPITAL_CREDIT_SECRET = 'too-short';
  assert.equal(receive(sb, { secret: 'too-short' }).error, 'unauthorized', 'a weak secret is never accepted');
  sb.props.HOSPITAL_CREDIT_SECRET = HSECRET;
  assert.equal(receive(sb, { secret: HSECRET.slice(0, -1) + 'x' }).error, 'unauthorized');
  assert.equal(receive(sb, { proxySecret: process.env.OUTPATIENT_PROXY_SECRET, secret: undefined }).error, 'unauthorized', 'the browser proxy key does not open it');
  for (const bad of ['', 'credit::c1::2026-12::1', 'crd-<script>', 'crd-1']) assert.equal(receive(sb, { creditUid: bad }).error, 'bad_credit_uid', bad);
  for (const bad of [0, -5, 'abc', 10.555, 2000000]) assert.equal(receive(sb, { amount: bad }).error, 'bad_amount', String(bad));
  assert.equal(receive(sb, { phone: '12' }).error, 'bad_phone');
  assert.equal(receive(sb, { approvedAt: '' }).error, 'not_approved');
  assert.equal(receive(sb, { approvedBy: '' }).error, 'not_approved');
  assert.equal(receive(sb, { phone: '0501234000' }).error, 'client_not_found');
  // two active patients on one phone: never guessed
  sb.seed('Clients', JSON.parse(JSON.stringify(sb.ctx.CLIENTS_HEADERS)), [Object.assign({}, CLIENT), Object.assign({}, CLIENT, { id: 'c9', name: 'כפול' })]);
  assert.equal(receive(sb).error, 'client_ambiguous');
  // a patient who finished treatment is not matched
  sb.seed('Clients', JSON.parse(JSON.stringify(sb.ctx.CLIENTS_HEADERS)), [Object.assign({}, CLIENT, { status: 'סיים טיפול' })]);
  assert.equal(receive(sb).error, 'client_not_found');
  assert.equal((sb.rows('Credits') || []).length, 0);
  assert.equal(sb.isLocked(), false);
});
