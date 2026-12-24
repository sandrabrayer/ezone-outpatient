'use strict';

/* Unpaid students («סטודנט/ית») — 2026-12-24, CHANGELOG-student-therapists.md.
 * A student's session is recorded for the PATIENT exactly as anyone's (value, credits, monthly
 * counter) and is never a therapist payment: not in a payout view, not in the payroll report,
 * never forwarded, never «חסר תעריף». REAL Code.gs in the sandbox + the shipped payout modules. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox');
const Payout = require('../public/therapist-payout.js');
const PayoutExport = require('../public/payout-export.js');
const SessionOutcome = require('../public/session-outcome.js');

const SECRET = 'session-outcome-secret-with-at-least-32-chars!';
const PAYROLL = 'payroll-send-secret-with-at-least-32-characters!!';
const PHONE = '0501234567';
const plain = (x) => JSON.parse(JSON.stringify(x));
const PAID = 'מטפלת עם תעריף', SALARIED = 'מטפל גלובלי', STUDENT = 'סטודנטית סינתטית', LISTED = 'סטודנט בגיליון', MISSING = 'בלי תעריף';

function box(credits) {
  const sb = sandbox([], [{ id: 'c1', name: 'מטופל בדיקה', phone: PHONE, serviceType: 'פרטני', clinicalTreatmentType: 'פרטני כללי',
    sessionsPerWeek: '{"פרטני":1}', status: 'פעיל', startDate: '2026-09-01', creditsOwed: credits || 0 }]);
  Object.assign(sb.props, { SESSION_OUTCOME_SECRET: SECRET, PAYROLL_SEND_SECRET: PAYROLL, PAYROLL_REPORT_EMAIL: 'payroll@example.co.il' });
  sb.seed('TherapistRates', plain(sb.ctx.THERAPIST_RATES_HEADERS), [
    { name: PAID, flatRate: 250 }, { name: SALARIED, flatRate: 'גלובלי' }, { name: LISTED, flatRate: ' סטודנט/ית ' }, { name: MISSING, flatRate: '' }]);
  sb.seed('SessionLog', plain(sb.ctx.SESSION_LOG_HEADERS), []);
  sb.mails = [];
  sb.ctx.MailApp = { sendEmail(m) { sb.mails.push(m); } };
  sb.ctx.Utilities.newBlob = (data, type, name) => ({ data, type, name });
  sb.send = (p) => sb.post(Object.assign({ action: 'recordSessionOutcome', secret: SECRET, sessionId: 's1', phone: PHONE, therapist: STUDENT,
    therapistCategory: 'student', clinicalTreatmentType: 'פרטני כללי', date: '2026-11-10', outcome: 'happened', reportRevision: '2026-11-11T06:00:00.000Z' }, p));
  sb.row = (id) => sb.rows('SessionLog').find((r) => r.sessionId === (id || 's1'));
  sb.payroll = () => sb.post({ action: 'sendPayrollReport', secret: PAYROLL, month: '2026-11', actorName: 'אורן' });
  return sb;
}
const asPaid = { therapist: PAID, therapistCategory: undefined };
const patientSide = (r) => [r.outcome, Number(r.clientSessionValue), r.sessionStatus, r.creditStatus, r.matchStatus, r.clientId, r.billingType];

for (const [who, patch] of [['marked by the therapists app, no TherapistRates row', {}], ['«סטודנט/ית» in TherapistRates, no mark', { therapist: LISTED, therapistCategory: undefined }]]) {
  for (const outcome of ['happened', 'patient_no_show', 'patient_cancelled_notice', 'therapist_cancelled']) {
    test('student (' + who + '), ' + outcome + ': no therapist payment; the patient is charged / credited exactly as with a paid therapist', () => {
      const a = box(1), b = box(1);
      const r = a.send(Object.assign({ outcome }, patch));
      assert.equal(b.send(Object.assign({ outcome }, asPaid)).ok, true);
      assert.deepEqual([r.ok, r.payPending, Number(r.therapistPay)], [true, undefined, 0], JSON.stringify(r));
      assert.deepEqual([a.row().payModel, Number(a.row().therapistPay)], ['student', 0]);
      assert.deepEqual(patientSide(a.row()), patientSide(b.row()));
      assert.equal(Number(a.rows('Clients')[0].creditsOwed), Number(b.rows('Clients')[0].creditsOwed));
      assert.equal(a.ctx._happenedInMonth(a.rows('SessionLog'), 'c1', '2026-11'), b.ctx._happenedInMonth(b.rows('SessionLog'), 'c1', '2026-11'));
    });
  }
}

test('paid, salaried and missing-rate therapists are unchanged; no other category value, and no blank, is ever a student', () => {
  const sb = box();
  sb.send(Object.assign({ sessionId: 'p' }, asPaid));
  sb.send({ sessionId: 'g', therapist: SALARIED, therapistCategory: undefined });
  sb.send({ sessionId: 'm', therapist: MISSING, therapistCategory: undefined });
  assert.deepEqual(['p', 'g', 'm'].map((id) => [sb.row(id).payModel, sb.row(id).therapistPay === '' ? '' : Number(sb.row(id).therapistPay)]), [['', 250], ['global', 0], ['rate_missing', '']]);
  ['', 'Student', 'סטודנט/ית', true, ['student'], 'intern'].forEach((v, i) => {
    assert.equal(sb.send({ sessionId: 'x' + i, therapistCategory: v }).payPending, true, JSON.stringify(v));
    assert.equal(sb.row('x' + i).payModel, 'rate_missing');
  });
  for (const v of ['סטודנט/ית', ' סטודנט/ית ', 'student']) assert.equal(sb.ctx._isStudentRate(v), true, v);
  for (const v of ['', null, 0, 250, 'גלובלי', 'סטודנט', 'סטודנט/ית 100']) assert.equal(sb.ctx._isStudentRate(v), false, String(v));
});

test('the student mark wins over a rate left in the sheet', () => {
  const sb = box();
  sb.send({ therapist: PAID });
  assert.deepEqual([sb.row().payModel, Number(sb.row().therapistPay)], ['student', 0]);
});

test('payout view, CSV, «הועבר לחשבת שכר» and the report to Moran: a student is in none, and never «חסר תעריף»', () => {
  const sb = box();
  sb.send(Object.assign({ sessionId: 'p' }, asPaid));
  sb.send({ sessionId: 's' });
  sb.send({ sessionId: 'l', therapist: LISTED, therapistCategory: undefined, date: '2026-10-05' });
  const rows = sb.rows('SessionLog');
  const view = Payout.monthlyPayoutSummary(rows, '2026-11');
  assert.deepEqual(view.therapists.map((t) => [t.therapist, t.preVatTotal]), [[PAID, 250]]);
  assert.deepEqual(view.rateMissing, []);
  assert.doesNotMatch(PayoutExport.buildPayoutCsv(view), /סטודנט/);
  const source = plain(sb.ctx._payrollSummary(rows, '2026-11'));
  assert.deepEqual([source.therapists.map((t) => t.therapist), source.rateMissing, source.differences.therapists], [[PAID], [], []]);
  assert.equal(Payout.isStudentPay({ payModel: 'student' }), true);
  assert.equal(Payout.isStudentPay({ payModel: 'global' }), false);
  const fwd = sb.post({ action: 'markForwarded', therapist: STUDENT, month: '2026-11' });
  assert.deepEqual([fwd.ok, fwd.forwarded, fwd.rateMissing], [true, 0, undefined]);
  const sent = sb.payroll();
  assert.deepEqual([sent.sent, sent.sessions, sent.rateMissing || 0], [true, 1, 0]);
  assert.doesNotMatch(JSON.stringify(sb.mails), /סטודנט/);
  assert.equal(sb.row('s').forwardedToPayroll, '');
});

test('only student sessions in a month: nothing to send, no email', () => {
  const sb = box();
  sb.send();
  const r = sb.payroll();
  assert.deepEqual([r.sent, r.reason, sb.mails.length], [false, 'nothing_to_send', 0]);
});

test('the same report again is a replay; a session recorded as «חסר תעריף» before the mark is settled as a student\'s by a re-send', () => {
  const sb = box();
  sb.send();
  assert.equal(sb.send().replayed, true);
  assert.equal(sb.rows('SessionLog').length, 1);
  const old = box();
  assert.equal(old.send({ therapistCategory: undefined }).payPending, true);
  assert.equal(old.send().payPending, undefined);
  assert.deepEqual([old.rows('SessionLog').length, old.row().payModel, Number(old.row().therapistPay)], [1, 'student', 0]);
  // …or by filling the word in the sheet
  const sheet = box();
  sheet.send({ therapistCategory: undefined });
  sheet.seed('TherapistRates', plain(sheet.ctx.THERAPIST_RATES_HEADERS), [{ name: STUDENT, flatRate: 'סטודנט/ית' }]);
  const rows = sheet.rows('SessionLog'); sheet.ctx._priceRateMissingRows(rows);
  assert.deepEqual([rows[0].payModel, Number(rows[0].therapistPay)], ['student', 0]);
});

test('a correction made in Outpatient keeps a student a student — and cannot MAKE anyone one', () => {
  const sb = box();
  sb.send();
  const fix = (p) => sb.post(Object.assign({ action: 'correctSessionOutcome', user: 'ורד', moneyScope: 'full', sessionId: 's1', phone: PHONE, therapist: STUDENT,
    clinicalTreatmentType: 'פרטני כללי', date: '2026-11-10', outcome: 'patient_no_show' }, p));
  assert.equal(fix().ok, true);
  assert.deepEqual([sb.row().outcome, sb.row().payModel, Number(sb.row().therapistPay)], ['patient_no_show', 'student', 0]);
  assert.equal(fix({ therapist: PAID }).ok, true);
  assert.deepEqual([sb.row().payModel, Number(sb.row().therapistPay)], ['', 250], 'another therapist → that therapist\'s own pay');
  assert.equal(fix({ therapist: PAID, therapistCategory: 'student' }).ok, true);
  assert.deepEqual([sb.row().payModel, Number(sb.row().therapistPay)], ['', 250], 'the mark counts only on the therapists path');
});

test('a row already sent to payroll stays frozen, pay and pay model, when the therapist later becomes a student', () => {
  const sb = box();
  sb.send(asPaid);
  assert.equal(sb.payroll().sent, true);
  sb.send({ therapist: PAID, outcome: 'patient_no_show', reportRevision: '2026-11-20T06:00:00.000Z' });
  assert.deepEqual([sb.row().payModel, Number(sb.row().therapistPay), sb.row().forwardedToPayroll], ['', 250, '2026-11']);
});

test('one-time session: a student needs no rate and is recorded at 0; anyone else without a rate is still refused', () => {
  const run = (therapist, category) => {
    const sb = box();
    const id = '00000000-0000-4000-8000-000000000001';
    sb.seed('OneTimeSessions', plain(sb.ctx.ONE_TIME_SESSION_HEADERS), [{ id, clientId: 'c1', patientName: 'מטופל בדיקה', phone: PHONE, clinicalTreatmentType: 'פרטני כללי',
      priceAgorot: 45000, therapist, date: '2026-11-10', time: '10:00', status: 'scheduled', revision: 1 }]);
    const r = sb.post({ action: 'recordSessionOutcome', secret: SECRET, oneTimeSessionId: id, therapist, therapistCategory: category, outcome: 'happened' });
    return { r, row: sb.row('ots::' + id) };
  };
  for (const [name, cat] of [[STUDENT, 'student'], [LISTED, undefined]]) {
    const { r, row } = run(name, cat);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual([row.payModel, Number(row.therapistPay), Number(row.clientSessionValue)], ['student', 0, 450]);
  }
  const refused = run(MISSING);
  assert.deepEqual([refused.r.ok, refused.r.reason, refused.row], [false, 'unknown_therapist', undefined]);
  assert.equal(Number(run(PAID).row.therapistPay), 250);
});

test('the patient card says «סטודנט/ית — ללא תשלום»', () => {
  assert.deepEqual(SessionOutcome.therapistEffect({ outcome: 'happened', payModel: 'student' }), { paid: false, text: 'סטודנט/ית — ללא תשלום' });
  assert.equal(SessionOutcome.therapistEffect({ outcome: 'happened', payModel: '' }).paid, true);
});
