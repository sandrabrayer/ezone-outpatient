'use strict';

/* A session whose therapist has no pay rate yet — 2026-12-02, CHANGELOG-session-missing-rate.md.
 *
 * Oren, 01/12/2026 (point 8): after payment approval some therapists fail to sync —
 * «המטפל/ת אינו/ה מוכר/ת במטופלי חוץ». On 02/12 the therapists app held 46 approved
 * sessions of 9 therapists in that state: nothing recorded here, the patients' monthly
 * counters not moved, no pay rows. Cause: no usable TherapistRates row → the whole
 * session was refused.
 *
 * REAL apps-script/Code.gs in the sandbox + the shipped payout module. Synthetic names. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');
const TherapistPayout = require('../public/therapist-payout.js');
const PayoutExport = require('../public/payout-export.js');

const SECRET = 'session-outcome-secret-with-at-least-32-chars!';
const PAYROLL = 'payroll-send-secret-with-at-least-32-characters!!';
const PROXY = 'fixture-proxy-secret-with-at-least-32-characters';
const PHONE = '0501234567';
const plain = (x) => JSON.parse(JSON.stringify(x));
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const RATES = [{ name: 'מטפלת עם תעריף', flatRate: 250, intakeRate: '', followupRate: '' }];

function box(rates) {
  const sb = sandbox([], [{ id: 'c1', name: 'מטופל בדיקה', phone: PHONE, serviceType: 'פרטני', clinicalTreatmentType: 'פרטני כללי',
    sessionsPerWeek: '{"פרטני":1}', status: 'פעיל', startDate: '2026-09-01', creditsOwed: 0 }]);
  Object.assign(sb.props, { SESSION_OUTCOME_SECRET: SECRET, PAYROLL_SEND_SECRET: PAYROLL, OUTPATIENT_PROXY_SECRET: PROXY, PAYROLL_REPORT_EMAIL: 'payroll@example.co.il' });
  sb.seed('TherapistRates', plain(sb.ctx.THERAPIST_RATES_HEADERS), rates || RATES);
  sb.seed('SessionLog', plain(sb.ctx.SESSION_LOG_HEADERS), []);
  sb.mails = [];
  sb.ctx.MailApp = { sendEmail(msg) { sb.mails.push(msg); } };
  sb.ctx.Utilities.newBlob = (data, type, name) => ({ data, type, name });
  sb.send = (patch) => sb.post(Object.assign({ action: 'recordSessionOutcome', secret: SECRET, sessionId: 'sess-1', phone: PHONE,
    therapist: 'מטפלת חדשה', clinicalTreatmentType: 'פרטני כללי', date: '2026-11-10', outcome: 'happened', reportRevision: '2026-11-11T06:00:00.000Z' }, patch || {}));
  sb.log = () => sb.rows('SessionLog');
  sb.addRate = (row) => sb.seed('TherapistRates', plain(sb.ctx.THERAPIST_RATES_HEADERS), RATES.concat([row]));
  sb.view = () => sb.post({ action: 'getSessionLog', secret: PROXY, user: 'ורד', moneyScope: 'full' }).sessionLog;
  sb.payroll = (month) => sb.post({ action: 'sendPayrollReport', secret: PAYROLL, month: month || '2026-11', actorName: 'אורן' });
  return sb;
}

test('a therapist with no rate: the session IS recorded, the patient counter moves, pay stays blank and flagged', () => {
  const sb = box();
  const r = sb.send();
  assert.deepEqual([r.ok, r.sessionId, r.sessionStatus, r.payPending, r.therapistPay], [true, 'sess-1', 'consumed', true, '']);
  const row = sb.log()[0];
  assert.deepEqual([row.therapist, row.outcome, row.therapistPay, row.payModel, row.matchStatus, row.forwardedToPayroll],
    ['מטפלת חדשה', 'happened', '', 'rate_missing', 'matched', '']);
  assert.ok(Number(row.clientSessionValue) > 0, 'the revenue side is priced as usual');
  assert.equal(sb.ctx._happenedInMonth(sb.log(), 'c1', '2026-11'), 1, 'the monthly counter moved');
  // the ack is exactly what the therapists app checks (ok + sessionId + sessionStatus)
  assert.equal(r.sessionStatus, 'consumed');
  // a no-show (also a paid outcome) behaves the same; a cancellation never needed a rate
  assert.deepEqual([sb.send({ sessionId: 'sess-2', outcome: 'patient_no_show' }).payPending, sb.log()[1].payModel], [true, 'rate_missing']);
  const cancel = sb.send({ sessionId: 'sess-3', outcome: 'therapist_cancelled' });
  assert.deepEqual([cancel.ok, cancel.payPending, Number(sb.log()[2].therapistPay), sb.log()[2].payModel], [true, undefined, 0, '']);
  // a therapist WITH a rate is untouched
  const ok = sb.send({ sessionId: 'sess-4', therapist: 'מטפלת עם תעריף' });
  assert.deepEqual([ok.payPending, Number(ok.therapistPay), sb.log()[3].payModel], [undefined, 250, '']);
});

test('still refused, nothing written: no therapist name, or a name that is not a plausible person name', () => {
  const sb = box();
  for (const name of ['', '   ', 'x', '12345', '<script>alert(1)</script>', '=HYPERLINK("http://x")', 'א'.repeat(81), 'שם\nשני']) {
    const r = sb.send({ therapist: name });
    assert.deepEqual([r.ok, r.reason], [false, 'unknown_therapist'], JSON.stringify(name));
  }
  assert.equal(sb.log().length, 0);
});

test('once the rate exists the row is priced: at once on every read (nothing written by a read), and for good by a re-sent report', () => {
  const sb = box();
  sb.send();
  assert.deepEqual([sb.view()[0].therapistPay, sb.view()[0].payModel], ['', 'rate_missing']);
  sb.addRate({ name: 'מטפלת חדשה', flatRate: 300, intakeRate: '', followupRate: '' });
  assert.deepEqual([Number(sb.view()[0].therapistPay), sb.view()[0].payModel], [300, ''], 'the payout view shows the pay immediately');
  assert.deepEqual([sb.log()[0].therapistPay, sb.log()[0].payModel], ['', 'rate_missing'], 'a read wrote nothing');
  // «נסו שוב» in the therapists app sends the SAME report again: priced and stored, one row, credits unchanged
  const again = sb.send();
  assert.deepEqual([again.ok, again.payPending, Number(again.therapistPay), again.replayed], [true, undefined, 300, undefined]);
  assert.deepEqual([sb.log().length, Number(sb.log()[0].therapistPay), sb.log()[0].payModel], [1, 300, '']);
  assert.equal(Number(sb.rows('Clients')[0].creditsOwed), 0);
  assert.equal(sb.ctx._happenedInMonth(sb.log(), 'c1', '2026-11'), 1);
  // …and from now on the same report again is an ordinary replay (no reprice)
  assert.equal(sb.send().replayed, true);
  // a salaried therapist is recognised when «גלובלי» is filled in later
  const g = box();
  g.send();
  g.addRate({ name: 'מטפלת חדשה', flatRate: 'גלובלי', intakeRate: '', followupRate: '' });
  assert.deepEqual([Number(g.view()[0].therapistPay), g.view()[0].payModel], [0, 'global']);
});

test('payroll: a pending row is in no total, no CSV line and is never stamped — client and source agree, and both name who is waiting', () => {
  const sb = box();
  sb.send({ sessionId: 'a1', therapist: 'מטפלת עם תעריף' });
  sb.send({ sessionId: 'b1' });
  sb.send({ sessionId: 'b2', date: '2026-11-17', reportRevision: '2026-11-18T06:00:00.000Z' });
  sb.send({ sessionId: 'c9', therapist: 'אחר בלי תעריף', date: '2026-10-20' });
  sb.send({ sessionId: 'd1', date: '2026-12-01' }); // a LATER month is not this report's business
  const rows = sb.log();
  const client = TherapistPayout.monthlyPayoutSummary(rows, '2026-11');
  assert.deepEqual(client.therapists.map((t) => [t.therapist, t.paidCount, t.preVatTotal]), [['מטפלת עם תעריף', 1, 250]]);
  assert.deepEqual(client.rateMissing, [{ therapist: 'אחר בלי תעריף', count: 1 }, { therapist: 'מטפלת חדשה', count: 2 }]);
  const source = plain(sb.ctx._payrollSummary(rows, '2026-11'));
  assert.deepEqual(source.rateMissing, client.rateMissing, 'parity: who is waiting');
  assert.equal(plain(sb.ctx._payrollCsv(sb.ctx._payrollSummary(rows, '2026-11'))), PayoutExport.buildPayoutCsv(client), 'parity: the CSV');
  assert.doesNotMatch(PayoutExport.buildPayoutCsv(client), /מטפלת חדשה|אחר בלי תעריף/);
  assert.equal(TherapistPayout.isRateMissing({ payModel: 'rate_missing', forwardedToPayroll: '' }), true);
  assert.equal(TherapistPayout.isRateMissing({ payModel: 'rate_missing', forwardedToPayroll: '2026-11' }), false);
  assert.deepEqual(TherapistPayout.monthlyPayoutSummary([], '2026-11').rateMissing, []);

  // «הועבר לחשבת שכר» for the therapist without a rate stamps nothing and says why
  const fwd = sb.post({ action: 'markForwarded', secret: PROXY, user: 'ורד', moneyScope: 'full', therapist: 'מטפלת חדשה', month: '2026-11' });
  assert.deepEqual([fwd.ok, fwd.forwarded, fwd.rateMissing], [true, 0, 2]);
  assert.equal(sb.log().filter((r) => r.forwardedToPayroll).length, 0);

  // the email: priced rows go, pending rows are named (names + counts only) and stay open
  const sent = sb.payroll();
  assert.deepEqual([sent.ok, sent.sent, sent.sessions, sent.rateMissing], [true, true, 1, 3]);
  assert.equal(sb.mails.length, 1);
  assert.match(sb.mails[0].body, /לא נכללו בדוח 3 סשנים — חסר תעריף למטפל\/ת: אחר בלי תעריף \(1\), מטפלת חדשה \(2\)\. הם יישלחו בדוח נפרד לאחר השלמת התעריף\./);
  assert.doesNotMatch(JSON.stringify(sent), /מטפלת|250/, 'the reply the coordinator sees: counts only');
  const after = sb.log();
  assert.deepEqual(after.map((r) => [r.sessionId, r.forwardedToPayroll, r.therapistPay === '' ? '' : Number(r.therapistPay)]),
    [['a1', '2026-11', 250], ['b1', '', ''], ['b2', '', ''], ['c9', '', ''], ['d1', '', '']]);

  // nothing but pending rows: no email, and the reply still counts them
  const none = sb.payroll();
  assert.deepEqual([none.sent, none.reason, none.rateMissing], [false, 'nothing_to_send', 3]);
  assert.equal(sb.mails.length, 1);

  // the rate arrives → the next send carries exactly the late sessions and stores their pay
  sb.addRate({ name: 'מטפלת חדשה', flatRate: 300, intakeRate: '', followupRate: '' });
  const late = sb.payroll();
  assert.deepEqual([late.sent, late.sessions, late.paidSessions, late.rateMissing], [true, 2, 2, 1]);
  assert.match(sb.mails[1].attachments[0].data, /מטפלת חדשה,2,600/);
  assert.deepEqual(sb.log().map((r) => [r.sessionId, r.forwardedToPayroll, r.payModel, r.therapistPay === '' ? '' : Number(r.therapistPay)]),
    [['a1', '2026-11', '', 250], ['b1', '2026-11', '', 300], ['b2', '2026-11', '', 300], ['c9', '', 'rate_missing', ''], ['d1', '', '', 300]]);
  assert.equal(sb.isLocked(), false);
});

test('a row already sent to payroll is never re-flagged or re-priced when its rate later disappears', () => {
  const sb = box();
  sb.send({ therapist: 'מטפלת עם תעריף' });
  assert.equal(sb.payroll().sent, true);
  sb.seed('TherapistRates', plain(sb.ctx.THERAPIST_RATES_HEADERS), [{ name: 'אחרת', flatRate: 100 }]);
  const r = sb.send({ therapist: 'מטפלת עם תעריף', outcome: 'patient_no_show', reportRevision: '2026-11-12T06:00:00.000Z' });
  assert.deepEqual([r.ok, r.payPending, Number(r.therapistPay)], [true, undefined, 250]);
  assert.deepEqual([sb.log()[0].forwardedToPayroll, sb.log()[0].payModel, Number(sb.log()[0].therapistPay)], ['2026-11', '', 250]);
  assert.equal(sb.ctx._priceRateMissingRows([{ payModel: 'rate_missing', forwardedToPayroll: '2026-11', therapist: 'אחרת', outcome: 'happened', clinicalTreatmentType: 'פרטני כללי', billingType: 'פרטני' }]), 0);
});

test('the two roster spellings found on 02/12/2026 resolve to their TherapistRates names (explicit list; exact names still win)', () => {
  const sb = box([{ name: 'אילנה יופה', flatRate: 280 }, { name: 'ד"ר דריה מורן', flatRate: '', intakeRate: 900, followupRate: 700 }]);
  const a = sb.send({ sessionId: 'i1', therapist: 'יופה אילנה' });
  assert.deepEqual([a.ok, a.payPending, Number(a.therapistPay), sb.log()[0].therapist], [true, undefined, 280, 'אילנה יופה']);
  const b = sb.send({ sessionId: 'd1', therapist: 'דר"ר דריה מורן', clinicalTreatmentType: 'מעקב פסיכיאטרי' });
  assert.deepEqual([b.ok, b.payPending, Number(b.therapistPay), sb.log()[1].therapist], [true, undefined, 700, 'ד"ר דריה מורן']);
  // any other order / spelling is not an alias
  const c = sb.send({ sessionId: 'x1', therapist: 'יופה אילן' });
  assert.deepEqual([c.payPending, sb.log()[2].therapist], [true, 'יופה אילן']);
});

test('shipped client: «תשלומי מטפלים» shows the «חסר תעריף» box on every branch, as text, and the SW serves the new files', () => {
  const APP = read('public/app.js');
  const fn = APP.match(/function payoutRateMissingEl\(list\) \{([\s\S]*?)\n  \}/);
  assert.ok(fn);
  assert.doesNotMatch(fn[1], /innerHTML/, 'names come from another app — text only');
  const made = [];
  const doc = { createElement: (tag) => { const el = { tag, children: [], attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, appendChild(c) { this.children.push(c); } }; made.push(el); return el; } };
  const build = new Function('document', 'return function (list) {' + fn[1] + '};')(doc);
  assert.equal(build([]), null);
  assert.equal(build(null), null);
  const el = build([{ therapist: '<b>א</b>', count: 2 }, { therapist: 'ב', count: 1 }]);
  assert.deepEqual([el.className, el.attrs.role], ['panel payout-rate-missing', 'alert']);
  assert.equal(el.children[0].textContent, '⚠️ חסר תעריף — 3 סשנים לא נכללים בסכומים');
  assert.equal(el.children[1].textContent, '<b>א</b> (2) · ב (1)');
  assert.match(el.children[2].textContent, /TherapistRates/);
  const render = APP.slice(APP.indexOf('function renderPayouts()'), APP.indexOf('function renderPayouts()') + 4500);
  assert.equal((render.match(/if \(missingEl\) listEl\.insertBefore\(missingEl, listEl\.firstChild\);/g) || []).length, 2, 'the empty-month and empty-search branches keep it');
  assert.match(render, /if \(missingEl\) listEl\.appendChild\(missingEl\);/);
  assert.match(read('public/style.css'), /\.payout-rate-missing \{/);
  // the cache that first served the box is v50; later releases only move it up (monotonic)
  assert.ok(Number(read('public/sw.js').match(/var CACHE = 'ezone-outpatient-v(\d+)';/)[1]) >= 50);
});
