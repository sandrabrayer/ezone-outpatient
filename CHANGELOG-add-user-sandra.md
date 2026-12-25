# New user סנדרה — full access under her own name (2026-12-25)

Sandra, 25/12/2026: «תוסיף לי יוזר היום אני נכנסת כורד». The owner signed in as ורד, so everything she did was
recorded as ורד. She now has her own name and PIN, and loses nothing she could do as ורד.

## What changed

| Where | Change |
|---|---|
| `lib/users.js` | `סנדרה` appended to `SESSION_USERS`; `USER_PIN_SANDRA`; added to `CATALOG_ADMIN_USERS`, `PRICE_OVERRIDE_USERS`, `OFFER_DELETE_USERS`, `CONTACT_VOID_USERS`. Money scope is full (not in `OPS_USERS`). |
| `apps-script/Code.gs` | The fail-closed twins: `CONTACT_VOID_USERS`, `PACKAGE_DELETE_USERS`, `PACKAGE_PRICE_OVERRIDE_USERS`, `CARE_ASSIGNEES_OK`. No header change. |
| `public/index.html`, `app.js`, `package-pricing.js` | Assignee lists; the matching display rules (`OFFER_FORM_USERS` for the card's «הצעת מחיר»). |
| `public/style.css` | Sign-in names in two columns and a scrollable sign-in screen: an eighth name in one column pushed «כניסה» below a 720px-high window. |
| `public/sw.js` | v61 → **v62**. |

## Not changed

- ורד's sign-in, PIN and access. Collections owners stay אורן and ורד; payment verification stays אורטל / שלומית.
- Error texts still say «ורד בלבד»: they are shown to people who should turn to ורד. Error codes are stable keys.
- Records already saved as ורד are never rewritten.

## Fail-closed

Until `USER_PIN_SANDRA` is set (4–6 digits, different from `APP_PIN` and every personal PIN) her name is not offered
and is refused. Only the variable NAME is logged.

## Release

1. Railway → ezone-outpatient → **Variables** → `USER_PIN_SANDRA` → deploy (Sandra).
2. Merge → Node live → Deploy Apps Script. Until the Apps Script release, the source refuses her manual prices,
   offer delete/reset and contact void.

## Tests

`test/add-user-sandra.test.js` (new) and the roster / privilege pins in the existing suites.
