'use strict';

/* 2026-12-25 — new user סנדרה (CHANGELOG-add-user-sandra.md): the owner, same access as ורד, own PIN.
 * Every PIN here is a throwaway fixture value. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');

const ROOT = path.join(__dirname, '..');
const APP_PIN = '424242';
const SANDRA_PIN = '373737';
const NAME = 'סנדרה';
const PORT = 31979;
Object.assign(process.env, {
  PORT: String(PORT), APP_PIN, USER_PIN_OREN: '515151', USER_PIN_DANA: '626262', USER_PIN_ORTAL: '737373',
  USER_PIN_SHLOMIT: '848484', USER_PIN_GALIT: '959595', USER_PIN_OSNAT: '262626', USER_PIN_SANDRA: SANDRA_PIN,
  SESSION_SECRET: 'test-session-secret-add-user-sandra-0123456789',
  OUTPATIENT_PROXY_SECRET: 'fixture-proxy-key-with-at-least-32-characters',
  CATALOG_ADMIN_ASSERTION_SECRET: 'catalog-admin-assertion-secret-0123456789-C',
  SHEETS_URL: 'https://script.example.com/macros/s/AKfycbDUMMY/exec'
});
delete process.env.DASHBOARD_SHEETS_URL;
delete process.env.OCCUPANCY_SECRET;
const calls = [];
global.fetch = async (_url, init) => {
  calls.push(init && init.body ? JSON.parse(init.body) : null);
  return { status: 200, text: async () => JSON.stringify({ ok: true }) };
};

const users = require('../lib/users');
const MS = require('../lib/money-scope');
const { sandbox } = require('../test-support/apps-script-sandbox.js');
const server = require('../server');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const PRIVILEGES = ['CATALOG_ADMIN_USERS', 'PRICE_OVERRIDE_USERS', 'OFFER_DELETE_USERS', 'CONTACT_VOID_USERS'];

let srv;
test.before(async () => { srv = server.start(PORT); if (!srv.listening) await new Promise((r) => srv.once('listening', r)); });
test.after(() => { if (srv) srv.close(); });
let ip = 0;
function request(method, url, obj, headers) {
  const body = obj == null ? null : JSON.stringify(obj);
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: PORT, path: url, method,
      headers: Object.assign({ 'x-forwarded-for': '10.97.0.' + (++ip) }, body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}, headers || {}) },
    (res) => { let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { let json = null; try { json = JSON.parse(d); } catch (_) {} resolve({ status: res.statusCode, json, headers: res.headers }); }); });
    req.on('error', reject); if (body) req.write(body); req.end();
  });
}
async function signIn(user, pin) {
  const r = await request('POST', '/api/verify-pin', { user, pin });
  assert.equal(r.status, 200, user);
  return { Cookie: r.headers['set-cookie'].find((c) => c.startsWith('ezone_session=')).split(';')[0] };
}

test('roster: full scope and every privilege ורד has; not a collections owner, not a controller', () => {
  assert.equal(users.SESSION_USERS.at(-1), NAME, 'appended');
  assert.equal(users.PERSONAL_PIN_ENV[NAME], 'USER_PIN_SANDRA');
  assert.equal(MS.scopeOf(NAME), 'full');
  for (const l of PRIVILEGES) assert.deepEqual([...users[l]], ['ורד', NAME], l);
  assert.ok(!users.COLLECTIONS_OWNERS.includes(NAME) && !users.CONTROLLER_USERS.includes(NAME));
});

test('fail closed: unset, or equal to APP_PIN, leaves her without a PIN; no value in a message', () => {
  assert.ok(users.resolveUserPins({ APP_PIN }).problems.includes('USER_PIN_SANDRA: not set'));
  const same = users.resolveUserPins({ APP_PIN, USER_PIN_SANDRA: APP_PIN });
  assert.ok(!(NAME in same.pins));
  assert.ok(!same.problems.join(' ').includes(APP_PIN));
});

test('server: only her own PIN signs in as her, and her PIN does not sign in as ורד', async () => {
  for (const [user, pin] of [[NAME, APP_PIN], [NAME, '515151'], ['ורד', SANDRA_PIN]]) {
    const r = await request('POST', '/api/verify-pin', { user, pin });
    assert.equal(r.status, 401, user);
    assert.ok(!(r.headers['set-cookie'] || []).some((c) => /^ezone_session=[^;]/.test(c)), 'no cookie');
  }
  const me = await request('GET', '/api/me', null, await signIn(NAME, SANDRA_PIN));
  assert.equal(me.json.user, NAME);
  assert.equal(me.json.moneyScope, 'full');
});

test('server: pricing opens for her; voidContact goes upstream under HER name; אורן is still refused', async () => {
  const H = await signIn(NAME, SANDRA_PIN);
  const O = await signIn('אורן', '515151');
  assert.equal((await request('GET', '/api/catalog-admin/status', null, H)).json.eligible, true);
  assert.equal((await request('POST', '/api/catalog-admin/login', {}, H)).status, 200);
  assert.equal((await request('POST', '/api/catalog-admin/login', {}, O)).status, 403);
  const body = { action: 'voidContact', eventId: 'contact:x1', reason: 'טעות' };
  calls.length = 0;
  assert.equal((await request('POST', '/api/sheets', body, O)).status, 403);
  assert.equal(calls.length, 0, 'nothing travelled');
  assert.equal((await request('POST', '/api/sheets', body, H)).status, 200);
  assert.equal(calls.find((c) => c && c.action === 'voidContact').user, NAME);
});

test('server: verifying a payment stays with the controllers', async () => {
  const H = await signIn(NAME, SANDRA_PIN);
  calls.length = 0;
  assert.equal((await request('POST', '/api/sheets', { action: 'verifyPayment', id: 'x' }, H)).status, 403);
  assert.equal(calls.length, 0);
});

test('source: the Code.gs lists mirror lib/users.js', () => {
  const { ctx } = sandbox([], []);
  assert.deepEqual([...ctx.CONTACT_VOID_USERS], users.CONTACT_VOID_USERS);
  assert.deepEqual([...ctx.PACKAGE_DELETE_USERS], users.OFFER_DELETE_USERS);
  assert.deepEqual([...ctx.PACKAGE_PRICE_OVERRIDE_USERS], users.PRICE_OVERRIDE_USERS);
  assert.equal(ctx.CARE_ASSIGNEES_OK(NAME), true);
});

test('client: the display rules mirror the server lists', () => {
  const listIn = (file, name) => read(file).match(new RegExp('var ' + name + " = \\[([^\\]]*)\\]"))[1].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual(listIn('public/app.js', 'CONTACT_VOID_USERS'), users.CONTACT_VOID_USERS);
  assert.deepEqual(listIn('public/app.js', 'OFFER_FORM_USERS'), users.CATALOG_ADMIN_USERS);
  assert.deepEqual(listIn('public/package-pricing.js', 'PRICE_OVERRIDE_USERS'), users.PRICE_OVERRIDE_USERS);
  assert.deepEqual(listIn('public/package-pricing.js', 'OFFER_DELETE_USERS'), users.OFFER_DELETE_USERS);
  assert.ok(!listIn('public/my-day.js', 'NO_MONEY_USERS').includes(NAME));
});

let chromium = null;
try { ({ chromium } = require('playwright')); } catch (_) { /* optional */ }
test('browser: with all eight names «כניסה» is on screen, on a phone and on a laptop, and she can sign in', { skip: chromium ? false : 'playwright not installed' }, async (t) => {
  let browser;
  try { browser = await chromium.launch(); } catch (_) { return t.skip('no browser binary'); }
  try {
    for (const viewport of [{ width: 360, height: 640 }, { width: 1280, height: 720 }]) {
      const page = await (await browser.newContext({ viewport })).newPage();
      await page.goto('http://127.0.0.1:' + PORT + '/');
      await page.waitForSelector('#pinNames .user-btn');
      assert.equal(await page.locator('#pinNames .user-btn').count(), users.SESSION_USERS.length);
      const box = await page.locator('#pinSubmit').boundingBox();
      assert.ok(box.y >= 0 && box.y + box.height <= viewport.height, viewport.width + 'px: כניסה is on screen');
      if (process.env.SHOT_DIR) await page.screenshot({ path: path.join(process.env.SHOT_DIR, 'signin-' + viewport.width + '.png') });
      await page.locator('#pinNames .user-btn').getByText(NAME, { exact: true }).click();
      await page.fill('#pinInput', SANDRA_PIN);
      await page.click('#pinSubmit');
      await page.waitForSelector('#sessionUser:not([hidden])');
      assert.equal(await page.textContent('#sessionUserName'), NAME);
      await page.context().close();
    }
  } finally { await browser.close(); }
});
