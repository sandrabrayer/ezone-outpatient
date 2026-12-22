'use strict';
// Lead-meeting report (CHANGELOG-lead-meeting-report.md) — real Chromium, server.js + Code.gs sandbox, 1280px and 360px.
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

  const keys = ['APP_PIN', 'USER_PIN_OREN', 'USER_PIN_DANA', 'USER_PIN_OSNAT', 'SESSION_SECRET', 'SHEETS_URL', 'DASHBOARD_SHEETS_URL', 'OCCUPANCY_SECRET', 'CATALOG_ADMIN_ASSERTION_SECRET'];
  const oldEnv = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  Object.assign(process.env, { APP_PIN: '424242', USER_PIN_OREN: '515151', USER_PIN_DANA: '626262', USER_PIN_OSNAT: '262626', SESSION_SECRET: 'fixture-session-secret-not-a-real-credential', SHEETS_URL: 'https://sheets.invalid/fixture', CATALOG_ADMIN_ASSERTION_SECRET: ASSERT });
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
      if (/\/(treatment-map|therapist-pay)\.js/.test(where) && /status of 403/.test(m.text())) return; // refused to an operational session on purpose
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

const back = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

for (const vp of [{ name: 'desktop 1280px', width: 1280, height: 900 }, { name: 'mobile 360px', width: 360, height: 740 }]) {
  test('lead-meeting report ' + vp.name + ': אוסנת signs in, reports from «היום», the report reaches the row, the lead card and WhatsApp', skipOpt, async (t) => {
    const f = await fixture(t, [LEAD], []); if (!f) return;
    f.sb.seed('LeadMeetings', f.sb.ctx.LEAD_MEETING_HEADERS, [{ id: '00000000-0000-4000-8000-000000000001', leadId: LEAD.id, leadName: LEAD.name, phone: LEAD.phone,
      therapist: 'הילה תבור', date: back(1), time: '10:00', location: 'רעננה אשר', status: 'scheduled', revision: 1, opLog: '[]' }]);
    const { page, errors, consoleErrors } = await f.open({ width: vp.width, height: vp.height }, 'אוסנת', '262626');
    const panel = page.locator('#leadMeetingReports');
    await panel.waitFor();
    assert.match(await panel.locator('.panel-title').textContent(), /1 ממתינות לדיווח/);
    await panel.locator('.lm-report-btn').click();
    const form = page.locator('#leadMeetingReportForm');
    await form.waitFor();
    assert.equal(await page.locator('#leadMeetingForm').isVisible(), false);
    await page.click('#leadMeetingReportSubmit');
    assert.match(await page.locator('#leadMeetingMsg').textContent(), /מה הייתה התוצאה/, 'refused without an outcome');

    // did not happen → a reason is required; «נדחתה» offers a new date
    await form.getByRole('button', { name: 'לא הגיע / בוטל' }).click();
    assert.equal(await page.locator('#lmrCompanionWrap').isVisible(), false);
    await page.click('#leadMeetingReportSubmit');
    assert.match(await page.locator('#leadMeetingMsg').textContent(), /למה הפגישה לא התקיימה/);
    await form.getByRole('button', { name: 'נדחתה' }).click();
    assert.equal(await form.locator('[name="proposedDate"]').isVisible(), true);

    // it did happen: undecided, with the mother, asked for a call back
    await form.getByRole('button', { name: 'התקיימה — מתלבט' }).click();
    assert.equal(await page.locator('#lmrReasonWrap').isVisible(), false);
    await form.getByRole('button', { name: 'אמא' }).click();
    await form.locator('[name="note"]').fill('מתלבט <b>מאוד</b>, ביקש שנחזור אליו מחר');
    if (process.env.EZONE_SHOTS) await page.screenshot({ path: process.env.EZONE_SHOTS + '/form-' + vp.width + '.png' });
    await page.locator('#leadMeetingReportSubmit').dblclick();
    await page.waitForSelector('#leadMeetingDone:not([hidden])');
    const row = f.sb.rows('LeadMeetings')[0];
    assert.equal(row.reportOutcome, 'undecided'); assert.equal(row.reportNotHeldReason, ''); assert.equal(row.reportCompanion, 'mother');
    assert.equal(row.reportedBy, 'אוסנת'); assert.equal(Number(row.revision), 2, 'a double click reports once');
    assert.equal(f.sb.rows('Tasks').length, 1); assert.equal(f.sb.rows('Tasks')[0].assignee, 'ורד');
    assert.match(await page.locator('#leadMeetingSummary').textContent(), /נוצרה משימה/);
    const href = await page.locator('#leadMeetingWa a').getAttribute('href');
    assert.ok(href.startsWith('https://wa.me/?text='));
    assert.match(new URL(href).searchParams.get('text'), /תוצאה: התקיימה — מתלבט\nהגיע\/ה עם: אמא\nפירוט: מתלבט <b>מאוד<\/b>/);
    if (process.env.EZONE_SHOTS) await page.screenshot({ path: process.env.EZONE_SHOTS + '/done-' + vp.width + '.png' });
    await page.locator('#leadMeetingDone [data-close]').click();
    assert.match(await panel.locator('details[data-lm-group="reported"] summary').textContent(), /\(1\)/);

    // the lead card carries the report as text, and a new meeting can be scheduled
    await page.click('.tab[data-view="leads"]');
    const card = page.locator('#app .card', { hasText: LEAD.name }).first();
    await card.locator('.lm-report-view').waitFor();
    assert.match(await card.locator('.lm-report-note').textContent(), /<b>מאוד<\/b>/, 'free text is never HTML');
    assert.equal(await card.locator('.lm-report-note b').count(), 0);
    assert.equal(await card.locator('.lead-meeting-btn').count(), 1);
    if (process.env.EZONE_SHOTS) await card.screenshot({ path: process.env.EZONE_SHOTS + '/card-' + vp.width + '.png' });

    // correct it: did not happen → the task follows; the new meeting takes the proposed date
    await card.locator('.lm-report-btn').click();
    assert.equal(await form.getByRole('button', { name: 'התקיימה — מתלבט' }).getAttribute('aria-pressed'), 'true', 'prefilled');
    await form.getByRole('button', { name: 'לא הגיע / בוטל' }).click();
    await form.getByRole('button', { name: 'נדחתה' }).click();
    const next = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    await form.locator('[name="proposedDate"]').fill(next);
    await page.click('#leadMeetingReportSubmit');
    await page.waitForSelector('#leadMeetingDone:not([hidden])');
    assert.match(f.sb.rows('Tasks')[0].title, /לברר היעדרות/); assert.equal(f.sb.rows('Tasks').length, 1);
    await page.getByRole('button', { name: '📅 קביעת פגישה חדשה' }).click();
    assert.equal(await page.locator('#leadMeetingForm [name="date"]').inputValue(), next);
    assert.equal(await form.isVisible(), false);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no horizontal scroll');
    assert.deepEqual(errors, []); assert.deepEqual(consoleErrors, []);
  });
}

test('an Apps Script without report support shows no report button', skipOpt, async (t) => {
  const f = await fixture(t, [LEAD], []); if (!f) return;
  const list = f.sb.ctx._lmList;
  f.sb.ctx._lmList = () => { const r = list(); delete r.canReport; return r; };
  f.sb.seed('LeadMeetings', f.sb.ctx.LEAD_MEETING_HEADERS, [{ id: '00000000-0000-4000-8000-000000000001', leadId: LEAD.id, leadName: LEAD.name, therapist: 'הילה תבור', date: back(1), time: '10:00', location: 'רעננה אשר', status: 'scheduled', revision: 1, opLog: '[]' }]);
  const { page } = await f.open({ width: 1280, height: 900 });
  assert.equal(await page.locator('#leadMeetingReports').isVisible(), false);
  assert.equal(await page.locator('.lm-report-btn').count(), 0);
});
