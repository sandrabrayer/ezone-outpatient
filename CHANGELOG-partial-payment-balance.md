# Partial payment with an agreed balance date — December 2, 2026

Sandra, 02/12/2026: allow a patient to pay part of the month — record it, record when the
balance will be paid, remind to collect it, and allow editing. If the balance is still unpaid
after the reminders, alert the therapists app to stop treatment and remind to check that it
really stopped.

Draft. **Not merged, not deployed.** Node + browser + Apps Script (`Code.gs`). One column
**appended** to `Payments`.

## Before

- «גבייה» had a «שולם חלקית» status with a paid amount, but no date for the balance and no
  payment date for the part received.
- «חידוש ותשלום» (the card) could only record a full payment.
- Any partial row counted as debt at once: the card showed «עצור טיפול» and the therapists
  app blocked booking the same day.
- Nothing reminded anyone to collect the balance, and nothing followed a stop alert up.

## Now

### Recording (two entry points, one write path — `savePayment`)

| Where | What |
| --- | --- |
| Card → «חידוש ותשלום» → **«תשלום חלקי»** | Amount received now, payment date, **balance due date (required)**. Saved on the month's own payment row (the id the renewal would settle). The billing date does not move. Further parts add up on the same row; the agreed date is offered again. |
| «גבייה» → «שולם חלקית» | «שולם בפועל», «תאריך תשלום» (now stored for partial too), **«היתרה תשולם עד»**. The row is written only when complete; until then the missing field is named on the row. All three stay editable. |

Rule (browser and source): amount above 0 and below the month's sum; payment date not in the
future; balance date not before the payment date and at most 180 days ahead.

### Until the agreed date

- Card: «💳 שולם חלקית — יתרה ₪X עד DD/MM» instead of «עצור טיפול» (`renewalInfo` status
  `balance_pending`, listed with the due-soon renewals).
- Therapists app: **not blocked** — `getDebtStatus` treats the balance as an arrangement, not a
  debt, up to and including the agreed date.
- «היום»: «לגבות יתרה ₪X (שולמו ₪Y מתוך ₪Z)» for the collections owner, two days before and on
  the date.

### Settling

«חידוש ותשלום» shows «שולם עד כה … מתוך … · יתרה … עד …» and settles the SAME row in full
(the existing B2 path), keeping the period recorded with the first part; the billing date then
moves. A renewal (full receipt) may never carry a balance date (`invalid_renewal_payment`).

### If the date passes unpaid

- From the next day: card «🛑 עצור טיפול — יתרה ₪X לא שולמה (…עד DD/MM)», and the therapists app
  blocks booking (the existing debt gate).
- «היום» (any unpaid month, not only balances) follows the stop alert:

| Stop alert | «היום» says |
| --- | --- |
| none | «… — גבייה, או לשלוח הודעת עצירת טיפול» |
| sent, not yet handled in the therapists app | «… — נשלחה הודעת עצירה ב-DD/MM: לוודא שהטיפול נעצר (טרם טופלה באפליקציית המטפלים)» (+ «⚠️ N מפגשים דווחו מאז») |
| handled, sessions reported after it | «… — ⚠️ N מפגשים דווחו אחרי הודעת העצירה: לבדוק שהטיפול אכן נעצר» |
| handled, none since | «… — הטיפול נעצר: להמשיך גבייה» |

The stop alert itself stays a human decision (the existing «הודעת עצירת טיפול» button); it is
not sent automatically. `getMyStopAlerts` now also returns `sentOn` (a date) and, for a standing
stop alert, `sessionsSince` (a count of happened / no-show sessions reported after that day) —
still no names, notes or reasons.

## Data

- `Payments.balanceDueDate` — **appended** after `coverageEnd`, plain text `YYYY-MM-DD`
  (text-forced like the coverage columns). Normalized on every save: kept only on a partial
  row, `''` on every other status. Existing rows read `''`.
- A partial row **without** a date (legacy rows, intake) behaves exactly as before: a debt.

## Files

`apps-script/Code.gs`, `public/app.js`, `public/my-day.js`, `public/index.html`,
`public/style.css`, `public/sw.js`, `.github/workflows/test.yml`, `docs/USER-GUIDE.he.md`,
`EZONE-ECOSYSTEM-STATUS.md`, `CHANGELOG.md`.

## Tests

- `test/partial-payment-balance.test.js` (10): column, save/clear/validation, debt-gate dates,
  full settle clears the date, stop-alert date and count, «היום» rows and wording, the browser
  validator.
- `test/partial-payment-balance-browser.test.js` (2, CI browser job): the card flow end to end
  (refusals, two parts, full settle) on a phone viewport; «גבייה» save-when-complete and edit.
- Pins updated for the appended column / the two new stop-alert fields:
  `payment-coverage-period`, `collections-roles-verification`, `two-way-alerts`,
  `op-bill01-explicit-intent` (loads the new helpers of `renewalInfo`).

## Release

Apps Script changed → after an approved merge and once Railway serves the merge commit,
dispatch «Deploy Apps Script» with `expected_commit` = the merge SHA. Until the new `Code.gs` is
live the browser never sees a stored balance date and behaves as before.
