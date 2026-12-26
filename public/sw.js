/* E-ZONE Outpatient service worker.
 * Strategy: NETWORK-FIRST (same recipe as ezone-therapists). This is a
 * live-data app — never serve a stale API response or a stale app.js. Cache is
 * a fallback only, so an installed app still opens offline (read-only of
 * whatever was last seen).
 *
 * Hard rules:
 * - /api/ requests are NEVER cached or intercepted (data must always be live).
 * - Only same-origin GET responses are cached.
 * - Icon-cache trap: icon filenames are VERSIONED (icon-v1-*). When icons
 *   change, ship icon-v2-* AND bump CACHE below — Android caches launcher
 *   icons aggressively and will not refresh otherwise.
 * - v2 (2026-07-08): ecosystem colour rebrand — the icon-v1-* PNGs were
 *   recoloured in place (green letter on a white ground). CACHE bumped so the
 *   old shell + cached icon bytes are evicted on activate.
 * - v3 (2026-07-08): letter recoloured to a fiercer green (#2dd47a -> #00c853),
 *   white ground and glyph geometry unchanged. CACHE bumped to evict the
 *   previously-cached icon bytes.
 * - v4 (2026-09-04): name picker + conflict refusal — new conflicts.js
 *   module, new index.html markup (picker screen, header name, conflict
 *   banner) and CSS. CACHE bumped so an installed app cannot serve the old
 *   shell with the new app.js.
 * - v5 (2026-09-12): ירדן added to the login name picker / assignedTo list
 *   (lib/users.js + index.html). CACHE bumped so an installed app cannot keep
 *   serving the old index.html whose משוייך ל dropdown lacks her.
 * - v6 (2026-09-15): credits / refunds ledger — new credits-ledger.js module,
 *   new index.html markup (credits modal, mark-paid modal, the
 *   "זיכויים ממתינים לתשלום" section on גבייה) and CSS. CACHE bumped so an
 *   installed app cannot serve the old shell, whose index.html never loads
 *   credits-ledger.js, alongside the new app.js that needs it.
 * - v7 (2026-09-20): monthly revenue view — new monthly-revenue.js module, a
 *   new הכנסות חודשיות tab + section in index.html, and CSS. CACHE bumped so
 *   an installed app cannot serve the old shell, whose index.html never loads
 *   monthly-revenue.js, alongside the new app.js that renders the tab.
 * - v8 (2026-09-28): patient-card phone chip — new phone-issue.js module, a
 *   new index.html script tag, and CSS. CACHE bumped so an installed app cannot
 *   serve the old shell, whose index.html never loads phone-issue.js, alongside
 *   the new app.js that renders the «חסר טלפון» / «טלפון לא תקין» chip.
 * - v9 (2026-10-18): confirmed financial saves, partial-save warning and
 *   payment verification state. Keep the warning markup and app.js together.
 * - v10 (2026-10-18): planned discharge date (תאריך סיום מתוכנן) — new date
 *   input in the edit-client modal (index.html) read/saved by app.js. Bumped
 *   so an installed app never pairs the old shell with the new app.js.
 * - v11 (2026-10-18): source-owned renewal recovery, original-cycle resume
 *   and explicit review. Live v10 was verified after #119 before this bump.
 * - v12 (2026-10-18): durable additional-charge creation and recovery UI.
 *   Live v11 was verified before this bump; new markup and app.js stay paired.
 * - v13 (2026-10-18): price / pay constants are session-only. treatment-map.js and
 *   therapist-pay.js are no longer cached and no longer static <script> tags; bumping
 *   the cache name also DELETES every previously cached copy of them on activate.
 *   Check the LIVE version before releasing (CLAUDE.md rule 5).
 *   Review follow-up: the protected-path test now DECODES the path (up to 4 levels, fail-closed on
 *   undecodable input) before it is matched, so /%74reatment-map.js and friends are never intercepted,
 *   cached or served from cache; responses marked no-store / private are never put in the cache; and any
 *   already-stored alias is evicted on activate and on a 'purge-protected' message (sent at sign-out).
 * - v14 (2026-10-18): package catalog / pricing tab — new package-pricing.js
 *   module, a new תמחור חבילות tab + section in index.html, and CSS. Re-bumped
 *   v12 → v13 → v14 after #121 (v12) and #123 (v13) take their numbers; before
 *   release re-check the LIVE version (CLAUDE.md rule 5). The service worker
 *   still never caches /api/.
 * - v15 (2026-10-19): the pricing tab no longer asks for a second code (Vered's
 *   signed-in name opens it); package-pricing.js changed. LIVE v14 was verified
 *   (#122 merge 3c1d260) before this bump.
 * - v16 (2026-10-20): the PIN screen no longer offers «המשך כצופה בלבד»; index.html
 *   and app.js changed together. LIVE v15 was verified-by-merge (#126) before this bump.
 * - v17 (2026-10-20): one-screen sign-in (names next to the PIN field) in index.html + app.js, and the
 *   pricing calculator shows every option as buttons (package-pricing.js, style.css). LIVE v16 (#128) verified.
 * - v18 (2026-10-20): browser-tab favicons (favicon.ico / .svg / -16x16 / -32x32,
 *   letter O) + <link rel="icon"> tags in index.html. LIVE v17 (#129 merge 60f541d)
 *   was verified before this bump.
 * - v20 (2026-10-26): login roster אורן / דנה replace שירן / יעל (משוייך ל dropdown in index.html + a legacy-assignee
 *   option in app.js). Bumped from the deploy-branch value v19 (HEAD 336c8ef); re-check the LIVE /sw.js before release.
 */
// v21 (2026-10-29): «היום שלי» CRM opening tab — index.html shell changed (CHANGELOG-my-day.md).
// v24 (draft OP-BILL-01): payment-date coverage card and source policy; v23 is deployed.
// v25 (2026-11-03, E-ZONE One CRM): index.html (menu order, settings WhatsApp field), app.js, style.css,
//   my-day.js, continuation-logic.js, package-pricing.js changed. LIVE v24 (#162 merge 8d61cc32) verified before this bump.
// v26 (2026-11-04, CRM follow-up 1): app.js, style.css, my-day.js, package-pricing.js changed («תשלומים באיחור»
//   split, searchable offer picker, Vered-only custom lines / overrides). Bumped from the deploy-branch value v25
//   (PR #163, bbe6df9); re-check the LIVE /sw.js before release.
// v27 (2026-11-04, hotfix stale-save): app.js (conflict / stale reload bypasses the proxy cache) and
//   conflicts.js (reason-aware banner) changed. Bumped from the LIVE value v26 (#165 merge 2f0d630).
// v28 (2026-11-04, CRM follow-up 2): index.html, app.js, style.css, my-day.js, package-pricing.js changed
//   (billing mode, card offer form, delete/reset, three-source picker, WhatsApp links). Bumped from the LIVE
//   value v27 (hotfix #168 merge ba9a53a3).
// v29 (2026-11-04, patient search + offer-picker browse): index.html (the «חיפוש מטופל» box and the new
//   global-search.js script tag), app.js, style.css and package-pricing.js changed. Bumped from the
//   deploy-branch value v28 (a367fb74, Apps Script v106); the LIVE /sw.js was not reachable from this
//   sandbox (egress blocked) — re-check it serves v28 before release.
// v30 (2026-11-05, pricing session recovery): package-pricing.js only — «תמחור חבילות» recovers by
//   itself after the Node process restarts (CHANGELOG-pricing-session-recovery.md). Bumped from the
//   deploy-branch value v29 (8aff368f, Apps Script v106); the LIVE /sw.js was NOT reachable from this
//   sandbox (egress blocked) — re-check it serves v29 before release.
// v31 (2026-11-05, action busy spinner): the new public/busy.js, its script tag in index.html,
//   app.js, package-pricing.js, my-day.js and style.css changed — every write/reload button shows an
//   inline spinner while it works (CHANGELOG-action-busy-spinner.md). Bumped from the deploy-branch
//   value v30 (2ea3314, Apps Script v106); the LIVE /sw.js was NOT reachable from this sandbox
//   (proxy 403 on egress) — re-check it serves v30 before release.
// v31 → v32: explicit second-payment confirmation for a same-date future renewal (#164).
// v38 (2026-11-11, one-time session): new public/one-time-sessions.js + its script tag, index.html, app.js,
//   my-day.js and style.css changed (CHANGELOG-one-time-session.md). Bumped from the deploy-branch value v37
//   (d62fe41); the LIVE /sw.js was NOT reachable from this sandbox (egress blocked) — re-check it serves v37
//   before release.
// v39 (2026-11-16, one-time psychiatric services + lead booking): index.html, app.js, one-time-sessions.js,
//   package-pricing.js and style.css changed (CHANGELOG-one-time-psychiatric.md). Bumped from the deploy-branch
//   value v38 (a09670d); the LIVE /sw.js was NOT reachable from this sandbox (egress blocked) — re-check it
//   serves v38 before release.
// v40 (2026-11-16, «התקיים / לא התקיים»): new public/session-outcome.js + its script tag; index.html (the
//   «מפגשים שדווחו» modal, a fourth correction option), app.js, therapist-payout.js and style.css changed
//   (CHANGELOG-session-notice-outcome.md). Re-bumped v39 → v40 after #187 took v39 (deploy branch 8d42fe4); the LIVE
//   /sw.js was NOT reachable from this sandbox (proxy 403 on egress) — re-check it serves v39 before release.
// v41 (2026-11-18, patient-type tabs): new public/patient-type.js + its script tag; index.html (type tabs,
//   «סוג מטופל» in עריכה), app.js and style.css changed (CHANGELOG-patient-type-tabs.md). Bumped from the LIVE
//   value v40 (fetched from production /sw.js on 2026-11-18).
// v42 (2026-11-21, Dashboard-CRM parity + «טיפול תחלואה כפולה»): index.html (tab «היום», the contact / task /
//   void modals, the new-lead grouping), app.js, crm-activity.js, my-day.js, package-pricing.js and style.css changed
//   (CHANGELOG-crm-dashboard-parity.md, CHANGELOG-dual-diagnosis-plan-type.md, CHANGELOG-lead-contact-person.md —
//   the lead form's contact-person section). Bumped from the repo value v41; the
//   LIVE /sw.js was NOT reachable from this session — confirm production still serves v41 before release.
// v43-v44 candidate: combined paid-date billing and participant-specific group outcomes, plus CRM parity.
// This is NOT yet released. Keep both UI generations in one monotonic cache.
// v45 draft: live v43 optional task date/time + OUT195 finance/group contracts; not deployed.
// v46 (2026-11-25, «שבועיים» frequency unit): app.js + charges-logic.js changed
//   (CHANGELOG-session-unit-biweekly.md). Bumped from the repo value v45 (deploy-branch HEAD 752b4b1,
//   #195 merged); the LIVE /sw.js was NOT reachable from this session — confirm production serves v45 before release.
// v47 (2026-12-01, collections owner + «אימות תשלומים»): new public/payment-verification.js + its script tag;
//   index.html (the controllers' tab and page, the «ממתין לאימות» panel in «גבייה»), app.js, my-day.js and
//   style.css changed (CHANGELOG-collections-roles-verification.md). Bumped from the repo value v46 (deploy-branch
//   HEAD 0a0af0f); the LIVE /sw.js was NOT reachable from this session — confirm production serves v46 before release.
// v48 (2026-12-02, names without a PIN): app.js — the «אחראי» pickers offer only names that can sign in
//   (CHANGELOG-names-without-pin.md). Bumped from v47, which production has served since 3a9a8a7 (#203–#205).
// v49 (2026-12-02, renewal aimed at a paid month): app.js + index.html — the «חידוש ותשלום» window explains a
//   card stuck on a paid month and keeps a refusal's reason on screen (CHANGELOG-renewal-paid-cycle.md).
//   Bumped from v48, which production serves (read from the live /sw.js on 2026-12-02, commit 7456d06).
// v50 (2026-12-02, sessions whose therapist has no pay rate): app.js, therapist-payout.js and style.css —
//   the «חסר תעריף» box in «תשלומי מטפלים» (CHANGELOG-session-missing-rate.md). Bumped from v49, which
//   production serves (read from the live /sw.js on 2026-12-02, commit 0f613f3).
// v51 (2026-12-02, partial payment with an agreed balance date): app.js, my-day.js, index.html and style.css
//   (CHANGELOG-partial-payment-balance.md). Bumped from v50, which production serves (read from the live
//   /sw.js on 2026-12-02, commit e052a9a).
// v52 (2026-12-03, collections held by אורן and ורד): app.js (CHANGELOG-collections-both-owners.md).
//   Bumped from v51, which production serves (read from the live /sw.js on 2026-12-03, commit 8955cc4).
// v53 (2026-12-04, «מעקב פסיכיאטרי לפי צורך»): app.js — the one-click per-session choice for
//   psychiatric-follow-up-only patients (CHANGELOG-psychiatric-as-needed.md). Bumped from v52, which
//   production serves (read from the live /sw.js on 2026-12-04, commit 88be913).
// v54 (2026-12-04, money credits for active patients + hospitalization credits from the Dashboard):
//   app.js, credits-ledger.js, index.html, style.css (CHANGELOG-active-patient-credit.md). Bumped from v53,
//   which production serves (read from the live /sw.js on 2026-12-04, commit be05c04).
// v55 (2026-12-09, late payment accepted; «חידוש ותשלום» refuses only an impossible/future date, a reversed
//   period or an overlap with a paid period): app.js, credits-ledger.js, style.css
//   (CHANGELOG-late-payment-coverage.md). Bumped from v54, which production serves (read from the live
//   /sw.js on 2026-12-09, commit 8bc5bfd).
// v56 (2026-12-09, packages ready to charge + one source of truth): package-pricing.js (catalog-priced chip +
//   adjust, duplicate_open_offer message; CHANGELOG-package-ready-to-charge.md). Bumped from v55 (#211).
// v57 (2026-12-13, quick lead + lead meetings with WhatsApp): new public/lead-meeting.js + its script tag,
//   index.html, app.js, style.css (CHANGELOG-lead-meetings.md). Bumped from v56, the latest in the
//   deployed branch (the live /sw.js was not reachable from the build sandbox).
// v58 (2026-12-13, «היום» task tabs + time groups, «＋ ליד חדש» at the top, «אינטייק פסיכיאטרי», clearer
//   מסלול המשך banner): my-day.js, app.js, index.html, style.css, patient-type.js (CHANGELOG-today-tabs.md).
// v59 (2026-12-15, new user גלית): index.html (משוייך ל option), app.js, my-day.js, package-pricing.js
//   (CHANGELOG-add-user-galit.md). Bumped from v58, the latest in the deployed branch (the live /sw.js was
//   not reachable from the build sandbox).
// v60 (2026-12-22, lead-meeting report + new user אוסנת): index.html, app.js, lead-meeting.js, style.css, my-day.js,
//   package-pricing.js (CHANGELOG-lead-meeting-report.md). Bumped from v59, the latest in the deployed branch.
// v61 (2026-12-24, unpaid students): therapist-payout.js, session-outcome.js, app.js
//   (CHANGELOG-student-therapists.md). Bumped from v60, the latest in the deployed branch (the live /sw.js
//   was not reachable from the build sandbox).
// v62 (2026-12-25, new user סנדרה): index.html, app.js, package-pricing.js, style.css (CHANGELOG-add-user-sandra.md).
//   Bumped from v61, the latest in the deployed branch (the live /sw.js was not reachable from the build sandbox).
// v63 (2026-12-25, a renewal credit counted once): monthly-revenue.js (CHANGELOG-renewal-credit-once.md).
//   Bumped from v62, the latest in the deployed branch (the live /sw.js was not reachable from the build sandbox).
// v64 (2026-12-26, דנה left): index.html, app.js, package-pricing.js, my-day.js (CHANGELOG-retire-user-dana.md).
//   Bumped from v63, the latest in the deployed branch (the live /sw.js was not reachable from the build sandbox).
var CACHE = 'ezone-outpatient-v64';
var SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-v1-192.png',
  './icon-v1-512.png'
];

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

// Price / pay constants must never be cached. The path is DECODED before matching so an encoded or
// re-cased alias is classified exactly like the canonical name; anything undecodable, or that keeps
// changing after 4 decodes, is treated as protected (fail closed).
var PROTECTED_STEM = /(treatment-map|therapist-pay)(?![a-z0-9-])/;
function isProtectedPath(pathname) {
  var decoded = String(pathname || '');
  for (var i = 0; i < 4; i++) {
    var next;
    try { next = decodeURIComponent(decoded); } catch (e) { return true; }
    if (next === decoded) return PROTECTED_STEM.test(decoded.toLowerCase());
    decoded = next;
  }
  return true;
}
// A response the server marked no-store / private must not be written to Cache Storage.
function isUncacheable(res) {
  var cc = (res && res.headers && res.headers.get('cache-control')) || '';
  return /(^|[\s,])(no-store|private)(?=$|[\s,;=])/i.test(cc);
}
// Evict every stored entry whose URL names a protected file under ANY spelling.
function purgeProtected() {
  return caches.keys().then(function (names) {
    return Promise.all(names.map(function (n) {
      return caches.open(n).then(function (c) {
        return c.keys().then(function (reqs) {
          return Promise.all(reqs.filter(function (r) {
            try { return isProtectedPath(new URL(r.url).pathname); } catch (e) { return true; }
          }).map(function (r) { return c.delete(r); }));
        });
      });
    }));
  });
}

self.addEventListener('activate', function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; }).map(function (k) { return caches.delete(k); }));
    }).then(purgeProtected).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener('message', function (e) {
  if (e.data && e.data.type === 'purge-protected') e.waitUntil(purgeProtected());
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.pathname.indexOf('/api/') === 0) return;
  // Price / pay constants are session-only and never cached or served from cache (a cached copy would
  // outlive the sign-in and be readable offline). Straight to the network, under every spelling.
  if (isProtectedPath(url.pathname)) return;

  e.respondWith(
    fetch(req).then(function (res) {
      if (res && res.ok && url.origin === self.location.origin && !isUncacheable(res)) {
        var copy = res.clone();
        caches.open(CACHE).then(function (c) { c.put(req, copy); });
      }
      return res;
    }).catch(function () {
      return caches.match(req).then(function (hit) { return hit || caches.match('./index.html'); });
    })
  );
});
