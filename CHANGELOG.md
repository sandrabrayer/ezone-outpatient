# Changelog

All notable changes to the E-ZONE Outpatient Dashboard are documented here.
Format loosely follows [Keep a Changelog](https://keepachangelog.com/).

## [Unreleased]

### One client ID for the Dashboard and Outpatient (2026-12-26)
- `Leads`, `Clients` and `Clients-removed` keep the Dashboard's ids of the person (three appended, server-owned columns). A repeated referral is one lead; a hospitalization credit finds its client by id before phone; «מסלול המשך» links by id. Callers without ids work as before. SW v65. Tests +9. ⚠️ Apps Script deploy after Node. See CHANGELOG-one-client-id.md.

### דנה's sign-in is closed (2026-12-26)
- She no longer works at E-ZONE. Her name is refused with any PIN, an old session of hers ends, and she is not offered for new work. Records that name her keep her name. SW v64. See CHANGELOG-retire-user-dana.md.

### Tests — the partial payment browser test runs on Israel's clock (2026-12-25)
- Between 00:00 and 02:00 in Israel the test's browser and its Apps Script stand-in (both UTC), and two more tests, were still on yesterday, so checks failed and Railway skipped the release of #226. They now use Asia/Jerusalem, as the live script does. Tests only; the app was right.

### A credit taken off a renewal is counted once (2026-12-25)
- «הכנסות חודשיות» and the EZONE FINANCE feed showed such a credit as unpaid money and as a credit; once late, Finance deducted it twice. It now settles the renewal. A hospitalization credit counts as money received. SW v63. Tests +6. See CHANGELOG-renewal-credit-once.md.

### New user סנדרה — full access, like ורד (2026-12-25)
- סנדרה signs in with her own PIN (`USER_PIN_SANDRA`) instead of as ורד: full money scope and every ורד-only privilege (pricing, manual price, delete/reset an offer, void a contact record), recorded under her own name. Not a collections owner. The sign-in names are in two columns, so «כניסה» stays on screen with eight names. SW v62. See CHANGELOG-add-user-sandra.md.

### The browser runs only the app's own scripts (2026-12-25)
- A Content-Security-Policy on the page and the basic security headers on every response: injected code does not run, and no other site can show the app inside its page. No change on screen. See CHANGELOG-page-security.md.

### Unpaid students («סטודנט/ית») (2026-12-24)
- A student's session is recorded for the patient as usual with no therapist payment: `payModel: 'student'`, out of the payout view, its export, the payroll email and «חסר תעריף». Marked by the therapists app (`therapistCategory`) or by the word `סטודנט/ית` in `TherapistRates.flatRate`. No column added. SW v61. See CHANGELOG-student-therapists.md.

### Lead-meeting report + new user אוסנת — DRAFT (2026-12-22)
- «📝 דיווח תוצאת פגישה» for a lead's meeting, on «היום» and on the lead card, with the Dashboard's outcomes, reasons and WhatsApp group message; a follow-up task opens by itself (undecided + asked to be contacted, or did not happen). Seven columns appended to `LeadMeetings`; new action `reportLeadMeeting`.
- אוסנת signs in with her own PIN (`USER_PIN_OSNAT`), operational scope (no money). SW v60. Tests +13. See CHANGELOG-lead-meeting-report.md.

### Weekly public healthcheck: the app shell may be larger than 32 KB (2026-12-20)
- The scheduled healthcheck capped every response at 32 KB, but `/` (the app shell, ~88 KB) is larger, so its first run on 19.12 failed. That failed run marked the deployed commit red, and Railway's «Wait for CI» then skipped every later deploy of it — including the deploy that carries a changed variable. The shell now has its own 1 MB cap; the JSON probes keep 32 KB. Test only + script; no app code. See CHANGELOG-healthcheck-shell-size.md.

### Outpatient income totals for EZONE FINANCE (2026-12-17)
- New read-only `POST /api/finance-feed` (`{kind:'income'}`, Bearer `FINANCE_INCOME_SECRET`, fail closed): totals per month × branch from the same engine as «הכנסות חודשיות» — collected, expected (three kinds) and credits, VAT-inclusive; no patient data. Node only, no Code.gs change. See CHANGELOG-finance-income-feed.md.

### New user גלית — operational, no money (2026-12-15)
- גלית (a new office worker with ורד) signs in with her own PIN (`USER_PIN_GALIT`), is offered as an assignee, and has the operational money scope (like דנה): no prices, payments, collections, renewals, therapist pay or exports — enforced in the Node proxy, mirrored in the UI. `CARE_ASSIGNEES_OK` in Code.gs accepts her. SW v59. See CHANGELOG-add-user-galit.md.

### «היום» task tabs + 7-day lookahead, «＋ ליד חדש» on top, «אינטייק פסיכיאטרי» meeting + billing — DRAFT (2026-12-13)
- «משימות לביצוע» drill-down: sub-tabs by task type; «באיחור» / «להיום» / «בימים הקרובים» apart, newest first; a dated task is listed a week before its date (further out: counted only).
- «＋ ליד חדש» at the top of the menu; the מסלול המשך banner in plain words (amber).
- «אינטייק פסיכיאטרי»: lead / plan / charge type under the priced key «אינטייק» (2,300 ₪); and a «סוג פגישה» in «קביעת פגישה» that books + charges it through «טיפול חד פעמי», then opens WhatsApp. SW v58. See CHANGELOG-today-tabs.md.

### Quick lead + meeting for a lead with WhatsApp — DRAFT (2026-12-13)
- «+ ליד» in the top bar on every tab; required only name, phone and treatment type — the rest is folded under «פרטים נוספים (לא חובה)».
- «📅 קביעת פגישה» on a lead card: therapist from the roster, one of three clinic addresses; ready WhatsApp messages to the therapist (number from the therapists app), the patient and the contact person, with address + Google Maps + Waze. Change / cancel send matching messages.
- New `LeadMeetings` sheet + actions; mirrored to the therapists app's diary via `getLeadMeetingsFeed`. New optional Script Property `OUT_THERAPIST_CONTACTS_SECRET`. SW v57. See CHANGELOG-lead-meetings.md.

### אילנה יופה / therapist names with invisible characters — DRAFT (2026-12-03)
- A therapist name carrying an RTL mark, NBSP, zero-width space or double space now resolves to its single `TherapistRates` row (exact match still wins; ambiguity fails closed). One-time sessions compare canonical names (alias + normalisation) instead of the raw text.
- `setClinicalType` no longer collapses a two-therapist plan (e.g. «טיפול משפחתי, טיפול משלים») to the last pushed type; single-type plans behave as before.
- No header, UI or therapists-app change. See CHANGELOG-therapist-name-normalize.md.

### Packages: ready to charge on arrival, prices visible, one source of truth — DRAFT (2026-12-03)
- Sandra decided coordinators may see prices. A coordinator's package (therapists app «בקשת חבילה») is priced at the catalog on arrival — `priced` / «מוכנה לשליחה», approved by `catalog`, not paid. Only Solo (a price range) still waits for Vered. Vered can still «התאמת סכום» until it is sent.
- Catalog and request feeds carry the prices (additive fields; the deployed therapists app ignores them until updated).
- No duplicates in either direction: a coordinator request for a patient + package with an open offer joins it (`linkedRequests`, appended column); a second OUT offer for the same is refused (`duplicate_open_offer`). SW v56. See CHANGELOG-package-ready-to-charge.md.

### «חידוש ותשלום» accepts a late payment for an explicit period — DRAFT (2026-12-03)
- Reported 03/12/2026: paid 03/12 for «תקופת כיסוי מפורשת» 25/11–25/12 → «תאריך תשלום לא תקין», nothing saved. Browser and source both refused any explicit period that started before the payment date.
- Now a payment date before, inside or after the period is valid. Refused only — each with a message saying what to fix: missing / impossible / future payment date, missing or invalid period, a change to the period the cycle's row already records, and (new) an overlap with an already-paid monthly period (`renewal_coverage_overlap`).
- One rule `CL.renewalCoverageCheck`, mirrored in `Code.gs` (parity-tested). No header change. SW v55. See CHANGELOG-late-payment-coverage.md.

### FIX: «financial_journal_corrupt» blocked every save — HOTFIX (2026-12-06)
- Production (06/12/2026, אורן): «שלב הבא: שיחת היכרות» on a lead failed with «שגיאה: Error: financial_journal_corrupt». Root cause: `PAYMENTS_HEADERS` gained `balanceDueDate` on 2026-12-02; every renewal row in `FinancialOps` written before that stores a payment without it, so re-canonicalizing the stored intent no longer matched and the whole journal read as corrupt — which blocks `saveAll` and every money write. A stored renewal intent is now canonicalized with the payment columns it was written with (an in-order prefix of today's append-only list, never shorter than the journal-era schema); a pinned prior row compares with appended columns empty; an apply of an older open op writes the appended column as `''`. Tampered rows still fail closed. No data repair, no frontend change. See CHANGELOG-journal-legacy-payment-schema.md.

### Money credits for ACTIVE patients — DRAFT (2026-12-03)
- Sandra: a credit comes from money overpaid for a hospitalization the patient left early, from sessions that did not take place, or from a discount; each credit is either taken off the next payment or paid back on the 15th; ורד and אורן record them. New card button «זיכוי»; the renewal offers «לקזז זיכוי …» and records the payment at the sum minus the credit, closing the credit in the same locked journal step. `Credits.settlement` + `appliedPaymentId` appended. A hospitalization credit arrives only from the Dashboard (ורד starts it, Sandra approves the exact amount): POST `receiveHospitalizationCredit` with its own `HOSPITAL_CREDIT_SECRET`; hand-made ones are refused. See CHANGELOG-active-patient-credit.md.

### «מעקב פסיכיאטרי לפי צורך» — DRAFT (2026-12-02)
- Oren (01/12/2026, point 2): as-needed psychiatric patients always showed «עצור טיפול». A client whose ONLY service is מעקב פסיכיאטרי is now offered one click — on the card and in the «עצור טיפול» list — to switch to the existing «תשלום לפי טיפול» mode (no monthly cycle, no stop); the card then reads «מעקב פסיכיאטרי לפי צורך». Never automatic; mixed-service packages are never offered it. No data or source change. SW v52. See CHANGELOG-psychiatric-as-needed.md.

### Collections are held by אורן AND ורד — DRAFT (2026-12-03)
- Sandra: «כרגע גבייה תהיה גם של אורן וגם של ורד». `lib/users.js` `COLLECTIONS_OWNERS = ['אורן','ורד']`; `/api/me` adds `collectionsOwners`. «היום» shows every derived collection row as «אורן / ורד»; a collection task either of them opens defaults to herself (anyone else's → אורן). A flagged payment's task still goes to אורן (Code.gs unchanged; Vered sees it on the team page). No Apps Script change. SW v52. See CHANGELOG-collections-both-owners.md.

### Partial payment with an agreed balance date — DRAFT (2026-12-02)
- Record part of a month from the card («חידוש ותשלום» → «תשלום חלקי») or «גבייה» («שולם חלקית»), with the date the balance will be paid (required). Parts add up; all fields editable; «חידוש ותשלום» later settles the same row in full.
- Until the agreed date: no «עצור טיפול», the therapists app keeps booking (debt gate treats it as an arrangement), and «היום» reminds the collections owner two days before and on the date.
- After it: «עצור טיפול — יתרה … לא שולמה», booking blocked, and «היום» follows the stop alert («לוודא שהטיפול נעצר», sessions reported after the alert flagged).
- `Payments.balanceDueDate` appended (text). See CHANGELOG-partial-payment-balance.md.

### A missing therapist pay rate no longer rejects the session — DRAFT (2026-12-02)
- Oren (01/12/2026, point 8): «המטפל/ת אינו/ה מוכר/ת במטופלי חוץ» after payment approval. Found live: 46 approved sessions (42 of November) of 9 therapists stuck in the therapists app — no `TherapistRates` row, so the whole session was refused and nothing was recorded (patient counter not moved, no pay row).
- Now the session is recorded and the patient's counter moves; only the therapist's pay waits (`payModel = rate_missing`, pay blank — never 0). Such rows are in no payout total, export, email or «הועבר לחשבת שכר» stamp; «תשלומי מטפלים» shows a «⚠️ חסר תעריף» box with names and counts, and the email to מורן names who was left out. Priced automatically once the rate exists.
- Two explicit roster-spelling aliases (`יופה אילנה`, `דר"ר דריה מורן`). No header change; therapists app unchanged. SW v50. See CHANGELOG-session-missing-rate.md.

### «חידוש ותשלום» no longer dead-ends on a month that is already paid — DRAFT (2026-12-02)
- Oren (01/12/2026): «לא הצלחתי לבצע חידוש תשלום». Cause found on the live record: the card's stored billing date still named October although October's payment was recorded, so the window opened for October and could only answer «כבר קיימת רשומת תשלום לחודש הזה». Now the window says so (amount, paid date, coverage) and offers one button, «עדכון מועד הגבייה», that moves the billing date to the day after the recorded coverage — one cell, no payment created or changed, audited — after which the next month renews normally. One active patient of 32 was in this state.
- A refused renewal keeps its reason **and its code** on screen until the next attempt (the toast used to disappear, so nobody could say why it failed).
- New source action `advancePaidCycle` (money scope; refused for ops and controllers; lock + recovery hold + open-operation guard; refuses unless the cycle and row are exactly what the browser saw). `getRenewalState` gains `cycleSettled`. No sheet/header change. SW v49. See CHANGELOG-renewal-paid-cycle.md.

### A name without a usable PIN is switched off — DRAFT (2026-12-02)
- Sandra removed `USER_PIN_DANA` and the name was still on the sign-in screen. Now a personal-PIN name (אורן, דנה, אורטל, שלומית) whose Railway variable is unset, malformed or duplicated is **not offered on the sign-in screen**, **holds no session** (an open 7-day cookie is refused at once) and is **not offered as an assignee** for new work. A record that already holds the name keeps showing it. ורד (shared `APP_PIN`) is unchanged. No Apps Script change. SW v48. See CHANGELOG-names-without-pin.md.

### CI only: the browser job may run 20 minutes instead of 10 (2026-12-01)
- On the merge commit of #204 (`f10a288`) the browser-tooling install took 7m14s (usually ~1 min) and the 10-minute limit cancelled `lead-save-browser` mid-test; on #203's merge commit the same job took 9.5 minutes. Railway's «Wait for CI» did not deploy either commit. The tests take ~3 minutes; only the limit changed. No application code.

### Test only: the retention-deadline test no longer depends on the wall clock (2026-12-01)
- `test/nightly-segmented-backup.test.js` «retention stops at its deadline» compared a wall-clock deadline with the harness's frozen clock and failed whenever 1 ms passed in between. It failed on the merge commit of #203 (`fb1a439`), so Railway's «Wait for CI» did not deploy it. The deadline now comes from the harness clock. No production code changed.

### Collections owner (role) + «אימות תשלומים» for accounting — DRAFT (2026-12-01)
- אורן is the collections owner (a role constant): every collection row on «היום» shows her as «אחראי», collection tasks default to her. אורטל and שלומית sign in with personal PINs (`USER_PIN_ORTAL` / `USER_PIN_SHLOMIT`) to ONE page, «אימות תשלומים»: «אמת» or «סמן לבירור» (reason required → a collection task for the owner, closed automatically when the payment is later verified). «גבייה» shows a read-only «ממתין לאימות» panel.
- A controller session is a server-side allow-list (three verification calls + sign in / out); everything else is refused before any upstream call. Only controllers verify, and they cannot record payments (four eyes).
- No schema change: the state is two append-only Activity event kinds; the Payments sheet is never written. A reported payment is paid for renewals, debts and the therapists' debt gate. Payments dated before 2026-12-01 are legacy (never listed). SW v47. See CHANGELOG-collections-roles-verification.md.

### OP-03 #124 closed: first segmented nightly backup verified (2026-11-26)
- Docs only. On 26 Nov `nightlyIntegrityJob` completed in 143.672 s and `resumeNightlyIntegrityJob` in 35.772 s. The stale 24 Nov marker was retired automatically, and `outpatient-manifest-2026-11-26` has 26/26 snapshot tabs. EZONE-ECOSYSTEM-STATUS.md and CHANGELOG-op03-segmented-backup.md updated.

### OP-03 #124: nightly backup no longer hits the 6-minute limit or blocks on a dead marker (2026-11-25)
- The legacy nightly backup (341–361 s in production; timed out 17 and 24 Nov) now runs in segments of at most 200 s and continues by itself through a one-shot `resumeNightlyIntegrityJob` trigger. Every segment re-captures the sources and rewrites only changed snapshots, so the published set is one consistent capture. The manifest and full readback validation are unchanged.
- A 35-minute watchdog resumes a killed segment the same night. An `INTEGRITY_ACTIVE_BACKUP` marker older than 30 min (its execution provably dead) is retired automatically, with an audit record and an alert. Young, malformed or pending markers, recovery hold and staged v3 mode stay fail-closed. At most 8 segments per night, with no retry loop. Apps Script deploy required; no new scope, header or Node change. See CHANGELOG-op03-segmented-backup.md.

### «שבועיים» — a plan frequency of once every two weeks (2026-11-25)
- Every treatment type's frequency unit menu is now שבוע / שבועיים / חודש, so «טיפול פרטני 1 / שבועיים» can be set in עריכה, in חידוש ותשלום (package change) and in every lead/intake form. The card shows «1/שבועיים».
- Monthly quota: שבוע ×4, שבועיים ×2, חודש ×1 — in the therapists-app projection (`monthQuota`) and in the credit engine. The renewal journal accepts the new unit and still refuses any unknown unit. Stored inside the existing `sessionsPerWeek` `_units` blob — no header change. SW v46. Apps Script deploy required. See CHANGELOG-session-unit-biweekly.md.

### OP-03 combined Gate 0 harness: pending group intent + one-click run — DRAFT #199 (2026-11-24)
- Native isolated drill on the combined #195 source now certifies a committed AND a pending `SessionOutcomeOps` intent and resumes the pending one exactly once after restore. `runTwoStageDrillAuto` runs all phases from one click in the sandbox project. No production change. See CHANGELOG-op03-two-stage-backup.md.

### OP-03 task 2: manual-tab policy on v3, interrupted-run exit, finalizer alerts, #195 integration — DRAFT #199 (2026-11-23)
- `finalizeNightlyIntegrityJob` now e-mails the integrity alert on every refusal (missing Phase A, stranded/invalid marker, lock, flag left after rollback); a recovery hold stays silent. Success path unchanged.
- New editor-only `abandonPendingIntegrityBackup(runId, reason)` (owner-decided exit from an interrupted run; deletes nothing, certifies nothing) and read-only `draftOutpatientManualPolicy(backupId, day)` (Sheet1 / Copy of Clients policy draft; attestations stay null). Production manual-policy pin stays blank.
- Native Gate 0 fixture seeds one committed `SessionOutcomeOps` row on the combined #195 source only. No production change. See CHANGELOG-op03-two-stage-backup.md and docs/OP03-RELEASE-READINESS-20261123.md.
### OUT #195 release candidate now also carries the two-stage backup (#199) — DRAFT (2026-11-22)
- Draft-only integration: finance / group receiver + deployed CRM/monitor + OP-03 two-stage backup in one tree. `INTEGRITY_DATA_SNAPSHOT_RE` recognises both the `session-outcome-ops` family and the new `pending-manifest` / `verified` families. QA-only branch push triggers removed from `test.yml`. New synthetic test: a committed GROUP `SessionOutcomeOps` row travels through Phase A → Phase B into the certified set, replay after restore credits once, a tampered journal fails closed. Release order and rollback: docs/OUT-195-RELEASE-RUNBOOK-20261122.md. Native isolated Google run still required.

### Carry production optional task date/time into OUT195 (2026-11-22)
- Preserve live new-task date/hour optional and undated tasks in «היום», alongside pending finance/group settlement. Candidate SW v45; neither deployed nor merged. No Apps Script, backup or therapist changes in this compatibility patch.

### Candidate: monthly payment coverage and full OUT workflow (2026-11-20)
- Explicit ordinary versus advance renewal intent; ordinary new monthly receipts cover the actual paid date through one clamped calendar month. Exact-date cycle IDs prevent same-month cycle collisions while preserving recorded IDs/periods and legacy journal replay.
- Refuse duplicate admission from a stale tab; preserve original referral status after conversion and reload; enforce persisted financial-task visibility on replay; refuse ambiguous shared-payer deactivation.
- Actual-source and HTTP journey regressions plus mandatory browser coverage for offering, scheduling and the complete workflow. SW v42; verified live v41. Draft only, no history repair or deployment. See CHANGELOG-out-payment-workflow.md and docs/OUT-PAYMENT-WORKFLOW-ACCEPTANCE-20261120.md.

### OP-03 two-stage nightly backup + recovery certificate — DRAFT, dormant until `setupIntegrityTwoStage()` (2026-11-22)
- Phase A (existing 02:00 job) captures and publishes a pending-only set; Phase B (one 03:00 finalizer) independently re-reads every snapshot, certifies `outpatient-verified-<day>`, then runs retention/sentinel. v3 restore refuses an uncertified set; v2 stays readable. Includes #198's single-inventory retention. No behaviour change in production until the operator activates staged mode. See CHANGELOG-op03-two-stage-backup.md and docs/OP03-TWO-STAGE-BACKUP-RUNBOOK-20261122.md (isolated native rehearsal still required).

### «משימה חדשה»: date and hour optional; a task with no date is today's work (2026-11-22)
- The new-task form no longer refuses a task without an hour («בחרי שעה»): only what and who are required. The date («לטיפול בתאריך») opens on today and may be cleared.
- A task with no date shows as «להיום» on the card («מה הלאה»: «לטיפול היום») and in today's section of «היום», instead of «בהמשך השבוע» / «ללא מועד». Browser-only; no Apps Script release. SW cache v42 → v43. See CHANGELOG-task-time-optional.md.

### Contact record, tasks and «היום» — the same as the Dashboard CRM (2026-11-21)
- Lead cards AND patient cards carry one activity block: «⏰ מה הלאה» (what · when · who), «שיחות אחרונות» (kind chip), open tasks, «📞 תיעוד שיחה» / «➕ משימה חדשה», history.
- «תיעוד שיחה»: three kinds (שיחה יוצאת / שיחה נכנסת / תיעוד שיחה — none pre-chosen), the Dashboard's fields, new outcome «התקיימה שיחה — לא נדרש המשך», «קשר הבא» with no default and the real date shown. Stored in `detailsJson` — no sheet column.
- Tasks: a new task needs a date AND a time; a call closes only through the contact record; «שינוי מועד» needs a reason only for a date promised in a call; every `window.prompt` replaced by an in-app form.
- New source action `voidContact` («ביטול תיעוד», ורד only at Node and at the source): append-only `contact_voided` event; the open follow-up the record created is cancelled with it; a voided record is no longer «contacted» anywhere, including the Dashboard handoff feed.
- «היום שלי» → «היום», heading «כל הצוות». New-lead form in the Dashboard's layout. SW cache v41 → v42. **Apps Script release needed.** See CHANGELOG-crm-dashboard-parity.md.

### איש קשר של ליד — the caller's details on a lead (2026-11-21)
- Lead form: optional «פרטי הפונה / איש קשר» — name, phone, relation to the patient (the Dashboard's list). Shown on the lead card, offered in «תיעוד שיחה» («עם מי» pre-filled), and written to the patient's «הערות» when the lead becomes a patient.
- `Leads` sheet: `contactName`, `contactPhone`, `contactRelation` appended at the end (19 → 22). Validated at the source; a tab loaded before the release never blanks them; the contact phone is never a patient match key. The removed-leads archive is deliberately unchanged. **Apps Script release needed.** See CHANGELOG-lead-contact-person.md.

### Tests: the continuation-milestone sync tests no longer depend on today's date (2026-11-21)
- `test/continuation-milestones.test.js` used fixed calendar fixtures (entry 20/10/2026 → first milestone 20/11/2026) against the real clock, so five tests went red on 2026-11-21 — on the deploy branch itself, before any change. The clock is now pinned INSIDE the Apps Script sandbox for that file only (the day the fixtures were written). Test-only: no source or app change.

### «טיפול תחלואה כפולה» — new plan treatment type (2026-11-21)
- Selectable in every plan picker, with its own frequency; shown on the card and sent to the therapists app in the plan. Plan-only: no price, no billing mapping, no therapist rate yet, so it is not offered as a charge and a session cannot be recorded under it. See CHANGELOG-dual-diagnosis-plan-type.md.

### Payroll report emailed to מורן from the therapists app (2026-11-19)
- New source action `sendPayrollReport` (Therapists Apps Script → here, dedicated `PAYROLL_SEND_SECRET`, fail-closed, ≥ 32 chars). It builds the month's therapist-payout report from SessionLog — byte-identical to «תשלומי מטפלים» → «ייצוא לאקסל» (mirror of `therapist-payout.js` + `payout-export.js`, parity-tested) — emails it with the CSV attached to the Script Property `PAYROLL_REPORT_EMAIL`, then stamps `forwardedToPayroll` (each row's own month) on exactly the reported rows. Mail first, stamp after: a failed send stamps nothing. A second press sends only late rows (הפרשים); an empty report answers `nothing_to_send`, so nothing is emailed twice. Counts-only reply (the coordinator never sees pay). Audit row `payroll_sent`. No sheet column, no UI change here; «תשלומי מטפלים» stays as a fallback until the first real send. See CHANGELOG-payroll-email.md.

### «מטופלים» split by patient type — קהילה יומית / טיפולים פרטניים / פסיכיאטר (2026-11-18)
- The patients list now opens with four tabs, each with a count of ACTIVE patients: «הכול», «קהילה יומית» (a plan with ליווי יומי בקהילה / legacy מרכז יום), «טיפולים פרטניים» (every other package or ongoing therapy), «פסיכיאטר» (a plan of psychiatric treatments only, or a patient with no plan whose one-time sessions are all psychiatric — e.g. a lead booked for an intake). A day-community patient who also sees the psychiatrist stays in «קהילה יומית» only. The service filter row stays, limited to the treatment types that occur in the open tab. Under «הכול» each card shows its type.
- Manual override: עריכה → תוכנית טיפול → «סוג מטופל» (אוטומטי / קהילה יומית / טיפולים פרטניים / פסיכיאטר); the card shows «ידני». New Clients column `patientTypeOverride` APPENDED at the end (position 42, + the Clients-removed mirror), validated server-side (`PATIENT_TYPES` or blank = automatic); a payload without the key keeps the sheet value. Not a money key; not projected to any consumer.
- New `public/patient-type.js` (pure rules, UMD, no catalog key or price). Display only: no billing, renewal, debt, payout or feed logic changed. SW cache v40 → v41. See CHANGELOG-patient-type-tabs.md.

### Therapist name alias — ד"ר מיכאל שפרינץ's sessions were refused (2026-11-17)
- The therapists roster spells him `ד" מיכאל שפרינץ` (no ר); `TherapistRates` has `ד"ר מיכאל שפרינץ`. Rates are looked up by the exact name, so every approved session of his answered `unknown_therapist` — nothing recorded, the patient's «נוצלו X מתוך Y» not moved, no pay. `recordSessionOutcome` now resolves a LISTED misspelling (`THERAPIST_NAME_ALIASES`, one entry) to the single `TherapistRates` row with the listed name; an exact rates name always wins; no row / two rows → refused as before. Keys ignore quote characters and repeated spaces only, never letters. No sheet, no frontend, no rate changed. See CHANGELOG-therapist-name-alias.md.

### Session report: «התקיים / לא התקיים» with the 24-hour rule (2026-11-16)
- New closed outcome `patient_cancelled_notice` — the patient cancelled with 24 hours' notice or more: the session is **not charged, +1 session credit, therapist pay 0** (same accounting as `therapist_cancelled`). `patient_no_show` now explicitly covers no notice / less than 24 hours: charged, no credit, therapist paid (unchanged money). One `CREDIT_GRANTING_OUTCOMES` set drives the pay rule, the credit grant and the correction reversal. One-time sessions (outside the package) refuse the new outcome (`one_time_outcome_rejected`). No sheet column added.
- «תשלומי מטפלים»: every session row shows a green «התקיים» / red «לא התקיים» chip with the reason and a new «חשבון המטופל/ת» column (מחויב / נוצר קרדיט / מומש קרדיט / לבדיקה); new per-therapist counter «בוטלו ע״י מטופל (24 שעות+)». The correction form offers all four outcomes, each naming its consequence.
- Patient card: «📋 מפגשים שדווחו» — every reported session of that patient (took place / did not, why, account effect, therapist paid or not), matched by the server-resolved `clientId`; full money scope only.
- New `public/session-outcome.js` (display vocabulary, no price / pay constant). SW cache v40. See CHANGELOG-session-notice-outcome.md.

### CI: browser job pinned to ubuntu-24.04 (2026-11-16)
- `.github/workflows/test.yml` → `lead-save-browser` runs on `ubuntu-24.04` instead of `ubuntu-latest`. GitHub moved `ubuntu-latest` to Ubuntu 26.04 and the pinned Playwright 1.51.1 has no browser build for it, so the job failed at «Install isolated browser tooling» before running a single test (first seen on PR #187; the same job passed on the deploy branch the day before). No test or application change. Unpin together with a Playwright upgrade.

### One-time psychiatric services + one-time booking for a lead (2026-11-16)
- Catalog: two new single-session rows APPENDED to the seed — `psychiatric_followup` (מעקב פסיכיאטרי, 1,100 ₪) and `psychiatric_intake` (אינטייק פסיכיאטרי, 2,300 ₪) — beside the PDF's ייעוץ (900 ₪) and אבחון (2,500 ₪). Owner decision: four different services. Mapped to the clinical types «מעקב פסיכיאטרי» / «אינטייק», so the psychiatrist's follow-up / intake rate applies (fail closed without one). `adminSeedPackageCatalog` is now add-only on a seeded catalog (keys with no row at all, one new epoch, nothing existing touched); `adminGetPackageCatalog` reports `missingSeedKeys` and «תמחור חבילות» shows «הוספת השירותים החדשים לקטלוג». Billing constants unchanged.
- One-time modal: the service label is decided by the catalog key (two services share a clinical type), so the four psychiatric services show under their own names.
- «+ טיפול חד פעמי» on a lead card (full money scope only): on «שמירה» the lead is saved as a per-session patient (no package, no renewal cycle, no payment row, lead history kept) and the session + charge are created through the unchanged path. Nothing is written before «שמירה»; an unusable phone or an existing patient with the same phone stops before any write; a booking refused after the conversion is retried without a second patient. No new source action, sheet, column, secret or variable. SW cache v38 → v39. See `CHANGELOG-one-time-psychiatric.md`.

### Candidate: harden approved-report order before any receiver release
- Refuse external downgrade and equal-revision conflicts; exact persisted replays do not reprice or change credits. Preserve full SessionLog.reportRevision precision and text on writes. Internal proxy-authenticated corrections remain a separate literal call path. No new column. See CHANGELOG-report-order-hardening.md for compatibility limits and required paired acceptance.

### Session outcome: an older approved report can no longer overwrite a newer one (2026-11-15)
- `recordSessionOutcome` (package sessions): the therapists app now sends `reportRevision` (ISO time of the approved report, owned by its server). Inside the existing lock and before any write, a push whose revision is OLDER than the row's stored one is refused with `stale_report_revision` — no SessionLog, pay or credit change. Equal revision = the same report re-sent (idempotent). A push without a revision (older sender, or a correction made in Outpatient) behaves as before and keeps the stored revision; an unreadable revision is refused (`invalid_report_revision`). New appended SessionLog column `reportRevision` (append-only; existing rows read ''). One-time sessions are unchanged (their own `source_outcome_conflict` rule). No UI change, no SW bump. See `CHANGELOG-report-revision.md`.

### One-time outcome: stale cross-app approval can no longer overwrite a different OUT result (2026-11-15, issue #184)
- `_otsRecordOutcome` (therapists receiver only), inside its existing lock: if the session already holds a terminal result (completed / no_show / therapist_cancelled) that differs from the incoming outcome, it answers `source_outcome_conflict` and writes nothing (no SessionLog, pay, audit, revision). Same-outcome replays and first results still succeed; ורד's revision-checked `markOneTimeSession` correction path is unchanged. Not applied to package sessions. Selected-source testing only, not deployed UAT. See `CHANGELOG-one-time-session.md`.

### One-time session — «+ טיפול חד פעמי» (2026-11-11)
- ורד schedules ONE session for any patient (package patient outside the package, or a per-session payer): service from an active single-session catalog row (server price only), therapist, date, time, location. The charge is created through the existing durable extra-charge protocol (id `ots-<session>`, due on the session day, optional «שולם»). New `OneTimeSessions` sheet; actions `createOneTimeSession` / `updateOneTimeSession` / `cancelOneTimeSession` / `markOneTimeSession` (proxy, money scope) and `getOneTimeSessions` / `getOneTimeServices`.
- Outcome (ורד or the therapists app via `recordSessionOutcome` + `oneTimeSessionId`) writes one SessionLog row `ots::<id>` with therapist pay; appended SessionLog column `oneTimeSessionId` keeps it out of the monthly quota and the credit engine. Price-free therapists feed `getOneTimeSessionsFeed` behind the new fail-closed `ONE_TIME_SESSIONS_SECRET`. Card strip, «היום שלי» rows, דנה sees no amounts. SW v37 → v38. See `CHANGELOG-one-time-session.md` and `docs/one-time-session-therapists-contract.md`.
- Read hardening (browser only): `getOneTimeSessions` / `getOneTimeServices` count as successful only with `ok:true` and a real array — `{}`, HTML, invalid JSON or a non-array list is «unavailable» (load gap / «הקטלוג לא נטען: …אינו זמין»), never an empty list or a catalogue-import hint. After an accepted cancel / move / outcome, a failed readback marks the list unknown (rows and actions hidden, OTS-only load gap, toast «אין לבצע את הפעולה שוב»); the next successful read clears it. No POST is repeated.

### «טיפול משלים» priced ₪500 per session (2026-11-11)
- `BILLING_PRICES['טיפול משלים']` null → **500** (incl. VAT) in `public/treatment-map.js` and the Code.gs mirror, so SessionLog `clientSessionValue` is ₪500 instead of a blank flag. Therapist pay unchanged (TherapistRates). Null allow-list test back to `[]`. See `CHANGELOG-complementary-clinical-type.md` → "Price".

### «טיפול משלים» is a recordable clinical type (2026-11-11)
- `CLINICAL_TO_BILLING` (+ its Code.gs mirror) gains `טיפול משלים → טיפול משלים`. Before, the therapists app's `setClinicalType` / `recordSessionOutcome` for a complementary session (e.g. somatic — אילנה יופה) was refused as `unknown_type`, so the session never reached SessionLog / «תשלומי מטפלים» and was booked under another type (טיפול משפחתי) as a workaround.
- `BILLING_PRICES['טיפול משלים'] = null` (`PRICE_FLAG_PER_CLIENT`): no clinic-wide price yet — the session's `clientSessionValue` is a blank flag, never a guessed number; therapist pay is unchanged (TherapistRates, fail-closed). Tests: map counts 13 → 14, null allow-list pinned to this one type, outcome end-to-end. No header, sheet or UI change. See `CHANGELOG-complementary-clinical-type.md`.

### Salaried («גלובלי») therapists (2026-11-10)
- `גלובלי` in `TherapistRates.flatRate` marks a salaried therapist: their sessions are now RECORDED (before: refused as `unknown_therapist`) with `therapistPay` 0 and the new appended SessionLog column `payModel: 'global'`, and are kept out of «תשלומי מטפלים» and the payroll forward. A blank rate still fails closed. All 14 blank-rate names were marked `גלובלי` in the sheet. See `CHANGELOG-global-therapists.md`.

### Apps Script release gate ignores paste whitespace around the SHA (2026-11-10)
- `scripts/wait-for-source-proxy.js` trims leading/trailing spaces and line breaks from `expected_commit`; the SHA must still be exactly 40 lowercase hex and equal the checked-out commit. Two release runs failed on a copied SHA with leading spaces. See `CHANGELOG-deploy-sha-trim.md`.

### Plan types kept on save + therapist search / roster add (2026-11-09)
- **Fix «לא נשמרים שינויים»:** `_saveAll` overwrote every client's `serviceType` with the single type derived from `clinicalTreatmentType`, so a multi-type plan picked in עריכה collapsed back to one type after each save (11 live rows affected). The clinical type now only fills a BLANK serviceType; the plan picked in the app is authoritative. `setClinicalType` (explicit cross-app receiver) is unchanged. Read-side recovery restores the damaged rows from their per-type frequency keys (no write on read; the next save stores it).
- **חיפוש מטפל/ת** in the «מטפל/ת 1/2 — פרטני» pickers (filters both; Enter picks a single match) and **«+ הוסף … לרשימת המטפלים»** for a missing name — new internal action `addTherapistToRoster` (proxy key, full money scope only, validated, idempotent, appends a TherapistRates row with the NAME ONLY — rates stay blank and payouts fail closed until filled). SW v35 → v36. See `CHANGELOG-plan-types-save-fix.md`.

### First-payment billing-cycle anchor + עוז one-off repair (2026-11-09)
- A new client's FIRST recorded payment now defines the billing cycle (OP-BILL-01 requested rule): billingDay = the payment day-of-month (an explicit direct-intake billing day still wins; startDate day only as the no-payment fallback), the paid first cycle covers one calendar month FROM the payment date, the intake row's due date / month key follow it and record explicit coverage, and the agreement payment sets the next collection to payDate + 1 month. The pay-before-start refusal is removed from the creation guards (advance payment is the normal pattern); a future/malformed date is still refused. Renewals and the no-drift cycle rule are unchanged.
- One-off editor-run repair `previewOzBillingCycleRepairNow` / `applyOzBillingCycleRepairNow` re-keys עוז קורסיה's two paid rows to the 25th cycles and sets billingDay 25 / גבייה הבאה 2026-12-25 — exact-state verified, drift/second-run refuses, not routed via doGet/doPost. See `CHANGELOG-first-payment-anchor.md`.

### טיפול משלים + שני מטפלים לפרטני (2026-11-09)
- New treatment type «טיפול משלים» in the plan menu with a subtype picker — יוגה / דיקור / רפלקסולוגיה / אמנות (stable keys `yoga/acupuncture/reflexology/art`, Hebrew at render; new append-only Clients column `complementaryType`, server-validated).
- טיפול פרטני at 2+ a week can now name two DIFFERENT therapists (new append-only Clients column `privateTherapists`, JSON array of up to two distinct roster names, server-validated; roster via the new names-only `getTherapistNames` read — no rates cross). Both fields are projected in `getTreatmentPlans` for the therapists app. SW v34 → v35. See `CHANGELOG-complementary-and-dual-therapist.md`.

### Read-only acceptance: continuation task names, navigation and missing-data labels (2026-11-08)
- Refresh Today when the asynchronous admitted roster finishes loading, so existing continuation tasks show their patient names without leaving the screen.
- Open a continuation task by its existing subject/workflow key, including a click before the roster arrives. Same-name patients are not substituted; an absent subject gets an explicit warning and a return-to-roster action.
- A valid entry date with no usable identifier is labelled as missing phone/identifier, rather than missing entry date.
- Four synthetic browser regressions verify these paths and unchanged source sheets/properties. The existing continuation/read-only browser suites are now explicitly included in browser CI. SW v33 → v34; no Apps Script change. See `CHANGELOG-continuation-readonly-acceptance.md` and `docs/crm/OUTPATIENT-READONLY-ACCEPTANCE-20261108.md`.

### Read-only boot — opening / navigating / refreshing never writes (R6 + R10, #149, 2026-11-07)
- **R6 fix (Work acceptance audit, issue #149):** `loadAll` no longer calls `persist()` to drop converted leads — they are hidden on screen only; the source's `_saveAll` already drops every lead a client's `fromLead` points to on the next deliberate save. `GET /api/continuation-roster` no longer runs the milestone sync: it is a pure read (cache hit, miss or `?fresh=1`).
- **The milestone sync keeps working, explicitly:** «🔄 עדכון משימות המשך» in «מסלול המשך» → `POST /api/continuation-sync` (signed-in allow-listed session, JSON only → 401 / 415 otherwise; roster fetched by Node, never typed by a browser). Idempotent by stable task ids: a retry after a lost answer creates / closes nothing twice. A terminal CRM status save still triggers it (that is a deliberate write).
- **Read-only preview:** `GET /api/continuation-sync/preview` → new source action `previewContinuationMilestones` (the same computation as a dry run: no lock, no write, not even sheet creation) so the tab shows «N שינויים ממתינים» / «מעודכנות» / «לא זמין». Old source without the action → «לא זמין», never a write.
- **R10:** a failed payments / charges / stop flags / extra requests / settings / alerts / tasks / activity / offers read shows a «מידע לא זמין» banner (no more silent empty list read as «no debt»); a failed continuation-status read warns instead of showing everyone as «טרם נוצר קשר».
- **Review follow-up (PR #174, 2026-11-07):** (1) pending milestone changes also surface at the top of «היום שלי» with the same one action, so a new admission is never silently missing from Vered's queue (read-only dry run at boot; no write). (2) A lost sync answer no longer claims «nothing changed»: the app reads back (dry run + tasks) and says «העדכון נשמר» / «N עדיין ממתינים — אפשר לנסות שוב בבטחה» / «לא ניתן לאמת». (3) **Finance fail-closed:** when payments or charges did not load, every money write (`savePayment` … `resolveExtraChargeReview`, credits) and any `saveAll` that changes a client's money fields is refused in the browser before sending; unloaded settings cannot be saved over the stored bank details. Non-money work continues. #164 guard untouched.
- Tests: `test/read-only-boot-browser.test.js` (Chromium + real server.js + real Code.gs: open, every tab, 4 refreshes, 2 windows, forced roster miss → 0 writes; Today-only user sees a new admission's pending work and applies it once; finance outage → no money request sent (fails if the gate is removed); browser money list pinned to `lib/money-scope.js`; explicit sync once; lost-answer retry → nothing new; outage → «מידע לא זמין», nothing closed; unauthorized → 401/403/415) — fails on the deployed code, passes here. `test/continuation-milestones.test.js` +2 (dry run predicts the sync exactly, writes nothing; proxy-only). Existing continuation browser test now presses the button. SW **v32 → v33**. **Code.gs changed → Apps Script phase required** after Node. See `CHANGELOG-read-only-boot.md`.

### Same-date future renewal confirmation — current-base candidate (2026-11-06)
- Adapt existing draft #164 to production base `213ffa4609c3453d8ddf5a6eb8a890eacedac3dd`; preserve the newer busy spinner, pricing recovery and session counters.
- Ask for explicit confirmation of a distinct additional payment before reserving a future renewal with the last recorded payment date. The source repeats the guard under the existing lock and persists strict boolean confirmation in the existing journal intent.
- No new sheet, migration or historical financial adjustment. SW v31 → v32. Prepared locally only; not merged or deployed. See `CHANGELOG-op-bill01-advance-confirmation.md`.

### A busy spinner on every action button (2026-11-05)
- **Request (Sandra, production):** «כשלוחצים על כפתורים שמירה איפוס או כל שינוי תוסיף ספינר» — several actions gave no feedback between the click and the result, so users clicked twice (a double «יצירת הצעה» or «אישור מחיקה» is a duplicate-write risk).
- **One shared helper, `public/busy.js` (`window.Busy`)**, wrapped around every control that starts a write or a reload: `Busy.withBusy(button, fn)` disables the pressed control, sets `aria-busy="true"`, replaces a button's label with a **pure-CSS inline spinner** after pinning its measured width/height (no layout jump), **drops a second click** (the wrapped action is never called twice), and restores the control **on success and on failure**. A `<select>` / `<input>` keeps its content and gets a soft sheen instead. RTL-safe (`border-inline-end`), and under `prefers-reduced-motion` it fades instead of spinning. For actions that reload a list the spinner is held until the refresh finishes, not just until the POST returns.
- **Where:** the patient card (עריכה save, חידוש ותשלום, + הוסף טיפול, status select, «סמן כתשלום לפי טיפול?», שולם / בטל סימון, אימות תשלום, per-charge ✏️ / ✕ / שולם, סיים טיפול, ✕ מחיקה), גבייה rows (תקופת כיסוי save + ↺ איפוס, סכום גבייה, הסר), leads (save, stage ← →, convert, agreement, לא רלוונטי, הסרה, קליטה), «היום שלי» / CRM (✓ / 👤 / ✕ and the 📞 / ➕ / ⏩ submits), «מסלול המשך» (שמור, צור ליד), the alerts panels (אישור טיפול נוסף, הסרת בקשת הפסקה), **תמחור חבילות** (יצירת הצעה, אישור מחיקה / איפוס, אישור תמחור, בחירת מחיר, התאמת סכום, סמן כנשלחה, ממתינה להחלטה, אושר / נדחתה, הארכה, עדכון מעקב, שיוך, catalog saves, רענון), the header רענון, settings, credits, therapist payouts and sign-in. **No business logic, payload or #170 single-flight/recovery path changed — only wrapped.**
- Tests: `test/busy.test.js` (19 unit tests — set/cleared on success, on a sync throw and on a rejection; re-entrancy blocked; a `<select>`'s options preserved) and `test/action-busy-spinner-browser.test.js` (Playwright 1280 + 360, the upstream held open: a patient-card save, the card's חידוש ותשלום, a quote creation, 🗑 מחיקה and רענון — spinner shown, button disabled, a second click sends nothing, restored after success **and** after a server error). Two source-shape guards updated; `test-support/financial-ui-fixture.cjs` loads the busy adapters. SW cache **v30 → v31**. **No `Code.gs` change — no Apps Script phase.** Supersedes the stale PR #105. See `CHANGELOG-action-busy-spinner.md`.

### Session counters for the therapists app, monthly units, אינטייק (2026-11-05)
- `getTreatmentPlans` adds **`monthQuota` / `monthUsed` / `monthRemaining` / `makeupSessions`** per client — counts only (this month's plan quota, «happened» rows in `SessionLog`, remaining ≥ 0 or `null`, `creditsOwed` as a session count). No amount crosses; the key set is pinned by tests.
- **Monthly units honoured**: `_planMonthlyQuota` reads `sessionsPerWeek._units` — «1 / חודש» is 1 per month (the credit engine in `recordSessionOutcome` counted it as 4). Weekly / bare numbers unchanged (× 4).
- **`אינטייק` is a clinical session type** in `CLINICAL_TO_BILLING` (Code.gs + `public/treatment-map.js`, 13 keys): a psychiatrist's intake (₪900 pay, ₪2,300 session value) was rejected as `unknown_type` and never reached SessionLog / «תשלומי מטפלים». `test-support/google-operational-drill-candidate.gs` regenerated (helpers changed).
- Tests: `test/plan-session-counters.test.js` (6, real Code.gs) + updated pins. See `CHANGELOG-plan-session-counters.md`.

### CI: the protected-price browser test no longer waits for `networkidle` (2026-11-05)
- `test/protected-price-browser.test.js` reloaded the page with `waitUntil: 'networkidle'` while a service worker controlled it — that state does not settle reliably and timed out on slow runners, turning a green change red (and a red CI blocks the Railway deploy). Both reloads now wait for `domcontentloaded` plus the explicit signals the assertions need (`#app` visible, the protected globals present); nothing about what the test proves changed.

### «תמחור חבילות» recovers after a server restart (2026-11-05)
- **Report (production, 08:13, right after a Railway redeploy):** the pricing tab showed the admin tab bar over a bare «רשימת הבקשות לא נטענה.» — no error, no retry — «רענון» did nothing, and only a full page reload helped.
- **Root cause (`public/package-pricing.js`)**: the catalog-admin privilege is a server-side in-memory record, so a restart forgets it under an open tab. `loadAll()` returned silently on `admin_required` / `unauthorized`, leaving `S.catalog` / `S.requests` `null` **with `S.loadError` empty** — so the red «הנתונים לא נטענו … נסי שוב» banner never rendered; the gate view had nothing to press; and «רענון» called a bare `loadAll()`, which never renews the privilege by itself.
- **Fix:** `loadAll(renewed)` renews the privilege ONCE on `admin_required` and repeats the load transparently; if it cannot be re-obtained the gate comes back (now with a «נסי שוב» button, so no page reload is needed); anything else sets `S.loadError`. «רענון» and «נסי שוב» both route through the new `refresh()` → `boot()`, the same sequence as the first load. A successful load undoes a gate a sibling call had set. `unauthorized` still goes to sign-in; `adminFlight` / `bootFlight` single-flight untouched; `mountOfferForm` inherits the recovery.
- Tests: `test/pricing-session-recovery-browser.test.js` (7 — Playwright 1280 + 360 with the restart emulated as the server experiences it, plus source invariants that run without a browser; two of them fail on the pre-fix code). SW cache **v29 → v30** (`package-pricing.js` changed). **No `Code.gs` change — no Apps Script phase.** See `CHANGELOG-pricing-session-recovery.md`.

### Patient search on «היום שלי» + a browsable offer picker (2026-11-04)
- **«חיפוש מטופל» pinned at the top of «היום שלי»**, above the KPI strip: one full-width RTL box, placeholder «חיפוש מטופל — שם או טלפון…», debounced ~150 ms. Partial name match anywhere (case-insensitive, Hebrew niqqud ignored) **or** phone matched digits-only, so `052-378-7911`, `0523787911` and `3787911` all find the same client. A dropdown of at most 8 rows — `name · phone · service/house` + a **פעיל / לא פעיל / ליד** hint — over the lists the app has already loaded (`state.clients`, `state.leads`; open leads only). **No new backend call and no new Apps Script action.** Picking a row reuses the existing navigation (`dashOpenInTab` / `openLeadModal`): the tab's own search is prefilled, the card is scrolled into view, the box clears. ↓ / ↑ / Enter / Esc, click-outside closes. **No financial field on a row**, so an operational session (דנה) uses it exactly as ורד does. Full width with no horizontal overflow at 360 px. New pure module `public/global-search.js`; the existing «🔎 איתור מטופל» forensic panel is untouched. See `CHANGELOG-global-patient-search.md`.
- **«למי ההצעה» browses again:** since #167 the offer picker rendered only after 2+ typed characters, so clicking the empty field showed nothing and Vered could not scan the admitted patients / open leads (a regression against the pre-#167 `<select>`). Focus or a click now opens the grouped list at once — «מטופלים (n) · מאושפזים (n) · לידים פתוחים (n)», 15 rows per section, scrollable (`max-height` `280px → 45vh`), honest uncapped totals, a muted «הקלידי שם או טלפון לסינון…» under a truncated section; Esc / click-outside close. `matchTargetsGrouped(targets, '', perType)` now returns every target grouped via the new pure `browseTargets`; `matchTargets('')` still returns `[]`. Typing filters exactly as before, now from one character. See `CHANGELOG-offer-picker-browse.md`.
- Tests: `test/global-search.test.js` (10), `test/offer-picker-browse.test.js` (6), `test/global-patient-search-browser.test.js` (Playwright, 1280 + 360, both features, ורד and דנה). SW cache **v28 → v29** (`index.html`, `app.js`, `style.css`, `package-pricing.js` changed). **No `Code.gs` change — no Apps Script phase.**

### CRM follow-up 2 — Sandra's production review (2026-11-04)
- **Billing mode per client:** `billingMode` ∈ {`package`, `per_session`} — append-only `Clients` column 39 (mirrored on the tombstone; blank = package; no migration). «אופן חיוב» toggle in עריכה / intake; a `per_session` client has no overdue banner, no renewal / collection row, never sits in «תשלומים באיחור», is excluded from the money KPIs and the billing tab's base due list; the card shows «משלם/ת לפי טיפול». One-click suggestion chip «סמן כתשלום לפי טיפול?» for פרטני-only clients without a package. Money key (ops sessions never change it).
- **«💰 הצעת מחיר» on the client card** (ורד): the same new-offer form, target locked, inside the card; the quote shows on the card at once (`PackagePricing.mountOfferForm`).
- **Delete / reset a quote** (ורד only, 403 `offer_delete_vered_only` at Node + `vered_only` at the source): soft delete (`deleted`, hidden everywhere, row + trail kept) and reset to an empty draft, both with an in-app confirmation and an `adjustLog` entry.
- **Target picker:** one search field, three sections — «מטופלים», «מאושפזים» (Dashboard roster, stable ref `roster:<id:…|phone:…>`), «לידים פתוחים»; a roster / lead pick links the quote so it shows on the lead card and in «מסלול המשך».
- **WhatsApp fix:** «הכן הודעת WhatsApp» did nothing (panel below the fold, recipient select with a disabled default, `window.open`); now two synchronous anchors «שליחה לאורן» / «שליחה למטופל» (`wa.me`, `target=_blank rel=noopener`), inline hint to הגדרות when Oren's number is missing; status still moves only via «סמן כנשלחה», which stores the recipient kind + last four digits only.
- SW `v26 → v27`. See `CHANGELOG-crm-followup-2.md`.

### Hotfix — client saves refused as stale after #163/#165; package change (2026-11-04)
- **Root cause (Node proxy, `server.js`)**: the 60-second `getData` cache could be filled by an upstream read that a write had overtaken — a `GET /api/sheets` whose Apps Script read was in flight when a `saveAll` / renewal landed came back after the invalidation carrying the pre-write sheet and was stored. Every tab reloading in the next 60 s (the stale-conflict reload included) got rows without that write and its who/when stamps, so its next save echoed an old `updatedAt` against a changed row and was refused: «השינוי ל־… לא נשמר — אורן / ורד עדכן/ה קודם», with ורד's own earlier save named as the "other" editor, repeating on retry. Fix: a write generation counter; a read that lost the race is re-read once (`X-Cache: MISS`) or answered uncached (`X-Cache: BYPASS`), and never cached. The row-level conflict check is unchanged.
- `public/app.js`: the reload after a conflict / `staleSave` asks the proxy for a fresh read (`?fresh=1`); ordinary loads keep the cache.
- `public/conflicts.js`: a row refused because a renewal / extra-charge operation is still open on it (`reason: financial_operation_pending`) now says so and how to clear it («יש פעולה כספית פתוחה … לאשר את ההשלמה») instead of «ורד עדכן/ה קודם».
- Package change re-pricing verified end to end (browser + real Code.gs): עריכה writes the new frequency and the amount entered; חידוש ותשלום writes `pricePerSession` = the renewal amount, the new frequency and `packageChangeDate` = paid date. There is no catalog-driven automatic price on the card today (the amount is entered); nothing new was invented.
- Tests: `test/proxy-read-after-write.test.js` (race, re-read, bypass, cache contents), `test/package-change-save-browser.test.js` (Playwright: edit → persisted after reload; stale-for-others tab saves its own change and reloads fresh; renewal re-prices, reserved-row wording, saves after «אישור וסגירה»), `test/name-picker-conflicts.test.js` (wording). SW cache v26 → **v27** (app.js, conflicts.js changed). No `Code.gs` change — no Apps Script phase. See `CHANGELOG-hotfix-stale-save.md`.

### OUT → Therapists request status synchronization (2026-11-04; DRAFT)
- Manager-originated package requests now return their actual price-free Outpatient CRM milestones to the requesting coordinator: `pending`/`priced` legacy values retained, plus `sent`, `awaiting_decision`, `approved`, `rejected`, `expired`. Before this fix the existing source returned **pending** for every state except literal **priced**, causing an accepted or rejected offer to appear «ממתין לתמחור» in Therapists.
- No prices, patient data, financial records or source schema are exposed/changed. Exact requester scope and same-ID retry behavior retained; source fixture tests cover all milestones. Requires coordinated Therapists status-label support before a production rollout. See `CHANGELOG-manager-offer-sync-20261104.md`.

### CRM follow-up 1 — Sandra's production review (2026-11-04)
- «היום שלי»: the first section is now **«תשלומים באיחור»** and holds ONLY overdue payment / collection rows (unpaid cycle, collection task past its date); every other late or dated item (continuation offers, offer follow-ups, contacts, today's tasks) moved to the new **«מעקבים ומשימות במועד»** right below it. The «חידושים וגבייה» card hint counts the same rows (`overduePayments`).
- Offer form («הצעת מחיר חדשה»): the «למי ההצעה» picker is a full-width searchable field (name or phone → matches with name · phone · house/type); «שם לקוח לא רשום» + phone on their own row beneath. No horizontal scroll at 360px.
- Pricing flexibility for ורד only (server-enforced): custom line item (free-text name + quantity + unit price) and per-line manual price override on catalog items with a required reason (catalog price struck through); totals computed server-side from the submitted lines, non-Vered → 403, override without reason → 400, every override / custom line appended to `adjustLog` (actor, catalog price, new price, reason, timestamp). No new sheet columns. See `CHANGELOG-crm-followup-1.md`.

### Offers CRM in «תמחור חבילות» + WhatsApp (2026-11-03)
- «➕ הצעת מחיר חדשה» (lead/client, packages + single treatments + quantities, Solo tier, validity, follow-up, owner, notes; double click = one request); statuses draft · ready_to_send · sent · awaiting_decision · approved · rejected · expired (legacy mapped at read, expired computed at read); prices from the catalog server-side only; discount = existing adjust with reason; «אושרה» creates no charge/payment. Price-free `GET /api/offers` feeds the cards, «היום שלי» and «מסלול המשך»; דנה 403. Nine appended `PackageRequests` columns.
- WhatsApp: prepared message to אורן (number in Settings) or another number, opened via `wa.me` for human sending; only «סמן כנשלחה» moves the offer to `sent` (date, recipient, follow-up). See `CHANGELOG-offers-crm.md`, `CHANGELOG-offer-whatsapp.md`.

### מסלול המשך — CRM flow with milestones from the entry date (2026-11-03)
- Milestones +1/+2/+3 calendar months from the ACTUAL entry date (clamped, leap-safe), a contact task 14 days before each (`cont::<ref>::<entryDate>::m1|m2|m3` in the existing Tasks sheet, subject `cont:<ref>`, ref = Dashboard id or normalized phone — never the name); server-only idempotent sync (`syncContinuationMilestones`, run by Node from its own roster fetch + `POST /api/continuation-sync`): corrected entry date moves, discharge / terminal status closes. No entry date → «חסר תאריך כניסה», no task.
- Tab: status / owner / last contact / next contact / offer / history per patient; phone-only linking with manual-check chip; five appended columns on the workflow sheet. «היום שלי» names the milestone rows and shows last contact + outcome on every row. See `CHANGELOG-continuation-milestones.md`.

### CRM navigation order + win-back follow-up (2026-11-03)
- «שימור לידים» and «מטופלים לא פעילים» move to the end of the menu; lost leads carry the CRM block (last contact / next contact / owner); archive cards restyled to the light theme. `test/crm-nav-order.test.js`. See `CHANGELOG-crm-nav-order.md`.

### «תמחור חבילות» buttons opened nothing (fix, 2026-11-03)
- `public/package-pricing.js`: single-flight catalog login/boot (two mounts during the load ran two logins that revoked each other → `401 admin_required` → redraw loop); an expired 15-minute privilege is renewed once and the clicked action retried instead of dropped; a failed load shows «הנתונים לא נטענו» + «נסי שוב» instead of an empty catalog; an unrelated host re-render no longer wipes the open screen. Browser regression `test/package-pricing-buttons-browser.test.js` (1280px + 360px). See `CHANGELOG-package-pricing-buttons-fix.md`.

### OP-BILL-01 review fix B1: coverage starts on max(paymentDate, cycleDate) (draft, 2026-11-03)
- An ordinary new monthly receipt paid BEFORE its due cycle is an advance from the due date (due 1 Nov, paid 28 Oct → 1 Nov–30 Nov, next 1 Dec); paid on/after it covers one month from the actual payment (due 1 Nov, paid 10 Nov → 10 Nov–9 Dec, next 10 Dec). Paid 25 Oct on a 25 Oct cycle → through 24 Nov, next 25 Nov (unchanged).
- Why: the pure paid-date rule put an early payment's next collection in the SAME month key as the settled cycle, so the following renewal was refused forever (`pay::<id>::base::<YYYY-MM>` already existed) and the chip refused it as already paid.
- `CL.paymentDateCoverage(paymentDate, cycleDate)` / `_finPaidDateCoverage(paymentDate, cycleDate)` are exact mirrors (parity-tested incl. month-end/leap clamps). Applied in the renewal modal, the quick chip, עריכה, intake and activation; `withDefaultCoverage` uses the row's own dueDate. The card's paid-through review projects the same window, so a legacy early payment stamped with its due window now reads as confirmed instead of review.
- Historical rows are not rewritten; stored journal intents replay unchanged. The shared renewal fixture (paid 25 Feb for the 28 Feb cycle) now expects 28 Feb–27 Mar / next 28 Mar. See `docs/OP-BILL-01-PAYMENT-DATE-POLICY.md`.

### OP-BILL-01 review fix B2: settle an existing unpaid/partial cycle row in place (draft, 2026-11-03)
- The journalled renewal accepts `priorPayment {id, status, amountPaid}` for an existing unpaid/partial row of the same cycle: the source verifies it against the sheet under the lock, pins the full observed row in the journal intent, re-checks it at apply and UPDATES that row (same id) instead of appending or refusing `renewal_payment_exists`. A stale/paid/foreign expectation → `prior_payment_changed` / `invalid_renewal_payment` with no journal write; a row changed mid-flight → review `source_changed_before_apply`. A browser-supplied pinned row is ignored.
- Quick chip: an OVERDUE unpaid/partial cycle is settleable again (today-based B1 window written explicitly on the row, anchor = window end + 1). A PAID row is still never re-dated, and an explicitly recorded different period is never overwritten.
- גבייה editor: unpaid/partial → paid for the client's DUE cycle opens the renewal (which settles the row in place); older arrears are settled directly with the B1 window and do not move the anchor. No header change, no legacy-id row rewrite. Regressions in `test/op-bill01-b1-b2-regressions.test.js`.

### CRM money scope — review fixes on #162 (2026-11-03)
- **Price table refused for an operational session.** `treatment-map.js` holds the client price table (per-session and per-month amounts incl. VAT), not only the clinical→billing map; it is now in `MONEY_STATIC` → 403 for דנה, like `therapist-pay.js`. `loadProtectedScripts` tolerates that refusal for an ops session (`CHANGELOG-crm-money-scope.md` corrected).
- **Money-task trail hidden from an operational session.** `getActivity` for ops filtered on an event kind that never occurs; the created / completed / deferred / reassigned / cancelled events of a collection task (free-text title) and the contacts that close or spawn one reached דנה. Events now carry `money:true` + task id in `detailsJson`, and the ops read also drops anything referencing a money task on the Tasks sheet (legacy rows), read without creating it (`CHANGELOG-crm-tasks-activity.md`).
- **`getHandoffStatus` no longer creates or re-heads sheets.** The Dashboard feed read via `_ensureSheet`; it now uses `getSheetByName` and treats a missing sheet as `[]` (`CHANGELOG-crm-handoff-status.md`).
- **Contact / task modals mint a fresh idempotency key per opening.** A `dataset.sid` left by a timed-out save survived cancel + reopen and made the next patient's contact / task a server-side «replay» (never saved).
- Follow-up (not in this change): `MONEY_GET_ACTIONS` / `MONEY_POST_ACTIONS` are a deny-list — a future money action must be added there explicitly or an operational session can call it. An allow-list of permitted actions would fail closed.

### Deploy-window guard for operational saves (2026-11-03)
- `apps-script/Code.gs`: new read-only `getCapabilities` GET (proxy-secret gated, no Sheets access) reporting `{ moneyScope, paidDateCoverage, recoveryHold }`; append-only flags.
- `lib/backend-capabilities.js` + `server.js`: an ops-scope (דנה) `saveAll` is forwarded only after the live backend reports `capabilities.moneyScope === true`; otherwise `503 { ok:false, error:'backend_upgrade_pending' }` with nothing forwarded. Positive answers cached 5 min in memory; negatives and probe failures fail closed and re-probe. Closes the Railway-first / Apps-Script-second window in which the OLD source would have overwritten every client's stored money with the stripped fields. ורד / אורן unaffected.
- `public/app.js`: that refusal shows «המערכת בעדכון, נסי שוב בעוד מספר דקות»; forms stay open.
- Tests: `test/backend-capabilities.test.js` (6). Docs: DEPLOY.md «Node-first window» + «Operational notes», release record step.

### Sandbox drill push workflow (2026-11-03)
- New dispatch-only `.github/workflows/sandbox-drill-push.yml` builds the OP-03 drill from the exact checked-out source and pushes it with clasp to an ISOLATED standalone Apps Script test project (input script ID). It refuses the production script ID, pins the dispatched ref to `expected_commit`, never deploys and grants `contents: read` only. Guard test `test/sandbox-drill-push-workflow.test.js`. Replaces the failed 137 KB browser clipboard transfer.

### OP-BILL-01 integration/recovery qualification (draft, 2026-11-03)
- Reuse existing CRM #142–148 and OP-03 #139/#160 on the sole #162 candidate; preserve deployed #158/#161 and the 2 November acceptance patch. No new CRM or billing engine.
- CRM writes recheck the recovery hold after acquiring their lock; CRM reads never create/extend sheets. Eight reproduced failures are covered by 20 integration regressions.
- Backup assertions verify exact source inventories across pre/post-CRM schemas. A separate disabled candidate drill exercises nonempty Tasks/Activity recovery and replay. Historical native files and the original generated drill are unchanged.
- See `docs/OP-BILL-01-INTEGRATED-RELEASE-20261103.md` for validation and the remaining native-execution/approval gates. No production changes.

### OP-BILL-01 release acceptance: retain the missing-receipt action (draft, 2026-11-02)
- The paid-period review renderer no longer hides #161's guarded historical missing-receipt confirmation. Irregular anchors and already-paid disputed receipts remain read-only review cases.
- Real-browser regressions cover confirmation, reload, an independent reader, no duplicate receipt and unchanged historical anchor. Six release-transition checks preserve old journal intents and expose the pending-operation rollback boundary.
- Replaced the policy TODO with a persisted-source → card → revenue acceptance check for an ordinary renewal and explicit two-month prepayment.
- Current-base, backup metadata, CRM/OP-03 compatibility and exact remaining release gates are recorded in `docs/OP-BILL-01-RELEASE-ACCEPTANCE-20261102.md`. No merge, deploy, permission change or live financial data operation.

### Fix: «נדרש אימות תשלום» after marking a patient paid (2026-11-02)
- עריכה: setting the status to «שולם» without changing the paid date saved the client as paid with no payment row. It now records the CURRENT cycle's base row when the anchor is already ahead (anchor not moved).
- The «נדרש אימות תשלום» chip is now a confirm button for editors: records that cycle's row (package amount, stored paid date) after an explicit confirm; failures show the financial-save warning. SW v22 → v23. No Apps Script change. See `CHANGELOG-payment-verify.md`.

### Fix: «סיים טיפול» did not persist after another edit of the same card (2026-11-02)
- `saveAll` now returns `stamps` (id → updatedAt, stamps only); `persist()` adopts them, so a second edit of the same row from the same tab is no longer refused as a conflict with the tab's own first edit.
- Discharge uses `persistClientChange`: a refused save rolls back and shows «סיום הטיפול לא נשמר» instead of a false «סיום נשמר». Real concurrent-edit protection unchanged. SW v21 → v22. Code.gs changed (Deploy Apps Script after merge). See `CHANGELOG-discharge-persist.md`.
### Landing KPIs back on top (OP-CRM-G, draft 2026-10-31)
- מטופלים פעילים / הכנסה חודשית (ורד, אורן) / לידים פתוחים above «היום שלי»; breakdowns open by default; clearer card label. See `CHANGELOG-crm-landing-kpis.md`.

### CRM program — acceptance record + release checklist (Phase F, draft 2026-10-31)
- `docs/crm/ACCEPTANCE-OUTPATIENT.md`, `docs/crm/RELEASE-CHECKLIST.md`; ops sessions skip money reads at boot. See `CHANGELOG-crm-acceptance.md`.

### Handoff status feed for the Dashboard (OP-CRM-2 / G2, Phase D, draft 2026-10-31)
- New read-only cross-app action `getHandoffStatus` (fail-closed `HANDOFF_STATUS_SECRET`): by exact `outpatientIds` / `dashboardPatientIds` only → operational state, owner, next action, dates; no money/clinical/phone. See `CHANGELOG-crm-handoff-status.md`.

### «היום שלי» — one task engine, priority order (Phase C, draft 2026-10-31, stacked on 3B)
- Persisted tasks become rows; derived rows are suppressed when an open task covers the subject; the day is shown in the program's priority order with inline ✓ / 📞 / ⏩; new «משימות לביצוע» / «שיחות להיום» cards (null-not-0). See `CHANGELOG-crm-my-day-tasks.md`.

### Tasks, Activity and contact history (OP-CRM-3B, draft 2026-10-31, stacked on 3A)
- New append-only `Tasks` + `Activity` sheets and 8 internal actions (`getTasks getActivity createTask completeTask deferTask reassignTask withdrawTask logContact`), idempotent by submissionId, actor from the session; every lead/client card shows last contact, next action, open tasks with direct actions and the history; «יצרתי קשר» form with no default follow-up date; money tasks invisible to an ops session. See `CHANGELOG-crm-tasks-activity.md`.

### Server-side money scope — דנה operational (OP-CRM-3A, draft 2026-10-31)
- The Node proxy decides each session's money scope from the signed cookie (fail-closed) and enforces it: money actions 403, every `/api/sheets` answer deep-stripped of money for an operational session (fresh/cached/stale), pay constants refused, `saveAll` carries the scope so Apps Script keeps stored money on her saves. UI hides money tabs/fields. See `CHANGELOG-crm-money-scope.md`.
### Light CRM theme on the Outpatient's own palette (OP-CRM-4, 2026-10-29)
- Same format as the Dashboard CRM — light page, white surfaces, fixed right-side menu with an icon per screen on desktop — on the Outpatient's own sage/forest palette (not the Dashboard's slate/teal). Token names unchanged; all hard-coded dark colours mapped to light; AA contrast pinned by test. Mobile layout untouched. `theme-color`/manifest updated. SW v21 → v22. No Apps Script change. See `CHANGELOG-crm-theme.md`.

### «היום שלי» — CRM opening screen (OP-CRM-1, 2026-10-29)
- The first tab is now «היום שלי»: summary cards, an urgent band and work lists by domain (פניות/היכרויות, תוכניות להפעלה, חידושים וגבייה, ממתין לאישור, המשך טיפול) built by the pure `public/my-day.js`; KPIs and breakdowns collapsed below. No urgency by lead age; a source that did not load shows «המידע אינו זמין», never 0; money hidden for דנה (display only — server-side separation is a later PR). SW v20 → v21. No Apps Script change. See `CHANGELOG-my-day.md`, `docs/crm/OUTPATIENT-STAGE0.md`.

### OP-03 operational recovery (draft)
- Add two regressions and runbook clarifications for the uninstalled,
  default-disabled removed-leads S1:U1 header helper (see
  `CHANGELOG-removed-leads-header-correction.md`). Tests and documentation only;
  the helper, runtime and frozen evidence are unchanged. The original
  three-cell consent remains conditional, there is no new production approval,
  and the nine native Google runs remain completed and are not rerun.
- Integrate merged PR133 (`b14db799`) into this draft, preserving its roster,
  personal-PIN authentication, historical assignees, SW20 and updated tests.
  Resolve the two documentation conflicts without restoring obsolete release
  labels. Apps Script, drill tooling and all retained native evidence are
  unchanged. Record the newly exposed actual base and current integration gate.
- Record a read-only release-readiness check of the existing source and latest
  nightly snapshots. Three affected header prefixes match; removed-leads still
  lacks its final three current headers. Retain the exact correction proposal
  and the legacy backup-coverage gap without changing production. Refresh the
  main runbook to recognize the completed native acceptance.
- Complete a separate synthetic approved-policy acceptance extension for the
  already completed test project: retained native evidence, isolated namespaces,
  immutable setup and fixed-policy verifier modules, and measured two-pass finish.
  Read-only Advanced Sheets observations cover cell formatting and dimension
  visibility. After the owner's explicit Google API terms consent, activate
  Sheets v4 in the existing project without changing its Sheets-only scope.
  Native prepare/capture/restore/verify each pass once
  (9.226/123.653/106.596/104.427s), with
  exact packets, three owner-only permission checkpoints and committed evidence
  binding. The separate fixed verifier refuses a changed policy, passes both
  finish proofs and the late native comparison, then removes the fixture hold
  last. Final state is verified and idle; the original five results are unchanged.
  See the [result addendum](docs/evidence/op03-manual-tabs-2026-10-27-result.md).
  The production pin stays blank.
- Harden the acceptance tooling after bounded static review: require a generated
  evidence-binding block in the exact committed record, three chronological
  owner-only permission observations with stable identities and creation times,
  and a cooperative four-minute phase budget checked before hold deletion.
  Preserve diagnostics on deadline refusal; a single in-flight Google call or
  hard execution termination remains outside the cooperative guard.
- Record all five native Google phases passing on integrated candidate 3297311c
  on October27, using the already prepared project. Verify owner-only files,
  preferred-house preservation, held-writer refusal and exact retries; preserve
  original state/artifacts without reruns. Retain separate candidate evidence
  and measured 35.615/55.475/39.284/45.727/81.587s execution durations.
- Integrate released PR132 (336c8ef9), keeping its preferred-house UI/SW19.
  The new writer rechecks recovery hold after acquiring its lock, before even
  extending headers. Add queued-write and four-schema recovery regressions;
  regenerate the isolated drill with a nonempty preferred house and hold refusal.
  Older-width snapshots remain inspection-only; no automatic schema migration.
  Earlier native evidence stays attributable to 09a00ab5, not this integration.
- Record five passing native Google drill phases on candidate 09a00ab5 with
  private synthetic workbooks, exact saved-code comparison and measured timings.
  Add retained evidence and narrow test-project consent to Sheets only. This is
  documentation-only; production and approved manual-policy gates remain open.
- Add a default-disabled, evidence-pinned manual-tab recovery verifier, retaining
  all known-table/journal/configuration checks and hold-last ordering. Synthetic
  tests cover exact scope, changed grids/types, formulas, missing evidence and
  late target edits. No approved real policy yet; the isolated native drill
  passed on October 26 (see the evidence document).
- Refresh compatible Express/body-parser/qs lockfile patches after the current
  audit found GHSA-27r3-jxmh-p828 (body-parser denial of service). See the OP-03
  changelog for validation; application routes and dependency ranges unchanged.
- Integrate released base 8b68cd75 without changing its public assets; add an
  isolated phased Google acceptance runner with explicit project binding,
  synthetic mixed journals/sessions/packages and local failure-path tests.
- Integrate released packages and gate recovery completion on whole-run backup
  drainage; retain marker on uncatchable termination for operator review.
- Nightly backup now includes session/rate/configuration and operational history,
  a complete inventory, and guarded recovery verification. Unknown tabs remain
  explicit recovery blockers. See `CHANGELOG-operational-recovery.md`.

### User roster: שירן → אורן, יעל → דנה + personal PINs (2026-10-26)
- Login/assignee roster is now ורד / אורן / דנה; שירן, יעל (and ירדן) are retired (refused at login, stale cookies refused, history untouched).
- אורן and דנה each sign in with their OWN PIN from Railway variables `USER_PIN_OREN` / `USER_PIN_DANA` (4–6 digits, distinct from `APP_PIN` and each other, fail-closed, names-only logging); ורד keeps `APP_PIN`. `APP_PIN` no longer signs in as אורן / דנה.
- משוייך ל dropdown updated; editing an old lead assigned to a departed person keeps that name. SW v19 → v20. See `CHANGELOG-user-roster-oren-dana.md`.

### Preferred house (בית מועדף) on clients + createLead handoff (draft)
- New append-only column `preferredHouse` at the END of `CLIENTS_HEADERS` (position 38), mirrored at the end of
  `CLIENTS_REMOVED_HEADERS`, `LEADS_HEADERS` and `REMOVED_LEADS_HEADERS`. Allowed: קיסריה עפרוני, קיסריה ריהאב,
  רעננה אשר, רעננה הפרדס, רמות השבים, or blank. Server-validated (exact match, ≤ 40 chars, formula-safe).
- Edits go through the new single-cell `setPreferredHouse` action (script lock, proxy key, financial-op guard);
  `saveAll` keeps the on-sheet value for existing rows. `createLead` accepts an optional `preferredHouse`
  (invalid → `invalid_preferred_house`, no row); without it nothing changes. Dropdown in add/edit client forms,
  row on the client card, chip on the lead card, carried lead → client on activation. SW v18 → v19.
  `body-parser` 1.20.8 → 1.20.9 (lockfile, `npm audit` high). See `CHANGELOG-preferred-house.md`.

### Browser-tab favicon — letter O (draft)
- Green «O» on the dark ground (`/favicon.ico`, `.svg`, 16/32 px PNG) served by explicit public static routes, plus
  `<link rel="icon">` tags in `index.html`; `/favicon.ico` used to return the SPA page (`200 text/html`). SW v17 → v18.
  See `CHANGELOG-favicon.md`, `docs/favicons.md`.

### Price and pay constants are session-only (confidentiality fix, draft)
- `treatment-map.js` / `therapist-pay.js` no longer public: session-only, `no-store`, loaded after sign-in,
  dropped on logout, never cached; SW v13. See `CHANGELOG-protect-price-constants.md`.

### One-screen sign-in + calculator shows every option (owner decisions 2026-10-20, draft)
- Sign-in: the names are shown next to the PIN field and posted together `{pin, user}` (no second screen). `GET /api/users` is now PUBLIC
  (`no-store`, first names only). Oren/Shahar stay in the Therapists app (no Outpatient role). Calculator: all packages/months/Solo tiers as buttons.
  SW v16 → v17. No `apps-script/**` change. See `CHANGELOG-one-screen-signin.md`.

### PIN screen: «המשך כצופה בלבד» removed (owner decision 2026-10-20, draft)
- The PIN screen only offers the PIN entry. A stale remembered viewer flag is ignored and cleared. It was a client-only display mode and never an
  access control (the cookie is the credential), so this removes an option, it does not change server authorization. SW v15 → v16. No `apps-script/**` change.

### Pricing tab opens for Vered's name — second code removed (owner decision 2026-10-19, draft)
- `CATALOG_ADMIN_PIN` and its failure limiter are no longer used by any route; `POST /api/catalog-admin/login` needs no body and mints the
  scoped admin cookie only for the signed-in name in `CATALOG_ADMIN_USERS` (`ורד`); others get `403 vered_only`. The tab opens by itself.
  Honest limit: anyone who knows the shared `APP_PIN` can pick «ורד». SW v14 → v15. See `CHANGELOG-pricing-name-only.md`.

### Package catalog + pricing requests (OP-PKG, draft)
- Solo (range) price is now chosen from three tiers — minimum / midpoint / maximum — instead of free text (owner decision 2026-10-19); VAT 18 % and current prices confirmed.
- New Vered-only tab «תמחור חבילות» (calculator, requests with badge, catalog
  with versioned edits). Quotation only: integer agorot, inclusive VAT (18 % is
  an assumption), immutable quote snapshots, `priced` ≠ paid, attach stores a
  reference only. No charge/payment/credit/TherapistRates/payout change.
- Real Vered-only authorization: server-verified `CATALOG_ADMIN_PIN` (rate
  limited, fail-closed) → 15-minute scoped HttpOnly cookie; Node rebuilds every
  private call from an allowlist with a session-derived actor and a body-bound
  HMAC assertion that Apps Script verifies. `/api/sheets` refuses package/admin
  actions and authority fields.
- Manager boundary for the therapists app: `PACKAGE_CATALOG_SECRET` (price-free
  reads) and `PACKAGE_REQUEST_SECRET` (submissions) with explicit allowlisted
  responses; idempotent UUID + payload-hash requests. The therapists side exists as
  ezone-therapists draft #105 (not released; contract: `docs/package-therapists-contract.md`).
- ירדן retired: removed from picker/assignedTo, old session cookies refused,
  UI copy neutral («צוות מסלול המשך»). `APP_PIN`/`SESSION_SECRET` rotation is the
  manual step. Backup/restore now covers two new sheets (manifest 9 or 11 rows).
- SW v11 → v14 (v12 = #121, v13 = #123, both shipped). Docs: corrected
  the outdated «auto-deploy» description to the explicit dispatch phase.
  Needs the Apps Script release phase. Single release checklist (secrets, config, alignment checks,
  PDF verification): `docs/package-release-checklist.md`. See `CHANGELOG-package-catalog.md`.

### Recoverable additional-charge creation (OP-02b2-b candidate)
- Source-owned immutable charge/optional payment intent, exact readback and
  cross-device recovery; shared renewal guards and audited review on uncertainty.
- Persist treatment type and weekly frequency already entered in the UI through
  append-only ClientCharges columns; old-tab omissions preserve saved values.
- Preserve existing payment dates/ids/coverage; test interruption and mixed-kind
  backup restore. SW v11 → v12. Separate approval before ordered release.
- Source @97 cannot read extra history, even terminal: forward fix required.
  See `CHANGELOG-extra-charge-journal.md` and `docs/extra-charge-journal.md`.
- Review hardening: freeze v1 history validation, pin the source recording day
  and existing coverage rules, and block stale recovery controls on failed reads.
  Cross-device fixtures use a current staff member for compatibility with #122.

### Planned exit date (`plannedExitDate`)
- `getTreatmentPlans` gains one optional key, `plannedExitDate`: the planned
  discharge date (`'yyyy-MM-dd'`) of an ACTIVE client, `''` when none, invalid
  or not active. Every existing key is unchanged.
- No planned-discharge field existed (`exitDate` is the actual discharge), so
  Clients gets an append-only column `plannedExitDate` (position 37; mirrored at
  the end of `Clients-removed`). Set or cleared via a new «תאריך סיום מתוכנן»
  date input in the edit-client modal; shown on the card as «סיום מתוכנן».
- `_saveAll` validates the value (real calendar date or blank) and keeps the
  sheet value when a payload omits the key (a pre-column tab). SW v9 → v10.
  Needs the Apps Script release phase. See `CHANGELOG-planned-exit-date.md`.

### Recoverable renewal (OP-02b2-a released #120, 2026-10-18)
- Keep original cycle/amount and immutable source intent before renewal effects;
  reconcile exact evidence after interrupted writes, including another device.
- Guard cooperating financial/client writers; ambiguous data needs explicit,
  audited review. Terminal operations never replay financial effects.
- Extend nightly capture to eight datasets plus a verified manifest and add
  synthetic isolated restore/recovery tests. No live restore/trigger run.
- SW v10 → v11. Source and Node need ordered release after separate approval.
  Other durable financial flows remain open. See `CHANGELOG-renewal-journal.md`.

### Financial save confirmation (OP-02b1 released #118, 2026-10-18)
- Stop dependent payments on a refused client update; require explicit source
  acknowledgement. Preserve confirmed client/charge steps after payment errors.
- Remove premature paid rows and trailing success messages from multi-step
  saves; show a Hebrew partial-save warning and verify payment evidence before
  displaying a paid-up card. Keep orphan rows until deletion is confirmed.
- SW v8 → v9. No billing calculation, source, schema or dependency change.
  Durable renewal/cross-device recovery remains OP-02b2; see
  `CHANGELOG-financial-save-confirmation.md` and `docs/financial-recovery-design.md`.

### Financial lock refusal (OP-02a released 2026-10-18)
- Refuse payment/charge saves before Sheets access when the script lock is
  unavailable. Keep the released source authentication and deployment gate.
- Add 64 real-router/handler cases, including auth plus contention; 196 focused
  financial/auth tests pass. Full local suite: 1,343 pass, 0 fail, 9 browser skips.
- Preserve and refresh OP-02b failure reproductions and recovery requirements:
  renewal retry drift, unconfirmed paid state and dependent payment after a
  client-row conflict are still open. No UI/schema/calculation changes here.
  See `CHANGELOG-financial-write-locks.md` and `docs/financial-write-integrity.md`.

### Source deployment ordering
- Replace the push-triggered source deployment with an explicit post-Node
  dispatch to avoid the Railway Wait for CI circular wait observed in #115.
- Require the approved full SHA on the production branch; validate the target
  and live Node before loading source credentials or changing Head/deployment.
- Preserve existing source URL, credential scopes, concurrency and cleanup.
  Add release-target/order regressions and update the operating procedure.
  See `CHANGELOG-source-deploy-gate.md`. Separate production approval required.

### Source authentication boundary (OP-01 released 2026-10-17)
- Require a dedicated proxy credential for internal Apps Script actions and
  fail closed on previously optional consumer read keys. Unknown actions and
  obsolete GET writes cannot access the source. Keep consumer credential scopes
  and business calculations unchanged.
- Inject the proxy credential only on the server, suppress credential-bearing
  upstream errors, and order automatic source deployment after matching Node
  readiness. Released in #115 as Node `76de4cc5` and Apps Script @94 after
  configuration confirmation and approval. The follow-up above removes the
  circular push dependency discovered during that release.
- Add tests against the real routers and HTTP proxy, including denied requests
  with zero source access and preserved authenticated save/consumer contracts.
  See `CHANGELOG-source-auth.md` and `docs/source-auth-boundary.md`.

### Daily backup coverage
- Extend the existing nightly backup to Leads and both removal archives as
  well as Clients. Capture under the save lock, then release it before backup
  writes. Verify typed values and literal text in a new sheet before replacing
  the prior daily copy; keep it on write/verification failure. Retention covers
  only the four daily families and runs after all four succeed.
- Add 15 regression cases and six passing native Google helper/restore
  scenarios on synthetic data. Full serial suite: 1,134 passed, 0 failed,
  0 skipped. Production binding, web version 92 and the existing Head trigger
  were inspected read-only. Not deployed; see `CHANGELOG-daily-backup-coverage.md`.
- After Sandra's backup-only approval, create and independently verify an
  owner-only full production workbook copy: all 18 sheets, 3,649 entered
  cells and populated-range cell metadata match. Source unchanged; normal
  writes may resume. Recheck freshness/live version before an approved release.

### Lead save preservation
- Preserve leads added by another user or app when an older tab saves a full
  snapshot. Keep intentional removal and conversion, prevent stale resurrection,
  and retain existing per-row conflict checks and server-owned stamps. No UI,
  financial calculation, schema or dependency change. Adds 18 tests executing
  the real Apps Script handlers. See `CHANGELOG-concurrent-leads.md`.
- Add three browser scenarios through the real UI, signed-session proxy and
  Apps Script handlers against in-memory Sheets. Reuse one Google-runtime
  fixture across unit/browser coverage. A separate `lead-save-browser` CI job
  requires a browser and fails instead of skipping these scenarios.
- Prepare a separate native Google Sheets fixture with synthetic records and
  headers checked against the identified outpatient workbook. Verify the
  existing 18-column removal archive without reading production rows. Four
  sequential stale-snapshot scenarios also passed in the real Google Apps
  Script runtime, using a separate bound project with current-document-only
  access. Keep the runner and evidence outside the production clasp root.
  A native backup/restore drill now also passes on synthetic records across
  Leads, Clients and both archives, with exact typed-cell readback. After
  Sandra's specific approval, all three combined browser/proxy/Google HTTP
  scenarios passed on dummy data. The temporary endpoint was then archived
  and stopped returning application data. Full serial suite: 1,119 passed,
  0 failed, 0 skipped. Daily lead/archive backup coverage and the full production
  backup were completed in the follow-up above; separate production approval
  and pre-deployment freshness/version checks remain required.
- Record Sandra's current approval and cross-agent handoff requirements in
  `CLAUDE.md` and `AGENTS.md`; green CI alone no longer authorizes a release.
  Budget guidance now permits justified spending without a numeric cap,
  with advance notice for material commitments or new recurring charges.

### Added
- **`GET /api/version`** — public, `no-store`, returns only `{ commit, builtAt }`
  (`commit` = hex-validated `RAILWAY_GIT_COMMIT_SHA`, else `null`) so a merge
  can be verified live. Plus **`CLAUDE.md`** with repo facts and autonomous-work
  rules, and an `npm audit fix` clearing the critical `proxy-addr` advisory.
  See `CHANGELOG-api-version-claude-md.md`.
- **תקופת כיסוי — the coverage period a payment actually bought**
  (`coverageStart` / `coverageEnd`, appended to `Payments`) — ported from
  E-Zone-Dashboard PR #135. A payment's period was **inferred** (`dueDate` +
  one month − 1 day) and nothing recorded whether that was true, so a payment
  covering something else landed in the wrong month on **הכנסות חודשיות** and
  was refunded against the wrong window by the **credits ledger**, with no
  screen able to say so. The period is now **recorded on the row**, defaulted
  to the cycle that was previously inferred (so the normal case costs zero
  clicks and **moves no figure**), and **editable** on any persisted row —
  **paid rows included**, since a settled payment is exactly the one whose
  period must be correctable. **NOTHING IS BACKFILLED**: a blank pair is legal,
  is what every historical row carries, and reads as the old inference
  **derived on read** — no old row is rewritten. `CreditsLedger.paymentCoverage`
  stays the **single source of truth** and now returns `{ start, end, source }`
  with the recorded period winning and the inference as the fallback; the
  credits ledger, `buildMonthlyRevenue` and the גבייה row all read it (the
  no-fork guard was widened to pin every consumer). **No arithmetic changed** —
  only where `[start, end]` comes from. The גבייה row now shows the period in
  the app's date format (`06/09/2026 – 05/10/2026`, never ISO) with the
  **automatic split by calendar month** underneath
  (`ספטמבר · 25 ימים · ₪2,500` / `אוקטובר · 5 ימים · ₪500`), computed with the
  **same `allocate()`** the monthly view uses, VAT-inclusive like the row,
  denominated by the **window's own length**, summing to the payment exactly,
  updating **live** while the period is edited, with the later month marked
  **נדחה**. **חיובים נוספים חד פעמיים keep their existing allocation** — a
  one-off covers **its own day**, is never stamped with a window, never
  editable, never split; `paymentDate` remains the **cash** date and still
  plays no part in allocation. Validation is one rule on both sides (half-
  filled, malformed, impossible day, backwards, > 366 days; overlaps and gaps
  between rows are **deliberately allowed**), pinned by a **441-pair
  client/server parity sweep**; the server validates **before the lock and
  before any cell is written**, returns the Hebrew reason **verbatim**, and the
  two columns are **text-forced** so a date-typed cell cannot drift −1 day and
  move revenue between months. **No new endpoint; `server.js` unchanged.**
  52 new tests (1,059 total). See `CHANGELOG-payment-coverage-period.md`.
- **Credits / refunds ledger (`Credits` sheet)** — ported from
  E-Zone-Dashboard PR #124, **money only**. Records what the clinic owes
  **back** to a patient when treatment ends: a month paid in advance, a
  mid-month exit, or the explicit decision that **nothing** is owed (a zero
  is still a row). **No session-level or cancellation logic is ported** —
  that stays in the therapists app, and this ledger has **no relation to
  `Clients.creditsOwed`**, the per-*session* balance `_recordSessionOutcome`
  keeps (sessions vs. ₪; guard-tested that `_upsertCredit` never touches it).
  New pure module `public/credits-ledger.js`: per Payments row, window =
  `[dueDate, dueDate + 1 month − 1 day]`, `unusedDays` = days in it strictly
  after the exit, `rate` = **that row's** `amountPaid ÷ 30` (a fixed
  constant, never the month length), `raw` = rate × days **capped at that
  row's `amountPaid`**. Classified by the window: starting on/before the exit
  → `days_unused`; starting after it → `prepaid_return`, returned **in full
  at `amountPaid`**, not rate × windowDays. Overlapping windows credit only
  days an earlier window did not (`creditedFrom` /
  `alreadyCreditedThrough` in `basis`). **Policy: pro-rata at any tenure.**
  The Dashboard's 14-day cutoff and last-7-days rule are **deliberately not
  ported** — they are residential bed rules with no outpatient meaning (their
  absence is guard-tested). Differences from the Dashboard schema: `clientId`
  is a real persistent key, so the dual `patientId`/`patientKey` columns
  **collapse to one**, and `houseId`/`facilityType` are dropped; `dueDate`
  and `paymentDate` already existed, so the window logic ported unchanged.
  Payout: `decidedDate`, `payoutDate` derived server-side as the 15th on or
  after it, `status` `pending|paid|cancelled`, and **marking paid is
  explicit** (`paidDate` + `method` required — nothing flips when the payout
  date passes). New "זיכויים ממתינים לתשלום" view on **גבייה**, grouped by
  payout date with per-date and grand totals. Override: `calculatedAmount`
  and `amount` **both persist**, `calculatedAmount` immutable,
  `overrideReason` required when they differ, `approvedBy` recorded.
  Security: **no new endpoint and `server.js` unchanged** — `getCredits` /
  `saveCredit` ride the session-cookie-gated `/api/sheets` proxy;
  `createdBy`/`updatedBy` come from the **signed cookie** via `_requestUser`,
  never the payload; everything re-validated server-side; only
  `CREDIT_EDITABLE_COLUMNS` are taken from an edit payload; stale-save
  refusal names who saved first; refusals are never swallowed by the client.
  **Requires an Apps Script redeploy** (no new Script Property). `sw.js` cache
  `ezone-outpatient-v5` -> `v6` (index.html changed, per the house rule); the
  v5 assertion in `test/add-user-yarden.test.js` hard-pinned that exact
  version, so it now asserts the **floor** (`>= v5`) plus its own documented
  bump — same intent, without freezing `sw.js` against every future bump (its
  monotonicity checks are unchanged). Tests: new `test/credits-ledger.test.js`
  (61); suite 883 -> 944. See `CHANGELOG-credits-ledger.md`.
- **ירדן added as an outpatient user.** `lib/users.js` `SESSION_USERS`
  `[ורד, שירן, יעל]` -> `[ורד, שירן, יעל, ירדן]` (appended, existing order
  kept) and the matching `<option>ירדן</option>` on the single
  `<select name="assignedTo">` in `index.html`, which a test pins equal to
  the list. That one list drives all three places a name appears: the login
  **name picker** (`GET /api/users`), the `user` that `POST /api/verify-pin`
  will embed in the session cookie, and the leads **משוייך ל** dropdown.
  **Same permissions as everyone else, no new role** — the list is an
  allow-list of names, not a role table; editor/viewer is decided by which
  PIN button was used, never by which name was picked. `server.js`,
  `app.js` and `_saveAll` needed no change (all read the list). Verified
  against the real code: a save by ירדן stamps `updatedBy = ירדן` on a
  changed client, a changed lead and a new row, and the stale-save conflict
  refusal works for her in both directions (her stale save is refused with
  a `[conflict]` line naming her; a row she stamped refuses someone else’s
  stale save as `sheetUpdatedBy: ירדן`). `Code.gs` comment-only touch (the
  `assignedTo` note listed the three old names). `sw.js` cache
  `ezone-outpatient-v4` -> `v5`. Tests: new `test/add-user-yarden.test.js`
  (17); suite 855 -> 872. See `CHANGELOG-add-user-yarden.md`.
- **Hardened `@claude` GitHub Actions workflow.** New
  `.github/workflows/claude.yml`, copied **byte-for-byte** from
  `ezone-helpdesk` (blob `ec00836`) with no adaptation, so all six E-ZONE
  copies stay diffable against one original. It runs
  `anthropics/claude-code-action@v1` when `@claude` is mentioned on an issue
  or PR, and only for the repo owner: the job's `if:` gates on
  `github.actor == 'sandrabrayer'`, `&&`-ed *in front of* the four mention
  checks (`issue_comment`, `pull_request_review_comment`,
  `pull_request_review`, `issues`), so no other account can start a run —
  E-ZONE staff reach the helpdesk through its own intake, never through
  GitHub. A non-owner `@claude` mention produces **no run at all**; that is
  the intended outcome, not a bug to be "fixed" by loosening the `if:`.
  Permissions are declared once at workflow level and are exactly
  `contents: write`, `pull-requests: write`, `issues: write`,
  `id-token: write`, `actions: read` — nothing beyond. Cost is capped with
  `claude_args: '--max-turns 15'`. The credential appears only as
  `${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}`; nothing is hard-coded and no
  other secret is named. **Setup required after merge:** that secret is not
  yet set here (Actions secrets hold only `APP_PIN`, `CLASPRC_JSON`,
  `DEPLOYMENT_ID`), so until it is added the workflow is inert — add it under
  Settings → Secrets and variables → Actions with the value from
  `claude setup-token`. The deploy branch
  `claude/youthful-volta-laarnk` is also the GitHub default branch, so agent
  PRs target what Railway serves. Workflow file only — no application code,
  no `Code.gs` (no clasp redeploy), no frontend asset (no SW bump), no new
  dependencies, no new env vars. Contract and rationale:
  `docs/github-actions.md` in `ezone-helpdesk`.
- **End-user guide (Hebrew, RTL).** New `docs/USER-GUIDE.he.md` — the
  first user-facing document in the repo: login (the bot never hands out
  passwords), daily operations (leads/outpatients incl. `לא רלוונטי` with a
  reason, renewals, treatment plans, editing a card), therapist payouts
  (present but not in use yet), working rules that prevent conflicts
  (refresh before editing, one editor per patient at a time, verify after
  save), common problems (duplicates — never delete on your own; a
  "disappeared" record — check other statuses then report, never re-enter;
  unsaved changes) and who to contact. Wrapped in `<div dir="rtl" lang="he">`
  so GitHub renders it right-to-left. README links to it. No runtime change.
  Guard test `test/user-guide.test.js` (12) pins the sections, the RTL
  wrapper, the absence of anything secret-looking, and that the UI wording the
  guide relies on still exists in `public/index.html`; suite 848 → 860. See
  `CHANGELOG-user-guide.md`.
- **Name picker + stale-save conflict refusal (Outpatient PR 2).** Port of
  E-Zone-Dashboard PR #114 on top of PR 1. After a correct PIN the client
  reads `GET /api/me`; an empty `user` opens a one-screen RTL name picker
  (one button per `lib/users.js` name via the new session-gated
  `GET /api/users`, no free text) that re-posts `/api/verify-pin` with
  `{ pin, user }` — the PIN lives in a closure for that single call, the
  cookie is re-issued with the name inside and the same 7-day TTL. The
  header shows `מחובר/ת כ: <name> · החלף` (החלף = logout → PIN → picker); a
  remembered editor session without a name is sent through PIN → picker once
  on next load. `Code.gs _saveAll`: for each id-matched client/lead, when the
  sheet's `updatedAt` and the tab's echoed `updatedAt` are both non-empty and
  differ AND a non-meta column changed (`_clientDiffCols` / `_leadDiffCols`),
  the row is REFUSED — the sheet row is written back unchanged in its place
  and reported in the additive `conflicts` response field (absent when none),
  with a `[conflict]` execution-log line. Empty echo (pre-stamping tab),
  empty sheet stamp, equal stamp, pure echo and new rows keep today's
  behaviour; still under the lock, preserve-by-id blocks untouched. Client:
  `public/conflicts.js` `conflictsMessage(res)` builds the banner
  `השינוי ל־<names> לא נשמר — <updatedBy> עדכן/ה קודם. הנתונים רועננו.`
  (blank editor → `מישהו/י`), shown in a dismissible banner, then `loadAll()`;
  never retried. `sw.js` cache `ezone-outpatient-v3` → `v4`. Tests: new
  `test/name-picker-conflicts.test.js` (29, incl. two Playwright e2e cases);
  suite 819 → 848. See `CHANGELOG-name-picker-conflicts.md`.
- **Signed session cookie + who/when stamping (Outpatient PR 1).** Port of
  E-Zone-Dashboard PRs #113/#114. `POST /api/verify-pin` now mints a signed
  HttpOnly `ezone_session` cookie (HMAC over `SESSION_SECRET`, 7 days,
  SameSite=Lax, Secure behind HTTPS; legacy `expiry.sig` and user-bearing
  `expiry.userB64.sig` tokens) and accepts an optional `user` **only** from
  `lib/users.js` (`ורד` / `שירן` / `יעל` — the `assignedTo` names). Every
  browser-only data route (`/api/sheets` GET+POST, `/api/continuation-roster`,
  new `GET /api/me`, `/api/debug/*`) requires the cookie (401 otherwise);
  `POST /api/sheets` always overwrites `body.user` from the cookie; new
  `POST /api/logout` expires it (the יציאה button calls it). **Fail-closed:**
  no `SESSION_SECRET` → verify-pin 500 + a clear log line, data routes 401.
  No Railway route serves another app (therapists / dashboard call the Apps
  Script `/exec` directly — verified), so nothing cross-app changed. Schema:
  `updatedAt`, `updatedBy` appended at the END of `CLIENTS_HEADERS` (36
  cols), `LEADS_HEADERS` and both tombstone literals, text-forced.
  `Code.gs` stamps are SERVER-OWNED: `_saveAll` diffs each client/lead
  against its on-sheet row by id (`_clientDiffCols` / `_leadDiffCols`
  ignore id + stamps + the two server-managed cells) — changed or new →
  stamp now + user, unchanged → carry the sheet's stamps, payload stamps
  never trusted, preserved rows untouched, explicit deletes stamp the
  deleter on the tombstone; every single-cell Clients writer stamps its row
  (blank user for cross-app receivers). Client: one `apiFetch` 401 handler
  → PIN screen; data loads after the PIN. **Railway: set `SESSION_SECRET`
  BEFORE merging** (variables apply only to deployments started after
  saving). Tests: +32 (`session-who-when`, `session-fail-closed`), 17 pins
  updated; suite 819 green. See `CHANGELOG-session-who-when.md` (incl. the
  PR 2 plan: name picker + `updatedAt` conflict refusal).
- **`getTreatmentPlans`: project `renewalDate` (date only).** The cross-app
  projection now includes each client's package-end/renewal date so the E-Zone
  Therapists app can prompt a "renew next week" conversation. SAME value Vered's
  גבייה הבאה chip and renewal banner show: the stored `nextBillingDate`, else
  anchor (`packageChangeDate` → `paymentDate` → `startDate`) + 1 calendar month
  with the short-month clamp — new Code.gs helpers `_renewalDueDate` /
  `_addMonthIso` mirror `nextRenewalDueDate` / `addMonth` in
  `public/charges-logic.js` (clamp equality is asserted against the real
  charges-logic function in `test/treatment-plans.test.js`). `''` when no
  anchor. **Date only — the `nextBillingDate` key itself is NOT projected and
  no payment rows/amounts/statuses cross**; a contract-guard test locks the key
  set to exactly the previous projection + `renewalDate`. No sheet schema
  change, no new secret. Apps Script redeploys automatically via clasp CI on
  merge.
- **רעננה הפרדס (canonical id `pardes`) — new house wired in.** The dashboard's
  `createLead` for pardes discharges (`house:'pardes'`) now stores this repo's
  stable key `raanana_pardes` (Code.gs alias — matches the continuation tab's
  existing mapping), and `HOUSE_OF_ORIGIN_LABELS` labels verbatim-stored
  `'pardes'` rows written before the redeploy. All other house surfaces
  (LOCATIONS, בית מוצא selects, continuation labels/mapping) already carried
  the house. New guard `test/house-enumerations.test.js` asserts every house
  enumeration covers the canonical 5-house list; no per-house sheet tabs,
  parameters, PINs or digests exist in this repo. Apps Script redeploys
  automatically via clasp CI on merge (new version, same `/exec` URL). See
  `CHANGELOG-add-pardes-house.md`.
- **מטופלים לא פעילים — dedicated top-level tab + the לא פעיל fix.** A lead
  is someone who has not started treatment, so discharged patients no longer
  sit in שימור לידים (now leads-only): both inactive kinds — `סיים טיפול`
  (manual discharge) and `לא פעיל` (deleted in the therapists app) — moved to
  a new eighth nav tab with per-kind sections, badges and per-tab search.
  Fixes the live inconsistency where `לא פעיל` patients still appeared in the
  main patients list and kept generating גבייה due items: `renderClients`,
  `clientsDueOn` and `renewalInfo` now exclude both inactive statuses
  (`הפסקה זמנית` still bills). The שחזר לטיפול restore now covers `לא פעיל`
  too — flipping the status re-adds the patient to the cross-app projections,
  so the therapists roster picks them up again with no sender call. Still
  frontend-only (no Code.gs change, no new column, no redeploy). New
  `test/inactive-patients-tab.test.js` (11 cases);
  `test/restore-client.test.js` updated in lockstep. See
  `CHANGELOG-inactive-patients-tab.md`.
- **שחזר לטיפול — restore a discharged patient from the retention tab.** The
  "סיימו טיפול" cards in שימור לידים (previously display-only) now carry an
  editor-only restore button, mirroring the שחזר לליד pattern. A confirm modal
  lists the patient's active extra charges (they resume billing untouched),
  then an optimistic write sets `status='פעיל'`, clears `exitDate`, and
  re-anchors billing to the restore date (`packageChangeDate=today` + clearing
  the stale `nextBillingDate`, so גבייה הבאה = restore + 1 month instead of an
  instant months-overdue flag). Discharge-only by design — the cross-app
  `'לא פעיל'` status is not restorable from the UI. Frontend-only: rides the
  ordinary `saveAll`; **no Code.gs change, no new column, no redeploy.** New
  `test/restore-client.test.js` (12 cases). See `CHANGELOG-restore-client.md`.
- **`getTreatmentPlans`: project the treatment period (`startDate` + `exitDate`).**
  The cross-app projection now includes each client's treatment start date and
  end date, consumed by the E-Zone Therapists patient card. Both columns already
  exist on the Clients sheet and are already read by `_readAll` (a Date cell
  comes back as a `yyyy-MM-dd` string; `exitDate` is blank for still-active
  patients), so this is an additive projection change — **no sheet schema change,
  no new secret, the minimal no-payer/no-billing contract is unchanged.** The
  mirror test in `test/treatment-plans.test.js` is updated in lockstep. See
  `CHANGELOG-treatment-plans-dates.md`.

### Fixed
- **Outpatient patients no longer vanish silently from the therapists app —
  `getTreatmentPlans` emits a validated join phone + `phoneIssue`.** The
  E-Zone Therapists roster is keyed by phone and drops rows with none. Both of
  its base feeds projected
  `_recoverPhone(phone) || _recoverPhone(treatmentContactPhone)` unvalidated,
  so a client with no number disappeared with no explanation. A malformed,
  non-empty `phone` also short-circuited the `||` and hid a valid contact
  phone.
  - **The new rule** is one documented rule (`public/phone-issue.js`),
    mirrored in `Code.gs` (`_canonicalPhone` / `_crossAppPhone`) and
    `public/debt-status.js`:
    - candidates are `phone`, then `treatmentContactPhone` (never
      `payerPhone`);
    - each is normalized with `_recoverPhone` (separators stripped,
      `+972` / `972` / `00972` → `0`, a Sheets-dropped leading zero restored);
    - a candidate is accepted **only** when it is canonical, `/^0\d{9}$/`;
    - otherwise `phone: ''` and `phoneIssue: 'missing' | 'invalid'`. The code
      never guesses: nothing is truncated, padded or split.
  - **`getDebtStatus`** emits the same phone (value only, no new key), so the
    roster's two sources always agree on a client's key.
  - **Contract:** the only change is the `phoneIssue` key on
    `getTreatmentPlans`. No billing keys, and `CLIENTS_HEADERS` is untouched.
  - **Patient cards** show an amber «⚠ חסר טלפון» / «⚠ טלפון לא תקין» chip,
    under the same rule, so Vered can fix them. SW `v7 → v8`.
  - **Phase 0** (live read-only audit): 13 of the 14 reported patients have
    **no phone in any column**. This is a data-entry gap, not a format bug.
  - **Order:** `phone` stays first. A contact-first order would re-key the
    one live row that has a legacy contact phone to another person's number.
  - **Tests:** 35 new, including a 1,521-pair parity sweep that runs the real
    `Code.gs` (1,094 total). See `CHANGELOG-treatment-plans-phone-issue.md`.
- **A re-marked session no longer rewrites therapist pay on a row already
  forwarded to payroll.** `SessionLog.forwardedToPayroll` stamps the `YYYY-MM`
  payroll cycle a session was handed to חשבת שכר in. Only that **stamp**
  survived an outcome upsert — `therapistPay` was recomputed unconditionally
  from the new outcome — so re-marking (or re-sending) an already-forwarded
  session silently overwrote the pay on a row payroll had **already paid out**.
  Nothing surfaced it: the payout view filters forwarded rows out, so the
  rewritten figure never appears in a total again and the sheet quietly stops
  agreeing with the money that actually left. The worst case is a forwarded
  `happened` (paid the rate) re-marked to `therapist_cancelled`, which rewrote
  the row to **₪0** — the shekels were paid, the record says they were not.
  `_recordSessionOutcome` now derives `wasForwarded` once and, when set,
  carries the **stored** `therapistPay` across the upsert via a new
  `_toNumberOrZero` helper (a blank or stray string coerces to 0, never `NaN`
  into the cell); the returned `therapistPay` reads from the row object, so a
  caller sees the frozen figure rather than the discarded recomputation.
  **The freeze applies to every outcome** — `happened`, `patient_no_show` and
  `therapist_cancelled` alike — because the question is not what the session
  turned out to be, it is what payroll was already sent. Everything else about
  the correction still runs: `outcome`, `sessionStatus` and the **credit
  engine** are unchanged (`creditsOwed` is a separate, still-open ledger, so a
  cancellation credit is still granted on a forwarded row), validation still
  runs **before** the freeze (an unknown therapist still rejects and writes
  nothing), and the stamp itself is still preserved. A genuine pay correction
  on a settled row belongs in the next cycle as a **הפרש**, not as a silent
  rewrite. Un-forwarded rows are untouched — they still recompute from scratch
  and still pick up a `TherapistRates` change. **No schema change**
  (`SESSION_LOG_HEADERS` is unmodified), no new endpoint, `server.js`
  unchanged, and `PAID_OUTCOMES` stays the plain outcome-based map. **Requires
  an Apps Script redeploy** to take effect. Tests: new
  `test/forwarded-pay-freeze.test.js` (24, incl. source-scan guards that assert
  the guard exists in the real `Code.gs`); suite 944 -> 968. See
  `CHANGELOG-forwarded-pay-freeze.md`.
- **The package chip toggles paid ⇄ unpaid reliably again.** After the cycle
  fix (#95) the chip's click was still gated on the underlying Payments ROW
  status, while its visible state comes from the anchor (`packagePaidState`) —
  whenever the two disagreed the click was a silent no-op, so the chip felt
  stuck: a legacy paid row whose anchor never advanced couldn't be marked
  paid; a paid-up patient whose paid row sits under a different month than
  the computed previous cycle couldn't be unmarked. Three fixes in
  `setCurrentMonthPaid`:
  - The toggle is now gated on `packagePaidState` itself (the state the chip
    renders), never on a row. When the row already says the new status it is
    simply not rewritten — only the anchor moves, preserving the row's real
    `paymentDate`/amount history (which the שולם ב line then shows).
  - Marking paid with an anchor several cycles stale used to advance one
    cycle into the PAST (chip stayed לא שולם after a successful click); the
    mark now lands the anchor on the first cycle strictly AFTER today.
  - Unmarking without this session's pre-mark memory used to revert the
    anchor to the settled row's due date, which for an advance-paid row is
    still ahead (chip stayed green); the revert now lands strictly behind
    today (one more cycle back when needed), and the settled row is found via
    the remembered mark → the latest paid base row → the computed previous
    cycle.
  Regression tests in `test/package-chip-cycle.test.js` /
  `test/month-paid-advances-billing.test.js` (stale-anchor mark lands after
  today; advance-paid unmark lands behind today; toggle gated on the package
  state); full suite 750 green.
- **Paid/due everywhere follows the billing CYCLE, not the calendar month.**
  After #94 the card chip still keyed "paid" to a calendar-month Payments row
  (`paymentForClientOn(currentMonthBaseDueDate)`), while packages are cycles
  (paid date → next billing date) — so every patient whose cycle straddles a
  month boundary (e.g. paid 31/8, גבייה הבאה 30/09) showed `לא שולם` while the
  banner correctly counted to 30/09. Single source of truth now: since #94
  `nextBillingDate` advances exactly when a payment is recorded, so **paid-up ⇔
  `nextBillingDate` non-blank and ≥ today** — new pure `packagePaidState(c,
  todayIso) → { paid, until }` in `public/charges-logic.js`, mirrored in
  `app.js` (keep-in-sync + parity test). On that rule:
  - **Chip**: paid → `שולם עד 30/09 ✓` (green, unmark), unpaid → `לא שולם ✓`
    (pink, mark); tooltips name the next collection / the advance.
  - **Chip mark** writes the CYCLE row — `cyclePaymentDueDate`: the stored
    `nextBillingDate` when past/today, else the current month's base due — the
    SAME row id חידוש ותשלום writes (parity-tested), then advances per the #94
    rule with `paymentDate = today`. **Unmark** reverts to the pre-mark values
    (the remembered rollback now also carries the settled row's due date;
    reload fallback = `prevCycleDueDateBefore`, the anchor un-advanced).
  - **Edit-modal propagation** reuses the same helper — one implementation,
    same cycle row, same advance.
  - **גבייה tab**: a client is due on X iff their `nextBillingDate` is X (not
    a billing-day calendar match); extras unchanged; the base row lookup then
    resolves to the cycle row and the day's totals follow. A note above the
    list says "לפי גבייה הבאה של כל מטופל". NOTE: the monthly summary (סיכום
    חודשי) still counts by calendar-month Payments rows — unchanged here.
  - **Card שולם ב** shows the payment date of the row covering the current
    cycle (the cycle one month before the advanced anchor).
  - **`renewalInfo`** keys "settled" on `packagePaidState` (same anchor the
    banner counts to — chip and banner can no longer disagree); the #94 grace
    window is kept. `getTreatmentPlans` / `getDebtStatus` contracts untouched.
  New `test/package-chip-cycle.test.js` (22 tests: the rule, the עידו/מנשה
  labels, chip↔renew↔edit row-id parity, mark/unmark round trip, the גבייה
  cycle listing + totals, wiring guards) plus lockstep updates to the #94
  suites; full suite 748 green.
- **One-off repair of stale `nextBillingDate` (dry-run + apply).** Many active
  clients' monthly payments were recorded with the card chip (חבילה: לא שולם ✓ —
  `setCurrentMonthPaid`), which writes the month's Payments row but never
  advances `Clients.nextBillingDate` (only חידוש ותשלום advances it), so on the
  1st of the month `renewalInfo()` saw a past stored date plus no current-month
  row and every such card turned red 🛑 עצור טיפול. New Code.gs repair: pure
  `_nextCycleDueDate` (billing day = `billingDay` else `startDate` day-of-month,
  clamped to the month's last day, rolled forward past today) +
  `_planStaleNextBillingRepair` classify every active client with a stale
  (non-blank, past) `nextBillingDate` into `fix` / `skippedOverdue` (an
  explicit unpaid/partial base row for the previous month keeps its red
  banner) / `skippedNoAnchor`. New INTERNAL POST action
  `repairStaleNextBilling` (same trust level as `savePayment`; the Node proxy
  forwards it verbatim): dry-run by default returns the plan and writes
  NOTHING; `apply: '1'` writes `nextBillingDate` cell-by-cell via the
  `_writeCreditsOwed` single-cell pattern under `LockService` — never
  `_writeAll`, no header change, every write `Logger.log`ged. Editor helpers
  `previewStaleNextBillingRepairNow()` / `applyStaleNextBillingRepairNow()`
  for the one-off run. Locked by `test/stale-next-billing-repair.test.js`
  (real-code extraction of the pure helpers, a vm sandbox asserting dry-run
  performs zero writes and apply writes exactly the planned cells, and
  source-scan guards incl. the frozen 34-column `CLIENTS_HEADERS`). Apps
  Script redeploys automatically via clasp CI on merge.

### Changed
- **Month-paid chip advances `nextBillingDate`; explicit month label; no false
  stop banner on the 1st.** Stops the stale-`nextBillingDate` recurrence at its
  source (the one-off repair above fixes the existing rows):
  - `setCurrentMonthPaid(c, true)` now ALSO advances the client:
    `nextBillingDate` → the next cycle due date AFTER the month being marked
    (`nextCycleDueDateAfter` — anchored on the due date, never the paid date)
    and `paymentDate` → today. Unmarking restores the pre-mark values
    (remembered per client for the session; post-reload fallback is the
    month's own due date). The client fields persist through the saveAll path
    only AFTER a fresh `loadAll`, so a stale tab never clear-and-rewrites
    Clients from old state; the payment row still goes through the single
    `savePayment` path with optimistic update + rollback.
  - The chip names the month it settles: `חבילה 09/2026: לא שולם ✓` /
    `חבילה 09/2026: שולם ↺` (month from `currentMonthBaseDueDate`); tooltips
    unchanged.
  - `renewalInfo`: when the current month's row is absent/unpaid, today is
    before the current-month due date, AND the previous month's base row is
    paid → `due_soon` counting to the current-month due date — never the false
    🛑 overdue a stale stored date used to produce on the 1st. Overdue stays
    reserved for an explicit unpaid/partial `paymentStatus` or a due date that
    already passed without a paid row.
  - **One month, not 30 days.** Every `nextBillingDate` write now uses the
    next-cycle rule (billing day, else the startDate day-of-month, clamped to
    the month's end — new `nextCycleDueDate` / `nextCycleDueDateAfter` in
    `public/charges-logic.js`, inline-mirrored in `public/app.js` and matching
    Code.gs `_nextCycleDueDate`, keep-in-sync comments + a realm parity test):
    renew-and-pay (billing-day-4 renewed on 30/08 → 04/10, not 29/09), direct
    intake and lead activation (keep the day-of-month), the agreement payment,
    and the legacy on-load derive (now anchored on the paid row's DUE date).
    The edit modal no longer recomputes `nextBillingDate` unconditionally —
    only a deliberately changed paid date with status paid re-anchors it, via
    the same rule.
  - Contracts untouched: `getTreatmentPlans`' `renewalDate` still reads the
    stored value; Payments row semantics, `getDebtStatus`, and the Clients
    headers are unchanged. New `test/month-paid-advances-billing.test.js`
    (+ updated derive/renew tests) lock all of the above; full suite 726 green.

### Testing / CI
- **LF line endings in the working tree too (`.gitattributes`).** Git for
  Windows ships `core.autocrlf=true` in its SYSTEM config, so every fresh
  clone on Windows checked each text file out with CRLF. The committed blobs
  were always LF — nothing was wrong in the repo — but the many tests that
  read a source file and match it with `\n`-anchored regexes then failed
  locally while passing in CI on Ubuntu: **39 false failures out of 877,
  across 18 test files**, reproduced on a fresh clone before the fix and gone
  after it. New `.gitattributes` with `* text=auto eol=lf` — `eol=lf` is the
  half that matters, overriding `core.autocrlf` for this repo so a Windows
  checkout matches what CI sees. **No content churn:** all 200 tracked blobs
  were already LF (196 text + 4 binary), so the commit adds files and
  renormalises nothing. `text=auto` still auto-detects binary, leaving the
  three PWA icons and `test/session-who-when.test.js` (NUL bytes in a
  control-character fixture) byte-for-byte alone. Same fix as
  `ezone-helpdesk` PR #30. New `test/line-endings.test.js` (6) guards both
  directions: the rule still exists and still says `eol=lf`, no tracked blob
  or working-tree text file carries CRLF, binaries stay auto-detected, and
  the `\n`-anchored source reads that used to break still hold.
  Suite 877 → 883.
- **Automated test CI + coverage for the priority modules.** Added
  `.github/workflows/test.yml` — runs `npm ci && npm test` (Node 22, the
  built-in `node --test` runner) on **every pull request and every push to
  `main`**, with a `concurrency` group so re-pushes cancel superseded runs.
  New tests, all offline (no live Apps Script call; `global.fetch` stubbed and
  Code.gs logic mirrored; dummy secrets only): `test/winback-source.test.js`
  (the shared-secret `getWinbackSource` endpoint — `_winbackAuthOk` fail-closed
  on a configured secret / open when unset, plus the lost-lead + discharged
  projection, with the doGet/doPost caller mocked), `test/server-routes.test.js`
  (`/healthz`, `/api/debug/env` no-leak, and the `/api/verify-pin` auth gate:
  200 / 401 / 429 rate-limit), and `test/server-fail-closed.test.js`
  (`/api/sheets` and `/api/continuation-roster` return 500 fail-closed and never
  reach upstream when their env is unset; `/api/verify-pin` rejects when
  `APP_PIN` is unset). Suite: 521 → 538 tests. See `CHANGELOG-billing-test-automation.md`.

### Docs
- README: added a **Testing** section (how to run the suite, the offline/mock
  guarantee, coverage highlights, and the CI trigger).
- clasp CI rollout marked COMPLETE (verified 22/07/2026). `EZONE-ECOSYSTEM-STATUS.md` updated to the July 22 version — new "Apps Script deployment" section (automatic via GitHub Actions, clasp 3.3.0, hardened; trigger = merge to the deployed branch `claude/youthful-volta-laarnk` touching `apps-script/**`; redeploys the EXISTING deployment so the `/exec` URL is unchanged; per-repo secrets `CLASPRC_JSON` + `DEPLOYMENT_ID`; token-refresh = `clasp login` → update `CLASPRC_JSON` in all six repos with the same value), a per-app deployed-branch table verified 22/07/2026, and ezone-kitchen + ezone-coordinators added to the app table. All manual copy-paste redeploy instructions marked OBSOLETE (superseded by clasp CI; emergency fallback only), in the doc and `DEPLOY.md`.
- CI: bumped `actions/checkout` and `actions/setup-node` to **v5** in the Deploy Apps Script workflow, clearing the Node 20 deprecation warning (both v5 run on Node 24; clasp `node-version` pin stays `22`).

### Housekeeping
- **Stale `claude/*` branch audit + cleanup.** `2026-07-04` — audited every
  remote `claude/*` branch against the canonical production branch
  `claude/youthful-volta-laarnk` using `git log volta..<branch> --no-merges`.
  **24 branches** carry zero unique non-merge commits (fully contained in volta,
  safe to delete): `adoring-lamport-bbnb5p`, `amazing-darwin-8y5zh4`,
  `dazzling-knuth-39fk3j`, `deactivate-client-receiver`, `dreamy-clarke-eu1xp2`,
  `dup-clients-and-pick`, `epic-pascal-7ea5of`, `ezone-billing-fixes-round2`,
  `ezone-card-charge-mark-paid`, `ezone-patient-card-redesign`,
  `ezone-payment-renewal-bugs-wd1xo7`, `ezone-role-badge-remove`,
  `festive-mccarthy-4w5cft`, `funny-mendel-9o68mu`, `happy-meitner-qjpnj9`,
  `lead-assignee`, `loving-fermi-70yplo`, `merge-dup-clients`, `nice-edison-5bvwiz`,
  `quirky-mccarthy-vJ1Td`, `server-side-pin-verification-0vt8b0`,
  `session-credits-eu1xp2`, `stopflag-phone-match`, `wizardly-brahmagupta-5eddut`.
  **17 branches** still carry unique non-merge commits (mostly squash-merge
  duplicates now living on volta under different SHAs) and were **preserved, not
  deleted**, per the audit rule: `add-psychiatric-service-fyqjF`,
  `billing-day-picker`, `clinical-treatment-type-receiver`,
  `compassionate-ramanujan-mkgzt9`, `festive-allen-hb1tbt`, `loving-davinci-9l9ask`,
  `magical-ptolemy-LPUx2`, `magical-ramanujan-zsum4p`, `patients-mark-paid-toggle`,
  `practical-goodall-x93nou`, `quirky-franklin-vm5mkm`, `relaxed-cray-l84qqb`,
  `remove-responsible-person`, `serene-hawking-b6hx4j`, `therapist-pay-table`,
  `vibrant-shannon-h3qsb4`, `zealous-cray-O7NbR`. **Protected (kept regardless):**
  `claude/youthful-volta-laarnk` (canonical) and `claude/ezone-outpatient-dashboard-hKjf9`
  (grace period). `feature/*` branches were out of scope and left untouched. The
  24 deletions could not be executed from the automation sandbox (egress policy
  denies delete-pushes with 403); they must be run manually.

### Changed
- **Topbar header rebrand.** `2026-07-27` — dropped the "E-ZONE" text from the
  topbar logo; the header now shows the app's existing emblem (manifest icon
  `icon-v1-192.png`, 30px desktop / 28px mobile) next to the Hebrew name
  **"טיפולי חוץ"**. Cosmetic only — icon and colours unchanged, RTL-correct,
  no-wrap. Guarded by `test/header-branding.test.js`. See
  `CHANGELOG-header-ezone-removal.md`.
- **Unified the two diverged production lines (volta + dashboard).** `2026-07-04`
  — the live `claude/youthful-volta-laarnk` line (payouts) and the
  `claude/ezone-outpatient-dashboard-hKjf9` line (~26 orphaned feature commits,
  June 28–July 1) were merged into one. Payout/rates code (therapist pay &
  payout view, `_recordSessionOutcome`, `_writeCreditsOwed`, `renderPayouts`,
  parallel `loadAll`) stays on the live volta implementation; the following
  dashboard features are restored on top: `createLead` inbound endpoint with
  fail-closed auth, `LockService` around `_saveAll`, persisted
  `paymentStatus` / `paymentDate` / `nextBillingDate` columns, editable/backdated
  payment date, renewal anchored on the stored `nextBillingDate`, card
  extra-charge paid/unpaid toggle, optimistic patient saves, urgency sort of the
  מטופלים cards, the patient-card two-panel redesign + tint tokens, the סניף
  location dropdown + source-of-truth, session frequency unit (שבוע/חודש), the
  מעקב פסיכיאטרי /חודש fix, extra-charges inside the treatment panel, and the
  removed role badge. `CLIENTS_HEADERS` unifies both schemas **append-only**:
  volta's exact live column order is preserved verbatim and the three dashboard
  columns (`paymentStatus`, `paymentDate`, `nextBillingDate`) are appended at the
  END, after `assignedTo`. Because `_readAll`/`_writeAll` are positional and
  `_ensureSheet` does not migrate, appending (rather than reordering) means the
  live Clients sheet needs **no migration** — existing rows read the three new
  columns back blank until their next save. No deploy blocker.

### Added
- **`deactivateClient` cross-app receiver (delete-propagation).** A new
  fail-closed, shared-secret POST action on the Apps Script web app
  (`apps-script/Code.gs`) that pairs with the E-Zone Therapists delete-propagation
  sender (ezone-therapists PR #24, `_postDeactivateClient`): when a patient is
  **deleted in the therapists app**, it POSTs `{ action:'deactivateClient', secret,
  phone }` here so the patient stops appearing in outpatient's roster (the
  therapists roster unions `getTreatmentPlans` / `getDebtStatus` as base sources,
  so a still-active outpatient Client would be re-added). Gated by a **dedicated,
  new `DEACTIVATE_CLIENT_SECRET`** Script Property — **fail-closed**
  (unset/empty/mismatched rejects), and deliberately **its own secret, NOT reused
  from `STOP_FLAG_SECRET`** (least authority; the sender provisions the same value
  on both Apps Scripts). **Deactivate, not hard-delete** (reversible — the row plus
  billing/session history are preserved): every Client matching the **canonical
  phone** (`_recoverPhone`, leading-zero recovered, across `phone` /
  `treatmentContactPhone` / `payerPhone`) has its `status` set to a new dedicated
  value **`לא פעיל`** (`DEACTIVATED_CLIENT_STATUS_HE`), which `_getTreatmentPlans`
  and `_getDebtStatus` now **exclude** — so the patient leaves the roster union.
  This status is **distinct from `סיים טיפול`** (Vered's manual discharge), which
  is still included in `getDebtStatus` (**debt survives discharge**) and the
  win-back list — only the explicit deactivation status is dropped. **Orphan-safe:**
  no match → `{ ok:true, deactivated:0 }` (a successful no-op, never a crash, so the
  sender's local delete still proceeds); idempotent (an already-deactivated row is
  skipped). Returns `{ ok:true, deactivated:N }`. Matches by canonical phone alone
  (mirrors `_resolveStopFlagByPhone`); **no `server.js` / Railway change** (Apps
  Script → Apps Script). `test/deactivate-client.test.js` (16 cases) parses
  `CLIENTS_HEADERS` + the status value out of Code.gs and locks the sender contract,
  fail-closed dedicated-secret auth, phone + dropped-leading-zero matching,
  orphan-safety, idempotency, and exclusion from **both** projections (discharged
  clients NOT excluded). **Requires an Apps Script redeploy + a new
  `DEACTIVATE_CLIENT_SECRET` Script Property (same value on both Apps Scripts).**
  See `CHANGELOG-deactivate-client.md`.
- **Therapist-payout steps 2–4 — correct, Excel export, mark-forwarded
  (`public/therapist-payout.js`, `public/payout-export.js`, `public/app.js`,
  `public/index.html`, `apps-script/Code.gs`).** The תשלומי מטפלים screen grows
  from read-only into מורן's full monthly payout workflow.
  **(1) Correct** — מורן can fix a logged session's outcome
  (`happened ↔ therapist_cancelled ↔ patient_no_show`) or add a session that was
  never logged, from a single modal. Both POST the internal (no-secret)
  `correctSessionOutcome` action into the **existing `_recordSessionOutcome`
  rules engine**: pay + credit are **recomputed** and the prior effect reversed
  (upsert by `sessionId`); a new id appends. **No raw amount override** — the
  server prices every correction from the rate/billing tables.
  **(2) Excel export** — the **ייצוא לאקסל** button downloads a UTF-8-BOM CSV
  (Excel-native) of the selected month: per-therapist rows (name, paid session
  count, pre-VAT, VAT, total incl VAT), a totals row, and a **הפרשים** section
  for late prior-month sessions. Built by the new pure `PayoutExport` module from
  the same on-screen summary.
  **(3) Mark-forwarded** — a per-therapist **הועבר לחשבת שכר** button stamps every
  that-therapist/that-month `SessionLog` row with a new append-only
  `forwardedToPayroll = 'YYYY-MM'` column (via the internal `markForwarded`
  action / `_markForwarded`). Forwarded rows drop out of the view permanently;
  forwarding is **per-therapist independent**. A session logged **late** for an
  already-forwarded month surfaces as a **הפרש** in the next cycle until מורן
  forwards that month again. **Requires an Apps Script redeploy** (new
  `forwardedToPayroll` column + `correctSessionOutcome` / `markForwarded`
  actions). `test/payout-forwarding.test.js` (12), `test/payout-export.test.js`
  (7), plus the add-session + header coverage extended in
  `test/session-outcome.test.js`. See `CHANGELOG-payout-correct-export-forward.md`.

### Fixed
- **Patient phone now shows on OUT client cards + is editable (`public/app.js`,
  `public/index.html`).** Active client cards previously displayed **no phone**
  even though the `phone` column was populated by the create / activate flows —
  the card render had no phone line at all, and the edit modal read/wrote only
  the **legacy `treatmentContactPhone`** field (usually empty for active
  clients). Now a `clientPhone(c)` helper resolves the patient's number as
  `recoverPhone(phone) || recoverPhone(treatmentContactPhone)` (leading-zero
  recovery applied, so a Sheets-coerced 9-digit number shows the full canonical
  10-digit form), the client card renders a **טלפון** line, and the edit modal
  gained a **טלפון מטופל** field that reads and writes `phone`. The
  `treatmentContactPhone` field stays intact and separately editable (it remains
  the WhatsApp / cross-app matching key), and both identity phones are still
  deduped on save. `phone` was already serialized in `clientForSheet`, so this is
  **frontend-only — no Apps Script redeploy required** (Railway auto-deploys on
  merge). `test/patient-phone-display.test.js` (7) locks display, fallback,
  leading-zero recovery, and the edit round-trip.

### Added
- **Vered dashboard alerts — credit owed + renewal due (`public/vered-alerts.js`,
  `public/app.js`, `public/index.html`).** Two display-only OUT-dashboard
  notices on the existing panel pattern. **(a) Credit alert**
  (`🎟️ קרדיט מפגשים להשלמה`) lists **active** patients with `creditsOwed > 0`
  (name + count) so Vered knows a make-up is owed — previously visible only on
  the individual patient card. **(b) Renewal alert**: the existing
  `⏰ חידושים השבוע` banner's 7-day window is now the named constant
  **`RENEWAL_WINDOW_DAYS = 7`** (no duplicate list). The **treatment-month end**
  date is the renewal anchor + 1 month, anchor = `paymentDate` (last payment)
  else `startDate`; a patient with **no cycle date** is **flagged, not crashed**.
  Pure logic lives in `public/vered-alerts.js` (UMD, same pattern as
  `charges-logic.js`; `app.js` keeps an inline mirror). **Frontend-only — no
  Apps Script redeploy required** (Railway auto-deploys on merge).
  `test/vered-alerts.test.js` (10) locks the credit filter, the 7-day window
  edges, and graceful no-cycle-date handling. See `CHANGELOG-vered-alerts.md`.
- **Session accounting + credits (auto-draw) — `Clients.creditsOwed` +
  `SessionLog.creditStatus`.** A per-patient monthly **credit ledger** in
  `apps-script/Code.gs`'s `recordSessionOutcome`: a `therapist_cancelled` session
  banks **+1 credit**; a `happened` session **beyond the monthly quota** (weekly
  frequency × 4, from the plan's `sessionsPerWeek`) **auto-draws** a credit when
  one is available — that session becomes **free to the patient**
  (`clientSessionValue` 0) while the **therapist is still paid normally**. Credits
  **carry forward** across months; the delivered count is recounted per month by
  **session date**. Because the balance is a stateful running total, the
  sessionId upsert **reverses the prior row's credit effect before applying the
  new one**, so a correction (e.g. happened→cancelled undoes a draw *and* adds a
  credit) is exact and an identical re-send is idempotent. No plan frequency / no
  date → **no draw, row flagged** (`quota_unknown`); group/0-value sessions never
  waste a credit. The balance is **server-managed**: `_saveAll` preserves
  `creditsOwed` by id (ignoring a stale dashboard value) so a save can't revert
  earned credits. Both columns are **append-only** (positions preserved). The
  patient card shows **קרדיט מפגשים: N**. `test/session-credits.test.js` (16)
  locks the model + a source-scan guard; existing "last column" guards updated.
  **Requires an Apps Script redeploy** (`…FOwWYIw`). See
  `CHANGELOG-session-credits.md`.
- **"מחק" dismiss button on Vered's stop-flags panel (`public/app.js`).** Every
  row of **"⏳ המתנה לאישור הפסקה"** now has an editor-only, confirm-guarded
  dismiss control that clears the flag **without discharging** — the only action
  for an **orphaned** flag showing **"לא נמצא מטופל תואם"** (no matching client,
  e.g. a made-up test phone like `0782374928`), which previously had no exit.
  `dismissStopFlag` optimistically marks the flag `resolved` (so the row drops
  from the `pending` filter immediately) and persists via the **existing
  internal** `resolveStopFlag` action **by id** — which works for orphans (they
  have an id, just no `clientId`) and is **already deployed**, so this is
  **frontend-only, no Apps Script redeploy required** (Railway auto-deploys on
  merge). A failed write rolls the row back. `Clients` is never touched. The
  secured **phone**-based receiver (PR #37) remains the cross-app *therapists*
  path. `test/stop-flag-dismiss.test.js` locks matched + orphaned dismiss, the
  empty-panel case, no-op on unknown id, rollback, and the by-id wiring guard.
  See `CHANGELOG-stop-flag-dismiss.md`.
- **Secured `resolveStopFlag` receiver — the therapists app can clear a flag by
  phone.** Complements `flagStop` (raise) with a matching **resolve** over the
  same fail-closed contract: `{ action:'resolveStopFlag', secret, phone }` reuses
  the existing `STOP_FLAG_SECRET` (unset/empty/wrong → `unauthorized`), so the
  therapists app can withdraw a stop-treatment flag when the patient resumes. It
  matches `StopFlags` rows by **canonical phone ALONE — no `Clients` join** (using
  `_recoverPhone`, so a Sheets-dropped leading zero still matches), which lets it
  clear **orphaned** flags (e.g. `יעל`) whose `clientId` is blank. Marks every
  still-pending matching row `status='resolved'` (+ `resolvedBy`/`resolvedAt`),
  returns `{ ok:true, resolved:N }` (N=0 is a successful no-match), and is
  idempotent on retry. `doPost` routes by the presence of a `secret`, so the
  **internal** id-based `resolveStopFlag(id)` (Vered's dashboard, on discharge)
  is unchanged. Mirrors `_flagStop` (script lock, `_ensureSheet`, positional
  writes); `Clients` is never touched. `test/resolve-stop-flag.test.js` locks
  phone resolve, orphaned-flag resolve, dropped-leading-zero match, fail-closed
  auth, invalid phone, no-match→0, and idempotency. **Requires an Apps Script
  redeploy** (`…FOwWYIw`) for the new path. See
  `CHANGELOG-resolve-stop-flag-receiver.md`.
- **Therapist-payout read view (step 1 of 4) — `public/therapist-payout.js` +
  תשלומי מטפלים tab.** A **read-only** per-therapist monthly payout summary
  computed from the `SessionLog` tab. A pure module
  `monthlyPayoutSummary(rows, 'YYYY-MM')` groups rows by therapist for the
  selected month (filtered on the **session `date`**, not `recordedAt`), sums the
  pay for outcomes that pay — `happened` + `patient_no_show` — into a **pre-VAT**
  total, derives the **+VAT** total via `TherapistPay.withVat` (0.18), and surfaces
  the **excluded** `therapist_cancelled` count (pay 0) plus a per-session
  breakdown (date, patient, type, outcome, pay). A new **open** `getSessionLog`
  read action in `apps-script/Code.gs` (same trust level as `getPayments`;
  forwarded transparently by the Node proxy, no server change) feeds a new Hebrew
  RTL dark-theme tab with a month picker (defaults to current month), KPI strip,
  and expandable per-therapist cards. **Display only** — no corrections, export,
  or forward-marking (steps 2–4). `test/therapist-payout.test.js` locks the sum
  rule, grouping, session-date filter, pre-VAT and +VAT totals, mixed outcomes, and
  empty-month safety. **Requires an Apps Script redeploy** (`…FOwWYIw`) for the
  new read action. See `CHANGELOG-therapist-payout-view.md`.

### Changed
- **Replaced the therapist pay roster with the final list** (from the therapists
  app's Therapists tab; names match character-for-character). `FLAT_RATES` in
  `public/therapist-pay.js` and its `THERAPIST_FLAT_RATES` mirror in
  `apps-script/Code.gs` are now **16 therapists** (₪180–₪250: thirteen at ₪250,
  דליה מלמד ₪230, נועה זיפמן ₪210, אסתר ₪180); `PSYCHIATRIST_RATES` is now **3**
  (ד″ר שפרינץ, ד″ר נטליה, ד″ר דנגור — אינטייק ₪900 / מעקב פסיכיאטרי ₪700). All
  earlier names not on the final list were removed from both the module and the
  mirror. `test/therapist-pay.test.js` and the `Code.gs` sync-guard in
  `test/session-outcome.test.js` were updated to the new roster and stay green
  (each flat name returns its rate, the 3 doctors return 900/700 by type and
  require a valid type, unknown therapist throws, completeness guard passes).
  Because the `Code.gs` mirror changed, this **requires an Apps Script redeploy**
  (`…FOwWYIw`). See `CHANGELOG-therapist-pay-table.md`.
- **Priced the two open billing types in `public/treatment-map.js`.** `קבוצה` →
  **₪0** (**intentionally free** — bundled inside larger packages; a *decided*
  price of zero, **not** `null`) and `טיפול משפחתי` → **₪600 / session**. Both
  previously returned `null` (`PRICE_FLAG_PER_CLIENT`) to flag "set per client".
  A comment now distinguishes `0` (free, decided) from `null` (undecided).
  `PRICE_FLAG_PER_CLIENT` is **kept** as the sentinel for any genuinely-undecided
  type — but after this change **no** billing type is flagged `null`. No other
  price and no map structure changed. The **Code.gs mirror carries only the
  clinical→billing name map, not prices**, so it is **unchanged** and **no Apps
  Script redeploy is required**; the mirror sync-guard
  (`test/clinical-derive.test.js`) compares names only and stays green.
  `test/treatment-map.test.js` updated (`billingPrice('קבוצה')===0`,
  `billingPrice('טיפול משפחתי')===600`, plus a "no null prices remain" guard).
  See `CHANGELOG-clinical-billing-map.md`.

### Added
- **Session-outcome receiver + pay/value compute (task 4.8-step3-out).** A new
  fail-closed, shared-secret POST action on the Apps Script web app
  (`apps-script/Code.gs`): the E-Zone Therapists app reports a session outcome and
  the receiver computes the **therapist pay** + **client session value**, then logs
  one reconciliation row to a new **`SessionLog`** tab, **upserted by `sessionId`**
  (a corrected outcome re-sent with the same id overwrites the row and recomputes
  pay — never a duplicate, never stale pay). `POST /exec { action:
  'recordSessionOutcome', secret, sessionId, phone, therapist,
  clinicalTreatmentType, date, outcome }`, gated by a new `SESSION_OUTCOME_SECRET`
  Script Property — **fail-closed** (unset/empty/mismatched secret rejects), same
  model as `flagStop`/`setClinicalType`, **not** the fail-open read pattern.
  `outcome ∈ happened | therapist_cancelled | patient_no_show` (any other value
  rejects, writes nothing). Pay: `happened`/`patient_no_show` → therapist showed
  up, **paid** (`_therapistPay`); `therapist_cancelled` → **0** (never delivered);
  `קבוצה` (group) → **0** pay and **0** value. `sessionStatus`:
  `consumed`/`credited`/`forfeited`. `clientSessionValue` = `_billingPrice(billing,
  freq?)`; `ליווי יומי בקהילה` with no frequency in the event stores **null**
  (flagged, never guessed — distinct from a real `0`). Unknown clinical type /
  unknown outcome / (for paid non-group outcomes) unknown therapist all **write
  nothing**. The log is keyed by session, so it always writes regardless of client
  match (`matchStatus` = matched/no_match/multi_match; a single phone hit fills
  `clientId`+`patientName`). **Clients is never modified.** Pay rates and billing
  prices are now **mirrored server-side** (`THERAPIST_FLAT_RATES` /
  `PSYCHIATRIST_RATES` / `BILLING_PRICES` / `DAY_CENTER_MONTHLY_BY_FREQ`), each with
  a parse-and-deep-equal **sync-guard** in `test/session-outcome.test.js` so they
  can't drift from `public/therapist-pay.js` / `public/treatment-map.js` (same
  discipline as the clinical-map mirror). **Receiver + compute only — no
  therapists-side sender** (next task). See `CHANGELOG-session-outcome.md`.
  **Requires an Apps Script redeploy + a new `SESSION_OUTCOME_SECRET` Script
  Property.**
- **Secured `setClinicalType` write endpoint (task 4.5b).** A new fail-closed,
  shared-secret, phone-matched POST action on the Apps Script web app
  (`apps-script/Code.gs`): the E-Zone Therapists app can set a patient's clinical
  treatment type on the outpatient client. `POST /exec { action:'setClinicalType',
  secret, phone, clinicalTreatmentType }`, gated by a new `CLINICAL_TYPE_SECRET`
  Script Property — **fail-closed** (unset/empty/mismatched secret rejects), the
  same model as `flagStop`, NOT the fail-open read pattern. Matches a client by
  canonical phone (reusing `_recoverPhone`, across `phone` /
  `treatmentContactPhone` / `payerPhone`). **Never fail-open, never guess:** a
  single match sets `clinicalTreatmentType` and derives + overwrites `serviceType`
  via the **existing** `_clinicalToBilling` / `_deriveClientServiceType` map from
  4.5a (no duplicated map), writes the row, returns `{ ok:true, matched:1 }`; no
  match → `{ ok:false, reason:'no_match' }`, multiple → `{ ok:false,
  reason:'multi_match' }`, unknown clinical type → `{ ok:false,
  reason:'unknown_type' }` — all three **write nothing**. Only the two fields
  change on the matched row; positional column mapping is preserved.
  `test/set-clinical-type.test.js` locks fail-closed auth, single-match
  write+derive (incl. the `פרטני כללי→פרטני` and `ליווי יומי בקהילה` renames and a
  newly-billable type), no-match/multi-match/unknown-type write-nothing, and
  positional safety on a legacy row. **Requires an Apps Script redeploy and the
  `CLINICAL_TYPE_SECRET` Script Property.** See `CHANGELOG-set-clinical-type.md`.

### Removed
- **The אחראי (responsible/owner) concept.** Removed the `responsiblePerson`
  name field and its `serviceScope` role selector (individual → "מטפל" /
  program → "מנהל בית") from the app: every form control, model read/write,
  prefill, render (the scope/role chips on renewal rows and client cards), and
  both required-validations. The stop-payment WhatsApp message no longer names
  the responsible (greeting is now a plain "שלום,"). **`treatmentContactPhone`
  (the WhatsApp/billing contact phone) is kept and untouched.** The two sheet
  columns are **deliberately NOT dropped** — `_readAll`/`_writeAll` are
  positional and `_ensureSheet` doesn't migrate data, so removing the mid-array
  headers (positions 20–21) would shift/corrupt every later column incl. the
  `phone` join key. They stay as **reserved, unread slots** in `CLIENTS_HEADERS`
  (no migration; cells blank on a row's next save). `public/app.js`,
  `public/index.html`, `public/style.css`, `apps-script/Code.gs` (comment only).
  `test/responsible-removal.test.js` locks the removal, the reserved-slot
  layout, and positional safety. **No Apps Script redeploy / schema change.**
  See `CHANGELOG-remove-responsible-person.md`.
### Fixed
- **Payout modules were committed to wrong nested paths — payouts tab failed
  with "מודול החישוב לא נטען" (calculation module not loaded).** `2026-07-04` —
  `therapist-payout.js` and `payout-export.js` had landed under
  `public/public/…` (and duplicate copies under `apps-script/public/…`), so the
  `<script>` tags in `public/index.html` (which reference them at the `public/`
  root) 404'd and `window.TherapistPayout` never defined. Moved both modules to
  `public/therapist-payout.js` and `public/payout-export.js`, moved
  `therapist-pay.test.js` back to `test/`, restored the missing
  `test/payout-export.test.js` (6 cases), and deleted the stray duplicate copies
  and now-empty nested `public/` / `apps-script/public/` folders. Full payout
  suite green again: `test/therapist-pay.test.js` (12),
  `test/therapist-payout.test.js` (9), `test/payout-export.test.js` (6) — 27
  passing. No changes to `apps-script/Code.gs`.
- **Orphaned "additional treatment" charges from deleted patients.** Charge
  rows (`ClientCharges`, keyed by `clientId`) survived patient deletion as
  orphans and leaked into the dashboard. Two-layer fix: (1) display-time
  `excludeOrphanCharges(charges, clients)` hides any charge whose `clientId` no
  longer matches a live patient — applied right after charges load in
  `loadAll`, so pre-existing orphans (the test patients on `0543123270`) vanish
  immediately; (2) root cause — the permanent-delete (`✕`) flow now prunes the
  patient's charges locally and calls the new backend bulk action
  `removeChargesForClient(clientId)` (`_removeChargesForClient` in
  `apps-script/Code.gs`, one round-trip, idempotent, logs each removed row), so
  no new orphans are ever created. Pure helper mirrored in
  `public/charges-logic.js` ↔ inline copy in `public/app.js`.
  `test/charge-orphans.test.js`. **Apps Script redeploy required** (see below).

### Added
- **Editable patient phone in the edit-client modal + on the card.** The
  patient's own `phone` is now shown as a chip on each client card (`📞 …`) and
  is editable via a new **"טלפון מטופל"** field in `#editClientModal`, validated
  as a strict 10-digit leading-zero mobile through the shared `acceptPhone`
  guard. Read-side normalization (leading-zero recovery on the Sheets
  stripped-zero case) was already in place via `recoverPhone` /
  `backfillClientPhones`. `public/index.html`, `public/app.js`.

### Fixed
- **Ambiguous stop-flag "בחר ידנית" did nothing.** The multiple-match case
  rendered a non-interactive `<span>` with no control, and the click handler
  only fired on the single-match button — so Vered could neither pick the right
  client nor clear the flag (its `clientId` was never set, so a manual discharge
  didn't resolve it either). Now `resolveStopFlagClient` returns the candidate
  list, the ambiguous case renders a real **"בחר מטופל"** picker (one button per
  candidate, `data-action="pick-client"`), and picking sets the flag's
  `clientId` and opens the exit modal — reusing the discharge + resolve path so
  the flag clears. `public/app.js`, `public/index.html`, `public/style.css`.

### Added
- **Clinical-treatment-type receiver (`clinicalTreatmentType` + on-save derive).**
  New `clinicalTreatmentType` column on the Clients sheet (Apps Script
  `Code.gs`, **appended LAST** after `phone`, append-only so existing rows are
  untouched and positional mapping is preserved). On save, `_saveAll` runs each
  client's `clinicalTreatmentType` through a clinical→billing map
  (`_clinicalToBilling`, an inline **mirror** of `public/treatment-map.js`) and
  **overwrites `serviceType`** — clinical is the source of truth. Absent/empty
  clinical leaves `serviceType` untouched (back-compat for legacy / not-yet-
  migrated rows); an **unknown** clinical value **throws** rather than silently
  blanking. `public/app.js` preserves the field through `normalizeClientFromSheet`
  / `clientForSheet` (data-layer passthrough only — **no form control, no
  therapists-side sender** in this step). `test/clinical-derive.test.js` parses
  the Code.gs map + headers and locks: every clinical value derives correctly
  (incl. the 2 renames and the 5 newly-billable types), the mirror deep-equals
  `treatment-map.js`, empty leaves serviceType, unknown throws, and the column
  is last with `phone` intact. **Requires an Apps Script redeploy.** See
  `CHANGELOG-clinical-treatment-type-receiver.md`.
- **Therapist pay table module (`public/therapist-pay.js`).** A standalone,
  hardcoded source of truth for the **pay** side — what E-ZONE pays each
  therapist per session (counterpart to `treatment-map.js`, the billing side).
  All rates are **pre-VAT**: the table stores raw numbers and `therapistPay()`
  returns them untouched; VAT is added at payment time via a separate
  `withVat(amount, rate=0.18)` helper, never inside `therapistPay`. Two
  structures: (1) **flat per-session keyed per therapist** — the rate follows
  the individual, not a grade, so two grade-A therapists differ (מעיין דלומי
  ₪250 vs דליה מלמד ₪230); 15 therapists from ₪180–₪250. (2) **psychiatrists
  pay by type** — ד″ר שפרינץ / ד″ר דנגור: אינטייק ₪900, מעקב פסיכיאטרי ₪700, so
  a psychiatrist lookup requires a valid treatment type (throws otherwise).
  `therapistPay(name, treatmentType?)` throws on an unknown therapist.
  `test/therapist-pay.test.js` (12 cases) locks every rate, per-person (not
  per-grade) pricing, the psychiatrist by-type rule, VAT staying out, and a
  loud completeness guard. **Not wired** anywhere — module + tests only. See
  `CHANGELOG-therapist-pay-table.md`.
- **Clinical → billing map module (`public/treatment-map.js`).** A standalone,
  hardcoded source of truth that translates the **clinical** treatment
  vocabulary (the therapists app) into the **billing** vocabulary, plus the
  client-facing price table (incl. VAT). One-to-one over 12 clinical keys; the
  five previously-unmapped clinical types (פסיכודינמי / פסיכותרפי ממוקד טראומה /
  עיסוי טיפולי / טיפול ממוקד התמכרויות / טיפול אינטגרטיבי) enter billing under
  their own names, and two renames are pinned (`פרטני כללי → פרטני`, `מרכז יום →
  ליווי יומי בקהילה` with the day-center/location rule bound to the new name).
  Exposes `clinicalToBilling(clinicalType)` and `billingPrice(billingType,
  frequencyPerWeek?)`: individual + variants ₪500/session, מעקב פסיכיאטרי
  ₪1,100, אינטייק ₪2,300 (billing-only), ליווי יומי בקהילה per month by
  frequency (3×→₪15,000, 5×→₪18,000, other frequencies throw); קבוצה / טיפול
  משפחתי return `null` to flag "no clinic-wide price — set per client" (there is
  no hardcoded price-by-type in the app). `test/treatment-map.test.js` (15
  cases) locks completeness, one-to-one integrity, the renames, price lookup,
  and a loud guard against an unmapped 13th clinical type. **Not wired** into the
  save flow, form, or `getTreatmentPlans` yet — module + tests only. See
  `CHANGELOG-clinical-billing-map.md`.
- **Duplicate-client merge (`mergeClients`).** A guarded cleanup behind the
  duplicate report: pick a **survivor** (radio, defaults to the `פעיל` row), and
  the Apps Script `_mergeClients` action **repoints** every `Payments.clientId` /
  `ClientCharges.clientId` from the dup rows to the survivor (refreshing
  `clientName`) **before** removing the dups — so no billing row is ever
  orphaned — fills only **blank** survivor fields from the dups (never importing
  `id`/`status`/`exitDate`/`fromLead`, so the active survivor keeps its state),
  then deletes the dup client rows, all under one script lock. The UI confirms in
  a modal (survivor, rows to remove, payments/charges to move) — one set at a
  time, explicit confirm, never a bulk purge — and reloads after. **Requires an
  Apps Script redeploy.** `test/merge-clients.test.js` covers survivor default,
  repoint, blank-fill (no status/exitDate import), removal, and validation.
- **Duplicate-client prevention by canonical phone.** A shared
  `findClientByPhone` (via `recoverPhone`) hard-blocks creating a second client
  with the same **patient-identity** phone at **direct-add**, **activation**, and
  the **edit-client treatment-contact phone** — with a Hebrew message naming the
  existing client (`מטופל עם מספר טלפון זה כבר קיים: «…». לא ניתן ליצור כפילות.`).
  Identity = `phone` + `treatmentContactPhone`; **`payerPhone` is deliberately
  excluded** so a payer shared across siblings isn't false-blocked. The lead path
  keeps its existing warn-and-override. Entry-point enforcement only — no
  server-side `_saveAll` dedup. `public/app.js`.
- **Read-only duplicate-clients report** in the clients view
  (`duplicateClientReport` + panel): every canonical phone with more than one
  client row, each row's `id` / `name` / `status` / `phone` and how many
  `Payments` and `ClientCharges` reference it — to identify existing duplicates
  (ליעם / נועם) before any merge. Read-only; **no writes/deletes** this round.
- `test/duplicate-clients.test.js` — picker candidate list, the identity-phone
  duplicate guard (matches phone/treatment-contact, excludes self, ignores
  shared `payerPhone`), and the report grouping with reference counts.

### Fixed
- **Stop-flags showed "no match" for a patient who exists** (e.g. ליעם בריאר,
  `0543123276`). The patient phone had no durable home — `phone` wasn't a
  `Clients` column, so it was dropped on save and blank on reload — and both
  matchers were too strict. Fixed in three parts:
  - **Patient phone now persists** — `phone` appended to `CLIENTS_HEADERS`
    (Apps Script `Code.gs`, **last** column, append-only so existing rows are
    untouched; it's a `PHONE_COLUMN` so it gets the same leading-zero
    text-format/recovery). Populated from the lead on activation, and existing
    clients backfill it in memory from their originating lead at load.
  - **Server write-time match broadened** (`_matchStopFlagClient`) — the
    reported phone is matched against **any** of `phone` / `treatmentContactPhone`
    / `payerPhone`; a phone match alone fills `clientId`; the exact name is only
    a tiebreaker for a shared phone, no longer a hard gate.
  - **Dashboard re-resolves at render** (`resolveStopFlagClient`, `public/app.js`)
    — flags written with an empty `clientId` now resolve in the panel by phone
    across all client phone fields (name soft tiebreaker only), so existing
    flags match without the therapists app re-sending. **Apps Script redeploy
    required** (Clients schema + matcher). `test/stop-flag-match.test.js` guards
    both matchers, the backfill, and the append-only schema.

- **GET /api/sheets now forwards the `secret` query parameter to Apps Script,**
  so authenticated endpoints (e.g. `getWinbackSource`) work. `server.js:82`.
- **`server.js` now exports the Express app and only calls `listen` when run
  directly** (`require.main === module`), exposing a `start(port)` helper. The
  `*-forwarding.test.js` tests start their own server in `before` and
  `server.close()` it in `after`, so the test runner exits cleanly instead of
  leaking a listening socket (which caused `EADDRINUSE` / hangs across runs).

- **False "stop treatment" alerts for every existing patient.**
  `renewalInfo()` in `public/app.js` treated any patient whose
  `paymentStatus` was not exactly `'paid'` as overdue. Patient records
  created before the `paymentStatus` field existed carry an empty value
  (`''`), so every legacy patient — all of whom had in fact paid — was
  falsely flagged with the 🛑 stop-treatment alert and red card banner.

  The rule is now: only an **explicit** `partial` or `unpaid` status
  triggers the alert. An empty / unknown / legacy status is assumed paid
  and produces no alert. This clears all false alarms instantly with **no
  manual re-entry** of existing patients, while keeping the alert fully
  functional for anyone genuinely marked partial/unpaid going forward.

  Affected, all via the single fixed function `renewalInfo()`:
  - the "⚠️ חידושים ועצירות טיפול" alerts list,
  - the per-patient red "🛑 עצור טיפול" card banner,
  - the WhatsApp stop-treatment message button.

### Added
- **`getTreatmentPlans` — read-only cross-app treatment-plan endpoint** (Apps
  Script `Code.gs`). Returns each client's plan projection — `clientId`,
  `name`, `phone` (`treatmentContactPhone`), `serviceType`, `sessions`
  (`sessionsPerWeek`), `status` — for the E-Zone Therapists "מטופלי חוץ —
  תוכנית טיפול" tab. A minimal, read-only projection: **no**
  `payerName`/`payerPhone`/`paymentLink`/prices/bundles. Auth mirrors
  `getWinbackSource`/`getDebtStatus`: optional shared secret via the
  `TREATMENT_PLANS_SECRET` Script Property (separate from `DEBT_STATUS_SECRET`
  so the two endpoints rotate independently); if unset the action is open
  (URL-obscurity). The Node proxy already forwards `?secret=`, so no
  `server.js` change. See `CHANGELOG-treatment-plans-endpoint.md`.
- `test/treatment-plans.test.js` — locks the minimal projection contract
  (phone is `treatmentContactPhone`, no payer/billing leak, missing-id rows
  skipped, blanks default to empty strings).
- **`getDebtStatus` — read-only cross-app debt endpoint** (Apps Script
  `Code.gs`). Returns the **full client roster** with a **tri-state**
  `debtStatus` — `debt` / `clear` / `unknown` — plus `clientId`, `name`,
  `phone`, `amountOwed`, for the E-Zone Therapists intake gate. Never-fail-open:
  a client with **no payment rows** is `unknown` (→ consumer flags for manual
  resolution), not silently "clear"; the consumer also flags a phone that
  matches no client or more than one. Auth mirrors `getWinbackSource`: optional
  shared secret via the `DEBT_STATUS_SECRET` Script Property. Billing/payer
  fields are deliberately excluded. See `CHANGELOG-debt-status-endpoint.md`.
- `public/debt-status.js` — canonical, framework-free debt rule
  (`computeClientDebt`, `clientDebtStatus`, `rowOwed`, `amountOwedForRows`),
  shared single source of truth mirrored inline by `Code.gs` and tested in
  `test/debt-status.test.js`.
- `test/debt-status.test.js` + `test/debt-status-forwarding.test.js` —
  cover the tri-state rule (debt/clear/unknown, per-row paid/blank/partial/unpaid,
  discharge, empty inputs) and the `?secret` forwarding for `getDebtStatus`.
- `public/billing-status.js` — canonical, framework-free definition of the
  "is this patient a billing problem?" rule (`hasBillingProblem`,
  `resolvePaymentStatus`), usable from both Node and the browser.
- `test/billing-status.test.js` — regression tests covering the empty /
  legacy status case plus paid / partial / unpaid (Hebrew and English),
  garbage input, and null clients.
- `npm test` script using Node's built-in test runner (no new dependencies).

### Notes
- No change to data, schema, or the Apps Script backend.
- The payment-status dropdown already existed in the "ערוך פרטי טיפול"
  patient modal; it was not the cause of the bug and was left as-is.
- `public/app.js` implements the rule inline (no browser build step). It is
  kept in sync with `public/billing-status.js` by hand; any change to the
  rule must update both, and the tests guard the canonical module.

## 2026-07-04 — Payout follow-ups (visibility, unknown therapists, save speed)

### Fixed
- **Invisible headings**: תשלומי מטפלים and שימור לידים headings used `#1a2e4a`
  (dark navy) on the dark theme — now `#9fcfcf`.
- **unknown_therapist on valid therapists**: pay rates were hardcoded maps — any
  therapist not listed (or spelled differently than in ezone-therapists) was
  rejected. Rates now live in a **TherapistRates sheet** (auto-seeded from the
  constants on first run; columns: name / flatRate / intakeRate / followupRate).
  Add a therapist = add a row; no redeploy. Cached 120s (edits apply ≤2 min).
  Unknown names still fail closed — a pay rate is never invented.
- **Slow save**: `_recordSessionOutcome` rewrote the whole Clients sheet to
  persist one credit balance — now a single-cell write (`_writeCreditsOwed`).

### Tests
- `test/payout-followups.test.js` (7 source-guard tests).

### Deploy
- Frontend: Railway auto-deploy on commit to this branch; hard-refresh.
- **Apps Script: manual redeploy required** (paste Code.gs → Save → new version
  of the EXISTING deployment). The TherapistRates sheet is created and seeded on
  the next recorded session — then add missing therapists' rows.

## 2026-07-04 — Load-time fix

### Fixed
- **Slow app load**: `loadAll` made six SERIAL Apps Script round-trips (main
  data, payments, charges, stop-flags, extra-requests, settings) — 6–18s worst
  case. Now fired in parallel via `Promise.all`; total load equals the slowest
  single call. Same failure semantics (non-critical reads fall back to empty;
  only the main load is fatal).

### Tests
- Source guard in `test/payout-followups.test.js`: loadAll must stay parallel.
- **Invisible headings**: the תשלומי מטפלים and שימור לידים tab headings used
  `#1a2e4a` (dark navy) on the dark theme — now `#9fcfcf` (established light accent).
- **Credit engine silently no-oping**: `creditsOwed` was missing from
  `CLIENTS_HEADERS` on this branch (port defect vs the source branch), so the
  session-quota credit balance was never persisted. Column restored (append-only,
  schema guard updated); `_ensureSheet` self-heals the header row on first touch.
- **unknown_therapist on valid therapists**: pay rates were a hardcoded 16-name
  map — any therapist not listed (or spelled differently than in ezone-therapists)
  was rejected. Rates now live in a **TherapistRates sheet** (auto-seeded from the
  old constants on first run, columns: name / flatRate / intakeRate / followupRate).
  Add a therapist = add a row; no redeploy. Cached 120s, so edits apply within
  ~2 minutes. Unknown names still fail closed — a pay rate is never invented.
- **Slow save**: `_recordSessionOutcome` rewrote the entire Clients sheet to
  persist one credit balance. Now a single-cell write (`_writeCreditsOwed`,
  id-column scan like the SessionLog upsert).

### Tests
- `test/payout-followups.test.js` (7 source-guard tests, create-lead pattern).
- Schema guard in `test/stop-flag-match.test.js` extended for the appended column.

### Deploy notes
- Frontend: Railway auto-deploy on commit; hard-refresh.
- **Apps Script: manual redeploy required** (paste Code.gs → Save → new version of
  the EXISTING deployment). On the next recorded session the TherapistRates sheet
  is created and seeded automatically — then add the missing therapists' rows.
