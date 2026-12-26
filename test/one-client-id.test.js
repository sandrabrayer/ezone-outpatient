'use strict';

/* One client ID for the Dashboard and Outpatient — 2026-12-26, CHANGELOG-one-client-id.md.
 * REAL apps-script/Code.gs (sandbox) + the shipped continuation logic. Synthetic data only. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox');
const CL = require('../public/continuation-logic.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const IDS = ['dashboardPatientId', 'dashboardPersonId', 'dashboardLeadId'];
const pick = (r) => IDS.map((k) => r[k]);
const LEAD_SECRET = 'fixture-create-lead-secret-with-32-characters';
const CREDIT_SECRET = 'fixture-hospital-credit-secret-with-32-chars';

function box(leads, clients) {
  const sb = sandbox(leads || [], clients || []);
  sb.props.CREATE_LEAD_SECRET = LEAD_SECRET;
  sb.props.HOSPITAL_CREDIT_SECRET = CREDIT_SECRET;
  sb.refer = (over) => sb.post(Object.assign({ action: 'createLead', secret: LEAD_SECRET, name: 'מטופל בדיקה', phone: '0500000001', house: 'ramot', note: '' }, over));
  let n = 0;
  sb.credit = (over) => sb.post(Object.assign({ action: 'receiveHospitalizationCredit', secret: CREDIT_SECRET, creditUid: 'crd-0000000' + (++n), amount: 100,
    phone: '0500000001', patientName: 'x', approvedAt: '2026-12-26T08:00:00Z', approvedBy: 'סנדרה' }, over));
  return sb;
}
const client = (over) => Object.assign({ id: 'c1', name: 'לקוח', phone: '0500000001', status: 'פעיל', serviceType: 'פרטני', startDate: '2026-12-01' }, over);

test('schema: the three columns are appended last on Leads, Clients and Clients-removed, and are text', () => {
  const { ctx } = sandbox();
  for (const h of ['LEADS_HEADERS', 'CLIENTS_HEADERS', 'CLIENTS_REMOVED_HEADERS']) assert.deepEqual(plain(ctx[h]).slice(-3), IDS, h);
  assert.equal(ctx.LEADS_HEADERS.length, 25);
  assert.equal(ctx.CLIENTS_HEADERS.length, 45);
  assert.equal(plain(ctx.REMOVED_LEADS_HEADERS).includes('dashboardPatientId'), false);
});

test('createLead: stores the ids; a call without them is as before; a malformed id is stored blank and the lead is kept', () => {
  const sb = box();
  assert.equal(sb.refer({ dashboardPatientId: 'p-2', dashboardPersonId: 'p-1', dashboardLeadId: 'l-1' }).ok, true);
  assert.equal(sb.refer({}).ok, true);
  assert.equal(sb.refer({}).ok, true, 'no phone dedupe');
  assert.equal(sb.refer({ dashboardPatientId: '=IMPORTXML("x")', dashboardPersonId: { a: 1 }, dashboardLeadId: 'x'.repeat(81) }).ok, true);
  assert.deepEqual(sb.rows('Leads').map(pick), [['p-2', 'p-1', 'l-1'], ['', '', ''], ['', '', ''], ['', '', '']]);
  assert.equal(sb.refer({ secret: 'wrong', dashboardPatientId: 'p-9' }).ok, false);
  assert.equal(sb.rows('Leads').length, 4);
});

test('createLead: the same referral twice is one lead; another stay, or a referral after «לא רלוונטי», is a new one', () => {
  const sb = box();
  const a = sb.refer({ dashboardPatientId: 'p-1', dashboardPersonId: 'p-1' });
  const b = sb.refer({ dashboardPatientId: 'p-1', dashboardPersonId: 'p-1', phone: '0500000077' });
  assert.deepEqual([b.ok, b.already, b.id], [true, true, a.id]);
  assert.equal(sb.refer({ dashboardPatientId: 'p-2', dashboardPersonId: 'p-1' }).already, undefined, 'a second stay');
  const l = sb.refer({ dashboardLeadId: 'l-5' });
  assert.equal(sb.refer({ dashboardLeadId: 'l-5' }).id, l.id);
  // hospitalized after that lead: the discharge is a referral of its own
  assert.equal(sb.refer({ dashboardPatientId: 'p-5', dashboardPersonId: 'p-5', dashboardLeadId: 'l-5' }).already, undefined);
  assert.equal(sb.rows('Leads').length, 4);
  const sb2 = box([{ id: 'old', name: 'א', stage: 'לא רלוונטי', dashboardPatientId: 'p-1' }]);
  assert.equal(sb2.ctx._handoffLeadState({ stage: sb2.ctx.LOST_LEAD_STAGE_HE }, false).state, 'not_relevant');
  sb2.sheets.Leads.grid[1][sb2.ctx.LEADS_HEADERS.indexOf('stage')] = sb2.ctx.LOST_LEAD_STAGE_HE;
  assert.equal(sb2.refer({ dashboardPatientId: 'p-1' }).already, undefined);
  // already a client: a late retry returns the original referral; an ended client does not block a new one
  assert.equal(box([], [client({ fromLead: 'ld', dashboardPatientId: 'p-1' })]).refer({ dashboardPatientId: 'p-1' }).id, 'ld');
  assert.equal(box([], [client({ status: 'סיים טיפול', fromLead: 'ld', dashboardPatientId: 'p-1' })]).refer({ dashboardPatientId: 'p-1' }).already, undefined);
});

test('saveAll: a browser can neither change nor blank an id; a client takes its lead\'s ids from the sheet', () => {
  const sb = box();
  const id = sb.refer({ dashboardPatientId: 'p-2', dashboardPersonId: 'p-1', dashboardLeadId: 'l-1' }).id;
  const lead = sb.rows('Leads')[0];
  const old = Object.assign({}, lead); IDS.forEach((k) => delete old[k]); // a tab from before the columns
  assert.equal(sb.save([Object.assign(old, { note: 'עודכן' })]).ok, true);
  assert.deepEqual([sb.rows('Leads')[0].note, ...pick(sb.rows('Leads')[0])], ['עודכן', 'p-2', 'p-1', 'l-1']);
  const again = sb.rows('Leads')[0];
  assert.equal(sb.save([Object.assign({}, again, { dashboardPersonId: 'evil' })]).ok, true);
  assert.deepEqual(pick(sb.rows('Leads')[0]), ['p-2', 'p-1', 'l-1']);
  assert.equal(sb.rows('Leads')[0].updatedAt, again.updatedAt, 'not an edit');
  // converted to a client
  assert.equal(sb.save([], [client({ fromLead: id, dashboardPersonId: 'evil' })]).ok, true);
  assert.deepEqual(pick(sb.rows('Clients')[0]), ['p-2', 'p-1', 'l-1']);
  const c = sb.rows('Clients')[0]; IDS.forEach((k) => delete c[k]);
  assert.equal(sb.save([], [Object.assign(c, { notes: 'x' })]).ok, true);
  assert.deepEqual([sb.rows('Clients')[0].notes, ...pick(sb.rows('Clients')[0])], ['x', 'p-2', 'p-1', 'l-1']);
  // deleted and restored: the ids come back
  const v = sb.save([], [], { explicitRemovedIds: ['c1'] });
  assert.equal(v.ok, true); assert.equal(sb.rows('Clients').length, 0);
  assert.equal(plain(sb.ctx._restoreRemovedClient({ id: 'c1' })).ok, true);
  assert.deepEqual(pick(sb.rows('Clients')[0]), ['p-2', 'p-1', 'l-1']);
});

test('saveAll: a new lead made in the browser (continuation tab) keeps valid ids only', () => {
  const sb = box();
  assert.equal(sb.save([{ id: 'n1', name: 'א', stage: 'חדש', dashboardPatientId: 'p-3', dashboardPersonId: 'p-3' }, { id: 'n2', name: 'ב', stage: 'חדש', dashboardPatientId: '=1+1' }]).ok, true);
  assert.deepEqual(sb.rows('Leads').map(pick), [['p-3', 'p-3', ''], ['', '', '']]);
});

test('a sheet from before the columns: existing rows keep every value and read back blank ids', () => {
  const sb = box();
  const H = plain(sb.ctx.CLIENTS_HEADERS);
  sb.seed('Clients', H.slice(0, 42), [client({ patientTypeOverride: 'individual', updatedAt: '2026-12-01T00:00:00.000Z' })]);
  assert.equal(sb.save([], [client({ patientTypeOverride: 'individual', updatedAt: '2026-12-01T00:00:00.000Z' })]).ok, true);
  const r = sb.rows('Clients')[0];
  assert.deepEqual([r.phone, r.patientTypeOverride, r.updatedAt, ...pick(r)], ['0500000001', 'individual', '2026-12-01T00:00:00.000Z', '', '', '']);
});

test('hospitalization credit: found by the shared id even when the phone changed; the phone only when no id names a client', () => {
  const sb = box([], [client({ id: 'c1', phone: '0500000009', fromLead: 'ld1', dashboardPatientId: 'p-2', dashboardPersonId: 'p-1' }), client({ id: 'c2' }), client({ id: 'c3', phone: '0500000003', fromLead: 'ld3' })]);
  assert.equal(sb.credit({ dashboardPatientId: 'p-7', dashboardPersonId: 'p-1' }).clientId, 'c1', 'the person, not the phone owner');
  assert.equal(sb.credit({ outpatientIds: ['ld3'], phone: '' }).clientId, 'c3', 'the lead the Dashboard created');
  assert.equal(sb.credit({ dashboardPersonId: 'p-8' }).clientId, 'c2', 'no id match: the phone');
  assert.equal(sb.credit({}).clientId, 'c2', 'as before');
  assert.equal(sb.credit({ phone: '' }).error, 'bad_phone');
  assert.equal(sb.credit({ phone: '', dashboardPersonId: 'p-8' }).error, 'client_not_found');
  assert.equal(sb.credit({ dashboardPersonId: 'p-1', outpatientIds: ['ld3'] }).error, 'client_ambiguous');
  const family = box([], [client({ dashboardPatientId: 'p-1', dashboardPersonId: 'p-1' })]);
  assert.equal(family.credit({ dashboardPersonId: 'p-2' }).error, 'client_not_found', 'a relative on the same phone');
  assert.equal(family.rows('Credits').length, 0);
});

test('getHandoffStatus: found by the Dashboard patient id', () => {
  const sb = box();
  sb.refer({ dashboardPatientId: 'p-2', dashboardPersonId: 'p-1' });
  const r = plain(sb.ctx._getHandoffStatus({ dashboardPatientIds: 'p-2' }));
  assert.deepEqual([r.results.length, r.results[0].dashboardPatientId], [1, 'p-2']);
});

test('continuation tab: linked by the shared id, else by phone, never to somebody else; milestone keys do not move', () => {
  const p = { name: 'א', phone: '0500000001', dashboardPatientId: 'p-2', dashboardPersonId: 'p-1' };
  assert.deepEqual(CL.linkPatient(p, [client({ phone: '0500000009', dashboardPersonId: 'p-1' }), client({ id: 'c2' })], []).clientId, 'c1');
  assert.equal(CL.linkPatient(p, [client()], []).clientId, 'c1');
  assert.equal(CL.linkPatient(p, [client({ dashboardPersonId: 'p-9' })], []).state, 'none');
  assert.equal(CL.linkPatient(p, [], [{ id: 'l1', dashboardPersonId: 'p-1' }]).leadId, 'l1');
  assert.equal(CL.patientRef(p), 'phone:0500000001');
});
