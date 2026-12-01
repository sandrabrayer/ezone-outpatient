'use strict';

// «אימות תשלומים» — real browser + public UI + server.js + Code.gs (in-memory Sheets),
// 2026-12-01, CHANGELOG-collections-roles-verification.md.
//   אורטל signs in: her whole app is ONE page. She flags a payment with a reason.
//   אורן (the collections owner) sees it back as a collection task on «היום» and, read-only,
//   in «גבייה». שלומית finds the money and verifies — the task closes by itself.
//   A controller never requests leads / clients / payments / pay constants, and the screen
//   fits a 360px phone. No production URL / credential / data.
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

const PINS = { 'ורד': '424242', 'אורן': '515151', 'דנה': '626262', 'אורטל': '737373', 'שלומית': '848484' };
const CLIENT = { id: 'fixture-c1', name: 'מטופל לאימות', phone: '0500000031', status: 'פעיל', serviceType: 'פרטני', location: 'רעננה הפרדס', sessionsPerWeek: '{"פרטני":1}',
  pricePerSession: 1200, billingType: 'monthly', billingDay: 3, paymentStatus: 'paid', paymentDate: '2026-12-03', nextBillingDate: '2099-01-03', startDate: '2026-10-03' };
const PAYMENTS = [
  { id: 'pay::fixture-c1::base::2026-12', clientId: 'fixture-c1', clientName: 'מטופל לאימות', billingType: 'monthly', dueDate: '2026-12-03', amountDue: 1200, amountPaid: 1200,
    status: 'paid', paymentDate: '2026-12-03', method: 'העברה בנקאית', notes: 'אסמכתא <b>4471</b>', coverageStart: '2026-12-03', coverageEnd: '2027-01-02' },
  { id: 'pay::fixture-c1::base::2026-11', clientId: 'fixture-c1', clientName: 'מטופל לאימות', billingType: 'monthly', dueDate: '2026-11-03', amountDue: 1200, amountPaid: 1200,
    status: 'paid', paymentDate: '2026-11-03', method: 'אשראי', notes: 'תשלום ישן', coverageStart: '2026-11-03', coverageEnd: '2026-12-02' }
];

async function fixture(t) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox([], [CLIENT]);
  sb.seed('Payments', JSON.parse(JSON.stringify(sb.ctx.PAYMENTS_HEADERS)), PAYMENTS);
  const captured = [], errors = [], statuses = [];
  const oldFetch = global.fetch;
  const keys = ['APP_PIN', 'USER_PIN_OREN', 'USER_PIN_DANA', 'USER_PIN_ORTAL', 'USER_PIN_SHLOMIT', 'SESSION_SECRET', 'SHEETS_URL', 'DASHBOARD_SHEETS_URL', 'OCCUPANCY_SECRET'];
  const oldEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  process.env.APP_PIN = PINS['ורד'];
  process.env.USER_PIN_OREN = PINS['אורן'];
  process.env.USER_PIN_DANA = PINS['דנה'];
  process.env.USER_PIN_ORTAL = PINS['אורטל'];
  process.env.USER_PIN_SHLOMIT = PINS['שלומית'];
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
      result = JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(payload) } }).getContent());
      captured.push({ payload, result });
    } else {
      captured.push({ get: url.searchParams.get('action') });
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
  async function login(user, viewport) {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport: viewport || { width: 1280, height: 800 } });
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', (e) => errors.push(user + ': ' + e.message));
    page.on('response', (r) => { const u = new URL(r.url()); if (u.origin === origin) statuses.push({ user, path: u.pathname + u.search, status: r.status(), body: r.request().postData() }); });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.waitForSelector('#pinScreen:not([hidden])');
    await page.locator('#pinNames .user-btn').getByText(user, { exact: true }).click();
    await page.fill('#pinInput', PINS[user]);
    await page.click('#pinSubmit');
    await page.waitForSelector('#app:not([hidden])');
    return page;
  }
  return { sb, captured, errors, statuses, login, origin };
}
const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);

test('browser: אורטל flags → אורן gets the task (read-only in «גבייה») → שלומית verifies and the task closes; a controller sees one page and requests nothing else', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;

  /* ---- אורטל: one page ---- */
  const ortal = await f.login('אורטל');
  await ortal.locator('#view-verify.active').waitFor();
  const visibleTabs = await ortal.$$eval('.tabs .tab', (els) => els.filter((e) => !e.hidden && getComputedStyle(e).display !== 'none').map((e) => e.dataset.view));
  assert.deepEqual(visibleTabs, ['verify'], 'the only tab a controller has');
  assert.equal(await ortal.locator('#settingsBtn').isHidden(), true);
  assert.equal(await ortal.locator('#sessionUserName').textContent(), 'אורטל');
  const row = ortal.locator('#verifyRoot .pv-row.st-reported');
  await row.waitFor();
  assert.equal(await ortal.locator('#verifyRoot .pv-row').count(), 1, 'the November payment is legacy — never listed');
  assert.match(await row.locator('.pv-name').textContent(), /מטופל לאימות/);
  assert.match(await row.locator('.pv-amount').textContent(), /1,200/);
  assert.match(await row.locator('.pv-meta').textContent(), /03\/12\/2026 – 02\/01\/2027 · שולם ב-03\/12\/2026 · העברה בנקאית/);
  // a note typed as HTML is shown as text, never rendered
  assert.equal(await row.locator('.pv-notes').textContent(), 'אסמכתא <b>4471</b>');
  assert.equal(await row.locator('.pv-notes b').count(), 0);
  // «סמן לבירור»: the reason is required
  await row.getByRole('button', { name: 'סמן לבירור', exact: true }).click();
  await ortal.locator('.pv-flag-reason').waitFor();
  await ortal.getByRole('button', { name: 'שמירה', exact: true }).click();
  assert.equal(await ortal.locator('.pv-flag-err').textContent(), 'יש לכתוב מה נמצא בבדיקה');
  assert.equal(f.captured.filter((c) => c.payload && c.payload.action === 'flagPayment').length, 0, 'nothing was sent without a reason');
  await ortal.fill('.pv-flag-reason', 'לא נמצא בבנק עד היום');
  await ortal.getByRole('button', { name: 'שמירה', exact: true }).click();
  const flagged = ortal.locator('#verifyRoot .pv-row.st-flagged');
  await flagged.waitFor();
  assert.match(await flagged.locator('.pv-reason').textContent(), /לא נמצא בבנק עד היום/);
  assert.match(await flagged.locator('.pv-decided').textContent(), /לבירור · אורטל/);
  assert.equal(await ortal.locator('#verifyRoot .pv-row.st-reported').count(), 0);
  const sent = f.captured.find((c) => c.payload && c.payload.action === 'flagPayment');
  assert.equal(sent.payload.user, 'אורטל'); assert.equal(sent.payload.moneyScope, 'controller');
  assert.deepEqual([sent.payload.paymentId, sent.payload.amountPaid, sent.payload.reason], ['pay::fixture-c1::base::2026-12', 1200, 'לא נמצא בבנק עד היום']);
  assert.match(sent.payload.submissionId, /^pv-id_/);
  const task = f.sb.rows('Tasks')[0];
  assert.deepEqual([task.kind, task.assignee, task.status, task.clientId, task.createdBy], ['collection', 'אורן', 'open', 'fixture-c1', 'אורטל']);
  // she asked the server for NOTHING but her own session and the verification list
  const hers = f.statuses.filter((s) => s.user === 'אורטל' && s.status !== 401 && s.path.startsWith('/api/'));
  assert.ok(hers.length >= 3);
  hers.forEach((s) => assert.ok(/^\/api\/(me|users|verify-pin)$/.test(s.path) || s.path === '/api/sheets?action=getPaymentVerifications' || (s.path === '/api/sheets' && /"action":"flagPayment"/.test(s.body || '')), 'unexpected call: ' + s.path));
  hers.forEach((s) => assert.equal(s.status, 200, s.path));
  assert.equal(f.statuses.some((s) => s.user === 'אורטל' && /therapist-pay|treatment-map/.test(s.path)), false, 'the price / pay constants are never requested');
  // refresh keeps her on her page
  await ortal.click('#refreshBtn');
  await ortal.locator('#verifyRoot .pv-row.st-flagged').waitFor();
  await ortal.close();

  /* ---- אורן: the task on «היום», read-only in «גבייה» ---- */
  const oren = await f.login('אורן');
  await oren.locator('#myDay .md-row', { hasText: 'תשלום סומן לבירור — ₪1,200' }).first().waitFor();
  assert.equal(await oren.locator('#verifyTab').isHidden(), true, 'the controllers\' tab is not hers');
  await oren.click('.tab[data-view="billing"]');
  const panelRow = oren.locator('#billingVerifyList .pv-row.st-flagged');
  await panelRow.waitFor();
  assert.match(await panelRow.textContent(), /לא נמצא בבנק עד היום/);
  assert.equal(await oren.locator('#billingVerifyList button').count(), 0, 'no «אמת» / «סמן לבירור» for the person who records payments');
  assert.match(await oren.locator('#billingVerifyTotal').textContent(), /^1 · /);
  await oren.close();

  /* ---- שלומית: the money arrived ---- */
  const shlomit = await f.login('שלומית', { width: 360, height: 740 });
  const again = shlomit.locator('#verifyRoot .pv-row.st-flagged');
  await again.waitFor();
  assert.equal(await again.getByRole('button', { name: 'סמן לבירור', exact: true }).count(), 0, 'already flagged: only «אמת» is offered');
  assert.equal(await noSideScroll(shlomit), true, 'no sideways scroll at 360px');
  await again.getByRole('button', { name: 'אמת', exact: true }).click();
  const verified = shlomit.locator('#verifyRoot .pv-row.st-verified');
  await verified.waitFor();
  assert.match(await verified.locator('.pv-decided').textContent(), /אומת · שלומית/);
  assert.equal(await verified.locator('button').count(), 0);
  assert.equal(await shlomit.locator('#verifyRoot .pv-row.st-flagged').count(), 0);
  const done = f.sb.rows('Tasks')[0];
  assert.deepEqual([done.status, done.doneBy], ['done', 'שלומית']);
  assert.deepEqual(f.sb.rows('Activity').map((e) => e.kind), ['task_created', 'payment_flagged', 'task_completed', 'payment_verified']);
  // the payment rows themselves were never written
  assert.deepEqual(f.sb.rows('Payments').map((p) => [p.id, p.amountPaid, p.status]), PAYMENTS.map((p) => [p.id, p.amountPaid, p.status]));
  assert.equal(f.captured.some((c) => c.payload && /Payment$/.test(c.payload.action) && !/^(verify|flag)Payment$/.test(c.payload.action)), false);
  await shlomit.close();
  assert.deepEqual(f.errors, [], 'no page error in any of the three sessions');
});

test('browser: אורן → יציאה → אורטל on the SAME tab starts from a clean page — nothing the owner loaded stays behind; back to אורן the full app returns', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login('אורן');
  await page.click('.tab[data-view="clients"]');
  await page.locator('.client-card').first().waitFor();
  await page.click('#logoutBtn');
  await page.waitForSelector('#pinScreen:not([hidden])');
  await page.locator('#pinNames .user-btn').getByText('אורטל', { exact: true }).click();
  await page.fill('#pinInput', PINS['אורטל']);
  await Promise.all([page.waitForEvent('load'), page.click('#pinSubmit')]);
  await page.locator('#view-verify.active').waitFor();
  await page.locator('#verifyRoot .pv-row.st-reported').waitFor();
  assert.equal(await page.locator('.client-card').count(), 0, 'no patient card left in the page');
  assert.equal(await page.locator('#sessionUserName').textContent(), 'אורטל');
  assert.deepEqual(await page.$$eval('.tabs .tab', (els) => els.filter((e) => !e.hidden).map((e) => e.dataset.view)), ['verify']);
  // and back
  await page.click('#logoutBtn');
  await page.waitForSelector('#pinScreen:not([hidden])');
  await page.locator('#pinNames .user-btn').getByText('אורן', { exact: true }).click();
  await page.fill('#pinInput', PINS['אורן']);
  await Promise.all([page.waitForEvent('load'), page.click('#pinSubmit')]);
  await page.waitForSelector('#app:not([hidden])');
  await page.locator('.tab[data-view="clients"]').click();
  await page.locator('.client-card').first().waitFor();
  assert.equal(await page.locator('#verifyTab').isHidden(), true);
  assert.equal(await page.locator('.tab[data-view="billing"]').isHidden(), false, 'her money tabs are back');
  assert.deepEqual(f.errors, []);
});
