# דנה's sign-in is closed (2026-12-26)

Sandra closed it on 2026-12-26: דנה no longer works at E-ZONE.

## What changed
- `lib/users.js`: דנה moved from `SESSION_USERS` to `RETIRED_SESSION_USERS`, and `USER_PIN_DANA` is no longer read.
  Her name is refused with any PIN (403, no cookie), and a 7-day session she still holds is refused on every route,
  even if the variable is left behind in Railway. There is nothing to change in Railway.
- She is not offered as «משוייך ל» or «אחראי» on a lead, a task, a continuation row or an offer.
- A record that already names her keeps showing her and still saves: `Code.gs` `CARE_ASSIGNEES_OK` is unchanged, and
  the task and offer pickers add her name only on such a record.
- `OPS_USERS` and the «היום» no-money list drop her. A retired name has no money scope anyway (fails closed).
- The therapist pay table is not touched: that דנה is a therapist, not this user.

## Files
`lib/users.js`, `lib/money-scope.js`, `server.js` (comment), `public/index.html`, `public/app.js`,
`public/package-pricing.js`, `public/my-day.js`, `public/sw.js` (v63 → v64). No Apps Script change.

## Tests
`test/retire-user-dana.test.js` (new). Tests that used her as the example of an operational user now use גלית, who has
the same view.
