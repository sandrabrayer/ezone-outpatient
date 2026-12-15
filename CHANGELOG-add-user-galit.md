# New user גלית — operational, no money (2026-12-15)

Sandra, 15/12/2026: «יש לנו עובדת חדשה עם ורד שמה גלית … היא לא גובה כסף». גלית gets the same model as דנה:
her own personal PIN and the **operational** money scope.

## What changed

| Where | Change |
|---|---|
| `lib/users.js` | `גלית` appended to `SESSION_USERS` (so also to `ASSIGNEE_USERS` — she is not a controller); `PERSONAL_PIN_ENV['גלית'] = 'USER_PIN_GALIT'`. |
| `lib/money-scope.js` | `OPS_USERS = ['דנה', 'גלית']` → `scopeOf('גלית') === 'ops'`. |
| `apps-script/Code.gs` | `CARE_ASSIGNEES_OK` accepts `גלית` (care tasks / package offers can be assigned to her). No header change. |
| `public/index.html` | «משוייך ל» option גלית (pinned equal to `ASSIGNEE_USERS`). |
| `public/app.js`, `public/package-pricing.js` | Assignee pickers include גלית. |
| `public/my-day.js` | `NO_MONEY_USERS` mirrors `OPS_USERS` (no renewals / collection rows for her). |
| `public/sw.js` | v58 → **v59** (from the deployed branch's v58; the live `/sw.js` was not reachable from the build sandbox). |

## What she does NOT get (Node proxy, before any upstream call)

Every `MONEY_GET_ACTIONS` / `MONEY_POST_ACTIONS` call is 403 (`forbidden_money_action`); getData / save answers
are stripped of every money key; `therapist-pay.js` / `treatment-map.js` are 403; her writes carry
`moneyScope: 'ops'` so Code.gs keeps the stored money fields. Not in `CATALOG_ADMIN_USERS`,
`PRICE_OVERRIDE_USERS`, `OFFER_DELETE_USERS`, `CONTACT_VOID_USERS`, `COLLECTIONS_OWNERS` or the controllers.

## Fail-closed

Until `USER_PIN_GALIT` is set (4–6 digits, different from `APP_PIN` and every other personal PIN) she is not
offered on the sign-in screen or as an assignee, and her name is refused. Only the variable NAME is ever logged.

## Sandra's steps

1. Railway → ezone-outpatient → **Variables** → New variable `USER_PIN_GALIT` = her code (4–6 digits) → deploy.
2. After the merge: Node first, then the Apps Script release (Code.gs changed) — dispatched by the releasing agent.

## Tests

`test/add-user-galit.test.js` (new: roster, real-server PIN / scope / 403s / stripping, fail-closed, Code.gs
parity, client lists). Roster pins updated in `user-roster-personal-pins` and `names-without-pin`.
