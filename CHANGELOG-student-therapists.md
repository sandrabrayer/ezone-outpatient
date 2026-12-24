# Unpaid students («סטודנט/ית») — 2026-12-24

**Why.** Sandra: students treat patients but are not paid. Patient charges stay as usual. A student with no
`TherapistRates` row was recorded as «חסר תעריף», and a one-time session of theirs was refused.

**What.** A third pay model, separate from «גלובלי» (salaried) and from a blank rate (missing).

- Two sources, either is enough:
  - `therapistCategory: 'student'` on `recordSessionOutcome`, from the therapists app (behind `SESSION_OUTCOME_SECRET`).
    Exact value only; it counts only on that path, never on a correction made here.
  - the exact word `סטודנט/ית` in `TherapistRates.flatRate`.
- The SessionLog row gets `therapistPay` 0 and `payModel` `'student'`. No column was added.
- The session value, credits and monthly counter are the same as for any therapist.
- Out of «תשלומי מטפלים», its export, «הועבר לחשבת שכר», the email to Moran and the «חסר תעריף» box.
- One-time sessions: a student is recorded at 0. Anyone else without a rate is still refused.
- A correction made here keeps a student's row as is, unless the therapist changes.
- A row already sent to payroll stays frozen. The student mark wins over a rate left in the sheet.

**Unchanged:** paid, salaried and missing-rate therapists.

**Release.** Node (Railway) first, then dispatch «Deploy Apps Script» with the merge SHA. Goes out before the
staffing release that marks the students. Rollback: revert the merge and dispatch again; `'student'` rows then
read as paid rows with pay 0, so they would show in the payout view as 0 ₪ lines.

**Tests.** `test/student-therapists.test.js` (17). SW v61.
