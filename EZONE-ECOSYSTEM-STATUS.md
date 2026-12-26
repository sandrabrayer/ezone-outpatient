# Outpatient — one client ID with the Dashboard, 2026-12-26

`CHANGELOG-one-client-id.md`. `dashboardPatientId` (stay), `dashboardPersonId` (person) and `dashboardLeadId` appended to
Leads (23-25), Clients (43-45) and Clients-removed; server-owned. `createLead` and `receiveHospitalizationCredit` accept
the ids (optional; exact id first, phone as the fallback). SW v65. Node, then Apps Script. The Dashboard sends them next.

# Outpatient — דנה's sign-in is closed, 2026-12-26

`CHANGELOG-retire-user-dana.md`. דנה moved to `RETIRED_SESSION_USERS`: refused with any PIN, an old session ends, not
offered for new work; records that name her keep her. `USER_PIN_DANA` is no longer read. SW v64. No Code.gs change.
The Dashboard closes דנה and יעל the same day.

# Outpatient — a credit taken off a renewal is counted once, 2026-12-25

`CHANGELOG-renewal-credit-once.md`. `public/monthly-revenue.js` (and so the EZONE FINANCE feed): a credit with
`appliedPaymentId` settles that renewal's gap instead of showing as unpaid and as a credit. A hospitalization credit
counts as received here (the Dashboard deducts it). SW v63. No Code.gs change.

# Outpatient — income totals for EZONE FINANCE, 2026-12-17

`CHANGELOG-finance-income-feed.md`. New read-only `POST /api/finance-feed` (`{kind:'income'}`, Bearer
`FINANCE_INCOME_SECRET`, fail closed): per month × branch totals from `public/monthly-revenue.js` —
received, the three kinds of expected, credits — VAT-inclusive, no patient data. EZONE FINANCE reads it
every 15 minutes (`OUTPATIENT_FEED_URL` + `OUTPATIENT_FEED_SECRET`). Node only; no Code.gs change.

# Outpatient — new user גלית (operational, no money), 2026-12-15

`CHANGELOG-add-user-galit.md`. גלית appended to `SESSION_USERS` (assignable) and `OPS_USERS` (no money); personal
PIN Railway variable `USER_PIN_GALIT` (until it is set she is not offered — fail-closed). Code.gs
`CARE_ASSIGNEES_OK` accepts her. SW v59. Dashboard got the same user (ops view). Release: Node, then Apps Script.

# Outpatient — packages ready to charge, prices visible, one source of truth, 2026-12-03 (DRAFT)

Sandra decided coordinators may see prices. `createPackageRequest` now prices a coordinator's package at the
catalog on arrival (`priced`, `approvedBy = 'catalog'`, not paid; Solo range stays `pending`). Catalog/submit/status
feeds add price fields (additive — deployed therapists allowlist ignores them). Open offer for the same patient +
single package/months is joined (`PackageRequests.linkedRequests`, APPENDED) or, from OUT, refused
`duplicate_open_offer`. Therapists app needs a follow-up to SHOW prices / follow linked ids (described in
`CHANGELOG-package-ready-to-charge.md`, not changed). SW v56. Release: Node, then Apps Script.

# Outpatient — «חידוש ותשלום» accepts a late payment for an explicit period, 2026-12-03 (DRAFT)

Reported 03/12/2026: paid 03/12 for an explicit period 25/11–25/12 → «תאריך תשלום לא תקין», nothing
saved. Browser (`renewalCoverageSelection`) and source (`_finIntentError`, `_finPinPrior`) required an
explicit period to start on/after the payment date. Now before/inside/after are all valid; refused only:
missing/impossible/future payment date, invalid period, a change to the cycle row's recorded period, and
(new, `renewal_coverage_overlap`) an overlap with an already-paid monthly period of the same patient.
One rule `CL.renewalCoverageCheck` ↔ `_finPaidCoverageOverlap` (parity-tested). Ordinary receipts unchanged.
No header change. SW v55. Release: Node, then Apps Script. `CHANGELOG-late-payment-coverage.md`.

# Outpatient — OP-03 #124 nightly backup incident: RESOLVED and verified, 2026-11-26

Live: Railway + Apps Script `20fb90f` (PR #201; Apps Script deploy run
45652971532, existing deployment). The nightly backup now runs in segments of at
most 200 s that resume themselves, with a 35-min watchdog. A run marker older
than 30 min is retired automatically, with an audit record and an alert.

First night (26 Nov 2026, owner-verified Executions):

| Run | Started | Duration | Status |
| --- | --- | --- | --- |
| `nightlyIntegrityJob` | 02:21:15 | 143.672 s | Completed |
| `resumeNightlyIntegrityJob` | 02:25:31 | 35.772 s | Completed |

Both segments finished well under 360 s. Before the fix: 24 Nov Timed Out
(360.864 s) and 25 Nov failed with `backup_busy`. The stranded 24 Nov marker was
retired automatically at 00:21:18Z; no manual Script Property edit was needed.

Backup verified: `EZONE-Backups` has `outpatient-manifest-2026-11-26`, with 26
entries and every referenced snapshot tab present (capturedAt
2026-11-26T00:25:45Z, schemaVersion 2). No failure alert. #124 is closed;
central Dashboard #331 is updated. Staged v3 (`setupIntegrityTwoStage()`) stays
dormant. See CHANGELOG-op03-segmented-backup.md and
docs/OP03-SEGMENTED-BACKUP-RUNBOOK-20261125.md.

# Outpatient — OP-03 task 2 backups/recovery status, 2026-11-23 (DRAFT #199, not released)

Two-stage backup (#199): native Gate 0 passed 23 Nov on a scaled synthetic fixture
(A 106.8 s, B 20.8 s, restore 15/15). This round adds finalizer refusal alerts, an
owner-decided exit for an interrupted run, a read-only Sheet1/Copy of Clients policy
draft helper, v3 manual-policy tests and #195 `SessionOutcomeOps` integration tests
(combined tree: 2,624 pass / 0 fail). Live: Railway `b7de864`, Apps Script `62da2e2`
(same Code.gs), legacy v2 nightly, 25-entry 23 Nov manifest (structure only; checksum
and restore of the real backup not yet proven). **Production NO-GO** until native Gate 0
on the combined #195 candidate, a read-only production Executions/triggers/properties
check and Sandra's approvals. See docs/OP03-RELEASE-READINESS-20261123.md.

# Outpatient — money credits for ACTIVE patients, 2026-12-03

`Credits` gains two APPENDED columns: `settlement` (`payout` | `deduct`; '' reads as payout) and
`appliedPaymentId`. New `creditType`s: `hospitalization_overpaid`, `sessions_not_held`, `discount`
(entered by ורד / אורן from the card's «זיכוי»; `hospitalization_overpaid` ONLY via the Dashboard transfer
— POST `receiveHospitalizationCredit`, secret `HOSPITAL_CREDIT_SECRET`, Sandra-approved amount, matched by
phone to one active client, idempotent on the Dashboard `creditUid`). A `deduct` credit is taken off the next renewal through
the financial journal (`reserveRenewal.creditOffset`): payment `amountDue` = the monthly sum, `amountPaid`
= sum − credit, and the credit is closed in the same locked apply step (idempotent; a credit changed
in between sends the operation to review). Deduct credits never appear in «זיכויים לתשלום».
`CHANGELOG-active-patient-credit.md`.

# Outpatient — partial payment with an agreed balance date, 2026-12-02

`Payments.balanceDueDate` (APPENDED, text). A PARTIAL row carrying it is an arrangement, not a debt,
up to and including that date: **`getDebtStatus` reports `clear` for it** — the therapists app keeps
booking — and from the next day it is owed as before (`debt`, booking blocked). A partial row without
the date is a debt at once, unchanged. Recorded from the card («חידוש ותשלום» → «תשלום חלקי») or
«גבייה»; settled later by «חידוש ותשלום» (B2, same row). «היום» reminds the collections owner and,
after the date, follows the stop alert. `getMyStopAlerts` (internal) now also returns `sentOn` and
`sessionsSince` (a count). No therapists-app change. `CHANGELOG-partial-payment-balance.md`.

# Outpatient — a missing pay rate no longer rejects the session, 2026-12-02

Found on 02/12/2026 in the therapists app's «סנכרון»: 46 approved session results (42 of November)
of 9 therapists refused `unknown_therapist` — none had a usable `TherapistRates` row (7 new names
with no row, one family-name-first spelling, one typo). Nothing was recorded for them here.

`recordSessionOutcome` now RECORDS such a session (credit engine and «נוצלו X מתוך Y» as usual) with
`therapistPay` blank and `payModel = 'rate_missing'`, and answers `{ ok:true, payPending:true }` — the
therapists app needs no change (it checks ok / sessionId / sessionStatus only). A `rate_missing` row is
in no payout total, CSV, email or forward stamp; it is listed as «חסר תעריף» in «תשלומי מטפלים», named
in the payroll email, counted in the `sendPayrollReport` / `markForwarded` reply (`rateMissing`), and
priced as soon as the rate exists (in memory on read; stored by the next payroll write or a re-sent
report). Still refused: no therapist name, or an implausible one. Two more explicit aliases:
`יופה אילנה` → `אילנה יופה`, `דר"ר דריה מורן` → `ד"ר דריה מורן`. No header change.
`CHANGELOG-session-missing-rate.md`. This closes the «General gap» noted below.

**Open:** a late session of a month that was never closed for that therapist is sent only when the
report for THAT month is sent again (unchanged behaviour). The roster spellings themselves are still
wrong in staffing (see the rename note below).

# Outpatient — therapist name normalisation + two-therapist plans, 2026-12-03 (DRAFT)

אילנה יופה (somatic «טיפול משלים») did not sync. OUT now folds invisible characters / extra spaces in
therapist names (`_therapistNameNorm`), uses canonical names for one-time sessions, and
`setClinicalType` keeps a multi-type plan that already holds the pushed type (it used to flip
«טיפול משפחתי, טיפול משלים» to one type on every assignment save). No header change.
`CHANGELOG-therapist-name-normalize.md`.

**Open (data, not code):** her stuck «נכשל» items need «נסו שוב» in the therapists app; series booked
as «טיפול משפחתי» must be re-booked as «טיפול משלים»; each patient's OUT plan needs
«טיפול משלים → סומטי».

# Outpatient — therapist name alias for ד"ר מיכאל שפרינץ, 2026-11-17

The therapists roster (from staffing) spells him `ד" מיכאל שפרינץ`; `TherapistRates` has
`ד"ר מיכאל שפרינץ`. Every approved session of his was refused `unknown_therapist` (nothing
recorded, «נוצלו X מתוך Y» not moved). `recordSessionOutcome` now resolves that ONE listed
misspelling (`THERAPIST_NAME_ALIASES`) to the single matching `TherapistRates` row; exact names
always win; anything else fails closed as before. `CHANGELOG-therapist-name-alias.md`.

**Open:** the spelling itself is still wrong in staffing / the therapists roster. A rename is a
coordinated migration (new-vs-deactivated roster name, assignments + sessions, and the personal
login code are all keyed by the name) — plan it separately, then delete the alias entry.
**General gap:** nothing warns when an active roster therapist has no usable `TherapistRates`
row until an approved session is refused.

# Outpatient + Therapists — «התקיים / לא התקיים» with the 24-hour rule, 2026-11-16

Sandra, 16/11: the therapist's report must make clear whether the session took place,
and if not why — because that decides the patient's account and the therapist's pay,
both managed in OUT. The closed outcome set is now FOUR tokens on both sides:

| outcome | took place | patient (OUT) | therapist pay |
|---|---|---|---|
| `happened` | yes | charged | paid |
| `patient_cancelled_notice` — 24 hours' notice or more (NEW) | no | not charged, **+1 credit** | 0 |
| `patient_no_show` — no notice / less than 24 hours | no | charged, no credit | paid |
| `therapist_cancelled` | no | not charged, **+1 credit** | 0 |

- **OUT** (`CHANGELOG-session-notice-outcome.md`): `_recordSessionOutcome` accepts the new
  token; one `CREDIT_GRANTING_OUTCOMES` set drives pay 0, the credit grant and the correction
  reversal. No sheet column. One-time sessions refuse it (`one_time_outcome_rejected`).
  UI: «התקיים / לא התקיים» + reason + «חשבון המטופל/ת» in «תשלומי מטפלים»; patient card
  «📋 מפגשים שדווחו»; display vocabulary in `public/session-outcome.js`. SW v40.
- **Therapists** (`CHANGELOG-session-report-held-notice.md` in that repo): two-step report
  («התקיים» / «לא התקיים» + REQUIRED reason, each showing its consequence), one result chip
  everywhere, same approval gate (nothing reaches OUT before «אישור לתשלום»). SW v90.
- **Release order: OUT first** (Node, then the Apps Script deploy), then Therapists. If
  Therapists is released first, an approved notice report is answered `unknown_outcome` by the
  old OUT — nothing is written and the therapists outbox keeps retrying until OUT is released.
- **Not changed (open business questions, see the changelog):** a pre-emptive «ביטול» of a
  booking in the therapists app still creates no credit (only the REPORT does); a no-show is
  still not counted in the monthly «נוצלו X מתוך Y» counter.

# Outpatient — salaried («גלובלי») therapists, 2026-11-10

`גלובלי` in `TherapistRates.flatRate` = salaried: sessions reported by the
therapists app are now recorded (were refused as `unknown_therapist`) with
`therapistPay` 0 and appended SessionLog column `payModel: 'global'`; excluded
from «תשלומי מטפלים» / payroll forward. Blank rate still fails closed. 14
names marked in the sheet. See `CHANGELOG-global-therapists.md`.

# Outpatient — plan types kept on save + therapist search, 2026-11-09

Fix for «לא נשמרים שינויים»: `_saveAll` overwrote every client's
`serviceType` with the single type derived from `clinicalTreatmentType` (set by
the therapists app), collapsing multi-type plans on each save (11 live rows).
The clinical type now only fills a BLANK serviceType; `setClinicalType` keeps
its explicit overwrite. Damaged rows are recovered read-side from their
frequency keys and stored on the next save. Therapist pickers get a search box
and a full-scope-only «הוסף לרשימה» → new internal action
`addTherapistToRoster` (TherapistRates row, NAME ONLY — rates blank, payouts
fail closed until filled; spelling must match the therapists app). SW v36.
See `CHANGELOG-plan-types-save-fix.md`.

# Outpatient — first-payment billing anchor + plan metadata, 2026-11-09

A new client's FIRST recorded payment now defines the billing cycle (billingDay
= the payment day; first cycle = one calendar month FROM the payment date; the
agreement payment anchors the lead's next collection the same way; the
pay-before-start refusal is gone — advance payment is the normal pattern).
Root cause of עוז קורסיה's wrong גבייה הבאה (01.01 instead of 25.12): billingDay
was derived from startDate. One-off editor-run repair
`previewOzBillingCycleRepairNow` / `applyOzBillingCycleRepairNow` re-keys his
two paid rows to the 25th cycles (exact-state verified, never routed over HTTP).
Plan features: «טיפול משלים» treatment type with a closed subtype menu
(יוגה/דיקור/רפלקסולוגיה/אמנות; stable keys in the new append-only
`complementaryType` column) and two DISTINCT therapists for טיפול פרטני 2+/שבוע
(new append-only `privateTherapists` JSON column; names from the new pure-read,
names-only `getTherapistNames` internal action). CLIENTS_HEADERS is now **41**
columns (both appended last; tombstone mirrored; guard tests updated
deliberately). `getTreatmentPlans` projects both fields — the therapists-app
display is a follow-up in `ezone-therapists`. SW v35. See
`CHANGELOG-first-payment-anchor.md`, `CHANGELOG-complementary-and-dual-therapist.md`.

# Outpatient — read-only acceptance continuation, 2026-11-08

PR #174 is merged and released at `5f6225f5c85cc3ed17db2a31e3339fa868a74cab`;
its final release record verifies Apps Script v109. Live signed-in read-only
inspection now covers Today, Leads, Clients, Continuation and Billing.
The isolated frontend candidate fixes delayed continuation task names, direct
navigation by the existing subject/key, and misleading missing-date labels.
No live data was changed; this new candidate is not released. See
`docs/crm/OUTPATIENT-READONLY-ACCEPTANCE-20261108.md` for observations, limits and
the precise next work. Referral deduplication #137 remains a separate draft.

# Historical PR #174 preparation — read-only boot (R6/R10 of #149), 2026-11-07, base = production `68b78a5` (#164)

Opening, navigating and refreshing Outpatient now performs **no source write**: the boot no longer
`persist()`s converted-lead cleanup (display filter; `_saveAll` already drops them on a deliberate save),
and `GET /api/continuation-roster` is a pure read. Continuation milestone tasks change only via the
explicit, session-gated, idempotent `POST /api/continuation-sync` («🔄 עדכון משימות המשך»), with a
read-only dry-run preview (`previewContinuationMilestones`, new Code.gs action). Failed reads show
«מידע לא זמין». Synthetic Chromium acceptance (real server + real Code.gs) proves 0 writes on
open / refresh / two windows / roster cache miss. SW v33. Not merged/deployed; after approval: Node, then
Apps Script dispatch. Work's signed-in read-only UI pass is unblocked only once this is live.
Review follow-up: pending milestone work surfaces in «היום שלי» with the one explicit action; a lost
sync answer is read back, never reported as «nothing changed»; payments/charges unreadable → every
money write refused in the browser before sending (#164 guard untouched). Manual (click) milestone
application is a business change awaiting Sandra's acceptance.
See `CHANGELOG-read-only-boot.md`.

# Outpatient — acceptance audit candidate (local, not deployed), 2026-11-06

Existing draft #164's same-paid-date future-renewal guard adapted onto current
base `213ffa4609c3453d8ddf5a6eb8a890eacedac3dd`, preserving the subsequent
pricing, session-counter and busy-spinner changes. SW v32; Apps Script guard
also required for enforcement, but neither component has been deployed.
Eight focused synthetic tests pass, including the real submit handler against
the in-memory source. Browser acceptance now also passes at 1280px and 360px;
the complete suite is **2,235 pass, 0 fail, 0 skipped** (75 browser cases).
Native Google drill regenerated disabled and never executed.
No new issue/PR, production write or Claude activation. See
`CHANGELOG-op-bill01-advance-confirmation.md` for release limits and validation.

# Outpatient — «תמחור חבילות» session recovery (draft PR, 2026-11-05, base = deploy branch `8aff368f` / #169)

Production report (08:13, right after a Railway redeploy restarted the Node process): the pricing tab kept the admin
tab bar over a bare «רשימת הבקשות לא נטענה.» with no error and no retry, «רענון» did nothing, only a full page reload
recovered. The catalog-admin privilege is a **server-side in-memory record** (`lib/catalog-admin.js`), so a restart
forgets it under an open tab; `loadAll()` in `public/package-pricing.js` returned silently on
`admin_required` / `unauthorized` (null catalog + null requests + **empty `S.loadError`**, so the existing red banner
never rendered), the gate view had no control to press, and «רענון» called a bare `loadAll()` which never renews the
privilege by itself. Fix (browser only): `loadAll(renewed)` renews ONCE and repeats the load transparently, falls back
to the gate (now with a «נסי שוב» button) when the privilege cannot be re-obtained, and sets `S.loadError` for anything
else; «רענון» / «נסי שוב» route through `refresh()` → `boot()`; a successful load undoes a gate set by a sibling call;
`unauthorized` still goes to sign-in; `adminFlight` / `bootFlight` single-flight and `mountOfferForm` unchanged in
behaviour (it inherits the recovery). SW v29 → **v30**. **No `Code.gs` change — no Apps Script phase.** Tests:
`test/pricing-session-recovery-browser.test.js` (7; Playwright 1280 + 360 with the restart emulated as the server
experiences it; two fail on the pre-fix code). See `CHANGELOG-pricing-session-recovery.md`.

# Outpatient — CRM follow-up 2 (draft PR, 2026-11-04, base = production `2f0d630` / #165 + #166)

Sandra's second production review after #163/#165 (`CHANGELOG-crm-followup-2.md`): (1) **billing mode per
client** — `billingMode` ∈ {`package`, `per_session`}, APPENDED `Clients` column 39 (+ tombstone mirror; blank = package;
no migration; money key), «אופן חיוב» toggle in עריכה / intake, a per-session client has no renewal cycle anywhere
(banner, «תשלומים באיחור», KPIs, billing due list) and the card shows «משלם/ת לפי טיפול»; one-click suggestion chip for
פרטני-only clients without a package; (2) **«💰 הצעת מחיר» on the client card** — the same offer form, target locked,
inside the card (`PackagePricing.mountOfferForm`); (3) **delete / reset a quote** — ורד only at Node (403) and at the
source (`adminDeletePackageRequest` soft delete, `adminResetPackageRequest` empty draft, both logged, in-app confirm);
(4) **picker sources** — «מטופלים» · «מאושפזים» (Dashboard roster, new target type `roster`, stable ref) · «לידים
פתוחים», linked quotes surface on the lead card / «מסלול המשך»; (5) **WhatsApp fix** — synchronous `wa.me` anchors
«שליחה לאורן» / «שליחה למטופל» (no `window.open`), hint to הגדרות when Oren's number is missing, «סמן כנשלחה» stores the
recipient kind + last four digits only. SW v26 → **v27**. Code.gs changed → Apps Script release phase after the approved
merge. No `*_HEADERS` reorder; package billing math, payments, renewals, `TherapistRates` untouched. Manual step for
Sandra after release: flip the real per-visit clients (e.g. ערן אטיאס) in עריכה → «אופן חיוב» (or via the card chip).

# Outpatient — E-ZONE One CRM (draft PR, 2026-11-03, base = #162 merge 8d61cc32)

One PR on top of the live #162 production: (1) **fix** — «תמחור חבילות» buttons died on concurrent
catalog logins / an expired 15-minute privilege / silent load failures (`CHANGELOG-package-pricing-buttons-fix.md`);
(2) **menu order** — win-back and inactive patients last, win-back leads carry the CRM block
(`CHANGELOG-crm-nav-order.md`); (3) **מסלול המשך as a CRM flow** — milestones +1/+2/+3 calendar months from
the ACTUAL entry date, contact task 14 days before each, stable ids `cont::<ref>::<entryDate>::m1|m2|m3` in
the existing Tasks sheet (ref = Dashboard id or normalized phone, never the name), server-only idempotent
sync run by Node from its own roster fetch, status / owner / last & next contact / offer per patient,
phone-only linking, five APPENDED columns on the workflow sheet (`CHANGELOG-continuation-milestones.md`);
(4) **offers CRM** — new multi-item offer from the pricing tab, statuses draft → ready_to_send → sent →
awaiting_decision → approved | rejected (+ read-time expired), prices computed by the source only,
«approved» ≠ charge/payment, price-free `GET /api/offers` for cards / «היום שלי» / continuation, nine
APPENDED `PackageRequests` columns (`CHANGELOG-offers-crm.md`); (5) **WhatsApp** hand-off — prepared
message to Oren (number in Settings) or another number via `wa.me`, manual «סמן כנשלחה» only
(`CHANGELOG-offer-whatsapp.md`). «היום שלי» shows last contact + outcome per row, one row per task,
future items in «בהמשך». SW v24 → **v25**. Code.gs changed → Apps Script release phase after the approved
merge (Deploy Apps Script with the merge SHA). No `*_HEADERS` reorder; billing / renewals / payments /
`TherapistRates` untouched. Dashboard feed unchanged (name/phone/house/entryDate; an `id` is picked up if
the Dashboard ever adds one). Manual step for Sandra after release: ⚙️ הגדרות → «WhatsApp של אורן».

# Outpatient integrated candidate — 2026-11-03

The sole #162 draft now qualifies the existing CRM #142–148 and OP-03 #139/#160 together with paid-date billing, #158/#161 and the 2 November acceptance fix. The previous 40 fixture failures were resolved through exact old/new inventories and a separate current-source drill; historical native evidence is untouched. CRM queued writes also required a real recovery-hold fix, and reads now have no schema side effects. See `docs/OP-BILL-01-INTEGRATED-RELEASE-20261103.md` for final validation and release gates.

This is a draft source combination, not a production merge or deployment. Current native source/restore and staff UAT remain mandatory before release approval. Do not independently release overlapping #139/#142–148/#155/#157/#160. The 2 November and earlier notes below describe their dated checkpoints, not today's combined candidate.

# Outpatient release acceptance — 2026-11-02

OP-BILL-01 remains DRAFT in #162, based on verified production `98c49c7` (SW v23; last recorded Apps Script deployment @101). Candidate source and UI implement the new paid-date month policy; the acceptance pass corrected a renderer regression that hid #161's missing-receipt confirmation and added real-browser and source-transition evidence. See `docs/OP-BILL-01-RELEASE-ACCEPTANCE-20261102.md` for exact source hashes, tests, today's backup manifest and rollback boundary.

Production remains **NO-GO**: #162 alone lacks the existing #142 Dana money boundary; the local CRM + OP-03 compatibility tree still has 40 failing recovery/fixture checks, and current native source/restore/UAT evidence is outstanding. No duplicate implementation, production merge/deploy, live financial records, permissions or credentials were changed. Prior dated notes below remain historical.

# Outpatient current handoff — 2026-10-27

OP-03 follow-up: a manual-tab policy verifier is implemented with a blank
approval pin. Unknown tabs remain blocked. Synthetic tests exercise exact scope,
typed grids, formulas, evidence and hold retention. All five isolated native
Google phases passed on candidate 09a00ab5 on October 26; see
docs/evidence/op03-google-drill-2026-10-26.md for private artifacts and timings.
The five integrated phases subsequently passed on 3297311c, and four separate
approved-policy phases passed once in the same existing test project on October 27.
All nine executions are Completed; final policy state is verified/idle/not failed,
with two successful proofs and the late native comparison before hold removal.
See docs/evidence/op03-manual-tabs-2026-10-27-result.md. Do not rerun phases,
reset state or create a replacement project. Real evidence/policy/pin and
production approval remain open. See docs/manual-tab-recovery-policy.md.
A fresh audit found the Oct22 body-parser high advisory; compatible dependency
lockfile patches are included. Read exact-head validation in PR125. No release.

OP-03 current note (2026-10-28): the removed-leads S1:U1 header helper
`ops/removed-leads-header-correction.gs` is uninstalled and default-disabled;
nothing has been run in Google. Sandra's three-cell consent remains conditional
and no new production approval exists. The nine native executions remain
completed and are not rerun. Preview takes the lock and scans cells, so it
belongs inside the coordinated pause. See docs/removed-leads-header-correction.md.

Integrated Git base: `b14db7991776f49fdcaee0a018dc0d67d371f8d2`, SW20 assets,
branch `claude/youthful-volta-laarnk` (PR133 merged October 26 at 17:33:05 UTC).
PR125's earlier metadata exposed336c8ef9 until a single close/reopen on October 27;
the actual branch now independently resolves b14db799. Its roster/PIN runtime,
browser behavior and tests are preserved, with two documentation conflicts
resolved in the draft. No Apps Script or workflow file changed in PR133.
This does not verify the currently served Node build or PIN configuration.
October26 read-only
/api/version reported336c8ef9 and /healthz returned ok; earlier source executions
were99. Source deployment after PR132 was not verified in that inspection.
The prior native Google drill at09a00ab5 remains historical; the separate
October 27 integrated and approved-policy results above cover the unchanged
Apps Script candidate. Refresh matching live evidence before release. #121/#123/#122/#126
remain released. Therapists #105 merged to d38d85b1 and #107 advanced its deploy
branch to a8a1afbc. Merges alone do not prove the latest live package flow.
Never push merged branches or repeat releases. Source deployment remains an
explicit dispatch AFTER matching healthy Node, with the approved full merge SHA.
Historical all-app automatic-deploy text never overrides this repo's DEPLOY.md.

Codex owns isolated OP-03 issue #124 implementation, branch
`codex/op03-operational-backup-20261019`. The prior eight-table nightly set loses
session replay identity/payroll state and custom rates on whole-workbook recovery.
Candidate extends the set and adds inventory, validation and recovery hold.
See docs/operational-recovery.md. It is not deployed. Unknown/manual tabs,
real per-target evidence/policy, source-header readiness and a complete new v2
set, release configuration, exact-head CI and separate final production
approval remain open. October26 read-only evidence verifies the old nightly
job's scheduling/latest success and private destination, not the candidate's
runtime or alert delivery (PR comment6416538625).

OP-03 integrates preferred-house base 336c8ef9/PR132 and now the roster base
b14db799/PR133, retaining both changes. Public assets/SW20, lib/users.js and
server.js exactly match b14db799. Apps Script and test-support remain identical
to dc09d5d3. The one local UTC integration run on Node 24.22.1 passes 1,787/fails 0/
skips 38 of 1,825; exact-head CI and bounded review receipts are tracked in PR125.
The new preferred-house writer rechecks hold under its lock before header or
cell mutation. Eight new regressions cover write refusal, four-schema round-trip
and old-width rejection. Full current header prefixes remain mandatory; require
a fresh verified matching v2 set, never an automatic blank-tail migration.
The generated unbound drill includes preferred house and its hold refusal;
the corresponding five native phases passed October 27. Candidate09a00ab5 remains the historical
native-tested default-disabled manual-policy implementation. Its registry retains
both package datasets; the package lock rechecks recovery hold after acquisition.
A real catalog + approved request survives manifest-checked local restore and
an exact submission retry without another row. The October 20 integrated UTC suite
passed 1,640 tests with 37 skipped (1,677 total), including sixteen failure-path
and coordination regressions added after Claude's bounded static reviews. Removing the new package-lock
check makes both queued-writer regressions fail. Google execution is separate. A reproduced capture/recovery overlap is now gated
by a whole-run backup marker admitted under ScriptLock. Begin reports draining;
finish refuses until all old-job writes complete. Interrupted-run markers stay
fail-closed for operator investigation, without automatic expiry.

Read-only source inspection Oct 20: Sheet1 has no cell values/formulas in its
entire 1,000 x 26 grid. Copy of Clients has 21 unique-id rows and 33 headers;
all 21 ids exist in Clients, but values were not equated. It is retained as a
historical archive, never merged into Clients. No source cell was changed.
The private full safety copy of Oct20 has20 tabs including packages; the Oct19
copy is historical. Neither proves restoration. Unknown-tab recovery stays
blocked pending reviewed real evidence. The phased synthetic Google drill at
docs/google-operational-drill.md passed all five native phases on October 26.
Thirteen local runner tests are separate service-double evidence.
Candidate 09a00ab5 CI40222990471 passed 1,723/0/38 (1,761 total), plus 32/0/0 browser
tests; bounded Claude reviews and exact scope limits are recorded in PR125.
Native execution times ranged 24.263–61.297s on the small fixture. No production
volume or scheduled-job acceptance is claimed. Separate successful synthetic
manual-policy acceptance was established October 27 as recorded above.

Read-only readiness observations completedOctober 2717:24:47UTC identify one
real header gap: removed-leads has18/21 headers in both source and that night's
snapshot; S1:U1 lacks updatedAt/updatedBy/preferredHouse. Three other affected
schema prefixes match. The proposed three-cell correction is unapplied and
requires separately approved, freshly guarded execution. The new night's
manifest still covers only10 legacy datasets, omits nine registered operational
families and lacks v2 metadata. FinancialOps is present that night; the older
October26 absent observation is historical. See
docs/evidence/op03-release-readiness-2026-10-27.md for exact retained read scope,
the formula-aware empty-tail observations and all remaining gates.

Keep FinancialOps history/marker and both operation kinds. Never roll source
back to 97. Remaining OP-02b2 intake/activation/edit-paid/month toggles and
existing negative-timezone date-helper drift stay open; OP-04 latency/journal
scans, OP-05 queues/bank/document controls, OP-06 delivery and legacy
recordTreatmentGiven remain. CRM Outpatient #114 / Dashboard #220 are unchanged.

Ten-app order: Outpatient → Therapists → Staffing → Coordinators → Dashboard →
Managers → Logistics → Kitchen → Hadrachot → Helpdesk. For each cover structure,
workflow, logic, missing information/features, privacy, integrity/recovery,
backup, speed and controls. One implementation owner; Claude review where
available, with exact commit and executed/static evidence distinguished. No
subscriptions, check-ins or unapproved production release.

## Outpatient: user סנדרה (December 25, 2026) — DRAFT PR, NOT released

סנדרה (owner) has her own sign-in, `USER_PIN_SANDRA`: full money scope and the ורד-only privileges (pricing, manual price, offer
delete/reset, void contact), at Node and at the source. Not a collections owner. `CHANGELOG-add-user-sandra.md`.

## Outpatient: unpaid students «סטודנט/ית» (December 24, 2026) — PR open, NOT released

`payModel: 'student'` in SessionLog = no therapist payment, patient side as usual. Source: `therapistCategory: 'student'` from the
therapists app (therapists PR #217) or the word in `TherapistRates.flatRate`. Detail: `CHANGELOG-student-therapists.md`.

## Outpatient: lead-meeting report + user אוסנת (December 22, 2026) — DRAFT PR

- `reportLeadMeeting` stores the outcome on the `LeadMeetings` row (7 appended columns), same keys as the Dashboard's
  meeting report; follow-up task in OUT `Tasks`. Therapists feed unchanged. `CHANGELOG-lead-meeting-report.md`.
- אוסנת (outpatient treatment manager): `USER_PIN_OSNAT`, operational scope (no money).

## Outpatient: collections owner (role) + «אימות תשלומים» (Dec 1, 2026 — draft PR, not released)

Sandra, 01/12/2026: אורן owns outpatient collections for now; אורטל / שלומית
(accounting) only confirm that the money arrived. `CHANGELOG-collections-roles-verification.md`.
**03/12/2026:** the role is held by BOTH אורן and ורד (`COLLECTIONS_OWNERS`; `/api/me` adds
`collectionsOwners`). A flagged payment's task still goes to the first holder (אורן — Code.gs unchanged).
`CHANGELOG-collections-both-owners.md`.

- **Role, not a name:** `lib/users.js` `COLLECTIONS_OWNER` + Code.gs `COLLECTIONS_OWNER`
  (parity-tested). The browser reads it from `GET /api/me` (`collectionsOwner`).
- **Controllers:** `CONTROLLER_USERS` = אורטל, שלומית — personal PINs
  `USER_PIN_ORTAL` / `USER_PIN_SHLOMIT` (Railway, set by Sandra). Their session is a
  server-side ALLOW-list (`controllerGate` on `/api`): who-am-I, sign in / out,
  `getPaymentVerifications`, `verifyPayment`, `flagPayment`. Never assignable.
- **State:** two append-only Activity kinds (`payment_verified` / `payment_flagged`).
  **No header changed, no new sheet, Payments never written.** A flag opens one
  collection task for the owner; a later verification closes it.
- **Cross-app: nothing changes.** `getDebtStatus`, `getTreatmentPlans`, the
  one-time feed and the session-outcome receiver do not read the verification
  state — a reported payment is paid. The therapists app needs no change.
- Legacy cutoff `PAYMENT_VERIFICATION_FROM` = 2026-12-01. SW v47 (bumped from the
  repo value v46; live `/sw.js` not reachable from the session).
- Dashboard parity note: the Dashboard closes a DEBT only on verification; here a
  reported payment stays paid and verification is an overlay, because Outpatient
  debt feeds the therapists' intake gate.
- Still ורד-only (not part of this change): pricing tab, price override, offer
  delete, contact void, and the default assignee of continuation tasks.

## Outpatient: «שבועיים» frequency unit (Nov 25, 2026 — draft PR, not released)

- Plan frequency unit menu is now שבוע / שבועיים / חודש for every treatment type (stored in the `sessionsPerWeek` `_units` blob as `"שבועיים"`; no header change). Monthly quota ×2 for it — `monthQuota` in `getTreatmentPlans` and the credit engine already reflect it.
- ⚠️ **Therapists app follow-up:** its own `_units` parser must accept `"שבועיים"`, otherwise the plan line falls back to «1/שבוע» there (the `monthQuota` count is already right because outpatient computes it).
- Release: merge → Railway → dispatch «Deploy Apps Script» (renewal validator + quota live in Code.gs). SW v46. CHANGELOG-session-unit-biweekly.md.

## Outpatient: combined release candidate #195 — finance/group receiver + two-stage backup (Nov 22, 2026 — DRAFT, not released)

One candidate tree on `codex/out192-on-live-crm193-candidate-20261122`, aligned with deployed `b7de864f`, containing the per-participant group settlement / over-quota receiver (THR #171 pair), deployed CRM #193/#196 and monitor #197, and the OP-03 two-stage backup (#199, dormant until `setupIntegrityTwoStage()`). SW v45 (live v43). Order: OUT Node → OUT Apps Script → THR probe → THR #171. Gates still open: isolated native Google A/B + restore rehearsal, a verified current production backup (#124, last manifest 17 Nov), operator probe and UAT, Sandra's exact-SHA approval. See `docs/OUT-195-RELEASE-RUNBOOK-20261122.md`, `docs/OP03-TWO-STAGE-BACKUP-RUNBOOK-20261122.md`.

## Outpatient: contact record / tasks / «היום» aligned with the Dashboard CRM + «טיפול תחלואה כפולה» (Nov 21, 2026 — draft PR, not released)

- Reference: E-Zone-Dashboard `a3983f4` (PR #426). Lead cards and patient cards carry the same
  block: «מה הלאה», «שיחות אחרונות», open tasks, «📞 תיעוד שיחה», «➕ משימה חדשה», history.
- `logContact` stores `direction` (`out` | `in` | `note`; missing = `note`) and `reason` in
  `detailsJson` — **no sheet column**. Appended: channels `sms` / `in_person`, outcome
  `spoke_no_follow_up` (needs no typed explanation for «ללא משימת המשך»).
- New source action **`voidContact`** (internal POST, `OUTPATIENT_PROXY_SECRET`): append-only
  `contact_voided` event (`detailsJson.supersedesEventId`); cancels the still-open follow-up the
  record created. **ורד only** — Node 403 `contact_void_vered_only` (`lib/users.js`
  `CONTACT_VOID_USERS`) and Code.gs `CONTACT_VOID_USERS`. A voided contact no longer makes a lead
  `contacted` in **`getHandoffStatus`** (the Dashboard reads it) — contract keys unchanged.
- `deferTask`: a reason is required only when `source = 'contact'`.
- «היום שלי» → «היום» (heading «כל הצוות»). No `window.prompt` left in the CRM.
- «טיפול תחלואה כפולה»: a PLAN type only (`SERVICE_TYPES`). No price / billing mapping / therapist
  rate — not chargeable and not recordable as a session until Sandra decides them; ezone-therapists
  receives it inside the plan's `serviceType` and may need a display follow-up.
- SW cache v41 → v42 (live value not verified from the session). Apps Script release required.
- **Lead contact person** (same PR): `Leads` appended `contactName`, `contactPhone`,
  `contactRelation` (19 → 22 columns; browser-owned, validated in `_saveAll`, kept for pre-release
  tabs). `contactPhone` is text-forced but **never a cross-app match key**
  (`CROSS_APP_PHONE_SOURCES` unchanged; never copied to `treatmentContactPhone`). «לידים שהוסרו» is
  NOT widened (OP-03 header correction pending). `createLead` does not carry it yet.
  `CHANGELOG-lead-contact-person.md`.
- **Nov 22 follow-up** (`CHANGELOG-task-time-optional.md`, browser-only, SW v43): a new task's date
  and hour are OPTIONAL in Outpatient (the Dashboard CRM still requires both); a task with no date
  is today's work on the card and on «היום».
- Not done: optional name / phone on a lead, the billing-phone choice, the week-window follow-up,
  the 30-minute reminder. Details: `CHANGELOG-crm-dashboard-parity.md`,
  `CHANGELOG-dual-diagnosis-plan-type.md`.

## Payroll report → מורן by email (Nov 19, 2026 — two PRs, outpatient FIRST)

- The coordinator (אורן) presses «שליחה למורן» in the therapists app («דוח שבועי»).
  Therapists Apps Script → outpatient `sendPayrollReport` (dedicated `PAYROLL_SEND_SECRET`
  on BOTH scripts, ≥ 32 chars, body only). Outpatient builds the same CSV as «ייצוא
  לאקסל», emails it to `PAYROLL_REPORT_EMAIL` (outpatient Script Property, = מורן) and
  stamps the reported SessionLog rows `forwardedToPayroll`. Counts-only reply.
- Only APPROVED sessions are in SessionLog (the coordinator's «אישור לתשלום» pushes them);
  the panel warns how many of the month still wait for approval.
- Outpatient «תשלומי מטפלים» kept as a fallback; remove after the first real send.

## Outpatient: «מטופלים» split by patient type (Nov 18, 2026 — draft PR, not released)

- Four tabs with counts: «הכול» / «קהילה יומית» / «טיפולים פרטניים» / «פסיכיאטר». Rules in
  `public/patient-type.js` (pure): override → day-center plan → psychiatric-only plan →
  other plan → no plan + all one-time sessions psychiatric (by `clinicalTreatmentType`) →
  individual. A day-community patient with a psychiatric session stays in «קהילה יומית».
- New Clients column `patientTypeOverride` APPENDED at position 42 (+ Clients-removed mirror);
  `PATIENT_TYPES` = `day_community` / `individual` / `psychiatric`, blank = automatic; validated in
  `_saveAll` like `complementaryType`. Not a money key. **Not projected** by `getTreatmentPlans`
  or any feed — the therapists app and the dashboard are unaffected.
- Display only: billing, renewal, debt, payouts unchanged. SW v41. Apps Script deploy needed
  (new column + validator). Details: `CHANGELOG-patient-type-tabs.md`.

## Outpatient: one-time PSYCHIATRIC services + one-time booking for a lead (Nov 16, 2026 — draft PR, not released)

- Four psychiatric one-time services, each its own `PackageCatalog` key: `psychiatric_consult`
  (ייעוץ, 900 ₪), `psychiatric_followup` (מעקב, 1,100 ₪ — NEW row), `psychiatric_diagnosis`
  (אבחון, 2,500 ₪), `psychiatric_intake` (אינטייק, 2,300 ₪ — NEW row). Owner decision: four
  different services. Clinical type (decides the pay): consult/followup → «מעקב פסיכיאטרי»,
  diagnosis/intake → «אינטייק». The billing price constants are untouched.
- The catalog import is now ADD-ONLY on a seeded catalog (only keys with no row at all, one new
  epoch); ורד clicks «הוספת השירותים החדשים לקטלוג» once after the Apps Script deploy.
- «+ טיפול חד פעמי» on a LEAD card: on save the lead becomes a patient with
  `billingMode: 'per_session'` (no package, no renewal cycle, no payment row, `fromLead` kept),
  then the session is booked through the unchanged `createOneTimeSession` path. No new source
  action, sheet, column, secret or variable.
- **Therapists app follow-up (separate repo):** add Hebrew labels for the tiers `followup` /
  `intake`; nothing else changes in either contract (the feed keys and the outcome call are the
  same). Known and unchanged: `getTreatmentPlans` still projects a `renewalDate` for a
  per-session patient (start + 1 month) — relevant now that a one-time lead becomes one.
- Details: `CHANGELOG-one-time-psychiatric.md`.

## Outpatient: quick lead + lead meetings with WhatsApp (Dec 13, 2026 — draft PR, not released)

- «+ ליד» on every tab; required only name / phone / treatment type.
- «📅 קביעת פגישה» on a lead card → `LeadMeetings` sheet (append-only) → WhatsApp (wa.me) to the
  therapist, the patient and the contact person, with address + Google Maps + Waze. Addresses:
  רעננה אשר — אשר 17 · רמות השבים — התרנגול 12 · רעננה הפרדס — פרדס משותף 65.
- **Therapists contract**: read `getLeadMeetingsFeed` (`ONE_TIME_SESSIONS_SECRET`) and mirror as
  `olm_<id>` Schedule rows («פגישת היכרות», never reported / paid); `/feeds/out-one-time-busy`
  also excludes `olm_<excludeOneTimeId>`; new read-only `/feeds/out-therapist-contacts`
  (Railway `OUT_THERAPIST_CONTACTS_SECRET` = outpatient Script Property of the same name).
  Separate PR in `ezone-therapists` — deploy it first.

## Outpatient: one-time session «+ טיפול חד פעמי» (Nov 11, 2026 — PR open, not released)

- ורד schedules ONE session per patient (package patient outside the package, or a
  per-session payer) priced from an active single-session `PackageCatalog` row
  (server price only). The charge goes through the existing durable extra-charge
  protocol (id `ots-<session>`, due on the session day). New `OneTimeSessions` sheet
  (append-only headers); SessionLog gains the appended `oneTimeSessionId` column —
  such rows are outside the quota and the credit engine.
- **Therapists contract** (`docs/one-time-session-therapists-contract.md`): read
  `getOneTimeSessionsFeed` (`ONE_TIME_SESSIONS_SECRET`, fail-closed, price-free
  allowlist); write the outcome with the existing `recordSessionOutcome` +
  `oneTimeSessionId` (`SESSION_OUTCOME_SECRET`). The therapists-app side is a
  separate PR in `ezone-therapists`.
- New Script Property: `ONE_TIME_SESSIONS_SECRET` (outpatient Apps Script; same
  value on the therapists side). SW v38.

## Outpatient: roster and personal PINs (PR133 merged October26)

The existing deployed-branch commit b14db799 changes login/assignee names to
ורד / אורן / דנה; שירן, יעל and ירדן are retired for login and stale named
sessions are refused. Historical assignees remain intact on edit. Vered uses
APP_PIN, while Oren/Dana use their separately configured USER_PIN_OREN /
USER_PIN_DANA; missing, malformed or overlapping personal PINs fail closed.
No configured values were read, changed or retained in this integration.
SW20 and all five runtime files are preserved exactly from the merged base.
The inherited limitation remains: anyone retaining APP_PIN can still select
Vered until the owner rotates APP_PIN and SESSION_SECRET. This observation
does not authorize a rotation, re-release or new authentication policy.
See CHANGELOG-user-roster-oren-dana.md. Live Node/version/configuration was
not independently reverified in this draft-integration step.

## Outpatient: packages and pricing access (released #122 / #126; Oct 20, 2026)

#122 merged at `3c1d2607e166ad3d09565ac4cc47b365647fbe42`; its explicit source
deploy workflow 39298379832 confirmed the existing deployment at @99. #126 merged at
`f7b37d70691caa775b81f6ab1fab32b1fb79e54e` and changes Node/UI only. Public
The morning /api/version check reported f7b37d7 with healthy /healthz. PackageCatalog and
PackageRequests exist in the source workbook. This does not independently
verify every configured secret or manager end-to-end usage.

Sandra's removal of the extra catalog PIN is recorded in #126. Access uses the
signed-in name allowlist (Vered), a scoped 15-minute session bound to the unique
base login, server revocation and a body-bound source HMAC. Anyone with shared
APP_PIN can choose Vered; name-only access is an accepted limitation in that
owner record, not personal authentication. The catalog PIN/limiter are gone.
Do not reintroduce the superseded PIN gate or describe it as still required.

Claude owns continuation of package verification. Therapists #105 merged at
`d38d85b1c0554b419f7da352d0069363dbe3c5eb`; do not merge it again.
It supplies the managers' price-free catalog/status and idempotent request flow;
current configuration and live end-to-end evidence still need verification here. Keep two distinct
PACKAGE_* secrets. Quotes remain integer-agorot immutable snapshots; priced is
not paid, attach stores a reference, and package quotes do not create charges.
Sandra's current prices, VAT, Solo tiers/extensions and Vered continuation
ownership are documented by Claude; do not ask for those decisions again.
See docs/package-catalog.md and docs/package-release-checklist.md for design and
remaining rollout steps; older draft/release labels there are historical until
reconciled by the package owner.

## Outpatient: price / pay constants protection (released #123, Oct 19, 2026)

Price assets require a signed session, use no-store, load after sign-in and are
removed on logout; SW excludes them. Shared APP_PIN holders still see them after
sign-in. Therapists #106 removes browser amounts while preserving the debt gate.
Neither released branch needs another push or release. See
CHANGELOG-protect-price-constants.md for the original change.

## Browser-tab favicons (Oct 20, 2026 — merged; live release verification separate)

Assets: Therapists = pink **T** on `#2c1a28`, Outpatient = green **O** on `#071410`
(same palette as each app's PWA icons, so the two tabs differ by letter AND colour).
Files in each app's `public/`: `favicon.ico` (16/32/48), `favicon.svg`,
`favicon-16x16.png`, `favicon-32x32.png`, generated by `scripts/gen-favicons.js`
(no deps); served by explicit public routes in `server.js`; how to replace:
`docs/favicons.md`. SW: therapists v48, outpatient v18. PWA/home-screen icons unchanged.

## Outpatient CRM program (issue #141) — Phase F: acceptance + release checklist (Oct 31, 2026 — DRAFT; release candidate = chain #142–#147)

- `docs/crm/ACCEPTANCE-OUTPATIENT.md` (scenarios → evidence, measured boot numbers), `docs/crm/RELEASE-CHECKLIST.md`
  (order, gates, Apps Script phase, `HANDOFF_STATUS_SECRET`, rollback). Nothing merged or deployed.

## Outpatient CRM program (issue #141) — Phase D: `getHandoffStatus` for the Dashboard (Oct 31, 2026 — DRAFT, stacked on C)

- Read-only, exact-id, fail-closed (`HANDOFF_STATUS_SECRET`) feed answering «what happened to the referred patient» with
  operational state / owner / next action. Dashboard consumer = D-FB-1 (ChatGPT, contract in issue #141). Owner carry (G1)
  lives in #137. `CHANGELOG-crm-handoff-status.md`.

## Outpatient CRM program (issue #141) — Phase C: «היום שלי» one task engine (Oct 31, 2026 — DRAFT, stacked on 3B)

- Persisted tasks + derived rows merged with suppression; priority-ordered sections; inline task actions. No Code.gs change.
  `CHANGELOG-crm-my-day-tasks.md`.

## Outpatient CRM program (issue #141) — Phase B: Tasks / Activity / contact history (OP-CRM-3B, Oct 31, 2026 — DRAFT, stacked on 3A)

- `Tasks` + `Activity` sheets (append-only, auto-created), 8 proxy-key actions, idempotent writes, server actor, money tasks
  scoped; CRM block on every lead/client card (`public/crm-activity.js` pure model). Code.gs change → Apps Script release
  phase after an approved merge. `CHANGELOG-crm-tasks-activity.md`.

## Outpatient CRM program (issue #141) — Phase A: server-side money scope (OP-CRM-3A, Oct 31, 2026 — DRAFT)

- Closes gap G3: `lib/money-scope.js` + `server.js` enforce that דנה's session never receives or writes money (403 on money
  actions, deep strip on every answer incl. cache/stale, pay constants refused, `moneyScope` stamped on writes, Code.gs
  `_saveAll` preserves stored money for `ops`). Fail-closed for unknown/retired names. Code.gs change → Apps Script release
  phase after an approved merge. `CHANGELOG-crm-money-scope.md`.

## Outpatient: «היום שלי» CRM opening screen (OP-CRM-1, Oct 29, 2026 — DRAFT, not released)
## Outpatient: light CRM theme, Dashboard format, own palette (OP-CRM-4, Oct 29, 2026 — DRAFT)

- `public/style.css` tokens → light (sage page `#EDF4EF`, forest action `#157A52`; deliberately not the Dashboard's slate/teal);
  right-side menu with icons on desktop, mobile unchanged; AA contrast pinned (`test/crm-theme.test.js`). SW v21 → v22.
  No Code.gs change. `CHANGELOG-crm-theme.md`.

## Outpatient: «היום שלי» CRM opening screen (OP-CRM-1, Oct 29, 2026 — merged `a487a3a`, SW v21)

- First tab of ezone-outpatient becomes the CRM opening screen on the Dashboard CRM model (`public/my-day.js`, pure UMD,
  tested): cards + urgent band + domain queues (leads/intros, plans to activate, renewals & collection, approvals,
  continuation). No urgency by lead age; null-not-0; money hidden for דנה (display only). SW v20 → v21. No Code.gs change.
- Stage-0 mapping + handoff audit: `docs/crm/OUTPATIENT-STAGE0.md`. Dashboard → Outpatient `createLead` is fail-closed and
  validated (**verified**), but: **G1** owner (`assignedTo`) is lost across the handoff; **G2** no status flows back to the
  Dashboard; **G3** Outpatient has no server-side money separation for דנה. Planned: OP-CRM-2 (G1+G2, both repos, Code.gs
  release), OP-CRM-3 (Tasks/Activity + contact log port, G3), OP-CRM-4 (light theme).


## Outpatient: preferred house `preferredHouse` (בית מועדף) (PR132 merged Oct 26; original feature record)

- Branch `feat/preferred-house` (base `claude/youthful-volta-laarnk` @ `8b68cd7`, live SW v18 → **v19**).
- Schema (append-only): `CLIENTS_HEADERS` gains `preferredHouse` at position **38**; also appended
  last on `CLIENTS_REMOVED_HEADERS`, `LEADS_HEADERS`, `REMOVED_LEADS_HEADERS`. No migration; old rows blank.
- Allowed values (exact): קיסריה עפרוני · קיסריה ריהאב · רעננה אשר · רעננה הפרדס · רמות השבים · or blank.
- **Dashboard → Outpatient `createLead`** accepts one more OPTIONAL body field `preferredHouse`. Absent/blank:
  unchanged behaviour. Any other value: `{ ok:false, error:'invalid_preferred_house' }`, no lead written.
  Auth unchanged (`CREATE_LEAD_SECRET`, fail-closed, checked first). Still no phone dedupe. The value rides on
  the lead and moves to the client on activation. The Dashboard does not send it yet — a Dashboard change
  is needed to use it.
- Edits: new internal action `setPreferredHouse` (proxy key, single-cell write under LockService, refused while
  a financial operation is active). `saveAll` never changes it on an existing row.
- Release: Node first, then dispatch **Deploy Apps Script** (`apps-script/**` changed). Details:
  `CHANGELOG-preferred-house.md`.

## Outpatient → Therapists: `plannedExitDate` (Oct 18, 2026)

- `getTreatmentPlans` gains one optional key: `plannedExitDate`. It is the
  planned discharge date (`'yyyy-MM-dd'`) of an ACTIVE client, and `''` when
  there is none, the value is invalid, or the client is not active. No existing
  key changed. It comes from a new append-only Clients column (position 37) set
  in the edit-client modal. `exitDate` is still the actual discharge date.
  Details: `CHANGELOG-planned-exit-date.md`.

# E-ZONE Ecosystem Status — updated September 10, 2026

Add this file to the knowledge of EVERY E-Zone app Project (all eight), replacing
the July 22 version, so any future chat/session starts from the true state. This
Sep 10 revision is the UNION of every repo's copy (the per-repo sections that had
drifted — Dashboard git history, Therapists roster source, Managers Sep 5–10 work,
Logistics access code — are folded in below); the same file now lives in all repos.

## Deployment ground truth (branches re-verified July 22, 2026)

| App | Repo | Deploys branch |
|---|---|---|
| Outpatient | ezone-outpatient | **claude/youthful-volta-laarnk** (UNIFIED — see below) |
| Dashboard | E-Zone-Dashboard | claude/build-ezone-dashboard-QOg5s |
| Therapists | ezone-therapists | claude/inspiring-tesla-jipobw |
| Managers | ezone-managers | main |
| Staffing | ezone-staffing | main |
| Kitchen | ezone-kitchen | main |
| Coordinators | ezone-coordinators | main |
| Logistics | sandrabrayer-ezone-logistics | main |

⚠️ Verify the Railway-connected branch in the Railway dashboard before any work —
it is NOT stored in the repo and has been silently switched before (July 3:
outpatient was switched dashboard-hKjf9 → volta, orphaning a day of work). The
clasp CI deploy workflow, by contrast, DOES store the deployed branch (its
`branches:` list) in the repo — see "Apps Script deployment" below.

## Apps Script deployment — clasp CI (Outpatient: EXPLICIT dispatch, no push trigger)

> **Correction (Oct 2026).** The sections below describe the July 2026 rollout in
> which a push to the deployed branch triggered the deploy. **That no longer holds
> for Outpatient:** `deploy-apps-script.yml` has **no push trigger** (it deadlocked
> with Railway's *Wait for CI*, PR #115). After an approved merge and once
> `GET /api/version` serves the merge SHA, the releasing agent/operator runs
> *Actions → Deploy Apps Script → Run workflow* on `claude/youthful-volta-laarnk`
> with `expected_commit` = the full merge SHA. Nothing is ever pasted by hand and
> no new deployment is created. Check each other app's own workflow before
> assuming either behaviour. See `DEPLOY.md`.

(Historical, July 2026 — kept for the clasp setup details:)

Every E-Zone app's Apps Script backend deploys from GitHub Actions via
clasp (Outpatient: on explicit dispatch, see the correction above). No more hand-pasting `Code.gs` into the editor. The rollout is complete
and was verified green across all six apps on 22/07/2026 (ezone-therapists
already ran this exact setup — it was the template the six were matched to).

- **GitHub Actions + clasp (Outpatient: explicit dispatch, not automatic)** — `.github/workflows/deploy-apps-script.yml`,
  clasp pinned to `@google/clasp@3.3.0`, hardened workflow: it fails loudly and
  early (before touching the live deployment) if a secret is missing or
  `CLASPRC_JSON` isn't valid JSON, and it requires clasp's `Deployed …@<version>`
  confirmation on the redeploy step — so a rejected deployment ID can never pass
  as a green no-op. Runners use `actions/checkout@v5` + `actions/setup-node@v5`
  (Node 24 native — clears the Node 20 deprecation warning) with the clasp
  toolchain on `node-version: '22'`.
- **Trigger** — *historical (July 2026):* a push/merge to the deployed branch that
  touched `apps-script/**`. **Outpatient today:** `workflow_dispatch` only, with a
  required `expected_commit` input and a pre-credential readiness gate (see the
  correction above). A `concurrency` group serializes runs so two dispatches can't
  race the same deployment.
- **Redeploys the EXISTING deployment (same `/exec` URL)** — `clasp push -f`
  uploads `apps-script/**`, then `clasp deploy -i <DEPLOYMENT_ID>` republishes
  the existing deployment as a NEW VERSION. The deployment ID is reused, so **the
  `/exec` URL never changes** and no consumer (Railway `APPS_SCRIPT_URL`, sibling
  apps) has to be re-pointed.
- **Secrets (per repo)** — `CLASPRC_JSON` (clasp OAuth tokens from a local
  `clasp login`) + `DEPLOYMENT_ID` (the existing Web App deployment ID, starts
  with `AKfyc…`). Both live ONLY in GitHub Secrets, never in git; the workflow
  `rm`s the runner's token copy at job end (`if: always()`).
- **Token-refresh procedure** — clasp OAuth tokens expire / can be revoked. To
  refresh: run `clasp login` locally (clasp 3.x) → copy the fresh
  `~/.clasprc.json` → update the **`CLASPRC_JSON`** secret **in all six repos**
  (the SAME value everywhere — they share one deploying Google account) → re-run
  the failed deploy job. `DEPLOYMENT_ID` and the per-repo Script IDs are
  unchanged.

### Per-app deployed branch (verified 22/07/2026)

| App | Repo | Deployed branch |
|---|---|---|
| Staffing | ezone-staffing | `main` |
| Kitchen | ezone-kitchen | `main` |
| Coordinators | ezone-coordinators | `main` |
| Outpatient | ezone-outpatient | `claude/youthful-volta-laarnk` |
| Logistics | sandrabrayer-ezone-logistics | `main` |
| Dashboard | E-Zone-Dashboard | `claude/build-ezone-dashboard-QOg5s` |

Each app's workflow `branches:` list and its `.clasp.json` Script ID are the
source of truth for that app's deploy; the deployment ID lives only in the
repo's `DEPLOYMENT_ID` secret. Setup, token-refresh, and the manual fallback are
documented per repo in `DEPLOY.md`.

### ⛔ OBSOLETE — manual copy-paste redeploy (superseded by clasp CI)

The old manual procedure — open the Apps Script editor, paste `Code.gs`, Save,
Deploy → Manage deployments → New version of the EXISTING deployment — is
**SUPERSEDED** by the clasp CI above and must no longer be used for routine
deploys. It is retained only as an emergency fallback (see each repo's
`DEPLOY.md` → "Manual fallback", which uses clasp locally, not the editor). The
CI path is the ecosystem's standard; hand-pasting was the ecosystem's most
error-prone operation (accidental "New deployment" → the `/exec` URL changes →
every consumer breaks).

## Coordinators (רכזים) — Sep 10, 2026: PRs #139–#148 shipped (all merged to `main`, Code.gs redeployed)

Ten coordinators PRs merged Sep 9–10, 2026, one at a time off `main`, Railway
auto-deployed each, and every `Code.gs` change went out as an isolated commit +
manual "Deploy Apps Script" run afterwards (no auto-deploy trigger — policy unchanged).
Suite at #148: **1221 tests green** (`node --test --test-concurrency=1`).

| PR | What shipped | Code.gs |
|---|---|---|
| #139 | **Guide roster is staffing-owned.** `getGuides` syncs from staffing's read-only `getGuidesForCoordinators` feed on every read (name match, phone as secondary key, upsert under LockService; local rows never deleted/renamed; feed down → zero writes, `rosterSource:'local'` + amber notice). Add / remove / rename retired in the app (410 routes, denylist); only «עריכת מינימום» stays. Inactive guides greyed in the picker, red chips on today/future. | yes |
| #140 | **Guide-name migration** `migrateGuideNamesNow(dryRun)` — editor-run, dry-run default; aligns three guide spellings to staffing's and deactivates one departed guide; rewrites references house-scoped across ShiftAssignments / SwapRequests / PickupRequests / Constraints / TrainingRecords. | yes |
| #141 | **קופה קטנה limit 1,000 → 2,000 ₪/month** — single `PETTY_CASH_LIMIT` constant (guard test forbids other literals), admin-only `POST /api/petty-cash/migrate-limit` (dry run unless `confirm:true`), Guide §14. | yes |
| #142 | **Perf**: `getHouseBundle` (one execution per house open) + `getCorrectionState`, sheet cache TTL 300 s, staffing sync `tryLock(2s)`; proxy request **coalescing**, targeted invalidation (`WRITE_INVALIDATES`), stale-while-revalidate (`X-Cache: HIT / STALE / MISS`), warm-up ≤3 in flight. Diagnosis + Railway verification in `docs/perf-bundle.md`. | yes |
| #143 | **Soft delete** in תקציב רווחה + קופה קטנה — 🗑 with a required reason (2–120), `deletedAt/deletedBy/reason` appended columns, summaries skip deleted rows, «רישומים שנמחקו» collapsed section, amber «תיקון עודף» instead of a negative balance. | yes |
| #144 | **Hard block on manual edits** — double shift + one free day per week (+ cap 6) enforced on every manual path (tap-to-correct, draft override, post-publish correction, swap request, swap approval) via `getCorrectionState`; no override flag; picker greys violators with the reason; one shared Hebrew reason map (`REASON_HE`). | no |
| #145 | **WhatsApp group send** — «📤 שליחה לקבוצת המדריכים — כל החודש»: the full schedule (every date × shift, ❗ on unfilled from the board model), `wa.me/?text=` without a number, «העתקה», weekly parts «חלק i/n» over 1,200 chars; the same week button on the ראשי card and the weekly view. Pure builder `lib/whatsapp.js scheduleMessage`. | no |
| #146 | **Team-meeting day per house** — `Houses.MEETING_DAY` (raanana Tue · ramot Mon · rehab Tue · pardes Sun · efroni Thu) is the source of truth; scheduler soft term 50,000 (≥1 shift/week on the meeting day, below the 100,000 minimum, above load); «ישיבת צוות» chip on the board, ראשי and «המשמרות שלי». | no |
| #147 | **Visit order + psychiatrists** — `InpatientSessions.visitOrder` (appended), `inpatientSession` op `move`, «פסיכיאטר/ית» tag from `Therapists.role`. (Superseded on the UI side by #148: order is now by time.) | yes |
| #148 | **לוז מטפלים restructured, therapist-first + timed** — `InpatientSessions.time` (appended, 'HH:MM' text) **required** on add, **no two sessions of one therapist at the same time on a day**, op `setTime`; UI = «שיבוץ לפי מטפל/ת» cards (workdays from `TherapistWorkdays` → «HH:MM · מטופל» slots, off-day confirm) + derived read-only «לוז שבועי» with filters; legacy rows «ללא שעה» + «הגדרת שעה». **Also: house labels always Hebrew** — `Houses.label()` everywhere, staffing ids (`asher` / `ofroni` / `hapardes`) mapped at read, `hapardes → pardes` in the staffing sync map, `test/house-label-guard.test.js`. | yes |

### Script Properties added in this run (never in code)

| App | Property | Purpose |
|---|---|---|
| **Staffing** | `COORDINATORS_READ_SECRET` | Unlocks ONLY the read-only `doGet?action=getGuidesForCoordinators` feed (name · phone · active · houses · startDate — no financial data). Set on the staffing Apps Script (staffing PR #26). |
| **Coordinators** | `STAFFING_SHEETS_URL` | The staffing Apps Script `/exec` URL the guide sync calls. |
| **Coordinators** | `STAFFING_GUIDES_SECRET` | = staffing's `COORDINATORS_READ_SECRET`. Missing / mismatched → sync skipped, local roster served, amber «לא סונכרן מהסטאפינג» notice. |

Both coordinators properties are set and verified (roster line shows «מנוהלת במערכת
הסטאפינג»). The `script.external_request` scope was authorized once by running
`previewStaffingGuideSyncNow` from the editor. No Railway variables were added.

### Coordinators conventions confirmed this run

- One PR at a time, branched off `main`, PR base `main`; explicit-path `git add`;
  CHANGELOG + Guide.html + tests in every PR; SW cache bumped on any asset change
  (now `v120`); `Code.gs` changes in isolated commits, deploy manual after merge.
- Sheets headers are append-only — new columns this run: `WelfareLog` /
  `PettyCashLog` (`deletedAt`, `deletedBy`, `reason`), `InpatientSessions`
  (`visitOrder`, `time`). `_ensureSheet` writes a new header cell on the first
  write after deploy; `_isTimeHeader` pins `time` columns to text.
- The staffing feed is the roster's source of truth; `InpatientAssignments` stays
  dead; no financial data beyond תקציב רווחה + קופה קטנה.

## Outpatient: the two production lines are UNIFIED (July 4, PR #56)

- `claude/ezone-outpatient-dashboard-hKjf9` and `claude/youthful-volta-laarnk`
  had **no common git ancestor** (unrelated histories) and both accumulated real
  features. PR #56 merged dashboard INTO volta (`--allow-unrelated-histories`).
- **claude/youthful-volta-laarnk is now the single canonical production branch.**
  Treat `dashboard-hKjf9` as dead — do not commit there.
- Restored dashboard features now live on volta: createLead endpoint
  (fail-closed via `CREATE_LEAD_SECRET`), LockService around `_saveAll`,
  persisted paymentStatus/paymentDate/nextBillingDate, backdated payment dates,
  renewal anchored on stored nextBillingDate, card extra-charge paid/unpaid
  toggle, optimistic saves, urgency-sorted patient cards, two-panel patient-card
  redesign, סניף location dropdown/source-of-truth, frequency unit שבוע/חודש.
- **CLIENTS_HEADERS is APPEND-ONLY** (33 cols). `_readAll/_writeAll` map the
  live sheet BY POSITION and `_ensureSheet` never migrates data — NEVER reorder
  or remove mid-array columns; append only. Guard tests enforce the exact order.

## Outpatient: PAYMENTS_HEADERS is APPEND-ONLY too (תקופת כיסוי, Sep 2026)

- `coverageStart` / `coverageEnd` appended to `Payments` (positions 14–15) —
  the period a payment ACTUALLY covered, ported from E-Zone-Dashboard PR #135.
  Same append-only rule as `CLIENTS_HEADERS`: `_readAll` maps BY POSITION, so
  never insert or reorder — append only. Guard tests pin the exact order.
- Both columns are **text-forced** (`PAYMENT_TEXT_COLUMNS`,
  `_ensurePaymentsSheet` + per-row before write): a date-typed cell would read
  back as a Date, serialize UTC and drift −1 day in Israel — here that moves
  revenue between months.
- **Blank is legal and is never backfilled.** Every pre-existing row keeps blank
  cells and reads as the previously inferred cycle
  (`[dueDate, dueDate + 1 month − 1 day]`), derived on read.
  `CreditsLedger.paymentCoverage` is the single source of truth for the credits
  ledger, הכנסות חודשיות and the גבייה row alike.
- חיוב נוסף חד פעמי is unchanged: it covers its own due day, is never
  stamped with a window and is never split across months.
- Validation is server-authoritative (`_coveragePeriodError`, before the lock
  and before any write), mirrored client-side, pinned by a 441-pair parity
  sweep. No new endpoint; `server.js` unchanged.

## Outpatient → Therapists: validated join phone + `phoneIssue` (Sep 28, 2026)

- The therapists roster is keyed by phone and silently DROPS a row with none.
  `getTreatmentPlans` and `getDebtStatus` (its two base sources) now emit the
  SAME validated phone, following one rule (`public/phone-issue.js`, mirrored in
  `Code.gs` `_crossAppPhone`):
  - candidates are `phone`, then `treatmentContactPhone` (never `payerPhone`);
  - normalization is `_recoverPhone`: separators stripped, `+972`/`972` → `0`,
    a lost leading zero restored;
  - a value is accepted only if it matches `/^0\d{9}$/`; otherwise `''`, never
    a guess.
- `getTreatmentPlans` gains ONE key: `phoneIssue` = `''` | `'missing'` |
  `'invalid'`, so the therapists app can list patients it cannot key (a
  therapists-side follow-up; its roster ignores the key today).
  `getDebtStatus` keys are unchanged. `CLIENTS_HEADERS` is untouched.
- The live audit found 13 of the 14 hidden outpatient patients have NO phone
  in any column. The fix is data entry; outpatient cards now show an amber
  «חסר טלפון» / «טלפון לא תקין» chip. Details:
  `CHANGELOG-treatment-plans-phone-issue.md` (ezone-outpatient).

## Outpatient therapist-payout subsystem (shipped July 1–4)

- "תשלומי מטפלים" tab: monthly per-therapist totals (pre-VAT / with VAT),
  detail toggle, mark-forwarded-to-payroll, Excel/CSV export (UTF-8 BOM).
- Pipeline: therapists app marks a session → posts `recordSessionOutcome`
  (secret `SESSION_OUTCOME_SECRET`, set on BOTH Apps Scripts, fail-closed) →
  outpatient writes a `SessionLog` row → payout tab reads `getSessionLog`.
- Report order (2026-11-15, pending release): the push carries `reportRevision`; an OLDER
  revision than the row's stored one is refused (`stale_report_revision`). Appended SessionLog
  column `reportRevision`. See `CHANGELOG-report-revision.md`.
- **Pay rates live in the `TherapistRates` sheet** (name / flatRate /
  intakeRate / followupRate), auto-seeded, cached 120s (edits apply ≤2 min).
  Names must EXACTLY match the therapists app's full names (e.g.
  'ד"ר מיכאל שפרינץ', 'הילה תבור'). Unknown names fail closed. ~14 newer
  therapists still have blank rates — fill before their sessions can record.
- Credit/quota engine: `creditsOwed` persisted per client, single-cell writes.
- Perf: `loadAll` is PARALLEL (Promise.all, guard-tested); session save writes
  one cell, not the whole Clients sheet.
- Deferred: "+ הוסף סשן חסר"/"תיקון סשן" correction modal; historical backfill
  of sessions recorded before the pipeline existed.

## Managers bonus overhaul shipped July 4, 2026 (PRs #5, #7)

- ALL bonus math now lives ONLY in the frontend (`lib/bonus-eligibility.js`);
  the Apps Script backend's bonus fields (qualifies, lockedIn, projectedBonus,
  quarterly*) are ignored everywhere — backend supplies raw data only
  (avgDaily, treatmentDays, treatmentDaysSoFar, manager names). This ended the
  recurring two-systems-out-of-sync bug. Pending: strip the dead bonus code
  from the live "ezone dashboard" Apps Script.
- Model: tier by average daily occupancy — Ramot 17/19/20, Ra'anana 10/12/14,
  Efroni, Rehab & Pardes 10/12/13 → 2,000/2,500/3,000₪. Treatment-days gate is FIXED
  per house: threshold × 30 (Ramot 510, others 300), independent of month
  length and tier.
- Settled previous-month bonus ("בונוס לתשלום") is the headline: trophy
  winners banner (house + manager + amount), per-card rows, KPI total —
  computed on the 1st for the finished month.
- Quarterly 5,000₪ computed locally: windows anchored May 2026 (May–Jul,
  Aug–Oct…), each finished month's settled bonus must be ≥2,000₪; first
  possible payout end of July 2026. Frontend fetches each finished window
  month via `managersOverview&month=YYYY-MM`.
- Day counts run from the 1st (never front-dated); readability pass
  (text-mute 0.72, small fonts 12–13px). Tests: 36 via `node --test`.
- Efroni house-id checked: data-entry app and backend both use 'arfoni'
  consistently — no mismatch.

## Managers: bonus month labelling (September 8, 2026)

- **Settled vs running month are now two labelled blocks everywhere**
  (`בונוס אוגוסט 2026 — סופי (לתשלום)` / `ספטמבר 2026 — חודש נוכחי (בתהליך)`).
  A settled month shows a final state only (`זכאי · מדרגה X · Y ₪` or
  `לא זכאי · המכסה לא הושלמה (441/510)`) — never `בדרך`/`בתהליך`/`חסרים`.
  Hero banners lead with the settled month; running-month progress is a
  secondary line with the month name and `בתהליך`.
- **Running month = ACTUAL days-so-far from the 1st + a separately labelled
  `צפי לסוף החודש` projection.** A tier is shown as achieved only when
  settled-and-met or locked in; otherwise `מדרגה הבאה: N (P מטופלים/יום) ·
  ממוצע נוכחי X`.
- **Single days-so-far figure**: `public/bonus-view.js` → `daysSoFar` (daily
  chart summed to today; else the feed's `treatmentDaysSoFar` capped at
  elapsed × capacity) feeds the KPI, hero, progress bar and house card. The
  feed's raw `treatmentDaysSoFar` is front-dated (366 vs 102 on 8 Sep) and is
  no longer shown as-is.
- **Stray "2500" under the manager name**: the card rendered the feed's
  `type` field verbatim. House type now comes from `HOUSE_LABELS` only; feed
  manager/name strings pass through `BonusView.safeLabel`. Tests assert no
  backend bonus field reaches the DOM (`test/app-render.test.js`).
- New module `public/bonus-view.js` (labelling only; math stays in
  `lib/bonus-eligibility.js`). Tests: 113 via `node --test`. SW cache v7.
  Details: `docs/bonus-month-labelling.md`. Still pending: strip the dead
  bonus code from the live dashboard Apps Script (unchanged by this work).

## Managers: occupancy history picker (September 10, 2026)

- Every house tab opens with a **"היסטוריית תפוסה"** card: a month picker
  (current month back to the May 2026 quarterly anchor, up to 12 months)
  that shows a past month's daily occupancy chart, `ימי טיפול` vs the fixed
  gate, daily average and settled status — always `(סופי)`, never `בתהליך`.
- Data: `managersOverview&month=YYYY-MM` (shared `fetchMonthOverview_`
  helper); the daily chart from that payload or one
  `managersHouse&house=…&month=…` attempt accepted only when its `month`
  matches. Fetch errors show an explicit error state. **The picker never
  touches the bonus KPIs / hero / cards** (snapshot-tested). SW cache v9,
  tests 125. Details: `docs/occupancy-history-view.md`. Backend unchanged:
  whether the month overview carries a per-house `dailyChart` is decided in
  the dashboard Apps Script.

## Managers: bonus history month picker (September 10, 2026)

- **"חודש בונוס" picker on the overview and on every house tab**: the
  running month (default) plus every finished month back to the May 2026
  quarterly anchor, no cap. One page-wide selection; `חזרה לחודש נוכחי`
  restores the live view. A finished month renders the WHOLE page settled
  through `BonusView.settledMonthView` — `יולי 2026 — סופי`, tier reached,
  amount, gate result — KPIs, winners banner, network chart, house cards,
  house hero, month split, days bar, tier track, quarterly block
  (anchored to the selected month's window, with `מאי ✓ · יוני ✗ · יולי ✓`
  marks) and breakdown. Never `בתהליך` / `בדרך` / `חסרים` / `צפי`; the
  next-tier card is hidden; days-so-far of a finished month = full-month
  total.
- Data: the existing `managersOverview&month=YYYY-MM` fetch only (selected
  month + finished months of its window, ≤ 3 requests), cached per month in
  memory for the life of the page; explicit error state, retried on
  re-select. **No new endpoints, no Apps Script changes.** The running month
  is byte-for-byte unchanged (snapshot-tested). SW cache v10, tests 136.
  Details: `docs/bonus-month-labelling.md` → "Bonus history month picker".

## Managers: house roster (5 houses, current as of September 5, 2026)

The Managers app (`ezone-managers`) covers FIVE houses. Hardcoded fallbacks
live in `HOUSE_LABELS` (`public/app.js`) and `HOUSE_BONUS`
(`lib/bonus-eligibility.js`); the live feed's `manager` field, when present,
still takes precedence over the hardcoded name. `test/house-coverage.test.js`
and `test/ecosystem-status-doc.test.js` fail CI if any enumeration (or this
table) drifts.

| Key | House | Manager | Type | Eligibility threshold | Capacity |
|---|---|---|---|---|---|
| raanana | רעננה אשר | שחר | בית מאזן | 10 | 14 |
| ramot | רמות השבים | אורן | בית מאזן | 17 | 20 |
| efroni | קיסריה עפרוני | חנן | תחלואה כפולה | 10 | 13 |
| rehab | קיסריה ריהאב | רנטה | גמילה | 10 | 13 |
| pardes | רעננה הפרדס | חן | תחלואה כפולה | 10 | 13 |

- רעננה הפרדס (`pardes`) was added August 24, 2026 with Efroni's bonus
  parameters; the shared dashboard Apps Script must return `pardes` in
  `managersOverview` / `managersHouse` for its live data to appear.
- Manager history: raanana עידו → שחר (Aug 24, 2026); ramot שחר → אורן
  (Aug 25, 2026). Ra'anana's שחר and Ramot's former שחר are different people.
- Efroni's backend house-id is `arfoni` (data-entry app and backend agree);
  the frontend key is `efroni`.

## Apps Script topology (July 4)

- Outpatient Apps Script: **ONE active deployment** (URL ending FOwWYIw/exec);
  two accidental extra deployments created July 4 were archived. All three
  consumers point at it: outpatient `SHEETS_URL`, therapists
  `OUTPATIENT_SHEETS_URL`, dashboard `OUTPATIENT_LEAD_URL`.
- Dashboard backend: ONE Apps Script serves Dashboard (SHEETS_URL), Managers
  (APPS_SCRIPT_URL), Therapists (DASHBOARD_SHEETS_URL) — rotate together.
- Secrets (Script Properties, never in code): SESSION_OUTCOME_SECRET (new,
  both outpatient+therapists), CREATE_LEAD_SECRET (outpatient — set it to
  enable Dashboard→Outpatient lead handoff), DEBT_STATUS_SECRET,
  TREATMENT_PLANS_SECRET, OCCUPANCY_SECRET, OUTPATIENT_LEAD_SECRET,
  WINBACK_SOURCE_SECRET, APP_PIN (Railway; Logistics uses SHARED_ACCESS_CODE —
  its shared login code, which replaced APP_PIN there). Coordinators' staffing
  pair (STAFFING_SHEETS_URL / STAFFING_GUIDES_SECRET) and staffing's
  COORDINATORS_READ_SECRET: see the Sep 10 coordinators section above.

## Therapists: roster source = the ezone-staffing feed

- The Therapists app's therapist list is SYNCED from ezone-staffing (workers
  with role מטפל/ת) on every getData — `getTherapistsForTherapists`. Names are
  edited in the STAFFING app; `active` is overwritten by every sync (exact-name
  upsert, add/deactivate/reactivate only — never a row delete or rename; all
  downstream matching, incl. outpatient TherapistRates, is exact-string, so
  renames go through staffing + `migrateTherapistNames` + a TherapistRates row
  rename together).
- Secret pairing: staffing's `THERAPISTS_READ_SECRET` = therapists'
  `STAFFING_THERAPISTS_SECRET` (plus `STAFFING_SHEETS_URL` on the therapists
  Apps Script). Unset/unreachable ⇒ NO writes; the last-synced list is served
  and the UI shows an amber "לא סונכרנה" toast. (The coordinators app follows
  the same pattern for guides — see the Sep 10 section.)

## Dashboard git history: the deploy branch is an ORPHAN SNAPSHOT (verified Aug 9, 2026)

`claude/build-ezone-dashboard-QOg5s`'s root commit (`62f5f7b`, "Merge pull
request #18", June 17 2026) has **no parents** — the branch began life that day
as a flattened snapshot of everything through PR #18. The original PR #1–#18
history (phase-2a…2e work) is git-disconnected from it; the old `feature/phase-2*`
and early `claude/*` branches still carry that severed line, which is why they
show alarming "50–64 commits not on the deploy branch" counts. **This is an
artifact, not lost work** — an Aug 9 audit verified the snapshot contains the
full pre-#18 content and that every documented feature since is present at HEAD.
Do not launch a lost-work hunt (or merge one of those stale branches) because of
those counts; content-level comparison, not commit ancestry, is the correct
check against pre-June-17 branches.

## Known pitfalls (hard-won, extended July 4)

- **[OBSOLETE for routine deploys — Apps Script is published through the clasp
  workflow (Outpatient: explicit `workflow_dispatch` with `expected_commit`, no
  push trigger); see "Apps Script deployment" above. Never paste Code.gs by hand.
  Kept as history / emergency fallback only.]** Apps Script NEVER auto-syncs from GitHub: paste Code.gs →
  Save → deploy a NEW VERSION of the EXISTING deployment. Wrong choices seen this
  week: new deployment (URL changes, consumers break) and access flipped off
  "Anyone" (consumers get Google's HTML page → "Non-JSON from Apps Script").
- GitHub web editor nests paths when creating files inside a folder — type only
  the filename when already in the folder. Browser re-downloads add " (N)"
  suffixes — drag FOLDERS to the upload page, not loose files.
- Claude Code opens PRs against the repo DEFAULT branch — always verify PR base
  = the deployed branch. PRs #33/#55 were closed for this; #56 was correct.
- Railway variable changes apply only to deployments started after saving.
- PIN inputs have maxlength (Outpatient 6, Dashboard 6) — keep APP_PIN within.

## Next tracks (in priority order)

1. **Outpatient housekeeping**: set GitHub default branch = volta; delete stale
   claude/* branches (incl. dashboard-hKjf9 after a grace period); fill the
   blank TherapistRates rows; review `matchStatus:"no_match"` SessionLog rows.
2. **Outpatient mobile/PWA** ("the phone option"): manifest + service worker +
   letter-E green icons + mobile CSS pass — same recipe as therapists.
3. **Therapists carryovers**: `_cancelFutureBookings` on patient delete (verify
   deployed); live end-to-end quota test (Yarden→Vered); plan-change history.
4. **Logistics**: mobile-responsive, then hardening (חירום auto-approval,
   LockService, deferral wake-up).
5. **Managers + Logistics auth** to the ezone-staffing standard.
6. **Design tokens** across apps; then feature tracks (plan-compliance,
   occupancy forecast, debt aging). Managers bonus distance-to-target: shipped
   July 4.
7. **Dashboard Apps Script cleanup**: strip dead bonus logic (frontend now
   ignores it); keep raw-data endpoints only.
# OUT tasks 2/3 candidate — 2026-11-20 (not released)

Source of work: #152 / Dashboard #331, branch `codex/out-payment-workflow-20261120`,
deployed base `3e393011`. Existing ledger/journal and workflows retained. Monthly
coverage intent and four workflow integrity fixes are under acceptance; no
production mutation. [Evidence, cross-app gaps, release and rollback](docs/OUT-PAYMENT-WORKFLOW-ACCEPTANCE-20261120.md).
Therapists task 4 remains separately owned. Native Google and live paired
acceptance must not be inferred from source/HTTP/browser fixture tests.

## Outpatient hotfix — journal vs appended payment columns (2026-12-06)

- Appending `balanceDueDate` to `PAYMENTS_HEADERS` (2026-12-02) made every older
  `FinancialOps` renewal row fail re-canonicalization → `financial_journal_corrupt`
  blocked every save. Fixed: stored renewal intents canonicalize with their own
  payment columns (in-order prefix, journal-era minimum). **Rule:** any append to a
  `*_HEADERS` list embedded in a stored journal intent must keep older intents valid
  (store the headers, or validate against the stored prefix). See
  CHANGELOG-journal-legacy-payment-schema.md.
