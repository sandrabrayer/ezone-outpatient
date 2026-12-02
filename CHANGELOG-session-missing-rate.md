# A missing therapist pay rate no longer rejects the session — December 2, 2026

Oren's email of 01/12/2026, point 8: after payment approval some therapists fail to
sync — «נכשל – ראו «סנכרון» – המטפל/ת אינו/ה מוכר/ת במטופלי חוץ».

Draft PR. **Not merged, not deployed.** Apps Script (`Code.gs`) + browser; no sheet or
header change; the therapists app is not changed.

## What was found (read-only, 02/12/2026)

The therapists app's «סנכרון» held **46 approved session results** (42 of November,
4 of December) of **9 therapists**, all refused `unknown_therapist`. For each of them
nothing existed in the outpatient app: the patient's «נוצלו X מתוך Y» had not moved and
there was no pay row — so they were absent from the November payroll report.

Cause, the same for all: the therapist had no usable row in the `TherapistRates` sheet
(7 names with no row at all, one stored family-name-first, one with a typo), and a
session whose pay could not be computed was refused **whole**.

## Now

Pay configuration no longer gates patient accounting.

| | Before | Now |
| --- | --- | --- |
| Session of a therapist with no rate | Refused; stays «נכשל» in the therapists app | **Recorded**; the therapists app shows it as synced |
| Patient's monthly counter / credits | Not moved | Moved as for any session |
| Therapist pay | No row | Row with pay **blank** and `payModel = rate_missing` |
| «תשלומי מטפלים» | The therapist is simply absent | «⚠️ חסר תעריף» box: names + session counts |

A `rate_missing` row:

- is in **no** payout total, Excel export, email CSV or «הועבר לחשבת שכר» stamp — a blank
  is a flag, never a zero, so nobody can be settled at ₪0 by mistake;
- is named in the email to מורן («לא נכללו בדוח N סשנים — חסר תעריף למטפל/ת: …») and counted
  (`rateMissing`, a number only) in the reply shown to the coordinator;
- is priced as soon as `TherapistRates` has a rate or «גלובלי» for that exact name:
  immediately in the payout view, and stored by the next payroll action or by «נסו שוב»
  in the therapists app;
- once sent to payroll it is frozen like every other row.

Still refused (nothing written): no therapist name, or a name that is not a plausible
person name (2–80 characters, letters and name punctuation only).

## Roster spellings (explicit list, as on 17/11)

| Therapists roster | `TherapistRates` |
| --- | --- |
| `יופה אילנה` | `אילנה יופה` |
| `דר"ר דריה מורן` | `ד"ר דריה מורן` |

An exact `TherapistRates` name always wins; nothing is matched fuzzily.

## Not changed

- One-time sessions (created inside the outpatient app by a full-scope user) still ask
  for a therapist with a rate — the person choosing sees the refusal at once.
- Group sessions, cancellations and 24-hour-notice outcomes never needed a rate.
- Rates are never invented; the `TherapistRates` sheet is not written.
- Payroll partition rule: a late session of a month that was never closed for that
  therapist is sent when the report for **that month** is sent again.

## Manual steps (data — not code)

1. `TherapistRates`: add a row with a rate or «גלובלי» for each therapist listed in the
   «חסר תעריף» box (exact spelling).
2. Therapists app → «סנכרון» → «נסו שוב את כל הממתינים» (releases the 46 stuck sessions).
3. Send the November report again — it contains only the late sessions.

## Files

`apps-script/Code.gs`, `public/therapist-payout.js`, `public/app.js`, `public/style.css`,
`public/sw.js` (v50), `docs/USER-GUIDE.he.md`, `EZONE-ECOSYSTEM-STATUS.md`, `CHANGELOG.md`.

## Tests

`test/session-missing-rate.test.js` (7): recording and counter, refusals, pricing on
read / on re-send, payroll exclusion with client–source parity, the email and replies,
forwarded-row freeze, aliases, the shipped warning box. Four existing files that pinned
the old refusal were updated to the new behaviour (`global-therapists`,
`session-notice-outcome`, `therapist-name-alias`, `forwarded-pay-freeze`).

## Release

Apps Script changed → after an approved merge and once Railway serves the merge commit,
dispatch «Deploy Apps Script» with `expected_commit` = the merge SHA.
