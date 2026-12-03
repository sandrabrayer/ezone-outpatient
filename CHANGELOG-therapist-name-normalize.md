# Therapist name: invisible characters, one-time sessions, two-therapist plans — DRAFT (2026-12-03)

## Why

Sandra (03/12/2026): אילנה יופה (somatic, «טיפול משלים») does not sync from the therapists app.
OUT already had her `TherapistRates` row, the explicit alias `יופה אילנה` and the somatic subtype.
Three remaining OUT gaps could still refuse or distort her data:

1. **Invisible characters.** A name copied between Google Sheets / WhatsApp can carry an RTL mark
   (U+200F), LRM, embedding/isolate marks, a zero-width space, NBSP or a double space. Such a spelling
   matched neither the exact `TherapistRates` row nor the alias table, so the session was recorded with
   pay pending under a name nobody recognised.
2. **One-time sessions** compared the raw names (`therapist_mismatch`) — no alias, no normalisation.
3. **`setClinicalType` replaced the whole plan** with the single billing type of the last assignment
   pushed. A patient with «טיפול משפחתי, טיפול משלים» (family therapist + Ilana) flipped to one type
   every time either therapist saved an assignment, so her sessions could land on a plan without
   «טיפול משלים».

## What changed (`apps-script/Code.gs`)

* `_therapistNameNorm(name)` — strips only invisible format characters
  (`U+200B–U+200F`, `U+202A–U+202E`, `U+2066–U+2069`, `U+FEFF`, soft hyphen) and folds every space
  variant to one space. Letters, digits and punctuation are never changed.
* `_therapistAliasKey` normalises first; `_canonicalTherapistName` normalises the input, an exact
  match still wins, then a **unique** `TherapistRates` row whose normalised form is equal, then the
  explicit alias. Ambiguity fails closed exactly as before.
* `_otsRecordOutcome` compares `_canonicalTherapistName` of both sides.
* `_setClinicalType` keeps a multi-type plan that already contains the pushed type
  (`_planHasType`). A single-type plan, or a plan without that type, is replaced as before.
  This narrows the "setClinicalType still overwrites" rule of CHANGELOG-plan-types-save-fix.md;
  `test/plan-types-save-fix.test.js` was updated deliberately.
* Line breaks are NOT folded: a multi-line name is still refused (`unknown_therapist`).

No header change, no `public/**` change (SW stays), no change to the therapists app.

## Tests

`test/therapist-name-normalize.test.js` (7 tests, real Code.gs in the sandbox, synthetic data):
eleven spellings resolve to `אילנה יופה` at her rate; different letters are never merged; a
`TherapistRates` row with a stray mark is found; «טיפול משלים»/somatic plan survives both therapists'
pushes; single-type behaviour unchanged; somatic is refused as a clinical type; a one-time session
matches her roster spelling and still refuses another therapist. No UI changed, so no browser scenario.

## Manual data steps (not code — Sandra / Vered)

See the final report: re-send «נכשל» items in the therapists app «סנכרון»; re-book family-therapy
series of hers as «טיפול משלים»; set each of her patients' plan to «טיפול משלים → סומטי».
