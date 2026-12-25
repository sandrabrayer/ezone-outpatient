'use strict';

/* A personal-PIN name is switched ON only while its Railway variable holds a usable PIN —
 * 2026-12-02, CHANGELOG-names-without-pin.md.
 *
 * Sandra removed דנה's USER_PIN_DANA and asked «למה דנה מופיעה?»: the name was still on the
 * sign-in screen (it could never get past the PIN field), still offered as an assignee, and an
 * open 7-day session of hers would have kept working. Now the variable is the on/off switch:
 *   unset / malformed / duplicate personal PIN → not on the sign-in screen, no session honoured,
 *   not offered as an assignee (a record that already holds the name keeps showing it).
 * The shared-PIN name (ורד = APP_PIN) is unchanged. Real server, mocked source. */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const TEST_PORT = 31898;
const SECRET = 'test-session-secret-names-without-pin-0123456789';
process.env.PORT = String(TEST_PORT);
process.env.APP_PIN = '424242';
process.env.USER_PIN_OREN = '515151';
delete process.env.USER_PIN_DANA;            // removed in Railway
process.env.USER_PIN_ORTAL = '737373';
process.env.USER_PIN_SHLOMIT = 'sodi12';     // a word is not a PIN: 4-6 digits only
process.env.SESSION_SECRET = SECRET;
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
process.env.SHEETS_URL = 'https://script.example.com/macros/s/AKfycbDUMMY/exec';
delete process.env.DASHBOARD_SHEETS_URL;
delete process.env.OCCUPANCY_SECRET;

let upstreamCalls = 0;
global.fetch = async (url) => {
  const u = new URL(String(url));
  if (u.searchParams.get('action') !== 'getCapabilities') upstreamCalls++;
  return { status: 200, text: async () => JSON.stringify({ ok: true, capabilities: { moneyScope: true }, leads: [], clients: [], items: [] }) };
};
const { createSessionToken } = require('../lib/session');
const users = require('../lib/users');
const server = require('../server');
let httpServer;
test.before(() => { httpServer = server.start(TEST_PORT); });
test.after(() => { if (httpServer) httpServer.close(); });

function request(method, urlPath, bodyObj, headers) {
  const body = bodyObj == null ? null : JSON.stringify(bodyObj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: TEST_PORT, path: urlPath, method,
      headers: Object.assign(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
    (res) => { let data = ''; res.on('data', (c) => { data += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(data); } catch (_) {} resolve({ status: res.statusCode, json, headers: res.headers }); }); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
async function ready() { for (let i = 0; i < 50; i++) { try { await request('GET', '/healthz'); return; } catch (_) { await new Promise((r) => setTimeout(r, 50)); } } }
// a correctly SIGNED 7-day cookie, exactly what the person's browser still holds from before
const oldCookie = (name) => ({ Cookie: 'ezone_session=' + createSessionToken(SECRET, undefined, undefined, name) });
let ipSeq = 0;
const tryLogin = (user, pin) => request('POST', '/api/verify-pin', { pin, user }, { 'x-forwarded-for': '10.88.0.' + (++ipSeq) });

test('the sign-in screen offers only the names that are switched on', async () => {
  await ready();
  const r = await request('GET', '/api/users');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.users, ['ורד', 'אורן', 'אורטל'], 'דנה (variable removed) and שלומית (malformed value) are not offered');
  // the roster itself is unchanged — only what is OFFERED follows the configuration
  assert.deepEqual(users.SESSION_USERS, ['ורד', 'אורן', 'דנה', 'אורטל', 'שלומית', 'גלית', 'אוסנת', 'סנדרה']);
});

test('a switched-off name holds no session: a still-valid old cookie is refused everywhere, before any upstream call', async () => {
  await ready();
  for (const name of ['דנה', 'שלומית']) {
    upstreamCalls = 0;
    for (const [m, p, b] of [['GET', '/api/me'], ['GET', '/api/sheets?action=getData'], ['GET', '/api/sheets?action=getPaymentVerifications'],
      ['GET', '/api/sheets?action=getTasks'], ['POST', '/api/sheets', { action: 'saveAll', leads: [], clients: [] }], ['POST', '/api/sheets', { action: 'verifyPayment' }],
      ['GET', '/api/offers'], ['GET', '/api/continuation-roster']]) {
      const r = await request(m, p, b, oldCookie(name));
      assert.equal(r.status, 401, name + ' ' + m + ' ' + p);
    }
    assert.equal(upstreamCalls, 0, name + ': nothing reached the source');
    // and no PIN signs that name in — not the shared one, not a guess, not the malformed value itself
    for (const pin of ['424242', '626262', 'sodi12', '515151']) {
      const r = await tryLogin(name, pin);
      assert.notEqual(r.status, 200, name + ' with ' + pin);
      assert.equal(r.headers['set-cookie'], undefined);
    }
  }
});

test('the names that are switched on are untouched — an old cookie and a fresh login both work', async () => {
  await ready();
  for (const [name, pin, scope] of [['ורד', '424242', 'full'], ['אורן', '515151', 'full'], ['אורטל', '737373', 'controller']]) {
    const me = await request('GET', '/api/me', null, oldCookie(name));
    assert.equal(me.status, 200, name);
    assert.deepEqual(me.json, { ok: true, user: name, moneyScope: scope, collectionsOwner: 'אורן', collectionsOwners: ['אורן', 'ורד'] });
    const login = await tryLogin(name, pin);
    assert.equal(login.status, 200, name + ' login');
    assert.ok((login.headers['set-cookie'] || [])[0], name + ' gets a cookie');
  }
  assert.equal((await request('GET', '/api/sheets?action=getData&fresh=1', null, oldCookie('אורן'))).status, 200);
  // retired names stay refused exactly as before
  assert.equal((await request('GET', '/api/me', null, oldCookie('ירדן'))).status, 401);
});

test('the shared-PIN name does not depend on a personal variable; the rule reads the validated PIN map only', () => {
  const SERVER = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(SERVER, /function userCanSignIn\(name\) \{\s*if \(typeof name !== 'string'\) return false;\s*if \(!Object\.prototype\.hasOwnProperty\.call\(PERSONAL_PIN_ENV, name\)\) return true;\s*return Object\.prototype\.hasOwnProperty\.call\(USER_PINS, name\);\s*\}/);
  assert.match(SERVER, /if \(!userCanSignIn\(user\)\) return 'unauthorized';/);
  assert.match(SERVER, /users: SESSION_USERS\.filter\(userCanSignIn\)/);
  assert.ok(!Object.prototype.hasOwnProperty.call(users.PERSONAL_PIN_ENV, users.SHARED_PIN_USER));
  // no PIN value is ever logged or returned: only variable NAMES appear in the boot warning
  assert.match(SERVER, /console\.warn\('\[config\] personal PIN not usable — ' \+ msg/);
});

test('client: the «אחראי» pickers offer only switched-on names, keep a name a record already holds, and fall back to every name when the list is unknown', () => {
  const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const fn = APP.match(/function assigneeOffered\(name, keep\) \{([\s\S]*?)\n  \}/);
  assert.ok(fn, 'assigneeOffered exists');
  const state = { activeUsers: null };
  const assigneeOffered = new Function('state', 'return function (name, keep) {' + fn[1] + '};')(state);
  assert.equal(assigneeOffered('דנה', ''), true, 'unknown list (old server / failed read): nothing is hidden');
  state.activeUsers = ['ורד', 'אורן', 'אורטל'];
  assert.equal(assigneeOffered('אורן', ''), true);
  assert.equal(assigneeOffered('דנה', ''), false, 'a switched-off name is not offered for NEW work');
  assert.equal(assigneeOffered('דנה', 'דנה'), true, 'a task / lead already assigned to her keeps showing her');
  // wired into every picker
  assert.match(APP, /return \['ורד', 'אורן', 'דנה', 'גלית', 'אוסנת', 'סנדרה'\]\.filter\(function \(n\) \{ return assigneeOffered\(n, selected\); \}\)/);
  assert.match(APP, /pruneAssigneeOptions\(f\.assignedTo, \(lead\.assignedTo \|\| ''\)\.trim\(\)\);/);
  assert.match(APP, /pruneAssigneeOptions\(f\.assignedTo, ''\);/);
  assert.match(APP, /apiUsers\(\)\.then\(function \(u\) \{ state\.activeUsers = u; \}\)\.catch\(function \(\) \{\}\);/);
});
