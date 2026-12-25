# Deploy — E-ZONE Outpatient

> OUT↔Therapists draft #192 (20.11.2026): a group participant's outcome requires
> `treatmentId` plus shared `sessionId`, and an over-quota request requires
> `bookingRowId`. Both fields are append-only in the OUT source. The existing
> Therapists #170 sender does not yet supply these fields, so **do not release
> the OUT receiver alone**: paired sender ACK/HTTP acceptance is mandatory.
> Frozen prior payment CI does not validate this later contract delta.
>
> Synthetic recovery drill: `npm test` regenerates the **disabled** standalone
> `test-support/google-operational-drill-candidate.gs` from the exact current
> Code.gs before testing. Before any release: regenerate using
> `node test-support/build-google-operational-drill.cjs`, review the file change
> and commit it on the approved candidate, then require
> `git diff --exit-code -- test-support/google-operational-drill-candidate.gs`.
> The historical `google-operational-drill.gs` remains immutable. The generated
> candidate is not a production deployment or evidence of native Google acceptance.
>

> 2026-11-20 tasks 2/3 candidate: [exact acceptance and release/rollback gates](docs/OUT-PAYMENT-WORKFLOW-ACCEPTANCE-20261120.md).
> No new secret, variable, source column or deployment. New renewal intents require
> the source's `payment-date-v2` capability; existing stored legacy operations
> retain their replay contract. During Node→Apps Script rollout, unsupported
> new renewals stop and ask for refresh. Reconcile pending FinancialOps before
> any downgrade; never rewrite historical coverage as a release step.

> OP-03 candidate: [operational backup and recovery runbook](docs/operational-recovery.md).
> `ops/removed-leads-header-correction.gs` is not part of the deployment root and must not be installed or run without separate authorization: [runbook](docs/removed-leads-header-correction.md).
> The older eight-table evidence below proves only that subset, not full recovery.
> The candidate is not deployed; Google round-trip/manual-tab review remain required.
> Use the [isolated Google drill](docs/google-operational-drill.md) for runtime
> evidence. It is not part of deployment and must not use this repo's clasp target.

## EZONE FINANCE income feed — configuration (2026-12-17)

Railway → *ezone-outpatient* → **Variables** → `FINANCE_INCOME_SECRET`: a new random value of at least 32
characters, its own (never `APP_PIN`, `SESSION_SECRET`, `OUTPATIENT_PROXY_SECRET` or another app's secret).
The SAME value goes into EZONE FINANCE's Railway variable `OUTPATIENT_FEED_SECRET`, with
`OUTPATIENT_FEED_URL` = `https://ezone-outpatient.up.railway.app/api/finance-feed`. Never paste the value in
a chat or log. Until it is set, `POST /api/finance-feed` answers `503 not_configured`. Node only, no Apps
Script phase. See `CHANGELOG-finance-income-feed.md`.

## Lead meetings + therapist WhatsApp numbers — configuration (2026-12-13)

New, **optional** Apps Script Script Property **`OUT_THERAPIST_CONTACTS_SECRET`** on the
outpatient script — random, ≥ 32 characters, distinct from every other key, never in code, PR,
chat or log. The SAME value goes into the therapists app's Railway variable
`OUT_THERAPIST_CONTACTS_SECRET`. It unlocks only the therapists app's read-only
`/feeds/out-therapist-contacts` (names + mobile numbers of active therapists). Unset → the
therapist WhatsApp button opens WhatsApp without a number; nothing else changes.
The lead-meeting mirror uses the existing `ONE_TIME_SESSIONS_SECRET`; the diary check uses the
existing `OUT_ONE_TIME_BUSY_SECRET`. New sheet `LeadMeetings` is created by the first meeting.
Deploy the therapists-app PR first. See `CHANGELOG-lead-meetings.md`.
Lead-meeting report (2026-12-22): Node first, then Apps Script; Railway variable `USER_PIN_OSNAT`. See `CHANGELOG-lead-meeting-report.md`.
User סנדרה (2026-12-25): Node first, then Apps Script; Railway variable `USER_PIN_SANDRA`. See `CHANGELOG-add-user-sandra.md`.

## One-time sessions — configuration (2026-11-11)

New Apps Script Script Property **`ONE_TIME_SESSIONS_SECRET`** on the outpatient
script: random, ≥ 32 characters, distinct from every other key, never in code,
PR, chat or log. It unlocks ONLY the price-free `getOneTimeSessionsFeed` read for
the therapists app (which stores the same value). Unset → the feed answers
`unauthorized`; scheduling, charging and ורד's marking work without it.
No Railway variable is added. See `CHANGELOG-one-time-session.md`.

### One-time psychiatric services + lead booking (2026-11-16)

No new secret, Script Property, Railway variable, sheet or column. After the
Apps Script phase, ורד opens «תמחור חבילות» → the catalog and clicks
**«הוספת השירותים החדשים לקטלוג»** once (adds `psychiatric_followup` and
`psychiatric_intake`; add-only, idempotent). Until then the one-time modal offers
the services already in the catalog. See `CHANGELOG-one-time-psychiatric.md`.

## Source authentication — configuration prerequisites

OP-01 was released in PR #115 on 2026-10-17 (Node `76de4cc5`, Apps Script @94).
Keep the configured keys; do not generate or rotate them for routine releases.
Initial setup requires a dedicated `OUTPATIENT_PROXY_SECRET` in both the
Outpatient Railway service and its existing Apps Script Script Properties.
The value must be identical, randomly generated, at least 32 characters, and
separate from all existing keys. Do not put it in a PR, chat, code or log.
Sandra/the configuration owner must set and verify it before approval/merge.
Under `CLAUDE.md` Codex must not change Railway settings or variables.

Also verify existing `DEBT_STATUS_SECRET` and `TREATMENT_PLANS_SECRET` in BOTH
Therapists Node and Therapists Apps Script match the Outpatient Script Properties.
The previously optional source keys now fail closed. Establish whether the
win-back consumer is in use before tightening its previously optional key.
All other consumer keys retain their current names/scopes.

The explicitly dispatched source workflow first verifies the production branch
and approved full SHA, then waits for the **exact merge commit** at
Node `/api/version` and successful `/healthz` (which now requires a configured
proxy credential). Only then does it push/publish Apps Script. The previous
source ignores the added proxy credential, enabling this ordered transition.
A timeout leaves the source untouched. No new deployment ID or source workbook.
The health check confirms only local Node configuration, not key equality,
consumer configuration or authenticated end-to-end access. Those are separate
release checks. See the full inventory, manual click paths, acceptance and
rollback constraints in [docs/source-auth-boundary.md](docs/source-auth-boundary.md).

## OP-02b2-b extra-charge candidate (2026-10-18)

Base PR120 is released: Node 535dc659, source @97, SW v11. New candidate adds
extra-charge intent to the shared journal and appends ClientCharges columns 11–12
(treatmentType/frequencyPerWeek). No new secret/setting/deployment id. SW v12 is
above live v11. After separate Sandra approval, merge, verify exact Node SHA and
health, then explicitly dispatch source for that SHA. The new extra UI remains
disabled until source supports it. Refresh old tabs. Never test real payments.

**Do not roll source back to @97 after any extra intent has been recorded, even
if terminal:** its renewal-only parser blocks guarded writers on that history.
Retain both intent kinds, appended columns, all journal rows and marker; use a
forward fix. @96 also lacks required guards. See the complete
[release/backup/rollback contract](docs/extra-charge-journal.md).

PR120's source release succeeded in run 39117376211 (existing deployment @97)
after exact Node verification, including #119 planned-exit changes. Its original
contract remains in [renewal documentation](docs/renewal-journal.md).

## OP-02b1 confirmation release (2026-10-18)

Released in #118 as `fae46116`; Node/SW v9 verified, source stayed @96. It changed
frontend/tests/docs only; source code, keys and deployment gate are unchanged.
No Apps Script dispatch was required for this frontend release. Do not create dummy
financial rows in production. Rollback must use a cache version above the then
live version. See `CHANGELOG-financial-save-confirmation.md`.

## Historical data-integrity release notes (#113; now deployed)

Sandra's explicit production approval and green candidate CI are required.
The authorized whole-workbook backup was created at 21:12:58 Israel on
2026-10-09 and verified at 21:15:47: all 18 sheets, 3,649 entered cells and
used-range cell metadata match. Backup ID:
`1pzINQ3p73bKo7bISBFkxrVN6z-pt5esz3wIHUZCfyz8` (owner-only permissions).
See `test-support/production-backup-results-20261009.json`; source modified
time remained `2026-10-09T12:26:46.957Z` throughout verification. Sandra was
told writes could resume after verification. This approval covered backup
only, not merge/deploy. Before merge, recheck backup freshness, source baseline
and the active deployment. If data changed, agree another short write pause
and verify a newer backup. Do not change the source
workbook binding. Read-only inspection on 2026-10-09 verified the `.clasp.json`
project is bound to `17dVBbOuf09c7dug1Tpq9Fr8_3fxfg0M87F9ChkGMCyc` and its
active web app ending `FOwWYIw` is version 92.
The later browser recheck reached Google's signed-out Apps Script
landing page, so it did not reconfirm version 92. Renew browser access and
verify the active version before any approved deployment; do not infer it
from repository CI or the earlier observation.

One existing time-driven `nightlyIntegrityJob` trigger runs **Head**. Keep it;
no new installer or scopes are needed for the staged four-dataset backup.
After approval/deployment, verify the Clients, Leads and two archive snapshots
in the existing backup workbook and verify the next scheduled run.

**Segmented nightly backup (OP-03 #124, 2026-11-25).** The job creates and
deletes its own one-shot `resumeNightlyIntegrityJob` trigger when a night needs
more than one segment. That trigger is expected: do not delete it by hand
during a run, and do not add one yourself. After a run, none should remain.
See docs/OP03-SEGMENTED-BACKUP-RUNBOOK-20261125.md.

Rolling the web deployment back to the recorded version does not revert
**Head**, which runs the nightly job. A scheduled-job rollback also requires
reverting the source through the approved repository/CI workflow. Neither
code rollback restores data nor changing a spreadsheet ID constitutes recovery.
See `CHANGELOG-daily-backup-coverage.md` for evidence and limitations.

Two ordered release phases:

| Layer | Runs it | Trigger |
| --- | --- | --- |
| **Node/Express + frontend** | Railway | Auto-deploys the connected branch (`claude/youthful-volta-laarnk`, per `EZONE-ECOSYSTEM-STATUS.md`). |
| **Apps Script backend** (`apps-script/**`) | GitHub Actions → clasp | Explicit dispatch after matching Node is live (below). |

**Verify a Railway deploy:** `GET https://ezone-outpatient.up.railway.app/api/version`
→ `{ commit, builtAt }`; `commit` must equal the merge SHA. If it never
updates, Railway skipped the deploy.

## Payroll report to מורן (2026-11-19 — values are never committed)

Apps Script → **Project Settings → Script properties**: `PAYROLL_SEND_SECRET` (≥ 32 random chars,
distinct from every other secret; the **same value** goes on the therapists Apps Script) and
`PAYROLL_REPORT_EMAIL` (מורן's address, one address). Until both exist `sendPayrollReport`
refuses (`unauthorized` / `not_configured`) and nothing is emailed. No Railway variable. The
`script.send_mail` scope is already in `appsscript.json`. See `CHANGELOG-payroll-email.md`.

## Hospitalization credit transfer from the Dashboard (2026-12-03 — values are never committed)

Apps Script → **Project Settings → Script properties**: `HOSPITAL_CREDIT_SECRET` (≥ 32 random chars,
distinct from every other secret). The **same value** goes in the **Dashboard Apps Script** Script
Properties as `HOSPITAL_CREDIT_SECRET`, next to `OUTPATIENT_CREDIT_URL` (this app's `/exec` URL). No
Railway variable. Until it exists `receiveHospitalizationCredit` refuses (`unauthorized`) and the
Dashboard button reports it. See `CHANGELOG-active-patient-credit.md`.

## CRM handoff status feed (OP-CRM-2 / G2 — Phase D, draft; values are never committed)

At release only: Apps Script → **Project Settings → Script properties**: add `HANDOFF_STATUS_SECRET`
(≥ 32 random chars, distinct from every other secret) and configure the same value on the Dashboard side
(D-FB-1). Until it exists `getHandoffStatus` answers `unauthorized` (fail-closed). No Railway variable is
needed on this service. See `CHANGELOG-crm-handoff-status.md`.

## Package catalog configuration (OP-PKG — values are never committed)

Railway → *ezone-outpatient* → **Variables** (applies to deployments started
after saving): `CATALOG_ADMIN_ASSERTION_SECRET` (≥ 32 chars). There is no
admin PIN any more (2026-10-19): Vered's signed-in name opens pricing. Apps Script → **Project
Settings → Script properties**: `CATALOG_ADMIN_ASSERTION_SECRET` (same value as
Railway), `PACKAGE_CATALOG_SECRET`, `PACKAGE_REQUEST_SECRET` (each ≥ 32 chars,
all pairwise distinct and distinct from `OUTPATIENT_PROXY_SECRET`). The two
`PACKAGE_*` secrets are also set on the **therapists** service only. Missing or
duplicate secrets fail closed. To revoke the retired user's shared-PIN knowledge,
rotate `APP_PIN` and `SESSION_SECRET` once (everyone signs in again). Personal PINs (2026-10-26): `USER_PIN_OREN` and `USER_PIN_DANA` are separate Railway variables (4–6 digits, distinct from `APP_PIN` and each other); rotate one by changing only its variable. Payment controllers (2026-12-01, CHANGELOG-collections-roles-verification.md): `USER_PIN_ORTAL` and `USER_PIN_SHLOMIT`, same rules (distinct from `APP_PIN` and from every other personal PIN); unset = that controller cannot sign in, nothing else is affected. גלית (2026-12-15, CHANGELOG-add-user-galit.md): `USER_PIN_GALIT`, same rules; she is operational (no money), like דנה. No Script Property is needed for payment verification. **Switching a person off (2026-12-02, CHANGELOG-names-without-pin.md):** remove that person's `USER_PIN_*` variable and deploy — the name leaves the sign-in screen and the assignee pickers, and any open session of that person is refused immediately. Setting the variable again switches the name back on. History (`updatedBy`, existing assignments) is never rewritten. Full
detail and precise click-paths: `docs/package-release-checklist.md` (single checklist);
background: `docs/package-catalog.md`. These are PREREQUISITES of enablement, not optional.

## Sandbox drill push (isolated test project, no deploy)

**Workflow:** [`.github/workflows/sandbox-drill-push.yml`](.github/workflows/sandbox-drill-push.yml) — `workflow_dispatch` only.
Inputs: `sandbox_script_id` (a standalone, isolated Apps Script project; the production ID is refused) and `expected_commit` (must equal the dispatched ref). Uses the same `CLASPRC_JSON` secret, runs `clasp push -f` into the sandbox and nothing else: no deployment, no production project, no Script Properties. Then run the five drill functions from the sandbox editor; the report is the `_DrillReport` tab of the synthetic backup workbook.

## Apps Script release phase (clasp in GitHub Actions)

**Workflow:** [`.github/workflows/deploy-apps-script.yml`](.github/workflows/deploy-apps-script.yml)

Railway has **Wait for CI** enabled. A push-triggered source workflow that waits
for Node prevents Node from deploying: each waits on the other. PR #115 exposed
this on 2026-10-17. The source workflow therefore has **no push trigger**. Keep
Railway's checks enabled; do not mark a failed check successful to release.

A **scheduled** workflow (the weekly public healthcheck) also reports on the head of
the deployed branch. If it fails, Railway skips every later deploy of that commit,
variable changes included, until a new commit with green checks is merged. Its
caps: 32 KB for the JSON probes, 1 MB for the app shell `/`
(CHANGELOG-healthcheck-shell-size.md).

For each separately approved release:

1. Check the exact PR/head/base and all candidate CI before merging. Merge only
   after Sandra's production approval; record the full merge SHA.
2. Wait for Railway to serve that exact SHA at `/api/version` and for `/healthz`
   to succeed. Do not dispatch Apps Script while Node is waiting for checks.
3. When `apps-script/**`, `.clasp.json`, the workflow or its gate changed, open
   GitHub **Actions → Deploy Apps Script → Run workflow**. Select
   `claude/youthful-volta-laarnk`; set `expected_commit` to the full approved SHA (surrounding spaces from a paste are ignored; anything else must be exactly the 40-character SHA).
   This is the releasing agent/operator's next step, not a new configuration
   request for Sandra. GitHub also supports the same dispatch through its API.
4. The gate rejects a non-dispatch event, wrong branch, invalid SHA or advanced
   branch before accessing clasp credentials. It then checks exact live SHA and
   health. Failure leaves Apps Script Head and the deployment unchanged.
5. The workflow installs `@google/clasp@3.3.0`, validates existing credentials,
   pushes source and publishes a **new version of the EXISTING deployment**.
   Require the `Deployed …@<version>` confirmation and a successful workflow.
6. Verify authenticated reads and rejected unauthenticated requests, plus the
   relevant changed integration. Record Node SHA, source version and three HTTP
   timings. A merge or healthy Node alone does not complete the release.

A branch advance invalidates the original dispatch target. Do not replace the
approved SHA with a newer unreviewed one. Recheck ownership and approval scope.

### Node-first window: operational saves are blocked by design

Between step 2 (new Node live) and step 5 (new Apps Script version live) the
proxy already strips money from an operational session (דנה) while the OLD
source still ignores `moneyScope`; a full-row `saveAll` from her tab would
then overwrite every client's stored price / billing / payment fields with
0 / blank. The proxy therefore probes `action=getCapabilities` (proxy-secret
gated, read-only) and **refuses an ops-scope `saveAll` with
`503 { ok:false, error:'backend_upgrade_pending' }`** — nothing is forwarded —
until the live source answers `capabilities.moneyScope === true`. The app shows
«המערכת בעדכון, נסי שוב בעוד מספר דקות» and keeps the form open. ורד / אורן
saves are not gated. A positive answer is cached in memory for 5 minutes; a
negative or failed probe is re-tried on the next save.

Release steps: tell דנה her saves are blocked until the Apps Script phase
succeeds; after step 5, confirm the capability before reopening her work —
`GET <SHEETS_URL>?action=getCapabilities&proxySecret=…` must return
`{ ok:true, capabilities:{ moneyScope:true, … } }` (an ops save from her tab
returning 200 is the same proof). If Apps Script is rolled back to a source
without `getCapabilities`, ops saves close again automatically.

### Operational notes (OP-03 / #162)

- `getHandoffStatus` must not create or relabel sheets (`_ensureSheet` on Tasks /
  Activity would also trip the backup's "Incomplete CRM operational source
  pair" check) — addressed separately on #162.
- A nightly backup killed mid-run (execution limit) leaves
  `INTEGRITY_ACTIVE_BACKUP` set; every later run then refuses with
  `backup_busy` and alerts, and `beginOutpatientRecovery` reports
  `backup_draining`. Operator action: inspect the executions log, confirm no run
  is active, delete the property. A marker-age check is a follow-up, not part of
  this release.
- `INTEGRITY_REQUIRED_SOURCES` records every tab once captured: deleting or
  renaming any live tab afterwards fails every backup until the property is
  edited deliberately. Never delete a tab as "cleanup" without that step.
If dispatch is omitted, source remains at its previous version; keep the release
open until both phases and acceptance are complete. Serialize releases across
both runtimes. The workflow's concurrency lock serializes source jobs, but does
not lock Railway against another merge. See `CHANGELOG-source-deploy-gate.md`
for validation, first-release acceptance and rollback.

### Existing credentials (initial setup or authorized refresh only)

**Settings → Secrets and variables → Actions → New repository secret:**

| Secret | Value |
| --- | --- |
| `CLASPRC_JSON` | `npm i -g @google/clasp@3.3.0` → `clasp login` → full contents of `~/.clasprc.json` |
| `DEPLOYMENT_ID` | the `AKfyc…` segment of the live `/exec` URL (Manage deployments → the active Web App), no quotes/space |

> **Version alignment:** CI uses clasp **3.3.0**; log in with a 3.x clasp so the
> `~/.clasprc.json` format matches. Refresh: re-run `clasp login`, re-copy into
> `CLASPRC_JSON`.

### ⚠️ Confirm the manifest before the first deploy

`clasp push -f` overwrites the project's `appsscript.json` with the committed one
(`webapp.access: ANYONE_ANONYMOUS`, `executeAs: USER_DEPLOYING`, V8,
Asia/Jerusalem). These are the standard ecosystem Web App settings the consumers
require, so they should already match live. If the live project differs, run
`clasp pull` locally and commit the real manifest first — flipping access off
"Anyone" breaks every consumer.

## Security

- Credentials live **only** in GitHub Secrets — never committed, never printed;
  the runner's `~/.clasprc.json` is deleted at job end (`if: always()`).
- `.clasprc.json` / `.clasp.local.json` are git-ignored. The Script ID in
  `.clasp.json` is an identifier, not a secret.

## Manual fallback

> **Emergency use only.** Routine releases use the explicit GitHub Actions
> phase above, including its version/readiness checks. Local `clasp` bypasses
> those checks and needs a separately approved recovery plan when Actions is
> unavailable. Never copy/paste source into the editor or create a new deployment.
> The older ecosystem snapshot describes the previous automatic push path;
> this Outpatient-specific procedure supersedes that historical description.

```bash
npm i -g @google/clasp@3.3.0 && clasp login
clasp push -f
clasp deploy -i <DEPLOYMENT_ID> -d "manual deploy"
```

## Sheet columns appended by recent changes (no migration needed)

`_ensureSheet` rewrites the header row and every reader maps by **position**, so
appended columns appear on the next Apps Script deploy and existing rows simply
carry blank cells.

| Sheet | Appended | Notes |
| --- | --- | --- |
| `Clients` (+ `Clients-removed`) | `plannedExitDate` | Planned discharge date (`CHANGELOG-planned-exit-date.md`). Position 37, after `updatedBy`. `_saveAll` keeps only a real `'yyyy-MM-dd'` (else blank) and carries the sheet value when a payload omits the key. Blank is legal and is not backfilled. Needs the Apps Script release phase. |
| `Payments` | `coverageStart`, `coverageEnd` | תקופת כיסוי (`CHANGELOG-payment-coverage-period.md`). Plain `'YYYY-MM-DD'` **text** — `_ensurePaymentsSheet` forces the `@` format on both columns, and `_upsertPayment` forces the target row's two cells before writing, so a date-typed cell can never drift −1 day and move revenue between months. **Blank is legal and is not backfilled**: a blank pair reads as the previously inferred cycle. |

**Nothing is migrated and nothing is rewritten.** If the Apps Script deploy has
not run yet, the client simply posts two fields the sheet does not have — the
row still upserts, and the period continues to be inferred, exactly as before.
