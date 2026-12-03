'use strict';

// Credits of an active patient — real browser + public UI + server.js + Code.gs (in-memory Sheets).
// 2026-12-03, CHANGELOG-active-patient-credit.md.
//   Card «זיכוי» → a discount to deduct is recorded; «חידוש ותשלום» shows «לקזז זיכוי …» and the payment
//   is recorded at the sum minus the credit, which closes in the same save. A payout credit waits in
//   «זיכויים לתשלום» (גבייה) and never appears in the renewal. Synthetic patients only.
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
  Object.assign({}, BASE, { id: 'fx-part', name: 'מטופלת זיכוי', phone: '0500000071', pricePerSession: 3000, startDate: addDays(TODAY, -60), billingDay: DAY,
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
const pay = (f, cid) => f.sb.rows('Payments').filter((p) => p.clientId === cid);
const credits = (f) => f.sb.rows('Credits');

test('browser: card «זיכוי» records a deduct discount; «חידוש ותשלום» takes it off and closes it; a payout credit waits for the 15th', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login({ width: 390, height: 844 });
  const card = page.locator('.client-card', { hasText: 'מטופלת זיכוי' }).first();
  await card.waitFor();
  await card.locator('.cc-credit-btn').click();
  await page.locator('#activeCreditModal:not([hidden])').waitFor();
  await page.waitForFunction(() => /אין זיכויים/.test(document.querySelector('#activeCreditList').textContent));

  // incomplete: the reason is on screen, nothing is written
  await page.locator('#activeCreditSave').click();
  assert.equal(await page.locator('#activeCreditError').textContent(), 'יש לבחור סיבת זיכוי');
  await page.selectOption('#activeCreditForm [name=creditType]', 'other');
  await page.fill('#activeCreditForm [name=amount]', '500');
  await page.locator('#activeCreditSave').click();
  assert.equal(await page.locator('#activeCreditError').textContent(), 'יש לכתוב את סיבת הזיכוי');
  assert.equal(credits(f).length, 0);

  // a discount, taken off the next payment (the default)
  await page.selectOption('#activeCreditForm [name=creditType]', 'discount');
  await page.locator('#activeCreditSave').click();
  await page.waitForFunction(() => /הנחה · ₪500 · קיזוז מהתשלום הבא · ממתין/.test(document.querySelector('#activeCreditList').textContent));
  assert.deepEqual(credits(f).map((c) => [c.creditType, Number(c.amount), c.settlement, c.status, c.createdBy]), [['discount', 500, 'deduct', 'pending', 'אורן']]);
  // a payout credit for sessions that did not take place
  await page.selectOption('#activeCreditForm [name=creditType]', 'sessions_not_held');
  await page.fill('#activeCreditForm [name=amount]', '300');
  await page.check('#activeCreditForm [name=settlement][value=payout]');
  await page.locator('#activeCreditSave').click();
  await page.waitForFunction(() => /מפגשים שלא התקיימו · ₪300 · החזר כספי ב-15 לחודש/.test(document.querySelector('#activeCreditList').textContent));
  await page.locator('#activeCreditModal [data-close]').first().click();

  // the renewal offers the deduct credit only, ticked; the patient pays 2,500 of 3,000
  await f.openRenew(page, 'מטופלת זיכוי');
  await page.locator('#renewCredit:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewCreditText').textContent(), 'לקזז זיכוי ₪500 (הנחה) — לגבות ₪2,500 במקום ₪3,000');
  assert.equal(await page.isChecked('#renewCreditUse'), true);
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  const rows = pay(f, 'fx-part');
  assert.deepEqual(rows.map((p) => [p.status, Number(p.amountDue), Number(p.amountPaid)]), [['paid', 3000, 2500]]);
  const after = credits(f);
  assert.deepEqual(after.map((c) => [c.creditType, c.status, c.method, c.appliedPaymentId]),
    [['discount', 'paid', 'קיזוז מתשלום', rows[0].id], ['sessions_not_held', 'pending', '', '']]);
  assert.equal(Number(f.sb.rows('Clients').find((c) => c.id === 'fx-part').pricePerSession), 3000, 'the monthly price is unchanged');

  // the payout credit waits in «זיכויים לתשלום»; the used discount does not
  await page.locator('#renewModal [data-close]').first().click().catch(() => {});
  await page.click('.tab[data-view="billing"]');
  await page.waitForFunction(() => /מטופלת זיכוי/.test((document.querySelector('#creditsPayoutList') || {}).textContent || ''));
  const list = await page.locator('#creditsPayoutList').textContent();
  assert.match(list, /מפגשים שלא התקיימו/);
  assert.doesNotMatch(list, /הנחה/);
  assert.deepEqual(f.errors, []);
});

test('browser: unticking the credit records the full sum and leaves the credit open', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  // a hospitalization credit arrives from the Dashboard (server-to-server, its own secret)
  const HS = 'hospital-credit-secret-with-at-least-32-characters!!';
  f.sb.props.HOSPITAL_CREDIT_SECRET = HS;
  const got = JSON.parse(f.sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ action: 'receiveHospitalizationCredit', secret: HS,
    creditUid: 'crd-7f00aa11-bb22', amount: 400, phone: '0500000072', patientName: 'מטופל בגבייה', approvedAt: TODAY + 'T08:00:00.000Z', approvedBy: 'סנדרה' }) } }).getContent());
  assert.equal(got.ok, true, JSON.stringify(got));
  const page = await f.login();
  await f.openRenew(page, 'מטופל בגבייה');
  await page.locator('#renewCredit:not([hidden])').waitFor();
  assert.match(await page.locator('#renewCreditText').textContent(), /^לקזז זיכוי ₪400 \(תשלום יתר באשפוז \(עזב\/ה מוקדם\)\) — לגבות ₪1,600 במקום ₪2,000$/);
  await page.uncheck('#renewCreditUse');
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  assert.deepEqual(pay(f, 'fx-bill').map((p) => Number(p.amountPaid)), [2000]);
  assert.deepEqual(credits(f).map((c) => [c.status, c.appliedPaymentId]), [['pending', '']]);
  assert.deepEqual(f.errors, []);
});
