# «היום»: task tabs, late vs. not yet due, 7-day lookahead; «＋ ליד חדש» on top; «אינטייק פסיכיאטרי» as a meeting and a billed treatment (2026-12-13)

Sandra, 13/12/2026 (screenshots of «היום» and the new-lead form): add «אינטייק פסיכיאטרי»; the
new-lead button is not prominent enough — put it at the top; the red מסלול המשך banner is unclear;
«משימות ושיחות לביצוע» has so many rows that nothing is seen — sub-tabs by task type, new tasks on top,
late separated from what is not due yet, and a task should appear a few days before its date.
Follow-up the same day: «צריך את זה כפגישה וגם כטיפול לגבייה. צריך שבוע לא 3 ימים».

## What changed
- **«משימות לביצוע» drill-down** (click the card): sub-tabs **הכל · שיחות · פגישות · מסלול המשך · גבייה ·
  תוכניות והפעלה · טיפול חד פעמי · אחר** (only tabs with rows, each with its count), then three groups
  **באיחור** (red) · **להיום** (incl. a task with no date) · **בימים הקרובים** — never mixed; **newest first**
  inside each group (by creation time), then by date.
- **Lookahead**: a dated task is listed **a week (7 days)** before its date (`MyDay.TASK_LOOKAHEAD_DAYS`). Further
  out it is counted («ועוד N משימות עתידיות — יופיעו כאן שבוע לפני המועד שלהן», and in «פתוחות» on the
  card) but not listed anywhere (also not in «בהמשך השבוע»). It still suppresses the matching derived row,
  so nothing is duplicated.
- **«＋ ליד חדש»** moved from the bottom of the menu to the top, right under the logo, larger.
- **מסלול המשך banner** in plain words, amber instead of error red:
  «📋 מסלול המשך: N שינויים ממתינים ברשימת שיחות הצעת המשך הטיפול (לפי תאריך הכניסה לבית) — X שיחות
  חדשות לפתוח · Y מועדים להזזה · Z שיחות לסגירה. לחצו «עדכון משימות המשך» כדי שיופיעו במשימות לביצוע.»
- **«אינטייק פסיכיאטרי» as a treatment for billing** — in the lead form, plan pickers AND the charge picker
  («+ הוסף טיפול»), stored under the EXISTING priced billing key **«אינטייק»** (`PSYCH_INTAKE_KEY`; 2,300 ₪ in
  `BILLING_PRICES`, psychiatrist intake pay via `CLINICAL_TO_BILLING`, psychiatric in `patient-type.js`) and
  shown as «אינטייק פסיכיאטרי» at render time (`serviceLabel` / `servicesText`). No second, unpriced key; no
  price or pay table changed.
- **«אינטייק פסיכיאטרי» as a meeting** — «קביעת פגישה» has «סוג פגישה»: «פגישת היכרות (ללא חיוב)» (unchanged)
  or «אינטייק פסיכיאטרי — טיפול חד פעמי לגבייה». The latter explains the billing, then «המשך לקביעה וחיוב»
  opens the existing audited «טיפול חד פעמי» form prefilled (catalog `psychiatric_intake`, therapist, date, hour,
  place, note): the lead becomes a «תשלום לפי טיפול» patient once, ONE session + ONE 2,300 ₪ charge, the
  psychiatrist's diary in the therapists app (existing one-time mirror). After saving, the WhatsApp panel opens
  with «פגישת אינטייק פסיכיאטרי» messages (therapist, patient, contact person) and the address + Maps + Waze.
  Hidden for an operational session (a money action).

No backend / Apps Script change; the intake path reuses the existing one-time-session actions. SW v57 → v58.

## Tests
- `test/my-day.test.js` #18 (7-day lookahead incl. the exact boundary, tabs, time groups, newest first); fixture
  `t-later` moved within the lookahead.
- `test/today-tabs.test.js` (4): intake key/label/charge/price, meeting-type wiring, banner wording + colour,
  button position. `test/lead-meeting-logic.test.js`: intake message wording.
- `test/lead-intake-meeting-browser.test.js` (Chromium 1280 + 360): meeting form → prefilled one-time form →
  one conversion, one session, one 2,300 ₪ charge → WhatsApp panel with the intake wording and address.
- `test/today-tabs-browser.test.js` (Chromium 1280 + 360): button at the top, tabs + groups + 7-day lookahead +
  tab filter, intake checkbox (value «אינטייק», label «אינטייק פסיכיאטרי»), no horizontal scroll, no console errors.
- Updated: `continuation-milestones` (December milestone is now a future task), `read-only-boot-browser`
  (departed patient's task already due), `dual-diagnosis-plan-type` + `complementary-and-dual-therapist` (list end).
