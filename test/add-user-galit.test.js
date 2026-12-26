'use strict';

/* 2026-12-15 — new user גלית (CHANGELOG-add-user-galit.md). She works with ורד and does NOT handle money:
 *   A. roster: appended to SESSION_USERS, assignable (not a controller), operational money scope, her own
 *      personal PIN variable USER_PIN_GALIT;
 *   B. real server: only USER_PIN_GALIT signs in as her (APP_PIN / another person's PIN do not); /api/me says
 *      ops; money actions 403 before any upstream call; getData has no money; the price files are 403; her
 *      writes carry moneyScope 'ops';
 *   C. a server WITHOUT USER_PIN_GALIT does not offer her and refuses her name (fail-closed);
 *   D. Code.gs: CARE_ASSIGNEES_OK accepts her and mirrors ASSIGNEE_USERS;
 *   E. client lists: משוייך ל option, CRM assignee picker, pricing ASSIGNEES, «היום» NO_MONEY_USERS.
 * Every PIN here is a throwaway fixture value. */
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const PORT = 31877;
const APP_PIN = '424242';
const GALIT_PIN = '959595';
process.env.PORT = String(PORT);
process.env.APP_PIN = APP_PIN;
process.env.USER_PIN_OREN = '515151';
process.env.USER_PIN_ORTAL = '737373';
process.env.USER_PIN_SHLOMIT = '848484';
process.env.USER_PIN_GALIT = GALIT_PIN;
process.env.SHEETS_URL = 'https://script.example.com/macros/s/AKfycbDUMMY/exec';
process.env.SESSION_SECRET = 'test-session-secret-add-user-galit-0123456789';
delete process.env.DASHBOARD_SHEETS_URL;
delete process.env.OCCUPANCY_SECRET;

const DATA = { ok: true, dataVersion: 3, leads: [{ id: 'L1', name: 'ליד', stage: 'new', pricePerSession: 900 }],
  clients: [{ id: 'C1', name: 'מטופל', status: 'פעיל', pricePerSession: 2000, paymentStatus: 'unpaid', nextBillingDate: '2026-12-20' }] };
const calls = [];
global.fetch = async (url, init) => {
  const u = new URL(String(url));
  const body = init && init.body ? JSON.parse(init.body) : null;
  if (!body && u.searchParams.get('action') === 'getCapabilities') {
    return { status: 200, text: async () => JSON.stringify({ ok: true, capabilities: { moneyScope: true } }) };
  }
  calls.push({ action: body ? body.action : u.searchParams.get('action'), body });
  const answer = (body ? body.action : u.searchParams.get('action')) === 'getData' ? DATA : { ok: true };
  return { status: 200, text: async () => JSON.stringify(answer) };
};

const users = require('../lib/users');
const MS = require('../lib/money-scope');
const { sandbox } = require('../test-support/apps-script-sandbox.js');
const server = require('../server');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let httpServer;
test.before(() => { httpServer = server.start(PORT); });
test.after(() => { if (httpServer) httpServer.close(); });

let ip = 0;
function request(method, urlPath, bodyObj, headers) {
  const body = bodyObj == null ? null : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method,
      headers: Object.assign({ 'x-forwarded-for': '10.95.0.' + (++ip % 250) }, body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
    (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(d); } catch (_) {} resolve({ status: res.statusCode, json, headers: res.headers }); }); });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}
async function ready() { for (let i = 0; i < 80; i++) { try { await request('GET', '/healthz'); return; } catch (_) { await new Promise((r) => setTimeout(r, 50)); } } }
const cookieOf = (res) => ((res.headers['set-cookie'] || []).find((c) => c.startsWith('ezone_session=')) || '').split(';')[0];
const hasMoney = (obj) => /pricePerSession|paymentStatus|nextBillingDate/.test(JSON.stringify(obj));

/* A. roster */
test('A: גלית is appended, assignable, operational, with her own PIN variable', () => {
  assert.ok(users.SESSION_USERS.indexOf('גלית') > users.SESSION_USERS.indexOf('שלומית'), 'appended');
  assert.ok(users.ASSIGNEE_USERS.includes('גלית'));
  assert.ok(!users.CONTROLLER_USERS.includes('גלית') && !users.RETIRED_SESSION_USERS.includes('גלית'));
  assert.equal(users.PERSONAL_PIN_ENV['גלית'], 'USER_PIN_GALIT');
  assert.equal(MS.scopeOf('גלית'), 'ops');
  assert.equal(MS.moneyAllowed('גלית'), false);
  assert.equal(MS.isController('גלית'), false);
  for (const list of [users.CATALOG_ADMIN_USERS, users.PRICE_OVERRIDE_USERS, users.OFFER_DELETE_USERS, users.CONTACT_VOID_USERS, users.COLLECTIONS_OWNERS]) {
    assert.ok(!list.includes('גלית'));
  }
  const r = users.resolveUserPins({ APP_PIN, USER_PIN_GALIT: APP_PIN });
  assert.ok(!('גלית' in r.pins) && r.problems.includes('USER_PIN_GALIT: must differ from APP_PIN'), 'fail-closed on APP_PIN reuse');
  assert.ok(!r.problems.join(' ').includes(APP_PIN), 'no PIN value in a problem message');
});

/* B. real server */
test('B: only her own PIN signs in as גלית; ops scope on /api/me; money refused before upstream; getData without money', async () => {
  await ready();
  assert.ok((await request('GET', '/api/users')).json.users.includes('גלית'), 'offered once USER_PIN_GALIT is set');
  for (const [pin, why] of [[APP_PIN, 'APP_PIN is not hers'], ['626262', 'another person\'s PIN is not hers']]) {
    const r = await request('POST', '/api/verify-pin', { pin, user: 'גלית' });
    assert.equal(r.status, 401, why); assert.equal(cookieOf(r), '', why + ' — no cookie');
  }
  const ok = await request('POST', '/api/verify-pin', { pin: GALIT_PIN, user: 'גלית' });
  assert.equal(ok.status, 200);
  const H = { Cookie: cookieOf(ok) };

  const me = await request('GET', '/api/me', null, H);
  assert.equal(me.json.user, 'גלית'); assert.equal(me.json.moneyScope, 'ops');

  for (const a of ['getPayments', 'getCharges', 'getCredits', 'getSessionLog', 'getSettings', 'getPaymentVerifications']) {
    calls.length = 0;
    const r = await request('GET', '/api/sheets?action=' + a, null, H);
    assert.equal(r.status, 403, a); assert.equal(calls.length, 0, a + ' reached upstream');
  }
  for (const a of ['savePayment', 'saveCharge', 'saveCredit', 'mergeClients', 'applyRenewal', 'markForwarded', 'verifyPayment']) {
    calls.length = 0;
    const r = await request('POST', '/api/sheets', { action: a, id: 'x' }, H);
    assert.equal(r.status, 403, a); assert.equal(calls.length, 0, a + ' reached upstream');
  }
  assert.equal((await request('GET', '/therapist-pay.js', null, H)).status, 403);
  assert.equal((await request('GET', '/treatment-map.js', null, H)).status, 403);

  const g = await request('GET', '/api/sheets?action=getData&fresh=1', null, H);
  assert.equal(g.status, 200); assert.equal(hasMoney(g.json), false); assert.equal(g.json.clients[0].name, 'מטופל');

  calls.length = 0;
  const w = await request('POST', '/api/sheets', { action: 'saveAll', leads: [], clients: [] }, H);
  assert.equal(w.status, 200);
  assert.equal(calls[0].body.moneyScope, 'ops'); assert.equal(calls[0].body.user, 'גלית');
});

/* C. fail-closed without her variable */
test('C: without USER_PIN_GALIT she is not offered and her name is refused', () => {
  const r = users.resolveUserPins({ APP_PIN, USER_PIN_OREN: '515151', USER_PIN_ORTAL: '737373', USER_PIN_SHLOMIT: '848484' });
  assert.ok(!('גלית' in r.pins));
  assert.ok(r.problems.includes('USER_PIN_GALIT: not set'));
});

/* D. Code.gs */
test('D: Code.gs CARE_ASSIGNEES_OK accepts גלית and mirrors ASSIGNEE_USERS (plus דנה, whose old records must still save)', () => {
  const sb = sandbox([], []);
  for (const n of users.ASSIGNEE_USERS) assert.equal(sb.ctx.CARE_ASSIGNEES_OK(n), true, n);
  for (const n of users.CONTROLLER_USERS.concat(users.RETIRED_SESSION_USERS.filter((x) => x !== 'דנה'), ['', 'מישהו'])) assert.equal(sb.ctx.CARE_ASSIGNEES_OK(n), false, n);
});

/* E. client lists */
test('E: the client lists offer גלית as an assignee and hide money from her', () => {
  const html = read('public/index.html');
  const sel = html.match(/<select name="assignedTo" required>([\s\S]*?)<\/select>/)[1];
  assert.deepEqual([...sel.matchAll(/<option>([^<]+)<\/option>/g)].map((m) => m[1]), users.ASSIGNEE_USERS);
  const app = read('public/app.js');
  const picker = app.match(/function crmAssigneeOptions\(selected\) \{\s*\/\/[^\n]*\n\s*var names = \[([^\]]*)\]/)[1];
  assert.deepEqual(picker.split(',').map((x) => x.trim().replace(/'/g, '')), users.ASSIGNEE_USERS);
  assert.match(read('public/package-pricing.js'), /var ASSIGNEES = \['ורד', 'אורן', 'גלית', 'אוסנת', 'סנדרה'\];/);
  const noMoney = read('public/my-day.js').match(/var NO_MONEY_USERS = \[([^\]]*)\]/)[1];
  assert.deepEqual(noMoney.split(',').map((x) => x.trim().replace(/'/g, '')), [...MS.OPS_USERS]);
});
