# Outpatient income for EZONE FINANCE — read-only totals feed (2026-12-17)

## Why
Sandra, 17.12.2026: EZONE FINANCE's «הכנסות» shows inpatient income from the Dashboard only. Outpatient
income must be in it too, so the profit or loss of each site includes its outpatients.

## What
- **`POST /api/finance-feed`** with body `{ "kind": "income" }` and `Authorization: Bearer <FINANCE_INCOME_SECRET>`.
  This is the same shape of contract EZONE FINANCE already uses for the house app and the staffing app.
  - Server to server only: no session and no cookie.
  - It has its **own** secret, Railway variable `FINANCE_INCOME_SECRET`, at least 32 characters. It must
    never be the PIN, the session key, `OUTPATIENT_PROXY_SECRET` or another app's credential.
  - Fail closed:
    - unset → `503 not_configured`, nothing read;
    - wrong or missing → `401`, nothing read;
    - any other body → `400`;
    - a second call while one runs → `429`.
  - The comparison is constant-time.
  - Upstream text never passes on (`502 upstream_unavailable`). One fixed log line, with no figures.
- **The figures are the «הכנסות חודשיות» tab's own.** `lib/finance-income.js` runs
  `public/monthly-revenue.js` `buildMonthlyRevenue`, the same module, fed the way `public/app.js` feeds it:
  - the sheet rows are normalized;
  - the billing anchor is derived from the latest paid base cycle;
  - the manual «סכום גבייה» overrides are applied.
  A test pins each ported line against `app.js`.
- **Totals only**, per month × location, from 2026-01 through next month, VAT-inclusive as stored:
  - `received`;
  - `billedUnpaid`, `projected` and `unbilledPast` (the three parts of «צפוי»);
  - `overdue`: the billed-and-unpaid part whose due date is before today, plus `unbilledPast`. It is a
    part of the open amounts, not an extra amount; Finance uses it for its overdue deduction;
  - `credits`.
  No patient name, id, phone, row or free text leaves the app. A client with no branch is under «ללא סניף».
- The route lives in `lib/finance-feed-route.js`. `server.js` only mounts it. It is the one new open
  `/api` route, listed on purpose in the open-routes test.

## Tests
- New `test/finance-income.test.js` (9 tests):
  - the same figures as `buildMonthlyRevenue`, with nothing personal in the answer;
  - `overdue` is the late part of the open amounts only;
  - the overrides and the derived anchor;
  - the months and bad input;
  - the ports still match `app.js`;
  - the route: the right secret, then wrong or missing or another secret (401 and no read), a strict body,
    upstream failure, and the route source.
- Updated: `test/session-who-when.test.js`, where the open-routes list gains `/api/finance-feed`.

## Deploy
- Node only. **No Code.gs change, so no Apps Script phase.** No sheet, column or Script Property.
- One Railway variable on *ezone-outpatient*: `FINANCE_INCOME_SECRET`. Use the same value in EZONE FINANCE
  as `OUTPATIENT_FEED_SECRET`. Until it is set, the route answers `not_configured`.
