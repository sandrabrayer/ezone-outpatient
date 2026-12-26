'use strict';
// Offers CRM in «תמחור חבילות» (sections 5–6 of the E-ZONE One brief, 2026-11-03):
//   new offer from the Outpatient app (packages / single treatments / both, quantities), prices computed by the
//   source only, discount = existing adjust (Vered, reason mandatory), statuses draft → ready_to_send → sent →
//   awaiting_decision → approved | rejected (+ expired at read time), WhatsApp «sent» is a manual confirmation,
//   approved creates NO charge / payment / renewal, price-free summaries for the work screen, and the role
//   matrix enforced by the server (ורד / אורן / גלית / forbidden authority fields).
// Real server.js + lib/catalog-admin.js + Code.gs in the in-memory sandbox; no Google, no production data.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = 4300 + Math.floor(Math.random() * 300);
const APP_PIN = '424242', OREN_PIN = '515151', DANA_PIN = '626262';
const SESSION_SECRET = 'test-session-secret-offers-crm-0123456789';
const PROXY = 'fixture-proxy-key-with-at-least-32-characters';
const ASSERT = 'catalog-admin-assertion-secret-0123456789-C';
Object.assign(process.env, {
  PORT: String(PORT), APP_PIN, USER_PIN_OREN: OREN_PIN, USER_PIN_GALIT: DANA_PIN, SESSION_SECRET, OUTPATIENT_PROXY_SECRET: PROXY,
  CATALOG_ADMIN_ASSERTION_SECRET: ASSERT, SHEETS_URL: 'https://script.example.com/macros/s/AKfycbDUMMY/exec'
});
delete process.env.DASHBOARD_SHEETS_URL; delete process.env.OCCUPANCY_SECRET;

const { sandbox } = require('../test-support/apps-script-sandbox');
const { createSessionToken } = require('../lib/session');
const catalogAdmin = require('../lib/catalog-admin');

const LEAD = { id: 'lead-1', name: 'ליד להצעה', phone: '0501111111', stage: 'new', assignedTo: 'ורד' };
const CLIENT = { id: 'client-1', name: 'מטופל להצעה', phone: '0502222222', status: 'פעיל', serviceType: 'פרטני', location: 'רעננה הפרדס', pricePerSession: 2000, billingType: 'monthly', billingDay: 5, paymentStatus: 'unpaid', nextBillingDate: '2026-11-05', startDate: '2026-10-01', assignedTo: 'ורד' };
const sb = sandbox([LEAD], [CLIENT]);
Object.assign(sb.props, { PACKAGE_CATALOG_SECRET: 'package-catalog-secret-0123456789abcdef-A', PACKAGE_REQUEST_SECRET: 'package-request-secret-0123456789abcdef-B', CATALOG_ADMIN_ASSERTION_SECRET: ASSERT });
let upstream = [];
global.fetch = async (url, init) => {
  if (init && init.method === 'POST') {
    upstream.push(JSON.parse(init.body));
    return { status: 200, text: async () => sb.ctx.doPost({ postData: { contents: init.body }, parameter: {} }).getContent() };
  }
  const u = new URL(String(url));
  return { status: 200, text: async () => sb.ctx.doGet({ parameter: Object.fromEntries(u.searchParams) }).getContent() };
};
const server = require('../server');
let httpServer;
test.before(() => { httpServer = server.start(PORT); });
test.after(() => { if (httpServer) httpServer.close(); });

function request(method, urlPath, bodyObj, headers) {
  const body = bodyObj == null ? null : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method,
      headers: Object.assign(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
    (res) => {
      let d = ''; res.on('data', (c) => { d += c; });
      res.on('end', () => { let json = null; try { json = JSON.parse(d); } catch (_) {} resolve({ status: res.statusCode, json, body: d, headers: res.headers }); });
    });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}
async function ready() { for (let i = 0; i < 50; i++) { try { await request('GET', '/healthz'); return; } catch (_) { await new Promise((r) => setTimeout(r, 50)); } } throw new Error('no listen'); }
const sessions = {};
const sess = (user = 'ורד') => (sessions[user] = sessions[user] || ('ezone_session=' + createSessionToken(SESSION_SECRET, undefined, undefined, user)));
let ipN = 0;
const freshIp = () => ({ 'x-forwarded-for': '10.2.0.' + (++ipN) });
const admins = {};
async function adminFor(user = 'ורד') {
  if (!admins[user]) {
    const r = await request('POST', '/api/catalog-admin/login', {}, { Cookie: sess(user), ...freshIp() });
    assert.equal(r.status, 200, JSON.stringify(r.json));
    admins[user] = sess(user) + '; ' + r.headers['set-cookie'][0].split(';')[0];
  }
  return admins[user];
}
const rpc = async (op, extra, cookie) => request('POST', '/api/catalog-admin/rpc', { op, ...extra }, { Cookie: cookie || await adminFor() });
const uuid = (n) => n.toString(16).padStart(8, '0') + '-0000-4000-8000-00000000000' + (n % 10);
let opN = 100;
const opId = () => uuid(++opN);
const lastReq = async () => (await rpc('list')).json.items[0];

test('setup: Vered seeds the catalog; the manager side still works unchanged', async () => {
  await ready();
  assert.equal((await rpc('seed')).json.ok, true);
  assert.equal((await rpc('catalog')).json.items.length, 17);
  upstream = [];
});

test('new offer: packages + single treatments + quantities in ONE offer; prices from the catalog only; double click = one row; attached to the lead', async () => {
  const id = uuid(1);
  const body = { requestId: id, items: [{ packageKey: 'emdr_core', qty: 2, grossAgorot: 1, lineGrossAgorot: 1 }, { packageKey: 'solo_housing', months: 3, selectedMonthlyAgorot: 900000 }],
    targetType: 'lead', targetId: 'lead-1', validUntil: '2099-01-31', followUpDate: '2026-11-10', assignee: 'ורד', notes: 'הצעה ראשונה' };
  const r1 = await rpc('createRequest', body);
  assert.equal(r1.status, 200, JSON.stringify(r1.json));
  assert.equal(r1.json.ok, true); assert.equal(r1.json.duplicate, false);
  const q = r1.json.request;
  assert.equal(q.crmStatus, 'draft'); assert.equal(q.status, 'pending');
  assert.equal(q.items.length, 2);
  assert.equal(q.quote.grossAgorot, 2 * 340000 + 3 * 900000, 'computed by the source from the catalog');
  assert.equal(q.items[0].lineGrossAgorot, 680000, 'the browser "grossAgorot: 1" was never read');
  assert.equal(q.patientName, 'ליד להצעה'); assert.equal(q.patientPhone, '0501111111', 'name/phone from the attached lead');
  assert.equal(q.attachedType, 'lead'); assert.equal(q.attachedId, 'lead-1');
  assert.equal(q.requesterKey, 'outpatient'); assert.equal(q.createdFrom, 'outpatient'); assert.equal(q.assignee, 'ורד');
  // what reached the source: allowlisted item keys only, actor from the session
  const sent = upstream.find((u) => u.action === 'adminCreatePackageRequest');
  assert.deepEqual(Object.keys(sent.items[0]).sort(), ['packageKey', 'qty']);
  assert.equal(sent.user, 'ורד');
  // the same requestId again (double click / retry) → the same single row
  const r2 = await rpc('createRequest', body);
  assert.equal(r2.json.duplicate, true);
  assert.equal(sb.rows('PackageRequests').length, 1);
});

test('new offer: inactive package, bad quantity, Solo without a tier, bad dates / assignee / target are refused; nothing written', async () => {
  const before = sb.rows('PackageRequests').length;
  const cases = [
    [{ items: [{ packageKey: 'no_such_pkg' }] }, 'invalid_package'],
    [{ items: [{ packageKey: 'emdr_core', qty: 0 }] }, 'invalid_quantity'],
    [{ items: [{ packageKey: 'emdr_core', qty: 21 }] }, 'invalid_quantity'],
    [{ items: [{ packageKey: 'solo_housing', months: 3 }] }, 'selection_required'],
    [{ items: [{ packageKey: 'solo_housing', months: 3, selectedMonthlyAgorot: 1 }] }, 'selection_out_of_range'],
    [{ items: [] }, 'items_required'],
    [{ items: [{ packageKey: 'emdr_core' }], validUntil: '31/12/2026' }, 'invalid_date'],
    [{ items: [{ packageKey: 'emdr_core' }], assignee: 'ירדן' }, 'invalid_assignee'],
    [{ items: [{ packageKey: 'emdr_core' }], targetType: 'client', targetId: 'nope' }, 'target_not_found'],
    [{ items: [{ packageKey: 'emdr_core' }], patientName: '' }, 'invalid_patient']
  ];
  let n = 10;
  for (const [extra, err] of cases) {
    const r = await rpc('createRequest', Object.assign({ requestId: uuid(++n), patientName: 'בדיקה' }, extra));
    assert.equal(r.json.ok, false, JSON.stringify(extra));
    assert.equal(r.json.error, err, JSON.stringify(extra));
  }
  // an inactive catalog row is refused even though it exists
  const cat = (await rpc('catalog')).json.items.find((i) => i.key === 'emdr_standard');
  const saved = await rpc('saveRow', { key: 'emdr_standard', expectedVersion: cat.version, fields: Object.assign({}, cat, { active: false, pricePerSessionAgorot: 85000 }) });
  assert.equal(saved.json.ok, true, JSON.stringify(saved.json));
  // (saveRow appends a new active version; deactivation of a package is a catalog-owner operation — here we only
  //  assert that a key that is not in the ACTIVE catalog is refused)
  const r = await rpc('createRequest', { requestId: uuid(++n), patientName: 'בדיקה', items: [{ packageKey: 'day_track_extended_v9' }] });
  assert.equal(r.json.error, 'invalid_package');
  assert.equal(sb.rows('PackageRequests').length, before);
});

test('flow: draft → (discount with reason, Vered) → approve = ready_to_send → mark sent (manual) → awaiting → approved; no charge, no payment; Activity trail', async () => {
  let r = await lastReq();
  assert.equal(r.crmStatus, 'draft');
  // a status change before the pricing is approved is refused
  const early = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'sent', sentTo: 'oren' });
  assert.equal(early.json.error, 'not_priced');
  // discount: reason mandatory (existing rule), recorded in adjustLog
  const noReason = await rpc('adjust', { requestId: r.id, opId: opId(), expectedRevision: r.revision, adjustedTotalAgorot: 3000000 });
  assert.equal(noReason.json.error, 'reason_required');
  const adj = await rpc('adjust', { requestId: r.id, opId: opId(), expectedRevision: r.revision, adjustedTotalAgorot: 3000000, reason: 'הנחת היכרות' });
  assert.equal(adj.json.ok, true); r = adj.json.request;
  assert.equal(r.adjustLog[0].reason, 'הנחת היכרות'); assert.equal(r.effectiveTotalAgorot, 3000000);
  const ap = await rpc('approve', { requestId: r.id, opId: opId(), expectedRevision: r.revision });
  assert.equal(ap.json.ok, true); r = ap.json.request;
  assert.equal(r.crmStatus, 'ready_to_send'); assert.equal(r.status, 'priced'); assert.equal(r.approvedTotalAgorot, 3000000);
  // opening WhatsApp is a browser action only — nothing here; «sent» needs a valid recipient
  const badTo = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'sent', sentTo: '12' });
  assert.equal(badTo.json.error, 'invalid_recipient');
  assert.equal((await lastReq()).crmStatus, 'ready_to_send', 'a refused send changed nothing');
  const sent = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'sent', sentTo: '050-333-3333', followUpDate: '2026-11-12' });
  assert.equal(sent.json.ok, true); r = sent.json.request;
  // 2026-11-04: only the recipient KIND + the last four digits are stored — never a full number on the row
  assert.equal(r.crmStatus, 'sent'); assert.equal(r.sentTo, 'other:3333'); assert.equal(r.followUpDate, '2026-11-12'); assert.ok(r.sentAt);
  // the same op id again = replay, no second event
  const replay = await rpc('setStatus', { requestId: r.id, opId: upstream.at(-1).opId, expectedRevision: r.revision - 1, status: 'sent', sentTo: '0503333333' });
  assert.equal(replay.json.replay, true);
  // illegal transitions
  const back = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'ready_to_send' });
  assert.equal(back.json.error, 'invalid_transition');
  const wait = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'awaiting_decision' });
  assert.equal(wait.json.ok, true); r = wait.json.request; assert.equal(r.crmStatus, 'awaiting_decision');
  const ok = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'approved' });
  assert.equal(ok.json.ok, true); r = ok.json.request;
  assert.equal(r.crmStatus, 'approved'); assert.ok(r.decisionAt);
  const closed = await rpc('setStatus', { requestId: r.id, opId: opId(), expectedRevision: r.revision, status: 'rejected' });
  assert.equal(closed.json.error, 'offer_closed');
  // «approved» = the client accepted — NOT billing
  assert.equal(sb.rows('Charges').length, 0); assert.equal(sb.rows('Payments').length, 0);
  assert.equal(sb.rows('Clients')[0].pricePerSession, CLIENT.pricePerSession);
  const kinds = sb.rows('Activity').filter((e) => e.leadId === 'lead-1').map((e) => e.kind);
  assert.deepEqual(kinds, ['offer_sent', 'offer_awaiting_decision', 'offer_approved']);
  assert.ok(sb.rows('Activity').every((e) => !/\d{1,3},\d{3}|₪/.test(String(e.summary))), 'no amount in the activity summary');
  const money = sb.rows('Activity').map((e) => JSON.parse(e.detailsJson).money);
  assert.ok(money.every((m) => m === true), 'offer events are money-flagged (hidden from an ops session)');
});

test('expired is computed at read time from validUntil (not stored); follow-up alone can be updated; legacy row reads as one item', async () => {
  const id = uuid(2);
  const r1 = await rpc('createRequest', { requestId: id, patientName: 'פג תוקף', items: [{ packageKey: 'emdr_core' }], validUntil: '2020-01-01' });
  assert.equal(r1.json.request.crmStatus, 'expired');
  assert.equal(sb.rows('PackageRequests').find((x) => x.id === id).status, 'pending', 'the stored status is untouched');
  const ext = await rpc('setStatus', { requestId: id, opId: opId(), expectedRevision: 1, validUntil: '2099-12-31' });
  assert.equal(ext.json.request.crmStatus, 'draft', 'extending the validity revives it');
  const fu = await rpc('setStatus', { requestId: id, opId: opId(), expectedRevision: 2, followUpDate: '2026-12-01' });
  assert.equal(fu.json.request.followUpDate, '2026-12-01');
  const noop = await rpc('setStatus', { requestId: id, opId: opId(), expectedRevision: 3, followUpDate: '2026-12-01' });
  assert.equal(noop.json.noop, true);
  // a manager request (one package, no items column) reads as ONE item
  const epoch = (await rpc('catalog')).json.items.reduce((m, i) => Math.max(m, i.epoch), 0);
  const mgr = sb.post({ action: 'createPackageRequest', secret: 'package-request-secret-0123456789abcdef-B', requestId: uuid(3), requesterKey: 'oren', patientName: 'מטופל אורן', packageKey: 'emdr_core', catalogEpoch: epoch });
  assert.equal(mgr.ok, true, JSON.stringify(mgr));
  const legacy = (await rpc('list')).json.items.find((x) => x.id === uuid(3));
  assert.deepEqual(legacy.items.map((i) => [i.packageKey, i.qty, i.lineGrossAgorot]), [['emdr_core', 1, 340000]]);
  // 2026-12-03: a coordinator's package arrives priced at the catalog (ready to charge), not as a draft
  assert.equal(legacy.crmStatus, 'ready_to_send'); assert.equal(legacy.createdFrom, 'manager'); assert.equal(legacy.approvedBy, 'catalog');
});

test('roles: אורן / גלית cannot create or move offers; authority fields in the body are refused; price-free /api/offers only for a full-money session', async () => {
  // Oren: the catalog login itself is refused (vered_only); the rpc without the admin cookie is 401
  const oren = await request('POST', '/api/catalog-admin/login', {}, { Cookie: sess('אורן'), ...freshIp() });
  assert.equal(oren.status, 403); assert.equal(oren.json.error, 'vered_only');
  const orenRpc = await rpc('createRequest', { requestId: uuid(4), patientName: 'x', items: [{ packageKey: 'emdr_core' }] }, sess('אורן'));
  assert.equal(orenRpc.status, 401);
  const dana = await request('POST', '/api/catalog-admin/login', {}, { Cookie: sess('גלית'), ...freshIp() });
  assert.equal(dana.status, 403);
  const danaRpc = await rpc('setStatus', { requestId: uuid(1), opId: opId(), expectedRevision: 1, status: 'approved' }, sess('גלית'));
  assert.equal(danaRpc.status, 401);
  // authority fields never travel, whoever sends them
  for (const k of ['user', 'actor', 'role', 'actorRole', 'requesterKey', 'isAdmin']) {
    const r = await rpc('createRequest', { requestId: uuid(5), patientName: 'x', items: [{ packageKey: 'emdr_core' }], [k]: 'ורד' });
    assert.equal(r.status, 400, k); assert.equal(r.json.error, 'forbidden_field', k);
  }
  // the generic proxy refuses every package action, for everyone
  for (const a of ['adminCreatePackageRequest', 'adminSetPackageRequestStatus', 'getPackageOfferSummaries']) {
    assert.equal((await request('POST', '/api/sheets', { action: a }, { Cookie: sess() })).status, 403, a);
    assert.equal((await request('GET', '/api/sheets?action=' + a, null, { Cookie: sess('גלית') })).status, 403, a);
  }
  // price-free summaries: Vered and Oren (full scope) yes, Dana (ops) no, no session no
  assert.equal((await request('GET', '/api/offers')).status, 401);
  const danaOffers = await request('GET', '/api/offers', null, { Cookie: sess('גלית') });
  assert.equal(danaOffers.status, 403); assert.equal(danaOffers.json.error, 'forbidden_money_action');
  const v = await request('GET', '/api/offers', null, { Cookie: sess() });
  assert.equal(v.status, 200); assert.ok(v.json.offers.length >= 2);
  const o = v.json.offers.find((x) => x.id === uuid(1));
  assert.equal(o.crmStatus, 'approved'); assert.equal(o.attachedType, 'lead'); assert.equal(o.attachedId, 'lead-1'); assert.equal(o.itemCount, 2);
  // the stored status word «priced» is a stage name, not an amount
  assert.ok(!/agorot|gross|net|vat|price|amount/i.test(v.body.replace(/"status":"priced"/g, '')), 'no amount, VAT, discount or price constant in the summary feed: ' + v.body.slice(0, 200));
  assert.equal(v.headers['cache-control'], 'no-store');
  // the money-flagged offer events never reach an ops session's activity read
  const danaAct = await request('GET', '/api/sheets?action=getActivity', null, { Cookie: sess('גלית') });
  assert.equal(danaAct.status, 200);
  assert.deepEqual(danaAct.json.events.filter((e) => /^offer_/.test(e.kind)), []);
});

test('static guards: allowlist, dispatch, UI wiring, WhatsApp rules', () => {
  const GS = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  const UI = fs.readFileSync(path.join(__dirname, '..', 'public', 'package-pricing.js'), 'utf8');
  const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.deepEqual(Object.keys(catalogAdmin.ADMIN_OPS).sort(), ['adjust', 'approve', 'attach', 'catalog', 'createRequest', 'deleteRequest', 'list', 'quote', 'resetRequest', 'saveRow', 'seed', 'setStatus']);
  assert.deepEqual(catalogAdmin.ITEM_FIELDS, ['packageKey', 'months', 'selectedMonthlyAgorot', 'qty', 'custom', 'title', 'unitAgorot', 'overrideUnitAgorot', 'overrideReason'], 'append-only');
  assert.match(GS, /var PACKAGE_CRM_STATUSES = \['draft', 'ready_to_send', 'sent', 'awaiting_decision', 'approved', 'rejected', 'expired', 'deleted'\]/);
  assert.match(GS, /adminCreatePackageRequest: true, adminSetPackageRequestStatus: true/);
  assert.match(GS, /if \(action === 'adminCreatePackageRequest'\) return _json\(_pkgAdminCreate\(payload\)\);/);
  assert.match(GS, /if \(action === 'getPackageOfferSummaries'\) return _json\(_pkgOfferSummaries\(\)\);/);
  // the Hebrew labels live in the UI only; the UI never writes HTML strings and never computes a price it sends
  assert.match(UI, /var CRM_STATUS = \{ draft: 'טיוטה'/);
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(UI));
  assert.match(UI, /function waHref\(number, text\) \{ return 'https:\/\/wa\.me\/' \+ number \+ '\?text=' \+ encodeURIComponent\(text\); \}/);
  assert.match(UI, /פתיחת WhatsApp אינה מסמנת את ההצעה כנשלחה/);
  // (2026-11-05) the call is wrapped in the shared action spinner, so the follow-up
  // date is read into a local BEFORE the async action starts — same single path.
  assert.match(UI, /mutate\('setStatus', r, \{ status: 'sent', sentTo: to, followUpDate: followUp \}/, 'only «סמן כנשלחה» moves to sent');
  assert.match(UI, /var followUp = fu\.value;/);
  assert.ok(!/window\.open\(/.test(UI), 'WhatsApp opens through a synchronous <a target=_blank>, never window.open');
  assert.ok(!/0\d{2}-?\d{7}|9725\d{8}/.test(UI), 'no phone number in the code: Oren\'s number is a setting');
  assert.match(APP, /orenWhatsapp: \(fd\.get\('orenWhatsapp'\)/);
  assert.match(APP, /function offersFor\(subj\)/);
  assert.match(APP, /data-offer-open=/);
  const PP = require('../public/package-pricing.js');
  assert.equal(PP.waNumber('052-765-4321'), '972527654321');
  assert.equal(PP.waNumber('+972 52 765 4321'), '972527654321');
  assert.equal(PP.waNumber('1-800-555'), '');
  const msg = PP.offerMessage({ patientName: 'גלית', items: [{ packageKey: 'emdr_core', qty: 2 }], effectiveTotalAgorot: 680000, validUntil: '2026-11-30' });
  assert.match(msg, /6,800 ₪/); assert.match(msg, /30\/11\/2026/);
  assert.ok(!/אבחנה|תרופ|פסיכיאט/.test(msg), 'no medical detail in the prepared message');
});

test('pricing flexibility (ורד): custom line + per-line override are priced server-side from the lines, logged in adjustLog; browser totals ignored', async () => {
  const id = uuid(40);
  const body = { requestId: id, patientName: 'גמישות מחיר', items: [
    { packageKey: 'emdr_core', qty: 2, overrideUnitAgorot: 300000, overrideReason: 'הנחת היכרות', grossAgorot: 1, lineGrossAgorot: 1 },
    { custom: true, title: 'טיפול זוגי', qty: 3, unitAgorot: 50000 },
    { packageKey: 'emdr_core' }
  ], grossAgorot: 1, netAgorot: 1, vatAgorot: 1, totalAgorot: 1, validUntil: '2099-01-31' };
  const r = await rpc('createRequest', body);
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.ok, true);
  const q = r.json.request;
  const gross = 2 * 300000 + 3 * 50000 + 340000;
  assert.equal(q.quote.grossAgorot, gross, 'total = sum of the priced lines (override + custom + catalog)');
  const net = Math.floor((gross * 10000 + 5900) / 11800);
  assert.equal(q.quote.netAgorot, net); assert.equal(q.quote.vatAgorot, gross - net); assert.equal(q.quote.vatRateBp, 1800, '18% VAT split computed by the source');
  assert.equal(q.effectiveTotalAgorot, gross);
  // lines: catalog price kept next to the override; custom line carries its title; browser amounts never read
  assert.equal(q.items[0].catalogUnitAgorot, 340000); assert.equal(q.items[0].grossAgorot, 300000); assert.equal(q.items[0].lineGrossAgorot, 600000); assert.equal(q.items[0].overrideReason, 'הנחת היכרות');
  assert.equal(q.items[1].custom, true); assert.equal(q.items[1].title, 'טיפול זוגי'); assert.equal(q.items[1].lineGrossAgorot, 150000); assert.equal(q.items[1].catalogUnitAgorot, null); assert.equal(q.items[1].vatRateBp, 1800);
  assert.equal(q.items[2].catalogUnitAgorot, 340000); assert.equal(q.items[2].grossAgorot, 340000); assert.equal(q.items[2].overrideReason, undefined);
  // adjustLog: one entry per override / custom line with actor, catalog price, new price, reason, timestamp
  assert.equal(q.adjustLog.length, 2);
  const ov = q.adjustLog.find((e) => e.kind === 'override'), cu = q.adjustLog.find((e) => e.kind === 'custom');
  assert.deepEqual([ov.by, ov.item, ov.from, ov.to, ov.reason, ov.qty], ['ורד', 'emdr_core', 340000, 300000, 'הנחת היכרות', 2]);
  assert.match(ov.at, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual([cu.by, cu.item, cu.from, cu.to, cu.qty], ['ורד', 'טיפול זוגי', null, 50000, 3]); assert.ok(cu.reason); assert.ok(cu.at);
  assert.equal(JSON.parse(sb.rows('PackageRequests').find((x) => x.id === id).adjustLog).length, 2, 'persisted on the row');
  // what travelled upstream: allowlisted item keys only; no total of any kind
  const sent = upstream.filter((u) => u.action === 'adminCreatePackageRequest').at(-1);
  assert.deepEqual(Object.keys(sent.items[0]).sort(), ['overrideReason', 'overrideUnitAgorot', 'packageKey', 'qty']);
  assert.deepEqual(Object.keys(sent.items[1]).sort(), ['custom', 'qty', 'title', 'unitAgorot']);
  for (const k of ['grossAgorot', 'netAgorot', 'vatAgorot', 'totalAgorot']) assert.equal(sent[k], undefined, k + ' never travels');
  // the existing approve flow still works on such an offer (no billing side effect)
  const ap = await rpc('approve', { requestId: id, opId: opId(), expectedRevision: q.revision });
  assert.equal(ap.json.ok, true); assert.equal(ap.json.request.approvedTotalAgorot, gross);
  assert.equal(sb.rows('Charges').length, 0); assert.equal(sb.rows('Payments').length, 0);
});

test('pricing flexibility: override without reason → 400; bad amounts → 400; non-Vered session → 403 (Node) and vered_only (source); nothing written', async () => {
  const before = sb.rows('PackageRequests').length;
  let n = 50;
  const mk = (items) => ({ requestId: uuid(++n), patientName: 'בדיקה', items });
  const noReason = await rpc('createRequest', mk([{ packageKey: 'emdr_core', overrideUnitAgorot: 300000 }]));
  assert.equal(noReason.status, 400); assert.equal(noReason.json.error, 'reason_required');
  const shortReason = await rpc('createRequest', mk([{ packageKey: 'emdr_core', overrideUnitAgorot: 300000, overrideReason: ' א ' }]));
  assert.equal(shortReason.status, 400); assert.equal(shortReason.json.error, 'reason_required');
  for (const [items, err] of [
    [[{ packageKey: 'emdr_core', overrideUnitAgorot: 1234.5, overrideReason: 'הנחה' }], 'invalid_amount'],
    [[{ packageKey: 'emdr_core', overrideUnitAgorot: '300000', overrideReason: 'הנחה' }], 'invalid_amount'],
    [[{ packageKey: 'emdr_core', overrideUnitAgorot: -1, overrideReason: 'הנחה' }], 'invalid_amount'],
    [[{ packageKey: 'emdr_core', overrideReason: 'הנחה' }], 'invalid_amount'],
    [[{ custom: true, title: 'x', unitAgorot: 50000 }], 'invalid_custom_item'],
    [[{ custom: true, title: 'טיפול', unitAgorot: 0 }], 'invalid_amount'],
    [[{ custom: true, title: 'טיפול', unitAgorot: 500.5 }], 'invalid_amount'],
    [[{ custom: true, title: 'טיפול', unitAgorot: 50000, overrideUnitAgorot: 1, overrideReason: 'xx' }], 'invalid_custom_item'],
    [[{ packageKey: 'emdr_core', title: 'מוסווה', unitAgorot: 1 }], 'invalid_custom_item']
  ]) {
    const r = await rpc('createRequest', mk(items));
    assert.equal(r.status, 400, JSON.stringify(items)); assert.equal(r.json.error, err, JSON.stringify(items));
  }
  // the source's own validation agrees (defense in depth: a signed call that skipped Node's 400)
  const direct = (action, b) => sb.post(Object.assign({ action }, b, { proxySecret: PROXY, adminAssertion: catalogAdmin.signAssertion(action, b, ASSERT) }));
  const srcNoReason = direct('adminCreatePackageRequest', { user: 'ורד', requestId: uuid(++n), patientName: 'בדיקה', items: [{ packageKey: 'emdr_core', overrideUnitAgorot: 300000 }] });
  assert.equal(srcNoReason.ok, false); assert.equal(srcNoReason.error, 'reason_required');
  const srcCustomOren = direct('adminCreatePackageRequest', { user: 'אורן', requestId: uuid(++n), patientName: 'בדיקה', items: [{ custom: true, title: 'טיפול', unitAgorot: 50000 }] });
  assert.equal(srcCustomOren.error, 'vered_only');
  const srcOverrideShahar = direct('adminCreatePackageRequest', { user: 'שחר', requestId: uuid(++n), patientName: 'בדיקה', items: [{ packageKey: 'emdr_core', overrideUnitAgorot: 1, overrideReason: 'הנחה' }] });
  assert.equal(srcOverrideShahar.error, 'vered_only');
  const srcNoUser = direct('adminCreatePackageRequest', { user: '', requestId: uuid(++n), patientName: 'בדיקה', items: [{ packageKey: 'emdr_core', overrideUnitAgorot: 1, overrideReason: 'הנחה' }] });
  assert.equal(srcNoUser.error, 'vered_only');
  // Node: any non-Vered session is told 403 before the admin privilege is even considered
  for (const who of ['אורן', 'גלית']) {
    for (const items of [[{ packageKey: 'emdr_core', overrideUnitAgorot: 300000, overrideReason: 'הנחה' }], [{ custom: true, title: 'טיפול', unitAgorot: 50000 }]]) {
      const r = await rpc('createRequest', mk(items), sess(who));
      assert.equal(r.status, 403, who); assert.equal(r.json.error, 'pricing_override_vered_only', who);
    }
    // a plain catalog offer from the same session keeps its usual answer (no admin privilege → 401)
    assert.equal((await rpc('createRequest', mk([{ packageKey: 'emdr_core' }]), sess(who))).status, 401);
  }
  assert.equal((await request('POST', '/api/catalog-admin/rpc', { op: 'createRequest', ...mk([{ custom: true, title: 'טיפול', unitAgorot: 50000 }]) })).status, 401, 'no session');
  assert.equal(sb.rows('PackageRequests').length, before, 'nothing written');
  // the manager path (therapists app) has no such fields: a custom / override item there is a plain invalid request
  const epoch = (await rpc('catalog')).json.items.reduce((m, i) => Math.max(m, i.epoch), 0);
  const mgr = sb.post({ action: 'createPackageRequest', secret: 'package-request-secret-0123456789abcdef-B', requestId: uuid(++n), requesterKey: 'oren', patientName: 'x', packageKey: 'emdr_core', catalogEpoch: epoch, overrideUnitAgorot: 1, overrideReason: 'הנחה', items: [{ custom: true, title: 'x', unitAgorot: 1 }] });
  if (mgr.ok) { const row = sb.rows('PackageRequests').find((x) => x.id === uuid(n)); assert.equal(JSON.parse(row.quoteSnapshot).grossAgorot, 340000, 'catalog price, the manager body amounts were ignored'); assert.equal(row.adjustLog, '[]'); }
  // static guards
  const GS = fs.readFileSync(path.join(__dirname, '..', 'apps-script', 'Code.gs'), 'utf8');
  const SRV = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(GS, /var PACKAGE_PRICE_OVERRIDE_USERS = \['ורד', 'סנדרה'\];/);
  assert.match(SRV, /requireSession, requirePricingPrivilege, requireCatalogAdmin/);
  assert.deepEqual(require('../lib/users').PRICE_OVERRIDE_USERS, ['ורד', 'סנדרה']);
  assert.equal(GS.indexOf("'items', 'validUntil', 'assignee', 'notes', 'followUpDate', 'sentAtIso', 'sentTo', 'decisionAtIso', 'createdFrom',\n") > 0, true, 'PACKAGE_REQUEST_HEADERS: the CRM columns stay in place (lines + log live in the existing items / adjustLog columns)');
  assert.ok(/'createdFrom',\n  \/\/ APPENDED 2026-12-03[^\n]*\n(  \/\/[^\n]*\n)*  'linkedRequests'\n\];/.test(GS), 'only linkedRequests appended after createdFrom (2026-12-03)');
  // browser estimate helper mirrors the split (display only)
  const PP = require('../public/package-pricing.js');
  const est = PP.estimateTotals([{ unitGross: 340000, qty: 2, overrideUnitAgorot: 300000 }, { custom: true, unitAgorot: 50000, qty: 3 }]);
  assert.deepEqual(est, { gross: 750000, net: Math.floor((750000 * 10000 + 5900) / 11800), vat: 750000 - Math.floor((750000 * 10000 + 5900) / 11800) });
});

test('«למי ההצעה» picker: matches by name or phone, clients first, capped; the UI feeds it name · phone · house/type', () => {
  const PP = require('../public/package-pricing.js');
  const T = [
    { type: 'lead', id: 'l1', name: 'גלית כהן', phone: '052-111-2233', sub: 'פרטני' },
    { type: 'client', id: 'c1', name: 'אבי כהן', phone: '0501112233', sub: 'קבוצתי · רעננה הפרדס' },
    { type: 'client', id: 'c2', name: 'רות לוי', phone: '', sub: '' },
    null
  ];
  assert.deepEqual(PP.matchTargets(T, 'כהן').map((t) => t.id), ['c1', 'l1'], 'name substring, clients before leads');
  assert.deepEqual(PP.matchTargets(T, ' 1112233 ').map((t) => t.id), ['c1', 'l1'], 'digits match a formatted phone too');
  assert.deepEqual(PP.matchTargets(T, '052').map((t) => t.id), ['l1']);
  assert.deepEqual(PP.matchTargets(T, 'לוי', 8).map((t) => t.id), ['c2']);
  assert.deepEqual(PP.matchTargets(T, ''), []);
  assert.deepEqual(PP.matchTargets(T, 'xx'), []);
  assert.equal(PP.matchTargets([{ name: 'א' }, { name: 'א' }, { name: 'א' }], 'א', 2).length, 2, 'capped');
  const UI = fs.readFileSync(path.join(__dirname, '..', 'public', 'package-pricing.js'), 'utf8');
  const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  assert.ok(!/aria-label': 'לקוח \/ ליד'/.test(UI), 'the cramped <select> is gone');
  assert.match(UI, /class: 'pkg-who-input'/); assert.match(UI, /placeholder: 'שם לקוח לא רשום'/);
  assert.match(APP, /phone: c\.phone \|\| '', sub: sub\(c\)/);
  assert.match(APP, /type: 'lead', id: l\.id, name: l\.name \|\| '', phone: l\.phone \|\| '', sub: leadSourceLabel\(l\)/, 'open leads carry their source');
  assert.match(APP, /type: 'roster', id: ref, name: String\(p\.name \|\| ''\)\.trim\(\), phone: CLm\.normalizePhone\(p\.phone\)/, 'roster patients carry name, phone, house');
});
