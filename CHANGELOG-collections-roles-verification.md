# Collections owner (role) + «אימות תשלומים» — December 1, 2026

Sandra, 01/12/2026: «כרגע אורן תהיה על זה וארטל/שלומית רק יוודאו שהכסף נכנס».
Vered is leaving. Collections in the Outpatient app move to **אורן**; accounting
(**אורטל**, **שלומית**) only confirm that a recorded payment reached the bank.
«כרגע» = the owner is a ROLE, so the next change is one line.

Draft PR. **Not merged, not deployed.** No sheet header changed, no new sheet,
no payment row is ever rewritten by this feature.

## What users see

**אורן (collections owner)**
- «היום» → «תשלומים באיחור» / «חידושים וגבייה»: the «אחראי» column now shows her
  name on every collection row (it was «—»). A new task of kind «גבייה» defaults
  to her in the «אחראי» picker.
- «גבייה» → new panel **«ממתין לאימות הנהלת חשבונות»**: the payments she recorded
  that accounting has not confirmed yet, and the ones sent back «לבירור» with the
  reason. Read-only — she has no «אמת» button.
- A payment accounting sends back arrives as an ordinary **collection task** on
  «היום» («תשלום סומן לבירור — ₪…», the reason under it, due today). When accounting
  later verifies that payment, the task closes by itself.

**אורטל / שלומית (payment controllers)**
- Sign in with their own PIN. Their whole app is one page, **«אימות תשלומים»**:
  «ממתינים לאימות» (oldest first, with the days waiting), «סומנו לבירור»,
  «אומתו לאחרונה» (45 days).
- Per payment: patient name, the period it covers, amount, payment date, method,
  the payment note (the transfer reference lives there).
- **«אמת»** — the money is in the bank. **«סמן לבירור»** — not found / different
  amount; a reason is required.
- They see no leads, patients' cards, clinical fields, tasks, prices, therapist
  pay or settings, and can record no payment.

**ורד, דנה** — nothing changes. דנה (operational) still sees no money, the new
panel and the flag tasks included.

## Rules

| Rule | How |
| --- | --- |
| A reported payment is **paid** | Renewal math, `nextBillingDate`, «תשלומים באיחור», the credits ledger and the cross-app debt gate (`getDebtStatus`, read by the therapists app) never read the verification state. Verification can never block treatment. |
| Old payments are verified | A payment dated before `PAYMENT_VERIFICATION_FROM` (**2026-12-01**) is legacy: never listed, cannot be verified or flagged. `paymentDate` decides, `dueDate` when it is blank, both blank = legacy. |
| Four eyes | Only a controller may verify / flag, and a controller session cannot record a payment — so the person who reported a payment is never the one who confirms it. |
| The amount she saw | `verifyPayment` / `flagPayment` carry the amount on her screen; a row edited meanwhile is refused (`payment_changed`) and the list is re-read. |
| An edited amount needs a fresh look | A decision counts only while its amount equals the row's `amountPaid`. Correcting a flagged (or verified) amount puts the payment back in «ממתינים לאימות». |
| One task per flag | Flagging opens ONE task (`task-payflag-<submissionId>`, kind `collection`, money) for the role holder. A second flag of an unchanged payment writes nothing. |
| Idempotent | Both writes: script lock, recovery-hold check, replay answers `replayed:true` and writes nothing. |

## Data model — no schema change

The state is two **append-only Activity event kinds**, `payment_verified` and
`payment_flagged` (`detailsJson`: `paymentId`, `amountAgorot`, `reason`, `taskId`,
`money:true`). The newest event of a payment decides.

- `PAYMENTS_HEADERS`, `ACTIVITY_HEADERS`, `TASKS_HEADERS`: unchanged (guard-tested).
- The Payments sheet is only READ by the new module (guard-tested).
- Activity and Tasks are already part of the typed backup / restore (OP-03); no
  registry change was needed.
- Both kinds contain «payment», so `_activityIsMoney` already hides them from an
  operational session.

## Access — enforced on the server

| | Node (`server.js`, `lib/`) | Apps Script (`Code.gs`) |
| --- | --- | --- |
| Who is a controller | `lib/users.js` `CONTROLLER_USERS`; `lib/money-scope.js` `scopeOf` → `'controller'` | `PAYMENT_CONTROLLER_USERS` (parity-tested) |
| What a controller may call | `controllerGate`, mounted on `/api` before every route: an ALLOW-list — `/me`, `/users`, `/verify-pin`, `/logout`, `/version`, `GET getPaymentVerifications`, `POST verifyPayment` / `flagPayment`. Everything else is 403 `forbidden_controller_action` before any handler or upstream call. | `verifyPayment` / `flagPayment` re-check the signed actor name; anyone else → `forbidden_user` |
| Who may verify / flag | Controllers only; ורד / אורן / דנה → 403 `controller_only_action` | same check |
| The read | Full and controller sessions; ops → 403 (`MONEY_GET_ACTIONS`) | ops → `forbidden_money_action` |
| Price / pay constants files | 403 for every session that is not `full` | — |

- The actor is the name inside the signed session cookie, injected by the proxy.
  A `user`, `actor`, `moneyScope` or role in the request body is ignored or refused.
- The allow-list accepts a plain string action only: `{"action":["verifyPayment"]}`
  (which would stringify to an allowed name) is refused.
- Controllers are never assignable: `ASSIGNEE_USERS` = the roster minus the
  controllers; the dropdowns and `CARE_ASSIGNEES_OK` do not offer them.
- The owner's name lives in `lib/users.js` `COLLECTIONS_OWNER` and Code.gs
  `COLLECTIONS_OWNER` only (parity-tested). The browser reads it from `GET /api/me`.
- Same tab, different person: signing in to / out of a controller on a tab that
  already loaded data reloads the page, so nothing the previous person loaded
  stays in memory.

**Not changed:** ורד's login, `CATALOG_ADMIN_USERS`, `PRICE_OVERRIDE_USERS`,
`OFFER_DELETE_USERS`, `CONTACT_VOID_USERS` (all still ורד only), דנה's scope, the
continuation tasks' default assignee (still ורד — intake is a separate decision).

## Known limits

- **Backdating.** The Payments sheet has no «recorded at» stamp, so a payment typed
  today with a payment date before 2026-12-01 is treated as legacy and is not
  listed. Closing this needs a recorded-at column (a schema change — separate PR).
- **Who reported.** For the same reason the page does not name who recorded a
  payment.
- **The live `/sw.js`** was not reachable from this session: the cache moved
  v46 → **v47** from the repo value. Confirm production serves v46 before release.

## Files

- `lib/users.js` — `CONTROLLER_USERS`, `ASSIGNEE_USERS`, `COLLECTIONS_OWNER`, two PIN variables.
- `lib/money-scope.js` — `SCOPE_CONTROLLER`, the controller allow-lists, `getPaymentVerifications` is money.
- `server.js` — `controllerGate`, the controller-only write check, `collectionsOwner` on `/api/me`.
- `apps-script/Code.gs` — the «Payment verification» module, three dispatch lines, three auth-table lines.
- `public/payment-verification.js` (new, pure), `public/app.js`, `public/my-day.js`,
  `public/index.html`, `public/style.css`, `public/sw.js` (v47).
- `.github/workflows/test.yml` — the new browser test joins the browser job.

## Tests

- `test/collections-roles-verification.test.js` (new, 18): role constants; the controller
  allow-list; the real server with a mocked source — every other route / action / method /
  path spelling refused before any upstream call, forged body fields, non-controllers
  refused; the real Code.gs in the sandbox — legacy cutoff, every refusal writes nothing,
  amount re-check, flag → task → verify closes it, replays, an amount edited after a
  decision, the debt gate and the payments read unchanged, recovery hold, duplicate ids;
  the pure browser module; «היום» owner rows; static guards (escaping, read-only panel,
  no header change).
- `test/payment-verification-browser.test.js` (new, 2, real Chromium): אורטל flags →
  אורן sees the task and the read-only panel → שלומית verifies at 360px and the task
  closes; a controller requests nothing but her session and the list; switching
  אורן ⇄ אורטל on one tab reloads to a clean page.
- Updated pins: `session-who-when`, `user-roster-personal-pins`, `name-picker-conflicts`,
  `money-scope`, `crm-nav-order`.

## Release order and rollback

1. Merge → Railway deploys Node (`/api/version` = merge SHA).
2. Dispatch **Deploy Apps Script** on `claude/youthful-volta-laarnk` with
   `expected_commit` = the merge SHA. Until it finishes, the panel and the
   controllers' page say «המידע אינו זמין» (the old source answers «unknown action»);
   nothing else is affected.
3. Sandra sets the two PINs (below). Until then אורטל / שלומית cannot sign in
   (fail closed) and everything else works.

Rollback: revert the merge and redeploy the same way. No data migration either
way — the events and tasks already written stay in Activity / Tasks and are simply
not read by the older code.

## Manual steps for Sandra (after merge)

Railway → `ezone-outpatient` service → **Variables** → add:

| Variable | Value |
| --- | --- |
| `USER_PIN_ORTAL` | 4–6 digits |
| `USER_PIN_SHLOMIT` | 4–6 digits |

Each must differ from `APP_PIN`, from `USER_PIN_OREN`, from `USER_PIN_DANA` and
from the other. An unset, malformed or duplicate value leaves that name unable to
sign in; only the variable NAME is logged.
