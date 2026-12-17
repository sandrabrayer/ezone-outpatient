'use strict';

/**
 * finance-income.js — outpatient income per month and per branch, for EZONE FINANCE
 * (CHANGELOG-finance-income-feed.md). Pure: no network, no clock (the caller passes "today").
 *
 * NO SECOND ENGINE. The figures are public/monthly-revenue.js `buildMonthlyRevenue`, the same module the
 * «הכנסות חודשיות» tab runs, fed the way public/app.js feeds it. This file only does what app.js does
 * around it, on the server:
 *   - the sheet rows → the fields the module reads (app.js normalizeClientFromSheet /
 *     normalizePaymentFromSheet, only those fields);
 *   - a client with no stored nextBillingDate gets one derived from its latest paid base cycle
 *     (app.js deriveNextBillingDates / nextCycleDueDateAfter / nextCycleDueDate);
 *   - the manual «סכום גבייה» override layer (app.js effectivePaymentAmount).
 * test/finance-income.test.js pins each port against the app.js text it copies.
 *
 * OUTPUT: totals only, per month × location, VAT-INCLUSIVE as stored. No patient name, id, phone, row or
 * free text ever leaves: the answer is built from the module's per-location buckets.
 */
const MR = require('../public/monthly-revenue');

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const MAX_MONTHS = 36;
const PAYMENT_STATUS_ALIASES = { 'שולם': 'paid', paid: 'paid', 'שולם חלקית': 'partial', partial: 'partial', 'לא שולם': 'unpaid', unpaid: 'unpaid' };

function str(v) { return String(v == null ? '' : v).trim(); }
function toNum(v) {
  if (v === '' || v === null || v === undefined) return 0;
  const n = Number(v);
  return isFinite(n) ? n : 0;
}
function fmtDate(v) {
  if (!v) return '';
  let s = String(v);
  if (s.indexOf('T') !== -1) s = s.split('T')[0];
  return s;
}
function normalizePaymentStatus(v) {
  const s = String(v == null ? '' : v).trim();
  return PAYMENT_STATUS_ALIASES[s] || PAYMENT_STATUS_ALIASES[s.toLowerCase()] || 'unpaid';
}
function parseAmountOverrides(v) {
  if (v == null || v === '') return {};
  if (typeof v === 'object') return Array.isArray(v) ? {} : v;
  try {
    const o = JSON.parse(String(v));
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (_) { return {}; }
}

/** The client fields the revenue module and the anchor derivation read (app.js normalizeClientFromSheet). */
function normalizeClient(row) {
  const r = row || {};
  return {
    id: str(r.id),
    location: r.location || '',
    status: r.status || 'פעיל',
    startDate: fmtDate(r.startDate),
    exitDate: fmtDate(r.exitDate),
    pricePerSession: toNum(r.pricePerSession),
    billingDay: r.billingDay === '' || r.billingDay == null ? '' : toNum(r.billingDay),
    paymentDate: fmtDate(r.paymentDate),
    nextBillingDate: fmtDate(r.nextBillingDate),
    packageChangeDate: fmtDate(r.packageChangeDate),
    paymentAmountOverrides: parseAmountOverrides(r.paymentAmountOverrides)
  };
}
/** app.js normalizePaymentFromSheet, the fields the module reads. */
function normalizePayment(row) {
  const r = row || {};
  return {
    id: r.id || '',
    clientId: r.clientId || '',
    billingType: (r.billingType || 'monthly').toString().toLowerCase(),
    dueDate: fmtDate(r.dueDate),
    amountDue: toNum(r.amountDue),
    amountPaid: toNum(r.amountPaid),
    status: normalizePaymentStatus(r.status),
    paymentDate: fmtDate(r.paymentDate),
    coverageStart: fmtDate(r.coverageStart),
    coverageEnd: fmtDate(r.coverageEnd)
  };
}

// ---- the derived billing anchor (app.js) ----
function dayOfMonth(iso) {
  if (!iso) return null;
  const parts = String(iso).slice(0, 10).split('-');
  if (parts.length < 3) return null;
  const d = parseInt(parts[2], 10);
  return isFinite(d) ? d : null;
}
function clampedCycleIso(y, m, day) {
  const last = new Date(y, m, 0).getDate();
  const d = day > last ? last : day;
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}
function addMonth(isoDate) {
  if (!isoDate) return '';
  const d = new Date(isoDate);
  if (isNaN(d)) return '';
  const origDay = d.getDate();
  d.setMonth(d.getMonth() + 1);
  if (d.getDate() !== origDay) d.setDate(0);
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function nextCycleDueDate(c, fromIso) {
  let bd = null;
  const raw = c && c.billingDay;
  if (raw !== '' && raw != null && isFinite(Number(raw)) && Number(raw) >= 1) bd = Math.floor(Number(raw));
  if (!bd) {
    const d = dayOfMonth(c && c.startDate);
    if (d && d >= 1) bd = d;
  }
  if (!bd) return '';
  const t = String(fromIso || '').slice(0, 10).split('-');
  let y = parseInt(t[0], 10);
  let m = parseInt(t[1], 10);
  if (!isFinite(y) || !isFinite(m)) return '';
  let candidate = clampedCycleIso(y, m, bd);
  if (candidate < fromIso) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    candidate = clampedCycleIso(y, m, bd);
  }
  return candidate;
}
function nextCycleDueDateAfter(c, cycleDueIso) {
  const due = fmtDate(cycleDueIso);
  const p = due.split('-');
  if (p.length < 3) return '';
  let y = parseInt(p[0], 10);
  let m = parseInt(p[1], 10);
  if (!isFinite(y) || !isFinite(m)) return '';
  m += 1;
  if (m > 12) { m = 1; y += 1; }
  return nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01') || addMonth(due);
}
function isBasePaymentId(id) { return !/::chg-([^:]+)::/.test(String(id || '')); }
function deriveNextBillingDates(clients, payments) {
  clients.forEach((c) => {
    if (!c || c.nextBillingDate) return;
    let latest = '';
    payments.forEach((p) => {
      if (!p || p.clientId !== c.id || p.status !== 'paid') return;
      if (!isBasePaymentId(p.id)) return;
      const anchor = p.dueDate || p.paymentDate || '';
      if (anchor && anchor > latest) latest = anchor;
    });
    if (latest) c.nextBillingDate = nextCycleDueDateAfter(c, latest);
  });
}

function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

/**
 * buildIncome({ clients, payments, credits, months, today }) → { months, records }:
 * one record per month × location with money in it:
 *   { month, location, received, billedUnpaid, projected, unbilledPast, overdue, credits }  — shekels, VAT-inclusive
 * overdue = billed_unpaid rows whose due date is before today + unbilled_past: money that should
 * already be in and is not (Finance's overdue deduction). It is part of billedUnpaid + unbilledPast,
 * never an extra amount.
 * Raw sheet rows in; nothing personal out. Throws on a bad month list.
 */
function buildIncome(opts) {
  const o = opts || {};
  const months = Array.isArray(o.months) ? o.months : [];
  if (!months.length || months.length > MAX_MONTHS || !months.every((m) => MONTH_RE.test(m))) throw new Error('bad_months');
  const clients = (Array.isArray(o.clients) ? o.clients : []).map(normalizeClient).filter((c) => c.id);
  const payments = (Array.isArray(o.payments) ? o.payments : []).map(normalizePayment).filter((p) => !!p.id);
  const credits = Array.isArray(o.credits) ? o.credits : [];
  deriveNextBillingDates(clients, payments);
  const byId = {};
  clients.forEach((c) => { byId[c.id] = c; });
  const amountDueFor = (payment, computed) => {
    const c = payment && payment.clientId ? byId[payment.clientId] : null;
    const v = c && c.paymentAmountOverrides ? c.paymentAmountOverrides[payment.id] : null;
    if (v != null && v !== '') { const n = toNum(v); if (isFinite(n)) return n; }
    return computed != null ? computed : toNum(payment && payment.amountDue);
  };
  const todayIso = /^\d{4}-\d{2}-\d{2}$/.test(String(o.today || '')) ? String(o.today) : new Date().toISOString().slice(0, 10);
  const records = [];
  for (const month of months) {
    const model = MR.buildMonthlyRevenue({ month, clients, payments, credits, today: o.today, amountDueFor });
    if (!model) throw new Error('bad_months');
    const kind = {};
    for (const r of model.expected.rows) {
      const k = (r.location || MR.NO_LOCATION || 'ללא סניף') + '|' + r.kind;
      kind[k] = round2((kind[k] || 0) + r.amountInMonth);
      const late = r.kind === 'unbilled_past' || (r.kind === 'billed_unpaid' && String(r.dueDate || '') < todayIso);
      if (late) {
        const ok = (r.location || MR.NO_LOCATION || 'ללא סניף') + '|overdue';
        kind[ok] = round2((kind[ok] || 0) + r.amountInMonth);
      }
    }
    for (const b of model.byLocation) {
      const loc = String(b.location);
      records.push({
        month, location: loc,
        received: round2(b.received.inclVat),
        billedUnpaid: kind[loc + '|billed_unpaid'] || 0,
        projected: kind[loc + '|projected'] || 0,
        unbilledPast: kind[loc + '|unbilled_past'] || 0,
        overdue: kind[loc + '|overdue'] || 0,
        credits: round2(b.credits.inclVat)
      });
    }
  }
  return { months: months.slice(), records };
}

/** monthsThrough(firstMonth, today) → 'YYYY-MM' from firstMonth through the month after today's. */
function monthsThrough(firstMonth, todayIso) {
  if (!MONTH_RE.test(firstMonth) || !/^\d{4}-\d{2}-\d{2}$/.test(String(todayIso || ''))) throw new Error('bad_months');
  let y = Number(firstMonth.slice(0, 4)), m = Number(firstMonth.slice(5, 7));
  const end = new Date(Date.UTC(Number(todayIso.slice(0, 4)), Number(todayIso.slice(5, 7)), 1));
  const endKey = end.toISOString().slice(0, 7);
  const out = [];
  for (let guard = 0; guard < MAX_MONTHS; guard++) {
    const key = y + '-' + String(m).padStart(2, '0');
    out.push(key);
    if (key >= endKey) break;
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

module.exports = { buildIncome, monthsThrough, normalizeClient, normalizePayment, deriveNextBillingDates, nextCycleDueDate, nextCycleDueDateAfter, MAX_MONTHS };
