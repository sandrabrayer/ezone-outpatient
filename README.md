# E-ZONE Outpatient Dashboard

> Latest read-only acceptance and return point: [2026-11-08](docs/crm/OUTPATIENT-READONLY-ACCEPTANCE-20261108.md).

> OP-03 candidate: [operational backup and recovery runbook](docs/operational-recovery.md).
> Uninstalled, default-disabled removed-leads header helper: [runbook](docs/removed-leads-header-correction.md).
> The older eight-table evidence below proves only that subset, not full recovery.
> The candidate is not deployed; Google round-trip/manual-tab review remain required.
> A phased [isolated Google drill](docs/google-operational-drill.md) is prepared;
> its checked-in runner refuses execution until a separate test project is pinned.

Hebrew/RTL dark-theme dashboard for managing outpatient therapy clients in Israel.
Node.js + Express backend, vanilla HTML/JS frontend, Google Sheets as the database
through an Apps Script Web App.

## Screens

Light theme since OP-CRM-4 (`CHANGELOG-crm-theme.md`): the Dashboard CRM's format (right-side menu on desktop, white
surfaces, red = exception / amber = waiting / green = done — always with a word) on this app's own sage/forest palette.
Tokens live in `public/style.css` `:root`; mobile keeps the top tab strip.

1. **«היום»** (tab id `dashboard`) – the CRM opening screen: summary
   cards, an urgent band and work lists by domain (leads/intros, plans to
   activate, renewals & collection, pending approvals, continuation), each row
   with one direct action; built by the pure `public/my-day.js`
   (`CHANGELOG-my-day.md`). Money lists are hidden for דנה (display rule). The
   old KPIs / breakdowns sit below in a collapsed «📊 מדדים ופילוחים» panel.
   CRM roadmap and handoff gaps: `docs/crm/OUTPATIENT-STAGE0.md`.
2. **Leads CRM** – kanban with 4 forward stages
   (`ליד חדש → שיחת היכרות → הסכם נחתם → מטופל פעיל`) plus a side-exit
   `לא רלוונטי` button per card. Moving to `מטופל פעיל` opens the activation
   modal (service type, location, sessions/week, price/session, start date).
3. **Clients (מטופלים)** – tabbed by service type; status `פעיל / הפסקה זמנית /
   סיים טיפול`. `סיים טיפול` captures exit date, grays out the card and — once
   the discharge has saved — opens the **credits / refunds** modal for the money
   owed back (see below; a failed or cancelled credit never undoes the
   discharge). `✕`
   deletes permanently. Each card shows the patient phone (the `phone` column,
   falling back to `treatmentContactPhone`, leading-zero recovered), and the
   edit modal edits it via the **טלפון מטופל** field.

## User guide (Hebrew)

The end-user guide for the office team lives in
[`docs/USER-GUIDE.he.md`](docs/USER-GUIDE.he.md) (Hebrew, rendered RTL on
GitHub). It covers login, daily operations, the working rules that prevent
edit conflicts, common problems and who to contact. It contains no
credentials by design — `test/user-guide.test.js` fails if anything
secret-looking is added to it.

## Access

- PIN screen on load. The PIN is configured server-side via the `APP_PIN`
  env var and verified by `POST /api/verify-pin`; a correct PIN mints a
  signed HttpOnly session cookie (`ezone_session`, 7 days, HMAC over
  `SESSION_SECRET`) that every data route requires — a missing/expired
  cookie answers 401 and the app returns to the PIN screen. A correct PIN
  grants full edit access. יציאה expires the cookie (`POST /api/logout`).
- **Price / pay constants are session-only.** `public/treatment-map.js` and `public/therapist-pay.js` are
  served only to a valid session (`no-store`), loaded by `app.js` after sign-in, dropped on logout and
  never cached by the service worker. They are still visible to anyone who signs in with the shared PIN.
  See `CHANGELOG-protect-price-constants.md`.
- **Money scope (OP-CRM-3A).** The server decides per session, from the signed cookie name only and
  fail-closed, whether money may flow: ורד / אורן `full`; דנה (and any unknown / retired name) `ops` — money
  `/api/sheets` actions answer 403, every other answer is deep-stripped of money keys (fresh, cached and stale),
  `therapist-pay.js` is refused, and `saveAll` carries `moneyScope` so Apps Script keeps the stored money fields
  on her saves. `GET /api/me` reports `moneyScope` for the UI. See `lib/money-scope.js`, `CHANGELOG-crm-money-scope.md`.
- The former "המשך כצופה בלבד" button was removed (2026-10-20): the PIN screen has only the PIN entry. A stale
  remembered viewer flag is ignored and cleared. The credential is the cookie, never a browser flag.
- Who/when: every Clients / Leads write stamps `updatedAt` (server time) and
  `updatedBy` (the `user` embedded in the signed cookie — only a name from
  `lib/users.js`; blank until the name picker ships in PR 2). See
  `CHANGELOG-session-who-when.md`.

## Stack

### Concurrent lead saves

`saveAll` preserves current lead rows missing from an older browser snapshot.
Intentional removal still uses `removeLead`; conversion still uses the accepted
client's `fromLead`. A stale snapshot cannot reintroduce an archived, absent lead
or a lead already linked to a saved client. Reconciliation sets `staleSave` so
the existing UI reloads server data. Normal edits do not read the removal archive.
See [the lead-save change notes](CHANGELOG-concurrent-leads.md) for validation,
release precautions and remaining limitations of full-sheet writes.

The proxy's 60-second `getData` cache is write-safe: a read that a write
overtook while in flight is re-read once (`X-Cache: MISS`) or answered uncached
(`X-Cache: BYPASS`) and never stored, so no tab reloads into a picture that
predates a save; the reload after a stale-save conflict asks for `?fresh=1`.
See [CHANGELOG-hotfix-stale-save.md](CHANGELOG-hotfix-stale-save.md).

`test/lead-save-browser.test.js` exercises the real UI, session/proxy/cache
server and Apps Script handlers with dummy Sheets. The `lead-save-browser`
CI job installs test-only browser tooling outside the application dependency
tree and sets `EZONE_REQUIRE_BROWSER_TESTS=1`; a missing browser fails that
job. Browser network access is restricted to the local test server. No Google
credentials or live data are used, and this is not a real-Google staging run.

### Components

- Backend: Node.js + Express (serves static frontend and proxies to Apps Script).
- Frontend: plain HTML/JS/CSS. No build step.
- Action feedback: every control that writes or reloads is wrapped in
  `Busy.withBusy(button, fn)` from `public/busy.js` — the pressed control is
  disabled, gets `aria-busy="true"` and a pure-CSS inline spinner in place of
  its label, a second click is dropped, and it is restored on success and on
  failure (`CHANGELOG-action-busy-spinner.md`). New write/reload buttons should
  use it rather than toggling `disabled` by hand.
- Database: Google Sheets via Apps Script Web App (`doGet` / `doPost`).

## Google Sheet setup

1. Create a new Google Sheet named **E-ZONE Outpatient**.
2. Bind the Apps Script project to it (`.clasp.json`) and publish
   [`apps-script/Code.gs`](apps-script/Code.gs) **only through the explicit
   release workflow** (*Actions → Deploy Apps Script*, dispatched with the
   approved merge SHA as `expected_commit` after the matching Node build is
   live; there is no push trigger). **Never paste `Code.gs` into the editor and
   never create a new deployment** — the existing deployment gets a new version
   and the `/exec` URL stays fixed. See [`DEPLOY.md`](DEPLOY.md).
3. The deployment is a Web app: **Execute as:** Me, **Who has access:** Anyone
   (the server-to-server secrets, not the URL, are the access control).
4. Tabs `Leads` and `Clients` are created automatically with correct headers on
   first call.

## Package catalog and pricing requests (draft)

A Vered-only quotation tool («תמחור חבילות») plus a price-free request flow for
the house managers in the therapists app. It never creates charges or payments.
Setup, secrets, the PDF mapping, open questions and the therapists contract:
[`docs/package-catalog.md`](docs/package-catalog.md),
[`docs/package-therapists-contract.md`](docs/package-therapists-contract.md).
**Release checklist (single source for secrets/config/alignment checks):**
[`docs/package-release-checklist.md`](docs/package-release-checklist.md). Not released.
Required variables (values never in git): `CATALOG_ADMIN_ASSERTION_SECRET` (Railway; no second code — Vered's signed-in name opens pricing) and the Script properties
`CATALOG_ADMIN_ASSERTION_SECRET`, `PACKAGE_CATALOG_SECRET`, `PACKAGE_REQUEST_SECRET`.

### Sheet schema (created automatically)

**Leads**: `id, name, phone, serviceType, location, note, stage,
sessionsPerWeek, pricePerSession, startDate, created`

**Clients**: `id, name, serviceType, location, sessionsPerWeek,
pricePerSession, startDate, status, exitDate, fromLead`

**Credits** (refunds owed to patients — money only, append-only column
contract): `id, clientId, clientName, creditType, allocationMonth,
calculatedAmount, amount, overrideReason, reason, approvedBy, decidedDate,
payoutDate, status, paidDate, method, notes, basis, createdAt, createdBy,
updatedAt, updatedBy`

## Source authentication (OP-01 released)

All source HTTP actions are now explicitly authorized before any source access.
Internal app actions require a dedicated server-held credential; cross-app
consumers keep their narrower keys. Missing configuration is never an anonymous
fallback. GET writes are disabled. Source readiness and the Node-first deploy
sequence are documented in [docs/source-auth-boundary.md](docs/source-auth-boundary.md).
This does not create individual role permissions or add Ortal to this app.

## Financial write integrity (OP-02)

Payment and charge upserts now refuse an unavailable script lock with `busy`
before Sheets access. Source auth remains required; retry uses the existing
row id. Released in #117 at Node `72c80686`, source @96. This is not a
transaction across client/charge/payment saves.

OP-02b1 was released in #118 at Node `fae46116`, SW v9, source still @96.
It corrects dependent refusal and financial save confirmation. Renewal recovery
was released in #120 at Node 535dc659, source @97, SW v11. The current candidate
extends shared durable recovery to additional-charge creation/initial payment
and persists treatment type/frequency already entered in the UI. See the
[extra-charge protocol and rollback limits](docs/extra-charge-journal.md),
[renewal protocol](docs/renewal-journal.md) and
[complete recovery program](docs/financial-recovery-design.md).
Other financial flows and the wider structure/logic/features/security/speed/control
audit remain open. Separate approval is required for every new release.

## Browser-tab favicon

Green «O» tab icon (`public/favicon.ico`, `favicon.svg`, `favicon-16x16.png`, `favicon-32x32.png`), served
by explicit public routes in `server.js` and linked from `index.html`. Where they live and how to replace them:
[`docs/favicons.md`](docs/favicons.md).

## Local development

```bash
npm install
export SHEETS_URL="https://script.google.com/macros/s/.../exec"
export APP_PIN="your-edit-pin"
export SESSION_SECRET="$(openssl rand -hex 32)"
# Use a separate test-only Apps Script project for local development.
# Configure the same OUTPATIENT_PROXY_SECRET in its Script Properties.
export OUTPATIENT_PROXY_SECRET="$(openssl rand -hex 32)"
npm start
# open http://localhost:3000
```

## Testing

```bash
npm install
npm test        # Node's built-in runner (node --test) — no external test deps
```

The suite (`test/**`) runs entirely offline: it **never calls the live Google
Apps Script backends or any other live app**. Server-route tests stub
`global.fetch` before requiring `server.js`; Apps Script (`apps-script/Code.gs`)
logic is mirrored in some older tests; source-auth/financial-integrity tests
execute the real source in a VM with fake Google services. No real secrets appear
in any test — dummy values only.

Coverage highlights: billing rules (`billing-status`, `charges`, `debt-status`),
renewal/credit alerts (`vered-alerts`), the shared-secret `getWinbackSource`
endpoint auth + projection (`winback-source`, caller mocked), and HTTP-level
route/auth behaviour including the `/api/verify-pin` gate, the session cookie
+ who/when stamping contract (`session-who-when`, run over the real `Code.gs`
in a vm sandbox) and fail-closed config (`server-routes`, `server-fail-closed`,
`session-fail-closed`).

CI (`.github/workflows/test.yml`) runs `npm ci && npm test` on every pull
request and every push to `claude/youthful-volta-laarnk`.

**Line endings.** `.gitattributes` pins `* text=auto eol=lf`, so the working
tree is LF on every OS. This matters because many tests read a source file
and match it with \n-anchored regexes: Git for Windows ships
`core.autocrlf=true` in its **system** config, and before this rule a fresh
Windows clone checked everything out as CRLF and produced **39 false test
failures** that CI on Ubuntu never saw. The committed blobs were always LF —
only the checkout was wrong. If you have an **older clone** made before this
rule landed, it still holds CRLF files until it re-checks-out: from a
**clean** tree run `git rm --cached -r . && git reset --hard` once.
`test/line-endings.test.js` fails loudly with that same instruction if a
checkout ever drifts back.

## Deploy to Railway

- The repo contains `Procfile` and `railway.json` (Nixpacks).
- Set the environment variables `SHEETS_URL`, `APP_PIN`, `SESSION_SECRET` and `OUTPATIENT_PROXY_SECRET`
  on the Railway service. `APP_PIN` is the edit-mode PIN, checked server-side
  — if unset, `/api/verify-pin` rejects every attempt. `SESSION_SECRET` is
  the HMAC key for the session cookie (any long random string, e.g.
  `openssl rand -hex 32`) — if unset the server is **fail-closed**: a correct
  PIN answers 500 and every data route 401 until it is configured. Railway
  variables apply only to deployments started after saving.
- The app listens on `process.env.PORT`.
- Deploy as a single service — one URL only.

## API (frontend → backend, relative only)

**Server to server (no session):** `POST /api/finance-feed` — EZONE FINANCE reads outpatient income totals
per month × branch (`{kind:'income'}`, Bearer `FINANCE_INCOME_SECRET`, fail closed, no patient data).
See `CHANGELOG-finance-income-feed.md`.

- `POST /api/verify-pin` with `{ pin, user? }` → `{ ok: true }` + the
  `ezone_session` cookie on match (`user` is stored in the cookie only if it
  is one of `lib/users.js` `SESSION_USERS`), `401` on mismatch, `429` after 10
  attempts in 15 minutes from the same IP, `500` if `SESSION_SECRET` is unset.
  **ONE screen (2026-10-20):** the sign-in page shows the names next to the PIN field and posts `{pin, user}` once. The old **two-step** flow below remains as a server-side capability / client fallback: `{pin}` → `{ ok, stage: 'name_required' }` and a 10-minute name-less session that only reaches
  `/api/users` + `/api/me`; `{pin, user}` with an allow-listed name → `{ ok, stage: 'named' }` and the 7-day session;
  an unknown / retired name → `403 user_not_allowed`, no cookie. Every other route requires a named session.
- `GET /api/me` → `{ ok, user }` — the name in this session's cookie (`''`
  for a user-less cookie). Session-gated. The client reads it after the PIN:
  an empty `user` opens the **name picker** (one button per name, no free
  text), which re-posts `/api/verify-pin` with `{ pin, user }` so the cookie
  is re-issued with the name inside (same 7-day TTL). The header then shows
  `מחובר/ת כ: <name> · החלף`; החלף = logout → PIN → picker.
- `GET /api/users` → `{ ok, users }` — the sign-in screen's name list (`lib/users.js`
  `SESSION_USERS`, the only names `/api/verify-pin` accepts). **PUBLIC, `no-store`, names only** (needed before any session exists): staff first names are visible to anyone who opens the page — accepted trade-off of the one-screen sign-in.
  **The users are listed in `lib/users.js` `SESSION_USERS`** (ירדן, שירן, יעל and, since 2026-12-26, דנה are retired and refused — `CHANGELOG-retire-user-dana.md`) — one flat allow-list of names,
  **not** a role table: every name on it has exactly the same permissions,
  and editor vs. viewer is decided by which PIN button was used, never by
  which name was picked. The same list is pinned by test to the leads
  **משוייך ל** (`assignedTo`) `<select>` in `public/index.html`, so the
  login names and the assignment dropdown can never drift. **To add or
  rename a user, edit `lib/users.js` and `public/index.html` together** —
  there is no Script Property or sheet tab to touch, and no other
  copy of the list anywhere (the client fetches it from this endpoint).
  **Personal PINs (2026-10-26):** ורד signs in with the shared `APP_PIN` (unchanged); every other name has its own PIN in the
  Railway variables `USER_PIN_OREN`, `USER_PIN_GALIT` and so on (4–6 digits; `USER_PIN_DANA` is no longer read, distinct from `APP_PIN` and from each other). A name's PIN is the ONLY
  code that signs in as that name — `APP_PIN` does not sign in as אורן or דנה. **Payment controllers (2026-12-01):** אורטל / שלומית sign in the
  same way with `USER_PIN_ORTAL` / `USER_PIN_SHLOMIT`; their session is an allow-list (`lib/money-scope.js` `CONTROLLER_*`) that reaches only
  «אימות תשלומים» — see `CHANGELOG-collections-roles-verification.md`. **גלית (2026-12-15):** `USER_PIN_GALIT`, operational
  money scope like דנה — `CHANGELOG-add-user-galit.md`. **The variable is the on/off switch (2026-12-02):** a personal-PIN name
  without a usable PIN is not offered on the sign-in screen or as an assignee and holds no session — `CHANGELOG-names-without-pin.md`. Unset / invalid / duplicate → that name cannot sign in
  (fail-closed; only the variable name is logged). The name-less PIN stage accepts any configured PIN; the named login checks that name's PIN.
- `POST /api/logout` → expires the cookie. Open.
- `GET /api/sheets` → `{ ok, leads, clients, dataVersion }`. Session-gated.
- `POST /api/sheets` with `{ leads, clients }` → saves everything.
  Session-gated; the proxy **always** sets `body.user` from the cookie before
  forwarding, so `updatedBy` can never be client-supplied. **Conflict
  refusal:** a row whose echoed `updatedAt` differs from the sheet's (someone
  saved it after this tab loaded it) AND whose content changed is refused —
  the sheet row is kept and listed in the additive response field
  `conflicts: [{ id, name, sheetUpdatedAt, sheetUpdatedBy, changed }]`
  (absent when none). The client shows a banner and reloads; it never retries.
- `GET /api/continuation-roster` — session-gated, **read only** (R6, 2026-11-07, `CHANGELOG-read-only-boot.md`):
  never writes, on a cache hit, miss or `?fresh=1`. The milestone contact tasks
  (`cont::<ref>::<entryDate>::m1|m2|m3`, +1/+2/+3 calendar months from the entry date, 14 days ahead —
  `CHANGELOG-continuation-milestones.md`) are opened / moved / closed ONLY by `POST /api/continuation-sync`
  (explicit «🔄 עדכון משימות המשך» or a terminal status save; signed-in session + JSON; idempotent, safe to retry),
  which sends the Apps Script action `syncContinuationMilestones` the roster Node fetched itself; a browser cannot
  call that action (`/api/sheets` refuses it). `GET /api/continuation-sync/preview` is the read-only dry run
  (`previewContinuationMilestones`) behind «N שינויים ממתינים». Opening, navigating and refreshing the app performs
  no source write; a failed read shows «מידע לא זמין», never an empty list.
- `GET /api/offers` — session-gated, full money scope only (דנה → 403): PRICE-FREE package-offer summaries
  (id, CRM status, patient, attached lead/client, follow-up, validity, owner) for the cards, «היום» and
  «מסלול המשך». Full offers with amounts stay behind `/api/catalog-admin/rpc` (`createRequest`, `setStatus`
  ops added — `CHANGELOG-offers-crm.md`, `CHANGELOG-offer-whatsapp.md`). 2026-11-04: `deleteRequest` /
  `resetRequest` ops (ורד only — 403 `offer_delete_vered_only` for anyone else, re-checked at the source), a
  third target type `roster` (Dashboard admitted patient, stable ref), and soft-deleted offers filtered from the
  feed; clients carry an append-only `billingMode` (`package` | `per_session`, a money key) —
  `CHANGELOG-crm-followup-2.md`.
- CRM (OP-CRM-3B) adds **no route**: `getTasks` / `getActivity` (reads) and `createTask` / `completeTask` /
  `deferTask` / `reassignTask` / `withdrawTask` / `logContact` (writes) are Apps Script actions reached through
  the two session-gated `/api/sheets` calls; the proxy's `body.user` is the actor and its `moneyScope` hides money
  tasks from an operational session. Writes are idempotent by a browser `submissionId`. See `CHANGELOG-crm-tasks-activity.md`.
  2026-11-21: `voidContact` («ביטול תיעוד») joins them — ורד only (403 `contact_void_vered_only` from the signed
  session, re-checked at the source); `logContact` stores the record's kind (`out` / `in` / `note`) in
  `detailsJson`. See `CHANGELOG-crm-dashboard-parity.md`.
- The credits ledger adds **no route**: `getCredits` (read) and `saveCredit`
  (write) are Apps Script actions the client reaches through the two
  session-gated `/api/sheets` calls above. On `saveCredit` the proxy's
  `body.user` overwrite is what stamps `createdBy`/`updatedBy`.
- Every route above except `/api/verify-pin` and `/api/logout` answers
  `401 { ok:false, error:'unauthorized' }` without a valid cookie (or
  `session_not_configured` when `SESSION_SECRET` is unset).

### Cross-app read endpoints (shared-secret, read-only)

- `getHandoffStatus` (`HANDOFF_STATUS_SECRET`, OP-CRM-2 / G2): `?outpatientIds=a,b` and/or
  `?dashboardPatientIds=…` → `{ results:[{ outpatientId, entity, dashboardPatientId, state, stateDate,
  assignedTo, nextAction, nextActionDate, lastActionDate, updatedAt }] }`. Exact ids only, no money /
  clinical / phone. See `CHANGELOG-crm-handoff-status.md`.

- `GET /api/sheets?action=getWinbackSource&secret=<WINBACK_SECRET>` → lost
  leads + discharged clients for the win-back call list. No billing data.
- `GET /api/sheets?action=getDebtStatus&secret=<DEBT_STATUS_SECRET>` →
  `{ ok, clients:[{ clientId, name, phone, debtStatus, amountOwed }] }` for the
  E-Zone Therapists intake gate. `phone` is the canonical patient phone (the
  first canonical `/^0\d{9}$/` value of the `phone` column, then
  `treatmentContactPhone`, leading-zero recovered; `''` when neither is valid)
  — the SAME value `getTreatmentPlans` emits for the client. Every
  client is returned with a tri-state `debtStatus` (`debt` / `clear` /
  `unknown`) — never-fail-open: a client with no payment rows is `unknown`, not
  silently "clear", so the consumer can flag it for manual resolution. Each
  secret is a required Apps Script Script Property — unset/empty/wrong
  values reject the action before data access. The Node proxy forwards `?secret=` automatically. See
  `CHANGELOG-debt-status-endpoint.md`.
- `GET /api/sheets?action=getTreatmentPlans&secret=<TREATMENT_PLANS_SECRET>` →
  `{ ok, clients:[{ clientId, name, phone, phoneIssue, serviceType, sessions,
  status, startDate, exitDate, renewalDate, plannedExitDate,
  monthQuota, monthUsed, monthRemaining, makeupSessions }] }`
  (the last four — 2026-11-05 — are session COUNTS for this calendar month: the plan's
  monthly quota with `_units` honoured (שבוע ×4, שבועיים ×2, חודש ×1), «happened» rows in `SessionLog`, remaining ≥ 0 or
  `null` when the plan has no countable frequency, and `Clients.creditsOwed` as a count;
  never an amount — see `CHANGELOG-plan-session-counters.md`)
  for the E-Zone Therapists "מטופלי חוץ — תוכנית טיפול" tab. `phone` is the
  canonical patient phone and the cross-app join key: the first value of the
  `phone` column, then `treatmentContactPhone`, that normalizes (separators
  stripped, `+972`/`972` → `0`, lost leading zero restored) to exactly
  `/^0\d{9}$/`. `payerPhone` is never used, and a value is never guessed. When
  neither column is valid, `phone` is `''` and `phoneIssue` says why
  (`'missing'` / `'invalid'`; `''` when phone is set), so the consumer can
  explain the patient instead of dropping them. Patient cards show the same
  verdict as an amber «חסר טלפון» / «טלפון לא תקין» chip. See
  `CHANGELOG-treatment-plans-phone-issue.md`. `sessions` is `sessionsPerWeek`;
  `renewalDate` is the package-end/renewal date (the SAME value the גבייה הבאה
  chip shows: stored `nextBillingDate`, else anchor + 1 month; `'yyyy-MM-dd'`
  or `''`), date only. `plannedExitDate` is the planned discharge date
  (`'yyyy-MM-dd'`) of an ACTIVE client — set in the edit-client modal
  («תאריך סיום מתוכנן», append-only Clients column) — and `''` when none,
  invalid or not active (see `CHANGELOG-planned-exit-date.md`). A minimal,
  read-only projection — no `payerName`/`payerPhone`/`paymentLink`/prices/
  bundles. Auth mirrors the above: required `TREATMENT_PLANS_SECRET` Script
  Property (separate from `DEBT_STATUS_SECRET` so the two rotate
  independently); if unset the action is rejected. The Node proxy forwards
  `?secret=` automatically. See `CHANGELOG-treatment-plans-endpoint.md`.

### Stop-treatment flags (inbound, fail-closed write)

- `POST /exec { action:'flagStop', secret:<STOP_FLAG_SECRET>, phone, name, reportedBy?, note? }`
  — the E-Zone Therapists app flags a patient who appears to have stopped
  treatment. **Fail-closed:** `STOP_FLAG_SECRET` (Apps Script Script Property)
  must exist and match, else rejected. Posts directly to Apps Script `/exec`
  (no `server.js` change). The phone is normalized to canonical and matched to a
  client by phone + name; one `pending` row is appended to the `StopFlags` tab.
  **Clients is never modified** — flags are surfaced to Vered on the dashboard
  ("⏳ המתנה לאישור הפסקה") and resolved only when she manually discharges.
  `getStopFlags` / `resolveStopFlag(id)` are internal (via the Node proxy). See
  `CHANGELOG-stop-flag-receiver.md`. **Requires an Apps Script redeploy.**
- `POST /exec { action:'resolveStopFlag', secret:<STOP_FLAG_SECRET>, phone }`
  — the E-Zone Therapists app clears a flag it previously raised (patient
  resumed). **Fail-closed**, reusing the **same** `STOP_FLAG_SECRET` as
  `flagStop`. Matches `StopFlags` rows by **canonical phone alone (no `Clients`
  join)** — so it also clears orphaned flags whose `clientId` is blank — and
  marks every still-pending match `resolved`. Returns `{ ok:true, resolved:N }`
  (N=0 = no match, still ok); idempotent on retry. `doPost` routes by the
  presence of a `secret`, so the internal id-based `resolveStopFlag(id)` above is
  unchanged. See `CHANGELOG-resolve-stop-flag-receiver.md`. **Requires an Apps
  Script redeploy.**
- `POST /exec { action:'setClinicalType', secret:<CLINICAL_TYPE_SECRET>, phone, clinicalTreatmentType }`
  — the E-Zone Therapists app sets a patient's clinical treatment type on the
  outpatient client. **Fail-closed:** `CLINICAL_TYPE_SECRET` (Apps Script Script
  Property) must exist and match, else rejected. Posts directly to Apps Script
  `/exec` (no `server.js` change). The phone is normalized to canonical and
  matched to a client by phone. **Never fail-open, never guess:** a single match
  sets `clinicalTreatmentType` and derives + overwrites `serviceType` through the
  same `_clinicalToBilling` map used on save (`{ ok:true, matched:1 }`); no match
  → `{ ok:false, reason:'no_match' }`, multiple → `{ ok:false,
  reason:'multi_match' }`, an unknown clinical type → `{ ok:false,
  reason:'unknown_type' }` — all three **write nothing**. Only the two fields
  change on the matched row; every other cell is preserved. See
  `CHANGELOG-set-clinical-type.md`. **Requires an Apps Script redeploy.**
- **Lead meetings (פגישה לליד, 2026-12-13)** — `GET /exec?action=getLeadMeetingsFeed&secret=<ONE_TIME_SESSIONS_SECRET>`
  is the therapists app's mirror feed (allowlisted, no money; the Node proxy refuses it from a browser).
  Internal actions: `getLeadMeetings` / `createLeadMeeting` / `updateLeadMeeting` / `cancelLeadMeeting` /
  `reportLeadMeeting` (2026-12-22, `CHANGELOG-lead-meeting-report.md`; **אוסנת** signs in with `USER_PIN_OSNAT`, operational scope).
  **סנדרה** (2026-12-25, owner) signs in with `USER_PIN_SANDRA`: full scope, same privileges as ורד.
  Therapist WhatsApp numbers are read from the therapists app (`OUT_THERAPIST_CONTACTS_SECRET`, optional).
  See `CHANGELOG-lead-meetings.md`.
- **One-time sessions (טיפול חד פעמי, 2026-11-11)** — `GET /exec?action=getOneTimeSessionsFeed&secret=<ONE_TIME_SESSIONS_SECRET>`
  is the therapists app's **price-free** schedule feed (fail-closed, ≥ 32-char secret; the
  Node proxy refuses it from a browser). The outcome comes back through
  `recordSessionOutcome` with `oneTimeSessionId` (below). Internal actions:
  `createOneTimeSession` / `updateOneTimeSession` / `cancelOneTimeSession` /
  `markOneTimeSession` / `getOneTimeSessions` / `getOneTimeServices`. See
  `docs/one-time-session-therapists-contract.md` and `CHANGELOG-one-time-session.md`.
- `POST /exec { action:'recordSessionOutcome', secret:<SESSION_OUTCOME_SECRET>,
  sessionId, phone, therapist, clinicalTreatmentType, date, outcome }`
  — the E-Zone Therapists app reports a session outcome; the receiver computes the
  **therapist pay** + **client session value** and logs one reconciliation row to
  the `SessionLog` tab, **upserted by `sessionId`** (a corrected outcome re-sent
  with the same id overwrites the row and recomputes pay — never a duplicate,
  never stale pay). **Fail-closed:** `SESSION_OUTCOME_SECRET` (Apps Script Script
  Property) must exist and match. `outcome ∈ happened | therapist_cancelled |
  patient_no_show | patient_cancelled_notice` (any other rejects). Pay:
  `happened`/`patient_no_show` → therapist showed up, **paid**;
  `therapist_cancelled` / `patient_cancelled_notice` → **0**; `קבוצה` (group)
  → **0** pay and **0** value. `sessionStatus`: `consumed` / `credited` /
  `forfeited`. **The 24-hour rule (2026-11-16):** the patient cancelled with 24
  hours' notice or more → `patient_cancelled_notice` (not charged, **+1 credit**,
  no pay); no notice / less than 24 hours → `patient_no_show` (charged, no
  credit, therapist paid); the therapist cancelled → `therapist_cancelled`
  (**+1 credit**, no pay). Which one happened is the therapist's report,
  approved by the coordinator in the therapists app — never inferred from
  timestamps here. See `CHANGELOG-session-notice-outcome.md`. `ליווי יומי בקהילה` with no frequency in the event stores
  `clientSessionValue` **null** (flagged, never guessed). An unknown clinical type
  or unknown outcome **writes nothing**; the log is keyed by session so it always
  writes regardless of client match (`matchStatus` = matched/no_match/multi_match).
  **Clients is never modified.** Posts directly to Apps Script `/exec` (no
  `server.js` change). This is the **receiver + compute only** — no therapists-side
  sender. See `CHANGELOG-session-outcome.md`. **Requires an Apps Script redeploy.**
- `POST /exec { action:'sendPayrollReport', secret:<PAYROLL_SEND_SECRET>, month:'YYYY-MM', actorName }`
  — the E-Zone Therapists app calls this when the coordinator presses **«שליחה למורן»**
  (2026-11-19). Builds the month's therapist-payout report from SessionLog — the
  **same** summary and CSV as «תשלומי מטפלים» → «ייצוא לאקסל» (parity-tested) —
  emails it with the CSV attached to the Script Property **`PAYROLL_REPORT_EMAIL`**,
  then stamps `forwardedToPayroll` on exactly the reported rows (a second press sends
  only late rows, as הפרשים; an empty report is `nothing_to_send`). **Fail-closed** on
  a **dedicated** `PAYROLL_SEND_SECRET` (≥ 32 chars, same value on both Apps Scripts;
  never the proxy key). Replies with counts only. See `CHANGELOG-payroll-email.md`.
- `POST /exec { action:'deactivateClient', secret:<DEACTIVATE_CLIENT_SECRET>, phone }`
  — the E-Zone Therapists app calls this when a patient is **deleted there**, so
  the patient stops appearing in outpatient's roster (the therapists roster unions
  `getTreatmentPlans` / `getDebtStatus` as base sources). **Fail-closed** on a
  **dedicated, new** `DEACTIVATE_CLIENT_SECRET` (its own secret, **not** reused
  from `STOP_FLAG_SECRET` — least authority; provision the **same value** on both
  Apps Scripts). **Deactivate, not hard-delete** (reversible; row + billing/
  session history kept): every Client matching the **canonical phone**
  (`_recoverPhone`, leading-zero recovered, across `phone`/`treatmentContactPhone`/
  `payerPhone`) has its `status` set to **`לא פעיל`**, which both projections now
  exclude — so the patient leaves the roster union. `סיים טיפול` (Vered's manual
  discharge) is **distinct** and stays in `getDebtStatus` (debt survives
  discharge). **Orphan-safe:** no match → `{ ok:true, deactivated:0 }` (never a
  crash; the sender's local delete still proceeds). Returns `{ ok:true,
  deactivated:N }`; idempotent. Posts directly to Apps Script `/exec` (no
  `server.js` / Railway change). Pairs with ezone-therapists PR #24's
  delete-propagation sender. See `CHANGELOG-deactivate-client.md`. **Requires an
  Apps Script redeploy.**

### Deploy verification (public)

- `GET /api/version` → `{ commit, builtAt }` — the deployed git SHA
  (`RAILWAY_GIT_COMMIT_SHA`, `null` if unset/malformed) and process start
  time. `Cache-Control: no-store`; exposes nothing else.

### Debug endpoints (session-gated)

- `GET /api/debug/env` – confirms `SHEETS_URL` is configured (no secret leak).
- `GET /api/debug/routes` – lists mounted routes.
- `GET /api/debug/last-load` – status of the most recent Sheets load.

## Additional-treatment charges (orphan cleanup)

- `ClientCharges` rows are keyed by `clientId`. Deleting a patient now also
  deletes their charge rows: the dashboard `✕` flow calls the internal
  `POST { action:'removeChargesForClient', clientId }` action
  (`_removeChargesForClient`, idempotent, logs each removed row). A display-time
  guard `excludeOrphanCharges(charges, clients)` (in `public/charges-logic.js`,
  mirrored inline in `public/app.js`) additionally hides any charge whose
  `clientId` no longer matches a live patient, so pre-existing orphans never
  surface. See `CHANGELOG-orphan-charges-cleanup.md`. **Requires an Apps Script
  redeploy.**

## Phone numbers

- **Canonical form:** leading-zero, no separators (e.g. `0501234567`).
  Entry is normalized (strip separators; `+972`/`972`/`00972` → leading `0`)
  then validated; invalid numbers are rejected with a Hebrew message and never
  stored. Mobile-strict (exactly 10 digits) applies to `phone` and
  `treatmentContactPhone` (the cross-app matching key); `payerPhone` also
  accepts a 9-digit Israeli landline.
- **WhatsApp:** the 972 international form is produced only at wa.me link-build
  time (`phoneToWa`), so links keep working while storage stays canonical.
- **Sheets leading-zero fix:** phone columns are forced to plain-text (`@`)
  format on write, and already-corrupted rows are recovered on read
  (`_recoverPhone`) so consumers including E-Zone Therapists get healed numbers.
  No bulk migration — rows heal on read and persist canonical on next save.
  See `CHANGELOG-phone-normalization.md`. **Requires an Apps Script redeploy.**

## Notes / lessons baked in

- Frontend only uses **relative** `/api/sheets` URLs — no hardcoded domain.
- Stage values are stored in **Hebrew** in Sheets and translated to English IDs
  on load; saves translate back. See `heToId` / `idToHe` in `public/app.js`.
- Dates coming from Sheets have their `T…Z` suffix stripped before display.
- `public/index.html` cache-busts `app.js` with `?v=<Date.now()>` on every load.
- Submit buttons are disabled on click and re-enabled on failure.
- On load failure, the user sees a toast — **no silent empty fallback**.
- Apps Script `doPost` parses `e.postData.contents` as JSON and `doGet` accepts
  the same payload as a query param fallback.
- `public/treatment-map.js` is the hardcoded **clinical → billing** vocabulary
  map + price table (incl. VAT): `clinicalToBilling()` and `billingPrice()`. Not
  yet wired into the save flow, form, or `getTreatmentPlans`. Prices: individual
  + variants ₪500, מעקב פסיכיאטרי ₪1,100, אינטייק ₪2,300, ליווי יומי בקהילה by
  monthly frequency (3×→₪15,000 / 5×→₪18,000), **קבוצה ₪0 (intentionally free —
  a decided price, not `null`)**, **טיפול משפחתי ₪600**. `PRICE_FLAG_PER_CLIENT`
  (`null`) stays reserved for any still-undecided type (none today);
  **טיפול משלים ₪500** (2026-11-11). See `CHANGELOG-clinical-billing-map.md`,
  `CHANGELOG-complementary-clinical-type.md`.
- `_readAll`/`_writeAll` map sheet columns **by position**, and `_ensureSheet`
  does not migrate data — so a column can never be dropped from the middle of
  `CLIENTS_HEADERS` without shifting everything after it. The removed אחראי
  fields (`responsiblePerson`, `serviceScope`) are therefore **kept as reserved,
  unread slots** rather than deleted. See `CHANGELOG-remove-responsible-person.md`.
- `public/therapist-pay.js` is the hardcoded **therapist pay table** (what
  E-ZONE pays per session): `therapistPay(name, treatmentType?)`. Rates are
  **pre-VAT** — VAT is added at payment time via the separate `withVat()` helper,
  never inside `therapistPay`. See `CHANGELOG-therapist-pay-table.md`.
- `public/therapist-payout.js` is the monthly payout summary:
  `monthlyPayoutSummary(sessionLogRows, 'YYYY-MM')` groups `SessionLog` rows per
  therapist, sums the pay for paying outcomes (`happened` + `patient_no_show`)
  into a pre-VAT total, derives the +VAT total via `withVat`, and reports the
  excluded `therapist_cancelled` count, the `patient_cancelled_notice` count
  (`patientNoticeCount` — advance cancellation by the patient, pay 0) plus a
  per-session breakdown (shown with «התקיים / לא התקיים», the reason and the
  patient-account effect from `public/session-outcome.js`). It is
  **forwarding-aware**: rows stamped `forwardedToPayroll` are excluded forever,
  and a session logged late for an already-forwarded month surfaces under
  `differences` (**הפרשים**). It feeds the **תשלומי מטפלים** tab (via the open
  `getSessionLog` read action). See `CHANGELOG-therapist-payout-view.md`.
- The **תשלומי מטפלים** tab is a full payout workflow for מורן:
  **(1) Correct** — fix a logged outcome or add a missing session via the
  internal `correctSessionOutcome` action, which runs the **same
  `_recordSessionOutcome` rules engine** (recomputes pay + reverses credit by
  `sessionId`; no raw-amount override). **(2) Excel export** —
  `public/payout-export.js` (`PayoutExport.buildPayoutCsv`) builds a UTF-8-BOM
  CSV (per-therapist totals + a הפרשים section) for חשבת שכר. **(3) Mark-forwarded**
  — `markForwarded` / `_markForwarded` stamps a therapist's month
  (`forwardedToPayroll = 'YYYY-MM'`, the append-only `SessionLog` column) so those
  sessions never reappear; per-therapist independent. See
  `CHANGELOG-payout-correct-export-forward.md`.
- The **credits / refunds ledger** (`Credits` sheet, ported from
  E-Zone-Dashboard PR #124) records what the clinic owes **back** to a patient
  when treatment ends. It is **money only** — no session or cancellation logic
  — and is **unrelated to `Clients.creditsOwed`**, the per-*session* balance
  `_recordSessionOutcome` keeps: that column counts **sessions**, this sheet
  counts **₪**, and `_upsertCredit` never touches it. `public/credits-ledger.js`
  (`CreditsLedger.suggestCredits(client, exitDate, payments)`) is pure: per
  Payments row, window = `[dueDate, dueDate + 1 month − 1 day]`, `unusedDays` =
  days in it strictly after the exit (never a day an earlier window already
  credited), `rate` = **that row's** `amountPaid ÷ 30` (fixed constant, never
  the month length), `raw` = rate × days **capped at that row's `amountPaid`**.
  A window starting on/before the exit is `days_unused`; one starting after it
  is `prepaid_return`, returned **in full at `amountPaid`**. **Policy: pro-rata
  at any tenure** — the Dashboard's 14-day cutoff and last-7-days rule are
  residential bed rules and are **deliberately not ported**. A **zero is still a
  row**: "no refund owed" is a recorded decision. Credits pay out on the **15th**
  (`payoutDate` derived server-side from `decidedDate`); marking one paid is an
  **explicit** action needing `paidDate` + `method`. `calculatedAmount` and
  `amount` both persist, with `overrideReason` required when they differ. It
  opens after `סיום טיפול` saves, is reachable again from **מטופלים לא פעילים**,
  and the pending payouts show on **גבייה** grouped by payout date. Actions
  `getCredits` / `saveCredit` are **internal** — session-cookie-gated through
  `/api/sheets`, with `createdBy`/`updatedBy` from the signed cookie; `server.js`
  is unchanged. See `CHANGELOG-credits-ledger.md`.
- **תקופת כיסוי** (`coverageStart` / `coverageEnd`, appended LAST to
  `Payments`) records **what a payment actually covered**, instead of the app
  inferring `[dueDate, dueDate + 1 month − 1 day]` and nobody knowing whether
  that was true. Defaulted to that same inferred cycle on every write (so the
  normal case changes nothing), editable on any persisted row — **paid rows
  included**. **A blank pair is legal**: it is what every historical row
  carries and reads as the old inference, **derived on read, never backfilled**.
  `CreditsLedger.paymentCoverage(payment)` is the **single source of truth** —
  recorded period first, inference second, `{ start, end, source }` — and the
  credits ledger, `buildMonthlyRevenue` and the גבייה row all read it (widened
  no-fork guard). The גבייה row prints the period in `DD/MM/YYYY` plus the
  **month split** (`MonthlyRevenue.paymentMonthSplit`, the same `allocate()`
  the monthly view uses, VAT-inclusive, summing to the payment exactly, live
  while editing). **חיוב נוסף חד פעמי keeps its #109 allocation**: its own due
  day, never a window, never split, never editable. Validated identically on
  both sides (441-pair parity sweep); the server validates **before the lock
  and before any write**, returns the Hebrew reason verbatim, and the columns
  are text-forced against date coercion. No new endpoint; `server.js`
  unchanged. See `CHANGELOG-payment-coverage-period.md`.
- `clinicalTreatmentType` (Clients column, appended LAST) is the **clinical**
  type as recorded by the therapists app. On save, `_saveAll` derives
  `serviceType` from it via an inline mirror of `treatment-map.js`
  (`_clinicalToBilling`); absent/empty leaves `serviceType` as-is, unknown
  throws. Receiver only — no sender/form yet. See
  `CHANGELOG-clinical-treatment-type-receiver.md`.
# Monthly coverage and workflow candidate — 2026-11-20

The current draft continues tasks 2/3 on the existing OUT code, ledger and
financial journal. It distinguishes ordinary paid-date coverage from explicit
advance periods, protects conversion identity and task privacy, and refuses
ambiguous cross-app deactivation. It has not been released.
See [acceptance, open boundaries and release/rollback](docs/OUT-PAYMENT-WORKFLOW-ACCEPTANCE-20261120.md)
and [change details](CHANGELOG-out-payment-workflow.md).
