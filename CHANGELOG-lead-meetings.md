# Quick lead + meeting for a lead with WhatsApp (2026-12-13)

Sandra, 13/12/2026: make a new lead much easier to enter; add «קביעת פגישה» with a WhatsApp
message like the Dashboard's, with a menu of all the therapists; a message to the therapist and
to the patient with the right address and, if possible, the location. Her answers: required =
name + phone + treatment type; therapist numbers come from the therapists app; the meeting also
appears in the therapist's diary in the therapists app; addresses: אשר 17 רעננה, התרנגול 12
רמות השבים, פרדס משותף 65 רעננה.

## What is new

### Quick lead
- **«+ ליד»** in the top bar — opens the lead form from every tab (not only «לידים»).
- Required: **name, phone, treatment type** only. Notes stay visible. Everything else (contact
  person, סניף, בית מוצא, creation date, «משוייך ל») is folded under **«פרטים נוספים (לא חובה)»**;
  editing an existing lead opens it. «משוייך ל» defaults to the signed-in user, creation date to
  today. A required field hidden in the fold opens it instead of failing silently.
- Activating a patient still requires סניף (unchanged).

### Meeting for a lead («📅 קביעת פגישה» on the lead card)
- **Therapist menu** = the roster (`TherapistRates` names, the same list as «טיפול חד פעמי»).
- **Place** = one of three clinic locations, each with its address (shown under the field):
  רעננה אשר — אשר 17, רעננה · רמות השבים — התרנגול 12, רמות השבים · רעננה הפרדס — פרדס משותף 65, רעננה.
  Defaults to the lead's סניף when it is one of them.
- After saving: ready **WhatsApp** buttons (wa.me — Vered taps «שליחה»; nothing is sent
  automatically, as in the Dashboard):
  - **to the therapist** — their own chat (number from the therapists app); no number → WhatsApp asks;
  - **to the patient**, and **to the contact person** when the lead has one.
  Each message has the date (with the weekday), hour, place + address, a **Google Maps** link and a
  **Waze** link. The therapist gets the lead's name only (no phone, no clinical detail).
- The card then shows «📅 פגישה: …» with the same WhatsApp buttons, **«שינוי מועד»** (sends
  «עודכנה» messages) and **«ביטול פגישה»** (required reason; sends «בוטלה» messages).
- **Therapists app**: each meeting is mirrored into the therapist's diary (separate PR in
  `ezone-therapists`), as «פגישת היכרות» — informational, never reported for pay.

## Data / backend (`apps-script/Code.gs`)
- New sheet **`LeadMeetings`** (append-only headers): `id, leadId, leadName, phone, therapist,
  date, time, location, note, status, statusReason, payloadHash, revision, opLog, createdAt,
  createdBy, updatedAt, updatedBy`. Registered in the typed nightly backup (`lead-meetings-`).
- Actions (proxy secret only): `getLeadMeetings` (GET), `createLeadMeeting`, `updateLeadMeeting`,
  `cancelLeadMeeting` (POST). Not money actions — דנה (operational scope) may schedule.
- `getLeadMeetingsFeed` (GET, `ONE_TIME_SESSIONS_SECRET` — the existing therapists-app mirror
  channel): allowlisted fields `id, patientName, phone, therapist, date, time, location, status`,
  60 days back onward. The Node proxy refuses it from a browser.
- Rules: lead name/phone read from the `Leads` sheet (never the browser); create idempotent by the
  browser UUID (`id_conflict` on a different payload); update/cancel need `opId` +
  `expectedRevision`; LockService on every write; a therapist or a lead is busy for 60 minutes
  around another scheduled lead meeting or one-time session; a new slot or a move is also checked
  against the therapist's **real diary** in the therapists app (the existing
  `/feeds/out-one-time-busy`, fail-closed, never under the lock; a move excludes its own mirrored row).
- Therapist WhatsApp numbers: read-only `GET https://ezone-therapists.up.railway.app/feeds/out-therapist-contacts`
  with header `X-Therapist-Contacts-Secret` = Script Property **`OUT_THERAPIST_CONTACTS_SECRET`**
  (≥ 32 chars), cached 10 minutes. Only `05XXXXXXXX` numbers are kept. Unset / unreachable → `{}`
  and WhatsApp asks whom to send to; nothing else is affected.

## Security
- No money, price or clinical data in any new read, feed or message.
- Free text (`note`) neutralised against formula injection; every field validated server-side
  (roster therapist, real date, HH:MM, known location, note ≤ 300, reason 2–200).
- wa.me links: digits-only number, URL-encoded text; anchors `rel="noopener noreferrer"`; all
  values rendered with `textContent` (no HTML from data).
- Secrets live only in Script Properties / Railway variables; sent in a header, never a URL.

## Tests
- `test/lead-meetings.test.js` (7, Code.gs sandbox): schema/auth/backup, create, validation,
  conflicts across lead meetings + one-time sessions, update/cancel guards, feed, therapist phones,
  real-diary check.
- `test/lead-meeting-logic.test.js` (8): helpers (address parity with Code.gs, weekday, links,
  messages, nextFor, validation), markup guards, proxy refusal.
- `test/lead-meetings-browser.test.js` (2, Chromium 1280px + 360px): «+ ליד» from «היום» with only
  the three fields → meeting from the card (double click = one row) → three WhatsApp links with
  the right numbers and text → the card line; no horizontal scroll, no console errors.
- Updated for the folded form: `lead-save-browser`, `out-workflow-acceptance-browser`,
  `crm-activity-browser`, `name-picker-conflicts`, `lead-contact-person`; backup inventory
  (`test-support/recovery-scope.cjs`).

## Files
`apps-script/Code.gs`, `server.js`, `public/lead-meeting.js` (new), `public/app.js`,
`public/index.html`, `public/style.css`, `public/sw.js` (v56 → v57), tests above, docs.

## Deploy
1. Therapists app PR first (contacts feed + mirror + busy exclusion), then this PR.
2. Railway auto-deploys on merge; then the «Deploy Apps Script» workflow (Code.gs changed).
3. Script Property `OUT_THERAPIST_CONTACTS_SECRET` (outpatient) = Railway variable
   `OUT_THERAPIST_CONTACTS_SECRET` (therapists). Optional: without it the therapist button opens
   WhatsApp without a number.
