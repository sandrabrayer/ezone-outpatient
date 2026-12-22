'use strict';

/* Lead meetings (פגישה לליד, CHANGELOG-lead-meetings.md) — the real Code.gs in
 * the sandbox: schema + auth, create (lead read from the sheet, idempotent by
 * id), validation (roster therapist, clinic location, date/time), conflicts
 * across lead meetings AND one-time sessions, update / cancel guards, the
 * therapists-app feed (own secret, allowlisted fields) and the therapist-phone
 * read (fail-soft, names + mobile numbers only). */
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox.js');

const plain = (x) => JSON.parse(JSON.stringify(x));
const FEED_SECRET = 'one-time-sessions-secret-0123456789abcdef';
const CONTACTS_SECRET = 'therapist-contacts-secret-0123456789abcdef';
const LEAD = { id: 'id_lead_1', name: 'ליד ראשון', phone: '0501112222', stage: 'new', serviceType: 'פרטני' };
const LEAD2 = { id: 'id_lead_2', name: 'ליד שני', phone: '0503334444', stage: 'intro', serviceType: 'פרטני' };
const U = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

function fixture() {
  const sb = sandbox([LEAD, LEAD2], []);
  Object.assign(sb.props, { ONE_TIME_SESSIONS_SECRET: FEED_SECRET });
  sb.seed('TherapistRates', sb.ctx.THERAPIST_RATES_HEADERS, [
    { name: 'הילה תבור', flatRate: 300 },
    { name: 'דנה כהן', flatRate: 280 }
  ]);
  sb.ctx._todayISODate = () => '2026-12-13';
  const post = (body, user = 'ורד', scope = 'full') => sb.post(Object.assign({ user, moneyScope: scope }, body));
  const get = (params) => sb.get(Object.assign({ proxySecret: sb.props.OUTPATIENT_PROXY_SECRET }, params));
  const create = (n, over = {}) => post({ action: 'createLeadMeeting', meeting: Object.assign({ id: U(n), leadId: LEAD.id, therapist: 'הילה תבור', date: '2026-12-15', time: '10:00', location: 'רעננה אשר', note: 'פגישת היכרות' }, over) });
  return { sb, post, get, create };
}

test('schema + auth: append-only headers, proxy-only writes, the feed has the mirror secret', () => {
  const { sb } = fixture();
  assert.deepEqual(plain(sb.ctx.LEAD_MEETING_HEADERS), ['id', 'leadId', 'leadName', 'phone', 'therapist', 'date', 'time', 'location', 'note', 'status', 'statusReason', 'payloadHash', 'revision', 'opLog', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
    'reportOutcome', 'reportNotHeldReason', 'reportProposedDate', 'reportCompanion', 'reportNote', 'reportedAt', 'reportedBy']);
  const P = plain(sb.ctx.SOURCE_POST_AUTH), G = plain(sb.ctx.SOURCE_GET_AUTH);
  for (const a of ['createLeadMeeting', 'updateLeadMeeting', 'cancelLeadMeeting']) { assert.equal(P[a], 'OUTPATIENT_PROXY_SECRET', a); assert.equal(G[a], undefined, a + ' is never a GET'); }
  assert.equal(G.getLeadMeetings, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(G.getLeadMeetingsFeed, 'ONE_TIME_SESSIONS_SECRET');
  assert.equal(P.getLeadMeetingsFeed, undefined);
  const r = JSON.parse(sb.ctx.doPost({ parameter: {}, postData: { contents: JSON.stringify({ action: 'createLeadMeeting', meeting: { id: U(1) } }) } }).getContent());
  assert.equal(r.error, 'unauthorized');
  assert.equal(sb.sheets.LeadMeetings, undefined, 'nothing written without the proxy key');
  // typed backup knows the new sheet
  const spec = plain(sb.ctx._integritySourceSpecs()).filter((x) => x.source === 'LeadMeetings');
  assert.equal(spec.length, 1); assert.equal(spec[0].key, 'id'); assert.equal(spec[0].prefix, 'lead-meetings-');
  // date / time / hash are forced to plain text on this sheet
  assert.equal(sb.ctx._isTextForcedColumn('time', sb.ctx.LEAD_MEETING_HEADERS), true);
  assert.equal(sb.ctx._isTextForcedColumn('date', sb.ctx.LEAD_MEETING_HEADERS), true);
});

test('create: lead name/phone from the sheet, address attached, idempotent by id, validation fails closed', () => {
  const { sb, post, create } = fixture();
  const a = create(1, { leadName: 'זיוף', phone: '0509999999' });
  assert.equal(a.ok, true); assert.equal(a.created, true);
  assert.equal(a.meeting.leadName, LEAD.name, 'the browser name is ignored');
  assert.equal(a.meeting.address, 'אשר 17, רעננה');
  assert.equal(a.meeting.status, 'scheduled'); assert.equal(a.meeting.createdBy, 'ורד');
  assert.equal(sb.rows('LeadMeetings')[0].phone, LEAD.phone, 'phone from the Leads sheet');
  assert.equal(create(1).duplicate, true, 'same id + same payload → stored row');
  assert.equal(sb.rows('LeadMeetings').length, 1);
  assert.equal(create(1, { time: '11:00' }).error, 'id_conflict');
  assert.equal(create(2, { therapist: 'מטפל לא קיים' }).error, 'unknown_therapist');
  assert.equal(create(2, { location: 'קיסריה עפרוני' }).error, 'bad_location', 'only a location with a known address');
  assert.equal(create(2, { location: '' }).error, 'bad_location');
  assert.equal(create(2, { date: '2026-02-30' }).error, 'bad_date');
  assert.equal(create(2, { time: '9:00' }).error, 'bad_time');
  assert.equal(create(2, { note: 'x'.repeat(301) }).error, 'note_too_long');
  assert.equal(create(2, { leadId: 'id_missing' }).error, 'lead_not_found');
  assert.equal(post({ action: 'createLeadMeeting', meeting: { id: 'nope' } }).error, 'bad_id');
  assert.equal(create(3, { time: '14:00', note: '=HYPERLINK("x")' }).meeting.note.startsWith('='), false, 'formula injection neutralized');
  // an operational session (דנה) may schedule: it is not a money action
  assert.equal(create(4, { leadId: LEAD2.id, therapist: 'דנה כהן', time: '16:00' }, 'דנה', 'ops').ok, true);
});

test('conflicts: same lead or same therapist within the slot — across lead meetings and one-time sessions', () => {
  const { sb, create } = fixture();
  assert.equal(create(1).ok, true);
  assert.equal(create(2, { time: '10:30', therapist: 'דנה כהן' }).error, 'duplicate_meeting');
  assert.equal(create(3, { leadId: LEAD2.id, time: '10:30' }).error, 'therapist_busy');
  assert.equal(create(4, { leadId: LEAD2.id, time: '11:00' }).ok, true, 'back to back is fine');
  sb.seed('OneTimeSessions', sb.ctx.ONE_TIME_SESSION_HEADERS, [{ id: U(90), clientId: 'c1', therapist: 'דנה כהן', date: '2026-12-15', time: '13:00', status: 'scheduled' }]);
  assert.equal(create(5, { leadId: LEAD2.id, therapist: 'דנה כהן', time: '13:30' }).error, 'therapist_busy', 'a one-time session blocks the therapist');
});

test('update + cancel: revision and op-id guards, conflicts, scheduled only', () => {
  const { sb, post, create } = fixture();
  create(1); create(2, { leadId: LEAD2.id, therapist: 'דנה כהן', time: '12:00' });
  const up = (changes, rev, op) => post({ action: 'updateLeadMeeting', id: U(1), expectedRevision: rev, opId: U(op), changes });
  assert.equal(up({ time: '12:00', therapist: 'דנה כהן' }, 1, 100).error, 'therapist_busy');
  assert.equal(up({ time: '13:00' }, 9, 101).error, 'revision_conflict');
  const ok = up({ date: '2026-12-16', location: 'רמות השבים' }, 1, 102);
  assert.equal(ok.ok, true); assert.equal(ok.meeting.revision, 2); assert.equal(ok.meeting.address, 'התרנגול 12, רמות השבים');
  assert.equal(up({ date: '2026-12-16' }, 1, 102).replayed, true, 'same op id → no second effect');
  assert.equal(up({}, 2, 103).error, 'no_changes');
  assert.equal(up({ location: 'בית אחר' }, 2, 104).error, 'bad_location');
  const cancel = (reason, rev, op) => post({ action: 'cancelLeadMeeting', id: U(1), expectedRevision: rev, opId: U(op), reason });
  assert.equal(cancel('x', 2, 110).error, 'bad_reason');
  const c = cancel('הליד ביטל', 2, 111);
  assert.equal(c.meeting.status, 'cancelled'); assert.equal(c.meeting.statusReason, 'הליד ביטל');
  assert.equal(up({ time: '14:00' }, 3, 112).error, 'not_scheduled');
  assert.equal(cancel('שוב', 3, 113).error, 'not_cancellable');
  assert.equal(JSON.parse(sb.rows('LeadMeetings')[0].opLog).length, 3, 'create + update + cancel');
  assert.equal(post({ action: 'updateLeadMeeting', id: U(77), expectedRevision: 1, opId: U(120), changes: { time: '08:00' } }).error, 'not_found');
});

test('feed for the therapists app: own secret, allowlisted fields, current lead name, 60-day window', () => {
  const { sb, create } = fixture();
  create(1); create(2, { leadId: LEAD2.id, therapist: 'דנה כהן', date: '2026-09-01' });
  assert.equal(sb.get({ action: 'getLeadMeetingsFeed', secret: 'wrong' }).ok, false);
  assert.equal(sb.get({ action: 'getLeadMeetingsFeed', proxySecret: sb.props.OUTPATIENT_PROXY_SECRET }).ok, false, 'the proxy key does not open the feed');
  // the lead is renamed on the sheet → the feed shows the current name
  sb.seed('Leads', sb.ctx.LEADS_HEADERS, [Object.assign({}, LEAD, { name: 'שם מעודכן' }), LEAD2]);
  const f = sb.get({ action: 'getLeadMeetingsFeed', secret: FEED_SECRET });
  assert.equal(f.ok, true);
  assert.equal(f.meetings.length, 1, 'older than 60 days is out of the window');
  assert.deepEqual(Object.keys(f.meetings[0]).sort(), plain(sb.ctx.LEAD_MEETING_FEED_KEYS).sort());
  assert.equal(f.meetings[0].patientName, 'שם מעודכן');
  assert.equal(f.meetings[0].phone, LEAD.phone);
});

test('list: addresses + therapist phones from the therapists app (fail-soft, mobile numbers only)', () => {
  const { sb, get, create } = fixture();
  create(1);
  let l = get({ action: 'getLeadMeetings' });
  assert.equal(l.ok, true); assert.equal(l.meetings.length, 1);
  assert.equal(l.addresses['רעננה הפרדס'], 'פרדס משותף 65, רעננה');
  assert.deepEqual(l.therapistPhones, {}); assert.equal(l.phonesSource, 'unconfigured');
  sb.props.OUT_THERAPIST_CONTACTS_SECRET = CONTACTS_SECRET;
  const calls = [];
  sb.ctx.UrlFetchApp = { fetch(url, opt) {
    calls.push({ url, header: opt.headers['X-Therapist-Contacts-Secret'] });
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ ok: true, therapists: [
      { name: 'הילה תבור', phone: '0521234567' }, { name: 'דנה כהן', phone: '+972 52' }, { name: '', phone: '0520000000' }
    ] }) };
  } };
  l = get({ action: 'getLeadMeetings' });
  assert.equal(l.phonesSource, 'ok');
  assert.deepEqual(l.therapistPhones, { 'הילה תבור': '0521234567' }, 'malformed numbers and blank names are dropped');
  assert.equal(calls[0].url, 'https://ezone-therapists.up.railway.app/feeds/out-therapist-contacts');
  assert.equal(calls[0].header, CONTACTS_SECRET, 'the secret travels in a header, never the URL');
  sb.ctx.UrlFetchApp = { fetch() { throw new Error('offline'); } };
  l = get({ action: 'getLeadMeetings' });
  assert.equal(l.ok, true, 'a contacts failure never fails the list');
  assert.equal(l.phonesSource, 'unavailable'); assert.deepEqual(l.therapistPhones, {});
});

test('the therapist\'s real diary (therapists app) is checked before writing: busy / offline / bad phone fail closed; a move excludes itself', () => {
  const { sb, post, create } = fixture();
  sb.busy.occupied = true;
  assert.equal(create(1).error, 'therapist_busy_existing');
  assert.equal(sb.sheets.LeadMeetings, undefined, 'nothing written');
  sb.busy.occupied = false; sb.busy.available = false;
  assert.equal(create(1).error, 'calendar_unavailable', 'unreachable diary never certifies free');
  sb.busy.available = true;
  assert.equal(create(1).ok, true);
  const call = sb.busy.calls[sb.busy.calls.length - 1];
  assert.equal(call.body.patientPhone, LEAD.phone, 'the lead phone from the sheet');
  assert.equal(call.lockHeld, false, 'never under the OUT lock');
  assert.equal(call.body.excludeOneTimeId, undefined);
  const up = post({ action: 'updateLeadMeeting', id: U(1), expectedRevision: 1, opId: U(50), changes: { time: '15:00' } });
  assert.equal(up.ok, true);
  assert.equal(sb.busy.calls[sb.busy.calls.length - 1].body.excludeOneTimeId, U(1), 'a move excludes its own mirrored row');
  const n = sb.busy.calls.length;
  assert.equal(post({ action: 'updateLeadMeeting', id: U(1), expectedRevision: 2, opId: U(51), changes: { note: 'רק הערה' } }).ok, true);
  assert.equal(sb.busy.calls.length, n, 'a note-only edit does not query the diary');
  sb.seed('Leads', sb.ctx.LEADS_HEADERS, [Object.assign({}, LEAD2, { phone: '' })]);
  assert.equal(create(2, { leadId: LEAD2.id, time: '18:00' }).error, 'patient_key_missing');
});
