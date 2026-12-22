'use strict';

/* Lead-meeting report + user אוסנת (CHANGELOG-lead-meeting-report.md): the real Code.gs in the sandbox
 * (rules, reporter, replay, tasks, appended headers), the pure browser helpers, and her roster entry. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox.js');
const LM = require('../public/lead-meeting.js');
const users = require('../lib/users');
const MS = require('../lib/money-scope');

const plain = (x) => JSON.parse(JSON.stringify(x));
const U = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const LEAD = { id: 'id_lead_1', name: 'ליד ראשון', phone: '0501112222', stage: 'new', serviceType: 'פרטני', assignedTo: 'גלית' };
const TODAY = '2026-12-22'; // Tuesday

function fixture(date = '2026-12-21') {
  const sb = sandbox([LEAD], []);
  sb.seed('TherapistRates', sb.ctx.THERAPIST_RATES_HEADERS, [{ name: 'הילה תבור', flatRate: 300 }]);
  sb.ctx._todayISODate = () => TODAY;
  const post = (body, user = 'אוסנת') => sb.post(Object.assign({ user, moneyScope: 'ops' }, body));
  assert.equal(post({ action: 'createLeadMeeting', meeting: { id: U(1), leadId: LEAD.id, therapist: 'הילה תבור', date, time: '10:00', location: 'רעננה אשר', note: '' } }).ok, true);
  let op = 100;
  const report = (r, rev = 1, over = {}) => post(Object.assign({ action: 'reportLeadMeeting', id: U(1), expectedRevision: rev, opId: U(++op), report: r }, over), over.user);
  return { sb, post, report, tasks: () => (sb.sheets.Tasks ? sb.rows('Tasks') : []) };
}

test('report: saved on the meeting row, reporter = signed session name, shown in the list; proxy secret only', () => {
  const { sb, report } = fixture();
  assert.equal(plain(sb.ctx.SOURCE_POST_AUTH).reportLeadMeeting, 'OUTPATIENT_PROXY_SECRET');
  assert.equal(plain(sb.ctx.SOURCE_GET_AUTH).reportLeadMeeting, undefined);
  const r = report({ outcome: 'advancing', companion: 'mother', note: '=שורה ראשונה\nשורה שנייה', reportedBy: 'זיוף' });
  assert.equal(r.ok, true); assert.equal(r.followupTask, null);
  assert.equal(r.meeting.status, 'scheduled', 'the therapists-app mirror is unchanged');
  assert.deepEqual({ ...r.meeting.report, reportedAt: '' }, { outcome: 'advancing', notHeldReason: '', proposedDate: '', companion: 'mother', note: 'שורה ראשונה\nשורה שנייה', reportedAt: '', reportedBy: 'אוסנת' });
  const l = sb.get({ action: 'getLeadMeetings', proxySecret: sb.props.OUTPATIENT_PROXY_SECRET });
  assert.equal(l.canReport, true); assert.equal(l.meetings[0].report.outcome, 'advancing');
  assert.equal(report({ outcome: 'advancing' }, 2, { user: '' }).error, 'missing_reporter');
});

test('validation: every bad field is refused and nothing is written', () => {
  const { sb, report } = fixture();
  const bad = (r, e) => assert.equal(report(r).error, e, JSON.stringify(r).slice(0, 80));
  bad(null, 'bad_outcome'); bad({ outcome: 'great' }, 'bad_outcome'); bad({ outcome: ['advancing'] }, 'bad_outcome');
  bad({ outcome: 'no_show' }, 'bad_not_held_reason'); bad({ outcome: 'undecided', notHeldReason: 'postponed' }, 'bad_not_held_reason');
  bad({ outcome: 'no_show', notHeldReason: 'x'.repeat(101) }, 'bad_not_held_reason');
  bad({ outcome: 'no_show', notHeldReason: 'postponed', proposedDate: '2026-12-21' }, 'bad_proposed_date');
  bad({ outcome: 'no_show', notHeldReason: 'postponed', proposedDate: '2026-02-30' }, 'bad_proposed_date');
  bad({ outcome: 'no_show', notHeldReason: 'no_show', proposedDate: '2026-12-28' }, 'bad_proposed_date');
  bad({ outcome: 'advancing', companion: 'x'.repeat(101) }, 'bad_companion');
  bad({ outcome: 'advancing', note: 'x'.repeat(5001) }, 'report_too_long');
  assert.equal(sb.rows('LeadMeetings')[0].reportOutcome, ''); assert.equal(sb.rows('LeadMeetings')[0].revision, 1);
});

test('only from the meeting day, not on a cancelled one; a reported meeting is not moved or cancelled', () => {
  const later = fixture('2026-12-23');
  assert.equal(later.report({ outcome: 'advancing' }).error, 'meeting_not_yet');
  later.post({ action: 'cancelLeadMeeting', id: U(1), expectedRevision: 1, opId: U(50), reason: 'בוטל' });
  assert.equal(later.report({ outcome: 'advancing' }, 2).error, 'not_reportable');
  const { report, post } = fixture(TODAY);
  assert.equal(report({ outcome: 'not_fit' }).ok, true);
  assert.equal(post({ action: 'cancelLeadMeeting', id: U(1), expectedRevision: 2, opId: U(51), reason: 'בוטל' }).error, 'already_reported');
  assert.equal(post({ action: 'updateLeadMeeting', id: U(1), expectedRevision: 2, opId: U(52), changes: { note: 'אחר' } }).error, 'already_reported');
});

test('replay with the same opId writes once; a stale revision is refused', () => {
  const { sb, report } = fixture();
  const same = { opId: U(900) };
  assert.equal(report({ outcome: 'no_show', notHeldReason: 'no_show' }, 1, same).ok, true);
  assert.equal(report({ outcome: 'no_show', notHeldReason: 'no_show' }, 1, same).replayed, true);
  assert.equal(sb.rows('Tasks').length, 1);
  assert.equal(report({ outcome: 'advancing' }, 1).error, 'revision_conflict');
});

test('follow-up task: undecided + asked to be contacted, for the lead owner, due as written', () => {
  const { report, tasks } = fixture();
  const r = report({ outcome: 'undecided', note: 'מתלבטת, ביקשה שנחזור אליה בעוד שבוע' });
  assert.deepEqual(r.followupTask, { dueDate: '2026-12-29', assignee: 'גלית', created: true });
  assert.equal(tasks().length, 1); assert.equal(tasks()[0].kind, 'call'); assert.equal(tasks()[0].leadId, LEAD.id);
  assert.match(tasks()[0].title, /לחזור לליד ראשון/); assert.match(tasks()[0].reason, /^דיווח אוסנת: /);
  // corrected: the same task is refreshed, then cancelled when no rule applies
  assert.equal(report({ outcome: 'no_show', notHeldReason: 'postponed', proposedDate: '2026-12-28' }, 2).followupTask.created, false);
  assert.equal(tasks().length, 1); assert.match(tasks()[0].title, /לברר היעדרות/); assert.equal(tasks()[0].dueDate, '2026-12-23');
  assert.equal(report({ outcome: 'advancing' }, 3).followupTask, null);
  assert.equal(tasks()[0].status, 'cancelled');
});

test('no task without a contact request; a negated request does not count; a task failure keeps the report', () => {
  for (const note of ['', 'חושב על זה', 'לא ביקש שנחזור אליו', 'חזר הביתה']) {
    const f = fixture();
    assert.equal(f.report({ outcome: 'undecided', note }).followupTask, null, note);
    assert.equal(f.tasks().length, 0);
  }
  const f = fixture();
  f.sb.ctx._tasksRead = () => { throw new Error('boom'); };
  const r = f.report({ outcome: 'no_show', notHeldReason: 'no_show' });
  assert.equal(r.ok, true); assert.deepEqual(r.followupTask, { error: 'task_failed' });
  assert.equal(f.sb.rows('LeadMeetings')[0].reportOutcome, 'no_show');
});

test('a sheet written before the new columns gets them on the first report, old cells untouched', () => {
  const { sb, report } = fixture();
  const old = plain(sb.ctx.LEAD_MEETING_HEADERS).slice(0, 18), row = sb.rows('LeadMeetings')[0];
  sb.seed('LeadMeetings', old, [row]);
  assert.equal(report({ outcome: 'advancing' }).ok, true);
  assert.deepEqual(sb.sheets.LeadMeetings.getRange(1, 1, 1, 25).getValues()[0], plain(sb.ctx.LEAD_MEETING_HEADERS));
  const now = sb.rows('LeadMeetings')[0];
  for (const h of ['id', 'leadId', 'phone', 'therapist', 'date', 'time', 'createdBy']) assert.equal(now[h], row[h], h);
});

test('browser helpers: keys equal Code.gs, groups, validation, WhatsApp text', () => {
  const { sb } = fixture();
  assert.deepEqual(Object.keys(LM.OUTCOME_HE), plain(sb.ctx.LEAD_MEETING_REPORT_OUTCOMES));
  assert.deepEqual(Object.keys(LM.NOT_HELD_HE), plain(sb.ctx.LEAD_MEETING_NOT_HELD_KEYS));
  assert.deepEqual(Object.keys(LM.COMPANION_HE), plain(sb.ctx.LEAD_MEETING_COMPANION_KEYS));
  assert.equal(LM.REPORT_NOTE_MAX, sb.ctx.LEAD_MEETING_REPORT_NOTE_MAX);
  const m = (id, date, time, x) => Object.assign({ id, leadId: 'L', leadName: 'דני', therapist: 'הילה תבור', location: 'רעננה אשר', date, time, status: 'scheduled', report: null }, x);
  const list = [m('a', '2026-12-20', '10:00'), m('b', TODAY, '09:00'), m('c', TODAY, '18:00'), m('d', '2026-12-19', '10:00', { status: 'cancelled' }),
    m('e', '2026-12-18', '10:00', { report: { outcome: 'advancing' } }), m('f', '2026-10-01', '10:00', { report: { outcome: 'advancing' } }), m('g', '2027-03-01', '10:00')];
  const g = LM.reportGroups(list, TODAY, '12:00'), ids = (a) => a.map((x) => x.id);
  assert.deepEqual([ids(g.waiting), ids(g.coming), ids(g.reported)], [['a', 'b'], ['c'], ['e']]);
  assert.equal(LM.lastForReport(list, 'L', TODAY, '12:00').id, 'b');
  assert.equal(LM.nextFor([m('x', TODAY, '09:00', { report: { outcome: 'no_show' } })], 'L', TODAY), null, 'a reported meeting frees «קביעת פגישה»');
  assert.equal(LM.validateReport({ outcome: '' }, TODAY), 'bad_outcome');
  assert.equal(LM.validateReport({ outcome: 'no_show' }, TODAY), 'bad_not_held_reason');
  assert.equal(LM.validateReport({ outcome: 'advancing' }, TODAY), '');
  const t = LM.reportMessage(m('z', TODAY, '09:00', { report: { outcome: 'no_show', notHeldReason: 'postponed', proposedDate: '2026-12-28', note: 'חולה', reportedBy: 'אוסנת' } }));
  assert.match(t, /תוצאה: לא הגיע \/ בוטל\nסיבה: נדחתה · מועד חדש מוצע: 28\/12\/2026\nפירוט: חולה\nדווח ע"י: אוסנת$/);
});

test('אוסנת: her own PIN variable, assignable, operational scope, no privileged list', () => {
  assert.equal(users.PERSONAL_PIN_ENV['אוסנת'], 'USER_PIN_OSNAT');
  assert.ok(users.ASSIGNEE_USERS.includes('אוסנת'));
  assert.equal(MS.scopeOf('אוסנת'), 'ops');
  assert.equal(MS.isMoneyAction('POST', 'reportLeadMeeting'), false);
  for (const l of [users.CATALOG_ADMIN_USERS, users.PRICE_OVERRIDE_USERS, users.OFFER_DELETE_USERS, users.CONTACT_VOID_USERS, users.COLLECTIONS_OWNERS, users.CONTROLLER_USERS]) assert.ok(!l.includes('אוסנת'));
  assert.ok(users.resolveUserPins({ APP_PIN: '424242' }).problems.includes('USER_PIN_OSNAT: not set'), 'fail closed');
  assert.ok(!('אוסנת' in users.resolveUserPins({ APP_PIN: '424242', USER_PIN_OSNAT: '424242' }).pins));
});
