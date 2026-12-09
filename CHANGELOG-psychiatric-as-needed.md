# «מעקב פסיכיאטרי לפי צורך» — December 2, 2026

Oren's email of 01/12/2026, point 2: as-needed psychiatric outpatients always show
«עצור טיפול»; she asked for a field for "מעקב פסיכיאטרי לפי צורך".

Draft. **Not merged, not deployed.** Browser only — no Apps Script, server or sheet change.

## What was found (read-only, 02/12/2026)

The «אופן חיוב» field with «תשלום לפי טיפול» (`billingMode = per_session`) already does what
is needed: no monthly cycle, no overdue banner, no stop row, no collection reminder. One
psychiatric-only patient already uses it. Two other active patients whose only service is
מעקב פסיכיאטרי (per-visit prices of ₪900 / ₪1,100) are still billed as monthly packages — one
of them has shown «עצור טיפול» since September. The one-click suggestion that exists for
per-session billing only covered פרטני-only clients **without** a price, so it never appeared
for them.

## Now

- A client whose **only** service is מעקב פסיכיאטרי, still billed as a package, is offered:
  - on the card: «מעקב פסיכיאטרי לפי צורך? לסמן כתשלום לפי טיפול»;
  - in «⚠️ חידושים ועצירות טיפול» (the stop list): «מעקב לפי צורך — תשלום לפי טיפול».
  Whatever its price or payment history; one click, never automatic; the existing save path
  (`setBillingMode` → the client save).
- A per-session client whose only service is מעקב פסיכיאטרי shows a second chip:
  «מעקב פסיכיאטרי לפי צורך».
- Any other combination (פרטני + מעקב, ליווי + מעקב…) is a real package and is never offered.
- The פרטני-only suggestion rule is unchanged.

## Not changed

Billing-mode values, labels of the «אופן חיוב» select, money rules, one-time sessions (each
as-needed visit is recorded there, as before), server and source code.

## Files

`public/app.js`, `public/sw.js` (v53, from live v52), `.github/workflows/test.yml`, `docs/USER-GUIDE.he.md`,
`CHANGELOG.md`.

## Tests

`test/psychiatric-as-needed-browser.test.js`: the suggestion rule (unit) and, in a real
browser (CI browser job), the overdue psychiatric card → one click from the stop list → saved as
`per_session` for that patient only, banner gone, «מעקב פסיכיאטרי לפי צורך» shown; the
mixed-service package client is never offered it.

## Release

Browser-only: merge after approval; Railway deploys. No Apps Script deploy.
