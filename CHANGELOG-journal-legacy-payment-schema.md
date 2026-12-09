# FIX — «financial_journal_corrupt» blocked every save (2026-12-06)

## Symptom

06/12/2026, reported by אורן: «שלב הבא: שיחת היכרות» on lead «אריאל כהן» showed
«שגיאה: Error: financial_journal_corrupt» and the lead did not move. The same guard
runs on every `saveAll` (leads and clients) and on every money write, so all of them
were blocked from the moment the 2026-12-02 `Code.gs` went live.

## Root cause

- `_finJournal()` validates every `FinancialOps` row on each guarded write. For a
  renewal it re-canonicalizes the stored intent with `_finIntent()` and requires
  the exact same JSON.
- `_finIntent()` built `intent.payment` from **today's** `PAYMENTS_HEADERS`.
- 2026-12-02 (CHANGELOG-partial-payment-balance.md) appended `balanceDueDate`.
- Every renewal journal row written before that has a payment without
  `balanceDueDate`. Re-canonicalizing added `"balanceDueDate": ""`, the string no
  longer matched, and the journal was declared corrupt. One old row is enough to
  block everything.
- Extra-charge intents were already safe: they store their own `paymentHeaders`.

Reproduced in the real-`Code.gs` sandbox before the fix (same error string).

## Fix (`apps-script/Code.gs` only)

- `_finPaymentHeaders(p, stored)`: a fresh request uses today's
  `PAYMENTS_HEADERS`. A **stored** intent uses its own payment keys, accepted only
  if they are an in-order prefix of today's list and at least
  `FIN_STORED_PAYMENT_MIN_COLS` long (through `coverageEnd`; the journal started on
  2026-10-18, after that column existed on 2026-09-21).
- `_finIntent(payload, stored)`; `_finJournal()` calls it with `stored = true`. A
  stored intent that no longer parses is reported as `financial_journal_corrupt`
  (it used to surface as a raw `invalid_renewal_*` code).
- `intent.prior` of a stored intent must match the stored payment schema length.
- `_finPriorMismatch`: a prior pinned before a column was appended compares with
  that column empty.
- `_applyRenewal`: an open op written before a column was appended writes that
  column as `''` (never `undefined`).

## What did not change

- Integrity is not relaxed: truncated, reordered or extended payment columns, and
  an open op whose amount was edited, still fail closed (tested).
- No sheet data is rewritten or migrated; no header changed; no frontend or SW
  change.
- Fresh renewals canonicalize with the full current schema, as before.

## Tests

`test/journal-legacy-payment-schema.test.js` (4 tests; tests 1–2 fail on the
pre-fix code):
1. a closed pre-12-02 renewal no longer blocks a lead save (the production case);
2. an open pre-12-02 renewal still applies, writes `balanceDueDate` empty, and
   acknowledges;
3. tampered legacy rows still fail closed and nothing is written;
4. a fresh renewal still uses the full schema.

`test-support/google-operational-drill-candidate.gs` regenerated from the new
`Code.gs` (it is built from it; guarded by `test/google-operational-drill.test.js`).

## Release

Merge → `/api/version` = merge SHA → dispatch **Deploy Apps Script** with
`expected_commit` = the full merge SHA (existing deployment only). The fix is live
only after the Apps Script deploy; Railway alone does not change it.

## Lesson (for future schema appends)

Any append to a `*_HEADERS` list that a stored journal intent embeds must keep
older stored intents valid: store the header list with the intent (as
extra-charge v1 does) or canonicalize stored intents against their own prefix.
