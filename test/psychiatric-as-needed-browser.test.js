'use strict';

// «מעקב פסיכיאטרי לפי צורך» — Oren, 01/12/2026, point 2; CHANGELOG-psychiatric-as-needed.md.
//   A psychiatric-follow-up-only patient billed as a monthly package shows «עצור טיפול» forever.
//   The card and the «עצור טיפול» list now offer ONE click: mark as per-session (תשלום לפי טיפול) —
//   then no banner, no stop row, and the card says «מעקב פסיכיאטרי לפי צורך».
//   Unit part: the suggestion rule. Browser part: real UI + server.js + Code.gs (in-memory Sheets).
//   Synthetic patients only.
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');

function loadChromium() {
  try { return require('playwright').chromium; } catch (_) {}
  try {
    const root = require('node:child_process').execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return require(path.join(root, 'playwright')).chromium;
  } catch (_) { return null; }
}
const chromium = loadChromium();
if (!chromium && process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw new Error('playwright is required for browser acceptance');
const skipOpt = chromium ? {} : { skip: 'playwright not installed' };

const APP = fs.readFileSync(path.join(__dirname, '..', 'public/app.js'), 'utf8');
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const BASE = { location: 'רעננה הפרדס', status: 'פעיל', billingType: 'monthly', creditsOwed: 0, startDate: addDays(TODAY, -120) };
const CLIENTS = [
  Object.assign({}, BASE, { id: 'fx-psy', name: 'מטופל מעקב לפי צורך', phone: '0500000081', serviceType: 'מעקב פסיכיאטרי', sessionsPerWeek: '{"מעקב פסיכיאטרי":1,"_units":{"מעקב פסיכיאטרי":"חודש"}}',
    pricePerSession: 1100, billingDay: 3, paymentStatus: 'paid', paymentDate: addDays(TODAY, -90), nextBillingDate: addDays(TODAY, -60) }),
  Object.assign({}, BASE, { id: 'fx-mixed', name: 'מטופלת חבילה עם מעקב', phone: '0500000082', serviceType: 'פרטני, מעקב פסיכיאטרי', sessionsPerWeek: '{"פרטני":1,"מעקב פסיכיאטרי":1}',
    pricePerSession: 6000, billingDay: 6, paymentStatus: 'paid', paymentDate: addDays(TODAY, -40), nextBillingDate: addDays(TODAY, -10) })
];
const PAYMENTS = [];

/* ------------------------------ the rule ------------------------------- */
function rule(state) {
  const pick = (name) => APP.match(new RegExp('  function ' + name + '\\(c\\) \\{[\\s\\S]*?\\n  \\}'))[0];
  const parseServices = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
  const toNum = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };
  const isPerSession = (c) => c.billingMode === 'per_session';
  const paymentKindFromId = (id) => ({ kind: /::base::/.test(id) ? 'base' : 'other' });
  return new Function('state', 'parseServices', 'toNum', 'isPerSession', 'paymentKindFromId',
    pick('isPsychiatricOnly') + '\n' + pick('suggestPerSession') + '\nreturn { isPsychiatricOnly, suggestPerSession };')(state, parseServices, toNum, isPerSession, paymentKindFromId);
}

test('rule: a psychiatric-follow-up-only package client is suggested per-session billing, whatever its price or history', () => {
  const paid = [{ clientId: 'a', status: 'paid', billingType: 'monthly', id: 'pay::a::base::2026-09' }];
  const r = rule({ payments: paid });
  const c = (o) => Object.assign({ id: 'a', status: 'פעיל', serviceType: 'מעקב פסיכיאטרי', pricePerSession: 1100, billingMode: '' }, o);
  assert.equal(r.isPsychiatricOnly(c()), true);
  assert.equal(r.suggestPerSession(c()), true, 'a price and a paid month do not hide it');
  assert.equal(r.suggestPerSession(c({ billingMode: 'per_session' })), false, 'already per-session');
  assert.equal(r.suggestPerSession(c({ status: 'סיים טיפול' })), false);
  assert.equal(r.suggestPerSession(c({ status: 'לא פעיל' })), false);
  // any other service next to it = a real package: never suggested
  assert.equal(r.isPsychiatricOnly(c({ serviceType: 'פרטני, מעקב פסיכיאטרי' })), false);
  assert.equal(r.suggestPerSession(c({ serviceType: 'פרטני, מעקב פסיכיאטרי' })), false);
  assert.equal(r.suggestPerSession(c({ serviceType: 'ליווי יומי בקהילה, מעקב פסיכיאטרי' })), false);
  // the existing פרטני rule is unchanged
  assert.equal(r.suggestPerSession(c({ serviceType: 'פרטני', pricePerSession: 0 })), false, 'a paid package month hides it (unchanged)');
  assert.equal(rule({ payments: [] }).suggestPerSession(c({ serviceType: 'פרטני', pricePerSession: 0 })), true);
  assert.equal(rule({ payments: [] }).suggestPerSession(c({ serviceType: 'פרטני', pricePerSession: 500 })), false);
});

async function fixture(t) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox([], CLIENTS.map((c) => Object.assign({}, c)));
  sb.seed('Payments', JSON.parse(JSON.stringify(sb.ctx.PAYMENTS_HEADERS)), PAYMENTS);
  const posts = [], errors = [], refuse = {};
  const oldFetch = global.fetch;
  const keys = ['APP_PIN', 'USER_PIN_OREN', 'SESSION_SECRET', 'SHEETS_URL', 'DASHBOARD_SHEETS_URL', 'OCCUPANCY_SECRET'];
  const oldEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.APP_PIN = '424242';
  process.env.USER_PIN_OREN = '515151';
  process.env.SESSION_SECRET = 'fixture-session-secret-not-a-real-credential';
  process.env.SHEETS_URL = 'https://sheets.invalid/fixture';
  delete process.env.DASHBOARD_SHEETS_URL;
  delete process.env.OCCUPANCY_SECRET;
  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://sheets.invalid/fixture', 'no other upstream allowed');
    let result;
    if (options.method === 'POST') {
      const payload = JSON.parse(options.body);
      // a refusal the source can really return (the card changed in another tab) — injected once, on demand
      if (refuse[payload.action]) { result = { ok: false, error: refuse[payload.action] }; delete refuse[payload.action]; }
      else result = JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(payload) } }).getContent());
      posts.push({ payload, result });
    } else {
      result = JSON.parse(sb.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) }).getContent());
    }
    return { status: 200, text: async () => JSON.stringify(result) };
  };
  const modulePath = require.resolve('../server');
  delete require.cache[modulePath];
  const app = require('../server');
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const origin = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    global.fetch = oldFetch;
    for (const k of keys) { if (oldEnv[k] === undefined) delete process.env[k]; else process.env[k] = oldEnv[k]; }
    delete require.cache[modulePath];
  });
  async function login(viewport) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: viewport || { width: 1280, height: 900 } });
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.waitForSelector('#pinScreen:not([hidden])');
    await page.locator('#pinNames .user-btn').getByText('אורן', { exact: true }).click();
    await page.fill('#pinInput', '515151');
    await page.click('#pinSubmit');
    await page.waitForSelector('#app:not([hidden])');
    await page.click('.tab[data-view="clients"]');
    return page;
  }
  async function openRenew(page, name) {
    const card = page.locator('.client-card', { hasText: name }).first();
    await card.waitFor();
    await card.getByRole('button', { name: 'חידוש ותשלום', exact: true }).click();
    await page.waitForFunction(() => { const el = document.querySelector('#renewClientName'); return el && !/בודק את מצב/.test(el.textContent); });
  }
  return { sb, posts, errors, refuse, login, openRenew };
}

test('browser: the «עצור טיפול» psychiatric patient becomes «מעקב פסיכיאטרי לפי צורך» with one click; a real package is untouched', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login({ width: 390, height: 844 });
  const card = () => page.locator('.client-card', { hasText: 'מטופל מעקב לפי צורך' }).first();
  await card().waitFor();
  assert.match(await card().locator('.card-banner').textContent(), /עצור טיפול/);
  const chip = card().locator('.chip-suggest-psy');
  assert.equal((await chip.textContent()).trim(), 'מעקב פסיכיאטרי לפי צורך? לסמן כתשלום לפי טיפול');
  // the mixed-service package client gets nothing
  const mixed = page.locator('.client-card', { hasText: 'מטופלת חבילה עם מעקב' }).first();
  assert.equal(await mixed.locator('.chip-suggest-per-session').count(), 0);
  // the «עצור טיפול» list («חידושים ועצירות טיפול», on the dashboard view) offers the same choice on the psychiatric row only
  await page.click('.tab[data-view="dashboard"]');
  const stopRow = page.locator('#renewalsAlerts .renewal-stop', { hasText: 'מטופל מעקב לפי צורך' });
  await stopRow.waitFor();
  assert.equal(await stopRow.locator('[data-action="suggest-per-session"]').count(), 1);
  assert.equal(await page.locator('#renewalsAlerts .renewal-stop', { hasText: 'מטופלת חבילה עם מעקב' }).locator('[data-action="suggest-per-session"]').count(), 0);

  await stopRow.locator('[data-action="suggest-per-session"]').click();
  await page.locator('#renewalsAlerts .renewal-stop', { hasText: 'מטופל מעקב לפי צורך' }).waitFor({ state: 'detached' });
  await page.click('.tab[data-view="clients"]');
  await card().locator('.chip-psy-as-needed').waitFor();
  assert.equal((await card().locator('.chip-psy-as-needed').textContent()).trim(), 'מעקב פסיכיאטרי לפי צורך');
  assert.equal(await card().locator('.card-banner').count(), 0, 'no «עצור טיפול» any more');
  for (let i = 0; i < 40 && f.sb.rows('Clients').find((c) => c.id === 'fx-psy').billingMode !== 'per_session'; i++) await page.waitForTimeout(100);
  const rows = f.sb.rows('Clients');
  assert.deepEqual([rows.find((c) => c.id === 'fx-psy').billingMode, rows.find((c) => c.id === 'fx-mixed').billingMode], ['per_session', ''], 'only that patient changed');
  assert.deepEqual(f.errors, []);
});
