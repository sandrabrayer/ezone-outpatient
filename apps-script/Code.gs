/**
 * E-ZONE Outpatient — Apps Script backend
 *
 * Setup:
 *  1. Create a new Google Sheet named "E-ZONE Outpatient".
 *  2. Extensions → Apps Script → paste this file as Code.gs.
 *  3. Deploy → New deployment → Web app
 *       - Execute as: Me
 *       - Who has access: Anyone (with link)
 *  4. Copy the /exec URL and set it as SHEETS_URL in the Node server env.
 */

var LEADS_HEADERS = [
  'id', 'name', 'phone', 'serviceType', 'location', 'note',
  'stage', 'sessionsPerWeek', 'pricePerSession', 'startDate', 'created', 'introDateTime',
  'house_of_origin',
  'not_relevant_reason',
  'not_relevant_note',
  // APPEND-ONLY (משוייך ל / assigned-to): staff member the lead is assigned to
  // (the lib/users.js SESSION_USERS names: ורד / שירן / יעל / ירדן). Other
  // staff besides Vered now enter leads. Appended at the very END so every
  // earlier column keeps its position (_readAll/_writeAll
  // map positionally; _ensureSheet does not migrate). Follows the lead onto the
  // client on conversion. Old rows read back blank.
  'assignedTo',
  // APPEND-ONLY who/when stamps (session-who-when PR, port of Dashboard PR
  // #113). SERVER-OWNED: _saveAll stamps a lead whose non-meta columns
  // changed (or a new lead) with the server clock + the proxy-injected
  // session user, and carries the existing sheet stamps for an unchanged
  // echo — payload stamps are never trusted. Text-forced so the ISO stamp is
  // never Date-coerced. Old rows read back blank until first edited.
  'updatedAt', 'updatedBy',
  // APPEND-ONLY (בית מועדף): the preferred house the createLead handoff carried
  // (validated against PREFERRED_HOUSES, blank = none). Set ONLY by createLead;
  // _saveAll carries the on-sheet value for existing leads, so a browser
  // snapshot can never change or blank it. Follows the lead onto the client on
  // activation. Old rows read back blank.
  'preferredHouse',
  // APPEND-ONLY (איש קשר / contact person, 2026-11-21, CHANGELOG-lead-contact-person.md):
  // who called on behalf of the patient — a name, a phone and the relation to the
  // patient. All three OPTIONAL and browser-owned (the lead form). contactPhone is
  // a PHONE_COLUMNS member (text-forced, leading zero kept) but it is NEVER a
  // cross-app match key: CROSS_APP_PHONE_SOURCES is untouched, the patient is
  // matched by `phone` only. _saveAll validates every write (LEAD_CONTACT_COLUMNS)
  // and keeps the on-sheet value when a tab loaded before these columns existed
  // saves a lead without them. Old rows read back blank.
  'contactName', 'contactPhone', 'contactRelation',
  // APPEND-ONLY (one client ID, 2026-12-26, CHANGELOG-one-client-id.md): the Dashboard
  // identity of this person — see DASHBOARD_ID_COLUMNS. SERVER-OWNED. Old rows blank.
  'dashboardPatientId', 'dashboardPersonId', 'dashboardLeadId'
];

/* One client ID for the Dashboard and Outpatient (2026-12-26). The Dashboard mints the ids;
 * Outpatient only stores them, so both apps name the same person without comparing phones:
 *   dashboardPatientId — the Dashboard stay (Patients.id) the referral came from;
 *   dashboardPersonId  — the PERSON: the id of their first Dashboard stay, the same on every
 *                        later stay and on every Outpatient record;
 *   dashboardLeadId    — the Dashboard lead, for a referral of someone never hospitalized.
 * Set when a row is created (createLead / a new row in saveAll); a client takes them from its
 * lead. On an existing row saveAll always keeps the sheet's value. Blank = not known. An id is
 * never guessed from a name or a phone. The three columns are text-forced. */
var DASHBOARD_ID_COLUMNS = ['dashboardPatientId', 'dashboardPersonId', 'dashboardLeadId'];
var DASHBOARD_ID_TEXT_COLUMNS = { dashboardPatientId: true, dashboardPersonId: true, dashboardLeadId: true };
var DASHBOARD_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
function _dashboardIdOrBlank(v) {
  var t = typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
  return DASHBOARD_ID_RE.test(t) ? t : '';
}
/* { the three ids } of a row or a payload, each validated or blank. */
function _dashboardIds(row) {
  var out = {};
  DASHBOARD_ID_COLUMNS.forEach(function (c) { out[c] = _dashboardIdOrBlank(row && row[c]); });
  return out;
}
/* saveAll: an existing row keeps the sheet's ids; a new row takes the first source that has any. */
function _setDashboardIds(row, existing, sources) {
  var from = existing || null;
  for (var i = 0; !from && i < sources.length; i++) {
    var ids = _dashboardIds(sources[i]);
    if (DASHBOARD_ID_COLUMNS.some(function (c) { return ids[c]; })) from = ids;
  }
  DASHBOARD_ID_COLUMNS.forEach(function (c) { row[c] = from && from[c] != null ? from[c] : ''; });
}

/* Meta columns of the Leads sheet — identity + who/when audit, NOT content.
 * _leadDiffCols ignores them so an echoed stale stamp never reads as an edit. */
var LEADS_META_COLUMNS = ['id', 'updatedAt', 'updatedBy'];

/* Extra columns (source, notes, billingType, billingDay, bundleSize,
 * bundlePrice, sessionsUsed, bundlePaid) added after launch. _ensureSheet
 * non-destructively extends existing sheets on next read so no migration
 * is needed — old rows get blank values for the new columns and default
 * to billingType='monthly' on the client.
 *
 * `phone` is the patient's own number, carried from the lead on activation.
 * It is the durable home for the patient phone used by cross-app matching
 * (debt, stop-flow). It is appended LAST per the append-only rule: _readAll/
 * _writeAll map columns positionally to this array, so a new column may only be
 * added at the end — inserting it mid-array would shift every later column on
 * existing rows. Old rows get a blank `phone` until re-saved; the client
 * backfills it in memory from the originating lead. It is a PHONE_COLUMN, so it
 * gets the same Sheets leading-zero text-format/recovery as the other phones. */
var CLIENTS_HEADERS = [
  'id', 'name', 'serviceType', 'location', 'sessionsPerWeek',
  'pricePerSession', 'startDate', 'status', 'exitDate', 'fromLead',
  'source', 'notes', 'billingType', 'billingDay',
  'bundleSize', 'bundlePrice', 'sessionsUsed', 'bundlePaid',
  'house_of_origin',
  // RESERVED / DEAD (task 4.4): the אחראי concept (responsiblePerson + its
  // serviceScope role) was removed from the app. These two slots are kept ONLY
  // to preserve column positions — _readAll/_writeAll are positional and
  // _ensureSheet does not migrate data, so dropping mid-array headers would
  // shift/corrupt every column after this point (incl. the `phone` join key).
  // The app no longer reads or writes them; existing cells blank on next save.
  'responsiblePerson', 'serviceScope',
  'treatmentContactPhone', 'payerName', 'payerPhone', 'paymentLink',
  // `phone` is the durable canonical patient phone (a PHONE_COLUMN). It is the
  // join key used by cross-app matching (debt, stop-flow). Volta's live column
  // order is preserved EXACTLY through here — nothing before this point moves.
  'phone',
  // ── FROZEN PHYSICAL ORDER — verified against the LIVE Clients sheet 2026-07-06 ──
  // The four columns below occupy the physical positions the DEPLOYED
  // dashboard-hKjf9 script actually wrote (paymentStatus 27, paymentDate 28,
  // nextBillingDate 29, creditsOwed 30 — directly after `phone` at 26). PR #56's
  // "append-only" unification was append-only vs the *volta* header ARRAY but a
  // MID-ARRAY INSERT vs the *physically-deployed* sheet: it placed the volta-only
  // columns (clinicalTreatmentType/packageChangeDate/assignedTo) between phone and
  // this payment tail. Because _ensureSheet relabels the header row but never
  // migrates data, the deploy shifted every live paid/unpaid + date value under the
  // wrong header name and made _deriveClientServiceType throw on every save (it read
  // 'paid' as a clinical type). This order restores alignment WITH THE REAL SHEET —
  // no data move needed. APPEND-ONLY FROM HERE, verified against the sheet itself
  // (not merely the prior array). NEVER reorder or remove these; append only.
  //
  //   paymentStatus / paymentDate / nextBillingDate: persist the renewal anchor so
  //     the alert reads a stored nextBillingDate instead of falling back to
  //     startDate after every reload.
  //   creditsOwed: SERVER-MANAGED running monthly-credit balance — mutated only by
  //     recordSessionOutcome (therapist_cancelled -> +1; a happened session beyond
  //     the monthly quota auto-draws -1). _saveAll preserves it by id so a
  //     dashboard save never reverts it. Default 0.
  'paymentStatus', 'paymentDate', 'nextBillingDate', 'creditsOwed',
  // ── volta-only columns: physically UNWRITTEN on the live (dashboard-line) sheet,
  // so they append at the END with no migration. Old rows read them back blank
  // until the next save; no backfill.
  //   clinicalTreatmentType: clinical treatment type as recorded by the E-Zone
  //     Therapists app. When present on save, _deriveClientServiceType() runs it
  //     through the clinical→billing map and overwrites `serviceType` (clinical is
  //     the source of truth). Absent/empty -> serviceType left as-is (back-compat).
  //   packageChangeDate (שינוי חבילה): the date the patient's package was last
  //     changed. When present it becomes the billing RE-ANCHOR for the next renewal
  //     (גבייה הבאה = packageChangeDate + 1 month), taking precedence over
  //     paymentDate/startDate (see nextRenewalDueDate / renewalInfo / cycleEndDate).
  //   assignedTo (משוייך ל): staff member responsible for this patient, copied from
  //     the originating lead on conversion so the assignee follows the person.
  //   paymentAmountOverrides (סכום גבייה ידני): APPEND-ONLY, physically unwritten on
  //     the live sheet so it lands at the very END with no migration. A JSON map
  //     { "<paymentId>": <amount> } of MANUAL collection-amount corrections for this
  //     client's open-balance rows (גבייה). It is an override LAYER — the read side
  //     prefers it over the computed/billed amount, and it NEVER rewrites the package
  //     price or a charge source row. Written one cell at a time by
  //     _writePaymentAmountOverride (mirrors _writeCreditsOwed); preserved by id on
  //     _saveAll so a stale full-sheet save can't clobber a newer override. Old rows
  //     read back blank -> {}.
  'clinicalTreatmentType', 'packageChangeDate', 'assignedTo', 'paymentAmountOverrides',
  //   updatedAt / updatedBy (who/when stamping — session-who-when PR, port of
  //     Dashboard PR #113): APPEND-ONLY, physically unwritten on the live sheet so
  //     they land at the very END (positions 35-36) with no migration. SERVER-OWNED:
  //     updatedAt = ISO server time of the last write that CHANGED a non-meta
  //     column of this row; updatedBy = the session user the Railway proxy injects
  //     from the SIGNED cookie ('' for cross-app callers and legacy cookies).
  //     _saveAll stamps changed/new rows and carries the sheet's stamps for an
  //     unchanged echo (payload stamps are NEVER trusted); every single-cell
  //     Clients writer stamps its row via _stampClientRow. Text-forced (like the
  //     phone columns) so the ISO stamp is never Date-coerced. Old rows read back
  //     blank until first edited. PR 2 uses updatedAt for stale-save refusal.
  'updatedAt', 'updatedBy',
  //   plannedExitDate (תאריך סיום מתוכנן): APPEND-ONLY, physically unwritten on
  //     the live sheet so it lands at the very END (position 37) with no
  //     migration. The PLANNED discharge date ('yyyy-MM-dd' or blank) set from
  //     the edit-client modal — distinct from exitDate, which is the ACTUAL
  //     discharge date stamped by the exit modal. _saveAll validates it
  //     (_isoDateOrBlank) and carries the on-sheet value for a payload that
  //     omits the key (a tab still running a pre-column app.js), so an old
  //     client can never blank it. getTreatmentPlans projects it for ACTIVE
  //     clients only. Old rows read back blank.
  'plannedExitDate',
  //   preferredHouse (בית מועדף): APPEND-ONLY, physically unwritten on the live
  //     sheet so it lands at the very END (position 38) with no migration. One
  //     of PREFERRED_HOUSES (exact Hebrew label) or blank = none. Written one
  //     cell at a time by _writePreferredHouse (setPreferredHouse action, under
  //     the script lock); _saveAll carries the on-sheet value for every existing
  //     row (like paymentAmountOverrides) and only seeds a brand-new client from
  //     its validated payload value (the lead's createLead value on activation).
  //     Old rows read back blank.
  'preferredHouse',
  //   billingMode (אופן חיוב, 2026-11-04): APPEND-ONLY, physically unwritten on
  //     the live sheet so it lands at the very END (position 39) with no
  //     migration. One of BILLING_MODES — 'package' (חבילה / חודשי: the monthly
  //     renewal cycle, every existing client) or 'per_session' (תשלום לפי
  //     טיפול: pays for each single session before it — no renewal cycle, no
  //     overdue row, no collection task, no KPI count). Blank / legacy reads as
  //     'package'. Carried in the saveAll payload like plannedExitDate: a
  //     payload WITHOUT the key keeps the sheet value; a sent value is validated
  //     (_billingModeOrBlank). A money key (OPS_CLIENT_MONEY_KEYS): an ops
  //     session never changes it. NO data migration flips an existing client.
  'billingMode',
  //   complementaryType (טיפול משלים, 2026-11-09): APPEND-ONLY, physically
  //     unwritten on the live sheet so it lands at the very END (position 40)
  //     with no migration. The subtype of the «טיפול משלים» treatment when the
  //     plan includes it — one of COMPLEMENTARY_TYPES (stable English keys;
  //     Hebrew labels are render-time only) or blank. Carried in the saveAll
  //     payload like billingMode: a payload WITHOUT the key keeps the sheet
  //     value; a sent value is validated (_complementaryTypeOrBlank).
  //     getTreatmentPlans projects it for the therapists app. Old rows blank.
  'complementaryType',
  //   privateTherapists (שני מטפלים לפרטני, 2026-11-09): APPEND-ONLY, physically
  //     unwritten on the live sheet so it lands at the very END (position 41)
  //     with no migration. A JSON array of up to TWO DISTINCT therapist names
  //     (the TherapistRates roster names) giving the patient's טיפול פרטני
  //     sessions — set when the plan has 2+ a week so each weekly session has
  //     its own therapist. Validated (_privateTherapistsOrBlank: trimmed,
  //     non-empty, distinct, ≤2, ≤80 chars each → normalized JSON, else blank);
  //     a payload WITHOUT the key keeps the sheet value. getTreatmentPlans
  //     projects it (as an array) for the therapists app. Old rows blank.
  'privateTherapists',
  //   patientTypeOverride (סוג מטופל, 2026-11-18): APPEND-ONLY, physically
  //     unwritten on the live sheet so it lands at the very END (position 42)
  //     with no migration. Vered's manual choice of the «מטופלים» tab the
  //     patient is listed in — one of PATIENT_TYPES (stable English keys;
  //     Hebrew labels are render-time only) or blank = automatic (derived in
  //     the browser by public/patient-type.js from the plan and the one-time
  //     sessions). Display-only: no billing, renewal, payout or feed reads it.
  //     Carried in the saveAll payload like complementaryType: a payload
  //     WITHOUT the key keeps the sheet value; a sent value is validated
  //     (_patientTypeOrBlank). Old rows blank. Not projected to any consumer.
  'patientTypeOverride',
  //   the Dashboard identity (one client ID, 2026-12-26): APPEND-ONLY, positions
  //     43-45, no migration. SERVER-OWNED — see DASHBOARD_ID_COLUMNS.
  'dashboardPatientId', 'dashboardPersonId', 'dashboardLeadId'
];
/* Stable billing-mode keys (Hebrew labels are render-time only in the UI). */
var BILLING_MODES = ['package', 'per_session'];
/* Stable complementary-treatment subtype keys (Hebrew at render time only):
 * יוגה / דיקור / רפלקסולוגיה / אמנות. */
var COMPLEMENTARY_TYPES = ['yoga', 'acupuncture', 'reflexology', 'art', 'somatic'];
/* Validate a complementaryType at a write boundary: one of COMPLEMENTARY_TYPES or '' (none). */
function _complementaryTypeOrBlank(v) {
  var s = String(v == null ? '' : v).trim();
  return COMPLEMENTARY_TYPES.indexOf(s) >= 0 ? s : '';
}
/* Validate a privateTherapists value at a write boundary: a JSON array (or an
 * array) of 1-2 DISTINCT non-empty therapist names (≤80 chars each) →
 * normalized JSON text; anything else (incl. duplicates) is stored blank. */
function _privateTherapistsOrBlank(v) {
  var arr = null;
  if (Array.isArray(v)) arr = v;
  else {
    var s = String(v == null ? '' : v).trim();
    if (!s) return '';
    try { arr = JSON.parse(s); } catch (_) { return ''; }
  }
  if (!Array.isArray(arr)) return '';
  var names = [];
  for (var i = 0; i < arr.length; i++) {
    var n = String(arr[i] == null ? '' : arr[i]).trim();
    if (!n) continue;
    if (n.length > 80) return '';
    names.push(n);
  }
  if (!names.length || names.length > 2) return '';
  if (names.length === 2 && names[0] === names[1]) return '';
  return JSON.stringify(names);
}
/* Stable patient-type keys for the «מטופלים» tab split (Hebrew at render time
 * only). Mirrors TYPES in public/patient-type.js (parity-tested). */
var PATIENT_TYPES = ['day_community', 'individual', 'psychiatric'];
/* Validate a patientTypeOverride at a write boundary: one of PATIENT_TYPES or '' (automatic). Never coerced. */
function _patientTypeOrBlank(v) {
  var s = String(v == null ? '' : v).trim();
  return PATIENT_TYPES.indexOf(s) >= 0 ? s : '';
}
/* Validate a billingMode at a write boundary: one of BILLING_MODES, or '' (legacy = package). Never coerced. */
function _billingModeOrBlank(v) {
  var s = String(v == null ? '' : v).trim();
  return BILLING_MODES.indexOf(s) >= 0 ? s : '';
}

/* Meta columns of the Clients sheet — identity, who/when audit, and the two
 * SERVER-MANAGED cell-level columns (creditsOwed / paymentAmountOverrides are
 * preserved by id on every save, so a payload echo of them is never an edit).
 * _clientDiffCols ignores all five: two rows differing only in these are the
 * same client content-wise, and an echoed stale stamp never re-stamps. */
var CLIENTS_META_COLUMNS = ['id', 'updatedAt', 'updatedBy', 'creditsOwed', 'paymentAmountOverrides'];

/* Columns whose cells hold who/when stamps. Forced to plain-text ('@') on
 * ensure/write (same mechanism as PHONE_COLUMNS) so Sheets never coerces the
 * ISO timestamp into a Date and hands back a shifted/reformatted value. */
var STAMP_COLUMNS = { updatedAt: true, updatedBy: true };

/* Tombstone sheet ("Clients-removed") for rows removed from Clients — the
 * recovery net for the stale-tab clobber incident (2026-08-26): _saveAll is a
 * clear-and-rewrite of the whole Clients sheet from whatever client list the
 * browser sent, so a browser holding a stale list silently erased a patient
 * row while their Payments rows survived as orphans. Before ANY row is
 * dropped (diffed away by a save, or deleted on purpose) its full current row
 * is appended here first, so a drop is always recoverable.
 *
 * This sheet has ITS OWN headers — deliberately a full literal, NOT a concat
 * of CLIENTS_HEADERS: the tombstone sheet is decoupled from the frozen
 * Clients positional rule, so a future CLIENTS_HEADERS append can never
 * shift removedAt/removedVia/restoredAt under existing tombstone rows. This
 * array is append-only like every other header array — a new Clients column
 * is mirrored here by appending it at the very END (after restoredAt).
 *   removedAt  — ISO timestamp of the removal.
 *   removedVia — 'saveAll-diff' (row missing from a saveAll payload that did
 *                not declare it as an explicit delete: the stale-tab clobber
 *                signature — historical rows only, from before merge-don't-
 *                drop; _saveAll no longer drops these rows)
 *              | 'saveAll-diff-preserved' (same signature, but the row was
 *                KEPT in the rewrite by merge-don't-drop: this tombstone is
 *                a stale-save visibility log entry, NOT a removal — the
 *                client row is still live on Clients, so the admin restore
 *                surface filters these out)
 *              | 'explicit-delete' (the ✕ permanent-delete flow declared the
 *                id in explicitRemovedIds — still actually dropped).
 *   restoredAt — blank until restoreRemovedClient copies the row back to
 *                Clients; then stamped so a tombstone is never restored twice.
 * Tombstone ROWS are append-only: an audit trail — never rewritten, never
 * deleted; restore only stamps restoredAt. */
var CLIENTS_REMOVED_HEADERS = [
  'id', 'name', 'serviceType', 'location', 'sessionsPerWeek',
  'pricePerSession', 'startDate', 'status', 'exitDate', 'fromLead',
  'source', 'notes', 'billingType', 'billingDay',
  'bundleSize', 'bundlePrice', 'sessionsUsed', 'bundlePaid',
  'house_of_origin',
  'responsiblePerson', 'serviceScope',
  'treatmentContactPhone', 'payerName', 'payerPhone', 'paymentLink',
  'phone',
  'paymentStatus', 'paymentDate', 'nextBillingDate', 'creditsOwed',
  'clinicalTreatmentType', 'packageChangeDate', 'assignedTo', 'paymentAmountOverrides',
  'removedAt', 'removedVia', 'restoredAt',
  // APPEND-ONLY mirror of the Clients who/when stamps — at the very END (after
  // restoredAt) per this sheet's own positional rule. A tombstone carries the
  // row's last-edit stamps; an explicit ✕ delete overwrites them with now +
  // the deleting user so the recovery copy answers "who deleted this, when".
  'updatedAt', 'updatedBy',
  // APPEND-ONLY mirror of the Clients planned-discharge date (plannedExitDate)
  // so a tombstoned row keeps it and restoreRemovedClient copies it back.
  'plannedExitDate',
  // APPEND-ONLY mirror of the Clients preferred house (preferredHouse), same reason.
  'preferredHouse',
  // APPEND-ONLY mirror of the Clients billing mode (billingMode), same reason.
  'billingMode',
  // APPEND-ONLY mirrors of the Clients plan metadata (complementaryType,
  // privateTherapists), same reason — a tombstoned row keeps them and
  // restoreRemovedClient copies them back.
  'complementaryType', 'privateTherapists',
  // APPEND-ONLY mirror of the Clients patient-type override (patientTypeOverride), same reason.
  'patientTypeOverride',
  // APPEND-ONLY mirrors of the Clients Dashboard identity (DASHBOARD_ID_COLUMNS), same reason.
  'dashboardPatientId', 'dashboardPersonId', 'dashboardLeadId'
];

/* Settings sheet: one row per setting, key/value style.
 * Currently used for bank transfer details. */
var SETTINGS_HEADERS = ['key', 'value'];

/* Payments sheet columns.
 *
 * APPEND-ONLY contract: _readAll maps by POSITION, so inserting or reordering
 * a column silently re-reads every historical row against the wrong field.
 * New columns go at the END.
 *
 * coverageStart / coverageEnd (appended) — the period the payment ACTUALLY
 * covers, as 'YYYY-MM-DD' text. Until these existed the period was inferred
 * from the due date plus "one month paid in advance", and nothing recorded
 * whether that was true. They are written on every save from the client's
 * default (the inferred cycle, so nothing changes) and editable when it was
 * wrong. BLANK IS LEGAL and is what every pre-existing row carries: readers
 * fall back to the inferred cycle (paymentCoverage() in
 * public/credits-ledger.js), so no old row is ever rewritten. Validated on
 * write by _coveragePeriodError(). */
var PAYMENTS_HEADERS = [
  'id', 'clientId', 'clientName', 'billingType', 'dueDate',
  'amountDue', 'amountPaid', 'status', 'paymentDate', 'method',
  'notes', 'bundleSize', 'sessionsUsed', 'coverageStart', 'coverageEnd',
  // APPEND-ONLY (2026-12-02, CHANGELOG-partial-payment-balance.md): on a PARTIAL row, the agreed
  // date the balance will be paid ('YYYY-MM-DD' text). Until that date the balance is an
  // arrangement, not a debt (_rowOwed). '' on every other row and on legacy partial rows.
  'balanceDueDate'
];
/* Longest period a single payment row may claim. Mirrors COVERAGE_MAX_DAYS in
 * public/credits-ledger.js. A mistyped year would otherwise swallow a whole
 * year of allocation. */
var COVERAGE_MAX_DAYS = 366;
/* The two coverage columns are plain 'YYYY-MM-DD' TEXT and must stay that way:
 * a date-TYPED cell reads back as a Date, serializes as a UTC timestamp and
 * drifts the day −1 for Israel — here that would move money between months.
 * Only the NEW columns are forced; the existing ones keep whatever format they
 * already have (changing a live column's format is a migration, not a guard). */
var PAYMENT_TEXT_COLUMNS = ['coverageStart', 'coverageEnd', 'balanceDueDate'];
/* Furthest a balance may be deferred from the day it is recorded (CHANGELOG-partial-payment-balance.md). */
var BALANCE_DUE_MAX_DAYS = 180;
/* The billingType of a one-off charge (חיוב נוסף חד פעמי). Mirrors
 * ONE_TIME_BILLING_TYPE in public/credits-ledger.js. */
var ONE_TIME_BILLING_TYPE = 'one_time';

/* ===== Credits / refunds ledger (ported from E-Zone-Dashboard PR #124) ======
 *
 * One row per credit decision: money a client paid that covers days they did
 * not use (or the explicit decision that NOTHING is owed — a zero is still a
 * row, never silence). Written on exit and editable afterwards.
 *
 * SCOPE — MONEY ONLY. This ledger knows nothing about sessions. It does not
 * read SessionLog, does not count sessions, and has NO relation to the
 * Clients.creditsOwed column (the per-SESSION credit balance the therapists-app
 * receiver maintains in _recordSessionOutcome — a different concept that shares
 * only the word "credit"). Session-level and cancellation logic stay in the
 * therapists app.
 *
 * DIFFERENCE FROM THE DASHBOARD SCHEMA: clientId is a real persistent key here
 * (Payments.clientId joins straight to Clients.id), so the Dashboard's dual
 * patientId/patientKey columns collapse to ONE clientId column. houseId /
 * facilityType are dropped entirely — outpatient has no facility bed rules.
 *
 * APPEND-ONLY contract, same rule as PAYMENTS_HEADERS / CLIENTS_HEADERS: never
 * insert, delete or reorder — _readAll/_writeAll map by POSITION, so position IS
 * the data contract. New columns go at the END. Guard-tested in
 * test/credits-ledger.test.js. Rules: CHANGELOG-credits-ledger.md.
 *
 *   id               — 'credit::<clientId>::<allocationMonth>::<seq>', MINTED
 *                      SERVER-SIDE under the script lock (seq = 1-based count of
 *                      rows already carrying that clientId+month). A client never
 *                      mints ids; an unknown id on an edit is REFUSED.
 *   clientId         — the persisted Clients `id`. Joins to Clients AND to
 *                      Payments (whose clientId column is the same key).
 *   clientName       — denormalized display copy.
 *   creditType       — one of CREDIT_TYPES, validated server-side:
 *                        days_unused    — pro-rata for days paid but not used,
 *                                         capped at that payment row's
 *                                         amountPaid. PRO-RATA AT ANY TENURE:
 *                                         outpatient has no 14-day cutoff and no
 *                                         last-7-days rule (those are the
 *                                         Dashboard's residential BED rules).
 *                        prepaid_return — a payment whose coverage window starts
 *                                         AFTER the exit, returned in full at
 *                                         amountPaid (never rate × windowDays).
 *                        other          — manual credit; `reason` required.
 *   allocationMonth  — plain-text 'YYYY-MM' (the billed month the credit belongs
 *                      to). REPORTING METADATA — it never enters the math.
 *   calculatedAmount — what the rule computed. IMMUTABLE after creation: an edit
 *                      never overwrites it — the override lives in `amount`.
 *   amount           — the credit actually granted. Defaults to
 *                      calculatedAmount; when it DIFFERS, overrideReason is
 *                      REQUIRED (server-enforced, not only in the UI).
 *   overrideReason   — why amount ≠ calculatedAmount ('' when equal).
 *   reason           — human-readable calculation trail written at creation; the
 *                      free-text justification for 'other'. Immutable.
 *   approvedBy       — free text, who approved the credit.
 *   decidedDate      — 'YYYY-MM-DD' the credit was decided (defaults to the save
 *                      day in the spreadsheet timezone).
 *   payoutDate       — SERVER-DERIVED: the 15th of the next month on or after
 *                      decidedDate (_payoutDateFor). Credits pay out on the
 *                      15th, never at exit.
 *   status           — pending | paid | cancelled. 'paid' is an EXPLICIT action:
 *                      it requires paidDate AND method, and nothing ever flips
 *                      to paid on its own when payoutDate passes.
 *   paidDate, method — when/how the refund was actually paid out.
 *   notes            — free text (editable).
 *   basis            — compact JSON of the calculation inputs/outputs (rule,
 *                      window, days, divisor, the UNCAPPED figure, the cap, and
 *                      creditedFrom / alreadyCreditedThrough for overlapping
 *                      windows) written at creation. Immutable.
 *   createdAt/By     — server clock + the user from the SIGNED SESSION COOKIE
 *                      (via _requestUser — never a client-supplied value).
 *                      Immutable.
 *   updatedAt/By     — server-owned stamps of the last write. The client echoes
 *                      updatedAt back on an edit; a differing sheet stamp
 *                      REFUSES the write (stale-save conflict).
 */
var CREDITS_SHEET = 'Credits';
var CREDIT_COLUMNS = [
  'id', 'clientId', 'clientName', 'creditType', 'allocationMonth',
  'calculatedAmount', 'amount', 'overrideReason', 'reason', 'approvedBy',
  'decidedDate', 'payoutDate', 'status', 'paidDate', 'method', 'notes',
  'basis', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
  // APPEND-ONLY (2026-12-03, CHANGELOG-active-patient-credit.md):
  //   settlement       — 'payout' (money back on CREDIT_PAYOUT_DAY, the original behaviour; '' on older
  //                      rows reads as payout) | 'deduct' (taken off the patient's next renewal).
  //   appliedPaymentId — on a 'deduct' credit: the Payments row whose renewal it was taken off. Written
  //                      ONLY by the renewal journal (_finApplyCreditOffset), never by saveCredit.
  'settlement', 'appliedPaymentId'
];
// The last three (APPENDED 2026-12-03) are credits of an ACTIVE patient (Sandra: overpaid hospitalization
// after an early leave, sessions that did not take place, a discount); amounts are entered, not computed.
var CREDIT_TYPES    = ['days_unused', 'prepaid_return', 'other', 'hospitalization_overpaid', 'sessions_not_held', 'discount'];
var CREDIT_SETTLEMENTS = ['payout', 'deduct'];
/* How a deduct credit is marked once a renewal takes it (method of the paid credit). */
var CREDIT_OFFSET_METHOD = 'קיזוז מתשלום';
var CREDIT_STATUSES = ['pending', 'paid', 'cancelled'];
/* Day of month credits pay out on. Mirrors CREDIT_PAYOUT_DAY in
 * public/credits-ledger.js (test-guarded). */
var CREDIT_PAYOUT_DAY = 15;
/* Columns forced to plain text ('@') so Sheets never Date-coerces a 'YYYY-MM'
 * or an ISO stamp. Applied to the whole column at ensure time AND to the target
 * row on every write (belt and suspenders). `updatedAt`/`createdAt` are covered
 * by the global STAMP_COLUMNS rule too; listed here so the Credits sheet is
 * self-contained. */
var CREDIT_TEXT_COLUMNS = [
  'allocationMonth', 'decidedDate', 'payoutDate', 'paidDate', 'createdAt', 'updatedAt'
];
/* The ONLY columns a later edit may change. Everything else on an existing row
 * is carried from the SHEET whatever the payload says — identity, the computed
 * figure, the trail, the basis and the creation stamps are immutable, and
 * payoutDate is always re-derived from decidedDate. */
var CREDIT_EDITABLE_COLUMNS = [
  'amount', 'overrideReason', 'approvedBy', 'decidedDate', 'status',
  'paidDate', 'method', 'notes',
  'settlement' // 2026-12-03: only while the credit is still pending (checked in _upsertCredit)
];

/* Extra charges per client (חיובים נוספים). One row per ad-hoc treatment,
 * layered on top of the base monthly subscription. billingType is either
 * 'one_time' (chargeDate is the single due date) or 'monthly' (chargeDate
 * is the start date; billingDay overrides dayOfMonth(chargeDate) for the
 * recurring day). active='false' soft-disables a charge without delete. */
var CHARGES_HEADERS = [
  'id', 'clientId', 'description', 'amount',
  'billingType',
  'chargeDate',
  'billingDay',
  'active',
  'notes', 'created',
  // Append-only: these fields already exist in the add/edit treatment forms.
  'treatmentType', 'frequencyPerWeek'
];

/* Removed leads sheet: soft-deleted leads moved out of Leads.
 * Same columns as LEADS_HEADERS plus removedAt timestamp and
 * originSheet for restore-by-hand. New headers added at the end
 * per the _ensureSheet append-only rule. */
var REMOVED_LEADS_HEADERS = [
  'id', 'name', 'phone', 'serviceType', 'location', 'note',
  'stage', 'sessionsPerWeek', 'pricePerSession', 'startDate', 'created', 'introDateTime',
  'house_of_origin',
  'not_relevant_reason',
  'not_relevant_note',
  'removedAt',
  'originSheet',
  // APPEND-ONLY (משוייך ל / assigned-to): mirror of the LEADS_HEADERS column so a
  // removed lead preserves its assignee. Appended at the very END (after the
  // removedAt/originSheet bookkeeping columns) per the positional append-only rule.
  'assignedTo',
  // APPEND-ONLY mirror of the Leads who/when stamps (at the very END). A
  // removed lead carries now + the removing user, so the tombstone answers
  // "who removed this, when" alongside removedAt.
  'updatedAt', 'updatedBy',
  // APPEND-ONLY mirror of the Leads preferred house (preferredHouse).
  'preferredHouse'
  // NOT mirrored (deliberate, 2026-11-21): the Leads contact person
  // (contactName / contactPhone / contactRelation). This archive's header is the
  // subject of the pending OP-03 operator correction (ops/removed-leads-header-
  // correction.gs, exact cells S1:U1, schema-bound) — its width must not move
  // under that procedure. A removed lead's contact person is not archived.
];

/* Stop-treatment flags (StopFlags tab): the E-Zone Therapists app flags that a
 * patient appears to have stopped treatment. Append-only; surfaced to Vered for
 * manual confirmation. This receiver NEVER modifies Clients — Vered remains the
 * sole authority on actual discharge. */
var STOP_FLAGS_HEADERS = [
  'id', 'phone', 'name', 'clientId',
  'reportedBy', 'reportedAt', 'note',
  'status', 'resolvedBy', 'resolvedAt'
];

/* Over-package extra-session requests. The therapists app POSTs one when Yarden
 * schedules beyond a patient's monthly package; Vered sees pending ones and
 * approves. status: 'pending' | 'approved'. */
var EXTRA_SESSION_HEADERS = [
  'id', 'phone', 'patientName', 'treatmentType', 'therapist',
  'monthKey', 'quota', 'used', 'requestedBy', 'note',
  'requestedAt', 'status', 'approvedBy', 'approvedAt',
  // V2 append-only: stable Therapists booking row ID for retry-safe requests.
  'bookingRowId'
];

/* Continuation-track (מסלול המשך) workflow state. Yarden works over the roster of
 * currently-admitted DASHBOARD patients (potential outpatient leads); this sheet
 * persists the per-patient meeting date + outcome. The roster itself is NOT
 * stored here — it is fetched live from the dashboard (server /api/continuation-
 * roster) and joined to these rows by `key` (name|house|entryDate) in the client.
 * `outcome` holds a STABLE English key ('' | 'continuing' | 'to_outpatient' |
 * 'stopping'); Hebrew labels are render-time only. This feature never touches
 * CLIENTS_HEADERS. */
var CONTINUATION_SHEET = 'מסלול המשך';
var CONTINUATION_HEADERS = [
  'key', 'name', 'house', 'entryDate',
  'meetingDate', 'outcome', 'outcomeDate', 'note', 'updatedAt',
  // CRM flow (2026-11-03, APPENDED): stable status key, owner (default ורד), the accepted/sent
  // offer (PackageRequests id), the stable patient reference the milestone tasks are keyed by,
  // and the roster phone. Older rows read '' for all five.
  'crmStatus', 'assignee', 'offerRequestId', 'patientRef', 'phone'
];
var CONTINUATION_OUTCOMES = ['', 'continuing', 'to_outpatient', 'stopping'];
/* Stable CRM status keys (Hebrew labels are render-time only, in app.js). */
var CONTINUATION_CRM_STATUSES = ['', 'not_contacted', 'in_progress', 'interested', 'postponed', 'declined', 'converted', 'closed'];
var CONTINUATION_CRM_TERMINAL = ['declined', 'converted', 'closed'];
var CONTINUATION_REF_RE = /^(id:[A-Za-z0-9_-]{1,80}|phone:0\d{9})$/;

/* Stop-treatment alerts (התראות עצירת טיפול). The OUTPATIENT app CREATES an alert
 * when Vered decides an unpaid patient's treatment should stop; the E-Zone
 * THERAPISTS app READS them in its new "עצירת טיפול" tab and marks each one read
 * after Yarden acts. Alerts PERSIST at status 'unread' until explicitly marked
 * 'read' there — this backend never auto-resolves them. Auto-created via
 * _ensureSheet. createStopAlert is INTERNAL (same trust level as saveAll — posted
 * same-origin through the outpatient Node proxy, no cross-app secret). getStopAlerts
 * + markStopAlertRead are the CROSS-APP endpoints the therapists app calls: BOTH
 * are fail-closed behind STOP_ALERTS_SECRET (mirrors SESSION_OUTCOME_SECRET — a
 * missing Script Property rejects every request). */
var STOP_ALERTS_SHEET = 'התראות עצירת טיפול';
/* Columns are APPEND-ONLY (like CLIENTS_HEADERS). 'reason' was appended July 6;
 * 'type' then 'cancelledAt' were appended July 7 for the two-way stop/resume flow.
 * _ensureSheet relabels the header row in place; appending (never inserting
 * mid-array) keeps every earlier column at its original index. A row written
 * before a column existed is shorter than the header: _readAll requests
 * headers.length columns and Sheets pads the missing trailing cells to '', so a
 * legacy row reads reason: '', type: '' (treat '' as 'stop'), cancelledAt: ''. */
var STOP_ALERTS_HEADERS = [
  'id', 'clientId', 'clientName', 'createdAt', 'createdBy', 'status', 'readAt', 'note', 'reason', 'type', 'cancelledAt'
];
/* Allowed stop-alert reasons (stable keys; Hebrew labels are render-time only,
 * in the therapists app + public/app.js). createStopAlert is fail-closed on
 * this set: a missing or unknown reason is rejected, never written. */
var STOP_ALERT_REASONS = { no_payment: true, mismatch: true, other: true };
/* Alert type (stable keys). 'stop' = pause-treatment alert (createStopAlert);
 * 'resume' = resume-treatment alert (resumeTreatmentAlert, only when the stop was
 * already READ). A legacy row with an empty type cell is treated as 'stop'. */
var STOP_ALERT_TYPES = { stop: true, resume: true };

/* Columns that hold phone numbers. Forced to plain-text ('@') format on write
 * so Google Sheets does not coerce a numeric-looking phone to a number and drop
 * the leading zero, and recovered on read for already-corrupted rows. */
var PHONE_COLUMNS = { phone: true, treatmentContactPhone: true, payerPhone: true, patientPhone: true,
  // 2026-11-21 (APPENDED): a lead's contact-person phone — text-forced like every phone, never a match key
  contactPhone: true };

/* The lead's contact person (2026-11-21): the three browser-owned columns and their write rule.
 * name ≤ 80, relation ≤ 40 (control chars stripped); the phone must be a valid Israeli number
 * (0 + 8–9 digits, mobile or landline) after leading-zero recovery, else it is stored blank —
 * an invalid phone is never written. */
var LEAD_CONTACT_COLUMNS = ['contactName', 'contactPhone', 'contactRelation'];
function _leadContactValue(col, v) {
  if (col === 'contactPhone') { var p = _recoverPhone(v); return /^0\d{8,9}$/.test(p) ? p : ''; }
  return _sanitizeLeadText(v, col === 'contactName' ? 80 : 40);
}

/* Mirror of recoverPhone() in public/app.js — keep both in sync. Normalizes to
 * the leading-zero canonical form and restores a leading zero that Sheets
 * dropped by coercing the phone to a number. Idempotent. */
function _recoverPhone(raw) {
  if (raw === null || raw === undefined) return '';
  var s = String(raw).replace(/[\s\-\(\)]/g, '');
  if (s.indexOf('+') === 0) s = s.slice(1);
  if (s.indexOf('00') === 0) s = s.slice(2);
  s = s.replace(/\D/g, '');
  if (!s) return '';
  if (s.indexOf('972') === 0) s = '0' + s.slice(3);   // intl -> local
  else if (s.charAt(0) !== '0') s = '0' + s;          // Sheets dropped the leading 0
  return s;
}

/* ===== Cross-app patient phone (the therapists roster join key) =====
 *
 * getTreatmentPlans and getDebtStatus are the two base sources of the E-Zone
 * Therapists roster, which is keyed by phone: a row whose phone yields no match
 * key is DROPPED there without a trace. Both feeds used to project
 * _recoverPhone(phone) || _recoverPhone(treatmentContactPhone) unvalidated, so a
 * client with no number vanished silently, and a malformed non-empty `phone`
 * short-circuited the `||` and hid a valid treatmentContactPhone behind it.
 *
 * Rule (mirrors public/phone-issue.js — keep in sync; the parity test runs this
 * file in a sandbox): candidates `phone`, then `treatmentContactPhone`; each is
 * normalized with _recoverPhone (the same normalization every inbound receiver
 * applies, so an emitted phone always matches back) and ACCEPTED only when it is
 * exactly canonical, /^0\d{9}$/. The first accepted candidate wins; otherwise
 * phone is '' and phoneIssue is 'missing' (no digits anywhere) or 'invalid'
 * (digits that are not a canonical mobile). NEVER guesses: an invalid value is
 * never truncated, padded or split, and payerPhone is never a candidate. */
var CANONICAL_PHONE_RE = /^0\d{9}$/;
var CROSS_APP_PHONE_SOURCES = ['phone', 'treatmentContactPhone'];

/* One raw cell -> { phone: canonical | '', issue: '' | 'missing' | 'invalid' }. */
function _canonicalPhone(raw) {
  var s = _recoverPhone(raw);
  if (!s) return { phone: '', issue: 'missing' };
  if (CANONICAL_PHONE_RE.test(s)) return { phone: s, issue: '' };
  return { phone: '', issue: 'invalid' };
}

/* A Clients row -> { phone, phoneIssue }; phoneIssue is '' exactly when phone
 * is non-empty. */
function _crossAppPhone(cl) {
  var sawInvalid = false;
  for (var i = 0; i < CROSS_APP_PHONE_SOURCES.length; i++) {
    var r = _canonicalPhone(cl ? cl[CROSS_APP_PHONE_SOURCES[i]] : '');
    if (r.phone) return { phone: r.phone, phoneIssue: '' };
    if (r.issue === 'invalid') sawInvalid = true;
  }
  return { phone: '', phoneIssue: sawInvalid ? 'invalid' : 'missing' };
}

/* Columns that must be stored as plain text: phones (leading zeros) and the
 * who/when stamps (ISO timestamps that Sheets would otherwise Date-coerce). */
function _isTextForcedColumn(name, headers) {
  // CRM_TEXT_COLUMNS applies ONLY to the CRM sheets (Tasks / Activity): their
  // generic names (createdAt, dueTime …) must not change how other sheets store
  // same-named cells.
  var crm = (headers === TASKS_HEADERS || headers === ACTIVITY_HEADERS) && CRM_TEXT_COLUMNS[name];
  var ots = typeof ONE_TIME_SESSION_HEADERS !== 'undefined' && headers === ONE_TIME_SESSION_HEADERS && ONE_TIME_TEXT_COLUMNS[name];
  var lm = typeof LEAD_MEETING_HEADERS !== 'undefined' && headers === LEAD_MEETING_HEADERS && LEAD_MEETING_TEXT_COLUMNS[name];
  return !!(PHONE_COLUMNS[name] || STAMP_COLUMNS[name] || DASHBOARD_ID_TEXT_COLUMNS[name] || PACKAGE_TEXT_COLUMNS[name] || crm || ots || lm);
}

/* Force '@' (plain text) format on any phone / stamp columns in this sheet,
 * below the header row, so future writes preserve leading zeros and ISO
 * timestamps verbatim. */
function _formatPhoneColumns(sh, headers) {
  var maxRows = sh.getMaxRows();
  if (maxRows < 2) return;
  for (var i = 0; i < headers.length; i++) {
    if (_isTextForcedColumn(headers[i], headers)) {
      sh.getRange(2, i + 1, maxRows - 1, 1).setNumberFormat('@');
    }
  }
}

/* ===== Who/when stamping helpers (session-who-when PR) =====================
 *
 * updatedAt / updatedBy are SERVER-OWNED on Clients and Leads. The Railway
 * proxy sets `user` on every /api/sheets POST body FROM THE SIGNED SESSION
 * COOKIE, overwriting anything the browser sent — so the value that reaches
 * doPost is never client-controlled. Cross-app receivers (therapists /
 * dashboard → /exec directly) pass '' explicitly: they stamp WHEN, not who. */

/* The authenticated user name for who/when stamping (updatedBy). Defensive
 * normalization on top of the proxy's: trimmed, capped at 40 chars, angle
 * brackets + control chars stripped. Blank for legacy cookies (allowed). */
function _requestUser(payload) {
  return String(payload && payload.user != null ? payload.user : '')
    .replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 40);
}

/* ===== Money scope (OP-CRM-3A, CHANGELOG-crm-money-scope.md) ================
 * The Node proxy decides each session's money scope from the signed cookie
 * name (lib/money-scope.js) and writes it into every /api/sheets POST as
 * payload.moneyScope ('full' | 'ops'); a browser-supplied value is refused
 * there (forbidden_field). Here 'ops' means: the saver never received the
 * money fields, so they are carried from the sheet (existing row) or left
 * blank (new row). Mirrors MONEY_KEYS in lib/money-scope.js — append-only. */
var OPS_CLIENT_MONEY_KEYS = [
  'pricePerSession', 'billingType', 'billingDay', 'bundleSize', 'bundlePrice', 'bundlePaid',
  'paymentStatus', 'paymentDate', 'nextBillingDate', 'paymentLink', 'billingMode'
];
var OPS_LEAD_MONEY_KEYS = ['pricePerSession'];
function _isOpsScope(payload) {
  return !!payload && String(payload.moneyScope == null ? '' : payload.moneyScope).trim() === 'ops';
}
function _opsPreserveMoney(payload, row, existing, keys) {
  if (!_isOpsScope(payload) || !row || typeof row !== 'object') return row;
  for (var i = 0; i < keys.length; i++) {
    var k = keys[i];
    row[k] = existing ? (existing[k] == null ? '' : existing[k]) : '';
  }
  return row;
}

/* Stamp a row object in place: updatedAt = ISO server time, updatedBy = user
 * (may be blank). Returns the row for chaining. */
function _stampRow(row, user) {
  if (!row || typeof row !== 'object') return row;
  row.updatedAt = new Date().toISOString();
  row.updatedBy = String(user == null ? '' : user);
  return row;
}

/* { id: updatedAt } for the rows a save just wrote (discharge-persist fix).
 * Stamps only — never row content — so the response adds no data exposure.
 * Rows without an id are skipped; a missing stamp maps to ''. */
function _stampMapById(rows) {
  var out = {};
  for (var i = 0; i < (rows || []).length; i++) {
    var r = rows[i];
    var id = r && r.id != null ? String(r.id) : '';
    if (!id) continue;
    out[id] = r.updatedAt == null ? '' : String(r.updatedAt);
  }
  return out;
}

/* Column names (from `headers`) where two row objects differ, ignoring the
 * `meta` columns (identity / audit / server-managed cells). Plain String
 * comparison: _readAll already hands back ISO date strings and recovered
 * phones, and a payload number vs. a sheet number stringify identically, so a
 * pure echo of an unchanged row diffs to []. An empty result means "no
 * content change" — the row keeps its existing stamps. */
function _rowDiffCols(headers, meta, a, b) {
  var diff = [];
  var skip = {};
  for (var m = 0; m < meta.length; m++) skip[meta[m]] = true;
  for (var c = 0; c < headers.length; c++) {
    var h = headers[c];
    if (skip[h]) continue;
    var av = String(a && a[h] != null ? a[h] : '');
    var bv = String(b && b[h] != null ? b[h] : '');
    if (av !== bv) diff.push(h);
  }
  return diff;
}

/* Clients: differing non-meta columns (ignores id, updatedAt, updatedBy,
 * creditsOwed, paymentAmountOverrides). */
function _clientDiffCols(a, b) {
  return _rowDiffCols(CLIENTS_HEADERS, CLIENTS_META_COLUMNS, a, b);
}

/* Leads: differing non-meta columns (ignores id, updatedAt, updatedBy). */
function _leadDiffCols(a, b) {
  return _rowDiffCols(LEADS_HEADERS, LEADS_META_COLUMNS, a, b);
}

/* Reconcile the who/when stamps of an incoming row against the on-sheet row
 * it replaces: a real content change (or a brand-new row, existing == null)
 * is stamped now + user; an unchanged echo carries the SHEET's stamps —
 * payload stamps are never trusted either way. Returns the changed-column
 * list ([] for an unchanged echo; ['*'] for a new row). */
function _reconcileStamps(diffFn, incoming, existing, user) {
  if (!existing) {
    _stampRow(incoming, user);
    return ['*'];
  }
  var changed = diffFn(incoming, existing);
  if (changed.length) {
    _stampRow(incoming, user);
  } else {
    incoming.updatedAt = existing.updatedAt == null ? '' : existing.updatedAt;
    incoming.updatedBy = existing.updatedBy == null ? '' : existing.updatedBy;
  }
  return changed;
}

/* Stale-save CONFLICT REFUSAL (Outpatient PR 2 — port of Dashboard PR #114).
 * Decides whether an incoming row must be refused because another person
 * saved a real change to the same row after this tab loaded it:
 *   sheetStamp = existing.updatedAt  (what the sheet holds now)
 *   seenStamp  = incoming.updatedAt  (the stamp the tab loaded and echoes;
 *                the client round-trips it untouched)
 * REFUSE iff BOTH stamps are non-empty AND they differ AND the incoming row
 * actually changes a non-meta column (diffFn non-empty). Returns the changed
 * column list in that case, null otherwise. Everything else keeps today's
 * last-writer-wins: an empty seenStamp (a tab loaded before stamping
 * existed, or a payload that never carried it), an empty sheetStamp (a row
 * never stamped yet), an equal stamp (fresh tab), a pure echo (nothing to
 * refuse — the stamps are carried as before), or a new row (no existing). */
function _staleConflictCols(diffFn, incoming, existing) {
  if (!existing || !incoming) return null;
  var sheetStamp = String(existing.updatedAt == null ? '' : existing.updatedAt).trim();
  var seenStamp = String(incoming.updatedAt == null ? '' : incoming.updatedAt).trim();
  if (!sheetStamp || !seenStamp || seenStamp === sheetStamp) return null;
  var changed = diffFn(incoming, existing);
  return changed.length ? changed : null;
}

/* One `conflicts[]` entry for a refused row + the audit line. There is no
 * audit sheet for saves (tombstones only cover deletes), so the execution
 * log is the audit trail — the '[conflict]' prefix makes it greppable. */
function _conflictEntry(kind, incoming, existing, changed, user) {
  var entry = {
    id: String(existing.id == null ? '' : existing.id),
    name: String(existing.name == null ? '' : existing.name),
    sheetUpdatedAt: String(existing.updatedAt == null ? '' : existing.updatedAt),
    sheetUpdatedBy: String(existing.updatedBy == null ? '' : existing.updatedBy),
    changed: changed
  };
  Logger.log('[conflict] saveAll refused %s id=%s name=%s changed=%s sheetUpdatedAt=%s sheetUpdatedBy=%s seenUpdatedAt=%s attemptedBy=%s',
    kind, entry.id, entry.name, changed.join(','), entry.sheetUpdatedAt, entry.sheetUpdatedBy,
    String(incoming.updatedAt == null ? '' : incoming.updatedAt), String(user == null ? '' : user));
  return entry;
}

/* Single-cell stamp for the cell-level Clients writers: locate the client row
 * by scanning the id column (the _writeCreditsOwed pattern) and write
 * updatedAt/updatedBy into that row only — never _writeAll. Fail-soft: no hit
 * changes nothing and returns false. Columns are header-lookup-derived so a
 * future append can never shift the write. */
function _stampClientRow(clientsSh, clientId, user) {
  var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
  var atCol = CLIENTS_HEADERS.indexOf('updatedAt') + 1;
  var byCol = CLIENTS_HEADERS.indexOf('updatedBy') + 1;
  var lastRow = clientsSh.getLastRow();
  if (lastRow < 2 || idCol < 1 || atCol < 1 || byCol < 1 || !clientId) return false;
  var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (String(ids[r][0]) === String(clientId)) {
      _stampClientRowAt(clientsSh, r + 2, user);
      return true;
    }
  }
  return false;
}

/* Stamp a Clients sheet row by its 1-based sheet row number (for writers that
 * already located the row). Two single-cell setValue writes. */
function _stampClientRowAt(clientsSh, rowNum, user) {
  var atCol = CLIENTS_HEADERS.indexOf('updatedAt') + 1;
  var byCol = CLIENTS_HEADERS.indexOf('updatedBy') + 1;
  if (atCol < 1 || byCol < 1 || rowNum < 2) return false;
  clientsSh.getRange(rowNum, atCol).setValue(new Date().toISOString());
  clientsSh.getRange(rowNum, byCol).setValue(String(user == null ? '' : user));
  return true;
}

function _ss() {
  return SpreadsheetApp.getActiveSpreadsheet();
}

function _ensureSheet(name, headers) {
  var ss = _ss();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    _formatPhoneColumns(sh, headers);
    return sh;
  }
  var lastCol = Math.max(sh.getLastColumn(), headers.length);
  var existing = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  var needsHeader = false;
  for (var i = 0; i < headers.length; i++) {
    if (existing[i] !== headers[i]) { needsHeader = true; break; }
  }
  if (needsHeader) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
  }
  _formatPhoneColumns(sh, headers);
  return sh;
}

function _readAll(sh, headers) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var values = sh.getRange(2, 1, lastRow - 1, headers.length).getValues();
  var out = [];
  for (var r = 0; r < values.length; r++) {
    var row = values[r];
    if (row.every(function (c) { return c === '' || c === null; })) continue;
    var obj = {};
    for (var c = 0; c < headers.length; c++) {
      var v = row[c];
      if (headers[c] === 'reportRevision' && Object.prototype.toString.call(v) === '[object Date]') {
        v = _reportRevisionCell(v);
      } else if (v instanceof Date) {
        v = Utilities.formatDate(v, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
      } else if (PHONE_COLUMNS[headers[c]]) {
        v = _recoverPhone(v);   // restore leading zero dropped by Sheets coercion
      }
      obj[headers[c]] = v;
    }
    out.push(obj);
  }
  return out;
}

function _writeAll(sh, headers, rows) {
  _finGuardRewrite(sh, headers, rows || []);
  var lastRow = sh.getLastRow();
  if (lastRow > 1) {
    sh.getRange(2, 1, lastRow - 1, headers.length).clearContent();
  }
  if (!rows || !rows.length) return;
  var values = rows.map(function (row) {
    return headers.map(function (h) {
      var v = row[h];
      if (v === undefined || v === null) return '';
      return v;
    });
  });
  // Force phone + stamp columns to plain text BEFORE writing so leading zeros
  // and ISO timestamps survive (Sheets would otherwise coerce a numeric-looking
  // phone to a number and an ISO string to a Date).
  for (var c = 0; c < headers.length; c++) {
    if (_isTextForcedColumn(headers[c], headers) || (headers === SESSION_LOG_HEADERS && headers[c] === 'reportRevision')) {
      sh.getRange(2, c + 1, values.length, 1).setNumberFormat('@');
    }
  }
  sh.getRange(2, 1, values.length, headers.length).setValues(values);
}

function _getData() {
  var leadsSh = _ensureSheet('Leads', LEADS_HEADERS);
  var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
  return {
    ok: true,
    leads: _readAll(leadsSh, LEADS_HEADERS),
    clients: _readAll(clientsSh, CLIENTS_HEADERS),
    // Staleness signal: the tab echoes this back on saveAll; an echo older
    // than the then-current value flags that save's response staleSave:true.
    dataVersion: _readDataVersion()
  };
}

/* ===== Clinical → billing derive (task 4.5a receiver) =====
 *
 * MIRROR of public/treatment-map.js `CLINICAL_TO_BILLING`. The Apps Script
 * runtime cannot import that module, so the map is duplicated here, exactly as
 * the debt/phone rules are. test/clinical-derive.test.js parses this literal and
 * asserts it deep-equals the module — any drift fails the suite. Keep in sync.
 *
 * One-to-one over 14 clinical keys (אינטייק added 2026-11-05, טיפול משלים 2026-11-11); two renames are pinned (פרטני כללי→פרטני and
 * מרכז יום→ליווי יומי בקהילה, here keyed under the NEW name); the five
 * newly-billable types map to their own names.
 */
var CLINICAL_TO_BILLING = {
  'פרטני כללי':             'פרטני',
  'פרטני CBT':              'פרטני CBT',
  'פרטני EMDR':             'פרטני EMDR',
  'קבוצה':                  'קבוצה',
  'טיפול משפחתי':           'טיפול משפחתי',
  'מעקב פסיכיאטרי':         'מעקב פסיכיאטרי',
  'ליווי יומי בקהילה':      'ליווי יומי בקהילה',
  'פסיכודינמי':             'פסיכודינמי',
  'פסיכותרפי ממוקד טראומה': 'פסיכותרפי ממוקד טראומה',
  'עיסוי טיפולי':           'עיסוי טיפולי',
  'טיפול ממוקד התמכרויות':  'טיפול ממוקד התמכרויות',
  'טיפול אינטגרטיבי':       'טיפול אינטגרטיבי',
  // 2026-11-05: a psychiatrist's intake IS a session (PSYCHIATRIST_RATES pays ₪900 for it) —
  // it was rejected as unknown_type, so intakes never reached SessionLog / the payout.
  'אינטייק':                'אינטייק',
  // 2026-11-11: «טיפול משלים» (e.g. somatic) was rejected as unknown_type, so those
  // sessions were booked under another type (טיפול משפחתי) to reach the payout.
  'טיפול משלים':            'טיפול משלים'
};

function _clinicalToBilling(clinicalType) {
  var key = String(clinicalType == null ? '' : clinicalType).trim();
  if (!Object.prototype.hasOwnProperty.call(CLINICAL_TO_BILLING, key)) {
    throw new Error('Unknown clinical treatment type: "' + key + '"');
  }
  return CLINICAL_TO_BILLING[key];
}

/* If a client row carries a clinicalTreatmentType, derive serviceType from it
 * (clinical is authoritative) and overwrite. Absent/empty -> leave serviceType
 * untouched (back-compat for legacy / not-yet-migrated rows). Mutates + returns.
 *
 * FAIL-SOFT (hardened after the 2026-07-06 column-shift incident): an UNKNOWN
 * clinical value must NEVER throw here. _saveAll derives EVERY client in one loop
 * *before* it writes, so a single bad or column-misaligned row (e.g. a stray
 * 'paid' left behind by a header/data mismatch) would abort the entire save and
 * block the whole app. Warn and leave serviceType as-is instead. The strict
 * _clinicalToBilling primitive still throws for callers that want validation
 * (e.g. the explicit setClinicalType admin action, which also pre-validates). */
function _deriveClientServiceType(client) {
  if (!client) return client;
  var clinical = String(client.clinicalTreatmentType == null ? '' : client.clinicalTreatmentType).trim();
  if (!clinical) return client;
  if (!Object.prototype.hasOwnProperty.call(CLINICAL_TO_BILLING, clinical)) {
    try {
      Logger.log('WARN _deriveClientServiceType: unknown clinicalTreatmentType "' + clinical +
        '" (id=' + (client && client.id != null ? client.id : '') + ') — leaving serviceType unchanged');
    } catch (_) {}
    return client; // one bad row must never block all saves
  }
  client.serviceType = CLINICAL_TO_BILLING[clinical];
  return client;
}

/* Save-path variant (2026-11-09, CHANGELOG-plan-types-save-fix.md): derive the
 * serviceType from clinicalTreatmentType ONLY when the row has none. A saved
 * plan (one or more comma-joined types picked in the app) is never replaced —
 * _deriveClientServiceType (which DOES overwrite) stays for the explicit
 * cross-app setClinicalType receiver only. Fail-soft like the original. */
/* Does a stored MULTI-type plan ('a, b') contain this billing type? false for a single-type or blank plan. */
function _planHasType(serviceType, billingType) {
  var parts = String(serviceType == null ? '' : serviceType).split(',').map(function (x) { return x.trim(); }).filter(Boolean);
  return parts.length > 1 && parts.indexOf(String(billingType)) >= 0;
}
function _fillBlankServiceType(client) {
  if (!client) return client;
  var current = String(client.serviceType == null ? '' : client.serviceType).trim();
  if (current) return client;
  return _deriveClientServiceType(client);
}

/* ===== Clients column-shift pre-condition scan (2026-07-06 incident) ========
 *
 * READ-ONLY forensic gate for the CLIENTS_HEADERS reorder (option a). It reads the
 * live Clients sheet BY PHYSICAL POSITION (never via _readAll, whose header map was
 * relabeled by the bad deploy) and confirms the sheet still matches the deployed
 * dashboard-hKjf9 physical layout — i.e. the reorder can be shipped with NO data
 * move. It writes NOTHING. Run it (secret-gated, COLUMN_REPAIR_SECRET) BEFORE
 * deploying the reordered Code.gs; a non-empty `violations` / safeToReorder:false
 * means some rows carry the post-unification layout (mixed sheet) — STOP and use a
 * physical data repair instead.
 *
 * Physical positions (1-indexed) as written by the deployed dashboard-hKjf9 script:
 *   phone 26 | paymentStatus 27 | paymentDate 28 | nextBillingDate 29 | creditsOwed 30
 * Cols 31-33 must be EMPTY: no dashboard column ever wrote there, and had the buggy
 * post-unification layout ever saved, paymentStatus/date/date would sit in 31/32/33. */
var _REPAIR_PHYS = {
  phone: 26,
  paymentStatus: 27, paymentDate: 28, nextBillingDate: 29, creditsOwed: 30,
  mustBeEmpty: [31, 32, 33] // relabel targets for the volta-only columns
};

function _looksPaymentStatus(v) {
  if (v === '' || v === null) return true;
  var s = String(v).trim().toLowerCase();
  return s === 'paid' || s === 'unpaid' || s === 'partial';
}
function _looksDateCell(v) {
  if (v === '' || v === null) return true;
  if (v instanceof Date) return true;
  return /^\d{4}-\d{2}-\d{2}/.test(String(v).trim());
}
function _looksCredits(v) {
  if (v === '' || v === null) return true;
  return isFinite(Number(v));
}
function _cellEmpty(v) { return v === '' || v === null; }

function _columnRepairAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('COLUMN_REPAIR_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _scanClientColumns() {
  var sh = _ss().getSheetByName('Clients');
  if (!sh) return { ok: false, error: 'Clients sheet not found' };
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2) {
    return { ok: true, scannedRows: 0, safeToReorder: true, verdict: 'SAFE: empty sheet', violations: [] };
  }
  var vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var P = _REPAIR_PHYS;
  function cell(row, col1) { return col1 <= row.length ? row[col1 - 1] : ''; }
  var summary = {
    paymentStatus:   { physCol: P.paymentStatus,   pass: 0, fail: 0 },
    paymentDate:     { physCol: P.paymentDate,      pass: 0, fail: 0 },
    nextBillingDate: { physCol: P.nextBillingDate,  pass: 0, fail: 0 },
    creditsOwed:     { physCol: P.creditsOwed,      pass: 0, fail: 0 },
    tailEmpty:       { physCols: P.mustBeEmpty,     pass: 0, fail: 0 }
  };
  var violations = [];
  var MAX_V = 100;
  var scanned = 0;
  for (var r = 0; r < vals.length; r++) {
    var row = vals[r];
    if (row.every(function (c) { return c === '' || c === null; })) continue;
    scanned++;
    var rowNum = r + 2;
    var id = cell(row, 1);
    var checks = [
      ['paymentStatus',   P.paymentStatus,   _looksPaymentStatus, 'paid|unpaid|partial|empty'],
      ['paymentDate',     P.paymentDate,      _looksDateCell,      'date|empty'],
      ['nextBillingDate', P.nextBillingDate,  _looksDateCell,      'date|empty'],
      ['creditsOwed',     P.creditsOwed,      _looksCredits,       'number|empty']
    ];
    for (var k = 0; k < checks.length; k++) {
      var name = checks[k][0], col1 = checks[k][1], ok = checks[k][2], kind = checks[k][3];
      var v = cell(row, col1);
      if (ok(v)) { summary[name].pass++; }
      else {
        summary[name].fail++;
        if (violations.length < MAX_V) {
          violations.push({ row: rowNum, id: String(id), field: name, physCol: col1,
            value: (v instanceof Date ? 'DATE:' + Utilities.formatDate(v, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd') : String(v)),
            expected: kind });
        }
      }
    }
    var tailOk = true;
    for (var m = 0; m < P.mustBeEmpty.length; m++) {
      var tv = cell(row, P.mustBeEmpty[m]);
      if (!_cellEmpty(tv)) {
        tailOk = false;
        if (violations.length < MAX_V) {
          violations.push({ row: rowNum, id: String(id), field: 'postUnificationTail', physCol: P.mustBeEmpty[m],
            value: (tv instanceof Date ? 'DATE:' + Utilities.formatDate(tv, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd') : String(tv)),
            expected: 'empty' });
        }
      }
    }
    if (tailOk) summary.tailEmpty.pass++; else summary.tailEmpty.fail++;
  }
  var totalFail = summary.paymentStatus.fail + summary.paymentDate.fail +
    summary.nextBillingDate.fail + summary.creditsOwed.fail + summary.tailEmpty.fail;
  return {
    ok: true,
    readOnly: true,
    scannedRows: scanned,
    lastCol: lastCol,
    physicalLayoutAssumed: P,
    summary: summary,
    safeToReorder: totalFail === 0,
    verdict: totalFail === 0
      ? 'SAFE: live sheet matches the dashboard physical layout (cols 27-30 = paymentStatus/paymentDate/nextBillingDate/creditsOwed; cols 31-33 empty). Reorder needs no data move.'
      : 'STOP: mixed-layout rows found — cells were written under the post-unification layout. Option (a) is unsafe; use a physical data repair (option b).',
    violations: violations,
    violationsTruncated: violations.length >= MAX_V
  };
}

/* ===== Pay + price mirrors (task 4.8-step3-out) =============================
 *
 * MIRRORS of public/therapist-pay.js (the PAY side) and the price half of
 * public/treatment-map.js (the client-facing BILLING side). The Apps Script
 * runtime cannot import those modules, so — exactly like CLINICAL_TO_BILLING
 * above — the tables are duplicated here. test/session-outcome.test.js parses
 * each literal out of Code.gs and asserts it deep-equals the canonical module,
 * so the mirror can never silently drift. Keep in sync; ALL RATES ARE PRE-VAT on
 * the pay side and INCL. VAT on the billing side, untouched here.
 */

// --- Pay: flat per-therapist (pre-VAT). Mirror of FLAT_RATES. ----------------
var THERAPIST_FLAT_RATES = {
  'מעיין דלומי': 250,
  'תמר גנץ':     250,
  'אורן כביר':   250,
  'אביב מלכה':   250,
  'רמי':         250,
  'כנרת':        250,
  'הילה':        250,
  'עידו בוזגלו': 250,
  'אלה':         250,
  'שירן':        250,
  'דנה':         250,
  'יפעת':        250,
  'איתן דשה':    250,
  'דליה מלמד':   230,
  'נועה זיפמן':  210,
  'אסתר':        180
};

// --- Pay: psychiatrists by treatment type (pre-VAT). Mirror of PSYCHIATRIST_RATES.
var PSYCHIATRIST_RATES = {
  'ד״ר שפרינץ': { 'אינטייק': 900, 'מעקב פסיכיאטרי': 700 },
  'ד״ר נטליה':  { 'אינטייק': 900, 'מעקב פסיכיאטרי': 700 },
  'ד״ר דנגור':  { 'אינטייק': 900, 'מעקב פסיכיאטרי': 700 }
};

// --- Billing: flat client-facing prices (incl. VAT). Mirror of BILLING_PRICES.
// 0 is a DECIDED price (קבוצה intentionally free), not a "no price" flag.
var BILLING_PRICES = {
  'פרטני':                  500,
  'פרטני CBT':              500,
  'פרטני EMDR':             500,
  'פסיכודינמי':             500,
  'פסיכותרפי ממוקד טראומה': 500,
  'עיסוי טיפולי':           500,
  'טיפול ממוקד התמכרויות':  500,
  'טיפול אינטגרטיבי':       500,
  'מעקב פסיכיאטרי':         1100,
  'אינטייק':                2300,
  'קבוצה':                  0,
  'טיפול משפחתי':           600,
  // 2026-11-11: ₪500 per session (incl. VAT), decided by Sandra.
  'טיפול משלים':            500
};

// Day-center is priced by weekly frequency, not in BILLING_PRICES. Mirror of
// DAY_CENTER_BILLING / DAY_CENTER_MONTHLY_BY_FREQ.
var DAY_CENTER_BILLING = 'ליווי יומי בקהילה';
var DAY_CENTER_MONTHLY_BY_FREQ = { 3: 15000, 5: 18000 };
var GROUP_BILLING = 'קבוצה';

function _hasOwn(obj, k) { return Object.prototype.hasOwnProperty.call(obj, k); }

/* _therapistPay(name, treatmentType?) -> pre-VAT rate. Mirror of therapistPay():
 * flat therapist ignores type; psychiatrist REQUIRES a valid type; unknown
 * therapist / bad psych type throws. */
var THERAPIST_RATES_SHEET = 'TherapistRates';
var THERAPIST_RATES_HEADERS = ['name', 'flatRate', 'intakeRate', 'followupRate'];

// Sheet-managed rates: add/update a therapist by editing the TherapistRates sheet
// (no code redeploy). Auto-seeded once from the hardcoded maps. Cached 120s via
// CacheService so per-session calls don't re-read the sheet; a sheet edit
// therefore takes effect within ~2 minutes.
// «גלובלי» in flatRate (2026-11-10, CHANGELOG-global-therapists.md): a SALARIED
// therapist. Their outpatient sessions are recorded with per-session pay 0 and
// payModel 'global', and never enter the per-session payroll forward. A BLANK
// rate still means "missing" and fails closed (session refused) — a forgotten
// rate must never read as salaried. Exact word only (trimmed); 'global' too.
var GLOBAL_RATE_WORD = 'גלובלי';
function _isGlobalRate(v) {
  var s = String(v == null ? '' : v).trim();
  return s === GLOBAL_RATE_WORD || s.toLowerCase() === 'global';
}
// «סטודנט/ית» in flatRate (2026-12-24, CHANGELOG-student-therapists.md): an UNPAID student. Its own
// category — not salaried, and not a missing rate. Exact word only (trimmed); 'student' too.
// The therapists app also says it per report (therapistCategory:'student'); either source is enough.
var STUDENT_RATE_WORD = 'סטודנט/ית';
var PAY_MODEL_STUDENT = 'student';
function _isStudentRate(v) {
  var s = String(v == null ? '' : v).trim();
  return s === STUDENT_RATE_WORD || s.toLowerCase() === 'student';
}
function _isStudentRow(row) {
  return !!row && String(row.payModel == null ? '' : row.payModel).trim() === PAY_MODEL_STUDENT;
}
/* Is this session a student's (never paid)? `payload.therapistCategory` counts ONLY on the
 * secret-gated therapists path; a correction made here (source 'outpatient') keeps what the stored
 * row says while the therapist is the same. Any other category value is ignored. */
function _isStudentSession(therapistName, payload, source, oldRow) {
  if (_therapistPayModel(therapistName) === PAY_MODEL_STUDENT) return true;
  if (source !== 'outpatient') return !!payload && payload.therapistCategory === PAY_MODEL_STUDENT;
  return _isStudentRow(oldRow) && String(oldRow.therapist == null ? '' : oldRow.therapist).trim() === String(therapistName == null ? '' : therapistName).trim();
}
// 'global' when the roster marks the name salaried, 'student' for a student, else ''. Never throws.
function _therapistPayModel(therapistName) {
  var name = String(therapistName == null ? '' : therapistName).trim();
  try {
    var rates = _loadTherapistRates();
    if (!rates || !_hasOwn(rates, name)) return '';
    return rates[name].global === true ? 'global' : (rates[name].student === true ? PAY_MODEL_STUDENT : '');
  } catch (_) {
    return '';
  }
}
function _loadTherapistRates() {
  var cached = null;
  try { cached = CacheService.getScriptCache().get('therapistRates_v1'); } catch (_) {}
  if (cached) { try { return JSON.parse(cached); } catch (_) {} }
  var sh = _ensureSheet(THERAPIST_RATES_SHEET, THERAPIST_RATES_HEADERS);
  var rows = _readAll(sh, THERAPIST_RATES_HEADERS);
  if (!rows.length) {   // first run: seed from the constants so nothing is lost
    var seed = [];
    Object.keys(THERAPIST_FLAT_RATES).forEach(function (n) {
      seed.push({ name: n, flatRate: THERAPIST_FLAT_RATES[n], intakeRate: '', followupRate: '' });
    });
    Object.keys(PSYCHIATRIST_RATES).forEach(function (n) {
      seed.push({ name: n, flatRate: '',
                  intakeRate: PSYCHIATRIST_RATES[n]['אינטייק'],
                  followupRate: PSYCHIATRIST_RATES[n]['מעקב פסיכיאטרי'] });
    });
    _writeAll(sh, THERAPIST_RATES_HEADERS, seed);
    rows = seed;
  }
  var map = {};
  for (var i = 0; i < rows.length; i++) {
    var n = String(rows[i].name == null ? '' : rows[i].name).trim();
    if (!n) continue;
    map[n] = {
      global: _isGlobalRate(rows[i].flatRate),
      student: _isStudentRate(rows[i].flatRate),
      flat: parseFloat(rows[i].flatRate),
      intake: parseFloat(rows[i].intakeRate),
      followup: parseFloat(rows[i].followupRate)
    };
  }
  try { CacheService.getScriptCache().put('therapistRates_v1', JSON.stringify(map), 120); } catch (_) {}
  return map;
}

/* Names-only therapist roster for the plan UI (שני מטפלים לפרטני, 2026-11-09).
 * INTERNAL (reached through the Node proxy like getData). Returns the
 * TherapistRates names, sorted — NO rates or any other column ever cross this
 * endpoint; the minimal-projection contract of the roster holds.
 * PURE READ: it is fetched at boot, and opening the app must perform ZERO
 * source writes (read-only-boot contract), so it never _ensureSheet()s or
 * seeds TherapistRates (unlike _loadTherapistRates) — a missing sheet simply
 * answers an empty roster. */
function _getTherapistNames() {
  var names = [];
  try {
    var sh = _ss().getSheetByName(THERAPIST_RATES_SHEET);
    if (sh) {
      var rows = _readAll(sh, THERAPIST_RATES_HEADERS);
      var seen = {};
      for (var i = 0; i < rows.length; i++) {
        var n = String(rows[i].name == null ? '' : rows[i].name).trim();
        if (n && !seen[n]) { seen[n] = true; names.push(n); }
      }
    }
  } catch (_) { names = []; }
  names.sort(function (a, b) { return a.localeCompare(b, 'he'); });
  return { ok: true, names: names };
}

/* addTherapistToRoster (2026-11-09): INTERNAL write (OUTPATIENT_PROXY_SECRET,
 * posted through the Node proxy by a FULL money-scope session only — the
 * proxy refuses it for 'ops', and it is re-checked here). Appends ONE
 * TherapistRates row carrying the NAME ONLY — every rate cell stays blank, so
 * payouts for the name keep failing closed until ורד fills the rates.
 * Idempotent: an existing exact (trimmed) name answers {ok, existed:true} and
 * writes nothing. Never renames, never deletes, never touches a rate. */
function _therapistNameOrNull(v) {
  var s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (s.length < 2 || s.length > 80) return null;
  // letters (any script), spaces, and the punctuation real names use: ' " . - ״ ׳
  if (!/^[\p{L}\p{M} '".\-\u05F3\u05F4]+$/u.test(s)) return null;
  if (!/\p{L}/u.test(s)) return null;
  return s;
}
function _addTherapistToRoster(payload) {
  if (String(payload && payload.moneyScope) !== 'full') return { ok: false, error: 'forbidden_money_action' };
  var name = _therapistNameOrNull(payload ? payload.name : null);
  if (name === null) return { ok: false, error: 'invalid_name' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(THERAPIST_RATES_SHEET, THERAPIST_RATES_HEADERS);
    var rows = _readAll(sh, THERAPIST_RATES_HEADERS);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].name == null ? '' : rows[i].name).trim() === name) return { ok: true, existed: true, name: name };
    }
    sh.appendRow([name, '', '', '']);
    try { CacheService.getScriptCache().remove('therapistRates_v1'); } catch (_) {}
    return { ok: true, existed: false, name: name };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _therapistPay(therapistName, treatmentType) {
  var name = String(therapistName == null ? '' : therapistName).trim();
  var type = String(treatmentType == null ? '' : treatmentType).trim();
  // 1) Sheet-managed rates (TherapistRates) — the operational source of truth.
  var rates = null;
  try { rates = _loadTherapistRates(); } catch (_) { rates = null; }
  if (rates && _hasOwn(rates, name)) {
    var r = rates[name];
    if (r.global === true) return 0;   // salaried — paid by salary, not per session
    if (r.student === true) return 0;  // an unpaid student
    if (!isNaN(r.flat) && r.flat > 0) return r.flat;
    if (type === 'אינטייק' && !isNaN(r.intake) && r.intake > 0) return r.intake;
    if (type === 'מעקב פסיכיאטרי' && !isNaN(r.followup) && r.followup > 0) return r.followup;
    throw new Error('Therapist "' + name + '" is in TherapistRates but has no usable rate for type "' + type + '"');
  }
  // 2) Fallback: hardcoded seed maps (resilience if the sheet/cache is unavailable).
  if (_hasOwn(THERAPIST_FLAT_RATES, name)) return THERAPIST_FLAT_RATES[name];
  if (_hasOwn(PSYCHIATRIST_RATES, name)) {
    var table = PSYCHIATRIST_RATES[name];
    if (!type || !_hasOwn(table, type)) {
      throw new Error('Psychiatrist "' + name + '" requires a valid treatmentType (אינטייק or מעקב פסיכיאטרי)');
    }
    return table[type];
  }
  // Fail-closed: never invent a pay rate.
  throw new Error('Unknown therapist: "' + name + '" — add a row to the TherapistRates sheet');
}

/* ===== Therapist name aliases (2026-11-17) =====
 * The therapists app sends the therapist's name as its own roster spells it (synced
 * from staffing). Pay rates are looked up by the EXACT TherapistRates name, so a
 * roster misspelling made every session of that therapist `unknown_therapist`:
 * nothing recorded, the patient's monthly counter not moved, no pay. First case:
 * the roster spells ד"ר מיכאל שפרינץ without the ר (ד" מיכאל שפרינץ).
 *
 * This is an EXPLICIT list — never a fuzzy match, and no mapping is ever invented:
 *   • an exact TherapistRates name always wins (the alias is not even consulted);
 *   • a listed misspelling resolves to the ONE TherapistRates row whose name has the
 *     listed target key; no such row, or more than one → the name is left as sent
 *     and the caller fails closed exactly as before;
 *   • keys ignore only quote-like characters and repeated spaces (ד"ר / ד״ר / ד”ר are
 *     the same typed name), never letters.
 * Renaming a therapist across staffing + therapists is a separate, coordinated
 * migration (assignments, sessions and the personal login code are keyed by name);
 * an entry here is removed once that has been done. */
var THERAPIST_NAME_ALIASES = {
  'ד מיכאל שפרינץ': 'דר מיכאל שפרינץ',   // roster: ד" מיכאל שפרינץ → rates: ד"ר מיכאל שפרינץ
  // 2026-12-02 (confirmed by Sandra with the release of CHANGELOG-session-missing-rate.md): two
  // roster spellings whose every November session was refused as unknown_therapist.
  'יופה אילנה': 'אילנה יופה',             // roster: family name first → rates: אילנה יופה
  'דרר דריה מורן': 'דר דריה מורן'         // roster: דר"ר דריה מורן (typo) → rates: ד"ר דריה מורן
};
/* 2026-12-03 (CHANGELOG-therapist-name-normalize.md): a name copied between sheets / apps can carry
 * INVISIBLE characters — RTL/LTR marks (U+200E/F), embedding / isolate controls (U+202A–E,
 * U+2066–9), zero-width spaces / joiners, a BOM — and non-breaking or other Unicode spaces, or a
 * doubled space. They are not part of the name. Stripped / folded to one plain space here, before
 * any match, so «אילנה  יופה» or «‏אילנה יופה» is the same therapist (never letters — a different
 * spelling still needs an explicit THERAPIST_NAME_ALIASES entry). */
function _therapistNameNorm(name) {
  return String(name == null ? '' : name)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00AD]/g, '')
    .replace(/[ \t\u00A0\u2000-\u200A\u202F\u205F\u3000]+/g, ' ')  // NOT line breaks: a multi-line value is refused downstream
    .trim();
}
function _therapistAliasKey(name) {
  return _therapistNameNorm(name)
    .replace(/["'`\u05F4\u05F3\u201C\u201D\u2018\u2019]/g, '')
    .replace(/\s+/g, ' ').trim();
}
function _canonicalTherapistName(name) {
  var n = _therapistNameNorm(name);
  if (!n) return n;
  var rates = null;
  try { rates = _loadTherapistRates(); } catch (_) { rates = null; }
  if (!rates || _hasOwn(rates, n)) return n;            // exact name wins; no roster → unchanged
  // the same name once invisible characters / spacing are ignored ON BOTH SIDES (a rates row typed
  // with a stray mark or double space) — exactly one such row, else fail closed downstream
  var same = [];
  for (var rn0 in rates) { if (_hasOwn(rates, rn0) && _therapistNameNorm(rn0) === n) same.push(rn0); }
  if (same.length === 1) return same[0];
  var key = _therapistAliasKey(n);
  if (!_hasOwn(THERAPIST_NAME_ALIASES, key)) return n;
  var target = THERAPIST_NAME_ALIASES[key];
  var hits = [];
  for (var rn in rates) { if (_hasOwn(rates, rn) && _therapistAliasKey(rn) === target) hits.push(rn); }
  return hits.length === 1 ? hits[0] : n;               // none / ambiguous → fail closed downstream
}

// Persist one client's creditsOwed without rewriting the whole Clients sheet.
// Locates the row by scanning the id column (like the SessionLog upsert).
// Fail-soft: no-hit (client deleted mid-flight) changes nothing.
// Stamps the row's updatedAt/updatedBy (who/when) alongside the balance —
// `user` is '' for the cross-app recordSessionOutcome receiver.
function _writeCreditsOwed(clientsSh, clientId, balance, user) {
  _finGuard([clientId]);
  var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
  var creditCol = CLIENTS_HEADERS.indexOf('creditsOwed') + 1;
  var lastRow = clientsSh.getLastRow();
  if (lastRow < 2 || idCol < 1 || creditCol < 1 || !clientId) return false;
  var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (String(ids[r][0]) === String(clientId)) {
      clientsSh.getRange(r + 2, creditCol).setValue(balance);
      _stampClientRowAt(clientsSh, r + 2, user);
      return true;
    }
  }
  return false;
}

/* Parse a paymentAmountOverrides cell into a plain map. Blank/garbage -> {}. A
 * value that is already an object (defensive) is returned as-is. */
function _parseAmountOverrides(v) {
  if (v == null || v === '') return {};
  if (typeof v === 'object') return v;
  try {
    var o = JSON.parse(String(v));
    return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
  } catch (_) {
    return {};
  }
}

/* Persist ONE manual collection-amount override without rewriting the whole
 * Clients sheet. Locates the client row by scanning the id column (like
 * _writeCreditsOwed / the SessionLog upsert), reads+merges that single JSON cell,
 * and writes it back. amount === null/'' deletes the key (revert to computed).
 * Fail-soft: no-hit (client deleted mid-flight) changes nothing and returns false. */
function _writePaymentAmountOverride(clientsSh, clientId, paymentId, amount, user) {
  _finGuard([clientId]);
  var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
  var ovCol = CLIENTS_HEADERS.indexOf('paymentAmountOverrides') + 1;
  var lastRow = clientsSh.getLastRow();
  if (lastRow < 2 || idCol < 1 || ovCol < 1 || !clientId || !paymentId) return false;
  var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (String(ids[r][0]) === String(clientId)) {
      var cell = clientsSh.getRange(r + 2, ovCol);
      var map = _parseAmountOverrides(cell.getValue());
      if (amount === null || amount === undefined || amount === '') {
        delete map[paymentId];
      } else {
        map[paymentId] = Number(amount);
      }
      cell.setValue(Object.keys(map).length ? JSON.stringify(map) : '');
      _stampClientRowAt(clientsSh, r + 2, user); // who/when
      return true;
    }
  }
  return false;
}

/* ===== Preferred house (בית מועדף) =========================================
 * Closed set of exact Hebrew labels. Mirrors PREFERRED_HOUSES in public/app.js
 * and the <option>s in public/index.html (a guard test pins all three). */
var PREFERRED_HOUSES = ['קיסריה עפרוני', 'קיסריה ריהאב', 'רעננה אשר', 'רעננה הפרדס', 'רמות השבים'];
var PREFERRED_HOUSE_MAX_LEN = 40;

/* Validate a preferredHouse value at a write boundary. Returns the canonical
 * value ('' = none) or null when it must be REJECTED. missing/null/'' -> ''.
 * Anything that is not a string, longer than PREFERRED_HOUSE_MAX_LEN, carries a
 * leading formula character (= + - @, defence in depth: no allowed label
 * starts with one) or is not EXACTLY one of PREFERRED_HOUSES after trimming is
 * rejected — never coerced to a near match. */
function _preferredHouseOrNull(v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' || v.length > PREFERRED_HOUSE_MAX_LEN) return null;
  var s = v.trim();
  if (s === '') return '';
  if (/^[=+\-@]/.test(s)) return null;
  return PREFERRED_HOUSES.indexOf(s) >= 0 ? s : null;
}

/* Persist ONE client's preferredHouse without rewriting the whole Clients
 * sheet (the _writeCreditsOwed pattern): locate the row by its id column, write
 * the single cell, stamp who/when. Fail-soft: no hit changes nothing. */
function _writePreferredHouse(clientsSh, clientId, value, user) {
  _finGuard([clientId]);
  var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
  var phCol = CLIENTS_HEADERS.indexOf('preferredHouse') + 1;
  var lastRow = clientsSh.getLastRow();
  if (lastRow < 2 || idCol < 1 || phCol < 1 || !clientId) return false;
  var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (String(ids[r][0]) === String(clientId)) {
      clientsSh.getRange(r + 2, phCol).setValue(value);
      _stampClientRowAt(clientsSh, r + 2, user); // who/when
      return true;
    }
  }
  return false;
}

/* setPreferredHouse action: INTERNAL write (OUTPATIENT_PROXY_SECRET, posted
 * same-origin through the Node proxy). Validates BEFORE taking the lock; a
 * rejected value writes nothing. A client with an active financial operation is
 * refused (its journal snapshot covers the whole row). */
function _setPreferredHouse(payload) {
  var clientId = String(payload && payload.clientId == null ? '' : payload.clientId).trim();
  if (!clientId) return { ok: false, error: 'missing_clientId' };
  var value = _preferredHouseOrNull(payload ? payload.preferredHouse : null);
  if (value === null) return { ok: false, error: 'invalid_preferred_house' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var ok;
    try {
      ok = _writePreferredHouse(sh, clientId, value, _requestUser(payload));
    } catch (err) {
      if (String(err && err.message) === 'financial_operation_pending') return { ok: false, error: 'financial_operation_pending' };
      throw err;
    }
    if (!ok) return { ok: false, error: 'client_not_found' };
    return { ok: true, preferredHouse: value };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _isDayCenterBilling(billingType) {
  return String(billingType == null ? '' : billingType).trim() === DAY_CENTER_BILLING;
}

/* _billingPrice(billingType, freqPerWeek?) -> price. Mirror of billingPrice():
 * day-center REQUIRES a valid frequency (3/5); flat types return the number;
 * unknown billing type throws. */
function _billingPrice(billingType, freqPerWeek) {
  var key = String(billingType == null ? '' : billingType).trim();
  if (_isDayCenterBilling(key)) {
    if (freqPerWeek === undefined || freqPerWeek === null || freqPerWeek === '') {
      throw new Error('ליווי יומי בקהילה requires frequencyPerWeek (3 or 5)');
    }
    var freq = Number(freqPerWeek);
    if (!_hasOwn(DAY_CENTER_MONTHLY_BY_FREQ, freq)) {
      throw new Error('Unsupported ליווי יומי בקהילה frequency: ' + freqPerWeek + ' (expected 3 or 5)');
    }
    return DAY_CENTER_MONTHLY_BY_FREQ[freq];
  }
  if (!_hasOwn(BILLING_PRICES, key)) {
    throw new Error('Unknown billing type: "' + key + '"');
  }
  return BILLING_PRICES[key];
}

/* ===== Session accounting + credits helpers ================================
 *
 * Monthly model (locked): a patient's paid quota = weekly frequency × 4, renewed
 * in full each month. A `happened` session beyond that month's quota auto-draws a
 * credit when one is available (the session is then free to the patient —
 * clientSessionValue 0 — but the therapist is still paid normally). A
 * therapist_cancelled session grants +1 credit, and so does patient_cancelled_notice
 * (the patient cancelled with 24 hours' notice or more). Credits carry forward across
 * months; the delivered (happened) count is implicitly per-month (we recount the
 * current month each time). creditsOwed lives on the Clients row, server-managed.
 */

/* A non-negative integer credit balance from any cell value (blank -> 0). */
function _toCredits(v) {
  var n = parseInt(v, 10);
  return (isNaN(n) || n < 0) ? 0 : n;
}

/* A sheet cell -> a finite number, else 0. Used to carry a frozen pay amount
 * across an upsert without a blank or a stray string becoming NaN in the sheet. */
function _toNumberOrZero(v) {
  if (v === '' || v === null || v === undefined) return 0;
  var n = Number(v);
  return isFinite(n) ? n : 0;
}

/* Weekly session frequency from the client's PLAN. sessionsPerWeek is stored as
 * a JSON breakdown ({"פרטני":2}) — sum the values; a bare number also works.
 * Returns a non-negative integer (0 = undeterminable). */
function _planWeeklyFrequency(client) {
  if (!client) return 0;
  var s = String(client.sessionsPerWeek == null ? '' : client.sessionsPerWeek).trim();
  if (!s) return 0;
  var total = 0;
  if (s.charAt(0) === '{') {
    try {
      var o = JSON.parse(s);
      Object.keys(o).forEach(function (k) { var n = parseInt(o[k], 10); if (!isNaN(n) && n > 0) total += n; });
    } catch (_) { return 0; }
  } else {
    var n = parseInt(s, 10);
    if (!isNaN(n) && n > 0) total = n;
  }
  return total;
}

/* Closed set of plan frequency units stored in the sessionsPerWeek `_units` blob
 * (2026-11-25: «שבועיים» = once every two weeks). Mirrors SESSION_UNITS in
 * public/charges-logic.js and public/app.js — keep in sync. */
var SESSION_UNITS = ['שבוע', 'שבועיים', 'חודש'];

/* Sessions per MONTH for `count` per `unit`: שבוע ×4, שבועיים ×2, חודש ×1; unknown or
 * blank unit → weekly (legacy). Mirrors sessionsPerMonth in public/charges-logic.js. */
function _sessionsPerMonth(count, unit) {
  var n = parseInt(count, 10);
  if (isNaN(n) || n <= 0) return 0;
  var u = String(unit == null ? '' : unit).trim();
  if (u === 'חודש') return n;
  if (u === 'שבועיים') return n * 2;
  return n * 4;
}

/* The plan's MONTHLY session quota (2026-11-05): each service's count × 4 for a weekly
 * unit, × 2 for a biweekly one («שבועיים», 2026-11-25), × 1 for a monthly one (`_units` — e.g. «מעקב פסיכיאטרי: 1 / חודש» used to count as
 * 4 per month). Bare numbers and services without a unit are weekly (the legacy rule). */
function _planMonthlyQuota(client) {
  if (!client) return 0;
  var s = String(client.sessionsPerWeek == null ? '' : client.sessionsPerWeek).trim();
  if (!s) return 0;
  if (s.charAt(0) !== '{') { var n0 = parseInt(s, 10); return (!isNaN(n0) && n0 > 0) ? n0 * 4 : 0; }
  var o; try { o = JSON.parse(s); } catch (_) { return 0; }
  var units = (o && typeof o._units === 'object' && o._units) || {};
  var total = 0;
  Object.keys(o).forEach(function (k) {
    if (k === '_units') return;
    total += _sessionsPerMonth(o[k], units[k]);
  });
  return total;
}

/* Sessions delivered («happened») for a client in a calendar month, from SessionLog rows. */
function _happenedInMonth(logRows, clientId, month, excludeSessionId) {
  var n = 0;
  for (var i = 0; i < logRows.length; i++) {
    var r = logRows[i];
    if (excludeSessionId && String(r.sessionId) === String(excludeSessionId)) continue;
    // A one-time session (טיפול חד פעמי) is outside the package: never counts toward the quota.
    if (String(r.oneTimeSessionId == null ? '' : r.oneTimeSessionId).trim() !== '') continue;
    if (String(r.clientId) === String(clientId) && r.outcome === 'happened' && _monthKey(r.date) === month) n++;
  }
  return n;
}

/* Calendar-month key (YYYY-MM) of a yyyy-MM-dd date string, or '' if absent /
 * unparseable (no month bucket -> quota cannot be applied). */
function _monthKey(dateStr) {
  var s = String(dateStr == null ? '' : dateStr).trim();
  return /^\d{4}-\d{2}/.test(s) ? s.slice(0, 7) : '';
}

/* Clients data version — the staleness signal (stale-save prevention,
 * 2026-08-30). A script-property integer counter bumped by every Clients
 * rewrite path a stale tab should be told about: _saveAll and
 * _restoreRemovedClient (both under the script lock — callers of these
 * helpers MUST hold it). getData returns the current value; the frontend
 * echoes it back on saveAll; an echo older than current flags the response
 * staleSave:true (the save still proceeds — merge-don't-drop makes it safe).
 * FAIL-OPEN: a payload with no echoed version (old clients) is never flagged.
 * Cell-level writers (creditsOwed, paymentAmountOverrides, …) deliberately do
 * NOT bump: those columns are already preserved by id on every save, so a
 * stale full save can't clobber them. */
var CLIENTS_DATA_VERSION_PROP = 'CLIENTS_DATA_VERSION';

function _readDataVersion() {
  var raw = PropertiesService.getScriptProperties().getProperty(CLIENTS_DATA_VERSION_PROP);
  var n = parseInt(raw, 10);
  return (isNaN(n) || n < 0) ? 0 : n;
}

function _bumpDataVersion() {
  var next = _readDataVersion() + 1;
  PropertiesService.getScriptProperties().setProperty(CLIENTS_DATA_VERSION_PROP, String(next));
  return next;
}

/* Append one tombstone row to "Clients-removed" per client row dropped from
 * (or, for the preserved-log, missing from a stale save of) Clients. `rows`
 * are _readAll(Clients) objects (dates already ISO strings, phones
 * recovered) — the row is preserved exactly as the app reads it, so a
 * restore writes back the same shape _writeAll would.
 * `explicitSet` maps the ids a caller declared as deliberate deletes; every
 * other row is recorded as `viaFallback` — 'saveAll-diff-preserved' for the
 * merge-don't-drop visibility log, defaulting to 'saveAll-diff' (the
 * historical stale-tab clobber signature) when not given.
 * appendRow per row (the לידים שהוסרו pattern); MUST be called under the
 * caller's script lock — this helper takes none of its own. */
function _appendClientTombstones(rows, explicitSet, viaFallback, deletedBy) {
  if (!rows || !rows.length) return 0;
  var fallback = viaFallback || 'saveAll-diff';
  var sh = _ensureSheet('Clients-removed', CLIENTS_REMOVED_HEADERS);
  var now = new Date().toISOString();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i] || {};
    var id = row.id != null ? String(row.id) : '';
    var via = (explicitSet && explicitSet[id]) ? 'explicit-delete' : fallback;
    // who/when: an explicit ✕ delete overwrites the snapshot's stamps with
    // now + the deleting user (deletedBy, may be blank) so the tombstone
    // answers "who deleted this and when"; preserve-log snapshots keep the
    // row's OWN last-edit stamps untouched.
    var explicit = via === 'explicit-delete';
    sh.appendRow(CLIENTS_REMOVED_HEADERS.map(function (h) {
      if (h === 'removedAt') return now;
      if (h === 'removedVia') return via;
      if (h === 'restoredAt') return '';
      if (explicit && h === 'updatedAt') return now;
      if (explicit && h === 'updatedBy') return String(deletedBy == null ? '' : deletedBy);
      var v = row[h];
      return (v === undefined || v === null) ? '' : v;
    }));
    Logger.log('clientTombstone: id=%s name=%s via=%s', id, String(row.name || ''), via);
  }
  return rows.length;
}

function _saveAll(payload) {
  // Serialize full-sheet rewrites so two overlapping saves can't clobber each
  // other (every other writer already takes this lock). If the lock can't be
  // acquired we return an error rather than writing lock-less — no write path
  // bypasses the lock, and it is always released in finally.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return { ok: false, error: 'Could not acquire lock (another save in progress) — try again' };
  }
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var leadsSh = _ensureSheet('Leads', LEADS_HEADERS);
    var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var leads = (payload && payload.leads) || [];
    var clients = (payload && payload.clients) || [];
    // who/when: the session user the Railway proxy injected from the SIGNED
    // cookie ('' for legacy cookies / the GET fallback). Never client-supplied.
    var user = _requestUser(payload);
    // creditsOwed is SERVER-MANAGED (mutated only by recordSessionOutcome). A
    // dashboard save carries the balance the client tab last loaded, which may be
    // stale — so NEVER trust the payload value: preserve the on-sheet balance by id
    // and only default a brand-new client (no existing row) to its payload/0.
    // paymentAmountOverrides is written one cell at a time by the dedicated
    // savePaymentAmountOverride path. A full-sheet save carries whatever the tab
    // last loaded, which may be stale — so preserve the on-sheet map by id and only
    // let a brand-new client (no existing row) seed from its payload value.
    var existingCredits = {};
    var existingOverrides = {};
    var existingById = {};
    var existing = _readAll(clientsSh, CLIENTS_HEADERS);
    for (var e = 0; e < existing.length; e++) {
      var eid = (existing[e] && existing[e].id != null) ? String(existing[e].id) : '';
      if (eid) {
        existingCredits[eid] = _toCredits(existing[e].creditsOwed);
        existingOverrides[eid] = existing[e].paymentAmountOverrides == null ? '' : existing[e].paymentAmountOverrides;
        existingById[eid] = existing[e];
      }
    }
    var existingLeadsById = Object.create(null);
    var existingLeads = _readAll(leadsSh, LEADS_HEADERS);
    for (var el = 0; el < existingLeads.length; el++) {
      var lid = (existingLeads[el] && existingLeads[el].id != null) ? String(existingLeads[el].id) : '';
      if (lid) existingLeadsById[lid] = existingLeads[el];
    }
    // One saved client owns a lead conversion. Check under the same lock,
    // before journal/tombstone/row writes: a stale tab can generate a new
    // client id for the lead another tab has already admitted.
    var conversionOwners = Object.create(null);
    existing.forEach(function (c) {
      if (c.fromLead) conversionOwners[String(c.fromLead)] = String(c.id);
    });
    for (var ci = 0; ci < clients.length; ci++) {
      var candidate = clients[ci], candidateId = String(candidate.id || '');
      var savedCandidate = existingById[candidateId];
      // The original referral remains attached to its saved client, including
      // when an older browser omits the field. Never silently move that link.
      if (savedCandidate && savedCandidate.fromLead) candidate.fromLead = savedCandidate.fromLead;
      var candidateLead = String(candidate.fromLead || '');
      if (!candidateLead) continue;
      var unchangedOwner = savedCandidate && String(savedCandidate.fromLead || '') === candidateLead;
      if (!unchangedOwner && conversionOwners[candidateLead] && conversionOwners[candidateLead] !== candidateId) {
        return { ok: false, error: 'lead_already_converted', existingClientId: conversionOwners[candidateLead] };
      }
      conversionOwners[candidateLead] = candidateId;
    }
    var stampedClients = 0;
    // Stale-save conflict refusal (PR 2): rows another person changed after
    // this tab loaded them are refused ONE BY ONE — the sheet row is written
    // back unchanged in the incoming row's place and the refusal is reported
    // in the additive `conflicts` response field (absent when none). The rest
    // of the save proceeds. Still under the script lock, still clear-and-
    // rewrite; the creditsOwed / paymentAmountOverrides preserve-by-id blocks
    // above/below are untouched.
    var conflicts = [];
    var reservedClients = Object.create(null);
    _finJournal().ops.filter(_finActive).forEach(function (op) { reservedClients[op.clientId] = true; });
    for (var i = 0; i < clients.length; i++) {
      // serviceType (2026-11-09 fix): the plan the person picked in the app is
      // AUTHORITATIVE. The clinical type only fills a BLANK serviceType — it
      // used to overwrite every save, collapsing a multi-type plan
      // («פרטני, ליווי יומי בקהילה, …») to the single clinical type.
      _fillBlankServiceType(clients[i]);
      var cid = (clients[i] && clients[i].id != null) ? String(clients[i].id) : '';
      clients[i].creditsOwed = _hasOwn(existingCredits, cid)
        ? existingCredits[cid]
        : _toCredits(clients[i].creditsOwed);
      clients[i].paymentAmountOverrides = _hasOwn(existingOverrides, cid)
        ? existingOverrides[cid]
        : (clients[i].paymentAmountOverrides == null ? '' : clients[i].paymentAmountOverrides);
      var existingRow = cid && _hasOwn(existingById, cid) ? existingById[cid] : null;
      // plannedExitDate: a payload WITHOUT the key comes from a tab running a
      // pre-column app.js — carry the sheet's value so it is never blanked
      // (and never reads as an edit). A sent value is validated: anything but
      // a real 'yyyy-MM-dd' calendar date is stored blank.
      clients[i].plannedExitDate = (clients[i] && _hasOwn(clients[i], 'plannedExitDate'))
        ? _isoDateOrBlank(clients[i].plannedExitDate)
        : (existingRow ? _isoDateOrBlank(existingRow.plannedExitDate) : '');
      // preferredHouse: written one cell at a time by setPreferredHouse, so a
      // full save carries the on-sheet value for an existing row (never an
      // edit). Only a brand-new client seeds it from its payload — validated;
      // a rejected value is not stored (blank).
      clients[i].preferredHouse = existingRow
        ? (existingRow.preferredHouse == null ? '' : existingRow.preferredHouse)
        : (_preferredHouseOrNull(clients[i].preferredHouse) || '');
      // billingMode (2026-11-04): like plannedExitDate — a payload WITHOUT the key
      // (pre-column tab) carries the sheet's value; a sent value is validated and
      // anything but a BILLING_MODES key is stored blank (= package). Never migrated.
      clients[i].billingMode = (clients[i] && _hasOwn(clients[i], 'billingMode'))
        ? _billingModeOrBlank(clients[i].billingMode)
        : (existingRow ? _billingModeOrBlank(existingRow.billingMode) : '');
      // complementaryType / privateTherapists (2026-11-09): same rule — a payload
      // WITHOUT the key (pre-column tab) carries the sheet's value; a sent value
      // is validated and anything invalid is stored blank.
      clients[i].complementaryType = (clients[i] && _hasOwn(clients[i], 'complementaryType'))
        ? _complementaryTypeOrBlank(clients[i].complementaryType)
        : (existingRow ? _complementaryTypeOrBlank(existingRow.complementaryType) : '');
      clients[i].privateTherapists = (clients[i] && _hasOwn(clients[i], 'privateTherapists'))
        ? _privateTherapistsOrBlank(clients[i].privateTherapists)
        : (existingRow ? _privateTherapistsOrBlank(existingRow.privateTherapists) : '');
      // patientTypeOverride (2026-11-18): same rule — a payload WITHOUT the key
      // (pre-column tab) carries the sheet's value; a sent value is validated
      // and anything but a PATIENT_TYPES key is stored blank (= automatic).
      clients[i].patientTypeOverride = (clients[i] && _hasOwn(clients[i], 'patientTypeOverride'))
        ? _patientTypeOrBlank(clients[i].patientTypeOverride)
        : (existingRow ? _patientTypeOrBlank(existingRow.patientTypeOverride) : '');
      // One client ID: an existing client keeps the sheet's; a new one takes its lead's
      // (the row on the sheet, never the browser's copy of it).
      _setDashboardIds(clients[i], existingRow,
        existingRow ? [] : [existingLeadsById[String(clients[i].fromLead || '')], clients[i]]);
      // OP-CRM-3A: an operational session (moneyScope 'ops', decided by the Node
      // proxy from the signed cookie — never by the browser) never saw the money
      // fields, so its snapshot cannot change them: existing rows keep the
      // sheet's values, brand-new rows start blank. Done BEFORE the diff so a
      // stripped field never reads as an edit.
      _opsPreserveMoney(payload, clients[i], existingRow, OPS_CLIENT_MONEY_KEYS);
      if (reservedClients[cid] && existingRow) {
        var pendingChanges = _clientDiffCols(clients[i], existingRow);
        if (pendingChanges.length) {
          var pendingConflict = _conflictEntry('client', clients[i], existingRow, pendingChanges, user);
          pendingConflict.reason = 'financial_operation_pending';
          conflicts.push(pendingConflict);
        }
        // Full browser snapshots include unrelated clients. Keep a reserved row
        // exactly as stored, including legacy blanks; let other rows proceed.
        clients[i] = existingRow;
        continue;
      }
      var conflictCols = _staleConflictCols(_clientDiffCols, clients[i], existingRow);
      if (conflictCols) {
        conflicts.push(_conflictEntry('client', clients[i], existingRow, conflictCols, user));
        clients[i] = existingRow; // the sheet's row, byte-for-byte, stamps included
        continue;
      }
      // who/when (SERVER-OWNED stamps): compare the row about to be written
      // against its on-sheet row on the non-meta columns. Changed or new ->
      // stamp now + user; an unchanged echo carries the SHEET's stamps.
      // Payload stamps are never trusted in either case.
      if (_reconcileStamps(_clientDiffCols, clients[i], existingRow, user).length) stampedClients++;
    }
    // Staleness signal (stale-save prevention): the frontend echoes back the
    // dataVersion it loaded; an echo older than current means another device
    // wrote Clients since this tab loaded. The save still proceeds — merge-
    // don't-drop below makes it safe — but the response carries
    // staleSave:true so the tab can toast + reload. FAIL-OPEN: a payload with
    // no echoed version (old clients) is not flagged by the version check.
    // The lead reconciliation below can independently detect a stale snapshot.
    var curVersion = _readDataVersion();
    var echoedRaw = payload ? payload.dataVersion : null;
    var echoed = (echoedRaw === undefined || echoedRaw === null || echoedRaw === '') ? NaN : Number(echoedRaw);
    var staleSave = isFinite(echoed) && echoed < curVersion;
    // Row-loss guard + merge-don't-drop (stale-tab clobber): any id currently
    // on the sheet but MISSING from the incoming array would be erased by the
    // clear-and-rewrite below. explicitRemovedIds carries the ids the ✕
    // permanent-delete flow removed on purpose — those are tombstoned
    // 'explicit-delete' and actually dropped, exactly as before. Every OTHER
    // missing id is the stale-tab clobber signature (2026-08-09: a stale
    // tab's save dropped 2 patients): its row is PRESERVED in the rewrite
    // with its current on-sheet values, and logged to Clients-removed as
    // 'saveAll-diff-preserved' for visibility — a log entry, not a removal.
    var incomingIds = {};
    for (var n = 0; n < clients.length; n++) {
      var nid = (clients[n] && clients[n].id != null) ? String(clients[n].id) : '';
      if (nid) incomingIds[nid] = true;
    }
    var explicitSet = {};
    var explicitList = (payload && payload.explicitRemovedIds) || [];
    for (var x = 0; x < explicitList.length; x++) {
      var xid = explicitList[x] == null ? '' : String(explicitList[x]);
      if (xid) explicitSet[xid] = true;
    }
    var explicitDropRows = [];
    var preservedRows = [];
    for (var d = 0; d < existing.length; d++) {
      var did = (existing[d] && existing[d].id != null) ? String(existing[d].id) : '';
      if (did && !incomingIds[did]) {
        if (explicitSet[did]) explicitDropRows.push(existing[d]);
        else preservedRows.push(existing[d]);
      }
    }
    _finGuardRewrite(clientsSh, CLIENTS_HEADERS, clients.concat(preservedRows));
    var tombstoned = _appendClientTombstones(explicitDropRows, explicitSet, null, user);
    // Preserved-log dedupe: a tab that stays stale re-sends the same short
    // list on every save. Skip the log row when the NEWEST tombstone for the
    // id is already an open (restoredAt blank) 'saveAll-diff-preserved' —
    // one log entry per stale episode, not one per keystroke.
    var preservedToLog = preservedRows;
    if (preservedRows.length) {
      var tombSh = _ensureSheet('Clients-removed', CLIENTS_REMOVED_HEADERS);
      var tombRows = _readAll(tombSh, CLIENTS_REMOVED_HEADERS);
      var latestTomb = {};
      for (var t = 0; t < tombRows.length; t++) {
        var tIt = (tombRows[t] && tombRows[t].id != null) ? String(tombRows[t].id) : '';
        if (tIt) latestTomb[tIt] = tombRows[t];
      }
      preservedToLog = preservedRows.filter(function (r) {
        var lt = latestTomb[String(r.id)];
        return !(lt && lt.removedVia === 'saveAll-diff-preserved' && !lt.restoredAt);
      });
      tombstoned += _appendClientTombstones(preservedToLog, null, 'saveAll-diff-preserved');
      // Merge: keep the preserved rows in the rewrite, current on-sheet
      // values untouched — the payload never knew them, so the payload
      // cannot rewrite them (their who/when stamps ride along unchanged:
      // a preserved row is never re-stamped).
      for (var p = 0; p < preservedRows.length; p++) clients.push(preservedRows[p]);
    }
    // Leads also arrive as a full browser snapshot. Absence alone is NOT a
    // deletion: another tab or createLead may have added the row meanwhile.
    // Resolve conversions against the FINAL clients (after conflict refusal
    // and preservation), not an unaccepted client edit from the payload.
    var convertedLeadIds = Object.create(null);
    for (var cl = 0; cl < clients.length; cl++) {
      var fromLead = clients[cl].fromLead == null ? '' : String(clients[cl].fromLead);
      if (fromLead) convertedLeadIds[fromLead] = true;
    }
    // removeLead already archives intentional removals. Read only its id
    // column; do not create/mutate the archive or load its other fields.
    // A restored, currently live row takes precedence over an old archive id.
    var removedLeadIds = Object.create(null);
    var needsRemovalCheck = false;
    for (var nl = 0; nl < leads.length; nl++) {
      var candidateId = (leads[nl] && leads[nl].id != null) ? String(leads[nl].id) : '';
      if (candidateId && !existingLeadsById[candidateId] && !convertedLeadIds[candidateId]) {
        needsRemovalCheck = true;
        break;
      }
    }
    // Ordinary edits of live leads need no additional archive sheet read.
    var removedLeadsSh = needsRemovalCheck ? _ss().getSheetByName('לידים שהוסרו') : null;
    var removedLeadCount = removedLeadsSh ? removedLeadsSh.getLastRow() - 1 : 0;
    if (removedLeadCount > 0) {
      var removedLeadValues = removedLeadsSh.getRange(2, REMOVED_LEADS_HEADERS.indexOf('id') + 1, removedLeadCount, 1).getValues();
      for (var rl = 0; rl < removedLeadValues.length; rl++) {
        var removedLeadId = removedLeadValues[rl][0] == null ? '' : String(removedLeadValues[rl][0]);
        if (removedLeadId) removedLeadIds[removedLeadId] = true;
      }
    }
    var incomingLeadIds = Object.create(null);
    var acceptedLeads = [];
    for (var il = 0; il < leads.length; il++) {
      var incomingLeadId = (leads[il] && leads[il].id != null) ? String(leads[il].id) : '';
      if (incomingLeadId && (convertedLeadIds[incomingLeadId] ||
          (removedLeadIds[incomingLeadId] && !existingLeadsById[incomingLeadId]))) {
        staleSave = true; // refresh the tab so a removed/converted lead disappears
        continue;
      }
      if (incomingLeadId) incomingLeadIds[incomingLeadId] = true;
      acceptedLeads.push(leads[il]);
    }
    var preservedLeads = 0;
    for (var pl = 0; pl < existingLeads.length; pl++) {
      var preservedLeadId = (existingLeads[pl] && existingLeads[pl].id != null) ? String(existingLeads[pl].id) : '';
      if (preservedLeadId && !incomingLeadIds[preservedLeadId] && !convertedLeadIds[preservedLeadId]) {
        acceptedLeads.push(existingLeads[pl]);
        preservedLeads++;
      }
    }
    leads = acceptedLeads;
    if (preservedLeads) staleSave = true;
    // Same who/when and per-row conflict rules as before. Preserved rows are
    // unchanged echoes of their on-sheet values, so their stamps stay intact.
    var stampedLeads = 0;
    for (var li = 0; li < leads.length; li++) {
      var lidIn = (leads[li] && leads[li].id != null) ? String(leads[li].id) : '';
      var existingLead = lidIn && _hasOwn(existingLeadsById, lidIn) ? existingLeadsById[lidIn] : null;
      // preferredHouse is set only by createLead: carry the on-sheet value for
      // an existing lead; a new browser-created lead gets a validated value.
      if (leads[li] && typeof leads[li] === 'object') {
        leads[li].preferredHouse = existingLead
          ? (existingLead.preferredHouse == null ? '' : existingLead.preferredHouse)
          : (_preferredHouseOrNull(leads[li].preferredHouse) || '');
        _setDashboardIds(leads[li], existingLead, [leads[li]]); // one client ID: never an edit
        _opsPreserveMoney(payload, leads[li], existingLead, OPS_LEAD_MONEY_KEYS); // OP-CRM-3A
        // Contact person: a payload WITHOUT the key comes from a tab loaded before the columns
        // existed — keep the sheet's value (never blank it); a sent value is validated.
        for (var lc = 0; lc < LEAD_CONTACT_COLUMNS.length; lc++) {
          var lcCol = LEAD_CONTACT_COLUMNS[lc];
          leads[li][lcCol] = _hasOwn(leads[li], lcCol)
            ? _leadContactValue(lcCol, leads[li][lcCol])
            : (existingLead && existingLead[lcCol] != null ? existingLead[lcCol] : '');
        }
      }
      var leadConflictCols = _staleConflictCols(_leadDiffCols, leads[li], existingLead);
      if (leadConflictCols) {
        conflicts.push(_conflictEntry('lead', leads[li], existingLead, leadConflictCols, user));
        leads[li] = existingLead;
        continue;
      }
      if (_reconcileStamps(_leadDiffCols, leads[li], existingLead, user).length) stampedLeads++;
    }
    _writeAll(leadsSh, LEADS_HEADERS, leads);
    _writeAll(clientsSh, CLIENTS_HEADERS, clients);
    var newVersion = _bumpDataVersion();
    var result = {
      ok: true,
      savedLeads: leads.length,
      savedClients: clients.length,
      tombstoned: tombstoned,
      preserved: preservedRows.length,
      preservedLeads: preservedLeads,
      staleSave: staleSave,
      dataVersion: newVersion,
      // who/when: rows whose stamps were rewritten by this save (changed or
      // new). Additive — old clients ignore it.
      stamped: { clients: stampedClients, leads: stampedLeads },
      // Self-conflict fix (discharge-persist): the updatedAt each row now
      // holds on the sheet, by id, so the tab can refresh the stamp it echoes
      // on its NEXT save. Without this a second edit of the same row from the
      // same tab was refused as a "stale" conflict against the tab's own first
      // edit. Additive — old clients ignore it. Stamps only, no row content.
      stamps: { clients: _stampMapById(clients), leads: _stampMapById(leads) }
    };
    // Additive: the rows this save was REFUSED for (stale-save conflict
    // refusal), each { id, name, sheetUpdatedAt, sheetUpdatedBy, changed }.
    // Absent — not an empty array — when nothing was refused.
    if (conflicts.length) result.conflicts = conflicts;
    return result;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Clients-removed tombstones: admin read + restore ====================
 * The recovery surface over the Clients-removed sheet written by
 * _appendClientTombstones. Internal dashboard actions (same trust level as
 * getData / mergeClients — posted same-origin through the Node proxy). */

/* Read every un-restored tombstone (restoredAt blank), in sheet order (oldest
 * first — a row removed twice appears twice; the restore below always picks
 * the LATEST). */
function _getRemovedClients() {
  var sh = _ensureSheet('Clients-removed', CLIENTS_REMOVED_HEADERS);
  var rows = _readAll(sh, CLIENTS_REMOVED_HEADERS);
  var open = [];
  for (var i = 0; i < rows.length; i++) {
    // 'saveAll-diff-preserved' rows are merge-don't-drop LOG entries — the
    // client row is still live on Clients, nothing to restore. Listing them
    // here would show live patients under מטופלים שנמחקו.
    if (!rows[i].restoredAt && rows[i].removedVia !== 'saveAll-diff-preserved') open.push(rows[i]);
  }
  return { ok: true, removed: open };
}

/* Restore ONE tombstoned client by id: copy the client columns of the LATEST
 * un-restored tombstone back to Clients (appendRow) and stamp that
 * tombstone's restoredAt. Guards: a live Clients row with the id →
 * 'already_active' (never a duplicate); no un-restored tombstone →
 * 'not_found'. The row comes back EXACTLY as it was removed — status
 * included. Tombstones stay append-only: restore never deletes or rewrites a
 * tombstone beyond the restoredAt stamp, so the audit trail survives. */
function _restoreRemovedClient(payload) {
  var id = String(payload && payload.id != null ? payload.id : '').trim();
  if (!id) return { ok: false, error: 'missing_id' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([id]);
    var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var clients = _readAll(clientsSh, CLIENTS_HEADERS);
    for (var c = 0; c < clients.length; c++) {
      if (String(clients[c].id) === id) return { ok: false, error: 'already_active' };
    }
    var sh = _ensureSheet('Clients-removed', CLIENTS_REMOVED_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var vals = sh.getRange(2, 1, lastRow - 1, CLIENTS_REMOVED_HEADERS.length).getValues();
    var idIdx  = CLIENTS_REMOVED_HEADERS.indexOf('id');
    var resIdx = CLIENTS_REMOVED_HEADERS.indexOf('restoredAt');
    // Bottom-up: a row can be removed + restored more than once — the latest
    // un-restored tombstone is the one to bring back.
    var rowIdx = -1;
    for (var r = vals.length - 1; r >= 0; r--) {
      var restored = vals[r][resIdx];
      if (String(vals[r][idIdx]) === id && (restored === '' || restored === null)) { rowIdx = r; break; }
    }
    if (rowIdx === -1) return { ok: false, error: 'not_found' };
    var tomb = {};
    for (var h = 0; h < CLIENTS_REMOVED_HEADERS.length; h++) {
      tomb[CLIENTS_REMOVED_HEADERS[h]] = vals[rowIdx][h];
    }
    // who/when: a restore is a Clients write by the restoring user — stamp the
    // row that comes back (tombstone stamps describe the removal, not this).
    _stampRow(tomb, _requestUser(payload));
    clientsSh.appendRow(CLIENTS_HEADERS.map(function (hh) {
      var v = tomb[hh];
      return (v === undefined || v === null) ? '' : v;
    }));
    sh.getRange(rowIdx + 2, resIdx + 1).setValue(new Date().toISOString());
    // Restore is a Clients write a stale tab should be told about — bump the
    // staleness counter so tabs loaded before the restore get staleSave:true
    // on their next save (still under this function's lock).
    var newVersion = _bumpDataVersion();
    Logger.log('restoreRemovedClient: id=%s name=%s', id, String(tomb.name || ''));
    return { ok: true, restored: true, id: id, name: String(tomb.name || ''), dataVersion: newVersion };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Payments =====
 * id is deterministic (built on the client) so the same monthly /
 * single / bundle bill always upserts into the same row. */

/* Payments sheet + the text-format guard on the two APPENDED coverage
 * columns. The global _formatPhoneColumns rule covers phones and stamps only,
 * so these are forced here — scoped to this sheet, nothing else changes. */
function _ensurePaymentsSheet() {
  var sh = _ensureSheet('Payments', PAYMENTS_HEADERS);
  var maxRows = sh.getMaxRows();
  if (maxRows >= 2) {
    for (var i = 0; i < PAYMENT_TEXT_COLUMNS.length; i++) {
      var c = PAYMENTS_HEADERS.indexOf(PAYMENT_TEXT_COLUMNS[i]);
      if (c >= 0) sh.getRange(2, c + 1, maxRows - 1, 1).setNumberFormat('@');
    }
  }
  return sh;
}

/* Do (y, m1, day) name a day that actually exists? Feb 30 and month 13 do not;
 * Date rolls both over silently, so the parts are compared back. Mirrors
 * isRealCalendarDate() in public/credits-ledger.js. */
function _isRealCalendarDate(y, m1, day) {
  if (!(m1 >= 1 && m1 <= 12) || !(day >= 1 && day <= 31)) return false;
  var d = new Date(y, m1 - 1, day);
  return d.getFullYear() === y && d.getMonth() === m1 - 1 && d.getDate() === day;
}

/* Normalize ONE coverage-period cell to bare 'YYYY-MM-DD'.
 *   ''   — blank / absent (legal: it means "infer")
 *   null — present but unusable (the caller refuses; nothing is coerced)
 *
 * Deliberately stricter than _asISODate(), which heals what it reads: a value
 * being WRITTEN must be refused, not healed — quietly turning garbage into ''
 * would store "infer" for a period somebody meant to record. Three shapes
 * only: a bare ISO date naming a REAL day, a full ISO timestamp, and a Date
 * cell (both read through the SPREADSHEET timezone, never toISOString, which
 * lands a day early in Israel). A loose '2026-1-5' is refused rather than
 * handed to new Date(), whose tolerance is engine-dependent and would fork the
 * rule away from the client mirror. EXACT MIRROR of coverageDateISO() in
 * public/credits-ledger.js; a parity sweep pins the two together. */
function _coverageDateISO(v) {
  if (v === null || v === undefined || v === '') return '';
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return Utilities.formatDate(v, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
  }
  if (typeof v !== 'string') return null;   // a number/boolean/object is not a date
  var t = v.trim();
  if (!t) return '';
  var m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return _isRealCalendarDate(Number(m[1]), Number(m[2]), Number(m[3])) ? t : null;
  }
  if (!/^\d{4}-\d{2}-\d{2}T/.test(t)) return null;
  var ts = new Date(t);
  if (isNaN(ts.getTime())) return null;
  return Utilities.formatDate(ts, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
}

/* SERVER-SIDE validation of a payment's recorded coverage period — THE
 * AUTHORITY, mirroring coveragePeriodError() in public/credits-ledger.js. The
 * client checks the same rule for immediate feedback, but a hand-built POST
 * bypasses the client entirely, so nothing reaches the Payments sheet without
 * passing here.
 *
 * Returns '' when acceptable, otherwise the Hebrew reason, surfaced to the
 * caller as { ok:false, error } — never swallowed, never "fixed" by writing a
 * guessed period.
 *
 * REFUSED: a half-filled pair, a malformed date, a day that does not exist, an
 * end before its start, a span longer than COVERAGE_MAX_DAYS.
 * NOT REFUSED: a blank pair (means "use the inferred cycle" — what every
 * historical row carries), and overlaps or gaps against OTHER rows, which are
 * legitimate (two months paid at once, a skipped month, a re-dated cycle) and
 * which the credits ledger already de-duplicates day by day. */
function _coveragePeriodError(startRaw, endRaw) {
  /* PRESENCE first, then validity — the same order as the client. Deciding
   * "half-filled" from the PARSED value would report '' + 'garbage' as a
   * malformed date here and as a missing date there, and the two messages must
   * match (parity is asserted in test/payment-coverage-period.test.js). */
  var rawS = (startRaw === null || startRaw === undefined) ? '' : String(startRaw).trim();
  var rawE = (endRaw === null || endRaw === undefined) ? '' : String(endRaw).trim();
  if (!rawS && !rawE) return '';
  if (!rawS || !rawE) return 'יש למלא גם תאריך התחלה וגם תאריך סיום לתקופת הכיסוי';
  var s = _coverageDateISO(startRaw), e = _coverageDateISO(endRaw);
  if (!s || !e) return 'תאריך לא תקין בתקופת הכיסוי';
  // Local-midnight Dates from the PARTS — never Date.parse, which reads a bare
  // ISO date as UTC midnight.
  var sp = s.split('-'), ep = e.split('-');
  var ds = new Date(Number(sp[0]), Number(sp[1]) - 1, Number(sp[2]));
  var de = new Date(Number(ep[0]), Number(ep[1]) - 1, Number(ep[2]));
  if (isNaN(ds.getTime()) || isNaN(de.getTime())) return 'תאריך לא תקין בתקופת הכיסוי';
  if (de.getTime() < ds.getTime()) return 'תאריך הסיום מוקדם מתאריך ההתחלה';
  // Math.round absorbs the ±1h a DST switch injects between local midnights.
  var days = Math.round((de.getTime() - ds.getTime()) / 86400000) + 1;
  if (days > COVERAGE_MAX_DAYS) {
    return 'תקופת כיסוי ארוכה מדי (' + days + ' ימים, המקסימום ' + COVERAGE_MAX_DAYS + ')';
  }
  return '';
}

function _getPayments() {
  var sh = _ensurePaymentsSheet();
  return { ok: true, payments: _readAll(sh, PAYMENTS_HEADERS) };
}

/* ===== Credits / refunds ledger =============================================
 *
 * The WRITE half of the credits ledger. The CALCULATION lives in
 * public/credits-ledger.js (pure, test-covered, browser + Node); nothing is
 * recomputed here — the server validates, derives payoutDate, mints the id and
 * owns the stamps. See CREDIT_COLUMNS above for the schema contract.
 *
 * MONEY ONLY: no session or cancellation logic, and no relation to
 * Clients.creditsOwed (the per-session balance _recordSessionOutcome keeps).
 */

/* Today in the spreadsheet timezone as 'YYYY-MM-DD'. */
function _todayISODate() {
  return Utilities.formatDate(
    new Date(), Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
}

/* Any date-ish cell -> bare 'YYYY-MM-DD', or '' when unusable. A Date cell is
 * read through the SPREADSHEET timezone (never toISOString, which would shift
 * the day back in Israel). Mirrors isoDate() in public/credits-ledger.js. */
function _asISODate(v) {
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return '';
    return Utilities.formatDate(v, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
  }
  var s = String(v == null ? '' : v).trim();
  var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? (m[1] + '-' + m[2] + '-' + m[3]) : '';
}

/* Credits sheet + the text-format guard on its own date/month columns. The
 * global _formatPhoneColumns rule only covers phones and updatedAt/updatedBy,
 * so the credit-specific text columns are forced here — scoped to this sheet,
 * nothing else changes. */
function _ensureCreditsSheet() {
  var sh = _ensureSheet(CREDITS_SHEET, CREDIT_COLUMNS);
  var maxRows = sh.getMaxRows();
  if (maxRows >= 2) {
    for (var i = 0; i < CREDIT_TEXT_COLUMNS.length; i++) {
      var c = CREDIT_COLUMNS.indexOf(CREDIT_TEXT_COLUMNS[i]);
      if (c >= 0) sh.getRange(2, c + 1, maxRows - 1, 1).setNumberFormat('@');
    }
  }
  return sh;
}

function _getCredits() {
  var sh = _ensureCreditsSheet();
  return { ok: true, credits: _readAll(sh, CREDIT_COLUMNS) };
}

/* Deterministic credit id. The SERVER mints every persisted id (it owns the seq
 * counter under the lock). */
function _creditId(clientId, allocationMonth, seq) {
  return 'credit::' + clientId + '::' + allocationMonth + '::' + seq;
}

/* The 15th of the next month on or after decidedDate ('YYYY-MM-DD'): decided on
 * the 1st–15th -> the 15th of that month; the 16th onward -> the 15th of the
 * following month. Pure string arithmetic on the parts (no Date object, so no
 * timezone can shift it). Mirrors payoutDateFor() in public/credits-ledger.js —
 * THIS copy is authoritative on write; the client's only previews. */
function _payoutDateFor(decidedISO) {
  var m = String(decidedISO || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  var y = Number(m[1]), mo = Number(m[2]);
  if (Number(m[3]) > CREDIT_PAYOUT_DAY) { mo += 1; if (mo > 12) { mo = 1; y += 1; } }
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + CREDIT_PAYOUT_DAY).slice(-2);
}

/* Free-text sanitizer for credit fields: angle brackets and control characters
 * stripped, trimmed, length-capped. Every string the client sends goes through
 * it before it reaches a cell. */
function _creditStr(v, max) {
  return String(v == null ? '' : v)
    .replace(/[<>\u0000-\u001f]/g, '')
    .trim()
    .slice(0, max);
}
/* Finite, non-negative money -> 2dp. null (a REFUSAL signal) for anything else;
 * '' / null / undefined also return null so the caller decides the default. */
function _creditAmount(v) {
  if (v === '' || v === null || v === undefined) return null;
  var n = Number(v);
  if (!isFinite(n) || n < 0) return null;
  return Math.round(n * 100) / 100;
}
/* '' (absent, allowed) or a valid 'YYYY-MM-DD'; null when present-but-unparseable
 * so the caller can REFUSE rather than silently blank a date. */
function _creditDate(v) {
  if (v === undefined || v === null || v === '') return '';
  var iso = _asISODate(v);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso : null;
}

/**
 * Create or edit ONE credit row. Every field is validated HERE — the client
 * value is never trusted, even though the UI validates too:
 *   - creditType ∈ CREDIT_TYPES, status ∈ CREDIT_STATUSES, allocationMonth
 *     'YYYY-MM', amounts finite and ≥ 0, clientId present;
 *   - amount ≠ calculatedAmount without a non-empty overrideReason -> REFUSED
 *     (override_reason_required); 'other' without a reason -> REFUSED;
 *   - status 'paid' without paidDate AND method -> REFUSED (marking paid is an
 *     explicit action, never automatic when payoutDate passes); a non-paid
 *     status carries no paidDate;
 *   - decidedDate defaults to today (spreadsheet tz); payoutDate is ALWAYS
 *     re-derived from it, whatever the payload claims;
 *   - CREATE (no id in the payload): id minted here under the lock; basis
 *     stored as JSON; createdAt/By + updatedAt/By stamped from the server clock
 *     and the proxy-injected (signed-cookie) user;
 *   - EDIT (id present): the row must exist (unknown_credit otherwise — a
 *     client never mints ids); only CREDIT_EDITABLE_COLUMNS are taken from the
 *     payload, everything else is carried from the SHEET (calculatedAmount is
 *     never overwritten by the edited amount); a payload updatedAt that differs
 *     from the sheet's REFUSES the write as a stale-save conflict.
 * A ZERO amount is a valid row — "no refund owed" is a decision, not silence.
 */
/* A hospitalization credit used in OUT (2026-12-03, CHANGELOG-active-patient-credit.md).
 * Sandra: ורד starts it in the Dashboard on a credit whose exact amount Sandra approved; it closes there
 * as «מומש בטיפולי חוץ» and opens here as a credit taken off the patient's next payments.
 * POST action=receiveHospitalizationCredit, secret HOSPITAL_CREDIT_SECRET (server-to-server only):
 *   { creditUid, amount, phone, patientName, approvedAt, approvedBy }
 * - optional identity (2026-12-26): dashboardPatientId, dashboardPersonId, outpatientIds (the Outpatient
 *   leads the Dashboard itself created for this person). Matched to EXACTLY ONE active client (not
 *   ended / not inactive) by those exact ids; only when they name nobody, by the canonical phone —
 *   and then never a client whose stored person id says it is somebody else (a shared family phone).
 *   None or several → refused, nothing written (the Dashboard keeps its credit open);
 * - idempotent on creditUid: the same transfer again returns the credit it already created;
 * - the new credit: hospitalization_overpaid, settlement deduct, the approved amount, pending; the
 *   Dashboard reference and approval in `basis` (no free text from the Dashboard is copied). */
var HOSPITAL_CREDIT_UID_RE = /^crd-[A-Za-z0-9-]{8,80}$/;
function _receiveHospitalizationCredit(payload) {
  var p = payload || {};
  var uid = String(p.creditUid == null ? '' : p.creditUid).trim();
  if (!HOSPITAL_CREDIT_UID_RE.test(uid)) return { ok: false, error: 'bad_credit_uid' };
  var amount = Number(p.amount);
  if (!isFinite(amount) || !(amount > 0) || Math.round(amount * 100) !== amount * 100 || amount > 1000000) return { ok: false, error: 'bad_amount' };
  var ph = _canonicalPhone(p.phone);
  var ids = _dashboardIds(p), leadIds = Object.create(null), byId = !!(ids.dashboardPatientId || ids.dashboardPersonId);
  (Array.isArray(p.outpatientIds) ? p.outpatientIds.slice(0, 20) : []).forEach(function (x) {
    var id = _dashboardIdOrBlank(x);
    if (id) { leadIds[id] = true; byId = true; }
  });
  if (!ph.phone && !byId) return { ok: false, error: 'bad_phone' };
  var approvedAt = String(p.approvedAt == null ? '' : p.approvedAt).slice(0, 40);
  var approvedBy = String(p.approvedBy == null ? '' : p.approvedBy).slice(0, 60);
  if (!approvedAt || !approvedBy) return { ok: false, error: 'not_approved' };
  // idempotent: this Dashboard credit was already received
  var csh = _ss().getSheetByName(CREDITS_SHEET);
  var rows = csh ? _readAll(csh, CREDIT_COLUMNS) : [];
  for (var i = 0; i < rows.length; i++) {
    var b = {};
    try { b = JSON.parse(String(rows[i].basis || '{}')) || {}; } catch (_) { b = {}; }
    if (b.source === 'dashboard' && b.creditUid === uid) {
      if (Number(rows[i].amount) !== amount && String(rows[i].status) === 'pending') return { ok: false, error: 'amount_mismatch', creditId: String(rows[i].id) };
      return { ok: true, already: true, creditId: String(rows[i].id), clientId: String(rows[i].clientId) };
    }
  }
  var active = _readAll(_ensureSheet('Clients', CLIENTS_HEADERS), CLIENTS_HEADERS).filter(function (c) {
    var st = String(c.status == null ? '' : c.status).trim();
    return st !== 'סיים טיפול' && st !== 'לא פעיל';
  });
  var clients = active.filter(function (c) {
    return (ids.dashboardPersonId && String(c.dashboardPersonId || '') === ids.dashboardPersonId) ||
      (ids.dashboardPatientId && String(c.dashboardPatientId || '') === ids.dashboardPatientId) ||
      (c.fromLead && leadIds[String(c.fromLead)] === true);
  });
  if (!clients.length) {
    if (!ph.phone) return { ok: false, error: 'client_not_found' };
    clients = active.filter(function (c) {
      return _crossAppPhone(c).phone === ph.phone &&
        !(ids.dashboardPersonId && c.dashboardPersonId && String(c.dashboardPersonId) !== ids.dashboardPersonId);
    });
  }
  if (clients.length === 0) return { ok: false, error: 'client_not_found' };
  if (clients.length > 1) return { ok: false, error: 'client_ambiguous' };
  var c = clients[0], today = _todayISODate();
  var res = _upsertCredit({
    clientId: String(c.id), clientName: String(c.name || ''), creditType: 'hospitalization_overpaid',
    allocationMonth: today.slice(0, 7), calculatedAmount: amount, amount: amount,
    reason: 'זיכוי מאשפוז — הועבר מהדשבורד', approvedBy: approvedBy, decidedDate: today, status: 'pending',
    settlement: 'deduct', notes: '',
    basis: JSON.stringify({ source: 'dashboard', creditUid: uid, approvedAt: approvedAt, approvedBy: approvedBy, approvedAmount: amount })
  }, 'Dashboard', { fromDashboard: true, creditUid: uid });
  if (!res || !res.ok) return res || { ok: false, error: 'credit_not_saved' };
  var out = { ok: true, creditId: String(res.credit.id), clientId: String(res.credit.clientId || c.id) };
  if (res.already) out.already = true;
  return out;
}

/* `internal` (2026-12-03) is a SERVER-SIDE flag object, never read from a request body:
 * { fromDashboard: true } only from _receiveHospitalizationCredit. */
function _upsertCredit(credit, user, internal) {
  if (!credit || typeof credit !== 'object') return { ok: false, error: 'missing_credit' };
  var fromDashboard = !!(internal && internal.fromDashboard === true);
  var stampUser = String(user == null ? '' : user);

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureCreditsSheet();
    var idIdx = CREDIT_COLUMNS.indexOf('id');
    var lastRow = sh.getLastRow();
    var nowIso = new Date().toISOString();
    var existing = lastRow > 1
      ? sh.getRange(2, 1, lastRow - 1, CREDIT_COLUMNS.length).getValues()
      : [];

    var wantId = _creditStr(credit.id, 200);
    var record, targetRow = 0;
    // Dashboard transfer: the same creditUid twice never makes two credits — re-checked HERE, under the
    // lock, so two concurrent deliveries cannot both pass the receiver's fast-path check.
    if (fromDashboard && internal.creditUid) {
      var basisIdx = CREDIT_COLUMNS.indexOf('basis');
      for (var bi = 0; bi < existing.length; bi++) {
        var bb = {};
        try { bb = JSON.parse(String(existing[bi][basisIdx] || '{}')) || {}; } catch (_) { bb = {}; }
        if (bb.source === 'dashboard' && bb.creditUid === internal.creditUid) {
          var dup = {};
          for (var bc = 0; bc < CREDIT_COLUMNS.length; bc++) dup[CREDIT_COLUMNS[bc]] = existing[bi][bc];
          return { ok: true, already: true, credit: dup };
        }
      }
    }

    if (wantId) {
      // ---- EDIT ----
      var rowIdx = -1;
      for (var i = 0; i < existing.length; i++) {
        if (String(existing[i][idIdx]) === wantId) { rowIdx = i; break; }
      }
      if (rowIdx < 0) return { ok: false, error: 'unknown_credit', id: wantId };
      var sheetObj = {};
      for (var c = 0; c < CREDIT_COLUMNS.length; c++) {
        sheetObj[CREDIT_COLUMNS[c]] = existing[rowIdx][c];
      }

      // Stale-save refusal: the stamp this tab loaded vs the sheet's now.
      var seenStamp  = _creditStr(credit.updatedAt, 60);
      var sheetStamp = _creditStr(sheetObj.updatedAt, 60);
      if (sheetStamp !== '' && seenStamp !== '' && seenStamp !== sheetStamp) {
        var conflict = {
          id: wantId,
          name: String(sheetObj.clientName || ''),
          clientId: String(sheetObj.clientId || ''),
          sheetUpdatedAt: sheetStamp,
          sheetUpdatedBy: String(sheetObj.updatedBy || '')
        };
        logAudit_('credit_save_conflict', '_upsertCredit', String(sheetObj.clientId || ''),
          conflict.name, { seenUpdatedAt: seenStamp, updatedBy: stampUser, conflict: conflict });
        return { ok: false, error: 'conflict', conflicts: [conflict] };
      }

      record = {};
      for (var sk in sheetObj) {
        if (Object.prototype.hasOwnProperty.call(sheetObj, sk)) record[sk] = sheetObj[sk];
      }
      for (var k = 0; k < CREDIT_EDITABLE_COLUMNS.length; k++) {
        var col = CREDIT_EDITABLE_COLUMNS[k];
        if (credit[col] !== undefined) record[col] = credit[col];
      }
      targetRow = rowIdx + 2;
    } else {
      // ---- CREATE ----
      record = {};
      for (var ck in credit) {
        if (Object.prototype.hasOwnProperty.call(credit, ck)) record[ck] = credit[ck];
      }
      record.createdAt = nowIso;
      record.createdBy = stampUser;
      record.basis = typeof credit.basis === 'string'
        ? credit.basis
        : JSON.stringify(credit.basis || {});
    }

    // ---- Validation (both paths; on an edit the immutable fields are the sheet's) ----
    var clientId   = _creditStr(record.clientId, 200);
    var month      = _creditStr(record.allocationMonth, 7);
    var creditType = _creditStr(record.creditType, 40);
    var status     = _creditStr(record.status, 20) || 'pending';
    if (!clientId) return { ok: false, error: 'missing_clientId' };
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, error: 'bad_month' };
    if (CREDIT_TYPES.indexOf(creditType) < 0)  return { ok: false, error: 'bad_creditType', creditType: creditType };
    if (CREDIT_STATUSES.indexOf(status) < 0)   return { ok: false, error: 'bad_status', status: status };

    var calculated = _creditAmount(record.calculatedAmount);
    var amount = _creditAmount(
      (record.amount === undefined || record.amount === '') ? record.calculatedAmount : record.amount);
    if (calculated === null || amount === null) return { ok: false, error: 'bad_amount' };

    var overrideReason = _creditStr(record.overrideReason, 300);
    var reason         = _creditStr(record.reason, 1000);
    if (amount !== calculated && !overrideReason) return { ok: false, error: 'override_reason_required' };
    if (creditType === 'other' && !reason)        return { ok: false, error: 'reason_required' };

    var decidedRaw = _creditDate(record.decidedDate);
    if (decidedRaw === null) return { ok: false, error: 'bad_decidedDate' };
    var decidedDate = decidedRaw || _todayISODate();   // blank -> today; invalid -> refused above
    var paidDate = _creditDate(record.paidDate);
    if (paidDate === null) return { ok: false, error: 'bad_paidDate' };
    var method = _creditStr(record.method, 40);
    if (status === 'paid' && (!paidDate || !method)) {
      return { ok: false, error: 'paid_requires_paidDate_method' };
    }
    // A hospitalization credit is created ONLY by the Dashboard transfer (_receiveHospitalizationCredit),
    // which closes the same money in the Dashboard ledger — a hand-made one could be paid twice.
    if (!targetRow && creditType === 'hospitalization_overpaid' && !fromDashboard) return { ok: false, error: 'hospitalization_credit_from_dashboard' };
    // Settlement (2026-12-03). '' (every row written before) reads as payout.
    var settlement = _creditStr(record.settlement, 10) || 'payout';
    if (CREDIT_SETTLEMENTS.indexOf(settlement) < 0) return { ok: false, error: 'bad_settlement' };
    var applied = targetRow ? _creditStr(sheetObj.appliedPaymentId, 200) : '';
    if (targetRow) {
      var wasStatus = _creditStr(sheetObj.status, 20) || 'pending';
      var wasSettlement = _creditStr(sheetObj.settlement, 10) || 'payout';
      // A credit already paid / taken / cancelled keeps how it was settled.
      if (wasStatus !== 'pending' && settlement !== wasSettlement) return { ok: false, error: 'settlement_locked' };
      // A credit taken off a renewal is closed: only its notes may change.
      if (applied && (status !== 'paid' || amount !== _creditAmount(sheetObj.amount))) return { ok: false, error: 'credit_applied_to_payment' };
    }
    // A deduct credit is closed ONLY by the renewal that takes it (same lock as the payment) — never by
    // hand, which would make the money disappear without a payment row.
    if (settlement === 'deduct' && status === 'paid' && !applied) return { ok: false, error: 'deduct_credit_closes_at_renewal' };
    if (settlement === 'deduct' && !(amount > 0)) return { ok: false, error: 'bad_amount' };

    var out = {
      id:               wantId,
      clientId:         clientId,
      clientName:       _creditStr(record.clientName, 120),
      creditType:       creditType,
      allocationMonth:  month,
      calculatedAmount: calculated,
      amount:           amount,
      overrideReason:   amount !== calculated ? overrideReason : '',
      reason:           reason,
      approvedBy:       _creditStr(record.approvedBy, 40),
      decidedDate:      decidedDate,
      payoutDate:       _payoutDateFor(decidedDate),
      status:           status,
      paidDate:         status === 'paid' ? paidDate : '',
      method:           method,
      notes:            _creditStr(record.notes, 500),
      basis:            String(record.basis == null ? '' : record.basis).slice(0, 4000),
      createdAt:        String(record.createdAt || nowIso),
      createdBy:        String(record.createdBy == null ? '' : record.createdBy),
      updatedAt:        nowIso,
      updatedBy:        stampUser,
      settlement:       settlement,
      appliedPaymentId: applied
    };

    if (!targetRow) {
      // Mint: seq = rows already carrying this clientId + month, plus one.
      var cIdx = CREDIT_COLUMNS.indexOf('clientId');
      var mIdx = CREDIT_COLUMNS.indexOf('allocationMonth');
      var seq = 1;
      for (var e = 0; e < existing.length; e++) {
        if (String(existing[e][cIdx]) === clientId && String(existing[e][mIdx]) === month) seq++;
      }
      out.id = _creditId(clientId, month, seq);
      targetRow = sh.getLastRow() + 1;
    }

    // Belt-and-suspenders over the whole-column '@' format _ensureCreditsSheet
    // applies: force the text cells of THIS row before the values land.
    for (var t = 0; t < CREDIT_TEXT_COLUMNS.length; t++) {
      var tc = CREDIT_COLUMNS.indexOf(CREDIT_TEXT_COLUMNS[t]);
      if (tc >= 0) sh.getRange(targetRow, tc + 1, 1, 1).setNumberFormat('@');
    }
    var rowArr = CREDIT_COLUMNS.map(function (h) {
      var v = out[h];
      return (v === undefined || v === null) ? '' : v;
    });
    sh.getRange(targetRow, 1, 1, CREDIT_COLUMNS.length).setValues([rowArr]);

    logAudit_(wantId ? 'credit_updated' : 'credit_created', '_upsertCredit', clientId, out.clientName, {
      id: out.id, creditType: creditType, allocationMonth: month,
      calculatedAmount: calculated, amount: amount, override: amount !== calculated,
      status: status, payoutDate: out.payoutDate, paidDate: out.paidDate, updatedBy: stampUser
    });
    return wantId
      ? { ok: true, credit: out, updated: true }
      : { ok: true, credit: out, created: true };
  } finally {
    try { lock.releaseLock(); } catch (_) { /* no-op */ }
  }
}

function _upsertPayment(payment) {
  if (!payment || typeof payment !== 'object') {
    return { ok: false, error: 'missing_payment' };
  }
  if (!payment.id) return { ok: false, error: 'missing_id' };
  /* Coverage period: validated BEFORE the lock is taken and before a single
   * cell is touched, so a bad period is refused outright rather than
   * half-written. The client validates the same rule, but THIS is the
   * authority — savePayment is reachable by any caller that reaches doPost,
   * and a wrong period here silently moves money between months on the
   * הכנסות חודשיות screen. The reason is returned verbatim, not swallowed:
   * the client surfaces it on the row. */
  var coverageError = _coveragePeriodError(payment.coverageStart, payment.coverageEnd);
  if (coverageError) return { ok: false, error: coverageError };
  /* Store the NORMALIZED pair, so a Date cell or an ISO timestamp from any
   * caller lands as the same bare 'YYYY-MM-DD' text every reader expects. A
   * blank pair stays blank — it means "infer", and writing a guessed period
   * would be exactly the assumption these columns replace. */
  payment.coverageStart = _coverageDateISO(payment.coverageStart) || '';
  payment.coverageEnd   = _coverageDateISO(payment.coverageEnd) || '';
  var balanceError = _balanceDueDateNormalize(payment);
  if (balanceError) return { ok: false, error: balanceError };
  /* A ONE-OFF extra charge (חיוב נוסף חד פעמי) covers the day of the session
   * it charges for, not a month: the הכנסות חודשיות view allocates it whole
   * to its due date's month and must never spread it. Nothing in the app
   * offers a period for such a row; a pair arriving on one anyway is dropped
   * (not refused — the row itself is fine, only the period is meaningless)
   * so it can never widen a one-off into a window. */
  if (String(payment.billingType || '').trim() === ONE_TIME_BILLING_TYPE) {
    payment.coverageStart = '';
    payment.coverageEnd = '';
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([payment.clientId, _finPaymentOwner(payment.id)]);
    var sh = _ensurePaymentsSheet();
    var idIdx = PAYMENTS_HEADERS.indexOf('id');
    var lastRow = sh.getLastRow();
    var row = PAYMENTS_HEADERS.map(function (h) {
      var v = payment[h];
      return (v === undefined || v === null) ? '' : v;
    });
    if (lastRow > 1) {
      var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(payment.id)) {
          _finGuard([sh.getRange(i + 2, PAYMENTS_HEADERS.indexOf('clientId') + 1).getValue()]);
          // An exact ID must not select one of multiple receipts for this
          // cycle. Historical verification requires an unambiguous source row.
          if (String(payment.billingType || '') === 'monthly' && String(payment.id || '').indexOf('::chg-') < 0 &&
              _finPayments(String(payment.id), String(payment.clientId), _coverageDateISO(payment.dueDate) || '', true).length > 1) return { ok: false, error: 'duplicate_monthly_cycle' };
          _forcePaymentTextCells(sh, i + 2);
          sh.getRange(i + 2, 1, 1, PAYMENTS_HEADERS.length).setValues([row]);
          return { ok: true, payment: payment, updated: true };
        }
      }
    }
    // New IDs never duplicate an existing logical cycle, including old clients
    // submitting an unpaid/partial month-key row beside a date-key receipt.
    if (String(payment.billingType || '') === 'monthly' && String(payment.id || '').indexOf('::chg-') < 0 &&
        _finPayments(String(payment.id), String(payment.clientId), _coverageDateISO(payment.dueDate) || '', true).length) return { ok: false, error: 'duplicate_monthly_cycle' };
    // OP-BILL-01: fail closed on NEW fully-paid base-month receipts. Existing
    // historical rows are left unchanged on read and are not migrated here.
    // A custom explicit coverage period can differ from paid-date (advance),
    // but it must still be a valid pair and backed by a real full receipt.
    if (String(payment.status || '') === 'paid' &&
        String(payment.billingType || '') === 'monthly' &&
        String(payment.id || '').indexOf('::chg-') < 0) {
      var paidPeriod = _finPaidDateCoverage(payment.paymentDate);
      var amountDue = Number(payment.amountDue), amountPaid = Number(payment.amountPaid);
      if (!paidPeriod || paidPeriod.start > _todayISODate() ||
          !isFinite(amountDue) || amountDue <= 0 ||
          !isFinite(amountPaid) || amountPaid < amountDue ||
          !payment.coverageStart || !payment.coverageEnd) {
        return { ok: false, error: 'invalid_new_monthly_receipt' };
      }
    }
    sh.appendRow(row);
    _forcePaymentTextCells(sh, sh.getLastRow());
    return { ok: true, payment: payment, created: true };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* The agreed balance date of a PARTIAL payment (2026-12-02, CHANGELOG-partial-payment-balance.md).
 * Normalizes payment.balanceDueDate IN PLACE and returns an error code or ''.
 *   - any status other than partial → always '' (a settled or unpaid row has no arrangement);
 *   - partial + blank → '' (legacy partial rows and intake rows stay exactly as before: a debt);
 *   - partial + date → a real 'YYYY-MM-DD', not before the payment date (or the due date when the
 *     row has none), and at most BALANCE_DUE_MAX_DAYS after today. */
function _balanceDueDateNormalize(payment) {
  if (_resolvePaymentStatus(payment.status) !== 'partial') { payment.balanceDueDate = ''; return ''; }
  var raw = payment.balanceDueDate;
  if (raw === undefined || raw === null || raw === '') { payment.balanceDueDate = ''; return ''; }
  var iso = _coverageDateISO(raw);
  if (!iso) return 'invalid_balance_due_date';
  var floor = _coverageDateISO(payment.paymentDate) || _coverageDateISO(payment.dueDate) || '';
  if (floor && iso < floor) return 'invalid_balance_due_date';
  var max = new Date(_todayISODate() + 'T00:00:00Z');
  max.setUTCDate(max.getUTCDate() + BALANCE_DUE_MAX_DAYS);
  if (iso > max.toISOString().slice(0, 10)) return 'invalid_balance_due_date';
  payment.balanceDueDate = iso;
  return '';
}

/* Belt-and-suspenders over the whole-column '@' format _ensurePaymentsSheet
 * applies: force the coverage cells of THIS row to plain text, so a row
 * appended past the formatted range still stores its dates verbatim. */
function _forcePaymentTextCells(sh, rowNum) {
  if (!rowNum || rowNum < 2) return;
  for (var t = 0; t < PAYMENT_TEXT_COLUMNS.length; t++) {
    var c = PAYMENTS_HEADERS.indexOf(PAYMENT_TEXT_COLUMNS[t]);
    if (c >= 0) sh.getRange(rowNum, c + 1, 1, 1).setNumberFormat('@');
  }
}

/* Set (or clear) a manual collection-amount override for one open-balance row.
 * Append-only override LAYER on the client row — never touches the package price
 * or a charge source row. Single-cell write under the script lock, consistent
 * with the savePayment / creditsOwed paths. Pass a blank/missing amount to revert
 * a row to its computed amount. */
function _setPaymentAmountOverride(payload) {
  var clientId  = String(payload && payload.clientId  == null ? '' : payload.clientId).trim();
  var paymentId = String(payload && payload.paymentId == null ? '' : payload.paymentId).trim();
  if (!clientId)  return { ok: false, error: 'missing_clientId' };
  if (!paymentId) return { ok: false, error: 'missing_paymentId' };
  var hasAmount = payload && payload.amount !== undefined && payload.amount !== null && payload.amount !== '';
  var amount = hasAmount ? Number(payload.amount) : null;
  if (hasAmount && (!isFinite(amount) || amount < 0)) return { ok: false, error: 'invalid_amount' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var ok = _writePaymentAmountOverride(sh, clientId, paymentId, amount, _requestUser(payload));
    return ok ? { ok: true } : { ok: false, error: 'client_not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== One-off stale nextBillingDate repair (2026-09-01) =====================
 *
 * Many active clients' monthly payments were recorded with the card chip
 * (setCurrentMonthPaid in public/app.js), which writes the month's Payments row
 * but never advances Clients.nextBillingDate — only חידוש ותשלום advances it.
 * On the 1st of the month renewalInfo() sees no current-month row plus a past
 * stored date, and every such card turns red 🛑 עצור טיפול. Nothing in the
 * sheet is corrupted; the dates were simply never advanced.
 *
 * Planning is PURE (_planStaleNextBillingRepair over _readAll snapshots, dates
 * already ISO strings so plain string comparison orders them). Writes are
 * single-cell setValue of nextBillingDate only — the _writeCreditsOwed /
 * _writePaymentAmountOverride pattern, NEVER _writeAll — under LockService.
 * Dry-run by default; apply === '1' writes. Run from the editor via
 * previewStaleNextBillingRepairNow / applyStaleNextBillingRepairNow. */

/* 'yyyy-MM-dd' for (year, month 1-12, day), day clamped to the month's last
 * day — the same clamp currentMonthBaseDueDate applies in public/app.js. */
function _clampDayIso(y, m, day) {
  var last = new Date(y, m, 0).getDate();
  var d = day > last ? last : day;
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}

/* Pure: the client's next cycle due date ON OR AFTER todayIso ('yyyy-MM-dd').
 * Billing day = numeric cl.billingDay, else day-of-month of cl.startDate;
 * neither -> ''. Candidate = that day in todayIso's month, clamped to the
 * month's last day; a candidate before todayIso rolls to the same day next
 * month (clamped again). Mirrors the anchor precedence of currentMonthBaseDueDate
 * / clientsDueOn in public/app.js — keep the billing-day rule in sync. */
function _nextCycleDueDate(cl, todayIso) {
  var bd = null;
  var raw = cl && cl.billingDay;
  if (raw !== '' && raw != null && isFinite(Number(raw)) && Number(raw) >= 1) {
    bd = Math.floor(Number(raw));
  }
  if (!bd) {
    var sd = String((cl && cl.startDate) || '').slice(0, 10).split('-');
    if (sd.length === 3) {
      var d = parseInt(sd[2], 10);
      if (isFinite(d) && d >= 1) bd = d;
    }
  }
  if (!bd) return '';
  var t = String(todayIso || '').slice(0, 10).split('-');
  var y = parseInt(t[0], 10);
  var m = parseInt(t[1], 10);
  if (!isFinite(y) || !isFinite(m)) return '';
  var candidate = _clampDayIso(y, m, bd);
  if (candidate < todayIso) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    candidate = _clampDayIso(y, m, bd);
  }
  return candidate;
}

/* 'yyyy-MM' of the month before todayIso's month. */
function _prevMonthKey(todayIso) {
  var t = String(todayIso || '').slice(0, 10).split('-');
  var y = parseInt(t[0], 10);
  var m = parseInt(t[1], 10);
  if (!isFinite(y) || !isFinite(m)) return '';
  m -= 1;
  if (m < 1) { m = 12; y -= 1; }
  return y + '-' + ('0' + m).slice(-2);
}

/* An explicitly unpaid/partial payment status (English or Hebrew), i.e. a row
 * that EXISTS and says the money did not fully arrive. */
function _isUnpaidishStatus(v) {
  var s = String(v == null ? '' : v).trim().toLowerCase();
  return s === 'unpaid' || s === 'partial' || s === 'לא שולם' || s === 'שולם חלקית';
}

/* Pure: classify every active client whose stored nextBillingDate is stale
 * (non-blank and < todayIso) into one of three buckets:
 *   fix            — { id, name, from, to: _nextCycleDueDate(...) }
 *   skippedOverdue — has an unpaid/partial BASE row due in the previous month
 *                    (really is overdue — leave the red banner alone)
 *   skippedNoAnchor— no billingDay and no startDate day to anchor a cycle on
 * Clients that are discharged (סיים טיפול), deactivated (לא פעיל), blank, or
 * already future-dated are untouched. Extra-charge rows (::chg-) never count
 * as overdue here — only the base monthly package row does. */
function _planStaleNextBillingRepair(clients, payments, todayIso) {
  var prevMk = _prevMonthKey(todayIso);
  var overdueByClient = {};
  (payments || []).forEach(function (p) {
    if (!p || !_isUnpaidishStatus(p.status)) return;
    if (/::chg-/.test(String(p.id || ''))) return; // extra charge, not the base package
    if (String(p.dueDate || '').slice(0, 7) !== prevMk) return;
    var cid = String(p.clientId == null ? '' : p.clientId);
    if (cid) overdueByClient[cid] = true;
  });
  var fix = [];
  var skippedOverdue = [];
  var skippedNoAnchor = [];
  (clients || []).forEach(function (cl) {
    if (!cl) return;
    if (cl.status === 'סיים טיפול' || cl.status === DEACTIVATED_CLIENT_STATUS_HE) return;
    var from = String(cl.nextBillingDate || '').slice(0, 10);
    if (!from || from >= todayIso) return; // blank or not stale
    var entry = { id: cl.id, name: cl.name || '', from: from };
    if (overdueByClient[String(cl.id)]) { skippedOverdue.push(entry); return; }
    var to = _nextCycleDueDate(cl, todayIso);
    if (!to) { skippedNoAnchor.push(entry); return; }
    if (to === from) return; // nothing to change
    entry.to = to;
    fix.push(entry);
  });
  return { fix: fix, skippedOverdue: skippedOverdue, skippedNoAnchor: skippedNoAnchor };
}

/* Persist one client's nextBillingDate without rewriting the whole Clients
 * sheet. Locates the row by scanning the id column (the _writeCreditsOwed
 * pattern). Fail-soft: no-hit (client deleted mid-flight) changes nothing. */
function _writeNextBillingDate(clientsSh, clientId, isoDate, user) {
  _finGuard([clientId]);
  var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
  var nbdCol = CLIENTS_HEADERS.indexOf('nextBillingDate') + 1;
  var lastRow = clientsSh.getLastRow();
  if (lastRow < 2 || idCol < 1 || nbdCol < 1 || !clientId) return false;
  var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
  for (var r = 0; r < ids.length; r++) {
    if (String(ids[r][0]) === String(clientId)) {
      clientsSh.getRange(r + 2, nbdCol).setValue(isoDate);
      _stampClientRowAt(clientsSh, r + 2, user); // who/when
      return true;
    }
  }
  return false;
}

/* One-off repair. INTERNAL (same trust level as savePayment / mergeClients —
 * posted same-origin through the Node proxy; no cross-app secret). Dry-run by
 * default returns the plan and writes NOTHING; apply === '1' single-cell-writes
 * nextBillingDate for each fix row under the script lock. todayIso is
 * overridable for testing; defaults to today in the project timezone. */
function _repairStaleNextBilling(apply, todayIso, user) {
  var doApply = apply === '1' || apply === 1 || apply === true;
  var t = String(todayIso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) {
    t = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd');
  }
  var lock = null;
  if (doApply) {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  }
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var paymentsSh = _ensureSheet('Payments', PAYMENTS_HEADERS);
    var plan = _planStaleNextBillingRepair(
      _readAll(clientsSh, CLIENTS_HEADERS),
      _readAll(paymentsSh, PAYMENTS_HEADERS),
      t
    );
    if (!doApply) {
      return { ok: true, dryRun: true, today: t, applied: 0, plan: plan };
    }
    var applied = 0;
    plan.fix.forEach(function (f) {
      if (_writeNextBillingDate(clientsSh, f.id, f.to, user)) {
        applied++;
        Logger.log('repairStaleNextBilling: ' + f.id + ' (' + f.name + ') ' + f.from + ' -> ' + f.to);
      } else {
        Logger.log('repairStaleNextBilling: MISS ' + f.id + ' (' + f.name + ') — row not found, nothing written');
      }
    });
    return { ok: true, dryRun: false, today: t, applied: applied, plan: plan };
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (_) {} }
  }
}

/* Editor helper: log the repair plan. Writes NOTHING. */
function previewStaleNextBillingRepairNow() {
  var res = _repairStaleNextBilling('0');
  Logger.log('repairStaleNextBilling DRY-RUN (today=' + res.today + '): fix=' +
    res.plan.fix.length + ' skippedOverdue=' + res.plan.skippedOverdue.length +
    ' skippedNoAnchor=' + res.plan.skippedNoAnchor.length);
  Logger.log(JSON.stringify(res.plan, null, 2));
  return res;
}

/* Editor helper: APPLY the repair. Logs the plan before, each write (inside
 * _repairStaleNextBilling), and the applied count after. */
function applyStaleNextBillingRepairNow() {
  var before = _repairStaleNextBilling('0');
  Logger.log('BEFORE (plan, today=' + before.today + '): ' + JSON.stringify(before.plan, null, 2));
  var res = _repairStaleNextBilling('1');
  Logger.log('AFTER: applied=' + res.applied + ' of ' + res.plan.fix.length + ' planned');
  return res;
}

/* ===== One-off data repair: עוז קורסיה first-payment billing cycle =========
 *
 * The patient paid on the 25th (first payment 2026-10-25, two months), but the
 * cycle was anchored on his startDate day (billingDay=1), so his paid cycles
 * were keyed 2026-11-01 / 2026-12-01 and the anchor landed on 2027-01-01.
 * Under the first-payment rule the cycles run 25th→25th: covered
 * 2026-10-25→2026-12-24, next collection 2026-12-25.
 *
 * This repair re-keys his two paid rows to the payment-date cycles and fixes
 * the client's billingDay + nextBillingDate. EVERY current value is verified
 * byte-for-byte first — any drift (incl. a second run) refuses with a report
 * and writes NOTHING. EDITOR-RUN ONLY: not routed through doGet/doPost.
 * Re-key order matters: the 2026-11 row becomes 2026-10 BEFORE the 2026-12 row
 * becomes 2026-11, so two rows never share an id even transiently. */
var OZ_CYCLE_REPAIR = {
  clientId: 'id_mvxnplnn_t6w0k6',
  client: { expect: { billingDay: '1', nextBillingDate: '2027-01-01' },
            write:  { billingDay: '25', nextBillingDate: '2026-12-25' } },
  rows: [
    { expectId: 'pay::id_mvxnplnn_t6w0k6::base::2026-11', expect: { dueDate: '2026-11-01', status: 'paid', paymentDate: '2026-10-25' },
      write: { id: 'pay::id_mvxnplnn_t6w0k6::base::2026-10', dueDate: '2026-10-25', coverageStart: '2026-10-25', coverageEnd: '2026-11-24' } },
    { expectId: 'pay::id_mvxnplnn_t6w0k6::base::2026-12', expect: { dueDate: '2026-12-01', status: 'paid', paymentDate: '2026-10-25' },
      write: { id: 'pay::id_mvxnplnn_t6w0k6::base::2026-11', dueDate: '2026-11-25', coverageStart: '2026-11-25', coverageEnd: '2026-12-24' } }
  ]
};
function _repairOzBillingCycle(apply) {
  var doApply = apply === '1' || apply === 1 || apply === true;
  var lock = null;
  if (doApply) {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  }
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var spec = OZ_CYCLE_REPAIR;
    _finGuard([spec.clientId]); // refuse while a renewal/charge op is open for him
    var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var paymentsSh = _ensurePaymentsSheet();
    var mismatches = [], plan = [];
    // --- client row ---
    var idCol = CLIENTS_HEADERS.indexOf('id') + 1;
    var lastRow = clientsSh.getLastRow();
    var clientRow = 0;
    if (lastRow >= 2) {
      var ids = clientsSh.getRange(2, idCol, lastRow - 1, 1).getValues();
      for (var r = 0; r < ids.length; r++) {
        if (String(ids[r][0]) === spec.clientId) { clientRow = r + 2; break; }
      }
    }
    if (!clientRow) mismatches.push('client row not found: ' + spec.clientId);
    else {
      Object.keys(spec.client.expect).forEach(function (h) {
        var col = CLIENTS_HEADERS.indexOf(h) + 1;
        var cur = clientsSh.getRange(clientRow, col).getValue();
        var curIso = (cur instanceof Date)
          ? Utilities.formatDate(cur, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd')
          : String(cur);
        if (curIso !== spec.client.expect[h]) {
          mismatches.push('client.' + h + ': expected "' + spec.client.expect[h] + '", found "' + curIso + '"');
        }
      });
      plan.push({ target: 'client ' + spec.clientId, write: spec.client.write });
    }
    // --- payment rows ---
    var payIdCol = PAYMENTS_HEADERS.indexOf('id') + 1;
    var payLast = paymentsSh.getLastRow();
    var payIds = payLast >= 2 ? paymentsSh.getRange(2, payIdCol, payLast - 1, 1).getValues() : [];
    function payRowOf(id) {
      for (var r = 0; r < payIds.length; r++) if (String(payIds[r][0]) === id) return r + 2;
      return 0;
    }
    // Target-id collision check: an id freed by an earlier spec entry in this
    // same run is NOT a collision (row 2026-11→2026-10 frees 2026-11 for the
    // 2026-12 row), so collide against (current ids − re-keyed ids) ∪ targets.
    var finalIds = {};
    spec.rows.forEach(function (s) { finalIds[s.expectId] = true; });
    var occupied = {};
    payIds.forEach(function (r) { var id = String(r[0]); if (id && !finalIds[id]) occupied[id] = true; });
    var rowNums = spec.rows.map(function (s) {
      var rn = payRowOf(s.expectId);
      if (!rn) { mismatches.push('payment row not found: ' + s.expectId); return 0; }
      Object.keys(s.expect).forEach(function (h) {
        var col = PAYMENTS_HEADERS.indexOf(h) + 1;
        var cur = paymentsSh.getRange(rn, col).getValue();
        var curIso = (cur instanceof Date)
          ? Utilities.formatDate(cur, Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd')
          : String(cur);
        if (curIso !== s.expect[h]) {
          mismatches.push(s.expectId + '.' + h + ': expected "' + s.expect[h] + '", found "' + curIso + '"');
        }
      });
      if (occupied[s.write.id]) mismatches.push('target id already exists: ' + s.write.id);
      occupied[s.write.id] = true; // no two spec rows may land on the same id either
      plan.push({ target: s.expectId, write: s.write });
      return rn;
    });
    if (mismatches.length) return { ok: false, error: 'state_mismatch', mismatches: mismatches, applied: 0 };
    if (!doApply) return { ok: true, dryRun: true, applied: 0, plan: plan };
    // --- apply: payment rows first (in spec order — collision-free), then the client ---
    spec.rows.forEach(function (s, i) {
      var rn = rowNums[i];
      Object.keys(s.write).forEach(function (h) {
        var col = PAYMENTS_HEADERS.indexOf(h) + 1;
        paymentsSh.getRange(rn, col).setNumberFormat('@').setValue(s.write[h]);
      });
      Logger.log('repairOzBillingCycle: ' + s.expectId + ' -> ' + JSON.stringify(s.write));
    });
    Object.keys(spec.client.write).forEach(function (h) {
      var col = CLIENTS_HEADERS.indexOf(h) + 1;
      clientsSh.getRange(clientRow, col).setNumberFormat('@').setValue(spec.client.write[h]);
    });
    _stampClientRowAt(clientsSh, clientRow, 'repair'); // who/when
    Logger.log('repairOzBillingCycle: client ' + spec.clientId + ' -> ' + JSON.stringify(spec.client.write));
    return { ok: true, dryRun: false, applied: spec.rows.length + 1, plan: plan };
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (_) {} }
  }
}
/* Editor helper: log the עוז repair plan. Writes NOTHING. */
function previewOzBillingCycleRepairNow() {
  var res = _repairOzBillingCycle('0');
  Logger.log('repairOzBillingCycle DRY-RUN: ' + JSON.stringify(res, null, 2));
  return res;
}
/* Editor helper: APPLY the עוז repair (verifies first; any drift refuses). */
function applyOzBillingCycleRepairNow() {
  var res = _repairOzBillingCycle('1');
  Logger.log('repairOzBillingCycle APPLY: ' + JSON.stringify(res, null, 2));
  return res;
}

/* ===== Client charges ===== */
function _getCharges() {
  var sh = _ensureSheet('ClientCharges', CHARGES_HEADERS);
  return { ok: true, charges: _readAll(sh, CHARGES_HEADERS) };
}

function _upsertCharge(charge) {
  if (!charge || typeof charge !== 'object') {
    return { ok: false, error: 'missing_charge' };
  }
  if (!charge.id) return { ok: false, error: 'missing_id' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([charge.clientId]);
    var sh = _ensureSheet('ClientCharges', CHARGES_HEADERS);
    var idIdx = CHARGES_HEADERS.indexOf('id');
    var lastRow = sh.getLastRow();
    var row = CHARGES_HEADERS.map(function (h) {
      var v = charge[h];
      return (v === undefined || v === null) ? '' : v;
    });
    if (lastRow > 1) {
      var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === String(charge.id)) {
          _finGuard([sh.getRange(i + 2, CHARGES_HEADERS.indexOf('clientId') + 1).getValue()]);
          // Older tabs do not send the appended treatment fields. Omission
          // preserves them; an explicit blank still clears a field normally.
          ['treatmentType', 'frequencyPerWeek'].forEach(function (h) {
            var col = CHARGES_HEADERS.indexOf(h);
            if (!_hasOwn(charge, h)) row[col] = sh.getRange(i + 2, col + 1).getValue();
          });
          sh.getRange(i + 2, 1, 1, CHARGES_HEADERS.length).setValues([row]);
          return { ok: true, charge: charge, updated: true };
        }
      }
    }
    sh.appendRow(row);
    return { ok: true, charge: charge, created: true };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _removeCharge(chargeId) {
  if (!chargeId) return { ok: false, error: 'missing_id' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('ClientCharges', CHARGES_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = CHARGES_HEADERS.indexOf('id');
    var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(chargeId)) {
        _finGuard([sh.getRange(i + 2, CHARGES_HEADERS.indexOf('clientId') + 1).getValue()]);
        sh.deleteRow(i + 2);
        return { ok: true, removed: true, id: chargeId };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// Bulk-delete every ClientCharges row belonging to a deleted patient. Called
// from the dashboard's patient-delete flow so charge rows never outlive their
// patient as orphans. Safe and idempotent: a clientId with no rows returns
// { ok:true, removed:0 }. Deletes bottom-up so row indices stay valid, and
// logs each removed row for an audit trail in the Apps Script execution log.
function _removeChargesForClient(clientId) {
  var cid = String(clientId == null ? '' : clientId).trim();
  if (!cid) return { ok: false, error: 'missing_clientId' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([cid]);
    var sh = _ensureSheet('ClientCharges', CHARGES_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: true, removed: 0, clientId: cid };
    var cidIdx = CHARGES_HEADERS.indexOf('clientId');
    var idIdx  = CHARGES_HEADERS.indexOf('id');
    var rows = sh.getRange(2, 1, lastRow - 1, CHARGES_HEADERS.length).getValues();
    var removed = 0;
    // Iterate bottom-up: deleting a lower row never shifts a higher index.
    for (var i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][cidIdx]).trim() === cid) {
        Logger.log('removeChargesForClient: clientId=%s chargeId=%s', cid, String(rows[i][idIdx]));
        sh.deleteRow(i + 2);
        removed++;
      }
    }
    return { ok: true, removed: removed, clientId: cid };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

// Bulk-delete every Payments row belonging to a deleted patient. Mirrors
// _removeChargesForClient exactly: called from the dashboard's patient-delete
// flow so payment rows never outlive their patient as orphans — and, unlike
// the old client-side per-row loop, it works off the SHEET, so it removes
// every row even when the deleting browser never managed to load payments.
// Safe and idempotent: a clientId with no rows returns { ok:true, removed:0 }.
// Deletes bottom-up so row indices stay valid, and logs each removed row for
// an audit trail in the Apps Script execution log.
function _removePaymentsForClient(clientId) {
  var cid = String(clientId == null ? '' : clientId).trim();
  if (!cid) return { ok: false, error: 'missing_clientId' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([cid]);
    var sh = _ensureSheet('Payments', PAYMENTS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: true, removed: 0, clientId: cid };
    var cidIdx = PAYMENTS_HEADERS.indexOf('clientId');
    var idIdx  = PAYMENTS_HEADERS.indexOf('id');
    var rows = sh.getRange(2, 1, lastRow - 1, PAYMENTS_HEADERS.length).getValues();
    var removed = 0;
    // Iterate bottom-up: deleting a lower row never shifts a higher index.
    for (var i = rows.length - 1; i >= 0; i--) {
      if (String(rows[i][cidIdx]).trim() === cid) {
        Logger.log('removePaymentsForClient: clientId=%s paymentId=%s', cid, String(rows[i][idIdx]));
        sh.deleteRow(i + 2);
        removed++;
      }
    }
    return { ok: true, removed: removed, clientId: cid };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _removePayment(paymentId) {
  if (!paymentId) return { ok: false, error: 'missing_id' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([_finPaymentOwner(paymentId)]);
    var sh = _ensureSheet('Payments', PAYMENTS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = PAYMENTS_HEADERS.indexOf('id');
    var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(paymentId)) {
        _finGuard([sh.getRange(i + 2, PAYMENTS_HEADERS.indexOf('clientId') + 1).getValue()]);
        sh.deleteRow(i + 2);
        return { ok: true, removed: true, id: paymentId };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _removeLead(lead, user) {
  if (!lead || typeof lead !== 'object') return { ok: false, error: 'missing_lead' };
  if (!lead.id) return { ok: false, error: 'missing_id' };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var ss = _ss();
    var sheet = ss.getSheetByName('Leads');
    if (!sheet) return { ok: false, error: 'not_found' };

    var data = sheet.getDataRange().getValues();
    if (data.length < 2) return { ok: false, error: 'not_found' };
    var headers = data[0];
    var idCol = headers.indexOf('id');
    if (idCol === -1) return { ok: false, error: 'not_found' };

    var rowIndex = -1;
    for (var i = 1; i < data.length; i++) {
      if (String(data[i][idCol]) === String(lead.id)) {
        rowIndex = i;
        break;
      }
    }
    if (rowIndex === -1) return { ok: false, error: 'not_found' };

    var sourceRow = data[rowIndex];
    var rowObj = {};
    for (var j = 0; j < headers.length; j++) {
      rowObj[headers[j]] = sourceRow[j];
    }
    rowObj.removedAt = new Date().toISOString();
    rowObj.originSheet = 'Leads';
    // who/when: the tombstone records the REMOVER (now + session user), not
    // the row's last-edit stamps — the recovery copy answers "who removed it".
    _stampRow(rowObj, user);

    var removedSheet = _ensureSheet('לידים שהוסרו', REMOVED_LEADS_HEADERS);
    var newRow = REMOVED_LEADS_HEADERS.map(function(h) {
      return rowObj[h] !== undefined ? rowObj[h] : '';
    });
    removedSheet.appendRow(newRow);

    sheet.deleteRow(rowIndex + 1);

    return { ok: true, lead: lead, removed: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
}

/* ===== Settings ===== */
function _getSettings() {
  var sh = _ensureSheet('Settings', SETTINGS_HEADERS);
  var rows = _readAll(sh, SETTINGS_HEADERS);
  var settings = {};
  rows.forEach(function (r) {
    if (r.key) settings[r.key] = r.value || '';
  });
  return { ok: true, settings: settings };
}

function _saveSettings(settings) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('Settings', SETTINGS_HEADERS);
    var rows = [];
    if (settings && typeof settings === 'object') {
      Object.keys(settings).forEach(function (k) {
        rows.push({ key: k, value: settings[k] == null ? '' : String(settings[k]) });
      });
    }
    _writeAll(sh, SETTINGS_HEADERS, rows);
    return { ok: true };
  } finally { lock.releaseLock(); }
}

function _json(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ===== Win-back source (read-only cross-app endpoint) =====
 *
 * Consumed by the E-Zone-Dashboard win-back call list.
 *
 * Returns only the two projections the dashboard is allowed to see:
 *   lostLeads:         rows from Leads where stage === 'לא רלוונטי'
 *   dischargedClients: rows from Clients where status === 'סיים טיפול'
 *
 * Each row is projected to exactly the columns the dashboard renders.
 * Fields like pricePerSession, paymentLink, payerPhone, bundle*, etc.
 * are deliberately NOT included — the dashboard never receives billing
 * or payer data even though it lives in the same sheet.
 *
 * Auth: required shared secret (fail closed). If a Script Property named
 * 'WINBACK_SECRET' exists, the request must pass ?secret=<value> that
 * matches. An absent/empty property rejects the request before source access.
 */
var LOST_LEAD_STAGE_HE = 'לא רלוונטי';
var DISCHARGED_CLIENT_STATUS_HE = 'סיים טיפול';

/* Cross-app deactivation status (task: deactivateClient receiver). When the
 * E-Zone Therapists app deletes a patient there, it POSTs deactivateClient and
 * this receiver sets the matching outpatient Client's `status` to this value —
 * a soft, reversible deactivation (the row, billing and session history are
 * kept). It is DISTINCT from `סיים טיפול` (Vered's manual discharge): a
 * discharged client still flows through getDebtStatus (debt survives discharge)
 * and the win-back list, whereas a cross-app-deactivated client is EXCLUDED from
 * both getTreatmentPlans and getDebtStatus so it leaves the therapists roster
 * union (which unions those two as base sources). Currently unused elsewhere. */
var DEACTIVATED_CLIENT_STATUS_HE = 'לא פעיל';

function _winbackAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('WINBACK_SECRET');
  if (!expected) return false; // not configured → reject
  var got = (params && params.secret) ? String(params.secret) : '';
  return got === expected;
}

function _getWinbackSource() {
  var leadsSh   = _ensureSheet('Leads',   LEADS_HEADERS);
  var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
  var leads     = _readAll(leadsSh,   LEADS_HEADERS);
  var clients   = _readAll(clientsSh, CLIENTS_HEADERS);

  var lostLeads = [];
  for (var i = 0; i < leads.length; i++) {
    var l = leads[i];
    if (l.stage !== LOST_LEAD_STAGE_HE) continue;
    lostLeads.push({
      sourceApp:       'ezone-outpatient',
      sourceId:        l.id,
      name:            l.name           || '',
      phone:           l.phone          || '',
      originalService: l.serviceType    || '',
      location:        l.location       || '',
      reasonLeft:      l.note           || '',  // best-available proxy
      dateLeft:        l.created        || '',  // best-available proxy
      kind:            'lost_lead'
    });
  }

  var dischargedClients = [];
  for (var j = 0; j < clients.length; j++) {
    var c = clients[j];
    if (c.status !== DISCHARGED_CLIENT_STATUS_HE) continue;
    dischargedClients.push({
      sourceApp:       'ezone-outpatient',
      sourceId:        c.id,
      name:            c.name           || '',
      phone:           c.phone          || '',
      originalService: c.serviceType    || '',
      location:        c.location       || '',
      reasonLeft:      c.notes          || '',  // best-available proxy
      dateLeft:        c.exitDate       || '',
      kind:            'discharged'
    });
  }

  return { ok: true, lostLeads: lostLeads, dischargedClients: dischargedClients };
}

/* ===== Debt status (read-only cross-app endpoint) =====
 *
 * Consumed by the E-Zone Therapists app to gate patient intake on outpatient
 * debt. Returns EVERY client with a tri-state debt status, so the consumer can
 * tell "confirmed no debt" apart from "couldn't determine":
 *   clientId, name, phone (canonical patient phone), debtStatus, amountOwed
 *
 * Never-fail-open: three outcomes, not two.
 *   - has payment rows, open balance > 0 -> 'debt'    (consumer: block+approval)
 *   - has payment rows, nothing owing     -> 'clear'   (consumer: allow)
 *   - ZERO payment rows                   -> 'unknown' (consumer: FLAG — no data
 *                                                       is NOT proof of payment)
 * The consumer adds: phone matches no client -> flag; matches >1 -> flag.
 *
 * Matching contract: the consumer matches on NAME + the canonical patient
 * phone — _crossAppPhone: the `phone` column, falling back to
 * `treatmentContactPhone`, leading-zero recovered, and only a canonical
 * /^0\d{9}$/ value is ever emitted ('' otherwise). It is the SAME value
 * getTreatmentPlans emits for the client, so the two base sources of the
 * therapists roster always agree on its key. payerPhone, paymentLink, prices,
 * bundle* and every other billing/payer field are deliberately NOT included.
 *
 * Per-row rule (lockstep with public/debt-status.js and billing-status.js):
 * for a row that EXISTS, owed = (status paid or blank) ? 0 :
 * max(0, amountDue - amountPaid). "Don't assume paid" applies at the CLIENT
 * level (zero rows = 'unknown'), not by reinterpreting an existing blank row.
 * Included regardless of client status (debt survives discharge).
 *
 * Auth: required 'DEBT_STATUS_SECRET', like getWinbackSource. Missing, empty
 * or mismatching credentials reject the request before source access.
 */
function _debtAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('DEBT_STATUS_SECRET');
  if (!expected) return false; // not configured → reject
  var got = (params && params.secret) ? String(params.secret) : '';
  return got === expected;
}

var DEBT_PAYMENT_STATUS_ALIASES = {
  'שולם': 'paid', 'paid': 'paid',
  'שולם חלקית': 'partial', 'partial': 'partial',
  'לא שולם': 'unpaid', 'unpaid': 'unpaid'
};

function _resolvePaymentStatus(v) {
  var raw = String(v == null ? '' : v).trim();
  if (!raw) return '';
  return DEBT_PAYMENT_STATUS_ALIASES[raw] ||
         DEBT_PAYMENT_STATUS_ALIASES[raw.toLowerCase()] || '';
}

function _rowOwed(row) {
  if (!row) return 0;
  var status = _resolvePaymentStatus(row.status);
  if (status === 'paid' || status === '') return 0;
  // A partial payment with an agreed balance date (2026-12-02, CHANGELOG-partial-payment-balance.md):
  // until that date the balance is an arrangement, not a debt — the therapists app keeps booking.
  // From the day after, it is owed as before (the debt gate blocks).
  if (status === 'partial') {
    var agreed = _coverageDateISO(row.balanceDueDate);
    if (agreed && agreed >= _todayISODate()) return 0;
  }
  var due = Number(row.amountDue); if (!isFinite(due)) due = 0;
  var paid = Number(row.amountPaid); if (!isFinite(paid)) paid = 0;
  var owed = due - paid;
  return owed > 0 ? owed : 0;
}

function _getDebtStatus() {
  var clientsSh  = _ensureSheet('Clients',  CLIENTS_HEADERS);
  var paymentsSh = _ensureSheet('Payments', PAYMENTS_HEADERS);
  var clients    = _readAll(clientsSh,  CLIENTS_HEADERS);
  var payments   = _readAll(paymentsSh, PAYMENTS_HEADERS);

  var byClient = {};
  for (var i = 0; i < payments.length; i++) {
    var p = payments[i];
    var cid = (p && p.clientId != null) ? String(p.clientId) : '';
    if (!cid) continue;
    (byClient[cid] = byClient[cid] || []).push(p);
  }

  var out = [];
  for (var c = 0; c < clients.length; c++) {
    var cl = clients[c];
    var id = (cl && cl.id != null) ? String(cl.id) : '';
    if (!id) continue;
    // Cross-app-deactivated clients (deleted in the therapists app) are dropped
    // from the roster union — they must not be re-added via this base source.
    // NOTE: discharged (`סיים טיפול`) clients are still INCLUDED here; debt
    // survives discharge. Only the explicit deactivation status is excluded.
    if (cl.status === DEACTIVATED_CLIENT_STATUS_HE) continue;
    var rows = byClient[id] || [];
    var debtStatus, amountOwed;
    if (rows.length === 0) {
      debtStatus = 'unknown'; amountOwed = 0; // no billing record → flag
    } else {
      var sum = 0;
      for (var r = 0; r < rows.length; r++) sum += _rowOwed(rows[r]);
      sum = Math.round(sum * 100) / 100;
      debtStatus = sum > 0 ? 'debt' : 'clear';
      amountOwed = sum > 0 ? sum : 0;
    }
    out.push({
      sourceApp:  'ezone-outpatient',
      clientId:   id,
      name:       cl.name || '',
      phone:      _crossAppPhone(cl).phone,
      debtStatus: debtStatus,
      amountOwed: amountOwed
    });
  }

  return { ok: true, clients: out };
}

/* ===== Treatment plans (read-only cross-app endpoint) =====
 *
 * Consumed by E-Zone Therapists to show each outpatient's treatment plan.
 * Minimal projection: clientId, name, phone (the canonical cross-app phone —
 * see _crossAppPhone), phoneIssue ('' | 'missing' | 'invalid': why phone is
 * blank, so the consumer can explain a patient it cannot key instead of
 * dropping them silently), serviceType, sessions (sessionsPerWeek), status,
 * startDate, exitDate, renewalDate (date only), plannedExitDate (planned
 * discharge 'yyyy-MM-dd' of an ACTIVE client, '' otherwise). NO billing/payer data.
 *
 * Auth: required shared secret 'TREATMENT_PLANS_SECRET', same model as
 * getWinbackSource / getDebtStatus.
 */
function _treatmentPlansAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('TREATMENT_PLANS_SECRET');
  if (!expected) return false; // not configured -> reject
  var got = (params && params.secret) ? String(params.secret) : '';
  return got === expected;
}

/* Add 1 calendar month to a 'yyyy-MM-dd' ISO date string, clamping to the last
 * day of the target month (Jan 31 + 1mo -> Feb 28). SAME clamp rule as addMonth
 * in public/charges-logic.js / public/app.js — keep in sync. */
function _addMonthIso(isoDate) {
  if (!isoDate) return '';
  var d = new Date(isoDate);
  if (isNaN(d)) return '';
  var origDay = d.getDate();
  d.setMonth(d.getMonth() + 1);
  if (d.getDate() !== origDay) d.setDate(0);
  return d.getFullYear() +
    '-' + ('0' + (d.getMonth() + 1)).slice(-2) +
    '-' + ('0' + d.getDate()).slice(-2);
}

/* Renewal/package-end due date for a client: the stored nextBillingDate, else
 * anchor (packageChangeDate → paymentDate → startDate) + 1 month, '' when no
 * anchor. Mirrors nextRenewalDueDate in public/app.js / public/charges-logic.js
 * — keep in sync. */
function _renewalDueDate(cl) {
  if (!cl) return '';
  if (cl.nextBillingDate) return cl.nextBillingDate;
  var anchor = cl.packageChangeDate || cl.paymentDate || cl.startDate || '';
  if (!anchor) return '';
  return _addMonthIso(anchor);
}

/* Strict 'yyyy-MM-dd' validator for plannedExitDate: returns the value when it
 * is a real calendar date in that exact shape, else ''. Never guesses — a
 * malformed or impossible date (2026-02-30) is dropped, not coerced. */
function _isoDateOrBlank(v) {
  var s = v == null ? '' : String(v).trim();
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return '';
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return '';
  return s;
}

/* Active per the dashboard's own default: a blank status reads as פעיל
 * (normalizeClientFromSheet in public/app.js). */
function _isActiveClientStatus(status) {
  return (status == null || String(status).trim() === '' ? 'פעיל' : String(status).trim()) === 'פעיל';
}

function _getTreatmentPlans() {
  var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
  var clients   = _readAll(clientsSh, CLIENTS_HEADERS);
  // Session COUNTS for the therapists app (2026-11-05): this month's quota / used / remaining
  // from SessionLog (happened rows), and the per-session credit balance. Counts only — no
  // amounts, no rates (the minimal-projection contract holds).
  var logRows = [];
  try { logRows = _readAll(_ensureSheet('SessionLog', SESSION_LOG_HEADERS), SESSION_LOG_HEADERS); } catch (_) { logRows = []; }
  var thisMonth = _monthKey(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'));
  var out = [];
  for (var c = 0; c < clients.length; c++) {
    var cl = clients[c];
    var id = (cl && cl.id != null) ? String(cl.id) : '';
    if (!id) continue;
    // Cross-app-deactivated clients (deleted in the therapists app) leave the
    // roster — exclude them so the therapists roster union does not re-add them.
    if (cl.status === DEACTIVATED_CLIENT_STATUS_HE) continue;
    // Cross-app join key for the therapists app (_crossAppPhone): the first
    // CANONICAL value of `phone`, then `treatmentContactPhone` — an invalid
    // `phone` no longer hides a valid contact phone. Same value getDebtStatus
    // emits. When neither is canonical, phone is '' and phoneIssue says why
    // ('missing' / 'invalid'); never a guessed number.
    var ph = _crossAppPhone(cl);
    var quota = _planMonthlyQuota(cl);
    var used = _happenedInMonth(logRows, id, thisMonth, '');
    out.push({
      sourceApp:   'ezone-outpatient',
      clientId:    id,
      name:        cl.name || '',
      phone:       ph.phone,
      phoneIssue:  ph.phoneIssue,
      serviceType: cl.serviceType || '',
      sessions:    cl.sessionsPerWeek || '',
      status:      cl.status || '',
      // Treatment period for the therapists app's patient card. Both columns
      // already exist on Clients and are read by _readAll (a Date cell comes back
      // as a 'yyyy-MM-dd' string); exitDate is blank for still-active patients.
      // No payer/billing data — the minimal-projection contract is unchanged.
      startDate:   cl.startDate || '',
      exitDate:    cl.exitDate || '',
      // Renewal/package-end date for the therapists app's "renew next week" alert.
      // SAME value the גבייה הבאה chip shows: stored nextBillingDate, else anchor
      // (packageChangeDate → paymentDate → startDate) + 1 month. Mirrors
      // nextRenewalDueDate in public/app.js / public/charges-logic.js — keep in sync.
      // Date only ('yyyy-MM-dd' or ''); no billing/payment data crosses here.
      renewalDate: _renewalDueDate(cl),
      // Planned discharge date ('yyyy-MM-dd') of an ACTIVE client, from the
      // append-only plannedExitDate column; '' when none, when the stored
      // value is not a valid date, or when the client is not active
      // (discharged clients carry their actual exitDate instead).
      plannedExitDate: _isActiveClientStatus(cl.status) ? _isoDateOrBlank(cl.plannedExitDate) : '',
      // This month's session counter (2026-11-05): quota from the plan (monthly units honoured),
      // used = «happened» rows in SessionLog this month, remaining never below 0. quota 0 →
      // the plan has no countable frequency (remaining = null, not a number).
      monthQuota:     quota,
      monthUsed:      used,
      monthRemaining: quota ? Math.max(0, quota - used) : null,
      // Make-up sessions the patient is owed (a therapist cancellation adds one; a session
      // beyond the quota draws one) — a COUNT of sessions, never an amount.
      makeupSessions: _toCredits(cl.creditsOwed),
      // Plan metadata (2026-11-09), no amounts: the «טיפול משלים» subtype
      // (stable key — yoga/acupuncture/reflexology/art — Hebrew at render) and
      // the up-to-two therapists giving the weekly טיפול פרטני sessions.
      complementaryType: _complementaryTypeOrBlank(cl.complementaryType),
      privateTherapists: (function () {
        var j = _privateTherapistsOrBlank(cl.privateTherapists);
        if (!j) return [];
        try { return JSON.parse(j); } catch (_) { return []; }
      })()
    });
  }
  return { ok: true, clients: out };
}

/* ===== Stop-treatment flags =====
 *
 * Inbound: the E-Zone Therapists app POSTs { action:'flagStop', secret, phone,
 * name, reportedBy?, note? } directly to this /exec. FAIL-CLOSED auth: the
 * shared secret 'STOP_FLAG_SECRET' Script Property MUST exist and match — like
 * the read endpoints, an unset secret REJECTS (this is an external write).
 *
 * _flagStop validates input, normalizes the phone to canonical leading-zero
 * (reusing _recoverPhone), tries to match an existing client by normalized phone
 * (vs client.phone OR treatmentContactPhone) + exact trimmed name to fill
 * clientId, and appends ONE row with status='pending'. Clients is never touched.
 *
 * getStopFlags / resolveStopFlag(id) are INTERNAL (Vered's dashboard via the Node
 * proxy) — authenticated by the dedicated proxy key, like getData/saveAll. resolveStopFlag(id) marks a
 * flag resolved when Vered completes the discharge; it does not discharge.
 *
 * resolveStopFlag can ALSO be called by the therapists app as a SECURED receiver
 * — { action:'resolveStopFlag', secret, phone } (fail-closed, reuses
 * STOP_FLAG_SECRET) clears the StopFlags row(s) for a canonical phone by phone
 * ALONE (no Clients join), so it resolves orphaned flags too. doPost routes by
 * the presence of `secret`; see _resolveStopFlagByPhone.
 */
function _stopFlagAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('STOP_FLAG_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _matchStopFlagClient(clients, phone, name) {
  if (!phone) return '';
  var nm = String(name == null ? '' : name).trim();
  // A phone match alone is sufficient — match the reported phone against ANY of
  // the client's phone fields (patient phone / treatment-contact / payer). Name
  // is only a soft tiebreaker when more than one client shares the phone, never
  // a hard gate (Hebrew names drift on spacing/RTL/spelling). 0 or still-
  // ambiguous → leave clientId empty and let the dashboard panel resolve/ask.
  var hits = [];
  for (var i = 0; i < clients.length; i++) {
    var c = clients[i];
    if (_recoverPhone(c.phone) === phone ||
        _recoverPhone(c.treatmentContactPhone) === phone ||
        _recoverPhone(c.payerPhone) === phone) {
      hits.push(c);
    }
  }
  if (hits.length === 1) return String(hits[0].id);
  if (hits.length > 1 && nm) {
    var narrowed = hits.filter(function (c) {
      return String(c.name == null ? '' : c.name).trim() === nm;
    });
    if (narrowed.length === 1) return String(narrowed[0].id);
  }
  return '';
}

function _flagStop(payload) {
  var phone = _recoverPhone(payload && payload.phone);
  var name = String((payload && payload.name) || '').trim();
  if (!phone || !/^0\d{8,9}$/.test(phone)) return { ok: false, error: 'invalid_phone' };
  if (!name) return { ok: false, error: 'missing_name' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('StopFlags', STOP_FLAGS_HEADERS);
    var clients = _readAll(_ensureSheet('Clients', CLIENTS_HEADERS), CLIENTS_HEADERS);
    var flag = {
      id: Utilities.getUuid(),
      phone: phone,
      name: name,
      clientId: _matchStopFlagClient(clients, phone, name),
      reportedBy: String((payload && payload.reportedBy) || '').trim(),
      reportedAt: new Date().toISOString(),
      note: String((payload && payload.note) || '').trim().slice(0, 1000),
      status: 'pending',
      resolvedBy: '',
      resolvedAt: ''
    };
    sh.appendRow(STOP_FLAGS_HEADERS.map(function (h) {
      return flag[h] == null ? '' : flag[h];
    }));
    return { ok: true, flag: flag };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Backend capability signal (deploy-window guard) =====================
 * READ-ONLY, no Sheets access, no properties written. The Node proxy asks
 * this BEFORE forwarding a full-row saveAll from an operational ('ops')
 * session: an old Code.gs that does not know payload.moneyScope would write
 * the stripped money fields (0 / blank) over every client row. The proxy
 * fails closed (503 backend_upgrade_pending) until this answers with
 * moneyScope:true. Append-only: never remove or set a flag to false. */
var BACKEND_CAPABILITIES = { moneyScope: true, paidDateCoverage: true, recoveryHold: true };
function _getCapabilities() {
  var caps = {};
  for (var k in BACKEND_CAPABILITIES) caps[k] = BACKEND_CAPABILITIES[k] === true;
  return { ok: true, sourceApp: 'ezone-outpatient', capabilities: caps };
}

function _getStopFlags() {
  var sh = _ensureSheet('StopFlags', STOP_FLAGS_HEADERS);
  return { ok: true, stopFlags: _readAll(sh, STOP_FLAGS_HEADERS) };
}

/* Read-only SessionLog projection for the internal therapist-payout view (read
 * step 1 of 4). Returns every reconciliation row written by recordSessionOutcome.
 * Open, same trust level as getStopFlags / getPayments (an internal dashboard
 * read, NOT a cross-app endpoint). The dashboard computes the monthly per-
 * therapist payout client-side from these rows; this endpoint never writes. */
function _getSessionLog() {
  var sh = _ensureSheet('SessionLog', SESSION_LOG_HEADERS);
  var rows = _readAll(sh, SESSION_LOG_HEADERS);
  _priceRateMissingRows(rows); // in memory only: a rate added since shows at once; nothing is written by a read
  return { ok: true, sessionLog: rows };
}

/* ===== Set clinical treatment type (secured cross-app write) =====
 *
 * Inbound: the E-Zone Therapists app POSTs { action:'setClinicalType', secret,
 * phone, clinicalTreatmentType } directly to this /exec. FAIL-CLOSED auth: the
 * shared secret 'CLINICAL_TYPE_SECRET' Script Property MUST exist and match —
 * same model as flagStop, also fail-closed for reads. An unset/empty/wrong
 * secret REJECTS (this is an external write to Clients).
 *
 * Behaviour (never fail-open, never guess):
 *   single phone match   -> set that client's clinicalTreatmentType, derive +
 *                           overwrite serviceType via the SAME _clinicalToBilling
 *                           / _deriveClientServiceType used on save, write the
 *                           row, return { ok:true, matched:1 }.
 *   no match             -> { ok:false, reason:'no_match' },    write nothing.
 *   multiple matches     -> { ok:false, reason:'multi_match' }, write nothing.
 *   unknown clinical type-> { ok:false, reason:'unknown_type' },write nothing.
 *
 * Only the two fields (clinicalTreatmentType + derived serviceType) change on the
 * matched row; every other cell is written back exactly as read. _writeAll maps
 * positionally so the full Clients array is rewritten — untouched rows are
 * byte-identical, preserving the append-only column layout.
 */
function _clinicalTypeAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('CLINICAL_TYPE_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _setClinicalType(payload) {
  var phone = _recoverPhone(payload && payload.phone);
  if (!phone || !/^0\d{8,9}$/.test(phone)) return { ok: false, reason: 'invalid_phone' };

  var clinical = String((payload && payload.clinicalTreatmentType) || '').trim();
  if (!clinical) return { ok: false, reason: 'unknown_type' };
  // Validate against the SAME map used on save — reject (write nothing) before
  // touching the sheet rather than letting the derive throw mid-write.
  if (!Object.prototype.hasOwnProperty.call(CLINICAL_TO_BILLING, clinical)) {
    return { ok: false, reason: 'unknown_type' };
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var clients = _readAll(sh, CLIENTS_HEADERS);

    // Match by canonical phone across the same phone fields _matchStopFlagClient
    // checks (patient phone / treatment-contact / payer). Never guess: a single
    // hit writes, anything else writes nothing.
    var hits = [];
    for (var i = 0; i < clients.length; i++) {
      var c = clients[i];
      if (_recoverPhone(c.phone) === phone ||
          _recoverPhone(c.treatmentContactPhone) === phone ||
          _recoverPhone(c.payerPhone) === phone) {
        hits.push(c);
      }
    }
    if (hits.length === 0) return { ok: false, reason: 'no_match' };
    if (hits.length > 1) return { ok: false, reason: 'multi_match' };

    var client = hits[0];
    client.clinicalTreatmentType = clinical;
    // 2026-12-03 (CHANGELOG-therapist-name-normalize.md): a patient treated by TWO therapists (e.g.
    // «טיפול משפחתי, טיפול משלים») used to have the whole plan replaced by the last assignment's
    // single type — every save by either therapist flipped it. A plan of SEVERAL types that already
    // contains the pushed type is kept; a single-type plan is still replaced as before.
    if (!_planHasType(client.serviceType, CLINICAL_TO_BILLING[clinical])) _deriveClientServiceType(client);
    _stampRow(client, ''); // who/when — cross-app receiver: WHEN only, no user

    _writeAll(sh, CLIENTS_HEADERS, clients);
    return { ok: true, matched: 1 };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Record session outcome (secured cross-app write — task 4.8-step3-out) =
 *
 * Inbound: the E-Zone Therapists app POSTs a session-outcome event:
 *   { action:'recordSessionOutcome', secret, sessionId, phone, therapist,
 *     clinicalTreatmentType, date, outcome, patientName?, freqPerWeek? }
 * FAIL-CLOSED auth ('SESSION_OUTCOME_SECRET' Script Property must exist + match —
 * same model as flagStop / setClinicalType, also fail-closed for reads).
 *
 * Computes the therapist pay + client session value for the session and logs ONE
 * reconciliation row to the SessionLog tab, UPSERTED by sessionId (a corrected
 * outcome re-sent with the same sessionId overwrites the row and recomputes pay —
 * never a duplicate, never stale pay).
 *
 * Clients is modified ONLY for the credit balance (creditsOwed) when a single
 * client matches: therapist_cancelled / patient_cancelled_notice grant +1; a happened session beyond the
 * patient's monthly quota (weekly frequency × 4) auto-draws a credit when one is
 * available, zeroing that session's clientSessionValue (therapist pay unchanged).
 * Because creditsOwed is a stateful running total, an upsert first REVERSES the
 * existing row's credit effect, then applies the new outcome's — so a correction
 * undoes the old draw/grant. No plan frequency or no session date -> NO draw, the
 * row is flagged (creditStatus). See the credit engine below + _planWeeklyFrequency.
 *
 *   outcome:        happened | therapist_cancelled | patient_no_show |
 *                   patient_cancelled_notice (any other value rejects, writes nothing)
 *   sessionStatus:  happened->consumed, therapist_cancelled->credited,
 *                   patient_no_show->forfeited, patient_cancelled_notice->credited
 *   therapistPay:   happened / patient_no_show -> _therapistPay (therapist showed
 *                   up, so a no-show still pays); therapist_cancelled /
 *                   patient_cancelled_notice -> 0 (never delivered); group (קבוצה) -> 0
 *
 *   THE 24-HOUR RULE (Sandra, 2026-11-16): the patient cancelled with 24 hours'
 *   notice or more -> patient_cancelled_notice: not charged, +1 credit, therapist
 *   not paid. No notice / less than 24 hours -> patient_no_show: charged (no
 *   credit), therapist paid. The therapist cancelled -> therapist_cancelled: +1
 *   credit, therapist not paid. WHICH of these happened is the therapist's report,
 *   confirmed by the coordinator in the therapists app; this receiver never infers
 *   it from timestamps.
 *   clientSessionValue: _billingPrice(billingType, freq). קבוצה -> 0 (decided
 *                   free). ליווי with NO freq in the event -> null (blank cell —
 *                   flagged, never guessed; distinct from a real 0).
 *
 * Unknown clinical type / unknown outcome / (for paid non-group outcomes) unknown
 * therapist all REJECT and write nothing. The log is keyed by session, so it
 * always writes regardless of client match: matchStatus records matched (single
 * phone hit, fills clientId+patientName) / no_match / multi_match.
 */
var SESSION_LOG_HEADERS = [
  'sessionId', 'phone', 'patientName', 'clientId',
  'therapist', 'clinicalTreatmentType', 'billingType', 'date',
  'outcome', 'therapistPay', 'clientSessionValue', 'sessionStatus',
  'matchStatus', 'recordedAt',
  // APPEND-ONLY (session accounting + credits): how the credit engine treated
  // this row. '' = N/A (no-show / unmatched non-credit); 'credit_added' =
  // therapist_cancelled / patient_cancelled_notice gave +1; 'within_quota' = happened inside the monthly
  // quota (normal value); 'covered' = happened beyond quota, a credit was drawn
  // (clientSessionValue forced to 0); 'beyond_no_credit' = beyond quota but no
  // credit available (normal value); 'quota_unknown' = quota undeterminable
  // (no plan frequency / no session date) so NO draw — flagged; 'no_client' =
  // no single client match, so the patient balance could not be touched.
  'creditStatus',
  // APPEND-ONLY (payout forwarding): the 'YYYY-MM' payroll cycle this session was
  // forwarded to חשבת שכר in. '' = not yet forwarded (still in the open payout
  // view). Once stamped the row is SETTLED and is filtered out of the payout view;
  // a session logged late for an already-stamped month surfaces as a הפרש.
  // Set ONLY by _markForwarded; preserved (never cleared) across outcome upserts.
  'forwardedToPayroll',
  // APPEND-ONLY (2026-11-10): 'global' = the therapist is SALARIED («גלובלי» in
  // TherapistRates.flatRate) — therapistPay is 0 and the row never enters the
  // per-session payout / payroll forward. '' = per-session pay (the default).
  // 'student' (2026-12-24) = an UNPAID student: therapistPay 0, out of every payout view too.
  'payModel',
  // APPEND-ONLY (2026-11-11): the OneTimeSessions id when this row records a
  // one-time session (טיפול חד פעמי, sessionId 'ots::<id>'). Such a row is
  // OUTSIDE the package: _happenedInMonth skips it, no credit effect. '' = a
  // regular package session.
  'oneTimeSessionId',
  // APPEND-ONLY (2026-11-15): the therapists app's server-owned revision of the APPROVED
  // report this row records (ISO time of the report). recordSessionOutcome refuses a push
  // whose revision is OLDER than the stored one (`stale_report_revision`) — two approved
  // pushes of one session that cross in flight can no longer leave the older result.
  // '' = recorded before this column / entered in Outpatient itself.
  'reportRevision',
  // V2 append-only: one outcome per participant in a shared group session.
  'treatmentId'
];

/* Exact report instant: null = genuinely absent; NaN = present but invalid.
 * Calendar days, local times, numbers and objects are never ordering tokens. */
function _reportRevisionMs(v) {
  if (v === null || v === undefined || v === '') return null;
  if (Object.prototype.toString.call(v) === '[object Date]') {
    try { return Date.prototype.getTime.call(v); } catch (_) { return NaN; }
  }
  if (typeof v !== 'string' || v.length > 80) return NaN;
  var text = v.trim();
  var m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/.exec(text);
  if (!m) return NaN;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  var hh = Number(m[4]), mm = Number(m[5]), ss = Number(m[6]);
  var frac = Number(((m[7] || '') + '000').slice(0, 3));
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || hh > 23 || mm > 59 || ss > 59) return NaN;
  // Reject normalized impossible dates (e.g. February 30), without year 00–99 coercion.
  var wall = new Date(0);
  wall.setUTCFullYear(y, mo - 1, d); wall.setUTCHours(hh, mm, ss, frac);
  if (wall.getUTCFullYear() !== y || wall.getUTCMonth() !== mo - 1 || wall.getUTCDate() !== d) return NaN;
  if (m[8] !== 'Z' && (Number(m[8].slice(1, 3)) > 23 || Number(m[8].slice(4)) > 59)) return NaN;
  var parsed = Date.parse(text);
  return typeof parsed === 'number' && isFinite(parsed) ? parsed : NaN;
}

/* Invoked only for the reportRevision column, not appointment/payment dates.
 * An invalid stored Date remains invalid evidence; never turn it into a blank legacy revision. */
function _reportRevisionCell(v) {
  if (Object.prototype.toString.call(v) !== '[object Date]') return v;
  var ms = _reportRevisionMs(v);
  return typeof ms === 'number' && isFinite(ms) ? new Date(ms).toISOString() : '!invalid_report_revision';
}

/* Source-side ordering, called under the existing ScriptLock BEFORE credit/pay writes.
 * `source` is a server call argument, never a JSON flag. Only the proxy-authenticated
 * correctSessionOutcome dispatch passes the literal 'outpatient'. */
function _sessionReportOrder(oldRow, incomingRow, incomingRev, source, payload) {
  if (source === 'outpatient' || !oldRow) return { ok: true };
  var stored = _reportRevisionMs(oldRow.reportRevision);
  if (stored !== null && !isFinite(stored)) return { ok: false, reason: 'invalid_report_revision' };
  if (stored === null) return { ok: true }; // legacy row: first versioned event is allowed
  if (incomingRev === null) return { ok: false, reason: 'invalid_report_revision' };
  if (incomingRev < stored) return { ok: false, reason: 'stale_report_revision' };
  if (incomingRev > stored) return { ok: true };
  // Equal revision is a replay only when the stored result/identity agree.
  // Name is a display field; current pay rates/other sessions must not reprice a retry.
  var keys = ['sessionId', 'phone', 'clientId', 'therapist', 'clinicalTreatmentType', 'billingType', 'date', 'outcome', 'sessionStatus'];
  if (incomingRow.billingType === GROUP_BILLING) keys.push('treatmentId');
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var a = String(oldRow[key] == null ? '' : oldRow[key]).trim();
    var b = String(incomingRow[key] == null ? '' : incomingRow[key]).trim();
    if (key === 'phone') { a = _recoverPhone(a); b = _recoverPhone(b); }
    if (a !== b) return { ok: false, reason: 'source_outcome_conflict' };
  }
  // The current Therapists push sends no frequency. A frequency-bearing day-centre
  // replay cannot be proven from this schema: it stores no original event frequency.
  // Refuse rather than silently accept a potentially different financial request.
  var p = payload || {};
  var freq = p.freqPerWeek != null && p.freqPerWeek !== '' ? p.freqPerWeek : p.frequencyPerWeek;
  if (_isDayCenterBilling(incomingRow.billingType) && freq != null && freq !== '') {
    return { ok: false, reason: 'source_outcome_conflict' };
  }
  // A row recorded while the therapist had no pay rate was never priced: the same report sent
  // again is the moment to price it, not a replay to be answered from a blank figure.
  if (_isRateMissing(oldRow)) return { ok: true };
  var pay = Number(oldRow.therapistPay);
  var value = oldRow.clientSessionValue === '' || oldRow.clientSessionValue == null ? null : Number(oldRow.clientSessionValue);
  if (oldRow.therapistPay === '' || oldRow.therapistPay == null || !isFinite(pay) || (value !== null && !isFinite(value))) {
    return { ok: false, reason: 'invalid_report_revision' };
  }
  return { ok: true, replay: {
    ok: true, sessionId: String(oldRow.sessionId), therapistPay: pay,
    clientSessionValue: value, sessionStatus: String(oldRow.sessionStatus),
    treatmentId: String(oldRow.treatmentId == null ? '' : oldRow.treatmentId),
    creditStatus: String(oldRow.creditStatus == null ? '' : oldRow.creditStatus),
    upserted: true, replayed: true, reportRevision: new Date(stored).toISOString()
  } };
}

var SESSION_STATUS_BY_OUTCOME = {
  happened:            'consumed',
  therapist_cancelled: 'credited',
  patient_no_show:     'forfeited',
  // 2026-11-16: the patient called the session off with 24 hours' notice or more.
  // The session did not take place and is NOT charged: the patient keeps it (+1
  // credit) and the therapist is not paid. Less than 24 hours' notice / no notice
  // is patient_no_show (charged, no credit, therapist paid).
  patient_cancelled_notice: 'credited'
};

/* Outcomes where the session did NOT take place and the patient keeps it:
 * +1 credit, therapist pay 0. One rule for the pay table, the credit grant and
 * the credit reversal — they can never disagree about which outcomes these are. */
var CREDIT_GRANTING_OUTCOMES = { therapist_cancelled: true, patient_cancelled_notice: true };
function _outcomeGrantsCredit(outcome) {
  return _hasOwn(CREDIT_GRANTING_OUTCOMES, String(outcome == null ? '' : outcome));
}

function _sessionOutcomeAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('SESSION_OUTCOME_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

/* Pay rule by outcome. A credit-granting outcome (therapist_cancelled /
 * patient_cancelled_notice) and group never call _therapistPay, so they log fine
 * even for an unknown therapist; only a PAID non-group outcome
 * (happened / patient_no_show) looks up the therapist and may throw. */
/* ===== A session whose therapist has no pay rate yet (2026-12-02, CHANGELOG-session-missing-rate.md) =====
 * Until now a missing TherapistRates row rejected the WHOLE session (unknown_therapist): nothing was
 * recorded, the patient's monthly counter did not move, and the therapists app kept the report in
 * «סנכרון» as failed. On 02/12/2026 46 approved sessions of 9 therapists were stuck that way.
 *
 * Pay configuration no longer gates patient accounting. Such a session is RECORDED (credit engine and
 * counter as usual) with therapistPay BLANK and payModel 'rate_missing':
 *   - a blank is a flag, never a 0: the row is kept out of every payout total, export, email and
 *     forward stamp (like a salaried row) and is reported as «חסר תעריף» — so it can never be settled
 *     at zero by mistake;
 *   - it is priced the moment the rate exists: in memory on every read (_getSessionLog), and
 *     persisted by the next payroll write (_markForwarded / _sendPayrollReport) or a re-sent report;
 *   - never invents a rate; a forwarded row is never touched.
 * Still refused: no therapist name at all, or a name that is not a plausible person name. */
var PAY_MODEL_RATE_MISSING = 'rate_missing';
function _isRateMissing(row) {
  return !!row && String(row.payModel == null ? '' : row.payModel).trim() === PAY_MODEL_RATE_MISSING &&
    String(row.forwardedToPayroll == null ? '' : row.forwardedToPayroll).trim() === '';
}
/* Price, IN PLACE, every still-open rate_missing row whose therapist now has a usable rate.
 * Returns how many rows were priced. The caller decides whether to persist. */
function _priceRateMissingRows(rows) {
  var priced = 0;
  for (var i = 0; i < (rows || []).length; i++) {
    var row = rows[i];
    if (!_isRateMissing(row)) continue;
    var name = String(row.therapist == null ? '' : row.therapist).trim();
    try {
      var pay = _computeSessionPay(String(row.outcome), name, String(row.clinicalTreatmentType), String(row.billingType));
      row.therapistPay = pay;
      row.payModel = _therapistPayModel(name);
      priced++;
    } catch (_) { /* still no rate — stays flagged */ }
  }
  return priced;
}

function _computeSessionPay(outcome, therapist, clinicalTreatmentType, billingType) {
  if (_outcomeGrantsCredit(outcome)) return 0;     // never delivered -> never paid
  if (billingType === GROUP_BILLING) return 0;      // group -> 0 pay
  return _therapistPay(therapist, clinicalTreatmentType); // showed up -> paid
}

/* Value rule. Day-center needs a frequency; if the event carries none, return
 * null (flag) rather than guessing. Everything else (incl. group -> 0) prices
 * straight from the billing table. */
function _computeSessionValue(billingType, freqPerWeek) {
  if (_isDayCenterBilling(billingType) &&
      (freqPerWeek === undefined || freqPerWeek === null || freqPerWeek === '')) {
    return null;
  }
  return _billingPrice(billingType, freqPerWeek);
}


/* Durable participant-credit journal. Apps Script cannot atomically set a
 * Clients cell and a SessionLog row in separate Sheets. Every GROUP outcome,
 * including a manual correction, records its immutable intent under ScriptLock
 * before either financial side effect. A retry inspects both persisted effects,
 * resumes only from an exact known state and otherwise holds for reconciliation.
 * In particular it NEVER writes a guessed balance over later client activity. */
var SESSION_OUTCOME_OP_HEADERS = [
  'opKey', 'payloadStamp', 'sessionId', 'treatmentId', 'clientId',
  'fromCredits', 'toCredits', 'oldRowStamp', 'newRowStamp',
  'newRowJson', 'state', 'createdAt'
];
var SESSION_OUTCOME_OP_SHEET = 'SessionOutcomeOps';
var SESSION_OUTCOME_ROW_STAMP_KEYS = [
  'sessionId', 'treatmentId', 'phone', 'clientId', 'therapist',
  'clinicalTreatmentType', 'billingType', 'date', 'outcome',
  'therapistPay', 'clientSessionValue', 'sessionStatus',
  'matchStatus', 'creditStatus', 'payModel',
  'forwardedToPayroll', 'oneTimeSessionId', 'reportRevision'
];
function _soRowStamp(row) {
  if (!row) return '!none';
  return JSON.stringify(SESSION_OUTCOME_ROW_STAMP_KEYS.map(function(k) {
    return String(row[k] == null ? '' : row[k]).trim();
  }));
}
function _soPayloadStamp(row, incomingRev, source) {
  return JSON.stringify([
    row.sessionId, row.treatmentId, row.clientId, row.phone,
    row.therapist, row.clinicalTreatmentType, row.billingType,
    row.date, row.outcome,
    incomingRev === null ? '' : new Date(incomingRev).toISOString(),
    source === 'outpatient' ? 'outpatient' : 'therapists'
  ]);
}
function _soEventKey(row, incomingRev, source) {
  var stamp = _soPayloadStamp(row, incomingRev, source);
  // Manual corrections do not carry a server-approved reportRevision.
  // Their input fingerprint is the stable key, not a client-supplied UUID.
  return JSON.stringify([row.sessionId, row.treatmentId,
    incomingRev === null ? 'manual:' + stamp : new Date(incomingRev).toISOString()]);
}
function _soOpenJournal() {
  var ss = _ss(), props = PropertiesService.getScriptProperties();
  var sh = ss.getSheetByName(SESSION_OUTCOME_OP_SHEET);
  if (!sh) {
    if (props.getProperty('SESSION_OUTCOME_OPS_CREATED')) throw new Error('session_credit_journal_missing');
    sh = _ensureSheet(SESSION_OUTCOME_OP_SHEET, SESSION_OUTCOME_OP_HEADERS);
    props.setProperty('SESSION_OUTCOME_OPS_CREATED', '1');
    return sh;
  }
  var headers = sh.getRange(1, 1, 1, SESSION_OUTCOME_OP_HEADERS.length).getValues()[0];
  if (sh.getLastColumn() !== SESSION_OUTCOME_OP_HEADERS.length ||
      JSON.stringify(headers) !== JSON.stringify(SESSION_OUTCOME_OP_HEADERS))
    throw new Error('session_credit_journal_headers');
  if (!props.getProperty('SESSION_OUTCOME_OPS_CREATED')) props.setProperty('SESSION_OUTCOME_OPS_CREATED', '1');
  return sh;
}
function _soJournalRows(sh) {
  var last = sh.getLastRow(), out = [], seen = Object.create(null);
  if (last < 2) return out;
  var all = sh.getRange(2, 1, last - 1, SESSION_OUTCOME_OP_HEADERS.length).getValues();
  for (var i = 0; i < all.length; i++) {
    var row = {};
    for (var j = 0; j < SESSION_OUTCOME_OP_HEADERS.length; j++) {
      row[SESSION_OUTCOME_OP_HEADERS[j]] = all[i][j];
    }
    if (!String(row.opKey || '').trim()) {
      if (SESSION_OUTCOME_OP_HEADERS.some(function(h) { return row[h] !== '' && row[h] != null; }))
        throw new Error('session_credit_journal_corrupt');
      continue;
    }
    var key = String(row.opKey), intended;
    try { intended = JSON.parse(String(row.newRowJson || '')); } catch (_) {
      throw new Error('session_credit_journal_corrupt');
    }
    if (seen[key] || ['pending','committed'].indexOf(String(row.state)) < 0 ||
        !String(row.clientId || '') || !String(row.sessionId || '') ||
        !String(row.treatmentId || '') ||
        !intended || String(intended.clientId) !== String(row.clientId) ||
        String(intended.sessionId) !== String(row.sessionId) ||
        String(intended.treatmentId) !== String(row.treatmentId) ||
        _soRowStamp(intended) !== String(row.newRowStamp) ||
        !isFinite(Number(row.fromCredits)) || !isFinite(Number(row.toCredits)))
      throw new Error('session_credit_journal_corrupt');
    seen[key] = true;
    row._sheetRow = i + 2; out.push(row);
  }
  return out;
}
function _soLiveRow(logSh, sessionId, treatmentId) {
  var rows = _readAll(logSh, SESSION_LOG_HEADERS), hit = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].sessionId) !== sessionId) continue;
    if (String(rows[i].treatmentId || '') !== treatmentId) continue;
    if (hit) return { ambiguous: true };
    hit = rows[i];
  }
  return { row: hit };
}
function _soLiveCredit(clientsSh, clientId) {
  var rows = _readAll(clientsSh, CLIENTS_HEADERS), hit = null;
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i].id) !== clientId) continue;
    if (hit) return null; // duplicate identity is not a safe balance
    hit = rows[i];
  }
  return hit ? _toCredits(hit.creditsOwed) : null;
}
function _soWriteLog(logSh, row, oldRowExists) {
  var arr = SESSION_LOG_HEADERS.map(function(h) {
    return row[h] == null ? '' : row[h];
  });
  var index = SESSION_LOG_HEADERS.indexOf('treatmentId') + 1;
  var last = logSh.getLastRow();
  if (oldRowExists) {
    var ids = logSh.getRange(2, 1, last - 1, 1).getValues(), found = 0;
    for (var r = 0; r < ids.length; r++) {
      if (String(ids[r][0]) !== String(row.sessionId) ||
          String(logSh.getRange(r + 2, index).getValue() || '') !== String(row.treatmentId)) continue;
      found++;
      if (found > 1) throw new Error('group_outcome_duplicate_identity');
      logSh.getRange(r + 2, SESSION_LOG_HEADERS.indexOf('reportRevision') + 1).setNumberFormat('@');
      logSh.getRange(r + 2, 1, 1, SESSION_LOG_HEADERS.length).setValues([arr]);
    }
    if (found !== 1) throw new Error('group_outcome_row_disappeared');
  } else {
    var next = last + 1;
    if (typeof logSh.getMaxRows === 'function' && next > logSh.getMaxRows())
      logSh.insertRowsAfter(logSh.getMaxRows(), next - logSh.getMaxRows());
    logSh.getRange(next, SESSION_LOG_HEADERS.indexOf('reportRevision') + 1).setNumberFormat('@');
    logSh.appendRow(arr);
  }
}
function _soAck(op, row, replayed) {
  var result = {
    ok: true, sessionId: String(op.sessionId), treatmentId: String(op.treatmentId),
    therapistPay: _toNumberOrZero(row.therapistPay),
    clientSessionValue: row.clientSessionValue === '' ? null : Number(row.clientSessionValue),
    sessionStatus: String(row.sessionStatus), creditStatus: String(row.creditStatus || ''),
    creditsOwed: Number(op.toCredits)
  };
  if (row.reportRevision) result.reportRevision = String(row.reportRevision);
  if (op.oldRowStamp !== '!none') result.upserted = true;
  else result.appended = true;
  if (replayed) result.replayed = true;
  return result;
}
function _soRecoveryHold() { return { ok: false, reason: 'session_credit_recovery_pending' }; }
function _soResumeOp(op, journalSh, clientsSh, logSh, user, replayed) {
  var from = Number(op.fromCredits), to = Number(op.toCredits);
  if (!isFinite(from) || !isFinite(to) || from < 0 || to < 0) return _soRecoveryHold();
  var row;
  try { row = JSON.parse(String(op.newRowJson || '')); } catch (_) { return _soRecoveryHold(); }
  if (!row || String(row.sessionId) !== String(op.sessionId) ||
      String(row.treatmentId) !== String(op.treatmentId) ||
      String(row.clientId) !== String(op.clientId) ||
      _soRowStamp(row) !== String(op.newRowStamp)) return _soRecoveryHold();
  var current = _soLiveRow(logSh, String(op.sessionId), String(op.treatmentId));
  if (current.ambiguous) return _soRecoveryHold();
  var stamp = _soRowStamp(current.row), oldStamp = String(op.oldRowStamp);
  var oldStillThere = stamp === oldStamp, newAlreadyThere = stamp === String(op.newRowStamp);
  var balance = _soLiveCredit(clientsSh, String(op.clientId));
  if ((!oldStillThere && !newAlreadyThere) || balance === null ||
      (balance !== from && balance !== to)) return _soRecoveryHold();
  // A row that committed while its credit did not is NOT safe to replay.
  // It might have been changed by a different writer; require reconciliation.
  if (newAlreadyThere && balance !== to) return _soRecoveryHold();
  if (oldStillThere && !newAlreadyThere) {
    if (balance === from && from !== to) {
      if (!_writeCreditsOwed(clientsSh, String(op.clientId), to, user))
        throw new Error('session_credit_client_not_found');
      if (_soLiveCredit(clientsSh, String(op.clientId)) !== to)
        throw new Error('session_credit_write_unverified');
    }
    // If the credit was already applied before a lost response, never add it
    // again: persist ONLY the still-missing log row.
    _soWriteLog(logSh, row, oldStamp !== '!none');
    var logged = _soLiveRow(logSh, String(op.sessionId), String(op.treatmentId));
    if (logged.ambiguous || _soRowStamp(logged.row) !== String(op.newRowStamp))
      throw new Error('session_outcome_write_unverified');
  }
  if (_soLiveCredit(clientsSh, String(op.clientId)) !== to) return _soRecoveryHold();
  journalSh.getRange(op._sheetRow, SESSION_OUTCOME_OP_HEADERS.indexOf('state') + 1).setValue('committed');
  return _soAck(op, row, replayed);
}
function _soPendingGroup(journalSh, row, incomingRev, source, clientsSh, logSh, user) {
  var ops = _soJournalRows(journalSh), key = _soEventKey(row, incomingRev, source);
  var stamp = _soPayloadStamp(row, incomingRev, source), found = null;
  for (var i = 0; i < ops.length; i++) {
    var op = ops[i];
    var sameKey = String(op.opKey) === key;
    var pendingForClient = String(op.state) !== 'committed' &&
      (String(op.clientId) === String(row.clientId) ||
        (String(op.sessionId) === String(row.sessionId) &&
         String(op.treatmentId) === String(row.treatmentId)));
    if (sameKey && String(op.state) === 'committed') {
      // The log, not a stale journal entry, owns replay decisions.
      continue;
    }
    if (!pendingForClient && !(sameKey && String(op.state) !== 'committed')) continue;
    if (found || !sameKey || String(op.payloadStamp) !== stamp) return _soRecoveryHold();
    found = op;
  }
  return found ? _soResumeOp(found, journalSh, clientsSh, logSh, user, true) : null;
}
function _soCommitGroup(journalSh, clientsSh, logSh, row, oldRow,
                        fromCredits, toCredits, incomingRev, source, user) {
  var key = _soEventKey(row, incomingRev, source);
  var prior = _soJournalRows(journalSh);
  for (var i = 0; i < prior.length; i++) {
    if (String(prior[i].opKey) === key) return _soRecoveryHold();
    if (String(prior[i].state) !== 'committed' &&
        String(prior[i].clientId) === String(row.clientId)) return _soRecoveryHold();
  }
  var op = {
    opKey: key, payloadStamp: _soPayloadStamp(row, incomingRev, source),
    sessionId: String(row.sessionId), treatmentId: String(row.treatmentId),
    clientId: String(row.clientId), fromCredits: fromCredits, toCredits: toCredits,
    oldRowStamp: _soRowStamp(oldRow), newRowStamp: _soRowStamp(row),
    newRowJson: JSON.stringify(row), state: 'pending', createdAt: new Date().toISOString()
  };
  op._sheetRow = journalSh.getLastRow() + 1;
  journalSh.appendRow(SESSION_OUTCOME_OP_HEADERS.map(function(h) { return op[h]; }));
  return _soResumeOp(op, journalSh, clientsSh, logSh, user, false);
}

function _recordSessionOutcome(payload, source) {
  var sessionId = String((payload && payload.sessionId) || '').trim();
  if (!sessionId) return { ok: false, reason: 'missing_session_id' };
  // 'ots::' rows belong to one-time sessions (_otsRecordOutcome) — never through the package path.
  if (sessionId.indexOf('ots::') === 0) return { ok: false, reason: 'reserved_session_id' };

  var outcome = String((payload && payload.outcome) || '').trim();
  if (!_hasOwn(SESSION_STATUS_BY_OUTCOME, outcome)) {
    return { ok: false, reason: 'unknown_outcome' };
  }

  var clinical = String((payload && payload.clinicalTreatmentType) || '').trim();
  if (!clinical || !_hasOwn(CLINICAL_TO_BILLING, clinical)) {
    return { ok: false, reason: 'unknown_type' };
  }
  var billingType = _clinicalToBilling(clinical);
  // A group session has one shared sessionId but MANY per-patient outcome rows.
  // An immutable booking row ID is required; absent IDs cannot safely upsert.
  var treatmentId = String(payload && payload.treatmentId == null ? '' : payload.treatmentId).trim();
  if (billingType === GROUP_BILLING &&
      (!treatmentId || !/^[A-Za-z0-9_.:-]{4,160}$/.test(treatmentId))) {
    return { ok: false, reason: treatmentId ? 'invalid_treatment_id' : 'missing_treatment_id' };
  }
  // A listed roster misspelling resolves to its TherapistRates name (explicit list only —
  // THERAPIST_NAME_ALIASES); the row is priced and stored under that one name.
  var therapist = _canonicalTherapistName(String((payload && payload.therapist) || '').trim());

  // Frequency only matters for ליווי; absent everywhere else. Accept either key.
  var freq;
  if (payload && payload.freqPerWeek != null && payload.freqPerWeek !== '') freq = payload.freqPerWeek;
  else if (payload && payload.frequencyPerWeek != null && payload.frequencyPerWeek !== '') freq = payload.frequencyPerWeek;

  var therapistPay, clientSessionValue, payPending = false;
  try {
    therapistPay = _computeSessionPay(outcome, therapist, clinical, billingType);
  } catch (err) {
    // No usable pay rate. The session is still recorded (see PAY_MODEL_RATE_MISSING); only a
    // missing or implausible NAME is refused — there is nobody to pay later.
    if (!therapist || _therapistNameOrNull(therapist) !== therapist) return { ok: false, reason: 'unknown_therapist' };
    therapistPay = '';
    payPending = true;
  }
  try {
    clientSessionValue = _computeSessionValue(billingType, freq);
  } catch (err) {
    return { ok: false, reason: 'invalid_frequency' };
  }

  // Optional report revision (therapists app). Present but unreadable → refused: an
  // unordered push must never be written as if it were the newest.
  var incomingRev = _reportRevisionMs(source === 'outpatient' ? null : payload && payload.reportRevision);
  if (incomingRev !== null && !isFinite(incomingRev)) return { ok: false, reason: 'invalid_report_revision' };

  var sessionStatus = SESSION_STATUS_BY_OUTCOME[outcome];
  var phone = _recoverPhone(payload && payload.phone);
  var patientName = String((payload && payload.patientName) || '').trim();

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    // Optional client match for enrichment — never gates the log (keyed by session).
    // A SINGLE phone hit also unlocks the credit engine (we can read+write that
    // client's creditsOwed); 0 or >1 hits leave the patient balance untouched.
    var clientsSh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var clients = _readAll(clientsSh, CLIENTS_HEADERS);
    var clientId = '', matchStatus = 'no_match', matchedClient = null;
    if (phone && /^0\d{8,9}$/.test(phone)) {
      var hits = [];
      for (var i = 0; i < clients.length; i++) {
        var c = clients[i];
        if (_recoverPhone(c.phone) === phone ||
            _recoverPhone(c.treatmentContactPhone) === phone ||
            _recoverPhone(c.payerPhone) === phone) {
          hits.push(c);
        }
      }
      if (hits.length === 1) {
        matchedClient = hits[0];
        clientId = String(matchedClient.id);
        matchStatus = 'matched';
        if (!patientName) patientName = String(matchedClient.name == null ? '' : matchedClient.name).trim();
      } else if (hits.length > 1) {
        matchStatus = 'multi_match';
      }
    }
    // A group result belongs to exactly ONE participant. Logging success while
    // their identity is ambiguous would silently skip participant credit updates.
    if (billingType === GROUP_BILLING && matchStatus !== 'matched') {
      return { ok: false, reason: matchStatus === 'multi_match' ?
        'ambiguous_group_participant' : 'group_participant_not_found' };
    }

    var rowObj = {
      sessionId:          sessionId,
      treatmentId:        treatmentId,
      phone:              phone,
      patientName:        patientName,
      clientId:           clientId,
      therapist:          therapist,
      clinicalTreatmentType: clinical,
      billingType:        billingType,
      date:               String((payload && payload.date) || '').trim(),
      outcome:            outcome,
      therapistPay:       therapistPay,
      clientSessionValue: clientSessionValue,   // null -> blank cell (flag)
      sessionStatus:      sessionStatus,
      matchStatus:        matchStatus,
      recordedAt:         new Date().toISOString(),
      creditStatus:       '',
      payModel:           payPending ? PAY_MODEL_RATE_MISSING : _therapistPayModel(therapist),
      // Preserved below from the existing row on an upsert — a re-sent / corrected
      // outcome must NOT lose an already-forwarded stamp (only _markForwarded sets it).
      forwardedToPayroll: ''
    };

    var sh = _ensureSheet('SessionLog', SESSION_LOG_HEADERS);

    // ---- Credit engine -----------------------------------------------------
    // creditsOwed is a stateful running balance, so an UPSERT must first REVERSE
    // the effect the existing row for this sessionId had, then apply the new
    // outcome's effect (idempotent re-send nets zero; a real correction undoes
    // the old and applies the new — e.g. happened-covered -> cancelled gives the
    // drawn credit back AND adds the cancellation credit). We do NOT re-simulate
    // sibling rows: reversing one row's own effect is locally correct; the
    // month's other draws keep whatever they resolved to (documented).
    var logRows = _readAll(sh, SESSION_LOG_HEADERS);
    var oldRow = null;
    for (var lr = 0; lr < logRows.length; lr++) {
      var candidate = logRows[lr];
      if (String(candidate.sessionId) !== sessionId) continue;
      // Never reinterpret a legacy shared group row as one participant or let
      // a package event overwrite a group event with the same session ID.
      if (billingType === GROUP_BILLING) {
        if (String(candidate.billingType) !== GROUP_BILLING) return { ok: false, reason: 'source_outcome_conflict' };
        var priorTreatmentId = String(candidate.treatmentId == null ? '' : candidate.treatmentId).trim();
        if (!priorTreatmentId) return { ok: false, reason: 'legacy_group_identity_review' };
        if (priorTreatmentId === treatmentId) {
          if (oldRow) return { ok: false, reason: 'duplicate_group_identity_review' };
          if (String(candidate.clientId || '') !== clientId ||
              _recoverPhone(candidate.phone) !== phone) return { ok: false, reason: 'participant_identity_conflict' };
          oldRow = candidate;
        } else if (clientId && String(candidate.clientId) === clientId) {
          return { ok: false, reason: 'duplicate_group_participant' };
        }
      } else {
        if (String(candidate.billingType) === GROUP_BILLING || oldRow) return { ok: false, reason: 'source_outcome_conflict' };
        oldRow = candidate;
      }
    }
    // Recover a partially committed GROUP outcome before checking the saved
    // report revision. A partially written log must not ACK while its journal
    // remains pending, even if its revision now appears equal.
    var soJournal = null;
    if (billingType === GROUP_BILLING) {
      soJournal = _soOpenJournal();
      var previousGroupAttempt = _soPendingGroup(
        soJournal, rowObj, incomingRev, source, clientsSh, sh, _requestUser(payload));
      if (previousGroupAttempt) return previousGroupAttempt;
    }
    // ---- Unpaid student (2026-12-24) ---------------------------------------
    // Never paid and never «חסר תעריף». Only the therapist's side changes: the value of the
    // session, the credit engine and the monthly counter below are the same as for anyone.
    var student = _isStudentSession(therapist, payload, source, oldRow);
    if (student) {
      payPending = false;
      rowObj.therapistPay = 0;
      rowObj.payModel = PAY_MODEL_STUDENT;
    }

    // ---- Report order (2026-11-15) -----------------------------------------
    // Inside the lock and BEFORE any write: an approved push that carries an OLDER
    // report revision than the row already holds arrived late — refuse it whole (no
    // SessionLog, pay or credit change). Equal = the same report re-sent (idempotent).
    // A push without a revision (older sender, or a correction made in Outpatient)
    // is handled as before and keeps the stored revision.
    var order = _sessionReportOrder(oldRow, rowObj, incomingRev, source, payload);
    if (!order.ok) return order;
    if (order.replay) return order.replay; // exact recorded replay: no reprice, credit write or log upsert
    rowObj.reportRevision = incomingRev !== null ? new Date(incomingRev).toISOString()
      : (oldRow && oldRow.reportRevision != null ? oldRow.reportRevision : '');

    // Preserve an already-forwarded stamp across the upsert: a correction re-runs
    // pay/credit but must not silently un-forward a session payroll already received.
    var wasForwarded = !!(oldRow && String(oldRow.forwardedToPayroll || '').trim() !== '');
    if (wasForwarded) {
      rowObj.forwardedToPayroll = String(oldRow.forwardedToPayroll).trim();
    }

    // ---- FORWARDED ROWS ARE PAY-FROZEN -------------------------------------
    // Once a session's month has gone to חשבת שכר, that money is out the door.
    // Before this guard only the forwardedToPayroll STAMP survived the upsert —
    // therapistPay was recomputed unconditionally, so a re-mark silently rewrote
    // the pay on a row payroll had already been sent, and the payout view (which
    // excludes forwarded rows) never showed the change to anyone.
    //
    // Carry the stored amount instead, for EVERY outcome: the frozen figure is
    // the record of what payroll actually received. A genuine correction belongs
    // in the next cycle as a הפרש, not as a silent rewrite of a settled row.
    //
    // Credit effects are deliberately NOT frozen — creditsOwed is a separate,
    // still-open ledger and the reversal below stays correct.
    if (wasForwarded) {
      rowObj.therapistPay = _toNumberOrZero(oldRow.therapistPay);
      // settled under its own pay model: a rate removed since must not re-flag a paid row
      if (payPending || student) rowObj.payModel = String(oldRow.payModel == null ? '' : oldRow.payModel).trim();
    }

    if (matchedClient) {
      var origCredits = _toCredits(matchedClient.creditsOwed);
      var balance = origCredits;
      // 1) reverse the old row's effect on this client's balance
      if (oldRow) {
        if (_outcomeGrantsCredit(oldRow.outcome)) balance -= 1;           // undo the +1
        if (String(oldRow.creditStatus) === 'covered')  balance += 1;       // undo the draw (give it back)
      }
      if (balance < 0) balance = 0;
      // 2) apply the new outcome's effect
      if (_outcomeGrantsCredit(outcome)) {
        balance += 1;
        rowObj.creditStatus = 'credit_added';
      } else if (outcome === 'happened') {
        var quota = _planMonthlyQuota(matchedClient);             // honours monthly units (2026-11-05)
        if (!quota && freq != null && freq !== '') {               // fall back to the event frequency
          var ef = parseInt(freq, 10);
          if (!isNaN(ef) && ef > 0) quota = ef * 4;
        }
        var month = _monthKey(rowObj.date);
        if (!quota || !month) {
          rowObj.creditStatus = 'quota_unknown';                   // can't bucket -> never draw
        } else {
          var priorHappened = _happenedInMonth(logRows, clientId, month, sessionId);   // delivered this month, excluding self
          var beyondQuota = priorHappened >= quota;
          if (!beyondQuota) {
            rowObj.creditStatus = 'within_quota';
          } else if (balance > 0 && typeof clientSessionValue === 'number' && clientSessionValue > 0) {
            clientSessionValue = 0;                                // credit covers this session
            rowObj.clientSessionValue = 0;
            balance -= 1;
            rowObj.creditStatus = 'covered';
          } else {
            rowObj.creditStatus = 'beyond_no_credit';              // beyond quota, no credit to draw
          }
        }
      }
      // 3) persist the balance only if it actually changed (single cell — the old
      //    whole-sheet _writeAll here was the save-path hotspot)
      if (balance !== origCredits) {
        matchedClient.creditsOwed = balance;
        // who/when: '' for the cross-app receiver; the internal
        // correctSessionOutcome path carries the proxy-injected user.
        // GROUP writes go through SessionOutcomeOps first; non-group keeps its
        // existing credit engine until the cross-app protocol is extended.
        if (billingType !== GROUP_BILLING) {
          _writeCreditsOwed(clientsSh, clientId, balance, _requestUser(payload));
        }
      }
      rowObj.creditsOwed = balance;
    } else if (outcome === 'happened' || _outcomeGrantsCredit(outcome)) {
      // No single client to credit/debit — flag, change no balance.
      rowObj.creditStatus = 'no_client';
    }
    // ------------------------------------------------------------------------

    var rowArr = SESSION_LOG_HEADERS.map(function (h) {
      var v = rowObj[h];
      return (v === undefined || v === null) ? '' : v;
    });
    if (billingType === GROUP_BILLING) {
      // Complete both side effects through a durable intent/recovery protocol.
      return _soCommitGroup(soJournal, clientsSh, sh, rowObj, oldRow,
        origCredits, rowObj.creditsOwed, incomingRev, source, _requestUser(payload));
    }
    var idIdx = SESSION_LOG_HEADERS.indexOf('sessionId');
    var lastRow = sh.getLastRow();
    var upserted = false;
    if (lastRow > 1) {
      var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
      for (var r = 0; r < ids.length; r++) {
        if (String(ids[r][0]) === sessionId &&
            (billingType !== GROUP_BILLING ||
              String(sh.getRange(r + 2, SESSION_LOG_HEADERS.indexOf('treatmentId') + 1).getValue() || '') === treatmentId)) {
          sh.getRange(r + 2, SESSION_LOG_HEADERS.indexOf('reportRevision') + 1).setNumberFormat('@');
          sh.getRange(r + 2, 1, 1, SESSION_LOG_HEADERS.length).setValues([rowArr]);
          upserted = true;
          break;
        }
      }
    }
    if (!upserted) {
      var nextRow = sh.getLastRow() + 1;
      if (typeof sh.getMaxRows === 'function' && nextRow > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), nextRow - sh.getMaxRows());
      sh.getRange(nextRow, SESSION_LOG_HEADERS.indexOf('reportRevision') + 1).setNumberFormat('@');
      sh.appendRow(rowArr);
    }

    var result = {
      ok: true,
      sessionId: sessionId,
      // Read from rowObj, not the local: the freeze above may have kept the
      // already-forwarded row's stored pay instead of the recomputed figure.
      therapistPay: rowObj.therapistPay,
      clientSessionValue: clientSessionValue,
      sessionStatus: sessionStatus,
      creditStatus: rowObj.creditStatus
    };
    if (rowObj.payModel === PAY_MODEL_RATE_MISSING) result.payPending = true; // recorded; pay waits for a rate
    if (billingType === GROUP_BILLING) result.treatmentId = treatmentId;
    // The sender must be able to match the ACK to the approved report version.
    if (incomingRev !== null) result.reportRevision = rowObj.reportRevision;
    if (rowObj.creditsOwed !== undefined) result.creditsOwed = rowObj.creditsOwed;
    if (upserted) result.upserted = true; else result.appended = true;
    return result;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Tolerant 'YYYY-MM' extraction for the payout forwarding match — MUST mirror
 * public/therapist-payout.js monthOf so _markForwarded stamps exactly the rows
 * the dashboard view groups into that month. Handles both shapes seen in
 * SessionLog: ISO 'YYYY-MM-DD' (Sheets normalizes Date cells to this) AND a raw
 * JS Date.toString() like 'Thu Jun 18 2026 …' (what recordSessionOutcome stores
 * verbatim from the Therapists payload). Returns '' for empty/unparseable input.
 * (_monthKey is ISO-only and intentionally left as-is for the credit engine.) */
function _payoutMonthOf(dateCell) {
  var s = String(dateCell == null ? '' : dateCell).trim();
  if (!s) return '';
  var m = s.match(/^(\d{4})-(\d{2})/);
  if (m) return m[1] + '-' + m[2];
  var d = new Date(s);
  if (isNaN(d.getTime())) return '';
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2);
}

/* ===== Mark a therapist's month as forwarded to payroll (internal write) =====
 *
 * Inbound (internal dashboard, NO secret — same trust level as the by-id
 * resolveStopFlag / savePayment path; this is מורן acting inside the dashboard,
 * not a cross-app receiver):
 *   { action:'markForwarded', therapist, month:'YYYY-MM' }
 *
 * Stamps `forwardedToPayroll = month` on EVERY still-unstamped SessionLog row for
 * that (therapist, month) — matched on the SESSION date via _payoutMonthOf so it
 * tracks the view exactly. Stamped rows drop out of the payout view permanently;
 * a session logged late for the same month after this runs stays unstamped and
 * surfaces as a הפרש, until מורן forwards that month again (this can be re-run, it
 * only ever touches rows that aren't already stamped).
 *
 * Per-therapist + per-month: a forward for one therapist never touches another's
 * rows, and never touches a different month. Idempotent: a second call with no new
 * rows stamps 0 and reports forwarded:0.
 */
function _markForwarded(payload) {
  var therapist = String((payload && payload.therapist) || '').trim();
  if (!therapist) return { ok: false, reason: 'missing_therapist' };
  var month = _payoutMonthOf((payload && payload.month) || '');
  if (!month) return { ok: false, reason: 'invalid_month' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('SessionLog', SESSION_LOG_HEADERS);
    var rows = _readAll(sh, SESSION_LOG_HEADERS);
    var priced = _priceRateMissingRows(rows);
    var forwarded = 0, rateMissing = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (String(row.therapist || '').trim() !== therapist) continue;
      if (_payoutMonthOf(row.date) !== month) continue;
      if (String(row.payModel || '').trim() === 'global') continue; // salaried — never forwarded
      if (_isStudentRow(row)) continue;                             // unpaid student — never forwarded
      if (String(row.forwardedToPayroll || '').trim() !== '') continue; // already settled
      if (_isRateMissing(row)) { rateMissing++; continue; } // no rate yet — never settled at a blank
      row.forwardedToPayroll = month;
      forwarded++;
    }
    if (forwarded || priced) _writeAll(sh, SESSION_LOG_HEADERS, rows);
    var res = { ok: true, therapist: therapist, month: month, forwarded: forwarded };
    if (rateMissing) res.rateMissing = rateMissing;
    return res;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Payroll report to מורן by email (2026-11-19, CHANGELOG-payroll-email.md) =====
 *
 * Inbound, SERVER-TO-SERVER from the therapists Apps Script (אורן presses
 * «שליחה למורן» there; the coordinator role is enforced on that side):
 *   { action:'sendPayrollReport', secret, month:'YYYY-MM', actorName }
 *
 * FAIL-CLOSED on a DEDICATED secret 'PAYROLL_SEND_SECRET' (SOURCE_POST_AUTH, ≥32
 * chars, constant-time) — its OWN secret, never the proxy key: the browser proxy
 * can never trigger an email. The recipient is the Script Property
 * PAYROLL_REPORT_EMAIL (never in code, never from the caller); unset → refused.
 *
 * Under the script lock: read SessionLog → the SAME summary and CSV as the
 * outpatient «ייצוא לאקסל» (mirror of public/therapist-payout.js +
 * public/payout-export.js; parity-tested) → MailApp with the CSV attached →
 * stamp `forwardedToPayroll` (each row's OWN session month, like _markForwarded)
 * on exactly the rows in the report. So a second press sends only what arrived
 * since (late rows = הפרשים) and an empty report is refused (nothing_to_send):
 * a double click can never email the same sessions twice. The mail is sent
 * BEFORE the stamp: a failed send stamps nothing.
 *
 * The reply carries COUNTS ONLY — no amount, no patient, no address — because it
 * is shown to the coordinator, who must never see pay. */
var PAYROLL_PAID_OUTCOMES = { happened: true, patient_no_show: true };
var PAYROLL_VAT_RATE = 0.18; // mirror of TherapistPay.DEFAULT_VAT_RATE (parity-tested)
var PAYROLL_HEADER = ['מטפל', 'סשנים משולמים', 'לפני מע״מ', 'מע״מ', 'כולל מע״מ'];
var PAYROLL_DIFF_HEADER = ['מטפל', 'חודש', 'סשנים משולמים', 'לפני מע״מ', 'מע״מ', 'כולל מע״מ'];

function _payrollRound2(n) { return Math.round(n * 100) / 100; }
function _payrollNum(v) { var n = Number(v); return isFinite(n) ? n : 0; }
function _payrollStr(v) { return String(v == null ? '' : v).trim(); }

/* Mirror of TherapistPayout.groupSummary (totals only — the email needs no rows). */
function _payrollGroup(subset) {
  var by = {}, order = [];
  for (var i = 0; i < subset.length; i++) {
    var row = subset[i] || {};
    var name = _payrollStr(row.therapist);
    if (!by[name]) { by[name] = { therapist: name, paidCount: 0, preVatTotal: 0, months: [] }; order.push(name); }
    var t = by[name];
    // Group participants remain separate reports, but zero-rate attendance
    // cannot multiply paid-session counts. Historical nonzero money is retained.
    var groupZero = _payrollStr(row.billingType) === GROUP_BILLING &&
      _payrollNum(row.therapistPay) === 0;
    if (PAYROLL_PAID_OUTCOMES[_payrollStr(row.outcome)] === true && !groupZero) {
      t.paidCount++; t.preVatTotal += _payrollNum(row.therapistPay);
    }
    var m = _payoutMonthOf(row.date);
    if (m && t.months.indexOf(m) === -1) t.months.push(m);
  }
  order.sort(function (a, b) { return a.localeCompare(b, 'he'); });
  var out = { therapists: [], totals: { paidCount: 0, preVatTotal: 0, vatTotal: 0 } };
  for (var k = 0; k < order.length; k++) {
    var th = by[order[k]];
    th.months.sort();
    th.preVatTotal = _payrollRound2(th.preVatTotal);
    th.vatTotal = _payrollRound2(th.preVatTotal * (1 + PAYROLL_VAT_RATE));
    out.therapists.push(th);
    out.totals.paidCount += th.paidCount;
    out.totals.preVatTotal += th.preVatTotal;
  }
  out.totals.preVatTotal = _payrollRound2(out.totals.preVatTotal);
  out.totals.vatTotal = _payrollRound2(out.totals.preVatTotal * (1 + PAYROLL_VAT_RATE));
  return out;
}

/* Mirror of TherapistPayout.monthlyPayoutSummary's partition: the live (still
 * open) month + הפרשים (late rows of a month already closed for that therapist,
 * capped at months <= target). Returns the row sets too, so the sender stamps
 * exactly what the report contains. Salaried ('global'), student and settled rows never count. */
function _payrollSummary(rows, month) {
  var closed = {};
  for (var i = 0; i < rows.length; i++) {
    var fr = rows[i] || {};
    if (_payrollStr(fr.forwardedToPayroll) === '') continue;
    var fName = _payrollStr(fr.therapist);
    var fMonth = _payoutMonthOf(fr.forwardedToPayroll) || _payoutMonthOf(fr.date);
    if (!fMonth) continue;
    if (!closed[fName]) closed[fName] = {};
    closed[fName][fMonth] = true;
  }
  var currentRows = [], diffRows = [], rateMissingRows = [];
  for (var j = 0; j < rows.length; j++) {
    var row = rows[j] || {};
    if (_payrollStr(row.forwardedToPayroll) !== '') continue;
    if (_payrollStr(row.payModel) === 'global' || _isStudentRow(row)) continue;
    var rm = _payoutMonthOf(row.date);
    if (!rm) continue;
    // no pay rate yet — reported, never totalled or stamped (mirror of TherapistPayout.isRateMissing)
    if (_payrollStr(row.payModel) === PAY_MODEL_RATE_MISSING) { if (rm <= month) rateMissingRows.push(row); continue; }
    var isClosed = !!(closed[_payrollStr(row.therapist)] && closed[_payrollStr(row.therapist)][rm]);
    if (rm === month && !isClosed) currentRows.push(row);
    else if (isClosed && rm <= month) diffRows.push(row);
  }
  var cur = _payrollGroup(currentRows);
  return { month: month, therapists: cur.therapists, totals: cur.totals, differences: _payrollGroup(diffRows), currentRows: currentRows, diffRows: diffRows,
    rateMissing: _payrollRateMissing(rateMissingRows) };
}

/* [{ therapist, count }] sorted by name — who is waiting for a rate, and for how many sessions.
 * Names and counts only (mirror of TherapistPayout.rateMissingSummary). */
function _payrollRateMissing(rows) {
  var by = {}, order = [];
  for (var i = 0; i < rows.length; i++) {
    var name = _payrollStr(rows[i].therapist);
    if (!by[name]) { by[name] = { therapist: name, count: 0 }; order.push(name); }
    by[name].count++;
  }
  order.sort(function (a, b) { return a.localeCompare(b, 'he'); });
  return order.map(function (n) { return by[n]; });
}

/* Mirror of PayoutExport.buildPayoutRows / buildPayoutCsv (byte-identical, parity-tested). */
function _payrollCsv(summary) {
  function vatPortion(pre, total) { return _payrollRound2(_payrollNum(total) - _payrollNum(pre)); }
  function cell(v) {
    var s = (v === undefined || v === null) ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  var rows = [['תשלומי מטפלים', summary.month], [], PAYROLL_HEADER.slice()];
  summary.therapists.forEach(function (t) {
    rows.push([t.therapist || '', t.paidCount, _payrollRound2(t.preVatTotal), vatPortion(t.preVatTotal, t.vatTotal), _payrollRound2(t.vatTotal)]);
  });
  var tt = summary.totals;
  rows.push(['סה״כ', tt.paidCount, _payrollRound2(tt.preVatTotal), vatPortion(tt.preVatTotal, tt.vatTotal), _payrollRound2(tt.vatTotal)]);
  var diffs = summary.differences.therapists;
  if (diffs.length) {
    var dt = summary.differences.totals;
    rows.push([]);
    rows.push(['הפרשים (סשנים מחודשים קודמים שכבר הועברו)']);
    rows.push(PAYROLL_DIFF_HEADER.slice());
    diffs.forEach(function (t) {
      rows.push([t.therapist || '', t.months.join(', '), t.paidCount, _payrollRound2(t.preVatTotal), vatPortion(t.preVatTotal, t.vatTotal), _payrollRound2(t.vatTotal)]);
    });
    rows.push(['סה״כ הפרשים', '', dt.paidCount, _payrollRound2(dt.preVatTotal), vatPortion(dt.preVatTotal, dt.vatTotal), _payrollRound2(dt.vatTotal)]);
  }
  return rows.map(function (r) { return r.map(cell).join(','); }).join('\r\n');
}

/* 'YYYY-MM', a real month, not after the current month (Asia/Jerusalem). */
function _payrollMonthOk(m) {
  if (typeof m !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m)) return false;
  var now = String(Utilities.formatDate(new Date(), 'Asia/Jerusalem', 'yyyy-MM')).slice(0, 7);
  return m >= '2026-01' && m <= now;
}

function _sendPayrollReport(payload) {
  var month = payload && payload.month;
  if (!_payrollMonthOk(month)) return { ok: false, reason: 'invalid_month' };
  var actor = _payrollStr(payload && payload.actorName).replace(/[\r\n\t]/g, ' ').slice(0, 80);
  if (!actor) return { ok: false, reason: 'missing_actor' };
  var to = _payrollStr(PropertiesService.getScriptProperties().getProperty('PAYROLL_REPORT_EMAIL'));
  if (!/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(to)) return { ok: false, reason: 'not_configured' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('SessionLog', SESSION_LOG_HEADERS);
    var rows = _readAll(sh, SESSION_LOG_HEADERS);
    var priced = _priceRateMissingRows(rows); // a rate added since the session was recorded
    var s = _payrollSummary(rows, month);
    var included = s.currentRows.concat(s.diffRows);
    var missingSessions = 0;
    for (var rmI = 0; rmI < s.rateMissing.length; rmI++) missingSessions += s.rateMissing[rmI].count;
    if (!included.length) {
      if (priced) _writeAll(sh, SESSION_LOG_HEADERS, rows);
      var none = { ok: true, sent: false, reason: 'nothing_to_send', month: month };
      if (missingSessions) none.rateMissing = missingSessions;
      return none;
    }

    var csv = _payrollCsv(s);
    var fileName = 'therapist-payouts-' + month + '.csv';
    var body = [
      'שלום מורן,',
      '',
      'מצורף דוח תשלומי המטפלים לחודש ' + month + ' (קובץ ' + fileName + ', נפתח באקסל).',
      'מטפלים: ' + s.therapists.length + ' · סשנים משולמים: ' + s.totals.paidCount +
        (s.differences.therapists.length ? ' · הפרשים מחודשים קודמים: ' + s.differences.totals.paidCount + ' סשנים' : ''),
    ].concat(missingSessions ? ['', 'לא נכללו בדוח ' + missingSessions + ' סשנים — חסר תעריף למטפל/ת: ' +
        s.rateMissing.map(function (m) { return m.therapist + ' (' + m.count + ')'; }).join(', ') +
        '. הם יישלחו בדוח נפרד לאחר השלמת התעריף.'] : []).concat([
      '',
      'נשלח על ידי ' + actor + ' מאפליקציית המטפלים של איזון.',
      'הסשנים בדוח סומנו כ«הועבר לחשבת שכר» ולא יישלחו שוב.'
    ]).join('\n');
    MailApp.sendEmail({
      to: to,
      subject: 'תשלומי מטפלים — ' + month,
      body: body,
      name: 'איזון — תשלומי מטפלים',
      attachments: [Utilities.newBlob('﻿' + csv, 'text/csv', fileName)]
    });

    // Sent → stamp exactly the reported rows, each with its OWN session month.
    for (var i = 0; i < included.length; i++) included[i].forwardedToPayroll = _payoutMonthOf(included[i].date);
    _writeAll(sh, SESSION_LOG_HEADERS, rows);
    logAudit_('payroll_sent', '_sendPayrollReport', month, actor, {
      month: month, therapists: s.therapists.length, sessions: s.currentRows.length,
      differenceSessions: s.diffRows.length
    });
    var sentRes = {
      ok: true, sent: true, month: month,
      therapists: s.therapists.length, paidSessions: s.totals.paidCount,
      sessions: s.currentRows.length, differenceSessions: s.diffRows.length
    };
    if (missingSessions) sentRes.rateMissing = missingSessions; // a COUNT only — shown to the coordinator
    return sentRes;
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function _resolveStopFlag(id, resolvedBy) {
  if (!id) return { ok: false, error: 'missing_id' };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('StopFlags', STOP_FLAGS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = STOP_FLAGS_HEADERS.indexOf('id');
    var ids = sh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0]) === String(id)) {
        var rowNum = i + 2;
        sh.getRange(rowNum, STOP_FLAGS_HEADERS.indexOf('status') + 1).setValue('resolved');
        sh.getRange(rowNum, STOP_FLAGS_HEADERS.indexOf('resolvedBy') + 1).setValue(String(resolvedBy || '').trim());
        sh.getRange(rowNum, STOP_FLAGS_HEADERS.indexOf('resolvedAt') + 1).setValue(new Date().toISOString());
        return { ok: true, resolved: true, id: id };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Secured receiver: the E-Zone Therapists app POSTs
 * { action:'resolveStopFlag', secret, phone } to clear a stop flag it previously
 * raised — e.g. the patient resumed treatment. FAIL-CLOSED auth: reuses
 * STOP_FLAG_SECRET, the SAME secret as flagStop (unset/empty/wrong REJECTS).
 *
 * Unlike the internal id-based _resolveStopFlag (Vered's dashboard), this matches
 * by canonical phone ALONE — NO Clients join — so it also clears ORPHANED flags
 * (e.g. 'יעל') whose phone never matched a client row. Mirrors _flagStop: one
 * script lock, _ensureSheet, positional writes by header index. Marks EVERY
 * matching still-pending row status='resolved' (idempotent: already-resolved rows
 * are skipped). Returns { ok:true, resolved:N } — N=0 is a successful no-match,
 * not an error. Clients is never touched. */
function _resolveStopFlagByPhone(payload) {
  if (!_stopFlagAuthOk(payload)) return { ok: false, reason: 'unauthorized' };
  var phone = _recoverPhone(payload && payload.phone);
  if (!phone || !/^0\d{8,9}$/.test(phone)) return { ok: false, reason: 'invalid_phone' };
  var resolvedBy = String((payload && payload.resolvedBy) || 'therapists-app').trim();

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('StopFlags', STOP_FLAGS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: true, resolved: 0 };
    var phoneIdx     = STOP_FLAGS_HEADERS.indexOf('phone');
    var statusIdx    = STOP_FLAGS_HEADERS.indexOf('status');
    var resolvedByIdx = STOP_FLAGS_HEADERS.indexOf('resolvedBy');
    var resolvedAtIdx = STOP_FLAGS_HEADERS.indexOf('resolvedAt');
    var rows = sh.getRange(2, 1, lastRow - 1, STOP_FLAGS_HEADERS.length).getValues();
    var resolvedAt = new Date().toISOString();
    var resolved = 0;
    for (var i = 0; i < rows.length; i++) {
      // Canonical-phone match handles a leading zero Sheets dropped on store.
      if (_recoverPhone(rows[i][phoneIdx]) !== phone) continue;
      if (String(rows[i][statusIdx]) === 'resolved') continue; // already cleared
      var rowNum = i + 2;
      sh.getRange(rowNum, statusIdx + 1).setValue('resolved');
      sh.getRange(rowNum, resolvedByIdx + 1).setValue(resolvedBy);
      sh.getRange(rowNum, resolvedAtIdx + 1).setValue(resolvedAt);
      resolved++;
    }
    return { ok: true, resolved: resolved };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Deactivate client (secured cross-app receiver) =======================
 *
 * Pairs with the E-Zone Therapists delete-propagation sender (ezone-therapists
 * PR #24, `_postDeactivateClient`): when a patient is DELETED in the therapists
 * app, it POSTs { action:'deactivateClient', secret, phone } here so the patient
 * stops appearing in outpatient's roster (the therapists roster unions
 * getTreatmentPlans / getDebtStatus as base sources, so a still-active outpatient
 * Client would otherwise be re-added).
 *
 * FAIL-CLOSED auth on a DEDICATED secret 'DEACTIVATE_CLIENT_SECRET' — its OWN
 * secret, NOT reused from STOP_FLAG_SECRET (least authority; matches the sender,
 * which provisions the same value on both Apps Scripts). Unset/empty/wrong
 * REJECTS, exactly like flagStop / resolveStopFlag-by-phone.
 *
 * DEACTIVATE, not hard-delete (reversible; the row + billing/session history are
 * kept): every Client matching the canonical phone has its `status` set to
 * DEACTIVATED_CLIENT_STATUS_HE ('לא פעיל'), which both projections now exclude.
 * Match is by canonical phone ALONE (handles a leading zero Sheets dropped), the
 * same phone fields the other receivers check (phone / treatmentContactPhone /
 * payerPhone). ORPHAN-SAFE: no match -> { ok:true, deactivated:0 } (a successful
 * no-op, never a crash). Returns { ok:true, deactivated:N }. Idempotent: a row
 * already deactivated is skipped (not re-counted). Mirrors _resolveStopFlagByPhone:
 * one script lock, positional writes by header index. */
function _deactivateAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('DEACTIVATE_CLIENT_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _deactivateClient(payload) {
  if (!_deactivateAuthOk(payload)) return { ok: false, reason: 'unauthorized' };
  var phone = _recoverPhone(payload && payload.phone);
  if (!phone || !/^0\d{8,9}$/.test(phone)) return { ok: false, reason: 'invalid_phone' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('Clients', CLIENTS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: true, deactivated: 0 }; // orphan-safe: no rows
    var phoneIdx   = CLIENTS_HEADERS.indexOf('phone');
    var contactIdx = CLIENTS_HEADERS.indexOf('treatmentContactPhone');
    var payerIdx   = CLIENTS_HEADERS.indexOf('payerPhone');
    var statusIdx  = CLIENTS_HEADERS.indexOf('status');
    var rows = sh.getRange(2, 1, lastRow - 1, CLIENTS_HEADERS.length).getValues();
    var matchingRows = rows.filter(function (r) { return _recoverPhone(r[phoneIdx]) === phone ||
      _recoverPhone(r[contactIdx]) === phone || _recoverPhone(r[payerIdx]) === phone;
    });
    // A payer/contact may belong to several patients. A phone-only request
    // cannot select an identity in that case, even if one is already inactive.
    if (matchingRows.length > 1) return { ok: false, error: 'ambiguous_client', reason: 'ambiguous_client', deactivated: 0 };
    _finGuard(matchingRows.map(function (r) { return r[0]; }));
    var deactivated = 0;
    for (var i = 0; i < rows.length; i++) {
      if (_recoverPhone(rows[i][phoneIdx]) !== phone &&
          _recoverPhone(rows[i][contactIdx]) !== phone &&
          _recoverPhone(rows[i][payerIdx]) !== phone) continue;
      if (String(rows[i][statusIdx]) === DEACTIVATED_CLIENT_STATUS_HE) continue; // already
      sh.getRange(i + 2, statusIdx + 1).setValue(DEACTIVATED_CLIENT_STATUS_HE);
      _stampClientRowAt(sh, i + 2, ''); // who/when — cross-app receiver: WHEN only
      deactivated++;
    }
    return { ok: true, deactivated: deactivated };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Over-package extra-session request (RECEIVER) =====
 * The therapists app POSTs { action:'requestExtraSession', secret, phone,
 * patientName, treatmentType, therapist, monthKey, quota, used, requestedBy,
 * note } when Yarden books beyond the monthly package. We append it as a
 * pending request; Vered approves it from the dashboard (approveExtraSession).
 * Fail-closed auth with its own shared secret (EXTRA_SESSION_SECRET). */
function _extraSessionAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('EXTRA_SESSION_SECRET');
  if (!expected) return false; // not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _requestExtraSession(payload) {
  if (!_extraSessionAuthOk(payload)) return { ok: false, error: 'unauthorized' };
  var phone = _recoverPhone(payload && payload.phone);
  if (!phone || !/^0\d{8,9}$/.test(phone)) return { ok: false, error: 'invalid_phone' };
  // The sender must supply the immutable Schedule row ID. Guessing a key from
  // phone/month/type would collapse two legitimately distinct bookings.
  var bookingRowId = String(payload && payload.bookingRowId == null ? '' : payload.bookingRowId).trim();
  if (!bookingRowId) return { ok: false, error: 'missing_booking_row_id' };
  if (!/^[A-Za-z0-9_.:-]{6,160}$/.test(bookingRowId)) return { ok: false, error: 'invalid_booking_row_id' };
  var identity = {
    phone: phone,
    patientName: String(payload.patientName == null ? '' : payload.patientName),
    treatmentType: String(payload.treatmentType == null ? '' : payload.treatmentType),
    therapist: String(payload.therapist == null ? '' : payload.therapist),
    monthKey: String(payload.monthKey == null ? '' : payload.monthKey),
    quota: Number(payload.quota) || 0,
    used: Number(payload.used) || 0,
    requestedBy: String(payload.requestedBy == null ? '' : payload.requestedBy),
    note: String(payload.note == null ? '' : payload.note)
  };
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('ExtraSessionRequests', EXTRA_SESSION_HEADERS);
    var existing = _readAll(sh, EXTRA_SESSION_HEADERS);
    for (var e = 0; e < existing.length; e++) {
      if (String(existing[e].bookingRowId || '') !== bookingRowId) continue;
      for (var key in identity) {
        if (!Object.prototype.hasOwnProperty.call(identity, key)) continue;
        var prior = existing[e][key];
        var current = identity[key];
        if (key === 'quota' || key === 'used') {
          if ((Number(prior) || 0) !== current) return { ok: false, error: 'booking_row_conflict' };
        } else if (String(prior == null ? '' : prior) !== String(current)) {
          return { ok: false, error: 'booking_row_conflict' };
        }
      }
      // Including approved requests: a lost reply never creates a new pending row.
      return { ok: true, requestId: String(existing[e].id),
        bookingRowId: bookingRowId, status: String(existing[e].status), replayed: true };
    }
    var id = 'esr_' + Utilities.getUuid();
    var row = EXTRA_SESSION_HEADERS.map(function (h) {
      switch (h) {
        case 'id': return id;
        case 'bookingRowId': return bookingRowId;
        case 'phone': return phone;
        case 'patientName': return String(payload.patientName == null ? '' : payload.patientName);
        case 'treatmentType': return String(payload.treatmentType == null ? '' : payload.treatmentType);
        case 'therapist': return String(payload.therapist == null ? '' : payload.therapist);
        case 'monthKey': return String(payload.monthKey == null ? '' : payload.monthKey);
        case 'quota': return Number(payload.quota) || 0;
        case 'used': return Number(payload.used) || 0;
        case 'requestedBy': return String(payload.requestedBy == null ? '' : payload.requestedBy);
        case 'note': return String(payload.note == null ? '' : payload.note);
        case 'requestedAt': return new Date().toISOString();
        case 'status': return 'pending';
        case 'approvedBy': return '';
        case 'approvedAt': return '';
        default: return '';
      }
    });
    sh.getRange(sh.getLastRow() + 1, EXTRA_SESSION_HEADERS.indexOf('bookingRowId') + 1).setNumberFormat('@');
    sh.appendRow(row);
    return { ok: true, requestId: id, bookingRowId: bookingRowId, status: 'pending' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Approve a pending request (called from Vered's dashboard, same-origin via the
 * Node proxy — no cross-app secret needed; it's an internal app action). */
function _approveExtraSession(payload) {
  var id = String(payload && payload.id == null ? '' : payload.id).trim();
  var approvedBy = String(payload && payload.approvedBy == null ? '' : payload.approvedBy).trim();
  if (!id) return { ok: false, error: 'missing_id' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet('ExtraSessionRequests', EXTRA_SESSION_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = EXTRA_SESSION_HEADERS.indexOf('id');
    var statusIdx = EXTRA_SESSION_HEADERS.indexOf('status');
    var byIdx = EXTRA_SESSION_HEADERS.indexOf('approvedBy');
    var atIdx = EXTRA_SESSION_HEADERS.indexOf('approvedAt');
    var rows = sh.getRange(2, 1, lastRow - 1, EXTRA_SESSION_HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][idIdx]) === id) {
        sh.getRange(i + 2, statusIdx + 1).setValue('approved');
        sh.getRange(i + 2, byIdx + 1).setValue(approvedBy);
        sh.getRange(i + 2, atIdx + 1).setValue(new Date().toISOString());
        return { ok: true };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Read all extra-session requests (for Vered's dashboard alert list). */
function _getExtraSessionRequests() {
  var sh = _ensureSheet('ExtraSessionRequests', EXTRA_SESSION_HEADERS);
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return { ok: true, requests: [] };
  var values = sh.getRange(2, 1, lastRow - 1, EXTRA_SESSION_HEADERS.length).getValues();
  var requests = values.map(function (r) {
    var o = {};
    EXTRA_SESSION_HEADERS.forEach(function (h, idx) { o[h] = r[idx]; });
    o.phone = _recoverPhone(o.phone);
    return o;
  });
  return { ok: true, requests: requests };
}

/* ===== Stop-treatment alerts =====
 *
 * createStopAlert is the INTERNAL write the outpatient app fires when Vered hits
 * "הודעת עצירת טיפול" on an unpaid patient — same trust level as saveAll (posted
 * same-origin through the Node proxy; NO cross-app secret). One appended row per
 * alert: id 'stop-<uuid>', status 'unread', createdAt ISO. LockService like every
 * other write. Clients is never touched. */
function _createStopAlert(payload) {
  var clientId = String((payload && payload.clientId) || '').trim();
  var clientName = String((payload && payload.clientName) || '').trim();
  if (!clientId) return { ok: false, error: 'missing_client_id' };
  if (!clientName) return { ok: false, error: 'missing_client_name' };
  // Reason is REQUIRED and fail-closed: reject anything outside the allowed set
  // (missing/empty/unknown) before taking the lock or touching the sheet.
  var reason = String((payload && payload.reason) || '').trim();
  if (!STOP_ALERT_REASONS[reason]) return { ok: false, error: 'invalid_reason' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
    var alert = {
      id: 'stop-' + Utilities.getUuid(),
      clientId: clientId,
      clientName: clientName,
      createdAt: new Date().toISOString(),
      createdBy: String((payload && payload.createdBy) || '').trim(),
      status: 'unread',
      readAt: '',
      note: String((payload && payload.note) || '').trim().slice(0, 1000),
      reason: reason,
      type: 'stop',
      cancelledAt: ''
    };
    sh.appendRow(STOP_ALERTS_HEADERS.map(function (h) {
      return alert[h] == null ? '' : alert[h];
    }));
    return { ok: true, alert: alert };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Fail-closed auth for the two CROSS-APP stop-alert endpoints (getStopAlerts,
 * markStopAlertRead). Mirrors _sessionOutcomeAuthOk exactly: the secret is read
 * ONLY from the 'STOP_ALERTS_SECRET' Script Property; a missing property rejects
 * every request (never open), and an empty/wrong secret is rejected too. */
function _stopAlertsAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('STOP_ALERTS_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

/* Read all stop-treatment alerts (for the therapists app's "עצירת טיפול" tab).
 * Secured — the caller must have passed _stopAlertsAuthOk in the router. */
function _getStopAlerts() {
  var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
  return { ok: true, stopAlerts: _readAll(sh, STOP_ALERTS_HEADERS) };
}

/* Mark a single alert read by id: status -> 'read' + readAt = now. Single-row
 * in-place update (never rewrites the sheet), wrapped in a LockService lock like
 * every other write. Secured — the router enforces _stopAlertsAuthOk first. */
function _markStopAlertRead(payload) {
  var id = String((payload && payload.id) || '').trim();
  if (!id) return { ok: false, error: 'missing_id' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = STOP_ALERTS_HEADERS.indexOf('id');
    var statusIdx = STOP_ALERTS_HEADERS.indexOf('status');
    var readAtIdx = STOP_ALERTS_HEADERS.indexOf('readAt');
    var rows = sh.getRange(2, 1, lastRow - 1, STOP_ALERTS_HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][idIdx]) === id) {
        sh.getRange(i + 2, statusIdx + 1).setValue('read');
        sh.getRange(i + 2, readAtIdx + 1).setValue(new Date().toISOString());
        return { ok: true };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Reopen a single alert by id: status -> 'unread' + readAt cleared. Exact mirror
 * of _markStopAlertRead (single-row in-place update, LockService lock, never
 * rewrites the sheet) — it just flips the row the other way so the therapists app
 * can undo a mistaken "mark read". Secured — the router enforces _stopAlertsAuthOk
 * first. */
function _markStopAlertUnread(payload) {
  var id = String((payload && payload.id) || '').trim();
  if (!id) return { ok: false, error: 'missing_id' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return { ok: false, error: 'not_found' };
    var idIdx = STOP_ALERTS_HEADERS.indexOf('id');
    var statusIdx = STOP_ALERTS_HEADERS.indexOf('status');
    var readAtIdx = STOP_ALERTS_HEADERS.indexOf('readAt');
    var rows = sh.getRange(2, 1, lastRow - 1, STOP_ALERTS_HEADERS.length).getValues();
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i][idIdx]) === id) {
        sh.getRange(i + 2, statusIdx + 1).setValue('unread');
        sh.getRange(i + 2, readAtIdx + 1).setValue('');
        return { ok: true };
      }
    }
    return { ok: false, error: 'not_found' };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Resume-treatment: the INTERNAL write the outpatient app fires when Vered hits
 * "חידוש טיפול" on a patient who had a stop alert. Same trust level as
 * createStopAlert (posted same-origin through the Node proxy; NO cross-app
 * secret). Atomically, under one LockService lock:
 *   (a) every UNREAD 'stop' alert for the clientId is cancelled (status
 *       'cancelled' + cancelledAt now) — Yarden never saw it, so it just vanishes;
 *   (b) if any 'stop' alert for the clientId was already READ, a NEW row is
 *       appended (type 'resume', status 'unread', reason '') — Yarden gets a
 *       resume alert ONLY because she saw the stop.
 * A legacy row with an empty type cell counts as 'stop'. Clients is never touched.
 * Returns { ok:true, cancelled:<n>, resumeCreated:<bool> }. */
function _resumeTreatmentAlert(payload) {
  var clientId = String((payload && payload.clientId) || '').trim();
  var clientName = String((payload && payload.clientName) || '').trim();
  if (!clientId) return { ok: false, error: 'missing_client_id' };
  if (!clientName) return { ok: false, error: 'missing_client_name' };

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
    var clientIdIdx = STOP_ALERTS_HEADERS.indexOf('clientId');
    var statusIdx = STOP_ALERTS_HEADERS.indexOf('status');
    var typeIdx = STOP_ALERTS_HEADERS.indexOf('type');
    var cancelledAtIdx = STOP_ALERTS_HEADERS.indexOf('cancelledAt');
    var cancelled = 0;
    var hadReadStop = false;
    var lastRow = sh.getLastRow();
    if (lastRow >= 2) {
      var rows = sh.getRange(2, 1, lastRow - 1, STOP_ALERTS_HEADERS.length).getValues();
      var nowISO = new Date().toISOString();
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][clientIdIdx]) !== clientId) continue;
        var t = String(rows[i][typeIdx] || '');
        if (t !== '' && t !== 'stop') continue; // only 'stop' (legacy '' == stop)
        var st = String(rows[i][statusIdx] || '');
        if (st === 'unread') {
          sh.getRange(i + 2, statusIdx + 1).setValue('cancelled');
          sh.getRange(i + 2, cancelledAtIdx + 1).setValue(nowISO);
          cancelled++;
        } else if (st === 'read') {
          hadReadStop = true;
        }
      }
    }
    var resumeCreated = false;
    if (hadReadStop) {
      var resume = {
        id: 'stop-' + Utilities.getUuid(),
        clientId: clientId,
        clientName: clientName,
        createdAt: new Date().toISOString(),
        createdBy: String((payload && payload.createdBy) || '').trim(),
        status: 'unread',
        readAt: '',
        note: '',
        reason: '',
        type: 'resume',
        cancelledAt: ''
      };
      sh.appendRow(STOP_ALERTS_HEADERS.map(function (h) {
        return resume[h] == null ? '' : resume[h];
      }));
      resumeCreated = true;
    }
    return { ok: true, cancelled: cancelled, resumeCreated: resumeCreated };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* Minimal INTERNAL read for the outpatient app's own sent-state (survives a page
 * reload). Same trust level as createStopAlert — NO cross-app secret — so it is
 * deliberately lean: id / clientId / status / type ONLY, never notes/reasons/
 * names. A legacy empty type reads as 'stop'. The therapists app must keep using
 * the SECRET-gated getStopAlerts (full rows); this is not a substitute. */
/* 'YYYY-MM-DD' of a stored date (a Date cell, an ISO timestamp or a bare date); '' when unreadable. */
function _stopAlertDay(v) {
  if (v instanceof Date) return _coverageDateISO(v) || '';
  return _coverageDateISO(String(v == null ? '' : v).trim().slice(0, 10)) || '';
}
/* «לוודא שהטיפול נעצר» (2026-12-02, CHANGELOG-partial-payment-balance.md): each row also carries the day
 * it was sent (sentOn) and, for a standing STOP alert, how many sessions that took place (happened /
 * no-show) were reported for the patient AFTER that day (sessionsSince). A date and a COUNT only. */
function _getMyStopAlerts() {
  var sh = _ensureSheet(STOP_ALERTS_SHEET, STOP_ALERTS_HEADERS);
  var all = _readAll(sh, STOP_ALERTS_HEADERS);
  var logSh = _ss().getSheetByName('SessionLog');
  var log = logSh ? _readAll(logSh, SESSION_LOG_HEADERS) : [];
  return {
    ok: true,
    myStopAlerts: all.map(function (a) {
      var out = { id: a.id, clientId: a.clientId, status: a.status, type: (a.type || 'stop') };
      var sent = _stopAlertDay(a.createdAt);
      if (sent) out.sentOn = sent;
      if (out.type === 'stop' && (a.status === 'unread' || a.status === 'read') && sent) {
        var n = 0;
        for (var i = 0; i < log.length; i++) {
          var r = log[i];
          if (String(r.clientId) !== String(a.clientId)) continue;
          var o = String(r.outcome == null ? '' : r.outcome).trim();
          if (o !== 'happened' && o !== 'patient_no_show') continue;
          var d = _stopAlertDay(r.date);
          if (d && d > sent) n++;
        }
        out.sessionsSince = n;
      }
      return out;
    })
  };
}

/* ===== Create lead (inbound, fail-closed write) =====
 *
 * Inbound: the E-Zone Dashboard POSTs { action:'createLead', secret, name,
 * phone, house, note } directly to this /exec when a patient is discharged with
 * disposition "released to outpatient care" — pushing that patient in as a new
 * outpatient lead. FAIL-CLOSED auth (mirrors flagStop, an external write): the
 * shared secret 'CREATE_LEAD_SECRET' Script Property MUST exist and match —
 * like the read endpoints, a missing/empty/wrong secret is
 * rejected. The secret is read ONLY from Script Properties and is never logged.
 *
 * Appends ONE Leads row as a brand-new lead (stage 'new', created = today),
 * mirroring how addLeadFromForm builds a fresh lead in public/app.js: the lead
 * starts in the first kanban stage with empty serviceType/location/sessions/
 * price/startDate. phone MAY be empty (hand-entered patients have no phone);
 * it is normalized through _recoverPhone and stored as-is when blank. note is
 * free text (source + notes combined) and may be empty. Clients is never
 * touched — this only creates a lead for Vered to work.
 *
 * preferredHouse (בית מועדף) is OPTIONAL. Absent/null/'' -> stored blank and the
 * behaviour is exactly as before. Present -> it must be EXACTLY one of
 * PREFERRED_HOUSES (_preferredHouseOrNull); any other value is rejected with
 * { ok:false, error:'invalid_preferred_house' } and NO row is written. The
 * auth check runs first in doPost, so a bad secret still fails closed before
 * any field is looked at. There is no phone dedupe here: an authorized, valid
 * call appends a new lead (the in-app duplicate-lead warning is a UI concern),
 * except a repeat of the SAME Dashboard referral (_referralAlreadyHere).
 *
 * dashboardPatientId / dashboardPersonId / dashboardLeadId are OPTIONAL (one
 * client ID, 2026-12-26). A malformed id is stored blank: it never costs the
 * patient the referral. A call without them behaves exactly as before.
 */

/* The Outpatient lead id a repeated Dashboard referral already has, or ''. Matched by the exact id
 * of the referral's own source only (the stay, or the lead when there is no stay): a later stay of
 * the same person is a new referral. A lead marked not relevant or an ended client does not count. */
function _referralAlreadyHere(ids, leads, clients) {
  function same(row) {
    if (ids.dashboardPatientId) return String(row.dashboardPatientId || '') === ids.dashboardPatientId;
    return !!ids.dashboardLeadId && !row.dashboardPatientId && String(row.dashboardLeadId || '') === ids.dashboardLeadId;
  }
  for (var i = 0; i < leads.length; i++) {
    if (same(leads[i]) && _handoffLeadState(leads[i], false).state !== 'not_relevant') return String(leads[i].id);
  }
  for (var j = 0; j < clients.length; j++) {
    if (clients[j].fromLead && same(clients[j]) && _handoffClientState(clients[j]).state !== 'ended') return String(clients[j].fromLead);
  }
  return '';
}

/* Known Dashboard houseId keys. Most are identical to the Outpatient
 * house_of_origin keys (HOUSE_OF_ORIGIN_LABELS in public/app.js) and map 1:1 /
 * verbatim. The exception is 'pardes' (רעננה הפרדס): its canonical ecosystem
 * id is 'pardes', but this repo's stable house_of_origin key for that house is
 * 'raanana_pardes' (stable code keys are never renamed), so it is translated —
 * the same mapping the continuation tab applies (HOUSE_TO_ORIGIN in
 * public/continuation-logic.js). An UNKNOWN key is still stored as-is and
 * never rejected, so an unexpected house never fails the write (the lead must
 * still be created). */
var CREATE_LEAD_HOUSE_KEYS = {
  raanana: true, ramot: true, efroni: true, rehab: true, external: true,
  pardes: true
};
var CREATE_LEAD_HOUSE_ALIASES = {
  pardes: 'raanana_pardes'
};

function _mapLeadHouse(house) {
  // Aliases translate a canonical ecosystem id to the Outpatient stable key;
  // every other key — known 1:1 keys and unknown keys alike — passes through
  // verbatim (guarded: never throw, never reject — the lead still writes).
  var s = String(house == null ? '' : house).trim();
  return CREATE_LEAD_HOUSE_ALIASES[s] || s;
}

/* Trim, strip control characters, and length-cap a free-text field before it
 * is written to the sheet. */
function _sanitizeLeadText(v, maxLen) {
  var s = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, ' ').trim();
  if (maxLen && s.length > maxLen) s = s.slice(0, maxLen);
  return s;
}

/* Mirrors uid() in public/app.js so server-created leads share the in-app id
 * shape (id_<base36 time>_<base36 rand>). */
function _leadUid() {
  return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

function _createLeadAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('CREATE_LEAD_SECRET');
  if (!expected) return false; // fail-closed: not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  return got !== '' && got === expected;
}

function _createLead(payload) {
  var name = _sanitizeLeadText(payload && payload.name, 200);
  if (!name) return { ok: false, error: 'missing_name' };
  var phone = _recoverPhone(payload && payload.phone); // '' stays '' (valid)
  var note  = _sanitizeLeadText(payload && payload.note, 2000);
  var house = _mapLeadHouse(payload && payload.house);
  var preferredHouse = _preferredHouseOrNull(payload ? payload.preferredHouse : null);
  if (preferredHouse === null) return { ok: false, error: 'invalid_preferred_house' };
  var ids = _dashboardIds(payload);

  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    // _ensureSheet applies the '@' plain-text format to the phone column for
    // the grid rows, so the appended phone keeps its leading zero.
    var sh = _ensureSheet('Leads', LEADS_HEADERS);
    if (ids.dashboardPatientId || ids.dashboardLeadId) {
      var already = _referralAlreadyHere(ids, _readAll(sh, LEADS_HEADERS), _handoffRead('Clients', CLIENTS_HEADERS));
      if (already) return { ok: true, id: already, already: true };
    }
    var lead = {
      id: _leadUid(),
      name: name,
      phone: phone,
      serviceType: '',
      location: '',
      note: note,
      stage: 'new',
      sessionsPerWeek: '',
      pricePerSession: '',
      startDate: '',
      created: Utilities.formatDate(
        new Date(), Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd'),
      introDateTime: '',
      house_of_origin: house,
      not_relevant_reason: '',
      not_relevant_note: '',
      preferredHouse: preferredHouse,
      dashboardPatientId: ids.dashboardPatientId,
      dashboardPersonId: ids.dashboardPersonId,
      dashboardLeadId: ids.dashboardLeadId
    };
    _stampRow(lead, ''); // who/when — cross-app (dashboard) receiver: WHEN only
    sh.appendRow(LEADS_HEADERS.map(function (h) {
      return lead[h] == null ? '' : lead[h];
    }));
    return { ok: true, id: lead.id };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Merge duplicate clients =====
 *
 * Internal dashboard action (dedicated proxy credential, like saveAll). Merges one or
 * more duplicate client rows into a survivor:
 *   1. Repoint every Payments.clientId / ClientCharges.clientId from a dup to
 *      the survivor (and refresh Payments.clientName) — done BEFORE removal so
 *      no billing row is ever orphaned.
 *   2. Fill BLANK survivor fields from the dups (first non-blank), excluding
 *      id/status/exitDate/fromLead so the active survivor never inherits a
 *      discharge state.
 *   3. Remove the dup client rows.
 * All under one script lock, written back atomically. Returns counts.
 *
 * NOTE: a repointed payment/charge keeps its original deterministic id (it is a
 * historical record); only the clientId foreign key the dashboard groups on is
 * moved. The caller picks the survivor (default: the active row).
 */
function _isBlankCell(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

function _mergeClients(payload) {
  var survivorId = (payload && payload.survivorId != null) ? String(payload.survivorId) : '';
  var dupIds = (payload && Array.isArray(payload.dupIds)) ? payload.dupIds.map(String) : [];
  if (!survivorId) return { ok: false, error: 'missing_survivor' };
  var dupSet = {};
  dupIds.forEach(function (id) { if (id && id !== survivorId) dupSet[id] = true; });
  dupIds = Object.keys(dupSet);
  if (!dupIds.length) return { ok: false, error: 'no_dups' };

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    _finGuard([survivorId].concat(dupIds));
    var clientsSh  = _ensureSheet('Clients', CLIENTS_HEADERS);
    var paymentsSh = _ensureSheet('Payments', PAYMENTS_HEADERS);
    var chargesSh  = _ensureSheet('ClientCharges', CHARGES_HEADERS);
    var clients  = _readAll(clientsSh, CLIENTS_HEADERS);
    var payments = _readAll(paymentsSh, PAYMENTS_HEADERS);
    var charges  = _readAll(chargesSh, CHARGES_HEADERS);

    var survivor = null, dups = [];
    for (var i = 0; i < clients.length; i++) {
      var id = String(clients[i].id);
      if (id === survivorId) survivor = clients[i];
      else if (dupSet[id]) dups.push(clients[i]);
    }
    if (!survivor) return { ok: false, error: 'survivor_not_found' };
    if (dups.length !== dupIds.length) return { ok: false, error: 'dup_not_found' };

    // 2. Fill blank survivor fields from dups (first non-blank), skipping fields
    //    we must not import onto the active survivor.
    var SKIP = { id: true, status: true, exitDate: true, fromLead: true };
    for (var h = 0; h < CLIENTS_HEADERS.length; h++) {
      var key = CLIENTS_HEADERS[h];
      if (SKIP[key] || !_isBlankCell(survivor[key])) continue;
      for (var d = 0; d < dups.length; d++) {
        if (!_isBlankCell(dups[d][key])) { survivor[key] = dups[d][key]; break; }
      }
    }

    // 1. Repoint billing rows dup -> survivor (before removal).
    var repPay = 0, repChg = 0;
    for (var p = 0; p < payments.length; p++) {
      if (dupSet[String(payments[p].clientId)]) {
        payments[p].clientId = survivorId;
        payments[p].clientName = survivor.name || payments[p].clientName || '';
        repPay++;
      }
    }
    for (var ch = 0; ch < charges.length; ch++) {
      if (dupSet[String(charges[ch].clientId)]) {
        charges[ch].clientId = survivorId;
        repChg++;
      }
    }

    // 3. Remove dup client rows and write everything back. The survivor is the
    //    row this merge edited — stamp it (who/when); untouched rows keep theirs.
    _stampRow(survivor, _requestUser(payload));
    var keptClients = clients.filter(function (c) { return !dupSet[String(c.id)]; });
    _writeAll(clientsSh, CLIENTS_HEADERS, keptClients);
    if (repPay) _writeAll(paymentsSh, PAYMENTS_HEADERS, payments);
    if (repChg) _writeAll(chargesSh, CHARGES_HEADERS, charges);

    return {
      ok: true,
      survivorId: survivorId,
      removed: dupIds,
      repointed: { payments: repPay, charges: repChg }
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Continuation track (מסלול המשך) — internal workflow read/write ==========
 *
 * Auth: the dedicated Node proxy credential, like getData / saveAll / savePayment. These are the
 * app's own internal actions, authenticated at this source boundary; they
 * carry no cross-app secret (unlike getDebtStatus / createLead / flagStop).
 *
 * The sheet is auto-created on first read via _ensureSheet, exactly like every
 * other sheet in this backend. The roster (patient names/phones) is NOT stored
 * here — only the workflow state keyed by `key` (name|house|entryDate). */
function _getContinuation() {
  var sh = _ensureSheet(CONTINUATION_SHEET, CONTINUATION_HEADERS);
  return { ok: true, rows: _readAll(sh, CONTINUATION_HEADERS) };
}

// Accept '' or a strict ISO calendar date 'YYYY-MM-DD'. Anything else fails the
// write closed (mirrors the client-side continuation-logic validation).
function _isContinuationDate(v) {
  var s = String(v == null ? '' : v).trim();
  if (s === '') return true;
  return /^\d{4}-\d{2}-\d{2}$/.test(s);
}

/* Single-row UPSERT by `key`: update the matching row in place, else append.
 * Wrapped in a 30s lock like every other write. Validates fail-closed BEFORE
 * touching the sheet: a missing key, an out-of-whitelist outcome, or a malformed
 * date writes nothing. Strings are trimmed; updatedAt is server-stamped. */
function _saveContinuation(payload) {
  var key = String((payload && payload.key) || '').trim();
  if (!key) return { ok: false, reason: 'missing_key' };

  var outcome = String((payload && payload.outcome) || '').trim();
  if (CONTINUATION_OUTCOMES.indexOf(outcome) === -1) {
    return { ok: false, reason: 'invalid_outcome' };
  }
  var meetingDate = String((payload && payload.meetingDate) || '').trim();
  var outcomeDate = String((payload && payload.outcomeDate) || '').trim();
  if (!_isContinuationDate(meetingDate) || !_isContinuationDate(outcomeDate)) {
    return { ok: false, reason: 'invalid_date' };
  }

  // CRM fields (appended columns). Each is validated fail-closed when PRESENT in the payload
  // and KEPT from the stored row when absent, so an older client that sends only the original
  // fields never blanks them. The assignee is a care name; '' means «not set» (the UI shows ורד).
  var crm = {};
  if (payload && payload.crmStatus !== undefined) {
    crm.crmStatus = String(payload.crmStatus == null ? '' : payload.crmStatus).trim();
    if (CONTINUATION_CRM_STATUSES.indexOf(crm.crmStatus) < 0) return { ok: false, reason: 'invalid_crm_status' };
  }
  if (payload && payload.assignee !== undefined) {
    crm.assignee = String(payload.assignee == null ? '' : payload.assignee).trim();
    if (crm.assignee && !CARE_ASSIGNEES_OK(crm.assignee)) return { ok: false, reason: 'invalid_assignee' };
  }
  if (payload && payload.offerRequestId !== undefined) {
    crm.offerRequestId = String(payload.offerRequestId == null ? '' : payload.offerRequestId).trim().toLowerCase();
    if (crm.offerRequestId && !PACKAGE_UUID_RE.test(crm.offerRequestId)) return { ok: false, reason: 'invalid_offer' };
  }
  if (payload && payload.patientRef !== undefined) {
    crm.patientRef = String(payload.patientRef == null ? '' : payload.patientRef).trim();
    if (crm.patientRef && !CONTINUATION_REF_RE.test(crm.patientRef)) return { ok: false, reason: 'invalid_patient_ref' };
  }
  if (payload && payload.phone !== undefined) {
    crm.phone = _contNormalizePhone(payload.phone);
    if (String(payload.phone == null ? '' : payload.phone).trim() && !crm.phone) return { ok: false, reason: 'invalid_phone' };
  }

  var row = {
    key: key,
    name: String((payload && payload.name) || '').trim(),
    house: String((payload && payload.house) || '').trim(),
    entryDate: String((payload && payload.entryDate) || '').trim(),
    meetingDate: meetingDate,
    outcome: outcome,
    outcomeDate: outcomeDate,
    note: String((payload && payload.note) || '').trim(),
    updatedAt: new Date().toISOString(),
    crmStatus: '', assignee: '', offerRequestId: '', patientRef: '', phone: ''
  };

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { ok: false, reason: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var sh = _ensureSheet(CONTINUATION_SHEET, CONTINUATION_HEADERS);
    var rows = _readAll(sh, CONTINUATION_HEADERS);
    var found = false;
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].key || '').trim() === key) {
        ['crmStatus', 'assignee', 'offerRequestId', 'patientRef', 'phone'].forEach(function (k) {
          row[k] = crm[k] !== undefined ? crm[k] : String(rows[i][k] == null ? '' : rows[i][k]);
        });
        rows[i] = row;
        found = true;
        break;
      }
    }
    if (!found) {
      ['crmStatus', 'assignee', 'offerRequestId', 'patientRef', 'phone'].forEach(function (k) { if (crm[k] !== undefined) row[k] = crm[k]; });
      rows.push(row);
    }
    _writeAll(sh, CONTINUATION_HEADERS, rows);
    return { ok: true, row: row, created: !found };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

/* ===== Continuation milestones (CRM, 2026-11-03) ===============================
 * Offer continuation BEFORE one / two / three months of stay, counted from the ACTUAL
 * entry date. A contact task opens 14 days before each milestone. Calendar months with
 * end-of-month clamping, pure ISO arithmetic — the SAME algorithm as
 * public/continuation-logic.js (milestones / addCalendarMonths / addDays); a guard test
 * runs both on one vector table. Tasks live in the existing Tasks sheet with the stable
 * id cont::<ref>::<entryDate>::m1|m2|m3 and the CRM subject clientId 'cont:<ref>', where
 * <ref> is the Dashboard patient id when the roster carries one, else the normalized
 * phone — NEVER the name. No entry date → no task. */
function _contPad2(n) { return (n < 10 ? '0' : '') + n; }
function _contIsLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }
function _contDaysInMonth(y, mo) { return [31, _contIsLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1]; }
function _contParseISO(v) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v == null ? '' : v).trim());
  if (!m) return null;
  var y = +m[1], mo = +m[2], d = +m[3];
  if (mo < 1 || mo > 12 || d < 1 || d > _contDaysInMonth(y, mo)) return null;
  return { y: y, mo: mo, d: d };
}
function _contAddMonths(iso, n) {
  var a = _contParseISO(iso);
  if (!a) return null;
  var total = a.mo - 1 + n;
  var y = a.y + Math.floor(total / 12), mo = (total % 12 + 12) % 12 + 1;
  return y + '-' + _contPad2(mo) + '-' + _contPad2(Math.min(a.d, _contDaysInMonth(y, mo)));
}
function _contAddDays(iso, n) {
  var a = _contParseISO(iso);
  if (!a) return null;
  var y = a.y, mo = a.mo, d = a.d + n;
  while (d > _contDaysInMonth(y, mo)) { d -= _contDaysInMonth(y, mo); mo++; if (mo > 12) { mo = 1; y++; } }
  while (d < 1) { mo--; if (mo < 1) { mo = 12; y--; } d += _contDaysInMonth(y, mo); }
  return y + '-' + _contPad2(mo) + '-' + _contPad2(d);
}
var CONTINUATION_MILESTONE_MONTHS = [1, 2, 3];
var CONTINUATION_CONTACT_LEAD_DAYS = 14;
function _contMilestones(entryDate) {
  if (!_contParseISO(entryDate)) return null;
  return CONTINUATION_MILESTONE_MONTHS.map(function (n) {
    var md = _contAddMonths(entryDate, n);
    return { n: n, suffix: 'm' + n, milestoneDate: md, contactDate: _contAddDays(md, -CONTINUATION_CONTACT_LEAD_DAYS) };
  });
}
function _contNormalizePhone(v) {
  var digits = String(v == null ? '' : v).replace(/\D/g, '');
  if (/^972\d{9}$/.test(digits)) digits = '0' + digits.slice(3);
  return /^0\d{9}$/.test(digits) ? digits : '';
}
function _contPatientRef(p) {
  var id = String((p && (p.id || p.patientId)) || '').trim();
  if (/^[A-Za-z0-9_-]{1,80}$/.test(id)) return 'id:' + id;
  var ph = _contNormalizePhone(p && p.phone);
  return ph ? 'phone:' + ph : '';
}
function _contTaskId(ref, entryDate, n) { return 'cont::' + ref + '::' + entryDate + '::m' + n; }
function _contParseTaskId(id) {
  var m = /^cont::(.+)::(\d{4}-\d{2}-\d{2})::m([123])$/.exec(String(id == null ? '' : id));
  return m ? { ref: m[1], entryDate: m[2], n: +m[3] } : null;
}
function _contFmt(iso) { var a = _contParseISO(iso); return a ? _contPad2(a.d) + '/' + _contPad2(a.mo) + '/' + a.y : String(iso || ''); }

/* POST action=syncContinuationMilestones { patients:[{name,house,entryDate,phone,id?}], rosterComplete }
 * Node calls this with the roster it fetched from the Dashboard itself (never a browser list).
 * Idempotent: every milestone task has one stable id, so a second sync creates nothing; a
 * corrected entry date UPDATES the open task in place (id, due date, reason) instead of adding
 * a second one; a patient who left the roster (rosterComplete only) or whose CRM status is
 * terminal has the open milestone tasks cancelled. Milestones already in the past are not
 * opened (offering "before month 1" after month 1 is moot). The actor of derived rows is
 * 'system' — never the requesting user. */
function _syncContinuationMilestones(payload, opts) {
  var p = payload || {};
  // dryRun (previewContinuationMilestones, 2026-11-07): the SAME computation, no lock and NO write —
  // the counters say what an explicit sync would do. Nothing below the computation runs.
  var dryRun = !!(opts && opts.dryRun === true);
  var patients = Array.isArray(p.patients) ? p.patients : null;
  if (!patients) return { ok: false, error: 'missing_patients' };
  if (patients.length > 2000) return { ok: false, error: 'too_many_patients' };
  var rosterComplete = p.rosterComplete === true;
  var today = _crmToday(), nowIso = _crmNow(), actor = 'system';
  var lock = dryRun ? null : LockService.getScriptLock();
  if (lock && !lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return { ok: false, error: 'recovery_pending' };
    var contSh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONTINUATION_SHEET);
    var contRows = contSh ? _readAll(contSh, CONTINUATION_HEADERS) : [];
    var statusByRef = {};
    contRows.forEach(function (r) { var ref = String(r.patientRef || '').trim(); if (ref) statusByRef[ref] = String(r.crmStatus || '').trim(); });
    // a dry run never creates the Tasks sheet either: a missing sheet reads as no tasks
    var sh = dryRun ? SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TASKS_SHEET) : _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
    var rows = sh ? _tasksRead(sh) : [], changed = false, created = 0, updated = 0, cancelled = 0, skipped = 0;
    var byId = {}, openByRefN = {};
    rows.forEach(function (t, i) {
      var parsed = _contParseTaskId(t.id);
      if (!parsed) return;
      byId[String(t.id)] = i;
      if (t.status === 'open' || t.status === 'deferred') openByRefN[parsed.ref + '|' + parsed.n] = i;
    });
    var events = [], liveRefs = {};
    patients.forEach(function (pt) {
      var ref = _contPatientRef(pt);
      var entryDate = String(pt && pt.entryDate != null ? pt.entryDate : '').trim();
      var name = _crmText(pt && pt.name, 120), house = _crmText(pt && pt.house, 60);
      if (!ref) { skipped++; return; }
      liveRefs[ref] = true;
      var ms = _contMilestones(entryDate);
      if (!ms) { skipped++; return; }
      if (CONTINUATION_CRM_TERMINAL.indexOf(statusByRef[ref] || '') >= 0) return; // declined / converted / closed: nothing new
      ms.forEach(function (m) {
        var id = _contTaskId(ref, entryDate, m.n);
        var title = 'הצעת המשך טיפול — לפני חודש ' + m.n + ' בבית';
        var reason = 'אבן דרך ' + _contFmt(m.milestoneDate) + ' · כניסה ' + _contFmt(entryDate) + (house ? ' · ' + house : '');
        if (byId[id] !== undefined) return; // already exists (open, done or cancelled) — never a second one
        var openIdx = openByRefN[ref + '|' + m.n];
        if (openIdx !== undefined) {
          // the entry date was corrected: move the open task, do not duplicate it
          var t = rows[openIdx], from = t.dueDate;
          delete byId[String(t.id)];
          t.id = id; t.submissionId = id; t.dueDate = m.contactDate; t.title = title; t.reason = reason; t.updatedAt = nowIso; t.updatedBy = actor;
          byId[id] = openIdx; changed = true; updated++;
          events.push(_activityEvent('task_rescheduled', { clientId: 'cont:' + ref }, actor, 'תאריך הכניסה תוקן: מועד הפנייה עבר מ-' + _contFmt(from) + ' ל-' + _contFmt(m.contactDate), { id: id, from: from, to: m.contactDate, reason: 'entry_date_corrected' }, 'task_rescheduled:' + id + ':' + m.contactDate, { nextAction: title, nextDate: m.contactDate, source: 'derived' }));
          return;
        }
        if (m.milestoneDate < today) return; // the milestone already passed when first seen
        var task = {
          id: id, kind: 'continuity', leadId: '', clientId: 'cont:' + ref, title: title, reason: reason,
          assignee: 'ורד', dueDate: m.contactDate, dueTime: '', status: 'open', source: 'derived',
          createdAt: nowIso, createdBy: actor, updatedAt: nowIso, updatedBy: actor,
          doneAt: '', doneBy: '', outcome: '', deferredFrom: '', contactEventId: '', submissionId: id, money: ''
        };
        rows.push(task); byId[id] = rows.length - 1; openByRefN[ref + '|' + m.n] = rows.length - 1; changed = true; created++;
        events.push(_activityEvent('task_created', task, actor, 'משימה נוצרה: ' + title + ' (' + name + ')', { id: id, kind: 'continuity', dueDate: m.contactDate, assignee: 'ורד', money: false, milestoneDate: m.milestoneDate, entryDate: entryDate }, 'task_created:' + id, { nextAction: title, nextDate: m.contactDate, source: 'derived' }));
      });
    });
    // discharged (left the roster) or terminal CRM status: close what is still open
    rows.forEach(function (t) {
      var parsed = _contParseTaskId(t.id);
      if (!parsed || !(t.status === 'open' || t.status === 'deferred')) return;
      var gone = rosterComplete && !liveRefs[parsed.ref];
      var terminal = CONTINUATION_CRM_TERMINAL.indexOf(statusByRef[parsed.ref] || '') >= 0;
      if (!gone && !terminal) return;
      var why = gone ? 'discharged' : statusByRef[parsed.ref];
      t.status = 'cancelled'; t.outcome = why; t.updatedAt = nowIso; t.updatedBy = actor; changed = true; cancelled++;
      events.push(_activityEvent('task_cancelled', { clientId: 'cont:' + parsed.ref }, actor, 'משימת המשך נסגרה: ' + (gone ? 'המטופל/ת כבר לא ברשימת המאושפזים' : 'סטטוס ' + why), { id: t.id, reason: why }, 'task_cancelled:' + t.id, { source: 'derived' }));
    });
    if (dryRun) return { ok: true, dryRun: true, created: created, updated: updated, cancelled: cancelled, skipped: skipped, today: today };
    if (changed) {
      _writeAll(sh, TASKS_HEADERS, rows);
      var ash = _ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS);
      events.forEach(function (ev) { _activityAppend(ash, ev); });
    }
    return { ok: true, created: created, updated: updated, cancelled: cancelled, skipped: skipped, today: today };
  } finally { if (lock) { try { lock.releaseLock(); } catch (_) {} } }
}


/* ===== CRM: Tasks + Activity + contact history (OP-CRM-3B) ================
 * CHANGELOG-crm-tasks-activity.md. Adapted from the Dashboard CRM (E-Zone-
 * Dashboard docs/crm/SPEC §8/§14) to this app's data model: a subject is a
 * Lead (leadId) or a Client (clientId); the actor is ALWAYS the session user
 * the Node proxy injected (payload.user) — never a browser field; every write
 * is idempotent by a browser-minted submissionId so a retry after a lost
 * response creates nothing twice; money tasks (kind 'collection' / money flag)
 * are invisible to an operational session (payload.moneyScope 'ops', also
 * proxy-decided). Both sheets are auto-created and APPEND-ONLY. */
var TASKS_SHEET = 'Tasks';
var TASKS_HEADERS = [
  'id', 'kind', 'leadId', 'clientId', 'title', 'reason', 'assignee',
  'dueDate', 'dueTime', 'status', 'source', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
  'doneAt', 'doneBy', 'outcome', 'deferredFrom', 'contactEventId', 'submissionId', 'money'
];
var ACTIVITY_SHEET = 'Activity';
var ACTIVITY_HEADERS = [
  'eventId', 'occurredAt', 'recordedAt', 'kind', 'source', 'actorName',
  'leadId', 'clientId', 'summary', 'detailsJson', 'nextAction', 'nextDate'
];
var CRM_TEXT_COLUMNS = {
  id: true, eventId: true, submissionId: true, createdAt: true, doneAt: true, occurredAt: true,
  recordedAt: true, dueDate: true, dueTime: true, nextDate: true, deferredFrom: true, contactEventId: true
};
var TASK_KINDS = ['call', 'meeting', 'intro', 'plan', 'activation', 'continuity', 'collection', 'review', 'other'];
var TASK_STATUSES = ['open', 'done', 'deferred', 'cancelled'];
var TASK_SOURCES = ['manual', 'contact', 'derived'];
/* 2026-11-21 (APPENDED, CHANGELOG-crm-dashboard-parity.md): 'sms' / 'in_person' and the outcome
 * 'spoke_no_follow_up' — the Dashboard CRM's lists. 'meeting' stays valid for rows already written. */
var CONTACT_CHANNELS = ['phone', 'whatsapp', 'meeting', 'email', 'other', 'sms', 'in_person'];
var CONTACT_OUTCOMES = ['spoke_follow_up', 'no_answer', 'call_back_later', 'awaiting_decision', 'meeting_set', 'no_interest_now', 'bad_contact_details', 'stop_contact', 'spoke_no_follow_up'];
var CONTACT_OUTCOME_HE = {
  spoke_follow_up: 'התקיימה שיחה ונדרש המשך', no_answer: 'לא היה מענה', call_back_later: 'התבקשנו לחזור במועד',
  awaiting_decision: 'ממתינים להחלטה או למידע', meeting_set: 'נקבעה פגישה', no_interest_now: 'אין עניין כרגע',
  bad_contact_details: 'פרטי הקשר אינם תקינים', stop_contact: 'התבקשה הפסקת פניות',
  spoke_no_follow_up: 'התקיימה שיחה — לא נדרש המשך'
};
/* The three kinds of a contact record (mirrors the Dashboard CRM): we called / they called / a plain
 * record. Stored in the event's detailsJson — NO sheet column. A record without one (everything
 * written before 2026-11-21, or a caller that sends none) is 'note': the kind is never guessed. */
var CONTACT_DIRECTIONS = ['out', 'in', 'note'];
var CONTACT_DIRECTION_HE = { out: 'שיחה יוצאת', in: 'שיחה נכנסת', note: 'תיעוד שיחה' };
/* 'spoke_no_follow_up' IS the answer to «what next»: «ללא משימת המשך» needs no typed explanation. */
var CONTACT_NO_FOLLOW_UP_OUTCOME = 'spoke_no_follow_up';
var CONTACT_NO_FOLLOW_UP_TEXT = 'לא נדרש המשך';
/* Who may void a contact record entered by mistake (lib/users.js CONTACT_VOID_USERS is the Node twin).
 * `user` is the proxy-injected signed session name — never a browser field. Fail closed. */
var CONTACT_VOID_USERS = ['ורד', 'סנדרה'];
var CONTACT_EVENT_ID_RE = /^contact:[A-Za-z0-9_:-]{1,110}$/;
var CRM_ID_RE = /^[A-Za-z0-9_:-]{1,120}$/;
var CRM_TASK_MAX = 1000, CRM_ACTIVITY_MAX = 600;

function _crmText(v, max) { return _sanitizeLeadText(v, max); }
function _crmIso(v) { return _isContinuationDate(v) ? String(v == null ? '' : v).trim() : null; } // '' or yyyy-MM-dd, else null
function _crmTime(v) { var t = String(v == null ? '' : v).trim(); return t === '' || /^\d{2}:\d{2}$/.test(t) ? t : null; }
function _crmNow() { return new Date().toISOString(); }
function _crmToday() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Asia/Jerusalem', 'yyyy-MM-dd'); }
function _crmNo(reason, extra) { var o = { ok: false, error: reason }; if (extra) for (var k in extra) o[k] = extra[k]; return o; }
function _crmActor(payload) { return _requestUser(payload); }
function _crmOps(payload) { return _isOpsScope(payload); }
function _crmAssignee(v) { var a = String(v == null ? '' : v).trim(); return CARE_ASSIGNEES_OK(a) ? a : ''; }
// גלית appended 2026-12-15 (CHANGELOG-add-user-galit.md), אוסנת 2026-12-22 (CHANGELOG-lead-meeting-report.md), סנדרה 2026-12-25 (CHANGELOG-add-user-sandra.md); mirrors lib/users.js ASSIGNEE_USERS.
function CARE_ASSIGNEES_OK(a) { return a === 'ורד' || a === 'אורן' || a === 'דנה' || a === 'גלית' || a === 'אוסנת' || a === 'סנדרה'; }
function _crmSubmissionId(v) { var x = String(v == null ? '' : v).trim(); return CRM_ID_RE.test(x) ? x : null; }
function _taskMoney(t) { return t.kind === 'collection' || String(t.money) === 'true'; }
function _taskVisible(t, payload) { return !(_crmOps(payload) && _taskMoney(t)); }

function _tasksRead(sh) { return _readAll(sh, TASKS_HEADERS); }
function _activityAppend(sh, ev) {
  // dedupe by eventId (append-only sheet: a replay answers the same event)
  var idCol = 1, lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    var ids = sh.getRange(2, idCol, lastRow - 1, 1).getValues();
    for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === ev.eventId) return { written: false, duplicate: true };
  }
  var rowNum = lastRow + 1;
  for (var c = 0; c < ACTIVITY_HEADERS.length; c++) {
    if (_isTextForcedColumn(ACTIVITY_HEADERS[c], ACTIVITY_HEADERS)) sh.getRange(rowNum, c + 1).setNumberFormat('@');
  }
  sh.getRange(rowNum, 1, 1, ACTIVITY_HEADERS.length).setValues([ACTIVITY_HEADERS.map(function (h) { return ev[h] == null ? '' : ev[h]; })]);
  return { written: true };
}
function _activityEvent(kind, subject, actor, summary, details, eventId, extra) {
  var ev = {
    eventId: eventId, occurredAt: (extra && extra.occurredAt) || _crmNow(), recordedAt: _crmNow(), kind: kind, source: (extra && extra.source) || 'manual',
    actorName: actor, leadId: subject.leadId || '', clientId: subject.clientId || '',
    summary: _crmText(summary, 300), detailsJson: JSON.stringify(details || {}),
    nextAction: _crmText(extra && extra.nextAction, 200), nextDate: (extra && extra.nextDate) || ''
  };
  return ev;
}
function _taskOut(t) { var o = {}; for (var i = 0; i < TASKS_HEADERS.length; i++) { var h = TASKS_HEADERS[i]; o[h] = t[h] == null ? '' : t[h]; } o.money = _taskMoney(t); return o; }

/* GET action=getTasks[&status=open|done|deferred|cancelled][&leadId=|&clientId=] */
function _getTasks(params, payload) {
  var p = params || {};
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TASKS_SHEET);
  var rows = sh ? _tasksRead(sh) : [], out = [];
  var status = String(p.status || '').trim(), leadId = String(p.leadId || '').trim(), clientId = String(p.clientId || '').trim();
  for (var i = 0; i < rows.length && out.length < CRM_TASK_MAX; i++) {
    var t = rows[i];
    if (!t.id) continue;
    if (!_taskVisible(t, payload)) continue;
    if (status && String(t.status) !== status) continue;
    if (leadId && String(t.leadId) !== leadId) continue;
    if (clientId && String(t.clientId) !== clientId) continue;
    out.push(_taskOut(t));
  }
  return { ok: true, tasks: out };
}
/* GET action=getActivity[&leadId=|&clientId=][&limit=] — newest first. */
function _getActivity(params, payload) {
  var p = params || {};
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ACTIVITY_SHEET);
  var rows = sh ? _readAll(sh, ACTIVITY_HEADERS) : [];
  var leadId = String(p.leadId || '').trim(), clientId = String(p.clientId || '').trim();
  var limit = parseInt(p.limit, 10); if (!(limit > 0) || limit > CRM_ACTIVITY_MAX) limit = CRM_ACTIVITY_MAX;
  var ops = _crmOps(payload), out = [];
  // An operational session never sees the trail of a money task: its
  // task_created / completed / deferred / reassigned / cancelled events and a
  // contact that closed it or spawned it carry the task title ("לגבות ₪…").
  // Decided by the detailsJson money flag written at creation AND, for events
  // written before the flag existed, by the money tasks on the sheet (read
  // without creating it).
  var moneyIds = ops ? _moneyTaskIds() : null;
  for (var i = rows.length - 1; i >= 0 && out.length < limit; i--) {
    var e = rows[i];
    if (!e.eventId) continue;
    if (leadId && String(e.leadId) !== leadId) continue;
    if (clientId && String(e.clientId) !== clientId) continue;
    if (ops && _activityIsMoney(e, moneyIds)) continue;
    out.push(e);
  }
  return { ok: true, events: out };
}
/* { taskId: true } for every money task on the Tasks sheet (no sheet = none). */
function _moneyTaskIds() {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TASKS_SHEET);
  var rows = sh ? _tasksRead(sh) : [], ids = {};
  for (var i = 0; i < rows.length; i++) if (rows[i].id && _taskMoney(rows[i])) ids[String(rows[i].id)] = true;
  return ids;
}
/* Whether an Activity event belongs to a money task (invisible to ops). */
function _activityIsMoney(e, moneyIds) {
  if (/collection|payment|money/.test(String(e.kind))) return true;
  var d = {};
  try { d = e.detailsJson ? JSON.parse(e.detailsJson) : {}; } catch (_) { d = {}; }
  if (!d || typeof d !== 'object') return false;
  if (d.money === true) return true;
  var refs = [d.id, d.taskId, d.nextTaskId];
  for (var i = 0; i < refs.length; i++) {
    var id = String(refs[i] == null ? '' : refs[i]);
    if (id && moneyIds && moneyIds[id]) return true;
  }
  return false;
}

function _taskClean(input, actor, nowIso, sid) {
  var b = input && typeof input === 'object' ? input : {};
  var kind = String(b.kind == null ? 'other' : b.kind).trim() || 'other';
  if (TASK_KINDS.indexOf(kind) < 0) return _crmNo('bad_kind');
  var leadId = _crmText(b.leadId, 120), clientId = _crmText(b.clientId, 120);
  if (!leadId && !clientId) return _crmNo('missing_subject');
  var title = _crmText(b.title, 160);
  if (!title) return _crmNo('missing_title');
  var dueDate = _crmIso(b.dueDate); if (dueDate === null) return _crmNo('bad_due');
  var dueTime = _crmTime(b.dueTime); if (dueTime === null) return _crmNo('bad_due');
  var rawAssignee = String(b.assignee == null ? '' : b.assignee).trim();
  var assignee = rawAssignee ? _crmAssignee(rawAssignee) : actor;
  if (rawAssignee && !assignee) return _crmNo('bad_assignee');
  var source = String(b.source == null ? 'manual' : b.source).trim() || 'manual';
  if (TASK_SOURCES.indexOf(source) < 0) source = 'manual';
  return { ok: true, task: {
    id: 'task-' + sid, kind: kind, leadId: leadId, clientId: clientId, title: title, reason: _crmText(b.reason, 300),
    assignee: assignee, dueDate: dueDate, dueTime: dueDate ? dueTime : '', status: 'open', source: source,
    createdAt: nowIso, createdBy: actor, updatedAt: nowIso, updatedBy: actor,
    doneAt: '', doneBy: '', outcome: '', deferredFrom: '', contactEventId: '', submissionId: sid,
    money: (kind === 'collection' || b.money === true) ? 'true' : ''
  } };
}

/* POST action=createTask { task:{...}, submissionId } — idempotent by submissionId. */
function _createTask(payload) {
  var actor = _crmActor(payload);
  var sid = _crmSubmissionId(payload && payload.submissionId);
  if (!sid) return _crmNo('bad_submission_id');
  var v = _taskClean(payload && payload.task, actor, _crmNow(), sid);
  if (!v.ok) return v;
  if (!_taskVisible(v.task, payload)) return _crmNo('forbidden_money_task');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var sh = _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
    var rows = _tasksRead(sh);
    for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === v.task.id) {
      // A harmless replacement payload must not reveal a previously saved
      // financial task through the idempotency key.
      if (!_taskVisible(rows[i], payload)) return _crmNo('not_found');
      return { ok: true, task: _taskOut(rows[i]), created: false, replayed: true };
    }
    rows.push(v.task);
    _writeAll(sh, TASKS_HEADERS, rows);
    _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
      _activityEvent('task_created', v.task, actor, 'משימה נוצרה: ' + v.task.title, { id: v.task.id, kind: v.task.kind, dueDate: v.task.dueDate, assignee: v.task.assignee, money: _taskMoney(v.task) }, 'task_created:' + v.task.id, { nextAction: v.task.title, nextDate: v.task.dueDate }));
    return { ok: true, task: _taskOut(v.task), created: true };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}

/* Shared mutation of ONE open/deferred task under the lock. */
function _taskMutate(payload, apply, eventKind, summaryOf) {
  var actor = _crmActor(payload);
  var id = String(payload && payload.id == null ? '' : payload.id).trim();
  if (!CRM_ID_RE.test(id)) return _crmNo('not_found');
  var nowIso = _crmNow();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var sh = _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
    var rows = _tasksRead(sh), idx = -1;
    for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === id) { idx = i; break; }
    if (idx < 0) return _crmNo('not_found');
    var t = rows[idx];
    if (!_taskVisible(t, payload)) return _crmNo('not_found');
    if (t.status !== 'open' && t.status !== 'deferred') return _crmNo('not_open', { task: _taskOut(t) });
    var prev = {}; for (var k in t) prev[k] = t[k];
    var res = apply(t, nowIso, actor);
    if (res && res.ok === false) return res;
    t.updatedAt = nowIso; t.updatedBy = actor;
    _writeAll(sh, TASKS_HEADERS, rows);
    var details = (res && res.details) || {};
    details.id = id; details.money = _taskMoney(t); // read-side money filter for ops (getActivity)
    _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
      _activityEvent(eventKind, t, actor, summaryOf(t, prev), details, eventKind + ':' + id + ':' + nowIso.replace(/[^0-9]/g, '').slice(0, 14),
        { nextAction: t.status === 'open' || t.status === 'deferred' ? t.title : '', nextDate: t.status === 'open' || t.status === 'deferred' ? t.dueDate : '' }));
    return { ok: true, task: _taskOut(t) };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}
/* POST action=completeTask { id, outcome? } */
function _completeTask(payload) {
  return _taskMutate(payload, function (t, nowIso, actor) {
    t.status = 'done'; t.doneAt = nowIso; t.doneBy = actor; t.outcome = _crmText(payload.outcome, 300);
    return { ok: true, details: { outcome: t.outcome } };
  }, 'task_completed', function (t) { return 'המשימה הושלמה: ' + t.title; });
}
/* POST action=deferTask { id, dueDate, dueTime?, reason } — the previous date is kept in deferredFrom + Activity. */
function _deferTask(payload) {
  return _taskMutate(payload, function (t) {
    var d = _crmIso(payload.dueDate); if (!d) return _crmNo('bad_due');
    var tm = _crmTime(payload.dueTime); if (tm === null) return _crmNo('bad_due');
    var reason = _crmText(payload.reason, 300);
    // A date promised to the patient / family in a contact needs a reason to move (Dashboard CRM
    // rule, 2026-11-21); any other task may simply be re-dated.
    if (String(t.source) === 'contact' && reason.length < 2) return _crmNo('missing_reason');
    var prev = t.dueDate;
    t.deferredFrom = prev || t.deferredFrom || ''; t.dueDate = d; t.dueTime = tm; t.status = 'deferred';
    return { ok: true, details: { prev: prev, next: d, reason: reason } };
  }, 'task_deferred', function (t, prev) { return 'המשימה נדחתה: ' + (prev.dueDate || '—') + ' ← ' + t.dueDate; });
}
/* POST action=reassignTask { id, assignee } */
function _reassignTask(payload) {
  return _taskMutate(payload, function (t) {
    var a = _crmAssignee(payload.assignee); if (!a) return _crmNo('bad_assignee');
    var prev = t.assignee; t.assignee = a;
    return { ok: true, details: { prev: prev, next: a } };
  }, 'task_reassigned', function (t, prev) { return 'האחריות הועברה: ' + (prev.assignee || '—') + ' ← ' + t.assignee; });
}
/* POST action=withdrawTask { id, reason } — the row stays (status cancelled). */
function _withdrawTask(payload) {
  return _taskMutate(payload, function (t, nowIso, actor) {
    var reason = _crmText(payload.reason, 300); if (reason.length < 2) return _crmNo('missing_reason');
    t.status = 'cancelled'; t.outcome = reason; t.doneAt = nowIso; t.doneBy = actor;
    return { ok: true, details: { reason: reason } };
  }, 'task_cancelled', function (t) { return 'המשימה בוטלה: ' + t.title; });
}

/* POST action=logContact { contact:{ leadId|clientId, channel, outcome, summary, withWhom?, occurredAt?, taskId? },
 *                           next:{ none:true, explanation } | { dueDate, dueTime?, kind?, title?, assignee? } | { days },
 *                           submissionId }
 * ONE transaction: Activity event 'contact:<sid>' (replay = same event, nothing twice);
 * the task it fulfils → done; the follow-up task 'task-<sid>-next' (no default date — a
 * follow-up either has a date or an explicit «אין המשך» with a reason). */
function _logContact(payload) {
  var actor = _crmActor(payload);
  var sid = _crmSubmissionId(payload && payload.submissionId);
  if (!sid) return _crmNo('bad_submission_id');
  var c = payload && payload.contact && typeof payload.contact === 'object' ? payload.contact : null;
  if (!c) return _crmNo('missing_contact');
  var leadId = _crmText(c.leadId, 120), clientId = _crmText(c.clientId, 120);
  if (!leadId && !clientId) return _crmNo('missing_subject');
  var outcome = String(c.outcome == null ? '' : c.outcome).trim();
  if (CONTACT_OUTCOMES.indexOf(outcome) < 0) return _crmNo('bad_outcome');
  var channel = String(c.channel == null ? 'phone' : c.channel).trim() || 'phone';
  if (CONTACT_CHANNELS.indexOf(channel) < 0) return _crmNo('bad_channel');
  // The kind of the record: allow-listed, fail closed BEFORE anything is written; none sent = 'note'.
  var direction = String(c.direction == null ? '' : c.direction).trim() || 'note';
  if (CONTACT_DIRECTIONS.indexOf(direction) < 0) return _crmNo('bad_direction');
  var contactReason = _crmText(c.reason, 200);
  var summary = _crmText(c.summary, 1000);
  var nowIso = _crmNow();
  var occurredAt = nowIso;
  if (c.occurredAt) {
    var oc = String(c.occurredAt).trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(oc)) occurredAt = oc.length === 16 ? oc + ':00' : oc;
    else if (_crmIso(oc)) occurredAt = oc + 'T12:00:00';
    else return _crmNo('bad_occurred_at');
  }
  var n = payload.next && typeof payload.next === 'object' ? payload.next : null;
  if (!n) return _crmNo('missing_next');
  var nextTask = null, noNext = '';
  if (n.none === true) {
    noNext = _crmText(n.explanation, 300);
    if (noNext.length < 2 && outcome === CONTACT_NO_FOLLOW_UP_OUTCOME) noNext = CONTACT_NO_FOLLOW_UP_TEXT;
    if (noNext.length < 2) return _crmNo('missing_next_explanation');
  } else {
    var dueDate = n.dueDate ? _crmIso(n.dueDate) : '';
    if (n.dueDate && !dueDate) return _crmNo('bad_due');
    if (!dueDate && n.days !== undefined && n.days !== null && n.days !== '') {
      var days = parseInt(n.days, 10);
      if (!(days >= 1 && days <= 365)) return _crmNo('bad_due');
      var dt = new Date(_crmToday() + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + days);
      dueDate = dt.toISOString().slice(0, 10);
    }
    if (!dueDate) return _crmNo('bad_due'); // no default date — ever
    var v = _taskClean({ kind: n.kind || 'call', leadId: leadId, clientId: clientId,
      title: _crmText(n.title, 160) || ('שיחה חוזרת' + (_crmText(c.withWhom, 80) ? ' עם ' + _crmText(c.withWhom, 80) : '')),
      reason: _crmText(n.reason, 300) || CONTACT_OUTCOME_HE[outcome], assignee: n.assignee,
      dueDate: dueDate, dueTime: n.dueTime, source: 'contact', money: n.money === true }, actor, nowIso, sid + '-next');
    if (!v.ok) return v;
    if (!_taskVisible(v.task, payload)) return _crmNo('forbidden_money_task');
    nextTask = v.task;
  }
  var subject = { leadId: leadId, clientId: clientId };
  var ev = _activityEvent('contact_logged', subject, actor,
    (direction === 'note' ? '' : CONTACT_DIRECTION_HE[direction] + ' · ') + CONTACT_OUTCOME_HE[outcome] + (summary ? ' · ' + summary.slice(0, 150) : ''),
    { direction: direction, reason: contactReason, channel: channel, withWhom: _crmText(c.withWhom, 80), outcome: outcome, summary: summary, taskId: _crmText(c.taskId, 120), nextTaskId: nextTask ? nextTask.id : '', noNext: noNext, money: !!(nextTask && _taskMoney(nextTask)) },
    'contact:' + sid, { occurredAt: occurredAt, nextAction: nextTask ? nextTask.title : (noNext ? 'אין המשך: ' + noNext : ''), nextDate: nextTask ? nextTask.dueDate : '' });
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var sh = _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
    var rows = _tasksRead(sh), changed = false, completed = null, created = null;
    var tid = _crmText(c.taskId, 120);
    if (tid) {
      // a contact that closes a money task is itself money-flagged (ops never sees it)
      for (var mi = 0; mi < rows.length; mi++) {
        if (String(rows[mi].id) === tid && _taskMoney(rows[mi])) {
          var md = JSON.parse(ev.detailsJson); md.money = true; ev.detailsJson = JSON.stringify(md); break;
        }
      }
    }
    var wrote = _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS), ev);
    if (tid) {
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i].id) !== tid || !_taskVisible(rows[i], payload)) continue;
        if (rows[i].status === 'open' || rows[i].status === 'deferred') {
          rows[i].status = 'done'; rows[i].doneAt = nowIso; rows[i].doneBy = actor; rows[i].outcome = CONTACT_OUTCOME_HE[outcome];
          rows[i].contactEventId = ev.eventId; rows[i].updatedAt = nowIso; rows[i].updatedBy = actor; changed = true;
        }
        completed = _taskOut(rows[i]); break;
      }
    }
    if (nextTask) {
      var prior = null;
      for (var j = 0; j < rows.length; j++) if (String(rows[j].id) === nextTask.id) { prior = rows[j]; break; }
      if (prior) created = _taskOut(prior); else { rows.push(nextTask); created = _taskOut(nextTask); changed = true; }
    }
    if (changed) _writeAll(sh, TASKS_HEADERS, rows);
    return { ok: true, event: { eventId: ev.eventId, occurredAt: ev.occurredAt, kind: ev.kind, summary: ev.summary, nextAction: ev.nextAction, nextDate: ev.nextDate },
      completed: completed, created: created, replayed: wrote.duplicate === true };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}


/* { eventId: true } of every contact record a contact_voided event names (detailsJson.supersedesEventId). */
function _contactVoidedIds(events) {
  var out = {};
  for (var i = 0; i < (events || []).length; i++) {
    var e = events[i];
    if (!e || String(e.kind) !== 'contact_voided') continue;
    var d = {};
    try { d = e.detailsJson ? JSON.parse(e.detailsJson) : {}; } catch (_) { d = {}; }
    if (d && d.supersedesEventId) out[String(d.supersedesEventId)] = true;
  }
  return out;
}

/* POST action=voidContact { eventId, reason } — a contact record entered by mistake (CHANGELOG-crm-dashboard-parity.md).
 * A record is NEVER edited or deleted: ONE new Activity event 'void:<eventId>' (kind contact_voided,
 * detailsJson.supersedesEventId) with who / when / why; the record's own row is untouched. The follow-up
 * task the record CREATED is cancelled only while it is still open and came from a contact; a task the
 * record FULFILLED stays done. Idempotent. ורד only (CONTACT_VOID_USERS), fail closed. */
function _voidContact(payload) {
  var actor = _crmActor(payload);
  if (CONTACT_VOID_USERS.indexOf(actor) < 0) return _crmNo('forbidden_user');
  var eventId = String(payload && payload.eventId != null ? payload.eventId : '').trim();
  if (!CONTACT_EVENT_ID_RE.test(eventId)) return _crmNo('bad_event_id');
  var reason = _crmText(payload.reason, 300);
  if (reason.length < 2) return _crmNo('missing_reason');
  var nowIso = _crmNow();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var ash = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ACTIVITY_SHEET);
    var events = ash ? _readAll(ash, ACTIVITY_HEADERS) : [], target = null;
    for (var i = 0; i < events.length; i++) {
      if (String(events[i].eventId) === eventId && String(events[i].kind) === 'contact_logged') { target = events[i]; break; }
    }
    if (!target) return _crmNo('not_found');
    var td = {};
    try { td = target.detailsJson ? JSON.parse(target.detailsJson) : {}; } catch (_) { td = {}; }
    if (!td || typeof td !== 'object') td = {};
    var nextId = String(td.nextTaskId == null ? '' : td.nextTaskId);
    // the follow-up this record created: cancelled only while still open and contact-made
    var cancelled = null;
    if (nextId) {
      var sh = _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
      var rows = _tasksRead(sh);
      for (var j = 0; j < rows.length; j++) {
        var t = rows[j];
        if (String(t.id) !== nextId) continue;
        if (String(t.source) === 'contact' && (t.status === 'open' || t.status === 'deferred')) {
          t.status = 'cancelled'; t.outcome = _crmText('התיעוד בוטל: ' + reason, 300); t.doneAt = nowIso; t.doneBy = actor;
          t.updatedAt = nowIso; t.updatedBy = actor;
          _writeAll(sh, TASKS_HEADERS, rows);
          cancelled = _taskOut(t);
        }
        break;
      }
    }
    var wrote = _activityAppend(ash, _activityEvent('contact_voided', { leadId: String(target.leadId || ''), clientId: String(target.clientId || '') }, actor,
      'התיעוד בוטל: ' + reason, { supersedesEventId: eventId, reason: reason, cancelledTaskId: cancelled ? cancelled.id : '', money: td.money === true }, 'void:' + eventId));
    return { ok: true, voided: { eventId: eventId, by: actor }, cancelledTask: cancelled, replayed: wrote.duplicate === true };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}

/* ===== A renewal aimed at a cycle that is already PAID (2026-12-02, CHANGELOG-renewal-paid-cycle.md) =====
 * Oren, 01/12/2026: «לא הצלחתי לבצע חידוש תשלום». The card's stored nextBillingDate still named a cycle
 * whose payment row was already paid (the row was settled without advancing the date), so חידוש ותשלום
 * opened for THAT cycle and refused with «כבר קיימת רשומת תשלום לחודש הזה» — a dead end: no renewal
 * could ever be recorded for the patient, and the overdue lists counted the debt from the wrong month.
 *
 * getRenewalState now says so (cycleSettled) and this action moves the stored date forward — nothing else:
 *   - ONE cell (Clients.nextBillingDate) through _writeNextBillingDate (which refuses while a financial
 *     operation of this client is open and stamps who/when); no payment row is created or changed;
 *   - the new date is the day after the paid row's recorded coverage, or the next billing-day cycle when
 *     the row records none — the same rules a renewal uses (_finDayAfter / _finNext);
 *   - only when the cycle the browser saw is still the stored cycle and its single row is still the same
 *     PAID row (expectedCycle / expectedPaymentId) — anything else is refused, never guessed;
 *   - money: refused for an operational session; script lock; recovery hold; one Activity event
 *     (billing_date_advanced, money) so the change is on the patient's trail. */
function _finSettledCycle(c, id) {
  var cycle = _finDue(c);
  var rows = _finPayments(_finCyclePaymentId(id, cycle), id, cycle, true);
  if (rows.length !== 1 || _resolvePaymentStatus(rows[0].status) !== 'paid') return null;
  var row = rows[0], end = _coverageDateISO(row.coverageEnd);
  var next = end ? _finDayAfter(end) : _finNext(c, cycle);
  if (!next || _coverageDateISO(next) !== next || next <= cycle) return null; // cannot be advanced safely → ordinary review path
  return { cycleDate: cycle, paymentId: String(row.id), nextBillingDate: next,
    amountPaid: Number(row.amountPaid) || 0, paymentDate: _coverageDateISO(row.paymentDate) || '',
    coverageStart: _coverageDateISO(row.coverageStart) || '', coverageEnd: end || '' };
}
function _bdaDate(iso) { var t = String(iso || ''); return t.slice(8, 10) + '/' + t.slice(5, 7) + '/' + t.slice(0, 4); }
/* POST action=advancePaidCycle { clientId, expectedCycle, expectedPaymentId, submissionId } */
function _advancePaidCycle(payload) {
  if (_isOpsScope(payload)) return _crmNo('forbidden_money_action');
  var actor = _crmActor(payload);
  if (!actor) return _crmNo('named_session_required');
  var sid = _crmSubmissionId(payload && payload.submissionId);
  if (!sid) return _crmNo('bad_submission_id');
  var id = String(payload && payload.clientId != null ? payload.clientId : '').trim();
  var expectedCycle = String(payload && payload.expectedCycle != null ? payload.expectedCycle : '');
  var expectedPaymentId = String(payload && payload.expectedPaymentId != null ? payload.expectedPaymentId : '');
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(expectedCycle) || !expectedPaymentId) return _crmNo('bad_request');
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var hit;
    try { hit = _finClient(id); } catch (e) { return _crmNo(String(e && e.message || 'client_not_found')); }
    var settled = _finSettledCycle(hit.client, id);
    if (!settled) return _crmNo('cycle_not_settled');
    if (settled.cycleDate !== expectedCycle || settled.paymentId !== expectedPaymentId) return _crmNo('renewal_period_changed');
    try {
      if (!_writeNextBillingDate(hit.sheet, id, settled.nextBillingDate, actor)) return _crmNo('client_not_found');
    } catch (e2) {
      if (String(e2 && e2.message) === 'financial_operation_pending') return _crmNo('financial_operation_pending');
      throw e2;
    }
    _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS), _activityEvent('billing_date_advanced', { clientId: id }, actor,
      'מועד הגבייה עודכן ל-' + _bdaDate(settled.nextBillingDate) + ' (התשלום של ' + _bdaDate(settled.cycleDate) + ' כבר רשום)',
      { from: settled.cycleDate, to: settled.nextBillingDate, paymentId: settled.paymentId, money: true }, 'bda:' + sid));
    return { ok: true, clientId: id, from: settled.cycleDate, nextBillingDate: settled.nextBillingDate };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}

/* ===== Payment verification (2026-12-01, CHANGELOG-collections-roles-verification.md) =====
 * Sandra, 01/12/2026: the collections owner (אורן, for now) records payments; accounting
 * (אורטל, שלומית) only confirms that the money reached the bank.
 *
 * A recorded payment is a CLAIM («דווח»); a controller turns it into «אומת» or «לבירור».
 * NOTHING about the payment itself changes — no Payments column, no new sheet, no rewrite:
 *   - the state lives in two append-only Activity event kinds, payment_verified / payment_flagged
 *     (detailsJson: paymentId, amountAgorot, reason, taskId, money:true). The newest event of a
 *     payment decides, and only while its amount still equals the row's amountPaid — an amount
 *     edited afterwards needs a fresh look;
 *   - renewal math, nextBillingDate, payment ids, the credits ledger and the cross-app debt gate
 *     (_getDebtStatus) never read these events: a reported payment is PAID for all of them.
 *     Verification can never block treatment;
 *   - a payment dated before PAYMENT_VERIFICATION_FROM is legacy = verified, never listed
 *     (paymentDate decides, dueDate when it is blank; both blank = legacy). Known limit: a payment
 *     typed today with an older payment date is not listed.
 * Who: verifyPayment / flagPayment only for PAYMENT_CONTROLLER_USERS (lib/users.js
 * CONTROLLER_USERS is the Node twin). `user` is the proxy-injected signed session name — never a
 * browser field. A controller session can record no payment (Node allow-list), so the person who
 * reported a payment is never the one who verifies it. Fail closed.
 * A flag opens ONE collection task for COLLECTIONS_OWNER carrying the reason; verifying the
 * payment later closes that task. Both event kinds contain «payment», so _activityIsMoney already
 * hides them from an operational session. */
var PAYMENT_CONTROLLER_USERS = ['אורטל', 'שלומית'];
/* The collections owner ROLE (lib/users.js COLLECTIONS_OWNER is the Node twin; parity-tested).
 * Must satisfy CARE_ASSIGNEES_OK. */
var COLLECTIONS_OWNER = 'אורן';
var PAYMENT_VERIFICATION_FROM = '2026-12-01';
/* A verified payment stays on the controllers' list this many days (audit trail on screen). */
var PAYMENT_VERIFIED_KEEP_DAYS = 45;
var PAYMENT_VERIFICATION_KINDS = ['payment_verified', 'payment_flagged'];
var PAYMENT_ID_RE = /^[^\u0000-\u001f<>]{1,160}$/;

function _pvAgorot(v) { var n = Number(v); return isFinite(n) ? Math.round(n * 100) : 0; }
function _pvMoneyText(agorot) {
  var whole = Math.floor(agorot / 100), cents = agorot % 100;
  var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return '₪' + s + (cents ? '.' + (cents < 10 ? '0' : '') + cents : '');
}
function _pvIso(v) { var t = String(v == null ? '' : v).trim(); return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : ''; }
/* Money was recorded on this row: a positive amountPaid on a row not explicitly «לא שולם». */
function _pvIsPaid(p) { return !!p && _pvAgorot(p.amountPaid) > 0 && _resolvePaymentStatus(p.status) !== 'unpaid'; }
/* Legacy = recorded before the feature: never listed, treated as verified. */
function _pvIsLegacy(p) {
  var ref = _pvIso(p.paymentDate) || _pvIso(p.dueDate);
  return !ref || ref < PAYMENT_VERIFICATION_FROM;
}
/* { paymentId: newest verification event } — the Activity sheet is append-only, so the LAST row wins. */
function _pvLatestEvents() {
  var ash = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(ACTIVITY_SHEET);
  var rows = ash ? _readAll(ash, ACTIVITY_HEADERS) : [], out = {};
  for (var i = 0; i < rows.length; i++) {
    var e = rows[i];
    if (PAYMENT_VERIFICATION_KINDS.indexOf(String(e.kind)) < 0) continue;
    var d = {};
    try { d = e.detailsJson ? JSON.parse(e.detailsJson) : {}; } catch (_) { d = {}; }
    if (!d || typeof d !== 'object') continue;
    var pid = String(d.paymentId == null ? '' : d.paymentId);
    if (!pid) continue;
    out[pid] = { kind: String(e.kind), amountAgorot: Number(d.amountAgorot), by: String(e.actorName || ''), at: String(e.recordedAt || ''),
      reason: String(d.reason == null ? '' : d.reason), taskId: String(d.taskId == null ? '' : d.taskId) };
  }
  return out;
}
/* 'reported' | 'verified' | 'flagged' for a PAID, non-legacy row. */
function _pvState(p, ev) {
  if (ev && ev.amountAgorot === _pvAgorot(p.amountPaid)) return ev.kind === 'payment_verified' ? 'verified' : 'flagged';
  return 'reported';
}
function _pvItem(p, ev) {
  var state = _pvState(p, ev), mine = state !== 'reported' ? ev : null;
  return {
    paymentId: String(p.id), clientId: String(p.clientId == null ? '' : p.clientId), clientName: String(p.clientName == null ? '' : p.clientName),
    dueDate: _pvIso(p.dueDate), paymentDate: _pvIso(p.paymentDate), coverageStart: _pvIso(p.coverageStart), coverageEnd: _pvIso(p.coverageEnd),
    amountDue: Number(p.amountDue) || 0, amountPaid: Number(p.amountPaid) || 0, status: _resolvePaymentStatus(p.status),
    method: String(p.method == null ? '' : p.method), notes: String(p.notes == null ? '' : p.notes),
    state: state, by: mine ? mine.by : '', at: mine ? mine.at : '', reason: mine && state === 'flagged' ? mine.reason : ''
  };
}
/* GET action=getPaymentVerifications — every payment recorded since PAYMENT_VERIFICATION_FROM with its
 * state: all «דווח» and «לבירור», plus «אומת» of the last PAYMENT_VERIFIED_KEEP_DAYS. Oldest payment
 * first. Money: refused for an operational session (the proxy refuses it too). Read-only: no sheet is
 * created. */
function _getPaymentVerifications(payload) {
  if (_isOpsScope(payload)) return _crmNo('forbidden_money_action');
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Payments');
  var payments = sh ? _readAll(sh, PAYMENTS_HEADERS) : [];
  var latest = _pvLatestEvents(), items = [];
  var keepFrom = new Date(Date.now() - PAYMENT_VERIFIED_KEEP_DAYS * 86400000).toISOString();
  for (var i = 0; i < payments.length; i++) {
    var p = payments[i];
    if (!p || !p.id || !_pvIsPaid(p) || _pvIsLegacy(p)) continue;
    var item = _pvItem(p, latest[String(p.id)]);
    if (item.state === 'verified' && item.at && item.at < keepFrom) continue;
    items.push(item);
  }
  items.sort(function (a, b) {
    var x = a.paymentDate || a.dueDate, y = b.paymentDate || b.dueDate;
    return x < y ? -1 : x > y ? 1 : (a.paymentId < b.paymentId ? -1 : a.paymentId > b.paymentId ? 1 : 0);
  });
  return { ok: true, from: PAYMENT_VERIFICATION_FROM, collectionsOwner: COLLECTIONS_OWNER, items: items };
}
/* Shared guard of the two writes: the actor, the ids, and the ONE payment row the controller looked at.
 * `amountPaid` is the amount she saw on screen — a row edited meanwhile is refused (payment_changed). */
function _pvResolve(payload) {
  var actor = _crmActor(payload);
  if (PAYMENT_CONTROLLER_USERS.indexOf(actor) < 0) return _crmNo('forbidden_user');
  var sid = _crmSubmissionId(payload && payload.submissionId);
  if (!sid) return _crmNo('bad_submission_id');
  var paymentId = String(payload && payload.paymentId != null ? payload.paymentId : '').trim();
  if (!PAYMENT_ID_RE.test(paymentId)) return _crmNo('bad_payment_id');
  var seen = Number(payload && payload.amountPaid);
  if (!payload || payload.amountPaid === '' || payload.amountPaid == null || !isFinite(seen) || seen <= 0) return _crmNo('bad_amount');
  return { ok: true, actor: actor, sid: sid, paymentId: paymentId, seenAgorot: _pvAgorot(seen) };
}
function _pvFindPayment(paymentId, seenAgorot) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Payments');
  var payments = sh ? _readAll(sh, PAYMENTS_HEADERS) : [], hits = [];
  for (var i = 0; i < payments.length; i++) if (String(payments[i].id) === paymentId) hits.push(payments[i]);
  if (!hits.length) return _crmNo('not_found');
  if (hits.length > 1) return _crmNo('ambiguous_payment'); // never guess which of two rows was meant
  var p = hits[0];
  if (!_pvIsPaid(p)) return _crmNo('not_paid');
  if (_pvIsLegacy(p)) return _crmNo('not_required');
  if (_pvAgorot(p.amountPaid) !== seenAgorot) return _crmNo('payment_changed');
  return { ok: true, payment: p };
}
/* POST action=verifyPayment { paymentId, amountPaid, submissionId } — «אמת»: the money is in the bank.
 * Idempotent (an already verified payment answers replayed:true and writes nothing). Closes the open
 * task a previous flag of this payment created. */
function _verifyPayment(payload) {
  var v = _pvResolve(payload);
  if (!v.ok) return v;
  var nowIso = _crmNow();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var f = _pvFindPayment(v.paymentId, v.seenAgorot);
    if (!f.ok) return f;
    var p = f.payment, prev = _pvLatestEvents()[v.paymentId];
    if (_pvState(p, prev) === 'verified') return { ok: true, replayed: true, item: _pvItem(p, prev) };
    var closedTask = null;
    if (prev && prev.kind === 'payment_flagged' && prev.taskId) {
      var tsh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(TASKS_SHEET);
      var trows = tsh ? _tasksRead(tsh) : [];
      for (var j = 0; j < trows.length; j++) {
        var t = trows[j];
        if (String(t.id) !== prev.taskId) continue;
        if (t.status === 'open' || t.status === 'deferred') {
          t.status = 'done'; t.outcome = _crmText('התשלום אומת על ידי ' + v.actor, 300); t.doneAt = nowIso; t.doneBy = v.actor;
          t.updatedAt = nowIso; t.updatedBy = v.actor;
          _writeAll(tsh, TASKS_HEADERS, trows);
          closedTask = String(t.id);
          _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
            _activityEvent('task_completed', t, v.actor, 'המשימה הושלמה: ' + t.title, { id: t.id, outcome: t.outcome, money: true }, 'task_completed:' + t.id + ':payv:' + v.sid));
        }
        break;
      }
    }
    var ev = _activityEvent('payment_verified', { clientId: String(p.clientId == null ? '' : p.clientId) }, v.actor,
      'התשלום אומת בבנק: ' + _pvMoneyText(v.seenAgorot),
      { paymentId: v.paymentId, amountAgorot: v.seenAgorot, closedTaskId: closedTask || '', money: true }, 'payv:' + v.sid);
    var wrote = _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS), ev);
    return { ok: true, replayed: wrote.duplicate === true, closedTaskId: closedTask || '',
      item: _pvItem(p, { kind: 'payment_verified', amountAgorot: v.seenAgorot, by: v.actor, at: ev.recordedAt, reason: '', taskId: '' }) };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}
/* POST action=flagPayment { paymentId, amountPaid, reason, submissionId } — «סמן לבירור»: the money was
 * not found / the amount differs. Writes the event and opens ONE collection task for COLLECTIONS_OWNER
 * with the reason (today). Idempotent: a payment already flagged at this amount answers replayed:true. */
function _flagPayment(payload) {
  var v = _pvResolve(payload);
  if (!v.ok) return v;
  var reason = _crmText(payload.reason, 300);
  if (reason.length < 2) return _crmNo('missing_reason');
  var nowIso = _crmNow();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return _crmNo('busy');
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _crmNo('recovery_pending');
    var f = _pvFindPayment(v.paymentId, v.seenAgorot);
    if (!f.ok) return f;
    var p = f.payment, prev = _pvLatestEvents()[v.paymentId];
    if (_pvState(p, prev) === 'flagged') return { ok: true, replayed: true, item: _pvItem(p, prev) };
    var clientId = String(p.clientId == null ? '' : p.clientId), taskId = '';
    if (clientId) {
      taskId = 'task-payflag-' + v.sid;
      var tsh = _ensureSheet(TASKS_SHEET, TASKS_HEADERS);
      var trows = _tasksRead(tsh), exists = false;
      for (var j = 0; j < trows.length; j++) if (String(trows[j].id) === taskId) { exists = true; break; }
      if (!exists) {
        var task = {
          id: taskId, kind: 'collection', leadId: '', clientId: clientId,
          title: _crmText('תשלום סומן לבירור — ' + _pvMoneyText(v.seenAgorot), 160), reason: reason,
          assignee: COLLECTIONS_OWNER, dueDate: _crmToday(), dueTime: '', status: 'open', source: 'manual',
          createdAt: nowIso, createdBy: v.actor, updatedAt: nowIso, updatedBy: v.actor,
          doneAt: '', doneBy: '', outcome: '', deferredFrom: '', contactEventId: '', submissionId: 'payflag-' + v.sid, money: 'true'
        };
        trows.push(task);
        _writeAll(tsh, TASKS_HEADERS, trows);
        _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
          _activityEvent('task_created', task, v.actor, 'משימה נוצרה: ' + task.title, { id: task.id, kind: task.kind, dueDate: task.dueDate, assignee: task.assignee, money: true }, 'task_created:' + task.id, { nextAction: task.title, nextDate: task.dueDate }));
      }
    }
    var ev = _activityEvent('payment_flagged', { clientId: clientId }, v.actor,
      'התשלום סומן לבירור: ' + _pvMoneyText(v.seenAgorot) + ' · ' + reason,
      { paymentId: v.paymentId, amountAgorot: v.seenAgorot, reason: reason, taskId: taskId, money: true }, 'payf:' + v.sid);
    var wrote = _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS), ev);
    return { ok: true, replayed: wrote.duplicate === true, taskId: taskId,
      item: _pvItem(p, { kind: 'payment_flagged', amountAgorot: v.seenAgorot, by: v.actor, at: ev.recordedAt, reason: reason, taskId: taskId }) };
  } finally { try { lock.releaseLock(); } catch (_) {} }
}

/* ===== Handoff status feed for the Dashboard (OP-CRM-2 / G2, Phase D) =======
 * CHANGELOG-crm-handoff-status.md. READ-ONLY, cross-app, fail-closed behind
 * the dedicated Script Property HANDOFF_STATUS_SECRET (same pattern as
 * getTreatmentPlans). The Dashboard asks «what happened to the patient I
 * referred?» by EXACT identifiers only — the Outpatient lead/client id it
 * received from createLead (`outpatientIds`) and/or the Dashboard stay id
 * (`dashboardPatientIds`, matched against the append-only identity columns
 * once PR #137 is live; absent columns simply never match). Never by name or
 * phone. The answer carries operational state only: no prices, payments,
 * clinical type, notes or phone. */
var HANDOFF_STATES = ['referred', 'contacted', 'intro_scheduled', 'intro_passed', 'plan', 'admitted', 'active', 'ended', 'not_relevant', 'unknown'];
function _handoffStatusAuthOk(params) {
  var expected = PropertiesService.getScriptProperties().getProperty('HANDOFF_STATUS_SECRET');
  if (!expected) return false; // not configured -> reject
  var got = (params && params.secret != null) ? String(params.secret) : '';
  if (got === '' || got.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}
function _handoffIdList(v) {
  var raw = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
  var out = [], seen = {};
  for (var i = 0; i < raw.length && out.length < 200; i++) {
    var x = String(raw[i] == null ? '' : raw[i]).trim();
    if (!x || !/^[A-Za-z0-9_:-]{1,120}$/.test(x) || seen[x]) continue;
    seen[x] = true; out.push(x);
  }
  return out;
}
function _handoffDay(v) { var d = String(v == null ? '' : v).slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : ''; }
function _handoffLeadState(l, contacted) {
  var st = String(l.stage == null ? '' : l.stage).trim();
  if (st === LOST_LEAD_STAGE_HE || st === 'not_relevant') return { state: 'not_relevant', stateDate: _handoffDay(l.updatedAt) };
  if (st === 'תוכנית טיפול' || st === 'הסכם נחתם' || st === 'agreement') return { state: 'plan', stateDate: _handoffDay(l.startDate) };
  if (st === 'שיחת היכרות' || st === 'intro') {
    var d = String(l.introDateTime == null ? '' : l.introDateTime).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return { state: d < _crmToday() ? 'intro_passed' : 'intro_scheduled', stateDate: d };
    return { state: 'contacted', stateDate: '' };
  }
  return { state: contacted ? 'contacted' : 'referred', stateDate: _handoffDay(l.created) };
}
function _handoffClientState(c) {
  var st = String(c.status == null ? '' : c.status).trim();
  if (st === DISCHARGED_CLIENT_STATUS_HE || st === DEACTIVATED_CLIENT_STATUS_HE) return { state: 'ended', stateDate: _handoffDay(c.exitDate) };
  var start = _handoffDay(c.startDate);
  return { state: start && start <= _crmToday() ? 'active' : 'admitted', stateDate: start };
}
function _handoffRead(name, headers) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  return sh ? _readAll(sh, headers) : [];
}
function _getHandoffStatus(params) {
  var p = params || {};
  var outIds = _handoffIdList(p.outpatientIds), dashIds = _handoffIdList(p.dashboardPatientIds);
  if (!outIds.length && !dashIds.length) return { ok: false, error: 'missing_ids' };
  // READ-ONLY: never _ensureSheet here — a cross-app GET must not create a
  // sheet or rewrite a header row (and it holds no lock). Missing sheet = [].
  var leads = _handoffRead('Leads', LEADS_HEADERS);
  var clients = _handoffRead('Clients', CLIENTS_HEADERS);
  var tasks = _handoffRead(TASKS_SHEET, TASKS_HEADERS);
  var events = _handoffRead(ACTIVITY_SHEET, ACTIVITY_HEADERS);
  var wantOut = {}, wantDash = {};
  outIds.forEach(function (x) { wantOut[x] = true; });
  dashIds.forEach(function (x) { wantDash[x] = true; });
  var byLead = Object.create(null), ambiguousLead = Object.create(null);
  clients.forEach(function (c) {
    if (!c.fromLead) return;
    var id = String(c.fromLead);
    if (byLead[id] && String(byLead[id].id) !== String(c.id)) ambiguousLead[id] = true;
    byLead[id] = c;
  });
  var contacted = {}, lastAct = {}, nextTask = {};
  var voidedContacts = _contactVoidedIds(events); // a record voided by mistake is not «contacted»
  events.forEach(function (e) {
    var keys = [e.leadId ? 'lead:' + e.leadId : '', e.clientId ? 'client:' + e.clientId : ''];
    keys.forEach(function (k) {
      if (!k) return;
      var d = String(e.occurredAt || '').slice(0, 10);
      if (e.kind === 'contact_logged' && e.leadId && !voidedContacts[String(e.eventId)]) contacted['lead:' + e.leadId] = true;
      if (!lastAct[k] || d > lastAct[k]) lastAct[k] = d;
    });
  });
  tasks.forEach(function (t) {
    if (!(t.status === 'open' || t.status === 'deferred')) return;
    if (t.kind === 'collection' || String(t.money) === 'true') return; // never money
    [t.leadId ? 'lead:' + t.leadId : '', t.clientId ? 'client:' + t.clientId : ''].forEach(function (k) {
      if (!k) return;
      var cur = nextTask[k], d = String(t.dueDate || '') || '9999';
      if (!cur || d < (String(cur.dueDate || '') || '9999')) nextTask[k] = t;
    });
  });
  function match(row, id) { return wantOut[String(row.id)] || (row.dashboardPatientId && wantDash[String(row.dashboardPatientId)]); }
  function out(entity, row, st) {
    var k = entity + ':' + row.id, nt = nextTask[k] || (entity === 'client' && row.fromLead ? nextTask['lead:' + row.fromLead] : null);
    var la = lastAct[k] || (entity === 'client' && row.fromLead ? lastAct['lead:' + row.fromLead] : '') || '';
    return {
      outpatientId: String(row.id), entity: entity, dashboardPatientId: String(row.dashboardPatientId || ''),
      state: st.state, stateDate: st.stateDate || '', assignedTo: String(row.assignedTo || ''),
      nextAction: nt ? String(nt.title || '') : '', nextActionDate: nt ? String(nt.dueDate || '') : '',
      lastActionDate: la, updatedAt: String(row.updatedAt || '')
    };
  }
  var results = [], seen = {};
  function ambiguity(id) {
    // No arbitrary patient's status or fields when historical duplicates exist.
    if (seen['ambiguous:' + id]) return;
    results.push({ outpatientId: id, entity: 'lead', state: 'unknown', reason: 'ambiguous_conversion',
      stateDate: '', dashboardPatientId: '', assignedTo: '', nextAction: '', nextActionDate: '', lastActionDate: '', updatedAt: '' });
    seen['ambiguous:' + id] = true;
  }
  leads.forEach(function (l) {
    if (!match(l)) return;
    if (ambiguousLead[String(l.id)]) { ambiguity(String(l.id)); return; }
    var c = byLead[String(l.id)];
    if (c) { results.push(out('client', c, _handoffClientState(c))); seen[String(c.id)] = true; return; }
    results.push(out('lead', l, _handoffLeadState(l, !!contacted['lead:' + l.id])));
  });
  clients.forEach(function (c) {
    var originalMatch = c.fromLead && wantOut[String(c.fromLead)];
    if (originalMatch && ambiguousLead[String(c.fromLead)]) { ambiguity(String(c.fromLead)); originalMatch = false; }
    if (seen[String(c.id)] || (!match(c) && !originalMatch)) return;
    results.push(out('client', c, _handoffClientState(c)));
  });
  return { ok: true, sourceApp: 'ezone-outpatient', states: HANDOFF_STATES, results: results };
}

/* ===== Source authentication boundary (OP-01) =============================
 * Every HTTP action is classified before any business handler or Sheets access.
 * Browser sessions end at Node; internal actions require its dedicated key.
 * Cross-app keys retain their existing scopes and never authorize internal CRUD.
 * Unknown actions/methods and missing configuration fail closed. See
 * docs/source-auth-boundary.md for the inventory and coordinated rollout.
 */
/* OP-02b2: source-owned renewal intent. All helpers below run under the same
 * script lock as cooperating writers. This is reconciliation, not a Sheets
 * transaction. A write that might have happened is never blindly replayed. */
var FINANCIAL_OP_HEADERS = ['id', 'clientId', 'cycleDate', 'paymentId', 'intent',
  'state', 'before', 'after', 'createdAt', 'updatedAt', 'updatedBy', 'resolution'];
var FINANCIAL_OP_STATES = ['prepared', 'client_writing', 'client_done',
  'payment_writing', 'done', 'acknowledged', 'cancelled', 'review', 'reviewed',
  'charge_writing', 'charge_done'];

function _finRow(row, headers) {
  return headers.map(function (h) {
    var v = row && row[h];
    if (v instanceof Date) return _asISODate(v);
    return v == null ? '' : String(v);
  });
}
function _finSnapshot(row, headers) {
  headers = headers || CLIENTS_HEADERS;
  return JSON.stringify({ headers: headers, values: _finRow(row, headers) });
}
function _finActive(op) { return op.state !== 'acknowledged' && op.state !== 'cancelled' && op.state !== 'reviewed'; }
function _finJournal() {
  var sh = _ss().getSheetByName('FinancialOps');
  if (!sh) {
    if (PropertiesService.getScriptProperties().getProperty('FINANCIAL_OPS_CREATED')) {
      throw new Error('financial_journal_missing');
    }
    return { sheet: null, ops: [] };
  }
  var grid = sh.getDataRange().getValues();
  if (JSON.stringify(grid[0]) !== JSON.stringify(FINANCIAL_OP_HEADERS)) throw new Error('financial_journal_headers');
  var seen = {}, active = {}, ops = [];
  for (var i = 1; i < grid.length; i++) {
    var cells = grid[i];
    if (cells.every(function (v) { return v === '' || v == null; })) continue;
    var op = {};
    FINANCIAL_OP_HEADERS.forEach(function (h, c) { op[h] = String(cells[c] == null ? '' : cells[c]); });
    var intent, before, after;
    try { intent = JSON.parse(op.intent); before = JSON.parse(op.before); after = JSON.parse(op.after); }
    catch (_) { throw new Error('financial_journal_corrupt'); }
    if (!op.id || !op.clientId || seen[op.id] || FINANCIAL_OP_STATES.indexOf(op.state) < 0 ||
        !before || !after || !Array.isArray(before.headers) || !Array.isArray(before.values) ||
        !Array.isArray(after.values) || !before.headers.length || before.headers.length > CLIENTS_HEADERS.length ||
        JSON.stringify(before.headers) !== JSON.stringify(CLIENTS_HEADERS.slice(0, before.headers.length)) ||
        JSON.stringify(after.headers) !== JSON.stringify(before.headers) || before.values.length !== before.headers.length ||
        after.values.length !== before.values.length || before.values[0] !== op.clientId || after.values[0] !== op.clientId ||
        !intent || intent.clientId !== op.clientId || intent.opId !== op.id ||
        intent.cycleDate !== op.cycleDate ||
        (intent.kind === 'extra_charge' ? (intent.payment ? intent.payment.id : '') !== op.paymentId :
          !intent.payment || intent.payment.id !== op.paymentId)) {
      throw new Error('financial_journal_corrupt');
    }
    // A partially edited journal must not become a new authority for a payment.
    // Bind the immutable preimage/patch/postimage, even for legacy empty stamps.
    var original = {};
    before.headers.forEach(function (h, c) { original[h] = before.values[c]; });
    if (intent.kind === 'extra_charge') {
      if (intent.snapshot !== op.before || op.after !== op.before ||
          JSON.stringify(_extraIntent(intent, true)) !== op.intent ||
          before.values.some(function (v) { return typeof v !== 'string'; }) ||
          ['client_writing', 'client_done'].indexOf(op.state) >= 0 ||
          (!intent.payment && op.state === 'payment_writing') ||
          (_finActive(op) && _extraIntentV1Error(intent, original))) throw new Error('financial_journal_corrupt');
    } else {
    if (intent.kind || ['charge_writing', 'charge_done'].indexOf(op.state) >= 0) throw new Error('financial_journal_corrupt');
    var canonical;
    try { canonical = JSON.stringify(_finIntent(intent, true)); }
    catch (_) { throw new Error('financial_journal_corrupt'); }  // a stored intent that no longer parses is corruption
    if (intent.snapshot !== op.before || canonical !== op.intent ||
        (_finActive(op) && _finIntentError(intent, original, true)) || before.values.some(function (v) { return typeof v !== 'string'; }) ||
        after.values.some(function (v, c) {
          var h = before.headers[c];
          if (typeof v !== 'string') return true;
          if (h === 'updatedAt') return !/^\d{4}-\d{2}-\d{2}T/.test(v) || isNaN(Date.parse(v));
          if (h === 'updatedBy') return false;
          return v !== (_hasOwn(intent.patch, h) ? intent.patch[h] : before.values[c]);
        })) throw new Error('financial_journal_corrupt');
    }
    if (_finActive(op) && active[op.clientId]) throw new Error('financial_journal_duplicate_active');
    seen[op.id] = true;
    if (_finActive(op)) active[op.clientId] = true;
    op.row = i + 1;
    ops.push(op);
  }
  return { sheet: sh, ops: ops };
}
function _finGuard(clientIds) {
  var wanted = (clientIds || []).filter(function (v) { return v != null && v !== ''; }).map(String);
  var ops = _finJournal().ops;
  for (var i = 0; i < ops.length; i++) {
    if (_finActive(ops[i]) && wanted.indexOf(ops[i].clientId) >= 0) throw new Error('financial_operation_pending');
  }
}
function _finPaymentOwner(id) {
  var m = /^pay::(.+?)::/.exec(String(id || ''));
  return m ? m[1] : '';
}
function _finGuardRewrite(sh, headers, rows) {
  var name = sh.getName();
  if (['Clients', 'Payments', 'ClientCharges'].indexOf(name) < 0) return;
  var ops = _finJournal().ops.filter(_finActive);
  if (!ops.length) return;
  var old = _readAll(sh, headers);
  ops.forEach(function (op) {
    function belongs(r) { return name === 'Clients' ? String(r.id) === op.clientId :
      String(r.clientId) === op.clientId || (name === 'Payments' && _finPaymentOwner(r.id) === op.clientId); }
    var before = old.filter(belongs).map(function (r) { return JSON.stringify(_finRow(r, headers)); }).sort();
    var after = rows.filter(belongs).map(function (r) { return JSON.stringify(_finRow(r, headers)); }).sort();
    if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('financial_operation_pending');
  });
}
function _finClient(id) {
  var sh = _ss().getSheetByName('Clients');
  if (!sh) throw new Error('client_not_found');
  var values = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, CLIENTS_HEADERS.length).getValues() : [];
  var hits = [];
  values.forEach(function (r, i) {
    if (String(r[0]) === String(id)) {
      var obj = {}; CLIENTS_HEADERS.forEach(function (h, c) { obj[h] = r[c] == null ? '' : r[c]; });
      hits.push({ sheet: sh, row: i + 2, client: obj });
    }
  });
  if (hits.length !== 1) throw new Error(hits.length ? 'duplicate_client' : 'client_not_found');
  return hits[0];
}
function _finPayments(paymentId, clientId, cycle, exactCycle) {
  var sh = _ss().getSheetByName('Payments');
  if (!sh) return [];
  return _readAll(sh, PAYMENTS_HEADERS).filter(function (p) {
    if (exactCycle) {
      var legacyMonth = ['pay::' + clientId + '::base::' + cycle.slice(0, 7), 'pay::' + clientId + '::' + cycle.slice(0, 7), 'payment::' + clientId + '::' + cycle.slice(0, 7)].indexOf(String(p.id)) >= 0;
      return String(p.id) === paymentId || (legacyMonth && (!_coverageDateISO(p.dueDate) || _coverageDateISO(p.dueDate) === cycle)) ||
        (String(p.clientId) === clientId && String(p.id).indexOf('::chg-') < 0 && _asISODate(p.dueDate) === cycle && String(p.billingType) === 'monthly');
    }
    return String(p.id) === paymentId || String(p.id) === 'pay::' + clientId + '::' + cycle.slice(0, 7);
  });
}
function _finSummary(op) {
  var intent = JSON.parse(op.intent);
  return { id: op.id, clientId: op.clientId, cycleDate: op.cycleDate,
    kind: intent.kind || 'renewal', charge: intent.charge || null,
    state: op.state, payment: intent.payment, resolution: op.resolution,
    updatedAt: op.updatedAt, updatedBy: op.updatedBy };
}
function _finWrite(journal, op, state, user, resolution) {
  op.state = state; op.updatedAt = new Date().toISOString(); op.updatedBy = String(user || '');
  if (resolution !== undefined) op.resolution = resolution;
  journal.sheet.getRange(op.row, 1, 1, FINANCIAL_OP_HEADERS.length).setNumberFormat('@')
    .setValues([_finRow(op, FINANCIAL_OP_HEADERS)]);
}
function _finAddMonth(date) {
  var p = String(date).split('-').map(Number), m = p[1] + 1, y = p[0];
  if (m > 12) { m = 1; y++; }
  return _clampDayIso(y, m, p[2]);
}
function _finDue(c) {
  if (c.nextBillingDate) return _asISODate(c.nextBillingDate);
  var anchor = c.packageChangeDate || c.paymentDate || c.startDate;
  if (anchor) return _finAddMonth(_asISODate(anchor));
  var t = _todayISODate(), bd = Number(c.billingDay) || Number(String(c.startDate || '').slice(8, 10));
  return bd ? _clampDayIso(Number(t.slice(0, 4)), Number(t.slice(5, 7)), bd) : t;
}
function _finNext(c, due) {
  var p = due.split('-').map(Number), m = p[1] + 1, y = p[0];
  if (m > 12) { m = 1; y++; }
  return _nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01') || _finAddMonth(due);
}
/* New ordinary receipts cover one calendar month from actual payment.
 * Explicit advances and old immutable journal intents are handled separately. */
function _finPaidDateCoverage(paymentDate, cycleDate) {
  var iso = _coverageDateISO(paymentDate);
  if (!iso || String(paymentDate) !== iso) return null;
  var start = iso;
  var next = _finAddMonth(start), p = next.split('-').map(Number);
  if (!next || p.length !== 3) return null;
  var prior = new Date(p[0], p[1] - 1, p[2] - 1);
  var end = prior.getFullYear() + '-' + ('0' + (prior.getMonth() + 1)).slice(-2) +
    '-' + ('0' + prior.getDate()).slice(-2);
  return { start: start, end: end, next: next };
}
function _finLegacyPaidDateCoverage(paymentDate, cycleDate) {
  var paid = _finPaidDateCoverage(paymentDate), cycle = _coverageDateISO(cycleDate);
  if (!paid) return null;
  return cycle && String(cycleDate) === cycle && cycle > paymentDate ? _finPaidDateCoverage(cycle) : paid;
}
function _finDayAfter(value) {
  var p = String(value).split('-').map(Number), d = new Date(p[0], p[1] - 1, p[2] + 1);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
/* The period a stored payment row pays for: its recorded pair when usable, else the inferred
 * cycle [dueDate, dueDate + 1 month − 1 day]. EXACT MIRROR of CL.paymentCoverage(). */
function _finRowCoverage(row) {
  var s = _coverageDateISO(row.coverageStart), e = _coverageDateISO(row.coverageEnd);
  if (s && e && !_coveragePeriodError(row.coverageStart, row.coverageEnd)) return { start: s, end: e };
  var due = _asISODate(row.dueDate);
  if (!due) return null;
  var w = _finPaidDateCoverage(due);
  return w ? { start: w.start, end: w.end } : null;
}
/* 2026-12-03: the first ALREADY-PAID monthly period of this client sharing a day with
 * [start, end], excluding the row being settled. Extras / one-time rows never block.
 * -> { id, start, end } or null. EXACT MIRROR of CL.paidCoverageOverlap(). */
function _finPaidCoverageOverlap(clientId, start, end, excludeId) {
  var sh = _ss().getSheetByName('Payments');
  if (!sh) return null;
  var found = null;
  _readAll(sh, PAYMENTS_HEADERS).forEach(function (row) {
    var type = String(row.billingType == null ? '' : row.billingType).trim();
    if (String(row.clientId) !== String(clientId) || String(row.id) === String(excludeId) ||
        String(row.status == null ? '' : row.status).trim() !== 'paid' || (type !== '' && type !== 'monthly')) return;
    var cov = _finRowCoverage(row);
    if (cov && cov.start <= end && cov.end >= start && (!found || cov.end > found.end)) found = { id: String(row.id), start: cov.start, end: cov.end };
  });
  return found;
}
function _finCyclePaymentId(clientId, cycle) { return 'pay::' + clientId + '::base::' + cycle; }
/* The payment columns a renewal intent is canonicalized with. A fresh request uses
 * today's PAYMENTS_HEADERS. A STORED intent keeps the columns it was written with:
 * PAYMENTS_HEADERS is append-only, so those are an in-order prefix of today's list
 * (2026-12-06, CHANGELOG-journal-legacy-payment-schema.md — rows written before
 * 'balanceDueDate' was appended on 2026-12-02 made the whole journal read as corrupt
 * and blocked every save). The journal started (2026-10-18) after 'coverageEnd'
 * (2026-09-21), so no genuine stored intent is shorter than that. */
var FIN_STORED_PAYMENT_MIN_COLS = PAYMENTS_HEADERS.indexOf('coverageEnd') + 1;
function _finPaymentHeaders(p, stored) {
  if (!stored) return PAYMENTS_HEADERS.slice();
  var keys = (p && typeof p === 'object' && !Array.isArray(p)) ? Object.keys(p) : [];
  if (keys.length < FIN_STORED_PAYMENT_MIN_COLS || keys.length > PAYMENTS_HEADERS.length ||
      JSON.stringify(keys) !== JSON.stringify(PAYMENTS_HEADERS.slice(0, keys.length))) {
    throw new Error('invalid_renewal_intent');
  }
  return keys;
}
function _finIntent(payload, stored) {
  var p = payload.payment || {}, patch = payload.patch || {}, out = {};
  var fields = ['pricePerSession', 'paymentDate', 'nextBillingDate', 'sessionsPerWeek', 'packageChangeDate'];
  fields.forEach(function (k) { if (_hasOwn(patch, k)) out[k] = String(patch[k] == null ? '' : patch[k]); });
  if (Object.keys(patch).some(function (k) { return fields.indexOf(k) < 0; })) throw new Error('invalid_renewal_patch');
  var paymentHeaders = _finPaymentHeaders(p, stored);
  var payment = {}; paymentHeaders.forEach(function (h) { payment[h] = String(p[h] == null ? '' : p[h]); });
  var intent = { opId: String(payload.opId || ''), clientId: String(payload.clientId || ''),
    snapshot: String(payload.snapshot || ''), cycleDate: String(payload.cycleDate || ''), patch: out, payment: payment };
  if (_hasOwn(payload, 'coverageIntent')) {
    if (payload.coverageIntent !== 'ordinary' && payload.coverageIntent !== 'advance') throw new Error('invalid_renewal_coverage_intent');
    intent.coverageIntent = payload.coverageIntent;
  }
  // A follow-on future-cycle receipt on the SAME paid date needs an explicit
  // separate-advance decision. Otherwise a lost reply followed by a fresh
  // renewal can silently settle the next month with the original receipt.
  if (_hasOwn(payload, 'advanceConfirmed')) {
    if (payload.advanceConfirmed !== true) throw new Error('invalid_renewal_advance_confirmation');
    intent.advanceConfirmed = true;
  }
  // A deduct credit taken off THIS renewal (2026-12-03, CHANGELOG-active-patient-credit.md): the patient
  // pays the monthly sum minus the credit. Absent on every other renewal (and on every stored intent).
  if (_hasOwn(payload, 'creditOffset')) {
    var co = payload.creditOffset;
    if (!co || typeof co !== 'object' || Array.isArray(co)) throw new Error('invalid_renewal_credit');
    intent.creditOffset = { id: String(co.id == null ? '' : co.id).slice(0, 200), amount: String(co.amount == null ? '' : co.amount) };
  }
  // OP-BILL-01 B2: settling an EXISTING unpaid/partial row of the same cycle.
  // The browser states what it saw (id / status / amountPaid); the source
  // verifies that against the sheet at reserve, pins the full observed row into
  // the journal (intent.prior) and re-checks it before the guarded in-place
  // update at apply. Absent -> the renewal must create the row (as before).
  var pp = payload.priorPayment || payload.priorExpected;  // request, or a stored intent re-canonicalized
  if (pp && typeof pp === 'object') {
    intent.priorExpected = { id: String(pp.id == null ? '' : pp.id), status: String(pp.status == null ? '' : pp.status),
      amountPaid: String(pp.amountPaid == null ? '' : pp.amountPaid) };
  }
  // The pinned row survives re-canonicalization of a STORED intent only; a
  // fresh reserve drops it and pins from the sheet (_reserveRenewal).
  if (Array.isArray(payload.prior) && payload.prior.length === paymentHeaders.length &&
      payload.prior.every(function (v) { return typeof v === 'string'; })) intent.prior = payload.prior.slice();
  if (!/^[A-Za-z0-9_-]{12,120}$/.test(intent.opId) || !intent.clientId ||
      !intent.snapshot || JSON.stringify(intent).length > 40000) throw new Error('invalid_renewal_intent');
  return intent;
}
/* B2: the stored intent minus the source-captured prior row — what a retried
 * reserve can reproduce from its payload alone (idempotency comparison). */
function _finIntentWithoutPrior(intentJson) {
  var o = JSON.parse(intentJson);
  if (!_hasOwn(o, 'prior')) return intentJson;
  delete o.prior;
  return JSON.stringify(o);
}
/* B2: do the payment rows observed for this cycle match what the intent
 * expects? No prior -> none may exist. Prior -> exactly the pinned row, byte
 * for byte, still unpaid/partial under the canonical id. Returns '' when they
 * match, else a reason. */
function _finPriorMismatch(intent, payments) {
  if (!intent.prior) return payments.length ? 'payment_exists' : '';
  if (payments.length !== 1) return 'prior_payment_changed';
  var seen = JSON.stringify(_finRow(payments[0], PAYMENTS_HEADERS));
  // A prior pinned before a column was appended is compared with that column empty.
  var pinned = intent.prior.slice();
  while (pinned.length < PAYMENTS_HEADERS.length) pinned.push('');
  return seen === JSON.stringify(pinned) ? '' : 'prior_payment_changed';
}
/* B2: validate the browser's expectation against the sheet at RESERVE and pin
 * the full observed row. Returns an error code or ''. Legacy-id rows
 * (pay::<client>::<YYYY-MM>) are never updated through here: the renewal
 * payment carries the canonical id, so the prior must carry it too. */
function _finPinPrior(intent, payments) {
  var exp = intent.priorExpected;
  if (!exp) return payments.length ? 'renewal_payment_exists' : '';
  var p = intent.payment;
  if (payments.length !== 1 || String(payments[0].id) !== p.id || exp.id !== p.id) return 'prior_payment_changed';
  var row = payments[0], status = String(row.status == null ? '' : row.status);
  if (status === 'paid' || exp.status !== status || exp.amountPaid !== String(row.amountPaid == null ? '' : row.amountPaid)) {
    return 'prior_payment_changed';
  }
  if (String(row.clientId) !== intent.clientId || String(row.id).indexOf('::chg-') >= 0 ||
      (intent.coverageIntent && _asISODate(row.dueDate) !== intent.cycleDate)) return 'prior_payment_changed';
  if (intent.coverageIntent && (String(row.coverageStart || '').trim() || String(row.coverageEnd || '').trim()) &&
      (_coveragePeriodError(row.coverageStart, row.coverageEnd) || p.coverageStart !== _coverageDateISO(row.coverageStart) || p.coverageEnd !== _coverageDateISO(row.coverageEnd))) return 'renewal_recorded_coverage_changed';
  intent.prior = _finRow(row, PAYMENTS_HEADERS);
  return '';
}
/* What the patient actually pays for this renewal: the monthly sum, or the sum minus a deduct credit
 * (never below 0; a credit larger than the month is refused). As the same decimal string the browser sends. */
function _finCashDue(intent) {
  var price = Number(intent.patch.pricePerSession);
  if (!intent.creditOffset) return intent.patch.pricePerSession;
  var off = Number(intent.creditOffset.amount);
  if (!isFinite(off) || off <= 0 || String(off) !== intent.creditOffset.amount || !intent.creditOffset.id || off > price) return '__invalid__';
  return String(Math.round((price - off) * 100) / 100);
}
/* The credit a renewal wants to take, as it stands in the Credits sheet NOW. '' = it may be taken
 * (pending, deduct, this client, exactly this amount) or it was already taken by THIS payment
 * (an idempotent replay); otherwise an error code. */
function _finCreditOffsetCheck(intent, paymentId) {
  var co = intent.creditOffset;
  if (!co) return '';
  var sh = _ss().getSheetByName(CREDITS_SHEET);
  var rows = sh ? _readAll(sh, CREDIT_COLUMNS) : [];
  var hit = rows.filter(function (r) { return String(r.id) === co.id; });
  if (hit.length !== 1) return 'renewal_credit_changed';
  var r = hit[0];
  if (String(r.clientId) !== intent.clientId || (String(r.settlement || '') || 'payout') !== 'deduct' ||
      Number(r.amount) !== Number(co.amount)) return 'renewal_credit_changed';
  var applied = String(r.appliedPaymentId == null ? '' : r.appliedPaymentId);
  if (applied) return applied === paymentId ? '' : 'renewal_credit_changed';
  return String(r.status || 'pending') === 'pending' ? '' : 'renewal_credit_changed';
}
/* Close the deduct credit as taken by this payment — under the journal's lock, after the payment row is
 * verified. Idempotent: a credit already taken by this payment is left as it is. */
function _finApplyCreditOffset(intent, p, user) {
  var co = intent.creditOffset;
  if (!co) return '';
  var bad = _finCreditOffsetCheck(intent, p.id);
  if (bad) return bad;
  var sh = _ensureCreditsSheet(), last = sh.getLastRow();
  var vals = last > 1 ? sh.getRange(2, 1, last - 1, CREDIT_COLUMNS.length).getValues() : [];
  var idIdx = CREDIT_COLUMNS.indexOf('id'), row = 0;
  for (var i = 0; i < vals.length; i++) if (String(vals[i][idIdx]) === co.id) { row = i + 2; break; }
  if (!row) return 'renewal_credit_changed';
  var rec = {};
  CREDIT_COLUMNS.forEach(function (h, k) { rec[h] = vals[row - 2][k]; });
  if (String(rec.appliedPaymentId || '') === p.id) return '';
  var note = 'קוזז מתשלום ' + p.paymentDate + ' (' + p.id + ')';
  rec.status = 'paid'; rec.paidDate = p.paymentDate; rec.method = CREDIT_OFFSET_METHOD; rec.appliedPaymentId = p.id;
  rec.notes = (String(rec.notes || '') ? String(rec.notes) + ' · ' : '') + note;
  rec.notes = rec.notes.slice(0, 500);
  rec.updatedAt = new Date().toISOString(); rec.updatedBy = String(user == null ? '' : user);
  for (var t = 0; t < CREDIT_TEXT_COLUMNS.length; t++) {
    var tc = CREDIT_COLUMNS.indexOf(CREDIT_TEXT_COLUMNS[t]);
    if (tc >= 0) sh.getRange(row, tc + 1, 1, 1).setNumberFormat('@');
  }
  sh.getRange(row, 1, 1, CREDIT_COLUMNS.length).setValues([CREDIT_COLUMNS.map(function (h) { return rec[h] == null ? '' : rec[h]; })]);
  logAudit_('credit_offset_applied', '_applyRenewal', intent.clientId, String(rec.clientName || ''),
    { id: co.id, amount: Number(co.amount), paymentId: p.id, updatedBy: rec.updatedBy });
  return '';
}
function _finIntentError(intent, c, stored) {
  var p = intent.payment, patch = intent.patch;
  if (!stored && !intent.coverageIntent) return 'renewal_coverage_intent_required';
  if (!intent.cycleDate || _coverageDateISO(intent.cycleDate) !== intent.cycleDate ||
      (!stored && intent.cycleDate !== _finDue(c))) return 'renewal_period_changed';
  // An already-acknowledged operation is no longer active, so the next
  // renewal could point to a FUTURE cycle even when the operator reuses the
  // exact previous payment date. Fail closed unless this is a consciously
  // confirmed second advance; existing stored journals replay unchanged.
  if (!stored && c.paymentDate && _asISODate(c.paymentDate) === p.paymentDate &&
      intent.cycleDate > _todayISODate() && p.paymentDate < intent.cycleDate &&
      (intent.advanceConfirmed !== true || intent.coverageIntent === 'ordinary')) return 'renewal_advance_confirmation_required';
  // A NEW reservation must carry real paid-date coverage and next collection
  // together. A stored OP-02 intent may have the old due-date contract:
  // retain it for immutable recovery only, never allow a NEW legacy reserve.
  // Only stored unmarked intents use B1's former max(paymentDate, cycleDate).
  var paidWindow = intent.coverageIntent ? _finPaidDateCoverage(p.paymentDate) : _finLegacyPaidDateCoverage(p.paymentDate, intent.cycleDate);
  var newPolicy = paidWindow &&
      p.coverageStart === paidWindow.start && p.coverageEnd === paidWindow.end &&
      patch.nextBillingDate === paidWindow.next;
  if (intent.coverageIntent === 'advance') newPolicy = !!paidWindow && !!p.coverageStart && !!p.coverageEnd &&
      !_coveragePeriodError(p.coverageStart, p.coverageEnd) && p.coverageStart === _coverageDateISO(p.coverageStart) &&
      p.coverageEnd === _coverageDateISO(p.coverageEnd) && patch.nextBillingDate === _finDayAfter(p.coverageEnd);
  // 2026-12-03 (CHANGELOG-late-payment-coverage.md): an explicit period may start BEFORE the payment
  // date — a late payment for a period already under way is valid. A recorded period of the row being
  // settled stays pinned (_finPinPrior), and an overlap with an already-paid period is refused at
  // reserve (_finPaidCoverageOverlap).
  var legacyReplay = !!stored && !intent.coverageIntent && patch.nextBillingDate === _finNext(c, intent.cycleDate);
  if (!newPolicy && !legacyReplay) return 'renewal_period_changed';
  // The PAYMENT may not be dated in the future; the window itself may start
  // later than today when an early payment advances from its due cycle.
  if (!stored && (!paidWindow || p.paymentDate > _todayISODate())) return 'invalid_renewal_payment';
  if (intent.priorExpected && (intent.priorExpected.id !== p.id || intent.priorExpected.status === 'paid')) return 'invalid_renewal_payment';
  if (!patch.paymentDate || _coverageDateISO(patch.paymentDate) !== patch.paymentDate ||
      p.paymentDate !== patch.paymentDate || !isFinite(Number(patch.pricePerSession)) ||
      Number(patch.pricePerSession) <= 0 || String(Number(patch.pricePerSession)) !== patch.pricePerSession ||
      p.id !== (intent.coverageIntent ? (intent.priorExpected ? intent.priorExpected.id : _finCyclePaymentId(intent.clientId, intent.cycleDate)) : 'pay::' + intent.clientId + '::base::' + intent.cycleDate.slice(0, 7)) ||
      p.clientId !== intent.clientId || p.dueDate !== intent.cycleDate || p.status !== 'paid' ||
      p.billingType !== 'monthly' || p.amountDue !== patch.pricePerSession || p.amountPaid !== _finCashDue(intent) ||
      (p.bundleSize !== '' && p.bundleSize !== '0') || (p.sessionsUsed !== '' && p.sessionsUsed !== '0') ||
      // a renewal is a FULL receipt: it never carries an agreed balance date (2026-12-02)
      String(p.balanceDueDate == null ? '' : p.balanceDueDate).trim() !== '' ||
      _coveragePeriodError(p.coverageStart, p.coverageEnd)) return 'invalid_renewal_payment';
  if (_hasOwn(patch, 'sessionsPerWeek') !== _hasOwn(patch, 'packageChangeDate')) return 'invalid_renewal_package';
  if (_hasOwn(patch, 'sessionsPerWeek')) {
    var sessions, services = String(c.serviceType || '').split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    try { sessions = JSON.parse(patch.sessionsPerWeek); } catch (_) { return 'invalid_renewal_package'; }
    if (!sessions || Array.isArray(sessions) || typeof sessions !== 'object' || patch.packageChangeDate !== patch.paymentDate ||
        Object.keys(sessions).some(function (k) {
          if (k === '_units') return !sessions[k] || typeof sessions[k] !== 'object' || Array.isArray(sessions[k]) ||
            Object.keys(sessions[k]).some(function (s) { return services.indexOf(s) < 0 || SESSION_UNITS.indexOf(sessions[k][s]) < 0; });
          return services.indexOf(k) < 0 || typeof sessions[k] !== 'number' || !isFinite(sessions[k]) || sessions[k] < 0 || Math.floor(sessions[k]) !== sessions[k];
        })) return 'invalid_renewal_package';
  }
  return '';
}
function _getRenewalState(payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var id = String(payload.clientId || ''), journal = _finJournal();
    var active = journal.ops.filter(function (op) { return op.clientId === id && _finActive(op); });
    // Even if the client was manually deleted, its pending intent is discoverable.
    if (active.length) {
      if (JSON.parse(active[0].intent).kind) return { ok: false, error: 'extra_charge_pending' };
      var summary = _finSummary(active[0]);
      if (active[0].state === 'review') summary.review = _finReviewReadback(active[0]);
      return { ok: true, protocol: 1, operation: summary };
    }
    var c = _finClient(id).client;
    var cycle = _finDue(c), paymentId = _finCyclePaymentId(id, cycle), rows = _finPayments(paymentId, id, cycle, true);
    if (rows.length > 1) return { ok: false, error: 'renewal_duplicate_cycle' };
    if (rows.length && (String(rows[0].clientId) !== id || _coverageDateISO(rows[0].dueDate) !== cycle)) return { ok: false, error: 'renewal_cycle_requires_review' };
    // cycleSettled (2026-12-02): the stored cycle's row is already PAID — a renewal aimed at it can never be
    // recorded. The browser explains it and offers advancePaidCycle; null in every ordinary case.
    return { ok: true, protocol: 1, coveragePolicy: 'payment-date-v2', client: c, snapshot: _finSnapshot(c), cycleDate: cycle,
      paymentId: rows.length ? rows[0].id : paymentId, priorPayment: rows.length ? rows[0] : null,
      cycleSettled: _finSettledCycle(c, id) };
  } finally { lock.releaseLock(); }
}
function _reserveRenewal(payload) {
  var intent = _finIntent(payload), user = _requestUser(payload);
  delete intent.prior;  // only the source pins the prior row, under the lock
  var canonical = JSON.stringify(intent);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), same = journal.ops.filter(function (op) { return op.id === intent.opId; });
    if (same.length) {
      if (_finIntentWithoutPrior(same[0].intent) !== canonical) return { ok: false, error: 'operation_payload_mismatch' };
      return { ok: true, operation: _finSummary(same[0]) };
    }
    _finGuard([intent.clientId]);
    var c = _finClient(intent.clientId).client, p = intent.payment, patch = intent.patch;
    if (_finSnapshot(c) !== intent.snapshot) return { ok: false, error: 'renewal_snapshot_changed' };
    var invalid = _finIntentError(intent, c);
    if (invalid) return { ok: false, error: invalid };
    var priorError = _finPinPrior(intent, _finPayments(p.id, intent.clientId, intent.cycleDate, !!intent.coverageIntent));
    if (priorError) return { ok: false, error: priorError };
    if (intent.coverageIntent === 'advance') {
      var overlap = _finPaidCoverageOverlap(intent.clientId, p.coverageStart, p.coverageEnd, p.id);
      if (overlap) return { ok: false, error: 'renewal_coverage_overlap', overlap: overlap };
    }
    var creditError = _finCreditOffsetCheck(intent, p.id);
    if (creditError) return { ok: false, error: creditError };
    canonical = JSON.stringify(intent);
    var after = Object.assign({}, c, patch);
    _stampRow(after, user);
    var now = new Date().toISOString();
    var op = { id: intent.opId, clientId: intent.clientId, cycleDate: intent.cycleDate,
      paymentId: p.id, intent: canonical, state: 'prepared', before: _finSnapshot(c), after: _finSnapshot(after),
      createdAt: now, updatedAt: now, updatedBy: user, resolution: '' };
    if (!journal.sheet) journal.sheet = _ensureSheet('FinancialOps', FINANCIAL_OP_HEADERS);
    PropertiesService.getScriptProperties().setProperty('FINANCIAL_OPS_CREATED', '1');
    op.row = journal.sheet.getLastRow() + 1;
    _finWrite(journal, op, 'prepared', user);
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}
function _applyRenewal(payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), op = journal.ops.filter(function (r) { return r.id === String(payload.opId || ''); })[0];
    if (!op) return { ok: false, error: 'operation_not_found' };
    if (JSON.parse(op.intent).kind) return { ok: false, error: 'operation_kind_mismatch' };
    if (op.state === 'acknowledged' || op.state === 'cancelled' || op.state === 'reviewed' || op.state === 'review') return { ok: true, operation: _finSummary(op) };
    var user = _requestUser(payload), c;
    function review(why) { _finWrite(journal, op, 'review', user, why); return { ok: true, operation: _finSummary(op) }; }
    try { c = _finClient(op.clientId); } catch (_) { return review('client_missing_or_duplicate'); }
    var storedHeaders = JSON.parse(op.before).headers;
    var storedIntent = JSON.parse(op.intent);
    var current = _finSnapshot(c.client, storedHeaders), p = storedIntent.payment;
    var payments = _finPayments(op.paymentId, op.clientId, op.cycleDate, !!storedIntent.coverageIntent);
    if (op.state === 'prepared') {
      if (current !== op.before || _finPriorMismatch(storedIntent, payments)) return review('source_changed_before_apply');
      _finWrite(journal, op, 'client_writing', user);
      // One row, fixed expected stamp, no whole-sheet rewrite. Text-forced first.
      var beforeCells = JSON.parse(op.before).values, afterCells = JSON.parse(op.after).values;
      var clientValues = CLIENTS_HEADERS.map(function (h, i) {
        // A later append-only schema release must not invalidate this intent or
        // erase a new column. Its fields were not part of this renewal's patch.
        if (i >= storedHeaders.length || beforeCells[i] === afterCells[i]) return c.client[h] == null ? '' : c.client[h];
        if (h === 'pricePerSession') return Number(afterCells[i]);
        c.sheet.getRange(c.row, i + 1).setNumberFormat('@');
        return afterCells[i];
      });
      c.sheet.getRange(c.row, 1, 1, CLIENTS_HEADERS.length).setValues([clientValues]);
      _bumpDataVersion();
      current = _finSnapshot(_finClient(op.clientId).client, storedHeaders);
      if (current !== op.after) return review('client_write_mismatch');
      _finWrite(journal, op, 'client_done', user);
    } else if (op.state === 'client_writing') {
      if (current !== op.after) return review('client_write_uncertain');
      _bumpDataVersion();
      _finWrite(journal, op, 'client_done', user);
    }
    if (current !== op.after) return review('client_changed_after_apply');
    if (op.state === 'client_done') {
      if (_finPriorMismatch(storedIntent, payments)) return review('payment_appeared_before_apply');
      _finWrite(journal, op, 'payment_writing', user);
      var sh = _ensurePaymentsSheet(), row = sh.getLastRow() + 1;
      // B2: a pinned prior row is UPDATED in place (its own row, re-located by
      // id under the lock) instead of appending a duplicate id.
      if (storedIntent.prior) {
        var idIdxB2 = PAYMENTS_HEADERS.indexOf('id'), lastB2 = sh.getLastRow(), found = 0;
        if (lastB2 > 1) {
          var idsB2 = sh.getRange(2, idIdxB2 + 1, lastB2 - 1, 1).getValues();
          for (var rb = 0; rb < idsB2.length; rb++) if (String(idsB2[rb][0]) === p.id) { found = rb + 2; break; }
        }
        if (!found) return review('prior_payment_row_missing');
        row = found;
      }
      var numericPayment = ['amountDue', 'amountPaid', 'bundleSize', 'sessionsUsed'];
      var paymentValues = PAYMENTS_HEADERS.map(function (h, i) {
        if (numericPayment.indexOf(h) >= 0) return p[h] === '' ? '' : Number(p[h]);
        sh.getRange(row, i + 1).setNumberFormat('@');
        return p[h] == null ? '' : p[h];  // a stored intent may predate an appended column
      });
      sh.getRange(row, 1, 1, PAYMENTS_HEADERS.length).setValues([paymentValues]);
      payments = _finPayments(op.paymentId, op.clientId, op.cycleDate, !!storedIntent.coverageIntent);
    }
    if (payments.length !== 1 || JSON.stringify(_finRow(payments[0], PAYMENTS_HEADERS)) !== JSON.stringify(_finRow(p, PAYMENTS_HEADERS))) {
      return review('payment_write_uncertain_or_changed');
    }
    // the deduct credit this renewal took (2026-12-03): closed in the same locked step; idempotent on replay
    if (storedIntent.creditOffset && _finApplyCreditOffset(storedIntent, p, user)) return review('credit_offset_changed');
    if (op.state !== 'done') _finWrite(journal, op, 'done', user);
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}
// Manual review closes the reservation ONLY. It never fills missing payment
// data, rolls back a client or claims success. The signed-in editor must review
// a fresh readback and supply a reason; the exact observed state is retained.
function _finReviewReadback(op) {
  if (JSON.parse(op.intent).kind === 'extra_charge') return _extraReadback(op);
  var client = null, clientError = '';
  try { client = _finClient(op.clientId).client; } catch (err) { clientError = String(err); }
  var payments = _finPayments(op.paymentId, op.clientId, op.cycleDate, !!JSON.parse(op.intent).coverageIntent);
  var token = JSON.stringify({ client: client ? _finSnapshot(client) : null, clientError: clientError,
    payments: payments.map(function (p) { return _finRow(p, PAYMENTS_HEADERS); }) });
  return { token: token, clientExists: !!client, nextBillingDate: client ? _asISODate(client.nextBillingDate) : '',
    paymentCount: payments.length, payments: payments.map(function (p) {
      return { id: p.id, status: p.status, amountPaid: p.amountPaid, paymentDate: p.paymentDate };
    }) };
}
function _resolveRenewalReview(payload) {
  var user = _requestUser(payload), reason = String(payload.reason || '').trim();
  if (!user || reason.length < 10 || reason.length > 1000 || payload.acceptCurrent !== true) return { ok: false, error: 'manual_review_required' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), op = journal.ops.filter(function (r) { return r.id === String(payload.opId || ''); })[0];
    if (!op) return { ok: false, error: 'operation_not_found' };
    if (JSON.parse(op.intent).kind) return { ok: false, error: 'operation_kind_mismatch' };
    if (op.state === 'reviewed') return { ok: true, operation: _finSummary(op) };
    if (op.state !== 'review') return { ok: false, error: 'operation_not_in_review' };
    var readback = _finReviewReadback(op);
    if (payload.reviewToken !== readback.token || readback.token.length > 35000) return { ok: false, error: 'review_source_changed' };
    _finWrite(journal, op, 'reviewed', user, JSON.stringify({ reason: reason, acceptedState: JSON.parse(readback.token) }));
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}

function _finishRenewal(payload, cancel) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), op = journal.ops.filter(function (r) { return r.id === String(payload.opId || ''); })[0];
    if (!op) return { ok: false, error: 'operation_not_found' };
    if (JSON.parse(op.intent).kind) return { ok: false, error: 'operation_kind_mismatch' };
    var terminal = cancel ? 'cancelled' : 'acknowledged';
    if (op.state === terminal) return { ok: true, operation: _finSummary(op) };
    if (!_finActive(op) || op.state === 'review') return { ok: false, error: 'renewal_requires_review' };
    // A stale/mistyped acknowledgement must not demote safely recoverable work
    // to review. Only an actual source divergence changes a completed state.
    if (!cancel && op.state !== 'done') return { ok: false, error: 'renewal_not_complete' };
    var c = null;
    try { c = _finClient(op.clientId).client; } catch (_) { /* below: make the missing/duplicate client reviewable */ }
    var payments = _finPayments(op.paymentId, op.clientId, op.cycleDate, !!JSON.parse(op.intent).coverageIntent);
    var expected = cancel ? op.before : op.after;
    if (cancel && op.state !== 'prepared') return { ok: false, error: 'renewal_requires_review' };
    if ((cancel ? op.state !== 'prepared' || _finPriorMismatch(JSON.parse(op.intent), payments) : op.state !== 'done' || payments.length !== 1 ||
        JSON.stringify(_finRow(payments[0], PAYMENTS_HEADERS)) !== JSON.stringify(_finRow(JSON.parse(op.intent).payment, PAYMENTS_HEADERS))) ||
        !c || _finSnapshot(c, JSON.parse(op.before).headers) !== expected) {
      _finWrite(journal, op, 'review', _requestUser(payload), 'source_changed_before_' + terminal);
      return { ok: true, operation: _finSummary(op) };
    }
    _finWrite(journal, op, terminal, _requestUser(payload), cancel ? 'cancelled_before_effects' : 'completion_seen');
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}


/* ===== Package catalog, quotes and pricing requests (OP-PKG) ================
 *
 * A QUOTATION source only. Nothing here reads or writes Clients charges,
 * Payments, renewals, Credits, TherapistRates or payout math; `priced` means
 * "quoted/approved", never "paid", and attaching a request to a patient or
 * lead stores a reference on the request row only.
 *
 * TWO AUDIENCES, TWO BOUNDARIES (never mixed):
 *   Managers (Oren / Shahar, via the therapists Node + Apps Script) get ONLY
 *   price-free views, built field-by-field by the _pkgPublic* / _pkgSubmit* /
 *   _pkgStatus* builders below (an allowlist — never "copy the row and delete
 *   the price keys"). Their secrets are PACKAGE_CATALOG_SECRET (reads) and
 *   PACKAGE_REQUEST_SECRET (submissions); the proxy key unlocks neither.
 *   Vered (admin) actions need the Node proxy key AND a short-lived HMAC
 *   assertion minted by Node only after the server-verified CATALOG_ADMIN_PIN
 *   (see _pkgAdminAssertionOk) — a display name or browser flag grants nothing.
 *
 * MONEY: integer AGOROT everywhere (never floats, never whole shekels).
 * VAT: explicit basis ('inclusive' — the catalog prices include VAT, PDF p9)
 * and rate in basis points; net = round-half-up(gross * 10000 / (10000+bp))
 * in integer math, vat = gross - net.
 *
 * VERSIONS: PackageCatalog rows are append-only versions (id = key@vN). An
 * edit appends version N+1 with a new global `epoch` and flips the old row's
 * `active` cell; no price cell is ever overwritten. Every request stores an
 * immutable `quoteSnapshot` of the exact row/figures used, so a later catalog
 * edit can never change an existing quote.
 *
 * Both sheets are append-only-header (never reorder/remove a column).
 */
var PACKAGE_CATALOG_SHEET = 'PackageCatalog';
var PACKAGE_REQUESTS_SHEET = 'PackageRequests';
var PACKAGE_CATALOG_HEADERS = [
  'id', 'key', 'version', 'epoch', 'family', 'tier', 'unit',
  'sessions', 'sessionMinutes', 'allowedMonths',
  'pricePerSessionAgorot', 'priceTotalAgorot', 'monthlyPriceAgorot',
  'priceMinAgorot', 'priceMaxAgorot',
  'vatBasis', 'vatRateBp', 'active', 'sortOrder', 'sourceRef',
  'validFromIso', 'createdAtIso', 'createdBy'
];
var PACKAGE_REQUEST_HEADERS = [
  'id', 'payloadHash', 'status', 'revision', 'requesterKey',
  'patientName', 'patientPhone', 'packageKey', 'months',
  'catalogRowId', 'catalogEpoch', 'selectedMonthlyAgorot',
  'quoteSnapshot', 'adjustedTotalAgorot', 'adjustReason', 'adjustLog',
  'approvedTotalAgorot', 'approvedSnapshot', 'approvedAtIso', 'approvedBy',
  'attachedType', 'attachedId', 'attachedAtIso', 'attachedBy',
  'opLog', 'createdAtIso', 'updatedAt', 'updatedBy',
  // Offers CRM (2026-11-03, APPENDED): multi-item snapshot (a legacy row reads as ONE item from
  // packageKey/months/quoteSnapshot), offer validity, owner, notes, follow-up, the manual «sent»
  // confirmation and where the request was created. Older rows read '' for all of them.
  'items', 'validUntil', 'assignee', 'notes', 'followUpDate', 'sentAtIso', 'sentTo', 'decisionAtIso', 'createdFrom',
  // APPENDED 2026-12-03 (CHANGELOG-package-ready-to-charge.md): JSON [{ requestId, requesterKey, payloadHash, at }] —
  // a coordinator request from the therapists app for a package that already had an OPEN offer for the same
  // patient is LINKED here instead of creating a second row (one source of truth for price and status).
  'linkedRequests'
];
/* Columns Sheets would otherwise coerce (ISO timestamps -> Date, hex hashes ->
 * numbers). Forced to plain text next to PHONE/STAMP columns. */
var PACKAGE_TEXT_COLUMNS = {
  payloadHash: true, validFromIso: true, createdAtIso: true,
  approvedAtIso: true, attachedAtIso: true, allowedMonths: true,
  validUntil: true, followUpDate: true, sentAtIso: true, decisionAtIso: true, sentTo: true, linkedRequests: true
};
/* Offer (CRM) status keys — STABLE English, Hebrew at render time only. The stored `status`
 * column keeps its two legacy values and gains the CRM ones: pending ≙ draft, priced ≙
 * ready_to_send (mapped at READ time, rows are never rewritten); sent / awaiting_decision /
 * approved / rejected are written by adminSetPackageRequestStatus. `expired` is never stored:
 * it is computed at read time from validUntil. «approved» = the client accepted the offer —
 * NOT a charge, NOT a payment, NOT a renewal. */
var PACKAGE_CRM_STATUSES = ['draft', 'ready_to_send', 'sent', 'awaiting_decision', 'approved', 'rejected', 'expired', 'deleted'];
/* Soft delete (2026-11-04): a 'deleted' request stays in the sheet with its full trail but is hidden from the
 * admin list, the price-free summaries, the cards and «היום שלי». Delete / reset are ורד-only at BOTH layers
 * (lib/users.js OFFER_DELETE_USERS is the Node twin); nothing else about the row or any other sheet is touched. */
var PACKAGE_DELETE_USERS = ['ורד', 'סנדרה'];
/* Stable target refs of a package offer: an outpatient client id, a lead id, or a Dashboard admitted-roster
 * patient ('roster', ref = ContinuationLogic.patientRef: id:<dashboard id> | phone:05XXXXXXXX). */
var PACKAGE_ROSTER_REF_RE = /^(id:[A-Za-z0-9_-]{1,80}|phone:0\d{9})$/;
var PACKAGE_STATUS_TRANSITIONS = {
  priced: { sent: true, rejected: true, awaiting_decision: true },
  sent: { awaiting_decision: true, approved: true, rejected: true },
  awaiting_decision: { approved: true, rejected: true }
};
var PACKAGE_MAX_ITEMS = 12, PACKAGE_MAX_QTY = 20;
/* Who may depart from the catalog inside an offer (custom line / manual unit-price override), 2026-11-04.
 * `user` arrives from the Node proxy's signed session (never from a browser field) and Node already refuses
 * anyone else with 403 — this is the source's own fail-closed twin (lib/users.js PRICE_OVERRIDE_USERS). */
var PACKAGE_PRICE_OVERRIDE_USERS = ['ורד', 'סנדרה'];
/* Stable requester keys (Hebrew labels are render-time only, in the UI). */
var PACKAGE_REQUESTERS = { oren: true, shahar: true };
var PACKAGE_UNITS = { per_session_pack: true, flat: true, per_month: true, per_month_range: true };
var PACKAGE_MAX_AGOROT = 100000000;      // 1,000,000 ₪ sanity cap on any amount
var PACKAGE_VAT_RATE_BP_DEFAULT = 1800;  // 18% — ASSUMPTION, see docs/package-catalog.md
var PACKAGE_MANAGER_ACTIONS = { getPackageCatalogPublic: true, getPackageRequestStatus: true, createPackageRequest: true };
var PACKAGE_ADMIN_ACTIONS = {
  adminGetPackageCatalog: true, adminSeedPackageCatalog: true, adminSavePackageCatalogRow: true,
  adminQuotePackage: true, adminListPackageRequests: true, adminAdjustPackageRequest: true,
  adminApprovePackageRequest: true, adminAttachPackageRequest: true,
  adminCreatePackageRequest: true, adminSetPackageRequestStatus: true,
  adminDeletePackageRequest: true, adminResetPackageRequest: true
};
/* Price-FREE offer summaries for «היום שלי» / cards / מסלול המשך (GET, proxy secret, no assertion:
 * no amount, VAT, discount or price constant ever leaves this function). */
var PACKAGE_SUMMARY_ACTIONS = { getPackageOfferSummaries: true };
var PACKAGE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* Initial catalog = the supplied PDF "קטלוג שירותים איזון 2026" (version 2.0,
 * May 2026; every price includes VAT, p9). One row per option key; page
 * references are PDF page numbers. Rows added later by an owner decision are
 * APPENDED at the end and say so in their sourceRef. */
var PACKAGE_CATALOG_SEED = [
  { key: 'day_track_basic', family: 'day_track', tier: 'basic', unit: 'per_month', sessions: 0, sessionMinutes: 0, allowedMonths: '1', monthlyPriceAgorot: 1500000, sourceRef: 'PDF p3: מסלול בסיסי, 3 days/week, 15,000 ₪ per month' },
  { key: 'day_track_extended', family: 'day_track', tier: 'extended', unit: 'per_month', sessions: 0, sessionMinutes: 0, allowedMonths: '1', monthlyPriceAgorot: 1800000, sourceRef: 'PDF p3: מסלול מורחב, 5 days/week, 18,000 ₪ per month' },
  { key: 'emdr_core', family: 'emdr', tier: 'core', unit: 'per_session_pack', sessions: 4, sessionMinutes: 60, pricePerSessionAgorot: 85000, sourceRef: 'PDF p5: EMDR Core, 4 sessions, 3,400 ₪ total, 850 ₪ per session' },
  { key: 'emdr_standard', family: 'emdr', tier: 'standard', unit: 'per_session_pack', sessions: 8, sessionMinutes: 60, pricePerSessionAgorot: 85000, sourceRef: 'PDF p5: EMDR Standard, 8 sessions, 6,800 ₪ total' },
  { key: 'emdr_complex', family: 'emdr', tier: 'complex', unit: 'per_session_pack', sessions: 16, sessionMinutes: 60, pricePerSessionAgorot: 85000, sourceRef: 'PDF p5: EMDR Complex, 16 sessions, 13,600 ₪ total' },
  { key: 'emdr_single', family: 'emdr', tier: 'single', unit: 'per_session_pack', sessions: 1, sessionMinutes: 60, pricePerSessionAgorot: 85000, sourceRef: 'PDF p5: single EMDR session 850 ₪ (30-day conversion credit NOT modelled)' },
  { key: 'cbt_core', family: 'cbt', tier: 'core', unit: 'per_session_pack', sessions: 6, sessionMinutes: 50, pricePerSessionAgorot: 50000, sourceRef: 'PDF p6: CBT Core, 6 sessions, 3,000 ₪ total, 500 ₪ per session' },
  { key: 'cbt_standard', family: 'cbt', tier: 'standard', unit: 'per_session_pack', sessions: 12, sessionMinutes: 50, pricePerSessionAgorot: 50000, sourceRef: 'PDF p6: CBT Standard, 12 sessions, 6,000 ₪ total' },
  { key: 'cbt_complex', family: 'cbt', tier: 'complex', unit: 'per_session_pack', sessions: 20, sessionMinutes: 50, pricePerSessionAgorot: 50000, sourceRef: 'PDF p6: CBT Complex, 20 sessions, 10,000 ₪ total' },
  { key: 'cbt_single', family: 'cbt', tier: 'single', unit: 'per_session_pack', sessions: 1, sessionMinutes: 50, pricePerSessionAgorot: 50000, sourceRef: 'PDF p6: single CBT session 500 ₪ (30-day conversion credit NOT modelled)' },
  { key: 'emdr_cbt_combined', family: 'emdr_cbt', tier: 'combined', unit: 'flat', sessions: 12, sessionMinutes: 0, priceTotalAgorot: 850000, sourceRef: 'PDF p6: combined EMDR+CBT, 12 sessions, flat 8,500 ₪ (not 12 x a per-session rate)' },
  { key: 'continuation_monthly', family: 'continuation', tier: 'monthly', unit: 'per_month', sessions: 4, sessionMinutes: 50, allowedMonths: '1', monthlyPriceAgorot: 200000, sourceRef: 'PDF p7: טיפולי המשך, 4 sessions per month, 2,000 ₪ per month, month-to-month' },
  { key: 'psychiatric_consult', family: 'psychiatric', tier: 'consult', unit: 'per_session_pack', sessions: 1, sessionMinutes: 0, pricePerSessionAgorot: 90000, sourceRef: 'PDF p7: ייעוץ פסיכיאטרי 900 ₪ per meeting (distinct from the 1,100 ₪ מעקב פסיכיאטרי billing price)' },
  { key: 'psychiatric_diagnosis', family: 'psychiatric', tier: 'diagnosis', unit: 'flat', sessions: 1, sessionMinutes: 0, priceTotalAgorot: 250000, sourceRef: 'PDF p7: אבחון פסיכיאטרי, one-time 2,500 ₪ incl. written report (distinct from the 2,300 ₪ אינטייק billing price)' },
  { key: 'solo_housing', family: 'solo_housing', tier: 'range', unit: 'per_month_range', sessions: 0, sessionMinutes: 0, allowedMonths: '3', priceMinAgorot: 800000, priceMaxAgorot: 1000000, sourceRef: 'PDF p8: Solo, 8,000–10,000 ₪ per month, 3 months (extension by clinical judgment). Vered must select the monthly price' },
  /* 2026-11-16 (APPENDED — never insert above: sortOrder is the array position).
   * NOT in the PDF: Sandra confirmed that מעקב פסיכיאטרי (1,100 ₪) and אינטייק
   * (2,300 ₪) are services of their own, distinct from the PDF's ייעוץ (900 ₪)
   * and אבחון (2,500 ₪), and wants all four bookable as a one-time session. The
   * amounts equal the existing billing prices; ורד can change them like any row. */
  { key: 'psychiatric_followup', family: 'psychiatric', tier: 'followup', unit: 'per_session_pack', sessions: 1, sessionMinutes: 0, pricePerSessionAgorot: 110000, sourceRef: 'Owner decision 2026-11-16: מעקב פסיכיאטרי 1,100 ₪ per meeting (the billing price; not in the PDF)' },
  { key: 'psychiatric_intake', family: 'psychiatric', tier: 'intake', unit: 'flat', sessions: 1, sessionMinutes: 0, priceTotalAgorot: 230000, sourceRef: 'Owner decision 2026-11-16: אינטייק פסיכיאטרי, one-time 2,300 ₪ (the billing price; not in the PDF)' }
];

/* ---------- small pure helpers (mirrored by test/package-catalog.test.js) ---------- */
function _pkgInt(v) {
  if (v === '' || v === null || v === undefined) return 0;
  var n = Number(v);
  return (isFinite(n) && Math.floor(n) === n) ? n : 0;
}
function _pkgIsIntInRange(v, min, max) {
  return typeof v === 'number' && isFinite(v) && Math.floor(v) === v && v >= min && v <= max;
}
function _pkgBytesToHex(bytes) {
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] & 0xff;
    out += (b < 16 ? '0' : '') + b.toString(16);
  }
  return out;
}
function _pkgSha256Hex(text) {
  return _pkgBytesToHex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}
function _pkgHmacHex(key, message) {
  return _pkgBytesToHex(Utilities.computeHmacSha256Signature(message, key));
}
/* Key-sorted, whitespace-free JSON. lib/catalog-admin.js canonicalJson() is the
 * byte-identical Node twin (a test signs in Node and verifies here). */
function _pkgCanonicalJson(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
  if (Array.isArray(v)) return '[' + v.map(_pkgCanonicalJson).join(',') + ']';
  var keys = Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort();
  return '{' + keys.map(function (k) { return JSON.stringify(k) + ':' + _pkgCanonicalJson(v[k]); }).join(',') + '}';
}
function _pkgConstEq(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function _pkgText(v, maxLen) {
  var s = _sanitizeLeadText(v, maxLen);
  // A leading = + - @ would be parsed as a formula by Sheets.
  return s.replace(/^[=+\-@\s]+/, '');
}
function _pkgParseMonths(csv) {
  var out = [];
  String(csv == null ? '' : csv).split(',').forEach(function (p) {
    var n = Number(String(p).trim());
    if (isFinite(n) && Math.floor(n) === n && n >= 1 && n <= 24 && out.indexOf(n) < 0) out.push(n);
  });
  return out.sort(function (a, b) { return a - b; });
}
function _pkgNow() { return new Date().toISOString(); }
function _pkgUnitOk(u) { return Object.prototype.hasOwnProperty.call(PACKAGE_UNITS, u); }

/* Net/VAT split of a VAT-INCLUSIVE gross amount, integer math, round half up. */
function _pkgSplitVat(grossAgorot, vatRateBp) {
  var denom = 10000 + vatRateBp;
  var net = Math.floor((grossAgorot * 10000 + Math.floor(denom / 2)) / denom);
  return { netAgorot: net, vatAgorot: grossAgorot - net };
}

/* Deterministic quote from ONE catalog row. Never trusts a client amount.
 * Returns { ok:true, ... } or { ok:false, error:<fixed code> }. For a range
 * row without a selection: ok:true, needsSelection:true, grossAgorot:null. */
function _pkgComputeQuote(row, months, selectedMonthlyAgorot) {
  if (!row || !_pkgUnitOk(String(row.unit))) return { ok: false, error: 'invalid_package' };
  if (String(row.vatBasis) !== 'inclusive') return { ok: false, error: 'unsupported_vat_basis' };
  var vatBp = _pkgInt(row.vatRateBp);
  if (!_pkgIsIntInRange(vatBp, 0, 5000)) return { ok: false, error: 'invalid_package' };
  var unit = String(row.unit);
  var allowed = _pkgParseMonths(row.allowedMonths);
  var q = { ok: true, unit: unit, sessions: _pkgInt(row.sessions), months: 0, monthlyAgorot: null,
    commitmentMonths: null, grossAgorot: null, netAgorot: null, vatAgorot: null,
    vatBasis: 'inclusive', vatRateBp: vatBp, needsSelection: false };
  var gross = null;
  if (unit === 'per_session_pack') {
    if (months) return { ok: false, error: 'invalid_months' };
    var pps = _pkgInt(row.pricePerSessionAgorot);
    if (!_pkgIsIntInRange(q.sessions, 1, 200) || !_pkgIsIntInRange(pps, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };
    gross = q.sessions * pps;
  } else if (unit === 'flat') {
    if (months) return { ok: false, error: 'invalid_months' };
    gross = _pkgInt(row.priceTotalAgorot);
    if (!_pkgIsIntInRange(gross, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };   // a flat package is never free
  } else {
    if (!_pkgIsIntInRange(months, 1, 24) || allowed.indexOf(months) < 0) return { ok: false, error: 'invalid_months' };
    q.months = months; q.commitmentMonths = months;
    if (unit === 'per_month') {
      q.monthlyAgorot = _pkgInt(row.monthlyPriceAgorot);
      if (!_pkgIsIntInRange(q.monthlyAgorot, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };
      gross = q.monthlyAgorot * months;
    } else {
      var lo = _pkgInt(row.priceMinAgorot), hi = _pkgInt(row.priceMaxAgorot);
      if (!_pkgIsIntInRange(lo, 1, PACKAGE_MAX_AGOROT) || !_pkgIsIntInRange(hi, lo, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };
      if (selectedMonthlyAgorot === null || selectedMonthlyAgorot === undefined || selectedMonthlyAgorot === '') {
        q.needsSelection = true;   // never silently pick min/midpoint
        return q;
      }
      if (!_pkgIsIntInRange(selectedMonthlyAgorot, lo, hi)) return { ok: false, error: 'selection_out_of_range' };
      q.monthlyAgorot = selectedMonthlyAgorot;
      gross = selectedMonthlyAgorot * months;
    }
  }
  if (!_pkgIsIntInRange(gross, 0, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };
  var split = _pkgSplitVat(gross, vatBp);
  q.grossAgorot = gross; q.netAgorot = split.netAgorot; q.vatAgorot = split.vatAgorot;
  return q;
}

/* ---------- storage ---------- */
function _pkgCatalogSheet() { return _ensureSheet(PACKAGE_CATALOG_SHEET, PACKAGE_CATALOG_HEADERS); }
function _pkgRequestSheet() { return _ensureSheet(PACKAGE_REQUESTS_SHEET, PACKAGE_REQUEST_HEADERS); }
function _pkgRowToCells(headers, obj) {
  return headers.map(function (h) { return obj[h] === undefined || obj[h] === null ? '' : obj[h]; });
}
function _pkgIsActive(r) { return String(r.active) === '1' || r.active === true || String(r.active).toLowerCase() === 'true'; }
function _pkgActiveRows(rows) {
  var out = [];
  rows.forEach(function (r) { if (_pkgIsActive(r)) out.push(r); });
  out.sort(function (a, b) { return _pkgInt(a.sortOrder) - _pkgInt(b.sortOrder); });
  return out;
}
function _pkgMaxEpoch(rows) {
  var m = 0;
  rows.forEach(function (r) { var e = _pkgInt(r.epoch); if (e > m) m = e; });
  return m;
}
function _pkgFindRowById(rows, id) {
  for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return rows[i];
  return null;
}
function _pkgActiveRowByKey(rows, key) {
  for (var i = 0; i < rows.length; i++) if (String(rows[i].key) === String(key) && _pkgIsActive(rows[i])) return rows[i];
  return null;
}
function _pkgLock(ms) {
  var lock = LockService.getScriptLock();
  try { lock.waitLock(ms); } catch (e) { return null; }
  if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) {
    lock.releaseLock();
    return null;
  }
  return lock;
}
function _pkgUnlock(lock) { try { if (lock) lock.releaseLock(); } catch (_) {} }

/* ---------- MANAGER boundary: explicit safe response builders ---------- */
function _pkgPublicItem(r) {
  return {
    key: String(r.key),
    family: String(r.family),
    tier: String(r.tier),
    unit: String(r.unit),
    sessions: _pkgInt(r.sessions),
    sessionMinutes: _pkgInt(r.sessionMinutes),
    allowedMonths: _pkgParseMonths(r.allowedMonths),
    needsPricing: String(r.unit) === 'per_month_range',
    sortOrder: _pkgInt(r.sortOrder),
    // 2026-12-03 (CHANGELOG-package-ready-to-charge.md): Sandra decided the coordinators may see prices.
    // ADDITIVE fields (an older therapists allowlist simply ignores them). Integer agorot, VAT included.
    priceAgorot: _pkgPublicPrice(r).priceAgorot,
    monthlyPriceAgorot: _pkgPublicPrice(r).monthlyPriceAgorot,
    priceMinAgorot: _pkgPublicPrice(r).priceMinAgorot,
    priceMaxAgorot: _pkgPublicPrice(r).priceMaxAgorot,
    vatIncluded: true
  };
}
/* The catalog price a coordinator sees, computed by the SAME _pkgComputeQuote that prices a request:
 * a pack / flat row -> its total; a monthly row -> the monthly price (the total depends on the months
 * chosen); a range row -> its monthly min / max (Vered picks the price). null when the row is unusable. */
function _pkgPublicPrice(r) {
  var unit = String(r.unit), out = { priceAgorot: null, monthlyPriceAgorot: null, priceMinAgorot: null, priceMaxAgorot: null };
  if (String(r.vatBasis) !== 'inclusive') return out;
  if (unit === 'per_session_pack' || unit === 'flat') {
    var q = _pkgComputeQuote(r, 0, null);
    if (q.ok && !q.needsSelection) out.priceAgorot = q.grossAgorot;
  } else if (unit === 'per_month') {
    var m = _pkgInt(r.monthlyPriceAgorot);
    if (_pkgIsIntInRange(m, 1, PACKAGE_MAX_AGOROT)) out.monthlyPriceAgorot = m;
  } else if (unit === 'per_month_range') {
    var lo = _pkgInt(r.priceMinAgorot), hi = _pkgInt(r.priceMaxAgorot);
    if (_pkgIsIntInRange(lo, 1, PACKAGE_MAX_AGOROT) && _pkgIsIntInRange(hi, lo, PACKAGE_MAX_AGOROT)) { out.priceMinAgorot = lo; out.priceMaxAgorot = hi; }
  }
  return out;
}
/* Manager-visible status (price-free). The 03-Nov offers CRM now persists
 * sent/awaiting_decision/approved/rejected as distinct stages. Before this
 * adapter, EVERY post-pricing status except literal 'priced' was incorrectly
 * returned to the requesting coordinator as 'pending'. Preserve the old
 * pending/priced wire values for legacy clients, allow only known states,
 * and never project a price, note, phone or unauthorized requester's row. */
function _pkgManagerStatusView(req) {
  var stored = String(req && req.status || '');
  if (stored === 'priced' || stored === 'ready_to_send') return 'priced';
  if (stored === 'pending' || stored === 'draft') return 'pending';
  return ['sent', 'awaiting_decision', 'approved', 'rejected', 'expired'].indexOf(stored) >= 0 ? stored : 'pending';
}
/* The price of a request once it is ready to charge (approved total, integer agorot, VAT included), else
 * null. 2026-12-03: coordinators may see prices — ADDITIVE field on the manager views. */
function _pkgManagerTotal(req) {
  if (_pkgManagerStatusView(req) === 'pending' || req.approvedTotalAgorot === '' || req.approvedTotalAgorot === null || req.approvedTotalAgorot === undefined) return null;
  var t = _pkgInt(req.approvedTotalAgorot);
  return _pkgIsIntInRange(t, 0, PACKAGE_MAX_AGOROT) ? t : null;
}
function _pkgSubmitView(req, duplicate, linked) {
  var out = { ok: true, requestId: String(req.id), status: _pkgManagerStatusView(req), duplicate: duplicate === true, totalAgorot: _pkgManagerTotal(req) };
  if (linked) out.linked = true;   // an OPEN offer for this patient + package already existed: this request joined it
  return out;
}
function _pkgStatusItem(req) {
  return {
    requestId: String(req.id),
    status: _pkgManagerStatusView(req),
    packageKey: String(req.packageKey),
    months: _pkgInt(req.months),
    createdAt: String(req.createdAtIso),
    totalAgorot: _pkgManagerTotal(req),
    createdFrom: String(req.createdFrom || 'manager') === 'outpatient' ? 'outpatient' : 'manager'
  };
}
function _pkgLinksOf(req) {
  var links = [];
  try { links = req && req.linkedRequests ? JSON.parse(req.linkedRequests) : []; } catch (_) { links = []; }
  return Array.isArray(links) ? links.filter(function (l) { return l && typeof l === 'object'; }) : [];
}
/* OPEN = an offer that can still be charged or decided: pending / priced / sent / awaiting_decision, not
 * deleted, not rejected / approved, and not expired by its validity date. */
function _pkgIsOpen(req) {
  return ['draft', 'ready_to_send', 'sent', 'awaiting_decision'].indexOf(_pkgCrmStatus(req)) >= 0;
}
function _pkgNameKey(v) { return String(v == null ? '' : v).replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/\s+/g, ' ').trim(); }
/* The OPEN request for the same patient and exactly this ONE catalog package (and months), from either
 * app, or null. Same patient = same valid phone; when neither side has a phone, the same name. */
function _pkgOpenTwin(rows, phone, name, packageKey, months, exceptId) {
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.id) === String(exceptId) || !_pkgIsOpen(r)) continue;
    var rp = _recoverPhone(r.patientPhone);
    var same = phone ? rp === phone : (!rp && _pkgNameKey(r.patientName) === _pkgNameKey(name) && _pkgNameKey(name).length >= 2);
    if (!same) continue;
    var items = _pkgItemsOf(r);
    if (items.length !== 1) continue;
    var it = items[0] || {};
    if (it.custom || String(it.packageKey) !== packageKey || _pkgInt(it.months) !== _pkgInt(months) || (it.qty !== undefined && _pkgInt(it.qty) !== 1)) continue;
    return r;
  }
  return null;
}

function _pkgConfigSecretOk(key, expected) {
  var props = PropertiesService.getScriptProperties();
  if (typeof expected !== 'string' || expected.trim().length < 32) return false;
  var others = ['PACKAGE_CATALOG_SECRET', 'PACKAGE_REQUEST_SECRET', 'OUTPATIENT_PROXY_SECRET', 'CATALOG_ADMIN_ASSERTION_SECRET'];
  for (var i = 0; i < others.length; i++) {
    if (others[i] === key) continue;
    var v = props.getProperty(others[i]);
    if (v && v === expected) return false;      // each secret must be distinct
  }
  return true;
}

function _pkgPublicCatalog() {
  try {
    var rows = _readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS);
    return { ok: true, catalogEpoch: _pkgMaxEpoch(rows), items: _pkgActiveRows(rows).map(_pkgPublicItem) };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgManagerStatus(params) {
  try {
    var requester = String(params && params.requesterKey != null ? params.requesterKey : '');
    if (!PACKAGE_REQUESTERS.hasOwnProperty(requester)) return { ok: false, error: 'invalid_requester' };
    var wanted = String(params && params.requestId != null ? params.requestId : '');
    if (wanted && !PACKAGE_UUID_RE.test(wanted)) return { ok: false, error: 'invalid_request_id' };
    var rows = _readAll(_pkgRequestSheet(), PACKAGE_REQUEST_HEADERS);
    var mine = rows.filter(function (r) {
      if (String(r.status) === 'deleted' && String(r.requesterKey) !== requester) return false;
      var links = _pkgLinksOf(r).filter(function (l) { return String(l.requesterKey) === requester; });
      if (String(r.requesterKey) !== requester && !links.length) return false;
      return !wanted || String(r.id) === wanted || links.some(function (l) { return String(l.requestId) === wanted; });
    });
    mine.sort(function (a, b) { return String(b.createdAtIso) < String(a.createdAtIso) ? -1 : 1; });
    return { ok: true, items: mine.slice(0, 50).map(_pkgStatusItem) };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgCreateRequest(payload) {
  try {
    var p = payload || {};
    var requestId = String(p.requestId == null ? '' : p.requestId).toLowerCase();
    if (!PACKAGE_UUID_RE.test(requestId)) return { ok: false, error: 'invalid_request_id' };
    var requester = String(p.requesterKey == null ? '' : p.requesterKey);
    if (!PACKAGE_REQUESTERS.hasOwnProperty(requester)) return { ok: false, error: 'invalid_requester' };
    var name = _pkgText(p.patientName, 120);
    if (name.length < 2) return { ok: false, error: 'invalid_patient' };
    var phone = _recoverPhone(p.patientPhone);
    if (phone && !/^0\d{9}$/.test(phone)) return { ok: false, error: 'invalid_phone' };
    var packageKey = String(p.packageKey == null ? '' : p.packageKey);
    if (!/^[a-z][a-z0-9_]{2,40}$/.test(packageKey)) return { ok: false, error: 'invalid_package' };
    var months = p.months === undefined || p.months === null || p.months === '' ? 0 : p.months;
    if (typeof months !== 'number') return { ok: false, error: 'invalid_months' };
    var epoch = p.catalogEpoch;
    if (!_pkgIsIntInRange(epoch, 1, 1000000)) return { ok: false, error: 'stale_catalog' };

    var canonical = {
      requesterKey: requester, patientName: name, patientPhone: phone,
      packageKey: packageKey, months: months, catalogEpoch: epoch
    };
    var hash = _pkgSha256Hex(_pkgCanonicalJson(canonical));

    var lock = _pkgLock(10000);
    if (!lock) return { ok: false, error: 'busy' };
    try {
      var reqSh = _pkgRequestSheet();
      var allRows = _readAll(reqSh, PACKAGE_REQUEST_HEADERS);
      var existing = _pkgFindRowById(allRows, requestId);
      if (existing) {
        // Same id + same payload -> the existing safe result (any time later).
        // Same id + different payload -> rejected.
        if (_pkgConstEq(existing.payloadHash, hash)) return _pkgSubmitView(existing, true);
        return { ok: false, error: 'request_id_conflict' };
      }
      // A retry of a request that was LINKED to an existing offer: the same safe answer, no new row.
      for (var li = 0; li < allRows.length; li++) {
        var hit = _pkgLinksOf(allRows[li]).filter(function (l) { return String(l.requestId) === requestId; })[0];
        if (!hit) continue;
        if (String(hit.requesterKey) === requester && _pkgConstEq(hit.payloadHash, hash)) return _pkgSubmitView(allRows[li], true, true);
        return { ok: false, error: 'request_id_conflict' };
      }
      var cat = _readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS);
      if (_pkgMaxEpoch(cat) !== epoch) return { ok: false, error: 'stale_catalog' };
      var row = _pkgActiveRowByKey(cat, packageKey);
      if (!row) return { ok: false, error: 'invalid_package' };
      var q = _pkgComputeQuote(row, months, null);
      if (!q.ok) return { ok: false, error: q.error };
      var now = _pkgNow();
      // ONE source of truth (2026-12-03): an OPEN offer for the same patient and package — entered in
      // either app — is joined, never duplicated. Only the link is written (one cell).
      var twin = _pkgOpenTwin(allRows, phone, name, packageKey, months, '');
      if (twin) {
        var links = _pkgLinksOf(twin);
        links.push({ requestId: requestId, requesterKey: requester, payloadHash: hash, at: now });
        var rowNum = allRows.indexOf(twin) + 2;
        reqSh.getRange(rowNum, PACKAGE_REQUEST_HEADERS.indexOf('linkedRequests') + 1).setNumberFormat('@').setValue(JSON.stringify(links.slice(-20)));
        twin.linkedRequests = JSON.stringify(links.slice(-20));
        return _pkgSubmitView(twin, true, true);
      }
      // READY TO CHARGE (2026-12-03): a package composed by a coordinator is priced at the catalog price on
      // arrival — no pricing round trip. Only a range row (Solo housing) still needs Vered's choice.
      var snapshot = _pkgSnapshot(row, q, now), auto = !q.needsSelection;
      var approved = '';
      if (auto) {
        var final = {};
        Object.keys(snapshot).forEach(function (k) { final[k] = snapshot[k]; });
        final.adjusted = false; final.pricedBy = 'catalog';
        final.finalGrossAgorot = q.grossAgorot; final.finalNetAgorot = q.netAgorot; final.finalVatAgorot = q.vatAgorot;
        final.approvedAtIso = now;
        approved = JSON.stringify(final);
      }
      var rec = {
        id: requestId, payloadHash: hash, status: auto ? 'priced' : 'pending', revision: 1,
        requesterKey: requester, patientName: name, patientPhone: phone,
        packageKey: packageKey, months: months, catalogRowId: String(row.id), catalogEpoch: epoch,
        selectedMonthlyAgorot: '', quoteSnapshot: JSON.stringify(snapshot),
        adjustedTotalAgorot: '', adjustReason: '', adjustLog: '[]',
        approvedTotalAgorot: auto ? q.grossAgorot : '', approvedSnapshot: approved, approvedAtIso: auto ? now : '', approvedBy: auto ? 'catalog' : '',
        attachedType: '', attachedId: '', attachedAtIso: '', attachedBy: '',
        opLog: '[]', createdAtIso: now, updatedAt: now, updatedBy: requester,
        createdFrom: 'manager', linkedRequests: ''
      };
      reqSh.appendRow(_pkgRowToCells(PACKAGE_REQUEST_HEADERS, rec));
      return _pkgSubmitView(rec, false);
    } finally { _pkgUnlock(lock); }
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgSnapshot(row, q, atIso) {
  return {
    rowId: String(row.id), key: String(row.key), version: _pkgInt(row.version), epoch: _pkgInt(row.epoch),
    family: String(row.family), tier: String(row.tier), unit: q.unit, sessions: q.sessions,
    months: q.months, monthlyAgorot: q.monthlyAgorot, commitmentMonths: q.commitmentMonths,
    grossAgorot: q.grossAgorot, netAgorot: q.netAgorot, vatAgorot: q.vatAgorot,
    vatBasis: q.vatBasis, vatRateBp: q.vatRateBp, needsSelection: q.needsSelection, computedAtIso: atIso
  };
}

/* ---------- ADMIN boundary ---------- */
/* Short-lived HMAC assertion minted by Node ONLY after the server-verified
 * CATALOG_ADMIN_PIN. Bound to the action, an expiry (<=300 s ahead), a nonce
 * and a hash of the whole request body (so the actor/fields cannot be swapped
 * in transit). Fail-closed: missing/short/duplicated secret => reject. */
function _pkgAdminAssertionOk(action, payload) {
  var props = PropertiesService.getScriptProperties();
  var secret = props.getProperty('CATALOG_ADMIN_ASSERTION_SECRET');
  if (!_pkgConfigSecretOk('CATALOG_ADMIN_ASSERTION_SECRET', secret)) return false;
  var a = payload && payload.adminAssertion;
  if (typeof a !== 'string') return false;
  var parts = a.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  if (!/^\d{9,12}$/.test(parts[1]) || !/^[A-Za-z0-9_-]{8,64}$/.test(parts[2]) || !/^[0-9a-f]{64}$/.test(parts[3])) return false;
  var exp = Number(parts[1]);
  var now = Math.floor(Date.now() / 1000);
  if (now > exp || exp - now > 300) return false;
  var body = {};
  Object.keys(payload).forEach(function (k) {
    if (k !== 'proxySecret' && k !== 'adminAssertion' && k !== 'secret' && k !== 'action') body[k] = payload[k];
  });
  var message = 'pkgadmin.v1|' + action + '|' + parts[1] + '|' + parts[2] + '|' + _pkgSha256Hex(_pkgCanonicalJson(body));
  return _pkgConstEq(_pkgHmacHex(secret, message), parts[3]);
}

function _pkgAdminItem(r) {
  var qs = null, as = null, log = [];
  try { qs = r.quoteSnapshot ? JSON.parse(r.quoteSnapshot) : null; } catch (_) {}
  try { as = r.approvedSnapshot ? JSON.parse(r.approvedSnapshot) : null; } catch (_) {}
  try { log = r.adjustLog ? JSON.parse(r.adjustLog) : []; } catch (_) {}
  var adjusted = r.adjustedTotalAgorot === '' ? null : _pkgInt(r.adjustedTotalAgorot);
  var gross = qs && qs.grossAgorot !== null && qs.grossAgorot !== undefined ? qs.grossAgorot : null;
  return {
    id: String(r.id), status: String(r.status), revision: _pkgInt(r.revision),
    requesterKey: String(r.requesterKey), patientName: String(r.patientName), patientPhone: String(r.patientPhone),
    packageKey: String(r.packageKey), months: _pkgInt(r.months), catalogEpoch: _pkgInt(r.catalogEpoch),
    quote: qs, needsSelection: !!(qs && qs.needsSelection),
    selectedMonthlyAgorot: r.selectedMonthlyAgorot === '' ? null : _pkgInt(r.selectedMonthlyAgorot),
    adjustedTotalAgorot: adjusted, adjustReason: String(r.adjustReason || ''), adjustLog: log,
    effectiveTotalAgorot: adjusted !== null ? adjusted : gross,
    approvedTotalAgorot: r.approvedTotalAgorot === '' ? null : _pkgInt(r.approvedTotalAgorot),
    approved: as, approvedAt: String(r.approvedAtIso || ''), approvedBy: String(r.approvedBy || ''),
    attachedType: String(r.attachedType || ''), attachedId: String(r.attachedId || ''),
    attachedAt: String(r.attachedAtIso || ''), createdAt: String(r.createdAtIso || ''),
    items: _pkgItemsOf(r), validUntil: String(r.validUntil || ''), assignee: String(r.assignee || ''),
    notes: String(r.notes || ''), followUpDate: String(r.followUpDate || ''), sentAt: String(r.sentAtIso || ''),
    sentTo: String(r.sentTo || ''), decisionAt: String(r.decisionAtIso || ''), createdFrom: String(r.createdFrom || 'manager'),
    crmStatus: _pkgCrmStatus(r)
  };
}
/* Stored status -> CRM key, with «expired» computed at read time from the offer validity. */
function _pkgCrmStatus(r) {
  var st = String(r.status || '');
  var crm = st === 'pending' ? 'draft' : st === 'priced' ? 'ready_to_send' : (PACKAGE_CRM_STATUSES.indexOf(st) >= 0 ? st : 'draft');
  var vu = String(r.validUntil || '');
  if (vu && /^\d{4}-\d{2}-\d{2}$/.test(vu) && vu < _crmToday() && ['draft', 'ready_to_send', 'sent', 'awaiting_decision'].indexOf(crm) >= 0) return 'expired';
  return crm;
}
/* The items of a request: the appended JSON snapshot, or ONE item built from the legacy columns. */
function _pkgItemsOf(r) {
  var items = null;
  try { items = r.items ? JSON.parse(r.items) : null; } catch (_) { items = null; }
  if (Array.isArray(items)) return items; // '[]' after «איפוס» is really empty; only a BLANK cell is a legacy row
  var qs = null; try { qs = r.quoteSnapshot ? JSON.parse(r.quoteSnapshot) : null; } catch (_) {}
  return [{ packageKey: String(r.packageKey || ''), months: _pkgInt(r.months), qty: 1, family: qs ? qs.family : '', tier: qs ? qs.tier : '', unit: qs ? qs.unit : '',
    selectedMonthlyAgorot: r.selectedMonthlyAgorot === '' || r.selectedMonthlyAgorot === undefined ? null : _pkgInt(r.selectedMonthlyAgorot),
    lineGrossAgorot: qs && qs.grossAgorot !== null && qs.grossAgorot !== undefined ? qs.grossAgorot : null }];
}
/* Price-free summary (no amounts anywhere). */
function _pkgOfferSummary(r) {
  return {
    id: String(r.id), status: String(r.status), crmStatus: _pkgCrmStatus(r), requesterKey: String(r.requesterKey),
    patientName: String(r.patientName), attachedType: String(r.attachedType || ''), attachedId: String(r.attachedId || ''),
    validUntil: String(r.validUntil || ''), followUpDate: String(r.followUpDate || ''), assignee: String(r.assignee || ''),
    sentAt: String(r.sentAtIso || ''), sentTo: String(r.sentTo || '') ? 'set' : '', createdAt: String(r.createdAtIso || ''), createdFrom: String(r.createdFrom || 'manager'),
    itemCount: _pkgItemsOf(r).length
  };
}
function _pkgOfferSummaries() {
  try {
    // read-only: never creates or re-heads the sheet (a boot-time read must have no schema side effect)
    var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(PACKAGE_REQUESTS_SHEET);
    var rows = (sh ? _readAll(sh, PACKAGE_REQUEST_HEADERS) : []).filter(function (r) { return String(r.status) !== 'deleted'; });
    rows.sort(function (a, b) { return String(b.createdAtIso) < String(a.createdAtIso) ? -1 : 1; });
    return { ok: true, offers: rows.slice(0, 500).map(_pkgOfferSummary) };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}
function _pkgAdminCatalogItem(r) {
  return {
    id: String(r.id), key: String(r.key), version: _pkgInt(r.version), epoch: _pkgInt(r.epoch),
    family: String(r.family), tier: String(r.tier), unit: String(r.unit),
    sessions: _pkgInt(r.sessions), sessionMinutes: _pkgInt(r.sessionMinutes),
    allowedMonths: _pkgParseMonths(r.allowedMonths),
    pricePerSessionAgorot: _pkgInt(r.pricePerSessionAgorot), priceTotalAgorot: _pkgInt(r.priceTotalAgorot),
    monthlyPriceAgorot: _pkgInt(r.monthlyPriceAgorot), priceMinAgorot: _pkgInt(r.priceMinAgorot),
    priceMaxAgorot: _pkgInt(r.priceMaxAgorot), vatBasis: String(r.vatBasis), vatRateBp: _pkgInt(r.vatRateBp),
    active: _pkgIsActive(r), sortOrder: _pkgInt(r.sortOrder), sourceRef: String(r.sourceRef || ''),
    createdAt: String(r.createdAtIso || ''), createdBy: String(r.createdBy || '')
  };
}

function _pkgAdminGetCatalog() {
  try {
    var rows = _readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS);
    return { ok: true, catalogEpoch: _pkgMaxEpoch(rows), items: rows.map(_pkgAdminCatalogItem),
      missingSeedKeys: rows.length ? _pkgMissingSeedKeys(rows) : [] };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

/* Seed keys that have NO catalog row at all (any version, active or not). A key
 * ורד deactivated or re-priced is therefore never re-added or overwritten. */
function _pkgMissingSeedKeys(rows) {
  var have = {};
  rows.forEach(function (r) { have[String(r.key)] = true; });
  var out = [];
  PACKAGE_CATALOG_SEED.forEach(function (s) { if (!_hasOwn(have, s.key)) out.push(s.key); });
  return out;
}

/* Catalog import. Idempotent and ADD-ONLY:
 *   - empty catalog → every seed row (epoch 1), as before;
 *   - a seeded catalog → only the seed keys that have no row yet (services added
 *     to the seed after the first import), under ONE new epoch so a browser
 *     holding the older catalog is told it is stale. Existing rows, prices and
 *     versions are never touched;
 *   - nothing missing → 'already_seeded' (unchanged answer). */
function _pkgAdminSeed(payload) {
  try {
    var lock = _pkgLock(10000);
    if (!lock) return { ok: false, error: 'busy' };
    try {
      var sh = _pkgCatalogSheet();
      var rows = _readAll(sh, PACKAGE_CATALOG_HEADERS);
      var missing = rows.length ? _pkgMissingSeedKeys(rows) : null;
      if (missing && !missing.length) return { ok: false, error: 'already_seeded' };
      var epoch = rows.length ? _pkgMaxEpoch(rows) + 1 : 1;
      var now = _pkgNow(), by = _requestUser(payload) || 'catalog-admin', added = [];
      PACKAGE_CATALOG_SEED.forEach(function (s, i) {
        if (missing && missing.indexOf(s.key) < 0) return;
        var rec = {
          id: s.key + '@v1', key: s.key, version: 1, epoch: epoch, family: s.family, tier: s.tier, unit: s.unit,
          sessions: s.sessions || 0, sessionMinutes: s.sessionMinutes || 0, allowedMonths: s.allowedMonths || '',
          pricePerSessionAgorot: s.pricePerSessionAgorot || '', priceTotalAgorot: s.priceTotalAgorot || '',
          monthlyPriceAgorot: s.monthlyPriceAgorot || '', priceMinAgorot: s.priceMinAgorot || '',
          priceMaxAgorot: s.priceMaxAgorot || '', vatBasis: 'inclusive', vatRateBp: PACKAGE_VAT_RATE_BP_DEFAULT,
          active: 1, sortOrder: (i + 1) * 10, sourceRef: s.sourceRef, validFromIso: now, createdAtIso: now, createdBy: by
        };
        sh.appendRow(_pkgRowToCells(PACKAGE_CATALOG_HEADERS, rec));
        added.push(s.key);
      });
      return { ok: true, seeded: added.length, added: added };
    } finally { _pkgUnlock(lock); }
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgValidateCatalogFields(f) {
  if (!f || typeof f !== 'object') return null;
  var out = {};
  out.family = String(f.family == null ? '' : f.family);
  out.tier = String(f.tier == null ? '' : f.tier);
  if (!/^[a-z][a-z0-9_]{1,40}$/.test(out.family) || !/^[a-z][a-z0-9_]{1,40}$/.test(out.tier)) return null;
  out.unit = String(f.unit == null ? '' : f.unit);
  if (!_pkgUnitOk(out.unit)) return null;
  var ints = ['sessions', 'sessionMinutes', 'pricePerSessionAgorot', 'priceTotalAgorot', 'monthlyPriceAgorot', 'priceMinAgorot', 'priceMaxAgorot', 'sortOrder'];
  for (var i = 0; i < ints.length; i++) {
    var v = f[ints[i]] === undefined || f[ints[i]] === null || f[ints[i]] === '' ? 0 : f[ints[i]];
    if (!_pkgIsIntInRange(v, 0, ints[i] === 'sortOrder' || ints[i] === 'sessionMinutes' || ints[i] === 'sessions' ? 100000 : PACKAGE_MAX_AGOROT)) return null;
    out[ints[i]] = v;
  }
  var months = Array.isArray(f.allowedMonths) ? f.allowedMonths : _pkgParseMonths(f.allowedMonths);
  var clean = _pkgParseMonths(months.join(','));
  if (clean.length !== months.length) return null;
  out.allowedMonths = clean.join(',');
  var vat = f.vatRateBp === undefined || f.vatRateBp === null || f.vatRateBp === '' ? PACKAGE_VAT_RATE_BP_DEFAULT : f.vatRateBp;
  if (!_pkgIsIntInRange(vat, 0, 5000)) return null;
  out.vatRateBp = vat;
  out.sourceRef = _pkgText(f.sourceRef, 300);
  out.active = f.active === false ? 0 : 1;
  // Unit-specific completeness: a row that cannot produce a quote is refused.
  var probe = {
    unit: out.unit, vatBasis: 'inclusive', vatRateBp: vat, sessions: out.sessions, allowedMonths: out.allowedMonths,
    pricePerSessionAgorot: out.pricePerSessionAgorot, priceTotalAgorot: out.priceTotalAgorot,
    monthlyPriceAgorot: out.monthlyPriceAgorot, priceMinAgorot: out.priceMinAgorot, priceMaxAgorot: out.priceMaxAgorot
  };
  var probeMonths = (out.unit === 'per_month' || out.unit === 'per_month_range') ? _pkgParseMonths(out.allowedMonths)[0] : 0;
  var mid = out.unit === 'per_month_range' ? out.priceMinAgorot : null;
  if (!_pkgComputeQuote(probe, probeMonths || 0, mid).ok) return null;
  return out;
}

/* Edit = append version N+1 (new global epoch); the previous row only has its
 * `active` cell flipped. `expectedVersion` (0 for a new key) is a revision
 * check against concurrent edits. */
function _pkgAdminSaveRow(payload) {
  try {
    var p = payload || {};
    var key = String(p.key == null ? '' : p.key);
    if (!/^[a-z][a-z0-9_]{2,40}$/.test(key)) return { ok: false, error: 'invalid_package' };
    var fields = _pkgValidateCatalogFields(p.fields);
    if (!fields) return { ok: false, error: 'invalid_fields' };
    if (!_pkgIsIntInRange(p.expectedVersion, 0, 100000)) return { ok: false, error: 'invalid_version' };
    var lock = _pkgLock(10000);
    if (!lock) return { ok: false, error: 'busy' };
    try {
      var sh = _pkgCatalogSheet();
      var rows = _readAll(sh, PACKAGE_CATALOG_HEADERS);
      var latest = 0, activeRow = null;
      rows.forEach(function (r) {
        if (String(r.key) === key) {
          if (_pkgInt(r.version) > latest) latest = _pkgInt(r.version);
          if (_pkgIsActive(r)) activeRow = r;
        }
      });
      if (latest !== p.expectedVersion) return { ok: false, error: 'version_conflict' };
      var version = latest + 1, epoch = _pkgMaxEpoch(rows) + 1, now = _pkgNow();
      var rec = {
        id: key + '@v' + version, key: key, version: version, epoch: epoch,
        family: fields.family, tier: fields.tier, unit: fields.unit,
        sessions: fields.sessions, sessionMinutes: fields.sessionMinutes, allowedMonths: fields.allowedMonths,
        pricePerSessionAgorot: fields.pricePerSessionAgorot || '', priceTotalAgorot: fields.priceTotalAgorot || '',
        monthlyPriceAgorot: fields.monthlyPriceAgorot || '', priceMinAgorot: fields.priceMinAgorot || '',
        priceMaxAgorot: fields.priceMaxAgorot || '', vatBasis: 'inclusive', vatRateBp: fields.vatRateBp,
        active: fields.active, sortOrder: fields.sortOrder, sourceRef: fields.sourceRef,
        validFromIso: now, createdAtIso: now, createdBy: _requestUser(payload) || 'catalog-admin'
      };
      sh.appendRow(_pkgRowToCells(PACKAGE_CATALOG_HEADERS, rec));
      if (activeRow) {
        // Flip only the OLD row's active cell; no price cell is ever rewritten.
        var all = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), PACKAGE_CATALOG_HEADERS.length).getValues();
        var idCol = PACKAGE_CATALOG_HEADERS.indexOf('id'), actCol = PACKAGE_CATALOG_HEADERS.indexOf('active') + 1;
        for (var i = 0; i < all.length; i++) {
          if (String(all[i][idCol]) === String(activeRow.id)) { sh.getRange(i + 2, actCol).setValue(0); break; }
        }
      }
      return { ok: true, id: rec.id, version: version, catalogEpoch: epoch };
    } finally { _pkgUnlock(lock); }
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgAdminQuote(payload) {
  try {
    var p = payload || {};
    var rows = _readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS);
    var row = _pkgActiveRowByKey(rows, String(p.packageKey == null ? '' : p.packageKey));
    if (!row) return { ok: false, error: 'invalid_package' };
    var months = p.months === undefined || p.months === null || p.months === '' ? 0 : p.months;
    if (typeof months !== 'number') return { ok: false, error: 'invalid_months' };
    var sel = p.selectedMonthlyAgorot === undefined ? null : p.selectedMonthlyAgorot;
    if (sel !== null && typeof sel !== 'number') return { ok: false, error: 'selection_out_of_range' };
    var q = _pkgComputeQuote(row, months, sel);
    if (!q.ok) return { ok: false, error: q.error };
    return { ok: true, catalogEpoch: _pkgMaxEpoch(rows), quote: _pkgSnapshot(row, q, _pkgNow()) };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgAdminList() {
  try {
    var rows = _readAll(_pkgRequestSheet(), PACKAGE_REQUEST_HEADERS).filter(function (r) { return String(r.status) !== 'deleted'; });
    rows.sort(function (a, b) { return String(b.createdAtIso) < String(a.createdAtIso) ? -1 : 1; });
    var pending = 0, priced = 0;
    rows.forEach(function (r) { if (String(r.status) === 'priced') priced++; else pending++; });
    return { ok: true, counts: { pending: pending, priced: priced }, items: rows.slice(0, 500).map(_pkgAdminItem) };
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

/* Shared skeleton for adjust / approve / attach: validate the op id, take the
 * lock, replay a seen op id as a no-op success, check the revision, run the
 * mutation, bump the revision, remember the op id. */
function _pkgMutate(payload, mutator) {
  try {
    var p = payload || {};
    var id = String(p.requestId == null ? '' : p.requestId).toLowerCase();
    var opId = String(p.opId == null ? '' : p.opId).toLowerCase();
    if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'invalid_request_id' };
    if (!PACKAGE_UUID_RE.test(opId)) return { ok: false, error: 'invalid_op_id' };
    if (!_pkgIsIntInRange(p.expectedRevision, 1, 100000)) return { ok: false, error: 'invalid_revision' };
    var lock = _pkgLock(10000);
    if (!lock) return { ok: false, error: 'busy' };
    try {
      var sh = _pkgRequestSheet();
      var grid = sh.getRange(2, 1, Math.max(1, sh.getLastRow() - 1), PACKAGE_REQUEST_HEADERS.length).getValues();
      var idCol = PACKAGE_REQUEST_HEADERS.indexOf('id'), rowNum = -1, rec = null;
      for (var i = 0; i < grid.length; i++) {
        if (String(grid[i][idCol]) === id) {
          rowNum = i + 2;
          rec = {};
          PACKAGE_REQUEST_HEADERS.forEach(function (h, c) { rec[h] = grid[i][c] === null || grid[i][c] === undefined ? '' : grid[i][c]; });
          rec.patientPhone = _recoverPhone(rec.patientPhone);
          break;
        }
      }
      if (!rec) return { ok: false, error: 'not_found' };
      var ops = [];
      try { ops = rec.opLog ? JSON.parse(rec.opLog) : []; } catch (_) { ops = []; }
      if (ops.indexOf(opId) >= 0) return { ok: true, replay: true, request: _pkgAdminItem(rec) };
      if (_pkgInt(rec.revision) !== p.expectedRevision) return { ok: false, error: 'revision_conflict' };
      var user = _requestUser(payload) || 'catalog-admin';
      var now = _pkgNow();
      var res = mutator(rec, user, now);
      if (!res.ok) return res;
      if (res.noop) return { ok: true, noop: true, request: _pkgAdminItem(rec) };
      ops.push(opId);
      if (ops.length > 30) ops = ops.slice(ops.length - 30);
      rec.opLog = JSON.stringify(ops);
      rec.revision = _pkgInt(rec.revision) + 1;
      rec.updatedAt = now; rec.updatedBy = user;
      sh.getRange(rowNum, 1, 1, PACKAGE_REQUEST_HEADERS.length).setValues([_pkgRowToCells(PACKAGE_REQUEST_HEADERS, rec)]);
      return { ok: true, request: _pkgAdminItem(rec) };
    } finally { _pkgUnlock(lock); }
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

function _pkgCatalogRowForRequest(rec) {
  return _pkgFindRowById(_readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS), rec.catalogRowId);
}

function _pkgAdminAdjust(payload) {
  var p = payload || {};
  return _pkgMutate(payload, function (rec, user, now) {
    // 2026-12-03: a request priced automatically at the catalog price stays adjustable by Vered until it is
    // sent; adjusting returns it to pending (the catalog approval is cleared) and she approves the new price.
    if (String(rec.status) === 'priced' && String(rec.approvedBy) === 'catalog' && !rec.sentAtIso) {
      rec.status = 'pending'; rec.approvedTotalAgorot = ''; rec.approvedSnapshot = ''; rec.approvedAtIso = ''; rec.approvedBy = '';
    }
    if (String(rec.status) !== 'pending') return { ok: false, error: 'already_priced' };
    var hasSel = p.selectedMonthlyAgorot !== undefined && p.selectedMonthlyAgorot !== null;
    var hasAdj = p.adjustedTotalAgorot !== undefined && p.adjustedTotalAgorot !== null;
    if (hasSel === hasAdj) return { ok: false, error: 'invalid_adjustment' };
    var log = [];
    try { log = rec.adjustLog ? JSON.parse(rec.adjustLog) : []; } catch (_) { log = []; }
    var reason = _pkgText(p.reason, 200);
    if (!rec.quoteSnapshot) return { ok: false, error: 'items_required' }; // a reset draft has no lines to price
    var snap = null;
    try { snap = JSON.parse(rec.quoteSnapshot); } catch (_) { return { ok: false, error: 'package_error' }; }
    if (hasSel) {
      if (!snap.needsSelection && rec.selectedMonthlyAgorot === '') return { ok: false, error: 'selection_not_required' };
      var row = _pkgCatalogRowForRequest(rec);
      if (!row) return { ok: false, error: 'package_error' };
      var q = _pkgComputeQuote(row, _pkgInt(rec.months), p.selectedMonthlyAgorot);
      if (!q.ok) return { ok: false, error: q.error };
      var next = _pkgSnapshot(row, q, now);
      log.push({ at: now, by: user, kind: 'select', to: p.selectedMonthlyAgorot, reason: reason });
      rec.selectedMonthlyAgorot = p.selectedMonthlyAgorot;
      rec.quoteSnapshot = JSON.stringify(next);
      rec.adjustedTotalAgorot = '';
    } else {
      if (snap.needsSelection) return { ok: false, error: 'selection_required' };
      if (!_pkgIsIntInRange(p.adjustedTotalAgorot, 0, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_adjustment' };
      if (reason.length < 2) return { ok: false, error: 'reason_required' };
      var before = rec.adjustedTotalAgorot === '' ? snap.grossAgorot : _pkgInt(rec.adjustedTotalAgorot);
      log.push({ at: now, by: user, kind: 'adjust', from: before, to: p.adjustedTotalAgorot, reason: reason });
      rec.adjustedTotalAgorot = p.adjustedTotalAgorot;
      rec.adjustReason = reason;
    }
    rec.adjustLog = JSON.stringify(log);
    return { ok: true };
  });
}

function _pkgAdminApprove(payload) {
  return _pkgMutate(payload, function (rec, user, now) {
    if (String(rec.status) !== 'pending') return { ok: false, error: 'already_priced' };
    if (!rec.quoteSnapshot) return { ok: false, error: 'items_required' }; // a reset draft has no lines to approve
    var snap = null;
    try { snap = JSON.parse(rec.quoteSnapshot); } catch (_) { return { ok: false, error: 'package_error' }; }
    if (snap.needsSelection) return { ok: false, error: 'selection_required' };
    var adjusted = rec.adjustedTotalAgorot === '' ? null : _pkgInt(rec.adjustedTotalAgorot);
    var total = adjusted !== null ? adjusted : snap.grossAgorot;
    if (!_pkgIsIntInRange(total, 0, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'package_error' };
    var split = _pkgSplitVat(total, _pkgInt(snap.vatRateBp));
    var final = {};
    Object.keys(snap).forEach(function (k) { final[k] = snap[k]; });
    final.adjusted = adjusted !== null;
    final.finalGrossAgorot = total; final.finalNetAgorot = split.netAgorot; final.finalVatAgorot = split.vatAgorot;
    final.approvedAtIso = now;
    rec.approvedTotalAgorot = total;
    rec.approvedSnapshot = JSON.stringify(final);
    rec.approvedAtIso = now; rec.approvedBy = user;
    rec.status = 'priced';      // quoted/approved — NOT paid
    return { ok: true };
  });
}

/* Attach stores a REFERENCE on the request only. It never touches Clients,
 * Leads, Payments, ClientCharges or Credits. */
function _pkgAdminAttach(payload) {
  var p = payload || {};
  return _pkgMutate(payload, function (rec, user, now) {
    if (String(rec.status) === 'pending') return { ok: false, error: 'not_priced' }; // priced or any later CRM state
    var type = String(p.targetType == null ? '' : p.targetType);
    var tid = String(p.targetId == null ? '' : p.targetId);
    if (!_pkgTargetOk(type, tid)) return { ok: false, error: 'invalid_target' };
    if (rec.attachedType) {
      if (rec.attachedType === type && String(rec.attachedId) === tid) return { ok: true, noop: true };
      return { ok: false, error: 'already_attached' };
    }
    var exists = type === 'roster'; // a roster ref is a stable Dashboard reference — this source has no roster to check it against
    if (type === 'client') {
      _readAll(_ensureSheet('Clients', CLIENTS_HEADERS), CLIENTS_HEADERS).forEach(function (c) { if (String(c.id) === tid) exists = true; });
    } else if (type === 'lead') {
      _readAll(_ensureSheet('Leads', LEADS_HEADERS), LEADS_HEADERS).forEach(function (l) { if (String(l.id) === tid) exists = true; });
    }
    if (!exists) return { ok: false, error: 'target_not_found' };
    rec.attachedType = type; rec.attachedId = tid; rec.attachedAtIso = now; rec.attachedBy = user;
    return { ok: true };
  });
}

/* ---------- Offers CRM: create from the Outpatient app, status flow (2026-11-03) ---------- */
function _pkgIsoDate(v) { var t = String(v == null ? '' : v).trim(); return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : (t === '' ? '' : null); }

/* Price one item list against the ACTIVE catalog. Returns { ok, items:[snapshot…], gross, net, vat, vatRateBp }
 * or { ok:false, error }. Every amount is computed HERE from the catalog row — a browser amount is never read. */
function _pkgItemNeedsOverridePrivilege(it) {
  return !!it && typeof it === 'object' && (it.custom === true || it.custom === 'true' || it.title !== undefined || it.unitAgorot !== undefined ||
    it.overrideUnitAgorot !== undefined || it.overrideReason !== undefined);
}
function _pkgPriceItems(cat, rawItems, now, user) {
  if (!Array.isArray(rawItems) || !rawItems.length) return { ok: false, error: 'items_required' };
  if (rawItems.length > PACKAGE_MAX_ITEMS) return { ok: false, error: 'too_many_items' };
  var out = [], gross = 0, vatBp = null, adjustLog = [];
  var actor = String(user == null ? '' : user);
  for (var i = 0; i < rawItems.length; i++) {
    var it = rawItems[i] && typeof rawItems[i] === 'object' ? rawItems[i] : {};
    // Vered-only pricing flexibility (2026-11-04): refused for any other actor BEFORE any amount is read
    if (_pkgItemNeedsOverridePrivilege(it) && PACKAGE_PRICE_OVERRIDE_USERS.indexOf(actor) < 0) return { ok: false, error: 'vered_only' };
    if (it.custom === true || it.custom === 'true') {
      // CUSTOM line: a treatment that is not in the catalog — name + quantity + unit price typed by Vered.
      var title = _pkgText(it.title, 120);
      if (title.length < 2) return { ok: false, error: 'invalid_custom_item' };
      if (it.overrideUnitAgorot !== undefined || it.overrideReason !== undefined) return { ok: false, error: 'invalid_custom_item' };
      var cqty = it.qty === undefined || it.qty === null || it.qty === '' ? 1 : it.qty;
      if (!_pkgIsIntInRange(cqty, 1, PACKAGE_MAX_QTY)) return { ok: false, error: 'invalid_quantity' };
      if (!_pkgIsIntInRange(it.unitAgorot, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_amount' };
      var cvat = vatBp === null ? PACKAGE_VAT_RATE_BP_DEFAULT : vatBp;
      var csplit = _pkgSplitVat(it.unitAgorot, cvat);
      var csnap = { rowId: '', key: 'custom', version: 0, epoch: 0, family: 'custom', tier: 'custom', unit: 'custom', sessions: 0, months: 0,
        monthlyAgorot: null, commitmentMonths: null, grossAgorot: it.unitAgorot, netAgorot: csplit.netAgorot, vatAgorot: csplit.vatAgorot,
        vatBasis: 'inclusive', vatRateBp: cvat, needsSelection: false, computedAtIso: now,
        custom: true, title: title, packageKey: 'custom', qty: cqty, lineGrossAgorot: it.unitAgorot * cqty, selectedMonthlyAgorot: null,
        catalogUnitAgorot: null, overrideReason: '', pricedBy: actor };
      if (!_pkgIsIntInRange(csnap.lineGrossAgorot, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_amount' };
      gross += csnap.lineGrossAgorot;
      if (vatBp === null) vatBp = cvat;
      adjustLog.push({ at: now, by: actor, kind: 'custom', item: title, qty: cqty, from: null, to: it.unitAgorot, reason: 'פריט מותאם — לא בקטלוג' });
      out.push(csnap);
      continue;
    }
    if (it.title !== undefined || it.unitAgorot !== undefined) return { ok: false, error: 'invalid_custom_item' };
    var key = String(it.packageKey == null ? '' : it.packageKey);
    if (!/^[a-z][a-z0-9_]{2,40}$/.test(key)) return { ok: false, error: 'invalid_package' };
    var row = _pkgActiveRowByKey(cat, key);
    if (!row) return { ok: false, error: 'invalid_package' };            // inactive / unknown package is refused
    var qty = it.qty === undefined || it.qty === null || it.qty === '' ? 1 : it.qty;
    if (!_pkgIsIntInRange(qty, 1, PACKAGE_MAX_QTY)) return { ok: false, error: 'invalid_quantity' };
    var months = it.months === undefined || it.months === null || it.months === '' ? 0 : it.months;
    if (typeof months !== 'number') return { ok: false, error: 'invalid_months' };
    var sel = it.selectedMonthlyAgorot === undefined || it.selectedMonthlyAgorot === '' ? null : it.selectedMonthlyAgorot;
    if (sel !== null && !_pkgIsIntInRange(sel, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'selection_out_of_range' };
    var q = _pkgComputeQuote(row, months, sel);
    if (!q.ok) return { ok: false, error: q.error };
    if (q.needsSelection) return { ok: false, error: 'selection_required' };  // Solo: Vered picks min / mid / max
    var snap = _pkgSnapshot(row, q, now);
    snap.qty = qty; snap.lineGrossAgorot = q.grossAgorot * qty; snap.packageKey = String(row.key);
    snap.selectedMonthlyAgorot = sel;
    snap.catalogUnitAgorot = q.grossAgorot; // the catalog price of ONE unit, kept even when overridden
    if (it.overrideUnitAgorot !== undefined) {
      // manual unit-price OVERRIDE (discount / on-the-spot package price): reason mandatory, logged with the catalog price
      if (!_pkgIsIntInRange(it.overrideUnitAgorot, 0, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_amount' };
      var reason = _pkgText(it.overrideReason, 200);
      if (reason.length < 2) return { ok: false, error: 'reason_required' };
      var osplit = _pkgSplitVat(it.overrideUnitAgorot, q.vatRateBp);
      snap.grossAgorot = it.overrideUnitAgorot; snap.netAgorot = osplit.netAgorot; snap.vatAgorot = osplit.vatAgorot;
      snap.lineGrossAgorot = it.overrideUnitAgorot * qty; snap.overrideReason = reason; snap.pricedBy = actor;
      adjustLog.push({ at: now, by: actor, kind: 'override', item: String(row.key), qty: qty, from: q.grossAgorot, to: it.overrideUnitAgorot, reason: reason });
    } else if (it.overrideReason !== undefined) return { ok: false, error: 'invalid_amount' };
    gross += snap.lineGrossAgorot;
    if (vatBp === null) vatBp = q.vatRateBp;
    out.push(snap);
  }
  if (!_pkgIsIntInRange(gross, 0, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_package' };
  // totals are ALWAYS derived here from the priced lines — a browser total is never read
  var split = _pkgSplitVat(gross, vatBp);
  return { ok: true, items: out, grossAgorot: gross, netAgorot: split.netAgorot, vatAgorot: split.vatAgorot, vatRateBp: vatBp, adjustLog: adjustLog };
}

/* adminCreatePackageRequest { requestId, items:[{packageKey, months?, selectedMonthlyAgorot?, qty?}], patientName?,
 *   patientPhone?, targetType?, targetId?, validUntil?, assignee?, notes?, followUpDate?, user }
 * Vered creates a draft offer in the Outpatient app (packages, single treatments or both). Idempotent by
 * requestId (a double click = one request). Starts as 'pending' (= draft) so the existing adjust (discount,
 * reason mandatory) / approve (→ ready_to_send) flow applies unchanged. Attaches the target reference when given. */
function _pkgAdminCreate(payload) {
  try {
    var p = payload || {};
    var requestId = String(p.requestId == null ? '' : p.requestId).toLowerCase();
    if (!PACKAGE_UUID_RE.test(requestId)) return { ok: false, error: 'invalid_request_id' };
    var user = _requestUser(payload) || 'catalog-admin';
    var type = String(p.targetType == null ? '' : p.targetType), tid = String(p.targetId == null ? '' : p.targetId);
    if (type && !_pkgTargetOk(type, tid)) return { ok: false, error: 'invalid_target' };
    var name = _pkgText(p.patientName, 120);
    var phone = _recoverPhone(p.patientPhone);
    if (phone && !/^0\d{9}$/.test(phone)) return { ok: false, error: 'invalid_phone' };
    var validUntil = _pkgIsoDate(p.validUntil), followUp = _pkgIsoDate(p.followUpDate);
    if (validUntil === null || followUp === null) return { ok: false, error: 'invalid_date' };
    var assignee = String(p.assignee == null ? '' : p.assignee).trim();
    if (assignee && !CARE_ASSIGNEES_OK(assignee)) return { ok: false, error: 'invalid_assignee' };
    var notes = _pkgText(p.notes, 500);
    var lock = _pkgLock(10000);
    if (!lock) return { ok: false, error: 'busy' };
    try {
      if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return { ok: false, error: 'recovery_pending' };
      var reqSh = _pkgRequestSheet();
      var existing = _pkgFindRowById(_readAll(reqSh, PACKAGE_REQUEST_HEADERS), requestId);
      if (existing) return { ok: true, duplicate: true, request: _pkgAdminItem(existing) };
      // the target (if any) must exist; its name / phone fill the request when not given
      if (type === 'client' || type === 'lead') {
        var found = null;
        if (type === 'client') _readAll(_ensureSheet('Clients', CLIENTS_HEADERS), CLIENTS_HEADERS).forEach(function (c) { if (String(c.id) === tid) found = c; });
        else _readAll(_ensureSheet('Leads', LEADS_HEADERS), LEADS_HEADERS).forEach(function (l) { if (String(l.id) === tid) found = l; });
        if (!found) return { ok: false, error: 'target_not_found' };
        if (!name) name = _pkgText(found.name, 120);
        if (!phone) { phone = _recoverPhone(found.phone); if (phone && !/^0\d{9}$/.test(phone)) phone = ''; }
      }
      if (name.length < 2) return { ok: false, error: 'invalid_patient' };
      var cat = _readAll(_pkgCatalogSheet(), PACKAGE_CATALOG_HEADERS);
      var epoch = _pkgMaxEpoch(cat);
      var now = _pkgNow();
      var priced = _pkgPriceItems(cat, p.items, now, user);
      if (!priced.ok) return priced;
      // ONE source of truth (2026-12-03): the same single catalog package for the same patient while an
      // offer is still OPEN (entered here or by a coordinator in the therapists app) is not entered twice.
      if (priced.items.length === 1 && !priced.items[0].custom) {
        var twin = _pkgOpenTwin(_readAll(reqSh, PACKAGE_REQUEST_HEADERS), phone, name, String(priced.items[0].packageKey), priced.items[0].months, requestId);
        if (twin && (!priced.items[0].qty || _pkgInt(priced.items[0].qty) === 1)) return { ok: false, error: 'duplicate_open_offer', existingId: String(twin.id) };
      }
      // the aggregate snapshot points at the first CATALOG line (a custom line has no catalog row)
      var first = priced.items.filter(function (x) { return !x.custom; })[0] || priced.items[0];
      var aggregate = {
        multi: true, itemCount: priced.items.length, unit: first.unit, sessions: first.sessions, months: priced.items.length === 1 ? first.months : 0,
        monthlyAgorot: priced.items.length === 1 ? first.monthlyAgorot : null, commitmentMonths: priced.items.length === 1 ? first.commitmentMonths : null,
        grossAgorot: priced.grossAgorot, netAgorot: priced.netAgorot, vatAgorot: priced.vatAgorot,
        vatBasis: 'inclusive', vatRateBp: priced.vatRateBp, needsSelection: false, computedAtIso: now,
        rowId: first.rowId, key: first.key, version: first.version, epoch: epoch, family: first.family, tier: first.tier
      };
      var rec = {
        id: requestId, payloadHash: _pkgSha256Hex(_pkgCanonicalJson({ requestId: requestId, items: priced.items.map(function (x) { return { k: x.packageKey, m: x.months, q: x.qty, s: x.selectedMonthlyAgorot, t: x.custom ? x.title : undefined, o: x.overrideReason !== undefined || x.custom ? x.grossAgorot : undefined }; }) })),
        status: 'pending', revision: 1,
        requesterKey: 'outpatient', patientName: name, patientPhone: phone,
        packageKey: first.packageKey, months: first.months, catalogRowId: String(first.rowId), catalogEpoch: epoch,
        selectedMonthlyAgorot: priced.items.length === 1 && first.selectedMonthlyAgorot !== null ? first.selectedMonthlyAgorot : '',
        quoteSnapshot: JSON.stringify(aggregate),
        // every custom line / override is on the record's adjust trail from birth (actor, catalog price, new price, reason, time)
        adjustedTotalAgorot: '', adjustReason: '', adjustLog: JSON.stringify(priced.adjustLog || []),
        approvedTotalAgorot: '', approvedSnapshot: '', approvedAtIso: '', approvedBy: '',
        attachedType: type || '', attachedId: type ? tid : '', attachedAtIso: type ? now : '', attachedBy: type ? user : '',
        opLog: '[]', createdAtIso: now, updatedAt: now, updatedBy: user,
        items: JSON.stringify(priced.items), validUntil: validUntil, assignee: assignee || user, notes: notes, followUpDate: followUp,
        sentAtIso: '', sentTo: '', decisionAtIso: '', createdFrom: 'outpatient'
      };
      reqSh.appendRow(_pkgRowToCells(PACKAGE_REQUEST_HEADERS, rec));
      return { ok: true, duplicate: false, request: _pkgAdminItem(rec) };
    } finally { _pkgUnlock(lock); }
  } catch (err) { return { ok: false, error: 'package_error' }; }
}

/* adminSetPackageRequestStatus { requestId, opId, expectedRevision, status?, followUpDate?, sentTo?, notes? }
 * Forward-only CRM transitions (see PACKAGE_STATUS_TRANSITIONS); a draft must be approved for pricing first.
 * «sent» is a MANUAL confirmation (opening WhatsApp never sets it) and records when / to whom; «approved»
 * records the decision and creates NO charge, payment or renewal. followUpDate / notes alone may be updated
 * in any non-terminal state. An Activity event is written for sent / approved / rejected so the trail shows
 * on the lead / client card. */
function _pkgAdminSetStatus(payload) {
  var p = payload || {};
  var events = [];
  var res = _pkgMutate(payload, function (rec, user, now) {
    var current = String(rec.status || '');
    var crm = _pkgCrmStatus(rec);
    var next = String(p.status == null ? '' : p.status).trim();
    var changed = false;
    if (p.followUpDate !== undefined) {
      var fu = _pkgIsoDate(p.followUpDate); if (fu === null) return { ok: false, error: 'invalid_date' };
      if (fu !== String(rec.followUpDate || '')) { rec.followUpDate = fu; changed = true; }
    }
    if (p.notes !== undefined) {
      var notes = _pkgText(p.notes, 500);
      if (notes !== String(rec.notes || '')) { rec.notes = notes; changed = true; }
    }
    if (p.validUntil !== undefined) {
      var vu = _pkgIsoDate(p.validUntil); if (vu === null) return { ok: false, error: 'invalid_date' };
      if (vu !== String(rec.validUntil || '')) { rec.validUntil = vu; changed = true; }
    }
    if (next && next !== current) {
      if (current === 'pending') return { ok: false, error: 'not_priced' };          // approve the pricing first (→ ready_to_send)
      if (crm === 'approved' || crm === 'rejected') return { ok: false, error: 'offer_closed' };
      var allowed = PACKAGE_STATUS_TRANSITIONS[current] || {};
      if (!allowed[next]) return { ok: false, error: 'invalid_transition' };
      if (next === 'sent') {
        // recipient: 'oren' | 'patient' (the offer target's own phone) | a typed 05X number. Only the kind and the
        // LAST FOUR digits are stored (2026-11-04) — never a full number on the request row.
        var to = String(p.sentTo == null ? '' : p.sentTo).trim();
        var toPhone = _contNormalizePhone(to);
        var patientPhone = _contNormalizePhone(rec.patientPhone);
        if (to === 'oren') rec.sentTo = 'oren';
        else if (to === 'patient' && patientPhone) rec.sentTo = 'patient:' + patientPhone.slice(-4);
        else if (toPhone) rec.sentTo = (patientPhone && toPhone === patientPhone ? 'patient:' : 'other:') + toPhone.slice(-4);
        else return { ok: false, error: 'invalid_recipient' };
        rec.sentAtIso = now;
      }
      if (next === 'approved' || next === 'rejected') rec.decisionAtIso = now;
      rec.status = next; changed = true;
      // a roster (admitted) patient is filed under the continuation subject cont:<ref>, like the milestone tasks
      var subject = { leadId: rec.attachedType === 'lead' ? String(rec.attachedId) : '', clientId: rec.attachedType === 'client' ? String(rec.attachedId) : (rec.attachedType === 'roster' ? 'cont:' + String(rec.attachedId) : '') };
      var he = { sent: 'הצעת מחיר נשלחה', awaiting_decision: 'הצעת מחיר ממתינה להחלטה', approved: 'הצעת מחיר אושרה על ידי הלקוח (ללא חיוב)', rejected: 'הצעת מחיר נדחתה' }[next];
      events.push(_activityEvent('offer_' + next, subject, user, he + ' · ' + String(rec.patientName), { requestId: String(rec.id), status: next, sentTo: next === 'sent' ? (rec.sentTo === 'oren' ? 'oren' : 'phone') : '', followUpDate: String(rec.followUpDate || ''), money: true }, 'offer_' + next + ':' + rec.id + ':' + rec.revision, { nextAction: next === 'sent' ? 'מעקב אחרי ההצעה' : '', nextDate: next === 'sent' ? String(rec.followUpDate || '') : '' }));
    } else if (next && next === current) {
      // same status: only the fields above may have changed
    }
    if (!changed) return { ok: true, noop: true };
    return { ok: true };
  });
  if (res && res.ok && !res.noop && !res.replay && events.length) {
    try { var ash = _ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS); events.forEach(function (ev) { _activityAppend(ash, ev); }); } catch (_) {}
  }
  return res;
}

/* Target reference validation shared by create / attach. */
function _pkgTargetOk(type, tid) {
  if (!tid || tid.length > 90) return false;
  if (type === 'client' || type === 'lead') return true;
  if (type === 'roster') return PACKAGE_ROSTER_REF_RE.test(tid);
  return false;
}

/* adminDeletePackageRequest { requestId, opId, expectedRevision, reason? } — SOFT delete, ורד only (both layers):
 * status 'deleted', the row and its trail stay in the sheet, an adjustLog entry records actor / time / reason.
 * Hidden from every list, card and «היום שלי» afterwards. No other row, sheet, charge or payment is touched. */
function _pkgAdminDelete(payload) {
  var p = payload || {};
  if (PACKAGE_DELETE_USERS.indexOf(String(_requestUser(payload) || '')) < 0) return { ok: false, error: 'vered_only' };
  return _pkgMutate(payload, function (rec, user, now) {
    if (String(rec.status) === 'deleted') return { ok: true, noop: true };
    var log = []; try { log = rec.adjustLog ? JSON.parse(rec.adjustLog) : []; } catch (_) { log = []; }
    log.push({ at: now, by: user, kind: 'deleted', from: String(rec.status), to: 'deleted', reason: _pkgText(p.reason, 200) });
    rec.adjustLog = JSON.stringify(log);
    rec.status = 'deleted';
    return { ok: true };
  });
}

/* adminResetPackageRequest { requestId, opId, expectedRevision, reason? } — back to a clean DRAFT, ורד only:
 * items cleared, pricing / approval / sent / decision fields blanked, target and terms kept, logged. */
function _pkgAdminReset(payload) {
  var p = payload || {};
  if (PACKAGE_DELETE_USERS.indexOf(String(_requestUser(payload) || '')) < 0) return { ok: false, error: 'vered_only' };
  return _pkgMutate(payload, function (rec, user, now) {
    var log = []; try { log = rec.adjustLog ? JSON.parse(rec.adjustLog) : []; } catch (_) { log = []; }
    log.push({ at: now, by: user, kind: 'reset', from: String(rec.status), to: 'pending', reason: _pkgText(p.reason, 200) });
    rec.adjustLog = JSON.stringify(log);
    rec.status = 'pending';
    rec.items = '[]'; rec.quoteSnapshot = ''; rec.packageKey = ''; rec.months = ''; rec.catalogRowId = ''; rec.selectedMonthlyAgorot = '';
    rec.adjustedTotalAgorot = ''; rec.adjustReason = '';
    rec.approvedTotalAgorot = ''; rec.approvedSnapshot = ''; rec.approvedAtIso = ''; rec.approvedBy = '';
    rec.sentAtIso = ''; rec.sentTo = ''; rec.decisionAtIso = '';
    return { ok: true };
  });
}

function _pkgIsPackageAction(action) {
  return Object.prototype.hasOwnProperty.call(PACKAGE_MANAGER_ACTIONS, action) ||
    Object.prototype.hasOwnProperty.call(PACKAGE_ADMIN_ACTIONS, action) ||
    Object.prototype.hasOwnProperty.call(PACKAGE_SUMMARY_ACTIONS, action);
}


// Additional-charge creation uses the same client reservation and backup set.
// The client stays unchanged. The two create-only effects have separate markers.
function _extraIntent(payload, stored) {
  var ch = payload.charge || {}, p = payload.payment;
  var chargeHeaders = stored ? payload.chargeHeaders : CHARGES_HEADERS.slice();
  var paymentHeaders = stored ? payload.paymentHeaders : PAYMENTS_HEADERS.slice();
  function prefix(headers, current) {
    return Array.isArray(headers) && headers.length > 0 && headers.length <= current.length &&
      JSON.stringify(headers) === JSON.stringify(current.slice(0, headers.length));
  }
  if (!prefix(chargeHeaders, CHARGES_HEADERS) || !prefix(paymentHeaders, PAYMENTS_HEADERS)) throw new Error('extra_schema_invalid');
  var charge = {}, payment = null;
  chargeHeaders.forEach(function (h) { charge[h] = String(ch[h] == null ? '' : ch[h]); });
  if (p != null) {
    payment = {};
    paymentHeaders.forEach(function (h) { payment[h] = String(p[h] == null ? '' : p[h]); });
  }
  var intent = { kind: 'extra_charge', version: 1, opId: String(payload.opId || ''),
    clientId: String(payload.clientId || ''), snapshot: String(payload.snapshot || ''),
    cycleDate: String(payload.cycleDate || ''), chargeHeaders: chargeHeaders,
    paymentHeaders: paymentHeaders, charge: charge, payment: payment };
  if ((stored && (payload.kind !== intent.kind || payload.version !== 1)) ||
      !/^[A-Za-z0-9_-]{12,120}$/.test(intent.opId) || !intent.clientId ||
      !intent.snapshot || JSON.stringify(intent).length > 40000) throw new Error('invalid_extra_intent');
  return intent;
}
function _extraIntentError(intent, client) {
  // New-reservation policy may evolve; stored v1 intent keeps its own validator.
  return _extraIntentV1Error(intent, client);
}
function _extraIntentV1Error(intent, client) {
  // Frozen v1 contract. Future treatment lists/limits require a new version or
  // a reservation-only policy, not retroactive changes to pending v1 history.
  var ch = intent.charge, p = intent.payment, day = intent.cycleDate;
  var types = ['פרטני', 'פרטני CBT', 'פרטני EMDR', 'קבוצה', 'טיפול משפחתי', 'ליווי יומי בקהילה', 'מעקב פסיכיאטרי'];
  function date(v) { return !!v && _coverageDateISO(v) === v; }
  function positive(v) { return isFinite(Number(v)) && Number(v) > 0 && String(Number(v)) === v; }
  function integer(v, max) { return positive(v) && Math.floor(Number(v)) === Number(v) && Number(v) <= max; }
  if (!date(day) || !/^[A-Za-z0-9_-]{6,120}$/.test(ch.id) || ch.clientId !== intent.clientId ||
      !ch.description.trim() || ch.description.length > 2000 || ch.notes.length > 10000 ||
      !positive(ch.amount) || ['one_time', 'monthly'].indexOf(ch.billingType) < 0 ||
      !date(ch.chargeDate) || ch.created !== day || ch.active !== 'true' ||
      (ch.billingDay !== '' && !integer(ch.billingDay, 31)) ||
      (ch.frequencyPerWeek && !integer(ch.frequencyPerWeek, 14)) ||
      (ch.billingType === 'one_time' && (ch.billingDay !== '' || ch.frequencyPerWeek)) ||
      (ch.treatmentType && types.indexOf(ch.treatmentType) < 0)) return 'invalid_extra_charge';
  // Preserve existing semantics: creation's optional paid record belongs to the
  // recording day/month, even if the charge start date is earlier or later.
  var coverageEnd = '';
  if (p) {
    var end = new Date(_finAddMonth(day) + 'T00:00:00Z');
    end.setUTCDate(end.getUTCDate() - 1);
    coverageEnd = end.toISOString().slice(0, 10);
  }
  if (p && (p.id !== 'pay::' + intent.clientId + '::chg-' + ch.id + '::' +
      (ch.billingType === 'one_time' ? 'once' : day.slice(0, 7)) ||
      p.clientId !== intent.clientId || p.clientName !== String(client.name || '') ||
      p.billingType !== 'extra' || p.dueDate !== day || p.paymentDate !== day ||
      p.amountDue !== ch.amount || p.amountPaid !== ch.amount || p.status !== 'paid' ||
      (p.bundleSize !== '' && p.bundleSize !== '0') || (p.sessionsUsed !== '' && p.sessionsUsed !== '0') ||
      _coveragePeriodError(p.coverageStart, p.coverageEnd) ||
      p.coverageStart !== day || p.coverageEnd !== coverageEnd)) return 'invalid_extra_payment';
  return '';
}
function _extraRows(name, headers, id) {
  var sh = _ss().getSheetByName(name);
  return sh ? _readAll(sh, headers).filter(function (r) { return String(r.id) === id; }) : [];
}
function _extraReadback(op) {
  var intent = JSON.parse(op.intent), client = null, clientError = '';
  try { client = _finClient(op.clientId).client; } catch (err) { clientError = String(err); }
  var charges = _extraRows('ClientCharges', CHARGES_HEADERS, intent.charge.id);
  // Observe all payments for this new charge, including a foreign-month row or
  // a row with an incorrect owner, so manual interference cannot be ignored.
  var sh = _ss().getSheetByName('Payments');
  var chargePart = '::chg-' + intent.charge.id + '::';
  var payments = sh ? _readAll(sh, PAYMENTS_HEADERS).filter(function (p) {
    return String(p.id).indexOf(chargePart) >= 0 || (op.paymentId && String(p.id) === op.paymentId);
  }) : [];
  var token = JSON.stringify({ client: client ? _finSnapshot(client) : null, clientError: clientError,
    charges: charges.map(function (c) { return _finRow(c, CHARGES_HEADERS); }),
    payments: payments.map(function (p) { return _finRow(p, PAYMENTS_HEADERS); }) });
  return { token: token, clientExists: !!client, chargeCount: charges.length, paymentCount: payments.length,
    client: client, charges: charges, payments: payments };
}
function _extraSame(actual, expected, headers) {
  return actual.length === 1 && JSON.stringify(_finRow(actual[0], headers)) === JSON.stringify(_finRow(expected, headers));
}
function _extraObservationMatches(op, view, complete) {
  var i = JSON.parse(op.intent);
  if (!view.client || _finSnapshot(view.client, JSON.parse(op.before).headers) !== op.before) return false;
  return complete ? _extraSame(view.charges, i.charge, i.chargeHeaders) &&
    (i.payment ? _extraSame(view.payments, i.payment, i.paymentHeaders) : !view.payments.length) :
    !view.charges.length && !view.payments.length;
}
function _extraAppend(name, headers, obj, numeric) {
  var sh = _ensureSheet(name, headers), row = sh.getLastRow() + 1;
  var values = headers.map(function (h, n) {
    var v = obj[h] == null ? '' : obj[h];
    if (numeric.indexOf(h) >= 0) return v === '' ? '' : Number(v);
    sh.getRange(row, n + 1).setNumberFormat('@');
    return v;
  });
  sh.getRange(row, 1, 1, headers.length).setValues([values]);
}
function _getExtraChargeState(payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var id = String(payload.clientId || ''), active = _finJournal().ops.filter(function (op) { return op.clientId === id && _finActive(op); });
    if (active.length) {
      if (JSON.parse(active[0].intent).kind !== 'extra_charge') return { ok: false, error: 'renewal_pending' };
      var summary = _finSummary(active[0]);
      if (active[0].state === 'review') summary.review = _finReviewReadback(active[0]);
      return { ok: true, protocol: 1, operation: summary };
    }
    var c = _finClient(id).client;
    return { ok: true, protocol: 1, client: c, snapshot: _finSnapshot(c), cycleDate: _todayISODate() };
  } finally { lock.releaseLock(); }
}
function _reserveExtraCharge(payload) {
  var intent = _extraIntent(payload), canonical = JSON.stringify(intent), user = _requestUser(payload);
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), same = journal.ops.filter(function (op) { return op.id === intent.opId; });
    if (same.length) return same[0].intent === canonical ? { ok: true, operation: _finSummary(same[0]) } : { ok: false, error: 'operation_payload_mismatch' };
    // Only first reservation uses today's source day. Existing intent above
    // remains replayable on its original day/month indefinitely.
    if (intent.cycleDate !== _todayISODate()) return { ok: false, error: 'extra_recording_day_changed' };
    _finGuard([intent.clientId]);
    var c = _finClient(intent.clientId).client;
    if (_finSnapshot(c) !== intent.snapshot) return { ok: false, error: 'extra_snapshot_changed' };
    var invalid = _extraIntentError(intent, c);
    if (invalid) return { ok: false, error: invalid };
    var now = new Date().toISOString();
    var op = { id: intent.opId, clientId: intent.clientId, cycleDate: intent.cycleDate,
      paymentId: intent.payment ? intent.payment.id : '', intent: canonical, state: 'prepared',
      before: intent.snapshot, after: intent.snapshot, createdAt: now, updatedAt: now, updatedBy: user, resolution: '' };
    if (!_extraObservationMatches(op, _extraReadback(op), false)) return { ok: false, error: 'extra_effect_exists' };
    if (!journal.sheet) journal.sheet = _ensureSheet('FinancialOps', FINANCIAL_OP_HEADERS);
    PropertiesService.getScriptProperties().setProperty('FINANCIAL_OPS_CREATED', '1');
    op.row = journal.sheet.getLastRow() + 1;
    _finWrite(journal, op, 'prepared', user);
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}
function _applyExtraCharge(payload) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), op = journal.ops.filter(function (r) { return r.id === String(payload.opId || ''); })[0];
    if (!op) return { ok: false, error: 'operation_not_found' };
    var i = JSON.parse(op.intent), user = _requestUser(payload);
    if (i.kind !== 'extra_charge') return { ok: false, error: 'operation_kind_mismatch' };
    if (!_finActive(op) || op.state === 'review') return { ok: true, operation: _finSummary(op) };
    function review(why) { _finWrite(journal, op, 'review', user, why); return { ok: true, operation: _finSummary(op) }; }
    var view = _extraReadback(op);
    if (!view.client || _finSnapshot(view.client, JSON.parse(op.before).headers) !== op.before) return review('extra_client_changed');
    if (op.state === 'prepared') {
      if (!_extraObservationMatches(op, view, false)) return review('extra_effect_appeared');
      _finWrite(journal, op, 'charge_writing', user);
      _extraAppend('ClientCharges', CHARGES_HEADERS, i.charge, ['amount', 'billingDay', 'frequencyPerWeek']);
      view = _extraReadback(op);
    }
    if (!_extraSame(view.charges, i.charge, i.chargeHeaders)) return review('extra_charge_write_uncertain_or_changed');
    if (op.state === 'charge_writing') _finWrite(journal, op, 'charge_done', user);
    if (op.state === 'charge_done') {
      if (view.payments.length) return review('extra_payment_appeared');
      if (i.payment) {
        _finWrite(journal, op, 'payment_writing', user);
        _extraAppend('Payments', PAYMENTS_HEADERS, i.payment, ['amountDue', 'amountPaid', 'bundleSize', 'sessionsUsed']);
        view = _extraReadback(op);
      }
    }
    if (!_extraObservationMatches(op, view, true)) return review('extra_payment_write_uncertain_or_changed');
    if (op.state !== 'done') _finWrite(journal, op, 'done', user);
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}
function _finishExtraCharge(payload, cancel, manual) {
  var user = _requestUser(payload), reason = String(payload.reason || '').trim();
  if (manual && (!user || reason.length < 10 || reason.length > 1000 || payload.acceptCurrent !== true)) return { ok: false, error: 'manual_review_required' };
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return { ok: false, error: 'busy' };
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var journal = _finJournal(), op = journal.ops.filter(function (r) { return r.id === String(payload.opId || ''); })[0];
    if (!op) return { ok: false, error: 'operation_not_found' };
    if (JSON.parse(op.intent).kind !== 'extra_charge') return { ok: false, error: 'operation_kind_mismatch' };
    var terminal = manual ? 'reviewed' : cancel ? 'cancelled' : 'acknowledged';
    if (op.state === terminal) return { ok: true, operation: _finSummary(op) };
    if (op.state !== (manual ? 'review' : cancel ? 'prepared' : 'done')) return { ok: false, error: 'extra_state_not_ready' };
    var view = _extraReadback(op);
    if (manual) {
      if (view.token.length > 35000) return { ok: false, error: 'review_observation_too_large' };
      if (payload.reviewToken !== view.token) return { ok: false, error: 'review_source_changed' };
      _finWrite(journal, op, terminal, user, JSON.stringify({ reason: reason, acceptedState: JSON.parse(view.token) }));
    } else if (!_extraObservationMatches(op, view, !cancel)) {
      _finWrite(journal, op, 'review', user, 'extra_source_changed_before_' + terminal);
    } else _finWrite(journal, op, terminal, user, cancel ? 'cancelled_before_effects' : 'completion_seen');
    return { ok: true, operation: _finSummary(op) };
  } finally { lock.releaseLock(); }
}

/* ===== One-time sessions (טיפול חד פעמי, 2026-11-11) =========================
 *
 * A single scheduled session for a patient — a package patient's extra session
 * OUTSIDE the package, or a per-session payer's session. CHANGELOG-one-time-session.md.
 *
 * WHAT IT IS
 *   - one OneTimeSessions row per session (append-only headers): client,
 *     catalog service (a SINGLE-SESSION PackageCatalog row), therapist, date,
 *     time, location, status, the linked extra charge id and its SessionLog id.
 *   - the price is computed HERE from the catalog row (integer agorot,
 *     VAT-inclusive) and stored as an immutable snapshot. A browser amount is
 *     never read.
 *   - the CHARGE is NOT written here: createOneTimeSession returns a charge draft
 *     and the browser creates it through the EXISTING durable extra-charge
 *     protocol (reserve/apply/acknowledge, docs/extra-charge-journal.md) with
 *     the pre-assigned id 'ots-<sessionId>'. The money path is therefore the
 *     same audited path «+ הוסף טיפול» uses; this sheet only links to it. A
 *     session whose charge is missing is shown as such (derived at read time).
 *   - OUTSIDE THE PACKAGE: a one-time session never reads or writes
 *     creditsOwed, and its SessionLog row (oneTimeSessionId set) is excluded
 *     from _happenedInMonth, so it never consumes the monthly package quota.
 *   - the outcome (happened / patient_no_show / therapist_cancelled) comes from
 *     the therapists app (recordSessionOutcome + oneTimeSessionId, SESSION_OUTCOME_SECRET)
 *     or from ורד (markOneTimeSession). Both write ONE SessionLog row keyed
 *     'ots::<id>' (upsert) with the usual therapist pay (TherapistRates, fail
 *     closed) and clientSessionValue = the session price (0 when the therapist
 *     cancelled). Forwarded rows keep their pay (same freeze as the main path).
 *   - the therapists app reads a PRICE-FREE feed (getOneTimeSessionsFeed,
 *     ONE_TIME_SESSIONS_SECRET, fail-closed): no amount ever crosses.
 *
 * Status keys are stable English; Hebrew labels are render-time only. */
var ONE_TIME_SESSIONS_SHEET = 'OneTimeSessions';
var ONE_TIME_SESSION_HEADERS = [
  'id', 'clientId', 'patientName', 'phone',
  'catalogKey', 'catalogRowId', 'catalogEpoch', 'clinicalTreatmentType', 'priceAgorot',
  'therapist', 'date', 'time', 'location', 'note',
  'status', 'statusReason', 'chargeId', 'sessionLogId',
  'payloadHash', 'revision', 'opLog',
  'createdAt', 'createdBy', 'updatedAt', 'updatedBy'
];
/* Forced to plain text on this sheet only: '09:30' would otherwise become a
 * time value, a date a Date, a hash a number. */
var ONE_TIME_TEXT_COLUMNS = { date: true, time: true, createdAt: true, payloadHash: true };
var ONE_TIME_STATUSES = ['scheduled', 'completed', 'no_show', 'therapist_cancelled', 'cancelled'];
var ONE_TIME_OUTCOME_STATUS = { happened: 'completed', patient_no_show: 'no_show', therapist_cancelled: 'therapist_cancelled' };
/* Catalog → clinical treatment type (what the therapist delivers; decides the
 * therapist pay rule). By key first, then by family. A single-session catalog
 * row with no mapping is NOT offered (fail closed — never a guessed pay type). */
var ONE_TIME_CLINICAL_BY_KEY = {
  psychiatric_consult: 'מעקב פסיכיאטרי', psychiatric_diagnosis: 'אינטייק',
  // 2026-11-16: the two billing-priced psychiatric services (same pay rules: a
  // follow-up pays followupRate, an intake pays intakeRate).
  psychiatric_followup: 'מעקב פסיכיאטרי', psychiatric_intake: 'אינטייק'
};
var ONE_TIME_CLINICAL_BY_FAMILY = { emdr: 'פרטני EMDR', cbt: 'פרטני CBT' };
/* The charge's treatmentType must be one the frozen v1 extra-charge contract
 * accepts (_extraIntentV1Error); anything else is written blank. */
var ONE_TIME_CHARGE_TREATMENT_TYPES = ['פרטני', 'פרטני CBT', 'פרטני EMDR', 'קבוצה', 'טיפול משפחתי', 'ליווי יומי בקהילה', 'מעקב פסיכיאטרי'];
var ONE_TIME_MAX_OPLOG = 40;
var ONE_TIME_FEED_PAST_DAYS = 60;

function _otsClinicalFor(row) {
  var key = String(row && row.key || ''), fam = String(row && row.family || '');
  if (_hasOwn(ONE_TIME_CLINICAL_BY_KEY, key)) return ONE_TIME_CLINICAL_BY_KEY[key];
  if (_hasOwn(ONE_TIME_CLINICAL_BY_FAMILY, fam)) return ONE_TIME_CLINICAL_BY_FAMILY[fam];
  return '';
}
function _otsIsSingle(row) {
  var unit = String(row && row.unit || '');
  return _pkgInt(row.sessions) === 1 && (unit === 'per_session_pack' || unit === 'flat') && !!_otsClinicalFor(row);
}
function _otsCatalogRows() {
  var sh = _ss().getSheetByName(PACKAGE_CATALOG_SHEET);
  return sh ? _readAll(sh, PACKAGE_CATALOG_HEADERS) : [];
}
function _otsRows() {
  var sh = _ss().getSheetByName(ONE_TIME_SESSIONS_SHEET);
  return sh ? _readAll(sh, ONE_TIME_SESSION_HEADERS) : [];
}
function _otsIsoDateOrNull(v) {
  var t = String(v == null ? '' : v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) && _coverageDateISO(t) === t ? t : null;
}
function _otsTimeOrNull(v) {
  var t = String(v == null ? '' : v).trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : null;
}
function _otsMoneyScopeOps(payload) { return String(payload && payload.moneyScope || '') === 'ops'; }
function _otsOpLog(row) {
  try { var l = JSON.parse(String(row.opLog || '[]')); return Array.isArray(l) ? l : []; } catch (_) { return []; }
}
function _otsHasOp(row, opId) {
  return !!opId && _otsOpLog(row).some(function (e) { return e && e.opId === opId; });
}
function _otsPushOp(row, entry) {
  var log = _otsOpLog(row);
  log.push(entry);
  if (log.length > ONE_TIME_MAX_OPLOG) log = log.slice(log.length - ONE_TIME_MAX_OPLOG);
  row.opLog = JSON.stringify(log);
}
/* Browser view (internal proxy). `amount` is SHEKELS and is a money key, so the
 * Node proxy strips it for an operational session. No agorot / epoch / hash. */
function _otsView(r) {
  return {
    id: String(r.id), clientId: String(r.clientId), patientName: String(r.patientName || ''),
    catalogKey: String(r.catalogKey || ''), clinicalTreatmentType: String(r.clinicalTreatmentType || ''),
    amount: _pkgInt(r.priceAgorot) / 100,
    therapist: String(r.therapist || ''), date: String(r.date || ''), time: String(r.time || ''),
    location: String(r.location || ''), note: String(r.note || ''),
    status: String(r.status || ''), statusReason: String(r.statusReason || ''),
    chargeId: String(r.chargeId || ''), sessionLogId: String(r.sessionLogId || ''),
    revision: _pkgInt(r.revision) || 1,
    createdAt: String(r.createdAt || ''), createdBy: String(r.createdBy || ''),
    updatedAt: String(r.updatedAt || ''), updatedBy: String(r.updatedBy || '')
  };
}
/* The charge the browser creates through the durable extra-charge protocol. */
function _otsChargeDraft(r) {
  var billing = '';
  try { billing = _clinicalToBilling(r.clinicalTreatmentType); } catch (_) { billing = ''; }
  return {
    id: String(r.chargeId), clientId: String(r.clientId),
    description: 'טיפול חד פעמי — ' + String(r.clinicalTreatmentType) + ' · ' + String(r.therapist) + ' · ' + String(r.date) + ' ' + String(r.time),
    amount: _pkgInt(r.priceAgorot) / 100,
    billingType: ONE_TIME_BILLING_TYPE, chargeDate: String(r.date), billingDay: '',
    notes: 'oneTimeSession:' + String(r.id),
    treatmentType: ONE_TIME_CHARGE_TREATMENT_TYPES.indexOf(billing) >= 0 ? billing : '',
    frequencyPerWeek: ''
  };
}

/* GET getOneTimeServices (proxy; MONEY action — the proxy refuses it for ops):
 * the active single-session catalog rows with their server-computed price. */
function _otsServices() {
  var rows = _pkgActiveRows(_otsCatalogRows());
  var out = [];
  rows.forEach(function (r) {
    if (!_otsIsSingle(r)) return;
    var q = _pkgComputeQuote(r, 0);
    if (!q.ok || q.grossAgorot == null) return;
    out.push({ key: String(r.key), family: String(r.family), tier: String(r.tier),
      clinicalTreatmentType: _otsClinicalFor(r), amount: q.grossAgorot / 100 });
  });
  return { ok: true, services: out, catalogReady: rows.length > 0 };
}

/* GET getOneTimeSessions (proxy): every session, newest date first. */
function _otsList() {
  var rows = _otsRows().map(_otsView);
  rows.sort(function (a, b) { return (b.date + b.time) < (a.date + a.time) ? -1 : (b.date + b.time) > (a.date + a.time) ? 1 : 0; });
  return { ok: true, sessions: rows };
}

/* GET getOneTimeSessionsFeed (ONE_TIME_SESSIONS_SECRET): the therapists app's
 * PRICE-FREE projection, built field by field (an allowlist — never "copy the
 * row and delete the price"). The current client name/phone wins over the
 * snapshot. Window: from ONE_TIME_FEED_PAST_DAYS ago onward. */
var ONE_TIME_FEED_KEYS = ['id', 'patientName', 'phone', 'therapist', 'date', 'time', 'location', 'status', 'clinicalTreatmentType', 'catalogKey'];
function _otsFeed() {
  var clientsSh = _ss().getSheetByName('Clients');
  var byId = {};
  if (clientsSh) _readAll(clientsSh, CLIENTS_HEADERS).forEach(function (c) { byId[String(c.id)] = c; });
  var from = new Date(_todayISODate() + 'T00:00:00Z');
  from.setUTCDate(from.getUTCDate() - ONE_TIME_FEED_PAST_DAYS);
  var fromIso = from.toISOString().slice(0, 10);
  var out = [];
  _otsRows().forEach(function (r) {
    if (String(r.date || '') < fromIso) return;
    var c = byId[String(r.clientId)];
    out.push({
      id: String(r.id),
      patientName: String(c && c.name ? c.name : r.patientName || '').trim(),
      phone: _recoverPhone(c && c.phone ? c.phone : r.phone),
      therapist: String(r.therapist || ''), date: String(r.date || ''), time: String(r.time || ''),
      location: String(r.location || ''), status: String(r.status || ''),
      clinicalTreatmentType: String(r.clinicalTreatmentType || ''), catalogKey: String(r.catalogKey || '')
    });
  });
  out.sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : (a.date + a.time) > (b.date + b.time) ? 1 : 0; });
  return { ok: true, sessions: out };
}

function _otsFindIndex(sh, id) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}
function _otsWriteRow(sh, rowNum, row) {
  sh.getRange(rowNum, 1, 1, ONE_TIME_SESSION_HEADERS.length).setValues([_pkgRowToCells(ONE_TIME_SESSION_HEADERS, row)]);
}
/* Another SCHEDULED session that would collide: the same patient at the same
 * date+time, or the same therapist at the same date+time. */
/* OUT's own one-time sessions are authoritative immediately, while the
 * THR diary may mirror them only after the next background feed. Check WHOLE
 * reserved slots here so two requests at 10:00 and 10:30 cannot both pass just
 * because they have different start times. The 60-minute protective window is
 * the same conservative default as the THR appointment conflict engine. */
var OTS_SLOT_DURATION_MIN = 60;
function _otsClockMinutes(t) {
  var p = String(t == null ? '' : t).split(':');
  return p.length === 2 ? (+p[0] * 60 + +p[1]) : -1;
}
function _otsConflict(rows, cand, exceptId) {
  var candStart = _otsClockMinutes(cand.time);
  if (candStart < 0) return 'bad_time';
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (String(r.id) === String(exceptId || '') || String(r.status) !== 'scheduled') continue;
    if (String(r.date) !== cand.date) continue;
    var otherStart = _otsClockMinutes(r.time);
    if (otherStart < 0) return 'calendar_unavailable'; // malformed retained row must not certify free
    if (!(candStart < otherStart + OTS_SLOT_DURATION_MIN && otherStart < candStart + OTS_SLOT_DURATION_MIN)) continue;
    if (String(r.clientId) === cand.clientId) return 'duplicate_session';
    if (String(r.therapist) === cand.therapist) return 'therapist_busy';
  }
  return '';
}
/* Shared field validation for create / update. Returns {error} or the clean fields. */
function _otsFields(s, needAll) {
  var f = {};
  if (needAll || s.therapist !== undefined) {
    f.therapist = _therapistNameOrNull(s.therapist);
    if (!f.therapist || _getTherapistNames().names.indexOf(f.therapist) < 0) return { error: 'unknown_therapist' };
  }
  if (needAll || s.date !== undefined) { f.date = _otsIsoDateOrNull(s.date); if (!f.date) return { error: 'bad_date' }; }
  if (needAll || s.time !== undefined) { f.time = _otsTimeOrNull(s.time); if (!f.time) return { error: 'bad_time' }; }
  if (needAll || s.location !== undefined) {
    f.location = _pkgText(s.location, 60);
    if (String(s.location == null ? '' : s.location).length > 60) return { error: 'bad_location' };
  }
  if (needAll || s.note !== undefined) {
    if (String(s.note == null ? '' : s.note).length > 300) return { error: 'note_too_long' };
    f.note = _pkgText(s.note, 300);
  }
  return f;
}

/* One-time therapist availability comes from the THR application's OWN
 * Schedule + weekly assignments, never from stale browser calendars. This is
 * a dedicated price-free, read-only server-to-server query. Fail CLOSED if its
 * secret is absent, backend unavailable, schedule incomplete, or answer
 * malformed: an unchecked booking must not be created or moved. We do not
 * change the existing Coordinators busy feed/credential. */
var OTS_THERAPIST_BUSY_URL = 'https://ezone-therapists.up.railway.app/feeds/out-one-time-busy';
/* Canonical patient key for the busy query: the phone stored on the EXACT
 * Clients row (never browser input). '' when the client or phone is unusable. */
function _otsPatientPhone(clientId) {
  var sh = _ss().getSheetByName('Clients'), phone = '', found = false;
  if (!sh) return { found: false, phone: '' };
  _readAll(sh, CLIENTS_HEADERS).forEach(function (c) {
    if (String(c.id) === String(clientId)) { found = true; phone = _recoverPhone(c.phone); }
  });
  return { found: found, phone: /^0\d{8,9}$/.test(phone) ? phone : '' };
}
/* POST (phone in the JSON body, never the URL). Success MUST be
 * {ok:true, busy:<boolean>, patientChecked:true}: an old therapist-only reply
 * (no patientChecked) is refused. Nothing sensitive is logged. */
function _otsExternalBusy(therapist, date, time, excludeId, patientPhone) {
  if (!/^0\d{8,9}$/.test(String(patientPhone || ''))) return 'patient_key_missing';
  var key = String(PropertiesService.getScriptProperties().getProperty('OUT_ONE_TIME_BUSY_SECRET') || '');
  if (key.length < 32) return 'calendar_unavailable';
  try {
    var body = { therapist: String(therapist), date: String(date), time: String(time), patientPhone: String(patientPhone) };
    if (excludeId) body.excludeOneTimeId = String(excludeId);
    var resp = UrlFetchApp.fetch(OTS_THERAPIST_BUSY_URL, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(body),
      headers: { 'X-One-Time-Busy-Secret': key },
      muteHttpExceptions: true, followRedirects: true
    });
    if (resp.getResponseCode() !== 200) return 'calendar_unavailable';
    var data = JSON.parse(resp.getContentText());
    if (!data || data.ok !== true || typeof data.busy !== 'boolean' || data.patientChecked !== true) return 'calendar_unavailable';
    return data.busy ? 'therapist_busy_existing' : '';
  } catch (_) {
    return 'calendar_unavailable';
  }
}

/* POST createOneTimeSession (proxy; MONEY action). Idempotent by the client
 * UUID: the same id + the same payload answers the stored row (duplicate:true)
 * at any later time; the same id + a different payload is refused. */
function _otsCreate(payload) {
  if (_otsMoneyScopeOps(payload)) return { ok: false, error: 'forbidden_money_action' };
  var s = (payload && payload.session) || {};
  var id = String(s.id == null ? '' : s.id).trim();
  if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'bad_id' };
  var clientId = String(s.clientId == null ? '' : s.clientId).trim();
  if (!clientId || clientId.length > 120) return { ok: false, error: 'client_not_found' };
  var catalogKey = String(s.catalogKey == null ? '' : s.catalogKey).trim();
  if (!/^[a-z0-9_]{1,60}$/.test(catalogKey)) return { ok: false, error: 'invalid_service' };
  var f = _otsFields(s, true);
  if (f.error) return { ok: false, error: f.error };
  var canonical = { clientId: clientId, catalogKey: catalogKey, therapist: f.therapist, date: f.date, time: f.time, location: f.location, note: f.note };
  var hash = _pkgSha256Hex(_pkgCanonicalJson(canonical));
  var user = _requestUser(payload);
  // Idempotent replay must succeed EVEN if the remote calendar is now busy
  // with this exact booking or its source feed is temporarily unavailable.
  // This is a read-only fast path; the locked writer repeats the same ID guard.
  var known = _otsRows();
  for (var pre = 0; pre < known.length; pre++) {
    if (String(known[pre].id) !== id) continue;
    if (String(known[pre].payloadHash) !== hash) return { ok: false, error: 'id_conflict' };
    return { ok: true, duplicate: true, session: _otsView(known[pre]), charge: _otsChargeDraft(known[pre]) };
  }
  // Preserve the original service/client-validation precedence: an inactive
  // or non-single catalog item is an invalid_service, not a slot conflict.
  // The locked path repeats these exact checks on current source data.
  var prePatient = _otsPatientPhone(clientId);
  if (!prePatient.found) return { ok: false, error: 'client_not_found' };
  var preCatalog = _pkgActiveRowByKey(_otsCatalogRows(), catalogKey);
  if (!preCatalog || !_otsIsSingle(preCatalog)) return { ok: false, error: 'invalid_service' };
  var preQuote = _pkgComputeQuote(preCatalog, 0);
  if (!preQuote.ok || !_pkgIsIntInRange(preQuote.grossAgorot, 1, PACKAGE_MAX_AGOROT))
    return { ok: false, error: 'invalid_service' };
  // Reject a known overlapping OUT-owned session cheaply, before the remote
  // read. The same check runs again under lock after preflight, because another
  // OUT booking may be created while the cross-app request is in flight.
  var preflightLocal = _otsConflict(known, {
    clientId: clientId, therapist: f.therapist, date: f.date, time: f.time
  }, '');
  if (preflightLocal) return { ok: false, error: preflightLocal };
  // The THR/house source can be slow. NEVER hold the OUT ScriptLock while
  // doing a cross-app network request: this lock also serves finance writes.
  var preflightBusy = _otsExternalBusy(f.therapist, f.date, f.time, '', prePatient.phone);
  if (preflightBusy) return { ok: false, error: preflightBusy };
  var lock = _pkgLock(10000);
  if (!lock) return { ok: false, error: 'busy' };
  try {
    var sh = _ensureSheet(ONE_TIME_SESSIONS_SHEET, ONE_TIME_SESSION_HEADERS);
    var rows = _readAll(sh, ONE_TIME_SESSION_HEADERS);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) !== id) continue;
      if (String(rows[i].payloadHash) !== hash) return { ok: false, error: 'id_conflict' };
      return { ok: true, duplicate: true, session: _otsView(rows[i]), charge: _otsChargeDraft(rows[i]) };
    }
    var clientsSh = _ss().getSheetByName('Clients');
    var client = null;
    if (clientsSh) _readAll(clientsSh, CLIENTS_HEADERS).forEach(function (c) { if (String(c.id) === clientId) client = c; });
    if (!client) return { ok: false, error: 'client_not_found' };
    // The patient key checked remotely must still be the source's key.
    if (_recoverPhone(client.phone) !== prePatient.phone) return { ok: false, error: 'source_changed' };
    var cat = _pkgActiveRowByKey(_otsCatalogRows(), catalogKey);
    if (!cat || !_otsIsSingle(cat)) return { ok: false, error: 'invalid_service' };
    var q = _pkgComputeQuote(cat, 0);
    if (!q.ok || !_pkgIsIntInRange(q.grossAgorot, 1, PACKAGE_MAX_AGOROT)) return { ok: false, error: 'invalid_service' };
    // Recheck against the freshest OUT rows under lock; a second OUT writer
    // may have booked the slot while the THR preflight was in progress.
    var conflict = _otsConflict(rows, { clientId: clientId, therapist: f.therapist, date: f.date, time: f.time }, '');
    if (conflict) return { ok: false, error: conflict };
    var now = new Date().toISOString();
    var row = {
      id: id, clientId: clientId, patientName: String(client.name || '').trim(), phone: _recoverPhone(client.phone),
      catalogKey: catalogKey, catalogRowId: String(cat.id), catalogEpoch: _pkgInt(cat.epoch),
      clinicalTreatmentType: _otsClinicalFor(cat), priceAgorot: q.grossAgorot,
      therapist: f.therapist, date: f.date, time: f.time, location: f.location, note: f.note,
      status: 'scheduled', statusReason: '', chargeId: 'ots-' + id, sessionLogId: '',
      payloadHash: hash, revision: 1, opLog: '',
      createdAt: now, createdBy: user, updatedAt: now, updatedBy: user
    };
    _otsPushOp(row, { op: 'create', at: now, by: user });
    sh.appendRow(_pkgRowToCells(ONE_TIME_SESSION_HEADERS, row));
    return { ok: true, created: true, session: _otsView(row), charge: _otsChargeDraft(row) };
  } finally { _pkgUnlock(lock); }
}

/* Locked read-modify-write of ONE session row with op-id idempotency and an
 * expectedRevision guard. `mutate(row, rows)` returns an error code or ''. */
function _otsMutate(payload, mutate) {
  if (_otsMoneyScopeOps(payload)) return { ok: false, error: 'forbidden_money_action' };
  var id = String(payload && payload.id || '').trim();
  if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'bad_id' };
  var opId = String(payload && payload.opId || '').trim();
  if (!PACKAGE_UUID_RE.test(opId)) return { ok: false, error: 'bad_op_id' };
  var user = _requestUser(payload);
  var lock = _pkgLock(10000);
  if (!lock) return { ok: false, error: 'busy' };
  try {
    var sh = _ss().getSheetByName(ONE_TIME_SESSIONS_SHEET);
    if (!sh) return { ok: false, error: 'not_found' };
    _ensureSheet(ONE_TIME_SESSIONS_SHEET, ONE_TIME_SESSION_HEADERS);
    var rows = _readAll(sh, ONE_TIME_SESSION_HEADERS);
    var row = null;
    rows.forEach(function (r) { if (String(r.id) === id) row = r; });
    if (!row) return { ok: false, error: 'not_found' };
    if (_otsHasOp(row, opId)) return { ok: true, replayed: true, session: _otsView(row) };
    var expected = payload.expectedRevision;
    if (expected === undefined || expected === null || _pkgInt(expected) !== (_pkgInt(row.revision) || 1)) return { ok: false, error: 'revision_conflict', session: _otsView(row) };
    var err = mutate(row, rows, user);
    if (err) return { ok: false, error: err };
    var now = new Date().toISOString();
    row.revision = (_pkgInt(row.revision) || 1) + 1;
    row.updatedAt = now; row.updatedBy = user;
    _otsPushOp(row, { op: String(payload.action || ''), opId: opId, at: now, by: user, status: String(row.status) });
    var rowNum = _otsFindIndex(sh, id);
    if (rowNum < 0) return { ok: false, error: 'not_found' };
    _otsWriteRow(sh, rowNum, row);
    return { ok: true, session: _otsView(row) };
  } finally { _pkgUnlock(lock); }
}

/* POST updateOneTimeSession: reschedule / change therapist, location, note —
 * a SCHEDULED session only. The linked charge keeps its own date (a one-off
 * charge is not editable; see the user guide). */
function _otsUpdate(payload) {
  var s = (payload && payload.changes) || {};
  var f = _otsFields(s, false);
  if (f.error) return { ok: false, error: f.error };
  if (!Object.keys(f).length) return { ok: false, error: 'no_changes' };
  // Preflight a move without the global lock. The locked _otsMutate will
  // check expectedRevision, opId replay, status and OUT-local conflicts again.
  // Never preflight note/location-only edits, unauthorized writes or replays.
  var checkedKey = '';
  var preId = String(payload && payload.id || '').trim();
  var preOpId = String(payload && payload.opId || '').trim();
  if (!_otsMoneyScopeOps(payload) && PACKAGE_UUID_RE.test(preId) && PACKAGE_UUID_RE.test(preOpId)) {
    var preRows = _otsRows(), original = null;
    preRows.forEach(function (r) { if (String(r.id) === preId) original = r; });
    if (original && String(original.status) === 'scheduled' &&
        !_otsHasOp(original, preOpId) &&
        payload.expectedRevision !== undefined &&
        _pkgInt(payload.expectedRevision) === (_pkgInt(original.revision) || 1)) {
      var target = { clientId: String(original.clientId),
        therapist: f.therapist || String(original.therapist),
        date: f.date || String(original.date), time: f.time || String(original.time) };
      if (target.therapist !== String(original.therapist) ||
          target.date !== String(original.date) ||
          target.time !== String(original.time)) {
        // This exact OUT conflict is checked again under lock after preflight.
        var localMoveConflict = _otsConflict(preRows, target, original.id);
        if (localMoveConflict) return { ok: false, error: localMoveConflict };
        var movePatient = _otsPatientPhone(original.clientId);
        var preflightError = _otsExternalBusy(target.therapist, target.date, target.time, original.id, movePatient.phone);
        if (preflightError) return { ok: false, error: preflightError };
        checkedKey = [target.therapist, target.date, target.time, movePatient.phone].join('|');
      }
    }
  }
  return _otsMutate(payload, function (row, rows) {
    if (String(row.status) !== 'scheduled') return 'not_scheduled';
    var cand = { clientId: String(row.clientId), therapist: f.therapist || String(row.therapist), date: f.date || String(row.date), time: f.time || String(row.time) };
    var conflict = _otsConflict(rows, cand, row.id);
    if (conflict) return conflict;
    // A move is only valid if exactly this target + the source's CURRENT
    // patient phone were checked remotely before the lock.
    if (cand.therapist !== String(row.therapist) || cand.date !== String(row.date) || cand.time !== String(row.time)) {
      var lockedPhone = _otsPatientPhone(row.clientId).phone;
      if (!checkedKey || checkedKey !== [cand.therapist, cand.date, cand.time, lockedPhone].join('|')) return 'source_changed';
    }
    // Outpatient overlap and revision checks remain locked. Remote THR
    // availability was verified before acquiring the global lock.
    Object.keys(f).forEach(function (k) { row[k] = f[k]; });
    return '';
  });
}

/* POST cancelOneTimeSession: a scheduled (or therapist-cancelled) session is
 * closed with a required reason. Money is NOT touched here: the card then
 * offers the existing charge removal for an UNPAID linked charge, and flags a
 * PAID one «שולם — לבדיקת זיכוי». */
function _otsCancel(payload) {
  var reason = _pkgText(payload && payload.reason, 200);
  if (reason.length < 2 || String(payload && payload.reason || '').length > 200) return { ok: false, error: 'bad_reason' };
  return _otsMutate(payload, function (row) {
    var st = String(row.status);
    if (st !== 'scheduled' && st !== 'therapist_cancelled') return 'not_cancellable';
    row.status = 'cancelled';
    row.statusReason = reason;
    return '';
  });
}

/* The ONE outcome writer (therapists receiver + ורד's markOneTimeSession).
 * Writes the SessionLog row 'ots::<id>' and the session status under ONE lock.
 * Never touches Clients / creditsOwed. */
function _otsRecordOutcome(payload, source) {
  var id = String(payload && (source === 'therapists' ? payload.oneTimeSessionId : payload.id) || '').trim();
  if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'bad_id', reason: 'bad_id' };
  var outcome = String(payload && payload.outcome || '').trim();
  // A one-time session is outside the package: there is no credit to grant. A patient's
  // advance cancellation of one is ורד's «ביטול» here (reason + charge review), never an outcome.
  if (outcome === 'patient_cancelled_notice') return { ok: false, error: 'one_time_outcome_rejected', reason: 'one_time_outcome_rejected' };
  if (!_hasOwn(ONE_TIME_OUTCOME_STATUS, outcome)) return { ok: false, error: 'unknown_outcome', reason: 'unknown_outcome' };
  if (source !== 'therapists' && _otsMoneyScopeOps(payload)) return { ok: false, error: 'forbidden_money_action' };
  var user = source === 'therapists' ? '' : _requestUser(payload);
  var lock = _pkgLock(10000);
  if (!lock) return { ok: false, error: 'busy', reason: 'busy' };
  try {
    var sh = _ss().getSheetByName(ONE_TIME_SESSIONS_SHEET);
    if (!sh) return { ok: false, error: 'not_found', reason: 'not_found' };
    var rows = _readAll(sh, ONE_TIME_SESSION_HEADERS), row = null;
    rows.forEach(function (r) { if (String(r.id) === id) row = r; });
    if (!row) return { ok: false, error: 'not_found', reason: 'not_found' };
    if (String(row.status) === 'cancelled') return { ok: false, error: 'session_cancelled', reason: 'session_cancelled' };
    if (source === 'therapists') {
      // the therapist named in the event must be the one the session is booked with
      // 2026-12-03: compared after the same canonicalisation recordSessionOutcome uses (invisible
      // characters, spacing, the listed roster aliases) — a roster spelling of the SAME therapist matches
      if (_canonicalTherapistName(payload.therapist) !== _canonicalTherapistName(row.therapist)) return { ok: false, error: 'therapist_mismatch', reason: 'therapist_mismatch' };
      // A stale cross-app approval must never overwrite a DIFFERENT result that already
      // reached OUT (operator correction or earlier event). Same-outcome replays pass.
      var curSt = String(row.status);
      if ((curSt === 'completed' || curSt === 'no_show' || curSt === 'therapist_cancelled') && curSt !== ONE_TIME_OUTCOME_STATUS[outcome]) return { ok: false, error: 'source_outcome_conflict', reason: 'source_outcome_conflict' };
    } else {
      var opId = String(payload.opId || '').trim();
      if (!PACKAGE_UUID_RE.test(opId)) return { ok: false, error: 'bad_op_id' };
      if (_otsHasOp(row, opId)) return { ok: true, replayed: true, session: _otsView(row) };
      if (payload.expectedRevision === undefined || _pkgInt(payload.expectedRevision) !== (_pkgInt(row.revision) || 1)) return { ok: false, error: 'revision_conflict', session: _otsView(row) };
    }
    if (outcome !== 'therapist_cancelled' && String(row.date) > _todayISODate()) return { ok: false, error: 'session_in_future', reason: 'session_in_future' };
    var clinical = String(row.clinicalTreatmentType);
    var billingType;
    try { billingType = _clinicalToBilling(clinical); } catch (_) { return { ok: false, error: 'unknown_type', reason: 'unknown_type' }; }
    var sessionId = 'ots::' + id;
    var logSh = _ensureSheet('SessionLog', SESSION_LOG_HEADERS);
    var logRows = _readAll(logSh, SESSION_LOG_HEADERS), oldLog = null;
    logRows.forEach(function (r) { if (String(r.sessionId) === sessionId) oldLog = r; });
    // A student is never paid (2026-12-24), so no rate is needed; everyone else still fails closed.
    var student = _isStudentSession(String(row.therapist), payload, source, oldLog);
    var therapistPay = 0;
    if (!student) {
      try { therapistPay = _computeSessionPay(outcome, String(row.therapist), clinical, billingType); }
      catch (_) { return { ok: false, error: 'unknown_therapist', reason: 'unknown_therapist' }; }
    }
    var forwarded = !!(oldLog && String(oldLog.forwardedToPayroll || '').trim() !== '');
    var logRow = {
      sessionId: sessionId, phone: _recoverPhone(row.phone), patientName: String(row.patientName || ''),
      clientId: String(row.clientId), therapist: String(row.therapist), clinicalTreatmentType: clinical,
      billingType: billingType, date: String(row.date), outcome: outcome,
      therapistPay: forwarded ? _toNumberOrZero(oldLog.therapistPay) : therapistPay,
      clientSessionValue: outcome === 'therapist_cancelled' ? 0 : _pkgInt(row.priceAgorot) / 100,
      sessionStatus: SESSION_STATUS_BY_OUTCOME[outcome], matchStatus: 'matched',
      recordedAt: new Date().toISOString(), creditStatus: 'one_time',
      forwardedToPayroll: forwarded ? String(oldLog.forwardedToPayroll).trim() : '',
      payModel: student ? (forwarded ? String(oldLog.payModel == null ? '' : oldLog.payModel).trim() : PAY_MODEL_STUDENT) : _therapistPayModel(String(row.therapist)), oneTimeSessionId: id
    };
    var cells = SESSION_LOG_HEADERS.map(function (h) { var v = logRow[h]; return v === undefined || v === null ? '' : v; });
    var idIdx = SESSION_LOG_HEADERS.indexOf('sessionId'), lastRow = logSh.getLastRow(), written = false;
    if (lastRow > 1) {
      var ids = logSh.getRange(2, idIdx + 1, lastRow - 1, 1).getValues();
      for (var k = 0; k < ids.length; k++) {
        if (String(ids[k][0]) === sessionId) { logSh.getRange(k + 2, 1, 1, SESSION_LOG_HEADERS.length).setValues([cells]); written = true; break; }
      }
    }
    if (!written) logSh.appendRow(cells);
    var now = new Date().toISOString();
    row.status = ONE_TIME_OUTCOME_STATUS[outcome];
    row.statusReason = '';
    row.sessionLogId = sessionId;
    row.revision = (_pkgInt(row.revision) || 1) + 1;
    row.updatedAt = now; row.updatedBy = user;
    _otsPushOp(row, { op: 'outcome', opId: source === 'therapists' ? '' : String(payload.opId), at: now, by: user || source, status: row.status });
    var rowNum = _otsFindIndex(sh, id);
    if (rowNum > 0) _otsWriteRow(sh, rowNum, row);
    return { ok: true, sessionId: sessionId, status: row.status, session: source === 'therapists' ? undefined : _otsView(row) };
  } finally { _pkgUnlock(lock); }
}

var SOURCE_GET_AUTH = {
  getData: 'OUTPATIENT_PROXY_SECRET',
  getPayments: 'OUTPATIENT_PROXY_SECRET',
  getCharges: 'OUTPATIENT_PROXY_SECRET',
  getSettings: 'OUTPATIENT_PROXY_SECRET',
  getExtraSessionRequests: 'OUTPATIENT_PROXY_SECRET',
  // Data-free authenticated rollout probes. Old OUT sources reject these
  // actions, so THR cannot mistakenly send v2 clinical/extra writes to v1.
  getTherapistsGroupContract: 'SESSION_OUTCOME_SECRET',
  getTherapistsExtraContract: 'EXTRA_SESSION_SECRET',
  getWinbackSource: 'WINBACK_SECRET',
  getDebtStatus: 'DEBT_STATUS_SECRET',
  getTreatmentPlans: 'TREATMENT_PLANS_SECRET',
  getHandoffStatus: 'HANDOFF_STATUS_SECRET',
  scanClientColumns: 'COLUMN_REPAIR_SECRET',
  getStopFlags: 'OUTPATIENT_PROXY_SECRET',
  getCapabilities: 'OUTPATIENT_PROXY_SECRET',
  getStopAlerts: 'STOP_ALERTS_SECRET',
  getMyStopAlerts: 'OUTPATIENT_PROXY_SECRET',
  getSessionLog: 'OUTPATIENT_PROXY_SECRET',
  getTherapistNames: 'OUTPATIENT_PROXY_SECRET',
  getContinuation: 'OUTPATIENT_PROXY_SECRET',
  getPackageOfferSummaries: 'OUTPATIENT_PROXY_SECRET',
  getTasks: 'OUTPATIENT_PROXY_SECRET',
  getActivity: 'OUTPATIENT_PROXY_SECRET',
  // 2026-12-01: reported payments + verification state (internal read; money).
  getPaymentVerifications: 'OUTPATIENT_PROXY_SECRET',
  getCredits: 'OUTPATIENT_PROXY_SECRET',
  getRemovedClients: 'OUTPATIENT_PROXY_SECRET',
  // One-time sessions (2026-11-11): internal reads + the therapists app's price-free feed.
  getOneTimeSessions: 'OUTPATIENT_PROXY_SECRET',
  getOneTimeServices: 'OUTPATIENT_PROXY_SECRET',
  getOneTimeSessionsFeed: 'ONE_TIME_SESSIONS_SECRET',
  // Lead meetings (2026-12-13): internal list + the therapists app's mirror feed (same secret as the OTS mirror).
  getLeadMeetings: 'OUTPATIENT_PROXY_SECRET',
  getLeadMeetingsFeed: 'ONE_TIME_SESSIONS_SECRET',
  // Package catalog (managers): price-free reads, their own scoped secret.
  getPackageCatalogPublic: 'PACKAGE_CATALOG_SECRET',
  getPackageRequestStatus: 'PACKAGE_CATALOG_SECRET'
};
var SOURCE_POST_AUTH = {
  getExtraChargeState: 'OUTPATIENT_PROXY_SECRET',
  reserveExtraCharge: 'OUTPATIENT_PROXY_SECRET',
  applyExtraCharge: 'OUTPATIENT_PROXY_SECRET',
  acknowledgeExtraCharge: 'OUTPATIENT_PROXY_SECRET',
  cancelExtraCharge: 'OUTPATIENT_PROXY_SECRET',
  resolveExtraChargeReview: 'OUTPATIENT_PROXY_SECRET',
  resolveRenewalReview: 'OUTPATIENT_PROXY_SECRET',
  cancelRenewal: 'OUTPATIENT_PROXY_SECRET',
  acknowledgeRenewal: 'OUTPATIENT_PROXY_SECRET',
  applyRenewal: 'OUTPATIENT_PROXY_SECRET',
  reserveRenewal: 'OUTPATIENT_PROXY_SECRET',
  // 2026-12-03: the Dashboard (server.js, never a browser) hands over a hospitalization credit whose amount
  // Sandra approved; its own secret, so it unlocks nothing else (CHANGELOG-active-patient-credit.md).
  receiveHospitalizationCredit: 'HOSPITAL_CREDIT_SECRET',
  // 2026-12-02: move a card's billing date past a cycle that is already paid (one cell; money).
  advancePaidCycle: 'OUTPATIENT_PROXY_SECRET',
  getRenewalState: 'OUTPATIENT_PROXY_SECRET',
  saveAll: 'OUTPATIENT_PROXY_SECRET',
  getData: 'OUTPATIENT_PROXY_SECRET',
  getPayments: 'OUTPATIENT_PROXY_SECRET',
  getCharges: 'OUTPATIENT_PROXY_SECRET',
  getSettings: 'OUTPATIENT_PROXY_SECRET',
  getWinbackSource: 'WINBACK_SECRET',
  getDebtStatus: 'DEBT_STATUS_SECRET',
  getTreatmentPlans: 'TREATMENT_PLANS_SECRET',
  getHandoffStatus: 'HANDOFF_STATUS_SECRET',
  flagStop: 'STOP_FLAG_SECRET',
  createLead: 'CREATE_LEAD_SECRET',
  scanClientColumns: 'COLUMN_REPAIR_SECRET',
  setClinicalType: 'CLINICAL_TYPE_SECRET',
  deactivateClient: 'DEACTIVATE_CLIENT_SECRET',
  requestExtraSession: 'EXTRA_SESSION_SECRET',
  approveExtraSession: 'OUTPATIENT_PROXY_SECRET',
  recordSessionOutcome: 'SESSION_OUTCOME_SECRET',
  // 2026-11-19: therapists Apps Script → email the payroll report to מורן. Dedicated secret.
  sendPayrollReport: 'PAYROLL_SEND_SECRET',
  correctSessionOutcome: 'OUTPATIENT_PROXY_SECRET',
  markForwarded: 'OUTPATIENT_PROXY_SECRET',
  getStopFlags: 'OUTPATIENT_PROXY_SECRET',
  createStopAlert: 'OUTPATIENT_PROXY_SECRET',
  getStopAlerts: 'STOP_ALERTS_SECRET',
  markStopAlertRead: 'STOP_ALERTS_SECRET',
  markStopAlertUnread: 'STOP_ALERTS_SECRET',
  resumeTreatmentAlert: 'OUTPATIENT_PROXY_SECRET',
  getMyStopAlerts: 'OUTPATIENT_PROXY_SECRET',
  getSessionLog: 'OUTPATIENT_PROXY_SECRET',
  getTherapistNames: 'OUTPATIENT_PROXY_SECRET',
  getContinuation: 'OUTPATIENT_PROXY_SECRET',
  saveContinuation: 'OUTPATIENT_PROXY_SECRET',
  syncContinuationMilestones: 'OUTPATIENT_PROXY_SECRET',
  previewContinuationMilestones: 'OUTPATIENT_PROXY_SECRET',
  getTasks: 'OUTPATIENT_PROXY_SECRET',
  getActivity: 'OUTPATIENT_PROXY_SECRET',
  createTask: 'OUTPATIENT_PROXY_SECRET',
  completeTask: 'OUTPATIENT_PROXY_SECRET',
  deferTask: 'OUTPATIENT_PROXY_SECRET',
  reassignTask: 'OUTPATIENT_PROXY_SECRET',
  withdrawTask: 'OUTPATIENT_PROXY_SECRET',
  logContact: 'OUTPATIENT_PROXY_SECRET',
  voidContact: 'OUTPATIENT_PROXY_SECRET',
  // 2026-12-01: payment verification — PAYMENT_CONTROLLER_USERS only (re-checked in the handlers).
  verifyPayment: 'OUTPATIENT_PROXY_SECRET',
  flagPayment: 'OUTPATIENT_PROXY_SECRET',
  resolveStopFlag: 'resolveStopFlag',
  mergeClients: 'OUTPATIENT_PROXY_SECRET',
  getRemovedClients: 'OUTPATIENT_PROXY_SECRET',
  restoreRemovedClient: 'OUTPATIENT_PROXY_SECRET',
  saveSettings: 'OUTPATIENT_PROXY_SECRET',
  savePayment: 'OUTPATIENT_PROXY_SECRET',
  updatePayment: 'OUTPATIENT_PROXY_SECRET',
  getCredits: 'OUTPATIENT_PROXY_SECRET',
  saveCredit: 'OUTPATIENT_PROXY_SECRET',
  savePaymentAmountOverride: 'OUTPATIENT_PROXY_SECRET',
  setPreferredHouse: 'OUTPATIENT_PROXY_SECRET',
  addTherapistToRoster: 'OUTPATIENT_PROXY_SECRET',
  repairStaleNextBilling: 'OUTPATIENT_PROXY_SECRET',
  saveCharge: 'OUTPATIENT_PROXY_SECRET',
  updateCharge: 'OUTPATIENT_PROXY_SECRET',
  removeCharge: 'OUTPATIENT_PROXY_SECRET',
  removePayment: 'OUTPATIENT_PROXY_SECRET',
  removeChargesForClient: 'OUTPATIENT_PROXY_SECRET',
  removePaymentsForClient: 'OUTPATIENT_PROXY_SECRET',
  removeLead: 'OUTPATIENT_PROXY_SECRET',
  // One-time sessions (2026-11-11): internal writes through the Node proxy only.
  createOneTimeSession: 'OUTPATIENT_PROXY_SECRET',
  updateOneTimeSession: 'OUTPATIENT_PROXY_SECRET',
  cancelOneTimeSession: 'OUTPATIENT_PROXY_SECRET',
  markOneTimeSession: 'OUTPATIENT_PROXY_SECRET',
  // Lead meetings (2026-12-13): internal writes through the Node proxy only. No money.
  createLeadMeeting: 'OUTPATIENT_PROXY_SECRET',
  updateLeadMeeting: 'OUTPATIENT_PROXY_SECRET',
  cancelLeadMeeting: 'OUTPATIENT_PROXY_SECRET',
  reportLeadMeeting: 'OUTPATIENT_PROXY_SECRET',
  // Package catalog: managers submit with their own secret; every admin
  // action ALSO needs the CATALOG_ADMIN assertion (see _sourceAuthOk).
  createPackageRequest: 'PACKAGE_REQUEST_SECRET',
  adminGetPackageCatalog: 'OUTPATIENT_PROXY_SECRET',
  adminSeedPackageCatalog: 'OUTPATIENT_PROXY_SECRET',
  adminSavePackageCatalogRow: 'OUTPATIENT_PROXY_SECRET',
  adminQuotePackage: 'OUTPATIENT_PROXY_SECRET',
  adminListPackageRequests: 'OUTPATIENT_PROXY_SECRET',
  adminAdjustPackageRequest: 'OUTPATIENT_PROXY_SECRET',
  adminApprovePackageRequest: 'OUTPATIENT_PROXY_SECRET',
  adminAttachPackageRequest: 'OUTPATIENT_PROXY_SECRET',
  adminCreatePackageRequest: 'OUTPATIENT_PROXY_SECRET',
  adminSetPackageRequestStatus: 'OUTPATIENT_PROXY_SECRET',
  adminDeletePackageRequest: 'OUTPATIENT_PROXY_SECRET',
  adminResetPackageRequest: 'OUTPATIENT_PROXY_SECRET'
};

function _sourceAuthOk(action, method, params, payload) {
  var policy = method === 'GET' ? SOURCE_GET_AUTH : SOURCE_POST_AUTH;
  if (typeof action !== 'string' || !Object.prototype.hasOwnProperty.call(policy, action)) return false;
  var key = policy[action];
  // Match the existing receiver's dispatch exactly: a BODY secret selects the
  // phone receiver, not a query parameter or the Node-only proxySecret field.
  if (key === 'resolveStopFlag') {
    key = payload && payload.secret != null ? 'STOP_FLAG_SECRET' : 'OUTPATIENT_PROXY_SECRET';
  }
  var supplied = Object.assign({}, params || {}, payload || {});
  var field = key === 'OUTPATIENT_PROXY_SECRET' ? 'proxySecret' : 'secret';
  var got = supplied[field];
  if (key === 'STOP_FLAG_SECRET' && action === 'resolveStopFlag') got = payload.secret;
  var expected = PropertiesService.getScriptProperties().getProperty(key);
  if (typeof expected !== 'string' || !expected || typeof got !== 'string') return false;
  if (key === 'OUTPATIENT_PROXY_SECRET' && expected.trim().length < 32) return false;
  if (key === 'ONE_TIME_SESSIONS_SECRET' && expected.trim().length < 32) return false;
  if (key === 'PAYROLL_SEND_SECRET' && expected.trim().length < 32) return false;
  if (key === 'HOSPITAL_CREDIT_SECRET' && expected.trim().length < 32) return false;
  if ((key === 'PACKAGE_CATALOG_SECRET' || key === 'PACKAGE_REQUEST_SECRET') && !_pkgConfigSecretOk(key, expected)) return false;
  if (got.length !== expected.length) return false;
  var diff = 0;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  if (diff !== 0) return false;
  // Vered-only package actions: the proxy key alone is NOT enough — a signed,
  // short-lived assertion minted after the server-verified CATALOG_ADMIN_PIN.
  if (method === 'POST' && Object.prototype.hasOwnProperty.call(PACKAGE_ADMIN_ACTIONS, action)) {
    return _pkgAdminAssertionOk(action, payload);
  }
  return true;
}

function doGet(e) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _json({ ok: false, error: 'recovery_pending' });
    var action = (e && e.parameter && e.parameter.action) || 'getData';
    if (!_sourceAuthOk(action, 'GET', e && e.parameter, null)) {
      return _json({ ok: false, error: 'unauthorized' });
    }
    if (action === 'getData')      return _json(_getData());
    if (action === 'getPayments')  return _json(_getPayments());
    if (action === 'getCharges')   return _json(_getCharges());
    if (action === 'getSettings')  return _json(_getSettings());
    if (action === 'getExtraSessionRequests') return _json(_getExtraSessionRequests());
    if (action === 'getTherapistsGroupContract') return _json({
      ok: true, protocol: 'out-thr-group-v1', participantKey: true, revisionAck: true
    });
    if (action === 'getTherapistsExtraContract') return _json({
      ok: true, protocol: 'out-thr-extra-v1', bookingRowId: true, replaySafe: true
    });
    if (action === 'getWinbackSource') {
      if (!_winbackAuthOk(e && e.parameter)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getWinbackSource());
    }
    if (action === 'getDebtStatus') {
      if (!_debtAuthOk(e && e.parameter)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getDebtStatus());
    }
    if (action === 'getTreatmentPlans') {
      if (!_treatmentPlansAuthOk(e && e.parameter)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getTreatmentPlans());
    }
    if (action === 'getHandoffStatus') {
      if (!_handoffStatusAuthOk(e && e.parameter)) return _json({ ok: false, error: 'unauthorized' });
      return _json(_getHandoffStatus(e && e.parameter));
    }
    if (action === 'scanClientColumns') {
      // READ-ONLY column-shift pre-condition scan (2026-07-06). Writes nothing.
      if (!_columnRepairAuthOk(e && e.parameter)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_scanClientColumns());
    }
    if (action === 'getStopFlags') return _json(_getStopFlags());
    if (action === 'getCapabilities') return _json(_getCapabilities());
    if (action === 'getStopAlerts') {
      if (!_stopAlertsAuthOk(e && e.parameter)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getStopAlerts());
    }
    if (action === 'getMyStopAlerts') {
      // INTERNAL minimal read (same trust level as createStopAlert) — the
      // outpatient app's own sent-state; no cross-app secret.
      return _json(_getMyStopAlerts());
    }
    if (action === 'getSessionLog') return _json(_getSessionLog());
    if (action === 'getTherapistNames') return _json(_getTherapistNames());
    if (action === 'getContinuation') return _json(_getContinuation());
    if (action === 'getPackageOfferSummaries') return _json(_pkgOfferSummaries());
    if (action === 'getTasks') return _json(_getTasks(e && e.parameter, { moneyScope: e && e.parameter && e.parameter.moneyScope }));
    if (action === 'getActivity') return _json(_getActivity(e && e.parameter, { moneyScope: e && e.parameter && e.parameter.moneyScope }));
    if (action === 'getPaymentVerifications') return _json(_getPaymentVerifications({ moneyScope: e && e.parameter && e.parameter.moneyScope }));
    // INTERNAL dashboard read (same trust level as getData): the credits /
    // refunds ledger. No new unauthenticated surface — the browser only ever
    // reaches this through the session-cookie-gated /api/sheets proxy.
    if (action === 'getCredits') return _json(_getCredits());
    // INTERNAL dashboard read (same trust level as getData): un-restored
    // Clients-removed tombstones, for the admin restore surface.
    if (action === 'getRemovedClients') return _json(_getRemovedClients());
    // One-time sessions (טיפול חד פעמי): internal list / services, cross-app price-free feed.
    if (action === 'getOneTimeSessions') return _json(_otsList());
    if (action === 'getOneTimeServices') return _json(_otsServices());
    if (action === 'getOneTimeSessionsFeed') return _json(_otsFeed());
    if (action === 'getLeadMeetings') return _json(_lmList());
    if (action === 'getLeadMeetingsFeed') return _json(_lmFeed());
    // Package catalog (managers): price-free explicit views only.
    if (action === 'getPackageCatalogPublic') return _json(_pkgPublicCatalog());
    if (action === 'getPackageRequestStatus') return _json(_pkgManagerStatus(e && e.parameter));
    return _json({ ok: false, error: 'unknown action: ' + action });
  } catch (err) {
    return _json({ ok: false, error: _pkgIsPackageAction(action) ? 'package_error' : String(err) });
  }
}

function doPost(e) {
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) return _json({ ok: false, error: 'recovery_pending' });
    var action = (e && e.parameter && e.parameter.action) || 'saveAll';
    var payload = {};
    if (e && e.postData && e.postData.contents) {
      try { payload = JSON.parse(e.postData.contents); } catch (err) {
        return _json({ ok: false, error: 'invalid_payload' });
      }
      if (payload && payload.action) action = payload.action;
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return _json({ ok: false, error: 'invalid_payload' });
    }
    if (!_sourceAuthOk(action, 'POST', e && e.parameter, payload)) {
      return _json({ ok: false, error: 'unauthorized' });
    }
    if (action === 'getExtraChargeState') return _json(_getExtraChargeState(payload));
    if (action === 'reserveExtraCharge') return _json(_reserveExtraCharge(payload));
    if (action === 'applyExtraCharge') return _json(_applyExtraCharge(payload));
    if (action === 'acknowledgeExtraCharge') return _json(_finishExtraCharge(payload, false, false));
    if (action === 'cancelExtraCharge') return _json(_finishExtraCharge(payload, true, false));
    if (action === 'resolveExtraChargeReview') return _json(_finishExtraCharge(payload, false, true));
    if (action === 'resolveRenewalReview') return _json(_resolveRenewalReview(payload));
    if (action === 'getRenewalState') return _json(_getRenewalState(payload));
    if (action === 'reserveRenewal') return _json(_reserveRenewal(payload));
    if (action === 'advancePaidCycle') return _json(_advancePaidCycle(payload));
    if (action === 'applyRenewal') return _json(_applyRenewal(payload));
    if (action === 'acknowledgeRenewal') return _json(_finishRenewal(payload, false));
    if (action === 'cancelRenewal') return _json(_finishRenewal(payload, true));
    if (action === 'saveAll') {
      return _json(_saveAll({
        leads:   Array.isArray(payload.leads)   ? payload.leads   : [],
        clients: Array.isArray(payload.clients) ? payload.clients : [],
        // ids the ✕ permanent-delete flow removed on purpose this save; any
        // other id missing from `clients` is PRESERVED (merge-don't-drop)
        // and logged as 'saveAll-diff-preserved'.
        explicitRemovedIds: Array.isArray(payload.explicitRemovedIds) ? payload.explicitRemovedIds : [],
        // the dataVersion the tab loaded, echoed back — _saveAll validates
        // (fail-open on absent/non-numeric).
        dataVersion: payload.dataVersion,
        // who/when: the session user the Railway proxy injected from the
        // SIGNED cookie (never client-controlled — the proxy overwrites it).
        user: _requestUser(payload),
        // OP-CRM-3A: the proxy-decided money scope ('full' | 'ops'); the proxy
        // refuses a browser-supplied value, so this is never client-controlled.
        moneyScope: payload.moneyScope
      }));
    }
    if (action === 'getData')     return _json(_getData());
    if (action === 'getPayments') return _json(_getPayments());
    if (action === 'getCharges')  return _json(_getCharges());
    if (action === 'getSettings') return _json(_getSettings());
    if (action === 'getWinbackSource') {
      var authParams = (e && e.parameter) || {};
      if (payload && payload.secret) authParams.secret = payload.secret;
      if (!_winbackAuthOk(authParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getWinbackSource());
    }
    if (action === 'getDebtStatus') {
      var debtParams = (e && e.parameter) || {};
      if (payload && payload.secret) debtParams.secret = payload.secret;
      if (!_debtAuthOk(debtParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getDebtStatus());
    }
    if (action === 'getTreatmentPlans') {
      var tpParams = (e && e.parameter) || {};
      if (payload && payload.secret) tpParams.secret = payload.secret;
      if (!_treatmentPlansAuthOk(tpParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getTreatmentPlans());
    }
    if (action === 'getHandoffStatus') {
      var hsParams = Object.assign({}, (e && e.parameter) || {}, payload || {});
      if (!_handoffStatusAuthOk(hsParams)) return _json({ ok: false, error: 'unauthorized' });
      return _json(_getHandoffStatus(hsParams));
    }
    if (action === 'flagStop') {
      var sfParams = (e && e.parameter) || {};
      if (payload && payload.secret) sfParams.secret = payload.secret;
      if (!_stopFlagAuthOk(sfParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_flagStop(payload));
    }
    if (action === 'createLead') {
      var clParams = (e && e.parameter) || {};
      if (payload && payload.secret) clParams.secret = payload.secret;
      if (!_createLeadAuthOk(clParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_createLead(payload));
    }
    if (action === 'scanClientColumns') {
      // READ-ONLY column-shift pre-condition scan (2026-07-06). Writes nothing.
      var scParams = (e && e.parameter) || {};
      if (payload && payload.secret) scParams.secret = payload.secret;
      if (!_columnRepairAuthOk(scParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_scanClientColumns());
    }
    if (action === 'setClinicalType') {
      var ctParams = (e && e.parameter) || {};
      if (payload && payload.secret) ctParams.secret = payload.secret;
      if (!_clinicalTypeAuthOk(ctParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_setClinicalType(payload));
    }
    if (action === 'sendPayrollReport') return _json(_sendPayrollReport(payload));
    if (action === 'deactivateClient') {
      var dcParams = (e && e.parameter) || {};
      if (payload && payload.secret) dcParams.secret = payload.secret;
      if (!_deactivateAuthOk(dcParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_deactivateClient(payload));
    }
    if (action === 'requestExtraSession') {
      var esParams = (e && e.parameter) || {};
      if (payload && payload.secret) esParams.secret = payload.secret;
      if (!_extraSessionAuthOk(esParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_requestExtraSession(payload));
    }
    if (action === 'approveExtraSession') return _json(_approveExtraSession(payload));
    if (action === 'recordSessionOutcome') {
      var soParams = (e && e.parameter) || {};
      if (payload && payload.secret) soParams.secret = payload.secret;
      if (!_sessionOutcomeAuthOk(soParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      // One-time session (טיפול חד פעמי): its own writer — outside the package
      // quota and the credit engine. The session row is authoritative.
      if (payload && payload.oneTimeSessionId != null && payload.oneTimeSessionId !== '') {
        return _json(_otsRecordOutcome(payload, 'therapists'));
      }
      // Cross-app receiver (therapists → /exec directly, no proxy): stamps
      // WHEN only — a caller-supplied `user` is never taken as updatedBy.
      return _json(_recordSessionOutcome(Object.assign({}, payload, { user: '' })));
    }
    if (action === 'correctSessionOutcome') {
      // Internal dashboard correction / add-missing-session path — מורן fixes an
      // outcome (or logs a session that was never recorded) from the payout
      // screen. Open, like the by-id resolveStopFlag / savePayment dashboard
      // writes (NOT the secured cross-app receiver). It runs the SAME
      // _recordSessionOutcome rules engine: pay + credit are RECOMPUTED and the
      // prior effect reversed (upsert by sessionId) — there is no raw amount
      // override. A new sessionId appends a fresh row; an existing one corrects in
      // place. forwardedToPayroll is preserved across the upsert.
      return _json(_recordSessionOutcome(payload, 'outpatient'));
    }
    if (action === 'markForwarded') {
      return _json(_markForwarded(payload));
    }
    if (action === 'getStopFlags') return _json(_getStopFlags());
    if (action === 'createStopAlert') {
      // INTERNAL write (same trust level as saveAll) — the outpatient app posts it
      // same-origin through the Node proxy; no cross-app secret.
      return _json(_createStopAlert(payload));
    }
    if (action === 'getStopAlerts') {
      var gsaParams = (e && e.parameter) || {};
      if (payload && payload.secret) gsaParams.secret = payload.secret;
      if (!_stopAlertsAuthOk(gsaParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_getStopAlerts());
    }
    if (action === 'markStopAlertRead') {
      var msaParams = (e && e.parameter) || {};
      if (payload && payload.secret) msaParams.secret = payload.secret;
      if (!_stopAlertsAuthOk(msaParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_markStopAlertRead(payload));
    }
    if (action === 'markStopAlertUnread') {
      var msuParams = (e && e.parameter) || {};
      if (payload && payload.secret) msuParams.secret = payload.secret;
      if (!_stopAlertsAuthOk(msuParams)) {
        return _json({ ok: false, error: 'unauthorized' });
      }
      return _json(_markStopAlertUnread(payload));
    }
    if (action === 'resumeTreatmentAlert') {
      // INTERNAL write (same trust level as createStopAlert) — the outpatient app
      // posts it same-origin through the Node proxy; no cross-app secret.
      return _json(_resumeTreatmentAlert(payload));
    }
    if (action === 'getMyStopAlerts') {
      // INTERNAL minimal read (same trust level as createStopAlert); no secret.
      return _json(_getMyStopAlerts());
    }
    if (action === 'getSessionLog') return _json(_getSessionLog());
    if (action === 'getTherapistNames') return _json(_getTherapistNames());
    if (action === 'getContinuation') return _json(_getContinuation());
    if (action === 'saveContinuation') return _json(_saveContinuation(payload));
    if (action === 'syncContinuationMilestones') return _json(_syncContinuationMilestones(payload));
    if (action === 'previewContinuationMilestones') return _json(_syncContinuationMilestones(payload, { dryRun: true }));
    if (action === 'getTasks') return _json(_getTasks(payload, payload));
    if (action === 'getActivity') return _json(_getActivity(payload, payload));
    if (action === 'createTask') return _json(_createTask(payload));
    if (action === 'completeTask') return _json(_completeTask(payload));
    if (action === 'deferTask') return _json(_deferTask(payload));
    if (action === 'reassignTask') return _json(_reassignTask(payload));
    if (action === 'withdrawTask') return _json(_withdrawTask(payload));
    if (action === 'logContact') return _json(_logContact(payload));
    if (action === 'voidContact') return _json(_voidContact(payload));
    if (action === 'verifyPayment') return _json(_verifyPayment(payload));
    if (action === 'flagPayment') return _json(_flagPayment(payload));
    if (action === 'resolveStopFlag') {
      // A request carrying a secret is the secured therapists-app receiver
      // (resolve by canonical phone, fail-closed). Without a secret it is the
      // internal dashboard path (resolve one row by id, proxy-key authenticated).
      if (payload && payload.secret != null) {
        return _json(_resolveStopFlagByPhone(payload));
      }
      return _json(_resolveStopFlag(payload.id, payload.resolvedBy));
    }
    if (action === 'mergeClients') {
      return _json(_mergeClients(payload));
    }
    // INTERNAL dashboard actions (same trust level as mergeClients): the
    // Clients-removed tombstone recovery surface.
    if (action === 'getRemovedClients') return _json(_getRemovedClients());
    if (action === 'restoreRemovedClient') return _json(_restoreRemovedClient(payload));
    if (action === 'saveSettings') {
      return _json(_saveSettings(payload.settings || {}));
    }
    if (action === 'savePayment' || action === 'updatePayment') {
      return _json(_upsertPayment(payload.payment));
    }
    if (action === 'getCredits') return _json(_getCredits());
    if (action === 'receiveHospitalizationCredit') return _json(_receiveHospitalizationCredit(payload));
    if (action === 'saveCredit') {
      // INTERNAL write (same trust level as savePayment) — the outpatient app
      // posts it same-origin through the session-cookie-gated Node proxy; no
      // cross-app secret, and no new public endpoint. createdBy/updatedBy come
      // from _requestUser: the `user` the PROXY overwrote from the SIGNED
      // session cookie, never a browser-supplied value.
      return _json(_upsertCredit(payload.credit, _requestUser(payload)));
    }
    if (action === 'savePaymentAmountOverride') {
      // INTERNAL write (same trust level as savePayment) — the outpatient app posts
      // it same-origin through the Node proxy; no cross-app secret.
      return _json(_setPaymentAmountOverride(payload));
    }
    if (action === 'addTherapistToRoster') {
      // INTERNAL names-only roster append (TherapistRates, blank rates) — full
      // money scope only; validated + idempotent in _addTherapistToRoster.
      return _json(_addTherapistToRoster(payload));
    }
    if (action === 'setPreferredHouse') {
      // INTERNAL single-cell write (בית מועדף) — same trust level as
      // savePaymentAmountOverride; validated in _setPreferredHouse.
      return _json(_setPreferredHouse(payload));
    }
    if (action === 'repairStaleNextBilling') {
      // One-off stale nextBillingDate repair. INTERNAL (same trust level as
      // savePayment — posted same-origin through the Node proxy; no cross-app
      // secret). Dry-run unless apply === '1'; apply single-cell-writes
      // nextBillingDate only, never _writeAll.
      var rsApply = (payload && payload.apply != null)
        ? payload.apply
        : (e && e.parameter && e.parameter.apply);
      return _json(_repairStaleNextBilling(rsApply, payload && payload.today, _requestUser(payload)));
    }
    if (action === 'saveCharge' || action === 'updateCharge') {
      return _json(_upsertCharge(payload.charge));
    }
    if (action === 'removeCharge') {
      var chgId = payload.id || (payload.charge && payload.charge.id) || '';
      return _json(_removeCharge(chgId));
    }
    if (action === 'removePayment') {
      var pmtId = payload.id || (payload.payment && payload.payment.id) || '';
      return _json(_removePayment(pmtId));
    }
    if (action === 'removeChargesForClient') {
      return _json(_removeChargesForClient(payload.clientId));
    }
    if (action === 'removePaymentsForClient') {
      return _json(_removePaymentsForClient(payload.clientId));
    }
    if (action === 'removeLead') return _json(_removeLead(payload.lead, _requestUser(payload)));
    if (action === 'createOneTimeSession') return _json(_otsCreate(payload));
    if (action === 'updateOneTimeSession') return _json(_otsUpdate(payload));
    if (action === 'cancelOneTimeSession') return _json(_otsCancel(payload));
    if (action === 'markOneTimeSession') return _json(_otsRecordOutcome(payload, 'outpatient'));
    if (action === 'createLeadMeeting') return _json(_lmCreate(payload));
    if (action === 'updateLeadMeeting') return _json(_lmUpdate(payload));
    if (action === 'cancelLeadMeeting') return _json(_lmCancel(payload));
    if (action === 'reportLeadMeeting') return _json(_lmReport(payload));
    // Package catalog. Managers: createPackageRequest (own secret, safe view).
    // Vered-only admin actions already passed the CATALOG_ADMIN assertion in
    // _sourceAuthOk above; each handler returns fixed error codes only.
    if (action === 'createPackageRequest') return _json(_pkgCreateRequest(payload));
    if (action === 'adminGetPackageCatalog') return _json(_pkgAdminGetCatalog());
    if (action === 'adminSeedPackageCatalog') return _json(_pkgAdminSeed(payload));
    if (action === 'adminSavePackageCatalogRow') return _json(_pkgAdminSaveRow(payload));
    if (action === 'adminQuotePackage') return _json(_pkgAdminQuote(payload));
    if (action === 'adminListPackageRequests') return _json(_pkgAdminList());
    if (action === 'adminAdjustPackageRequest') return _json(_pkgAdminAdjust(payload));
    if (action === 'adminApprovePackageRequest') return _json(_pkgAdminApprove(payload));
    if (action === 'adminCreatePackageRequest') return _json(_pkgAdminCreate(payload));
    if (action === 'adminSetPackageRequestStatus') return _json(_pkgAdminSetStatus(payload));
    if (action === 'adminAttachPackageRequest') return _json(_pkgAdminAttach(payload));
    if (action === 'adminDeletePackageRequest') return _json(_pkgAdminDelete(payload));
    if (action === 'adminResetPackageRequest') return _json(_pkgAdminReset(payload));
    return _json({ ok: false, error: 'unknown action: ' + action });
  } catch (err) {
    return _json({ ok: false, error: _pkgIsPackageAction(action) ? 'package_error' : String(err) });
  }
}

/* ===== Nightly integrity job (detection + backup) ===========================
 *
 * Second layer of defense after the _saveAll row-loss guard (2026-08-26
 * incident): a time-driven job (2:00 AM, project timezone Asia/Jerusalem —
 * pinned in appsscript.json) that DETECTS silent patient-row loss and keeps a
 * daily off-spreadsheet backup, independent of any save path.
 *
 * READ-ONLY contract: this job NEVER writes to the live Clients or Payments
 * sheets — not even a header relabel, which is why every live read goes
 * through getSheetByName (never _ensureSheet). Its only writes are Script
 * Properties, the separate EZONE-Backups spreadsheet, and the alert email.
 *
 * Three checks, in a FIXED ORDER (locked by test/nightly-integrity.test.js):
 *   1. Row-count sentinel — compare live row count/ids to the previous run's
 *      (Script Properties); a decrease whose ids lack a Clients-removed
 *      tombstone is the silent-loss signature. Runs BEFORE check 3: the
 *      missing rows' names are resolved from the NEWEST EXISTING snapshot
 *      (yesterday's), which the same-day snapshot overwrite would replace
 *      with a copy that no longer contains them.
 *   2. Orphan-payment sweep — every clientId across Payments must match a
 *      Clients row or a tombstone (orphaned payments were how the original
 *      incident surfaced).
 *   3. Daily snapshots — a short locked capture of Clients, Leads and both
 *      removal archives plus Payments, ClientCharges, Credits and FinancialOps,
 *      then verified values-only copies in EZONE-Backups.
 *      Clients retain 'outpatient-YYYY-MM-DD'; added datasets have explicit
 *      prefixes. Backup writes do not hold the app's script lock. Retention
 *      runs only after all eight snapshots and their manifest pass readback.
 *
 * Alerting: ONE email per run, ONLY when something is wrong (no daily noise),
 * to the ALERT_EMAIL Script Property. Fail-open: no property / send failure
 * -> Logger.log the full report, never throw.
 *
 * Install once by running setupIntegrityTrigger() from the editor. */

var INTEGRITY_PROP_LAST_COUNT  = 'INTEGRITY_LAST_COUNT';
var INTEGRITY_PROP_LAST_IDS    = 'INTEGRITY_LAST_IDS';
var INTEGRITY_PROP_LAST_RUN    = 'INTEGRITY_LAST_RUN';
var INTEGRITY_PROP_BACKUP_SSID = 'INTEGRITY_BACKUP_SSID';
var INTEGRITY_PROP_ALERT_EMAIL = 'ALERT_EMAIL';
var INTEGRITY_BACKUP_NAME      = 'EZONE-Backups';
var INTEGRITY_RETENTION_DAYS   = 30;
/* OP-03 #124 runtime fix. Google kills an Apps Script execution at 360 s and a
 * killed run cannot run its finally block. The legacy single-run backup took
 * 341-361 s in production (23-24 Nov 2026), so it now works in SEGMENTS: a
 * segment starts no new snapshot write after INTEGRITY_SEGMENT_BUDGET_MS,
 * records its progress and schedules a one-shot continuation. Every segment
 * re-captures the live sources under the capture lock and rewrites any
 * snapshot whose checksum changed, so the published set always equals ONE
 * capture instant (the last one). Final manifest + full readback validation
 * are unchanged. */
var INTEGRITY_SEGMENT_BUDGET_MS   = 200 * 1000;
// The manifest + FULL independent readback of every snapshot starts only in a
// segment that still has this much head-room left; otherwise it gets a fresh one.
var INTEGRITY_FINALIZE_START_MS   = 120 * 1000;
var INTEGRITY_RETENTION_BUDGET_MS = 290 * 1000; // retention is idempotent; the rest waits for tomorrow
var INTEGRITY_MAX_SEGMENTS        = 8;
var INTEGRITY_RESUME_DELAY_MS     = 60 * 1000;
var INTEGRITY_RESUME_HANDLER      = 'resumeNightlyIntegrityJob';
var INTEGRITY_PROP_RESUME         = 'INTEGRITY_RESUME_BACKUP';
var INTEGRITY_PROP_STALE_ACTIVE   = 'INTEGRITY_LAST_STALE_ACTIVE';
var INTEGRITY_ALERT_SUBJECT    = '⚠️ E-ZONE: אי-התאמה בנתוני מטופלים';
/* Snapshot sheet names are app-prefixed: the backup spreadsheet will be
 * shared with the Dashboard app's own job later, so each app's snapshots and
 * retention must never collide. Keep the prefix and the STRICT matcher in
 * sync — the round-trip test locks them together. */
var INTEGRITY_SNAPSHOT_PREFIX = 'outpatient-';
var INTEGRITY_SNAPSHOT_RE = /^outpatient-(\d{4})-(\d{2})-(\d{2})$/;
// Clients keep their existing names for sentinel lookup and old backups.
// Only these exact daily families are eligible for this job's retention.
var INTEGRITY_DATA_SNAPSHOT_RE = /^outpatient-(?:(?:leads|leads-removed|clients-removed|payments|charges|credits|financial-ops|session-log|session-outcome-ops|one-time-sessions|lead-meetings|therapist-rates|settings|stop-flags|extra-sessions|continuation|stop-alerts|audit-log|repair-plan|package-catalog|package-requests|tasks|activity|recovery-meta|other-[a-f0-9]{64}|pending-manifest|verified|manifest)-)?(\d{4})-(\d{2})-(\d{2})$/;

/* ---- pure helpers (no GAS services — exercised directly by node --test) ---- */

/* Ids present in the previous run's list but absent from the current one. */
function _integrityDiffMissingIds(prevIds, currentIds) {
  var cur = {};
  for (var i = 0; i < (currentIds || []).length; i++) {
    var cid = currentIds[i] == null ? '' : String(currentIds[i]);
    if (cid) cur[cid] = true;
  }
  var missing = [];
  for (var j = 0; j < (prevIds || []).length; j++) {
    var pid = prevIds[j] == null ? '' : String(prevIds[j]);
    if (pid && !cur[pid]) missing.push(pid);
  }
  return missing;
}

/* clientId out of a payment id. Shapes (public/charges-logic.js):
 *   base monthly:    pay::<clientId>::base::<YYYY-MM>
 *   extra monthly:   pay::<clientId>::chg-<chargeId>::<YYYY-MM>
 *   one-time extra:  pay::<clientId>::chg-<chargeId>::once
 *   legacy (3-seg):  pay::<clientId>::<YYYY-MM>
 * Anything not shaped like pay::<clientId>::… -> '' (caller falls back to the
 * row's clientId column). */
function _integrityParsePaymentClientId(paymentId) {
  var parts = String(paymentId == null ? '' : paymentId).split('::');
  if (parts.length < 3 || parts[0] !== 'pay') return '';
  return parts[1] || '';
}

/* Unique payment clientIds with NEITHER a live Clients row NOR a tombstone.
 * clientId is parsed from the payment id (authoritative — it was built from
 * the client row), falling back to the row's clientId column. */
function _integrityOrphanClientIds(paymentRows, liveIdSet, tombstoneIdSet) {
  var seen = {};
  var orphans = [];
  for (var i = 0; i < (paymentRows || []).length; i++) {
    var row = paymentRows[i] || {};
    var cid = _integrityParsePaymentClientId(row.id);
    if (!cid) cid = row.clientId == null ? '' : String(row.clientId);
    if (!cid || seen[cid]) continue;
    seen[cid] = true;
    if (!liveIdSet[cid] && !tombstoneIdSet[cid]) orphans.push(cid);
  }
  return orphans;
}

/* 'outpatient-YYYY-MM-DD' from a Date's LOCAL parts — the runtime clock is
 * the project timezone (Asia/Jerusalem), so the day rolls at local midnight. */
function _integritySnapshotName(date) {
  var m = date.getMonth() + 1;
  var d = date.getDate();
  return INTEGRITY_SNAPSHOT_PREFIX + date.getFullYear() +
    '-' + (m < 10 ? '0' + m : String(m)) +
    '-' + (d < 10 ? '0' + d : String(d));
}

/* Retention date math over SHEET NAMES. Strict: only names matching the
 * prefixed snapshot format can ever expire — every other sheet (another
 * app's snapshots, a manual tab) is untouchable. Expired = strictly older
 * than retentionDays days before today. */
function _integrityIsExpiredSnapshot(sheetName, todayName, retentionDays) {
  var m = INTEGRITY_DATA_SNAPSHOT_RE.exec(String(sheetName == null ? '' : sheetName));
  if (!m) return false;
  var t = INTEGRITY_SNAPSHOT_RE.exec(String(todayName == null ? '' : todayName));
  if (!t) return false;
  var ageDays = (Date.UTC(+t[1], +t[2] - 1, +t[3]) - Date.UTC(+m[1], +m[2] - 1, +m[3])) / 86400000;
  return ageDays > retentionDays;
}

/* ---- GAS-facing helpers ---------------------------------------------------- */

/* Newest existing snapshot sheet in the backup spreadsheet (zero-padded ISO
 * names under a fixed prefix -> lexicographic order is chronological). */
function _integrityLatestSnapshotSheet(backupSs) {
  if (!backupSs) return null;
  var sheets = backupSs.getSheets();
  var best = null, bestName = '';
  for (var i = 0; i < sheets.length; i++) {
    var name = sheets[i].getName();
    if (INTEGRITY_SNAPSHOT_RE.test(name) && name > bestName) { best = sheets[i]; bestName = name; }
  }
  return best;
}

/* id -> name map for the given ids, read from one snapshot sheet (columns
 * located via the snapshot's own header row, so a future CLIENTS_HEADERS
 * append can't break old snapshots). Unresolvable -> ''. */
function _integrityLookupNames(snapshotSheet, ids) {
  var names = {};
  for (var i = 0; i < ids.length; i++) names[ids[i]] = '';
  if (!snapshotSheet || !ids.length) return names;
  try {
    var vals = snapshotSheet.getDataRange().getValues();
    if (vals.length < 2) return names;
    var idCol = vals[0].indexOf('id');
    var nameCol = vals[0].indexOf('name');
    if (idCol === -1 || nameCol === -1) return names;
    for (var r = 1; r < vals.length; r++) {
      var id = String(vals[r][idCol]);
      if (Object.prototype.hasOwnProperty.call(names, id) && !names[id]) {
        names[id] = vals[r][nameCol] == null ? '' : String(vals[r][nameCol]);
      }
    }
  } catch (_) {}
  return names;
}

/* Capture a coherent lead/client/archive/financial set under the SAME lock as
 * saves, then release it BEFORE any backup write. Missing live sheets or a
 * failed read abort the set. Archives need not exist before the first removal;
 * record that explicitly instead of creating/relabeling a live sheet. */
// Single registry for capture and restore. Append-only schemas stay owned by
// their business modules. Package schemas are picked up when #122 is integrated.
/* ===== Lead meetings (פגישה לליד, 2026-12-13, CHANGELOG-lead-meetings.md) =====
 * Vered schedules a meeting for a LEAD with a therapist from the roster
 * (TherapistRates names), at one of the clinic addresses below. This app is the
 * SOURCE OF TRUTH; the therapists app mirrors each meeting into the therapist's
 * diary through getLeadMeetingsFeed (same ONE_TIME_SESSIONS_SECRET channel as the
 * one-time-session mirror). NO money: no price, no charge, no pay, no SessionLog.
 *
 *   - the lead's name / phone are read from the Leads sheet (never the browser);
 *   - create is idempotent by the browser UUID (same id + same payload → the
 *     stored row; same id + a different payload → id_conflict);
 *   - update / cancel carry opId + expectedRevision (replay-safe, no lost update);
 *   - a therapist is busy for OTS_SLOT_DURATION_MIN around another scheduled lead
 *     meeting OR one-time session (both are this app's own, authoritative rows), and
 *     a new slot / a move is also checked against the therapist's REAL diary in the
 *     therapists app (_otsExternalBusy — fail closed, never under the OUT lock);
 *   - therapist WhatsApp numbers come read-only from the therapists app
 *     (THERAPIST_CONTACTS_URL + Script Property OUT_THERAPIST_CONTACTS_SECRET),
 *     cached 10 min. Unset / unreachable → {} and WhatsApp asks whom to send to. */
var LEAD_MEETINGS_SHEET = 'LeadMeetings';
var LEAD_MEETING_HEADERS = [
  'id', 'leadId', 'leadName', 'phone',
  'therapist', 'date', 'time', 'location', 'note',
  'status', 'statusReason', 'payloadHash', 'revision', 'opLog',
  'createdAt', 'createdBy', 'updatedAt', 'updatedBy',
  // 2026-12-22 (APPENDED, CHANGELOG-lead-meeting-report.md): what happened in the meeting
  'reportOutcome', 'reportNotHeldReason', 'reportProposedDate', 'reportCompanion', 'reportNote', 'reportedAt', 'reportedBy'
];
var LEAD_MEETING_TEXT_COLUMNS = { date: true, time: true, createdAt: true, payloadHash: true, reportProposedDate: true, reportedAt: true };
/* Clinic location label (same labels as the lead «סניף» list and the therapists
 * app's OTS_LOCATION_BY_HE) → street address. Sandra, 2026-12-13. Append only. */
var LEAD_MEETING_ADDRESSES = {
  'רעננה אשר': 'אשר 17, רעננה',
  'רמות השבים': 'התרנגול 12, רמות השבים',
  'רעננה הפרדס': 'פרדס משותף 65, רעננה'
};
var LEAD_MEETING_STATUSES = ['scheduled', 'cancelled'];
var LEAD_MEETING_MAX_OPLOG = 40;
var LEAD_MEETING_FEED_PAST_DAYS = 60;
var THERAPIST_CONTACTS_URL = 'https://ezone-therapists.up.railway.app/feeds/out-therapist-contacts';
var THERAPIST_CONTACTS_CACHE_KEY = 'therapistContactsV1';
var THERAPIST_CONTACTS_CACHE_SECONDS = 600;

function _lmRows() {
  var sh = _ss().getSheetByName(LEAD_MEETINGS_SHEET);
  return sh ? _readAll(sh, LEAD_MEETING_HEADERS) : [];
}
function _lmView(r) {
  var loc = String(r.location || '');
  return {
    id: String(r.id), leadId: String(r.leadId || ''), leadName: String(r.leadName || ''),
    therapist: String(r.therapist || ''), date: String(r.date || ''), time: String(r.time || ''),
    location: loc, address: _hasOwn(LEAD_MEETING_ADDRESSES, loc) ? LEAD_MEETING_ADDRESSES[loc] : '',
    note: String(r.note || ''),
    status: String(r.status || ''), statusReason: String(r.statusReason || ''),
    revision: _pkgInt(r.revision) || 1,
    createdAt: String(r.createdAt || ''), createdBy: String(r.createdBy || ''),
    updatedAt: String(r.updatedAt || ''), updatedBy: String(r.updatedBy || ''),
    report: r.reportOutcome ? {
      outcome: String(r.reportOutcome), notHeldReason: String(r.reportNotHeldReason || ''), proposedDate: String(r.reportProposedDate || ''),
      companion: String(r.reportCompanion || ''), note: String(r.reportNote || ''),
      reportedAt: String(r.reportedAt || ''), reportedBy: String(r.reportedBy || '')
    } : null
  };
}
/* The lead as the sheet holds it (name + phone), or null. A removed lead is not here. */
function _lmLead(leadId) {
  var id = String(leadId == null ? '' : leadId).trim();
  if (!id || id.length > 120) return null;
  var sh = _ss().getSheetByName('Leads');
  if (!sh) return null;
  var found = null;
  _readAll(sh, LEADS_HEADERS).forEach(function (l) { if (!found && String(l.id) === id) found = l; });
  if (!found) return null;
  return { id: id, name: String(found.name || '').trim().slice(0, 120), phone: _recoverPhone(found.phone) };
}
function _lmFields(s, needAll) {
  var f = {};
  if (needAll || s.therapist !== undefined) {
    f.therapist = _therapistNameOrNull(s.therapist);
    if (!f.therapist || _getTherapistNames().names.indexOf(f.therapist) < 0) return { error: 'unknown_therapist' };
  }
  if (needAll || s.date !== undefined) { f.date = _otsIsoDateOrNull(s.date); if (!f.date) return { error: 'bad_date' }; }
  if (needAll || s.time !== undefined) { f.time = _otsTimeOrNull(s.time); if (!f.time) return { error: 'bad_time' }; }
  if (needAll || s.location !== undefined) {
    f.location = String(s.location == null ? '' : s.location).trim();
    if (!_hasOwn(LEAD_MEETING_ADDRESSES, f.location)) return { error: 'bad_location' };
  }
  if (needAll || s.note !== undefined) {
    if (String(s.note == null ? '' : s.note).length > 300) return { error: 'note_too_long' };
    f.note = _pkgText(s.note, 300);
  }
  return f;
}
/* Another SCHEDULED row that collides within the protective slot: the same lead
 * (duplicate_meeting) or the same therapist (therapist_busy) — across lead
 * meetings AND one-time sessions. */
function _lmConflict(meetings, otsRows, cand, exceptId) {
  var candStart = _otsClockMinutes(cand.time);
  if (candStart < 0) return 'bad_time';
  function overlaps(r) {
    if (String(r.status) !== 'scheduled' || String(r.date) !== cand.date) return null;
    var s = _otsClockMinutes(r.time);
    if (s < 0) return 'calendar_unavailable';
    return (candStart < s + OTS_SLOT_DURATION_MIN && s < candStart + OTS_SLOT_DURATION_MIN) ? 'yes' : null;
  }
  for (var i = 0; i < meetings.length; i++) {
    var m = meetings[i];
    if (String(m.id) === String(exceptId || '')) continue;
    if (String(m.reportOutcome || '') === 'no_show') continue; // did not happen — the slot is free
    var o = overlaps(m);
    if (o === 'calendar_unavailable') return o;
    if (!o) continue;
    if (String(m.leadId) === cand.leadId) return 'duplicate_meeting';
    if (String(m.therapist) === cand.therapist) return 'therapist_busy';
  }
  for (var j = 0; j < otsRows.length; j++) {
    var t = otsRows[j];
    if (String(t.therapist) !== cand.therapist) continue;
    var o2 = overlaps(t);
    if (o2 === 'calendar_unavailable') return o2;
    if (o2) return 'therapist_busy';
  }
  return '';
}
function _lmPushOp(row, entry) {
  var log = [];
  try { log = JSON.parse(String(row.opLog || '[]')); if (!Array.isArray(log)) log = []; } catch (_) { log = []; }
  log.push(entry);
  if (log.length > LEAD_MEETING_MAX_OPLOG) log = log.slice(log.length - LEAD_MEETING_MAX_OPLOG);
  row.opLog = JSON.stringify(log);
}
function _lmHasOp(row, opId) {
  if (!opId) return false;
  try {
    var log = JSON.parse(String(row.opLog || '[]'));
    return Array.isArray(log) && log.some(function (e) { return e && e.opId === opId; });
  } catch (_) { return false; }
}
function _lmFindIndex(sh, id) {
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sh.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return -1;
}

/* POST createLeadMeeting (proxy). */
function _lmCreate(payload) {
  var m = (payload && payload.meeting) || {};
  var id = String(m.id == null ? '' : m.id).trim();
  if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'bad_id' };
  var leadId = String(m.leadId == null ? '' : m.leadId).trim();
  if (!leadId || leadId.length > 120) return { ok: false, error: 'lead_not_found' };
  var f = _lmFields(m, true);
  if (f.error) return { ok: false, error: f.error };
  var canonical = { leadId: leadId, therapist: f.therapist, date: f.date, time: f.time, location: f.location, note: f.note };
  var hash = _pkgSha256Hex(_pkgCanonicalJson(canonical));
  var user = _requestUser(payload);
  // Idempotent replay first (read-only fast path; repeated under lock).
  var known = _lmRows();
  for (var k = 0; k < known.length; k++) {
    if (String(known[k].id) !== id) continue;
    if (String(known[k].payloadHash) !== hash) return { ok: false, error: 'id_conflict' };
    return { ok: true, duplicate: true, meeting: _lmView(known[k]) };
  }
  var preLead = _lmLead(leadId);
  if (!preLead) return { ok: false, error: 'lead_not_found' };
  var preLocal = _lmConflict(known, _otsRows(), { leadId: leadId, therapist: f.therapist, date: f.date, time: f.time }, '');
  if (preLocal) return { ok: false, error: preLocal };
  // The therapist's REAL diary (therapists app: fixed patients + bookings + house rounds),
  // checked BEFORE the lock — never hold the OUT lock over a cross-app request. Fail closed.
  var preBusy = _otsExternalBusy(f.therapist, f.date, f.time, '', preLead.phone);
  if (preBusy) return { ok: false, error: preBusy };
  var lock = _pkgLock(10000);
  if (!lock) return { ok: false, error: 'busy' };
  try {
    var sh = _ensureSheet(LEAD_MEETINGS_SHEET, LEAD_MEETING_HEADERS);
    var rows = _readAll(sh, LEAD_MEETING_HEADERS);
    for (var i = 0; i < rows.length; i++) {
      if (String(rows[i].id) !== id) continue;
      if (String(rows[i].payloadHash) !== hash) return { ok: false, error: 'id_conflict' };
      return { ok: true, duplicate: true, meeting: _lmView(rows[i]) };
    }
    var lead = _lmLead(leadId);
    if (!lead) return { ok: false, error: 'lead_not_found' };
    if (lead.phone !== preLead.phone) return { ok: false, error: 'source_changed' };
    var conflict = _lmConflict(rows, _otsRows(), { leadId: leadId, therapist: f.therapist, date: f.date, time: f.time }, '');
    if (conflict) return { ok: false, error: conflict };
    var now = new Date().toISOString();
    var row = {
      id: id, leadId: leadId, leadName: lead.name, phone: lead.phone,
      therapist: f.therapist, date: f.date, time: f.time, location: f.location, note: f.note,
      status: 'scheduled', statusReason: '', payloadHash: hash, revision: 1, opLog: '',
      createdAt: now, createdBy: user, updatedAt: now, updatedBy: user
    };
    _lmPushOp(row, { op: 'create', at: now, by: user });
    sh.appendRow(_pkgRowToCells(LEAD_MEETING_HEADERS, row));
    return { ok: true, created: true, meeting: _lmView(row) };
  } finally { _pkgUnlock(lock); }
}

/* Locked read-modify-write of ONE meeting with op-id replay + expectedRevision. */
function _lmMutate(payload, mutate, after) {
  var id = String(payload && payload.id || '').trim();
  if (!PACKAGE_UUID_RE.test(id)) return { ok: false, error: 'bad_id' };
  var opId = String(payload && payload.opId || '').trim();
  if (!PACKAGE_UUID_RE.test(opId)) return { ok: false, error: 'bad_op_id' };
  var user = _requestUser(payload);
  var lock = _pkgLock(10000);
  if (!lock) return { ok: false, error: 'busy' };
  try {
    if (!_ss().getSheetByName(LEAD_MEETINGS_SHEET)) return { ok: false, error: 'not_found' };
    var sh = _ensureSheet(LEAD_MEETINGS_SHEET, LEAD_MEETING_HEADERS); // completes appended headers
    var rows = _readAll(sh, LEAD_MEETING_HEADERS);
    var row = null;
    rows.forEach(function (r) { if (String(r.id) === id) row = r; });
    if (!row) return { ok: false, error: 'not_found' };
    if (_lmHasOp(row, opId)) return { ok: true, replayed: true, meeting: _lmView(row) };
    var expected = payload.expectedRevision;
    if (expected === undefined || expected === null || _pkgInt(expected) !== (_pkgInt(row.revision) || 1)) {
      return { ok: false, error: 'revision_conflict', meeting: _lmView(row) };
    }
    var err = mutate(row, rows);
    if (err) return { ok: false, error: err };
    var now = new Date().toISOString();
    row.revision = (_pkgInt(row.revision) || 1) + 1;
    row.updatedAt = now; row.updatedBy = user;
    _lmPushOp(row, { op: String(payload.action || ''), opId: opId, at: now, by: user, status: String(row.status) });
    var rowNum = _lmFindIndex(sh, id);
    if (rowNum < 0) return { ok: false, error: 'not_found' };
    sh.getRange(rowNum, 1, 1, LEAD_MEETING_HEADERS.length).setValues([_pkgRowToCells(LEAD_MEETING_HEADERS, row)]);
    var out = { ok: true, meeting: _lmView(row) };
    if (after) out.followupTask = after(row);
    return out;
  } finally { _pkgUnlock(lock); }
}

/* POST updateLeadMeeting: move / change therapist, location, note — scheduled only. */
function _lmUpdate(payload) {
  var f = _lmFields((payload && payload.changes) || {}, false);
  if (f.error) return { ok: false, error: f.error };
  if (!Object.keys(f).length) return { ok: false, error: 'no_changes' };
  // A MOVE (therapist / date / time) is checked against the therapist's real diary
  // before the lock; the therapists app excludes this meeting's own mirrored row.
  var checkedKey = '';
  var preId = String(payload && payload.id || '').trim();
  if (PACKAGE_UUID_RE.test(preId) && (f.therapist || f.date || f.time)) {
    var original = null;
    _lmRows().forEach(function (r) { if (String(r.id) === preId) original = r; });
    if (original && String(original.status) === 'scheduled') {
      var target = { therapist: f.therapist || String(original.therapist), date: f.date || String(original.date), time: f.time || String(original.time) };
      if (target.therapist !== String(original.therapist) || target.date !== String(original.date) || target.time !== String(original.time)) {
        var lead = _lmLead(original.leadId);
        var phone = lead ? lead.phone : _recoverPhone(original.phone);
        var busyErr = _otsExternalBusy(target.therapist, target.date, target.time, preId, phone);
        if (busyErr) return { ok: false, error: busyErr };
        checkedKey = [target.therapist, target.date, target.time].join('|');
      }
    }
  }
  return _lmMutate(payload, function (row, rows) {
    if (String(row.status) !== 'scheduled') return 'not_scheduled';
    if (String(row.reportOutcome || '')) return 'already_reported';
    var cand = { leadId: String(row.leadId), therapist: f.therapist || String(row.therapist), date: f.date || String(row.date), time: f.time || String(row.time) };
    var conflict = _lmConflict(rows, _otsRows(), cand, row.id);
    if (conflict) return conflict;
    var moved = cand.therapist !== String(row.therapist) || cand.date !== String(row.date) || cand.time !== String(row.time);
    if (moved && checkedKey !== [cand.therapist, cand.date, cand.time].join('|')) return 'source_changed';
    Object.keys(f).forEach(function (k) { row[k] = f[k]; });
    return '';
  });
}

/* POST cancelLeadMeeting: a scheduled meeting is closed with a required reason. */
function _lmCancel(payload) {
  var raw = String(payload && payload.reason || '');
  var reason = _pkgText(raw, 200);
  if (reason.length < 2 || raw.length > 200) return { ok: false, error: 'bad_reason' };
  return _lmMutate(payload, function (row) {
    if (String(row.status) !== 'scheduled') return 'not_cancellable';
    if (String(row.reportOutcome || '')) return 'already_reported';
    row.status = 'cancelled'; row.statusReason = reason;
    return '';
  });
}

/* ===== Lead-meeting REPORT (2026-12-22, CHANGELOG-lead-meeting-report.md) =====
 * What happened in a lead's meeting — the Dashboard's intake-meeting report, for outpatient leads:
 * same outcome / reason / companion keys and the same rules. Lives on the meeting row (appended
 * columns). The reporter is ALWAYS the signed session name; the browser cannot name one. */
var LEAD_MEETING_REPORT_OUTCOMES = ['advancing', 'undecided', 'not_fit', 'no_show'];
var LEAD_MEETING_NOT_HELD_KEYS = ['no_show', 'postponed', 'cancelled_family', 'cancelled_us', 'other'];
var LEAD_MEETING_COMPANION_KEYS = ['mother', 'father', 'parents', 'partner', 'sibling', 'friend', 'alone', 'other'];
var LEAD_MEETING_REPORT_NOTE_MAX = 5000;
var LEAD_MEETING_REPORT_TEXT_MAX = 100;

/* Keeps line breaks; other control characters and a formula lead-in are dropped. */
function _lmNoteText(v) {
  return String(v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').trim().replace(/^[=+\-@\s]+/, '');
}
/* Validated report fields, or { error }. Over a cap is refused, never trimmed. */
function _lmReportFields(r, todayIso) {
  var x = r && typeof r === 'object' ? r : {};
  function str(v) { return v == null ? '' : (typeof v === 'string' ? v.trim() : null); }
  var outcome = str(x.outcome), reason = str(x.notHeldReason), proposed = str(x.proposedDate);
  var companion = str(x.companion), note = str(x.note);
  if (outcome === null || LEAD_MEETING_REPORT_OUTCOMES.indexOf(outcome) < 0) return { error: 'bad_outcome' };
  if (reason === null || reason.length > LEAD_MEETING_REPORT_TEXT_MAX) return { error: 'bad_not_held_reason' };
  if (outcome === 'no_show' ? !reason : !!reason) return { error: 'bad_not_held_reason' };
  if (proposed === null) return { error: 'bad_proposed_date' };
  if (proposed && (reason !== 'postponed' || _otsIsoDateOrNull(proposed) !== proposed || proposed < todayIso)) return { error: 'bad_proposed_date' };
  if (companion === null || companion.length > LEAD_MEETING_REPORT_TEXT_MAX) return { error: 'bad_companion' };
  if (note === null || note.length > LEAD_MEETING_REPORT_NOTE_MAX) return { error: 'report_too_long' };
  return {
    reportOutcome: outcome, reportNotHeldReason: _pkgText(reason, LEAD_MEETING_REPORT_TEXT_MAX), reportProposedDate: proposed,
    reportCompanion: outcome === 'no_show' ? '' : _pkgText(companion, LEAD_MEETING_REPORT_TEXT_MAX), reportNote: _lmNoteText(note)
  };
}

/* POST reportLeadMeeting (proxy): report a meeting whose date has arrived, or correct its report.
 * The meeting row stays 'scheduled' (the therapists-app mirror is unchanged). */
function _lmReport(payload) {
  if (!_requestUser(payload)) return { ok: false, error: 'missing_reporter' };
  var todayIso = _todayISODate();
  var f = _lmReportFields(payload && payload.report, todayIso);
  if (f.error) return { ok: false, error: f.error };
  return _lmMutate(payload, function (row) {
    if (String(row.status) !== 'scheduled') return 'not_reportable';
    if (String(row.date) > todayIso) return 'meeting_not_yet';
    Object.keys(f).forEach(function (k) { row[k] = f[k]; });
    row.reportedAt = new Date().toISOString();
    row.reportedBy = _requestUser(payload);
    return '';
  }, _lmReportFollowup);
}

/* After a saved report (script lock held): ONE task per meeting for the lead's owner.
 *   undecided + the text says the person asked to be contacted → «לחזור ל…», due as written;
 *   the meeting did not happen → «לברר היעדרות / ביטול», the next working day.
 * A corrected report refreshes the open task, or cancels it when no rule applies any more; a task a
 * person already closed is never reopened. Best effort: the report is saved either way.
 * → null | { dueDate, assignee, created } | { error }. */
function _lmReportFollowup(row) {
  try {
    var actor = String(row.reportedBy), todayIso = _todayISODate(), nowIso = new Date().toISOString();
    var name = String(row.leadName || '').slice(0, 60) || 'הפונה', note = String(row.reportNote || '');
    var want = null;
    if (row.reportOutcome === 'undecided' && _lmAsksContact(note)) {
      want = { title: 'לחזור ל' + name + ' — מתלבט/ת אחרי הפגישה, ביקש/ה שיחזרו', dueDate: _lmFollowupDue(note, todayIso).date };
    } else if (row.reportOutcome === 'no_show') {
      want = { title: 'לברר היעדרות / ביטול פגישה — ' + name, dueDate: _lmWorkday(_lmAddDays(todayIso, 1)) };
    }
    var id = 'task-lmr-' + String(row.id);
    var sh = want ? _ensureSheet(TASKS_SHEET, TASKS_HEADERS) : _ss().getSheetByName(TASKS_SHEET);
    if (!sh) return null;
    var rows = _tasksRead(sh), task = null;
    rows.forEach(function (t) { if (String(t.id) === id) task = t; });
    var isOpen = !!task && (task.status === 'open' || task.status === 'deferred');
    if (task && !isOpen) return null;
    if (!want) {
      if (!task) return null;
      task.status = 'cancelled'; task.outcome = 'דיווח הפגישה תוקן'; task.updatedAt = nowIso; task.updatedBy = actor;
      _writeAll(sh, TASKS_HEADERS, rows);
      _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
        _activityEvent('task_cancelled', task, actor, 'משימה בוטלה: ' + task.title, { id: id }, 'task_cancelled:' + id + ':' + row.revision));
      return null;
    }
    var lead = null, leadsSh = _ss().getSheetByName('Leads');
    if (leadsSh) _readAll(leadsSh, LEADS_HEADERS).forEach(function (l) { if (String(l.id) === String(row.leadId)) lead = l; });
    if (!lead) return { error: 'lead_not_found' }; // already a patient / removed: nobody would see a lead task
    var reason = _pkgText('דיווח ' + actor + ': ' + note, 300);
    if (task) {
      task.title = _crmText(want.title, 160); task.reason = reason; task.dueDate = want.dueDate; task.updatedAt = nowIso; task.updatedBy = actor;
      _writeAll(sh, TASKS_HEADERS, rows);
      return { dueDate: want.dueDate, assignee: String(task.assignee || ''), created: false };
    }
    var assignee = _crmAssignee(lead.assignedTo) || _crmAssignee(actor) || 'ורד';
    task = {
      id: id, kind: 'call', leadId: String(row.leadId), clientId: '', title: _crmText(want.title, 160), reason: reason,
      assignee: assignee, dueDate: want.dueDate, dueTime: '', status: 'open', source: 'derived',
      createdAt: nowIso, createdBy: actor, updatedAt: nowIso, updatedBy: actor,
      doneAt: '', doneBy: '', outcome: '', deferredFrom: '', contactEventId: '', submissionId: 'lmr-' + String(row.id), money: ''
    };
    rows.push(task);
    _writeAll(sh, TASKS_HEADERS, rows);
    _activityAppend(_ensureSheet(ACTIVITY_SHEET, ACTIVITY_HEADERS),
      _activityEvent('task_created', task, actor, 'משימה נוצרה מדיווח פגישה: ' + task.title, { id: id, kind: 'call', dueDate: task.dueDate, assignee: assignee }, 'task_created:' + id, { nextAction: task.title, nextDate: task.dueDate }));
    return { dueDate: want.dueDate, assignee: assignee, created: true };
  } catch (_) { return { error: 'task_failed' }; }
}

/* Does the manager's text say the person asked to be contacted / called back? Pure. Hebrew
 * phrasing only («ביקש שנחזור אליו», «לחזור אליהם בעוד שבוע», «ליצור איתה קשר», «שיתקשרו»,
 * «שיחה חוזרת»…). A plain «חזר הביתה» does not count: a call-back verb must be followed by a
 * person / time word, or be one of the explicit contact phrases. */
function _lmAsksContact(note) {
  var t = String(note == null ? '' : note).replace(/\s+/g, ' ');
  if (!t) return false;
  var H = '\\u0590-\\u05FF';
  var pre = '(?:^|[^' + H + '])(?:ו|ש|וש)?';
  var rules = [
    // call-back verb + a person / time word («לחזור אליו», «נחזור למשפחה», «יחזרו בעוד שבוע»)
    new RegExp(pre + '(?:לחזור|נחזור|יחזרו|תחזרו|יחזור|תחזור|אחזור)\\s+(?:אלי(?:ו|ה|הם|הן|נו)?|אל\\s|ל(?:ו|ה|הם|הן)(?![' + H + '])|למשפחה|לאמא|לאבא|להורים|לבן|לבת|לאח|לאחות|בעוד|מחר|מחרתיים|בשבוע|ביום|אחרי|עם\\s+תשובה)', 'g'),
    // «ליצור איתו קשר», «שיצרו קשר»
    new RegExp(pre + '(?:ליצור|ניצור|ייצרו|יצרו|יצור|תיצור|תיצרו|אצור)\\s+(?:איתו|איתה|איתם|איתן|איתנו|איתי|עמו|עמה|עמם|קשר)', 'g'),
    // «שיתקשרו», «להתקשר»
    new RegExp(pre + '(?:להתקשר|נתקשר|יתקשרו|תתקשרו|יתקשר|תתקשר)(?![' + H + '])', 'g'),
    // asked / wants + we call back («ביקשה שנחזור», «רוצים שיחזרו»)
    new RegExp('(?:ביקש|ביקשה|ביקשו|מבקש|מבקשת|מבקשים|רוצה|רוצים|רצה|רצתה|רצו)\\s+(?:ש|ל)(?:נחזור|יחזרו|תחזרו|יחזור|תחזור|חזור|ניצור|ייצרו|יצרו|נתקשר|יתקשרו|התקשר|יצור)', 'g'),
    /(?:שיחה חוזרת|שיחת המשך|שיחת מעקב|לתאם שיחה|יצירת קשר|חזרה טלפונית)/g,
  ];
  // «לא ביקש שנחזור», «אין צורך לחזור אליו», «אל תתקשרו» → not a request.
  var negated = /(?:^|\s)(?:לא|אין\s+צורך|אל|אינו|אינה|אינם)\s+(?:\S+\s+){0,2}$/;
  for (var r = 0; r < rules.length; r++) {
    var re = rules[r];
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(t)) !== null) {
      var before = t.slice(Math.max(0, m.index - 30), m.index + (/^[^\u0590-\u05FF]/.test(m[0]) ? 1 : 0));
      if (!negated.test(before)) return true;
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return false;
}

/* YYYY-MM-DD arithmetic in plain UTC days (no time zone drift). */
function _lmAddDays(iso, n) {
  var d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function _lmDow(iso) { return new Date(iso + 'T12:00:00Z').getUTCDay(); } // 0 = Sunday
/* Friday / Saturday → the next Sunday (the office works Sunday–Thursday). */
function _lmWorkday(iso) { var w = _lmDow(iso); return w === 5 ? _lmAddDays(iso, 2) : w === 6 ? _lmAddDays(iso, 1) : iso; }

/* The due date the manager's text asks for, relative to todayIso. Pure.
 * → { date, from } — from: 'date' (dd/mm[/yy]), 'weekday' («ביום שלישי»), 'relative'
 * («מחר», «בעוד 3 ימים», «בעוד שבוע», «בשבוע הבא»…) or 'default' (the next working day). */
var LEAD_MEETING_WEEKDAYS = { 'ראשון': 0, 'שני': 1, 'שלישי': 2, 'רביעי': 3, 'חמישי': 4, 'שישי': 5 };
function _lmFollowupDue(note, todayIso) {
  var t = String(note == null ? '' : note).replace(/\s+/g, ' ');
  // An explicit day/month: this year, or next year (see below).
  var dm = /(?:^|[^0-9])([0-3]?\d)[\/.]([01]?\d)(?:[\/.](\d{2}|\d{4}))?(?![0-9])/.exec(t);
  if (dm) {
    var day = Number(dm[1]), mon = Number(dm[2]);
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
      var year = dm[3] ? Number(dm[3].length === 2 ? '20' + dm[3] : dm[3]) : Number(todayIso.slice(0, 4));
      var make = function (y) { var iso = y + '-' + String(mon).padStart(2, '0') + '-' + String(day).padStart(2, '0');
        return new Date(iso + 'T12:00:00Z').getUTCDate() === day ? iso : ''; };
      var iso = make(year);
      // No year and already passed: a recent date (≤ 180 days ago) is a past mention, not a
      // due date → ignored; an older one means next year («ב-5/1» written in November).
      if (iso && !dm[3] && iso < todayIso) {
        iso = (Date.parse(todayIso) - Date.parse(iso)) / 86400000 <= 180 ? '' : make(year + 1);
      }
      if (iso && iso >= todayIso) return { date: iso, from: 'date' };
    }
  }
  var wd = /(?:^|[^\u0590-\u05FF])(?:ב|ה|עד\s+)?יום\s+(ראשון|שני|שלישי|רביעי|חמישי|שישי)(?![\u0590-\u05FF])/.exec(t);
  if (wd) {
    var want = LEAD_MEETING_WEEKDAYS[wd[1]];
    var add = (want - _lmDow(todayIso) + 7) % 7; if (add === 0) add = 7;
    return { date: _lmAddDays(todayIso, add), from: 'weekday' };
  }
  var rel = [
    [/מחרתיים/, 2], [/(?:^|[^\u0590-\u05FF])מחר(?![\u0590-\u05FF])/, 1],
    [/בעוד\s+יומיים/, 2], [/בעוד\s+שבועיים/, 14], [/(?:בעוד\s+שבוע|בשבוע\s+הבא|שבוע\s+הבא)/, 7],
    [/(?:בעוד\s+חודש|בחודש\s+הבא)/, 30], [/(?:בסוף\s+השבוע|לקראת\s+סוף\s+השבוע)/, null],
  ];
  var nDays = /בעוד\s+(\d{1,2})\s+(ימים|יום|שבועות)/.exec(t);
  if (nDays) {
    var n = Number(nDays[1]) * (nDays[2] === 'שבועות' ? 7 : 1);
    if (n >= 1 && n <= 90) return { date: _lmWorkday(_lmAddDays(todayIso, n)), from: 'relative' };
  }
  for (var i = 0; i < rel.length; i++) {
    if (!rel[i][0].test(t)) continue;
    if (rel[i][1] === null) { // «סוף השבוע» → this Thursday (next week's if today is Thu–Sat)
      var add = (4 - _lmDow(todayIso) + 7) % 7; if (add === 0) add = 7;
      return { date: _lmAddDays(todayIso, add), from: 'relative' };
    }
    return { date: _lmWorkday(_lmAddDays(todayIso, rel[i][1])), from: 'relative' };
  }
  return { date: _lmWorkday(_lmAddDays(todayIso, 1)), from: 'default' };
}

/* Therapist WhatsApp numbers ({name: '05XXXXXXXX'}) from the therapists app.
 * Read-only, names + phones only. Fail-soft: {} with a reason. */
function _lmTherapistPhones() {
  var cache = null;
  try { cache = CacheService.getScriptCache(); } catch (_) { cache = null; }
  if (cache) {
    try { var hit = cache.get(THERAPIST_CONTACTS_CACHE_KEY); if (hit) return { source: 'ok', phones: JSON.parse(hit) }; } catch (_) {}
  }
  var key = String(PropertiesService.getScriptProperties().getProperty('OUT_THERAPIST_CONTACTS_SECRET') || '');
  if (key.length < 32) return { source: 'unconfigured', phones: {} };
  var phones = {};
  try {
    var resp = UrlFetchApp.fetch(THERAPIST_CONTACTS_URL, {
      method: 'get', headers: { 'X-Therapist-Contacts-Secret': key },
      muteHttpExceptions: true, followRedirects: true
    });
    if (resp.getResponseCode() !== 200) return { source: 'unavailable', phones: {} };
    var data = JSON.parse(resp.getContentText());
    if (!data || data.ok !== true || !Array.isArray(data.therapists)) return { source: 'unavailable', phones: {} };
    data.therapists.forEach(function (t) {
      var name = String(t && t.name || '').trim().slice(0, 120);
      var phone = String(t && t.phone || '').trim();
      if (name && /^05\d{8}$/.test(phone) && !_hasOwn(phones, name)) phones[name] = phone;
    });
  } catch (_) { return { source: 'unavailable', phones: {} }; }
  try { if (cache) cache.put(THERAPIST_CONTACTS_CACHE_KEY, JSON.stringify(phones), THERAPIST_CONTACTS_CACHE_SECONDS); } catch (_) {}
  return { source: 'ok', phones: phones };
}

/* GET getLeadMeetings (proxy): every meeting (newest first) + the clinic
 * addresses + therapist WhatsApp numbers. */
function _lmList() {
  var rows = _lmRows().map(_lmView);
  rows.sort(function (a, b) { return (b.date + b.time) < (a.date + a.time) ? -1 : (b.date + b.time) > (a.date + a.time) ? 1 : 0; });
  var contacts = _lmTherapistPhones();
  var addresses = {};
  Object.keys(LEAD_MEETING_ADDRESSES).forEach(function (k) { addresses[k] = LEAD_MEETING_ADDRESSES[k]; });
  return { ok: true, canReport: true, meetings: rows, addresses: addresses, therapistPhones: contacts.phones, phonesSource: contacts.source };
}

/* GET getLeadMeetingsFeed (ONE_TIME_SESSIONS_SECRET): the therapists app's mirror
 * source. Allowlisted fields only; the current lead name/phone win over the
 * snapshot. Window: LEAD_MEETING_FEED_PAST_DAYS ago onward. */
var LEAD_MEETING_FEED_KEYS = ['id', 'patientName', 'phone', 'therapist', 'date', 'time', 'location', 'status'];
function _lmFeed() {
  var leadsSh = _ss().getSheetByName('Leads');
  var byId = {};
  if (leadsSh) _readAll(leadsSh, LEADS_HEADERS).forEach(function (l) { byId[String(l.id)] = l; });
  var from = new Date(_todayISODate() + 'T00:00:00Z');
  from.setUTCDate(from.getUTCDate() - LEAD_MEETING_FEED_PAST_DAYS);
  var fromIso = from.toISOString().slice(0, 10);
  var out = [];
  _lmRows().forEach(function (r) {
    if (String(r.date || '') < fromIso) return;
    var l = byId[String(r.leadId)];
    out.push({
      id: String(r.id),
      patientName: String(l && l.name ? l.name : r.leadName || '').trim(),
      phone: _recoverPhone(l && l.phone ? l.phone : r.phone),
      therapist: String(r.therapist || ''), date: String(r.date || ''), time: String(r.time || ''),
      location: String(r.location || ''), status: String(r.status || '')
    });
  });
  out.sort(function (a, b) { return (a.date + a.time) < (b.date + b.time) ? -1 : (a.date + a.time) > (b.date + b.time) ? 1 : 0; });
  return { ok: true, meetings: out };
}

function _integritySourceSpecs() {
  var specs = [
    { source: 'Clients', prefix: '', key: 'id', headers: CLIENTS_HEADERS, required: true },
    { source: 'Leads', prefix: 'leads-', key: 'id', headers: LEADS_HEADERS, required: true },
    { source: 'לידים שהוסרו', prefix: 'leads-removed-', key: 'id', headers: REMOVED_LEADS_HEADERS },
    { source: 'Clients-removed', prefix: 'clients-removed-', key: 'id', headers: CLIENTS_REMOVED_HEADERS },
    { source: 'Payments', prefix: 'payments-', key: 'id', headers: PAYMENTS_HEADERS },
    { source: 'ClientCharges', prefix: 'charges-', key: 'id', headers: CHARGES_HEADERS },
    { source: 'Credits', prefix: 'credits-', key: 'id', headers: CREDIT_COLUMNS },
    { source: 'FinancialOps', prefix: 'financial-ops-', key: 'id', headers: FINANCIAL_OP_HEADERS },
    { source: 'SessionLog', prefix: 'session-log-', key: 'sessionId', headers: SESSION_LOG_HEADERS },
    // Recover the credit write-ahead journal together with Clients/SessionLog.
    // Optional on pre-upgrade workbooks, mandatory once a grouped credit exists.
    { source: SESSION_OUTCOME_OP_SHEET, prefix: 'session-outcome-ops-', key: 'opKey', headers: SESSION_OUTCOME_OP_HEADERS },
    // One-time sessions own their schedule, charge link and source outcome; typed
    // backup/restore must preserve the full append-only schema and stable ID.
    // Optional until the first OTS booking creates the sheet; then tracked like
    // every other named operational source (not an anonymous legacy fallback).
    { source: ONE_TIME_SESSIONS_SHEET, prefix: 'one-time-sessions-', key: 'id', headers: ONE_TIME_SESSION_HEADERS },
    // Lead meetings (2026-12-13): optional until the first meeting creates the sheet.
    { source: LEAD_MEETINGS_SHEET, prefix: 'lead-meetings-', key: 'id', headers: LEAD_MEETING_HEADERS },
    { source: 'TherapistRates', prefix: 'therapist-rates-', key: 'name', headers: THERAPIST_RATES_HEADERS },
    { source: 'Settings', prefix: 'settings-', key: 'key', headers: SETTINGS_HEADERS },
    { source: 'StopFlags', prefix: 'stop-flags-', key: 'id', headers: STOP_FLAGS_HEADERS },
    { source: 'ExtraSessionRequests', prefix: 'extra-sessions-', key: 'id', headers: EXTRA_SESSION_HEADERS },
    { source: CONTINUATION_SHEET, prefix: 'continuation-', key: 'key', headers: CONTINUATION_HEADERS },
    { source: STOP_ALERTS_SHEET, prefix: 'stop-alerts-', key: 'id', headers: STOP_ALERTS_HEADERS },
    { source: AUDIT_LOG_SHEET, prefix: 'audit-log-', headers: AUDIT_LOG_HEADERS },
    { source: REPAIR_PLAN_SHEET, prefix: 'repair-plan-', headers: REPAIR_PLAN_HEADERS }
  ];
  if (typeof PACKAGE_CATALOG_HEADERS !== 'undefined' && typeof PACKAGE_REQUEST_HEADERS !== 'undefined') {
    specs.push({ source: 'PackageCatalog', prefix: 'package-catalog-', key: 'id', headers: PACKAGE_CATALOG_HEADERS });
    specs.push({ source: 'PackageRequests', prefix: 'package-requests-', key: 'id', headers: PACKAGE_REQUEST_HEADERS });
  }
  // CRM-3B owns these two schemas. Backup only recognises both typed
  // families when their actual definitions have been integrated; this draft
  // must not create the CRM sheets or silently certify a legacy v2 snapshot.
  if (typeof TASKS_HEADERS !== 'undefined' && typeof ACTIVITY_HEADERS !== 'undefined' &&
      Array.isArray(TASKS_HEADERS) && Array.isArray(ACTIVITY_HEADERS)) {
    specs.push({ source: 'Tasks', prefix: 'tasks-', key: 'id', headers: TASKS_HEADERS });
    specs.push({ source: 'Activity', prefix: 'activity-', key: 'eventId', headers: ACTIVITY_HEADERS });
  }
  return specs;
}

function _integrityOtherPrefix(source) {
  return 'other-' + _integrityFingerprint([[source]]) + '-';
}

function _integrityCaptureData(sourceSs) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) throw new Error('Backup capture lock unavailable');
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var specs = _integritySourceSpecs(), known = Object.create(null);
    // Once CRM schemas are available, neither half of the source pair may be
    // silently snapshotted alone. Both absent is permitted before CRM usage;
    // both present permits typed checks below. This does not create a sheet.
    if (specs.some(function (x) { return x.source === 'Tasks'; })) {
      var tasksPresent = !!sourceSs.getSheetByName('Tasks');
      var activityPresent = !!sourceSs.getSheetByName('Activity');
      if (tasksPresent !== activityPresent) throw new Error('Incomplete CRM operational source pair');
    }
    var journalRequired = !!props.getProperty('FINANCIAL_OPS_CREATED');
    var previouslyPresent = JSON.parse(props.getProperty('INTEGRITY_REQUIRED_SOURCES') || '[]');
    if (!Array.isArray(previouslyPresent)) throw new Error('Invalid backup source history');
    previouslyPresent.forEach(function (name) {
      if (typeof name !== 'string' || !sourceSs.getSheetByName(name)) throw new Error('Previously captured source missing: ' + name);
    });
    var captured = specs.map(function (spec) {
      known[spec.source] = true;
      var sh = sourceSs.getSheetByName(spec.source);
      if (!sh && (spec.required || (spec.source === 'FinancialOps' && journalRequired) ||
          (spec.source === SESSION_OUTCOME_OP_SHEET && !!props.getProperty('SESSION_OUTCOME_OPS_CREATED')))) {
        throw new Error('Missing backup source: ' + spec.source);
      }
      var range = sh ? sh.getDataRange() : null;
      var grid = range ? range.getValues() : [spec.headers.slice()];
      // Capture damaged/legacy data faithfully; strict operational schema and
      // duplicate-key checks belong to the recovery gate, not data destruction.
      if (!grid.length || !grid[0].length || (spec.key && grid[0].indexOf(spec.key) === -1)) {
        throw new Error('Invalid backup headers: ' + spec.source);
      }
      return { source: spec.source, prefix: spec.prefix, absent: !sh,
        grid: grid, formats: range ? range.getNumberFormats() : null };
    });
    var unknown = [];
    sourceSs.getSheets().forEach(function (sh) {
      var name = sh.getName();
      if (_hasOwn(known, name)) return;
      if (name === '__RecoveryMetadata') throw new Error('Reserved backup source name');
      unknown.push(name);
      var range = sh.getDataRange();
      captured.push({ source: name, prefix: _integrityOtherPrefix(name), absent: false,
        grid: range.getValues(), formats: range.getNumberFormats() });
    });
    // No credentials, auth secrets or PINs are copied from Script Properties.
    // Inventory is hashed along with the datasets and published last in manifest.
    // A v3 capture is NOT a recovery certificate until the independent
    // finalizer writes its own verified marker into the BACKUP workbook.
    var staged = props.getProperty('INTEGRITY_TWO_STAGE_ENABLED') === '1';
    var active = staged ? JSON.parse(props.getProperty('INTEGRITY_ACTIVE_BACKUP') || '{}') : null;
    if (staged && (!active || !active.id)) throw new Error('Two-stage capture needs active run identity');
    var meta = [['key', 'value'], ['schemaVersion', staged ? '3' : '2'],
      ['sourceSpreadsheetId', sourceSs.getId()], ['capturedAt', new Date().toISOString()],
      ['financialOpsCreated', journalRequired ? '1' : '0'],
      ['inventory', JSON.stringify(captured.map(function (x) { return [x.source, x.prefix, x.absent ? '1' : '0']; }))],
      ['knownSources', JSON.stringify(specs.map(function (x) { return x.source; }))],
      ['unclassifiedSources', JSON.stringify(unknown)]];
    if (staged) meta.push(['backupRunId', String(active.id)]);
    captured.push({ source: '__RecoveryMetadata', prefix: 'recovery-meta-', absent: false, grid: meta, formats: null });
    return captured;
  } finally { lock.releaseLock(); }
}

/* Values-only snapshots preserve scalar types and Date instants. All strings
 * are written literally (including =... and leading apostrophes); readback
 * must match before a previous snapshot can be replaced. */
// Read-only restore preflight: reject mixed generations, missing families and
// corrupt snapshots. Returns captured data for an ISOLATED restore drill only;
// it never writes to the production workbook.
function _integrityFingerprint(grid) {
  var typed = grid.map(function (r) { return r.map(function (v) {
    return v instanceof Date ? ['date', v.toISOString()] : [typeof v, v];
  }); });
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(typed), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + ((b + 256) % 256).toString(16)).slice(-2); }).join('');
}
/* Only the two CRM families that carry user tasks/contact history. No
 * inference for older unknown sheets: a strict typed, keyed snapshot is
 * needed before those rows can be called operationally restorable. */
function _integrityValidateCrmGrid_(source, grid) {
  var isTasks = source === 'Tasks', isActivity = source === 'Activity';
  if (!isTasks && !isActivity) return;
  // A pre-CRM workbook may have an unrelated, opaque tab with this name.
  // Never treat it as typed without the paired source schema definitions.
  if (typeof TASKS_HEADERS === 'undefined' || typeof ACTIVITY_HEADERS === 'undefined' ||
      !Array.isArray(TASKS_HEADERS) || !Array.isArray(ACTIVITY_HEADERS)) return;
  var headers = isTasks ? TASKS_HEADERS : ACTIVITY_HEADERS;
  var key = isTasks ? 'id' : 'eventId';
  if (!Array.isArray(grid) || !grid.length ||
      JSON.stringify(grid[0].slice(0, headers.length)) !== JSON.stringify(headers)) {
    throw new Error('Invalid CRM backup headers: ' + source);
  }
  var at = headers.indexOf(key), seen = Object.create(null);
  for (var i = 1; i < grid.length; i++) {
    var raw = grid[i][at];
    if (typeof raw !== 'string' || !raw.trim() || raw.trim() !== raw || seen[raw]) {
      throw new Error('Invalid CRM backup key: ' + source);
    }
    seen[raw] = true;
  }
}
function _integrityValidateRestoreSet(backupSs, day, requireJournal, allowUncertified) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(day))) throw new Error('Invalid restore date');
  var sh = backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + day);
  if (!sh) throw new Error('Restore manifest missing');
  var rows = sh.getDataRange().getValues();
  if (JSON.stringify(rows[0]) !== JSON.stringify(['id', 'source', 'snapshot', 'absent', 'sha256'])) {
    throw new Error('Invalid restore manifest');
  }
  var prefixes = Object.create(null), seen = Object.create(null), isCurrent = rows.some(function (r) { return r[1] === '__RecoveryMetadata'; });
  _integritySourceSpecs().forEach(function (x) { prefixes[x.source] = x.prefix; });
  // Inspect legacy package sets even before their business module is deployed.
  prefixes.PackageCatalog = 'package-catalog-'; prefixes.PackageRequests = 'package-requests-';
  prefixes.__RecoveryMetadata = 'recovery-meta-';
  var result = rows.slice(1).map(function (row) {
    var source = String(row[1]), prefix = _hasOwn(prefixes, source) ? prefixes[source] : _integrityOtherPrefix(source);
    if (isCurrent && !_integritySourceSpecs().some(function (x) { return x.source === source; }) && row[2] === INTEGRITY_SNAPSHOT_PREFIX + _integrityOtherPrefix(source) + day) prefix = _integrityOtherPrefix(source);
    if (!source || seen[source] || row[0] !== source || row.length !== 5 ||
        row[2] !== INTEGRITY_SNAPSHOT_PREFIX + prefix + day || ['0', '1'].indexOf(String(row[3])) < 0 ||
        !/^[a-f0-9]{64}$/.test(String(row[4]))) throw new Error('Invalid restore manifest entry');
    seen[source] = true;
    var data = backupSs.getSheetByName(String(row[2]));
    if (!data) throw new Error('Restore snapshot missing: ' + source);
    var grid = data.getDataRange().getValues();
    if (_integrityFingerprint(grid) !== row[4]) throw new Error('Restore snapshot mismatch: ' + source);
    if (source === 'Tasks' || source === 'Activity') _integrityValidateCrmGrid_(source, grid);
    if (String(row[3]) === '1' && grid.length !== 1) throw new Error('Absent restore snapshot contains rows');
    if (source === 'FinancialOps' && requireJournal && (String(row[3]) === '1' ||
        JSON.stringify(grid[0].slice(0, FINANCIAL_OP_HEADERS.length)) !== JSON.stringify(FINANCIAL_OP_HEADERS))) {
      throw new Error('Restore journal required');
    }
    return { source: source, prefix: prefix, absent: String(row[3]) === '1', grid: grid };
  });
  var legacy = ['Clients', 'Leads', 'לידים שהוסרו', 'Clients-removed', 'Payments', 'ClientCharges', 'Credits', 'FinancialOps'];
  if (!isCurrent) {
    var allowed = legacy.concat(result.length === 10 ? ['PackageCatalog', 'PackageRequests'] : []);
    if (result.length !== allowed.length || allowed.some(function (n) { return !seen[n]; })) throw new Error('Invalid restore manifest');
    return result; // inspection only; never passes the operational recovery gate
  }
  var meta = _integrityRecoveryMetadata(result), inventory = JSON.parse(meta.inventory);
  var known = JSON.parse(meta.knownSources), unknown = JSON.parse(meta.unclassifiedSources);
  var required = _integritySourceSpecs().map(function (x) { return x.source; });
  // A package-aware artifact must retain both datasets, even in an older runtime.
  if (known.indexOf('PackageCatalog') >= 0 || known.indexOf('PackageRequests') >= 0) {
    ['PackageCatalog', 'PackageRequests'].forEach(function (n) { if (required.indexOf(n) < 0) required.push(n); });
  }
  if (JSON.stringify(known.slice().sort()) !== JSON.stringify(required.slice().sort()) ||
      inventory.length !== result.length - 1 || inventory.length !== known.length + unknown.length) throw new Error('Incomplete recovery inventory');
  var indexed = Object.create(null);
  inventory.forEach(function (row) {
    var item = result.filter(function (x) { return x.source === row[0]; })[0];
    if (!item || item.source === '__RecoveryMetadata' || indexed[item.source] || row.length !== 3 ||
        item.prefix !== row[1] || (item.absent ? '1' : '0') !== row[2]) throw new Error('Recovery inventory mismatch');
    indexed[item.source] = true;
  });
  if (known.some(function (n) { return !indexed[n]; }) || unknown.some(function (n, i) {
    return known.indexOf(n) >= 0 || unknown.indexOf(n) !== i || !indexed[n];
  })) throw new Error('Incomplete recovery inventory');
  if (meta.financialOpsCreated === '1' && result.some(function (x) { return x.source === 'FinancialOps' && x.absent; })) {
    throw new Error('Restore journal required');
  }
  // For v3 the manifest alone is a PENDING artifact: an expired finalizer must
  // never turn an incomplete snapshot into a certified operational restore.
  // Only the second-phase verifier may skip this gate during its full
  // independent post-publication readback, BEFORE writing the certificate.
  if (meta.schemaVersion === '3' && allowUncertified !== true) {
    var certificate = backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'verified-' + day);
    if (!certificate) throw new Error('Two-stage restore set not certified');
    _integrityVerifyGrid(_integrityCertificateGrid(day, meta.backupRunId, rows),
                         certificate.getDataRange().getValues());
  }
  return result;
}

function _integrityRecoveryMetadata(captured) {
  var item = captured.filter(function (x) { return x.source === '__RecoveryMetadata'; })[0];
  if (!item || item.absent) throw new Error('Legacy backup is not a full operational recovery set');
  var grid = item.grid, meta = {};
  var version = grid[1] && grid[1][0] === 'schemaVersion' ? grid[1][1] : '';
  var fields = ['schemaVersion', 'sourceSpreadsheetId', 'capturedAt', 'financialOpsCreated', 'inventory', 'knownSources', 'unclassifiedSources'];
  if (version === '3') fields.push('backupRunId');
  if (JSON.stringify(grid[0]) !== JSON.stringify(['key', 'value']) || grid.length !== fields.length + 1) throw new Error('Invalid recovery metadata');
  grid.slice(1).forEach(function (r) {
    if (r.length !== 2 || fields.indexOf(r[0]) < 0 || _hasOwn(meta, r[0]) || typeof r[1] !== 'string') throw new Error('Invalid recovery metadata');
    meta[r[0]] = r[1];
  });
  if (['2', '3'].indexOf(meta.schemaVersion) < 0 ||
      (meta.schemaVersion === '3' && (!meta.backupRunId || meta.backupRunId.length > 128)) ||
      !meta.sourceSpreadsheetId || !isFinite(Date.parse(meta.capturedAt)) ||
      ['0', '1'].indexOf(meta.financialOpsCreated) < 0 ||
      !Array.isArray(JSON.parse(meta.inventory)) || !Array.isArray(JSON.parse(meta.knownSources)) ||
      !Array.isArray(JSON.parse(meta.unclassifiedSources))) throw new Error('Invalid recovery metadata');
  return meta;
}

// Editor-only recovery protocol. No route can clear this hold. Begin BEFORE
// changing/restoring the configured workbook; pause editor jobs as well.
function beginOutpatientRecovery() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var props = PropertiesService.getScriptProperties();
    props.setProperty('OUTPATIENT_RECOVERY_HOLD', '1');
    // Freeze new admissions now, but do not authorize cutover while a job
    // admitted before this hold can still publish or update its sentinels.
    if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') || props.getProperty('INTEGRITY_PENDING_BACKUP')) return { ok: false, error: 'backup_draining', state: 'recovery_pending' };
    return { ok: true, state: 'recovery_pending' };
  } finally { lock.releaseLock(); }
}

// Intentionally disabled. A recovery-specific reviewed commit may pin ONE
// evidence-backed policy. Never populate this from properties, cells or input.
var INTEGRITY_APPROVED_MANUAL_POLICY_SHA256 = '';

// Canonical fixed-field rows, domain separated, hashed by the existing typed
// fingerprint. Only tab entries are sorted; captured cells are never normalized.
function _integrityManualPolicyRows(policy) {
  function fields(value, keys) {
    if (!value || typeof value !== 'object' || Array.isArray(value) ||
        JSON.stringify(Object.keys(value).sort()) !== JSON.stringify(keys.slice().sort())) {
      throw new Error('Invalid manual recovery policy fields');
    }
    return keys.map(function (key) { return value[key]; });
  }
  var keys = ['version', 'sourceId', 'backupId', 'day', 'targetId', 'manifestSha256', 'metadataSha256', 'evidence', 'tabs'];
  fields(policy, keys);
  var evidenceKeys = ['recordPath', 'sha256', 'operator', 'captureStartedAt', 'captureEndedAt',
    'beforeInventorySha256', 'afterInventorySha256', 'nativeCopyId', 'directWritesPaused',
    'formulasAbsent', 'nativePropertiesVerified', 'targetCreatedAt', 'targetInitiallyEmpty', 'targetOwnerOnly'];
  var tabKeys = ['source', 'sheetId', 'prefix', 'absent', 'role', 'sha256', 'rows', 'columns', 'allocatedRows', 'allocatedColumns'];
  if (!Array.isArray(policy.tabs)) throw new Error('Invalid manual recovery policy tabs');
  var tabs = policy.tabs.map(function (tab) { return fields(tab, tabKeys); });
  tabs.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  return [['outpatient-manual-recovery-policy-v1'], keys.slice(0, 7).map(function (key) { return policy[key]; }),
    fields(policy.evidence, evidenceKeys)].concat(tabs);
}

function _integrityVerifyManualPolicy(backupSs, day, targetSs, captured, meta, policy) {
  var pin = INTEGRITY_APPROVED_MANUAL_POLICY_SHA256;
  if (typeof pin !== 'string' || !/^[a-f0-9]{64}$/.test(pin)) {
    throw new Error('Unclassified sheets require a separately reviewed recovery plan');
  }
  if (_integrityFingerprint(_integrityManualPolicyRows(policy)) !== pin) throw new Error('Manual recovery policy digest mismatch');
  function hash(value) { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value); }
  function text(value) { return typeof value === 'string' && value.trim().length > 0; }
  function instant(value) { return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && isFinite(Date.parse(value)); }
  var metadata = captured.filter(function (item) { return item.source === '__RecoveryMetadata'; })[0];
  var manifest = backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + day).getDataRange().getValues();
  if (policy.version !== 1 || policy.sourceId !== meta.sourceSpreadsheetId || policy.backupId !== backupSs.getId() ||
      policy.day !== day || policy.targetId !== targetSs.getId() ||
      policy.manifestSha256 !== _integrityFingerprint(manifest) || policy.metadataSha256 !== _integrityFingerprint(metadata.grid)) {
    throw new Error('Manual recovery policy scope mismatch');
  }
  // These are reviewed operator attestations, NOT facts proved by v2 snapshots.
  // Their evidence digest is pinned; no Drive access or new scopes are implied.
  var e = policy.evidence;
  if (typeof e.recordPath !== 'string' || !/^docs\/evidence\/op03-manual-tabs-\d{4}-\d{2}-\d{2}(?:-[a-z0-9-]+)?\.md$/.test(e.recordPath) ||
      !hash(e.sha256) || !text(e.operator) || !instant(e.captureStartedAt) || !instant(e.captureEndedAt) ||
      Date.parse(e.captureStartedAt) > Date.parse(meta.capturedAt) || Date.parse(e.captureEndedAt) < Date.parse(meta.capturedAt) ||
      !hash(e.beforeInventorySha256) || e.beforeInventorySha256 !== e.afterInventorySha256 ||
      !text(e.nativeCopyId) || [policy.sourceId, policy.backupId, policy.targetId].indexOf(e.nativeCopyId) >= 0 ||
      e.directWritesPaused !== true || e.formulasAbsent !== true || e.nativePropertiesVerified !== true ||
      !instant(e.targetCreatedAt) || e.targetInitiallyEmpty !== true || e.targetOwnerOnly !== true) {
    throw new Error('Manual recovery evidence incomplete');
  }
  var unknown = JSON.parse(meta.unclassifiedSources), seen = Object.create(null), ids = Object.create(null);
  if (policy.tabs.length !== unknown.length) throw new Error('Manual recovery tab set mismatch');
  policy.tabs.forEach(function (tab) {
    var item = captured.filter(function (x) { return x.source === tab.source; })[0];
    if (unknown.indexOf(tab.source) < 0 || _hasOwn(seen, tab.source) || !item || item.absent || tab.absent !== false ||
        tab.prefix !== item.prefix || tab.sha256 !== _integrityFingerprint(item.grid) ||
        !Number.isInteger(tab.sheetId) || tab.sheetId < 0 || _hasOwn(ids, tab.sheetId) ||
        ['structural-empty', 'retained-archive'].indexOf(tab.role) < 0 ||
        tab.rows !== item.grid.length || tab.columns !== item.grid[0].length ||
        !Number.isInteger(tab.allocatedRows) || tab.allocatedRows < tab.rows ||
        !Number.isInteger(tab.allocatedColumns) || tab.allocatedColumns < tab.columns) {
      throw new Error('Manual recovery tab mismatch');
    }
    if (tab.role === 'structural-empty' && item.grid.some(function (row) { return row.some(function (v) { return v !== ''; }); })) {
      throw new Error('Manual recovery structural tab is not empty');
    }
    seen[tab.source] = true; ids[tab.sheetId] = true;
  });
  return policy.tabs;
}

function _integrityVerifyManualTarget(item, target, tab) {
  if (!target || target.getMaxRows() !== tab.allocatedRows || target.getMaxColumns() !== tab.allocatedColumns) {
    throw new Error('Manual recovery target bounds mismatch');
  }
  _integrityVerifyGrid(item.grid, target.getDataRange().getValues());
  if (target.getDataRange().getFormulas().some(function (row) { return row.some(function (v) { return v !== ''; }); })) {
    throw new Error('Manual recovery target contains formulas');
  }
}

// Read-only proof for an isolated target. Credentials/triggers are NOT in the
// backup: the operator must separately verify configuration before release.
function _integrityVerifyRecoveredWorkbook(backupSs, day, targetSs, configVerified, manualPolicy) {
  if (configVerified !== true) throw new Error('Recovery configuration verification required');
  var captured = _integrityValidateRestoreSet(backupSs, day, false), meta = _integrityRecoveryMetadata(captured);
  if (targetSs.getId() === backupSs.getId() || targetSs.getId() === meta.sourceSpreadsheetId) throw new Error('Recovery requires an isolated target');
  var unknown = JSON.parse(meta.unclassifiedSources);
  if (!unknown.length && manualPolicy != null) throw new Error('Manual recovery policy supplied without unclassified sheets');
  var manualTabs = unknown.length ? _integrityVerifyManualPolicy(backupSs, day, targetSs, captured, meta, manualPolicy) : [];
  var specs = _integritySourceSpecs(), names = Object.create(null);
  captured.forEach(function (item) {
    if (item.source === '__RecoveryMetadata') return;
    names[item.source] = true;
    var target = targetSs.getSheetByName(item.source);
    if (item.absent) { if (target) throw new Error('Absent source recreated: ' + item.source); return; }
    if (!target) throw new Error('Recovered sheet missing: ' + item.source);
    if (unknown.indexOf(item.source) >= 0) {
      _integrityVerifyManualTarget(item, target, manualTabs.filter(function (tab) { return tab.source === item.source; })[0]);
      return; // Unknown tabs never enter a known business schema or billing path.
    }
    _integrityVerifyGrid(item.grid, target.getDataRange().getValues());
    var spec = specs.filter(function (x) { return x.source === item.source; })[0];
    if (!spec || JSON.stringify(item.grid[0].slice(0, spec.headers.length)) !== JSON.stringify(spec.headers)) throw new Error('Recovery schema mismatch: ' + item.source);
    if (spec.key) {
      var keys = Object.create(null), col = item.grid[0].indexOf(spec.key);
      item.grid.slice(1).forEach(function (row) {
        if (!row.some(function (v) { return v !== ''; })) return;
        var key = String(row[col]);
        if (!key || _hasOwn(keys, key)) throw new Error('Recovery key invalid: ' + item.source);
        keys[key] = true;
      });
    }
  });
  ['Clients', 'Leads', 'SessionLog', 'TherapistRates', 'Settings'].forEach(function (name) {
    if (!targetSs.getSheetByName(name)) throw new Error('Operational recovery state missing: ' + name);
    if (name === 'TherapistRates' && targetSs.getSheetByName(name).getLastRow() < 2) throw new Error('Operational recovery rates empty');
  });
  if (targetSs.getSheets().some(function (sh) { return !names[sh.getName()]; })) throw new Error('Unexpected recovered sheet');
  var journal = captured.filter(function (x) { return x.source === 'FinancialOps'; })[0];
  return { ok: true, journalRequired: !journal.absent || meta.financialOpsCreated === '1' };
}

function finishOutpatientRecovery(backupId, day, configVerified, manualPolicy) {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('OUTPATIENT_RECOVERY_HOLD') !== '1') throw new Error('Recovery hold required');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') || props.getProperty('INTEGRITY_PENDING_BACKUP')) throw new Error('Recovery backup still running');
    var backupSs = SpreadsheetApp.openById(backupId), targetSs = _ss();
    var result = _integrityVerifyRecoveredWorkbook(backupSs, day, targetSs, configVerified, manualPolicy);
    if (_ss().getSheetByName('FinancialOps')) _finJournal(); // Validate both operation kinds before reopening writers.
    var groupJournal = _ss().getSheetByName(SESSION_OUTCOME_OP_SHEET);
    if (groupJournal) {
      var groupOps = _soJournalRows(groupJournal);
      if (groupOps.some(function(op) { return op.state !== 'committed'; }))
        throw new Error('session_credit_recovery_pending');
      props.setProperty('SESSION_OUTCOME_OPS_CREATED', '1');
    } else if (props.getProperty('SESSION_OUTCOME_OPS_CREATED')) {
      throw new Error('session_credit_journal_missing');
    }
    try { CacheService.getScriptCache().remove('therapistRates_v1'); } catch (_) { throw new Error('Recovery rate cache invalidation failed'); }
    if (result.journalRequired) props.setProperty('FINANCIAL_OPS_CREATED', '1');
    else if (props.getProperty('FINANCIAL_OPS_CREATED')) throw new Error('Restore journal required');
    props.setProperty('INTEGRITY_REQUIRED_SOURCES', JSON.stringify(_ss().getSheets().map(function (sh) { return sh.getName(); })));
    // Repeat the proof after journal/cache/property work, as late as possible.
    // ScriptLock does not stop direct editors: the coordinated pause is required.
    if (manualPolicy) _integrityVerifyRecoveredWorkbook(backupSs, day, targetSs, configVerified, manualPolicy);
    // Clear LAST, only after all reads, schema checks and marker persistence.
    props.deleteProperty('OUTPATIENT_RECOVERY_HOLD');
    return { ok: true, state: 'verified' };
  } finally { lock.releaseLock(); }
}

function _integrityVerifyGrid(expected, actual) {
  if (expected.length !== actual.length) throw new Error('Backup row count mismatch');
  for (var r = 0; r < expected.length; r++) {
    if (expected[r].length !== actual[r].length) throw new Error('Backup column count mismatch');
    for (var c = 0; c < expected[r].length; c++) {
      var a = expected[r][c], b = actual[r][c];
      var equal = a instanceof Date ? b instanceof Date && a.getTime() === b.getTime() : a === b;
      if (!equal) throw new Error('Backup value mismatch at row ' + (r + 1) + ', column ' + (c + 1));
    }
  }
}

/* The caller must supply the separate backup spreadsheet. Never clear the
 * previous good snapshot. Build and verify a temporary sheet, then publish
 * it; on a publish failure restore the old name. UserLock serializes backup
 * writers without holding the script lock needed by interactive app saves.
 * An interrupted run can leave a -pending/-previous sheet for manual review;
 * retention never deletes those recovery remnants. */
function _integrityWriteSnapshot(backupSs, snapName, grid, formats) {
  if (!INTEGRITY_DATA_SNAPSHOT_RE.test(snapName)) throw new Error('Invalid backup name');
  if (!grid || !grid.length || !grid[0].length) throw new Error('Empty backup grid');
  var lock = LockService.getUserLock();
  if (!lock.tryLock(1)) throw new Error('Backup writer already running');
  var sh = null, old = null, renamedOld = false, published = false;
  try {
    var token = Utilities.getUuid();
    sh = backupSs.insertSheet('outpatient-pending-' + token);
    if (sh.getMaxRows() < grid.length) sh.insertRowsAfter(sh.getMaxRows(), grid.length - sh.getMaxRows());
    if (sh.getMaxColumns() < grid[0].length) sh.insertColumnsAfter(sh.getMaxColumns(), grid[0].length - sh.getMaxColumns());
    var target = sh.getRange(1, 1, grid.length, grid[0].length);
    var safeFormats = grid.map(function (row, r) {
      return row.map(function (value, c) {
        return typeof value === 'string' ? '@' :
          (formats && formats[r] && formats[r][c]) || (value instanceof Date ? 'yyyy-mm-dd hh:mm:ss.000' : 'General');
      });
    });
    target.setNumberFormats(safeFormats);
    target.setValues(grid.map(function (row) {
      return row.map(function (value) { return typeof value === 'string' && value ? "'" + value : value; });
    }));
    SpreadsheetApp.flush();
    _integrityVerifyGrid(grid, target.getValues());
    var formulas = target.getFormulas();
    for (var r = 0; r < formulas.length; r++) {
      if (formulas[r].some(function (formula) { return !!formula; })) throw new Error('Backup contains a formula');
    }
    if (sh.getMaxRows() > grid.length) sh.deleteRows(grid.length + 1, sh.getMaxRows() - grid.length);
    if (sh.getMaxColumns() > grid[0].length) sh.deleteColumns(grid[0].length + 1, sh.getMaxColumns() - grid[0].length);
    old = backupSs.getSheetByName(snapName);
    if (old) { old.setName('outpatient-previous-' + token); renamedOld = true; }
    sh.setName(snapName);
    published = true;
    if (old) backupSs.deleteSheet(old);
    return sh;
  } catch (err) {
    if (renamedOld && !published) {
      try { old.setName(snapName); } catch (_) { /* Keep both recovery remnants. */ }
    }
    // A partial temporary sheet is never a published backup. Leave it visible
    // for diagnosis; do not risk deleting a good copy after an ambiguous RPC.
    throw err;
  } finally { lock.releaseLock(); }
}

/* Delete OUR expired snapshot sheets from the backup spreadsheet. Strictly
 * name-matched via _integrityIsExpiredSnapshot; never deletes the last
 * remaining sheet (Sheets requires >= 1). */
function _integrityApplyRetention(backupSs, todayName, retentionDays, deadlineMs) {
  // A single source inventory avoids 400+ remote getSheets() calls per
  // retention pass. Preserve the last worksheet and unknown/manual tabs.
  // Optional deadline: deleting expired tabs is idempotent, so stopping early
  // only defers the rest to the next night (never risks the 360 s kill).
  var sheets = backupSs.getSheets();
  var remaining = sheets.length, deleted = [];
  for (var i = 0; i < sheets.length; i++) {
    if (remaining <= 1) break;
    if (deadlineMs && _integrityNowMs() > deadlineMs) break;
    var name = sheets[i].getName();
    if (_integrityIsExpiredSnapshot(name, todayName, retentionDays)) {
      backupSs.deleteSheet(sheets[i]);
      remaining--;
      deleted.push(name);
    }
  }
  return deleted;
}

/* Hebrew alert body from a plain report object (pure — unit-tested). */
function _integrityAlertBody(report) {
  var lines = [];
  lines.push('בדיקת שלמות הנתונים הלילית (nightlyIntegrityJob) מצאה אי-התאמות:');
  if (report.missing && report.missing.length) {
    lines.push('');
    lines.push('שורות מטופלים שנעלמו מגיליון Clients ללא רישום מחיקה (Clients-removed):');
    for (var i = 0; i < report.missing.length; i++) {
      lines.push('  • ' + report.missing[i].id + (report.missing[i].name ? ' — ' + report.missing[i].name : ''));
    }
    lines.push('ספירת שורות בריצה הקודמת: ' + report.prevCount + ' | ספירה נוכחית: ' + report.currentCount);
  }
  if (report.orphans && report.orphans.length) {
    lines.push('');
    lines.push('תשלומים (Payments) ללא שורת מטופל תואמת וללא רישום מחיקה:');
    for (var j = 0; j < report.orphans.length; j++) {
      lines.push('  • ' + report.orphans[j].id + (report.orphans[j].name ? ' — ' + report.orphans[j].name : ''));
    }
  }
  if (report.errors && report.errors.length) {
    lines.push('');
    lines.push('שגיאות פנימיות במהלך הבדיקה:');
    for (var k = 0; k < report.errors.length; k++) {
      lines.push('  • ' + report.errors[k]);
    }
  }
  return lines.join('\n');
}

/* One email per run, only when called (i.e. something is wrong). Fail-open:
 * no ALERT_EMAIL property, or a send failure -> Logger.log the report and
 * return false; NEVER throw (an alerting failure must not kill the job). */
function _integritySendAlert(body) {
  var email = '';
  try {
    email = PropertiesService.getScriptProperties().getProperty(INTEGRITY_PROP_ALERT_EMAIL) || '';
  } catch (_) {}
  if (!email) {
    Logger.log('INTEGRITY ALERT (no ' + INTEGRITY_PROP_ALERT_EMAIL + ' Script Property — email not sent):\n' + body);
    return false;
  }
  try {
    MailApp.sendEmail(email, INTEGRITY_ALERT_SUBJECT, body);
    return true;
  } catch (err) {
    Logger.log('INTEGRITY ALERT send failed (' + err + '):\n' + body);
    return false;
  }
}

/* Clock seam (tests replace it); production uses the real wall clock. */
function _integrityNowMs() { return new Date().getTime(); }

/* A marker whose execution provably ended without cleanup: well-formed, with a
 * startedAt older than INTEGRITY_DEAD_EXECUTION_MS (5x Google's 360 s hard
 * limit, so no execution can still be alive). Malformed/young markers -> null:
 * those keep the fail-closed backup_busy refusal for operator review. */
function _integrityStaleActive(raw, nowMs) {
  if (!raw) return null;
  var marker = null;
  try { marker = JSON.parse(raw); } catch (_) { return null; }
  if (!marker || typeof marker !== 'object' || !marker.id) return null;
  var started = Date.parse(marker.startedAt);
  if (!isFinite(started) || nowMs - started < INTEGRITY_DEAD_EXECUTION_MS) return null;
  return marker;
}

function _integrityDeleteResumeTriggers() {
  var removed = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === INTEGRITY_RESUME_HANDLER) { ScriptApp.deleteTrigger(t); removed++; }
  });
  return removed;
}

/* Exactly one pending continuation trigger at a time (quota-safe). */
function _integrityScheduleResume(delayMs) {
  _integrityDeleteResumeTriggers();
  ScriptApp.newTrigger(INTEGRITY_RESUME_HANDLER).timeBased().after(delayMs).create();
}

/* The 2:00 AM trigger handler. Each check runs in its own try/catch so one
 * failure never silences the others; internal errors join the alert. */
function nightlyIntegrityJob() {
  return _integrityNightlyRun(false);
}

/* One-shot continuation / watchdog handler, created only by the job itself.
 * It never starts a NEW backup: without saved same-day progress it just
 * removes its own trigger. Staged (v3) mode keeps its own two triggers. */
function resumeNightlyIntegrityJob() {
  try { _integrityDeleteResumeTriggers(); } catch (err) { Logger.log('resumeNightlyIntegrityJob: trigger cleanup failed: ' + err); }
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('INTEGRITY_TWO_STAGE_ENABLED') === '1') return { ok: true, state: 'staged_mode' };
  if (!props.getProperty(INTEGRITY_PROP_RESUME)) return { ok: true, state: 'nothing_to_resume' };
  return _integrityNightlyRun(true);
}

function _integrityNightlyRun(isResume) {
  var props = PropertiesService.getScriptProperties();
  var stagedMode = props.getProperty('INTEGRITY_TWO_STAGE_ENABLED') === '1';
  var segmentStartMs = _integrityNowMs();
  var segmented = !stagedMode;
  var admission = LockService.getScriptLock();
  if (!admission.tryLock(5000)) {
    _integritySendAlert('Backup not started: script lock unavailable; no new snapshot was captured.');
    // The scheduled trigger must not report success for a missed backup.
    // Never bypass or delete a lock/marker automatically.
    throw new Error('backup_busy');
  }
  var runMarker = '', admissionError = '', retired = null, resume = null;
  var today = _integritySnapshotName(new Date()).slice(INTEGRITY_SNAPSHOT_PREFIX.length);
  try {
    var activeRaw = props.getProperty('INTEGRITY_ACTIVE_BACKUP');
    if (props.getProperty('OUTPATIENT_RECOVERY_HOLD')) admissionError = 'recovery_pending';
    else if (props.getProperty('INTEGRITY_PENDING_BACKUP')) admissionError = 'backup_busy';
    else if (activeRaw && !(segmented && (retired = _integrityStaleActive(activeRaw, segmentStartMs)))) {
      admissionError = 'backup_busy';
    } else {
      if (retired) {
        // Legacy mode only (staged v3 keeps its owner-decided abandon tool).
        // The execution that wrote this marker was killed (no finally); retire
        // it with an audit record instead of blocking every following night.
        props.setProperty(INTEGRITY_PROP_STALE_ACTIVE, JSON.stringify({ id: String(retired.id),
          startedAt: String(retired.startedAt), retiredAt: new Date(segmentStartMs).toISOString() }));
        props.deleteProperty('INTEGRITY_ACTIVE_BACKUP');
      }
      if (segmented) {
        try { resume = JSON.parse(props.getProperty(INTEGRITY_PROP_RESUME) || 'null'); } catch (_) { resume = null; }
        if (!resume || typeof resume !== 'object' || resume.day !== today || !resume.id ||
            !resume.written || typeof resume.written !== 'object') {
          // Progress of an older day is never reused: start a fresh capture.
          resume = { id: Utilities.getUuid(), day: today, segments: 0, written: {} };
        }
        resume.segments = Number(resume.segments || 0) + 1;
        props.setProperty(INTEGRITY_PROP_RESUME, JSON.stringify(resume));
      }
      runMarker = JSON.stringify({ id: resume ? resume.id : Utilities.getUuid(),
        segment: resume ? resume.segments : 1, startedAt: new Date(segmentStartMs).toISOString() });
      props.setProperty('INTEGRITY_ACTIVE_BACKUP', runMarker);
    }
  } finally { admission.releaseLock(); }
  if (retired) {
    _integritySendAlert('Stale backup marker retired automatically: the run started ' + String(retired.startedAt) +
      ' ended without cleanup (Google runtime kill). No data was changed; a new backup starts now.');
  }
  if (segmented && runMarker) {
    // Watchdog: if Google kills THIS segment, the continuation fires after the
    // marker is provably dead and resumes from the recorded progress.
    try { _integrityScheduleResume(INTEGRITY_DEAD_EXECUTION_MS + 5 * 60 * 1000); }
    catch (err) { Logger.log('nightlyIntegrityJob: watchdog trigger unavailable: ' + err); }
  }
  if (admissionError) {
    if (admissionError === 'backup_busy') {
      _integritySendAlert('Backup not started: another backup is active or its execution marker requires operator review.');
      Logger.log('nightlyIntegrityJob: backup_busy marker/lock; operator review required, no auto-clear');
      throw new Error('backup_busy');
    }
    return { ok: false, error: admissionError }; // intentional recovery hold is not bypassed
  }
  // This marker spans the WHOLE run, including publication, retention, alerts
  // and sentinel writes. It uses Script Properties/ScriptLock across users;
  // the short per-sheet UserLock is not a recovery/cutover barrier.
  var continuing = false;
  try {
  var errors = [];
  var overSegments = segmented && resume.segments > INTEGRITY_MAX_SEGMENTS;
  if (overSegments) {
    errors.push('הגיבוי לא הושלם אחרי ' + INTEGRITY_MAX_SEGMENTS + ' מקטעים; נדרשת בדיקה');
  }

  // ---- read-only reads of the live data (getSheetByName, NEVER _ensureSheet:
  //      this job must not write to Clients/Payments, not even a header
  //      relabel) ----
  var clients = [], clientsGrid = null, clientsReadOk = false;
  try {
    var clientsSh = _ss().getSheetByName('Clients');
    if (!clientsSh) throw new Error('Missing Clients sheet');
    clients = _readAll(clientsSh, CLIENTS_HEADERS);
    clientsGrid = clientsSh.getDataRange().getValues();
    clientsReadOk = true;
  } catch (err) { errors.push('קריאת Clients נכשלה: ' + err); }

  var payments = [];
  try {
    var paymentsSh = _ss().getSheetByName('Payments');
    if (paymentsSh) payments = _readAll(paymentsSh, PAYMENTS_HEADERS);
  } catch (err) { errors.push('קריאת Payments נכשלה: ' + err); }

  var tombstoneIdSet = {};
  try {
    var tombSh = _ss().getSheetByName('Clients-removed');
    var tombs = tombSh ? _readAll(tombSh, CLIENTS_REMOVED_HEADERS) : [];
    for (var t = 0; t < tombs.length; t++) {
      var tid = tombs[t] && tombs[t].id != null ? String(tombs[t].id) : '';
      if (tid) tombstoneIdSet[tid] = true;
    }
  } catch (err) { errors.push('קריאת Clients-removed נכשלה: ' + err); }

  var currentIds = [], liveIdSet = {};
  for (var c = 0; c < clients.length; c++) {
    var cid = clients[c] && clients[c].id != null ? String(clients[c].id) : '';
    if (cid) { currentIds.push(cid); liveIdSet[cid] = true; }
  }

  // ---- open (never create yet) the backup spreadsheet: check 1 resolves
  //      names from the NEWEST EXISTING snapshot (yesterday's), so this open
  //      and the lookup MUST happen before check 3 overwrites today's sheet ----
  var backupSs = null;
  var backupSsid = props.getProperty(INTEGRITY_PROP_BACKUP_SSID);
  if (backupSsid) {
    try { backupSs = SpreadsheetApp.openById(backupSsid); }
    catch (err) {
      backupSs = null; // trashed/gone -> check 3 recreates it
      errors.push('פתיחת גיליון הגיבוי (' + backupSsid + ') נכשלה: ' + err);
    }
  }

  // ---- CHECK 1: row-count sentinel (ALWAYS before the check-3 snapshot
  //      overwrite — see ordering note above) ----
  var missing = [];
  var prevCountRaw = props.getProperty(INTEGRITY_PROP_LAST_COUNT);
  try {
    if (clientsReadOk && prevCountRaw !== null && clients.length < Number(prevCountRaw)) {
      var prevIds = [];
      try { prevIds = JSON.parse(props.getProperty(INTEGRITY_PROP_LAST_IDS) || '[]'); } catch (_) {}
      if (!Array.isArray(prevIds)) prevIds = [];
      var missingIds = _integrityDiffMissingIds(prevIds, currentIds);
      var names = _integrityLookupNames(_integrityLatestSnapshotSheet(backupSs), missingIds);
      for (var m = 0; m < missingIds.length; m++) {
        // A tombstone (restored or not) means the drop was RECORDED — only an
        // unrecorded disappearance is the silent-loss signature.
        if (!tombstoneIdSet[missingIds[m]]) {
          missing.push({ id: missingIds[m], name: names[missingIds[m]] || '' });
        }
      }
    }
  } catch (err) { errors.push('בדיקת ספירת השורות נכשלה: ' + err); }

  // ---- CHECK 2: orphan-payment sweep ----
  var orphans = [];
  try {
    var orphanIds = _integrityOrphanClientIds(payments, liveIdSet, tombstoneIdSet);
    for (var o = 0; o < orphanIds.length; o++) {
      var oname = '';
      for (var p = 0; p < payments.length; p++) {
        var pcid = _integrityParsePaymentClientId(payments[p].id) ||
          (payments[p].clientId == null ? '' : String(payments[p].clientId));
        if (pcid === orphanIds[o] && payments[p].clientName) { oname = String(payments[p].clientName); break; }
      }
      orphans.push({ id: orphanIds[o], name: oname });
    }
  } catch (err) { errors.push('בדיקת תשלומים יתומים נכשלה: ' + err); }

  // ---- CHECK 3: daily snapshots + retention (AFTER check 1's name lookup) ----
  // Scheduled trigger success is NOT proof of a published backup if a caught
  // capture/verify exception merely emailed an alert. Track the manifest gate.
  var backupPublished = false;
  try {
    if (!overSegments && clientsReadOk && clientsGrid && clientsGrid.length) {
      var sourceSs = _ss();
      // Verify duplicate-day admission BEFORE touching the same-day families.
      // This also prevents a manual retry from overwriting a certified set.
      var proposedDay = _integritySnapshotName(new Date()).slice(INTEGRITY_SNAPSHOT_PREFIX.length);
      if (stagedMode && backupSs &&
          (backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'verified-' + proposedDay) ||
           backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + proposedDay))) {
        throw new Error('Two-stage backup day already published; operator review required');
      }
      var captured = _integrityCaptureData(sourceSs);
      if (!backupSs) {
        backupSs = SpreadsheetApp.create(INTEGRITY_BACKUP_NAME);
        props.setProperty(INTEGRITY_PROP_BACKUP_SSID, backupSs.getId());
      }
      if (backupSs.getId() === sourceSs.getId()) throw new Error('Backup destination is the live spreadsheet');
      var todayName = _integritySnapshotName(new Date());
      var day = todayName.slice(INTEGRITY_SNAPSHOT_PREFIX.length);
      if (stagedMode) {
        // Durable admission BEFORE the first external write; on timeout or
        // interrupted upload the pending marker remains fail-closed.
        var admitted = JSON.parse(runMarker);
        props.setProperty('INTEGRITY_PENDING_BACKUP', JSON.stringify({
          id: admitted.id, day: day, backupId: backupSs.getId(),
          startedAt: admitted.startedAt
        }));
      }
      var deadlineMs = segmentStartMs + INTEGRITY_SEGMENT_BUDGET_MS;
      for (var b = 0; b < captured.length; b++) {
        var item = captured[b], snapName = INTEGRITY_SNAPSHOT_PREFIX + item.prefix + day;
        if (segmented) {
          var itemSha = _integrityFingerprint(item.grid);
          // Unchanged since an earlier segment wrote it: keep that snapshot.
          // The final full readback below still re-verifies every checksum.
          if (resume.written[snapName] === itemSha && backupSs.getSheetByName(snapName)) continue;
          if (_integrityNowMs() > deadlineMs) { continuing = true; break; }
        }
        _integrityWriteSnapshot(backupSs, snapName, item.grid, item.formats);
        if (segmented) {
          resume.written[snapName] = itemSha; // persisted per item: a kill loses nothing
          props.setProperty(INTEGRITY_PROP_RESUME, JSON.stringify(resume));
        }
        Logger.log('nightlyIntegrityJob: backup verified (%s; sourceAbsent=%s; rows=%s)',
          item.source, String(item.absent), String(item.grid.length - 1));
      }
      if (segmented && !continuing &&
          _integrityNowMs() > segmentStartMs + INTEGRITY_FINALIZE_START_MS) continuing = true;
      if (continuing) {
        _integrityScheduleResume(INTEGRITY_RESUME_DELAY_MS);
        Logger.log('nightlyIntegrityJob: segment %s reached its time budget; continuation scheduled (%s)',
          String(resume.segments), day);
      } else {
      // Publish the manifest last. An interrupted same-day replacement leaves
      // mismatching hashes and cannot be mistaken for a coherent restore set.
      var manifest = [['id', 'source', 'snapshot', 'absent', 'sha256']];
      captured.forEach(function (entry) {
        manifest.push([entry.source, entry.source, INTEGRITY_SNAPSHOT_PREFIX + entry.prefix + day,
          entry.absent ? '1' : '0', _integrityFingerprint(entry.grid)]);
      });
      if (stagedMode) {
        _integrityWriteSnapshot(backupSs, INTEGRITY_SNAPSHOT_PREFIX + 'pending-manifest-' + day, manifest);
        // NOT a certified snapshot. The second trigger has to publish the final
        // manifest, independently re-read every sheet, and write the certificate.
        backupPublished = true;
        Logger.log('nightlyIntegrityJob: staged only; independent finalization PENDING (%s)', day);
      } else {
        _integrityWriteSnapshot(backupSs, INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + day, manifest);
        _integrityValidateRestoreSet(backupSs, day, !!props.getProperty('FINANCIAL_OPS_CREATED'));
        backupPublished = true; // only after a coherent, checksum-verified snapshot set
        // Once observed, disappearing operational/manual tables are a backup
        // failure, not a new legitimate empty baseline that ages out good history.
        props.setProperty('INTEGRITY_REQUIRED_SOURCES', JSON.stringify(captured.filter(function (x) {
          return !x.absent && x.source !== '__RecoveryMetadata';
        }).map(function (x) { return x.source; })));
        // Retention runs only after every data snapshot and the manifest verify.
        var deleted = _integrityApplyRetention(backupSs, todayName, INTEGRITY_RETENTION_DAYS,
          segmentStartMs + INTEGRITY_RETENTION_BUDGET_MS);
        if (deleted.length) Logger.log('nightlyIntegrityJob: retention deleted %s', deleted.join(', '));
      }
      }
    }
  } catch (err) { continuing = false; errors.push('הגיבוי היומי נכשל: ' + err); }

  // ---- alert: one email per run, ONLY when something is wrong ----
  // A budget-limited segment is not a result yet: report once, at the end.
  if (!continuing && (missing.length || orphans.length || errors.length)) {
    _integritySendAlert(_integrityAlertBody({
      missing: missing,
      orphans: orphans,
      errors: errors,
      prevCount: prevCountRaw === null ? '?' : String(prevCountRaw),
      currentCount: String(clients.length)
    }));
  } else if (!stagedMode) {
    Logger.log('nightlyIntegrityJob: ok (clients=%s, payments=%s)', String(clients.length), String(payments.length));
  }

  // ---- persist the sentinel state for tomorrow's run — but only off a
  //      SUCCESSFUL Clients read: seeding count 0 after a failed read would
  //      fire a false full-loss alert tomorrow ----
  if (clientsReadOk && !continuing) {
    // v3 updates this sentinel ONLY once the independent verification passes.
    if (!stagedMode) {
    props.setProperty(INTEGRITY_PROP_LAST_COUNT, String(clients.length));
    props.setProperty(INTEGRITY_PROP_LAST_IDS, JSON.stringify(currentIds));
    props.setProperty(INTEGRITY_PROP_LAST_RUN, new Date().toISOString());
    }
  }
  // Do not return a GREEN time-trigger invocation after catching a failed
  // backup. The existing email is best-effort; Apps Script execution failure
  // must independently signal the missing publication. Nothing is retried or
  // written here, and the finally block still clears only our run marker.
  if (segmented && !continuing) {
    // Run finished (published or failed): drop its progress and continuation.
    // A failure is never retried automatically; tomorrow starts fresh.
    props.deleteProperty(INTEGRITY_PROP_RESUME);
    try { _integrityDeleteResumeTriggers(); }
    catch (err) { Logger.log('nightlyIntegrityJob: continuation cleanup failed: ' + err); }
  }
  if (continuing) return { ok: true, state: 'continuing', segment: resume.segments };
  if (!backupPublished) {
    Logger.log('nightlyIntegrityJob: no verified backup manifest published; execution FAILED');
    throw new Error('nightly_backup_not_published');
  }
  } finally {
    var completion = LockService.getScriptLock();
    try { completion.waitLock(30000); }
    catch (err) {
      Logger.log('nightlyIntegrityJob: marker stranded; completion lock unavailable. INTEGRITY_ACTIVE_BACKUP requires operator investigation.');
      throw err;
    }
    try {
      // Never clear a different execution's marker. An uncatchable runtime
      // termination leaves this marker fail-closed for operator investigation.
      if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') === runMarker) props.deleteProperty('INTEGRITY_ACTIVE_BACKUP');
    } finally { completion.releaseLock(); }
  }
}

/* One-time installer (run from the Apps Script editor). Idempotent: deletes
 * every existing trigger bound to nightlyIntegrityJob before creating the
 * single 2:00 AM daily trigger (project timezone: Asia/Jerusalem). */
function setupIntegrityTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'nightlyIntegrityJob') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('nightlyIntegrityJob').timeBased().everyDays(1).atHour(2).create();
  return { ok: true, installed: 'nightlyIntegrityJob @ 02:00' };
}

/* Two-stage certificate: stored in the backup workbook, not just Script Properties.
 * Strictly binds the independently scanned manifest and immutable run identity.
 * v2 legacy sets are still inspectable; v3 sets MUST carry this certificate. */
function _integrityCertificateGrid(day, runId, manifestGrid) {
  return [['key', 'value'], ['day', day], ['backupRunId', String(runId)],
          ['manifestSha256', _integrityFingerprint(manifestGrid)]];
}

/* SECOND trigger. Does not touch the live workbook, Google editor credentials,
 * trigger configuration or patient records. Only the existing backup target.
 * A failed/cancelled finalize keeps INTEGRITY_PENDING_BACKUP for a safe retry;
 * a dead execution may also strand ACTIVE and must NEVER be auto-cleared. */
function finalizeNightlyIntegrityJob() {
  var props = PropertiesService.getScriptProperties();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    _integritySendAlert('OUT backup finalizer did not start: script lock unavailable; no certificate was written. Operator review required.');
    throw new Error('backup_busy');
  }
  var ownedMarker = '', pending, markerBefore;
  try {
    if (props.getProperty('INTEGRITY_TWO_STAGE_ENABLED') !== '1')
      throw new Error('two_stage_not_enabled');
    if (props.getProperty('OUTPATIENT_RECOVERY_HOLD'))
      throw new Error('recovery_pending');
    if (props.getProperty('INTEGRITY_ACTIVE_BACKUP'))
      throw new Error('backup_busy');
    markerBefore = props.getProperty('INTEGRITY_PENDING_BACKUP');
    if (!markerBefore) throw new Error('no_pending_backup; inspect previous capture');
    try { pending = JSON.parse(markerBefore); } catch (_) { throw new Error('invalid_pending_backup'); }
    if (!pending || !pending.id || !/^\d{4}-\d{2}-\d{2}$/.test(pending.day) ||
        !pending.backupId || pending.backupId !== props.getProperty(INTEGRITY_PROP_BACKUP_SSID))
      throw new Error('invalid_pending_backup');
    ownedMarker = JSON.stringify({ id: Utilities.getUuid(), phase: 'verify',
                                    pendingId: pending.id, startedAt: new Date().toISOString() });
    props.setProperty('INTEGRITY_ACTIVE_BACKUP', ownedMarker);
  } catch (refusal) {
    // A refused finalizer means this night's set is NOT certified (missing
    // Phase A, stranded marker, leftover trigger after rollback...). Only an
    // intentional recovery hold is silent; nothing is auto-cleared here.
    if (String(refusal && refusal.message) !== 'recovery_pending') {
      _integritySendAlert('OUT backup finalizer refused (' + String(refusal && refusal.message) +
        '); no certificate was written and no marker was cleared. Operator review required.');
    }
    throw refusal;
  } finally { lock.releaseLock(); }
  try {
    var backupSs = SpreadsheetApp.openById(pending.backupId);
    if (backupSs.getId() !== pending.backupId) throw new Error('backup_target_mismatch');
    var stagedName = INTEGRITY_SNAPSHOT_PREFIX + 'pending-manifest-' + pending.day;
    var stagedSheet = backupSs.getSheetByName(stagedName);
    if (!stagedSheet) throw new Error('pending_manifest_missing; operator review');
    var manifest = stagedSheet.getDataRange().getValues();
    if (!manifest.length || JSON.stringify(manifest[0]) !==
        JSON.stringify(['id', 'source', 'snapshot', 'absent', 'sha256']))
      throw new Error('pending_manifest_invalid');
    // The verified marker is only published AFTER the final manifest and the
    // unchanged full independent readback, including all typed/unknown tabs.
    _integrityWriteSnapshot(backupSs, INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + pending.day, manifest);
    var result = _integrityValidateRestoreSet(backupSs, pending.day,
                   !!props.getProperty('FINANCIAL_OPS_CREATED'), true);
    var meta = _integrityRecoveryMetadata(result);
    if (meta.schemaVersion !== '3' || meta.backupRunId !== String(pending.id) ||
        meta.sourceSpreadsheetId === backupSs.getId()) throw new Error('pending_run_identity_mismatch');
    var certificate = _integrityCertificateGrid(pending.day, pending.id, manifest);
    _integrityWriteSnapshot(backupSs, INTEGRITY_SNAPSHOT_PREFIX + 'verified-' + pending.day, certificate);
    // Read the tiny certificate back once, with strict source+date+manifest hash.
    var written = backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'verified-' + pending.day);
    _integrityVerifyGrid(certificate, written.getDataRange().getValues());
    // Only after certificate, update the source history from the independently
    // verified inventory (never from the current, possibly changed live source).
    var inventory = JSON.parse(meta.inventory), required = inventory.filter(function (entry) {
      return entry[2] === '0';
    }).map(function (entry) { return entry[0]; });
    props.setProperty('INTEGRITY_REQUIRED_SOURCES', JSON.stringify(required));
    // Complete retention after certification; a failure keeps pending so the
    // finalizer can recheck and resume, without allowing tomorrow's capture.
    _integrityApplyRetention(backupSs, INTEGRITY_SNAPSHOT_PREFIX + pending.day, INTEGRITY_RETENTION_DAYS);
    var clients = result.filter(function (x) { return x.source === 'Clients'; })[0];
    if (!clients || clients.absent) throw new Error('certified_clients_missing');
    var idCol = clients.grid[0].indexOf('id');
    if (idCol < 0) throw new Error('certified_clients_id_missing');
    var populated = clients.grid.slice(1).filter(function (row) {
      return row.some(function (v) { return v !== '' && v !== null; });
    });
    var ids = populated.map(function (row) { return String(row[idCol] || ''); })
      .filter(function (id) { return !!id; });
    // Match _readAll's historic nonempty-row count, even when a damaged row
    // has no id. The sentinel's separate ID list keeps only nonblank IDs.
    props.setProperty(INTEGRITY_PROP_LAST_COUNT, String(populated.length));
    props.setProperty(INTEGRITY_PROP_LAST_IDS, JSON.stringify(ids));
    // The sentinel timestamp is the CAPTURE instant, not a later retry day.
    // Never make an old pending backup appear fresh merely by finalizing it.
    props.setProperty(INTEGRITY_PROP_LAST_RUN, String(meta.capturedAt));
    var doneLock = LockService.getScriptLock(); doneLock.waitLock(30000);
    try {
      if (props.getProperty('INTEGRITY_PENDING_BACKUP') !== markerBefore)
        throw new Error('pending_run_changed');
      props.deleteProperty('INTEGRITY_PENDING_BACKUP');
    } finally { doneLock.releaseLock(); }
    Logger.log('finalizeNightlyIntegrityJob: VERIFIED (%s, %s sources)', pending.day, result.length);
    return { ok: true, state: 'verified', day: pending.day, sources: result.length };
  } catch (err) {
    _integritySendAlert('Independent OUT backup finalization failed; pending marker retained; operator review: ' + String(err));
    throw err;
  } finally {
    var completion = LockService.getScriptLock(); completion.waitLock(30000);
    try {
      if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') === ownedMarker)
        props.deleteProperty('INTEGRITY_ACTIVE_BACKUP');
    } finally { completion.releaseLock(); }
  }
}

/* Approval-gated one-time INSTALLER, never called by source handlers or tests.
 * Existing 02:00 nightly trigger remains unchanged. Create ONE independent
 * 03:00 finalizer trigger; enable staged mode LAST only if both are present.
 * The owner MUST review Executions/properties before invoking in production. */
function setupIntegrityTwoStage() {
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') || props.getProperty('INTEGRITY_PENDING_BACKUP') ||
        props.getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('backup_or_recovery_pending');
    var triggers = ScriptApp.getProjectTriggers();
    var nightly = triggers.filter(function (t) { return t.getHandlerFunction() === 'nightlyIntegrityJob'; });
    var second = triggers.filter(function (t) { return t.getHandlerFunction() === 'finalizeNightlyIntegrityJob'; });
    if (nightly.length !== 1 || second.length > 1) throw new Error('unexpected_integrity_trigger_inventory');
    if (!second.length) ScriptApp.newTrigger('finalizeNightlyIntegrityJob').timeBased().everyDays(1).atHour(3).create();
    props.setProperty('INTEGRITY_TWO_STAGE_ENABLED', '1');
    return { ok: true, nightly: '02:00 existing', finalizer: '03:00', enabled: true };
  } finally { lock.releaseLock(); }
}

/* Editor-only, owner-decided exit from an INTERRUPTED Phase A (e.g. a hard
 * 360 s kill after INTEGRITY_PENDING_BACKUP was recorded). It never runs from a
 * trigger or HTTP route and never deletes or edits any backup sheet: partial
 * same-day snapshots stay as evidence and age out by normal retention. It
 * refuses while an execution may still be alive (any ACTIVE marker of another
 * run, or of this run younger than 30 min), when the exact run ID is not
 * supplied, or when that day already carries a certificate (finalize instead).
 * Sentinels and INTEGRITY_REQUIRED_SOURCES are NOT advanced: an abandoned set is
 * never a recovery point. The pending marker is cleared LAST. */
var INTEGRITY_DEAD_EXECUTION_MS = 30 * 60 * 1000; // 5x the 6-minute Apps Script hard limit
function abandonPendingIntegrityBackup(expectedRunId, reason) {
  var why = String(reason == null ? '' : reason).trim();
  if (why.length < 10 || why.length > 500) throw new Error('abandon_reason_required');
  var lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    var props = PropertiesService.getScriptProperties();
    var raw = props.getProperty('INTEGRITY_PENDING_BACKUP');
    if (!raw) throw new Error('no_pending_backup');
    var pending = null;
    try { pending = JSON.parse(raw); } catch (_) { pending = null; }
    if (!pending || !pending.id || String(expectedRunId == null ? '' : expectedRunId) !== String(pending.id)) {
      throw new Error('pending_run_mismatch');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(pending.day)) || !pending.backupId) throw new Error('invalid_pending_backup');
    // A hard 360 s kill also strands INTEGRITY_ACTIVE_BACKUP. Clear it ONLY when
    // it belongs to this same run (Phase A id or Phase B pendingId) and started
    // more than 30 minutes ago: no Apps Script execution can still be alive.
    var activeRaw = props.getProperty('INTEGRITY_ACTIVE_BACKUP'), active = null;
    if (activeRaw) {
      try { active = JSON.parse(activeRaw); } catch (_) { active = null; }
      var started = active ? Date.parse(active.startedAt) : NaN;
      if (!active || (String(active.id) !== String(pending.id) && String(active.pendingId) !== String(pending.id)) ||
          !isFinite(started) || new Date().getTime() - started < INTEGRITY_DEAD_EXECUTION_MS) {
        throw new Error('backup_busy');
      }
    }
    var backupSs = SpreadsheetApp.openById(pending.backupId);
    if (backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'verified-' + pending.day)) {
      throw new Error('pending_set_certified; run finalizeNightlyIntegrityJob instead');
    }
    var record = JSON.stringify({ id: String(pending.id), day: String(pending.day),
      abandonedAt: new Date().toISOString(), reason: why, clearedDeadActive: !!activeRaw });
    props.setProperty('INTEGRITY_LAST_ABANDONED_BACKUP', record);
    if (props.getProperty('INTEGRITY_PENDING_BACKUP') !== raw) throw new Error('pending_run_changed');
    props.deleteProperty('INTEGRITY_PENDING_BACKUP');
    if (activeRaw) {
      if (props.getProperty('INTEGRITY_ACTIVE_BACKUP') !== activeRaw) throw new Error('active_run_changed');
      props.deleteProperty('INTEGRITY_ACTIVE_BACKUP');
    }
  } finally { lock.releaseLock(); }
  _integritySendAlert('OUT pending backup ' + pending.day + ' was ABANDONED by an operator (not certified, ' +
    'no sheet deleted). Reason: ' + why);
  return { ok: true, state: 'abandoned', day: String(pending.day), certified: false };
}

/* Read-only helper for the manual-tab (Sheet1 / Copy of Clients) recovery
 * policy. It computes ONLY the facts the code can recompute from a CERTIFIED
 * (v3) or valid v2 set and the current isolated target (_ss()). Operator
 * attestations, roles and source sheet IDs stay null, so a draft can never pass
 * _integrityVerifyManualPolicy unchanged, and nothing is pinned or written.
 * A reviewed commit must fill evidence/roles and pin the canonical digest. */
function draftOutpatientManualPolicy(backupId, day) {
  var backupSs = SpreadsheetApp.openById(backupId), targetSs = _ss();
  var captured = _integrityValidateRestoreSet(backupSs, day, false), meta = _integrityRecoveryMetadata(captured);
  if (targetSs.getId() === backupSs.getId() || targetSs.getId() === meta.sourceSpreadsheetId) {
    throw new Error('Recovery requires an isolated target');
  }
  var unknown = JSON.parse(meta.unclassifiedSources);
  if (!unknown.length) throw new Error('No unclassified sheets; no manual policy needed');
  var manifest = backupSs.getSheetByName(INTEGRITY_SNAPSHOT_PREFIX + 'manifest-' + day).getDataRange().getValues();
  var metadata = captured.filter(function (x) { return x.source === '__RecoveryMetadata'; })[0];
  var evidence = {};
  ['recordPath', 'sha256', 'operator', 'captureStartedAt', 'captureEndedAt', 'beforeInventorySha256',
   'afterInventorySha256', 'nativeCopyId', 'directWritesPaused', 'formulasAbsent', 'nativePropertiesVerified',
   'targetCreatedAt', 'targetInitiallyEmpty', 'targetOwnerOnly'].forEach(function (k) { evidence[k] = null; });
  var tabs = unknown.map(function (name) {
    var item = captured.filter(function (x) { return x.source === name; })[0];
    if (!item || item.absent) throw new Error('Unclassified sheet missing from certified set: ' + name);
    var sh = targetSs.getSheetByName(name);
    return { source: name, sheetId: null, prefix: item.prefix, absent: false, role: null,
      sha256: _integrityFingerprint(item.grid), rows: item.grid.length, columns: item.grid[0].length,
      allocatedRows: sh ? sh.getMaxRows() : null, allocatedColumns: sh ? sh.getMaxColumns() : null };
  });
  return { approved: false, schemaVersion: meta.schemaVersion,
    policy: { version: 1, sourceId: meta.sourceSpreadsheetId, backupId: backupSs.getId(), day: day,
      targetId: targetSs.getId(), manifestSha256: _integrityFingerprint(manifest),
      metadataSha256: _integrityFingerprint(metadata.grid), evidence: evidence, tabs: tabs } };
}

/* ═══════════════════════════════════════════════════════════════════════════
 * Corrupted-rows cleanup (U+FFFD repair pipeline) — ported from the Dashboard
 * app's shipped design (E-Zone-Dashboard PRs #105/#107/#108), reimplemented
 * for THIS backend's architecture.
 *
 * Background: the Dashboard app's server.js had a UTF-8 chunk-split bug
 * (2026-07-27 → 2026-08-31) that replaced split Hebrew characters with U+FFFD
 * ('�'). Outpatient's own read path was never at risk, but corrupted rows
 * arrived HERE through the Dashboard→Outpatient createLead handoff (corrupted
 * lead name/note at arrival) and then spread on conversion/edit into Clients
 * and every sheet that copies a name (Payments.clientName,
 * SessionLog.patientName, stop flags/alerts, …).
 *
 * Pipeline (all five entry points are PUBLIC — run them from the Apps Script
 * editor's Run dropdown — and deliberately NOT reachable through doGet/doPost;
 * a guard test locks that):
 *   1. harvestRevisionSnapshotsNow — exports a spread of this spreadsheet's
 *      own Drive revisions across the corruption window and rebuilds each as
 *      a Sheets file named EZONE-OUT-SNAPSHOT-AUTO-<yyyy-MM-dd> (the OUT
 *      prefix keeps outpatient snapshots disjoint from the Dashboard app's
 *      EZONE-SNAPSHOT-* files). Idempotent; per-revision failure isolation.
 *   2. scanCorruptedRowsNow — DRY RUN, zero writes: scans every target
 *      sheet/column for U+FFFD and logs one proposal per corrupted cell,
 *      classified by the tier system below.
 *   3. writeRepairPlanNow — writes the proposals into the hidden RepairPlan
 *      sheet, everything approved=FALSE, for Sandra to review/edit/approve.
 *   4. applyCorruptedRowRepairsNow — executes ONLY approved=TRUE rows, under
 *      the script lock, re-verifying oldValue before every SINGLE-CELL write
 *      (getRange(...).setValue — NEVER _writeAll, so a concurrent save can
 *      never be clobbered). Every applied/skipped row is audit-logged.
 *   5. deleteAutoSnapshotsNow — trashes EZONE-OUT-SNAPSHOT-AUTO-* only.
 *
 * Repair tiers (priority order; a machine must NEVER guess):
 *   tier 0 — cross-reference: a Clients row's originating Leads row
 *            (fromLead) with a clean name; or a clean row elsewhere sharing a
 *            normalized phone (name columns only).
 *   tier 1 — snapshot: relocate the row in a snapshot by its stable key
 *            (id / sessionId / key), phone fallback for the Clients family;
 *            2+ key hits → ambiguous, NO proposal. The snapshot value must
 *            pass the compatibility guard (surviving non-U+FFFD segments
 *            appear in order, each U+FFFD run stands for 1+ characters,
 *            anchored at both ends). Snapshot columns are mapped by the
 *            snapshot's OWN header row (schemas are append-only, so older
 *            snapshots simply lack trailing columns).
 *   tier 2 — closed value sets (enum columns only, never free text):
 *            exactly ONE legal value compatible with the corrupted cell.
 *   tier 3 — clean-name roster from every live target sheet + every
 *            snapshot: exactly ONE compatible name (name columns only).
 *            Bonus: twin-merge — two same-key rows (live sheet + its family
 *            sheet, e.g. Clients / Clients-removed) corrupted in DIFFERENT
 *            positions whose union reconstructs the full clean string.
 *
 * ⚠️ THERAPIST NAMES (TherapistRates.name, SessionLog.therapist,
 * ExtraSessionRequests.therapist) must stay EXACTLY matched to the
 * therapists app's roster — payout matching is fail-closed on the name.
 * Proposals for those columns carry a loud 'THERAPIST-NAME — verify
 * cross-app' suffix in the plan's source column: verify against the
 * therapists app before approving. Client name columns used in cross-app
 * phone/name matching carry a similar 'CLIENT-NAME' suffix. */

var CORRUPTION_MARK = '�'; // '�'

var REPAIR_PLAN_SHEET = 'RepairPlan';
/* APPEND-ONLY like every header array in this file; the exact order is
 * pinned by test/corrupted-rows-cleanup.test.js. */
var REPAIR_PLAN_HEADERS = ['sheet', 'row', 'column', 'newValue', 'action', 'approved', 'oldValue', 'source'];

/* Minimal hidden append-only audit log (this repo had no AuditLog pattern —
 * introduced here, same design as the Dashboard app's). Rows are appended,
 * never rewritten or deleted. */
var AUDIT_LOG_SHEET = 'AuditLog';
var AUDIT_LOG_HEADERS = ['timestamp', 'action', 'fn', 'rowKey', 'name', 'details'];

/* Snapshot prefixes. EZONE-OUT-SNAPSHOT (not the Dashboard's EZONE-SNAPSHOT)
 * so the two apps' snapshots can never cross: this app's discovery only sees
 * OUT-prefixed files, and its cleanup only trashes OUT-AUTO-prefixed ones. */
var SNAPSHOT_NAME_PREFIX = 'EZONE-OUT-SNAPSHOT';
var AUTO_SNAPSHOT_PREFIX = SNAPSHOT_NAME_PREFIX + '-AUTO-'; // EZONE-OUT-SNAPSHOT-AUTO-

var CORRUPTION_BUG_LIVE_DATE = '2026-07-27';   // Dashboard server.js chunk-split went live
var CORRUPTION_WINDOW_END_DATE = '2026-09-01'; // day after the Dashboard fix deployed (2026-08-31)
var XLSX_EXPORT_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* Loud plan-source suffixes for cross-app-sensitive columns. */
var THERAPIST_NAME_SUFFIX = ' — THERAPIST-NAME — verify cross-app';
var CLIENT_NAME_SUFFIX = ' — CLIENT-NAME — used in cross-app phone/name matching, verify';

/* MIRROR of public/app.js LOCATIONS (the סניף source of truth). The Apps
 * Script runtime cannot import that module, so the list is duplicated here —
 * test/corrupted-rows-cleanup.test.js asserts it deep-equals the frontend
 * literal, exactly like the CLINICAL_TO_BILLING mirror. Keep in sync. */
var CORRUPTION_LOCATIONS = ['רעננה הפרדס', 'רעננה אשר', 'רמות השבים', 'קיסריה גמילה', 'קיסריה עפרוני'];

/* Lead stages as STORED on the Leads sheet (public/app.js writes the Hebrew
 * label via idToHe): the three kanban stages + the legacy alias + לא רלוונטי. */
var CORRUPTION_LEAD_STAGES = ['פרטים אישיים', 'שיחת היכרות', 'תוכנית טיפול', 'הסכם נחתם', 'לא רלוונטי'];

/* Client statuses as stored on Clients.status. */
var CORRUPTION_CLIENT_STATUSES = ['פעיל', 'סיים טיפול', 'לא פעיל'];

function _hasCorruption(v) {
  return typeof v === 'string' ? v.indexOf(CORRUPTION_MARK) >= 0 :
    String(v == null ? '' : v).indexOf(CORRUPTION_MARK) >= 0;
}

/* Phone key for cross-reference matching, per the ecosystem rule: normalize
 * through _recoverPhone (strips separators, 972→0, restores a leading zero
 * Sheets dropped) and accept ONLY a full /^0\d{9}$/ mobile-length match —
 * anything else returns '' and never participates in matching. */
function _corruptionPhoneKey(raw) {
  var p = _recoverPhone(raw);
  return /^0\d{9}$/.test(p) ? p : '';
}

/* The shared compatibility/wildcard rule for every tier: split the corrupted
 * value on runs of U+FFFD and require the surviving segments to appear IN
 * ORDER in the candidate, with each U+FFFD run standing for 1+ characters
 * (a run always replaced at least one original character — a Hebrew char is
 * 2 UTF-8 bytes, so a run may stand for FEWER chars than its length, never
 * zero). Anchored: surviving leading/trailing text must lead/trail the
 * candidate too. This is both tier 1's sanity guard and tiers 2–3's matcher. */
function _corruptionWildcardRegex(corrupted) {
  var parts = String(corrupted).split(/�+/);
  var esc = parts.map(function (s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); });
  return new RegExp('^' + esc.join('[\\s\\S]+') + '$');
}

/* Exactly-one-match helper for the enum and roster tiers: returns
 * {count, value} where value is set only when EXACTLY ONE candidate matches
 * the corrupted value under the wildcard rule. 0 or 2+ → manual. */
function _corruptionMatchOne(corrupted, candidates) {
  var re = _corruptionWildcardRegex(corrupted);
  var hit = '';
  var count = 0;
  for (var i = 0; i < candidates.length; i++) {
    if (re.test(candidates[i])) {
      count++;
      if (count === 1) hit = candidates[i]; else break;
    }
  }
  return { count: count, value: count === 1 ? hit : '' };
}

/* Tier 3 bonus — merge two same-length strings corrupted in DIFFERENT
 * positions: where one has U+FFFD the other must be clean, and where both
 * are clean they must agree. Returns the reconstructed string, or '' when
 * the union cannot fully reconstruct. */
function _corruptionTwinMerge(a, b) {
  a = String(a);
  b = String(b);
  if (a.length === 0 || a.length !== b.length) return '';
  var out = '';
  for (var i = 0; i < a.length; i++) {
    var ca = a.charAt(i);
    var cb = b.charAt(i);
    if (ca === CORRUPTION_MARK && cb === CORRUPTION_MARK) return '';
    if (ca !== CORRUPTION_MARK && cb !== CORRUPTION_MARK && ca !== cb) return '';
    out += (ca === CORRUPTION_MARK) ? cb : ca;
  }
  return out;
}

/* The sheets + columns where free-text / Hebrew-enum values live — the scan
 * targets (Phase 1 enumeration, one entry per sheet holding Hebrew text).
 * Date/number/English-key columns are deliberately absent: U+FFFD cannot
 * appear in them unless the row is damaged beyond a text repair.
 *   headers   — the sheet's positional header array (append-only)
 *   keyCol    — the stable row key tier 1 relocates by ('' = no reliable
 *               key: TherapistRates is keyed by the very column that may be
 *               corrupted, so it repairs from enum/roster only)
 *   family    — sibling sheets rows migrate between (Clients ↔
 *               Clients-removed, Leads ↔ לידים שהוסרו): tier 1 searches the
 *               row's own sheet first, then the family
 *   leadIdCol — Clients-family column referencing the originating lead
 *   textCols  — columns scanned for U+FFFD
 *   phoneCols — columns whose digits feed the phone cross-reference
 *   nameCol   — the sheet's person-name column (lead/phone/roster repairs
 *               propose values only for THIS column)
 *   enumCols  — {column: valueClass} closed-set columns tier 2 may repair;
 *               free-text columns (note/notes/…) are deliberately absent
 *   crossAppCols — {column: suffix} appended to the plan's source for
 *               cross-app-sensitive columns (therapist / client names) */
function _corruptionScanTargets() {
  var clientText = ['name', 'serviceType', 'location', 'status', 'notes', 'source',
    'payerName', 'sessionsPerWeek', 'paymentStatus', 'clinicalTreatmentType', 'assignedTo'];
  var clientEnums = { serviceType: 'billingService', location: 'location', status: 'clientStatus',
    paymentStatus: 'paymentStatus', clinicalTreatmentType: 'clinicalType', assignedTo: 'assignee' };
  var clientPhones = ['phone', 'treatmentContactPhone', 'payerPhone'];
  var clientCross = { name: CLIENT_NAME_SUFFIX };
  var leadText = ['name', 'serviceType', 'location', 'note', 'stage',
    'not_relevant_reason', 'not_relevant_note', 'assignedTo'];
  var leadEnums = { serviceType: 'billingService', location: 'location',
    stage: 'leadStage', assignedTo: 'assignee' };
  var clientsFamily = ['Clients', 'Clients-removed'];
  var leadsFamily = ['Leads', 'לידים שהוסרו'];
  return [
    { sheet: 'Clients',              headers: CLIENTS_HEADERS,         keyCol: 'id',        family: clientsFamily, leadIdCol: 'fromLead', textCols: clientText, phoneCols: clientPhones, nameCol: 'name',        enumCols: clientEnums, crossAppCols: clientCross },
    { sheet: 'Clients-removed',      headers: CLIENTS_REMOVED_HEADERS, keyCol: 'id',        family: clientsFamily, leadIdCol: 'fromLead', textCols: clientText, phoneCols: clientPhones, nameCol: 'name',        enumCols: clientEnums, crossAppCols: clientCross },
    { sheet: 'Leads',                headers: LEADS_HEADERS,           keyCol: 'id',        family: leadsFamily,   leadIdCol: '',         textCols: leadText,   phoneCols: ['phone'],    nameCol: 'name',        enumCols: leadEnums,   crossAppCols: {} },
    { sheet: 'לידים שהוסרו',         headers: REMOVED_LEADS_HEADERS,   keyCol: 'id',        family: leadsFamily,   leadIdCol: '',         textCols: leadText,   phoneCols: ['phone'],    nameCol: 'name',        enumCols: leadEnums,   crossAppCols: {} },
    { sheet: 'Payments',             headers: PAYMENTS_HEADERS,        keyCol: 'id',        family: [],            leadIdCol: '',         textCols: ['clientName', 'status', 'method', 'notes'], phoneCols: [], nameCol: 'clientName', enumCols: { status: 'paymentStatus' }, crossAppCols: {} },
    { sheet: 'ClientCharges',        headers: CHARGES_HEADERS,         keyCol: 'id',        family: [],            leadIdCol: '',         textCols: ['description', 'notes'], phoneCols: [], nameCol: '',         enumCols: {},          crossAppCols: {} },
    { sheet: 'SessionLog',           headers: SESSION_LOG_HEADERS,     keyCol: 'sessionId', family: [],            leadIdCol: '',         textCols: ['patientName', 'therapist', 'clinicalTreatmentType'], phoneCols: ['phone'], nameCol: 'patientName', enumCols: { clinicalTreatmentType: 'clinicalType', therapist: 'therapistName' }, crossAppCols: { therapist: THERAPIST_NAME_SUFFIX, patientName: CLIENT_NAME_SUFFIX } },
    { sheet: THERAPIST_RATES_SHEET,  headers: THERAPIST_RATES_HEADERS, keyCol: '',          family: [],            leadIdCol: '',         textCols: ['name'],   phoneCols: [],           nameCol: 'name',        enumCols: { name: 'therapistName' }, crossAppCols: { name: THERAPIST_NAME_SUFFIX } },
    { sheet: 'StopFlags',            headers: STOP_FLAGS_HEADERS,      keyCol: 'id',        family: [],            leadIdCol: '',         textCols: ['name', 'note', 'reportedBy', 'resolvedBy'], phoneCols: ['phone'], nameCol: 'name', enumCols: {}, crossAppCols: {} },
    { sheet: STOP_ALERTS_SHEET,      headers: STOP_ALERTS_HEADERS,     keyCol: 'id',        family: [],            leadIdCol: '',         textCols: ['clientName', 'createdBy', 'note'], phoneCols: [], nameCol: 'clientName', enumCols: {}, crossAppCols: {} },
    { sheet: 'ExtraSessionRequests', headers: EXTRA_SESSION_HEADERS,   keyCol: 'id',        family: [],            leadIdCol: '',         textCols: ['patientName', 'treatmentType', 'therapist', 'requestedBy', 'note'], phoneCols: ['phone'], nameCol: 'patientName', enumCols: { therapist: 'therapistName' }, crossAppCols: { therapist: THERAPIST_NAME_SUFFIX } },
    { sheet: CONTINUATION_SHEET,     headers: CONTINUATION_HEADERS,    keyCol: 'key',       family: [],            leadIdCol: '',         textCols: ['name', 'house', 'note'], phoneCols: [], nameCol: 'name',   enumCols: {},          crossAppCols: {} },
    { sheet: 'Settings',             headers: SETTINGS_HEADERS,        keyCol: 'key',       family: [],            leadIdCol: '',         textCols: ['value'],  phoneCols: [],           nameCol: '',            enumCols: {},          crossAppCols: {} }
  ];
}

/* Read a target sheet's data rows WITH their 1-based sheet row numbers.
 * getSheetByName only — the scanner must not even create a sheet. Fully-empty
 * rows are skipped (mirrors _readAll) but row numbers stay true. Values are
 * kept RAW (no date formatting, no phone recovery) so oldValue in the plan is
 * exactly what the cell holds. Returns null when the sheet is absent. */
function _corruptionReadRows(target) {
  var sh = _ss().getSheetByName(target.sheet);
  if (!sh) return null;
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var values = sh.getRange(2, 1, lastRow - 1, target.headers.length).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var hasContent = false;
    for (var j = 0; j < row.length; j++) {
      if (row[j] !== '' && row[j] !== null) { hasContent = true; break; }
    }
    if (!hasContent) continue;
    var obj = {};
    for (var c = 0; c < target.headers.length; c++) obj[target.headers[c]] = row[c];
    rows.push({ rowNumber: i + 2, obj: obj });
  }
  return rows;
}

/* Locate snapshot spreadsheets: every Drive spreadsheet whose name starts
 * with EZONE-OUT-SNAPSHOT, READ-ONLY (opened, never written). Priority order
 * is OLDEST content first — a name ending in an encoded yyyy-MM-dd date (the
 * harvested AUTO files) sorts by THAT date (all harvested files are CREATED
 * at harvest time, so lastUpdated says nothing about content age); a
 * snapshot without an encoded date (a manual copy) keeps lastUpdated as its
 * key. Fail-soft everywhere: no Drive access / no snapshot just shrinks the
 * list (tiers 2–3 run regardless). The live spreadsheet itself is excluded
 * even if renamed to match the prefix. */
function _corruptionSnapshots() {
  var found = [];
  var seen = {};
  var activeId = '';
  try { activeId = _ss().getId(); } catch (_) { /* fake env */ }
  var collect = function (iter) {
    while (iter && iter.hasNext()) {
      var f = iter.next();
      var name = String(f.getName());
      if (name.indexOf(SNAPSHOT_NAME_PREFIX) !== 0) continue;
      var id = String(f.getId());
      if (seen[id] || id === activeId) continue;
      seen[id] = true;
      var updated = 0;
      try { updated = f.getLastUpdated().getTime(); } catch (_) { /* keep 0 → highest priority */ }
      var encoded = name.match(/(\d{4}-\d{2}-\d{2})$/);
      var encodedMs = encoded ? Date.parse(encoded[1]) : NaN;
      found.push({ id: id, name: name, sortKey: isNaN(encodedMs) ? updated : encodedMs });
    }
  };
  try {
    collect(DriveApp.searchFiles('title contains "' + SNAPSHOT_NAME_PREFIX + '"'));
  } catch (e) {
    try { collect(DriveApp.getFilesByName(SNAPSHOT_NAME_PREFIX)); } catch (_) { /* no Drive at all */ }
  }
  found.sort(function (a, b) { return a.sortKey - b.sortKey; });
  var out = [];
  found.forEach(function (f) {
    try {
      out.push({ name: f.name, ss: SpreadsheetApp.openById(f.id) });
    } catch (e) {
      Logger.log('snapshot "' + f.name + '" could not be opened as a spreadsheet — skipped (' + e + ')');
    }
  });
  return out;
}

/* Read one snapshot sheet's data rows keyed by ITS OWN header row — the
 * column-position tolerance: every schema here is append-only, so mapping by
 * the snapshot's headers lines each logical column up with today's name, and
 * a column the snapshot lacks simply reads as undefined. READ-ONLY. Returns
 * null when the sheet is absent. */
function _corruptionSnapshotRows(ss, sheetName) {
  var sh = null;
  try { sh = ss.getSheetByName(sheetName); } catch (_) { sh = null; }
  if (!sh) return null;
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];
  var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h); });
  var values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  var rows = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var hasContent = false;
    for (var j = 0; j < row.length; j++) {
      if (row[j] !== '' && row[j] !== null) { hasContent = true; break; }
    }
    if (!hasContent) continue;
    var obj = {};
    for (var h = 0; h < headers.length; h++) {
      if (headers[h] !== '') obj[headers[h]] = row[h];
    }
    rows.push({ rowNumber: i + 2, obj: obj });
  }
  return rows;
}

/* Index one snapshot for matching: per target sheet, rows by stable key and
 * (Clients family) by normalized phone; plus every clean person name for the
 * roster tier. */
function _corruptionSnapshotIndex(snap, targets) {
  var idx = { name: snap.name, bySheet: {}, names: [], namesSeen: {} };
  var addName = function (v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '' || _hasCorruption(s) || idx.namesSeen[s]) return;
    idx.namesSeen[s] = true;
    idx.names.push(s);
  };
  targets.forEach(function (t) {
    var rows = _corruptionSnapshotRows(snap.ss, t.sheet);
    if (!rows) return;
    var byKey = {};
    var byPhone = {};
    rows.forEach(function (r) {
      if (t.nameCol) addName(r.obj[t.nameCol]);
      if (t.keyCol) {
        var key = String(r.obj[t.keyCol] == null ? '' : r.obj[t.keyCol]).trim();
        if (key) {
          if (!byKey[key]) byKey[key] = [];
          byKey[key].push(r);
        }
      }
      (t.phoneCols || []).forEach(function (pc) {
        var pk = _corruptionPhoneKey(r.obj[pc]);
        if (!pk) return;
        if (!byPhone[pk]) byPhone[pk] = [];
        byPhone[pk].push(r);
      });
    });
    idx.bySheet[t.sheet] = { byKey: byKey, byPhone: byPhone };
  });
  return idx;
}

/* Find THE snapshot row for a live row: by the sheet's stable key first (own
 * sheet, then the family sheets — a row may have moved, e.g. Clients →
 * Clients-removed), then by normalized phone as the fallback (Clients family
 * only — the ecosystem phone rule). 2+ candidates in whichever pool answered
 * → ambiguous: {row:null, why} and NO proposal — a machine must not guess. */
function _corruptionSnapshotMatchRow(idx, t, rowObj) {
  if (!t.keyCol) return { row: null, why: '' };
  var order = [t.sheet].concat((t.family || []).filter(function (nm) { return nm !== t.sheet; }));
  var key = String(rowObj[t.keyCol] == null ? '' : rowObj[t.keyCol]).trim();
  var i, pool;
  if (key) {
    for (i = 0; i < order.length; i++) {
      pool = idx.bySheet[order[i]];
      if (!pool || !pool.byKey[key]) continue;
      if (pool.byKey[key].length === 1) return { row: pool.byKey[key][0], sheet: order[i], why: '' };
      return { row: null, sheet: '', why: pool.byKey[key].length + ' rows in ' + order[i] +
        ' share ' + t.keyCol + ' ' + key + ' — ambiguous, no proposal' };
    }
  }
  // Phone fallback: exactly one snapshot row sharing any of the live row's
  // normalized phones (only sheets that carry phone columns index byPhone).
  var phones = [];
  (t.phoneCols || []).forEach(function (pc) {
    var pk = _corruptionPhoneKey(rowObj[pc]);
    if (pk && phones.indexOf(pk) === -1) phones.push(pk);
  });
  if (!phones.length) return { row: null, sheet: '', why: '' };
  for (i = 0; i < order.length; i++) {
    pool = idx.bySheet[order[i]];
    if (!pool) continue;
    var hits = [];
    var seenRow = {};
    phones.forEach(function (pk) {
      (pool.byPhone[pk] || []).forEach(function (r) {
        if (!seenRow[r.rowNumber]) { seenRow[r.rowNumber] = true; hits.push(r); }
      });
    });
    if (hits.length === 1) return { row: hits[0], sheet: order[i], why: '' };
    if (hits.length > 1) {
      return { row: null, sheet: '', why: hits.length + ' rows in ' + order[i] +
        ' share the phone — ambiguous, no proposal' };
    }
  }
  return { row: null, sheet: '', why: '' };
}

/* Tier 1 for one corrupted cell: walk the snapshots in priority order; the
 * first matched row whose value in the SAME LOGICAL COLUMN is clean and
 * passes the compatibility guard wins. A clean-but-incompatible value sets
 * mismatch=true — the caller classifies 'snapshot mismatch — manual' and
 * does NOT fall through to enum/roster (the value visibly changed after the
 * snapshot; guessing from weaker sources would be worse, not better). */
function _corruptionSnapshotProposal(snapIndexes, t, r, col) {
  var res = { newValue: '', source: '', mismatch: false, notes: [] };
  var corrupted = String(r.obj[col]);
  for (var i = 0; i < snapIndexes.length; i++) {
    var idx = snapIndexes[i];
    var m = _corruptionSnapshotMatchRow(idx, t, r.obj);
    if (!m.row) {
      if (m.why) res.notes.push(idx.name + ': ' + m.why);
      continue;
    }
    var v = m.row.obj[col];
    if (v === undefined || v === null || v === '') continue; // snapshot lacks the column/value
    var sv = String(v);
    if (_hasCorruption(sv)) continue; // snapshot row corrupted too (post-bug revision)
    if (_corruptionWildcardRegex(corrupted).test(sv)) {
      res.newValue = sv;
      res.source = idx.name + ' ' + m.sheet + ' row ' + m.row.rowNumber;
      return res;
    }
    res.mismatch = true;
    res.notes.push(idx.name + ': snapshot value "' + sv + '" is incompatible with the corrupted cell');
  }
  return res;
}

/* Tier 2 legal-value pools, keyed by the valueClass names used in
 * _corruptionScanTargets' enumCols. Seeded from the in-code closed sets
 * (billing/clinical maps, statuses, stages, locations, therapist rate maps)
 * and extended with every clean value observed in the live enum columns
 * themselves — that is where free-but-closed sets like assignedTo get their
 * values. */
function _corruptionEnumSets(bySheet, targets) {
  var sets = { billingService: {}, clinicalType: {}, clientStatus: {}, paymentStatus: {},
    leadStage: {}, location: {}, assignee: {}, therapistName: {} };
  Object.keys(BILLING_PRICES).forEach(function (k) { sets.billingService[k] = true; });
  sets.billingService[DAY_CENTER_BILLING] = true;
  Object.keys(CLINICAL_TO_BILLING).forEach(function (k) { sets.clinicalType[k] = true; });
  CORRUPTION_CLIENT_STATUSES.forEach(function (k) { sets.clientStatus[k] = true; });
  Object.keys(DEBT_PAYMENT_STATUS_ALIASES).forEach(function (k) { sets.paymentStatus[k] = true; });
  CORRUPTION_LEAD_STAGES.forEach(function (k) { sets.leadStage[k] = true; });
  CORRUPTION_LOCATIONS.forEach(function (k) { sets.location[k] = true; });
  Object.keys(THERAPIST_FLAT_RATES).forEach(function (k) { sets.therapistName[k] = true; });
  Object.keys(PSYCHIATRIST_RATES).forEach(function (k) { sets.therapistName[k] = true; });
  targets.forEach(function (t) {
    var entry = bySheet[t.sheet];
    if (!entry || !entry.rows) return;
    Object.keys(t.enumCols || {}).forEach(function (col) {
      var cls = t.enumCols[col];
      if (!sets[cls]) sets[cls] = {};
      entry.rows.forEach(function (r) {
        var v = String(r.obj[col] == null ? '' : r.obj[col]).trim();
        if (v !== '' && !_hasCorruption(v)) sets[cls][v] = true;
      });
    });
  });
  var out = {};
  Object.keys(sets).forEach(function (cls) { out[cls] = Object.keys(sets[cls]); });
  return out;
}

/* Tier 3 roster: every clean person name from every live target sheet's
 * nameCol plus every snapshot's names. */
function _corruptionRoster(bySheet, targets, snapIndexes) {
  var seen = {};
  var names = [];
  var add = function (v) {
    var s = String(v == null ? '' : v).trim();
    if (s === '' || _hasCorruption(s) || seen[s]) return;
    seen[s] = true;
    names.push(s);
  };
  targets.forEach(function (t) {
    var entry = bySheet[t.sheet];
    if (!entry || !entry.rows || !t.nameCol) return;
    entry.rows.forEach(function (r) { add(r.obj[t.nameCol]); });
  });
  snapIndexes.forEach(function (idx) { idx.names.forEach(add); });
  return names;
}

/* The shared scan engine behind scanCorruptedRowsNow / writeRepairPlanNow.
 * READ-ONLY (snapshots included — opened and read, never written). Returns:
 *   cells    — [{sheet,row,column,value,proposal,source,newValue,note}] one
 *              per corrupted cell; proposal ∈ 'repair from lead' | 'repair
 *              from phone match' | 'repair from snapshot' | 'repair from
 *              enum' | 'repair from roster' | 'repair from twin-merge' |
 *              'snapshot mismatch — manual' | 'no source — manual'
 *   snapshots— snapshot names in priority order ([] when none — tiers 2–3
 *              still ran)
 *   summary  — counts, incl. per-proposal breakdown */
function _corruptionScan() {
  var targets = _corruptionScanTargets();
  var bySheet = {};
  targets.forEach(function (t) { bySheet[t.sheet] = { target: t, rows: _corruptionReadRows(t) }; });

  // Cross-reference sources (tier 0).
  // (a) Leads-family rows by lead id — clean name + phone; first clean hit wins.
  // (b) normalized phone → clean name, from EVERY live target row.
  var leadById = {};
  var phoneToName = {};
  targets.forEach(function (t) {
    var entry = bySheet[t.sheet];
    if (!entry || !entry.rows) return;
    var isLeadsFamily = (t.sheet === 'Leads' || t.sheet === 'לידים שהוסרו');
    entry.rows.forEach(function (r) {
      var nm = t.nameCol ? String(r.obj[t.nameCol] == null ? '' : r.obj[t.nameCol]) : '';
      var cleanName = nm !== '' && !_hasCorruption(nm);
      if (isLeadsFamily) {
        var id = String(r.obj.id == null ? '' : r.obj.id).trim();
        if (id && !leadById[id]) leadById[id] = { name: nm, cleanName: cleanName, phone: r.obj.phone };
      }
      if (cleanName) {
        (t.phoneCols || []).forEach(function (pc) {
          var key = _corruptionPhoneKey(r.obj[pc]);
          if (key && !phoneToName[key]) phoneToName[key] = nm;
        });
      }
    });
  });

  // (c) same-key rows across a sheet family (Clients ↔ Clients-removed,
  // Leads ↔ removed leads) — the twin pool for the twin-merge bonus.
  var familyByKey = {};
  targets.forEach(function (t) {
    if (!t.keyCol || !t.family || !t.family.length) return;
    var famName = t.family.join('|');
    if (!familyByKey[famName]) familyByKey[famName] = {};
    var entry = bySheet[t.sheet];
    if (!entry || !entry.rows) return;
    entry.rows.forEach(function (r) {
      var key = String(r.obj[t.keyCol] == null ? '' : r.obj[t.keyCol]).trim();
      if (!key) return;
      if (!familyByKey[famName][key]) familyByKey[famName][key] = [];
      familyByKey[famName][key].push({ sheet: t.sheet, row: r });
    });
  });

  // Tier 1–3 sources, computed once for the whole scan. All READ-ONLY.
  var snapshots = _corruptionSnapshots();
  var snapIndexes = snapshots.map(function (s) { return _corruptionSnapshotIndex(s, targets); });
  var enumSets = _corruptionEnumSets(bySheet, targets);
  var roster = _corruptionRoster(bySheet, targets, snapIndexes);
  var addNote = function (finding, note) {
    finding.note = finding.note ? finding.note + '; ' + note : note;
  };

  var cells = [];
  targets.forEach(function (t) {
    var entry = bySheet[t.sheet];
    if (!entry.rows) return; // sheet absent — nothing to scan
    var famName = (t.family && t.family.length) ? t.family.join('|') : '';
    entry.rows.forEach(function (r) {
      t.textCols.forEach(function (col) {
        var v = r.obj[col];
        if (!_hasCorruption(v)) return;
        var finding = { sheet: t.sheet, row: r.rowNumber, column: col,
          value: String(v), proposal: 'no source — manual', source: '', newValue: '', note: '' };
        var manual = function () { return finding.proposal === 'no source — manual'; };

        // Tier 0a — the originating Leads-family row (Clients family only),
        // name column only. (A corrupted lead can never propose itself: its
        // own name fails the clean check.)
        var leadId = t.leadIdCol ? String(r.obj[t.leadIdCol] == null ? '' : r.obj[t.leadIdCol]).trim() : '';
        if (manual() && col === t.nameCol && leadId &&
            leadById[leadId] && leadById[leadId].cleanName) {
          finding.proposal = 'repair from lead';
          finding.source = 'lead ' + leadId;
          finding.newValue = leadById[leadId].name;
        }
        // Tier 0b — a clean row elsewhere sharing this row's phone — name only.
        if (manual() && col === t.nameCol) {
          var phones = [];
          (t.phoneCols || []).forEach(function (pc) {
            var key = _corruptionPhoneKey(r.obj[pc]);
            if (key && phones.indexOf(key) === -1) phones.push(key);
          });
          if (phones.length === 0 && leadId && leadById[leadId]) {
            var lk = _corruptionPhoneKey(leadById[leadId].phone);
            if (lk) phones.push(lk);
          }
          for (var p = 0; p < phones.length; p++) {
            var candidate = phoneToName[phones[p]];
            if (candidate && !_hasCorruption(candidate) && candidate !== String(v)) {
              finding.proposal = 'repair from phone match';
              finding.source = 'phone ' + phones[p];
              finding.newValue = candidate;
              break;
            }
          }
        }
        // Tier 1 — snapshot (all text columns, notes included).
        if (manual() && snapIndexes.length > 0 && t.keyCol) {
          var sp = _corruptionSnapshotProposal(snapIndexes, t, r, col);
          if (sp.notes.length > 0) addNote(finding, sp.notes.join('; '));
          if (sp.newValue) {
            finding.proposal = 'repair from snapshot';
            finding.source = sp.source;
            finding.newValue = sp.newValue;
          } else if (sp.mismatch) {
            // A clean snapshot value exists but fails the compatibility
            // guard: the live value was edited after the snapshot. Manual —
            // and the weaker tiers must not have a go either.
            finding.proposal = 'snapshot mismatch — manual';
          }
        }
        // Tier 2 — closed value sets (enum columns only, never free text).
        if (manual() && t.enumCols && t.enumCols[col] && enumSets[t.enumCols[col]]) {
          var em = _corruptionMatchOne(String(v), enumSets[t.enumCols[col]]);
          if (em.count === 1) {
            finding.proposal = 'repair from enum';
            finding.source = t.enumCols[col] + ' value set';
            finding.newValue = em.value;
          } else if (em.count > 1) {
            addNote(finding, em.count + ' legal ' + t.enumCols[col] + ' values match — manual');
          }
        }
        // Tier 3 — name roster (name columns only, never free text).
        if (manual() && col === t.nameCol) {
          var rm = _corruptionMatchOne(String(v), roster);
          if (rm.count === 1) {
            finding.proposal = 'repair from roster';
            finding.source = 'name roster (' + roster.length + ' names)';
            finding.newValue = rm.value;
          } else if (rm.count > 1) {
            addNote(finding, rm.count + ' roster names match — manual');
          }
        }
        // Tier 3 bonus — twin-merge: another row for the SAME key (own sheet
        // or its family sheet) corrupted in DIFFERENT positions whose union
        // reconstructs the full clean string.
        if (manual() && famName && t.keyCol) {
          var key = String(r.obj[t.keyCol] == null ? '' : r.obj[t.keyCol]).trim();
          var group = key ? (familyByKey[famName][key] || []) : [];
          for (var g = 0; g < group.length; g++) {
            var tw = group[g];
            if (tw.sheet === t.sheet && tw.row.rowNumber === r.rowNumber) continue;
            var tv = tw.row.obj[col];
            if (tv === undefined || tv === null || !_hasCorruption(tv)) continue;
            var merged = _corruptionTwinMerge(String(v), String(tv));
            if (merged !== '') {
              finding.proposal = 'repair from twin-merge';
              finding.source = tw.sheet + ' row ' + tw.row.rowNumber + ' (same ' + t.keyCol + ')';
              finding.newValue = merged;
              break;
            }
          }
        }
        // Cross-app-sensitive columns: make the risk impossible to miss in
        // the plan review, whatever tier proposed the value.
        if (t.crossAppCols && t.crossAppCols[col]) {
          finding.source = (finding.source || finding.proposal) + t.crossAppCols[col];
        }
        cells.push(finding);
      });
    });
  });

  var byProposal = {};
  cells.forEach(function (c) { byProposal[c.proposal] = (byProposal[c.proposal] || 0) + 1; });

  return {
    cells: cells,
    snapshots: snapshots.map(function (s) { return s.name; }),
    summary: { corruptedCells: cells.length, byProposal: byProposal }
  };
}

/* One Logger line describing snapshot availability — shared by both public
 * scan/plan entry points so the log always states whether tier 1 ran. */
function _logSnapshotStatus(res) {
  if (res.snapshots.length === 0) {
    Logger.log('NO SNAPSHOT FOUND — no spreadsheet named "' + SNAPSHOT_NAME_PREFIX +
      '*" is visible in Drive, so tier 1 (snapshot repair) was skipped; the enum and roster tiers still ran. ' +
      'Run harvestRevisionSnapshotsNow first (or File → Version history → pick a pre-' +
      CORRUPTION_BUG_LIVE_DATE + ' version → Make a copy named ' + SNAPSHOT_NAME_PREFIX + '), then re-run.');
  } else {
    Logger.log('Snapshot(s) used for tier 1, in priority order (oldest content first): ' +
      res.snapshots.join(', ') + '. Snapshots are read-only — never written.');
  }
}

/* DRY RUN — run from the Apps Script editor (Run dropdown). READ-ONLY
 * (getSheetByName only; cannot even create a sheet): scans every target
 * sheet/column for U+FFFD and Logger.logs each hit with its PROPOSED action
 * and source. NOTHING is written; use writeRepairPlanNow to turn these
 * proposals into the reviewable RepairPlan sheet. */
function scanCorruptedRowsNow() {
  var res = _corruptionScan();
  _logSnapshotStatus(res);
  res.cells.forEach(function (c) {
    Logger.log('CORRUPTED ' + c.sheet + ' row ' + c.row + ' [' + c.column + '] "' + c.value + '" → ' +
      c.proposal + (c.newValue ? ' ("' + c.newValue + '" from ' + c.source + ')' : '') +
      (c.note ? ' [' + c.note + ']' : ''));
  });
  Logger.log('scanCorruptedRowsNow: ' + res.summary.corruptedCells + ' corrupted cell(s). By tier: ' +
    JSON.stringify(res.summary.byProposal) + '. NO WRITES performed.');
  return res;
}

/* Ensure the hidden RepairPlan sheet exists with text-formatted value
 * columns (so 'FALSE', dates-as-text and leading zeros survive as typed). */
function _repairPlanSheet() {
  var sh = _ensureSheet(REPAIR_PLAN_SHEET, REPAIR_PLAN_HEADERS);
  try { if (!sh.isSheetHidden()) sh.hideSheet(); } catch (_) { /* no-op */ }
  var maxRows = sh.getMaxRows();
  if (maxRows > 1) {
    ['newValue', 'approved', 'oldValue'].forEach(function (colName) {
      var c = REPAIR_PLAN_HEADERS.indexOf(colName) + 1;
      try { sh.getRange(2, c, maxRows - 1, 1).setNumberFormat('@'); } catch (_) { /* no-op */ }
    });
  }
  return sh;
}

/* Populate the hidden RepairPlan sheet from the scan, every row with
 * approved=FALSE — Sandra reviews, edits newValue where the scan found no
 * source, and flips approved to TRUE per row she wants executed. FULL
 * REWRITE on each run (write-then-trim), so re-running RESETS approvals —
 * run it once, review, apply. Writes ONLY to RepairPlan. */
function writeRepairPlanNow() {
  var res = _corruptionScan();
  _logSnapshotStatus(res);
  var sh = _repairPlanSheet();
  var planRows = res.cells.map(function (c) {
    var obj = { sheet: c.sheet, row: c.row, column: c.column, newValue: c.newValue,
      action: 'repair', approved: 'FALSE', oldValue: c.value,
      source: c.proposal + (c.source ? ' — ' + c.source : '') + (c.note ? ' [' + c.note + ']' : '') };
    return REPAIR_PLAN_HEADERS.map(function (h) { return obj[h] == null ? '' : obj[h]; });
  });
  var lastRow = sh.getLastRow();
  if (planRows.length > 0) {
    sh.getRange(2, 1, planRows.length, REPAIR_PLAN_HEADERS.length).setValues(planRows);
  }
  if (lastRow > planRows.length + 1) {
    sh.getRange(planRows.length + 2, 1, lastRow - planRows.length - 1, REPAIR_PLAN_HEADERS.length).clearContent();
  }
  Logger.log('writeRepairPlanNow: wrote ' + planRows.length + ' plan row(s), ALL approved=FALSE. ' +
    'Unhide + review the RepairPlan sheet, fill any blank newValue, flip approved to TRUE per row, ' +
    'then run applyCorruptedRowRepairsNow. Rows whose source carries a THERAPIST-NAME suffix must be ' +
    'verified byte-exact against the therapists app roster before approving.');
  return planRows.length;
}

/* Append one event row to the hidden AuditLog sheet. FAIL-SOFT by hard
 * contract (locked by test): audit logging must NEVER break or fail the main
 * operation — every failure is swallowed. `details` may be an object (JSON-
 * stringified) or a ready string. */
function logAudit_(action, fn, rowKey, name, details) {
  try {
    var sh = _ensureSheet(AUDIT_LOG_SHEET, AUDIT_LOG_HEADERS);
    try { if (!sh.isSheetHidden()) sh.hideSheet(); } catch (_) { /* no-op */ }
    var row = [
      new Date().toISOString(),
      String(action == null ? '' : action),
      String(fn == null ? '' : fn),
      String(rowKey == null ? '' : rowKey),
      String(name == null ? '' : name),
      typeof details === 'string' ? details : JSON.stringify(details || {})
    ];
    sh.getRange(sh.getLastRow() + 1, 1, 1, AUDIT_LOG_HEADERS.length).setValues([row]);
  } catch (err) {
    try { Logger.log('audit log skipped: ' + err); } catch (_) { /* no-op */ }
  }
}

/* Execute ONLY the approved=TRUE rows of RepairPlan, under the script lock.
 * Per row: re-verify the target cell still holds EXACTLY oldValue AND that
 * it is still corrupted; then write newValue to that SINGLE cell
 * (getRange(row, col).setValue — never _writeAll, never a bulk setValues, so
 * concurrent saves are never clobbered). Any mismatch (drift), unknown
 * sheet/column, or blank/corrupted newValue → SKIP + log, touch nothing.
 * Every applied repair is audit-logged (fail-soft). */
function applyCorruptedRowRepairsNow() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    Logger.log('applyCorruptedRowRepairsNow: could not acquire the script lock — try again.');
    return { ok: false, error: 'busy', applied: 0, skipped: 0 };
  }
  try {
    if (PropertiesService.getScriptProperties().getProperty('OUTPATIENT_RECOVERY_HOLD')) throw new Error('recovery_pending');
    var ss = _ss();
    var planSh = ss.getSheetByName(REPAIR_PLAN_SHEET);
    if (!planSh) {
      Logger.log('applyCorruptedRowRepairsNow: no RepairPlan sheet — run writeRepairPlanNow first.');
      return { ok: true, applied: 0, skipped: 0 };
    }
    var lastRow = planSh.getLastRow();
    if (lastRow < 2) {
      Logger.log('applyCorruptedRowRepairsNow: RepairPlan is empty.');
      return { ok: true, applied: 0, skipped: 0 };
    }
    var values = planSh.getRange(2, 1, lastRow - 1, REPAIR_PLAN_HEADERS.length).getValues();
    var plan = values.map(function (row) {
      var obj = {};
      for (var j = 0; j < REPAIR_PLAN_HEADERS.length; j++) obj[REPAIR_PLAN_HEADERS[j]] = row[j];
      return obj;
    }).filter(function (p) {
      // approved=FALSE (and anything that isn't literally TRUE) is skipped.
      return String(p.approved).toUpperCase() === 'TRUE';
    });

    var targetsBySheet = {};
    _corruptionScanTargets().forEach(function (t) { targetsBySheet[t.sheet] = t; });

    var applied = 0, skipped = 0;
    var skip = function (p, why) {
      skipped++;
      Logger.log('SKIP ' + p.action + ' ' + p.sheet + ' row ' + p.row + ' [' + p.column + ']: ' + why);
    };

    plan.forEach(function (p) {
      if (String(p.action) !== 'repair') return skip(p, 'unknown action "' + p.action + '"');
      var target = targetsBySheet[String(p.sheet)];
      if (!target) return skip(p, 'unknown sheet');
      var colIdx = target.headers.indexOf(String(p.column));
      if (colIdx < 0) return skip(p, 'unknown column');
      var rowNum = Number(p.row);
      if (!isFinite(rowNum) || rowNum < 2) return skip(p, 'bad row number');
      var newValue = String(p.newValue == null ? '' : p.newValue);
      if (newValue === '' || _hasCorruption(newValue)) {
        return skip(p, 'newValue blank or corrupted — fill it in before approving');
      }
      var sh = ss.getSheetByName(target.sheet);
      if (!sh) return skip(p, 'sheet missing');
      var cell = sh.getRange(rowNum, colIdx + 1, 1, 1);
      var current = String(cell.getValue());
      // Drift guard: the cell must still hold exactly the corrupted value the
      // plan recorded. Any drift (row moved, already repaired, edited since)
      // skips — the plan row number is a hint, never an authority.
      if (current !== String(p.oldValue) || !_hasCorruption(current)) {
        return skip(p, 'cell no longer holds the expected corrupted value (row drift or already repaired)');
      }
      if (target.sheet === 'Clients') _finGuard([sh.getRange(rowNum, 1).getValue()]);
      if (target.sheet === 'Payments' || target.sheet === 'ClientCharges') {
        var ownerCol = target.headers.indexOf('clientId');
        if (ownerCol >= 0) _finGuard([sh.getRange(rowNum, ownerCol + 1).getValue(),
          target.sheet === 'Payments' ? _finPaymentOwner(sh.getRange(rowNum, 1).getValue()) : '']);
      }
      cell.setValue(newValue); // SINGLE-CELL write — never _writeAll
      // who/when: a Clients cell repair is a row write — stamp WHEN (no
      // session user: this runs from the editor, not through the proxy).
      if (target.sheet === 'Clients') _stampClientRowAt(sh, rowNum, '');
      applied++;
      logAudit_('corruption_repair', 'applyCorruptedRowRepairsNow', target.sheet + '!' + rowNum, newValue,
        { sheet: target.sheet, row: rowNum, column: String(p.column), oldValue: current, newValue: newValue });
    });

    Logger.log('applyCorruptedRowRepairsNow: ' + applied + ' repair(s) applied, ' + skipped +
      ' skipped. Approved rows only; see the hidden AuditLog sheet for the trail.');
    return { ok: true, applied: applied, skipped: skipped };
  } finally {
    try { lock.releaseLock(); } catch (_) { /* no-op */ }
  }
}

/* ---- Automated revision harvesting (feeds tier 1 with many snapshots) ----
 *
 * A single pre-bug snapshot covers only rows created before 2026-07-27, but
 * corruption arrived throughout 2026-07-27 → 2026-08-31 — each row's LAST
 * CLEAN value lives in a different revision. harvestRevisionSnapshotsNow
 * lists THIS spreadsheet's Drive revisions, picks a spread across the
 * corruption window, exports each as xlsx, and rebuilds each as a real
 * Google Sheet named EZONE-OUT-SNAPSHOT-AUTO-<yyyy-MM-dd> — exactly what
 * _corruptionSnapshots' prefix discovery consumes (ordered by the encoded
 * date). deleteAutoSnapshotsNow cleans them up afterwards, never touching a
 * manual EZONE-OUT-SNAPSHOT copy. */

/* Normalize Drive revision metadata across API shapes (v3: revisions[] with
 * modifiedTime; v2: items[] with modifiedDate) into {id, modified(ms),
 * exportLinks}, ascending by modified. Undatable entries are dropped. */
function _normalizeRevisions(rawList) {
  var out = [];
  (rawList || []).forEach(function (r) {
    if (!r) return;
    var modified = Date.parse(r.modifiedTime || r.modifiedDate || '');
    var id = String(r.id == null ? '' : r.id);
    if (!id || isNaN(modified)) return;
    out.push({ id: id, modified: modified, exportLinks: r.exportLinks || null });
  });
  out.sort(function (a, b) { return a.modified - b.modified; });
  return out;
}

/* List ALL revisions of a file. Advanced Drive service first (v2/v3 shapes
 * both handled, fields:* so exportLinks come along); UrlFetchApp against the
 * Drive v3 REST API with the script's own OAuth token as the fallback. */
function _listSpreadsheetRevisions(fileId) {
  var raw = [];
  var pageToken = null;
  try {
    if (typeof Drive !== 'undefined' && Drive.Revisions && Drive.Revisions.list) {
      do {
        var args = { fields: '*', pageSize: 200 };
        if (pageToken) args.pageToken = pageToken;
        var resp = Drive.Revisions.list(fileId, args);
        raw = raw.concat(resp.revisions || resp.items || []);
        pageToken = resp.nextPageToken || null;
      } while (pageToken);
      return _normalizeRevisions(raw);
    }
    Logger.log('Drive advanced service not enabled — falling back to the REST API');
  } catch (e) {
    Logger.log('advanced Drive revision listing failed (' + e + ') — falling back to the REST API');
  }
  raw = [];
  pageToken = null;
  do {
    var url = 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(fileId) +
      '/revisions?fields=*&pageSize=200';
    if (pageToken) url += '&pageToken=' + encodeURIComponent(pageToken);
    var restResp = UrlFetchApp.fetch(url, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (restResp.getResponseCode() !== 200) {
      throw new Error('revision list failed: HTTP ' + restResp.getResponseCode());
    }
    var body = JSON.parse(restResp.getContentText());
    raw = raw.concat(body.revisions || []);
    pageToken = body.nextPageToken || null;
  } while (pageToken);
  return _normalizeRevisions(raw);
}

/* Pick which revisions to harvest. PURE (no services) so it is directly
 * testable. Selection: the newest revision strictly BEFORE the bug went
 * live (the clean baseline), plus the latest revision inside each ~6-day
 * bucket across the corruption window, plus the newest pre-fix revision —
 * deduped by revision id and then by calendar day (latest per day wins,
 * since the harvested file name encodes only the date), capped at `cap` by
 * evenly thinning the middle while always keeping the first and last.
 * Revisions may be sparse (Google consolidates old ones): empty buckets are
 * simply skipped — take what exists. Returns [{id, modified, exportLinks,
 * dateLabel}] ascending; dateLabel is the UTC yyyy-MM-dd used in the name. */
function _selectHarvestRevisions(revisions, opts) {
  opts = opts || {};
  var bugLive = Date.parse((opts.bugLive || CORRUPTION_BUG_LIVE_DATE) + 'T00:00:00Z');
  var windowEnd = Date.parse((opts.windowEnd || CORRUPTION_WINDOW_END_DATE) + 'T00:00:00Z');
  var stepMs = (opts.stepDays || 6) * 24 * 60 * 60 * 1000;
  var cap = opts.cap || 10;

  var sorted = (revisions || []).slice().sort(function (a, b) { return a.modified - b.modified; });
  var pickedIds = {};
  var picked = [];
  var add = function (rev) {
    if (!rev || pickedIds[rev.id]) return;
    pickedIds[rev.id] = true;
    picked.push(rev);
  };

  var baseline = null;
  sorted.forEach(function (r) { if (r.modified < bugLive) baseline = r; });
  add(baseline);
  for (var start = bugLive; start < windowEnd; start += stepMs) {
    var end = Math.min(start + stepMs, windowEnd);
    var inBucket = null;
    sorted.forEach(function (r) { if (r.modified >= start && r.modified < end) inBucket = r; });
    add(inBucket);
  }
  var preFix = null;
  sorted.forEach(function (r) { if (r.modified < windowEnd) preFix = r; });
  add(preFix);

  picked.sort(function (a, b) { return a.modified - b.modified; });
  // One file per calendar day (the name encodes only the date): latest wins.
  var byLabel = {};
  var labels = [];
  picked.forEach(function (r) {
    var label = new Date(r.modified).toISOString().slice(0, 10);
    if (!byLabel[label]) labels.push(label);
    byLabel[label] = { id: r.id, modified: r.modified, exportLinks: r.exportLinks, dateLabel: label };
  });
  var out = labels.map(function (l) { return byLabel[l]; });

  if (out.length > cap) {
    var kept = [out[0]];
    var middle = out.slice(1, out.length - 1);
    var slots = cap - 2;
    for (var i = 0; i < slots; i++) {
      kept.push(middle[Math.round(i * (middle.length - 1) / Math.max(slots - 1, 1))]);
    }
    kept.push(out[out.length - 1]);
    var seenOut = {};
    out = kept.filter(function (r) {
      if (seenOut[r.id]) return false;
      seenOut[r.id] = true;
      return true;
    });
  }
  return out;
}

/* Export one revision as an xlsx blob via its exportLinks, fetched with the
 * script's own OAuth token. When the listed revision came without
 * exportLinks, the single revision is re-fetched with fields:* first. */
function _exportRevisionXlsxBlob(fileId, rev) {
  var url = rev.exportLinks && rev.exportLinks[XLSX_EXPORT_MIME];
  if (!url) {
    var meta = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' +
      encodeURIComponent(fileId) + '/revisions/' + encodeURIComponent(rev.id) + '?fields=*', {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true
    });
    if (meta.getResponseCode() === 200) {
      var body = JSON.parse(meta.getContentText());
      url = body.exportLinks && body.exportLinks[XLSX_EXPORT_MIME];
    }
  }
  if (!url) throw new Error('no xlsx exportLink for revision ' + rev.id);
  var resp = UrlFetchApp.fetch(url, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    muteHttpExceptions: true
  });
  if (resp.getResponseCode() !== 200) {
    throw new Error('xlsx export of revision ' + rev.id + ' failed: HTTP ' + resp.getResponseCode());
  }
  return resp.getBlob();
}

/* Rebuild an xlsx blob as a real Google Sheet named `name` via the Drive
 * advanced service — v3 Files.create converts when the target mimeType is
 * the Google Sheets type; v2 Files.insert uses convert:true. */
function _createSpreadsheetFromXlsx(blob, name) {
  if (typeof Drive === 'undefined' || !Drive.Files) {
    throw new Error('Drive advanced service unavailable — enable it in appsscript.json');
  }
  if (Drive.Files.create) {
    return Drive.Files.create({ name: name, mimeType: 'application/vnd.google-apps.spreadsheet' }, blob);
  }
  if (Drive.Files.insert) {
    return Drive.Files.insert({ title: name, mimeType: 'application/vnd.google-apps.spreadsheet' }, blob, { convert: true });
  }
  throw new Error('Drive advanced service exposes neither Files.create (v3) nor Files.insert (v2)');
}

/* Harvest revision snapshots of THIS spreadsheet for the tier-1 repair.
 * PUBLIC (Run dropdown), never dispatchable via doGet/doPost. Idempotent: a
 * date whose EZONE-OUT-SNAPSHOT-AUTO-<date> file already exists is skipped,
 * so re-running only fills gaps. Per-revision try/catch: one failed export
 * neither kills the harvest nor blocks the rest. Read-only toward the live
 * spreadsheet; creates only the AUTO-named snapshot files. */
function harvestRevisionSnapshotsNow() {
  var fileId = _ss().getId();
  var revisions = _listSpreadsheetRevisions(fileId);
  Logger.log('harvestRevisionSnapshotsNow: ' + revisions.length + ' revision(s) found for this spreadsheet.');
  var selected = _selectHarvestRevisions(revisions);
  Logger.log('Selected ' + selected.length + ' revision(s): ' +
    selected.map(function (r) { return r.dateLabel + ' (rev ' + r.id + ')'; }).join(', '));

  var harvested = 0, skipped = 0, failed = 0;
  selected.forEach(function (rev) {
    var name = AUTO_SNAPSHOT_PREFIX + rev.dateLabel;
    try {
      if (DriveApp.getFilesByName(name).hasNext()) {
        skipped++;
        Logger.log('SKIP ' + name + ' — already harvested.');
        return;
      }
      var blob = _exportRevisionXlsxBlob(fileId, rev);
      _createSpreadsheetFromXlsx(blob, name);
      harvested++;
      Logger.log('HARVESTED ' + name + ' from revision ' + rev.id + '.');
    } catch (e) {
      failed++;
      Logger.log('FAILED ' + name + ' (revision ' + rev.id + '): ' + e);
    }
  });
  var summary = { found: revisions.length, selected: selected.length,
    harvested: harvested, skipped: skipped, failed: failed };
  Logger.log('harvestRevisionSnapshotsNow: ' + revisions.length + ' revision(s) found, ' +
    selected.length + ' selected, ' + harvested + ' harvested, ' + skipped +
    ' skipped (already present), ' + failed + ' failed. Next: run scanCorruptedRowsNow / ' +
    'writeRepairPlanNow — the ' + AUTO_SNAPSHOT_PREFIX + '* files feed tier 1 automatically.');
  return summary;
}

/* Trash every harvested EZONE-OUT-SNAPSHOT-AUTO-* file — cleanup for after
 * the repair is done. PUBLIC (Run dropdown), never dispatchable via
 * doGet/doPost. A manually created EZONE-OUT-SNAPSHOT copy (no -AUTO-) is
 * NEVER touched: only names starting with the full AUTO prefix qualify.
 * Trash, not delete — recoverable from the Drive trash for 30 days. */
function deleteAutoSnapshotsNow() {
  var trashed = 0;
  var iter = null;
  try {
    iter = DriveApp.searchFiles('title contains "' + AUTO_SNAPSHOT_PREFIX + '"');
  } catch (e) {
    Logger.log('deleteAutoSnapshotsNow: Drive search failed (' + e + ') — nothing trashed.');
    return { trashed: 0 };
  }
  while (iter.hasNext()) {
    var f = iter.next();
    var name = String(f.getName());
    if (name.indexOf(AUTO_SNAPSHOT_PREFIX) !== 0) continue; // never a manual snapshot
    try {
      f.setTrashed(true);
      trashed++;
      Logger.log('TRASHED ' + name + '.');
    } catch (e2) {
      Logger.log('FAILED to trash ' + name + ': ' + e2);
    }
  }
  Logger.log('deleteAutoSnapshotsNow: ' + trashed + ' auto-snapshot(s) trashed. ' +
    'A manual ' + SNAPSHOT_NAME_PREFIX + ' copy is never touched.');
  return { trashed: trashed };
}
