# «חידוש ותשלום» accepts a LATE payment for an explicit period — December 3, 2026

Sandra, 03/12/2026 (patient אורי בן ארי): payment date **03/12/2026**, «מה התשלום
מכסה?» = «מקדמה או תקופת כיסוי מפורשת», coverage **25/11/2026–25/12/2026** →
toast «תאריך תשלום לא תקין» and the line «יש לבחור תקופת כיסוי תקינה; תקופה
רשומה נשמרת ללא שינוי»; nothing was saved.

Draft PR. **Not merged, not deployed.** Browser + Apps Script (`Code.gs`); no sheet,
header or endpoint change. No live record was read or changed.

## Cause — the same rule in two places

| Where | Rule that refused it |
| --- | --- |
| Browser, `public/app.js` `renewalCoverageSelection` | `if (start < paid && !preserving) return null;` — an explicit period starting before the payment date was "no valid coverage", so the submit showed «תאריך תשלום לא תקין». |
| Source, `Code.gs` `_finIntentError` | the advance policy required `coverageStart >= paymentDate` (unless an earlier row of the cycle existed) → `renewal_period_changed`. |
| Source, `Code.gs` `_finPinPrior` | with an earlier row of the cycle, a period starting before the payment had to equal that row's recorded period → `renewal_recorded_coverage_changed`. |

The rule came from OP-BILL-01 ("an advance covers from the payment date
onward"). It made every late payment for an explicit period impossible.

## Now

A payment date **before, inside or after** the chosen period is valid. One
pure rule, `CL.renewalCoverageCheck` (`public/credits-ledger.js`), decides it in
the browser; `Code.gs` enforces the same at reserve (`_finIntentError`,
`_finPinPrior`, new `_finPaidCoverageOverlap` / `_finRowCoverage`). A
parity sweep pins browser = source for the overlap rule.

Still refused — each with a message that says what to fix (shown live under the
dates in red, in the toast, and kept in the window after «חידוש ותשלום»):

| Case | Message |
| --- | --- |
| no payment date | חסר תאריך תשלום — יש לבחור את התאריך שבו התקבל התשלום. |
| a day that does not exist | תאריך התשלום לא קיים בלוח השנה — יש לבחור תאריך תקין. |
| a future payment date (existing rule, kept) | תאריך התשלום בעתיד — יש לבחור את היום או תאריך שכבר עבר. |
| a missing start/end | יש למלא תאריך התחלה ותאריך סיום לתקופת הכיסוי. |
| end before start / too long | תאריך הסיום מוקדם מתאריך ההתחלה — יש לתקן את תקופת הכיסוי. |
| the cycle's existing row already records a different period (kept) | לחודש הזה כבר רשומה תקופת כיסוי dd/mm/yyyy–dd/mm/yyyy — יש להשאיר אותה כפי שהיא… |
| **new:** overlap with an already-PAID monthly period of the same patient | תקופת הכיסוי חופפת לתקופה ששולמה כבר (…–…) — יש לבחור תקופה שמתחילה ב-… או אחריו. Source code: `renewal_coverage_overlap` (with `overlap: { id, start, end }`). |

Overlap counts only rows of the same patient with status `paid` and a monthly
type (blank = legacy monthly); the row being settled, extras and one-time
sessions never block. A row's period is its recorded pair, else the inferred
cycle (due date → one month − 1 day) — the same `paymentCoverage` everyone reads.
The overlap check applies to the explicit-period choice only; an ordinary
receipt («תשלום רגיל») is unchanged (its period starts on the payment date, so
paying early stays possible).

A blank payment date is no longer silently replaced by today.

## Tests

- `test/late-payment-coverage.test.js` — the reported case, before/inside/after,
  every refusal and its message, which rows count for overlap, browser↔source
  parity sweep (>200 ranges), the reported case end to end in `Code.gs`,
  future date still refused at the source.
- `test/late-payment-coverage-browser.test.js` — real Chromium + server.js +
  Code.gs: a late payment is saved as chosen (phone width); a future date and an
  overlap show their messages and send nothing.
- `test/op-bill01-explicit-intent.test.js` — the test that pinned the old rule now
  uses an end-before-start period; two new cases (late accepted, overlap refused).

SW v55 (bumped from live v54 on 2026-12-09).

## Release

Node first (Railway), then the explicit Apps Script deploy (`Code.gs` changed).
Rollback: revert the merge; no data migration, no header change.
