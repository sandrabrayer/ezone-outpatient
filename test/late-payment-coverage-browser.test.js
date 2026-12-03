'use strict';

// «חידוש ותשלום» with a LATE payment — real browser + public UI + server.js + Code.gs (in-memory Sheets).
// 2026-12-03, CHANGELOG-late-payment-coverage.md. Reported: payment date today, «מקדמה או תקופת כיסוי
// מפורשת», a period that began 8 days ago → «תאריך תשלום לא תקין», nothing saved. Now it is saved as chosen;
// a future date / an overlap with a paid period is refused with a message naming what to fix.
// Synthetic patient only. No production URL / credential / data.
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const CL = require('../public/credits-ledger');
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

const iso = (d) => CL.isoFromLocalDate(d);
const TODAY = iso(new Date());
const START = iso(CL.addDays(CL.localDateFromISO(TODAY), -8));                       // the period began 8 days ago
const END = iso(CL.addDays(CL.addMonthsClamped(CL.localDateFromISO(START), 1), 0)); // e.g. 25/11 → 25/12
const NEXT = iso(CL.addDays(CL.localDateFromISO(END), 1));
const PREV_START = iso(CL.addMonthsClamped(CL.localDateFromISO(START), -1));
const PREV_END = iso(CL.addDays(CL.localDateFromISO(START), -1));
const dmy = (s) => s.split('-').reverse().join('/');
const LATE = { id: 'fx-late', name: 'מטופל באיחור', phone: '0500000061', serviceType: 'פרטני', location: 'קיסריה עפרוני',
  sessionsPerWeek: '{"פרטני":1,"_units":{"פרטני":"שבוע"}}', status: 'פעיל', billingType: 'monthly', creditsOwed: 0,
  pricePerSession: 2400, startDate: PREV_START, billingDay: Number(START.slice(8)), paymentStatus: 'unpaid',
  paymentDate: PREV_START, nextBillingDate: START };
const PAYMENTS = [{ id: 'pay::fx-late::base::' + PREV_START, clientId: 'fx-late', clientName: 'מטופל באיחור', billingType: 'monthly',
  dueDate: PREV_START, amountDue: 2400, amountPaid: 2400, status: 'paid', paymentDate: PREV_START, method: '', notes: '',
  bundleSize: '', sessionsUsed: '', coverageStart: PREV_START, coverageEnd: PREV_END }];

async function fixture(t) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox([], [LATE]);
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

async function chooseExplicit(page, start, end, paid) {
  await page.selectOption('[name=renewCoverageIntent]', 'advance');
  await page.fill('[name=renewDate]', paid);
  await page.fill('[name=renewCoverageStart]', start);
  await page.fill('[name=renewCoverageEnd]', end);
  await page.locator('[name=renewCoverageEnd]').dispatchEvent('change');
}

test('browser: a late payment for an explicit period that already began is saved as chosen', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login({ width: 390, height: 844 });
  await f.openRenew(page, 'מטופל באיחור');
  await page.locator('#renewForm:not([hidden])').waitFor();
  await chooseExplicit(page, START, END, TODAY);
  assert.equal(await page.locator('#renewCoveragePreview').textContent(), 'כיסוי: ' + dmy(START) + ' עד ' + dmy(END) + ' · גבייה הבאה: ' + dmy(NEXT));
  await page.locator('#renewSubmit').click();
  await page.locator('#renewRecovery:not([hidden])').waitFor();
  const p = f.sb.rows('Payments').filter((r) => r.clientId === 'fx-late')[1];
  assert.deepEqual([p.status, p.paymentDate, p.coverageStart, p.coverageEnd], ['paid', TODAY, START, END]);
  assert.equal(f.sb.rows('Clients')[0].nextBillingDate, NEXT);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), true, 'fits a phone');
  assert.deepEqual(f.errors, []);
});

test('browser: a future payment date and an overlap with the paid month are refused with what to fix; nothing is sent', skipOpt, async (t) => {
  const f = await fixture(t); if (!f) return;
  const page = await f.login();
  await f.openRenew(page, 'מטופל באיחור');
  await page.locator('#renewForm:not([hidden])').waitFor();
  const tomorrow = iso(CL.addDays(CL.localDateFromISO(TODAY), 1));
  await chooseExplicit(page, START, END, tomorrow);
  assert.equal(await page.locator('#renewCoveragePreview').textContent(), 'תאריך התשלום בעתיד — יש לבחור את היום או תאריך שכבר עבר.');
  await page.locator('#renewSubmit').click();
  await page.locator('#renewNotice:not([hidden])').waitFor();
  assert.equal(await page.locator('#renewNotice').textContent(), 'תאריך התשלום בעתיד — יש לבחור את היום או תאריך שכבר עבר.');

  const overlapStart = iso(CL.addDays(CL.localDateFromISO(START), -3));
  await chooseExplicit(page, overlapStart, END, TODAY);
  const msg = 'תקופת הכיסוי חופפת לתקופה ששולמה כבר (' + dmy(PREV_START) + '–' + dmy(PREV_END) + ') — יש לבחור תקופה שמתחילה ב-' + dmy(START) + ' או אחריו.';
  assert.equal(await page.locator('#renewCoveragePreview').textContent(), msg);
  await page.locator('#renewSubmit').click();
  await page.waitForFunction((m) => document.querySelector('#renewNotice').textContent === m, msg);
  assert.deepEqual(f.posts.map((p) => p.payload.action).filter((a) => /reserve|apply/i.test(a)), [], 'no write was attempted');
  assert.equal(f.sb.rows('Payments').length, 1);
  assert.deepEqual(f.errors, []);
});
