'use strict';

/* Partial payment with an agreed balance date — 2026-12-02, CHANGELOG-partial-payment-balance.md.
 *
 * Sandra: allow a patient to pay part of the month; record it, record WHEN the balance will be paid,
 * remind to collect it, allow editing. If the balance is still unpaid after the reminders: alert the
 * therapists app to stop treatment and remind to check it really stopped.
 *
 * REAL apps-script/Code.gs in the sandbox + the shipped «היום» module + static client guards.
 * Synthetic data only. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');
const MyDay = require('../public/my-day.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const APP = read('public/app.js'), HTML = read('public/index.html'), GS = read('apps-script/Code.gs');
const TODAY = '2026-12-02';
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const CLIENT = { id: 'c1', name: 'מטופל חלקי', phone: '0500000061', status: 'פעיל', serviceType: 'פרטני', pricePerSession: 3000,
  billingType: 'monthly', billingDay: 5, nextBillingDate: '2026-12-05', startDate: '2026-10-05', paymentDate: '2026-11-05' };
const ROW = (over) => Object.assign({ id: 'pay::c1::base::2026-12-05', clientId: 'c1', clientName: 'מטופל חלקי', billingType: 'monthly', dueDate: '2026-12-05',
  amountDue: 3000, amountPaid: 1000, status: 'partial', paymentDate: '2026-12-01', method: '', notes: '', bundleSize: 0, sessionsUsed: 0,
  coverageStart: '2026-12-01', coverageEnd: '2026-12-31', balanceDueDate: '2026-12-20' }, over || {});

function box(payments) {
  const sb = sandbox([], [Object.assign({}, CLIENT)]);
  sb.ctx._todayISODate = () => TODAY; // a fixed «today» for every date rule in the source
  sb.seed('Payments', plain(sb.ctx.PAYMENTS_HEADERS), payments || []);
  sb.save = (over) => sb.post({ action: 'savePayment', user: 'אורן', moneyScope: 'full', payment: ROW(over) });
  sb.debt = () => plain(sb.ctx._getDebtStatus().clients[0]);
  return sb;
}

/* ------------------------------- source -------------------------------- */

test('source: the column is APPENDED after every earlier one and stored as text', () => {
  const sb = box();
  const h = plain(sb.ctx.PAYMENTS_HEADERS);
  assert.deepEqual(h.slice(-2), ['coverageEnd', 'balanceDueDate']);
  assert.equal(h.length, 16);
  assert.ok(plain(sb.ctx.PAYMENT_TEXT_COLUMNS).includes('balanceDueDate'));
});

test('source: a partial payment stores its agreed balance date; every other status clears it', () => {
  const sb = box();
  const r = sb.save();
  assert.deepEqual([r.ok, r.payment.balanceDueDate], [true, '2026-12-20']);
  assert.equal(sb.rows('Payments')[0].balanceDueDate, '2026-12-20');
  // editing: a new amount and a new date overwrite the same row
  assert.equal(sb.save({ amountPaid: 1500, balanceDueDate: '2026-12-27' }).ok, true);
  assert.deepEqual([sb.rows('Payments').length, Number(sb.rows('Payments')[0].amountPaid), sb.rows('Payments')[0].balanceDueDate], [1, 1500, '2026-12-27']);
  // unpaid / no status → the date is dropped, never stored
  assert.equal(sb.save({ status: 'unpaid', amountPaid: 0 }).payment.balanceDueDate, '');
  assert.equal(sb.rows('Payments')[0].balanceDueDate, '');
  // a legacy partial without a date is still accepted (intake rows, older rows)
  assert.deepEqual([sb.save({ balanceDueDate: '' }).ok, sb.rows('Payments')[0].balanceDueDate], [true, '']);
});

test('source: a bad balance date is refused before anything is written', () => {
  const sb = box();
  for (const bad of ['2026-11-30', '20/12/2026', '2026-02-30', 'soon', 42, addDays(TODAY, 181)]) {
    const r = sb.save({ balanceDueDate: bad });
    assert.deepEqual([r.ok, r.error], [false, 'invalid_balance_due_date'], JSON.stringify(bad));
  }
  assert.equal(sb.rows('Payments').length, 0);
  assert.equal(sb.save({ balanceDueDate: addDays(TODAY, 180) }).ok, true, '180 days is the limit');
  assert.equal(sb.save({ balanceDueDate: '2026-12-01' }).ok, true, 'the same day as the payment is allowed');
  assert.equal(sb.isLocked(), false);
});

test('source: the therapists-app debt gate — an agreed balance is not a debt until the day after its date', () => {
  const sb = box([ROW()]);
  assert.deepEqual([sb.debt().debtStatus, sb.debt().amountOwed], ['clear', 0], 'before the date: keep booking');
  sb.ctx._todayISODate = () => '2026-12-20';
  assert.equal(sb.debt().debtStatus, 'clear', 'on the date itself: still agreed');
  sb.ctx._todayISODate = () => '2026-12-21';
  assert.deepEqual([sb.debt().debtStatus, sb.debt().amountOwed], ['debt', 2000], 'the day after: blocked as any debt');
  // without an agreed date a partial is a debt at once (unchanged behaviour)
  const legacy = box([ROW({ balanceDueDate: '' })]);
  assert.deepEqual([legacy.debt().debtStatus, legacy.debt().amountOwed], ['debt', 2000]);
  // an unpaid row never gets an arrangement, even if a date sits in the cell
  const unpaid = box([ROW({ status: 'unpaid', amountPaid: 0 })]);
  assert.deepEqual([unpaid.debt().debtStatus, unpaid.debt().amountOwed], ['debt', 3000]);
});

test('source: a full renewal settles the partial row in place and clears the balance date; a renewal can never carry one', () => {
  const sb = box([ROW()]);
  const st = sb.post({ action: 'getRenewalState', user: 'אורן', moneyScope: 'full', clientId: 'c1' });
  assert.deepEqual([st.ok, st.cycleDate, st.priorPayment.status, st.priorPayment.balanceDueDate], [true, '2026-12-05', 'partial', '2026-12-20']);
  const req = (pay) => ({ action: 'reserveRenewal', user: 'אורן', moneyScope: 'full', opId: 'renew-' + Math.random().toString(36).slice(2), clientId: 'c1',
    snapshot: st.snapshot, cycleDate: st.cycleDate, coverageIntent: 'advance',
    patch: { pricePerSession: '3000', paymentDate: '2026-12-02', nextBillingDate: '2027-01-01' },
    payment: Object.assign({ id: st.paymentId, clientId: 'c1', clientName: 'מטופל חלקי', billingType: 'monthly', dueDate: '2026-12-05', amountDue: '3000', amountPaid: '3000',
      status: 'paid', paymentDate: '2026-12-02', method: '', notes: '', bundleSize: '', sessionsUsed: '', coverageStart: '2026-12-01', coverageEnd: '2026-12-31', balanceDueDate: '' }, pay),
    priorPayment: { id: st.paymentId, status: 'partial', amountPaid: '1000' } });
  assert.equal(sb.post(req({ balanceDueDate: '2026-12-20' })).error, 'invalid_renewal_payment', 'a full receipt never carries an agreed balance');
  const ok = req({});
  const reserved = sb.post(ok);
  assert.equal(reserved.ok, true, JSON.stringify(reserved));
  assert.equal(sb.post({ action: 'applyRenewal', user: 'אורן', moneyScope: 'full', opId: ok.opId }).operation.state, 'done');
  const row = sb.rows('Payments')[0];
  assert.deepEqual([sb.rows('Payments').length, row.status, Number(row.amountPaid), row.balanceDueDate, row.coverageStart], [1, 'paid', 3000, '', '2026-12-01']);
  assert.equal(sb.rows('Clients')[0].nextBillingDate, '2027-01-01');
  assert.equal(sb.debt().debtStatus, 'clear');
});

test('source: getMyStopAlerts adds the day sent and the sessions reported since — a date and a count only', () => {
  const sb = box();
  sb.seed(sb.ctx.STOP_ALERTS_SHEET, plain(sb.ctx.STOP_ALERTS_HEADERS), [
    { id: 'stop-1', clientId: 'c1', clientName: 'מטופל חלקי', createdAt: '2026-12-21T08:00:00.000Z', createdBy: 'Vered', status: 'read', readAt: '', note: 'פרטי', reason: 'no_payment', type: 'stop', cancelledAt: '' },
    { id: 'stop-2', clientId: 'c2', clientName: 'אחר', createdAt: '2026-12-10T08:00:00.000Z', createdBy: 'Vered', status: 'cancelled', readAt: '', note: '', reason: 'other', type: 'stop', cancelledAt: '' }
  ]);
  sb.seed('SessionLog', plain(sb.ctx.SESSION_LOG_HEADERS), [
    { sessionId: 'a', clientId: 'c1', date: '2026-12-21', outcome: 'happened' },     // same day: not «after»
    { sessionId: 'b', clientId: 'c1', date: '2026-12-23', outcome: 'happened' },
    { sessionId: 'c', clientId: 'c1', date: '2026-12-24', outcome: 'patient_no_show' },
    { sessionId: 'd', clientId: 'c1', date: '2026-12-25', outcome: 'therapist_cancelled' },
    { sessionId: 'e', clientId: 'c9', date: '2026-12-25', outcome: 'happened' }
  ]);
  assert.equal(sb.get({ action: 'getMyStopAlerts' }).error, 'unauthorized', 'internal read: the proxy secret is required');
  const list = sb.get({ action: 'getMyStopAlerts', proxySecret: process.env.OUTPATIENT_PROXY_SECRET }).myStopAlerts;
  assert.deepEqual(list, [
    { id: 'stop-1', clientId: 'c1', status: 'read', type: 'stop', sentOn: '2026-12-21', sessionsSince: 2 },
    { id: 'stop-2', clientId: 'c2', status: 'cancelled', type: 'stop', sentOn: '2026-12-10' }
  ]);
  assert.doesNotMatch(JSON.stringify(list), /פרטי|no_payment|מטופל/);
});

/* -------------------------------- «היום» -------------------------------- */

function day(info, extra) {
  return MyDay.build(Object.assign({ leads: [], clients: [Object.assign({}, CLIENT)], stopFlags: [], extraRequests: [], continuation: [], tasks: [], activity: [],
    today: TODAY, user: 'אורן', collectionsOwner: 'אורן', renewalInfo: () => info }, extra || {}));
}
const rowsOf = (m) => m.sections.reduce((a, s) => a.concat(s.rows), []);
const BAL = { row: {}, due: 3000, paid: 1000, balance: 2000, until: '2026-12-04', late: false };

test('«היום»: an agreed balance is reminded two days before and on the date — to the collections owner', () => {
  const two = rowsOf(day({ status: 'balance_pending', daysLeft: 2, renewalDate: '2026-12-04', balance: BAL }));
  assert.equal(two.length, 1);
  assert.deepEqual([two[0].kind, two[0].owner, two[0].state, two[0].money], ['balance_due', 'אורן', 'wait', true]);
  assert.equal(two[0].action, 'לגבות יתרה ₪2,000 (שולמו ₪1,000 מתוך ₪3,000)');
  assert.equal(two[0].why, 'המועד שסוכם: 04/12/2026');
  const onDay = rowsOf(day({ status: 'balance_pending', daysLeft: 0, renewalDate: TODAY, balance: Object.assign({}, BAL, { until: TODAY }) }));
  assert.deepEqual([onDay[0].state, onDay[0].why], ['today', 'היום — המועד שסוכם']);
  assert.equal(rowsOf(day({ status: 'balance_pending', daysLeft: 3, renewalDate: '2026-12-05', balance: BAL })).length, 0, 'not earlier');
  // a user without money never sees it
  assert.equal(rowsOf(day({ status: 'balance_pending', daysLeft: 0, renewalDate: TODAY, balance: BAL }, { user: 'גלית' })).length, 0);
});

test('«היום»: an unpaid balance → stop alert → «לוודא שהטיפול נעצר» → sessions after the alert are flagged', () => {
  const late = Object.assign({}, BAL, { until: '2026-11-28', late: true });
  const act = (stop) => rowsOf(day({ status: 'overdue', daysLeft: -4, renewalDate: '2026-11-28', balance: late, stop }))[0];
  const none = act({ state: '' });
  assert.deepEqual([none.kind, none.state, none.when], ['renewal_overdue', 'late', '2026-11-28']);
  assert.equal(none.action, 'יתרה ₪2,000 לא שולמה — גבייה, או לשלוח הודעת עצירת טיפול');
  assert.equal(none.why, 'היתרה הייתה אמורה להיות משולמת עד 28/11/2026');
  assert.equal(act({ state: 'sent', sentOn: '2026-11-30', sessionsSince: 0 }).action,
    'יתרה ₪2,000 לא שולמה — נשלחה הודעת עצירה ב-30/11/2026: לוודא שהטיפול נעצר (טרם טופלה באפליקציית המטפלים)');
  assert.equal(act({ state: 'sent', sentOn: '2026-11-30', sessionsSince: 2 }).action,
    'יתרה ₪2,000 לא שולמה — נשלחה הודעת עצירה ב-30/11/2026: לוודא שהטיפול נעצר (טרם טופלה באפליקציית המטפלים) · ⚠️ 2 מפגשים דווחו מאז');
  assert.equal(act({ state: 'handled', sessionsSince: 1 }).action, 'יתרה ₪2,000 לא שולמה — ⚠️ 1 מפגשים דווחו אחרי הודעת העצירה: לבדוק שהטיפול אכן נעצר');
  assert.equal(act({ state: 'handled', sessionsSince: 0 }).action, 'יתרה ₪2,000 לא שולמה — הטיפול נעצר: להמשיך גבייה');
  // an ordinary unpaid month gets the same stop follow-up
  assert.equal(rowsOf(day({ status: 'overdue', daysLeft: -3, renewalDate: '2026-11-29', stop: { state: 'sent', sentOn: '2026-11-30' } }))[0].action,
    'תשלום לא שולם — נשלחה הודעת עצירה ב-30/11/2026: לוודא שהטיפול נעצר (טרם טופלה באפליקציית המטפלים)');
  // an older host without the context keeps a sensible text
  assert.equal(rowsOf(day({ status: 'overdue', daysLeft: -3, renewalDate: '2026-11-29' }))[0].action, 'תשלום לא שולם — גבייה, או לשלוח הודעת עצירת טיפול');
});

/* --------------------------- shipped client ---------------------------- */

test('client: the arrangement rule, the card banner and the save rule are wired as specified', () => {
  // renewalInfo counts to the agreed date instead of «עצור טיפול», and enriches every overdue result
  assert.match(APP, /var arrangement = balanceArrangement\(c\);\s*if \(arrangement && !arrangement\.late\) \{\s*return \{ renewalDate: arrangement\.until, daysLeft: daysBetween\(today\(\), arrangement\.until\), status: 'balance_pending', balance: arrangement \};\s*\}\s*if \(arrangement\) return withOverdueContext\(c, \{ renewalDate: arrangement\.until, daysLeft: daysBetween\(today\(\), arrangement\.until\), status: 'overdue' \}\);/);
  assert.match(APP, /return withOverdueContext\(c, \{ renewalDate: renewal, daysLeft: daysLeft, status: status \}\);/);
  assert.match(APP, /💳 שולם חלקית — יתרה /);
  assert.match(APP, /🛑 עצור טיפול — יתרה /);
  // the browser sends the date only on a partial row
  assert.match(APP, /balanceDueDate: \(p\.status === 'partial' && fmtDate\(p\.balanceDueDate\)\) \|\| ''/);
  // «גבייה»: a partial is saved only when complete
  assert.match(APP, /if \(statusSel\.value === 'partial'\) \{ savePartialIfComplete\(\); return; \}/);
  assert.match(HTML.match(/id="renewPartial"[\s\S]*?<\/div>/)[0], /id="renewPartialBalanceDate"/);
  assert.match(HTML, /id="renewPartialOpen"[^>]*>תשלום חלקי<\/button>/);
});

test('client: partialPaymentProblem — the browser refuses what the source refuses, in Hebrew', () => {
  const fn = APP.match(/function partialPaymentProblem\(p, amountDue\) \{([\s\S]*?)\n  \}/);
  assert.ok(fn);
  const toNum = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  const check = new Function('toNum', 'fmtDate', 'today', 'addDays', 'return function (p, amountDue) {' + fn[1] + '};')(toNum, fmtDate, () => TODAY, addDays);
  const ok = { amountPaid: 1000, paymentDate: '2026-12-01', balanceDueDate: '2026-12-20' };
  assert.equal(check(ok, 3000), '');
  assert.equal(check(Object.assign({}, ok, { amountPaid: 0 }), 3000), 'יש להזין את הסכום ששולם');
  assert.equal(check(Object.assign({}, ok, { amountPaid: 3000 }), 3000), 'הסכום מכסה את כל החיוב — זה תשלום מלא');
  assert.equal(check(Object.assign({}, ok, { paymentDate: '' }), 3000), 'יש לבחור תאריך תשלום');
  assert.equal(check(Object.assign({}, ok, { paymentDate: '2026-12-03' }), 3000), 'תאריך התשלום לא יכול להיות עתידי');
  assert.equal(check(Object.assign({}, ok, { balanceDueDate: '' }), 3000), 'יש לבחור עד מתי תשולם היתרה');
  assert.equal(check(Object.assign({}, ok, { balanceDueDate: '2026-11-30' }), 3000), 'מועד היתרה לא יכול להיות לפני תאריך התשלום');
  assert.equal(check(Object.assign({}, ok, { balanceDueDate: addDays(TODAY, 181) }), 3000), 'מועד היתרה רחוק מדי (עד 180 יום מהיום)');
  assert.equal(check(Object.assign({}, ok, { balanceDueDate: addDays(TODAY, 180) }), 3000), '');
  // the server's limit is the same number
  assert.match(GS, /var BALANCE_DUE_MAX_DAYS = 180;/);
});
