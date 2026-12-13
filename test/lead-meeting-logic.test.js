'use strict';

/* Lead meetings — pure browser helpers (public/lead-meeting.js) + the quick-lead
 * markup guards. CHANGELOG-lead-meetings.md. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const LM = require('../public/lead-meeting.js');
const { sandbox } = require('../test-support/apps-script-sandbox.js');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const M = { id: 'm1', leadId: 'id_1', therapist: 'הילה תבור', date: '2026-12-15', time: '10:00', location: 'רעננה אשר', status: 'scheduled' };
const LEAD = { id: 'id_1', name: 'יוסי לוי', phone: '0501234567', contactName: 'רינה', contactPhone: '0529876543' };

test('addresses: browser fallback equals the source list (parity with Code.gs)', () => {
  const sb = sandbox();
  assert.deepEqual(LM.ADDRESSES, JSON.parse(JSON.stringify(sb.ctx.LEAD_MEETING_ADDRESSES)));
  assert.equal(LM.addressOf('רמות השבים'), 'התרנגול 12, רמות השבים');
  assert.equal(LM.addressOf('לא קיים'), '');
  assert.equal(LM.addressOf('רעננה אשר', { 'רעננה אשר': 'כתובת מהשרת' }), 'כתובת מהשרת', 'the server list wins');
});

test('dates: weekday from the calendar date (no timezone shift), dd/mm/yyyy', () => {
  assert.equal(LM.weekday('2026-12-15'), 'שלישי');
  assert.equal(LM.weekday('2026-12-13'), 'ראשון');
  assert.equal(LM.weekday('2026-02-30'), '');
  assert.equal(LM.dateHe('2026-12-15'), '15/12/2026');
});

test('links: navigation URLs encoded; wa.me digits only, unknown number → WhatsApp asks', () => {
  assert.equal(LM.mapsUrl('אשר 17, רעננה'), 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('אשר 17, רעננה'));
  assert.equal(LM.wazeUrl('אשר 17, רעננה'), 'https://waze.com/ul?q=' + encodeURIComponent('אשר 17, רעננה') + '&navigate=yes');
  assert.equal(LM.mapsUrl(''), '');
  assert.equal(LM.waPhone('050-123-4567'), '972501234567');
  assert.equal(LM.waPhone('+972501234567'), '972501234567');
  assert.equal(LM.waPhone('12345'), '');
  assert.equal(LM.waUrl('0501234567', 'a&b=c'), 'https://wa.me/972501234567?text=a%26b%3Dc');
  assert.equal(LM.waUrl('evil?x=1', 'hi'), 'https://wa.me/?text=hi', 'a malformed number never reaches the path');
});

test('messages: patient + therapist carry date, hour, address and navigation; no phone to the therapist', () => {
  const p = LM.patientMessage(M, LEAD);
  assert.match(p, /^שלום יוסי לוי,/);
  assert.match(p, /עם הילה תבור/);
  assert.match(p, /יום שלישי, 15\/12\/2026 בשעה 10:00/);
  assert.match(p, /רעננה אשר — אשר 17, רעננה/);
  assert.ok(p.includes(LM.mapsUrl('אשר 17, רעננה')) && p.includes(LM.wazeUrl('אשר 17, רעננה')));
  const t = LM.therapistMessage(M, LEAD);
  assert.match(t, /^שלום הילה תבור,/);
  assert.match(t, /פגישה עם יוסי לוי/);
  assert.ok(t.includes('אשר 17, רעננה'));
  assert.ok(!t.includes(LEAD.phone), 'the patient phone is not sent to the therapist');
  const c = LM.patientMessage(M, LEAD, { recipient: 'רינה' });
  assert.match(c, /^שלום רינה,/); assert.match(c, /עבור יוסי לוי/);
  assert.match(LM.patientMessage(M, LEAD, { kind: 'update' }), /עודכנה/);
  const x = LM.patientMessage(M, LEAD, { kind: 'cancel' });
  assert.match(x, /בוטלה/); assert.ok(!x.includes('Waze'), 'a cancellation carries no navigation');
  assert.match(LM.therapistMessage(M, LEAD, { kind: 'cancel' }), /בוטלה/);
});

test('nextFor: the soonest scheduled meeting from today on, only for that lead', () => {
  const list = [
    Object.assign({}, M, { id: 'a', date: '2026-12-20' }),
    Object.assign({}, M, { id: 'b', date: '2026-12-14', time: '09:00' }),
    Object.assign({}, M, { id: 'c', date: '2026-12-10' }),
    Object.assign({}, M, { id: 'd', date: '2026-12-14', time: '08:00', status: 'cancelled' }),
    Object.assign({}, M, { id: 'e', leadId: 'other', date: '2026-12-13' })
  ];
  assert.equal(LM.nextFor(list, 'id_1', '2026-12-13').id, 'b');
  assert.equal(LM.nextFor(list, 'nobody', '2026-12-13'), null);
  assert.equal(LM.nextFor(null, 'id_1', '2026-12-13'), null);
});

test('validate + errors: roster therapist, real date, HH:MM, known location, note length', () => {
  const ok = { therapist: 'הילה תבור', date: '2026-12-15', time: '10:00', location: 'רעננה אשר', note: '' };
  assert.equal(LM.validate(ok, ['הילה תבור']), '');
  assert.equal(LM.validate(Object.assign({}, ok, { therapist: 'אחר' }), ['הילה תבור']), 'unknown_therapist');
  assert.equal(LM.validate(Object.assign({}, ok, { date: '2026-13-01' }), ['הילה תבור']), 'bad_date');
  assert.equal(LM.validate(Object.assign({}, ok, { time: '7:00' }), ['הילה תבור']), 'bad_time');
  assert.equal(LM.validate(Object.assign({}, ok, { location: 'קיסריה עפרוני' }), ['הילה תבור']), 'bad_location');
  assert.equal(LM.validate(Object.assign({}, ok, { note: 'x'.repeat(301) }), ['הילה תבור']), 'note_too_long');
  assert.equal(LM.errorText('therapist_busy'), 'המטפל/ת תפוס/ה בשעה הזו');
  assert.equal(LM.errorText('HTTP 401 unauthorized'), 'אין הרשאה — התחברו מחדש');
});

test('markup: quick-lead button in the header, only name/phone/type required, module loads before app.js', () => {
  const html = read('public/index.html');
  assert.match(html, /<button id="quickLeadBtn" class="btn btn-primary edit-only quick-lead-btn"/);
  assert.ok(html.indexOf('id="quickLeadBtn"') < html.indexOf('<main class="main">'), 'in the top bar, visible on every tab');
  assert.ok(html.includes('<script src="lead-meeting.js?v=__BUILD__" defer></script>'));
  assert.ok(html.indexOf('lead-meeting.js') < html.indexOf('<script src="app.js'), 'loads before app.js');
  const form = html.slice(html.indexOf('<form id="leadForm"'), html.indexOf('</form>', html.indexOf('<form id="leadForm"')));
  const more = form.slice(form.indexOf('<details class="wide lead-more" id="leadMore">'));
  assert.ok(more.length > 0, 'optional fields are folded');
  for (const n of ['location', 'house_of_origin', 'assignedTo', 'contactName', 'created']) assert.ok(more.includes('name="' + n + '"'), n + ' is in the folded block');
  for (const n of ['name', 'phone', 'note']) assert.ok(!more.includes('name="' + n + '"'), n + ' stays visible');
  assert.ok(!/<select name="location" required>/.test(form) && !/<select name="house_of_origin" required>/.test(form));
  assert.ok(html.includes('<div id="leadMeetingModal" class="modal" hidden>'));
  const app = read('public/app.js');
  assert.ok(app.includes("on('#quickLeadBtn', 'click', function () { openLeadModal(null); });"));
  assert.ok(app.includes("f.house_of_origin.required = false;"));
  assert.ok(app.includes("if (sel) sel.required = form.id !== 'leadForm';"));
  assert.ok(app.includes('closeLeadMeetingModal();'), 'the shared [data-close] handler closes the meeting modal');
});

test('server proxy: the browser never reaches the therapists-app feed', () => {
  const src = read('server.js');
  assert.ok(src.includes("if (action === 'getLeadMeetingsFeed') return res.status(403).json({ ok: false, error: 'forbidden_action' });"));
});

test('messages for «אינטייק פסיכיאטרי» name the meeting type (2026-12-13)', () => {
  const o = { meetingLabel: 'אינטייק פסיכיאטרי' };
  assert.match(LM.patientMessage(M, LEAD, o), /נקבעה פגישת אינטייק פסיכיאטרי ב-E-ZONE עם הילה תבור:/);
  assert.match(LM.patientMessage(M, LEAD, Object.assign({ recipient: 'רינה' }, o)), /נקבעה פגישת אינטייק פסיכיאטרי עבור יוסי לוי/);
  assert.match(LM.therapistMessage(M, LEAD, o), /נקבעה לך פגישת אינטייק פסיכיאטרי עם יוסי לוי \(טיפולי חוץ\):/);
  assert.ok(LM.therapistMessage(M, LEAD, o).includes('אשר 17, רעננה'));
  assert.match(LM.patientMessage(M, LEAD), /נקבעה פגישה ב-E-ZONE/, 'plain «פגישה» without a label');
});
