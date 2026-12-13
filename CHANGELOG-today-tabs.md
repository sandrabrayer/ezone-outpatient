# «היום»: task tabs, late vs. not yet due, 3-day lookahead; «＋ ליד חדש» on top; «אינטייק פסיכיאטרי» (2026-12-13)

Sandra, 13/12/2026 (screenshots of «היום» and the new-lead form): add «אינטייק פסיכיאטרי»; the
new-lead button is not prominent enough — put it at the top; the red מסלול המשך banner is unclear;
«משימות ושיחות לביצוע» has so many rows that nothing is seen — sub-tabs by task type, new tasks on top,
late separated from what is not due yet, and a task should appear a few days before its date.

## What changed
- **«משימות לביצוע» drill-down** (click the card): sub-tabs **הכל · שיחות · פגישות · מסלול המשך · גבייה ·
  תוכניות והפעלה · טיפול חד פעמי · אחר** (only tabs with rows, each with its count), then three groups
  **באיחור** (red) · **להיום** (incl. a task with no date) · **בימים הקרובים** — never mixed; **newest first**
  inside each group (by creation time), then by date.
- **Lookahead**: a dated task is listed **3 days** before its date (`MyDay.TASK_LOOKAHEAD_DAYS`). Further out
  it is counted («ועוד N משימות עתידיות — יופיעו כאן 3 ימים לפני המועד שלהן», and in «פתוחות» on the
  card) but not listed anywhere (also not in «בהמשך השבוע»). It still suppresses the matching derived row,
  so nothing is duplicated.
- **«＋ ליד חדש»** moved from the bottom of the menu to the top, right under the logo, larger.
- **מסלול המשך banner** in plain words, amber instead of error red:
  «📋 מסלול המשך: N שינויים ממתינים ברשימת שיחות הצעת המשך הטיפול (לפי תאריך הכניסה לבית) — X שיחות
  חדשות לפתוח · Y מועדים להזזה · Z שיחות לסגירה. לחצו «עדכון משימות המשך» כדי שיופיעו במשימות לביצוע.»
- **«אינטייק פסיכיאטרי»** — a treatment type in every lead / plan picker (`PSYCH_INTAKE_LABEL`, appended to
  `SERVICE_TYPES`); psychiatric for the patient-type tabs (`patient-type.js PSYCHIATRIC_SERVICES`). Like
  «טיפול תחלואה כפולה» it is **not a charge type** (no plan price): a single intake is booked and charged
  through «+ טיפול חד פעמי» (catalog «אינטייק פסיכיאטרי»).

No backend / Apps Script change. No data written by any of this. SW v57 → v58.

## Tests
- `test/my-day.test.js` #18 (lookahead, tabs, time groups, newest first); fixture `t-later` moved within the
  lookahead.
- `test/today-tabs.test.js` (3): intake label/charge/patient type, banner wording + colour, button position.
- `test/today-tabs-browser.test.js` (Chromium 1280 + 360): button at the top, tabs + groups + lookahead +
  tab filter, intake checkbox, no horizontal scroll, no console errors.
- Updated: `continuation-milestones` (December milestone is now a future task), `read-only-boot-browser`
  (departed patient's task already due), `dual-diagnosis-plan-type` (list end + charge filter).
