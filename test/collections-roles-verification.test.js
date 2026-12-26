'use strict';

/* Collections owner (role) + payment controllers + «אימות תשלומים» — 2026-12-01,
 * CHANGELOG-collections-roles-verification.md.
 *
 * Sandra: «כרגע אורן תהיה על זה וארטל/שלומית רק יוודאו שהכסף נכנס».
 *   lib (pure): the owner is ONE role constant; אורטל / שלומית are controllers — an
 *     allow-list of calls, never a money scope; they are not assignable.
 *   server.js (real app, mocked upstream): a controller session reaches only who-am-I,
 *     sign in / out and the three verification calls — everything else is 403 BEFORE any
 *     upstream call; nobody else may verify or flag; the role holder rides on /api/me.
 *   Code.gs (sandbox, real handlers): state from append-only Activity events, no Payments
 *     column, legacy rows never listed, the amount the controller saw is re-checked, a flag
 *     opens one task for the owner and a later verification closes it, replays write
 *     nothing, the cross-app debt gate and the payment rows are untouched.
 *   Browser module (pure) + static guards on the shipped files. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TEST_PORT = 31897;
const DUMMY_PIN = '424242';
const SHEETS = 'https://script.example.com/macros/s/AKfycbDUMMY/exec';
process.env.PORT = String(TEST_PORT);
process.env.APP_PIN = DUMMY_PIN;
process.env.USER_PIN_OREN = '515151';
process.env.USER_PIN_GALIT = '626262';
process.env.USER_PIN_ORTAL = '737373';
process.env.USER_PIN_SHLOMIT = '848484';
process.env.SHEETS_URL = SHEETS;
process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef0123456789';
delete process.env.DASHBOARD_SHEETS_URL;
delete process.env.OCCUPANCY_SECRET;
const PIN_OF = { 'ורד': DUMMY_PIN, 'אורן': '515151', 'גלית': '626262', 'אורטל': '737373', 'שלומית': '848484' };

const users = require('../lib/users');
const MS = require('../lib/money-scope');
const PV = require('../public/payment-verification.js');
const MyDay = require('../public/my-day.js');
const { sandbox } = require('../test-support/apps-script-sandbox.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const APP = read('public/app.js'), HTML = read('public/index.html'), SERVER = read('server.js'), GS = read('apps-script/Code.gs');
const plain = (x) => JSON.parse(JSON.stringify(x));

const calls = [];
let upstream = () => ({ status: 200, body: { ok: true } });
global.fetch = async (url, init) => {
  const u = new URL(String(url));
  const body = init && init.body ? JSON.parse(init.body) : null;
  if (!body && u.searchParams.get('action') === 'getCapabilities') {
    return { status: 200, text: async () => JSON.stringify({ ok: true, capabilities: { moneyScope: true } }) };
  }
  calls.push({ method: body ? 'POST' : 'GET', action: body ? body.action : u.searchParams.get('action'), body, url: u });
  const r = upstream(body, u);
  return { status: r.status, text: async () => JSON.stringify(r.body) };
};
const server = require('../server');
let httpServer;
test.before(() => { httpServer = server.start(TEST_PORT); });
test.after(() => { if (httpServer) httpServer.close(); });

function request(method, urlPath, bodyObj, headers) {
  const body = bodyObj == null ? null : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: TEST_PORT, path: urlPath, method,
      headers: Object.assign(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
    (res) => { let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch (_) {} resolve({ status: res.statusCode, json, text: data, headers: res.headers }); }); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
const cookies = {};
let ipSeq = 0;
async function login(user) {
  if (cookies[user]) return cookies[user];
  for (let i = 0; i < 50; i++) { try { await request('GET', '/healthz'); break; } catch (_) { await new Promise((r) => setTimeout(r, 50)); } }
  const res = await request('POST', '/api/verify-pin', { pin: PIN_OF[user], user }, { 'x-forwarded-for': '10.77.0.' + (++ipSeq) });
  assert.equal(res.status, 200, user + ' login');
  cookies[user] = (res.headers['set-cookie'] || [])[0].split(';')[0];
  return cookies[user];
}
const H = (c) => ({ Cookie: c });

/* ================= lib (pure) ================= */

test('lib: the collections role — held by אורן and ורד (2026-12-03); every holder assignable and current; controllers sign in but are never assignable', () => {
  assert.deepEqual(users.COLLECTIONS_OWNERS, ['אורן', 'ורד']);
  assert.ok(Object.isFrozen(users.COLLECTIONS_OWNERS));
  assert.equal(users.COLLECTIONS_OWNER, users.COLLECTIONS_OWNERS[0], 'the first holder receives a flagged payment\'s task');
  users.COLLECTIONS_OWNERS.forEach((n) => {
    assert.ok(users.ASSIGNEE_USERS.includes(n), n + ' can be assigned work');
    assert.ok(!users.RETIRED_SESSION_USERS.includes(n), n + ' is current');
    assert.ok(!users.CONTROLLER_USERS.includes(n), n + ' records payments, so can never be a controller');
  });
  assert.equal(users.COLLECTIONS_OWNER, 'אורן');
  assert.ok(users.ASSIGNEE_USERS.includes(users.COLLECTIONS_OWNER), 'the owner can be assigned work');
  assert.ok(!users.RETIRED_SESSION_USERS.includes(users.COLLECTIONS_OWNER));
  assert.ok(!users.CONTROLLER_USERS.includes(users.COLLECTIONS_OWNER), 'the owner records payments, so she can never be a controller');
  assert.deepEqual(users.CONTROLLER_USERS, ['אורטל', 'שלומית']);
  users.CONTROLLER_USERS.forEach((n) => {
    assert.ok(users.SESSION_USERS.includes(n), n + ' signs in');
    assert.ok(!users.ASSIGNEE_USERS.includes(n), n + ' is never an assignee');
    assert.ok(users.PERSONAL_PIN_ENV[n], n + ' has a personal PIN variable');
    assert.notEqual(n, users.SHARED_PIN_USER);
    for (const list of ['CATALOG_ADMIN_USERS', 'PRICE_OVERRIDE_USERS', 'OFFER_DELETE_USERS', 'CONTACT_VOID_USERS']) assert.ok(!users[list].includes(n), n + ' is not in ' + list);
  });
  // the pricing / void lists hold ורד and, since 2026-12-25, the owner סנדרה (CHANGELOG-add-user-sandra.md) — never a controller
  assert.deepEqual([users.CATALOG_ADMIN_USERS, users.PRICE_OVERRIDE_USERS, users.OFFER_DELETE_USERS, users.CONTACT_VOID_USERS], Array(4).fill(['ורד', 'סנדרה']));
  // the role name lives in lib/users.js and Code.gs only — the browser reads it from /api/me
  assert.doesNotMatch(APP, /COLLECTIONS_OWNER\s*=|collectionsOwner\s*[:=]\s*'אורן'/);
});

test('lib: a controller is its own scope — never full, never money-allowed; the allow-list is exactly three calls', () => {
  for (const n of users.CONTROLLER_USERS) {
    assert.equal(MS.scopeOf(n), 'controller');
    assert.equal(MS.moneyAllowed(n), false);
    assert.equal(MS.isController(n), true);
  }
  for (const n of ['ורד', 'אורן', 'גלית', '', null, 'ירדן', 'מישהו']) assert.equal(MS.isController(n), false, JSON.stringify(n));
  assert.deepEqual([MS.scopeOf('ורד'), MS.scopeOf('אורן'), MS.scopeOf('גלית')], ['full', 'full', 'ops'], 'existing scopes unchanged');
  assert.deepEqual(plain(MS.CONTROLLER_GET_ACTIONS), ['getPaymentVerifications']);
  assert.deepEqual(plain(MS.CONTROLLER_POST_ACTIONS), ['verifyPayment', 'flagPayment']);
  assert.deepEqual(plain(MS.CONTROLLER_API_PATHS), ['/me', '/users', '/verify-pin', '/logout', '/version']);
  assert.equal(MS.controllerActionAllowed('GET', 'getPaymentVerifications'), true);
  assert.equal(MS.controllerActionAllowed('POST', 'verifyPayment'), true);
  assert.equal(MS.controllerActionAllowed('POST', 'flagPayment'), true);
  for (const [m, a] of [['GET', 'getData'], ['GET', 'getPayments'], ['GET', 'verifyPayment'], ['POST', 'getPaymentVerifications'], ['POST', 'saveAll'], ['POST', 'savePayment'],
    ['POST', ''], ['POST', undefined], ['PUT', 'verifyPayment'], ['DELETE', 'flagPayment'], ['GET', 'GETPAYMENTVERIFICATIONS']]) {
    assert.equal(MS.controllerActionAllowed(m, a), false, m + ' ' + a);
  }
  assert.equal(MS.isControllerOnlyAction('verifyPayment'), true);
  assert.equal(MS.isControllerOnlyAction('flagPayment'), true);
  assert.equal(MS.isControllerOnlyAction('savePayment'), false);
  // the verification read carries amounts: an operational session may not ask for it
  assert.equal(MS.isMoneyAction('GET', 'getPaymentVerifications'), true);
  // recording payments is not something a controller can ever do
  for (const a of MS.MONEY_POST_ACTIONS) assert.equal(MS.controllerActionAllowed('POST', a), false, a);
});

/* ================= server.js ================= */

test('routes: a controller reaches who-am-I, the names, logout and the verification calls — with the scope and the signed name stamped by the server', async () => {
  const o = await login('אורטל');
  let r = await request('GET', '/api/me', null, H(o));
  assert.deepEqual(r.json, { ok: true, user: 'אורטל', moneyScope: 'controller', collectionsOwner: 'אורן', collectionsOwners: ['אורן', 'ורד'] });
  r = await request('GET', '/api/users', null, H(o)); assert.equal(r.status, 200);
  r = await request('GET', '/api/version', null, H(o)); assert.equal(r.status, 200);

  calls.length = 0;
  upstream = () => ({ status: 200, body: { ok: true, from: '2026-12-01', items: [{ paymentId: 'p1', amountPaid: 1200, state: 'reported', clientName: 'מטופל' }] } });
  r = await request('GET', '/api/sheets?action=getPaymentVerifications', null, H(o));
  assert.equal(r.status, 200);
  assert.equal(r.json.items[0].amountPaid, 1200, 'the amount she verifies is NOT stripped');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url.searchParams.get('moneyScope'), 'controller');

  calls.length = 0;
  upstream = () => ({ status: 200, body: { ok: true, item: { paymentId: 'p1', state: 'verified' } } });
  r = await request('POST', '/api/sheets', { action: 'verifyPayment', paymentId: 'p1', amountPaid: 1200, submissionId: 'pv-1', user: 'ורד' }, H(o));
  assert.equal(r.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.user, 'אורטל', 'the actor is the SIGNED name, never the body field');
  assert.equal(calls[0].body.moneyScope, 'controller');
  assert.equal(calls[0].body.proxySecret, process.env.OUTPATIENT_PROXY_SECRET);
  r = await request('POST', '/api/sheets', { action: 'flagPayment', paymentId: 'p1', amountPaid: 1200, reason: 'לא נמצא', submissionId: 'pv-2' }, H(await login('שלומית')));
  assert.equal(r.status, 200);
  assert.equal(calls[1].body.user, 'שלומית');
  // a forged authority field is refused like for everyone else
  r = await request('POST', '/api/sheets', { action: 'verifyPayment', paymentId: 'p1', amountPaid: 1200, submissionId: 'pv-3', moneyScope: 'full' }, H(o));
  assert.equal(r.status, 400);
  assert.equal(r.json.error, 'forbidden_field');
});

test('routes: EVERYTHING else is 403 for a controller before any upstream call — reads, writes, tasks, pricing, continuation, offers, debug, pay constants', async () => {
  const o = await login('אורטל'), s = await login('שלומית');
  upstream = () => ({ status: 200, body: { ok: true, leads: [], clients: [] } });
  for (const ck of [o, s]) {
    calls.length = 0;
    const gets = ['/api/sheets', '/api/sheets?action=getData', '/api/sheets?action=getPayments', '/api/sheets?action=getCharges', '/api/sheets?action=getSettings',
      '/api/sheets?action=getTasks', '/api/sheets?action=getActivity', '/api/sheets?action=getSessionLog', '/api/sheets?action=getCredits', '/api/sheets?action=getTherapistNames',
      '/api/sheets?action=getOneTimeSessions', '/api/sheets?action=getStopFlags', '/api/sheets?action=verifyPayment', '/api/sheets?action=saveAll',
      '/api/Sheets?action=getData', '/api/sheets/?action=getData', '/api/sheets?action=getPaymentVerifications&action=getData',
      '/api/continuation-roster', '/api/continuation-sync/preview', '/api/offers', '/api/catalog-admin/status',
      '/api/debug/env', '/api/debug/routes', '/api/debug/cache', '/api/debug/last-load', '/api/nope'];
    for (const p of gets) {
      const r = await request('GET', p, null, H(ck));
      assert.equal(r.status, 403, 'GET ' + p);
      assert.equal(r.json.error, 'forbidden_controller_action', 'GET ' + p);
    }
    const posts = [['/api/sheets', {}], ['/api/sheets', { action: 'saveAll', leads: [], clients: [] }], ['/api/sheets', { action: 'savePayment', payment: {} }],
      ['/api/sheets', { action: 'updatePayment' }], ['/api/sheets', { action: 'applyRenewal' }], ['/api/sheets', { action: 'createTask', task: {} }],
      ['/api/sheets', { action: 'logContact' }], ['/api/sheets', { action: 'saveSettings' }], ['/api/sheets', { action: 'getPaymentVerifications' }],
      ['/api/sheets', { action: ['verifyPayment'] }], ['/api/sheets', [{ action: 'verifyPayment' }]],
      ['/api/continuation-sync', {}], ['/api/catalog-admin/login', { pin: '1' }], ['/api/catalog-admin/rpc', { op: 'list' }], ['/api/debug/cache/clear', {}]];
    for (const [p, b] of posts) {
      const r = await request('POST', p, b, H(ck));
      assert.equal(r.status, 403, 'POST ' + p + ' ' + JSON.stringify(b));
      assert.equal(r.json.error, 'forbidden_controller_action');
    }
    for (const m of ['PUT', 'DELETE', 'PATCH']) assert.equal((await request(m, '/api/sheets', { action: 'verifyPayment' }, H(ck))).status, 403, m);
    assert.equal(calls.length, 0, 'nothing reached the source');
    // the price / pay constants are refused like for an operational session
    assert.equal((await request('GET', '/therapist-pay.js', null, H(ck))).status, 403);
    assert.equal((await request('GET', '/treatment-map.js', null, H(ck))).status, 403);
  }
  // the app shell itself still loads (the page then shows only «אימות תשלומים»)
  assert.equal((await request('GET', '/', null, H(o))).status, 200);
  assert.equal((await request('GET', '/payment-verification.js', null, H(o))).status, 200);
});

test('routes: nobody but a controller may verify or flag — ורד, אורן and גלית are 403 before any upstream call; the read is open to a full session, closed to ops', async () => {
  upstream = () => ({ status: 200, body: { ok: true, items: [] } });
  for (const name of ['ורד', 'אורן', 'גלית']) {
    const ck = await login(name);
    calls.length = 0;
    for (const action of ['verifyPayment', 'flagPayment']) {
      const r = await request('POST', '/api/sheets', { action, paymentId: 'p1', amountPaid: 1200, reason: 'x', submissionId: 'pv-9' }, H(ck));
      assert.equal(r.status, 403, name + ' ' + action);
      assert.equal(r.json.error, 'controller_only_action');
    }
    assert.equal(calls.length, 0);
  }
  calls.length = 0;
  assert.equal((await request('GET', '/api/sheets?action=getPaymentVerifications', null, H(await login('אורן')))).status, 200, 'the owner sees what waits (read-only)');
  assert.equal((await request('GET', '/api/sheets?action=getPaymentVerifications', null, H(await login('ורד')))).status, 200);
  assert.equal(calls.length, 2);
  const d = await request('GET', '/api/sheets?action=getPaymentVerifications', null, H(await login('גלית')));
  assert.equal(d.status, 403);
  assert.equal(d.json.error, 'forbidden_money_action');
  assert.equal(calls.length, 2, 'the operational read never left the server');
  // no session at all
  assert.equal((await request('GET', '/api/sheets?action=getPaymentVerifications')).status, 401);
  assert.equal((await request('POST', '/api/sheets', { action: 'verifyPayment' })).status, 401);
  // the existing sessions are untouched by the gate
  upstream = () => ({ status: 200, body: { ok: true, leads: [], clients: [] } });
  assert.equal((await request('GET', '/api/sheets?action=getData&fresh=1', null, H(await login('אורן')))).status, 200);
  assert.deepEqual((await request('GET', '/api/me', null, H(await login('אורן')))).json, { ok: true, user: 'אורן', moneyScope: 'full', collectionsOwner: 'אורן', collectionsOwners: ['אורן', 'ורד'] });
});

test('routes: the gate is mounted before every /api route and decides from the signed cookie only', () => {
  const gateAt = SERVER.indexOf("app.use('/api', controllerGate);");
  assert.ok(gateAt > 0, 'mounted');
  const firstRoute = SERVER.search(/\napp\.(get|post)\('\/api\//);
  assert.ok(gateAt < firstRoute, 'before the first /api route');
  assert.ok(gateAt > SERVER.indexOf("app.use(express.json({ limit: '2mb' }));"), 'after the body parser (POST actions are read from the parsed body)');
  assert.match(SERVER, /function controllerGate\(req, res, next\) \{\s*const who = sessionUserFromRequest\(req\);[\s\S]{0,400}?if \(!moneyScope\.isController\(who\) \|\| !userCanSignIn\(who\)\) return next\(\);/);
  // a tampered / foreign cookie is not a controller session and not a session at all
  assert.equal(MS.isController(server.readSessionUser ? '' : ''), false);
});

/* ================= Code.gs (sandbox) ================= */

const PAY = (over) => Object.assign({ id: 'pay::C1::base::2026-12', clientId: 'C1', clientName: 'דוד לוי', billingType: 'monthly', dueDate: '2026-12-03',
  amountDue: 1200, amountPaid: 1200, status: 'paid', paymentDate: '2026-12-03', method: 'העברה בנקאית', notes: 'אסמכתא 4471', bundleSize: '', sessionsUsed: '',
  coverageStart: '2026-12-03', coverageEnd: '2027-01-02' }, over || {});
function book(payments) {
  const sb = sandbox([], [{ id: 'C1', name: 'דוד לוי', phone: '0501234567', status: 'פעיל' }, { id: 'C2', name: 'רות כהן', phone: '0507654321', status: 'פעיל' }]);
  sb.seed('Payments', plain(sb.ctx.PAYMENTS_HEADERS), payments);
  return sb;
}
const list = (sb, scope = 'controller') => sb.get({ action: 'getPaymentVerifications', proxySecret: sb.props.OUTPATIENT_PROXY_SECRET, moneyScope: scope });
const act = (sb, action, who, body) => sb.post(Object.assign({ action, user: who, moneyScope: MS.scopeOf(who) }, body));
const details = (row) => JSON.parse(row.detailsJson || '{}');

test('source: the role lists mirror lib/users.js; the actions are internal (proxy secret) and no sheet schema changed', () => {
  const sb = book([]);
  assert.deepEqual(plain(sb.ctx.PAYMENT_CONTROLLER_USERS), users.CONTROLLER_USERS);
  assert.equal(sb.ctx.COLLECTIONS_OWNER, users.COLLECTIONS_OWNER);
  assert.equal(sb.ctx.CARE_ASSIGNEES_OK(sb.ctx.COLLECTIONS_OWNER), true, 'the owner can hold a task');
  assert.equal(plain(sb.ctx.SOURCE_GET_AUTH).getPaymentVerifications, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(plain(sb.ctx.SOURCE_POST_AUTH).verifyPayment, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(plain(sb.ctx.SOURCE_POST_AUTH).flagPayment, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(plain(sb.ctx.SOURCE_GET_AUTH).verifyPayment, undefined, 'never a GET');
  // append-only invariants: nothing was added to any header by this feature (balanceDueDate was APPENDED
  // later, 2026-12-02, by CHANGELOG-partial-payment-balance.md — after every earlier column)
  assert.deepEqual(plain(sb.ctx.PAYMENTS_HEADERS), ['id', 'clientId', 'clientName', 'billingType', 'dueDate', 'amountDue', 'amountPaid', 'status', 'paymentDate', 'method', 'notes', 'bundleSize', 'sessionsUsed', 'coverageStart', 'coverageEnd', 'balanceDueDate']);
  assert.equal(plain(sb.ctx.ACTIVITY_HEADERS).length, 12);
  assert.equal(plain(sb.ctx.TASKS_HEADERS).length, 22);
  assert.equal(sb.ctx.PAYMENT_VERIFICATION_FROM, '2026-12-01');
  // without the proxy secret the read answers nothing
  assert.equal(sb.get({ action: 'getPaymentVerifications' }).error, 'unauthorized');
  assert.equal(JSON.parse(sb.ctx.doPost({ postData: { contents: JSON.stringify({ action: 'verifyPayment', user: 'אורטל', paymentId: 'x', amountPaid: 1, submissionId: 's' }) }, parameter: {} }).getContent()).error, 'unauthorized');
});

test('source read: only payments recorded since the start date wait; legacy, unpaid and zero rows are never listed; oldest first; ops is refused; nothing is created', () => {
  const sb = book([
    PAY({ id: 'p-dec-b', paymentDate: '2026-12-09', dueDate: '2026-12-09', amountPaid: 800, amountDue: 800, clientId: 'C2', clientName: 'רות כהן' }),
    PAY({ id: 'p-dec-a' }),
    PAY({ id: 'p-nov', paymentDate: '2026-11-30', dueDate: '2026-11-30' }),                      // the day before the start: legacy
    PAY({ id: 'p-start', paymentDate: '2026-12-01', dueDate: '2026-11-25', amountPaid: 500 }),   // paid ON the start date
    PAY({ id: 'p-unpaid', amountPaid: 0, status: 'unpaid', paymentDate: '' }),
    PAY({ id: 'p-unpaid-typed', amountPaid: 300, status: 'לא שולם' }),                           // explicit «לא שולם» is not a payment
    PAY({ id: 'p-partial', amountPaid: 400, status: 'שולם חלקית', paymentDate: '2026-12-05' }),
    PAY({ id: 'p-nodate-new', paymentDate: '', dueDate: '2026-12-20', amountPaid: 700 }),        // no payment date: the cycle date decides
    PAY({ id: 'p-nodate-old', paymentDate: '', dueDate: '2026-10-20' }),
    PAY({ id: 'p-nodates', paymentDate: '', dueDate: '' })                                       // nothing to date it by: legacy
  ]);
  const r = list(sb);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.from, '2026-12-01');
  assert.equal(r.collectionsOwner, 'אורן');
  assert.deepEqual(r.items.map((i) => i.paymentId), ['p-start', 'p-dec-a', 'p-partial', 'p-dec-b', 'p-nodate-new']);
  r.items.forEach((i) => assert.equal(i.state, 'reported'));
  const a = r.items.find((i) => i.paymentId === 'p-dec-a');
  assert.deepEqual(a, { paymentId: 'p-dec-a', clientId: 'C1', clientName: 'דוד לוי', dueDate: '2026-12-03', paymentDate: '2026-12-03', coverageStart: '2026-12-03', coverageEnd: '2027-01-02',
    amountDue: 1200, amountPaid: 1200, status: 'paid', method: 'העברה בנקאית', notes: 'אסמכתא 4471', state: 'reported', by: '', at: '', reason: '' });
  assert.equal(r.items.find((i) => i.paymentId === 'p-partial').status, 'partial');
  // full session: the same list (read-only panel); ops: refused
  assert.deepEqual(list(sb, 'full').items.map((i) => i.paymentId), r.items.map((i) => i.paymentId));
  assert.equal(list(sb, 'ops').error, 'forbidden_money_action');
  // a READ never creates a sheet
  assert.equal(sb.sheets.Activity, undefined);
  assert.equal(sb.sheets.Tasks, undefined);
  // no Payments sheet at all = an empty list, not an error
  assert.deepEqual(list(sandbox()).items, []);
});

test('source verify: controllers only, the amount she saw is re-checked, one append-only event, idempotent; the payment row is never touched', () => {
  const sb = book([PAY(), PAY({ id: 'p-nov', paymentDate: '2026-11-10', dueDate: '2026-11-10' }), PAY({ id: 'p-unpaid', amountPaid: 0, status: 'unpaid' })]);
  const before = JSON.stringify(sb.rows('Payments'));
  const id = 'pay::C1::base::2026-12';
  // fail closed: who
  for (const who of ['אורן', 'ורד', 'גלית', '', 'ירדן', 'ortal']) assert.equal(act(sb, 'verifyPayment', who, { paymentId: id, amountPaid: 1200, submissionId: 'v0' }).error, 'forbidden_user', who);
  // a full-scope flag on the payload does not make a controller out of anyone
  assert.equal(sb.post({ action: 'verifyPayment', user: 'אורן', moneyScope: 'controller', paymentId: id, amountPaid: 1200, submissionId: 'v0' }).error, 'forbidden_user');
  // fail closed: what
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200 }).error, 'bad_submission_id');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200, submissionId: 'a b' }).error, 'bad_submission_id');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { amountPaid: 1200, submissionId: 'v1' }).error, 'bad_payment_id');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: '<b>x</b>', amountPaid: 1200, submissionId: 'v1' }).error, 'bad_payment_id');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'x'.repeat(161), amountPaid: 1200, submissionId: 'v1' }).error, 'bad_payment_id');
  for (const amt of [undefined, null, '', 'abc', 0, -5, NaN]) assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: amt, submissionId: 'v1' }).error, 'bad_amount', String(amt));
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'nope', amountPaid: 1200, submissionId: 'v1' }).error, 'not_found');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'p-unpaid', amountPaid: 1200, submissionId: 'v1' }).error, 'not_paid');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'p-nov', amountPaid: 1200, submissionId: 'v1' }).error, 'not_required', 'a legacy payment is not offered and not verifiable');
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1199.99, submissionId: 'v1' }).error, 'payment_changed', 'she confirms the amount she saw — not whatever is there now');
  assert.equal(sb.sheets.Activity, undefined, 'none of the refusals wrote anything');
  // the verification
  const ok = act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200, submissionId: 'v2' });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.equal(ok.replayed, false);
  assert.equal(ok.item.state, 'verified'); assert.equal(ok.item.by, 'אורטל'); assert.ok(ok.item.at);
  const ev = sb.rows('Activity');
  assert.equal(ev.length, 1);
  assert.equal(ev[0].eventId, 'payv:v2'); assert.equal(ev[0].kind, 'payment_verified'); assert.equal(ev[0].actorName, 'אורטל'); assert.equal(ev[0].clientId, 'C1');
  assert.deepEqual(details(ev[0]), { paymentId: id, amountAgorot: 120000, closedTaskId: '', money: true });
  assert.equal(ev[0].summary, 'התשלום אומת בבנק: ₪1,200');
  // idempotent: the same click again, a second controller, a fresh submission id — nothing more is written
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200, submissionId: 'v2' }).replayed, true);
  assert.equal(act(sb, 'verifyPayment', 'שלומית', { paymentId: id, amountPaid: 1200, submissionId: 'v3' }).replayed, true);
  assert.equal(sb.rows('Activity').length, 1);
  assert.equal(JSON.stringify(sb.rows('Payments')), before, 'the Payments sheet is byte-for-byte what it was');
  assert.equal(sb.isLocked(), false, 'the script lock is released');
  // and the list shows it as verified (kept on screen for the audit window)
  assert.equal(list(sb).items.find((i) => i.paymentId === id).state, 'verified');
});

test('source flag: a reason is required; ONE collection task opens for the owner; verifying later closes it; a second flag writes nothing', () => {
  const sb = book([PAY()]);
  const id = 'pay::C1::base::2026-12';
  assert.equal(act(sb, 'flagPayment', 'אורן', { paymentId: id, amountPaid: 1200, reason: 'לא נמצא', submissionId: 'f0' }).error, 'forbidden_user');
  assert.equal(act(sb, 'flagPayment', 'שלומית', { paymentId: id, amountPaid: 1200, submissionId: 'f1' }).error, 'missing_reason');
  assert.equal(act(sb, 'flagPayment', 'שלומית', { paymentId: id, amountPaid: 1200, reason: ' x ', submissionId: 'f1' }).error, 'missing_reason');
  assert.equal(act(sb, 'flagPayment', 'שלומית', { paymentId: id, amountPaid: 999, reason: 'לא נמצא בבנק', submissionId: 'f1' }).error, 'payment_changed');
  assert.equal(sb.sheets.Tasks, undefined);
  const f = act(sb, 'flagPayment', 'שלומית', { paymentId: id, amountPaid: 1200, reason: 'לא נמצא בבנק עד 05/12', submissionId: 'f2' });
  assert.equal(f.ok, true, JSON.stringify(f));
  assert.equal(f.item.state, 'flagged'); assert.equal(f.item.reason, 'לא נמצא בבנק עד 05/12'); assert.equal(f.item.by, 'שלומית');
  assert.equal(f.taskId, 'task-payflag-f2');
  const tasks = sb.rows('Tasks');
  assert.equal(tasks.length, 1);
  const t = tasks[0];
  assert.deepEqual([t.id, t.kind, t.clientId, t.assignee, t.status, t.source, t.createdBy, String(t.money), t.reason],
    ['task-payflag-f2', 'collection', 'C1', 'אורן', 'open', 'manual', 'שלומית', 'true', 'לא נמצא בבנק עד 05/12']);
  assert.equal(t.title, 'תשלום סומן לבירור — ₪1,200');
  assert.match(String(t.dueDate), /^\d{4}-\d{2}-\d{2}$/, 'due today — it is work for now');
  assert.deepEqual(sb.rows('Activity').map((e) => e.kind), ['task_created', 'payment_flagged']);
  // the list carries the reason; a second flag (same or other controller) is a replay
  assert.deepEqual([list(sb).items[0].state, list(sb).items[0].reason], ['flagged', 'לא נמצא בבנק עד 05/12']);
  assert.equal(act(sb, 'flagPayment', 'אורטל', { paymentId: id, amountPaid: 1200, reason: 'שוב', submissionId: 'f3' }).replayed, true);
  assert.equal(sb.rows('Tasks').length, 1); assert.equal(sb.rows('Activity').length, 2);
  // the task is a MONEY task: an operational session never sees it or its trail
  assert.deepEqual(sb.post({ action: 'getTasks', user: 'גלית', moneyScope: 'ops' }).tasks, []);
  assert.deepEqual(sb.post({ action: 'getActivity', user: 'גלית', moneyScope: 'ops' }).events, []);
  assert.equal(sb.post({ action: 'getTasks', user: 'אורן', moneyScope: 'full' }).tasks.length, 1, 'the owner sees it');
  // the money turned up: verifying a flagged payment is allowed and closes the open task
  const v = act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200, submissionId: 'v9' });
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(v.closedTaskId, 'task-payflag-f2');
  const done = sb.rows('Tasks')[0];
  assert.deepEqual([done.status, done.doneBy, done.outcome], ['done', 'אורטל', 'התשלום אומת על ידי אורטל']);
  assert.deepEqual(sb.rows('Activity').map((e) => e.kind), ['task_created', 'payment_flagged', 'task_completed', 'payment_verified']);
  assert.equal(list(sb).items[0].state, 'verified');
  assert.equal(sb.isLocked(), false);
});

test('source: a task the owner already closed stays as she left it; an amount edited after a decision needs a fresh look', () => {
  const sb = book([PAY()]);
  const id = 'pay::C1::base::2026-12';
  act(sb, 'flagPayment', 'אורטל', { paymentId: id, amountPaid: 1200, reason: 'הסכום בבנק 1,000', submissionId: 'f1' });
  // the owner handles it: closes the task herself and corrects the amount on the payment
  const closed = sb.post({ action: 'completeTask', user: 'אורן', moneyScope: 'full', id: 'task-payflag-f1', outcome: 'תוקן ל-1,000', submissionId: 'c1' });
  assert.equal(closed.ok, true, JSON.stringify(closed));
  const sh = sb.sheets.Payments, col = plain(sb.ctx.PAYMENTS_HEADERS).indexOf('amountPaid') + 1;
  sh.getRange(2, col).setValue(1000);
  // the flag was about ₪1,200 — the corrected ₪1,000 waits again, with no stale reason on it
  let item = list(sb).items[0];
  assert.deepEqual([item.state, item.amountPaid, item.reason, item.by], ['reported', 1000, '', '']);
  // the controller cannot confirm the OLD amount
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1200, submissionId: 'v1' }).error, 'payment_changed');
  const v = act(sb, 'verifyPayment', 'אורטל', { paymentId: id, amountPaid: 1000, submissionId: 'v2' });
  assert.equal(v.ok, true); assert.equal(v.closedTaskId, '', 'the task was already done — untouched');
  assert.equal(sb.rows('Tasks')[0].outcome, 'תוקן ל-1,000');
  assert.equal(sb.rows('Tasks')[0].doneBy, 'אורן');
  // and a later edit of a VERIFIED amount un-verifies it
  sh.getRange(2, col).setValue(1100);
  item = list(sb).items[0];
  assert.deepEqual([item.state, item.amountPaid], ['reported', 1100]);
});

test('source: verification never reaches the debt gate, the payments read or the renewal state — a reported or flagged payment is PAID everywhere', () => {
  const sb = book([PAY(), PAY({ id: 'pay::C2::base::2026-12', clientId: 'C2', clientName: 'רות כהן', amountDue: 900, amountPaid: 300, status: 'partial' })]);
  sb.props.DEBT_STATUS_SECRET = 'fixture-debt-status-key-with-at-least-32-chars';
  const debt = () => JSON.stringify(sb.get({ action: 'getDebtStatus', secret: sb.props.DEBT_STATUS_SECRET }));
  const pays = () => JSON.stringify(sb.get({ action: 'getPayments', proxySecret: sb.props.OUTPATIENT_PROXY_SECRET }));
  const d0 = debt(), p0 = pays();
  assert.match(d0, /"debtStatus":"clear"/, 'C1 paid in full → clear, although nobody verified it');
  assert.match(d0, /"amountOwed":600/, 'C2 owes the unpaid part only');
  act(sb, 'flagPayment', 'אורטל', { paymentId: 'pay::C1::base::2026-12', amountPaid: 1200, reason: 'לא נמצא בבנק', submissionId: 'f1' });
  assert.equal(debt(), d0, 'a flag does not create a debt or block treatment');
  act(sb, 'verifyPayment', 'שלומית', { paymentId: 'pay::C2::base::2026-12', amountPaid: 300, submissionId: 'v1' });
  assert.equal(debt(), d0);
  assert.equal(pays(), p0, 'getPayments answers exactly what it answered before');
  // the module reads Payments and Activity only — never the journal, the clients or the charges
  // (code only: the module's own comments name the things it must not touch)
  const mod = GS.slice(GS.indexOf('/* ===== Payment verification (2026-12-01'), GS.indexOf('/* ===== Handoff status feed for the Dashboard'))
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  assert.ok(mod.length > 2000);
  assert.doesNotMatch(mod, /CLIENTS_HEADERS|CHARGES_HEADERS|FINANCIAL_OP|nextBillingDate|_getDebtStatus|_rowOwed|creditsOwed/);
  assert.doesNotMatch(mod, /_writeAll\([^,]+, PAYMENTS_HEADERS|_ensureSheet\('Payments'/, 'the Payments sheet is read, never written or created');
  assert.equal((mod.match(/LockService\.getScriptLock\(\)/g) || []).length, 2, 'both writes run under the script lock');
  assert.equal((mod.match(/OUTPATIENT_RECOVERY_HOLD/g) || []).length, 2, 'both writes respect the recovery hold');
});

test('source: a recovery hold refuses both writes; two rows sharing an id are never guessed between', () => {
  const sb = book([PAY({ id: 'dup' }), PAY({ id: 'dup', clientId: 'C2' }), PAY({ id: 'solo' })]);
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'dup', amountPaid: 1200, submissionId: 'v1' }).error, 'ambiguous_payment');
  assert.equal(act(sb, 'flagPayment', 'אורטל', { paymentId: 'dup', amountPaid: 1200, reason: 'כפול', submissionId: 'f1' }).error, 'ambiguous_payment');
  sb.props.OUTPATIENT_RECOVERY_HOLD = '1';
  assert.equal(act(sb, 'verifyPayment', 'אורטל', { paymentId: 'solo', amountPaid: 1200, submissionId: 'v2' }).error, 'recovery_pending');
  assert.equal(act(sb, 'flagPayment', 'אורטל', { paymentId: 'solo', amountPaid: 1200, reason: 'בדיקה', submissionId: 'f2' }).error, 'recovery_pending');
  delete sb.props.OUTPATIENT_RECOVERY_HOLD;
  assert.equal(sb.sheets.Activity, undefined);
  assert.equal(sb.isLocked(), false);
});

/* ================= browser module (pure) ================= */

test('module: groups by state, oldest waiting first, totals without float dust; unknown rows are dropped, never shown as waiting', () => {
  const g = PV.group([
    { paymentId: 'b', state: 'reported', amountPaid: 20.2, paymentDate: '2026-12-09' },
    { paymentId: 'a', state: 'reported', amountPaid: 10.1, paymentDate: '2026-12-02' },
    { paymentId: 'a', state: 'verified', amountPaid: 999 },                 // duplicate id: first wins
    { paymentId: 'f', state: 'flagged', amountPaid: 300, reason: 'לא נמצא', by: 'אורטל', at: '2026-12-10T08:00:00.000Z' },
    { paymentId: 'v1', state: 'verified', amountPaid: 50, at: '2026-12-05T08:00:00.000Z' },
    { paymentId: 'v2', state: 'verified', amountPaid: 60, at: '2026-12-08T08:00:00.000Z' },
    { paymentId: 'x', state: 'paid', amountPaid: 1 }, { state: 'reported', amountPaid: 1 }, null, 'text'
  ]);
  assert.deepEqual(g.reported.map((r) => r.paymentId), ['a', 'b']);
  assert.deepEqual(g.flagged.map((r) => r.paymentId), ['f']);
  assert.deepEqual(g.verified.map((r) => r.paymentId), ['v2', 'v1'], 'newest decision first');
  assert.deepEqual(g.totals, { reported: { count: 2, amount: 30.3 }, flagged: { count: 1, amount: 300 }, verified: { count: 2, amount: 110 } });
  assert.deepEqual(PV.group(null).totals.reported, { count: 0, amount: 0 });
  assert.deepEqual(PV.STATES, ['reported', 'flagged', 'verified']);
  assert.deepEqual([PV.stateLabel('reported'), PV.stateLabel('flagged'), PV.stateLabel('verified'), PV.stateLabel('nope')], ['ממתין לאימות', 'לבירור', 'אומת', '']);
});

test('module: period text, waiting days, reason validation and Hebrew error text', () => {
  assert.equal(PV.periodText({ coverageStart: '2026-12-03', coverageEnd: '2027-01-02', dueDate: '2026-12-03' }), '03/12/2026 – 02/01/2027');
  assert.equal(PV.periodText({ dueDate: '2026-12-03' }), 'מחזור 03/12/2026');
  assert.equal(PV.periodText({}), '');
  assert.equal(PV.waitingDays({ paymentDate: '2026-12-01' }, '2026-12-08'), 7);
  assert.equal(PV.waitingDays({ paymentDate: '2026-12-09' }, '2026-12-08'), 0, 'never negative');
  assert.equal(PV.waitingDays({ dueDate: '2026-12-01' }, '2026-12-03'), 2);
  assert.equal(PV.waitingDays({}, '2026-12-03'), null);
  assert.equal(PV.reasonError(''), 'יש לכתוב מה נמצא בבדיקה');
  assert.equal(PV.reasonError(' x '), 'יש לכתוב מה נמצא בבדיקה');
  assert.equal(PV.reasonError('לא נמצא בבנק'), '');
  assert.equal(PV.reasonError('א'.repeat(301)), 'עד 300 תווים');
  for (const code of ['forbidden_user', 'controller_only_action', 'payment_changed', 'not_found', 'not_paid', 'not_required', 'ambiguous_payment', 'missing_reason', 'busy', 'recovery_pending']) {
    assert.notEqual(PV.errorText(code), 'הפעולה לא נשמרה — נסו שוב', code + ' has its own text');
  }
  assert.equal(PV.errorText('<img onerror=1>'), 'הפעולה לא נשמרה — נסו שוב', 'an unknown code is never echoed');
});

test('«היום»: every derived collection row is owned by the role holder; other rows are untouched; no owner name = the old behaviour', () => {
  const base = { today: '2026-12-10', user: 'אורן', leads: [{ id: 'L1', name: 'ליד', stage: 'new', assignedTo: 'גלית' }],
    clients: [{ id: 'C1', name: 'חייב', status: 'פעיל', assignedTo: 'ורד' }, { id: 'C2', name: 'מתחדש', status: 'פעיל', assignedTo: '' }],
    stopFlags: [], extraRequests: [], continuation: [], tasks: [], activity: [],
    renewalInfo: (c) => (c.id === 'C1' ? { status: 'overdue', daysLeft: -12, renewalDate: '2026-11-28' } : { status: 'due_soon', daysLeft: 3, renewalDate: '2026-12-13' }),
    oneTimeRows: [{ kind: 'one_time_unpaid', money: true, session: { id: 'o1', clientId: 'C2', date: '2026-12-11', time: '10:00', therapist: 'ד"ר לוי' } },
      { kind: 'one_time_today', money: false, session: { id: 'o2', clientId: 'C2', date: '2026-12-10', time: '09:00', therapist: 'ד"ר לוי' } }] };
  const m = MyDay.build(Object.assign({ collectionsOwner: 'אורן' }, base));
  const renew = m.rowsBy.renewals;
  assert.deepEqual(renew.map((r) => [r.kind, r.owner]).sort(), [['one_time_unpaid', 'אורן'], ['renewal_due', 'אורן'], ['renewal_overdue', 'אורן']]);
  assert.equal(m.rowsBy.leads[0].owner, 'גלית', 'a lead keeps its own assignee');
  assert.equal(m.rowsBy.tasks.find((r) => r.kind === 'one_time_today').owner, '', 'a non-money row has no collections owner');
  // 2026-12-03: two holders — the host passes «אורן / ורד» and every derived collection row carries it
  const both = MyDay.build(Object.assign({ collectionsOwner: 'אורן / ורד' }, base, { user: 'ורד' }));
  assert.deepEqual(both.rowsBy.renewals.map((r) => r.owner), both.rowsBy.renewals.map(() => 'אורן / ורד'));
  assert.equal(both.rowsBy.leads[0].owner, 'גלית');
  // an operational session still gets no money rows at all
  assert.deepEqual(MyDay.build(Object.assign({ collectionsOwner: 'אורן' }, base, { user: 'גלית' })).rowsBy.renewals, []);
  // an old server that sends no owner: exactly what the screen showed before
  const old = MyDay.build(base);
  assert.deepEqual(old.rowsBy.renewals.filter((r) => r.kind !== 'one_time_unpaid').map((r) => r.owner).sort(), ['', 'ורד']);
  assert.equal(old.rowsBy.renewals.find((r) => r.kind === 'one_time_unpaid').owner, '');
});

/* ================= shipped files (static guards) ================= */

test('client: the page, the panel and the script tag ship; state comes from the server; user text is escaped; nothing verification-related is a finance write', () => {
  assert.match(HTML, /<script src="payment-verification\.js\?v=__BUILD__" defer><\/script>/);
  assert.ok(HTML.indexOf('payment-verification.js') < HTML.indexOf('<script src="app.js?v=__BUILD__"'), 'loaded before app.js');
  assert.match(HTML, /<section id="view-verify" class="view">/);
  assert.match(HTML, /<div id="verifyRoot" class="pv-list"><\/div>/);
  assert.match(HTML, /<div id="billingVerifyList" class="pv-list"><\/div>/);
  assert.match(HTML, /<button class="tab" data-view="verify" id="verifyTab" hidden>/);
  // server-decided controller mode; a controller loads ONE thing and is pinned to one view
  assert.match(APP, /state\.controller = data\.moneyScope === 'controller';/);
  assert.match(APP, /state\.collectionsOwner = typeof data\.collectionsOwner === 'string' \? data\.collectionsOwner : '';/);
  assert.match(APP, /function setView\(view\) \{\s*if \(state\.controller\) view = 'verify';/);
  assert.match(APP, /async function loadAll\(opts\) \{\s*\/\/[^\n]*\n\s*if \(state\.controller\) \{\s*state\.loadGaps = \[\];\s*await loadVerifications\(\);/);
  assert.match(APP, /if \(state\.loaded && state\.loadedFor !== state\.user && \(state\.controller \|\| state\.loadedController\)\) \{ location\.reload\(\); return; \}/, 'switching to / from a controller starts from a clean page');
  // only a controller's click acts; the buttons are not even rendered for anyone else
  assert.match(APP, /if \(!t \|\| !state\.controller\) return;/);
  assert.match(APP, /canAct = !!state\.controller && state\.role === 'editor';/);
  assert.match(APP, /box\.innerHTML = rows\.length \? rows\.map\(function \(r\) \{ return verifyRowHtml\(r, false\); \}\)/, 'the «גבייה» panel is read-only');
  // a failed read is «unavailable», never an empty list
  assert.match(APP, /\.catch\(function \(e\) \{\s*state\.verifications = null;/);
  assert.match(APP, /המידע אינו זמין כרגע/);
  // every interpolated server value in the row goes through escapeHtml
  const row = APP.slice(APP.indexOf('function verifyRowHtml(r, canAct)'), APP.indexOf('function verifySectionHtml('));
  assert.ok(row.length > 500);
  for (const f of ['r.clientName', 'r.notes', 'r.reason', 'r.paymentId', 'r.state', 'verifyMetaLine(r)', 'money(r.amountPaid)', 'decided']) {
    assert.ok(row.includes('escapeHtml(' + f), f + ' is escaped');
  }
  // …and nothing else: with the escapeHtml(…) calls removed, the returned HTML concatenates no row field
  const ret = row.slice(row.indexOf("return '<div class=\"pv-row"));
  assert.ok(ret.length > 300);
  const bare = ret.replace(/escapeHtml\((?:[^()]|\([^()]*\))*\)/g, 'ESC');
  assert.doesNotMatch(bare, /\+ r\.\w+|\+ decided|\+ wait\b(?! \+ ' ימים')/, 'no raw server text concatenated into HTML');
  // the two writes send exactly: id, the amount on screen, a fresh submission id (+ reason)
  assert.match(APP, /apiPostAction\(action, Object\.assign\(\{ paymentId: r\.paymentId, amountPaid: r\.amountPaid, submissionId: 'pv-' \+ uid\(\) \}, extra \|\| \{\}\)\)/);
  // the R10 finance block list is unchanged: verification never depends on the payments read of THIS tab
  const fin = APP.match(/var FINANCE_WRITE_ACTIONS = \[([\s\S]*?)\];/)[1];
  assert.doesNotMatch(fin, /verifyPayment|flagPayment/);
  // the service worker moved forward with the new shell
  assert.ok(Number((read('public/sw.js').match(/var CACHE = 'ezone-outpatient-v(\d+)';/) || [])[1]) >= 47);
});

test('client: a collection task defaults to the role holder; the picker never offers a controller', () => {
  // 2026-12-03: a holder of the role (אורן or ורד) keeps her own collection task; anyone else's goes to the first holder
  assert.match(APP, /var want = kindSel\.value === 'collection' && state\.collectionsOwner\s*\? \(state\.collectionsOwners\.indexOf\(state\.user\) >= 0 \? state\.user : state\.collectionsOwner\)\s*: state\.user;/);
  assert.match(APP, /collectionsOwner: state\.collectionsOwners\.length \? state\.collectionsOwners\.join\(' \/ '\) : state\.collectionsOwner\s*\}\);/, '«היום» is built with the owners the server sent');
  const picker = APP.match(/function crmAssigneeOptions\(selected\) \{\s*\/\/[^\n]*\n\s*var names = \[([^\]]*)\]/)[1];
  assert.deepEqual(picker.split(',').map((x) => x.trim().replace(/'/g, '')), users.ASSIGNEE_USERS);
  users.CONTROLLER_USERS.forEach((n) => {
    assert.ok(!picker.includes(n));
    assert.ok(!HTML.includes('<option>' + n + '</option>'), n + ' is in no dropdown');
    assert.equal(GS.includes("a === '" + n + "'"), false, n + ' is not an accepted task assignee at the source');
  });
});
