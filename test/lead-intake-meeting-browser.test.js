'use strict';
// «קביעת פגישה» → «אינטייק פסיכיאטרי» (2026-12-13, CHANGELOG-today-tabs.md) — real browser: the meeting form
// continues into the billed «טיפול חד פעמי» form, prefilled (catalog psychiatric_intake, therapist, date, time,
// place); saving converts the lead ONCE, books ONE session + ONE 2,300 ₪ charge, then shows the WhatsApp
// panel with «פגישת אינטייק פסיכיאטרי» messages and the clinic address. Fixture copied from
// one-time-lead-browser.test.js.
// One-time treatment for a LEAD + the four psychiatric services (CHANGELOG-one-time-psychiatric.md) — real browser
// (Chromium), server.js + Code.gs sandbox, 1280px and 360px:
// ורד opens «+ טיפול חד פעמי» on a LEAD card → the modal explains the conversion and lists the four psychiatric
// services with their own labels and source prices → a DOUBLE click converts the lead ONCE to a per-session patient
// (no package, no cycle, no payment row), saves ONE session and ONE charge → the patient card shows it, no debt chip.
// Also: nothing is written before «שמירה»; a refused booking after the conversion is retried without a second
// patient; an unusable phone / an existing patient stop before any write; דנה (operational) has no button.
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');
const catalogAdmin = require('../lib/catalog-admin');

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

const ASSERT = 'catalog-admin-assertion-secret-0123456789-C';
const PSY = 'ד"ר מיכאל שפרינץ';
const LEAD = { id: 'fixture-ots-l1', name: 'פנייה לפסיכיאטר', phone: '0500000041', stage: 'פרטים אישיים', serviceType: '', location: 'רמות השבים', house_of_origin: '', assignedTo: 'ורד', created: '2026-11-01', updatedAt: '2026-11-10T07:00:00.000Z' };
const CLIENT = { id: 'fixture-ots-c9', name: 'מטופל קיים', phone: '0500000049', status: 'פעיל', serviceType: 'פרטני', location: 'רעננה הפרדס', sessionsPerWeek: '{"פרטני":1}', pricePerSession: 2000, billingType: 'monthly', billingDay: 5, paymentStatus: 'unpaid', nextBillingDate: '2026-12-05', startDate: '2026-10-01', assignedTo: 'ורד', creditsOwed: 1, updatedAt: '2026-10-30T07:00:00.000Z' };

async function fixture(t, leads = [LEAD], clients = [CLIENT], opts = {}) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox(leads, clients);
  Object.assign(sb.props, { CATALOG_ADMIN_ASSERTION_SECRET: ASSERT });
  const post = (p) => JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(p) } }).getContent());
  const admin = (action, body) => post(Object.assign({ action }, body, { proxySecret: process.env.OUTPATIENT_PROXY_SECRET, adminAssertion: catalogAdmin.signAssertion(action, body, ASSERT) }));
  // legacyCatalog: the catalog was imported BEFORE the two new psychiatric rows existed (the live state on 2026-11-16)
  const later = opts.legacyCatalog ? sb.ctx.PACKAGE_CATALOG_SEED.splice(15) : [];
  assert.equal(admin('adminSeedPackageCatalog', { user: 'ורד' }).ok, true);
  sb.ctx.PACKAGE_CATALOG_SEED.push(...later);
  sb.seed('TherapistRates', sb.ctx.THERAPIST_RATES_HEADERS, [{ name: 'הילה תבור', flatRate: 300 }, { name: PSY, intakeRate: 900, followupRate: 600 }]);

  const keys = ['APP_PIN', 'USER_PIN_OREN', 'USER_PIN_DANA', 'SESSION_SECRET', 'SHEETS_URL', 'DASHBOARD_SHEETS_URL', 'OCCUPANCY_SECRET', 'CATALOG_ADMIN_ASSERTION_SECRET'];
  const oldEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { APP_PIN: '424242', USER_PIN_OREN: '515151', USER_PIN_DANA: '626262', SESSION_SECRET: 'fixture-session-secret-not-a-real-credential', SHEETS_URL: 'https://sheets.invalid/fixture', CATALOG_ADMIN_ASSERTION_SECRET: ASSERT });
  delete process.env.DASHBOARD_SHEETS_URL; delete process.env.OCCUPANCY_SECRET;
  const upstreamCalls = [];
  const oldFetch = global.fetch;
  global.fetch = async (input, options = {}) => {
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, 'https://sheets.invalid/fixture', 'no other upstream allowed');
    let result;
    if (options.method === 'POST') { const b = JSON.parse(options.body); upstreamCalls.push(b.action); result = post(b); }
    else { upstreamCalls.push(url.searchParams.get('action')); result = JSON.parse(sb.ctx.doGet({ parameter: Object.fromEntries(url.searchParams) }).getContent()); }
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
  async function open(viewport, who = 'ורד', pin = '424242') {
    const context = await browser.newContext({ serviceWorkers: 'block', viewport, timezoneId: 'UTC' });
    await context.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [], consoleErrors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error' || /status of 401/.test(m.text())) return;
      const where = (m.location && m.location().url) || '';
      if (/\/api\/continuation-roster/.test(where)) return;
      consoleErrors.push(m.text() + ' @ ' + where);
    });
    await page.goto(origin, { waitUntil: 'networkidle' });
    await page.locator('#pinNames .user-btn').getByText(who, { exact: true }).click();
    await page.fill('#pinInput', pin);
    await page.click('#pinSubmit');
    await page.waitForSelector('#app:not([hidden])');
    consoleErrors.length = 0;
    return { context, page, errors, consoleErrors };
  }
  return { sb, open, upstreamCalls };
}

const todayUTC = () => new Date().toISOString().slice(0, 10);

for (const vp of [{ name: 'desktop 1280px', width: 1280, height: 900 }, { name: 'mobile 360px', width: 360, height: 740 }]) {
  test('meeting type «אינטייק פסיכיאטרי» ' + vp.name + ': meeting form → billed one-time session → WhatsApp', skipOpt, async (t) => {
    const f = await fixture(t); if (!f) return;
    const { page, errors, consoleErrors } = await f.open({ width: vp.width, height: vp.height });
    await page.click('.tab[data-view="leads"]');
    const card = page.locator('#app .card', { hasText: LEAD.name }).first();
    await card.waitFor();
    await card.locator('.lead-meeting-btn').click();
    await page.waitForSelector('#leadMeetingModal:not([hidden])');
    const mf = page.locator('#leadMeetingForm');
    assert.equal(await page.locator('#leadMeetingTypeWrap').isVisible(), true);
    assert.equal(await page.locator('#leadMeetingTypeNote').isVisible(), false);
    await mf.locator('select[name="meetingType"]').selectOption('psych_intake');
    assert.equal(await page.locator('#leadMeetingTypeNote').isVisible(), true, 'the billing is explained before continuing');
    assert.equal((await page.locator('#leadMeetingSubmit').textContent()).trim(), 'המשך לקביעה וחיוב');
    await mf.locator('select[name="therapist"]').selectOption(PSY);
    await mf.locator('input[name="date"]').fill(todayUTC());
    await mf.locator('input[name="time"]').fill('11:00');
    await mf.locator('select[name="location"]').selectOption('רעננה אשר');
    await page.locator('#leadMeetingSubmit').click();

    // the one-time-session form, prefilled
    await page.waitForSelector('#otsModal:not([hidden])');
    assert.equal(await page.locator('#leadMeetingModal').isHidden(), true);
    const form = page.locator('#otsForm');
    await page.waitForFunction(() => document.querySelector('#otsForm select[name="catalogKey"]').value === 'psychiatric_intake');
    assert.equal(await form.locator('select[name="therapist"]').inputValue(), PSY);
    assert.equal(await form.locator('input[name="time"]').inputValue(), '11:00');
    assert.equal(await form.locator('select[name="location"]').inputValue(), 'רעננה אשר');
    assert.equal(f.sb.rows('LeadMeetings').length, 0, 'no unbilled meeting row for an intake');
    await page.locator('#otsSubmit').dblclick();
    await page.waitForSelector('#otsModal', { state: 'hidden' });

    // billed exactly once
    const made = f.sb.rows('Clients').find((c) => c.fromLead === LEAD.id);
    assert.ok(made); assert.equal(made.billingMode, 'per_session');
    const sessions = f.sb.rows('OneTimeSessions');
    assert.equal(sessions.length, 1); assert.equal(sessions[0].catalogKey, 'psychiatric_intake'); assert.equal(sessions[0].therapist, PSY);
    const charges = f.sb.rows('ClientCharges');
    assert.equal(charges.length, 1); assert.equal(String(charges[0].amount), '2300');

    // then the WhatsApp panel
    await page.waitForSelector('#leadMeetingModal:not([hidden]) #leadMeetingDone:not([hidden])');
    assert.equal((await page.locator('#leadMeetingTitle').textContent()).trim(), 'אינטייק פסיכיאטרי נקבע ✓');
    const hrefs = await page.locator('#leadMeetingWa a').evaluateAll((as) => as.map((a) => a.href));
    assert.ok(hrefs.length >= 2);
    const text = (h) => decodeURIComponent(new URL(h).searchParams.get('text'));
    assert.match(text(hrefs[0]), /נקבעה לך פגישת אינטייק פסיכיאטרי עם /);
    assert.match(text(hrefs[1]), /נקבעה פגישת אינטייק פסיכיאטרי ב-E-ZONE/);
    assert.match(text(hrefs[1]), /אשר 17, רעננה/);
    assert.ok(hrefs[1].startsWith('https://wa.me/972'), 'the patient number');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflow, false, 'no horizontal scroll');
    assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  });
}
