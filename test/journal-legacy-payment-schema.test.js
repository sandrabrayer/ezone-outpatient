'use strict';

/* FinancialOps rows written before a payment column was appended — 2026-12-06,
 * CHANGELOG-journal-legacy-payment-schema.md.
 *
 * Production: «שגיאה: Error: financial_journal_corrupt» on «שלב הבא: שיחת היכרות» for a
 * lead. PAYMENTS_HEADERS gained 'balanceDueDate' on 2026-12-02; every renewal journal row
 * written before that stores a payment WITHOUT it, so re-canonicalizing the stored intent
 * no longer matched and the whole journal read as corrupt — blocking every save.
 *
 * REAL apps-script/Code.gs (sandbox). Synthetic data only. */

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sandbox } = require('../test-support/apps-script-sandbox');

const plain = (x) => JSON.parse(JSON.stringify(x));
const TODAY = '2026-12-03';
const CLIENT = { id: 'c1', name: 'מטופל יומן', phone: '0500000071', status: 'פעיל', serviceType: 'פרטני', pricePerSession: 3000,
  billingType: 'monthly', billingDay: 5, nextBillingDate: '2026-12-05', startDate: '2026-10-05', paymentDate: '2026-11-05' };
const LEAD = { id: 'L1', name: 'ליד בדיקה', phone: '0500000072', stage: 'lead' };

function box() {
  const sb = sandbox([Object.assign({}, LEAD)], [Object.assign({}, CLIENT)]);
  sb.ctx._todayISODate = () => TODAY;
  sb.seed('Payments', plain(sb.ctx.PAYMENTS_HEADERS), []);
  const st = sb.post({ action: 'getRenewalState', user: 'אורן', moneyScope: 'full', clientId: 'c1' });
  sb.opId = 'renew-legacy-schema-01';
  sb.reserve = () => sb.post({ action: 'reserveRenewal', user: 'אורן', moneyScope: 'full', opId: sb.opId, clientId: 'c1',
    snapshot: st.snapshot, cycleDate: st.cycleDate, coverageIntent: 'ordinary',
    patch: { pricePerSession: '3000', paymentDate: TODAY, nextBillingDate: '2027-01-03' },
    payment: { id: st.paymentId, clientId: 'c1', clientName: 'מטופל יומן', billingType: 'monthly', dueDate: '2026-12-05', amountDue: '3000',
      amountPaid: '3000', status: 'paid', paymentDate: TODAY, method: '', notes: '', bundleSize: '', sessionsUsed: '',
      coverageStart: TODAY, coverageEnd: '2027-01-02', balanceDueDate: '' } });
  sb.apply = () => sb.post({ action: 'applyRenewal', user: 'אורן', moneyScope: 'full', opId: sb.opId });
  sb.ack = () => sb.post({ action: 'acknowledgeRenewal', user: 'אורן', moneyScope: 'full', opId: sb.opId });
  sb.saveLead = (stage) => sb.post({ action: 'saveAll', user: 'ורד', moneyScope: 'full',
    leads: [Object.assign({}, sb.rows('Leads')[0], { stage })], clients: [] });
  // Rewrite the stored intent of journal row 1 — simulates a row written under an older schema
  sb.editIntent = (fn) => {
    const g = sb.sheets.FinancialOps.grid, c = g[0].indexOf('intent');
    const it = JSON.parse(g[1][c]); fn(it); g[1][c] = JSON.stringify(it);
  };
  return sb;
}
const dropBalance = (it) => { delete it.payment.balanceDueDate; if (it.prior) it.prior = it.prior.slice(0, -1); };

test('a closed renewal written before balanceDueDate existed no longer blocks a lead save (the production failure)', () => {
  const sb = box();
  assert.equal(sb.reserve().ok, true); assert.equal(sb.apply().ok, true); assert.equal(sb.ack().ok, true);
  sb.editIntent(dropBalance);
  const r = sb.saveLead('intro_call');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(sb.rows('Leads')[0].stage, 'intro_call');
  assert.equal(sb.isLocked(), false);
});

test('an OPEN renewal written before balanceDueDate existed still applies, writes the column empty, and keeps the client guarded', () => {
  const sb = box();
  assert.equal(sb.reserve().ok, true);
  sb.editIntent(dropBalance);
  // still pending for c1 → his money writes stay blocked, other saves proceed
  assert.equal(sb.saveLead('intro_call').ok, true);
  const a = sb.apply();
  assert.equal(a.ok, true, JSON.stringify(a));
  const pays = sb.rows('Payments');
  assert.equal(pays.length, 1);
  assert.equal(String(pays[0].balanceDueDate), '', 'the appended column is written empty, never "undefined"');
  assert.equal(String(pays[0].amountPaid), '3000');
  assert.equal(sb.ack().ok, true);
  assert.equal(sb.saveLead('lead').ok, true);
});

test('integrity is not weakened: tampered or malformed legacy rows still fail closed', () => {
  const cases = {
    'payment columns cut below the journal-era schema': (it) => {
      const keep = Object.keys(it.payment).slice(0, 10); const p = {}; keep.forEach((k) => { p[k] = it.payment[k]; }); it.payment = p;
    },
    'payment columns out of order': (it) => {
      const p = {}; Object.keys(it.payment).reverse().forEach((k) => { p[k] = it.payment[k]; }); it.payment = p;
    },
    'an unknown payment column': (it) => { it.payment.extra = 'x'; },
    // an OPEN op is re-validated against its client and amount (a closed one's record is the Payments row)
    'OPEN legacy op with an edited amount': (it) => { delete it.payment.balanceDueDate; it.payment.amountPaid = '1'; },
  };
  for (const [name, fn] of Object.entries(cases)) {
    const sb = box();
    assert.equal(sb.reserve().ok, true);
    if (!name.startsWith('OPEN')) { assert.equal(sb.apply().ok, true); assert.equal(sb.ack().ok, true); }
    sb.editIntent(fn);
    const r = sb.saveLead('intro_call');
    assert.equal(r.ok, false, name);
    assert.match(String(r.error), /financial_journal_corrupt/, name);
    assert.equal(sb.rows('Leads')[0].stage, 'lead', name + ': nothing written');
  }
});

test('a fresh renewal still canonicalizes with today\'s full payment schema', () => {
  const sb = box();
  assert.equal(sb.reserve().ok, true);
  const g = sb.sheets.FinancialOps.grid;
  const it = JSON.parse(g[1][g[0].indexOf('intent')]);
  assert.deepEqual(Object.keys(it.payment), plain(sb.ctx.PAYMENTS_HEADERS));
});
