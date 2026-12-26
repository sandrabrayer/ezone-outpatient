'use strict';

/* A renewal aimed at a cycle that is already PAID — 2026-12-02, CHANGELOG-renewal-paid-cycle.md.
 *
 * Oren, 01/12/2026: «לא הצלחתי לבצע חידוש תשלום». Reproduced from the shape of the production
 * record (synthetic names here): the card's nextBillingDate still named October although
 * October's payment row was paid, so «חידוש ותשלום» opened for October and could only answer
 * «כבר קיימת רשומת תשלום לחודש הזה» — no renewal could ever be recorded for that patient.
 *
 *   Code.gs (sandbox, real handlers): getRenewalState reports cycleSettled; advancePaidCycle
 *     moves ONE cell (nextBillingDate) forward, guarded, audited, idempotent; payments untouched;
 *     the ordinary renewal then works for the following cycle.
 *   server.js (real app, mocked source): the action is money — ops and controllers are refused.
 *   Shipped client (static guards): the window explains instead of offering a dead form, and a
 *     refused renewal keeps its reason + code on screen. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox.js');
const MS = require('../lib/money-scope');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const APP = read('public/app.js'), HTML = read('public/index.html'), GS = read('apps-script/Code.gs');
const plain = (x) => JSON.parse(JSON.stringify(x));

const CLIENT = (over) => Object.assign({ id: 'cA', name: 'מטופל א', phone: '0500000041', serviceType: 'פרטני', location: 'קיסריה עפרוני',
  sessionsPerWeek: '{"פרטני":1,"_units":{"פרטני":"שבוע"}}', pricePerSession: 3500, startDate: '2026-09-04', status: 'פעיל', billingType: 'monthly', billingDay: 7,
  paymentStatus: 'paid', paymentDate: '2026-10-14', nextBillingDate: '2026-10-07', creditsOwed: 0, updatedAt: '2026-11-30T10:04:25.096Z', updatedBy: 'אורן' }, over || {});
const PAY = (over) => Object.assign({ id: 'pay::cA::base::2026-10', clientId: 'cA', clientName: 'מטופל א', billingType: 'monthly', dueDate: '2026-10-07', amountDue: 3500, amountPaid: 3500,
  status: 'paid', paymentDate: '2026-10-14', method: '', notes: '', bundleSize: '', sessionsUsed: '', coverageStart: '2026-10-07', coverageEnd: '2026-11-06' }, over || {});
function book(clients, payments) {
  const sb = sandbox([], clients);
  sb.seed('Payments', plain(sb.ctx.PAYMENTS_HEADERS), payments);
  return sb;
}
const state = (sb, id = 'cA') => sb.post({ action: 'getRenewalState', user: 'אורן', moneyScope: 'full', clientId: id });
const advance = (sb, body, who = 'אורן', scope = 'full') => sb.post(Object.assign({ action: 'advancePaidCycle', user: who, moneyScope: scope, clientId: 'cA',
  expectedCycle: '2026-10-07', expectedPaymentId: 'pay::cA::base::2026-10', submissionId: 'adv-1' }, body));

test('source: getRenewalState reports the settled cycle and where the billing date should be — the day after the recorded coverage', () => {
  const sb = book([CLIENT()], [PAY()]);
  const st = state(sb);
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.cycleDate, '2026-10-07');
  assert.deepEqual(st.cycleSettled, { cycleDate: '2026-10-07', paymentId: 'pay::cA::base::2026-10', nextBillingDate: '2026-11-07',
    amountPaid: 3500, paymentDate: '2026-10-14', coverageStart: '2026-10-07', coverageEnd: '2026-11-06' });
  // a paid row that records NO coverage: the next billing-day cycle after the paid one
  const legacy = book([CLIENT()], [PAY({ coverageStart: '', coverageEnd: '' })]);
  assert.equal(state(legacy).cycleSettled.nextBillingDate, '2026-11-07');
  const endOfMonth = book([CLIENT({ billingDay: 31, nextBillingDate: '2027-01-31' })], [PAY({ id: 'pay::cA::base::2027-01-31', dueDate: '2027-01-31', paymentDate: '2027-01-31', coverageStart: '', coverageEnd: '' })]);
  assert.equal(state(endOfMonth).cycleSettled.nextBillingDate, '2027-02-28', 'clamped to the month end');
});

test('source: every ordinary case reports cycleSettled:null — unpaid, partial, no row, and a duplicate cycle still goes to review', () => {
  assert.equal(state(book([CLIENT()], [])).cycleSettled, null);
  assert.equal(state(book([CLIENT()], [PAY({ status: 'unpaid', amountPaid: 0, paymentDate: '' })])).cycleSettled, null);
  assert.equal(state(book([CLIENT()], [PAY({ status: 'partial', amountPaid: 1000 })])).cycleSettled, null);
  assert.equal(state(book([CLIENT({ nextBillingDate: '2026-11-07' })], [PAY()])).cycleSettled, null, 'the stored date is already past the paid cycle');
  const dup = state(book([CLIENT()], [PAY(), PAY({ id: 'pay::cA::2026-10' })]));
  assert.equal(dup.error, 'renewal_duplicate_cycle', 'two rows for one cycle are never auto-resolved');
  // a paid row whose coverage would move the date BACKWARDS is not advanced (ordinary refusal path stays)
  assert.equal(state(book([CLIENT()], [PAY({ coverageStart: '2026-09-01', coverageEnd: '2026-09-30' })])).cycleSettled, null);
});

test('source: advancePaidCycle moves exactly one cell forward, stamps who/when, leaves payments alone and writes one trail event', () => {
  const sb = book([CLIENT(), CLIENT({ id: 'cB', name: 'מטופל ב', phone: '0500000042', nextBillingDate: '2026-12-20' })], [PAY()]);
  const paysBefore = JSON.stringify(sb.rows('Payments'));
  const before = sb.rows('Clients').map((c) => Object.assign({}, c));
  const r = advance(sb);
  assert.deepEqual(r, { ok: true, clientId: 'cA', from: '2026-10-07', nextBillingDate: '2026-11-07' });
  const after = sb.rows('Clients');
  const changed = Object.keys(after[0]).filter((k) => String(after[0][k]) !== String(before[0][k]));
  assert.deepEqual(changed.sort(), ['nextBillingDate', 'updatedAt', 'updatedBy'].filter((k) => k !== 'updatedBy' || before[0].updatedBy !== 'אורן').sort());
  assert.equal(after[0].nextBillingDate, '2026-11-07');
  assert.equal(after[0].updatedBy, 'אורן');
  assert.deepEqual(after[1], before[1], 'the other patient is untouched');
  assert.equal(JSON.stringify(sb.rows('Payments')), paysBefore, 'no payment row was created or changed');
  const ev = sb.rows('Activity');
  assert.equal(ev.length, 1);
  assert.deepEqual([ev[0].kind, ev[0].eventId, ev[0].clientId, ev[0].actorName], ['billing_date_advanced', 'bda:adv-1', 'cA', 'אורן']);
  assert.deepEqual(JSON.parse(ev[0].detailsJson), { from: '2026-10-07', to: '2026-11-07', paymentId: 'pay::cA::base::2026-10', money: true });
  assert.equal(ev[0].summary, 'מועד הגבייה עודכן ל-07/11/2026 (התשלום של 07/10/2026 כבר רשום)');
  // a money event: an operational session never sees it
  assert.deepEqual(sb.post({ action: 'getActivity', user: 'גלית', moneyScope: 'ops' }).events, []);
  assert.equal(sb.isLocked(), false);
  // the window now opens for NOVEMBER with nothing in the way
  const st = state(sb);
  assert.deepEqual([st.ok, st.cycleDate, st.priorPayment, st.cycleSettled, st.paymentId], [true, '2026-11-07', null, null, 'pay::cA::base::2026-11-07']);
  // idempotent: the same click again changes nothing
  assert.equal(advance(sb).error, 'cycle_not_settled');
  assert.equal(advance(sb, { expectedCycle: '2026-11-07' }).error, 'cycle_not_settled');
  assert.equal(sb.rows('Activity').length, 1);
  assert.equal(sb.rows('Clients')[0].nextBillingDate, '2026-11-07');
});

test('source: fail closed — scope, name, ids, a cycle or row that is not the one the browser saw, a recovery hold', () => {
  const sb = book([CLIENT()], [PAY()]);
  assert.equal(advance(sb, {}, 'גלית', 'ops').error, 'forbidden_money_action');
  assert.equal(advance(sb, {}, '', 'full').error, 'named_session_required');
  assert.equal(advance(sb, { submissionId: '' }).error, 'bad_submission_id');
  assert.equal(advance(sb, { submissionId: 'a b' }).error, 'bad_submission_id');
  assert.equal(advance(sb, { clientId: '' }).error, 'bad_request');
  assert.equal(advance(sb, { expectedCycle: '07/10/2026' }).error, 'bad_request');
  assert.equal(advance(sb, { expectedPaymentId: '' }).error, 'bad_request');
  assert.equal(advance(sb, { clientId: 'nope' }).error, 'client_not_found');
  assert.equal(advance(sb, { expectedCycle: '2026-09-07' }).error, 'renewal_period_changed');
  assert.equal(advance(sb, { expectedPaymentId: 'pay::cA::base::2026-09' }).error, 'renewal_period_changed');
  sb.props.OUTPATIENT_RECOVERY_HOLD = '1';
  assert.equal(advance(sb).error, 'recovery_pending');
  delete sb.props.OUTPATIENT_RECOVERY_HOLD;
  assert.equal(sb.rows('Clients')[0].nextBillingDate, '2026-10-07', 'none of the refusals wrote anything');
  assert.equal(sb.sheets.Activity, undefined);
  assert.equal(sb.isLocked(), false);
  // an unpaid cycle is never "advanced" — that would hide a real debt
  const debt = book([CLIENT()], [PAY({ status: 'unpaid', amountPaid: 0, paymentDate: '' })]);
  assert.equal(advance(debt).error, 'cycle_not_settled');
  assert.equal(debt.rows('Clients')[0].nextBillingDate, '2026-10-07');
});

test('source: the action is internal (proxy secret), touches only nextBillingDate, and no header changed', () => {
  const sb = book([CLIENT()], [PAY()]);
  assert.equal(plain(sb.ctx.SOURCE_POST_AUTH).advancePaidCycle, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(JSON.parse(sb.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'advancePaidCycle', user: 'אורן', clientId: 'cA' }) }, parameter: {} }).getContent()).error, 'unauthorized');
  const mod = GS.slice(GS.indexOf('/* ===== A renewal aimed at a cycle that is already PAID'), GS.indexOf('/* ===== Payment verification (2026-12-01'))
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(mod.length > 1500);
  assert.doesNotMatch(mod, /_writeAll\(|PAYMENTS_HEADERS|setValues?\(/, 'the only write is _writeNextBillingDate (one cell) + the trail event');
  assert.equal((mod.match(/_writeNextBillingDate\(/g) || []).length, 1);
  assert.match(mod, /LockService\.getScriptLock\(\)/);
  assert.equal(plain(sb.ctx.CLIENTS_HEADERS).indexOf('nextBillingDate') > 0, true);
});

/* ---- server.js: money action ---- */
const TEST_PORT = 31899;
Object.assign(process.env, { PORT: String(TEST_PORT), APP_PIN: '424242', USER_PIN_OREN: '515151', USER_PIN_GALIT: '626262', USER_PIN_ORTAL: '737373', USER_PIN_SHLOMIT: '848484',
  SHEETS_URL: 'https://script.example.com/macros/s/AKfycbDUMMY/exec', SESSION_SECRET: 'test-session-secret-renewal-paid-cycle-0123456789' });
delete process.env.DASHBOARD_SHEETS_URL; delete process.env.OCCUPANCY_SECRET;
const calls = [];
global.fetch = async (url, init) => {
  const u = new URL(String(url)); const body = init && init.body ? JSON.parse(init.body) : null;
  if (!body && u.searchParams.get('action') === 'getCapabilities') return { status: 200, text: async () => JSON.stringify({ ok: true, capabilities: { moneyScope: true } }) };
  calls.push(body || { get: u.searchParams.get('action') });
  return { status: 200, text: async () => JSON.stringify({ ok: true, nextBillingDate: '2026-11-07' }) };
};
const { createSessionToken } = require('../lib/session');
const server = require('../server');
let httpServer;
test.before(() => { httpServer = server.start(TEST_PORT); });
test.after(() => { if (httpServer) httpServer.close(); });
function request(method, urlPath, bodyObj, headers) {
  const body = bodyObj == null ? null : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: TEST_PORT, path: urlPath, method, headers: Object.assign(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
      (res) => { let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch (_) {} resolve({ status: res.statusCode, json }); }); });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}
const cookie = (name) => ({ Cookie: 'ezone_session=' + createSessionToken(process.env.SESSION_SECRET, undefined, undefined, name) });

test('routes: advancePaidCycle is a money write — full sessions reach the source with the signed name; ops and controllers are refused first', async () => {
  for (let i = 0; i < 50; i++) { try { await request('GET', '/healthz'); break; } catch (_) { await new Promise((r) => setTimeout(r, 50)); } }
  assert.equal(MS.isMoneyAction('POST', 'advancePaidCycle'), true);
  const body = { action: 'advancePaidCycle', clientId: 'cA', expectedCycle: '2026-10-07', expectedPaymentId: 'p', submissionId: 'adv-1', user: 'ורד' };
  calls.length = 0;
  const ok = await request('POST', '/api/sheets', body, cookie('אורן'));
  assert.equal(ok.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].user, 'אורן', 'the actor is the signed name, never the body field');
  assert.equal(calls[0].moneyScope, 'full');
  calls.length = 0;
  const ops = await request('POST', '/api/sheets', body, cookie('גלית'));
  assert.deepEqual([ops.status, ops.json.error], [403, 'forbidden_money_action']);
  const ctrl = await request('POST', '/api/sheets', body, cookie('אורטל'));
  assert.deepEqual([ctrl.status, ctrl.json.error], [403, 'forbidden_controller_action']);
  assert.equal((await request('POST', '/api/sheets', body)).status, 401);
  assert.equal(calls.length, 0);
});

/* ---- shipped client ---- */
test('client: a settled cycle shows the explanation and ONE action instead of a form; nothing is sent until the button is pressed', () => {
  assert.match(HTML, /<div id="renewSettled" class="renew-recovery" role="status" hidden>\s*<p id="renewSettledText"><\/p>\s*<button type="button" class="btn btn-primary" id="renewSettledAdvance">עדכון מועד הגבייה<\/button>/);
  assert.match(APP, /if \(data\.cycleSettled && data\.cycleSettled\.nextBillingDate\) \{ showRenewalSettled\(data\); return; \}/);
  const fn = APP.slice(APP.indexOf('function showRenewalSettled(data)'), APP.indexOf('function advanceSettledCycle()'));
  assert.match(fn, /form\.hidden = true;/);
  assert.match(fn, /\$\('#renewSubmit'\)\.hidden = true;/);
  assert.match(fn, /\$\('#renewSettledText'\)\.textContent = /, 'server values are written as text, never as HTML');
  assert.doesNotMatch(fn, /innerHTML/);
  assert.match(fn, /btn\.disabled = state\.role !== 'editor';/);
  const adv = APP.slice(APP.indexOf('function advanceSettledCycle()'), APP.indexOf('async function openRenewModal(client)'));
  assert.match(adv, /apiPostAction\('advancePaidCycle', \{ clientId: cid, expectedCycle: s\.cycleDate, expectedPaymentId: s\.paymentId, submissionId: 'adv-' \+ uid\(\) \}\)/);
  assert.match(adv, /return refreshRenewalState\(cid, token\)/, 'a fresh source read decides what the window shows next');
  assert.match(APP, /settledBtn\.addEventListener\('click', advanceSettledCycle\);/);
  // the R10 finance block covers it (a tab that could not read payments sends no money write)
  assert.match(APP.match(/var FINANCE_WRITE_ACTIONS = \[([\s\S]*?)\];/)[1], /'advancePaidCycle'/);
});

test('client: a refused renewal keeps its reason and code ON SCREEN; the code is a bare identifier, never arbitrary text', () => {
  assert.match(HTML, /<p id="renewNotice" class="crm-err" role="alert" hidden><\/p>/);
  assert.match(APP, /if \(token === renewLoadToken\) renewNotice\('החידוש לא נשמר: ' \+ renewalErrorMessage\(err\), err\);/);
  const src = APP.match(/function renewNotice\(text, err\) \{([\s\S]*?)\n  \}/);
  assert.ok(src);
  const el = { textContent: '', hidden: true };
  const renewNotice = new Function('$', 'return function (text, err) {' + src[1] + '};')(() => el);
  renewNotice('החידוש לא נשמר: בדיקה', new Error('renewal_snapshot_changed'));
  assert.equal(el.textContent, 'החידוש לא נשמר: בדיקה (קוד: renewal_snapshot_changed)');
  assert.equal(el.hidden, false);
  renewNotice('החידוש לא נשמר: בדיקה', new Error('<img src=x onerror=1> HTTP 500'));
  assert.equal(el.textContent, 'החידוש לא נשמר: בדיקה', 'free text from an error is never echoed as a code');
  renewNotice('');
  assert.deepEqual([el.textContent, el.hidden], ['', true]);
  assert.match(APP, /\$\('#renewSettled'\)\.hidden = true;\s*renewNotice\(''\);/, 'opening the window clears the previous notice');
  assert.match(APP, /renewSourceState\.operation \|\| renewSourceState\.settled\) return;\s*var cid = renewClientId, token = renewLoadToken;\s*renewNotice\(''\);/, 'a new attempt clears it; a settled card can never submit the form');
});
