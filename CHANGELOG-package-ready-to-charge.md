# Packages («בקשת חבילה»): ready to charge on arrival, one source of truth in both apps — December 3, 2026

Sandra, 03/12/2026: **decided — coordinators may see prices.** A package composed in
the therapists app must reach OUT ready to charge (OUT only charges; no pricing
round trip). Sales packages must be enterable in both apps and stay in sync — no
duplicates, one source of truth for price and status.

Draft PR. **Not merged, not deployed.** Apps Script (`Code.gs`) + Vered's pricing UI
(`public/package-pricing.js`). No change to `server.js` routes or secrets. No live
record was read or changed.

## Contract read (ezone-therapists, deployed `claude/inspiring-tesla-jipobw`)

`server.js` `/api/packages/*` + `server/packages.js`, unchanged here:

| Route | Upstream OUT action | Body / reply the therapists app uses |
| --- | --- | --- |
| `GET /api/packages/catalog` | `getPackageCatalogPublic` (catalog secret) | 9 item fields copied field by field |
| `POST /api/packages/requests` | `createPackageRequest` (request secret) | `{requestId, patientName, patientPhone, packageKey, months, catalogEpoch}` + server-owned `requesterKey`; reply `{requestId, status, duplicate}` |
| `GET /api/packages/requests` | `getPackageRequestStatus&requesterKey=` | items `{requestId, status, packageKey, months, createdAt}` |

The therapists app copies only known fields, so everything below is **additive and
backward compatible**: the deployed therapists app keeps working unchanged; it
simply does not show the new price fields until it is updated (see "Therapists app").

## OUT now

**1. Ready to charge on arrival.** `createPackageRequest` prices the request at the
catalog with the same `_pkgComputeQuote` Vered's approval uses and stores it as
`priced` (CRM: «מוכנה לשליחה») with `approvedTotalAgorot`, an `approvedSnapshot`
(`pricedBy: 'catalog'`, VAT split) and `approvedBy = 'catalog'`. Priced is still
**not paid**; no charge, payment or credit is created. Only a range row (Solo —
דיור) still arrives `pending`, because its monthly price is Vered's choice.
Vered's card shows «תומחר אוטומטית לפי הקטלוג — מוכן לחיוב» and keeps
«התאמת סכום» until the offer is sent: adjusting returns it to `pending` (catalog
approval cleared) and she approves her price as before.

**2. Prices visible to coordinators (additive fields).**
- Catalog items: `priceAgorot` (pack / flat total), `monthlyPriceAgorot`
  (per month), `priceMinAgorot` / `priceMaxAgorot` (range, monthly), `vatIncluded: true`.
- Submit reply and status items: `totalAgorot` — the approved price, `null`
  while pending. Status items also carry `createdFrom` (`manager` | `outpatient`).
- Still built field by field: snapshots, adjust log, op log, reasons, notes and
  phones never reach the feeds (allowlist test with injected values).

**3. One source of truth — no duplicates, either direction.** An OPEN offer
(`pending`/`priced`/`sent`/`awaiting_decision`, not expired by its validity) for the
**same patient** (same valid phone; with no phone on either side, the same name —
bidi marks and spaces ignored) and **exactly the same single catalog package and
months**:
- coordinator request → **joins** it: no new row; the request id is recorded in the
  appended `PackageRequests.linkedRequests` column (`[{requestId, requesterKey,
  payloadHash, at}]`); the reply is the existing offer (`duplicate: true, linked: true`)
  with its real stage and price; it appears in that coordinator's feed (also by
  their own id); a retry is idempotent, a changed payload under the same id is
  `request_id_conflict`.
- Vered's «הצעה חדשה» in OUT → refused `duplicate_open_offer` (with `existingId`),
  shown as «כבר קיימת הצעה פתוחה לאותו מטופל ולאותה חבילה…». A multi-line offer,
  two units, another package / patient, or after the open one is closed, deleted or
  expired → allowed.

Header: `PACKAGE_REQUEST_HEADERS` + `linkedRequests` (APPENDED, text). Nothing
reordered. SW v56 (v55 reserved for #211; live v54 on 2026-12-09).

## Therapists app — change needed (not made here)

The deployed therapists app keeps working, but to SHOW prices and the linked offer
it needs: `server/packages.js` `catalogView` / `submitView` / `statusView` to copy
the new fields (`priceAgorot`, `monthlyPriceAgorot`, `priceMinAgorot`,
`priceMaxAgorot`, `vatIncluded`, `totalAgorot`, `linked`, `createdFrom`) with integer
range checks; its "no price ever" tests and contract doc updated to the decision;
`public/package-request.js` to show the price on the package buttons and «מוכן
לחיוב — ₪…» on a priced request (not "paid"), and to follow the returned
`requestId` when the reply is `linked`; the WhatsApp text can stay as is. Browser
input rules stay: a browser may still never SEND a price (the forbidden-field
check remains correct). Status label `priced` → «מוכן לחיוב».

## Tests

`test/package-catalog.test.js` (deliberate contract updates + 7 new: ready to
charge, Vered re-price, linking and idempotent alias, both sync directions, name
match without phones, expired offers, monthly/range), `test/offers-crm.test.js`,
`test/offers-crm-browser.test.js` (real Chromium: the catalog-priced card, its chip
and «התאמת סכום»), `test/operational-recovery.test.js`.

## Release

Node first (Railway — only the static UI changes), then the explicit Apps Script
deploy (`Code.gs`). Rollback: revert; the appended column stays blank-tolerant.
