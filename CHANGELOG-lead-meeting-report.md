# Lead-meeting report + new user אוסנת (2026-12-22)

Sandra, 22/12/2026: אוסנת, the outpatient treatment manager, must report meetings and the report must land in OUT —
«היום מנהלים מדווחים לדשבורד על תוצאות פגישה … זה צריך לעבוד כמו בדשבורד». Scheduling a meeting for a lead already
exists («📅 קביעת פגישה», CHANGELOG-lead-meetings.md); this adds the report.

## What is new
- **«היום» → «📅 פגישות לידים»**: meetings waiting for a report (with «📝 דיווח»), coming (14 days), reported (30 days).
- **Lead card**: «ממתינה לדיווח» + button, or the report itself + «תיקון הדיווח». «קביעת פגישה» is offered again after a report.
- **The form** — the Dashboard's keys and rules: outcome (advancing / undecided / not_fit / no_show); no_show requires a
  reason, «נדחתה» may carry a proposed date; «הגיע/ה עם»; up to 5,000 characters. «מתקדם לכניסה» reads «מתקדם לטיפול» here.
- **After saving**: a ready WhatsApp message for the group (wa.me, sent by hand); no_show offers «קביעת פגישה חדשה».
- **Automatic task** for the lead's «משוייך ל» (else the reporter, else ורד), one per meeting:
  undecided + a request to be contacted → «לחזור ל…», due as written; no_show → «לברר היעדרות / ביטול», next working day.
  A corrected report refreshes or cancels the open task; a closed task is never reopened.
- **User אוסנת**: own PIN `USER_PIN_OSNAT`, operational scope (NO money, like דנה / גלית), assignable. Not on any
  privileged list. Until the variable is set she is not offered at sign-in (fail closed).

## Backend (`apps-script/Code.gs`)
- `LeadMeetings` + 7 appended columns: `reportOutcome, reportNotHeldReason, reportProposedDate, reportCompanion,
  reportNote, reportedAt, reportedBy`. The header row is completed on the first write.
- POST `reportLeadMeeting` (proxy secret; opId + expectedRevision, script lock). From the meeting's day on; not on a
  cancelled meeting. A reported meeting can no longer be moved or cancelled (`already_reported`).
- `getLeadMeetings` adds `canReport: true` and `report` per meeting. The browser shows nothing new until `canReport`
  arrives, so Node may go live before Apps Script. The therapists-app feed is unchanged.

## Security
Reporter = the signed session name, never a browser field. Every field validated server-side, over a cap is refused;
formula lead-ins and control characters dropped; rendered with `textContent`. Report text is never logged. No new
cross-app secret. A task failure never loses the report.

## Tests
`test/lead-meeting-report.test.js` (10) and `test/lead-meeting-report-browser.test.js` (3, Chromium 1280 / 360 px).
Roster pins updated. SW v59 → v60.

## Release
1. Railway → ezone-outpatient → Variables → `USER_PIN_OSNAT` (4–6 digits, different from every other PIN).
2. Merge → Railway deploys Node. 3. Then «Deploy Apps Script» with `expected_commit` = the merge SHA.
Rollback: revert; the appended columns stay and are ignored.
