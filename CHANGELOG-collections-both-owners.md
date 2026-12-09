# Collections are held by אורן AND ורד — December 3, 2026

Sandra, 03/12/2026: «אני רוצה שכרגע גבייה תהיה גם של אורן וגם של ורד».

Draft. **Not merged, not deployed.** Node + browser only — no Apps Script or sheet change.

## Before (since 01/12/2026, CHANGELOG-collections-roles-verification.md)

One holder of the collections role, אורן: every derived collection row in «היום» read
«אחראי: אורן», a new collection task defaulted to אורן whoever opened it, and a payment that
accounting flagged opened a task for אורן. Vered kept full access (record payments, renew,
price) — only the default owner changed.

## Now

| | Before | Now |
| --- | --- | --- |
| «אחראי» of a derived collection row in «היום» (late payment, balance due, one-time charge) | אורן | **אורן / ורד** |
| New «גבייה» task opened by אורן | אורן | אורן |
| New «גבייה» task opened by ורד | אורן | **ורד** |
| New «גבייה» task opened by anyone else | אורן | אורן |
| Task opened when accounting flags a payment | אורן | אורן (unchanged; ורד sees it — «היום» is the team page) |

- `lib/users.js`: `COLLECTIONS_OWNERS = ['אורן', 'ורד']` (frozen); `COLLECTIONS_OWNER` stays the first
  name — Code.gs `COLLECTIONS_OWNER` (the flagged-payment task) is unchanged and still parity-tested.
- `GET /api/me` adds `collectionsOwners` (empty for an unnamed session); `collectionsOwner` unchanged.
- The browser keeps no copy of either list.

Who may do what is unchanged: both already had full money access.

## Files

`lib/users.js`, `server.js`, `public/app.js`, `public/sw.js`, `docs/USER-GUIDE.he.md`,
`EZONE-ECOSYSTEM-STATUS.md`, `CHANGELOG.md`.

## Tests

`test/collections-roles-verification.test.js` (the role list, its holders assignable / current /
not controllers, the task default, the «היום» label), and the `/api/me` shape in
`money-scope`, `name-picker-conflicts`, `names-without-pin`.

## Release

Merge after approval; Railway deploys. No Apps Script deploy.
