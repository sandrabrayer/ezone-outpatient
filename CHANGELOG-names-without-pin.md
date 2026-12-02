# A name without a usable PIN is switched off — December 2, 2026

Sandra removed `USER_PIN_DANA` in Railway (Dana no longer works at E-ZONE) and
asked «למה דנה מופיעה?» — the name was still on the sign-in screen.

Draft PR. **Not merged, not deployed.** Node + browser only; no Apps Script change,
no sheet change.

## Before

The names on the sign-in screen came from a fixed list in the code. Removing a
person's PIN variable only made the PIN field refuse them:

- the name stayed on the sign-in screen;
- the name stayed in the «אחראי» / «משוייך ל» pickers;
- **an already open session kept working for up to 7 days.**

## Now — the Railway variable is the on/off switch

A name that signs in with a personal PIN (`USER_PIN_OREN`, `USER_PIN_DANA`,
`USER_PIN_ORTAL`, `USER_PIN_SHLOMIT`) is **on** only while its variable holds a
usable PIN (set, 4–6 digits, different from `APP_PIN` and from the others).
When it is not:

| | Behaviour |
| --- | --- |
| Sign-in screen | The name is not shown (`GET /api/users` lists only switched-on names). |
| Open sessions | Refused immediately (401) on every route, before any upstream call. |
| «אחראי» pickers (tasks, callbacks, continuation, lead form) | The name is not offered for new work. |
| Existing records | A lead / task already assigned to the name keeps showing it; nothing is rewritten. `updatedBy` history is untouched. |

- ורד signs in with the shared `APP_PIN` and is not affected by this rule.
- Setting the variable again switches the name back on — nothing was deleted.
- A payment controller whose variable is removed gets the ordinary 401, not a
  controller-shaped 403.
- If the browser cannot read the list of names, the pickers fall back to offering
  every name (never an empty picker).

## Not changed

- `SESSION_USERS`, `RETIRED_SESSION_USERS`, the money scopes and Apps Script
  (`CARE_ASSIGNEES_OK` still accepts the name, so existing tasks stay editable).
- דנה is not moved to the retired list: she is the only «operational» (no-money)
  user, and that scope is kept for whoever takes the role next. To bring the role
  back, set `USER_PIN_DANA` again — or ask for a rename to a role name.

## Files

- `server.js` — `userCanSignIn`; used by `GET /api/users`, `sessionAuthStatus` and `controllerGate`.
- `public/app.js` — `state.activeUsers`, `assigneeOffered`, `pruneAssigneeOptions`.
- `public/sw.js` — cache v47 → v48 (v47 is what production serves since `3a9a8a7`).

## Tests

- `test/names-without-pin.test.js` (new, 5): real server with דנה's variable removed
  and שלומית's set to a word — the sign-in list, a correctly signed old cookie refused
  on eight routes with zero upstream calls, no PIN signs the name in, switched-on names
  and retired names unchanged, the picker rule (incl. the «already assigned» and
  «list unknown» cases).
- Three test files now set the personal PINs they rely on, as production does:
  `catalog-admin-routes`, `retire-user-yarden`, `user-roster-personal-pins`.

## Release

Merge → Railway deploys. No Apps Script deploy, no variable to add.
Rollback: revert the merge.
