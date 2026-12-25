'use strict';

// Partial payment with an agreed balance date — real browser + public UI + server.js + Code.gs
// (in-memory Sheets). 2026-12-02, CHANGELOG-partial-payment-balance.md.
//   Card: «חידוש ותשלום» → «תשלום חלקי» → the month's row is partial with its balance date, the
//   billing date does not move, the card says «שולם חלקית — יתרה … עד …» and the therapists-app
//   debt status stays clear. Another part adds up. «חידוש ותשלום» then settles the SAME row in full.
//   «גבייה»: a partial is saved only once its balance date is chosen.
//   Synthetic patients only. No production URL / credential / data.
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

// «today» as the app and the source see it (Asia/Jerusalem)
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const he = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
const DAY = Number(TODAY.slice(8, 10));
const BASE = { serviceType: 'פרטני', location: 'רעננה הפרדס', sessionsPerWeek: '{"פרטני":1,"_units":{"פרטני":"שבוע"}}', status: 'פעיל', billingType: 'monthly', creditsOwed: 0 };
const CLIENTS = [
  Object.assign({}, BASE, { id: 'fx-part', name: 'מטופלת חלקית', phone: '0500000071', pricePerSession: 3000, startDate: addDays(TODAY, -60), billingDay: DAY,
    paymentStatus: 'paid', paymentDate: addDays(TODAY, -30), nextBillingDate: TODAY }),
  Object.assign({}, BASE, { id: 'fx-bill', name: 'מטופל בגבייה', phone: '0500000072', pricePerSession: 2000, startDate: addDays(TODAY, -60), billingDay: DAY,
    paymentStatus: 'paid', paymentDate: addDays(TODAY, -30), nextBillingDate: TODAY })
];
const PAYMENTS = [];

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
    const context = await browser.newContext({ serviceWorkers: 'block', timezoneId: 'Asia/Jerusalem', viewport: viewport || { width: 1280, height: 900 } });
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
const pay = (f, cid) => f.sb.rows('Payments').filter((p) => p.clientId === cid);
const client = (f, cid) => f.sb.rows('Clients').find((c) => c.id === cid);
const debt = (f, cid) => JSON.parse(JSON.stringify(f.sb.ctx._getDebtStatus().clients)).find((c) => c.clientId === cid).debtStatus;

test('browser: card → «תשלום חלקי» records part of the month with its balance date; parts add up; «חידוש ותשלום» settles the same row in full', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login({ width: 390, height: 844 });
  const balanceDate = addDays(TODAY, 10);

  await f.openRenew(page, 'מטופלת חלקית');
  await page.locator('#renewForm:not([hidden])').waitFor();
  await page.locator('#renewPartialOpen').click();
  await page.locator('#renewPartial:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewForm').isHidden(), true);
  assert.match(await page.locator('#renewPartialHead').textContent(), /סכום החודש ₪3,000/);

  // incomplete: nothing is written, the reason is on screen
  await page.fill('#renewPartialAmount', '1000');
  await page.locator('#renewPartialSave').click();
  assert.equal(await page.locator('#renewPartialError').textContent(), 'יש לבחור עד מתי תשולם היתרה');
  await page.fill('#renewPartialAmount', '3000');
  await page.fill('#renewPartialBalanceDate', balanceDate);
  await page.locator('#renewPartialSave').click();
  assert.equal(await page.locator('#renewPartialError').textContent(), 'הסכום מכסה את כל החיוב — זה תשלום מלא');
  assert.equal(pay(f, 'fx-part').length, 0);
  assert.equal(f.posts.filter((p) => p.payload.action === 'savePayment').length, 0);

  // complete: saved on the month's own row; the billing date does not move
  await page.fill('#renewPartialAmount', '1000');
  assert.match(await page.locator('#renewPartialPreview').textContent(), /סה״כ ישולם ₪1,000 מתוך ₪3,000 · יתרה ₪2,000 עד /);
  await page.locator('#renewPartialSave').click();
  await page.locator('#renewModal').waitFor({ state: 'hidden' });
  let rows = pay(f, 'fx-part');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].status, Number(rows[0].amountDue), Number(rows[0].amountPaid), rows[0].paymentDate, rows[0].balanceDueDate, rows[0].dueDate, rows[0].coverageStart],
    ['partial', 3000, 1000, TODAY, balanceDate, TODAY, TODAY]);
  assert.match(rows[0].notes, /^תשלום חלקי ₪1,000 ב-/);
  assert.equal(client(f, 'fx-part').nextBillingDate, TODAY, 'the month is not paid yet — the date stays');
  assert.equal(debt(f, 'fx-part'), 'clear', 'the therapists app keeps booking until the agreed date');
  const card = page.locator('.client-card', { hasText: 'מטופלת חלקית' }).first();
  await card.locator('.card-banner-balance').waitFor();
  assert.equal((await card.locator('.card-banner').textContent()).trim(), '💳 שולם חלקית — יתרה ₪2,000 עד ' + he(balanceDate));
  assert.equal(await card.locator('.card-banner-stop').count(), 0, 'no «עצור טיפול» before the agreed date');

  // another part adds up on the same row
  await f.openRenew(page, 'מטופלת חלקית');
  await page.locator('#renewPriorPartial:not([hidden])').waitFor();
  assert.match(await page.locator('#renewPriorPartial').textContent(), new RegExp('^שולם עד כה ₪1,000 מתוך ₪3,000 · יתרה ₪2,000 עד ' + he(balanceDate)));
  await page.locator('#renewPartialOpen').click();
  assert.equal(await page.inputValue('#renewPartialBalanceDate'), balanceDate, 'the agreed date is offered again');
  await page.fill('#renewPartialAmount', '500');
  await page.locator('#renewPartialSave').click();
  await page.locator('#renewModal').waitFor({ state: 'hidden' });
  rows = pay(f, 'fx-part');
  assert.deepEqual([rows.length, Number(rows[0].amountPaid), rows[0].status], [1, 1500, 'partial']);
  assert.equal(rows[0].notes.split('\n').length, 2);

  // the rest arrives: «חידוש ותשלום» settles the SAME row in full, keeps its period, moves the date
  await f.openRenew(page, 'מטופלת חלקית');
  await page.locator('#renewForm:not([hidden])').waitFor();
  assert.equal(await page.inputValue('[name=renewAmount]'), '3000');
  assert.equal(await page.inputValue('[name=renewCoverageIntent]'), 'advance', 'the period recorded with the first part is kept');
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  rows = pay(f, 'fx-part');
  assert.deepEqual([rows.length, rows[0].status, Number(rows[0].amountPaid), rows[0].balanceDueDate, rows[0].coverageStart], [1, 'paid', 3000, '', TODAY]);
  assert.equal(client(f, 'fx-part').nextBillingDate, addDays(rows[0].coverageEnd, 1));
  assert.equal(debt(f, 'fx-part'), 'clear');
  assert.deepEqual(f.errors, []);
});

test('browser: «גבייה» — «שולם חלקית» is saved only once the balance date is chosen, and stays editable', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login();
  await page.click('.tab[data-view="billing"]');
  const row = page.locator('.billing-row', { hasText: 'מטופל בגבייה' }).first();
  await row.waitFor();
  await row.locator('.billing-status').selectOption('partial');
  await row.locator('.billing-balance-due-wrap:not(.hidden)').waitFor();
  await row.locator('.billing-paid').fill('800');
  await row.locator('.billing-paid').dispatchEvent('change');
  const hint = row.locator('.billing-partial-hint');
  await hint.waitFor();
  assert.equal(await hint.textContent(), 'יש לבחור עד מתי תשולם היתרה');
  assert.equal(pay(f, 'fx-bill').length, 0, 'nothing written without the balance date');

  const due = addDays(TODAY, 7);
  await row.locator('.billing-balance-due').fill(due);
  await row.locator('.billing-balance-due').dispatchEvent('change');
  await page.waitForFunction(() => document.querySelector('.toast') && /נשמר/.test(document.querySelector('.toast').textContent));
  let rows = pay(f, 'fx-bill');
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].status, Number(rows[0].amountPaid), Number(rows[0].amountDue), rows[0].balanceDueDate, rows[0].paymentDate], ['partial', 800, 2000, due, TODAY]);
  assert.equal(debt(f, 'fx-bill'), 'clear');

  // edit: move the agreed date
  const later = addDays(TODAY, 14);
  const row2 = page.locator('.billing-row', { hasText: 'מטופל בגבייה' }).first();
  await row2.locator('.billing-balance-due').fill(later);
  await row2.locator('.billing-balance-due').dispatchEvent('change');
  for (let i = 0; i < 40 && pay(f, 'fx-bill')[0].balanceDueDate !== later; i++) await page.waitForTimeout(100);
  rows = pay(f, 'fx-bill');
  assert.deepEqual([rows.length, rows[0].balanceDueDate], [1, later]);
  assert.deepEqual(f.errors, []);
});
