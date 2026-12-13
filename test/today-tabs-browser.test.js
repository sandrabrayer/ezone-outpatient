'use strict';
// «היום» tasks drill-down (CHANGELOG-today-tabs.md) — real browser (Chromium), server.js + Code.gs sandbox,
// 1280px and 360px: «＋ ליד חדש» sits at the top of the menu; the «משימות לביצוע» card opens sub-tabs by
// task type and «באיחור» / «להיום» / «בימים הקרובים» apart (newest first); a task more than 7 days ahead is
// counted, not listed; the lead form offers «אינטייק פסיכיאטרי».
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { sandbox } = require('../test-support/apps-script-sandbox');

const CONTACTS_SECRET = 'therapist-contacts-secret-0123456789abcdef';
const LEAD = { id: 'fixture-tt-l1', name: 'ליד משימות', phone: '0500000071', stage: 'new', serviceType: 'פרטני', location: 'רמות השבים', house_of_origin: '', assignedTo: 'ורד', created: '2026-12-01', updatedAt: '2026-12-01T07:00:00.000Z' };
const day = (n) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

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

for (const vp of [{ name: 'desktop 1280px', width: 1280, height: 900 }, { name: 'mobile 360px', width: 360, height: 740 }]) {
  test('«היום» tasks drill-down ' + vp.name + ': tabs by type, late apart from not-yet-due, 3-day lookahead; ＋ ליד חדש at the top', skipOpt, async (t) => {
    const f = await fixture(t, [LEAD], []); if (!f) return;
    const task = (id, kind, due, created, title) => ({ id, kind, leadId: LEAD.id, clientId: '', title, reason: '', assignee: 'ורד', dueDate: due, dueTime: '', status: 'open', source: 'manual', createdAt: created, createdBy: 'ורד', updatedAt: created, updatedBy: 'ורד' });
    f.sb.seed('Tasks', f.sb.ctx.TASKS_HEADERS, [
      task('tt-late-old', 'call', day(-9), '2026-11-01T08:00:00.000Z', 'שיחה ישנה באיחור'),
      task('tt-late-new', 'meeting', day(-2), '2026-12-10T08:00:00.000Z', 'פגישה באיחור'),
      task('tt-today', 'call', day(0), '2026-12-12T08:00:00.000Z', 'שיחה להיום'),
      task('tt-soon', 'call', day(2), '2026-12-11T08:00:00.000Z', 'שיחה בעוד יומיים'),
      task('tt-far', 'call', day(10), '2026-12-13T08:00:00.000Z', 'שיחה בעוד עשרה ימים')
    ]);
    const { page, errors, consoleErrors } = await f.open({ width: vp.width, height: vp.height });

    // ＋ ליד חדש: in the menu, before the tabs (the top), visible
    const order = await page.evaluate(() => { const h = document.querySelector('header.topbar'); const kids = Array.from(h.children); return [kids.indexOf(document.getElementById('quickLeadBtn')), kids.indexOf(h.querySelector('nav.tabs'))]; });
    assert.ok(order[0] >= 0 && order[0] < order[1], 'the button comes before the menu tabs');
    assert.equal(await page.locator('#quickLeadBtn').isVisible(), true);
    const box = await page.locator('#quickLeadBtn').boundingBox();
    assert.ok(box.y < 140, 'at the top of the screen (y=' + Math.round(box.y) + ')');

    // drill into «משימות לביצוע»
    await page.locator('#myDay .md-card[data-md-domain="tasks"]').first().click();
    const sec = page.locator('#myDay section.md-domain.acc-tasks');
    await sec.waitFor();
    const tabs = await sec.locator('.md-tab').allTextContents();
    assert.deepEqual(tabs.map((x) => x.replace(/\s+/g, ' ').trim()), ['הכל 4', 'שיחות 3', 'פגישות 1']);
    assert.deepEqual((await sec.locator('.md-group-title').allTextContents()).map((x) => x.replace(/\s+\d+$/, '').trim()), ['באיחור', 'להיום', 'בימים הקרובים']);
    const late = await sec.locator('.md-group-late .md-row:not(.h)').allTextContents();
    assert.equal(late.length, 2);
    assert.match(late[0], /פגישה באיחור/, 'newest first'); assert.match(late[1], /שיחה ישנה באיחור/);
    assert.match(await sec.locator('.md-group-soon').textContent(), /שיחה בעוד יומיים/);
    assert.doesNotMatch(await sec.textContent(), /שיחה בעוד עשרה ימים/, 'more than 7 days ahead is not listed');
    assert.match(await sec.locator('.md-future').textContent(), /ועוד 1 משימות עתידיות — יופיעו כאן שבוע לפני המועד שלהן/);

    // the «פגישות» tab shows only the meeting
    await sec.locator('.md-tab[data-md-tab="meetings"]').click();
    const sec2 = page.locator('#myDay section.md-domain.acc-tasks');
    assert.equal(await sec2.locator('.md-tab.active').getAttribute('data-md-tab'), 'meetings');
    assert.equal(await sec2.locator('.md-row:not(.h)').count(), 1);
    assert.match(await sec2.textContent(), /פגישה באיחור/);

    // the lead form offers «אינטייק פסיכיאטרי»
    await page.click('#quickLeadBtn');
    await page.waitForSelector('#leadModal:not([hidden])');
    const intake = page.locator('#leadForm [data-group="serviceType"] label', { has: page.locator('input[value="אינטייק"]') });
    assert.equal(await intake.count(), 1, 'stored under the priced key «אינטייק»');
    assert.equal((await intake.textContent()).trim(), 'אינטייק פסיכיאטרי', 'shown as «אינטייק פסיכיאטרי»');

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1);
    assert.equal(overflow, false, 'no horizontal scroll');
    assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  });
}
