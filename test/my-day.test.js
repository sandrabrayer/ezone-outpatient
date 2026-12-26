'use strict';
// «היום שלי» (OP-CRM-1) — pure model + wiring guards. See CHANGELOG-my-day.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const MyDay = require('../public/my-day.js');
const PUB = path.join(__dirname, '..', 'public');
const indexRaw = fs.readFileSync(path.join(PUB, 'index.html'), 'utf8');
const appRaw = fs.readFileSync(path.join(PUB, 'app.js'), 'utf8');
const swRaw = fs.readFileSync(path.join(PUB, 'sw.js'), 'utf8');
const cssRaw = fs.readFileSync(path.join(PUB, 'style.css'), 'utf8');

const TODAY = '2026-10-29';
const renewalInfo = (c) => c._renewal || { status: 'unknown' };

function fixture() {
  return {
    today: TODAY,
    user: 'ורד',
    renewalInfo,
    leads: [
      { id: 'L1', name: 'פנייה חדשה', stage: 'new', created: '2026-10-01', serviceType: 'פסיכולוגית', house_of_origin: 'הדר' },
      { id: 'L2', name: 'היכרות ללא מועד', stage: 'intro' },
      { id: 'L3', name: 'היכרות שעברה', stage: 'intro', introDateTime: '2026-10-20T10:00' },
      { id: 'L4', name: 'היכרות היום', stage: 'intro', introDateTime: TODAY + 'T14:30' },
      { id: 'L5', name: 'היכרות מחר', stage: 'intro', introDateTime: '2026-10-30T09:00' },
      { id: 'L6', name: 'תוכנית עם תאריך שעבר', stage: 'agreement', startDate: '2026-10-15' },
      { id: 'L7', name: 'תוכנית ללא תאריך', stage: 'agreement' },
      { id: 'L8', name: 'כבר פעיל', stage: 'active' },
      { id: 'L9', name: 'לא רלוונטי', stage: 'not_relevant' }
    ],
    clients: [
      { id: 'C1', name: 'חוב', status: 'פעיל', _renewal: { status: 'overdue', daysLeft: -4, renewalDate: '2026-10-25' } },
      { id: 'C2', name: 'חידוש היום', status: 'פעיל', _renewal: { status: 'due_soon', daysLeft: 0, renewalDate: TODAY } },
      { id: 'C3', name: 'חידוש בעוד 3', status: 'פעיל', _renewal: { status: 'due_soon', daysLeft: 3, renewalDate: '2026-11-01' } },
      { id: 'C4', name: 'סיים', status: 'סיים טיפול', _renewal: { status: 'overdue', daysLeft: -40 } },
      { id: 'C5', name: 'בסדר', status: 'פעיל', _renewal: { status: 'ok', daysLeft: 20 } }
    ],
    stopFlags: [
      { id: 'S1', clientId: 'C5', name: 'בסדר', status: 'pending', reportedBy: 'אורן', reportedAt: '2026-10-28' },
      { id: 'S2', clientId: 'C1', name: 'חוב', status: 'approved' }
    ],
    extraRequests: [
      { id: 'X1', phone: '0501234567', patientName: 'נוסף', status: 'pending', used: 4, quota: 4, monthKey: '2026-10', requestedBy: 'גלית' },
      { id: 'X2', phone: '0507654321', patientName: 'אושר', status: 'approved' }
    ],
    continuation: [
      { key: 'K1', name: 'פגישה שעברה', house: 'הדר', meetingDate: '2026-10-22', outcome: '' },
      { key: 'K2', name: 'פגישה שעברה עם תוצאה', house: 'הדר', meetingDate: '2026-10-22', outcome: 'ממשיך' },
      { key: 'K3', name: 'פגישה מחר', house: 'פרדס', meetingDate: '2026-10-30', outcome: '' }
    ]
  };
}

test('1. queues: leads by stage, no urgency by lead age, exceptions after dated items pass', () => {
  const out = MyDay.build(fixture());
  const kinds = out.rowsBy.leads.map((r) => r.kind);
  assert.deepEqual(kinds.sort(), ['intro_passed', 'intro_scheduled', 'intro_scheduled', 'intro_unscheduled', 'lead_new'].sort());
  const newLead = out.rowsBy.leads.find((r) => r.kind === 'lead_new');
  assert.equal(newLead.state, 'undated', 'a lead is never late by age');
  assert.equal(newLead.priority, 'undated');
  assert.match(newLead.why, /הופנה מהדר/);
  const passed = out.rowsBy.leads.find((r) => r.kind === 'intro_passed');
  assert.equal(passed.priority, 'exception');
  const todayIntro = out.rowsBy.leads.find((r) => r.id === 'lead:intro:L4');
  assert.equal(todayIntro.priority, 'binding', 'today + time = binding');
  assert.equal(todayIntro.time, '14:30');
  assert.equal(out.rowsBy.leads.find((r) => r.id === 'lead:intro:L5').state, 'wait');
  // active / not_relevant never appear
  assert.ok(!out.rowsBy.leads.some((r) => /L8|L9/.test(r.id)));
});

test('2. ordering: binding, then exceptions, then dated, then waiting/undated', () => {
  const out = MyDay.build(fixture());
  assert.deepEqual(out.rowsBy.leads.map((r) => r.priority), ['binding', 'exception', 'wait', 'undated', 'undated']);
  assert.equal(out.urgent[0].id, 'lead:intro:L4');
  assert.ok(out.urgent.every((r) => r.priority === 'binding' || r.priority === 'exception' || r.state === 'late'));
  assert.ok(!out.urgent.some((r) => r.kind === 'lead_new'), 'new leads are not urgent');
});

test('3. plans: start date passed → exception; no date → undated', () => {
  const out = MyDay.build(fixture());
  const p6 = out.rowsBy.plans.find((r) => r.id === 'lead:plan:L6');
  const p7 = out.rowsBy.plans.find((r) => r.id === 'lead:plan:L7');
  assert.equal(p6.priority, 'exception');
  assert.match(p6.why, /עבר — טרם הופעל/);
  assert.equal(p7.state, 'undated');
});

test('4. renewals use the injected renewalInfo rule and skip finished clients', () => {
  const out = MyDay.build(fixture());
  assert.deepEqual(out.rowsBy.renewals.map((r) => r.id), ['renew:overdue:C1', 'renew:soon:C2', 'renew:soon:C3']);
  assert.ok(out.rowsBy.renewals.every((r) => r.money === true));
  assert.equal(out.rowsBy.renewals[1].why, 'היום');
});

test('5. approvals + continuity: only pending flags/requests, only meetings without outcome', () => {
  const out = MyDay.build(fixture());
  assert.deepEqual(out.rowsBy.approvals.map((r) => r.id), ['stopflag:S1', 'extra:X1']);
  assert.ok(out.rowsBy.approvals.every((r) => r.priority === 'exception'));
  assert.deepEqual(out.rowsBy.continuity.map((r) => r.id), ['cont:K1', 'cont:K3']);
  assert.equal(out.rowsBy.continuity[0].priority, 'exception');
});

test('6. cards count the same rows as the lists; renewals card only with money', () => {
  const out = MyDay.build(fixture());
  const byId = Object.fromEntries(out.cards.map((c) => [c.id, c]));
  assert.equal(byId.leads.value, 2, 'new + unscheduled');
  assert.equal(byId.tasks.value, null, 'no tasks source in this fixture');
  assert.equal(byId.intros.value, 1);
  assert.equal(byId.intros.second.value, 1);
  assert.equal(byId.plans.value, 2);
  assert.equal(byId.renewals.value, 2, 'overdue + due today');
  assert.equal(byId.approvals.value, 2);
  assert.equal(byId.continuity, undefined);
  assert.equal(out.total, out.rowsBy.leads.length + out.rowsBy.plans.length + out.rowsBy.renewals.length + out.rowsBy.approvals.length + out.rowsBy.continuity.length);
});

test('7. גלית: no money — no renewal rows, no renewals card/domain, continuity card instead', () => {
  const f = fixture(); f.user = 'גלית';
  const out = MyDay.build(f);
  assert.equal(out.money, false);
  assert.equal(out.rowsBy.renewals.length, 0);
  assert.ok(!out.cards.some((c) => c.id === 'renewals'));
  assert.ok(out.cards.some((c) => c.id === 'continuity'));
  assert.ok(!out.domains.some((d) => d.id === 'renewals'));
  assert.ok(!out.urgent.some((r) => r.money), 'no money row leaks into the urgent band');
  assert.equal(MyDay.canSeeMoney('ורד'), true);
  assert.equal(MyDay.canSeeMoney(' גלית '), false);
});

test('8. a source that did not load gives null (never 0) and «המידע אינו זמין»', () => {
  const f = fixture(); f.leads = null; f.stopFlags = undefined; f.clients = null;
  const out = MyDay.build(f);
  const byId = Object.fromEntries(out.cards.map((c) => [c.id, c]));
  assert.equal(byId.leads.value, null);
  assert.equal(byId.leads.hint, 'המידע אינו זמין');
  assert.equal(byId.intros.value, null);
  assert.equal(byId.plans.value, null);
  assert.equal(byId.renewals.value, null);
  assert.equal(byId.approvals.value, null, 'approvals need both stop flags and extras');
  assert.equal(out.rowsBy.leads.length, 0);
  // empty arrays are a real 0
  const g = fixture(); g.leads = [];
  assert.equal(MyDay.build(g).cards.find((c) => c.id === 'leads').value, 0);
  // Phase C: tasks/calls cards are null when getTasks did not load, 0 when it loaded empty
  assert.equal(MyDay.build(g).cards.find((c) => c.id === 'tasks').value, null);
  g.tasks = [];
  assert.equal(MyDay.build(g).cards.find((c) => c.id === 'tasks').value, 0);
});

test('9. build is pure and tolerant of garbage rows', () => {
  const out = MyDay.build({ today: TODAY, leads: [null, {}, { stage: 'intro', introDateTime: 'garbage' }], clients: [null], stopFlags: [{}], extraRequests: [null], continuation: [{ meetingDate: 'x' }] });
  assert.equal(out.rowsBy.leads.length, 1);
  assert.equal(out.rowsBy.leads[0].kind, 'intro_unscheduled');
  assert.equal(out.rowsBy.approvals.length, 0);
  assert.equal(out.rowsBy.continuity.length, 0);
  assert.equal(MyDay.build().total, 0);
  assert.equal(MyDay.fmtDate('2026-10-29T10:00'), '29/10/2026');
  assert.equal(MyDay.daysBetween('2026-10-01', '2026-10-29'), 28);
  assert.equal(MyDay.stateText({ priority: 'exception' }), '⚠ חריג');
});

test('10. wiring: index.html hosts #myDay first, loads my-day.js cache-busted, tab reads «היום», metrics collapsed', () => {
  assert.ok(indexRaw.includes('<div id="myDay" class="my-day">'), '#myDay container');
  assert.ok(indexRaw.indexOf('id="myDay"') < indexRaw.indexOf('id="panel-renewals"'), 'my-day renders above the renewals panel');
  assert.match(indexRaw, /<script src="my-day\.js\?v=__BUILD__" defer><\/script>/);
  assert.ok(indexRaw.includes('data-view="dashboard"'), 'dashboard view id unchanged (deep links / tests)');
  assert.match(indexRaw, /data-view="dashboard">היום</);
  assert.match(indexRaw, /<details class="panel my-day-metrics" open>/, 'breakdowns open by default (Sandra, 2026-10-31)');
  // the three headline KPIs sit ABOVE «היום שלי» on landing; revenue is money-only
  assert.ok(indexRaw.indexOf('class="kpis kpis-landing"') < indexRaw.indexOf('id="myDay"'), 'KPIs above the work screen');
  assert.match(indexRaw, /<div class="kpi money-only"><div class="kpi-label">הכנסה חודשית<\/div><div id="kpiRevenue"/);
  assert.equal((indexRaw.match(/id="kpiActive"/g) || []).length, 1);
  assert.ok(indexRaw.indexOf('<script src="my-day.js') > indexRaw.indexOf('<script src="continuation-logic.js'), 'loads after continuation-logic');
});

test('11. wiring: app.js renders MyDay from state (incl. renewalInfo + user) and delegates clicks', () => {
  assert.match(appRaw, /function renderMyDay\(\)/);
  assert.match(appRaw, /window\.MyDay\.build\(\{/);
  assert.match(appRaw, /renewalInfo:\s*renewalInfo/);
  assert.match(appRaw, /user:\s*state\.user/);
  assert.match(appRaw, /continuation:\s*state\.continuationRows/);
  assert.match(appRaw, /function myDayOpen\(/);
  assert.match(appRaw, /\$\('#myDay'\);\s*if \(myDayBox\) myDayBox\.addEventListener\('click'/);
  assert.match(appRaw, /closest\('\[data-md-open\]'\)/);
  // renderDashboard ends by drawing my-day
  const rd = appRaw.slice(appRaw.indexOf('function renderDashboard('));
  assert.ok(rd.slice(0, rd.indexOf('function renderMyDay(')).includes('renderMyDay();'), 'renderDashboard calls renderMyDay');
  // sheet text reaches innerHTML only escaped
  assert.match(appRaw, /escapeHtml\(r\.name\)/);
  assert.match(appRaw, /data-md-name="' \+ escapeHtml\(r\.name\)/);
});

test('12. SW cache bumped to v21+ (index.html shell changed) and styles ship', () => {
  const m = swRaw.match(/var CACHE = 'ezone-outpatient-v(\d+)'/);
  assert.ok(Number(m[1]) >= 21, `expected v21+, got v${m[1]}`);
  assert.ok(cssRaw.includes('.my-day'), 'my-day styles present');
  assert.ok(cssRaw.includes('.md-urgent'), 'urgent band style present');
});

/* ---- Phase C: one task engine — persisted tasks + derived rows, priority sections ---- */
function tasked() {
  const f = fixture();
  f.activity = [{ eventId: 'contact:x', kind: 'contact_logged', leadId: 'L2', occurredAt: '2026-10-28T10:00:00' }];
  f.tasks = [
    { id: 't-late', kind: 'call', leadId: 'L1', title: 'לחזור לפנייה', dueDate: '2026-10-27', dueTime: '', status: 'open', assignee: 'גלית' },
    { id: 't-today', kind: 'call', clientId: 'C5', title: 'שיחת מעקב', dueDate: TODAY, dueTime: '10:00', status: 'deferred', assignee: 'ורד', deferredFrom: '2026-10-27' },
    { id: 't-later', kind: 'meeting', clientId: 'C5', title: 'פגישה', dueDate: '2026-10-31', status: 'open', assignee: 'ורד' }, // within TASK_LOOKAHEAD_DAYS (2026-12-13)
    { id: 't-money', kind: 'collection', clientId: 'C1', title: 'גבייה', dueDate: TODAY, status: 'open', assignee: 'ורד' },
    { id: 't-done', kind: 'call', leadId: 'L3', title: 'בוצע', dueDate: TODAY, status: 'done', assignee: 'ורד' },
    { id: 't-cont', kind: 'continuity', leadId: 'L7', title: 'להשלים תוכנית', dueDate: '', status: 'open', assignee: 'ורד' }
  ];
  return f;
}

test('13. persisted open/deferred tasks are rows; done tasks are not; names come from leads/clients', () => {
  const out = MyDay.build(tasked());
  const ids = out.rowsBy.tasks.map((r) => r.id);
  assert.deepEqual(ids.sort(), ['task:t-cont', 'task:t-late', 'task:t-later', 'task:t-money', 'task:t-today'].sort());
  const late = out.rowsBy.tasks.find((r) => r.id === 'task:t-late');
  assert.equal(late.name, 'פנייה חדשה'); assert.equal(late.state, 'late'); assert.equal(late.open, 'lead'); assert.equal(late.leadId, 'L1');
  const td = out.rowsBy.tasks.find((r) => r.id === 'task:t-today');
  assert.equal(td.priority, 'binding', 'today + time'); assert.equal(td.name, 'בסדר'); assert.match(td.why, /נדחתה מ-27\/10\/2026/);
  assert.equal(out.rowsBy.tasks.find((r) => r.id === 'task:t-money').money, true);
});

test('14. a derived row is suppressed when an open task already covers the subject (no duplicate engines)', () => {
  const out = MyDay.build(tasked());
  assert.equal(out.rowsBy.leads.some((r) => r.id === 'lead:new:L1'), false, 'L1 has a call task');
  assert.equal(out.rowsBy.leads.some((r) => r.id === 'lead:intro-undated:L2'), true, 'L2 has no task');
  assert.equal(out.rowsBy.renewals.some((r) => r.subjectId === 'C1'), false, 'C1 has a collection task');
  assert.equal(out.rowsBy.plans.some((r) => r.id === 'lead:plan:L7'), true, 'a continuity task does not cover a plan');
  // a logged contact turns «ללא קשר ראשון» into «ממתין» (still not urgent)
  const f = tasked(); f.tasks = [];
  const o2 = MyDay.build(f);
  assert.equal(o2.rowsBy.leads.find((r) => r.subjectId === 'L1').kind, 'lead_new');
  f.activity = [{ eventId: 'c1', kind: 'contact_logged', leadId: 'L1' }];
  const o3 = MyDay.build(f);
  assert.equal(o3.rowsBy.leads.find((r) => r.subjectId === 'L1').kind, 'lead_waiting');
  assert.equal(o3.urgent.some((r) => r.subjectId === 'L1'), false);
});

test('15. sections follow the priority order, each row appears once, cards count the same rows', () => {
  const out = MyDay.build(tasked());
  const order = out.sections.map((x) => x.id);
  const want = ['overdue_payments', 'dated', 'intros', 'undecided', 'first', 'starts', 'approvals', 'money', 'later'];
  assert.deepEqual(order.filter((id) => want.includes(id)), want.filter((id) => order.includes(id)));
  // C1's unpaid cycle is covered by a collection task due TODAY → nothing is an overdue payment here
  assert.equal(order.includes('overdue_payments'), false, 'an empty «תשלומים באיחור» is not shown');
  assert.equal(order.indexOf('dated'), 0);
  const seen = {}; out.sections.forEach((x) => x.rows.forEach((r) => { assert.ok(!seen[r.id], 'row ' + r.id + ' twice'); seen[r.id] = 1; }));
  assert.equal(Object.keys(seen).length, out.total, 'every row is in exactly one section');
  const dated = out.sections[0];
  assert.equal(dated.label, 'מעקבים ומשימות במועד');
  const datedIds = dated.rows.map((r) => r.id);
  assert.ok(datedIds.includes('task:t-late')); assert.ok(datedIds.includes('task:t-today')); assert.ok(datedIds.includes('task:t-money'), 'a collection task due today is a dated task, not an overdue payment');
  assert.ok(datedIds.includes('lead:intro-passed:L3'), 'an undecided intro is late/exception and goes to the dated section');
  assert.equal(out.overduePayments, 0);
  assert.match(out.cards.find((c) => c.id === 'renewals').hint, /^0 תשלומים באיחור/);
  const byId = Object.fromEntries(out.cards.map((c) => [c.id, c]));
  assert.equal(byId.tasks.value, out.rowsBy.tasks.filter((r) => r.state === 'late' || r.state === 'today').length);
  assert.equal(byId.calls.value, 2, 'late + today call tasks');
  assert.equal(out.sections.find((x) => x.id === 'later').rows.some((r) => r.id === 'task:t-later'), true);
});

test('16. גלית: money tasks never reach her rows/sections even if a payload carried one', () => {
  const f = tasked(); f.user = 'גלית';
  const out = MyDay.build(f);
  assert.equal(out.rowsBy.tasks.some((r) => r.money), false);
  assert.equal(out.sections.some((x) => x.id === 'money'), false);
  assert.equal(out.rowsBy.tasks.length, 4);
});

test('17. «תשלומים באיחור» holds ONLY overdue payment/collection rows; every other late or dated item is in «מעקבים ומשימות במועד» right below', () => {
  const f = fixture();
  f.tasks = [
    { id: 't-coll-late', kind: 'collection', clientId: 'C5', title: 'גבייה — חוב', dueDate: '2026-10-20', status: 'open', assignee: 'ורד' },
    { id: 't-coll-today', kind: 'collection', clientId: 'C2', title: 'גבייה היום', dueDate: TODAY, status: 'open', assignee: 'ורד' },
    { id: 't-cont-late', kind: 'continuity', clientId: 'cont:phone:0501234567', title: 'הצעת המשך טיפול — לפני חודש 1 בבית', dueDate: '2026-10-25', status: 'open', assignee: 'ורד' },
    { id: 't-call-late', kind: 'call', leadId: 'L1', title: 'לחזור לפנייה', dueDate: '2026-10-27', status: 'open', assignee: 'גלית' }
  ];
  f.continuationNames = { 'cont:phone:0501234567': 'נועה לוי' };
  f.offers = [{ id: 'o1', status: 'sent', attachedType: 'lead', attachedId: 'L5', followUpDate: '2026-10-26', sentAt: '2026-10-20' }];
  const out = MyDay.build(f);
  assert.equal(out.sections[0].id, 'overdue_payments'); assert.equal(out.sections[0].label, 'תשלומים באיחור');
  assert.equal(out.sections[1].id, 'dated'); assert.equal(out.sections[1].label, 'מעקבים ומשימות במועד');
  const pay = out.sections[0].rows.map((r) => r.id).sort();
  assert.deepEqual(pay, ['renew:overdue:C1', 'task:t-coll-late'], 'unpaid cycle + late collection task only');
  const dated = out.sections[1].rows.map((r) => r.id);
  for (const id of ['task:t-cont-late', 'task:t-call-late', 'offer:o1', 'lead:intro-passed:L3', 'lead:plan:L6', 'stopflag:S1', 'task:t-coll-today']) assert.ok(dated.includes(id), id + ' belongs to the dated section');
  for (const id of pay) assert.ok(!dated.includes(id), id + ' is not repeated');
  assert.equal(out.overduePayments, 2);
  const card = out.cards.find((c) => c.id === 'renewals');
  assert.match(card.hint, /^2 תשלומים באיחור/, 'KPI strip counts the same rows as the first section');
  // גלית (no money): the payments section never exists; her late rows still open the dated section first
  f.user = 'גלית';
  const ops = MyDay.build(f);
  assert.equal(ops.sections.some((x) => x.id === 'overdue_payments'), false);
  assert.equal(ops.sections[0].id, 'dated');
  assert.equal(ops.overduePayments, 0);
  // the renderer names both sections and highlights them
  assert.match(appRaw, /sec\.id === 'overdue_payments' \|\| sec\.id === 'dated' \? ' md-urgent'/);
  assert.match(cssRaw, /\.md-sec-dated\.md-urgent/);
  assert.ok(!/באיחור ומחויבויות עם מועד/.test(fs.readFileSync(path.join(PUB, 'my-day.js'), 'utf8')), 'the old title is gone');
});

/* 2026-12-13 (Sandra, CHANGELOG-today-tabs.md): a dated task is listed only TASK_LOOKAHEAD_DAYS (7) before
 * its date; the drill-down has sub-tabs by task type and keeps «באיחור» / «להיום» / «בימים הקרובים» apart,
 * newest first inside each group. */
test('18. lookahead, task tabs and time groups', () => {
  const T = '2026-12-13';
  const task = (id, kind, due, created, extra) => Object.assign({ id, kind, leadId: 'L1', title: 't-' + id, dueDate: due, status: 'open', assignee: 'ורד', createdAt: created }, extra || {});
  const out = MyDay.build({ today: T, user: 'ורד', renewalInfo: () => ({ status: 'unknown' }), leads: [{ id: 'L1', name: 'ליד', stage: 'new' }], clients: [], stopFlags: [], extraRequests: [], continuation: [], activity: [],
    tasks: [
      task('late-old', 'call', '2026-12-01', '2026-11-20T08:00:00Z'),
      task('late-new', 'meeting', '2026-12-10', '2026-12-09T08:00:00Z'),
      task('today', 'collection', T, '2026-12-12T08:00:00Z'),
      task('nodate', 'other', '', '2026-12-13T07:00:00Z'),
      task('soon', 'plan', '2026-12-16', '2026-12-11T08:00:00Z'),
      task('far', 'call', '2026-12-21', '2026-12-13T09:00:00Z'),
      task('cont', 'continuity', '2026-12-14', '2026-12-13T06:00:00Z', { leadId: '', clientId: 'cont:phone:0501234567' })
    ] });
  assert.equal(MyDay.TASK_LOOKAHEAD_DAYS, 7, 'a week (Sandra 13/12: «צריך שבוע»)');
  const ids = out.rowsBy.tasks.map((r) => r.taskId).sort();
  assert.deepEqual(ids, ['cont', 'late-new', 'late-old', 'nodate', 'soon', 'today'], '8 days ahead is not listed; 3 days ahead is');
  const seven = MyDay.build({ today: T, user: 'ורד', renewalInfo: () => ({ status: 'unknown' }), leads: [{ id: 'L1', name: 'ליד', stage: 'new' }], clients: [], stopFlags: [], extraRequests: [], continuation: [], activity: [],
    tasks: [task('d7', 'call', '2026-12-20', '2026-12-13T09:00:00Z'), task('d8', 'call', '2026-12-21', '2026-12-13T09:00:00Z')] });
  assert.deepEqual(seven.rowsBy.tasks.map((r) => r.taskId), ['d7'], 'exactly 7 days ahead is listed, 8 is not');
  assert.equal(out.futureTasks, 1);
  assert.match(out.cards[0].hint, /7 פתוחות/, 'the open count includes the future task');
  assert.equal(out.sections.some((s) => s.rows.some((r) => r.taskId === 'far')), false);
  // tabs
  const tabs = MyDay.taskTabs(out.rowsBy.tasks);
  assert.deepEqual(tabs.map((t) => t.id + ':' + t.count), ['all:6', 'calls:1', 'meetings:1', 'continuation:1', 'collection:1', 'plans:1', 'other:1']);
  assert.equal(MyDay.taskTab({ kind: 'one_time_today' }), 'one_time');
  assert.equal(MyDay.taskTab({ kind: 'task', taskKind: 'intro' }), 'calls');
  assert.equal(MyDay.taskTab({ kind: 'task', taskKind: 'call', subjectKind: 'continuation' }), 'continuation');
  // time groups: late / today (incl. no date) / soon, newest first
  const g = MyDay.timeGroups(out.rowsBy.tasks);
  assert.deepEqual(g.map((x) => x.id), ['late', 'today', 'soon']);
  assert.deepEqual(g[0].rows.map((r) => r.taskId), ['late-new', 'late-old'], 'newest first, never mixed with not-yet-due');
  assert.deepEqual(g[1].rows.map((r) => r.taskId), ['nodate', 'today']);
  assert.deepEqual(g[2].rows.map((r) => r.taskId), ['cont', 'soon']);
  assert.deepEqual(MyDay.timeGroups([]), []);
});
