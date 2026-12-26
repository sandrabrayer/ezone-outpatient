'use strict';

/* Server-side money scope (OP-CRM-3A, CHANGELOG-crm-money-scope.md).
 *
 * Business decision (CRM spec §2, recorded in docs/crm/OUTPATIENT-STAGE0.md):
 * דנה is OPERATIONAL — every lead / client / meeting / task / continuation
 * action, but NO financial information from the server: prices, payments,
 * collection amounts, debts, balances, revenue, therapist pay, bank details,
 * exports. ורד keeps everything (incl. pricing, gated separately by
 * CATALOG_ADMIN_USERS); אורן keeps his current authorized functionality.
 *
 * The scope is decided ONLY from the session name the Node proxy read out of
 * the signed cookie (never from a browser field) and it FAILS CLOSED: an
 * unknown, blank or retired name is operational (no money). Pure: no I/O. */

const { SESSION_USERS, CONTROLLER_USERS } = require('./users');

/* Names whose sessions never receive or write money. דנה left 2026-12-26 (CHANGELOG-retire-user-dana.md);
 * a retired name is 'ops' anyway (scopeOf fails closed). */
// גלית appended 2026-12-15 (CHANGELOG-add-user-galit.md) — no money, like דנה.
// אוסנת appended 2026-12-22 (CHANGELOG-lead-meeting-report.md) — no money.
const OPS_USERS = Object.freeze(['גלית', 'אוסנת']);

const SCOPE_FULL = 'full';
const SCOPE_OPS = 'ops';
/* 2026-12-01 (CHANGELOG-collections-roles-verification.md): a payment CONTROLLER (אורטל, שלומית). Not a
 * wider or narrower money scope — an ALLOW-LIST: the session may make only the calls named in
 * CONTROLLER_GET_ACTIONS / CONTROLLER_POST_ACTIONS (server.js controllerGate refuses everything else).
 * Every older check compares against SCOPE_FULL or SCOPE_OPS, so the checks that grant money must test
 * `=== SCOPE_FULL` — a controller is never 'full'. */
const SCOPE_CONTROLLER = 'controller';

function scopeOf(user) {
  const u = String(user == null ? '' : user).trim();
  if (!u || SESSION_USERS.indexOf(u) < 0) return SCOPE_OPS; // fail closed
  if (CONTROLLER_USERS.indexOf(u) >= 0) return SCOPE_CONTROLLER;
  return OPS_USERS.indexOf(u) >= 0 ? SCOPE_OPS : SCOPE_FULL;
}
function moneyAllowed(user) { return scopeOf(user) === SCOPE_FULL; }
function isController(user) { return scopeOf(user) === SCOPE_CONTROLLER; }

/* The ONLY /api/sheets actions a controller session may call (payment verification). */
const CONTROLLER_GET_ACTIONS = Object.freeze(['getPaymentVerifications']);
const CONTROLLER_POST_ACTIONS = Object.freeze(['verifyPayment', 'flagPayment']);
/* The ONLY other /api paths a controller session may reach: who am I, the sign-in names, sign in / out. */
const CONTROLLER_API_PATHS = Object.freeze(['/me', '/users', '/verify-pin', '/logout', '/version']);
function controllerActionAllowed(method, action) {
  // ALLOW-list: the action must be a plain string. A non-string (an array such as ['verifyPayment']
  // would stringify to an allowed name) is refused — never coerced into a permission.
  if (typeof action !== 'string') return false;
  const a = action;
  const m = String(method).toUpperCase();
  if (m === 'GET') return CONTROLLER_GET_ACTIONS.indexOf(a) >= 0;
  if (m === 'POST') return CONTROLLER_POST_ACTIONS.indexOf(a) >= 0;
  return false;
}
/* Actions ONLY a controller may call: reporting a payment and confirming it are never the same session. */
function isControllerOnlyAction(action) {
  return CONTROLLER_POST_ACTIONS.indexOf(String(action == null ? '' : action)) >= 0;
}

/* /api/sheets actions an operational session may not call at all. GET and
 * POST are listed separately because a few names exist on both verbs. */
const MONEY_GET_ACTIONS = Object.freeze([
  'getPayments', 'getCharges', 'getCredits', 'getSessionLog', 'getSettings',
  'getRenewalState', 'getExtraChargeState', 'reserveRenewal', 'applyRenewal',
  'getDebtStatus', 'getWinbackSource', 'scanClientColumns',
  // 2026-11-11 (APPENDED): the single-session catalog with its prices (טיפול חד פעמי)
  'getOneTimeServices',
  // 2026-12-01 (APPENDED): reported payments and their verification state (amounts)
  'getPaymentVerifications'
]);
const MONEY_POST_ACTIONS = Object.freeze([
  'savePayment', 'updatePayment', 'removePayment', 'removePaymentsForClient',
  'saveCharge', 'updateCharge', 'removeCharge', 'removeChargesForClient',
  'saveCredit', 'savePaymentAmountOverride', 'markForwarded', 'correctSessionOutcome',
  'saveSettings', 'repairStaleNextBilling', 'mergeClients',
  'reserveRenewal', 'applyRenewal', 'cancelRenewal', 'acknowledgeRenewal', 'resolveRenewalReview',
  'reserveExtraCharge', 'applyExtraCharge', 'acknowledgeExtraCharge', 'cancelExtraCharge', 'resolveExtraChargeReview',
  'getPayments', 'getCharges', 'getCredits', 'getSessionLog', 'getSettings', 'getRenewalState', 'getExtraChargeState',
  // 2026-11-11 (APPENDED): one-time sessions (טיפול חד פעמי) create a priced charge and write therapist pay
  'createOneTimeSession', 'updateOneTimeSession', 'cancelOneTimeSession', 'markOneTimeSession',
  // 2026-12-02 (APPENDED): moves a card's billing date past an already-paid cycle
  'advancePaidCycle'
]);
function isMoneyAction(method, action) {
  const a = String(action == null ? '' : action);
  return (String(method).toUpperCase() === 'GET' ? MONEY_GET_ACTIONS : MONEY_POST_ACTIONS).indexOf(a) >= 0;
}

/* Keys that carry money on ANY row/object the proxy returns to an operational
 * session (deep). Clients: price, billing arrangement, payment state, credits,
 * overrides, payment link. Leads: price. Sessions/payouts: pay and value.
 * Cross-app/debt: amounts. Mirrored by OPS_MONEY_KEYS in apps-script/Code.gs
 * (saveAll preservation). Append-only. */
const MONEY_KEYS = Object.freeze([
  'pricePerSession', 'billingType', 'billingDay', 'bundleSize', 'bundlePrice', 'bundlePaid',
  'paymentStatus', 'paymentDate', 'nextBillingDate', 'creditsOwed', 'paymentAmountOverrides', 'paymentLink',
  'therapistPay', 'clientSessionValue', 'amountDue', 'amountPaid', 'amount', 'rate',
  'amountOwed', 'debtStatus', 'price', 'bankName', 'bankBranch', 'bankAccount', 'bankHolder',
  // 2026-11-04 (APPENDED): the client's billing arrangement (package / per_session)
  'billingMode'
]);
const MONEY_KEY_SET = new Set(MONEY_KEYS);

/* Deep copy with every money key removed (objects and arrays, any depth).
 * Keys named in `keep` survive at the TOP level only (e.g. `ok`, `error`). */
function stripMoney(value) {
  if (Array.isArray(value)) return value.map(stripMoney);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  Object.keys(value).forEach((k) => {
    if (MONEY_KEY_SET.has(k)) return;
    out[k] = stripMoney(value[k]);
  });
  return out;
}

/* Static files an operational session may not download (price / pay
 * constants). treatment-map.js carries the client PRICE TABLE (per-session and
 * per-month amounts incl. VAT) next to the clinical->billing map, so it is
 * refused too; its only consumer is the session modal (payouts), which an
 * operational session never opens. Append-only. */
const MONEY_STATIC = Object.freeze(['therapist-pay.js', 'treatment-map.js']);

module.exports = {
  OPS_USERS, SCOPE_FULL, SCOPE_OPS, SCOPE_CONTROLLER, scopeOf, moneyAllowed, isController,
  CONTROLLER_GET_ACTIONS, CONTROLLER_POST_ACTIONS, CONTROLLER_API_PATHS, controllerActionAllowed, isControllerOnlyAction,
  MONEY_GET_ACTIONS, MONEY_POST_ACTIONS, isMoneyAction,
  MONEY_KEYS, stripMoney, MONEY_STATIC
};
