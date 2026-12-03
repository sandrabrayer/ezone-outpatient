'use strict';
/**
 * אילנה יופה (somatic, «טיפול משלים») — why her bookings / sessions did not reach OUT, 2026-12-03
 * (CHANGELOG-therapist-name-normalize.md). REAL Code.gs in the sandbox; synthetic sheets only.
 *
 *  1. A name copied between sheets can carry invisible characters (RTL mark, NBSP, double space).
 *     recordSessionOutcome refused such a spelling as `unknown_therapist`; one-time sessions
 *     compared the raw name (`therapist_mismatch`), with no alias at all.
 *  2. setClinicalType replaced a patient's WHOLE plan with the single type of the last assignment:
 *     a patient in «טיפול משפחתי, טיפול משלים» flipped every time either therapist saved.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox.js');

const SECRET = 'synthetic-normalize-fixture-only';
const CT_SECRET = 'synthetic-clinical-type-fixture-only';
const PHONE = '0501234567';
const ILANA = 'אילנA'.replace('A', 'ה') + ' יופה';      // 'אילנה יופה' (TherapistRates spelling)
const COMP = 'טיפול משלים';
const FAMILY = 'טיפול משפחתי';
const U = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function fixture(client) {
  const sb = sandbox([], [Object.assign({
    id: 'synthetic-client-i', name: 'Synthetic Patient', phone: PHONE, status: 'פעיל',
    serviceType: FAMILY + ', ' + COMP, complementaryType: 'somatic',
    sessionsPerWeek: JSON.stringify({ [FAMILY]: 1, [COMP]: 1 }), pricePerSession: 2400, billingType: 'monthly',
    billingDay: 5, startDate: '2026-10-01', creditsOwed: 0, clinicalTreatmentType: FAMILY
  }, client || {})]);
  sb.props.SESSION_OUTCOME_SECRET = SECRET;
  sb.props.CLINICAL_TYPE_SECRET = CT_SECRET;
  sb.seed('TherapistRates', sb.ctx.THERAPIST_RATES_HEADERS, [
    { name: ILANA, flatRate: 250 },
    { name: 'Synthetic Family Therapist', flatRate: 300 }
  ]);
  const post = (body) => JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(body) } }).getContent());
  const outcome = (patch) => post(Object.assign({
    action: 'recordSessionOutcome', secret: SECRET, sessionId: 'synthetic-session-i', phone: PHONE,
    therapist: ILANA, clinicalTreatmentType: COMP, date: '2026-11-16', outcome: 'happened', reportRevision: '2026-11-17T06:00:00.000Z'
  }, patch || {}));
  const clinical = (type) => post({ action: 'setClinicalType', secret: CT_SECRET, phone: PHONE, clinicalTreatmentType: type });
  return { sb, post, outcome, clinical, log: () => sb.rows('SessionLog'), client: () => sb.rows('Clients')[0] };
}

test('her complementary session is recorded under her TherapistRates name, at her rate, for every spelling that can arrive', () => {
  for (const name of [ILANA, 'יופה אילנה', 'אילנה  יופה', 'יופה  אילנה', 'אילנה יופה', '‏אילנה יופה', 'אילנה יופה‎',
    '‫אילנה יופה‬', 'אילנה​ יופה', ' ⁦יופה אילנה⁩ ', 'אילנה יופה']) {
    const f = fixture();
    const r = f.outcome({ therapist: name });
    assert.equal(r.ok, true, JSON.stringify([name, r]));
    const row = f.log()[0];
    assert.deepEqual([row.therapist, Number(row.therapistPay), row.payModel === 'rate_missing'], [ILANA, 250, false], JSON.stringify(name));
    assert.equal(f.sb.ctx._happenedInMonth(f.log(), 'synthetic-client-i', '2026-11'), 1, 'the monthly counter moves');
  }
});

test('the invisible-character fold never merges different letters', () => {
  for (const name of ['אילנה יופי', 'אילנ יופה', 'יופה', 'Synthetic Unknown']) {
    const f = fixture();
    const r = f.outcome({ therapist: name });
    assert.deepEqual([r.ok, r.payPending], [true, true], name);
    assert.notEqual(f.log()[0].therapist, ILANA, name);
  }
  // a refusal stays a refusal: digits / markup are not a name
  assert.equal(fixture().outcome({ therapist: 'אילנה <b>' }).reason, 'unknown_therapist');
});

test('a TherapistRates row typed with a stray mark / double space is still found (exactly one such row)', () => {
  const f = fixture();
  f.sb.seed('TherapistRates', f.sb.ctx.THERAPIST_RATES_HEADERS, [{ name: '‏אילנה  יופה', flatRate: 250 }]);
  const r = f.outcome({ therapist: ILANA });
  assert.equal(r.ok, true);
  assert.equal(Number(f.log()[0].therapistPay), 250);
});

test('«טיפול משלים» → somatic: the plan and subtype stay as recorded when her assignment is pushed', () => {
  const f = fixture();
  const r = f.clinical(COMP);
  assert.deepEqual([r.ok, r.matched], [true, 1]);
  const c = f.client();
  assert.equal(c.clinicalTreatmentType, COMP);
  assert.equal(c.serviceType, FAMILY + ', ' + COMP, 'a two-therapist plan is NOT replaced by the last assignment\'s type');
  assert.equal(c.complementaryType, 'somatic');
  // the family therapist's push afterwards does not flip it either
  assert.equal(f.clinical(FAMILY).ok, true);
  assert.equal(f.client().serviceType, FAMILY + ', ' + COMP);
});

test('setClinicalType keeps its documented behaviour for single-type plans and for a type the plan lacks', () => {
  const single = fixture({ serviceType: FAMILY, sessionsPerWeek: JSON.stringify({ [FAMILY]: 1 }) });
  single.clinical(COMP);
  assert.equal(single.client().serviceType, COMP, 'a single-type plan is replaced (unchanged rule)');
  const lacks = fixture({ serviceType: FAMILY + ', פרטני' });
  lacks.clinical(COMP);
  assert.equal(lacks.client().serviceType, COMP, 'a multi-type plan WITHOUT the pushed type: unchanged rule (replaced)');
  const blank = fixture({ serviceType: '' });
  blank.clinical(COMP);
  assert.equal(blank.client().serviceType, COMP);
  assert.equal(fixture().clinical('טיפול סומטי').reason, 'unknown_type', 'somatic is a SUBTYPE of «טיפול משלים», never a clinical type');
});

test('one-time session: her roster spelling matches the booked TherapistRates name; another therapist still does not', () => {
  const f = fixture();
  f.sb.seed('OneTimeSessions', f.sb.ctx.ONE_TIME_SESSION_HEADERS, [{
    id: U(1), clientId: 'synthetic-client-i', patientName: 'Synthetic Patient', phone: PHONE, catalogKey: 'x', catalogRowId: 'x@v1',
    catalogEpoch: 1, clinicalTreatmentType: COMP, priceAgorot: 50000, therapist: ILANA, date: '2026-11-20', time: '10:00',
    location: '', note: '', status: 'scheduled', statusReason: '', chargeId: '', sessionLogId: '', payloadHash: '', revision: 1,
    opLog: '[]', createdAt: '', createdBy: '', updatedAt: '', updatedBy: ''
  }]);
  const send = (therapist) => f.post({ action: 'recordSessionOutcome', secret: SECRET, oneTimeSessionId: U(1), therapist, outcome: 'happened' });
  assert.equal(send('Synthetic Family Therapist').reason, 'therapist_mismatch');
  const r = send('יופה אילנה');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(f.sb.rows('OneTimeSessions')[0].status, 'completed');
});

test('_therapistNameNorm strips only invisible characters and folds spaces', () => {
  const { sb } = fixture();
  const n = sb.ctx._therapistNameNorm;
  assert.equal(n('﻿‏אילנה  יופה‎ '), ILANA);
  assert.equal(n('ד"ר  מיכאל'), 'ד"ר מיכאל', 'quotes are kept (only the alias KEY drops them)');
  assert.equal(n(null), '');
  assert.equal(sb.ctx._therapistAliasKey('‏יופה אילנה'), 'יופה אילנה');
});

test('a line break is not "spacing": a multi-line name is still refused, nothing written', () => {
  const f = fixture();
  assert.equal(f.outcome({ therapist: 'אילנה\nיופה' }).reason, 'unknown_therapist');
  assert.equal(f.log().length, 0);
});
