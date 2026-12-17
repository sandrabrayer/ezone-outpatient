'use strict';

/* ===== EZONE FINANCE income feed (READ-ONLY) — CHANGELOG-finance-income-feed.md =====
 * POST /api/finance-feed  { kind: 'income' }  with  Authorization: Bearer <FINANCE_INCOME_SECRET>.
 * Server to server only: no session, no cookie. Its OWN secret (>= 32 characters), never the PIN, the
 * session key, OUTPATIENT_PROXY_SECRET or another app's credential. Fail closed: unset → 503
 * not_configured; wrong or missing → 401, nothing read. The answer is TOTALS per month × location from the
 * same engine as «הכנסות חודשיות» (lib/finance-income.js): no name, id, phone or row. One read at a time;
 * upstream text never passes on; nothing about the money is logged. The source is read with the server's
 * own proxy secret, through the same Apps Script actions the session-gated /api/sheets proxy uses. */
const crypto = require('crypto');
const { sourceAuthConfigured } = require('./source-auth');
const moneyScope = require('./money-scope');
const FI = require('./finance-income');

const FIRST_MONTH = '2026-01';
const READ_TIMEOUT_MS = 60000;

function bearerMatches(req, secret) {
  const h = String((req.headers && req.headers.authorization) || '');
  if (!h.startsWith('Bearer ')) return false;
  const a = crypto.createHash('sha256').update(h.slice(7)).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}
function israelToday() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

function createHandler(cfg) {
  const secret = String(cfg.secret || '').trim();
  const sheetsUrl = cfg.sheetsUrl || '', proxySecret = cfg.proxySecret || '';
  const doFetch = cfg.fetch;
  const today = cfg.today || israelToday;
  let busy = false;

  async function read(action) {
    const url = sheetsUrl + (sheetsUrl.includes('?') ? '&' : '?')
      + 'action=' + encodeURIComponent(action)
      + '&proxySecret=' + encodeURIComponent(proxySecret)
      + '&moneyScope=' + encodeURIComponent(moneyScope.SCOPE_FULL);
    const r = await doFetch(url, { redirect: 'follow', signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    let data;
    try { data = JSON.parse(await r.text()); } catch (_) { throw new Error('upstream_unavailable'); }
    if (!r.ok || !data || data.ok === false) throw new Error('upstream_unavailable');
    return data;
  }

  return async function financeFeed(req, res) {
    res.set('Cache-Control', 'no-store');
    if (!sourceAuthConfigured(secret) || !sheetsUrl || !proxySecret) return res.status(503).json({ ok: false, error: 'not_configured' });
    if (!bearerMatches(req, secret)) return res.status(401).json({ ok: false, error: 'unauthorized' });
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 1 || body.kind !== 'income') {
      return res.status(400).json({ ok: false, error: 'bad_request' });
    }
    if (busy) return res.status(429).json({ ok: false, error: 'busy' });
    busy = true;
    try {
      const [data, pays, creds] = await Promise.all([read('getData'), read('getPayments'), read('getCredits')]);
      const refunds = creds.credits;
      if (!Array.isArray(data.clients) || !Array.isArray(pays.payments) || !Array.isArray(refunds)) throw new Error('upstream_unavailable');
      const day = today();
      const out = FI.buildIncome({ clients: data.clients, payments: pays.payments, credits: refunds, months: FI.monthsThrough(FIRST_MONTH, day), today: day });
      return res.json({ ok: true, kind: 'income', schemaVersion: 1, vatInclusive: true, currency: 'ILS', asOf: day,
        months: out.months, count: out.records.length, records: out.records });
    } catch (_) {
      console.warn('[finance-feed] read failed');
      return res.status(502).json({ ok: false, error: 'upstream_unavailable' });
    } finally {
      busy = false;
    }
  };
}

module.exports = { createHandler, bearerMatches, FIRST_MONTH };
