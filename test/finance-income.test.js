'use strict';

/**
 * EZONE FINANCE income feed (CHANGELOG-finance-income-feed.md).
 *   A. lib/finance-income.js: the same figures as «הכנסות חודשיות», totals per month × location only.
 *   B. The ports from public/app.js still match the text they copy.
 *   C. POST /api/finance-feed: its own secret, fail closed, strict body, no personal data out,
 *      upstream text never passed on.
 * External HTTP is mocked; every value is a dummy fixture.
 */
process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
process.env.FINANCE_INCOME_SECRET = 'fixture-finance-income-secret-0123456789ab';
process.env.TZ = 'Asia/Jerusalem';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const FI = require('../lib/finance-income');
const MR = require('../public/monthly-revenue');

const TEST_PORT = 31871;
process.env.PORT = String(TEST_PORT);
process.env.APP_PIN = '424242';
process.env.SHEETS_URL = 'https://script.example.com/macros/s/AKfycbDUMMY/exec';
process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef';

const NAME = 'בדיקה שם-סודי';
const PHONE = '0501234567';
const clients = [
  { id: 'c1', name: NAME, phone: PHONE, location: 'רעננה הפרדס', status: 'פעיל', startDate: '2026-10-10', pricePerSession: 3540, nextBillingDate: '', billingDay: '' },
  { id: 'c2', name: 'אחר', location: '', status: 'פעיל', startDate: '2026-11-05', pricePerSession: 1180, nextBillingDate: '2026-12-05' },
  { id: 'c3', name: 'סיים', location: 'רמות השבים', status: 'סיים טיפול', startDate: '2026-09-01', exitDate: '2026-10-15', pricePerSession: 2000, nextBillingDate: '' }
];
const payments = [
  { id: 'pay::c1::base::2026-10-10', clientId: 'c1', clientName: NAME, dueDate: '2026-10-10', amountDue: 3540, amountPaid: 3540, status: 'שולם', paymentDate: '2026-10-11' },
  { id: 'pay::c1::base::2026-11-10', clientId: 'c1', clientName: NAME, dueDate: '2026-11-10', amountDue: 3540, amountPaid: 1000, status: 'partial' },
  { id: 'pay::c3::base::2026-09-01', clientId: 'c3', clientName: 'סיים', dueDate: '2026-09-01', amountDue: 2000, amountPaid: 2000, status: 'paid' }
];
const credits = [];

test('A: the figures are buildMonthlyRevenue\'s, per location, VAT-inclusive, and nothing personal', () => {
  const out = FI.buildIncome({ clients, payments, credits, months: ['2026-11'], today: '2026-12-17' });
  const norm = (rows) => rows.map((r) => [r.location, r.received, r.billedUnpaid + r.projected + r.unbilledPast, r.credits]).sort();
  const cl = clients.map(FI.normalizeClient), py = payments.map(FI.normalizePayment);
  FI.deriveNextBillingDates(cl, py);
  const model = MR.buildMonthlyRevenue({ month: '2026-11', clients: cl, payments: py, credits, today: '2026-12-17' });
  assert.deepEqual(norm(out.records), model.byLocation.map((b) => [b.location, b.received.inclVat, b.expected.inclVat, b.credits.inclVat]).sort());
  const text = JSON.stringify(out);
  for (const s of [NAME, PHONE, 'c1', 'pay::', 'clientName']) assert.ok(!text.includes(s), 'no ' + s);
  for (const r of out.records) assert.deepEqual(Object.keys(r).sort(), ['billedUnpaid', 'credits', 'location', 'month', 'overdue', 'projected', 'received', 'unbilledPast']);
  assert.ok(out.records.some((r) => r.location === MR.NO_LOCATION), 'a client with no branch is kept, under ללא סניף');
});

test('A: overdue = billed and unpaid past its due date + unbilled past; never more than those two', () => {
  const late = FI.buildIncome({ clients, payments, credits, months: ['2026-11'], today: '2026-12-17' });
  const early = FI.buildIncome({ clients, payments, credits, months: ['2026-11'], today: '2026-11-09' });
  for (const r of late.records) {
    assert.ok(r.overdue <= r.billedUnpaid + r.unbilledPast + 0.01, 'overdue is part of the open amounts');
  }
  const p = late.records.find((x) => x.location === 'רעננה הפרדס');
  assert.ok(p.billedUnpaid > 0, 'the fixture has an unpaid November cycle');
  assert.equal(p.overdue, Math.round((p.billedUnpaid + p.unbilledPast) * 100) / 100, 'due 10.11, today 17.12: all of it is late');
  const q = early.records.find((x) => x.location === 'רעננה הפרדס');
  assert.ok(!q || q.overdue < p.overdue, 'before the due date the cycle is not late');
});

test('A: the override layer and the derived anchor are honoured', () => {
  const c = [Object.assign({}, clients[0], { paymentAmountOverrides: JSON.stringify({ 'pay::c1::base::2026-11-10': 2000 }) })];
  const out = FI.buildIncome({ clients: c, payments: payments.slice(0, 2), credits, months: ['2026-11'], today: '2026-12-17' });
  const r = out.records.find((x) => x.location === 'רעננה הפרדס');
  // November: 9 of 31 days of the Oct cycle (paid 3540) + 21 of 30 days of the Nov cycle (paid 1000 of an override 2000)
  assert.ok(Math.abs(r.received - (3540 * 9 / 31 + 1000 * 21 / 30)) < 0.05, String(r.received));
  assert.ok(r.billedUnpaid > 0 && r.billedUnpaid < 1000, 'the unpaid part is of the 2000 override, not 3540');
  const anchored = clients.map(FI.normalizeClient);
  FI.deriveNextBillingDates(anchored, payments.map(FI.normalizePayment));
  assert.equal(anchored[0].nextBillingDate, '2026-11-10', 'the latest PAID base cycle + one month');
  assert.equal(anchored[1].nextBillingDate, '2026-12-05', 'a stored date is kept');
});

test('A: the months and the bad input', () => {
  assert.deepEqual(FI.monthsThrough('2026-10', '2026-12-17'), ['2026-10', '2026-11', '2026-12', '2027-01']);
  assert.equal(FI.monthsThrough('2026-01', '2026-12-17').length, 13);
  for (const bad of [[], ['2026-13'], ['x'], Array(FI.MAX_MONTHS + 1).fill('2026-01')]) {
    assert.throws(() => FI.buildIncome({ clients, payments, credits, months: bad, today: '2026-12-17' }), /bad_months/);
  }
});

test('B: the ports still match public/app.js', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  for (const line of [
    "var candidate = clampedCycleIso(y, m, bd);",
    "return nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01') || addMonth(due);",
    "if (!p || p.clientId !== c.id || p.status !== 'paid') return;",
    "if (paymentKindFromId(p.id).kind !== 'base') return;",
    "var anchor = p.dueDate || p.paymentDate || '';",
    "if (latest) c.nextBillingDate = nextCycleDueDateAfter(c, latest);",
    "var v = c.paymentAmountOverrides[payment.id];",
    "pricePerSession: toNum(row.pricePerSession),",
    "coverageStart: fmtDate(row.coverageStart),",
    "amountDueFor: function (payment, computed) {",
    "clients: state.clients,"
  ]) assert.ok(app.includes(line), 'app.js still has: ' + line);
});

/* ---- C. the route ---- */
let upstream = null;
global.fetch = async (url) => {
  const u = String(url);
  if (upstream) return upstream(u);
  const action = new URL(u).searchParams.get('action');
  const body = action === 'getData' ? { ok: true, clients } : action === 'getPayments' ? { ok: true, payments } : action === 'getCredits' ? { ok: true, credits } : { ok: true };
  return { ok: true, status: 200, text: async () => JSON.stringify(body) };
};
const app = require('../server');
let server;
test.before(() => { server = app.start(TEST_PORT); });
test.after(() => { if (server) server.close(); });

function post(body, auth) {
  return new Promise((resolve, reject) => {
    const data = typeof body === 'string' ? body : JSON.stringify(body);
    const headers = { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) };
    if (auth) headers.Authorization = auth;
    const req = http.request({ host: '127.0.0.1', port: TEST_PORT, path: '/api/finance-feed', method: 'POST', headers }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => { let j = null; try { j = JSON.parse(t); } catch (_) { j = null; } resolve({ status: res.statusCode, json: j, raw: t, cache: res.headers['cache-control'] }); });
    });
    req.on('error', reject); req.end(data);
  });
}
const OK = 'Bearer ' + process.env.FINANCE_INCOME_SECRET;

test('C: the right secret gets totals only; no-store; nothing personal', async () => {
  const r = await post({ kind: 'income' }, OK);
  assert.equal(r.status, 200, r.raw);
  assert.equal(r.cache, 'no-store');
  assert.deepEqual([r.json.ok, r.json.kind, r.json.schemaVersion, r.json.vatInclusive, r.json.count], [true, 'income', 1, true, r.json.records.length]);
  assert.equal(r.json.months[0], '2026-01');
  for (const s of [NAME, PHONE, 'pay::', 'c1', process.env.OUTPATIENT_PROXY_SECRET]) assert.ok(!r.raw.includes(s), 'no ' + s);
});

test('C: wrong, missing or another secret → 401, and the source is never read', async () => {
  let reads = 0;
  upstream = () => { reads++; return { ok: true, status: 200, text: async () => '{"ok":true}' }; };
  for (const a of [undefined, 'Bearer x', OK + 'x', 'Bearer ' + process.env.OUTPATIENT_PROXY_SECRET, process.env.FINANCE_INCOME_SECRET, 'Basic ' + process.env.FINANCE_INCOME_SECRET]) {
    const r = await post({ kind: 'income' }, a);
    assert.equal(r.status, 401, String(a && a.slice(0, 8)));
  }
  assert.equal(reads, 0);
  upstream = null;
});

test('C: a strict body; upstream failure is our own code, never its text', async () => {
  for (const b of [{}, { kind: 'expenses' }, { kind: 'income', months: ['2020-01'] }, [], '"income"']) {
    assert.equal((await post(b, OK)).status, 400, JSON.stringify(b));
  }
  upstream = () => ({ ok: false, status: 500, text: async () => '<html>secret stack trace ' + NAME + '</html>' });
  const r = await post({ kind: 'income' }, OK);
  assert.equal(r.status, 502);
  assert.deepEqual(r.json, { ok: false, error: 'upstream_unavailable' });
  upstream = () => ({ ok: true, status: 200, text: async () => '{"ok":false,"error":"unauthorized"}' });
  assert.equal((await post({ kind: 'income' }, OK)).status, 502);
  upstream = null;
});

test('C: the route source: its own secret, fail closed, constant-time, mounted on purpose', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'finance-feed-route.js'), 'utf8');
  assert.match(src, /sourceAuthConfigured\(secret\)/);
  assert.match(src, /status\(503\)\.json\(\{ ok: false, error: 'not_configured' \}\)/);
  assert.match(src, /crypto\.timingSafeEqual\(a, b\)/);
  assert.ok(!/console\.\w+\([^)]*(records|amount|clients|data)/.test(src), 'no money or client data logged');
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(server, /secret: process\.env\.FINANCE_INCOME_SECRET \|\| ''/);
});
