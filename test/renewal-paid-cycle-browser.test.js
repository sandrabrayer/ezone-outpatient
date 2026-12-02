'use strict';

// «חידוש ותשלום» when the card's billing date names a month that is already PAID — real browser +
// public UI + server.js + Code.gs (in-memory Sheets). 2026-12-02, CHANGELOG-renewal-paid-cycle.md.
//   Oren, 01/12/2026: «לא הצלחתי לבצע חידוש תשלום». The window used to open a form that could only be
//   refused. Now it explains, offers ONE action (move the billing date), and then the ordinary renewal
//   for the following month works. A refused renewal keeps its reason + code on screen.
//   Synthetic patients only (shape of the reported record). No production URL / credential / data.
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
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

const BASE = { serviceType: 'פרטני', location: 'קיסריה עפרוני', sessionsPerWeek: '{"פרטני":1,"_units":{"פרטני":"שבוע"}}', status: 'פעיל', billingType: 'monthly', creditsOwed: 0 };
const STUCK = Object.assign({}, BASE, { id: 'fx-stuck', name: 'מטופל תקוע', phone: '0500000051', pricePerSession: 3500, startDate: '2026-09-04', billingDay: 7,
  paymentStatus: 'paid', paymentDate: '2026-10-14', nextBillingDate: '2026-10-07' });
const ORDINARY = Object.assign({}, BASE, { id: 'fx-ordinary', name: 'מטופל רגיל', phone: '0500000052', pricePerSession: 2500, startDate: '2026-10-26', billingDay: 27,
  paymentStatus: 'unpaid', paymentDate: '2026-10-25', nextBillingDate: '2026-11-27' });
const PAY = (o) => Object.assign({ billingType: 'monthly', status: 'paid', method: '', notes: '', bundleSize: '', sessionsUsed: '' }, o);
const PAYMENTS = [
  PAY({ id: 'pay::fx-stuck::base::2026-10', clientId: 'fx-stuck', clientName: 'מטופל תקוע', dueDate: '2026-10-07', amountDue: 3500, amountPaid: 3500, paymentDate: '2026-10-14', coverageStart: '2026-10-07', coverageEnd: '2026-11-06' }),
  PAY({ id: 'pay::fx-ordinary::base::2026-10', clientId: 'fx-ordinary', clientName: 'מטופל רגיל', dueDate: '2026-10-27', amountDue: 2500, amountPaid: 2500, paymentDate: '2026-10-25', coverageStart: '2026-10-27', coverageEnd: '2026-11-26' })
];

async function fixture(t) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox([], [STUCK, ORDINARY]);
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
const actions = (f) => f.posts.map((p) => p.payload.action).filter((a) => /renew|Renewal|advancePaidCycle|Payment$/.test(a));

test('browser: a card stuck on a paid month explains itself, moves the billing date with one button, then renews the next month', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login({ width: 390, height: 844 });
  await f.openRenew(page, 'מטופל תקוע');

  // the explanation replaces the form — nothing here can be submitted as a renewal
  await page.locator('#renewSettled').waitFor();
  assert.equal(await page.locator('#renewClientName').textContent(), 'מטופל תקוע — התשלום של אוקטובר 2026 כבר רשום');
  const text = await page.locator('#renewSettledText').textContent();
  assert.match(text, /מועד גבייה 07\/10\/2026/);
  assert.match(text, /₪3,500, שולם ב-14\/10\/2026, מכסה עד 06\/11\/2026/);
  assert.match(text, /מעדכן רק את מועד הגבייה ל-07\/11\/2026 — לא נוצר ולא משתנה שום תשלום/);
  assert.equal(await page.locator('#renewForm').isHidden(), true);
  assert.equal(await page.locator('#renewSubmit').isHidden(), true);
  assert.equal(await page.locator('#renewNotice').isHidden(), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, 'fits a phone');
  assert.deepEqual(actions(f), ['getRenewalState'], 'opening the window only READ the state');
  assert.equal(f.sb.rows('Clients')[0].nextBillingDate, '2026-10-07');

  // one button: the billing date moves, no payment row is touched, the form for NOVEMBER opens
  const paysBefore = JSON.stringify(f.sb.rows('Payments'));
  await page.locator('#renewSettledAdvance').click();
  await page.locator('#renewForm:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewSettled').isHidden(), true);
  assert.match(await page.locator('#renewClientName').textContent(), /מטופל תקוע — נובמבר 2026/);
  const sent = f.posts.find((p) => p.payload.action === 'advancePaidCycle');
  assert.deepEqual([sent.payload.clientId, sent.payload.expectedCycle, sent.payload.expectedPaymentId, sent.payload.user, sent.payload.moneyScope],
    ['fx-stuck', '2026-10-07', 'pay::fx-stuck::base::2026-10', 'אורן', 'full']);
  assert.match(sent.payload.submissionId, /^adv-/);
  assert.deepEqual(sent.result, { ok: true, clientId: 'fx-stuck', from: '2026-10-07', nextBillingDate: '2026-11-07' });
  assert.equal(f.sb.rows('Clients')[0].nextBillingDate, '2026-11-07');
  assert.equal(JSON.stringify(f.sb.rows('Payments')), paysBefore);
  assert.deepEqual(f.sb.rows('Activity').map((e) => [e.kind, e.actorName]), [['billing_date_advanced', 'אורן']]);

  // …and the renewal that could not be recorded before now goes through
  assert.equal(await page.inputValue('[name=renewAmount]'), '3500');
  await page.fill('[name=renewDate]', '2026-11-09');
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  const applied = f.posts.find((p) => p.payload.action === 'applyRenewal');
  assert.deepEqual([applied.result.ok, applied.result.operation && applied.result.operation.state || applied.result.state], [true, 'done']);
  const pays = f.sb.rows('Payments').filter((p) => p.clientId === 'fx-stuck');
  assert.deepEqual(pays.map((p) => [p.id, Number(p.amountPaid), p.status]), [['pay::fx-stuck::base::2026-10', 3500, 'paid'], ['pay::fx-stuck::base::2026-11-07', 3500, 'paid']]);
  assert.deepEqual(f.errors, []);
});

test('browser: an ordinary card opens the ordinary form; a refused renewal keeps its reason and code on screen until the window is reopened', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login();
  await f.openRenew(page, 'מטופל רגיל');
  await page.locator('#renewForm:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewSettled').isHidden(), true, 'no panel for a card whose month is not paid yet');
  assert.match(await page.locator('#renewClientName').textContent(), /מטופל רגיל — נובמבר 2026/);
  assert.equal(await page.locator('#renewNotice').isHidden(), true);

  f.refuse.reserveRenewal = 'renewal_snapshot_changed';
  await page.fill('[name=renewDate]', '2026-11-27');
  await page.locator('#renewSubmit').click();
  const notice = page.locator('#renewNotice:not([hidden])');
  await notice.waitFor();
  assert.equal(await notice.textContent(), 'החידוש לא נשמר: פרטי המטופל השתנו. יש לפתוח את החידוש מחדש ולבדוק את החודש והסכום. (קוד: renewal_snapshot_changed)');
  assert.equal(f.sb.rows('Payments').filter((p) => p.clientId === 'fx-ordinary').length, 1, 'nothing was saved');
  // still there after the toast is long gone; the form was re-read from the source and can be used again
  await page.waitForTimeout(4500);
  assert.equal(await notice.isVisible(), true);
  assert.equal(await page.locator('#renewSubmit').isDisabled(), false);

  // the second attempt succeeds and the notice does not outlive it
  await page.fill('[name=renewDate]', '2026-11-27');
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewNotice').isHidden(), true);
  assert.equal(f.sb.rows('Payments').filter((p) => p.clientId === 'fx-ordinary').length, 2);
  assert.deepEqual(f.errors, []);
});
