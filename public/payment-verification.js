/* Payment verification — «אימות תשלומים» (2026-12-01, CHANGELOG-collections-roles-verification.md).
 *
 * The collections owner records a payment («דווח»); accounting (אורטל / שלומית) confirms that the
 * money reached the bank («אומת») or sends it back with a reason («לבירור»). The STATE of every
 * payment is decided by the source (apps-script/Code.gs _getPaymentVerifications) — this file only
 * groups, sorts, totals and words the answer for the two screens that show it:
 *   - the controllers' «אימות תשלומים» page (their whole app);
 *   - the read-only «ממתין לאימות» panel in «גבייה» for a full session.
 *
 * PURE: no DOM, no fetch, no clock. Stable English keys; Hebrew at render time only.
 * UMD so node --test exercises it directly. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.PaymentVerification = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  var STATES = ['reported', 'flagged', 'verified'];
  var STATE_HE = { reported: 'ממתין לאימות', flagged: 'לבירור', verified: 'אומת' };
  var REASON_MIN = 2, REASON_MAX = 300;

  function s(v) { return String(v == null ? '' : v).trim(); }
  function isoDay(v) { var t = s(v); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : ''; }
  function fmtDate(iso) { var t = isoDay(iso); return t ? t.slice(8, 10) + '/' + t.slice(5, 7) + '/' + t.slice(0, 4) : ''; }
  function num(v) { var n = Number(v); return isFinite(n) ? n : 0; }
  function agorot(v) { return Math.round(num(v) * 100); }
  function stateLabel(k) { return Object.prototype.hasOwnProperty.call(STATE_HE, k) ? STATE_HE[k] : ''; }

  /* One clean row per payment the source listed; anything without an id or a known state is dropped
   * (never shown as «ממתין» by guess). */
  function normalize(items) {
    if (!Array.isArray(items)) return [];
    var out = [], seen = {};
    items.forEach(function (it) {
      if (!it || typeof it !== 'object') return;
      var id = s(it.paymentId), state = s(it.state);
      if (!id || STATES.indexOf(state) < 0 || seen[id]) return;
      seen[id] = true;
      out.push({
        paymentId: id, clientId: s(it.clientId), clientName: s(it.clientName), dueDate: isoDay(it.dueDate), paymentDate: isoDay(it.paymentDate),
        coverageStart: isoDay(it.coverageStart), coverageEnd: isoDay(it.coverageEnd), amountDue: num(it.amountDue), amountPaid: num(it.amountPaid),
        status: s(it.status), method: s(it.method), notes: s(it.notes), state: state, by: s(it.by), at: s(it.at), reason: s(it.reason)
      });
    });
    return out;
  }
  function byOldest(a, b) {
    var x = a.paymentDate || a.dueDate, y = b.paymentDate || b.dueDate;
    return x < y ? -1 : x > y ? 1 : (a.paymentId < b.paymentId ? -1 : a.paymentId > b.paymentId ? 1 : 0);
  }
  function byNewestDecision(a, b) { return a.at > b.at ? -1 : a.at < b.at ? 1 : byOldest(a, b); }

  /* { reported:[oldest first], flagged:[oldest first], verified:[newest decision first], totals } */
  function group(items) {
    var rows = normalize(items);
    var g = { reported: [], flagged: [], verified: [] };
    rows.forEach(function (r) { g[r.state].push(r); });
    g.reported.sort(byOldest); g.flagged.sort(byOldest); g.verified.sort(byNewestDecision);
    var sum = function (list) { var t = 0; list.forEach(function (r) { t += agorot(r.amountPaid); }); return t / 100; };
    g.totals = {
      reported: { count: g.reported.length, amount: sum(g.reported) },
      flagged: { count: g.flagged.length, amount: sum(g.flagged) },
      verified: { count: g.verified.length, amount: sum(g.verified) }
    };
    return g;
  }

  /* «01/12/2026 – 31/12/2026» when the row records its coverage, else the cycle's due date. */
  function periodText(r) {
    if (!r) return '';
    if (r.coverageStart && r.coverageEnd) return fmtDate(r.coverageStart) + ' – ' + fmtDate(r.coverageEnd);
    return r.dueDate ? 'מחזור ' + fmtDate(r.dueDate) : '';
  }
  /* Days a reported payment has been waiting (by its payment date); null when unknown. */
  function waitingDays(r, today) {
    var d = isoDay(r && (r.paymentDate || r.dueDate)), t = isoDay(today);
    if (!d || !t) return null;
    var n = Math.round((Date.parse(t + 'T00:00:00Z') - Date.parse(d + 'T00:00:00Z')) / 86400000);
    return isNaN(n) ? null : Math.max(0, n);
  }
  /* '' when the reason may be sent, else the Hebrew message for the field. */
  function reasonError(v) {
    var t = s(v);
    if (t.length < REASON_MIN) return 'יש לכתוב מה נמצא בבדיקה';
    if (t.length > REASON_MAX) return 'עד ' + REASON_MAX + ' תווים';
    return '';
  }
  var ERROR_HE = {
    forbidden_user: 'רק הנהלת חשבונות מאמתת תשלומים',
    controller_only_action: 'רק הנהלת חשבונות מאמתת תשלומים',
    payment_changed: 'התשלום עודכן מאז שהמסך נטען — הרשימה רועננה, יש לבדוק שוב',
    not_found: 'התשלום לא נמצא — הרשימה רועננה',
    not_paid: 'לא רשום סכום ששולם בתשלום הזה',
    not_required: 'תשלום שנרשם לפני תחילת האימות — אין צורך לאמת',
    ambiguous_payment: 'נמצאו שתי רשומות עם אותו מזהה — יש לפנות לסנדרה',
    missing_reason: 'יש לכתוב מה נמצא בבדיקה',
    busy: 'המערכת עסוקה, נסו שוב בעוד רגע',
    recovery_pending: 'המערכת בעדכון, נסו שוב בעוד מספר דקות'
  };
  function errorText(code) {
    var k = s(code);
    return Object.prototype.hasOwnProperty.call(ERROR_HE, k) ? ERROR_HE[k] : 'הפעולה לא נשמרה — נסו שוב';
  }

  return {
    STATES: STATES.slice(), STATE_HE: Object.assign({}, STATE_HE), REASON_MIN: REASON_MIN, REASON_MAX: REASON_MAX,
    normalize: normalize, group: group, stateLabel: stateLabel, periodText: periodText, waitingDays: waitingDays,
    reasonError: reasonError, errorText: errorText, fmtDate: fmtDate, agorot: agorot
  };
}));
