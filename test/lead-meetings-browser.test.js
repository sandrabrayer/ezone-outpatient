'use strict';
// Quick lead + lead meetings (CHANGELOG-lead-meetings.md) — real browser (Chromium), server.js + Code.gs
// sandbox, 1280px and 360px: «+ ליד» from the «היום» tab with only name / phone / treatment type → saved;
// «📅 קביעת פגישה» on a lead card → therapist from the roster, clinic location with its address → ONE
// LeadMeetings row (double click) → ready WhatsApp links to the therapist (number from the therapists app),
// the patient and the contact person, each with the address and navigation; the card shows the meeting.
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');

const CONTACTS_SECRET = 'therapist-contacts-secret-0123456789abcdef';
const LEAD = { id: 'fixture-lm-l1', name: 'ליד לפגישה', phone: '0500000051', stage: 'new', serviceType: 'פרטני', location: 'רמות השבים', house_of_origin: '', assignedTo: 'ורד', created: '2026-12-01', contactName: 'רינה', contactPhone: '0520000052', contactRelation: 'אמא', updatedAt: '2026-12-01T07:00:00.000Z' };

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

async function fixture(t, leads = [LEAD], clients = [CLIENT], opts = {}) {
  let browser;
  try { browser = await chromium.launch(); } catch (e) {
    if (process.env.EZONE_REQUIRE_BROWSER_TESTS === '1') throw e;
    t.skip('no browser binary');
    return null;
  }
  const sb = sandbox(leads, clients);
  Object.assign(sb.props, { CATALOG_ADMIN_ASSERTION_SECRET: ASSERT, OUT_THERAPIST_CONTACTS_SECRET: CONTACTS_SECRET });
  const post = (p) => JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify(p) } }).getContent());
  sb.seed('TherapistRates', sb.ctx.THERAPIST_RATES_HEADERS, [{ name: 'הילה תבור', flatRate: 300 }, { name: 'דנה כהן', flatRate: 280 }]);
  // the therapists app's contacts feed (transport fixture): only הילה has a number
  const diary = sb.ctx.UrlFetchApp; // the sandbox's therapists-diary (busy) transport stays in place
  sb.ctx.UrlFetchApp = { fetch(url, o) {
    if (String(url) !== 'https://ezone-therapists.up.railway.app/feeds/out-therapist-contacts') return diary.fetch(url, o);
    assert.equal(o.headers['X-Therapist-Contacts-Secret'], CONTACTS_SECRET);
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, therapists: [{ name: 'הילה תבור', phone: '0521112233' }] }) };
  } };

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
  test('quick lead + lead meeting ' + vp.name + ': + ליד from any tab, meeting with a roster therapist, WhatsApp to therapist / patient / contact', skipOpt, async (t) => {
    const f = await fixture(t, [LEAD], []); if (!f) return;
    const { page, errors, consoleErrors } = await f.open({ width: vp.width, height: vp.height });

    // 1) quick lead from the «היום» tab: only name, phone and treatment type
    assert.equal(await page.locator('.tab[data-view="dashboard"]').getAttribute('class'), 'tab active');
    await page.click('#quickLeadBtn');
    await page.waitForSelector('#leadModal:not([hidden])');
    assert.equal(await page.locator('#leadMore').evaluate((d) => d.open), false, 'optional fields are folded');
    await page.fill('#leadForm [name="name"]', 'ליד מהיר');
    await page.fill('#leadForm [name="phone"]', '0500000061');
    await page.locator('#leadForm [data-group="serviceType"] input[type="checkbox"]').first().check();
    await page.click('#leadFormSubmit');
    await page.waitForSelector('#leadModal', { state: 'hidden' });
    const quick = f.sb.rows('Leads').find((l) => l.name === 'ליד מהיר');
    assert.ok(quick, 'the quick lead is saved');
    assert.equal(quick.stage, 'פרטים אישיים'); assert.equal(quick.assignedTo, 'ורד', 'defaults to the signed-in user');
    assert.equal(quick.house_of_origin, ''); assert.equal(quick.location, '');

    // 2) schedule a meeting from the lead card
    await page.click('.tab[data-view="leads"]');
    const card = page.locator('#app .card', { hasText: LEAD.name }).first();
    await card.waitFor();
    await card.locator('.lead-meeting-btn').click();
    await page.waitForSelector('#leadMeetingModal:not([hidden])');
    const form = page.locator('#leadMeetingForm');
    assert.equal(await form.locator('select[name="location"]').inputValue(), 'רמות השבים', 'defaults to the lead branch');
    assert.match(await page.locator('#leadMeetingAddress').textContent(), /התרנגול 12, רמות השבים/);
    const therapists = await form.locator('select[name="therapist"] option').allTextContents();
    assert.deepEqual(therapists.slice(1).sort(), ['דנה כהן', 'הילה תבור'].sort(), 'the therapist menu is the roster');
    await form.locator('select[name="therapist"]').selectOption('הילה תבור');
    await form.locator('input[name="date"]').fill(todayUTC());
    await form.locator('input[name="time"]').fill('10:00');
    await page.locator('#leadMeetingSubmit').dblclick();
    await page.waitForSelector('#leadMeetingDone:not([hidden])');
    assert.equal(f.sb.rows('LeadMeetings').length, 1, 'a double click books once');
    const row = f.sb.rows('LeadMeetings')[0];
    assert.equal(row.leadId, LEAD.id); assert.equal(row.therapist, 'הילה תבור'); assert.equal(row.status, 'scheduled');

    // 3) the WhatsApp links: therapist (number from the therapists app), patient, contact person
    const links = page.locator('#leadMeetingWa a');
    assert.equal(await links.count(), 3);
    const hrefs = await links.evaluateAll((as) => as.map((a) => a.href));
    assert.ok(hrefs[0].startsWith('https://wa.me/972521112233?text='), 'therapist number');
    assert.ok(hrefs[1].startsWith('https://wa.me/972500000051?text='), 'patient number');
    assert.ok(hrefs[2].startsWith('https://wa.me/972520000052?text='), 'contact-person number');
    const text = (h) => decodeURIComponent(new URL(h).searchParams.get('text'));
    assert.match(text(hrefs[0]), /^שלום הילה תבור,/); assert.match(text(hrefs[0]), /התרנגול 12, רמות השבים/);
    assert.match(text(hrefs[1]), /^שלום ליד לפגישה,/); assert.match(text(hrefs[1]), /google\.com\/maps/);
    assert.match(text(hrefs[2]), /^שלום רינה,/);
    assert.equal(await links.first().getAttribute('target'), '_blank');
    assert.equal(await links.first().getAttribute('rel'), 'noopener noreferrer');

    // 4) the card shows the meeting; no second «קביעת פגישה» while one is scheduled
    await page.locator('#leadMeetingDone [data-close]').click();
    await page.waitForSelector('#leadMeetingModal', { state: 'hidden' });
    const card2 = page.locator('#app .card', { hasText: LEAD.name }).first();
    await card2.locator('.lead-meeting-line').waitFor();
    assert.match(await card2.locator('.lead-meeting-line').textContent(), /הילה תבור · רמות השבים/);
    assert.equal(await card2.locator('.lead-meeting-btn').count(), 0);
    assert.equal(await card2.locator('.lead-meeting-wa a').count(), 3);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflow, false, 'no horizontal scroll');
    assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  });
}
