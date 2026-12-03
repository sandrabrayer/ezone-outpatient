# Money credits for ACTIVE patients — December 3, 2026

Oren's email of 01/12/2026, point 3: how to record a credit (זיכוי) for a patient (e.g. עידן דבש).
Sandra, 03/12/2026: a credit can come from **money overpaid for a hospitalization the patient left
early**, from **sessions that did not take place**, or from **a discount**. Each credit is chosen
**per credit**: taken off the next payment, or paid back on the 15th. **ורד and אורן** record them.

Draft. **Not merged, not deployed.** Node + browser + Apps Script (`Code.gs`). Two columns
**appended** to `Credits`.

## Before

The credits ledger only existed for patients who finished treatment (computed from the exit
date; paid back on the 15th). An active patient had no way to get a money credit. Session credits
(«קרדיט מפגשים» — E-ZONE cancelled / 24-hour notice) are separate and automatic; unchanged.

## Now

### Recording — card → «זיכוי»

Reason (one of the three, or «אחר» with a text), amount, and how it is given:

| How | What happens |
| --- | --- |
| **קיזוז מהתשלום הבא** (`deduct`) | Offered, ticked, in the next «חידוש ותשלום»: «לקזז זיכוי ₪500 (הנחה) — לגבות ₪2,500 במקום ₪3,000». |
| **החזר כספי ב-15 לחודש** (`payout`) | Waits in «גבייה» → «זיכויים לתשלום» like every refund; marked paid there. |

The window lists every credit of the patient and its state; a pending credit can be cancelled.
Recorded through the existing `saveCredit` (full money scope only — ורד, אורן; the operational
session and accounting controllers are refused by the server).

### Taking a credit off a renewal

- The renewal sends `creditOffset { id, amount }`. The source accepts it only when the credit is
  pending, `deduct`, this client's, exactly that amount, and not above the month's sum; the payment
  must then read `amountDue` = the monthly sum and `amountPaid` = the sum minus the credit
  (what the patient actually pays — and what accounting will see in the bank).
- The client's monthly price, coverage and next billing date follow the ordinary renewal rules.
- The credit is closed **inside the same locked journal step**, right after the payment row is
  verified: `status paid`, `method «קיזוז מתשלום»`, `paidDate` = payment date,
  `appliedPaymentId` = the payment. Idempotent on replay. A credit cancelled or changed between
  reserve and apply sends the operation to manual review — never a half-applied offset.
- Unticked: the full sum is recorded and the credit stays open for the next time.
- Not offered on a month that is already partly paid (partial-payment flow).

### Rules (source)

- A `deduct` credit can be closed **only** by a renewal (`deduct_credit_closes_at_renewal`).
- While pending, a credit may switch between `deduct` and `payout`; once closed its settlement is
  locked (`settlement_locked`), and a credit taken by a payment is frozen (`credit_applied_to_payment`).
- `appliedPaymentId` is never accepted from the browser.
- Existing rows read `settlement = payout` — exactly their behaviour until now.

### A hospitalization credit used in OUT (transfer from the Dashboard)

Sandra, 03/12/2026: a hospitalization credit is **started by ורד in the Dashboard**, and needs
**Sandra's approval of the exact amount — same as a payout**. The money then closes in the Dashboard
ledger («מומש בטיפולי חוץ») and opens here as a credit taken off the patient's next payments.

- New POST `receiveHospitalizationCredit`, server-to-server only, its **own** secret
  `HOSPITAL_CREDIT_SECRET` (Script Property, ≥ 32 chars; missing/short → `unauthorized`; the browser
  proxy key does not open it).
- Payload `{ creditUid, amount, phone, patientName, approvedAt, approvedBy }`. Validated: uid
  `crd-…`, amount > 0 in agorot, canonical phone, approval present.
- Matched by canonical phone to **exactly one** active client; none (or only finished/inactive) →
  `client_not_found`, several → `client_ambiguous`. Nothing is written on a refusal, so the Dashboard
  keeps its credit open.
- Creates `hospitalization_overpaid`, `settlement = deduct`, the approved amount, `createdBy =
  Dashboard`; `basis` = `{ source:'dashboard', creditUid, approvedAt, approvedBy, approvedAmount }`.
  No free text from the Dashboard is copied.
- **Idempotent** on `creditUid` (re-checked under the script lock): the same transfer again returns
  the same credit; a different amount for a still-pending one → `amount_mismatch`.
- A hospitalization credit can **no longer be recorded by hand** in OUT
  (`hospitalization_credit_from_dashboard`; removed from the «זיכוי» picker) — the same money can never
  be refunded in the Dashboard and deducted here. The Dashboard origin is a server-side argument,
  never a request field.

## Data

`Credits.settlement`, `Credits.appliedPaymentId` — **appended** after `updatedBy`.
New `creditType` values: `hospitalization_overpaid`, `sessions_not_held`, `discount`.

## Files

`apps-script/Code.gs`, `public/credits-ledger.js`, `public/app.js`, `public/index.html`,
`public/style.css`, `public/sw.js`, `.github/workflows/test.yml`, `docs/USER-GUIDE.he.md`,
`EZONE-ECOSYSTEM-STATUS.md`, `CHANGELOG.md`.

## Tests

- `test/active-patient-credit.test.js` (9; +2 for the Dashboard transfer — success/idempotent/
  renewal offset, and every fail-closed path): recording, settlement rules, renewal offset (success,
  idempotent replay, every refusal, a whole-month credit), change between reserve and apply → review,
  module helpers, scope.
- `test/active-patient-credit-browser.test.js` (2, CI browser job): card «זיכוי» → deduct + payout
  credits → renewal takes the deduct one; payout waits in «זיכויים לתשלום»; unticking leaves it open.
- Pins updated: `credits-ledger` (23 columns, editable `settlement`), `op-bill01-same-paid-date-advance`.

## Release

Apps Script changed → after an approved merge and once Railway serves the merge commit, dispatch
«Deploy Apps Script» with `expected_commit` = the merge SHA. Until then the button shows but a save
with a new type is refused by the old source — release the Apps Script immediately.
