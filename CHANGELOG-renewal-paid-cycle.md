# «חידוש ותשלום» no longer dead-ends on a month that is already paid — December 2, 2026

Oren's email of 01/12/2026, point 1: «לא הצלחתי לבצע חידוש תשלום» for two patients —
why, and how to solve it in future.

Draft PR. **Not merged, not deployed.** Node + browser + Apps Script (`Code.gs`);
no sheet or header change.

## What was found (read-only, on the live records)

| Patient | State found | Result |
| --- | --- | --- |
| First | Card billing date **07/10/2026**; the October payment row is **paid** (14/10, covers 07/10–06/11). The billing date never moved to November. | «חידוש ותשלום» opened for **October** and every attempt was refused with «כבר קיימת רשומת תשלום לחודש הזה». No renewal could ever be recorded; the overdue lists counted the delay from October instead of November. Reproduced locally with a synthetic copy. |
| Second | Card billing date 27/11/2026, last row paid and covering to 26/11. | **Not reproducible.** The record is renewable now and a local copy renews in every variant tried (ordinary, earlier date, explicit period). The card was edited on 01/12 at 12:34, so the failure was most likely on its earlier state or a stale tab — and the reason was lost because it was only a toast. |

One of the 32 active patients was in the first state.

The cause of the first state is known and documented in `Code.gs`
(`_repairStaleNextBilling`): a payment row can be settled without the card's
billing date advancing. That one-off repair was written for one patient in May;
nothing told the operator when a card was in this state.

## Now

**1. The window explains instead of refusing.** When the billing date on the card
names a cycle whose single payment row is already paid, «חידוש ותשלום» shows:

> בכרטיס רשום מועד גבייה 07/10/2026, אבל התשלום הזה כבר נרשם: ₪3,500, שולם ב-14/10/2026,
> מכסה עד 06/11/2026. מועד הגבייה בכרטיס לא התקדם, ולכן אי אפשר לרשום חידוש. הכפתור מעדכן
> רק את מועד הגבייה ל-07/11/2026 — לא נוצר ולא משתנה שום תשלום. מיד אחר כך אפשר לרשום את
> החידוש הבא.

with one button, **«עדכון מועד הגבייה»**. After it, the ordinary form opens for
the following month.

**2. A refused renewal keeps its reason on screen.** The reason stays in the
window in red with its code in brackets — e.g. «החידוש לא נשמר: פרטי המטופל השתנו…
(קוד: renewal_snapshot_changed)» — until the next attempt or until the window is
reopened. The code is shown only when it is a bare identifier; free text from an
error is never echoed.

## How the billing date is moved (`advancePaidCycle`)

| | |
| --- | --- |
| What is written | **One cell**: `Clients.nextBillingDate` (plus the row's `updatedAt` / `updatedBy` stamp). No payment row is created or changed; `_writeAll` is not used. |
| New date | The day after the paid row's recorded coverage end; when the row records no coverage, the next billing-day cycle. The same helpers a renewal uses. |
| Refused unless | the stored cycle is still the cycle the browser saw **and** its only row is still that same paid row (`renewal_period_changed` / `cycle_not_settled`). An unpaid or partial month is never advanced. Two rows for one cycle still go to manual review. |
| Who | Full money scope only. An operational session and a payment controller are refused by the server before any upstream call, and again by the source. The actor is the signed session name. |
| Guards | Script lock; recovery hold; refused while a financial operation of this patient is open. |
| Trail | One Activity event `billing_date_advanced` (money — hidden from operational sessions) with from / to / payment id. |
| Idempotent | A second press finds nothing to advance and writes nothing. |

`getRenewalState` gains `cycleSettled` (`null` in every ordinary case).

## Not changed

- The renewal protocol itself (reserve → apply → acknowledge), coverage policy,
  payment ids, debt gate, payment verification.
- Nothing is repaired automatically: the date moves only when a full-scope user
  presses the button on that patient.
- `repairStaleNextBilling` (the May one-off) is untouched.

## Known limit

After the date is moved, the ordinary form defaults the payment date to today.
For a payment that was actually received earlier, the operator must set the
real payment date (the user guide says so).

## Files

`apps-script/Code.gs`, `lib/money-scope.js`, `public/app.js`, `public/index.html`,
`public/sw.js` (v49), `.github/workflows/test.yml` (browser list),
`docs/USER-GUIDE.he.md`, `CHANGELOG.md`.

## Tests

- `test/renewal-paid-cycle.test.js` (8): source behaviour in the Code.gs sandbox
  (detection, the one-cell write, refusals, idempotency, auth map), server routing
  by scope, shipped-client guards.
- `test/renewal-paid-cycle-browser.test.js` (2, CI browser job): the stuck card on
  a phone viewport end to end, and a refused renewal keeping its reason.

## Release

Apps Script changed → after an approved merge and once Railway serves the merge
commit, dispatch «Deploy Apps Script» with `expected_commit` = the merge SHA.
Until the new `Code.gs` is deployed the browser simply never receives
`cycleSettled` and behaves as before.
