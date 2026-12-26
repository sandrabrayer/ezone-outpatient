/* E-ZONE Outpatient — frontend */
(function () {
  'use strict';

  window.addEventListener('error', function (ev) {
    try {
      var msg = (ev && ev.error && ev.error.message) || ev.message || 'Unknown error';
      var where = ev.filename ? (' @ ' + ev.filename + ':' + ev.lineno) : '';
      var t = document.getElementById('toast');
      if (t) {
        t.textContent = 'JS error: ' + msg + where;
        t.classList.add('error');
        t.hidden = false;
      }
      console.error('[ezone] window error', ev.error || ev.message, where);
    } catch (_) {}
  });
  window.addEventListener('unhandledrejection', function (ev) {
    console.error('[ezone] unhandled rejection', ev.reason);
  });

  // --- constants ---------------------------------------------------------
  // Day-center treatment type: stable key + display label + back-compat aliases.
  // The serviceType column stores the LABEL (it is not keyed), so new writes
  // persist DAY_CENTER_LABEL; existing "מרכז יום" rows keep matching via
  // DAY_CENTER_ALIASES. No sheet migration / backfill.
  var DAY_CENTER_KEY = 'day_center';                 // stable, never changes
  var DAY_CENTER_LABEL = 'ליווי יומי בקהילה';          // display only
  var DAY_CENTER_ALIASES = ['מרכז יום', DAY_CENTER_LABEL, DAY_CENTER_KEY];

  // טיפול משלים (2026-11-09): a plan treatment type with a SUBTYPE picked from
  // a closed menu. The subtype is stored as a stable English key on the client
  // (complementaryType, server-validated); Hebrew labels are render-time only.
  var COMPLEMENTARY_LABEL = 'טיפול משלים';
  // טיפול תחלואה כפולה (2026-11-21, Sandra): a PLAN treatment type — selectable wherever the plan's
  // treatments are picked (lead, activation, direct intake, עריכה), with its own frequency row, and
  // sent to the therapists app in the plan (getTreatmentPlans). Plan-only, like «טיפול משלים» was on
  // 2026-11-09: it has NO price, NO clinical/billing mapping and NO therapist rate — sessions cannot
  // be recorded under it until those are decided (CHANGELOG-dual-diagnosis-plan-type.md).
  var DUAL_DIAGNOSIS_LABEL = 'טיפול תחלואה כפולה';
  // אינטייק פסיכיאטרי (2026-12-13, Sandra, CHANGELOG-today-tabs.md): a treatment type for leads, plans AND
  // charges. Stored under the EXISTING priced billing key «אינטייק» (its price lives in the protected price
  // table; psychiatrist pay via CLINICAL_TO_BILLING / intakeRate; psychiatric in patient-type.js) — stable key, Hebrew label at render
  // time (serviceLabel / servicesText). Never stored as the label.
  var PSYCH_INTAKE_KEY = 'אינטייק';
  var PSYCH_INTAKE_LABEL = 'אינטייק פסיכיאטרי';
  var COMPLEMENTARY_TYPES = ['yoga', 'acupuncture', 'reflexology', 'art', 'somatic'];
  var COMPLEMENTARY_HE = { yoga: 'יוגה', acupuncture: 'דיקור', reflexology: 'רפלקסולוגיה', art: 'אמנות', somatic: 'טיפול סומטי' };
  function complementaryTypeOrBlank(v) {
    var s = typeof v === 'string' ? v.trim() : '';
    return COMPLEMENTARY_TYPES.indexOf(s) >= 0 ? s : '';
  }
  function complementaryLabel(key) { return COMPLEMENTARY_HE[complementaryTypeOrBlank(key)] || ''; }
  // שני מטפלים לפרטני: up to two DISTINCT therapist names (the TherapistRates
  // roster) for a plan with טיפול פרטני 2+ a week. Kept as an array in memory,
  // JSON text on the sheet (server-validated).
  function privateTherapistsArray(v) {
    var arr = Array.isArray(v) ? v : null;
    if (!arr && typeof v === 'string' && v.trim()) {
      try { arr = JSON.parse(v); } catch (_) { arr = null; }
    }
    if (!Array.isArray(arr)) return [];
    var names = [];
    arr.forEach(function (n) {
      var s = String(n == null ? '' : n).trim();
      if (s && s.length <= 80) names.push(s);
    });
    if (names.length > 2) names = names.slice(0, 2);
    if (names.length === 2 && names[0] === names[1]) names = [names[0]];
    return names;
  }

  var SERVICE_TYPES = [
    'פרטני',
    'פרטני CBT',
    'פרטני EMDR',
    'קבוצה',
    'טיפול משפחתי',
    DAY_CENTER_LABEL,
    'מעקב פסיכיאטרי',
    COMPLEMENTARY_LABEL,
    DUAL_DIAGNOSIS_LABEL,
    PSYCH_INTAKE_KEY
  ];
  // The treatment types a CHARGE («+ הוסף טיפול») may carry: the plan list without the plan-only
  // «טיפול תחלואה כפולה», which has no price yet — the source refuses a charge under an unknown type.
  // «אינטייק פסיכיאטרי» IS a charge type (Sandra 13/12: «צריך … כטיפול לגבייה») — under its priced key «אינטייק».
  function chargeServiceTypes() { return SERVICE_TYPES.filter(function (s) { return s !== DUAL_DIAGNOSIS_LABEL; }); }
  var LOCATIONS = ['רעננה הפרדס', 'רעננה אשר', 'רמות השבים', 'קיסריה גמילה', 'קיסריה עפרוני'];
  // איש קשר של ליד (2026-11-21, CHANGELOG-lead-contact-person.md): who called for the patient.
  // The relation list is the Dashboard CRM's (CONTACT_RELATIONS there); «אחר» opens a free text.
  // Three optional lead columns (contactName / contactPhone / contactRelation); the source
  // re-validates every write. The contact phone is NEVER a patient match key.
  var CONTACT_RELATIONS = ['מטופל', 'אמא', 'אבא', 'אח/אחות', 'בן/בת', 'בן/בת זוג', 'סבא/סבתא', 'קרוב משפחה', 'חבר/חברה', 'עו"ס', 'אחר'];
  var CONTACT_RELATION_OTHER = 'אחר';
  /* «רונית (אמא) · 0501234567» — '' when the lead has no contact person. Plain text (callers escape). */
  function leadContactText(l) {
    if (!l) return '';
    var name = String(l.contactName || '').trim(), rel = String(l.contactRelation || '').trim(), phone = String(l.contactPhone || '').trim();
    var who = name ? name + (rel ? ' (' + rel + ')' : '') : rel;
    return [who, phone].filter(Boolean).join(' · ');
  }
  /* The contact person carried onto the patient's «הערות» when a lead becomes a patient (the
   * lead row leaves the Leads sheet then). No Clients column, and never treatmentContactPhone:
   * that one is a cross-app match key for the PATIENT. */
  function leadContactNote(l) { var t = leadContactText(l); return t ? 'איש קשר: ' + t : ''; }
  // בית מועדף: closed set of exact labels. Mirrors PREFERRED_HOUSES in
  // apps-script/Code.gs (the server re-validates every write) and the
  // <option>s in index.html. '' = none.
  var PREFERRED_HOUSES = ['קיסריה עפרוני', 'קיסריה ריהאב', 'רעננה אשר', 'רעננה הפרדס', 'רמות השבים'];
  function preferredHouseOrBlank(v) {
    if (typeof v !== 'string') return '';
    var s = v.trim();
    return PREFERRED_HOUSES.indexOf(s) >= 0 ? s : '';
  }
  // אופן חיוב (billingMode, 2026-11-04): stable keys, Hebrew at render time.
  // 'package' = חבילה / חודשי (the renewal cycle — every legacy / blank row);
  // 'per_session' = תשלום לפי טיפול (pays before each single session: no renewal
  // cycle, never overdue, no collection row, excluded from the money KPIs).
  // Mirrors BILLING_MODES in apps-script/Code.gs; the server re-validates.
  var BILLING_MODES = ['package', 'per_session'];
  var BILLING_MODE_HE = { package: 'חבילה / חודשי', per_session: 'תשלום לפי טיפול' };
  function billingModeOf(v) { var s = typeof v === 'string' ? v.trim() : ''; return BILLING_MODES.indexOf(s) >= 0 ? s : 'package'; }
  // the STORED form: a legacy / blank cell stays blank (never rewritten to 'package' by a save — no migration)
  function billingModeStored(v) { var s = typeof v === 'string' ? v.trim() : ''; return BILLING_MODES.indexOf(s) >= 0 ? s : ''; }
  function isPerSession(c) { return !!c && billingModeOf(c.billingMode) === 'per_session'; }
  // סוג מטופל (2026-11-18, CHANGELOG-patient-type-tabs.md): the «מטופלים» tab split.
  // Rules live in public/patient-type.js (pure, tested). Fail-soft: if that module
  // did not load, every patient is shown under «הכול» only and no override is lost
  // (an unknown stored value is passed through untouched on save).
  function patientTypeApi() { return (typeof window !== 'undefined' && window.PatientType) || null; }
  function patientTypeOverrideOrBlank(v) {
    var api = patientTypeApi();
    if (api) return api.overrideOrBlank(v);
    return typeof v === 'string' ? v.trim() : '';
  }
  function patientTypeOf(c) {
    var api = patientTypeApi();
    return api ? api.classify(c, state.oneTimeSessions) : { type: '', manual: false };
  }
  // Suggestion rule for the one-click chip «סמן כתשלום לפי טיפול?» (NO automatic
  // flip, no migration): an active client whose ONLY service is פרטני, still billed
  // as a package, with no package evidence — no monthly amount AND no paid monthly
  // base payment row at all. A client with a monthly amount is never suggested
  // (Vered flips those by hand in עריכה if they really pay per visit).
  /* «מעקב פסיכיאטרי לפי צורך» (Oren, 01/12/2026, point 2; CHANGELOG-psychiatric-as-needed.md): a patient
   * whose ONLY service is מעקב פסיכיאטרי comes when needed and pays per visit — billed as a monthly
   * package they show «עצור טיפול» forever. Such a client is suggested the per-session mode too, WHATEVER
   * the price (a psychiatric visit has a price of its own) and whatever was paid before. Still one click,
   * never automatic. */
  function isPsychiatricOnly(c) {
    var services = c ? parseServices(c.serviceType) : [];
    return services.length === 1 && services[0] === 'מעקב פסיכיאטרי';
  }
  function suggestPerSession(c) {
    if (!c || isPerSession(c) || c.status === 'סיים טיפול' || c.status === 'לא פעיל') return false;
    if (isPsychiatricOnly(c)) return true;
    var services = parseServices(c.serviceType);
    if (services.length !== 1 || services[0] !== 'פרטני') return false;
    if (toNum(c.pricePerSession) > 0) return false;
    var paidPackage = (state.payments || []).some(function (p) {
      return p && p.clientId === c.id && p.status === 'paid' && p.billingType === 'monthly' && paymentKindFromId(p.id).kind === 'base';
    });
    return !paidPackage;
  }

  var HOUSE_OF_ORIGIN_LABELS = {
    raanana_pardes: 'רעננה הפרדס',
    raanana:  'רעננה אשר',
    ramot:    'רמות השבים',
    kisaria_gmila: 'קיסריה גמילה',
    efroni:   'קיסריה עפרוני',
    rehab:    'קיסריה ריהאב',
    external: 'חיצוני',
    // 'pardes' is the ecosystem's canonical id for רעננה הפרדס (what the
    // dashboard sends); the stable stored key here is raanana_pardes
    // (Code.gs remaps inbound createLead). Display alias so rows written
    // verbatim before the remap still label.
    pardes:   'רעננה הפרדס'
  };
  function houseOfOriginLabel(v) {
    var s = String(v == null ? '' : v).trim();
    return HOUSE_OF_ORIGIN_LABELS[s] || '';
  }

  var DAY_CENTER_LOCATION = 'רעננה הפרדס';

  var STAGES = [
    { id: 'new',        he: 'פרטים אישיים' },
    { id: 'intro',      he: 'שיחת היכרות' },
    { id: 'agreement',  he: 'תוכנית טיפול' }
  ];
  var STAGE_ALIASES = { 'הסכם נחתם': 'agreement' };
  var NOT_RELEVANT_HE = 'לא רלוונטי';

  function heToId(he) {
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].he === he) return STAGES[i].id;
    if (STAGE_ALIASES[he]) return STAGE_ALIASES[he];
    if (he === NOT_RELEVANT_HE) return 'not_relevant';
    return 'new';
  }
  function idToHe(id) {
    for (var i = 0; i < STAGES.length; i++) if (STAGES[i].id === id) return STAGES[i].he;
    if (id === 'not_relevant') return NOT_RELEVANT_HE;
    return STAGES[0].he;
  }

  function parseServices(v) {
    if (!v) return [];
    if (Array.isArray(v)) return v.map(function (s) { return String(s).trim(); }).filter(Boolean);
    return String(v).split(',').map(function (s) { return s.trim(); }).filter(Boolean);
  }
  function formatServices(arr) { return (arr || []).join(', '); }
  function hasDayCenter(arr) {
    var svcs = parseServices(arr);
    for (var i = 0; i < svcs.length; i++) {
      if (DAY_CENTER_ALIASES.indexOf(svcs[i]) !== -1) return true;
    }
    return false;
  }
  // Display-only: map a legacy day-center service string to DAY_CENTER_LABEL.
  // Does NOT change stored values or compares; other types pass through.
  function serviceLabel(s) { return hasDayCenter([s]) ? DAY_CENTER_LABEL : (s === PSYCH_INTAKE_KEY ? PSYCH_INTAKE_LABEL : s); }
  // Display text of a stored service list (never written back: formatServices is the storage form).
  function servicesText(v) { return parseServices(v).map(serviceLabel).join(', '); }
  function wholeSessions(v) { var n = Math.round(toNum(v)); return n < 0 ? 0 : n; }

  function parseSessionsBreakdown(v, services) {
    var out = {};
    if (!v && v !== 0) return out;
    if (typeof v === 'object' && !Array.isArray(v)) {
      Object.keys(v).forEach(function (k) { if (k !== '_units') out[k] = wholeSessions(v[k]); });
      return out;
    }
    var s = String(v).trim();
    if (s && s.charAt(0) === '{') {
      try {
        var parsed = JSON.parse(s);
        Object.keys(parsed).forEach(function (k) { if (k !== '_units') out[k] = wholeSessions(parsed[k]); });
        return out;
      } catch (_) {}
    }
    var list = parseServices(services);
    var n = wholeSessions(s);
    if (list.length === 1) { out[list[0]] = n; return out; }
    if (n) out._total = n;
    return out;
  }
  // Serialize the service→count breakdown, attaching any valid per-service unit
  // overrides under the reserved `_units` key (omitted when none apply, so
  // override-free records are unchanged). Mirrors charges-logic attachSessionsUnits.
  function formatSessionsBreakdown(b, units) {
    var obj = {};
    Object.keys(b || {}).forEach(function (k) { if (k !== '_units') obj[k] = b[k]; });
    var u = {};
    Object.keys(units || {}).forEach(function (k) {
      var val = String(units[k] == null ? '' : units[k]).trim();
      if (isSessionUnit(val)) u[k] = val;
    });
    if (Object.keys(u).length) obj._units = u;
    return JSON.stringify(obj);
  }
  function totalSessions(v, services) {
    var b = parseSessionsBreakdown(v, services);
    return Object.keys(b).reduce(function (s, k) { return s + wholeSessions(b[k]); }, 0);
  }

  // --- state -------------------------------------------------------------
  var state = {
    role: 'viewer',
    user: '',       // the name inside this device's session cookie (GET /api/me); '' = user-less (legacy) session
    moneyScope: 'full', // OP-CRM-3A: server-decided ('full' | 'ops'), read from /api/me before the app opens. UI-only: the server strips/refuses money for an ops session regardless of this flag
    // 2026-12-01 (CHANGELOG-collections-roles-verification.md): a payment CONTROLLER session (אורטל / שלומית) sees ONLY
    // «אימות תשלומים». UI-only as well: the server refuses every other call for such a session (controllerGate).
    controller: false,
    collectionsOwner: '', // the collections owner ROLE holder's name, from GET /api/me — no copy lives in the browser
    collectionsOwners: [], // every holder of that role (2026-12-03: אורן and ורד), from GET /api/me
    verifications: null,  // getPaymentVerifications items; null = not loaded / unavailable (never read as «nothing waits»)
    // 2026-12-02 (CHANGELOG-names-without-pin.md): the names that are switched ON right now (GET /api/users — a
    // personal-PIN name whose Railway variable was removed is not in it). null = unknown → every name is offered.
    activeUsers: null,
    view: 'dashboard',
    leads: [],
    clients: [],
    payments: [],
    charges: [],
    stopFlags: [],  // stop-treatment flags from the therapists app (await confirmation)
    myStopAlerts: [], // this app's own stop/resume alert rows (id/clientId/status/type), seeded cross-session from getMyStopAlerts and updated optimistically — drives the sent/standing chip on overdue rows
    extraRequests: [], // over-package extra-session requests from the therapists app (await Vered approval)
    retained: [],   // lead-retention list (not_relevant + finished)
    removedClients: null, // un-restored Clients-removed tombstones; null = not yet fetched, 'loading' = in flight
    credits: null,        // credits/refunds ledger rows; null = not yet fetched, 'loading' = in flight
    creditsError: '',     // last ledger load failure (the ledger fails SOFT — everything else still loads)
    dataVersion: null, // Clients data version from getData, echoed back on saveAll (staleness signal); null = server didn't send one (fail-open: save never flagged stale)
    leadSearch: '',
    dashSearch: '',   // cross-tab patient locator on the dashboard (איתור מטופל)
    globalSearch: '',  // «חיפוש מטופל» pinned at the top of «היום שלי» (name or phone)
    clientSearch: '',
    retentionSearch: '',
    inactiveSearch: '',
    billingSearch: '',
    clientTab: 'all',
    clientType: 'all', // «מטופלים» patient-type tab: 'all' | PatientType.TYPES (2026-11-18)
    billingDate: '',
    /* הכנסות חודשיות (monthly revenue) — a SEPARATE view from the daily
     * גבייה worklist, which keeps its own billingDate/billingSearch above
     * and is not touched by any of this. */
    revenueMonth: '',      // 'YYYY-MM'; defaults to the current month
    revenueSearch: '',     // per-tab name search, same idiom as the other tabs
    revenueExpanded: {},   // detail row key -> expanded (bool)
    sessionLog: null,    // SessionLog rows for the payout view; null = not yet fetched
    sessionLogLoading: false,
    sessionLogError: '',
    therapistNames: [],  // names-only TherapistRates roster for the plan UI (fail-soft [])
    oneTimeSessions: null, // טיפולים חד פעמיים (getOneTimeSessions); null = not loaded — never shown as «none»
    leadMeetings: null,    // פגישות לידים (getLeadMeetings); null = not loaded — never shown as «none»
    leadMeetingCanReport: false, // «דיווח תוצאת פגישה» — off until the source says so
    leadMeetingAddresses: null, // clinic location → address (from the source; module fallback)
    therapistPhones: {},   // therapist name → 05XXXXXXXX (from the therapists app; {} = WhatsApp asks)
    payoutMonth: '',     // 'YYYY-MM' for the payout view; defaults to current month
    payoutSearch: '',    // per-tab name search (therapist name) for the payout view
    payoutExpanded: {},  // therapist name -> expanded session detail (bool)
    continuationRoster: null, // admitted-patient roster (from dashboard); null = not yet fetched
    continuationRows: [],     // מסלול המשך workflow rows (from getContinuation)
    tasks: null,              // CRM tasks (getTasks); null = not loaded / unavailable (OP-CRM-3B)
    offers: null,             // price-free package-offer summaries (GET /api/offers); null = not loaded / not for this session
    activity: null,           // CRM activity events, newest first (getActivity); null = unavailable
    continuationLoading: false,
    continuationError: '',
    continuationRowsError: '',     // getContinuation failed: statuses unknown, never «טרם נוצר קשר» (R10)
    continuationSyncPreview: null, // R6: dry-run counters {ok,created,updated,cancelled}; null = not asked; 'loading'
    loadGaps: [],                  // R10: sources the last load could not read (shown as «מידע לא זמין»)
    continuationSearch: '',
    continuationSubjectId: '', // read-only navigation from a task; never match a patient by display name
    settings: { bankName: '', bankBranch: '', bankAccount: '', bankHolder: '' },
    loaded: false
  };

  var PAYMENT_STATUSES = [
    { id: 'paid',    he: 'שולם' },
    { id: 'partial', he: 'שולם חלקית' },
    { id: 'unpaid',  he: 'לא שולם' }
  ];
  var PAYMENT_STATUS_ALIASES = {
    'שולם': 'paid', paid: 'paid',
    'שולם חלקית': 'partial', partial: 'partial',
    'לא שולם': 'unpaid', unpaid: 'unpaid'
  };
  function normalizePaymentStatus(v) {
    var s = String(v == null ? '' : v).trim();
    return PAYMENT_STATUS_ALIASES[s] || PAYMENT_STATUS_ALIASES[s.toLowerCase()] || 'unpaid';
  }

  // Only an EXPLICIT partial/unpaid status is a billing problem.
  // Empty/legacy status = assumed paid (no false alarm for old patients).
  function hasBillingProblem(c) {
    if (!c) return false;
    var raw = String(c.paymentStatus == null ? '' : c.paymentStatus).trim();
    if (!raw) return false;
    var st = PAYMENT_STATUS_ALIASES[raw] || PAYMENT_STATUS_ALIASES[raw.toLowerCase()] || '';
    return st === 'partial' || st === 'unpaid';
  }

  // --- utils -------------------------------------------------------------
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.from((root || document).querySelectorAll(sel)); }
  function uid() { return 'id_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8); }

  /* --- busy ("working…") indicator ----------------------------------------
   * Thin adapters over public/busy.js (window.Busy). Every control that
   * triggers a write or a reload goes through one of these, so a user always
   * sees that the app is working and a second click cannot fire a second
   * request. They only wrap: no payload, no business logic, no change to the
   * single-flight / recovery handling of the durable operations.
   *
   *   busyRun(el, fn)  — run fn with el busy until its promise settles.
   *                      Returns a promise; a click while el is busy is
   *                      dropped (fn is never called).
   *   busyStart/busyEnd — the two halves, for the existing
   *                      "disable the submit, re-enable it in .finally()"
   *                      validation flows with their early returns.
   *   busyIs(el)       — is this control mid-action?
   * Each degrades to the previous plain disabled toggle if busy.js is missing.
   */
  function busyApi() {
    return (typeof window !== 'undefined' && window && window.Busy) || null;
  }
  function busyRun(el, fn) {
    var B = busyApi();
    if (B) return B.withBusy(el, fn);
    return Promise.resolve().then(fn);
  }
  function busyStart(el) {
    if (!el) return;
    var B = busyApi();
    if (B) B.setBusy(el);
    else el.disabled = true;
  }
  function busyEnd(el) {
    if (!el) return;
    var B = busyApi();
    if (B) B.clearBusy(el);
    else el.disabled = false;
  }
  function busyIs(el) {
    if (!el) return false;
    // A plainly disabled control is "not actionable" exactly as before; busy.js
    // adds the in-flight case for controls it is holding.
    if (el.disabled) return true;
    var B = busyApi();
    return B ? B.isBusy(el) : false;
  }
  function today() {
    var d = new Date();
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }
  function fmtDate(v) {
    if (!v) return '';
    var s = String(v);
    if (s.indexOf('T') !== -1) s = s.split('T')[0];
    return s;
  }
  // Display date as DD/MM/YYYY
  function displayDate(v) {
    var s = fmtDate(v);
    if (!s) return '';
    var parts = s.split('-');
    if (parts.length !== 3) return s;
    return parts[2] + '/' + parts[1] + '/' + parts[0];
  }
  // Format money with comma + ₪ sign — consistent format everywhere
  function money(n) {
    if (!isFinite(n)) return '₪0';
    return '₪' + Math.round(n).toLocaleString('he-IL');
  }
  function toNum(v) {
    if (v === '' || v === null || v === undefined) return 0;
    var n = Number(v);
    return isFinite(n) ? n : 0;
  }
  function monthlyRevenue(c) { return toNum(c.pricePerSession); }
  // Session-frequency unit per treatment type — psychiatric follow-up is monthly,
  // all others weekly. Mirrors sessionFrequencyUnit in public/charges-logic.js.
  function sessionFrequencyUnit(serviceType) {
    return serviceType === 'מעקב פסיכיאטרי' ? 'חודש' : 'שבוע';
  }
  // Closed set of frequency units («שבועיים» = once every two weeks, 2026-11-25).
  // Mirrors SESSION_UNITS in public/charges-logic.js and apps-script/Code.gs.
  var SESSION_UNITS = ['שבוע', 'שבועיים', 'חודש'];
  // A function declaration (hoisted) that does not read SESSION_UNITS, so it is
  // safe from formatSessionsBreakdown above even before this var is assigned.
  function isSessionUnit(u) { return u === 'שבוע' || u === 'שבועיים' || u === 'חודש'; }
  // Resolve the unit for a service: a valid per-patient override wins, else the
  // by-type default. Mirrors sessionUnitFor in public/charges-logic.js.
  function sessionUnitFor(serviceType, units) {
    var u = units && units[serviceType];
    return isSessionUnit(u) ? u : sessionFrequencyUnit(serviceType);
  }
  // Extract per-service unit overrides from a stored sessionsPerWeek value
  // (object or JSON string); overrides live under the reserved `_units` key.
  // Mirrors parseSessionsUnits in public/charges-logic.js.
  function parseSessionsUnits(v) {
    var out = {};
    if (!v) return out;
    var obj = null;
    if (typeof v === 'object' && !Array.isArray(v)) obj = v;
    else {
      var s = String(v).trim();
      if (s && s.charAt(0) === '{') { try { obj = JSON.parse(s); } catch (_) {} }
    }
    if (obj && obj._units && typeof obj._units === 'object') {
      Object.keys(obj._units).forEach(function (k) {
        var u = String(obj._units[k] == null ? '' : obj._units[k]).trim();
        if (isSessionUnit(u)) out[k] = u;
      });
    }
    return out;
  }
  function toast(msg, isError) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('error', !!isError);
    t.hidden = false;
    clearTimeout(toast._tid);
    toast._tid = setTimeout(function () { t.hidden = true; }, 2600);
  }
  // Add 30 days to an ISO date string, return ISO string
  function addDays(isoDate, days) {
    if (!isoDate) return '';
    var d = new Date(isoDate);
    if (isNaN(d)) return '';
    d.setDate(d.getDate() + days);
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  // Add 1 calendar month to an ISO date string
  function addMonth(isoDate) {
    if (!isoDate) return '';
    var d = new Date(isoDate);
    if (isNaN(d)) return '';
    var origDay = d.getDate();
    d.setMonth(d.getMonth() + 1);
    // Handle edge case: Jan 31 + 1 month -> Mar 3 (skips Feb). Cap at last day of target month.
    if (d.getDate() !== origDay) d.setDate(0);
    var m = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return d.getFullYear() + '-' + m + '-' + day;
  }

  // The ISO due-date of a client's next monthly renewal. Prefers the stored
  // nextBillingDate — the SAME value the גבייה הבאה chip shows — so the renewal
  // alert/button never diverge from the chip. Falls back to anchor + 1 month with
  // short-month clamp for legacy rows saved before nextBillingDate was persisted.
  // Anchor precedence: packageChangeDate (a שינוי חבילה re-anchors the cycle),
  // else last payment date, else start date. Mirrors nextRenewalDueDate in
  // public/charges-logic.js — keep both in sync. Shared by renewalInfo()'s banner
  // and the "חידוש ותשלום" button so they never diverge.
  function nextRenewalDueDate(c) {
    if (!c) return '';
    if (c.nextBillingDate) return c.nextBillingDate;
    var anchor = c.packageChangeDate || c.paymentDate || c.startDate || '';
    if (!anchor) return '';
    return addMonth(anchor);
  }

  // Days between two ISO dates (b - a). Negative if a is after b.
  function daysBetween(aIso, bIso) {
    if (!aIso || !bIso) return null;
    var a = new Date(aIso);
    var b = new Date(bIso);
    if (isNaN(a) || isNaN(b)) return null;
    return Math.round((b - a) / 86400000);
  }

  // Compute renewal info for a client.
  // Returns { renewalDate, daysLeft, status: 'overdue'|'due_soon'|'ok'|'unknown' }
  // The renewal date anchors on nextRenewalDueDate(c) — i.e. the stored
  // nextBillingDate, the SAME value the גבייה הבאה chip shows — so the alert and
  // the chip read one source and never diverge. No independent addMonth recompute.
  // Source of truth for "is the current month settled?" is the actual base
  // payment row — the SAME lookup the paid/unpaid badge uses — not the
  // denormalized paymentStatus flag. Without this the banner screamed "overdue"
  // on a month that was already paid (the row says paid, but the next-billing
  // date had quietly slipped into the past).
  //   - If the current month's base row is paid: that month is settled. The
  //     banner counts toward the stored next-billing date (ok/due_soon), clamps a
  //     negative gap to 0, and is NEVER overdue.
  //   - If the current month is not yet due (today < its base due date) and the
  //     PREVIOUS month's base row is paid: the client is simply between cycles —
  //     due_soon counting to the current-month due date, never overdue. Without
  //     this, a stale stored date turned every card red on the 1st.
  //   - Otherwise: stored next-billing date + hasBillingProblem. Overdue stays
  //     reserved for an explicit unpaid/partial paymentStatus, or a due date
  //     that already passed without a paid row.
  /* An open PARTIAL payment with an agreed balance date (2026-12-02, CHANGELOG-partial-payment-balance.md):
   * the client's latest such base monthly row. { row, due, paid, balance, until, late } or null.
   * Until `until` the balance is an arrangement (status 'balance_pending': no «עצור טיפול», the therapists
   * app keeps booking — mirror of _rowOwed in Code.gs); from the day after it is overdue as any debt. */
  function balanceArrangement(c) {
    if (!c) return null;
    var best = null;
    for (var i = 0; i < state.payments.length; i++) {
      var p = state.payments[i];
      if (!p || String(p.clientId) !== String(c.id) || p.status !== 'partial' || !fmtDate(p.balanceDueDate)) continue;
      if (p.billingType === 'one_time' || paymentKindFromId(p.id).kind !== 'base') continue;
      if (!best || fmtDate(p.dueDate) > fmtDate(best.dueDate)) best = p;
    }
    if (!best) return null;
    var due = toNum(best.amountDue), paid = toNum(best.amountPaid), until = fmtDate(best.balanceDueDate);
    var balance = Math.max(0, due - paid);
    if (!(balance > 0)) return null;
    return { row: best, due: due, paid: paid, balance: balance, until: until, late: until < today() };
  }
  /* The state of the client's latest stop alert, for «לוודא שהטיפול נעצר»: '' (none standing) | 'sent'
   * (unread in the therapists app) | 'handled' (read there), with the sessions reported since it was sent. */
  function stopAlertProgress(c) {
    var a = c ? latestAlertFor(c.id) : null;
    if (!a || (a.type || 'stop') !== 'stop' || !(a.status === 'unread' || a.status === 'read')) return { state: '' };
    var n = Number(a.sessionsSince);
    return { state: a.status === 'read' ? 'handled' : 'sent', sentOn: fmtDate(a.sentOn), sessionsSince: isFinite(n) && n > 0 ? n : 0 };
  }
  // An overdue result also says whether the debt is an unpaid agreed BALANCE and where the stop alert stands.
  function withOverdueContext(c, info) {
    if (info.status === 'overdue') {
      var late = balanceArrangement(c);
      if (late && late.late) info.balance = late;
      info.stop = stopAlertProgress(c);
    }
    return info;
  }
  function renewalInfo(c) {
    if (!c || c.status === 'סיים טיפול' || c.status === 'לא פעיל') return { status: 'unknown' };
    // OP-CRM-3A: an operational session never receives payments / billing dates,
    // so a collection state cannot be derived for it — never show a false
    // «לא שולם» / «עצור טיפול» from stripped data.
    if (isOpsScope()) return { status: 'unknown' };
    // תשלום לפי טיפול: no renewal cycle at all — never overdue / due_soon, no
    // collection row, no «תשלומים באיחור», no money KPI. The package math below is
    // untouched for every package client.
    if (isPerSession(c)) return { status: 'per_session' };
    var renewal = nextRenewalDueDate(c);
    if (!renewal) return { status: 'unknown' };
    var daysLeft = daysBetween(today(), renewal);
    var curDue = currentMonthBaseDueDate(c);
    // Paid-up follows the billing CYCLE (packagePaidState: nextBillingDate
    // still ahead), not a calendar-month Payments row — a cycle paid across a
    // month boundary has no current-calendar-month row yet is fully settled.
    var paidThisMonth = packagePaidState(c, today()).paid;
    var status;
    // An open partial payment with an agreed balance date decides the status on its own — the same rule
    // as the therapists-app debt gate (_rowOwed): not yet due → count to its date (no «עצור טיפול»);
    // past it → overdue, whatever the billing date says (the stored date may still read «today»).
    var arrangement = balanceArrangement(c);
    if (arrangement && !arrangement.late) {
      return { renewalDate: arrangement.until, daysLeft: daysBetween(today(), arrangement.until), status: 'balance_pending', balance: arrangement };
    }
    if (arrangement) return withOverdueContext(c, { renewalDate: arrangement.until, daysLeft: daysBetween(today(), arrangement.until), status: 'overdue' });
    if (paidThisMonth) {
      // The current cycle is settled. Clamp a negative gap to 0 ("renew today")
      // so stale data can't produce nonsense like "renew in -5 days", and so
      // paid never => overdue.
      if (daysLeft === null) {
        status = 'unknown';
      } else {
        if (daysLeft < 0) daysLeft = 0;
        status = daysLeft <= 7 ? 'due_soon' : 'ok';
      }
    } else {
      if (hasBillingProblem(c)) {
        // Explicitly marked partial/unpaid - overdue
        status = 'overdue';
      } else if (today() < curDue && prevMonthBasePaid(c)) {
        // Between cycles: this month's payment simply hasn't come due yet and
        // last month is settled. Count to the CURRENT month's due date (the
        // stored renewal anchor may be stale — repaired separately server-side).
        renewal = curDue;
        daysLeft = daysBetween(today(), curDue);
        status = 'due_soon';
      } else if (daysLeft === null) {
        status = 'unknown';
      } else if (daysLeft < 0) {
        status = 'overdue';
      } else if (daysLeft <= 7) {
        status = 'due_soon';
      } else {
        status = 'ok';
      }
    }
    return withOverdueContext(c, { renewalDate: renewal, daysLeft: daysLeft, status: status });
  }

  // Resolve the previous month's actual billing day before the exact-cycle
  // lookup. A month-only legacy ID does not make every day the same cycle.
  function prevMonthBasePaid(c) {
    var t = today();
    var y = parseInt(t.slice(0, 4), 10);
    var m = parseInt(t.slice(5, 7), 10);
    if (!isFinite(y) || !isFinite(m)) return false;
    m -= 1;
    if (m < 1) { m = 12; y -= 1; }
    var prevIso = nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01');
    if (!prevIso) return false;
    return paymentForClientOn(c, prevIso).status === 'paid';
  }

  // Urgency tier from a renewalInfo() status: 0 = overdue/red, 1 = due_soon,
  // 2 = everyone else. Mirrors urgencyTier in public/charges-logic.js.
  function urgencyTier(status) {
    if (status === 'overdue') return 0;
    if (status === 'due_soon' || status === 'balance_pending') return 1;
    return 2;
  }
  // Stable comparator over decorated card entries { tier, daysLeft, index }:
  // lower tier first; within red + due_soon ascending daysLeft (most overdue /
  // soonest first, null last); ties fall back to original index (stable).
  // Mirrors compareCardUrgency in public/charges-logic.js.
  function compareCardUrgency(a, b) {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (a.tier !== 2) {
      var da = a.daysLeft == null ? Infinity : a.daysLeft;
      var db = b.daysLeft == null ? Infinity : b.daysLeft;
      if (da !== db) return da - db;
    }
    return a.index - b.index;
  }

  // --- API ---------------------------------------------------------------
  // Auth is a server-signed HttpOnly session cookie minted by POST
  // /api/verify-pin (7 days). Every data route requires it; there is no
  // client-trusted "logged in" flag. If the cookie is missing or expired the
  // server answers 401 and the ONE handler below sends the user back to the
  // PIN screen — on load, and whenever a session expires mid-use.
  // --- Price / pay constants (treatment-map.js, therapist-pay.js, therapist-payout.js) ---
  // Not public assets: the server serves them only to a signed-in session, so they are
  // fetched after sign-in and DROPPED (script nodes + globals) on logout / 401, so a shared
  // device does not keep rates in memory behind the PIN screen.
  var PROTECTED_GLOBALS = ['TreatmentMap', 'TherapistPay', 'TherapistPayout'];
  var protectedScripts = null;     // Promise while loaded / loading
  function loadProtectedScripts() {
    if (protectedScripts) return protectedScripts;
    var meta = document.querySelector('meta[name="ezone-protected-scripts"]');
    var list = meta ? String(meta.getAttribute('content') || '').split(/\s+/).filter(Boolean) : [];
    protectedScripts = list.reduce(function (chain, src) {
      return chain.then(function () {
        return new Promise(function (resolve, reject) {
          var el = document.createElement('script');
          el.src = src; el.async = false; el.setAttribute('data-protected', '1');
          el.onload = function () { resolve(); };
          el.onerror = function () {
            el.remove();
            // OP-CRM-3A: the server refuses the price / pay constants (treatment-map.js,
            // therapist-pay.js) to an operational session (403); that is not a failure
            // for her — the payouts tab and the session modal are hidden.
            if (isOpsScope() && /(therapist-pay|treatment-map)\.js/.test(src)) { resolve(); return; }
            reject(new Error('protected_script_unavailable'));
          };
          document.head.appendChild(el);
        });
      });
    }, Promise.resolve()).catch(function (e) { protectedScripts = null; throw e; });
    return protectedScripts;
  }
  function dropProtectedScripts() {
    protectedScripts = null;
    // Belt and braces: ask the service worker to evict any stored copy under any spelling.
    try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage({ type: 'purge-protected' }); } catch (_) {}
    Array.prototype.slice.call(document.querySelectorAll('script[data-protected]')).forEach(function (el) { el.remove(); });
    PROTECTED_GLOBALS.forEach(function (g) { try { delete window[g]; } catch (_) { window[g] = undefined; } });
    var t = document.getElementById('sessionTherapist'); if (t) { t.textContent = ''; delete t.dataset.filled; }
    var c = document.getElementById('sessionClinicalType'); if (c) { c.textContent = ''; delete c.dataset.filled; }
  }
  function handleUnauthorized() {
    dropProtectedScripts();
    try { if (window.PackagePricing) window.PackagePricing.reset(); } catch (_) {}
    try { sessionStorage.removeItem('ez_role'); } catch (_) {}
    state.role = 'viewer';
    state.user = '';
    showPin();
  }
  // fetch() wrapper for the app's own API routes: a 401 flips to the PIN
  // screen and throws, so no caller ever tries to parse an unauthorized
  // response as data. /api/verify-pin does NOT use it (there a 401 simply
  // means "wrong PIN").
  async function apiFetch(url, opts) {
    var r = await fetch(url, opts);
    if (r.status === 401) { handleUnauthorized(); throw new Error('unauthorized'); }
    return r;
  }
  // fresh: bypass the proxy's 60s getData cache (?fresh=1) — used by the
  // reload after a stale-save conflict, where the tab's picture is known wrong.
  async function apiLoad(fresh) {
    var r = await apiFetch(fresh ? '/api/sheets?fresh=1' : '/api/sheets', { cache: 'no-store' });
    var data = await r.json();
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiSave(payload) {
    if (financeUnavailable() && saveChangesMoney(payload)) throw financeRefusal();
    var r = await apiFetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    // Deploy-window guard (server.js / lib/backend-capabilities.js): the
    // proxy refused to forward this save because the backend has not yet
    // confirmed the new source. Nothing was written; the form stays open and
    // the person simply retries in a few minutes.
    if (r.status === 503 && data && data.error === 'backend_upgrade_pending') {
      var pending = new Error(BACKEND_UPGRADE_PENDING_MSG);
      pending.code = 'backend_upgrade_pending';
      throw pending;
    }
    if (data && data.error === 'lead_already_converted') {
      var converted = new Error('הפנייה כבר הועברה למטופלים בחלון אחר. לא נוצר כרטיס נוסף ולא נשלח תשלום. יש להמשיך מהכרטיס הקיים.');
      converted.code = 'lead_already_converted';
      throw converted;
    }
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  var BACKEND_UPGRADE_PENDING_MSG = 'המערכת בעדכון, נסי שוב בעוד מספר דקות';

  // `user` (optional) is the name the picker chose: the server re-issues the
  // cookie with that name inside the signed token (same 7-day TTL), accepting
  // it ONLY from its own allow-list. Without it the body is exactly {pin}.
  async function apiVerifyPin(pin, user) {
    var body = user ? { pin: pin, user: user } : { pin: pin };
    var r = await fetch('/api/verify-pin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    return r.ok && data.ok === true;
  }
  // The name inside this session's cookie ('' for a user-less session).
  // Session-gated: a 401 flips to the PIN screen like every data call.
  async function apiMe() {
    var r = await apiFetch('/api/me', { cache: 'no-store' });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    // OP-CRM-3A: the SERVER decides the money scope from the signed cookie; the
    // browser only uses it to hide money tabs/fields (enforcement is server-side,
    // fail-closed: anything but 'full' is operational).
    state.moneyScope = data.moneyScope === 'full' ? 'full' : 'ops';
    state.controller = data.moneyScope === 'controller';
    state.collectionsOwner = typeof data.collectionsOwner === 'string' ? data.collectionsOwner : '';
    state.collectionsOwners = Array.isArray(data.collectionsOwners)
      ? data.collectionsOwners.filter(function (n) { return typeof n === 'string' && n; })
      : (state.collectionsOwner ? [state.collectionsOwner] : []);
    applyMoneyScopeUI();
    applyControllerUI();
    // the «אחראי» pickers offer only names that can sign in; soft — a failed read keeps every name offered
    apiUsers().then(function (u) { state.activeUsers = u; }).catch(function () {});
    return typeof data.user === 'string' ? data.user : '';
  }
  /* May this name be OFFERED as an assignee? A name that is switched off (no usable PIN — e.g. someone who
   * left) is not, except when the record being edited already holds it: history is shown, never blanked. */
  function assigneeOffered(name, keep) {
    return name === keep || !Array.isArray(state.activeUsers) || state.activeUsers.indexOf(name) >= 0;
  }
  function pruneAssigneeOptions(sel, keep) {
    if (!sel) return;
    Array.prototype.forEach.call(sel.options, function (o) {
      if (!o.value || o.hasAttribute('data-legacy')) return;
      var off = !assigneeOffered(o.value, keep);
      o.hidden = off; o.disabled = off;
    });
  }
  /* A payment controller's whole app is «אימות תשלומים»: every other tab and the settings button are
   * hidden, and the view is pinned (setView). Idempotent; a non-controller session gets everything
   * back exactly as applyMoneyScopeUI left it. */
  function applyControllerUI() {
    var on = !!state.controller, was = document.body.classList.contains('controller-scope');
    document.body.classList.toggle('controller-scope', on);
    var vt = $('#verifyTab'); if (vt) vt.hidden = !on;
    if (!on) {
      if (was) {
        $$('.tab').forEach(function (t) { if (t.dataset.view !== 'verify') t.hidden = false; });
        applyMoneyScopeUI();
        if (state.view === 'verify') setView('dashboard');
      }
      return;
    }
    $$('.tab').forEach(function (t) { if (t.dataset.view !== 'verify') t.hidden = true; });
    var sb = $('#settingsBtn'); if (sb) sb.hidden = true;
    if (state.view !== 'verify') setView('verify');
  }
  var MONEY_FORM_FIELDS = ['pricePerSession', 'paymentStatus', 'paymentDate', 'billingDay', 'billingType', 'bundleSize', 'bundlePrice', 'paymentLink', 'billingMode'];
  var MONEY_SECTION_TITLES = ['פרטי תשלום חבילה', 'פרטי חשבון בנק לגבייה', 'פרטי תשלום אחרון', 'הצעות מחיר — WhatsApp'];
  function isOpsScope() { return state.moneyScope !== 'full'; }

  /* R10 finance fail-closed (2026-11-07): when the last load could NOT read payments or charges, the
   * empty lists in state are PLACEHOLDERS, not «no payments». No money write may then be decided from
   * them: every money action is refused in the browser before it is sent, and a saveAll that changes a
   * client's money fields is refused too. Non-money work (leads, tasks, notes, continuation) goes on.
   * The list mirrors the WRITE actions of lib/money-scope.js MONEY_POST_ACTIONS (pinned by a test). */
  var FINANCE_SOURCE_LABELS = ['תשלומים', 'חיובים'];
  var FINANCE_WRITE_ACTIONS = [
    'savePayment', 'updatePayment', 'removePayment', 'removePaymentsForClient',
    'saveCharge', 'updateCharge', 'removeCharge', 'removeChargesForClient',
    'saveCredit', 'savePaymentAmountOverride', 'markForwarded', 'correctSessionOutcome',
    'saveSettings', 'repairStaleNextBilling', 'mergeClients',
    'reserveRenewal', 'applyRenewal', 'cancelRenewal', 'acknowledgeRenewal', 'resolveRenewalReview',
    'reserveExtraCharge', 'applyExtraCharge', 'acknowledgeExtraCharge', 'cancelExtraCharge', 'resolveExtraChargeReview',
    'createOneTimeSession', 'updateOneTimeSession', 'cancelOneTimeSession', 'markOneTimeSession',
    'advancePaidCycle'
  ];
  var CLIENT_MONEY_COMPARE = ['pricePerSession', 'paymentStatus', 'paymentDate', 'billingDay', 'billingType', 'bundleSize', 'bundlePrice', 'bundlePaid', 'paymentLink', 'billingMode', 'nextBillingDate'];
  var FINANCE_UNAVAILABLE_MSG = 'פעולה כספית חסומה: נתוני התשלומים / החיובים לא נטענו. רעננו את המסך ונסו שוב.';
  function financeUnavailable() {
    var gaps = Array.isArray(state.loadGaps) ? state.loadGaps : [];
    return FINANCE_SOURCE_LABELS.some(function (l) { return gaps.indexOf(l) >= 0; });
  }
  function financeRefusal() { var e = new Error(FINANCE_UNAVAILABLE_MSG); e.code = 'finance_unavailable'; return e; }
  function clientMoneyPrint(c) {
    return JSON.stringify(CLIENT_MONEY_COMPARE.map(function (k) { var v = c ? c[k] : ''; return v == null ? '' : String(v); }));
  }
  function snapshotLoadedMoney() {
    var m = {};
    state.clients.forEach(function (c) { if (c && c.id != null) m[String(c.id)] = clientMoneyPrint(c); });
    state.loadedClientMoney = m;
  }
  // a saveAll payload that would change a loaded client's money fields while finance is unreadable
  function saveChangesMoney(payload) {
    var loaded = state.loadedClientMoney || {};
    return (payload && Array.isArray(payload.clients) ? payload.clients : []).some(function (c) {
      var id = c && c.id != null ? String(c.id) : '';
      var cur = id && state.clients.find(function (x) { return String(x.id) === id; });
      return !!(id && Object.prototype.hasOwnProperty.call(loaded, id) && cur && clientMoneyPrint(cur) !== loaded[id]);
    });
  }
  /* Operational session: hide the money tabs / settings, and take the money
   * inputs out of every form (disabled inputs are not serialized, so the save
   * carries no money and the server keeps the stored values). Idempotent. */
  function applyMoneyScopeUI() {
    var ops = isOpsScope();
    document.body.classList.toggle('ops-scope', ops);
    ['billing', 'revenue', 'payouts', 'packages'].forEach(function (v) {
      var t = document.querySelector('.tab[data-view="' + v + '"]');
      if (t) t.hidden = ops;
    });
    var sb = $('#settingsBtn'); if (sb) sb.hidden = ops;
    MONEY_FORM_FIELDS.forEach(function (name) {
      $$('form [name="' + name + '"]').forEach(function (el) {
        if (ops) { el.dataset.moneyRequired = el.required ? '1' : ''; el.required = false; el.disabled = true; }
        else if (el.dataset.moneyRequired != null) { el.required = el.dataset.moneyRequired === '1'; el.disabled = false; }
        var lab = el.closest('label'); if (lab) lab.hidden = ops;
      });
    });
    $$('.form-section-title').forEach(function (el) {
      if (MONEY_SECTION_TITLES.indexOf(el.textContent.trim()) >= 0) el.hidden = ops;
    });
    if (ops && ['billing', 'revenue', 'payouts', 'packages'].indexOf(state.view) >= 0) setView('dashboard');
  }
  // The allow-listed names the picker offers (lib/users.js, via the server —
  // the client keeps no copy that could drift).
  async function apiUsers() {
    var r = await apiFetch('/api/users', { cache: 'no-store' });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return Array.isArray(data.users) ? data.users.filter(function (u) { return typeof u === 'string' && u; }) : [];
  }

  // Price-free offer summaries (GET /api/offers): full-money-scope sessions only; null = unavailable.
  async function apiGetOffers() {
    var r = await apiFetch('/api/offers', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return Array.isArray(data.offers) ? data.offers : [];
  }
  // Names-only therapist roster (no rates) for the plan UI's therapist pickers.
  async function apiGetTherapistNames() {
    var r = await apiFetch('/api/sheets?action=getTherapistNames', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return { names: Array.isArray(data.names) ? data.names : [] };
  }
  function offersReload() {
    if (isOpsScope()) { state.offers = null; return Promise.resolve(null); }
    return apiGetOffers().then(function (o) { state.offers = o; return o; }).catch(function (e) { console.warn('[ezone] offers failed:', e.message); state.offers = null; return null; });
  }
  async function apiLoadSettings() {
    try {
      var r = await apiFetch('/api/sheets?action=getSettings', { cache: 'no-store' });
      var data = await r.json();
      if (!r.ok || data.ok === false) return {};
      return data.settings || {};
    } catch (_) { return {}; }
  }
  async function apiSaveSettings(settings) {
    // settings that failed to load are blanks in state: saving them would erase the stored bank details
    if ((state.loadGaps || []).indexOf('הגדרות') >= 0) throw new Error('ההגדרות לא נטענו — לא ניתן לשמור. רעננו את המסך ונסו שוב.');
    var r = await apiFetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveSettings', settings: settings })
    });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }

  function normalizeLeadFromSheet(row) {
    var services = formatServices(parseServices(row.serviceType));
    return {
      id: row.id || uid(),
      name: row.name || '',
      phone: recoverPhone(row.phone),
      serviceType: services,
      location: row.location || '',
      note: row.note || '',
      stage: heToId(row.stage || ''),
      sessionsPerWeek: parseSessionsBreakdown(row.sessionsPerWeek, services),
      sessionsUnit: parseSessionsUnits(row.sessionsPerWeek),
      pricePerSession: row.pricePerSession === '' ? '' : toNum(row.pricePerSession),
      startDate: fmtDate(row.startDate),
      created: fmtDate(row.created) || today(),
      introDateTime: row.introDateTime || '',
      // billing info when lead becomes active
      paymentStatus: row.paymentStatus || '',   // 'paid' | 'partial' | 'unpaid'
      paymentDate: fmtDate(row.paymentDate),
      nextBillingDate: fmtDate(row.nextBillingDate),
      house_of_origin: row.house_of_origin || '',
      // משוייך ל (assigned-to): staff member the lead is assigned to.
      assignedTo: row.assignedTo || '',
      // who/when stamps (SERVER-OWNED, read-only here): carried so the tab
      // knows the version it loaded — the echoed updatedAt is what the
      // server compares for stale-save conflict refusal. Client-sent stamps
      // are never written as-is.
      updatedAt: row.updatedAt || '',
      updatedBy: row.updatedBy || '',
      // בית מועדף from the createLead handoff (read-only here; follows the lead
      // onto the client on activation).
      preferredHouse: preferredHouseOrBlank(row.preferredHouse),
      // איש קשר (optional): who called for the patient
      contactName: row.contactName || '',
      contactPhone: row.contactPhone ? recoverPhone(row.contactPhone) : '',
      contactRelation: row.contactRelation || '',
      // One client ID (SERVER-OWNED, read-only here): who this is in the Dashboard.
      dashboardPatientId: row.dashboardPatientId || '',
      dashboardPersonId: row.dashboardPersonId || '',
      dashboardLeadId: row.dashboardLeadId || ''
    };
  }
  // Plan-types save fix (2026-11-09, CHANGELOG-plan-types-save-fix.md): until
  // the fix, every save let the server overwrite a multi-type plan with the
  // single type derived from clinicalTreatmentType, while sessionsPerWeek kept
  // every picked type. READ-SIDE recovery of exactly that signature — a
  // clinical type is set, the stored serviceType is ONE of the per-type
  // frequency keys, and the other keys are known plan types — restores the
  // picked plan from the frequency keys (their saved order). Nothing is
  // written here; the next deliberate save stores the restored plan.
  function recoverPlanServices(row) {
    var stored = parseServices(row.serviceType);
    var clinical = String(row.clinicalTreatmentType == null ? '' : row.clinicalTreatmentType).trim();
    if (!clinical || stored.length !== 1) return stored;
    var raw = row.sessionsPerWeek, obj = null;
    if (raw && typeof raw === 'object') obj = raw;
    else if (typeof raw === 'string' && raw.trim().charAt(0) === '{') {
      try { obj = JSON.parse(raw); } catch (_) { obj = null; }
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return stored;
    var keys = Object.keys(obj).filter(function (k) { return k && k.charAt(0) !== '_'; });
    if (keys.length < 2 || keys.indexOf(stored[0]) < 0) return stored;
    var known = keys.every(function (k) {
      return k === stored[0] || SERVICE_TYPES.indexOf(k) >= 0 || DAY_CENTER_ALIASES.indexOf(k) >= 0;
    });
    return known ? keys : stored;
  }
  function normalizeClientFromSheet(row) {
    var services = formatServices(recoverPlanServices(row));
    return {
      id: row.id || uid(),
      name: row.name || '',
      phone: recoverPhone(row.phone),
      serviceType: services,
      location: row.location || '',
      sessionsPerWeek: parseSessionsBreakdown(row.sessionsPerWeek, services),
      sessionsUnit: parseSessionsUnits(row.sessionsPerWeek),
      pricePerSession: toNum(row.pricePerSession),
      startDate: fmtDate(row.startDate),
      status: row.status || 'פעיל',
      exitDate: fmtDate(row.exitDate),
      fromLead: row.fromLead || '',
      source: row.source || 'lead',
      notes: row.notes || '',
      billingType: 'monthly',
      billingDay: row.billingDay === '' || row.billingDay == null ? '' : toNum(row.billingDay),
      // payment info
      paymentStatus: row.paymentStatus || '',
      paymentDate: fmtDate(row.paymentDate),
      nextBillingDate: fmtDate(row.nextBillingDate),
      house_of_origin: row.house_of_origin || '',
      treatmentContactPhone: recoverPhone(row.treatmentContactPhone),
      payerName: row.payerName || '',
      payerPhone: recoverPhone(row.payerPhone),
      paymentLink: row.paymentLink || '',
      // data-layer passthrough (task 4.5a): preserve the clinical type so a
      // dashboard save round-trips it (the server derives serviceType from it).
      clinicalTreatmentType: row.clinicalTreatmentType || '',
      // Server-managed monthly credit balance (session accounting). Read-only on
      // the card; the server owns it and ignores the value on saveAll.
      creditsOwed: toNum(row.creditsOwed) || 0,
      // שינוי חבילה: date the package was last changed. Re-anchors the renewal
      // cycle (see nextRenewalDueDate / renewalInfo). Blank for never-changed rows.
      packageChangeDate: fmtDate(row.packageChangeDate),
      // משוייך ל (assigned-to): staff member responsible, carried from the lead.
      assignedTo: row.assignedTo || '',
      // סכום גבייה ידני: manual collection-amount overrides, a { paymentId: amount }
      // map layered over the computed amount on גבייה open-balance rows. Parsed from
      // the JSON cell; blank/garbage -> {}. Read via effectivePaymentAmount(); the
      // package price / charge source rows are never touched.
      paymentAmountOverrides: parseAmountOverrides(row.paymentAmountOverrides),
      // who/when stamps (SERVER-OWNED, read-only here): carried so the tab
      // knows the version it loaded — the echoed updatedAt is what the
      // server compares for stale-save conflict refusal. Client-sent stamps
      // are never written as-is.
      updatedAt: row.updatedAt || '',
      updatedBy: row.updatedBy || '',
      // תאריך סיום מתוכנן: PLANNED discharge date ('yyyy-MM-dd' or ''), set from
      // the edit modal. Distinct from exitDate (the ACTUAL discharge date).
      plannedExitDate: fmtDate(row.plannedExitDate),
      // בית מועדף ('' = none). Edited via the single-cell setPreferredHouse action.
      preferredHouse: preferredHouseOrBlank(row.preferredHouse),
      // אופן חיוב: '' (legacy = package), 'package' or 'per_session'. Kept as the stable key, blank stays blank.
      billingMode: billingModeStored(row.billingMode),
      // טיפול משלים subtype (stable key, '' = none) + up to two therapists for
      // the weekly טיפול פרטני sessions (array in memory, JSON on the sheet).
      complementaryType: complementaryTypeOrBlank(row.complementaryType),
      privateTherapists: privateTherapistsArray(row.privateTherapists),
      // סוג מטופל (2026-11-18): Vered's manual tab choice; '' = automatic (public/patient-type.js).
      patientTypeOverride: patientTypeOverrideOrBlank(row.patientTypeOverride),
      // One client ID (SERVER-OWNED, read-only here): never sent back on a save.
      dashboardPatientId: row.dashboardPatientId || '',
      dashboardPersonId: row.dashboardPersonId || ''
    };
  }

  // Parse a paymentAmountOverrides cell (JSON string) into a plain map. Tolerates
  // blank, an already-parsed object, or malformed JSON (-> {}).
  function parseAmountOverrides(v) {
    if (v == null || v === '') return {};
    if (typeof v === 'object') return v;
    try {
      var o = JSON.parse(String(v));
      return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch (_) {
      return {};
    }
  }

  function leadForSheet(l) {
    var services = formatServices(parseServices(l.serviceType));
    var breakdown = parseSessionsBreakdown(l.sessionsPerWeek, services);
    return {
      id: l.id,
      name: l.name,
      phone: l.phone,
      serviceType: services,
      location: l.location,
      note: l.note,
      stage: idToHe(l.stage),
      sessionsPerWeek: Object.keys(breakdown).length ? formatSessionsBreakdown(breakdown, l.sessionsUnit) : '',
      pricePerSession: l.pricePerSession === '' ? '' : toNum(l.pricePerSession),
      startDate: l.startDate || '',
      created: l.created || today(),
      introDateTime: l.introDateTime || '',
      paymentStatus: l.paymentStatus || '',
      paymentDate: l.paymentDate || '',
      nextBillingDate: l.nextBillingDate || '',
      not_relevant_reason: l.not_relevant_reason || '',
      not_relevant_note: l.not_relevant_note || '',
      house_of_origin: l.house_of_origin || '',
      // משוייך ל (assigned-to): preserve the lead's assignee on save.
      assignedTo: l.assignedTo || '',
      // who/when echo (the stamps this tab loaded). The server NEVER writes
      // them as-is — it stamps changed rows itself and carries the sheet's
      // stamps for unchanged ones — but it COMPARES the echoed updatedAt with
      // the sheet's: a changed row whose echo is stale is refused (conflict).
      updatedAt: l.updatedAt || '',
      updatedBy: l.updatedBy || '',
      // Column alignment only: the server keeps the on-sheet value for an
      // existing lead (createLead is the only writer).
      preferredHouse: l.preferredHouse || '',
      // איש קשר: always sent (a payload WITHOUT these keys means «a tab from before the
      // columns» to the source, which then keeps the sheet's value).
      contactName: l.contactName || '',
      contactPhone: l.contactPhone || '',
      contactRelation: l.contactRelation || '',
      // One client ID: read by the server for a NEW lead only (an existing lead keeps the sheet's).
      dashboardPatientId: l.dashboardPatientId || '',
      dashboardPersonId: l.dashboardPersonId || '',
      dashboardLeadId: l.dashboardLeadId || ''
    };
  }
  function clientForSheet(c) {
    var services = formatServices(parseServices(c.serviceType));
    var breakdown = parseSessionsBreakdown(c.sessionsPerWeek, services);
    return {
      id: c.id,
      name: c.name,
      phone: c.phone || '',
      serviceType: services,
      location: c.location,
      sessionsPerWeek: formatSessionsBreakdown(breakdown, c.sessionsUnit),
      pricePerSession: toNum(c.pricePerSession),
      startDate: c.startDate || '',
      status: c.status || 'פעיל',
      exitDate: c.exitDate || '',
      fromLead: c.fromLead || '',
      source: c.source || 'lead',
      notes: c.notes || '',
      billingType: 'monthly',
      billingDay: c.billingDay === '' || c.billingDay == null ? '' : toNum(c.billingDay),
      paymentStatus: c.paymentStatus || '',
      paymentDate: c.paymentDate || '',
      nextBillingDate: c.nextBillingDate || '',
      house_of_origin: c.house_of_origin || '',
      treatmentContactPhone: c.treatmentContactPhone || '',
      payerName: c.payerName || '',
      payerPhone: c.payerPhone || '',
      paymentLink: c.paymentLink || '',
      // data-layer passthrough (task 4.5a): preserve the clinical type so it is
      // not blanked on save; the server (_deriveClientServiceType) is the
      // authority that turns it into serviceType.
      clinicalTreatmentType: c.clinicalTreatmentType || '',
      // Send the last-known credit balance to keep the column aligned; the server
      // treats creditsOwed as authoritative and preserves its own value by id.
      creditsOwed: c.creditsOwed == null || c.creditsOwed === '' ? 0 : toNum(c.creditsOwed),
      // שינוי חבילה passthrough: preserve the package-change re-anchor date on save.
      packageChangeDate: c.packageChangeDate || '',
      // משוייך ל (assigned-to): preserve the patient's assignee on save.
      assignedTo: c.assignedTo || '',
      // סכום גבייה ידני: serialize the override map back to a JSON string so a full
      // client save keeps the column aligned. The server preserves its own on-sheet
      // value by id (like creditsOwed), so this is only authoritative for a brand-new
      // client with no existing row. Empty map -> '' (blank cell).
      paymentAmountOverrides: (function () {
        var m = c.paymentAmountOverrides;
        return (m && typeof m === 'object' && Object.keys(m).length) ? JSON.stringify(m) : '';
      })(),
      // who/when echo (the stamps this tab loaded). The server NEVER writes
      // them as-is — it stamps changed rows itself and carries the sheet's
      // stamps for unchanged ones — but it COMPARES the echoed updatedAt with
      // the sheet's: a changed row whose echo is stale is refused (conflict).
      updatedAt: c.updatedAt || '',
      updatedBy: c.updatedBy || '',
      // Always sent (blank when none) so a cleared date is a real edit; the
      // server validates it and only carries the sheet value when the key is
      // absent (a pre-column tab).
      plannedExitDate: c.plannedExitDate || '',
      // בית מועדף: seeds a brand-new client only; for an existing row the server
      // keeps its on-sheet value (edits go through setPreferredHouse).
      preferredHouse: c.preferredHouse || '',
      // אופן חיוב: always sent (blank stays blank — a save never migrates a legacy row
      // to 'package'); the server validates; a pre-column tab that omits the key
      // leaves the sheet value alone.
      billingMode: billingModeStored(c.billingMode),
      // Plan metadata (2026-11-09): always sent (blank when none) so a cleared
      // value is a real edit; the server validates both (invalid → blank) and
      // only carries the sheet value when the key is absent (a pre-column tab).
      complementaryType: complementaryTypeOrBlank(c.complementaryType),
      privateTherapists: (function () {
        var names = privateTherapistsArray(c.privateTherapists);
        return names.length ? JSON.stringify(names) : '';
      })(),
      // סוג מטופל: always sent (blank = automatic) so clearing an override is a
      // real edit; the server validates (PATIENT_TYPES or blank).
      patientTypeOverride: patientTypeOverrideOrBlank(c.patientTypeOverride)
    };
  }

  async function persist(opts) {
    var payload = {
      leads: state.leads.map(leadForSheet),
      clients: state.clients.map(clientForSheet)
    };
    // Client ids removed ON PURPOSE by this save (the ✕ permanent-delete
    // flow). The server tombstones EVERY client row missing from the payload
    // (Clients-removed sheet); declaring the deliberate ones here records them
    // as removedVia='explicit-delete' instead of the stale-tab clobber
    // signature 'saveAll-diff'.
    if (opts && opts.explicitRemovedIds && opts.explicitRemovedIds.length) {
      payload.explicitRemovedIds = opts.explicitRemovedIds;
    }
    // Staleness signal: echo the version this tab loaded. The server flags
    // the response staleSave:true when another device wrote Clients since —
    // the save itself is safe (merge-don't-drop preserves the rows this tab
    // never loaded), but the tab is showing an incomplete picture.
    if (state.dataVersion != null) payload.dataVersion = state.dataVersion;
    var data;
    try { data = await apiSave(payload); }
    catch (saveError) {
      if (saveError && saveError.code === 'lead_already_converted') {
        // Read back the winning conversion. Never retry a snapshot that has
        // a newly generated second client id, or run its dependent payment.
        try { await loadAll({ fresh: true }); }
        catch (_) { saveError.message += ' טעינת הכרטיס הקיים נכשלה; יש לרענן לפני פעולה נוספת.'; }
        showConflictBanner(saveError.message);
      }
      throw saveError;
    }
    if (opts && opts.requireIds && (!data || data.ok !== true)) {
      throw new Error('לא התקבל אישור לשמירת הכרטיס');
    }
    if (data && data.dataVersion != null) state.dataVersion = Number(data.dataVersion);
    applySavedStamps(data);
    // Conflict refusal (PR 2): the server REFUSED the rows another person
    // edited after this tab loaded them (the sheet row was kept, the rest of
    // the save went through) and lists them in `conflicts`. Show the banner
    // and reload so the tab shows the sheet's version. NEVER retried — the
    // person re-applies their change on top of the fresh data if still needed.
    var conflictMsg = conflictsMessage(data);
    if (conflictMsg) {
      showConflictBanner(conflictMsg);
      var conflictReload = loadAll({ fresh: true }).catch(function (e) { console.warn('[ezone] conflict reload failed:', e.message); });
      if (opts && opts.requireIds) await conflictReload;
      // saveAll can accept other rows in the same request. Only a refusal of
      // this flow's prerequisites blocks its dependent financial write.
      if (opts && opts.requireIds && data.conflicts.some(function (c) {
        return !c || !c.id || opts.requireIds.indexOf(String(c.id)) >= 0;
      })) {
        var refusal = new Error(conflictMsg);
        refusal.code = 'save_conflict';
        throw refusal;
      }
      return;
    }
    hideConflictBanner();
    if (data && data.staleSave) {
      toast('הנתונים עודכנו ממכשיר אחר — רענני לראות את המצב המלא');
      var staleReload = loadAll({ fresh: true }).catch(function (e) { console.warn('[ezone] stale-save reload failed:', e.message); });
      if (opts && opts.requireIds) await staleReload;
    }
  }
  // Discharge-persist fix: adopt the updatedAt the server just wrote for each
  // saved row, so this tab's NEXT save of the same row echoes the current
  // stamp instead of being refused as a conflict with its own previous edit.
  // Rows the server refused (`conflicts`) are skipped — the conflict reload
  // replaces them. Old backends send no `stamps`: nothing changes.
  function applySavedStamps(data) {
    var stamps = data && data.stamps;
    if (!stamps || typeof stamps !== 'object') return;
    var refused = {};
    (Array.isArray(data.conflicts) ? data.conflicts : []).forEach(function (c) {
      if (c && c.id != null) refused[String(c.id)] = true;
    });
    function adopt(rows, map) {
      if (!map || typeof map !== 'object' || !Array.isArray(rows)) return;
      rows.forEach(function (r) {
        if (!r || r.id == null) return;
        var id = String(r.id);
        if (refused[id] || !Object.prototype.hasOwnProperty.call(map, id)) return;
        var v = map[id];
        if (typeof v === 'string' && v.length <= 40) r.updatedAt = v;
      });
    }
    adopt(state.clients, stamps.clients);
    adopt(state.leads, stamps.leads);
  }

  // Pure wording helper (public/conflicts.js, unit-tested): '' when the
  // response carries no conflicts. Defensive if the module failed to load.
  function conflictsMessage(res) {
    var mod = (typeof self !== 'undefined' && self.EzoneConflicts) || null;
    if (mod && typeof mod.conflictsMessage === 'function') return mod.conflictsMessage(res);
    var list = res && Array.isArray(res.conflicts) ? res.conflicts : [];
    return list.length ? 'השינוי לא נשמר — מישהו/י עדכן/ה קודם. הנתונים רועננו.' : '';
  }
  function showConflictBanner(msg) {
    var box = $('#conflictBanner');
    var txt = $('#conflictBannerText');
    if (!box || !txt) { toast(msg, true); return; }
    txt.textContent = msg; // plain text only — never innerHTML
    box.hidden = false;
  }
  function hideConflictBanner() {
    var box = $('#conflictBanner');
    if (box) box.hidden = true;
  }

  // Financial flows opt into prerequisite refusal. Ordinary snapshot saves
  // retain their existing conflict-banner behavior.
  function persistClientChange(client) {
    return persist({ requireIds: [String(client.id)] });
  }
  // אופן חיוב: flip ONE client (the card chip / the edit modal). Optimistic render,
  // rolled back when the save fails. Touches no payment, charge or renewal anchor.
  function setBillingMode(client, mode) {
    var next = billingModeOf(mode), prev = billingModeStored(client.billingMode);
    if (next === billingModeOf(prev)) return Promise.resolve();
    client.billingMode = next;
    render();
    return persistClientChange(client)
      .then(function () { toast(next === 'per_session' ? 'סומן: תשלום לפי טיפול' : 'סומן: חבילה / חודשי'); })
      .catch(function (e) { client.billingMode = prev; render(); toast('שמירה נכשלה: ' + e.message, true); });
  }

  function rememberConfirmedPayment(payment) {
    var idx = state.payments.findIndex(function (p) { return p.id === payment.id; });
    if (idx >= 0) state.payments[idx] = payment;
    else state.payments.push(payment);
  }

  // A transport error is NOT proof that the payment was rejected: the source
  // may have committed before the response was lost. Never auto-retry here.
  // Keep a persistent on-screen warning, separate from transient success toasts.
  function showFinancialSaveWarning(savedPart, clientName) {
    var msg = savedPart + (clientName ? ' (' + clientName + ')' : '') +
      '. לא התקבל אישור לרישום התשלום. יש לרענן ולבדוק בגבייה לפני ניסיון נוסף.';
    var box = $('#financialSaveWarning');
    var txt = $('#financialSaveWarningText');
    if (box && txt) { txt.textContent = msg; box.hidden = false; }
    toast(msg, true);
  }

  // --- Payments API / serialization -------------------------------------
  async function apiGetPayments() {
    var r = await apiFetch('/api/sheets?action=getPayments', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiGetCharges() {
    var r = await apiFetch('/api/sheets?action=getCharges', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiGetStopFlags() {
    var r = await apiFetch('/api/sheets?action=getStopFlags', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiGetExtraRequests() {
    var r = await apiFetch('/api/sheets?action=getExtraSessionRequests', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiApproveExtra(id, approvedBy) {
    var r = await apiFetch('/api/sheets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'approveExtraSession', id: id, approvedBy: approvedBy })
    });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiGetSessionLog() {
    var r = await apiFetch('/api/sheets?action=getSessionLog', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  // Minimal INTERNAL read of this app's own stop/resume alerts (id/clientId/status/
  // type only — no secret, no notes/reasons). Used to know the sent-state across
  // sessions, not just the current optimistic one.
  async function apiGetMyStopAlerts() {
    var r = await apiFetch('/api/sheets?action=getMyStopAlerts', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  // Credits / refunds ledger. INTERNAL read, same trust level as the main
  // load — it reaches Apps Script only through the session-cookie-gated
  // /api/sheets proxy, never as a public endpoint.
  async function apiGetCredits() {
    var r = await apiFetch('/api/sheets?action=getCredits', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  // Create or edit ONE credit row. A backend refusal is never swallowed: the
  // Apps Script answers {ok:false} with HTTP 200, so the parsed body is
  // attached to the thrown error (err.data) and a 200 WITHOUT the echoed
  // credit is treated as a failure too — otherwise a refused write would look
  // like a save.
  async function apiSaveCredit(credit) {
    if (financeUnavailable()) throw financeRefusal();
    var r = await apiFetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'saveCredit', credit: credit })
    });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || data.ok === false || !data.credit) {
      var err = new Error(data.error || ('HTTP ' + r.status));
      err.data = data;
      throw err;
    }
    return data.credit;
  }
  // Un-restored Clients-removed tombstones (the _saveAll row-loss guard's
  // audit sheet). INTERNAL read, same trust level as the main load.
  async function apiGetRemovedClients() {
    var r = await apiFetch('/api/sheets?action=getRemovedClients', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiPostAction(action, extra) {
    if (financeUnavailable() && FINANCE_WRITE_ACTIONS.indexOf(action) >= 0) throw financeRefusal();
    var body = Object.assign({ action: action }, extra || {});
    var r = await apiFetch('/api/sheets', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    var data = {};
    try { data = await r.json(); } catch (_) {}
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }

  function normalizeStopFlagFromSheet(row) {
    return {
      id: row.id || '',
      phone: recoverPhone(row.phone),
      name: row.name || '',
      clientId: row.clientId == null ? '' : String(row.clientId),
      reportedBy: row.reportedBy || '',
      reportedAt: row.reportedAt || '',
      note: row.note || '',
      status: (row.status || 'pending').toString().trim().toLowerCase(),
      resolvedBy: row.resolvedBy || '',
      resolvedAt: row.resolvedAt || ''
    };
  }

  function normalizePaymentFromSheet(row) {
    return {
      id: row.id || '',
      clientId: row.clientId || '',
      clientName: row.clientName || '',
      billingType: (row.billingType || 'monthly').toString().toLowerCase(),
      dueDate: fmtDate(row.dueDate),
      amountDue: toNum(row.amountDue),
      amountPaid: toNum(row.amountPaid),
      status: normalizePaymentStatus(row.status),
      paymentDate: fmtDate(row.paymentDate),
      method: row.method || '',
      notes: row.notes || '',
      bundleSize: toNum(row.bundleSize),
      sessionsUsed: toNum(row.sessionsUsed),
      /* The RECORDED coverage period (appended columns). Kept verbatim — blank
       * stays blank, and CreditsLedger.paymentCoverage() falls back to the
       * inferred cycle for it, exactly as every reader did before the columns
       * existed. fmtDate() strips a timestamp to its day, the same guard
       * dueDate gets, so a period read back from the sheet can never drift
       * −1 day in Israel. An unusable pair is left as-is here and treated as
       * absent by recordedCoverage() — refusing is the write path's job. */
      coverageStart: fmtDate(row.coverageStart),
      coverageEnd: fmtDate(row.coverageEnd),
      // the agreed date the balance of a PARTIAL payment will be paid (2026-12-02); '' otherwise
      balanceDueDate: fmtDate(row.balanceDueDate)
    };
  }

  /* The coverage period a payment row is written with.
   *
   * ONE rule, applied on the ONE write path (paymentForSheet below), in this
   * order:
   *   1. an explicit pair on the object being written — the recorder said what
   *      the money bought, including a deliberate blank/blank "back to the
   *      cycle" reset, which step 3 then re-stamps with the default;
   *   2. otherwise the pair already stored on the live row with this id. Every
   *      payment write in this app REBUILDS the row object from scratch
   *      (recompute(), setCurrentMonthPaid(), the renewal paths...); without
   *      this step a status click would silently replace a period somebody
   *      recorded with the inferred default;
   *   3. otherwise the inferred cycle (withDefaultCoverage), so every row
   *      written from today forward carries an explicit period and nobody has
   *      to re-derive it from an assumption later. A חיוב נוסף חד פעמי is
   *      left blank on purpose — see withDefaultCoverage in credits-ledger.js.
   *
   * The rule lives here, once, rather than in each of the eight places that
   * build a payment object. */
  function paymentWithCoverage(p) {
    if (!CL) return p;
    var merged = p;
    if (!CL.recordedCoverage(merged)) {
      var live = findPaymentById(p && p.id);
      if (live && live !== p) {
        var stored = CL.recordedCoverage(live);
        if (stored) {
          merged = Object.assign({}, p, {
            coverageStart: CL.isoFromLocalDate(stored.start),
            coverageEnd: CL.isoFromLocalDate(stored.end)
          });
        } else {
          // Old rows without a recorded period remain untouched on edit.
          // Never convert a guessed historical due-cycle into a fact.
          return Object.assign({}, p, {
            coverageStart: live.coverageStart || '',
            coverageEnd: live.coverageEnd || ''
          });
        }
      } else {
        // Only a NEW, fully paid monthly base row gets the paid-date policy.
        // One-off/extra, unpaid and partial rows keep their old behavior.
        var isBase = paymentKindFromId(p && p.id).kind === 'base';
        return CL.withDefaultCoverage(merged, { newPaidMonthly: isBase });
      }
    }
    return CL.withDefaultCoverage(merged);
  }

  function paymentForSheet(p) {
    var cov = paymentWithCoverage(p) || p;
    return {
      id: p.id,
      clientId: p.clientId || '',
      clientName: p.clientName || '',
      billingType: p.billingType || 'monthly',
      dueDate: p.dueDate || '',
      amountDue: toNum(p.amountDue),
      amountPaid: toNum(p.amountPaid),
      status: p.status || 'unpaid',
      paymentDate: p.paymentDate || '',
      method: p.method || '',
      notes: p.notes || '',
      bundleSize: toNum(p.bundleSize),
      sessionsUsed: toNum(p.sessionsUsed),
      coverageStart: cov.coverageStart || '',
      coverageEnd: cov.coverageEnd || '',
      // only a PARTIAL row carries an agreed balance date; the source clears it on any other status
      balanceDueDate: (p.status === 'partial' && fmtDate(p.balanceDueDate)) || ''
    };
  }
  async function persistPayment(payment) {
    /* Refuse a period the server would refuse, before the round-trip. The
     * SERVER re-validates every write and is the authority (_upsertPayment in
     * apps-script/Code.gs); this only spares a round-trip and names the field
     * in Hebrew. Throwing keeps the failure on the caller's existing catch, so
     * it is surfaced on the row instead of swallowed. */
    if (CL) {
      var covErr = CL.coveragePeriodError(payment && payment.coverageStart, payment && payment.coverageEnd);
      if (covErr) throw new Error(covErr);
    }
    var saved = await apiPostAction('savePayment', { payment: paymentForSheet(payment) });
    if (!saved || saved.ok !== true) throw new Error('לא התקבל אישור לרישום התשלום');
  }

  async function removePayment(paymentId) {
    var saved = await apiPostAction('removePayment', { id: paymentId });
    if (!saved || saved.ok !== true) throw new Error('לא התקבל אישור למחיקת התשלום');
  }

  // Persist one manual collection-amount override (single-cell server write). Pass
  // amount === '' / null to clear the override and revert the row to computed.
  async function persistPaymentAmountOverride(clientId, paymentId, amount) {
    await apiPostAction('savePaymentAmountOverride', {
      clientId: clientId, paymentId: paymentId,
      amount: (amount === '' || amount == null) ? '' : toNum(amount)
    });
  }

  // Persist one client's בית מועדף (single-cell server write under the script
  // lock — never a full-sheet rewrite). '' clears it.
  async function persistPreferredHouse(clientId, preferredHouse) {
    await apiPostAction('setPreferredHouse', {
      clientId: clientId, preferredHouse: preferredHouseOrBlank(preferredHouse)
    });
  }

  // Remove every payment row tied to a clientId (used when a patient is
  // deleted). One server-side bulk round-trip against the SHEET — the old
  // client-side loop iterated state.payments (empty whenever getPayments had
  // failed at load, leaving every row orphaned) and console.warn-swallowed
  // per-row failures. A failure now PROPAGATES to the caller's catch so the
  // delete flow surfaces it instead of silently leaving orphans.
  async function removePaymentsForClient(clientId) {
    state.payments = state.payments.filter(function (p) { return p.clientId !== clientId; });
    var res = await apiPostAction('removePaymentsForClient', { clientId: clientId });
    return res.removed || 0;
  }

  function normalizeChargeFromSheet(row) {
    var active = row.active;
    var activeBool = (active === true) || (String(active).toLowerCase() === 'true');
    return {
      id: row.id || '',
      clientId: row.clientId || '',
      description: row.description || '',
      amount: toNum(row.amount),
      billingType: (row.billingType || 'one_time').toString().toLowerCase(),
      chargeDate: fmtDate(row.chargeDate),
      billingDay: row.billingDay === '' || row.billingDay == null ? '' : toNum(row.billingDay),
      active: activeBool,
      notes: row.notes || '',
      created: fmtDate(row.created),
      treatmentType: row.treatmentType || '',
      frequencyPerWeek: row.frequencyPerWeek === '' || row.frequencyPerWeek == null ? '' : toNum(row.frequencyPerWeek)
    };
  }
  function chargeForSheet(c) {
    return {
      id: c.id,
      clientId: c.clientId || '',
      description: c.description || '',
      amount: toNum(c.amount),
      billingType: c.billingType || 'one_time',
      chargeDate: c.chargeDate || '',
      billingDay: (c.billingDay === '' || c.billingDay == null) ? '' : toNum(c.billingDay),
      active: c.active === false ? 'false' : 'true',
      notes: c.notes || '',
      created: c.created || today(),
      treatmentType: c.treatmentType || '',
      frequencyPerWeek: (c.frequencyPerWeek === '' || c.frequencyPerWeek == null) ? '' : toNum(c.frequencyPerWeek)
    };
  }
  async function persistCharge(charge) {
    var saved = await apiPostAction('saveCharge', { charge: chargeForSheet(charge) });
    if (!saved || saved.ok !== true) throw new Error('לא התקבל אישור לשמירת החיוב');
  }
  async function persistRemoveCharge(id) {
    await apiPostAction('removeCharge', { id: id });
  }
  // Bulk-delete every ClientCharges row for a deleted patient in one round-trip.
  async function persistRemoveChargesForClient(clientId) {
    await apiPostAction('removeChargesForClient', { clientId: clientId });
  }

  // Drop "orphan" charges — rows whose clientId no longer matches any patient
  // (the patient was deleted, the charge row survived). Mirrors
  // excludeOrphanCharges in public/charges-logic.js — keep both in sync.
  function excludeOrphanCharges(charges, clients) {
    var live = {};
    (clients || []).forEach(function (c) {
      if (c && c.id != null && String(c.id) !== '') live[String(c.id)] = true;
    });
    return (charges || []).filter(function (ch) {
      return ch && ch.clientId != null && live[String(ch.clientId)] === true;
    });
  }

  async function persistRemoveLead(lead) {
    await apiPostAction('removeLead', { lead: leadForSheet(lead) });
  }

  // --- Billing helpers --------------------------------------------------
  function dayOfMonth(iso) {
    if (!iso) return null;
    var parts = String(iso).slice(0, 10).split('-');
    if (parts.length < 3) return null;
    var d = parseInt(parts[2], 10);
    return isFinite(d) ? d : null;
  }
  function monthKey(iso) { return String(iso || '').slice(0, 7); }
  function monthLabel(iso) {
    var d = new Date(iso);
    if (isNaN(d)) return iso || '';
    return d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
  }
  function clientAmountDue(c) { return toNum(c.pricePerSession); }

  // --- Manual collection-amount override (סכום גבייה) -------------------------
  // The override is an append-only LAYER keyed by payment id, stored as a JSON map
  // on the owning client's row (paymentAmountOverrides). The read side prefers the
  // override over the computed/billed amount; nothing here mutates the package price
  // or a charge source row.
  function overrideAmountFor(payment) {
    if (!payment || !payment.clientId) return null;
    var c = state.clients.find(function (x) { return x.id === payment.clientId; });
    if (!c || !c.paymentAmountOverrides) return null;
    var v = c.paymentAmountOverrides[payment.id];
    if (v == null || v === '') return null;
    var n = toNum(v);
    return isFinite(n) ? n : null;
  }
  // Effective collection amount for a payment: override if present, else the given
  // computed fallback (or the payment's own amountDue when no fallback is passed).
  function effectivePaymentAmount(payment, computedFallback) {
    var o = overrideAmountFor(payment);
    if (o != null) return o;
    if (computedFallback != null) return computedFallback;
    return toNum(payment && payment.amountDue);
  }

  // Payment id scheme — see CHANGELOG-extra-charges.md for the full design.
  //   base monthly:    pay::<clientId>::base::<YYYY-MM>
  //   extra monthly:   pay::<clientId>::chg-<chargeId>::<YYYY-MM>
  //   one-time extra:  pay::<clientId>::chg-<chargeId>::once
  //   legacy (pre-PR): pay::<clientId>::<YYYY-MM>          (read-only, base-monthly)
  function paymentId(client, dueDateISO, kind, chargeId) {
    if (kind === 'extra') {
      if (!chargeId) throw new Error('paymentId: chargeId required for kind=extra');
      var charge = state.charges.find(function (c) { return c.id === chargeId; });
      var suffix = (charge && charge.billingType === 'one_time') ? 'once' : monthKey(dueDateISO);
      return 'pay::' + client.id + '::chg-' + chargeId + '::' + suffix;
    }
    return 'pay::' + client.id + '::base::' + monthKey(dueDateISO);
  }
  function legacyBasePaymentId(clientId, dueDateISO) {
    return 'pay::' + clientId + '::' + monthKey(dueDateISO);
  }
  function cyclePaymentId(clientId, dueDateISO) { return 'pay::' + clientId + '::base::' + dueDateISO; }
  // Detect: 'pay::<clientId>::<YYYY-MM>' has 3 segments; new shapes have 4.
  function isLegacyBasePaymentId(id) {
    if (!id) return false;
    var parts = String(id).split('::');
    if (parts.length !== 3) return false;
    if (parts[0] !== 'pay') return false;
    return /^\d{4}-\d{2}$/.test(parts[2]);
  }
  // Inspect an existing payment id to classify it.
  function paymentKindFromId(id) {
    var s = String(id || '');
    var m = s.match(/::chg-([^:]+)::/);
    if (m) return { kind: 'extra', chargeId: m[1] };
    return { kind: 'base' };
  }

  function findPaymentById(id) {
    for (var i = 0; i < state.payments.length; i++) {
      if (state.payments[i].id === id) return state.payments[i];
    }
    return null;
  }
  function paymentForClientOn(client, dueDateISO) {
    // Look up base monthly under either the new or legacy shape. The legacy
    // row keeps its legacy id forever; new patients/months get the new id.
    var newId = cyclePaymentId(client.id, dueDateISO);
    var exact = state.payments.filter(function (p) { return String(p.clientId) === String(client.id) &&
      paymentKindFromId(p.id).kind === 'base' && p.billingType === 'monthly' && fmtDate(p.dueDate) === dueDateISO; });
    if (exact.length === 1) return exact[0];
    return {
      id: newId, clientId: client.id, clientName: client.name,
      ambiguousCycle: exact.length > 1,
      billingType: 'monthly', dueDate: dueDateISO,
      amountDue: clientAmountDue(client), amountPaid: 0,
      status: 'unpaid', paymentDate: '', method: '', notes: '',
      bundleSize: 0, sessionsUsed: 0
    };
  }
  // Build a fully-paid base monthly payment row for dueDateISO, stamped with an
  // explicit paidDateISO (NOT today) so a backdated payment round-trips through
  // persistPayment unchanged. Mirrors basePaymentPaidOn in public/charges-logic.js
  // — keep both in sync. Shared by the edit-modal paid-date propagation (Bug A)
  // and renew-and-pay (Bug C).
  function basePaymentPaidOn(client, dueDateISO, amount, paidDateISO, notes) {
    return {
      id: cyclePaymentId(client.id, dueDateISO),
      clientId: client.id, clientName: client.name || '',
      billingType: 'monthly', dueDate: dueDateISO,
      amountDue: amount, amountPaid: amount, status: 'paid',
      paymentDate: paidDateISO || '', method: '', notes: notes || '',
      bundleSize: '', sessionsUsed: ''
    };
  }
  function paymentForExtraOn(client, charge, dueDateISO) {
    var id = paymentId(client, dueDateISO, 'extra', charge.id);
    var existing = findPaymentById(id);
    if (existing) return existing;
    return {
      id: id, clientId: client.id, clientName: client.name,
      billingType: charge.billingType === 'one_time' ? 'one_time' : 'monthly',
      dueDate: dueDateISO,
      amountDue: toNum(charge.amount), amountPaid: 0,
      status: 'unpaid', paymentDate: '', method: '',
      notes: charge.description || '',
      bundleSize: 0, sessionsUsed: 0
    };
  }
  // Display-only status for a charge on the client card. Mirrors the pure
  // chargeStatusFor in public/charges-logic.js — keep both in sync.
  //   one_time -> ::once payment row.
  //   monthly  -> CURRENT month's payment row (older months show up in
  //               גבייה's יתרות פתוחות, not on the card).
  function chargeStatusFor(client, charge) {
    if (!client || !charge) return 'unpaid';
    var id = paymentId(client, today(), 'extra', charge.id);
    var found = findPaymentById(id);
    if (!found) return 'unpaid';
    if (found.status === 'paid') return 'paid';
    if (found.status === 'partial') return 'partial';
    return 'unpaid';
  }

  // --- rendering ---------------------------------------------------------
  function setView(view) {
    if (state.controller) view = 'verify'; // a payment controller has one screen
    state.view = view;
    $$('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.view === view); });
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + view); });
    render();
  }

  function render() {
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'leads') renderLeads();
    else if (state.view === 'clients') renderClients();
    else if (state.view === 'billing') renderBilling();
    else if (state.view === 'revenue') renderRevenue();
    else if (state.view === 'retention') renderRetention();
    else if (state.view === 'inactive') renderInactive();
    else if (state.view === 'payouts') renderPayouts();
    else if (state.view === 'continuation') renderContinuation();
    else if (state.view === 'packages') renderPackages();
    else if (state.view === 'verify') renderVerify();
  }

  // ---- תמחור חבילות (Vered only). The tab is visible to everyone; the server
  // decides: without the separately-verified catalog-admin cookie every
  // call answers 401 and the module shows its PIN gate. A name picked at login
  // grants nothing here.
  /* The targets the «למי ההצעה» picker searches — three sources, one field (2026-11-04):
   *   מטופלים   = outpatient clients (name · phone · serviceType · house)
   *   מאושפזים  = the Dashboard admitted roster — the SAME fetch «מסלול המשך» uses (state.continuationRoster);
   *               id = ContinuationLogic.patientRef (stable), sub = house
   *   לידים פתוחים = leads that are neither not_relevant nor active (sub = source: the referring house / «חיצוני»)
   * No money, no notes. The roster is loaded on demand the first time the picker needs it. */
  // a lead's source for the picker: the referring house (house_of_origin) or its service type
  function leadSourceLabel(l) { return houseOfOriginLabel(l.house_of_origin) || l.serviceType || ''; }
  function offerTargets() {
    var sub = function (x) { return [x.serviceType, x.location].filter(Boolean).join(' · '); };
    var CLm = window.ContinuationLogic || null;
    if (state.continuationRoster === null && !state.continuationLoading) ensureContinuationLoaded();
    var roster = (Array.isArray(state.continuationRoster) && CLm) ? state.continuationRoster.map(function (p) {
      var ref = CLm.patientRef(p); if (!ref) return null;
      return { type: 'roster', id: ref, name: String(p.name || '').trim(), phone: CLm.normalizePhone(p.phone) || String(p.phone || '').trim(), sub: continuationHouseLabel(String(p.house || '').trim()) };
    }).filter(Boolean) : [];
    return state.clients.map(function (c) { return { type: 'client', id: c.id, name: c.name || '', phone: c.phone || '', sub: sub(c) }; })
      .concat(roster)
      .concat(state.leads.filter(function (l) { return l.stage !== 'not_relevant' && l.stage !== 'active'; }).map(function (l) { return { type: 'lead', id: l.id, name: l.name || '', phone: l.phone || '', sub: leadSourceLabel(l) }; }));
  }
  function pricingOpts() {
    return {
      notify: toast,
      onUnauthorized: handleUnauthorized,
      settings: function () { return state.settings || {}; },
      signedInName: state.user || '',
      openSettings: function () { openSettingsModal(); },
      onPending: function (n) {
        var t = $('#packagesTab'); if (t) t.textContent = n ? 'תמחור חבילות (' + n + ')' : 'תמחור חבילות';
        offersReload(); // the price-free summaries the cards / «היום שלי» read follow every offer change
      },
      targets: offerTargets
    };
  }
  function renderPackages() {
    if (!window.PackagePricing) return;
    window.PackagePricing.mount($('#packagesRoot'), pricingOpts());
  }
  /* «💰 הצעת מחיר» on a client card (ורד): the SAME new-offer form, target locked to this client, inside the
   * card. When the quote is created the price-free summaries are re-read and the card shows it at once. */
  function toggleCardOfferForm(card, c) {
    var host = $('.cc-offer-host', card);
    if (!host || !window.PackagePricing) return;
    if (!host.hidden) { if (host._offerForm) host._offerForm.close(); host.hidden = true; return; }
    host.hidden = false;
    host._offerForm = window.PackagePricing.mountOfferForm(host, Object.assign(pricingOpts(), {
      target: 'client:' + c.id,
      onDone: function (created) {
        host.hidden = true; host._offerForm = null;
        if (created) offersReload().then(function () { render(); });
      }
    }));
  }

  /* ===== אימות תשלומים (2026-12-01, CHANGELOG-collections-roles-verification.md) =====
   * The collections owner records a payment; accounting confirms it reached the bank. The source
   * decides every state (Code.gs _getPaymentVerifications); public/payment-verification.js groups and
   * words it. Two surfaces: the controllers' page (their whole app, with «אמת» / «סמן לבירור») and a
   * READ-ONLY panel in «גבייה» for a full session. A failed read is «המידע אינו זמין», never «אין». */
  async function apiGetPaymentVerifications() {
    var r = await apiFetch('/api/sheets?action=getPaymentVerifications', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return Array.isArray(data.items) ? data.items : [];
  }
  function loadVerifications() {
    return apiGetPaymentVerifications()
      .then(function (items) { state.verifications = items; })
      .catch(function (e) {
        state.verifications = null;
        console.warn('[ezone] read failed (אימות תשלומים):', e && e.message);
      });
  }
  var verifyFlagOpen = ''; // the paymentId whose «סמן לבירור» reason box is open
  function verifyMetaLine(r) {
    var PV = window.PaymentVerification, bits = [];
    if (PV.periodText(r)) bits.push(PV.periodText(r));
    if (r.paymentDate) bits.push('שולם ב-' + PV.fmtDate(r.paymentDate));
    if (r.method) bits.push(r.method);
    return bits.join(' · ');
  }
  function verifyRowHtml(r, canAct) {
    var PV = window.PaymentVerification;
    var wait = r.state === 'reported' ? PV.waitingDays(r, today()) : null;
    var decided = r.state !== 'reported' && r.by ? (PV.stateLabel(r.state) + ' · ' + r.by + (r.at ? ' · ' + PV.fmtDate(r.at) : '')) : '';
    var flagBox = canAct && verifyFlagOpen === r.paymentId
      ? '<div class="pv-flag-box"><label>מה נמצא בבדיקה *<input type="text" class="pv-flag-reason" maxlength="' + PV.REASON_MAX + '" /></label>' +
        '<span class="crm-err pv-flag-err"></span>' +
        '<button type="button" class="btn btn-primary" data-pv-flag-save="' + escapeHtml(r.paymentId) + '">שמירה</button>' +
        '<button type="button" class="btn btn-ghost" data-pv-flag-cancel="1">ביטול</button></div>'
      : '';
    var actions = canAct && r.state !== 'verified'
      ? '<div class="pv-actions"><button type="button" class="btn btn-primary" data-pv-verify="' + escapeHtml(r.paymentId) + '">אמת</button>' +
        (r.state === 'reported' ? '<button type="button" class="btn btn-ghost" data-pv-flag="' + escapeHtml(r.paymentId) + '">סמן לבירור</button>' : '') + '</div>'
      : '';
    return '<div class="pv-row st-' + escapeHtml(r.state) + '" data-pv-id="' + escapeHtml(r.paymentId) + '">' +
      '<div class="pv-main"><div class="pv-name">' + escapeHtml(r.clientName || '—') + '</div>' +
      '<div class="pv-meta">' + escapeHtml(verifyMetaLine(r)) + '</div>' +
      (r.notes ? '<div class="pv-notes">' + escapeHtml(r.notes) + '</div>' : '') +
      (r.state === 'flagged' && r.reason ? '<div class="pv-reason">סיבת הבירור: ' + escapeHtml(r.reason) + '</div>' : '') +
      (decided ? '<div class="pv-decided">' + escapeHtml(decided) + '</div>' : '') + '</div>' +
      '<div class="pv-amount">' + escapeHtml(money(r.amountPaid)) +
      '<span class="md-chip pv-chip st-' + escapeHtml(r.state) + '">' + escapeHtml(PV.stateLabel(r.state)) + (wait != null && wait > 0 ? ' · ' + wait + ' ימים' : '') + '</span></div>' +
      actions + flagBox + '</div>';
  }
  function verifySectionHtml(title, rows, total, canAct, emptyText) {
    return '<div class="panel pv-section"><div class="panel-title">' + escapeHtml(title) +
      ' <span class="panel-sub">' + rows.length + (rows.length ? ' · ' + escapeHtml(money(total)) : '') + '</span></div>' +
      (rows.length ? rows.map(function (r) { return verifyRowHtml(r, canAct); }).join('') : '<div class="billing-list-note">' + escapeHtml(emptyText) + '</div>') + '</div>';
  }
  /* The controllers' page. */
  function renderVerify() {
    var box = $('#verifyRoot');
    if (!box) return;
    var PV = window.PaymentVerification;
    if (!PV || state.verifications === null) {
      box.innerHTML = '<div class="panel"><div class="billing-list-note">' + (state.loaded ? 'המידע אינו זמין כרגע — לחצו ↻ לרענון. אין להסיק שאין תשלומים לאימות.' : 'טוען…') + '</div></div>';
      return;
    }
    var g = PV.group(state.verifications), canAct = !!state.controller && state.role === 'editor';
    box.innerHTML =
      verifySectionHtml('ממתינים לאימות', g.reported, g.totals.reported.amount, canAct, 'אין תשלומים שממתינים לאימות') +
      verifySectionHtml('סומנו לבירור', g.flagged, g.totals.flagged.amount, canAct, 'אין תשלומים בבירור') +
      verifySectionHtml('אומתו לאחרונה', g.verified, g.totals.verified.amount, false, 'עדיין לא אומתו תשלומים');
    var inp = $('.pv-flag-reason', box); if (inp) inp.focus();
  }
  /* «גבייה» (full session): what the owner reported and accounting has not confirmed yet. Read-only. */
  function renderVerifyPanel() {
    var box = $('#billingVerifyList'), sub = $('#billingVerifyTotal');
    if (!box) return;
    var PV = window.PaymentVerification;
    if (!PV || state.verifications === null) {
      if (sub) sub.textContent = '';
      box.innerHTML = '<div class="billing-list-note">המידע אינו זמין כרגע</div>';
      return;
    }
    var g = PV.group(state.verifications), rows = g.flagged.concat(g.reported);
    if (sub) sub.textContent = rows.length ? rows.length + ' · ' + money(g.totals.reported.amount + g.totals.flagged.amount) : '';
    box.innerHTML = rows.length ? rows.map(function (r) { return verifyRowHtml(r, false); }).join('')
      : '<div class="billing-list-note">כל התשלומים שדווחו אומתו</div>';
  }
  function verifyFind(paymentId) {
    var PV = window.PaymentVerification;
    return PV ? PV.normalize(state.verifications || []).filter(function (r) { return r.paymentId === paymentId; })[0] || null : null;
  }
  function verifySubmit(btn, action, r, extra) {
    if (!r || busyIs(btn)) return;
    var PV = window.PaymentVerification;
    busyStart(btn);
    // submissionId: minted once per click — a retry after a lost answer is a new click against a fresh
    // list, and the source refuses a second decision on an unchanged payment (replayed, nothing written)
    apiPostAction(action, Object.assign({ paymentId: r.paymentId, amountPaid: r.amountPaid, submissionId: 'pv-' + uid() }, extra || {}))
      .then(function () {
        verifyFlagOpen = '';
        toast(action === 'verifyPayment' ? 'התשלום אומת' : 'התשלום סומן לבירור — נפתחה משימה ל' + (state.collectionsOwner || 'אחראי/ת הגבייה'));
      })
      .catch(function (err) { toast(PV.errorText(err && err.message), true); })
      .then(function () { return loadVerifications(); })
      .then(function () { busyEnd(btn); render(); });
  }
  function handleVerifyClick(e) {
    var t = e.target && e.target.closest ? e.target.closest('[data-pv-verify],[data-pv-flag],[data-pv-flag-save],[data-pv-flag-cancel]') : null;
    if (!t || !state.controller) return;
    var PV = window.PaymentVerification;
    if (t.hasAttribute('data-pv-verify')) { verifySubmit(t, 'verifyPayment', verifyFind(t.getAttribute('data-pv-verify'))); return; }
    if (t.hasAttribute('data-pv-flag')) { verifyFlagOpen = t.getAttribute('data-pv-flag'); renderVerify(); return; }
    if (t.hasAttribute('data-pv-flag-cancel')) { verifyFlagOpen = ''; renderVerify(); return; }
    var rowEl = t.closest('.pv-row'), inp = rowEl ? $('.pv-flag-reason', rowEl) : null, errEl = rowEl ? $('.pv-flag-err', rowEl) : null;
    var reason = inp ? inp.value : '', problem = PV.reasonError(reason);
    if (problem) { if (errEl) errEl.textContent = problem; if (inp) inp.focus(); return; }
    verifySubmit(t, 'flagPayment', verifyFind(t.getAttribute('data-pv-flag-save')), { reason: reason.trim() });
  }

  // ---- Dashboard
  function renderDashboard() {
    var activeClients = state.clients.filter(function (c) { return c.status !== 'סיים טיפול'; });
    $('#kpiActive').textContent = activeClients.filter(function(c){return c.status==='פעיל';}).length;
    var totalRev = activeClients.filter(function (c) { return c.status === 'פעיל'; })
      .reduce(function (s, c) { return s + monthlyRevenue(c); }, 0);
    $('#kpiRevenue').textContent = money(totalRev);
    var openLeads = state.leads.filter(function (l) { return l.stage !== 'not_relevant' && l.stage !== 'active'; }).length;
    $('#kpiLeads').textContent = openLeads;
    var activeOnly = activeClients.filter(function (c) { return c.status === 'פעיל'; });

    var byService = {};
    SERVICE_TYPES.forEach(function (s) { byService[s] = 0; });
    activeOnly.forEach(function (c) {
      parseServices(c.serviceType).forEach(function (s) {
        if (byService[s] === undefined) byService[s] = 0;
        byService[s]++;
      });
    });
    renderBars('#byService', byService);

    var byLoc = {};
    LOCATIONS.forEach(function (l) { byLoc[l] = 0; });
    activeOnly.forEach(function (c) {
      var loc = c.location;
      if (!loc) return;
      if (byLoc[loc] === undefined) byLoc[loc] = 0;
      byLoc[loc]++;
    });
    renderBars('#byLocation', byLoc);

    var pipeline = $('#pipeline');
    pipeline.innerHTML = '';
    STAGES.forEach(function (s) {
      var n = state.leads.filter(function (l) { return l.stage === s.id; }).length;
      var div = document.createElement('div');
      div.className = 'pc';
      div.innerHTML = '<div class="n">' + n + '</div><div class="l">' + s.he + '</div>';
      pipeline.appendChild(div);
    });

    renderCreditAlerts(activeOnly);
    renderRenewalAlerts(activeOnly);
    renderStopFlags();
    renderExtraRequests();
    renderDashPatientSearch();
    renderLeadMeetingReports();
    renderMyDay();
  }

  // ---- «היום שלי» (OP-CRM-1, CHANGELOG-my-day.md) ----
  // The pure model lives in public/my-day.js; this draws it and routes the
  // row actions to the existing screens (lead modal, clients tab, the alert
  // panels below, «מסלול המשך»). Nothing is written from here.
  var myDayDomain = '';
  var myDayTaskTab = 'all'; // «משימות» sub-tab (MyDay.TASK_TABS id)
  function renderMyDay() {
    var box = $('#myDay');
    if (!box || !window.MyDay) return;
    var CLm = window.ContinuationLogic, contNames = {};
    if (CLm && Array.isArray(state.continuationRoster)) state.continuationRoster.forEach(function (p) { var sid = CLm.subjectId(CLm.patientRef(p)); if (sid) contNames[sid] = String(p.name || '').trim(); });
    var m = window.MyDay.build({
      leads: state.leads, clients: state.clients, stopFlags: state.stopFlags, extraRequests: state.extraRequests,
      continuation: state.continuationRows, continuationNames: contNames, offers: state.offers, tasks: state.tasks, activity: state.activity,
      today: today(), user: state.user, renewalInfo: renewalInfo, oneTimeRows: otsMyDayRows(),
      // «אחראי» of every derived collection row: all holders of the role («אורן / ורד»)
      collectionsOwner: state.collectionsOwners.length ? state.collectionsOwners.join(' / ') : state.collectionsOwner
    });
    var dayName = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'][new Date(today() + 'T12:00:00').getDay()];
    var card = function (k) {
      return '<button type="button" class="md-card acc-' + escapeHtml(k.id) + '" data-md-domain="' + escapeHtml(k.domain || k.id) + '" aria-pressed="' + (myDayDomain === (k.domain || k.id)) + '">' +
        (k.value === null ? '<span class="v na">—</span>' : '<span class="v">' + k.value + '</span>') + '<span class="l">' + escapeHtml(k.label) + '</span>' +
        (k.second ? '<span class="l2"><b>' + k.second.value + '</b> ' + escapeHtml(k.second.label) + '</span>' : '') + (k.hint ? '<span class="l2">' + escapeHtml(k.hint) + '</span>' : '') + '</button>';
    };
    var editor = state.role === 'editor';
    var row = function (r) {
      // a persisted task row carries the CRM subject so ✓ / 📞 work right here (handleCrmClick)
      var crmAttrs = r.kind === 'task' ? ' data-crm-lead="' + escapeHtml(r.leadId || '') + '" data-crm-client="' + escapeHtml(r.clientId || '') + '" data-crm-name="' + escapeHtml(r.name) + '"' : '';
      var taskBtns = r.kind === 'task' && editor ? crmTaskButtons(r.taskId, r.taskKind, false) : '';
      return '<div class="md-row' + (r.priority === 'exception' ? ' is-exception' : '') + '" data-md-open="' + escapeHtml(r.open) + '" data-md-id="' + escapeHtml(r.subjectId) + '" data-md-name="' + escapeHtml(r.name) + '"' + crmAttrs + '>' +
        '<span><b class="name">' + escapeHtml(r.name) + '</b>' + (r.sub ? '<br><span class="sub">' + escapeHtml(r.sub) + '</span>' : '') + '</span>' +
        '<span><b>' + escapeHtml(r.action) + '</b>' + (r.why ? '<br><span class="sub">' + escapeHtml(r.why) + '</span>' : '') + '</span>' +
        '<span>' + (r.when ? escapeHtml(window.MyDay.fmtDate(r.when) + (r.time ? ' ' + r.time : '')) : '—') + '<br><span class="md-chip st-' + escapeHtml(r.priority === 'exception' ? 'exception' : (r.kind === 'task' && r.state === 'undated' ? 'today' : r.state)) + '">' + escapeHtml(window.MyDay.stateText(r)) + '</span></span>' +
        '<span>' + escapeHtml(r.owner || '—') + '</span>' +
        '<span class="md-last">' + (r.lastContact ? escapeHtml(window.MyDay.lastContactText(r)) + (r.lastContact.summary ? '<br><span class="sub">' + escapeHtml(r.lastContact.summary.slice(0, 60)) + '</span>' : '') : '<span class="sub">—</span>') + '</span>' +
        '<span class="md-actions">' + taskBtns + '<button type="button" class="btn btn-primary btn-sm" data-md-go="1">' + (r.open === 'lead' ? 'פתיחת הליד' : r.open === 'client' ? 'כרטיס' : r.open === 'continuation' ? 'מסלול המשך' : r.open === 'offer' ? 'להצעה' : 'לפעולה') + '</button></span></div>';
    };
    var block = function (rows, cap) {
      if (!rows.length) return '<p class="md-empty">אין פריטים.</p>';
      var list = cap ? rows.slice(0, cap) : rows;
      return '<div class="md-rows"><div class="md-row h"><span>מי</span><span>הפעולה ולמה עכשיו</span><span>מועד ומצב</span><span>אחראי</span><span>קשר אחרון ותוצאה</span><span></span></div>' + list.map(row).join('') + '</div>' +
        (cap && rows.length > cap ? '<p class="md-empty">מוצגים ' + cap + ' מתוך ' + rows.length + '</p>' : '');
    };
    // «היום» is the team's page (Sandra 21/11/2026): every owner's work, the «אחראי» column says whose.
    var html = '<div class="md-head"><h2>היום</h2><span class="sub">יום ' + dayName + ', ' + escapeHtml(window.MyDay.fmtDate(m.today)) + ' · כל הצוות</span></div>';
    html += '<div class="md-cards">' + m.cards.map(card).join('') + '</div>';
    if (!myDayDomain) {
      // Phase C: the day in priority order — overdue payments, dated follow-ups/tasks, calls today,
      // intros today, undecided intros, first contact, starts/continuation, approvals,
      // (money), later. Every row appears once; the cards count the same rows.
      m.sections.forEach(function (sec, idx) {
        html += '<section class="md-domain md-sec-' + escapeHtml(sec.id) + (sec.id === 'overdue_payments' || sec.id === 'dated' ? ' md-urgent' : '') + '"><div class="md-title"><strong>' + (idx + 1) + '. ' + escapeHtml(sec.label) + '</strong> <span class="md-n">' + sec.rows.length + '</span></div>' + block(sec.rows, 8) + '</section>';
      });
    } else {
      // Drill-down (Sandra 13/12/2026): sub-tabs by task type, then «באיחור» / «להיום» / «בימים הקרובים»
      // apart, newest first; a dated task is listed only TASK_LOOKAHEAD_DAYS before its date.
      m.domains.forEach(function (d) {
        if (myDayDomain !== d.id) return;
        var MD = window.MyDay, rows = m.rowsBy[d.id], tabsHtml = '';
        if (d.id === 'tasks' && MD.taskTabs) {
          var tabs = MD.taskTabs(rows);
          if (!tabs.some(function (t) { return t.id === myDayTaskTab; })) myDayTaskTab = 'all';
          tabsHtml = '<div class="md-tabs" role="tablist" aria-label="סוג משימה">' + tabs.map(function (t) {
            return '<button type="button" role="tab" class="md-tab' + (t.id === myDayTaskTab ? ' active' : '') + '" aria-selected="' + (t.id === myDayTaskTab) + '" data-md-tab="' + escapeHtml(t.id) + '">' +
              escapeHtml(t.label) + ' <span class="md-n">' + t.count + '</span></button>';
          }).join('') + '</div>';
          if (myDayTaskTab !== 'all') rows = rows.filter(function (r) { return MD.taskTab(r) === myDayTaskTab; });
        }
        var groups = MD.timeGroups ? MD.timeGroups(rows) : [{ id: 'all', label: '', rows: rows }];
        html += '<section class="md-domain acc-' + escapeHtml(d.id) + '"><div class="md-title"><strong>' + escapeHtml(d.label) + '</strong> <span class="md-n">' + rows.length + '</span> <button type="button" class="link-btn" data-md-domain="">חזרה לכל התחומים</button></div>' + tabsHtml +
          (groups.length ? groups.map(function (g) {
            return '<div class="md-group md-group-' + escapeHtml(g.id) + '"><h3 class="md-group-title">' + escapeHtml(g.label) + ' <span class="md-n">' + g.rows.length + '</span></h3>' + block(g.rows, 0) + '</div>';
          }).join('') : block([], 0)) +
          (d.id === 'tasks' && m.futureTasks ? '<p class="md-empty md-future">ועוד ' + m.futureTasks + ' משימות עתידיות — יופיעו כאן ' + (MD.TASK_LOOKAHEAD_DAYS === 7 ? 'שבוע' : MD.TASK_LOOKAHEAD_DAYS + ' ימים') + ' לפני המועד שלהן.</p>' : '') + '</section>';
      });
    }
    if (!m.total) html += '<p class="md-empty">אין משימות פתוחות היום 🎉</p>';
    box.innerHTML = html;
  }
  function myDayOpen(kind, id, name) {
    if (kind === 'lead') {
      var l = state.leads.find(function (x) { return x.id === id; });
      if (l) openLeadModal(l);
    } else if (kind === 'client') {
      dashOpenInTab({ tab: 'clients', name: name });
    } else if (kind === 'stopflag') {
      var p = $('#panel-stopflags'); if (p) p.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else if (kind === 'extra') {
      var e = $('#panel-extras'); if (e) e.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else if (kind === 'continuation') {
      state.continuationSubjectId = String(id || '').trim();
      state.continuationSearch = ''; var ci = $('#continuationSearch'); if (ci) ci.value = '';
      setView('continuation');
    } else if (kind === 'offer') {
      setView('packages');
    }
  }

  // ---- «חיפוש מטופל» — the box pinned above the KPI strip on «היום שלי» ----
  // Jump-to-patient over the lists the app has ALREADY loaded (state.clients,
  // state.leads): no new fetch, no new Apps Script action. The matching rule is
  // pure and unit-tested in public/global-search.js; this layer is markup,
  // keyboard and navigation only.
  //
  // MONEY: a row is name · phone · service/house + a status hint. Nothing
  // financial is read or rendered, so an operational session (דנה) sees the
  // same rows ורד does — and a patient hidden from a list is hidden here too,
  // because the source IS that list.
  var gsRows = [];      // the rows currently drawn (index === option index)
  var gsActive = -1;    // keyboard highlight
  var gsTimer = null;   // input debounce (~150ms)

  function globalSearchEls() {
    return { input: $('#globalSearch'), box: $('#globalSearchResults') };
  }

  function closeGlobalSearch() {
    var el = globalSearchEls();
    if (!el.box) return;
    el.box.hidden = true;
    el.box.innerHTML = '';
    gsRows = [];
    gsActive = -1;
    if (el.input) el.input.setAttribute('aria-expanded', 'false');
  }

  function clearGlobalSearch() {
    state.globalSearch = '';
    var el = globalSearchEls();
    if (el.input) el.input.value = '';
    closeGlobalSearch();
  }

  function gsHighlight(next) {
    var el = globalSearchEls();
    if (!el.box || !gsRows.length) return;
    var opts = $$('.gs-opt', el.box);
    if (!opts.length) return;
    gsActive = ((next % opts.length) + opts.length) % opts.length;
    opts.forEach(function (o, i) {
      o.classList.toggle('is-active', i === gsActive);
      o.setAttribute('aria-selected', i === gsActive ? 'true' : 'false');
    });
    if (opts[gsActive].scrollIntoView) opts[gsActive].scrollIntoView({ block: 'nearest' });
  }

  function renderGlobalSearch() {
    var el = globalSearchEls();
    if (!el.box || !window.GlobalSearch) return;
    var q = String(state.globalSearch || '').trim();
    if (!q) { closeGlobalSearch(); return; }
    gsRows = window.GlobalSearch.search(q, { clients: state.clients, leads: state.leads });
    gsActive = -1;
    if (!gsRows.length) {
      el.box.innerHTML = '<div class="gs-none">לא נמצא מטופל או ליד מתאים</div>';
    } else {
      el.box.innerHTML = gsRows.map(function (r, i) {
        return '<button type="button" class="gs-opt" role="option" aria-selected="false" data-gs-index="' + i + '">' +
          '<span class="gs-name">' + escapeHtml(r.name || '—') + '</span>' +
          (r.phone ? '<span class="gs-sub">' + escapeHtml(r.phone) + '</span>' : '') +
          (r.sub ? '<span class="gs-sub">' + escapeHtml(r.sub) + '</span>' : '') +
          '<span class="gs-hint st-' + escapeHtml(r.statusKind) + '">' + escapeHtml(r.statusLabel) + '</span>' +
          '</button>';
      }).join('');
    }
    el.box.hidden = false;
    if (el.input) el.input.setAttribute('aria-expanded', 'true');
  }

  // Open the result on its own tab, exactly as finding it there by hand would:
  // the tab's own search is prefilled (so the patient is isolated) and the card
  // is scrolled into view. A lead opens its editing modal, as in the לידים tab.
  function globalSearchOpen(row) {
    if (!row) return;
    clearGlobalSearch();
    if (row.kind === 'lead') {
      state.leadSearch = row.name || '';
      var li = $('#leadsSearch'); if (li) li.value = state.leadSearch;
      setView('leads');
      var lead = state.leads.filter(function (x) { return String(x.id) === String(row.id); })[0];
      if (lead) openLeadModal(lead);
      return;
    }
    dashOpenInTab({ tab: row.tab, name: row.name });
    var listSel = row.tab === 'inactive' ? '#inactiveList' : '#clientsList';
    var cardSel = row.tab === 'inactive' ? '.arc-card' : '.client-card';
    var list = $(listSel);
    var card = list ? $(cardSel, list) : null;
    if (card && card.scrollIntoView) card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function bindGlobalSearch() {
    var el = globalSearchEls();
    if (!el.input || !el.box) return;
    el.input.addEventListener('input', function (e) {
      state.globalSearch = e.target.value;
      if (gsTimer) clearTimeout(gsTimer);
      gsTimer = setTimeout(function () { gsTimer = null; renderGlobalSearch(); }, 150);
    });
    el.input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { clearGlobalSearch(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        if (gsTimer) { clearTimeout(gsTimer); gsTimer = null; renderGlobalSearch(); }
        if (!gsRows.length) return;
        e.preventDefault();
        gsHighlight(gsActive < 0 ? (e.key === 'ArrowDown' ? 0 : gsRows.length - 1) : gsActive + (e.key === 'ArrowDown' ? 1 : -1));
        return;
      }
      if (e.key === 'Enter') {
        if (gsTimer) { clearTimeout(gsTimer); gsTimer = null; renderGlobalSearch(); }
        if (!gsRows.length) return;
        e.preventDefault();
        globalSearchOpen(gsRows[gsActive >= 0 ? gsActive : 0]);
      }
    });
    el.input.addEventListener('focus', function () { if (String(state.globalSearch || '').trim()) renderGlobalSearch(); });
    el.box.addEventListener('mousedown', function (e) { e.preventDefault(); }); // keep focus off the blur path
    el.box.addEventListener('click', function (e) {
      var opt = e.target.closest('[data-gs-index]');
      if (opt) globalSearchOpen(gsRows[Number(opt.getAttribute('data-gs-index'))]);
    });
    // clicking anywhere outside the box closes the dropdown
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.gs-wrap')) closeGlobalSearch();
    });
  }

  // ---- Cross-tab patient locator (איתור מטופל, dashboard) ----
  // Searches Clients (any status), the Clients-removed tombstones and orphan
  // billing rows AT ONCE via the pure PatientSearch module, so a patient is
  // findable even when no tab shows a card (the 2026-08-26 dropped-row
  // incident: orphan payments in גבייה, no card anywhere). This layer does
  // rendering + navigation only — classification lives in
  // public/patient-search.js.
  function dashStatusChip(row) {
    var bg = '#d4edda', fg = '#155724', label = row.status || 'פעיל';
    if (row.kind === 'removed') { bg = '#e2d6f8'; fg = '#4a2a80'; label = 'נמחק'; }
    else if (row.kind === 'billing-only') { bg = '#f8d7da'; fg = '#721c24'; label = 'גבייה בלבד'; }
    else if (row.status === 'סיים טיפול') { bg = '#e2e3e5'; fg = '#41464b'; }
    else if (row.status === 'לא פעיל') { bg = '#f8d7da'; fg = '#721c24'; }
    else if (row.status === 'הפסקה זמנית') { bg = '#fff3cd'; fg = '#856404'; }
    return '<span style="font-size:0.72rem;padding:2px 10px;border-radius:20px;background:' + bg +
      ';color:' + fg + ';font-weight:600;">' + escapeHtml(label) + '</span>';
  }

  // Jump to the tab that owns this result, with its per-tab search prefilled
  // so the patient is already isolated when the tab opens.
  function dashOpenInTab(row) {
    var name = row.name || '';
    if (row.tab === 'clients') {
      state.clientSearch = name;
      state.clientTab = 'all';
      state.clientType = 'all';
      var ci = $('#clientsSearch'); if (ci) ci.value = name;
      setView('clients');
    } else if (row.tab === 'inactive') {
      state.inactiveSearch = name;
      var ii = $('#inactiveSearch'); if (ii) ii.value = name;
      setView('inactive');
    } else {
      state.billingSearch = name;
      var bi = $('#billingSearch'); if (bi) bi.value = name;
      setView('billing');
    }
  }

  function dashSearchRow(row) {
    var el = document.createElement('div');
    el.className = 'bd-line';
    var detail = '';
    if (row.kind === 'removed') {
      var viaLabel = row.removedVia === 'explicit-delete' ? 'נמחק ידנית (✕)' : 'נשמט בשמירה';
      detail = '<span class="bd-out">' + viaLabel +
        (row.removedAt ? ' · ' + displayDate(row.removedAt) : '') + '</span> ';
    } else if (row.kind === 'billing-only') {
      detail = '<span class="bd-out">מטופל ללא כרטיס — ' + row.paymentsCount +
        ' רשומות גבייה, נגבה ' + money(row.collected) + '</span> ';
    }
    el.innerHTML =
      '<span>' + escapeHtml(row.name || '—') + ' ' + dashStatusChip(row) + '</span>' +
      '<span>' + detail + '</span>';
    var actions = el.lastChild;
    if (row.kind === 'removed') {
      // No card to open — the recovery action IS the destination.
      if (state.role === 'editor') {
        var rb = document.createElement('button');
        rb.className = 'btn btn-ghost';
        rb.textContent = 'שחזר מטופל';
        rb.onclick = function () { performRestoreRemovedClient(String(row.id), row.name); };
        actions.appendChild(rb);
      }
    } else {
      var ob = document.createElement('button');
      ob.className = 'btn btn-ghost';
      ob.textContent = row.tab === 'clients' ? 'פתח במטופלים'
        : row.tab === 'inactive' ? 'פתח בלא פעילים'
        : 'פתח בגבייה';
      ob.onclick = function () { dashOpenInTab(row); };
      actions.appendChild(ob);
    }
    return el;
  }

  function renderDashPatientSearch() {
    var box = $('#dashPatientResults');
    if (!box) return;
    var q = state.dashSearch.trim();
    if (!q) { box.innerHTML = ''; return; }
    // Deleted patients must be findable here too → lazily pull the tombstones
    // on the first search and re-render when they land.
    ensureRemovedClients(function () { if (state.view === 'dashboard') renderDashPatientSearch(); });
    var rows = PatientSearch.searchPatients(q, {
      clients: state.clients,
      removedClients: Array.isArray(state.removedClients) ? state.removedClients : [],
      payments: state.payments
    });
    box.innerHTML = '';
    if (!rows.length) {
      box.innerHTML = '<div class="bd-line muted">לא נמצא מטופל בשם הזה — בשום לשונית</div>';
      return;
    }
    rows.forEach(function (rw) { box.appendChild(dashSearchRow(rw)); });
  }

  // Credit alert: active patients who owe a make-up session (creditsOwed > 0),
  // so Vered knows a make-up is owed. Display-only — the balance is
  // server-managed (recordSessionOutcome); the dashboard never writes it.
  // Inline mirror of VeredAlerts.creditAlerts in public/vered-alerts.js — keep
  // both in sync (the browser has no build step to import the module).
  function renderCreditAlerts(activeClients) {
    var box = $('#creditAlerts');
    if (!box) return;
    var owing = (activeClients || [])
      .filter(function (c) { return (toNum(c.creditsOwed) || 0) > 0; })
      .sort(function (a, b) { return (toNum(b.creditsOwed) || 0) - (toNum(a.creditsOwed) || 0); });
    if (!owing.length) {
      box.innerHTML = '<div class="renewals-empty">✅ אין מטופלים עם קרדיט מפגשים פתוח</div>';
      return;
    }
    var rows = owing.map(function (c) {
      var credits = toNum(c.creditsOwed) || 0;
      var unit = credits === 1 ? 'מפגש' : 'מפגשים';
      return '<div class="renewal-row renewal-warn" data-client-id="' + escapeHtml(c.id) + '">' +
        '<div class="renewal-main">' +
          '<div class="renewal-name">' + escapeHtml(c.name) + '</div>' +
        '</div>' +
        '<div class="renewal-meta">' +
          '<span class="chip chip-amount">קרדיט: ' + credits + ' ' + unit + '</span>' +
        '</div>' +
      '</div>';
    }).join('');
    box.innerHTML = '<div class="renewals-section renewals-warn">' +
      '<div class="renewals-section-title">🎟️ קרדיט מפגשים — יש להשלים מפגש</div>' +
      rows +
    '</div>';
  }

  // Resolve a pending flag to a client at RENDER time, so flags already written
  // with an empty clientId (the server write-time match needs a persisted phone
  // + exact name) still resolve in the dashboard. Order: an explicit clientId
  // wins; else the reported phone vs ANY of the client's phone fields
  // (treatmentContactPhone / payerPhone / patient phone) — a phone match alone
  // is enough; else a unique exact-name match. Name is only a soft tiebreaker,
  // never a hard gate. Returns { client, ambiguous }.
  function clientPhoneMatches(c, key) {
    if (!c || !key) return false;
    return [c.treatmentContactPhone, c.payerPhone, c.phone].some(function (p) {
      return recoverPhone(p) === key;
    });
  }
  function resolveStopFlagClient(flag) {
    if (flag && flag.clientId) {
      var byId = state.clients.find(function (c) { return c.id === flag.clientId; });
      if (byId) return { client: byId, ambiguous: false, candidates: [byId] };
    }
    var key = recoverPhone(flag && flag.phone);
    var byPhone = key ? state.clients.filter(function (c) { return clientPhoneMatches(c, key); }) : [];
    if (byPhone.length === 1) return { client: byPhone[0], ambiguous: false, candidates: byPhone };
    var nameQ = ((flag && flag.name) || '').trim().toLowerCase();
    if (byPhone.length > 1) {
      var narrowed = nameQ ? byPhone.filter(function (c) { return (c.name || '').trim().toLowerCase() === nameQ; }) : [];
      if (narrowed.length === 1) return { client: narrowed[0], ambiguous: false, candidates: byPhone };
      return { client: null, ambiguous: true, candidates: byPhone };
    }
    if (nameQ) {
      var byName = state.clients.filter(function (c) { return (c.name || '').trim().toLowerCase() === nameQ; });
      if (byName.length === 1) return { client: byName[0], ambiguous: false, candidates: byName };
      if (byName.length > 1) return { client: null, ambiguous: true, candidates: byName };
    }
    return { client: null, ambiguous: false, candidates: [] };
  }

  // Pending stop-treatment flags from the therapists app, awaiting Vered's
  // confirmation. Surfaced only — discharge stays a manual action.
  function renderStopFlags() {
    var box = $('#stopFlagsAlerts');
    if (!box) return;
    var pending = (state.stopFlags || []).filter(function (f) { return f.status === 'pending'; });
    if (!pending.length) {
      box.innerHTML = '<div class="renewals-empty">✅ אין בקשות הפסקה ממתינות</div>';
      return;
    }
    box.innerHTML = pending.map(function (f) {
      var res = resolveStopFlagClient(f);
      var client = res.client;
      var who = client ? client.name : (f.name || '— ללא שם —');
      var phoneChip = '<span class="chip">' + escapeHtml(f.phone || '—') + '</span>';
      var reportedChips =
        (f.reportedBy ? '<span class="chip">דווח ע״י: ' + escapeHtml(f.reportedBy) + '</span>' : '') +
        (f.reportedAt ? '<span class="chip">' + escapeHtml(displayDate(f.reportedAt)) + '</span>' : '');
      var noteHtml = f.note ? '<div class="renewal-note">' + escapeHtml(f.note) + '</div>' : '';
      var action;
      if (client) {
        action = '<button class="btn btn-wa-stop" data-action="open-exit" data-flag-id="' + escapeHtml(f.id) + '">סיים טיפול</button>';
      } else if (res.ambiguous) {
        // Real manual-pick control: one button per candidate client. Picking sets
        // the flag's clientId and opens the exit modal, reusing the discharge +
        // resolve path so the flag clears on discharge.
        action = '<div class="stopflag-pick"><span class="stopflag-pick-label">התאמה מרובה — בחר מטופל:</span>' +
          res.candidates.map(function (c) {
            var bits = [c.name || 'ללא שם'];
            if (c.status) bits.push(c.status);
            if (c.phone) bits.push(c.phone);
            return '<button class="btn btn-wa-stop" data-action="pick-client" data-flag-id="' +
              escapeHtml(f.id) + '" data-client-id="' + escapeHtml(c.id) + '">' +
              escapeHtml(bits.join(' · ')) + '</button>';
          }).join('') +
        '</div>';
      } else {
        action = '<span class="chip chip-amount">לא נמצא מטופל תואם</span>';
      }
      // Dismiss/remove control on EVERY row — the only action for an orphaned
      // flag ("לא נמצא מטופל תואם", e.g. a test phone with no client), and a
      // "this was a mistake" escape on matched rows. Resolves the flag by id
      // (existing internal resolveStopFlag) WITHOUT discharging; editor-only.
      var dismiss = '<button class="btn btn-danger edit-only" data-action="dismiss-flag" ' +
        'data-flag-id="' + escapeHtml(f.id) + '" title="הסר את בקשת ההפסקה מהרשימה (ללא סיום טיפול)">מחק</button>';
      return '<div class="renewal-row renewal-stop" data-flag-id="' + escapeHtml(f.id) + '">' +
        '<div class="renewal-main">' +
          '<div class="renewal-name">' + escapeHtml(who) + '</div>' +
          phoneChip + reportedChips +
        '</div>' +
        noteHtml +
        '<div class="renewal-actions">' + action + dismiss + '</div>' +
      '</div>';
    }).join('');
  }

  // ===== Over-package extra-session requests (Vered approval) =====
  // The therapists app posts a request when Yarden books beyond a patient's
  // monthly package. Vered sees pending ones here and approves; approving stamps
  // approvedBy/At server-side. Mirrors the stop-flags panel.
  function renderExtraRequests() {
    var box = $('#extraRequestsAlerts');
    if (!box) return;
    var pending = (state.extraRequests || []).filter(function (r) { return String(r.status) === 'pending'; });
    if (!pending.length) {
      box.innerHTML = '<div class="renewals-empty">✅ אין בקשות לטיפול נוסף הממתינות לאישור</div>';
      return;
    }
    box.innerHTML = pending.map(function (r) {
      var who = r.patientName || '— ללא שם —';
      var chips =
        '<span class="chip">' + escapeHtml(r.phone || '—') + '</span>' +
        (r.treatmentType ? '<span class="chip chip-next">' + escapeHtml(displayServiceTypeSafe(r.treatmentType)) + '</span>' : '') +
        (r.therapist ? '<span class="chip">מטפל: ' + escapeHtml(r.therapist) + '</span>' : '') +
        ((r.quota || r.used) ? '<span class="chip chip-amount">נוצלו ' + (r.used || 0) + ' מתוך ' + (r.quota || 0) + '</span>' : '') +
        (r.monthKey ? '<span class="chip">' + escapeHtml(r.monthKey) + '</span>' : '');
      var noteHtml = r.note ? '<div class="renewal-note">' + escapeHtml(r.note) + '</div>' : '';
      var approve = '<button class="btn btn-primary edit-only" data-action="approve-extra" ' +
        'data-extra-id="' + escapeHtml(r.id) + '">אשר טיפול נוסף</button>';
      return '<div class="renewal-row renewal-warn" data-extra-id="' + escapeHtml(r.id) + '">' +
        '<div class="renewal-main">' +
          '<div class="renewal-name">' + escapeHtml(who) + '</div>' + chips +
        '</div>' + noteHtml +
        '<div class="renewal-actions">' + approve + '</div>' +
      '</div>';
    }).join('');
  }

  // Safe label for a treatment type on Vered's side (outpatient has no Hebrew
  // relabel map for therapists' types; show the raw value, just escaped).
  function displayServiceTypeSafe(v) { return String(v == null ? '' : v); }

  function handleExtraRequestClick(e) {
    var btn = e.target.closest('[data-action="approve-extra"]');
    if (!btn) return;
    if (state.role !== 'editor') return;
    var id = btn.getAttribute('data-extra-id');
    var req = (state.extraRequests || []).find(function (r) { return r.id === id; });
    if (!req) { toast('הבקשה לא נמצאה', true); return; }
    if (!confirm('לאשר טיפול נוסף עבור ' + (req.patientName || req.phone || '') + ' מעבר לחבילה החודשית?')) return;
    var prev = { status: req.status, approvedBy: req.approvedBy, approvedAt: req.approvedAt };
    req.status = 'approved';
    req.approvedBy = 'Vered';
    req.approvedAt = new Date().toISOString();
    renderExtraRequests();
    busyRun(btn, function () {
      return apiApproveExtra(id, 'Vered')
        .then(function () { toast('הטיפול הנוסף אושר'); })
        .catch(function (err) {
          req.status = prev.status; req.approvedBy = prev.approvedBy; req.approvedAt = prev.approvedAt;
          renderExtraRequests();
          toast('האישור לא נשמר: ' + err.message, true);
        });
    });
  }


  // Delegated click handler for the pending stop-flags panel. Handles both the
  // single-match "סיים טיפול" button and the ambiguous-case candidate picker.
  function handleStopFlagClick(e) {
    var dismissBtn = e.target.closest('[data-action="dismiss-flag"]');
    if (dismissBtn) {
      busyRun(dismissBtn, function () { return dismissStopFlag(dismissBtn.getAttribute('data-flag-id')); });
      return;
    }
    var btn = e.target.closest('[data-action="open-exit"], [data-action="pick-client"]');
    if (!btn) return;
    var flagId = btn.getAttribute('data-flag-id');
    var flag = (state.stopFlags || []).find(function (f) { return f.id === flagId; });
    if (!flag) { toast('לא נמצא מטופל תואם', true); return; }
    var client;
    if (btn.getAttribute('data-action') === 'pick-client') {
      var cid = btn.getAttribute('data-client-id');
      client = state.clients.find(function (c) { return c.id === cid; });
    } else {
      client = resolveStopFlagClient(flag).client;
    }
    if (!client) { toast('לא נמצא מטופל תואם', true); return; }
    // Align the flag to the chosen/resolved client so the post-discharge cleanup
    // (resolveStopFlagsForClient, matched by clientId) clears this flag — this is
    // what fixes the ambiguous-flag dead-end where clientId was never set.
    flag.clientId = client.id;
    openExitModal(client);
  }

  // Remove a single stop-flag from the panel WITHOUT discharging — Vered's
  // dismiss for a false report or an orphaned flag (no matching client, e.g. a
  // test phone). Resolves by id via the existing internal resolveStopFlag, which
  // works for orphaned flags too (they have an id, just no clientId). After a
  // confirm, the flag is marked resolved locally so the pending filter drops the
  // row immediately; a failed write is rolled back and re-rendered.
  function dismissStopFlag(flagId) {
    if (state.role !== 'editor') return;
    var flag = (state.stopFlags || []).find(function (f) { return f.id === flagId; });
    if (!flag) { toast('בקשת ההפסקה לא נמצאה', true); return; }
    var who = flag.name || flag.phone || '';
    if (!confirm('להסיר את בקשת ההפסקה' + (who ? ' של ' + who : '') + ' מהרשימה?\n' +
                 'הפעולה אינה מסמנת סיום טיפול — רק מסירה את ההתראה.')) return;
    var prev = { status: flag.status, resolvedBy: flag.resolvedBy, resolvedAt: flag.resolvedAt };
    flag.status = 'resolved';
    flag.resolvedBy = 'Vered';
    flag.resolvedAt = new Date().toISOString();
    renderStopFlags();
    return apiPostAction('resolveStopFlag', { id: flag.id, resolvedBy: 'Vered' })
      .then(function () { toast('בקשת ההפסקה הוסרה'); })
      .catch(function (err) {
        flag.status = prev.status;
        flag.resolvedBy = prev.resolvedBy;
        flag.resolvedAt = prev.resolvedAt;
        renderStopFlags();
        toast('שגיאה: ' + err.message, true);
      });
  }

  // Mark every pending stop-flag for a client resolved (called after discharge).
  // Best-effort: failures are logged, never block the discharge that succeeded.
  function resolveStopFlagsForClient(clientId) {
    var pending = (state.stopFlags || []).filter(function (f) {
      return f.clientId === clientId && f.status === 'pending';
    });
    return Promise.all(pending.map(function (f) {
      return apiPostAction('resolveStopFlag', { id: f.id, resolvedBy: 'Vered' })
        .then(function () {
          f.status = 'resolved';
          f.resolvedBy = 'Vered';
          f.resolvedAt = new Date().toISOString();
        })
        .catch(function (err) { console.warn('[ezone] resolveStopFlag failed', f.id, err.message); });
    }));
  }

  // ---- WhatsApp helpers
  // --- phone handling -----------------------------------------------------
  // Canonical STORE/compare form is leading-zero, no separators (0501234567).
  // wa.me needs the 972 form — produced only at link-build time via phoneToWa.
  function phoneDigits(raw) {
    var s = String(raw == null ? '' : raw).replace(/[\s\-\(\)]/g, '');
    if (s.indexOf('+') === 0) s = s.slice(1);
    if (s.indexOf('00') === 0) s = s.slice(2);
    return s.replace(/\D/g, '');
  }
  // Entry normalization: strip separators; +972 / 972 / 00972 -> leading 0.
  // Does NOT invent a missing leading zero (that is a Sheets-recovery concern).
  function normalizePhone(raw) {
    var s = phoneDigits(raw);
    if (!s) return '';
    if (s.indexOf('972') === 0) s = '0' + s.slice(3);
    return s;
  }
  // Read-side recovery: like normalize, plus restore a leading zero that Google
  // Sheets dropped by coercing a numeric-looking phone to a number. Idempotent.
  function recoverPhone(raw) {
    var s = normalizePhone(raw);
    if (s && s.charAt(0) !== '0') s = '0' + s;
    return s;
  }
  // Patient's primary phone for display/edit: the populated `phone` column,
  // falling back to the legacy (usually-empty for active clients)
  // treatmentContactPhone. Leading-zero recovery is applied so a Sheets-coerced
  // 9-digit number still shows the full 10-digit canonical form.
  function clientPhone(c) {
    return recoverPhone(c && c.phone) || recoverPhone(c && c.treatmentContactPhone);
  }
  // Mobile / cross-app matching keys: exactly 10 digits, leading zero.
  function isValidMobile(p) { return /^0\d{9}$/.test(p); }
  // payerPhone only: also allow a 9-digit Israeli landline (031234567).
  function isValidPayerPhone(p) { return /^0\d{8,9}$/.test(p); }
  // wa.me link form: canonical leading-zero -> 972 international.
  function phoneToWa(phone) {
    var p = normalizePhone(phone);
    return p ? '972' + p.slice(1) : '';
  }
  // Entry guard: normalize then validate. Returns the canonical value on
  // success ('' when empty and not required), or false (after a Hebrew toast)
  // when the value is non-empty-invalid or required-but-empty.
  function acceptPhone(raw, label, mode, required) {
    var norm = normalizePhone(raw);
    if (!norm) {
      if (required) { toast('יש להזין ' + label, true); return false; }
      return '';
    }
    var ok = mode === 'payer' ? isValidPayerPhone(norm) : isValidMobile(norm);
    if (!ok) {
      toast(label + ' לא תקין — ' + (mode === 'payer'
        ? 'יש להזין מספר טלפון ישראלי תקין עם אפס בהתחלה (לדוגמה 0501234567 או 031234567)'
        : 'יש להזין מספר נייד תקין בן 10 ספרות עם אפס בהתחלה (לדוגמה 0501234567)'), true);
      return false;
    }
    return norm;
  }

  // --- duplicate-client prevention --------------------------------------
  // Patient-IDENTITY phone: the patient's own number. payerPhone is deliberately
  // EXCLUDED — a payer (parent / institution) is legitimately shared across
  // siblings, so a hard block on it would reject real patients. The אחראי-טיפול
  // contact phone is likewise no longer part of identity (that role was removed
  // from the product). Identity uniqueness on the patient phone is what stops the
  // same person being entered twice (the ליעם בריאר / נועם duplicates).
  function clientIdentityPhones(c) {
    if (!c) return [];
    return [c.phone].map(recoverPhone).filter(function (p) { return !!p; });
  }
  function findClientByPhone(rawPhone, exceptId) {
    var key = recoverPhone(rawPhone);
    if (!key) return null;
    return state.clients.find(function (c) {
      if (!c || c.id === exceptId) return false;
      return clientIdentityPhones(c).indexOf(key) !== -1;
    }) || null;
  }
  // Hard block: if another client already owns this identity phone, toast a
  // Hebrew message naming them and return true (caller aborts the save).
  function duplicateClientBlock(rawPhone, exceptId) {
    var dup = findClientByPhone(rawPhone, exceptId);
    if (!dup) return false;
    toast('מטופל עם מספר טלפון זה כבר קיים: «' + (dup.name || 'ללא שם') + '». לא ניתן ליצור כפילות.', true);
    return true;
  }

  // Read-only diagnostic: group clients by canonical identity phone and return
  // groups with more than one client row, each row annotated with how many
  // Payments and ClientCharges rows reference it (clientId). Used to surface
  // duplicate patients (ליעם / נועם) before any manual merge — NO writes.
  function duplicateClientReport(clients, payments, charges) {
    var byKey = {};
    (clients || []).forEach(function (c) {
      if (!c) return;
      var keys = {};
      [c.phone].forEach(function (p) {
        var k = recoverPhone(p);
        if (k) keys[k] = true;
      });
      Object.keys(keys).forEach(function (k) { (byKey[k] = byKey[k] || []).push(c); });
    });
    function refCount(rows, id) {
      var n = 0;
      (rows || []).forEach(function (r) { if (r && String(r.clientId) === String(id)) n++; });
      return n;
    }
    var out = [];
    Object.keys(byKey).forEach(function (k) {
      var rows = byKey[k];
      if (rows.length < 2) return;
      out.push({
        phone: k,
        rows: rows.map(function (c) {
          return {
            id: c.id, name: c.name || '', status: c.status || '', phone: k,
            payments: refCount(payments, c.id), charges: refCount(charges, c.id)
          };
        })
      });
    });
    return out;
  }

  // Default survivor for a group = the (first) active row, else the first row.
  function defaultSurvivorId(group) {
    var active = (group.rows || []).find(function (r) { return r.status === 'פעיל'; });
    return active ? active.id : (group.rows[0] && group.rows[0].id);
  }

  var dupReportGroups = []; // stashed for the merge handler (index = data-group)
  function renderDuplicateReport() {
    var box = $('#duplicateClientsReport');
    if (!box) return;
    dupReportGroups = duplicateClientReport(state.clients, state.payments, state.charges);
    var groups = dupReportGroups;
    if (!groups.length) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    var editor = state.role === 'editor';
    var totalRows = groups.reduce(function (s, g) { return s + g.rows.length; }, 0);
    box.innerHTML =
      '<div class="dupreport-head">⚠️ מטופלים כפולים לפי טלפון (' + groups.length +
        ' מספרים, ' + totalRows + ' רשומות)' + (editor ? '' : ' — לעיון בלבד') + '</div>' +
      groups.map(function (g, gi) {
        var surv = defaultSurvivorId(g);
        return '<div class="dupreport-group">' +
          '<div class="dupreport-phone">' + escapeHtml(g.phone) + '</div>' +
          g.rows.map(function (r) {
            var radio = editor
              ? '<label class="dupreport-keep"><input type="radio" name="dupsurv-' + gi + '" value="' +
                  escapeHtml(String(r.id)) + '"' + (r.id === surv ? ' checked' : '') + '> שמור</label>'
              : '';
            return '<div class="dupreport-row">' + radio +
              '<span class="dupreport-name">' + escapeHtml(r.name || 'ללא שם') + '</span>' +
              '<span class="chip">' + escapeHtml(r.status || '—') + '</span>' +
              '<span class="chip">id: ' + escapeHtml(String(r.id)) + '</span>' +
              '<span class="chip">תשלומים: ' + r.payments + '</span>' +
              '<span class="chip">חיובים: ' + r.charges + '</span>' +
            '</div>';
          }).join('') +
          (editor
            ? '<div class="dupreport-actions"><button class="btn btn-danger" data-action="merge-group" data-group="' +
                gi + '">מזג למטופל שנשמר</button></div>'
            : '') +
        '</div>';
      }).join('');
  }

  // Delegated click on the duplicate report → open the merge confirm modal.
  function handleDuplicateReportClick(e) {
    var btn = e.target.closest('[data-action="merge-group"]');
    if (!btn) return;
    if (state.role !== 'editor') return;
    var gi = parseInt(btn.getAttribute('data-group'), 10);
    var group = dupReportGroups[gi];
    if (!group) return;
    var picked = $('input[name="dupsurv-' + gi + '"]:checked', $('#duplicateClientsReport'));
    var survivorId = picked ? picked.value : defaultSurvivorId(group);
    openMergeClientsModal(group, survivorId);
  }

  var pendingMerge = null;
  function openMergeClientsModal(group, survivorId) {
    var survivor = group.rows.find(function (r) { return String(r.id) === String(survivorId); });
    if (!survivor) { toast('בחר מטופל לשמירה', true); return; }
    var dups = group.rows.filter(function (r) { return String(r.id) !== String(survivorId); });
    if (!dups.length) { toast('אין כפילויות למיזוג', true); return; }
    var movePay = dups.reduce(function (s, r) { return s + r.payments; }, 0);
    var moveChg = dups.reduce(function (s, r) { return s + r.charges; }, 0);
    pendingMerge = { survivorId: String(survivorId), dupIds: dups.map(function (r) { return String(r.id); }) };

    var body = $('#mergeClientsBody');
    if (body) {
      body.innerHTML =
        '<p>לשמור את: <strong>' + escapeHtml(survivor.name || 'ללא שם') + '</strong> ' +
          '(' + escapeHtml(survivor.status || '—') + ', id ' + escapeHtml(String(survivor.id)) + ')</p>' +
        '<p>למחוק ' + dups.length + ' רשומות כפולות: ' +
          escapeHtml(dups.map(function (r) { return r.name + ' (' + (r.status || '—') + ')'; }).join(', ')) + '</p>' +
        '<p>' + movePay + ' תשלומים ו-' + moveChg + ' חיובים יועברו למטופל שנשמר לפני המחיקה.</p>' +
        '<p class="merge-warn">פעולה זו אינה הפיכה.</p>';
    }
    var m = $('#mergeClientsModal');
    if (m) m.hidden = false;
  }
  function closeMergeClientsModal() {
    var m = $('#mergeClientsModal');
    if (m) m.hidden = true;
    pendingMerge = null;
  }
  function performMergeClients() {
    if (!pendingMerge) return;
    var req = pendingMerge;
    var btn = $('#mergeClientsConfirm');
    busyStart(btn);
    apiPostAction('mergeClients', { survivorId: req.survivorId, dupIds: req.dupIds })
      .then(function (res) {
        closeMergeClientsModal();
        var moved = res && res.repointed ? res.repointed : { payments: 0, charges: 0 };
        return loadAll().then(function () {
          toast('מוזג: הוסרו ' + req.dupIds.length + ' כפילויות, הועברו ' +
            moved.payments + ' תשלומים ו-' + moved.charges + ' חיובים');
        });
      })
      .catch(function (err) { toast('שגיאה במיזוג: ' + err.message, true); })
      .finally(function () { busyEnd(btn); });
  }

  function bankDetailsLine() {
    var s = state.settings || {};
    var parts = [];
    if (s.bankName) parts.push('בנק ' + s.bankName);
    if (s.bankBranch) parts.push('סניף ' + s.bankBranch);
    if (s.bankAccount) parts.push('חשבון ' + s.bankAccount);
    if (s.bankHolder) parts.push('ע"ש ' + s.bankHolder);
    return parts.join(', ');
  }

  function buildPayerRenewalMsg(c, info) {
    var amt = money(c.pricePerSession);
    var renew = info && info.renewalDate ? displayDate(info.renewalDate) : '';
    var bank = bankDetailsLine();
    var link = c.paymentLink ? ' או דרך לינק התשלום: ' + c.paymentLink : '';
    var bankPart = bank ? ' דרך העברה לחשבון הבנק שלנו: ' + bank : '';
    return 'שלום ' + (c.payerName || '') + ', החבילה החודשית של ' + c.name +
      ' עומדת להסתיים בתאריך ' + renew + '. על מנת לא לפגוע ברצף הטיפול של ' + c.name +
      ' יש להסדיר את התשלום בסך ' + amt + bankPart + link + '. תודה, צוות E-ZONE איזון';
  }

  function buildPayerOverdueMsg(c) {
    var amt = money(c.pricePerSession);
    var bank = bankDetailsLine();
    var link = c.paymentLink ? ' או דרך לינק התשלום: ' + c.paymentLink : '';
    var bankPart = bank ? ' דרך העברה לחשבון הבנק שלנו: ' + bank : '';
    return 'שלום ' + (c.payerName || '') + ', התשלום החודשי של ' + c.name +
      ' בסך ' + amt + ' טרם התקבל. על מנת לא לפגוע ברצף הטיפול של ' + c.name +
      ' יש להסדיר את התשלום בהקדם' + bankPart + link + '. תודה, צוות E-ZONE איזון';
  }

  function buildStopTreatmentMsg(c) {
    return 'שלום, המטופל ' + c.name +
      ' טרם הסדיר את התשלום החודשי. נא לא להעניק טיפול עד הסדרת התשלום מול ההנהלה. בתודה, צוות E-ZONE איזון';
  }

  function openWhatsApp(phone, message) {
    var p = phoneToWa(phone);
    if (!p) { toast('חסר מספר טלפון', true); return; }
    var url = 'https://wa.me/' + p + '?text=' + encodeURIComponent(message);
    window.open(url, '_blank');
  }

  function renderRenewalAlerts(activeClients) {
    var box = $('#renewalsAlerts');
    if (!box) return;
    var overdue = [];
    var dueSoon = [];
    activeClients.forEach(function (c) {
      var info = renewalInfo(c);
      if (info.status === 'overdue') overdue.push({ client: c, info: info });
      else if (info.status === 'due_soon' || info.status === 'balance_pending') dueSoon.push({ client: c, info: info });
    });
    // Sort: most urgent first
    overdue.sort(function (a, b) { return (a.info.daysLeft || 0) - (b.info.daysLeft || 0); });
    dueSoon.sort(function (a, b) { return (a.info.daysLeft || 0) - (b.info.daysLeft || 0); });

    if (!overdue.length && !dueSoon.length) {
      box.innerHTML = '<div class="renewals-empty">✅ אין חידושים דחופים ואין עצירות טיפול</div>';
      return;
    }

    var html = '';
    if (overdue.length) {
      html += '<div class="renewals-section renewals-stop">' +
        '<div class="renewals-section-title">🛑 עצור טיפול — לא שולם</div>';
      overdue.forEach(function (item) {
        html += renderRenewalRow(item.client, item.info, 'stop');
      });
      html += '</div>';
    }
    if (dueSoon.length) {
      html += '<div class="renewals-section renewals-warn">' +
        '<div class="renewals-section-title">⏰ חידושים השבוע — לגבות לפני</div>';
      dueSoon.forEach(function (item) {
        html += renderRenewalRow(item.client, item.info, 'warn');
      });
      html += '</div>';
    }
    box.innerHTML = html;
  }

  function renderRenewalRow(c, info, kind) {
    var daysText;
    if (kind === 'stop' && info.balance) {
      daysText = 'יתרה ' + money(info.balance.balance) + ' לא שולמה עד ' + displayDate(info.balance.until);
    } else if (info.status === 'balance_pending') {
      daysText = 'יתרה ' + money(info.balance.balance) + ' — ' + (info.daysLeft === 0 ? 'היום!' : info.daysLeft === 1 ? 'מחר' : 'בעוד ' + info.daysLeft + ' ימים');
    } else if (kind === 'stop') {
      if (info.daysLeft === null || info.daysLeft === undefined) {
        daysText = 'תשלום לא שולם';
      } else if (info.daysLeft < 0) {
        daysText = 'באיחור של ' + Math.abs(info.daysLeft) + ' ימים';
      } else {
        daysText = 'תשלום לא שולם לחודש הנוכחי';
      }
    } else {
      daysText = info.daysLeft === 0 ? 'היום!'
               : info.daysLeft === 1 ? 'מחר'
               : 'בעוד ' + info.daysLeft + ' ימים';
    }
    return '<div class="renewal-row renewal-' + kind + '" data-client-id="' + escapeHtml(c.id) + '">' +
      '<div class="renewal-main">' +
        '<div class="renewal-name">' + escapeHtml(c.name) + '</div>' +
        '<span class="chip">משלם: ' + escapeHtml(c.payerName || '— לא הוגדר —') + '</span>' +
      '</div>' +
      '<div class="renewal-meta">' +
        '<span class="renewal-date">' + (info.renewalDate ? displayDate(info.renewalDate) : '') + '</span>' +
        '<span class="renewal-days">' + daysText + '</span>' +
        '<span class="chip chip-amount">' + money(c.pricePerSession) + '</span>' +
      '</div>' +
      '<div class="renewal-actions">' +
        (kind === 'stop'
          ? '<button class="btn btn-wa" data-action="wa-payer-overdue">💬 בקשת תשלום למשלם</button>' +
            // psychiatric follow-up only: most likely «לפי צורך», not an unpaid package (point 2)
            (state.role === 'editor' && !isOpsScope() && suggestPerSession(c) && isPsychiatricOnly(c)
              ? '<button class="btn btn-ghost" data-action="suggest-per-session" title="מעקב פסיכיאטרי בלבד — אם מגיע/ה לפי צורך: תשלום לפי טיפול, בלי חבילה חודשית ובלי «עצור טיפול»">מעקב לפי צורך — תשלום לפי טיפול</button>'
              : '') +
            renderStopAlertControl(c)
          : '<button class="btn btn-wa" data-action="wa-payer-renewal">💬 בקשת חידוש למשלם</button>'
        ) +
      '</div>' +
    '</div>';
  }

  // Delegated click handler for renewal action buttons
  function handleRenewalActionClick(e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var row = btn.closest('[data-client-id]');
    if (!row) return;
    var cid = row.getAttribute('data-client-id');
    var c = state.clients.find(function (x) { return x.id === cid; });
    if (!c) { toast('מטופל לא נמצא', true); return; }
    var info = renewalInfo(c);
    var action = btn.getAttribute('data-action');
    if (action === 'wa-payer-renewal') {
      if (!c.payerPhone) { toast('חסר טלפון של גורם משלם — ערוך מטופל', true); return; }
      openWhatsApp(c.payerPhone, buildPayerRenewalMsg(c, info));
    } else if (action === 'wa-payer-overdue') {
      if (!c.payerPhone) { toast('חסר טלפון של גורם משלם — ערוך מטופל', true); return; }
      openWhatsApp(c.payerPhone, buildPayerOverdueMsg(c));
    } else if (action === 'stop-alert') {
      sendStopAlert(c);
    } else if (action === 'suggest-per-session') {
      if (state.role !== 'editor') return;
      busyRun(btn, function () { return setBillingMode(c, 'per_session'); });
    } else if (action === 'resume-treatment') {
      resumeTreatment(c);
    }
  }

  // Stable reason keys → render-time Hebrew labels (existing convention, mirrors
  // NOT_RELEVANT_REASON_LABELS). The keys are the wire format shared with the
  // backend + therapists app; the Hebrew never leaves the render layer.
  var STOP_ALERT_REASON_LABELS = {
    no_payment: 'חוסר תשלום',
    mismatch:   'אי התאמה',
    other:      'אחר'
  };

  // Two-way treatment alerts — Vered's sent-state is driven by state.myStopAlerts
  // (id/clientId/status/type rows, seeded cross-session from getMyStopAlerts and
  // updated optimistically). The LATEST alert row for a client (append order =
  // chronological) decides the control on its overdue row:
  //   • latest is a 'stop' still unread/read → standing → 'נשלחה התראת עצירה' chip + חידוש טיפול
  //   • latest is a 'stop' that was cancelled → 'ההתראה בוטלה' chip + the stop-send button
  //   • latest is a 'resume' (unread/read)    → 'נשלח חידוש' chip + the stop-send button
  //   • no alert                              → the stop-send button only
  function latestAlertFor(clientId) {
    var list = state.myStopAlerts || [];
    var latest = null;
    for (var i = 0; i < list.length; i++) {
      if (list[i].clientId === clientId) latest = list[i];
    }
    return latest;
  }
  // A stop alert is "standing" (sent, awaiting/seen by Yarden, not yet resolved)
  // when the latest alert for the client is a 'stop' that is unread or read.
  function stopAlertStanding(clientId) {
    var a = latestAlertFor(clientId);
    return !!a && (a.type || 'stop') === 'stop' && (a.status === 'unread' || a.status === 'read');
  }
  // Re-render only the overdue/renewals panel after an optimistic change — cheaper
  // than a full render() and enough, since the controls live only in that panel.
  function refreshRenewalsPanel() {
    var activeOnly = state.clients.filter(function (c) { return c.status === 'פעיל'; });
    renderRenewalAlerts(activeOnly);
  }
  // The stop-alert control (status chip + action) for one overdue row.
  function renderStopAlertControl(c) {
    var a = latestAlertFor(c.id);
    var type = a ? (a.type || 'stop') : '';
    var active = !!a && (a.status === 'unread' || a.status === 'read');
    if (a && type === 'stop' && active) {
      return '<span class="chip stop-chip stop-chip-sent">נשלחה התראת עצירה</span>' +
        (state.role === 'editor'
          ? '<button class="btn btn-resume" data-action="resume-treatment">חידוש טיפול</button>'
          : '');
    }
    var chip = '';
    if (a && type === 'resume' && active) {
      chip = '<span class="chip stop-chip stop-chip-resumed">נשלח חידוש</span>';
    } else if (a && type === 'stop' && a.status === 'cancelled') {
      chip = '<span class="chip stop-chip stop-chip-cancelled">ההתראה בוטלה</span>';
    }
    return chip + '<button class="btn btn-wa-stop" data-action="stop-alert">🛑 הודעת עצירת טיפול</button>';
  }

  // "הודעת עצירת טיפול" CREATES a persistent stop-treatment alert for the E-Zone
  // Therapists app (Yarden's "עצירת טיפול" tab) — a PAUSE signal, distinct from
  // סיים טיפול (final discharge). No treatmentContactPhone read, no WhatsApp link.
  // Opening the confirm modal collects a REQUIRED reason (+ optional note); the
  // actual createStopAlert fires from the form submit below.
  var stopAlertClientId = null;
  function sendStopAlert(c) {
    if (state.role !== 'editor') return;
    openStopAlertModal(c);
  }
  function openStopAlertModal(c) {
    stopAlertClientId = c.id;
    var form = $('#stopAlertForm');
    if (form) form.reset();
    var nameEl = $('#stopAlertClientName');
    if (nameEl) nameEl.textContent = c.name || '';
    // Duplicate guard: warn (do not block) if a stop alert is already standing.
    // (The send button only shows when none is standing, so this is a belt-and-
    // braces guard for direct/programmatic opens.)
    var pendingExists = stopAlertStanding(c.id);
    var warn = $('#stopAlertPending');
    if (warn) warn.hidden = !pendingExists;
    var hint = $('#stopAlertOtherHint');
    if (hint) hint.hidden = true;
    // Save stays disabled until a reason is chosen (empty '—' default).
    var submit = $('#stopAlertSubmit');
    busyStart(submit);
    $('#stopAlertModal').hidden = false;
  }
  function closeStopAlertModal() {
    var m = $('#stopAlertModal');
    if (m) m.hidden = true;
    stopAlertClientId = null;
  }
  // Actual create — called from the modal's submit once a valid reason is chosen.
  // Optimistic: the alert is pushed to local state so a repeat click warns that
  // one is already pending, and removed again on failure.
  function submitStopAlert(reason, note) {
    var c = state.clients.find(function (x) { return x.id === stopAlertClientId; });
    if (!c) return;
    // Optimistic: append a minimal 'stop' row so the row flips to the sent chip
    // immediately (the toast alone was too transient). Rolled back on failure.
    var optimistic = { id: 'stop-pending-' + Date.now(), clientId: c.id, status: 'unread', type: 'stop' };
    state.myStopAlerts.push(optimistic);
    refreshRenewalsPanel();
    apiPostAction('createStopAlert', {
      clientId: c.id, clientName: c.name, createdBy: 'Vered', note: note, reason: reason
    })
      .then(function (res) {
        if (res && res.alert && res.alert.id) optimistic.id = res.alert.id;
        toast('נשלחה התראת עצירה לצוות מסלול המשך');
      })
      .catch(function (err) {
        var idx = state.myStopAlerts.indexOf(optimistic);
        if (idx !== -1) state.myStopAlerts.splice(idx, 1);
        refreshRenewalsPanel(); // roll back — the send did not land
        toast('ההתראה לא נשלחה: ' + err.message, true);
      });
  }

  // "חידוש טיפול" — the resume side of the two-way flow. Opens a confirm modal
  // that explains the branch (cancel the stop if Yarden hasn't read it; otherwise
  // send her a resume alert). The actual write fires from the modal confirm below.
  var resumeTreatmentClientId = null;
  function resumeTreatment(c) {
    if (state.role !== 'editor') return;
    if (!stopAlertStanding(c.id)) return; // nothing to resume
    resumeTreatmentClientId = c.id;
    var nameEl = $('#resumeTreatmentClientName');
    if (nameEl) nameEl.textContent = c.name || '';
    var m = $('#resumeTreatmentModal');
    if (m) m.hidden = false;
  }
  function closeResumeTreatmentModal() {
    var m = $('#resumeTreatmentModal');
    if (m) m.hidden = true;
    resumeTreatmentClientId = null;
  }
  function submitResumeTreatment() {
    var c = state.clients.find(function (x) { return x.id === resumeTreatmentClientId; });
    if (!c) { closeResumeTreatmentModal(); return; }
    // Optimistic mirror of _resumeTreatmentAlert on the local minimal rows: cancel
    // this client's UNREAD 'stop' rows; if any 'stop' was already READ, append an
    // optimistic 'resume' row. Snapshot (deep copy) for a clean rollback.
    var snapshot = (state.myStopAlerts || []).map(function (a) { return Object.assign({}, a); });
    var hadReadStop = false;
    (state.myStopAlerts || []).forEach(function (a) {
      if (a.clientId !== c.id) return;
      if ((a.type || 'stop') !== 'stop') return;
      if (a.status === 'unread') a.status = 'cancelled';
      else if (a.status === 'read') hadReadStop = true;
    });
    if (hadReadStop) {
      state.myStopAlerts.push({ id: 'resume-pending-' + Date.now(), clientId: c.id, status: 'unread', type: 'resume' });
    }
    refreshRenewalsPanel();
    closeResumeTreatmentModal();
    apiPostAction('resumeTreatmentAlert', { clientId: c.id, clientName: c.name, createdBy: 'Vered' })
      .then(function (res) {
        toast(res && res.resumeCreated ? 'נשלח חידוש טיפול לצוות מסלול המשך' : 'התראת העצירה בוטלה');
      })
      .catch(function (err) {
        state.myStopAlerts = snapshot; // roll back to the pre-click state
        refreshRenewalsPanel();
        toast('חידוש הטיפול נכשל: ' + err.message, true);
      });
  }

  // "שחזר לטיפול" — reverses סיים טיפול from the retention tab (mirrors the
  // שחזר לליד pattern on not-relevant leads). Opens a confirm modal that also
  // lists the patient's ACTIVE extra charges: restore leaves them untouched and
  // they resume billing, so Vered sees them up front and can remove stale ones.
  // The actual write fires from the modal confirm below.
  var restoreClientId = null;
  function openRestoreClientModal(c) {
    if (state.role !== 'editor') return;
    restoreClientId = c.id;
    $('#restoreClientName').textContent = c.name || '';
    var host = $('#restoreClientCharges');
    if (host) {
      var activeCharges = state.charges.filter(function (ch) {
        return ch.clientId === c.id && ch.active !== false;
      });
      host.innerHTML = activeCharges.length
        ? '<div style="font-weight:600;color:#f0ad4e;margin-bottom:4px;">חיובים נוספים פעילים שימשיכו להיגבות:</div>' +
          activeCharges.map(function (ch) {
            return '<div>• ' + escapeHtml(ch.description || 'חיוב נוסף') + ' — ' +
              money(toNum(ch.amount)) + (ch.billingType === 'monthly' ? ' (חודשי)' : ' (חד פעמי)') + '</div>';
          }).join('')
        : '';
    }
    $('#restoreClientModal').hidden = false;
  }
  function closeRestoreClientModal() {
    var m = $('#restoreClientModal');
    if (m) m.hidden = true;
    restoreClientId = null;
  }
  function submitRestoreClient() {
    var c = state.clients.find(function (x) { return x.id === restoreClientId; });
    closeRestoreClientModal();
    // Both inactive kinds restore: סיים טיפול (manual discharge) and לא פעיל
    // (cross-app deactivated — flipping the status re-adds the patient to the
    // getTreatmentPlans/getDebtStatus projections, so the therapists roster
    // union picks them up again on its next build; no sender call needed).
    if (!c || (c.status !== 'סיים טיפול' && c.status !== 'לא פעיל')) return;
    // Optimistic: flip + re-anchor now, persist in background, roll back on
    // failure. packageChangeDate = today re-anchors גבייה הבאה to the restore
    // date + 1 month (anchor precedence in nextRenewalDueDate); the stale
    // nextBillingDate must be cleared or it would outrank the re-anchor and
    // flag the patient overdue immediately. exitDate is cleared — a future
    // discharge re-sets it from the exit modal.
    var prev = {
      status: c.status, exitDate: c.exitDate,
      packageChangeDate: c.packageChangeDate, nextBillingDate: c.nextBillingDate
    };
    c.status = 'פעיל';
    c.exitDate = '';
    c.packageChangeDate = today();
    c.nextBillingDate = '';
    render();
    persist()
      .then(function () { toast('המטופל שוחזר לטיפול'); })
      .catch(function (err) {
        c.status = prev.status; c.exitDate = prev.exitDate;
        c.packageChangeDate = prev.packageChangeDate; c.nextBillingDate = prev.nextBillingDate;
        render();
        toast('שחזור נכשל: ' + err.message, true);
      });
  }

  function lastDayOfMonth(dateISO) {
    var parts = String(dateISO).slice(0, 10).split('-');
    if (parts.length < 3) return null;
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10);
    if (!isFinite(y) || !isFinite(m)) return null;
    return new Date(y, m, 0).getDate();
  }

  // ISO date of the CURRENT month's base billing day for a client
  // (c.billingDay, else the start-date day-of-month), clamped to the last day
  // of the month. Falls back to today() when neither is known. Used as the
  // blank-anchor fallback for the cycle row (cyclePaymentDueDate) — the גבייה
  // tab itself is due-dated by the stored nextBillingDate since the cycle fix.
  function currentMonthBaseDueDate(c) {
    var t = today();
    var bd = c.billingDay ? toNum(c.billingDay) : dayOfMonth(c.startDate);
    if (!bd) return t;
    var last = lastDayOfMonth(t);
    var eff = (last && bd > last) ? last : bd;
    return t.slice(0, 7) + '-' + String(eff).padStart(2, '0');
  }

  // 'yyyy-MM-dd' for (year, month 1-12, day), day clamped to the month's last
  // day — the same clamp currentMonthBaseDueDate applies.
  function clampedCycleIso(y, m, day) {
    var last = new Date(y, m, 0).getDate();
    var d = day > last ? last : day;
    return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
  }

  // Next cycle due date ON OR AFTER fromIso: the client's billing day (numeric
  // billingDay, else the startDate day-of-month; neither -> '') in fromIso's
  // month, clamped to the month's last day; a candidate before fromIso rolls to
  // the same day next month (clamped again). Mirrors _nextCycleDueDate in
  // apps-script/Code.gs and nextCycleDueDate in public/charges-logic.js — keep
  // all three in sync.
  function nextCycleDueDate(c, fromIso) {
    var bd = null;
    var raw = c && c.billingDay;
    if (raw !== '' && raw != null && isFinite(Number(raw)) && Number(raw) >= 1) {
      bd = Math.floor(Number(raw));
    }
    if (!bd) {
      var d = dayOfMonth(c && c.startDate);
      if (d && d >= 1) bd = d;
    }
    if (!bd) return '';
    var t = String(fromIso || '').slice(0, 10).split('-');
    var y = parseInt(t[0], 10);
    var m = parseInt(t[1], 10);
    if (!isFinite(y) || !isFinite(m)) return '';
    var candidate = clampedCycleIso(y, m, bd);
    if (candidate < fromIso) {
      m += 1;
      if (m > 12) { m = 1; y += 1; }
      candidate = clampedCycleIso(y, m, bd);
    }
    return candidate;
  }

  // The next cycle due date AFTER the cycle billed at cycleDueIso: the billing
  // day in the month AFTER cycleDueIso's month, clamped. Anchors on the DUE
  // date being paid, NEVER on the paid date, so the billing day stops drifting
  // (paying the 04/09 cycle on 30/08 advances to 04/10, not 29/09). A client
  // with no billing-day anchor falls back to due date + 1 calendar month
  // (keeps its day-of-month, short-month clamp). Mirrors nextCycleDueDateAfter
  // in public/charges-logic.js — keep both in sync.
  function nextCycleDueDateAfter(c, cycleDueIso) {
    var due = fmtDate(cycleDueIso);
    var p = due.split('-');
    if (p.length < 3) return '';
    var y = parseInt(p[0], 10);
    var m = parseInt(p[1], 10);
    if (!isFinite(y) || !isFinite(m)) return '';
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    return nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01') || addMonth(due);
  }

  // Package paid-up state from the SINGLE source of truth. Packages are billing
  // CYCLES (paid date -> next billing date), not calendar months, and every
  // payment path (month-paid chip, חידוש ותשלום, intake, activation, agreement)
  // advances nextBillingDate exactly when a payment is recorded. Therefore:
  //   paid-up ⇔ nextBillingDate non-blank AND >= today   (until = that date)
  //   unpaid  ⇔ blank or < today
  // renewalInfo counts to the same date, so chip and banner agree. Mirrors
  // packagePaidState in public/charges-logic.js — keep both in sync.
  function packagePaidState(c, todayIso) {
    var until = fmtDate(c && c.nextBillingDate);
    var paid = !!until && until >= todayIso;
    return { paid: paid, until: paid ? until : '' };
  }

  // Payment evidence for the card's existing billing anchor. Recorded coverage
  // takes precedence over a month-key assumption (e.g. two months prepaid).
  // Blank legacy periods retain the exact cycle-id lookup; an unrelated old
  // payment does not prove a manually advanced anchor was paid.
  function confirmedPackagePayment(c, until, cycleRow) {
    var start = prevCycleDueDateBefore(c, until);
    var end = addDays(until, -1);
    if (c.startDate && c.startDate > start && c.startDate <= end) start = c.startDate;
    function eligible(p) {
      return p && p.status === 'paid' && p.billingType !== 'one_time' &&
        paymentKindFromId(p.id).kind === 'base' &&
        (!p.clientId || String(p.clientId) === String(c.id));
    }
    function covers(p) {
      var window = CL && CL.recordedCoverage(p);
      return window && start && end &&
        CL.isoFromLocalDate(window.start) <= start && CL.isoFromLocalDate(window.end) >= end;
    }
    if (eligible(cycleRow)) {
      if (!cycleRow.coverageStart && !cycleRow.coverageEnd) return cycleRow;
      if (covers(cycleRow)) return cycleRow;
    }
    for (var i = 0; i < state.payments.length; i++) {
      var p = state.payments[i];
      if (eligible(p) && String(p.clientId) === String(c.id) && covers(p)) return p;
    }
    return null;
  }

  // The due date of the CYCLE a payment settles right now: the stored
  // nextBillingDate when it is already due (past/today), else the current
  // month's base due date (blank/legacy anchor fallback). This is the SAME
  // date חידוש ותשלום bills when the anchor is due (nextRenewalDueDate prefers
  // the stored nextBillingDate), so the chip, the edit-modal propagation and
  // the renew modal all converge on ONE Payments row id.
  function cyclePaymentDueDate(c, todayIso) {
    var nbd = fmtDate(c && c.nextBillingDate);
    if (nbd && nbd <= todayIso) return nbd;
    return currentMonthBaseDueDate(c);
  }

  // The cycle due date one month BEFORE the given anchor (billing day kept,
  // clamped) — the inverse of nextCycleDueDateAfter. Used to find the row that
  // covers the CURRENT cycle once the anchor has been advanced (the שולם ב
  // line, and the chip's unmark after a reload lost the pre-mark memory).
  function prevCycleDueDateBefore(c, anchorIso) {
    var a = fmtDate(anchorIso);
    var p = a.split('-');
    if (p.length < 3) return '';
    var y = parseInt(p[0], 10);
    var m = parseInt(p[1], 10);
    var day = parseInt(p[2], 10);
    if (!isFinite(y) || !isFinite(m)) return '';
    m -= 1;
    if (m < 1) { m = 12; y -= 1; }
    return nextCycleDueDate(c, y + '-' + ('0' + m).slice(-2) + '-01') ||
      clampedCycleIso(y, m, isFinite(day) ? day : 1);
  }

  // ---- Billing
  // Returns an array of due items for the selected date:
  //   { client, kind: 'base'|'extra', charge?, dueDate, amount }
  function clientsDueOn(dateISO) {
    var d = dayOfMonth(dateISO);
    var last = lastDayOfMonth(dateISO);
    var selectedMonthKey = monthKey(dateISO);
    var out = [];
    state.clients.forEach(function (c) {
      // No due items for either inactive kind — a לא פעיל patient (deleted in
      // the therapists app) must stop billing exactly like a discharged one.
      if (c.status === 'סיים טיפול' || c.status === 'לא פעיל') return;
      // Base monthly: a client is due on X iff their גבייה הבאה is X — the
      // stored nextBillingDate (the billing-cycle anchor every payment path
      // advances), NOT a billing-day calendar match. The base row lookup then
      // resolves to the cycle row automatically (dueDate = the anchor).
      // Mirrors dueItemsOn in public/charges-logic.js — keep both in sync.
      // תשלום לפי טיפול: no monthly package row is ever due (extra charges still are).
      if (!isPerSession(c) && fmtDate(c.nextBillingDate) === dateISO) {
        out.push({ client: c, kind: 'base', dueDate: dateISO, amount: clientAmountDue(c) });
      }
      // Extra charges
      state.charges.forEach(function (charge) {
        if (charge.clientId !== c.id) return;
        if (charge.active === false) return;
        if (charge.billingType === 'monthly') {
          var day = charge.billingDay ? toNum(charge.billingDay) : dayOfMonth(charge.chargeDate);
          if (!day) return;
          var eff = (last && day > last) ? last : day;
          if (eff !== d) return;
          if (selectedMonthKey < monthKey(charge.chargeDate)) return;
          out.push({ client: c, kind: 'extra', charge: charge, dueDate: dateISO, amount: toNum(charge.amount) });
        } else if (charge.billingType === 'one_time') {
          if (charge.chargeDate === dateISO) {
            out.push({ client: c, kind: 'extra', charge: charge, dueDate: dateISO, amount: toNum(charge.amount) });
          }
        }
      });
    });
    return out;
  }

  function renderBilling() {
    if (!state.billingDate) state.billingDate = today();
    var dateInput = $('#billingDate');
    if (dateInput && dateInput.value !== state.billingDate) dateInput.value = state.billingDate;
    var selected = state.billingDate;
    var q = state.billingSearch.trim().toLowerCase();
    var due = clientsDueOn(selected)
      .filter(function (item) { return !q || (item.client.name || '').toLowerCase().indexOf(q) !== -1; })
      .map(function (item) {
        var payment = item.kind === 'extra'
          ? paymentForExtraOn(item.client, item.charge, selected)
          : paymentForClientOn(item.client, selected);
        return { client: item.client, kind: item.kind, charge: item.charge || null, payment: payment };
      });
    var totalDue = due.reduce(function (s, d) { return s + (d.payment.amountDue || 0); }, 0);
    var totalCollected = due.reduce(function (s, d) { return s + (d.payment.amountPaid || 0); }, 0);
    $('#billDueCount').textContent = due.length;
    $('#billDueTotal').textContent = money(totalDue);
    $('#billDueCollected').textContent = money(totalCollected);
    renderBillingDueList(due, selected);
    renderBillingOpenList(selected);
    renderBillingMonthlySummary(selected);
    renderCreditsPayouts();
    renderVerifyPanel();
  }

  function renderBillingDueList(dueItems, selectedISO) {
    var list = $('#billingDueList');
    list.innerHTML = '';
    if (!dueItems.length) {
      list.innerHTML = '<div class="billing-empty">אין תשלומים לגבייה בתאריך זה</div>';
      return;
    }
    dueItems.forEach(function (d) {
      list.appendChild(buildBillingRow(d.client, d.payment, selectedISO, false, d.kind, d.charge));
    });
  }

  function renderBillingOpenList(selectedISO) {
    var list = $('#billingOpenList');
    list.innerHTML = '';
    var q = state.billingSearch.trim().toLowerCase();
    var open = state.payments.filter(function (p) {
      if (p.status === 'paid') return false;
      if (!p.dueDate) return false;
      if (p.dueDate >= selectedISO) return false;
      if (q && (p.clientName || '').toLowerCase().indexOf(q) === -1) return false;
      return true;
    }).sort(function (a, b) { return String(a.dueDate).localeCompare(String(b.dueDate)); });
    if (!open.length) {
      list.innerHTML = '<div class="billing-empty">אין יתרות פתוחות מתאריכים קודמים</div>';
      return;
    }
    open.forEach(function (p) {
      var client = state.clients.find(function (c) { return c.id === p.clientId; })
        || { id: p.clientId, name: p.clientName, billingType: 'monthly', pricePerSession: p.amountDue, startDate: p.dueDate };
      var info = paymentKindFromId(p.id);
      var charge = info.kind === 'extra'
        ? state.charges.find(function (c) { return c.id === info.chargeId; })
        : null;
      list.appendChild(buildBillingRow(client, p, p.dueDate, true, info.kind, charge));
    });
  }

  /* ===== תקופת כיסוי on the גבייה row =====================================
   *
   * The period a payment covers, and the split of its money across the
   * calendar months that period touches. Both are READ through the shared
   * primitives — CreditsLedger.paymentCoverage for the window (recorded when
   * the row records one, inferred when it does not) and
   * MonthlyRevenue.paymentMonthSplit for the split, which allocates with the
   * SAME function the הכנסות חודשיות screen uses. The row therefore shows the
   * very arithmetic that screen will report, not a second opinion about it. */

  /* The window to SHOW for a row: the revenue view's window, so a חיוב נוסף
   * חד פעמי reads as the single day it actually covers. Falls back to the
   * ledger's window when the revenue module is absent. */
  function rowCoverageWindow(payment) {
    if (MR) return MR.coverageWindowFor(payment);
    return CL ? CL.paymentCoverage(payment) : null;
  }
  function isOneTimePayment(payment) {
    return CL ? CL.isOneTimePayment(payment) : false;
  }
  /* People-facing, never ISO: the app's own displayDate (DD/MM/YYYY) on both
   * ends. STORAGE stays 'YYYY-MM-DD' — this is the display layer only. */
  function coveragePeriodText(win) {
    if (!win || !win.start || !win.end) return '—';
    var a = CL.isoFromLocalDate(win.start), b = CL.isoFromLocalDate(win.end);
    return a === b ? displayDate(a) : displayDate(a) + ' – ' + displayDate(b);
  }

  /* The month-by-month split of `amount` over a row's coverage window, as the
   * lines shown under the period:
   *
   *     ספטמבר · 25 ימים · ₪2,500
   *     אוקטובר · 5 ימים · ₪500
   *
   * VAT-INCLUSIVE, because the amount printed beside it on the row is
   * (outpatient stores client-facing prices; the הכנסות חודשיות screen is the
   * only place that divides by VAT, and it says so). The denominator is the
   * window's OWN length, never the calendar month's. A period inside one month
   * yields one line. Months after the first are marked נדחה — the money is
   * collected now and earned then.
   *
   * `startISO` / `endISO` override the stored period, so the preview can
   * follow the date inputs while a period is being edited. */
  function coverageSplitHtml(payment, amount, startISO, endISO) {
    if (!MR || !CL) return '';
    var probe = payment;
    if (startISO !== undefined || endISO !== undefined) {
      var err = CL.coveragePeriodError(startISO, endISO);
      if (err) {
        return '<span class="billing-cov-split-err">' + escapeHtml(err) + '</span>';
      }
      probe = Object.assign({}, payment, { coverageStart: startISO || '', coverageEnd: endISO || '' });
    }
    var split = MR.paymentMonthSplit(probe, amount);
    if (!split || !split.months.length) return '';
    // One year in the window -> the month name alone reads cleanest; a window
    // crossing December must say which year, or two lines look identical.
    var oneYear = split.months.every(function (m) {
      return m.month.slice(0, 4) === split.months[0].month.slice(0, 4);
    });
    return split.months.map(function (m) {
      return '<span class="billing-cov-part' + (m.deferred ? ' deferred' : '') + '"' +
        (m.deferred ? ' title="נדחה: הכסף נגבה עכשיו ונזקף לחודש הבא"' : '') + '>' +
        '<span class="cov-part-month">' + escapeHtml(oneYear ? m.monthName : m.label) + '</span>' +
        '<span class="cov-part-days">' + m.daysInMonth + ' ימים</span>' +
        '<span class="cov-part-amount">' + escapeHtml(money(m.amount)) + '</span>' +
        (m.deferred ? '<span class="cov-part-tag">נדחה</span>' : '') +
        '</span>';
    }).join('');
  }

  /* Record what a payment ACTUALLY covered.
   *
   * Writes the two columns ON the payment row — no override sheet, no second
   * identity — through saveBillingRow(), the same optimistic upsert, rollback
   * and error toast every other payment edit uses. Only the period changes:
   * amount, status, amountPaid and paymentDate ride through untouched, so this
   * can never move money, only say which month it belongs to.
   *
   * A blank pair means "back to the billing cycle": paymentForSheet re-stamps
   * the inferred window, so the row keeps an explicit period rather than a
   * blank cell somebody would have to interpret later.
   *
   * Validated HERE (shared rule, immediate feedback) and AGAIN in
   * _upsertPayment() on the server, which is the authority — a hand-built
   * request never reaches the sheet unchecked. */
  function saveCoveragePeriod(payment, startISO, endISO) {
    if (state.role !== 'editor') return;
    var start = String(startISO || '').trim();
    var end = String(endISO || '').trim();
    var err = CL ? CL.coveragePeriodError(start, end) : '';
    if (err) { toast(err, true); return; }
    var updated = Object.assign({}, payment, { coverageStart: start, coverageEnd: end });
    var saved = saveBillingRow(updated);
    renderBilling();
    return saved;
  }

  function buildBillingRow(client, payment, dueDateISO, isCarry, kind, charge) {
    var isExtra = kind === 'extra';
    var row = document.createElement('div');
    row.className = 'billing-row'
      + (isCarry ? ' carry' : '')
      + (isExtra ? ' billing-row-extra' : '');
    // Computed/billed amount, then the effective amount (manual override wins).
    var computedAmount = payment.amountDue || (isExtra ? toNum(charge && charge.amount) : clientAmountDue(client)) || 0;
    var amount = effectivePaymentAmount(payment, computedAmount);
    var isOverridden = overrideAmountFor(payment) != null;
    // ✏️ to edit the collection amount (סכום גבייה) — on every billing row for
    // editors: next to "סכום חודשי" on due rows, next to "יתרה" on open-balance
    // (carry) rows. One pencil per row, beside the amount it edits.
    var canEditAmount = state.role === 'editor';
    var amountEditHtml = canEditAmount
      ? ' <button type="button" class="billing-amount-edit edit-only" title="עריכת סכום גבייה">✏️</button>'
        + (isOverridden ? '<span class="billing-amount-overridden" title="סכום גבייה עודכן ידנית">✎</span>' : '')
      : '';
    var disabled = state.role === 'editor' ? '' : ' disabled';
    var statusSelect = PAYMENT_STATUSES.map(function (s) {
      return '<option value="' + s.id + '"' + (payment.status === s.id ? ' selected' : '') + '>' + s.he + '</option>';
    }).join('');
    var dateCellLabel = isCarry ? 'תאריך מקורי' : 'סכום חודשי';
    var dateCellVal = isCarry ? displayDate(dueDateISO) : money(amount);

    /* ---- תקופת כיסוי -------------------------------------------------
     * WHERE IT LIVES: its own cell right after the amount — the two facts a
     * recorder decides together ("how much, for what period") sit side by
     * side, with the month split spelled out underneath.
     *
     * WHEN IT IS EDITABLE: editors only, and only when the payment row
     * actually EXISTS in the sheet.
     *   - Paid and partial rows ARE editable. The amount override is refused
     *     on settled money; the period is the opposite — a payment already
     *     taken is exactly the one whose period must be correctable, because
     *     that is the row הכנסות חודשיות allocates.
     *   - A due-list row never saved is NOT editable: its payment is an
     *     in-memory placeholder (paymentForClientOn), so writing a period
     *     would conjure an unpaid Payments row that does not exist today.
     *     Record the payment first, then adjust its period.
     *   - A חיוב נוסף חד פעמי is NOT editable: a one-off covers the day of
     *     the session it charges for, and the revenue view posts it whole to
     *     that day's month. There is no period to decide. */
    var covWindow = rowCoverageWindow(payment);
    var covIsOneTime = isOneTimePayment(payment);
    var covStartISO = covWindow ? CL.isoFromLocalDate(covWindow.start) : '';
    var covEndISO = covWindow ? CL.isoFromLocalDate(covWindow.end) : '';
    var covAdjusted = !covIsOneTime && CL && CL.coverageDiffersFromDefault(payment);
    var covPersisted = state.payments.some(function (x) { return x && x.id === payment.id; });
    var covEditable = state.role === 'editor' && covPersisted && !covIsOneTime;
    var covBadgeHtml = covAdjusted
      ? '<span class="billing-cov-badge" title="תקופה שנרשמה ידנית, שונה ממחזור החיוב הרגיל">מותאמת</span>'
      : '';
    var covOneTimeHtml = covIsOneTime
      ? '<span class="billing-cov-badge onetime" title="חיוב חד פעמי — משויך ליום הטיפול שלו, ללא פיצול בין חודשים">חד פעמי</span>'
      : '';
    var covCellHtml =
      '<div class="billing-cov-cell">' +
        '<span class="p-label">תקופת כיסוי</span>' +
        '<span class="p-val billing-cov-view">' +
          '<span class="billing-cov-text" dir="ltr">' + escapeHtml(coveragePeriodText(covWindow)) + '</span>' +
          covBadgeHtml + covOneTimeHtml +
          (covEditable
            ? '<button type="button" class="billing-cov-edit edit-only" title="עריכת תקופת הכיסוי של תשלום זה">✏️</button>'
            : '') +
          (covEditable && covAdjusted
            ? '<button type="button" class="billing-cov-reset edit-only" title="חזרה למחזור החיוב הרגיל">↩</button>'
            : '') +
        '</span>' +
        (covEditable
          ? '<span class="billing-cov-edit-wrap hidden">' +
              '<input class="billing-cov-start" type="date" value="' + escapeHtml(covStartISO) + '" />' +
              '<input class="billing-cov-end" type="date" value="' + escapeHtml(covEndISO) + '" />' +
              '<button type="button" class="btn billing-cov-save">שמור</button>' +
              '<button type="button" class="btn billing-cov-cancel">ביטול</button>' +
            '</span>'
          : '') +
      '</div>';
    /* The split, spelled out across the full width of the row: this is the
     * figure that decides which month the money lands in, so it is not a
     * tooltip. */
    var covSplitHtml =
      '<div class="billing-cov-split">' +
        '<span class="p-label">פיצול לפי חודשים</span>' +
        '<span class="billing-cov-parts">' + coverageSplitHtml(payment, amount) + '</span>' +
      '</div>';

    // Show next billing date if available on client
    var nextBillHtml = '';
    if (client.nextBillingDate) {
      nextBillHtml = '<div><span class="p-label">גבייה הבאה</span><span class="p-val next-bill">' + displayDate(client.nextBillingDate) + '</span></div>';
    }

    var nameDisplay = client.name || payment.clientName || '';
    if (isExtra) {
      var desc = (charge && charge.description) || payment.notes || '';
      nameDisplay = 'חיוב נוסף: ' + desc + ' — ' + nameDisplay;
    }
    row.innerHTML =
      '<div><span class="p-label">מטופל</span><span class="p-name">' + escapeHtml(nameDisplay) + '</span></div>' +
      '<div><span class="p-label">' + dateCellLabel + '</span><span class="p-val">' + escapeHtml(dateCellVal) + '</span>' +
        (isCarry ? '' : amountEditHtml) +
      '</div>' +
      covCellHtml +
      '<div><span class="p-label">סטטוס</span><select class="billing-status"' + disabled + '>' + statusSelect + '</select></div>' +
      '<div class="billing-paid-wrap ' + (payment.status === 'partial' ? '' : 'hidden') + '">' +
        '<span class="p-label">שולם בפועל</span>' +
        '<input class="billing-paid" type="number" min="0" step="1" value="' + (payment.amountPaid || 0) + '"' + disabled + ' />' +
      '</div>' +
      // the agreed date the balance will be paid — REQUIRED for a partial payment (2026-12-02,
      // CHANGELOG-partial-payment-balance.md); until then the balance is an arrangement, not a debt
      '<div class="billing-balance-due-wrap ' + (payment.status === 'partial' ? '' : 'hidden') + '">' +
        '<span class="p-label">היתרה תשולם עד</span>' +
        '<input class="billing-balance-due" type="date" value="' + escapeHtml(fmtDate(payment.balanceDueDate)) + '"' + disabled + ' />' +
        '<span class="billing-partial-hint crm-err" hidden></span>' +
      '</div>' +
      '<div><span class="p-label">יתרה</span><span class="p-val billing-balance">' + money(Math.max(0, amount - (payment.amountPaid || 0))) + '</span>' +
        (isCarry ? amountEditHtml : '') +
      '</div>' +
      '<div class="billing-paid-date-wrap"><span class="p-label">תאריך תשלום</span>' +
        '<input class="billing-paid-date" type="date" value="' + (payment.paymentDate || today()) + '"' + disabled + ' /></div>' +
      nextBillHtml +
      covSplitHtml;

    var statusSel = row.querySelector('.billing-status');
    var paidWrap  = row.querySelector('.billing-paid-wrap');
    var paidInput = row.querySelector('.billing-paid');
    var paidDateInput = row.querySelector('.billing-paid-date');
    var balanceEl = row.querySelector('.billing-balance');
    var balanceDueWrap = row.querySelector('.billing-balance-due-wrap');
    var balanceDueInput = row.querySelector('.billing-balance-due');
    var partialHint = row.querySelector('.billing-partial-hint');

    function recompute(newStatus, newPaid) {
      var ap = toNum(newPaid);
      if (ap < 0) ap = 0;
      if (newStatus === 'paid')   ap = amount;
      if (newStatus === 'unpaid') ap = 0;
      var balance = Math.max(0, amount - ap);
      balanceEl.textContent = money(balance);
      paidWrap.classList.toggle('hidden', newStatus !== 'partial');
      if (balanceDueWrap) balanceDueWrap.classList.toggle('hidden', newStatus !== 'partial');
      paidInput.value = ap;
      return {
        id: payment.id, clientId: payment.clientId || client.id,
        clientName: payment.clientName || client.name || '',
        billingType: payment.billingType || (isExtra && charge && charge.billingType === 'one_time' ? 'one_time' : 'monthly'),
        dueDate: dueDateISO,
        amountDue: amount, amountPaid: ap, status: newStatus,
        // a partial payment records WHEN the money came in, like a full one
        paymentDate: newStatus === 'paid' || newStatus === 'partial'
          ? ((paidDateInput && paidDateInput.value) || today())
          : (payment.paymentDate || ''),
        balanceDueDate: newStatus === 'partial' && balanceDueInput ? (balanceDueInput.value || '') : '',
        method: payment.method || '', notes: payment.notes || '',
        bundleSize: 0, sessionsUsed: 0,
        /* The recorded period rides through every status/amount change. This
         * object REPLACES the row in state and on the sheet, so dropping the
         * pair here would quietly revert a period somebody recorded back to
         * the inferred cycle on the next click. */
        coverageStart: payment.coverageStart || '',
        coverageEnd: payment.coverageEnd || ''
      };
    }

    /* A partial payment is saved only when it is COMPLETE: an amount above 0 and below the sum, a payment
     * date, and the agreed balance date (not before the payment, at most 180 days ahead). Until then the
     * row shows what is missing and nothing is written — a partial without a date would be a debt that
     * blocks the patient in the therapists app the same day. */
    function savePartialIfComplete() {
      var upd = recompute('partial', paidInput.value);
      var why = partialPaymentProblem(upd, amount);
      if (partialHint) { partialHint.textContent = why; partialHint.hidden = !why; }
      if (why) { if (!upd.balanceDueDate && balanceDueInput) balanceDueInput.focus(); return; }
      saveBillingRow(upd);
    }
    if (statusSel) statusSel.addEventListener('change', function () {
      if (statusSel.value === 'partial') { savePartialIfComplete(); return; }
      if (partialHint) partialHint.hidden = true;
      saveBillingRow(recompute(statusSel.value, paidInput.value));
    });
    if (paidInput) paidInput.addEventListener('change', function () {
      if (statusSel.value !== 'partial') return;
      var v = toNum(paidInput.value);
      if (v >= amount) { statusSel.value = 'paid'; if (partialHint) partialHint.hidden = true; saveBillingRow(recompute('paid', amount)); }
      else { savePartialIfComplete(); }
    });
    if (balanceDueInput) balanceDueInput.addEventListener('change', function () {
      if (statusSel.value === 'partial') savePartialIfComplete();
    });
    // Backdating: editing the date of a paid OR partial row persists it through the same single save path.
    if (paidDateInput) paidDateInput.addEventListener('change', function () {
      if (statusSel.value === 'partial') { savePartialIfComplete(); return; }
      if (statusSel.value !== 'paid') return;
      saveBillingRow(recompute('paid', paidInput.value));
    });

    /* תקופת כיסוי editor (present only when covEditable). Saving goes through
     * saveBillingRow — the ONE payment write path — so the period cannot be
     * persisted by a route the rest of the app does not know about. The split
     * preview under the row follows the inputs LIVE, because the split is the
     * consequence the person is actually deciding about. */
    var covEditBtn = row.querySelector('.billing-cov-edit');
    var covPartsEl = row.querySelector('.billing-cov-parts');
    if (covEditBtn) {
      var covViewEl = row.querySelector('.billing-cov-view');
      var covWrapEl = row.querySelector('.billing-cov-edit-wrap');
      var covStartIn = row.querySelector('.billing-cov-start');
      var covEndIn = row.querySelector('.billing-cov-end');
      var previewSplit = function () {
        if (covPartsEl) covPartsEl.innerHTML = coverageSplitHtml(payment, amount, covStartIn.value, covEndIn.value);
      };
      covEditBtn.addEventListener('click', function () {
        covViewEl.classList.add('hidden');
        covWrapEl.classList.remove('hidden');
        if (covStartIn.focus) covStartIn.focus();
      });
      covStartIn.addEventListener('input', previewSplit);
      covEndIn.addEventListener('input', previewSplit);
      covStartIn.addEventListener('change', previewSplit);
      covEndIn.addEventListener('change', previewSplit);
      row.querySelector('.billing-cov-cancel').addEventListener('click', function () {
        covWrapEl.classList.add('hidden');
        covViewEl.classList.remove('hidden');
        // Discard the half-typed values — reopening must show what is stored.
        covStartIn.value = covStartISO;
        covEndIn.value = covEndISO;
        previewSplit();
      });
      var covSaveBtn = row.querySelector('.billing-cov-save');
      covSaveBtn.addEventListener('click', function () {
        busyRun(covSaveBtn, function () { return saveCoveragePeriod(payment, covStartIn.value, covEndIn.value); });
      });
    }
    var covResetBtn = row.querySelector('.billing-cov-reset');
    if (covResetBtn) {
      // Back to the billing cycle: clear the stored pair and let
      // paymentForSheet re-stamp the inferred window.
      covResetBtn.addEventListener('click', function () {
        busyRun(covResetBtn, function () { return saveCoveragePeriod(payment, '', ''); });
      });
    }

    // ✏️ edit the collection amount (open-balance rows, editor only). Opens the
    // small edit-amount modal prefilled with the current EFFECTIVE amount.
    var amountEditBtn = row.querySelector('.billing-amount-edit');
    if (amountEditBtn) amountEditBtn.addEventListener('click', function () {
      openEditAmountModal(client, payment, amount, computedAmount);
    });

    // Orphan row: the payment's patient no longer exists (e.g. a deleted test
    // record). Offer a הסר button to remove the stray payment row from גבייה.
    var clientExists = state.clients.some(function (cc) { return cc.id === payment.clientId; });
    if (state.role === 'editor' && payment.clientId && !clientExists) {
      var rm = document.createElement('button');
      rm.className = 'btn btn-danger billing-remove';
      rm.textContent = 'הסר';
      rm.title = 'מחיקת רשומת גבייה של מטופל שנמחק';
      rm.onclick = function () {
        if (!confirm('להסיר את רשומת הגבייה של ' + (nameDisplay || 'מטופל שנמחק') + '?')) return;
        busyStart(rm);
        removePayment(payment.id)
          .then(function () {
            state.payments = state.payments.filter(function (p) { return p.id !== payment.id; });
            toast('הוסר'); renderBilling();
          })
          .catch(function (e) { toast('שגיאה: ' + e.message, true); busyEnd(rm); });
      };
      row.appendChild(rm);
    }
    return row;
  }

  /* Why a PARTIAL payment cannot be saved yet ('' = it can). Mirrors _balanceDueDateNormalize in Code.gs
   * (the source re-checks and is the authority). Used by «גבייה» and by «תשלום חלקי» in the card. */
  function partialPaymentProblem(p, amountDue) {
    var paid = toNum(p.amountPaid), due = toNum(amountDue);
    if (!(paid > 0)) return 'יש להזין את הסכום ששולם';
    if (due > 0 && paid >= due) return 'הסכום מכסה את כל החיוב — זה תשלום מלא';
    var pd = fmtDate(p.paymentDate);
    if (!pd) return 'יש לבחור תאריך תשלום';
    if (pd > today()) return 'תאריך התשלום לא יכול להיות עתידי';
    var bd = fmtDate(p.balanceDueDate);
    if (!bd) return 'יש לבחור עד מתי תשולם היתרה';
    if (bd < pd) return 'מועד היתרה לא יכול להיות לפני תאריך התשלום';
    if (bd > addDays(today(), 180)) return 'מועד היתרה רחוק מדי (עד 180 יום מהיום)';
    return '';
  }
  function saveBillingRow(updated) {
    if (state.role !== 'editor') return;
    var idx = state.payments.findIndex(function (p) { return p.id === updated.id; });
    var prev = idx >= 0 ? state.payments[idx] : null;
    if (paymentKindFromId(updated.id).kind === 'base' &&
        updated.billingType === 'monthly' && updated.status === 'paid') {
      var sourceClient = state.clients.find(function (c) { return c.id === updated.clientId; });
      var dueCycle = sourceClient ? cyclePaymentDueDate(sourceClient, today()) : '';
      if (!prev || (prev.status !== 'paid' && fmtDate(updated.dueDate) === dueCycle)) {
        // The CURRENT due cycle: a paid receipt must land together with the
        // client's next collection date, so route to the OP-02 journalled
        // renewal (B2: it settles an existing unpaid/partial row in place).
        if (sourceClient) openRenewModal(sourceClient);
        else toast('לא נמצא מטופל — נדרש בירור לפני חיוב', true);
        renderBilling();
        return;
      }
      if (prev.status !== 'paid') {
        // B2: arrears for an OLDER cycle than the client's due one. Settling it
        // does not move the collection anchor; the period follows the B1 rule
        // unless somebody recorded an explicit different one on the row.
        var arrearsWindow = CL && CL.legacyPaymentDateCoverage(updated.paymentDate, updated.dueDate);
        if (!arrearsWindow || updated.paymentDate > today()) { toast('תאריך תשלום לא תקין', true); renderBilling(); return; }
        if (!CL.recordedCoverage(prev)) {
          updated.coverageStart = arrearsWindow.start; updated.coverageEnd = arrearsWindow.end;
        }
      } else if (updated.paymentDate !== prev.paymentDate ||
          updated.coverageStart !== prev.coverageStart ||
          updated.coverageEnd !== prev.coverageEnd) {
        // An already PAID row: this would move the period without the source
        // next date, changing
        // refunds/revenue independently. Requires controlled reconciliation.
        toast('שינוי תאריך או תקופת תשלום קיימת מחייב בירור והתאמת גבייה', true);
        renderBilling();
        return;
      }
    }
    if (idx >= 0) state.payments[idx] = updated;
    else state.payments.push(updated);
    renderBillingMonthlySummary(state.billingDate || today());
    return persistPayment(updated)
      .then(function () { toast('נשמר'); })
      .catch(function (e) {
        if (prev) state.payments[idx] = prev;
        else state.payments = state.payments.filter(function (p) { return p.id !== updated.id; });
        renderBilling();
        toast('שמירה נכשלה: ' + e.message, true);
      });
  }

  // Toggle the CURRENT month's base payment paid/unpaid from the patient card.
  // Mirrors the גבייה recompute() exactly for amount / amountPaid / paymentDate:
  //   paid   -> amountPaid = amountDue, paymentDate = today()
  //   unpaid -> amountPaid = 0,        paymentDate kept (base.paymentDate || '')
  // Writes through the same single path — persistPayment / savePayment — with an
  // optimistic update + rollback. Re-renders the active view. No separate path.
  //
  // Marking paid ALSO advances the client (this was the stale-nextBillingDate
  // bug: the chip settled the month but the stored renewal anchor never moved,
  // so on the 1st every such card turned red 🛑):
  //   nextBillingDate -> the next cycle due date AFTER the cycle being marked
  //                      (nextCycleDueDateAfter — anchored on the due date)
  //   paymentDate     -> today()
  // Unmarking restores the pre-mark values, remembered per client below for
  // this session; after a reload the fallback is the settled cycle's own due
  // date (the cycle is unpaid again, so that IS the next collection). Client fields
  // persist only through the saveAll path, so the client list is RELOADED
  // first (loadAll) and the advance re-applied to the fresh row — a possibly
  // stale tab never clear-and-rewrites Clients from old state.
  var monthPaidPrevClient = {}; // clientId -> { nextBillingDate, paymentDate, dueDateISO } before the mark
  // The due date of the client's LATEST paid base row. Used to find the row
  // that covers the paid-up cycle when the pre-mark memory is gone (the renew
  // modal may have billed a different month than the computed previous cycle).
  function latestPaidBaseDueDate(c) {
    var latest = '';
    state.payments.forEach(function (p) {
      if (!p || p.clientId !== c.id || p.status !== 'paid') return;
      if (paymentKindFromId(p.id).kind !== 'base') return;
      var d = fmtDate(p.dueDate);
      if (d && d > latest) latest = d;
    });
    return latest;
  }
  // Payment-verify fix (2026-11-02): the card reads paid-up from a future
  // nextBillingDate, but no confirmed payment row exists for the current
  // cycle (e.g. «שולם» was set in עריכה without changing the paid date).
  // Records exactly that cycle's base row — amount = the package amount, paid
  // date = the client's stored paymentDate (else today) — after an explicit
  // confirm. Never moves the anchor; never touches another cycle's row.
  function missingCyclePayment(c, todayIso) {
    var pkg = packagePaidState(c, todayIso);
    if (!pkg.paid) return null;
    var cycleDue = prevCycleDueDateBefore(c, pkg.until);
    // A manually moved/irregular anchor is not evidence of a normal cycle.
    // Never fabricate one 7-day or 55-day 'monthly' payment from an arbitrary
    // future nextBillingDate; require a separate finance reconciliation.
    if (!cycleDue || nextCycleDueDateAfter(c, cycleDue) !== pkg.until) return null;
    var cycleRow = paymentForClientOn(c, cycleDue);
    if (cycleRow.ambiguousCycle) return null;
    // A paid-but-disputed source row must not be overwritten by a quick
    // verification action. Its period needs financial reconciliation instead.
    if (cycleRow.status === 'paid' || confirmedPackagePayment(c, pkg.until, cycleRow)) return null;
    var amount = cycleRow.amountDue || clientAmountDue(c) || 0;
    if (!(amount > 0)) return null;
    var paidOn = fmtDate(c.paymentDate);
    if (!paidOn || paidOn > todayIso) paidOn = todayIso;
    var row = basePaymentPaidOn(c, cycleDue, amount, paidOn, cycleRow.notes || '');
    row.id = cycleRow.id; // keep a legacy-shaped id when one already exists
    row.method = cycleRow.method || '';
    // OP-BILL-01 × #161: this is a verified HISTORICAL missing cycle payment,
    // not a new ordinary renewal. The client's earlier due-cycle anchor must
    // remain unchanged, so record its specific service window as an explicit
    // exception. Otherwise paymentForSheet would silently stamp the NEW
    // paid-date default while keeping the OLD nextBillingDate, leaving a
    // contradictory receipt and a permanently unconfirmed card.
    if (cycleRow.coverageStart || cycleRow.coverageEnd) {
      if (!cycleRow.coverageStart || !cycleRow.coverageEnd ||
          (CL && CL.coveragePeriodError(cycleRow.coverageStart, cycleRow.coverageEnd)) ||
          cycleRow.coverageStart > cycleDue || cycleRow.coverageEnd < addDays(pkg.until, -1)) return null;
      row.coverageStart = cycleRow.coverageStart;
      row.coverageEnd = cycleRow.coverageEnd;
    } else {
      row.coverageStart = cycleDue;
      row.coverageEnd = addDays(pkg.until, -1);
    }
    return { row: row, until: pkg.until };
  }
  function confirmCyclePayment(c, btn) {
    if (state.role !== 'editor') return;
    var plan = missingCyclePayment(c, today());
    if (!plan) { render(); return; }
    var r = plan.row;
    var msg = 'לרשום תשלום של ₪' + Number(r.amountDue).toLocaleString('he-IL') + ' עבור ' + (c.name || 'המטופל') +
      '\nמחזור: ' + displayDate(r.dueDate) + ' עד ' + displayDate(addDays(plan.until, -1)) +
      '\nתאריך תשלום: ' + displayDate(r.paymentDate) +
      '\nיש לוודא שהתשלום התקבל בפועל.';
    if (!confirm(msg)) return;
    busyStart(btn);
    persistPayment(r)
      .then(function () {
        rememberConfirmedPayment(r);
        render();
        toast('התשלום נרשם');
      })
      .catch(function (err) {
        busyEnd(btn);
        showFinancialSaveWarning('התשלום לא אושר', c.name);
        console.warn('[ezone] confirm-cycle-payment failed:', err && err.message);
      });
  }

  function setCurrentMonthPaid(c, makePaid) {
    if (state.role !== 'editor') return;
    // New monthly receipts use the same source journal and explicit intent form.
    // The old quick path cannot atomically confirm payment plus next collection.
    if (makePaid) return openRenewModal(c);
    var todayIso = today();
    // The chip toggles the PACKAGE state (packagePaidState — the same anchor
    // it renders from), so the toggle is gated on that state, never on a
    // Payments row: a legacy paid row whose anchor never advanced, or a paid
    // row filed under a different month, must not turn the click into a
    // silent no-op.
    var pkg = packagePaidState(c, todayIso);
    if (pkg.paid === !!makePaid) return; // already in the requested state
    // The row settled/reverted is the CYCLE row — the same one חידוש ותשלום
    // writes — not the calendar-month row (packages are cycles; a cycle that
    // straddles a month boundary has no current-calendar-month row at all):
    //   mark   -> the due cycle (cyclePaymentDueDate: the stored
    //             nextBillingDate when past/today, else the month's base due)
    //   unmark -> the row the mark wrote: remembered from this session's mark,
    //             else the latest paid base row, else the cycle one month
    //             before the advanced anchor
    var prevRemembered = monthPaidPrevClient[c.id];
    var dueDateISO;
    if (makePaid) {
      dueDateISO = cyclePaymentDueDate(c, todayIso);
    } else {
      dueDateISO = (prevRemembered && prevRemembered.dueDateISO) ||
        latestPaidBaseDueDate(c) ||
        prevCycleDueDateBefore(c, c.nextBillingDate) ||
        currentMonthBaseDueDate(c);
    }
    var base = paymentForClientOn(c, dueDateISO);
    // Never re-date an existing PAID receipt through the quick toggle; such a
    // source discrepancy requires explicit financial review. An overdue
    // (unpaid/partial) cycle IS settleable here: it is Vered's normal flow.
    if (makePaid && base.status === 'paid') {
      toast('נדרש בירור גבייה קודמת — יש לטפל ברשומת הגבייה', true);
      return;
    }
    var newStatus = makePaid ? 'paid' : 'unpaid';
    // Write the row only when it actually changes; when it already says so
    // (legacy paid row, already-reverted row) only the anchor moves — the
    // row's own paymentDate/amount history is left untouched.
    var rowNeedsWrite = base.status !== newStatus;
    var amount = base.amountDue || clientAmountDue(c) || 0;
    var actualWindow = null;
    if (makePaid) {
      // B1: paid today for the cycle due dueDateISO -> max(today, due) + 1 month.
      actualWindow = CL && CL.paymentDateCoverage(todayIso, dueDateISO);
      // A row whose stored period was set EXPLICITLY (differs from the inferred
      // cycle default) is somebody's deliberate agreement: never overwrite it
      // from a chip click. An auto-stamped default is replaced by the policy.
      if (!actualWindow || amount <= 0 || (CL.recordedCoverage(base) && CL.coverageDiffersFromDefault(base))) {
        toast('תקופת כיסוי קיימת אינה תואמת — יש לבצע בירור בגבייה', true);
        return;
      }
    }
    var updated = {
      id: base.id,
      clientId: base.clientId || c.id,
      clientName: base.clientName || c.name || '',
      billingType: base.billingType || 'monthly',
      dueDate: base.dueDate || dueDateISO,
      amountDue: amount,
      amountPaid: makePaid ? amount : 0,
      status: newStatus,
      paymentDate: makePaid ? today() : (base.paymentDate || ''),
      method: base.method || '', notes: base.notes || '',
      bundleSize: 0, sessionsUsed: 0
    };
    if (makePaid) {
      // Explicit period: paymentWithCoverage must not carry the old stamped
      // default over from the live row (the anchor below is derived from it).
      updated.coverageStart = actualWindow.start;
      updated.coverageEnd = actualWindow.end;
    } else {
      updated.coverageStart = base.coverageStart || '';
      updated.coverageEnd = base.coverageEnd || '';
    }
    // Client advance/revert, computed ONCE so the optimistic update and the
    // post-reload save write the same values.
    var clientPatch;
    if (makePaid) {
      monthPaidPrevClient[c.id] = { nextBillingDate: c.nextBillingDate, paymentDate: c.paymentDate, dueDateISO: dueDateISO };
      var verified = CL && CL.paymentDateCoverage(updated.paymentDate, dueDateISO);
      if (!verified) {
        delete monthPaidPrevClient[c.id];
        toast('תאריך תשלום לא תקין', true);
        return;
      }
      // The next collection follows the covered window, never the old due day.
      var advanced = verified.next;
      clientPatch = {
        nextBillingDate: advanced,
        paymentDate: (!rowNeedsWrite && base.paymentDate) || today()
      };
    } else {
      // The revert must land strictly BEHIND today so the package reads
      // unpaid — an advance-paid row's own due date can still be ahead.
      var revertTo = (dueDateISO && dueDateISO < todayIso)
        ? dueDateISO
        : prevCycleDueDateBefore(c, dueDateISO || c.nextBillingDate);
      clientPatch = prevRemembered
        ? { nextBillingDate: prevRemembered.nextBillingDate, paymentDate: prevRemembered.paymentDate }
        : { nextBillingDate: revertTo, paymentDate: c.paymentDate };
      delete monthPaidPrevClient[c.id];
    }
    var prevClient = { nextBillingDate: c.nextBillingDate, paymentDate: c.paymentDate };
    var idx = state.payments.findIndex(function (p) { return p.id === updated.id; });
    var prev = idx >= 0 ? state.payments[idx] : null;
    if (rowNeedsWrite) {
      if (idx >= 0) state.payments[idx] = updated;
      else state.payments.push(updated);
    }
    c.nextBillingDate = clientPatch.nextBillingDate;
    c.paymentDate = clientPatch.paymentDate;
    render();
    return (rowNeedsWrite ? persistPayment(updated) : Promise.resolve())
      .then(function () {
        // The month's payment row is saved. Persist the client advance: reload
        // first, patch the FRESH row, then save — never saveAll from old state.
        return loadAll()
          .then(function () {
            var fresh = state.clients.find(function (x) { return x.id === c.id; });
            if (!fresh) return; // client removed server-side; nothing to advance
            fresh.nextBillingDate = clientPatch.nextBillingDate;
            fresh.paymentDate = clientPatch.paymentDate;
            return persist();
          })
          .then(function () {
            render();
            toast(makePaid ? 'החודש סומן כשולם' : 'בוטל סימון התשלום');
          })
          .catch(function (e2) {
            // The payment row IS saved; only the client advance failed. Keep
            // the optimistic values on-screen (they ride along on the next
            // successful save) and say what happened.
            render();
            toast('התשלום נשמר אך עדכון תאריך הגבייה נכשל: ' + e2.message, true);
          });
      })
      .catch(function (e) {
        // Payment save failed: nothing was written — roll back the payment row
        // AND the client advance/revert (incl. the remembered pre-mark values).
        if (rowNeedsWrite) {
          if (prev) state.payments[idx] = prev;
          else state.payments = state.payments.filter(function (p) { return p.id !== updated.id; });
        }
        c.nextBillingDate = prevClient.nextBillingDate;
        c.paymentDate = prevClient.paymentDate;
        if (makePaid) delete monthPaidPrevClient[c.id];
        else if (prevRemembered) monthPaidPrevClient[c.id] = prevRemembered;
        render();
        toast('שמירה נכשלה: ' + e.message, true);
      });
  }

  // Toggle an extra charge's CURRENT-month (or ::once) payment paid/unpaid from
  // the patient card. Same single write path as the גבייה tab (persistPayment /
  // savePayment) and the same paid/unpaid rules as setCurrentMonthPaid — a plain
  // toggle stamped with today() on pay (no backdate; that stays in גבייה).
  // partial → paid. Optimistic update + rollback. Mirrors togglePaymentRow in
  // public/charges-logic.js — keep both in sync.
  function setChargePaid(c, ch) {
    if (state.role !== 'editor') return;
    var ex = paymentForExtraOn(c, ch, today());
    var makePaid = ex.status !== 'paid';   // paid → unpaid; unpaid/partial → paid
    var amount = ex.amountDue || toNum(ch.amount) || 0;
    var updated = {
      id: ex.id,
      clientId: ex.clientId || c.id,
      clientName: ex.clientName || c.name || '',
      billingType: ex.billingType || (ch.billingType === 'one_time' ? 'one_time' : 'monthly'),
      dueDate: ex.dueDate || today(),
      amountDue: amount,
      amountPaid: makePaid ? amount : 0,
      status: makePaid ? 'paid' : 'unpaid',
      paymentDate: makePaid ? today() : (ex.paymentDate || ''),
      method: ex.method || '', notes: ex.notes || ch.description || '',
      bundleSize: 0, sessionsUsed: 0
    };
    var idx = state.payments.findIndex(function (p) { return p.id === updated.id; });
    var prev = idx >= 0 ? state.payments[idx] : null;
    if (idx >= 0) state.payments[idx] = updated;
    else state.payments.push(updated);
    render();
    return persistPayment(updated)
      .then(function () { toast(makePaid ? 'החיוב סומן כשולם' : 'בוטל סימון התשלום'); })
      .catch(function (e) {
        if (prev) state.payments[idx] = prev;
        else state.payments = state.payments.filter(function (p) { return p.id !== updated.id; });
        render();
        toast('שמירה נכשלה: ' + e.message, true);
      });
  }

  function renderBillingMonthlySummary(selectedISO) {
    var mk = monthKey(selectedISO);
    $('#billMonthLabel').textContent = '— ' + monthLabel(selectedISO);
    // KPIs stay global (computed from the unfiltered month set). The
    // per-client breakdown below honors state.billingSearch.
    var thisMonth = state.payments.filter(function (p) { return monthKey(p.dueDate) === mk; });
    var collected = thisMonth.reduce(function (s, p) { return s + (p.amountPaid || 0); }, 0);
    // Outstanding uses the EFFECTIVE amount (manual override wins over computed) so
    // the monthly summary matches what each open-balance row shows.
    var outstanding = thisMonth.filter(function (p) { return p.status !== 'paid'; })
      .reduce(function (s, p) { return s + Math.max(0, effectivePaymentAmount(p, p.amountDue || 0) - (p.amountPaid || 0)); }, 0);
    $('#billMonthCollected').textContent = money(collected);
    $('#billMonthOutstanding').textContent = money(outstanding);
    var q = state.billingSearch.trim().toLowerCase();
    var byClient = {};
    thisMonth.forEach(function (p) {
      if (q && (p.clientName || '').toLowerCase().indexOf(q) === -1) return;
      var key = p.clientId || p.clientName || '—';
      if (!byClient[key]) byClient[key] = { name: p.clientName || '—', collected: 0, outstanding: 0 };
      byClient[key].collected += (p.amountPaid || 0);
      if (p.status !== 'paid') byClient[key].outstanding += Math.max(0, effectivePaymentAmount(p, p.amountDue || 0) - (p.amountPaid || 0));
    });
    var clientEl = $('#billMonthByClient');
    clientEl.innerHTML = '';
    var keys = Object.keys(byClient);
    if (!keys.length) {
      clientEl.innerHTML = '<div class="bd-line muted">אין רישומי גבייה החודש</div>';
      return;
    }
    keys.forEach(function (k) {
      var c = byClient[k];
      var row = document.createElement('div');
      row.className = 'bd-line';
      row.innerHTML =
        '<span>' + escapeHtml(c.name) + '</span>' +
        '<span><span class="bd-col">נגבה ' + money(c.collected) + '</span>' +
        ' · <span class="bd-out">יתרה ' + money(c.outstanding) + '</span></span>';
      clientEl.appendChild(row);
    });
  }

  // ======================================================================
  // הכנסות חודשיות — MONTHLY REVENUE VIEW
  // ======================================================================
  // Read-only. Adds no endpoint and no write path: every figure is derived in
  // the browser from data already loaded for the other tabs (state.clients,
  // state.payments) plus the credits ledger, which loads lazily through the
  // same session-cookie-gated /api/sheets proxy every other read uses.
  //
  // The whole calculation lives in public/monthly-revenue.js and is pure — this
  // function only formats what it returns. The daily גבייה view above is not
  // touched by anything here.
  var MR = (typeof MonthlyRevenue !== 'undefined') ? MonthlyRevenue : null;

  /* Every figure in this view is EX-VAT. Outpatient amounts are STORED
   * VAT-inclusive (see public/treatment-map.js: "the client-facing price table
   * (incl. VAT)"), and E-Zone-Dashboard displays the same basis ÷1.18 — so a
   * figure from here and a figure from there can be added up. money() renders
   * the already-converted ex-VAT number; it does not convert. */
  function revMoney(exVatAmount) { return money(exVatAmount); }

  function renderRevenue() {
    if (!MR) {
      var host = $('#revDetail');
      if (host) host.innerHTML = '<div class="billing-empty">מודול ההכנסות לא נטען</div>';
      return;
    }
    if (!state.revenueMonth) state.revenueMonth = currentMonthStr();
    var monthInput = $('#revenueMonth');
    if (monthInput && monthInput.value !== state.revenueMonth) monthInput.value = state.revenueMonth;

    // The ledger loads on first use, exactly as the גבייה payout panel does.
    // Until it lands, credits read as 0 — the view is still correct about cash
    // and forecast, and re-renders once when the rows arrive.
    ensureCredits(function () { if (state.view === 'revenue') renderRevenue(); });

    var model = MR.buildMonthlyRevenue({
      month: state.revenueMonth,
      clients: state.clients,
      payments: state.payments,
      credits: creditRows(),
      today: today(),
      // The manual סכום גבייה override layer, injected rather than reached for
      // — the pure module never learns what a client record looks like.
      amountDueFor: function (payment, computed) {
        return effectivePaymentAmount(payment, computed);
      }
    });
    if (!model) return;

    var labelEl = $('#revenueMonthLabel');
    if (labelEl) labelEl.textContent = '— ' + model.monthLabel;

    $('#revReceived').textContent = revMoney(model.received.exVat);
    $('#revExpected').textContent = revMoney(model.expected.exVat);
    // Credits are a deduction; the minus sign is part of the figure so the
    // card cannot be misread as income.
    $('#revCredits').textContent = model.credits.exVat ? '−' + revMoney(model.credits.exVat) : revMoney(0);
    $('#revNet').textContent = revMoney(model.net.exVat);

    renderRevenueExpectedBreakdown(model);
    renderRevenueByLocation(model);
    renderRevenueDetail(model);
  }

  /* The three confidences inside צפוי. Kept apart on screen because they are
   * not equally believable: a row already billed, a cycle still ahead, and a
   * cycle whose date passed with nothing recorded — that last one usually
   * means a missing payment row rather than future income, so it is flagged. */
  function renderRevenueExpectedBreakdown(model) {
    var el = $('#revExpectedBreakdown');
    if (!el) return;
    el.innerHTML = '';
    var parts = [
      { b: model.expected.billedUnpaid, label: 'חויב וטרם נגבה', cls: '' },
      { b: model.expected.projected,    label: 'טרם חויב — מחזור עתידי', cls: '' },
      { b: model.expected.unbilledPast, label: 'מחזור שחלף ללא רישום תשלום', cls: 'rev-warn' }
    ];
    var any = false;
    parts.forEach(function (p) {
      if (!p.b.count) return;
      any = true;
      var row = document.createElement('div');
      row.className = 'bd-line' + (p.cls ? ' ' + p.cls : '');
      row.innerHTML =
        '<span>' + escapeHtml(p.label) + '</span>' +
        '<span><span class="bd-col">' + revMoney(p.b.exVat) + '</span>' +
        ' · <span class="bd-out">' + p.b.count + ' שורות</span></span>';
      el.appendChild(row);
    });
    if (!any) el.innerHTML = '<div class="bd-line muted">אין הכנסה צפויה בחודש זה</div>';
  }

  /* BREAKDOWN DIMENSION: סניף (location). The outpatient app has no houses,
   * but its locations ARE the same physical sites the Dashboard calls houses,
   * so this is the one dimension along which the two apps' figures can be
   * added up per site. */
  function renderRevenueByLocation(model) {
    var el = $('#revByLocation');
    if (!el) return;
    el.innerHTML = '';
    if (!model.byLocation.length) {
      el.innerHTML = '<div class="bd-line muted">אין נתונים לחודש זה</div>';
      return;
    }
    model.byLocation.forEach(function (b) {
      var row = document.createElement('div');
      row.className = 'bd-line rev-loc-line';
      row.innerHTML =
        '<span class="rev-loc-name">' + escapeHtml(b.location) + '</span>' +
        '<span class="rev-loc-vals">' +
          '<span class="bd-col">נגבה ' + revMoney(b.received.exVat) + '</span>' +
          ' · <span class="rev-exp">צפוי ' + revMoney(b.expected.exVat) + '</span>' +
          (b.credits.exVat ? ' · <span class="bd-out">זיכויים −' + revMoney(b.credits.exVat) + '</span>' : '') +
          ' · <strong>נטו ' + revMoney(b.net.exVat) + '</strong>' +
        '</span>';
      el.appendChild(row);
    });
  }

  /* Drill-down: every payment, and WHICH PORTION of it landed in this month.
   * The window and the day count are on the row, so the arithmetic is visible
   * rather than asserted. */
  function renderRevenueDetail(model) {
    var el = $('#revDetail');
    if (!el) return;
    el.innerHTML = '';
    var q = state.revenueSearch.trim().toLowerCase();
    function match(r) {
      return !q || String(r.clientName || '').toLowerCase().indexOf(q) !== -1;
    }
    var groups = [
      { key: 'received', title: 'נגבה בפועל', rows: model.received.rows.filter(match), sign: '' },
      { key: 'expected', title: 'צפוי',        rows: model.expected.rows.filter(match), sign: '' },
      { key: 'credits',  title: 'זיכויים',     rows: model.credits.rows.filter(match),  sign: '−' }
    ];
    var any = false;
    groups.forEach(function (g) {
      if (!g.rows.length) return;
      any = true;
      var head = document.createElement('div');
      head.className = 'rev-detail-head';
      var sum = g.rows.reduce(function (s, r) { return s + r.amountInMonthExVat; }, 0);
      head.innerHTML = '<span>' + escapeHtml(g.title) + '</span>' +
        '<span>' + g.sign + revMoney(sum) + '</span>';
      el.appendChild(head);
      g.rows.forEach(function (r) {
        el.appendChild(buildRevenueDetailRow(r, g.key, g.sign));
      });
    });
    if (!any) {
      el.innerHTML = '<div class="billing-empty">אין תנועות בחודש זה</div>';
    }
  }

  var REV_KIND_LABELS = {
    billed_unpaid: 'חויב וטרם נגבה',
    projected: 'טרם חויב — מחזור עתידי',
    unbilled_past: 'מחזור שחלף ללא רישום תשלום'
  };

  function buildRevenueDetailRow(r, groupKey, sign) {
    var row = document.createElement('div');
    row.className = 'billing-row rev-detail-row'
      + (r.kind === 'unbilled_past' ? ' rev-warn' : '');

    var windowText = displayDate(r.coverageStart || r.spanStart) + ' → ' +
                     displayDate(r.coverageEnd || r.spanEnd);
    // The split, shown as the fraction it is: 12 מתוך 31 ימים.
    var daysText = r.daysInMonth + ' מתוך ' + r.windowDays + ' ימים';

    var kindChip = '';
    if (groupKey === 'expected' && REV_KIND_LABELS[r.kind]) {
      kindChip = '<span class="rev-chip">' + escapeHtml(REV_KIND_LABELS[r.kind]) + '</span>';
    }
    if (groupKey === 'credits') {
      var typeLabel = (CL && CL.CREDIT_TYPE_LABELS[r.creditType]) || r.creditType || '';
      kindChip = '<span class="rev-chip">' + escapeHtml(typeLabel) + '</span>';
      // A credit with no usable coverage window fell back to its
      // allocationMonth — say so rather than implying a day-level split.
      if (r.spanSource === 'allocation_month') {
        kindChip += '<span class="rev-chip rev-chip-soft">לפי חודש שיוך</span>';
      }
    }
    // paymentDate is displayed but took NO part in the allocation — the whole
    // point of this view. Labelled so nobody reads it as the driver.
    var paidOn = r.paymentDate
      ? '<div><span class="p-label">שולם בפועל</span><span class="p-val">' + displayDate(r.paymentDate) + '</span></div>'
      : '';

    row.innerHTML =
      '<div><span class="p-label">מטופל</span><span class="p-name">' + escapeHtml(r.clientName || '—') + '</span>' + kindChip + '</div>' +
      '<div><span class="p-label">סניף</span><span class="p-val">' + escapeHtml(r.location || '') + '</span></div>' +
      '<div><span class="p-label">חלון כיסוי</span><span class="p-val" dir="ltr">' + escapeHtml(windowText) + '</span></div>' +
      '<div><span class="p-label">בחודש זה</span><span class="p-val">' + escapeHtml(daysText) + '</span></div>' +
      paidOn +
      '<div><span class="p-label">סכום מלא</span><span class="p-val">' + revMoney(MR.exVat(r.fullAmount)) + '</span></div>' +
      '<div><span class="p-label">שיוך לחודש</span><span class="p-val rev-portion">' + sign + revMoney(r.amountInMonthExVat) + '</span></div>';
    return row;
  }

  function renderBars(sel, obj) {
    var el = $(sel);
    el.innerHTML = '';
    var max = 0;
    Object.keys(obj).forEach(function (k) { if (obj[k] > max) max = obj[k]; });
    Object.keys(obj).forEach(function (k) {
      var v = obj[k];
      var pct = max ? Math.round((v / max) * 100) : 0;
      var row = document.createElement('div');
      row.className = 'bar-row';
      row.innerHTML =
        '<div class="bar-label">' + k + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>' +
        '<div class="bar-value">' + v + '</div>';
      el.appendChild(row);
    });
  }

  // ---- Retention view (not_relevant + finished clients)
  function retRow(label, val) {
    if (!val) return '';
    return '<div class="arc-row"><span class="arc-k">' + label + '</span><span class="arc-v">' + val + '</span></div>';
  }
  function arcHeading(text) {
    var h = document.createElement('div');
    h.className = 'arc-heading';
    h.textContent = text;
    return h;
  }

  function renderRetention() {
    var list = $('#retentionList');
    list.innerHTML = '';

    var rq = state.retentionSearch.trim().toLowerCase();
    var notRel = state.leads.filter(function (l) {
      if (l.stage !== 'not_relevant') return false;
      if (rq && l.name.toLowerCase().indexOf(rq) === -1) return false;
      return true;
    });

    if (!notRel.length) {
      list.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">אין רשומות בשימור לידים</p></div>';
      return;
    }

    if (notRel.length) {
      list.appendChild(arcHeading('לא רלוונטים'));
      notRel.forEach(function (l) {
        var card = document.createElement('div');
        card.className = 'panel arc-card';
        var header = '<div class="arc-head">' +
          '<span class="arc-name">' + escapeHtml(l.name) + '</span>' +
          '<span class="chip status-done">לא רלוונטי</span>' +
          (l.assignedTo ? '<span class="chip">אחראי/ת: ' + escapeHtml(l.assignedTo) + '</span>' : '') +
          '</div>';
        var body = retRow('טלפון', l.phone ? escapeHtml(String(l.phone)) : '') +
          retRow('איש קשר', escapeHtml(leadContactText(l))) +
          retRow('סוג טיפול', l.serviceType ? escapeHtml(servicesText(l.serviceType)) : '') +
          retRow('סניף', l.location ? escapeHtml(l.location) : '') +
          retRow('בית מוצא', escapeHtml(houseOfOriginLabel(l.house_of_origin))) +
          retRow('תאריך יצירה', l.created ? displayDate(l.created) : '') +
          retRow('סיבה', escapeHtml(notRelevantReasonLabel(l.not_relevant_reason))) +
          retRow('פירוט', escapeHtml(l.not_relevant_note)) +
          retRow('הערה', l.note ? escapeHtml(l.note) : '');
        // CRM follow-up for win-back (2026-11-03): last contact, outcome, next contact, owner — the same
        // Tasks/Activity block as the lead card. A lead without a planned action is NOT an urgent task
        // (my-day.js skips not_relevant leads; only a real task on it reaches «היום שלי»).
        card.innerHTML = header + body + crmBlockHtml('lead', l);
        if (state.role === 'editor') {
          var restoreBtn = document.createElement('button');
          restoreBtn.className = 'btn btn-ghost';
          restoreBtn.style.marginTop = '10px';
          restoreBtn.textContent = 'שחזר לליד';
          restoreBtn.onclick = function () {
            l.stage = 'new';
            persist().then(function () { toast('שוחזר'); render(); }).catch(function (e) { toast('שגיאה: ' + e.message, true); });
          };
          card.appendChild(restoreBtn);
        }
        list.appendChild(card);
      });
    }
  }

  // Lazily fetch the Clients-removed tombstones the first time a surface
  // needs them; onDone re-renders the calling view once they arrive.
  // state.removedClients: null = not fetched, 'loading' = in flight,
  // array = loaded (empty on failure so the calling view still renders).
  /* ===== Credits / refunds ledger ==========================================
   *
   * MONEY ONLY (ported from E-Zone-Dashboard PR #124). A client finishes
   * treatment; the money they paid for days they did not use is owed back.
   * The pure calculation lives in public/credits-ledger.js; this is the UI and
   * the write path.
   *
   * NOT session logic: nothing here reads SessionLog, counts sessions or
   * touches Clients.creditsOwed (the per-SESSION balance the therapists-app
   * receiver keeps — a different concept that shares only the word "credit").
   * Session-level and cancellation logic stay in the therapists app.
   *
   * FAIL-SOFT: the ledger is lazily fetched and a load failure never blocks
   * anything else — the sections render empty with a note.
   */
  var CL = (typeof CreditsLedger !== 'undefined') ? CreditsLedger : null;
  var creditsModalCtx = null;   // { client, exitDate, lines: [...] }
  var markPaidCreditId = null;

  var creditsLoadPromise = null;
  /* Resolve once the ledger is in state.credits. A failure resolves too (with
   * state.creditsError set): the ledger is FAIL-SOFT — it must never leave a
   * caller hanging or block the rest of the app. */
  function loadCredits() {
    if (Array.isArray(state.credits)) return Promise.resolve();
    if (creditsLoadPromise) return creditsLoadPromise;
    state.credits = 'loading';
    creditsLoadPromise = apiGetCredits()
      .then(function (d) { state.credits = d.credits || []; state.creditsError = ''; })
      .catch(function (e) {
        console.warn('[ezone] getCredits failed:', e.message);
        state.credits = [];
        state.creditsError = e.message || 'load_failed';
      })
      .then(function () { creditsLoadPromise = null; });
    return creditsLoadPromise;
  }
  /* Fire-and-forget lazy load FOR RENDERERS. `onLoaded` runs only when this
   * call actually starts a fetch, so a renderer that calls it on every pass
   * re-renders once when the data lands and never loops. */
  function ensureCredits(onLoaded) {
    if (Array.isArray(state.credits) || creditsLoadPromise) return;
    loadCredits().then(function () { if (onLoaded) onLoaded(); });
  }
  function creditRows() {
    return Array.isArray(state.credits) ? state.credits : [];
  }
  function creditCountForClient(clientId) {
    if (!CL) return 0;
    return CL.creditsForClient(creditRows(), clientId).length;
  }
  function reloadCredits() {
    state.credits = null;
    creditsLoadPromise = null;
    return loadCredits();
  }

  /* «זיכוי» for an ACTIVE patient (2026-12-03, CHANGELOG-active-patient-credit.md). Sandra: a credit comes
   * from money overpaid for a hospitalization the patient left early, from sessions that did not take
   * place, or from a discount; each credit is either taken off the next payment or paid back on the 15th.
   * Recorded by a full-money session (ורד, אורן — the server's money gate decides). Writes through the
   * existing saveCredit; the source validates everything again. */
  var activeCreditCtx = null;
  function openActiveCreditModal(client) {
    if (state.role !== 'editor' || isOpsScope() || !CL || !client) return;
    activeCreditCtx = { client: client };
    var form = $('#activeCreditForm');
    form.reset();
    $('#activeCreditError').hidden = true;
    $('#activeCreditClient').textContent = client.name || '';
    busyEnd($('#activeCreditSave'));
    $('#activeCreditModal').hidden = false;
    renderActiveCreditList();
    return loadCredits().then(function () { if (activeCreditCtx && activeCreditCtx.client === client) renderActiveCreditList(); });
  }
  function closeActiveCreditModal() {
    var m = $('#activeCreditModal');
    if (m) m.hidden = true;
    activeCreditCtx = null;
  }
  function renderActiveCreditList() {
    var host = $('#activeCreditList'), warn = $('#activeCreditLoadWarning');
    if (!host || !activeCreditCtx) return;
    warn.hidden = !state.creditsError;
    warn.textContent = state.creditsError ? 'טעינת פנקס הזיכויים נכשלה (' + state.creditsError + ') — ייתכן שזיכויים קיימים אינם מוצגים.' : '';
    host.innerHTML = '';
    if (state.credits === 'loading' || !Array.isArray(state.credits)) { host.textContent = 'טוען זיכויים…'; return; }
    var list = CL.creditsForClient(creditRows(), activeCreditCtx.client.id).map(CL.normalizeCredit);
    if (!list.length) { host.textContent = 'אין זיכויים למטופל/ת.'; return; }
    list.forEach(function (cr) {
      var row = document.createElement('div');
      row.className = 'active-credit-row';
      var txt = document.createElement('span');
      txt.textContent = creditTypeLabel(cr.creditType) + ' · ' + money(cr.amount) + ' · ' + CL.CREDIT_SETTLEMENT_LABELS[cr.settlement] +
        ' · ' + ((CL.CREDIT_STATUS_LABELS && CL.CREDIT_STATUS_LABELS[cr.status]) || cr.status) +
        (cr.appliedPaymentId ? ' (קוזז ב-' + displayDate(cr.paidDate) + ')' : cr.status === 'paid' && cr.paidDate ? ' (' + displayDate(cr.paidDate) + ')' : '') +
        (cr.reason ? ' — ' + cr.reason : '');
      row.appendChild(txt);
      if (cr.status === 'pending' && state.role === 'editor') {
        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'btn btn-ghost';
        cancel.textContent = 'ביטול הזיכוי';
        cancel.onclick = function () { busyRun(cancel, function () { return cancelActiveCredit(cr); }); };
        row.appendChild(cancel);
      }
      host.appendChild(row);
    });
  }
  function cancelActiveCredit(cr) {
    if (!confirm('לבטל את הזיכוי ' + money(cr.amount) + ' (' + creditTypeLabel(cr.creditType) + ')?')) return Promise.resolve();
    return apiSaveCredit({ id: cr.id, updatedAt: cr.updatedAt, status: 'cancelled' })
      .then(function () { toast('הזיכוי בוטל'); return reloadCredits(); })
      .then(function () { renderActiveCreditList(); render(); })
      .catch(function (err) { toast('הביטול לא נשמר: ' + creditErrorText(err), true); });
  }
  function creditErrorText(err) {
    var m = String((err && err.message) || '');
    if (m === 'conflict') return 'הזיכוי השתנה בינתיים — יש לפתוח מחדש';
    if (m === 'deduct_credit_closes_at_renewal') return 'זיכוי לקיזוז נסגר רק בחידוש התשלום';
    if (m === 'credit_applied_to_payment' || m === 'settlement_locked') return 'הזיכוי כבר נסגר ולא ניתן לשנות אותו';
    if (m === 'reason_required') return 'יש לכתוב את סיבת הזיכוי';
    if (/forbidden|money/.test(m)) return 'אין הרשאה לרישום זיכויים';
    return m || 'שגיאה';
  }
  function submitActiveCredit(ev) {
    ev.preventDefault();
    var btn = $('#activeCreditSave'), errEl = $('#activeCreditError');
    if (!activeCreditCtx || busyIs(btn) || state.role !== 'editor') return;
    var fd = new FormData($('#activeCreditForm'));
    var f = { creditType: fd.get('creditType'), amount: fd.get('amount'), settlement: fd.get('settlement'), reason: fd.get('reason') };
    var why = CL.activeCreditProblem(f);
    if (why) { errEl.textContent = why; errEl.hidden = false; return; }
    errEl.hidden = true;
    var client = activeCreditCtx.client;
    busyStart(btn);
    apiSaveCredit(CL.buildActiveCredit(client, f, today()))
      .then(function () {
        toast('נרשם זיכוי ' + money(Number(f.amount)) + ' — ' + CL.CREDIT_SETTLEMENT_LABELS[f.settlement]);
        $('#activeCreditForm').reset();
        return reloadCredits();
      })
      .then(function () { renderActiveCreditList(); render(); })
      .catch(function (err) { errEl.textContent = 'הזיכוי לא נשמר: ' + creditErrorText(err); errEl.hidden = false; })
      .then(function () { busyEnd(btn); });
  }

  /* Open the credits modal for one client. `exitDateOverride` is passed by the
   * discharge hook (the date just saved); otherwise the client's stored
   * exitDate is used. No exit date -> nothing to compute, so we say so rather
   * than guessing one. */
  function openCreditsForClient(client, exitDateOverride) {
    if (state.role !== 'editor') return;
    if (!CL) { toast('מודול הזיכויים לא נטען', true); return; }
    var exitDate = fmtDate(exitDateOverride || (client && client.exitDate) || '');
    if (!exitDate) { toast('אין תאריך סיום טיפול — לא ניתן לחשב זיכוי', true); return; }
    loadCredits().then(function () {
      var existing = CL.creditsForClient(creditRows(), client.id);
      var suggestions = CL.suggestCredits(client, exitDate, state.payments || []);
      var lines = CL.buildCreditLines(existing, suggestions, today());
      lines.forEach(function (ln) {
        if (!ln.clientId) ln.clientId = client.id;
        if (!ln.clientName) ln.clientName = client.name || '';
      });
      creditsModalCtx = { client: client, exitDate: exitDate, lines: lines };
      $('#creditsClientName').textContent = client.name || '';
      $('#creditsExitDate').textContent = displayDate(exitDate);
      var warn = $('#creditsLoadWarning');
      if (warn) {
        warn.hidden = !state.creditsError;
        warn.textContent = state.creditsError
          ? 'טעינת פנקס הזיכויים נכשלה (' + state.creditsError + ') — ייתכן שזיכויים קיימים אינם מוצגים.'
          : '';
      }
      renderCreditLines();
      $('#creditsModal').hidden = false;
    });
  }
  function closeCreditsModal() {
    var m = $('#creditsModal');
    if (m) m.hidden = true;
    creditsModalCtx = null;
  }

  function creditTypeLabel(t) {
    return (CL && CL.CREDIT_TYPE_LABELS[t]) || t || '';
  }

  /* Build one editable line. Every field writes straight back into the line
   * object, so validation and the save loop read the live values. */
  function renderCreditLines() {
    var host = $('#creditsLines');
    if (!host || !creditsModalCtx) return;
    host.innerHTML = '';
    if (!creditsModalCtx.lines.length) {
      host.innerHTML = '<p style="color:#888;margin:8px 0;">אין שורות זיכוי להצגה.</p>';
      return;
    }
    creditsModalCtx.lines.forEach(function (line, idx) {
      var box = document.createElement('div');
      box.className = 'credit-line';
      var savedBadge = line.savedNow
        ? '<span class="credit-badge credit-badge-ok">נשמר</span>'
        : (line.isNew ? '<span class="credit-badge">חדש</span>' : '');
      box.innerHTML =
        '<div class="credit-line-head">' +
          '<span class="credit-line-title">' + escapeHtml(creditTypeLabel(line.creditType)) + '</span>' +
          '<span class="credit-line-month">' + escapeHtml(line.allocationMonth) + '</span>' +
          savedBadge +
        '</div>' +
        '<div class="credit-calc">סכום מחושב: <strong>' + money(line.calculatedAmount) + '</strong></div>' +
        '<div class="credit-trail">' + escapeHtml(line.reason || '') + '</div>';

      var grid = document.createElement('div');
      grid.className = 'credit-grid';

      function field(labelText, node) {
        var l = document.createElement('label');
        l.className = 'credit-field';
        var span = document.createElement('span');
        span.textContent = labelText;
        l.appendChild(span);
        l.appendChild(node);
        grid.appendChild(l);
        return l;
      }
      function input(type, value, onInput, attrs) {
        var el = document.createElement('input');
        el.type = type;
        el.value = value == null ? '' : value;
        if (attrs) Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
        el.addEventListener('input', onInput);
        el.addEventListener('change', onInput);
        return el;
      }

      var amountEl = input('number', line.amount, function () {
        line.amount = this.value === '' ? '' : Number(this.value);
        syncOverrideVisibility();
      }, { min: '0', step: '1' });
      field('סכום לזיכוי (₪)', amountEl);

      var overrideEl = input('text', line.overrideReason, function () {
        line.overrideReason = this.value;
      }, { maxlength: '300', placeholder: 'חובה כששונה מהסכום המחושב' });
      var overrideField = field('נימוק לשינוי הסכום', overrideEl);

      var approvedEl = input('text', line.approvedBy, function () {
        line.approvedBy = this.value;
      }, { maxlength: '40' });
      field('אושר על ידי', approvedEl);

      var decidedEl = input('date', line.decidedDate, function () {
        line.decidedDate = this.value;
        line.payoutDate = CL.payoutDateFor(this.value);
        payoutEl.textContent = line.payoutDate ? displayDate(line.payoutDate) : '—';
      });
      field('תאריך החלטה', decidedEl);

      var payoutWrap = document.createElement('div');
      payoutWrap.className = 'credit-field';
      var payoutLabel = document.createElement('span');
      payoutLabel.textContent = 'תאריך תשלום (ה־15)';
      var payoutEl = document.createElement('strong');
      payoutEl.className = 'credit-payout-preview';
      payoutEl.textContent = line.payoutDate ? displayDate(line.payoutDate) : '—';
      payoutWrap.appendChild(payoutLabel);
      payoutWrap.appendChild(payoutEl);
      grid.appendChild(payoutWrap);

      var statusEl = document.createElement('select');
      CL.CREDIT_STATUSES.forEach(function (s) {
        var o = document.createElement('option');
        o.value = s;
        o.textContent = CL.CREDIT_STATUS_LABELS[s] || s;
        if ((line.status || 'pending') === s) o.selected = true;
        statusEl.appendChild(o);
      });
      statusEl.addEventListener('change', function () {
        line.status = this.value;
        syncPaidVisibility();
      });
      field('סטטוס', statusEl);

      var paidDateEl = input('date', line.paidDate, function () { line.paidDate = this.value; });
      var paidDateField = field('תאריך תשלום בפועל', paidDateEl);
      var methodEl = input('text', line.method, function () { line.method = this.value; }, { maxlength: '40' });
      var methodField = field('אמצעי תשלום', methodEl);

      var notesEl = input('text', line.notes, function () { line.notes = this.value; }, { maxlength: '500' });
      field('הערות', notesEl);

      function syncOverrideVisibility() {
        var differs = CL.roundMoney(Number(line.amount) || 0) !== CL.roundMoney(line.calculatedAmount);
        overrideField.hidden = !differs;
        overrideEl.required = differs;
      }
      function syncPaidVisibility() {
        var isPaid = line.status === 'paid';
        paidDateField.hidden = !isPaid;
        methodField.hidden = !isPaid;
      }
      syncOverrideVisibility();
      syncPaidVisibility();

      box.appendChild(grid);
      var errEl = document.createElement('p');
      errEl.className = 'credit-line-error';
      errEl.hidden = true;
      box.appendChild(errEl);
      line._errEl = errEl;
      line._idx = idx;
      host.appendChild(box);
    });
  }

  /* Save every line, one at a time, stopping on the FIRST failure with the
   * modal open. Lines already written are marked so a retry edits them
   * instead of creating a duplicate. */
  function submitCredits() {
    if (!creditsModalCtx || !CL) return;
    var btn = $('#creditsSubmit');
    if (busyIs(btn)) return;
    var lines = creditsModalCtx.lines;

    // Validate everything BEFORE the first write — a half-saved run is worse
    // than a refused one.
    for (var i = 0; i < lines.length; i++) {
      if (lines[i]._errEl) { lines[i]._errEl.hidden = true; lines[i]._errEl.textContent = ''; }
      var msg = CL.validateCreditLine(lines[i]);
      if (msg) {
        if (lines[i]._errEl) { lines[i]._errEl.textContent = msg; lines[i]._errEl.hidden = false; }
        toast(msg, true);
        return;
      }
    }

    busyStart(btn);
    var pending = lines.filter(function (l) { return !l.savedNow; });
    var chain = Promise.resolve();
    var failed = null;
    pending.forEach(function (line) {
      chain = chain.then(function () {
        if (failed) return;
        return apiSaveCredit({
          id: line.id || '',
          clientId: line.clientId,
          clientName: line.clientName,
          creditType: line.creditType,
          allocationMonth: line.allocationMonth,
          calculatedAmount: line.calculatedAmount,
          amount: line.amount,
          overrideReason: line.overrideReason,
          reason: line.reason,
          approvedBy: line.approvedBy,
          decidedDate: line.decidedDate,
          status: line.status || 'pending',
          paidDate: line.paidDate,
          method: line.method,
          notes: line.notes,
          basis: line.basis,
          updatedAt: line.updatedAt || ''    // stale-save echo; '' on a create
        }).then(function (saved) {
          line.id = saved.id;
          line.updatedAt = saved.updatedAt;
          line.payoutDate = saved.payoutDate;
          line.savedNow = true;
          line.isNew = false;
        }).catch(function (err) {
          failed = { line: line, err: err };
        });
      });
    });

    chain.then(function () {
      busyEnd(btn);
      if (!failed) {
        return reloadCredits().then(function () {
          toast('הזיכויים נשמרו');
          closeCreditsModal();
          render();
        });
      }
      var err = failed.err;
      var data = err.data || {};
      if (data.error === 'conflict' && data.conflicts && data.conflicts[0]) {
        var who = data.conflicts[0].sheetUpdatedBy || 'משתמש אחר';
        toast('הזיכוי נערך בינתיים על ידי ' + who + ' — הטופס נטען מחדש', true);
        return reloadCredits().then(function () {
          openCreditsForClient(creditsModalCtx.client, creditsModalCtx.exitDate);
        });
      }
      if (failed.line._errEl) {
        failed.line._errEl.textContent = 'שמירה נכשלה: ' + err.message;
        failed.line._errEl.hidden = false;
      }
      toast('שמירת זיכוי נכשלה: ' + err.message, true);
      renderCreditLines();
    });
  }

  /* Marking paid is an EXPLICIT action: method + date, through the same
   * validated edit path. Nothing flips to paid when payoutDate passes. */
  function showMarkCreditPaidModal(credit) {
    if (state.role !== 'editor') return;
    markPaidCreditId = credit.id;
    $('#markCreditPaidName').textContent = credit.clientName || '';
    $('#markCreditPaidAmount').textContent = money(credit.amount);
    $('#markCreditPaidForm').paidDate.value = today();
    $('#markCreditPaidForm').method.value = '';
    $('#markCreditPaidModal').hidden = false;
  }
  function closeMarkCreditPaidModal() {
    var m = $('#markCreditPaidModal');
    if (m) m.hidden = true;
    markPaidCreditId = null;
  }
  function submitMarkCreditPaid() {
    if (!markPaidCreditId || !CL) return;
    var form = $('#markCreditPaidForm');
    var btn = $('#markCreditPaidSubmit');
    var paidDate = (form.paidDate.value || '').trim();
    var method = (form.method.value || '').trim();
    if (!paidDate || !method) { toast('יש למלא תאריך תשלום ואמצעי תשלום', true); return; }
    var existing = creditRows().map(CL.normalizeCredit).find(function (c) { return c.id === markPaidCreditId; });
    if (!existing) { toast('הזיכוי לא נמצא — רענן את הדף', true); return; }
    busyStart(btn);
    apiSaveCredit({
      id: existing.id,
      status: 'paid',
      paidDate: paidDate,
      method: method,
      updatedAt: existing.updatedAt   // stale-save echo
    }).then(function () {
      return reloadCredits();
    }).then(function () {
      toast('הזיכוי סומן כשולם');
      closeMarkCreditPaidModal();
      render();
    }).catch(function (err) {
      var data = err.data || {};
      if (data.error === 'conflict' && data.conflicts && data.conflicts[0]) {
        var who = data.conflicts[0].sheetUpdatedBy || 'משתמש אחר';
        toast('הזיכוי נערך בינתיים על ידי ' + who + ' — רענן ונסה שוב', true);
        return reloadCredits().then(function () { render(); });
      }
      toast('סימון כשולם נכשל: ' + err.message, true);
    }).then(function () {
      busyEnd(btn);
    });
  }

  /* Pending credits grouped by payoutDate (the גבייה tab): what goes out on
   * each 15th, with a per-date total and a grand total, so the outgoing amount
   * is visible BEFORE the payout date. */
  function renderCreditsPayouts() {
    var host = $('#creditsPayoutList');
    var totalEl = $('#creditsPayoutTotal');
    if (!host) return;
    ensureCredits(function () { if (state.view === 'billing') renderCreditsPayouts(); });
    if (!CL || state.credits === 'loading') {
      host.innerHTML = '<p style="color:#888;padding:12px;">טוען…</p>';
      if (totalEl) totalEl.textContent = money(0);
      return;
    }
    var grouped = CL.pendingCreditsByPayout(creditRows());
    if (totalEl) totalEl.textContent = money(grouped.total);
    host.innerHTML = '';
    if (state.creditsError) {
      var warn = document.createElement('p');
      warn.style.cssText = 'color:#e0b74a;padding:8px 12px;margin:0;';
      warn.textContent = 'טעינת פנקס הזיכויים נכשלה (' + state.creditsError + ').';
      host.appendChild(warn);
    }
    if (!grouped.groups.length) {
      var empty = document.createElement('p');
      empty.style.cssText = 'color:#888;padding:12px;margin:0;';
      empty.textContent = 'אין זיכויים ממתינים לתשלום';
      host.appendChild(empty);
      return;
    }
    grouped.groups.forEach(function (g) {
      var head = document.createElement('div');
      head.className = 'credit-payout-head';
      head.innerHTML =
        '<span>' + (g.payoutDate ? displayDate(g.payoutDate) : 'ללא תאריך תשלום') + '</span>' +
        '<strong>' + money(g.total) + '</strong>';
      host.appendChild(head);
      g.credits.forEach(function (c) {
        var row = document.createElement('div');
        row.className = 'credit-payout-row';
        var info = document.createElement('div');
        info.innerHTML =
          '<div class="credit-payout-name">' + escapeHtml(c.clientName || c.clientId) + '</div>' +
          '<div class="credit-payout-meta">' + escapeHtml(creditTypeLabel(c.creditType)) +
          ' · ' + escapeHtml(c.allocationMonth) +
          (c.overrideReason ? ' · שינוי סכום: ' + escapeHtml(c.overrideReason) : '') +
          '</div>';
        row.appendChild(info);
        var right = document.createElement('div');
        right.className = 'credit-payout-actions';
        var amt = document.createElement('strong');
        amt.textContent = money(c.amount);
        right.appendChild(amt);
        if (state.role === 'editor') {
          var payBtn = document.createElement('button');
          payBtn.type = 'button';
          payBtn.className = 'btn btn-ghost edit-only';
          payBtn.textContent = 'סמן כשולם';
          payBtn.onclick = function () { showMarkCreditPaidModal(c); };
          right.appendChild(payBtn);
          var editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'btn btn-ghost edit-only';
          editBtn.textContent = 'ערוך';
          editBtn.onclick = function () {
            var cl = state.clients.find(function (x) { return String(x.id) === c.clientId; });
            if (!cl) { toast('המטופל לא נמצא ברשימה', true); return; }
            // an active patient has no exit date: its credits live in the «זיכוי» window
            if (!fmtDate(cl.exitDate)) { openActiveCreditModal(cl); return; }
            openCreditsForClient(cl);
          };
          right.appendChild(editBtn);
        }
        row.appendChild(right);
        host.appendChild(row);
      });
    });
  }

  function ensureRemovedClients(onDone) {
    if (state.removedClients !== null) return;
    state.removedClients = 'loading';
    apiGetRemovedClients()
      .then(function (d) { state.removedClients = d.removed || []; })
      .catch(function (e) {
        console.warn('[ezone] getRemovedClients failed:', e.message);
        state.removedClients = [];
      })
      .then(function () { if (onDone) onDone(); });
  }

  // Restore one tombstoned client (editor-only): confirm → the server copies
  // the latest un-restored tombstone back to Clients and stamps restoredAt →
  // full reload so the restored card shows everywhere. The tombstone row
  // itself is never deleted (append-only audit trail).
  function performRestoreRemovedClient(id, name) {
    if (state.role !== 'editor') return;
    if (!confirm('לשחזר את ' + (name || 'המטופל') + ' לרשימת המטופלים?')) return;
    apiPostAction('restoreRemovedClient', { id: id })
      .then(function () {
        state.removedClients = null; // refetch on next need
        return loadAll();
      })
      .then(function () { toast('שוחזר'); })
      .catch(function (e) { toast('שגיאה בשחזור: ' + e.message, true); });
  }

  // ---- Inactive patients (מטופלים לא פעילים) ----
  // Patients only — never leads. Two sections:
  //   סיימו טיפול — Vered's manual discharge (exit modal), win-back candidates.
  //   לא פעיל     — cross-app deactivated: the patient was DELETED in the
  //                 E-Zone Therapists app and the deactivateClient receiver
  //                 soft-marked the Client row here.
  // Both card kinds carry the שחזר לטיפול button (editor-only) into the same
  // restore confirm modal.
  // A third section, מטופלים שנמחקו, lists un-restored Clients-removed
  // tombstones (patients with NO Clients row anymore — deleted or clobbered);
  // their שחזר מטופל goes through restoreRemovedClient instead.
  function renderInactive() {
    var list = $('#inactiveList');
    if (!list) return;
    list.innerHTML = '';

    var iq = state.inactiveSearch.trim().toLowerCase();
    function matches(c) { return !iq || c.name.toLowerCase().indexOf(iq) !== -1; }
    var finished = state.clients.filter(function (c) {
      return c.status === 'סיים טיפול' && matches(c);
    });
    var deactivated = state.clients.filter(function (c) {
      return c.status === 'לא פעיל' && matches(c);
    });
    // Deleted patients: un-restored Clients-removed tombstones (the _saveAll
    // row-loss guard). Lazily fetched on first render of this tab.
    ensureRemovedClients(function () { if (state.view === 'inactive') renderInactive(); });
    // Credit counts on the discharged cards. Lazily fetched, fail-soft: a
    // failed ledger load just shows (0) — the tab itself never breaks.
    ensureCredits(function () { if (state.view === 'inactive') renderInactive(); });
    var removedRows = Array.isArray(state.removedClients)
      ? state.removedClients.filter(function (t) {
          return !iq || String(t.name || '').toLowerCase().indexOf(iq) !== -1;
        })
      : [];

    if (!finished.length && !deactivated.length && !removedRows.length) {
      list.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">אין מטופלים לא פעילים</p></div>';
      return;
    }

    function inactiveSection(title, patients, badgeHtml, extraRowsFor, withCredits) {
      if (!patients.length) return;
      list.appendChild(arcHeading(title));
      patients.forEach(function (c) {
        var card = document.createElement('div');
        card.className = 'panel arc-card';
        var header = '<div class="arc-head">' +
          '<span class="arc-name">' + escapeHtml(c.name) + '</span>' +
          badgeHtml +
          '</div>';
        var body = retRow('טלפון', c.phone ? escapeHtml(String(c.phone)) : '') +
          retRow('סוג טיפול', c.serviceType ? escapeHtml(servicesText(c.serviceType)) : '') +
          retRow('סניף', c.location ? escapeHtml(c.location) : '') +
          retRow('בית מוצא', escapeHtml(houseOfOriginLabel(c.house_of_origin))) +
          retRow('תחילת טיפול', c.startDate ? displayDate(c.startDate) : '') +
          extraRowsFor(c) +
          retRow('הערות', c.notes ? escapeHtml(c.notes) : '');
        card.innerHTML = header + body;
        if (state.role === 'editor') {
          var restorePatientBtn = document.createElement('button');
          restorePatientBtn.className = 'btn btn-ghost';
          restorePatientBtn.style.marginTop = '10px';
          restorePatientBtn.textContent = 'שחזר לטיפול';
          restorePatientBtn.onclick = function () { openRestoreClientModal(c); };
          card.appendChild(restorePatientBtn);
          if (withCredits) {
            var creditsBtn = document.createElement('button');
            creditsBtn.className = 'btn btn-ghost';
            creditsBtn.style.cssText = 'margin-top:10px;margin-inline-start:8px;';
            creditsBtn.textContent = 'זיכויים (' + creditCountForClient(c.id) + ')';
            creditsBtn.onclick = function () { openCreditsForClient(c); };
            card.appendChild(creditsBtn);
          }
        }
        list.appendChild(card);
      });
    }

    inactiveSection('סיימו טיפול', finished,
      '<span style="font-size:0.72rem;padding:2px 10px;border-radius:20px;background:#d4edda;color:#155724;font-weight:600;">סיים טיפול</span>',
      function (c) { return retRow('סיום טיפול', c.exitDate ? displayDate(c.exitDate) : ''); },
      // Recovery / edit path: reopen the credits modal for an already-discharged
      // patient. Existing rows come back editable, missing suggestions are
      // proposed, and NOTHING touches the discharge record itself.
      true);

    inactiveSection('לא פעילים', deactivated,
      '<span style="font-size:0.72rem;padding:2px 10px;border-radius:20px;background:#f8d7da;color:#721c24;font-weight:600;">לא פעיל</span>',
      function () { return retRow('מקור', 'הוסר באפליקציית המטפלים'); });

    // מטופלים שנמחקו — Clients-removed tombstones. Same card look as the two
    // sections above, but the restore path is different: these patients have
    // NO Clients row anymore, so שחזר מטופל goes through restoreRemovedClient
    // (the server copies the tombstone back to Clients), not the status-based
    // restore modal.
    if (removedRows.length) {
      list.appendChild(arcHeading('מטופלים שנמחקו'));
      removedRows.forEach(function (t) {
        var card = document.createElement('div');
        card.className = 'panel arc-card';
        var viaLabel = t.removedVia === 'explicit-delete' ? 'נמחק ידנית (✕)' : 'נשמט בשמירה — שחזור זמין';
        var header = '<div class="arc-head">' +
          '<span class="arc-name">' + escapeHtml(t.name || '') + '</span>' +
          '<span style="font-size:0.72rem;padding:2px 10px;border-radius:20px;background:#e2d6f8;color:#4a2a80;font-weight:600;">נמחק</span>' +
          '</div>';
        var body = retRow('טלפון', t.phone ? escapeHtml(String(t.phone)) : '') +
          retRow('סוג טיפול', t.serviceType ? escapeHtml(servicesText(t.serviceType)) : '') +
          retRow('סניף', t.location ? escapeHtml(t.location) : '') +
          retRow('סטטוס בעת המחיקה', t.status ? escapeHtml(t.status) : '') +
          retRow('נמחק ב', t.removedAt ? displayDate(t.removedAt) : '') +
          retRow('אופן המחיקה', viaLabel) +
          retRow('הערות', t.notes ? escapeHtml(t.notes) : '');
        card.innerHTML = header + body;
        if (state.role === 'editor') {
          var restoreRemovedBtn = document.createElement('button');
          restoreRemovedBtn.className = 'btn btn-ghost';
          restoreRemovedBtn.style.marginTop = '10px';
          restoreRemovedBtn.textContent = 'שחזר מטופל';
          restoreRemovedBtn.onclick = function () { performRestoreRemovedClient(String(t.id), t.name); };
          card.appendChild(restoreRemovedBtn);
        }
        list.appendChild(card);
      });
    }
  }

  // ---- Therapist payouts (read-only, step 1 of 4) ----
  // Per-therapist monthly payout summary computed client-side from SessionLog
  // rows via the shared pure module (window.TherapistPayout). Display only — no
  // corrections, no export, no forward-marking (those are steps 2–4).
  // 2026-11-16: wording comes from public/session-outcome.js (one vocabulary for the payout
  // table, the correction form and the patient's «מפגשים שדווחו» list). The literal map is the
  // fallback for a stripped bundle only.
  var OUTCOME_LABELS = (window.SessionOutcome && window.SessionOutcome.LABELS) || {
    happened: 'התקיים',
    patient_cancelled_notice: 'המטופל/ת ביטל/ה — הודעה של 24 שעות ומעלה',
    patient_no_show: 'המטופל/ת לא הגיע/ה / ביטל/ה בפחות מ־24 שעות',
    therapist_cancelled: 'המטפל/ת ביטל/ה'
  };
  // «התקיים» / «לא התקיים» chip + the reason. Text only (escaped); class names are fixed literals.
  function sessionHeldChipHtml(outcome) {
    var SO = window.SessionOutcome;
    var held = SO ? SO.held(outcome) : (outcome === 'happened' ? true : (OUTCOME_LABELS[outcome] ? false : null));
    if (held === null) return '<span class="chip">' + escapeHtml(outcome || '—') + '</span>';
    return '<span class="chip session-held ' + (held ? 'session-held-yes' : 'session-held-no') + '">' +
      (held ? '✅ התקיים' : '❌ לא התקיים') + '</span>';
  }
  function sessionOutcomeCellHtml(outcome) {
    var label = OUTCOME_LABELS[outcome] || '';
    var held = window.SessionOutcome ? window.SessionOutcome.held(outcome) : null;
    // «התקיים» needs no second line; a «לא התקיים» row always names the reason.
    return sessionHeldChipHtml(outcome) +
      (label && held === false ? '<div class="session-reason">' + escapeHtml(label) + '</div>' : '');
  }
  function sessionPatientEffectHtml(row) {
    var SO = window.SessionOutcome;
    if (!SO) return '—';
    var e = SO.patientEffect(row);
    return '<span class="session-effect session-effect-' + escapeHtml(e.kind) + '">' + escapeHtml(e.text) + '</span>';
  }

  function currentMonthStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  // Lazy first-load of SessionLog rows (only when the payout tab is first opened).
  function ensureSessionLogLoaded() {
    if (state.sessionLog !== null || state.sessionLogLoading) return;
    state.sessionLogLoading = true;
    apiGetSessionLog().then(function (data) {
      state.sessionLog = Array.isArray(data.sessionLog) ? data.sessionLog : [];
      state.sessionLogError = '';
    }).catch(function (e) {
      state.sessionLog = [];
      state.sessionLogError = e.message || String(e);
    }).then(function () {
      state.sessionLogLoading = false;
      if (state.view === 'payouts') renderPayouts();
    });
  }

  function setPayoutKpis(therapists, paid, preVat, withVatTotal) {
    var a = $('#payoutTherapistCount'); if (a) a.textContent = therapists;
    var b = $('#payoutPaidCount'); if (b) b.textContent = paid;
    var c = $('#payoutPreVat'); if (c) c.textContent = money(preVat);
    var d = $('#payoutWithVat'); if (d) d.textContent = money(withVatTotal);
  }

  function payoutStat(label, value) {
    return '<div><div style="font-size:0.75rem;color:#7d93b0;">' + escapeHtml(label) + '</div>' +
      '<div style="font-size:1.05rem;font-weight:700;color:#eaf2ff;">' + escapeHtml(String(value)) + '</div></div>';
  }

  // Last summary computed by renderPayouts — reused by the Excel export so it
  // exports EXACTLY what is on screen (same month, same forwarding state).
  var lastPayoutSummary = null;

  // One therapist card. `opts.isDiff` flips it to a הפרש card (no mark-forwarded
  // button — those are caught up by re-forwarding the prior month — and the
  // detail table shows the originating month). Correct buttons stay available so
  // a mis-logged late session can still be fixed.
  function payoutTherapistCard(t, opts) {
    opts = opts || {};
    var expanded = !!state.payoutExpanded[(opts.isDiff ? 'diff:' : '') + t.therapist];
    var toggleKey = (opts.isDiff ? 'diff:' : '') + t.therapist;
    var card = document.createElement('div');
    card.style.cssText = 'background:#1a2e4a;border:1px solid #2a3f5a;border-radius:10px;padding:16px 20px;margin-bottom:12px;';

    var forwardBtn = '';
    if (!opts.isDiff && state.role === 'editor') {
      forwardBtn =
        '<button type="button" class="btn edit-only" data-action="payout-forward" data-therapist="' +
          escapeHtml(t.therapist) + '" title="סמן את החודש של מטפל זה כהועבר לחשבת שכר">הועבר לחשבת שכר</button>';
    }

    var head =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">' +
        '<div style="font-size:1.05rem;font-weight:700;color:#9fcfcf;">' + escapeHtml(t.therapist || '—') + '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
          forwardBtn +
          '<button type="button" class="btn" data-action="payout-toggle" data-key="' + escapeHtml(toggleKey) + '">' +
            (expanded ? 'הסתר פירוט' : 'הצג פירוט (' + t.sessionCount + ')') + '</button>' +
        '</div>' +
      '</div>';

    var stats =
      '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:12px;">' +
        payoutStat('סשנים משולמים', t.paidCount) +
        payoutStat('לפני מע״מ', money(t.preVatTotal)) +
        payoutStat('כולל מע״מ', money(t.vatTotal)) +
        payoutStat('בוטלו ע״י מטפל', t.excludedCancelledCount) +
        payoutStat('בוטלו ע״י מטופל (24 שעות+)', t.patientNoticeCount || 0) +
        (opts.isDiff ? payoutStat('חודשים', (t.months || []).join(', ') || '—') : '') +
      '</div>';

    var detail = '';
    if (expanded) {
      var canEdit = state.role === 'editor';
      var monthCol = opts.isDiff;
      var rows = t.sessions.map(function (s) {
        // An unpaid row's plain cells are dimmed; its «לא התקיים» chip, the reason and the
        // patient-account effect stay at full strength (they are the point of the row).
        var dimmed = s.paid ? '' : 'opacity:0.55;';
        // Stash the session payload on the correct button so the handler can
        // re-send the identity fields (server recomputes pay + reverses credit).
        var correctBtn = canEdit
          ? '<button type="button" class="btn" data-action="payout-correct" ' +
              'data-session=\'' + escapeHtml(JSON.stringify({
                sessionId: s.sessionId, treatmentId: s.treatmentId,
                therapist: t.therapist,
                clinicalTreatmentType: s.type, date: fmtDate(s.date),
                outcome: s.outcome, patientName: s.patient, phone: s.phone
              })) + '\' style="padding:2px 10px;font-size:0.8rem;">תקן</button>'
          : '';
        return '<tr>' +
          (monthCol ? '<td style="padding:6px 10px;' + dimmed + '">' + escapeHtml(s.month || '—') + '</td>' : '') +
          '<td style="padding:6px 10px;' + dimmed + '">' + (s.date ? displayDate(s.date) : '—') + '</td>' +
          '<td style="padding:6px 10px;' + dimmed + '">' + escapeHtml(s.patient || '—') + '</td>' +
          '<td style="padding:6px 10px;' + dimmed + '">' + escapeHtml(s.type || '—') + '</td>' +
          '<td style="padding:6px 10px;">' + sessionOutcomeCellHtml(s.outcome) + '</td>' +
          '<td style="padding:6px 10px;">' + sessionPatientEffectHtml(s) + '</td>' +
          '<td style="padding:6px 10px;text-align:left;' + dimmed + '">' + money(s.pay) + '</td>' +
          (canEdit ? '<td style="padding:6px 10px;text-align:left;">' + correctBtn + '</td>' : '') +
        '</tr>';
      }).join('');
      detail =
        '<div style="margin-top:14px;overflow-x:auto;">' +
          '<table style="width:100%;border-collapse:collapse;font-size:0.9rem;color:#cfe3f5;">' +
            '<thead><tr style="color:#9fcfcf;text-align:right;border-bottom:1px solid #2a3f5a;">' +
              (monthCol ? '<th style="padding:6px 10px;font-weight:600;">חודש</th>' : '') +
              '<th style="padding:6px 10px;font-weight:600;">תאריך</th>' +
              '<th style="padding:6px 10px;font-weight:600;">מטופל</th>' +
              '<th style="padding:6px 10px;font-weight:600;">סוג טיפול</th>' +
              '<th style="padding:6px 10px;font-weight:600;">התקיים?</th>' +
              '<th style="padding:6px 10px;font-weight:600;">חשבון המטופל/ת</th>' +
              '<th style="padding:6px 10px;font-weight:600;text-align:left;">תשלום למטפל/ת</th>' +
              (state.role === 'editor' ? '<th style="padding:6px 10px;font-weight:600;text-align:left;">תיקון</th>' : '') +
            '</tr></thead><tbody>' + rows + '</tbody>' +
          '</table>' +
        '</div>';
    }

    card.innerHTML = head + stats + detail;
    return card;
  }

  /* «חסר תעריף»: names and session counts only — built with textContent (names come from another app). */
  function payoutRateMissingEl(list) {
    if (!Array.isArray(list) || !list.length) return null;
    var total = list.reduce(function (n, m) { return n + (Number(m.count) || 0); }, 0);
    var box = document.createElement('div');
    box.className = 'panel payout-rate-missing';
    box.setAttribute('role', 'alert');
    var head = document.createElement('strong');
    head.textContent = '⚠️ חסר תעריף — ' + total + ' סשנים לא נכללים בסכומים';
    var body = document.createElement('p');
    body.textContent = list.map(function (m) { return String(m.therapist || '') + ' (' + (Number(m.count) || 0) + ')'; }).join(' · ');
    var how = document.createElement('p');
    how.className = 'payout-rate-missing-how';
    how.textContent = 'הסשנים נרשמו והמונה של המטופל התעדכן. התשלום למטפל/ת ימתין עד שיושלם בגיליון TherapistRates תעריף, «גלובלי» או «סטודנט/ית» לשם הזה בדיוק; אחרי ההשלמה יש לרענן, והסשנים ייכנסו לדוח.';
    box.appendChild(head); box.appendChild(body); box.appendChild(how);
    return box;
  }
  function renderPayouts() {
    var listEl = $('#payoutList');
    if (!listEl) return;
    if (!state.payoutMonth) state.payoutMonth = currentMonthStr();
    var monthInput = $('#payoutMonth');
    if (monthInput && monthInput.value !== state.payoutMonth) monthInput.value = state.payoutMonth;

    if (state.sessionLog === null) {
      ensureSessionLogLoaded();
      listEl.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">טוען נתוני סשנים…</p></div>';
      setPayoutKpis(0, 0, 0, 0);
      return;
    }
    if (state.sessionLogError) {
      listEl.innerHTML = '<div class="panel"><p style="color:#e88;padding:20px">שגיאה בטעינת יומן הסשנים: ' +
        escapeHtml(state.sessionLogError) + '</p></div>';
      setPayoutKpis(0, 0, 0, 0);
      return;
    }

    var TPay = (typeof window !== 'undefined' && window.TherapistPayout) || null;
    if (!TPay) {
      listEl.innerHTML = '<div class="panel"><p style="color:#e88;padding:20px">מודול החישוב לא נטען</p></div>';
      return;
    }

    var summary = TPay.monthlyPayoutSummary(state.sessionLog, state.payoutMonth);
    lastPayoutSummary = summary;
    // KPIs stay GLOBAL — they are the month overview (therapist count, paid
    // sessions, totals) and, like the billing-tab KPIs, must not move when the
    // user types a name. Only the rendered card list narrows.
    setPayoutKpis(summary.therapists.length, summary.totals.paidCount,
      summary.totals.preVatTotal, summary.totals.vatTotal);

    listEl.innerHTML = '';
    var diffs = (summary.differences && summary.differences.therapists) || [];
    // Sessions recorded while the therapist had no pay rate (2026-12-02): shown first and on every
    // branch below — they are in no total, so without this line nobody would know they exist.
    var missingEl = payoutRateMissingEl(summary.rateMissing);

    if (!summary.therapists.length && !diffs.length) {
      listEl.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">אין סשנים לחודש זה</p></div>';
      if (missingEl) listEl.insertBefore(missingEl, listEl.firstChild);
      return;
    }
    if (missingEl) listEl.appendChild(missingEl);

    // Per-tab name search: match the therapist name (the card's identity).
    // Empty query -> every card, exactly as before.
    var byName = function (t) { return t.therapist; };
    var visibleTherapists = NameSearch.filterByName(summary.therapists, state.payoutSearch, byName);
    var visibleDiffs = NameSearch.filterByName(diffs, state.payoutSearch, byName);

    if (!visibleTherapists.length && !visibleDiffs.length) {
      listEl.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">אין מטפלים התואמים לחיפוש</p></div>';
      if (missingEl) listEl.insertBefore(missingEl, listEl.firstChild);
      return;
    }

    visibleTherapists.forEach(function (t) {
      listEl.appendChild(payoutTherapistCard(t, { isDiff: false }));
    });

    if (visibleDiffs.length) {
      var header = document.createElement('div');
      header.style.cssText = 'margin:22px 0 10px;display:flex;align-items:baseline;gap:10px;';
      header.innerHTML =
        '<span style="font-size:1.05rem;font-weight:700;color:#e0b15a;">הפרשים</span>' +
        '<span style="font-size:0.85rem;color:#7d93b0;">סשנים מחודשים שכבר הועברו לחשבת שכר (תשלום משלים)</span>';
      listEl.appendChild(header);
      visibleDiffs.forEach(function (t) {
        listEl.appendChild(payoutTherapistCard(t, { isDiff: true }));
      });
    }
  }

  // Re-fetch SessionLog after a write (correct / add / forward) and re-render.
  function reloadSessionLog() {
    state.sessionLog = null;
    state.sessionLogLoading = false;
    ensureSessionLogLoaded();
  }

  // ---- «מפגשים שדווחו» — one patient's reported sessions (read-only, 2026-11-16) ----
  // The same SessionLog rows the payout tab reads, filtered by the SERVER-resolved clientId
  // (never by name). Shows took place / did not, the reason, and the account effect — no pay
  // amount. Always re-read from the source when opened (a session may have just been approved).
  var clientSessionsFor = null;   // the client whose list is open
  function renderClientSessions() {
    var body = $('#clientSessionsBody'), sub = $('#clientSessionsSub');
    var c = clientSessionsFor, SO = window.SessionOutcome;
    if (!body || !c || !SO) return;
    if (state.sessionLog === null) { body.innerHTML = '<p class="client-sessions-note">טוען מפגשים…</p>'; return; }
    if (state.sessionLogError) {
      body.innerHTML = '<p class="client-sessions-note client-sessions-err">שגיאה בטעינת המפגשים: ' + escapeHtml(state.sessionLogError) + '</p>';
      return;
    }
    var rows = SO.forClient(state.sessionLog, c.id);
    var sum = SO.summarize(rows);
    if (sub) {
      sub.textContent = 'התקיימו: ' + sum.held + ' · לא התקיימו: ' + sum.notHeld +
        ' · קרדיטים שנוצרו: ' + sum.credits + ' · יתרת קרדיט מפגשים: ' + (toNum(c.creditsOwed) || 0) +
        (sum.review ? ' · לבדיקה: ' + sum.review : '');
    }
    if (!rows.length) {
      body.innerHTML = '<p class="client-sessions-note">עדיין לא דווחו מפגשים למטופל/ת.</p>';
      return;
    }
    body.innerHTML = '<div class="client-sessions-scroll"><table class="client-sessions-table">' +
      '<thead><tr><th>תאריך</th><th>מטפל/ת</th><th>סוג טיפול</th><th>התקיים?</th><th>חשבון המטופל/ת</th><th>תשלום למטפל/ת</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var th = SO.therapistEffect(r);
        // data-label: on a phone each session is a stacked block with its labels (style.css).
        return '<tr>' +
          '<td data-label="תאריך">' + (r.date ? escapeHtml(displayDate(r.date)) : '—') + '</td>' +
          '<td data-label="מטפל/ת">' + escapeHtml(r.therapist || '—') + '</td>' +
          '<td data-label="סוג טיפול">' + escapeHtml(r.clinicalTreatmentType || '—') + '</td>' +
          '<td data-label="התקיים?">' + sessionOutcomeCellHtml(String(r.outcome == null ? '' : r.outcome)) + '</td>' +
          '<td data-label="חשבון המטופל/ת">' + sessionPatientEffectHtml(r) + '</td>' +
          '<td data-label="תשלום למטפל/ת">' + escapeHtml(th.text) + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
  }
  function openClientSessionsModal(client) {
    var m = $('#clientSessionsModal');
    if (!m || !client || isOpsScope()) return;
    clientSessionsFor = client;
    var title = $('#clientSessionsTitle');
    if (title) title.textContent = 'מפגשים שדווחו — ' + (client.name || '');
    var sub = $('#clientSessionsSub'); if (sub) sub.textContent = '';
    m.hidden = false;
    // Fresh read every time it opens; the payout tab shares the same rows.
    state.sessionLog = null; state.sessionLogLoading = true; state.sessionLogError = '';
    renderClientSessions();
    apiGetSessionLog().then(function (data) {
      state.sessionLog = Array.isArray(data.sessionLog) ? data.sessionLog : [];
      state.sessionLogError = '';
    }).catch(function (e) {
      state.sessionLog = [];
      state.sessionLogError = e.message || String(e);
    }).then(function () {
      state.sessionLogLoading = false;
      renderClientSessions();
      if (state.view === 'payouts') renderPayouts();
    });
  }
  function closeClientSessionsModal() {
    var m = $('#clientSessionsModal');
    if (m) m.hidden = true;
    clientSessionsFor = null;
  }

  // ===== Continuation track (מסלול המשך) ====================================
  // A roster of currently-admitted DASHBOARD patients (potential outpatient
  // leads), joined to workflow rows persisted in the OUTPATIENT sheet by
  // key = name|house|entryDate. Yarden records a meeting date + outcome per
  // patient. Roster house ids come from the dashboard (arfoni/asher/…); labels
  // below mirror the dashboard's HOUSES so sections read the same everywhere.
  var CONTINUATION_HOUSE_LABELS = {
    arfoni: 'קיסריה עפרוני',
    rehab:  'קיסריה ריהאב',
    asher:  'רעננה אשר',
    pardes: 'רעננה הפרדס',
    ramot:  'רמות השבים',
    sde:    'שדה אליעזר'
  };
  function continuationHouseLabel(h) {
    var s = String(h == null ? '' : h).trim();
    return CONTINUATION_HOUSE_LABELS[s] || s || 'ללא בית';
  }
  // Stable outcome key -> Hebrew display label (render-time only).
  var CONTINUATION_OUTCOME_LABELS = {
    '': '—',
    continuing:    'ממשיך באשפוז',
    to_outpatient: 'מועבר לטיפול חוץ',
    stopping:      'מפסיק טיפול'
  };
  var CONTINUATION_OUTCOME_OPTIONS = [
    { v: '',              he: '—' },
    { v: 'continuing',    he: 'ממשיך באשפוז' },
    { v: 'to_outpatient', he: 'מועבר לטיפול חוץ' },
    { v: 'stopping',      he: 'מפסיק טיפול' }
  ];
  // CRM status of the continuation flow (stable keys, Hebrew at render time only — 2026-11-03).
  var CONTINUATION_CRM_LABELS = {
    not_contacted: 'טרם נוצר קשר', in_progress: 'בטיפול', interested: 'מעוניין/ת', postponed: 'נדחה למועד אחר',
    declined: 'סירב/ה', converted: 'עבר/ה לטיפול המשך', closed: 'נסגר'
  };
  var CONTINUATION_DEFAULT_ASSIGNEE = 'ורד';

  // key -> patient view-model, rebuilt each render so save handlers can look up
  // the roster fields (name/phone/house/entryDate) a row was rendered from.
  var continuationVM = {};

  async function apiGetContinuationRoster() {
    var r = await apiFetch('/api/continuation-roster', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function apiGetContinuation() {
    var r = await apiFetch('/api/sheets?action=getContinuation', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return data;
  }
  async function persistContinuationRow(row) {
    return apiPostAction('saveContinuation', row);
  }

  function ensureContinuationLoaded() {
    if (state.continuationRoster !== null || state.continuationLoading) return;
    state.continuationLoading = true;
    state.continuationError = '';
    Promise.all([
      apiGetContinuationRoster()
        .then(function (d) { return { patients: Array.isArray(d.patients) ? d.patients : [] }; })
        .catch(function (e) { state.continuationError = e.message || String(e); return { patients: [] }; }),
      apiGetContinuation()
        .then(function (d) { return { rows: Array.isArray(d.rows) ? d.rows : [] }; })
        .catch(function (e) {
          // never «טרם נוצר קשר» for everyone because the status sheet did not answer
          state.continuationRowsError = e.message || String(e);
          return { rows: [] };
        })
    ]).then(function (res) {
      state.continuationRoster = res[0].patients;
      state.continuationRows = res[1].rows;
      state.continuationLoading = false;
      if (state.continuationError) { state.continuationSyncPreview = { ok: false }; renderContinuationSyncStatus(); }
      else loadContinuationSyncPreview();
      if (state.view === 'continuation') renderContinuation();
      else if (state.view === 'dashboard') renderMyDay(); // roster names arrive after the first task render
    });
  }

  /* R6 (2026-11-07): the milestone tasks are opened / moved / closed ONLY by this explicit action.
   * The preview is a read (source dry run) so the tab can say how many changes are waiting. */
  var continuationPreviewFlight = null;
  function loadContinuationSyncPreview() {
    if (continuationPreviewFlight) return continuationPreviewFlight;
    state.continuationSyncPreview = 'loading';
    continuationPreviewFlight = apiFetch('/api/continuation-sync/preview', { cache: 'no-store' })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return r.ok && d.ok === true ? d : { ok: false }; }); })
      .catch(function () { return { ok: false }; })
      .then(function (d) {
        continuationPreviewFlight = null;
        state.continuationSyncPreview = d;
        renderContinuationSyncStatus();
        return d;
      });
    return continuationPreviewFlight;
  }
  function pendingContinuationChanges(p) {
    if (!p || p === 'loading' || p.ok !== true) return null; // unknown — never «0»
    return (p.created || 0) + (p.updated || 0) + (p.cancelled || 0);
  }
  /* Two places say the same thing: the bar in «מסלול המשך» and, so a pending milestone is never silently
   * missing from the daily queue, a row at the top of «היום שלי» with the same one direct action. */
  function renderContinuationSyncStatus() {
    var p = state.continuationSyncPreview;
    var n = pendingContinuationChanges(p);
    var el = $('#continuationSyncStatus');
    if (el) {
      if (!p || p === 'loading') el.textContent = '';
      else if (n === null) el.textContent = 'מצב הסנכרון לא זמין כרגע';
      else el.textContent = n ? (n + ' שינויים ממתינים במשימות ההמשך') : 'משימות ההמשך מעודכנות';
    }
    var box = $('#myDayContSync'), txt = $('#myDayContSyncText'), btn = $('#myDayContSyncBtn');
    if (!box || !txt) return;
    if (!p || p === 'loading' || n === 0) { box.hidden = true; return; }
    if (n === null) {
      txt.textContent = '⚠️ מצב משימות מסלול המשך לא זמין כרגע — ייתכן שיש פניות שטרם נפתחו. רעננו בעוד רגע.';
      if (btn) btn.hidden = true;
    } else {
      // Plain words (Sandra 13/12/2026: «הבאנר … לא ברור»): what is waiting and what the button does.
      var parts = [];
      if (p.created) parts.push(p.created + ' שיחות חדשות לפתוח');
      if (p.updated) parts.push(p.updated + ' מועדים להזזה');
      if (p.cancelled) parts.push(p.cancelled + ' שיחות לסגירה');
      txt.textContent = '📋 מסלול המשך: ' + n + ' שינויים ממתינים ברשימת שיחות הצעת המשך הטיפול (לפי תאריך הכניסה לבית)' +
        (parts.length ? ' — ' + parts.join(' · ') : '') + '. לחצו «עדכון משימות המשך» כדי שיופיעו במשימות לביצוע.';
      if (btn) btn.hidden = state.role !== 'editor';
    }
    box.hidden = false;
  }
  function runContinuationSyncNow(btn) {
    if (btn && btn.disabled) return;
    busyStart(btn);
    return continuationSync()
      .then(function (d) {
        toast('משימות ההמשך עודכנו: ' + (d.created || 0) + ' נפתחו, ' + (d.updated || 0) + ' הוזזו, ' + (d.cancelled || 0) + ' נסגרו');
        return crmReload().catch(function () {}).then(loadContinuationSyncPreview);
      })
      .catch(function () {
        // AMBIGUOUS: the source may have committed before the answer was lost. Read back (dry run +
        // tasks) instead of guessing; the sync is idempotent, so a retry never creates / closes twice.
        return Promise.all([loadContinuationSyncPreview(), crmReload().catch(function () {})]).then(function (res) {
          var n = pendingContinuationChanges(res[0]);
          if (n === 0) toast('לא התקבלה תשובה מהשרת, אך בבדיקה חוזרת משימות ההמשך מעודכנות — העדכון נשמר.');
          else if (n) toast('לא ניתן לאמת שהעדכון נשמר: ' + n + ' שינויים עדיין ממתינים. אפשר לנסות שוב בבטחה — שום משימה לא תיפתח או תיסגר פעמיים.', true);
          else toast('לא ניתן לאמת אם העדכון נשמר. אפשר לרענן את המצב ולנסות שוב בבטחה.', true);
        });
      })
      .then(function () { busyEnd(btn); if (state.view === 'continuation') renderContinuation(); });
  }

  function upsertContinuationLocal(row) {
    var key = String(row.key || '').trim();
    var i = state.continuationRows.findIndex(function (r) { return String(r.key || '').trim() === key; });
    if (i === -1) state.continuationRows.push(row);
    else state.continuationRows[i] = row;
  }

  function continuationTenureBadge(p) {
    if (p.months == null) {
      return '<span class="chip continuation-tenure continuation-tenure-0">חסר תאריך כניסה</span>';
    }
    var label = p.months === 1 ? '1 חודש' : (p.months + ' חודשים');
    return '<span class="chip continuation-tenure continuation-tenure-' + p.bucket + '">' +
      escapeHtml(label) + '</span>';
  }

  /* Milestone strip: month 1 / 2 / 3 from the ENTRY date, each with its contact date and the state of
   * its task (done / late / today / upcoming / cancelled / not opened). No entry date → one clear
   * «חסר תאריך כניסה» and no task (business rule, CHANGELOG-continuation-milestones.md). */
  function continuationMilestonesHtml(p, editor) {
    var CL = window.ContinuationLogic, CA = window.CrmActivity;
    if (!p.ref && CL && CL.milestones(p.entryDate)) return '<div class="cont-ms cont-ms-missing">⚠ חסר טלפון/מזהה — לא נפתחות משימות המשך עד שיושלמו בדשבורד</div>';
    if (!p.milestones) return '<div class="cont-ms cont-ms-missing">⚠ חסר תאריך כניסה — לא נפתחות משימות המשך עד שיוזן בדשבורד</div>';
    var todayISO = today();
    return '<div class="cont-ms">' + p.milestones.map(function (m) {
      var t = p.tasksById[m.id] || null;
      var st, txt;
      if (t && t.status === 'done') { st = 'done'; txt = '✓ בוצע' + (t.outcome ? ' · ' + t.outcome : ''); }
      else if (t && t.status === 'cancelled') { st = 'closed'; txt = '— נסגר'; }
      else if (t) { st = CA ? CA.dueState(t, todayISO) : 'wait'; txt = CA ? CA.stateText(st) : ''; }
      else if (m.milestoneDate < todayISO) { st = 'past'; txt = 'עבר'; }
      else { st = 'pending'; txt = 'טרם נפתחה'; }
      var btn = (editor && t && (t.status === 'open' || t.status === 'deferred'))
        ? ' <button type="button" class="btn btn-sm btn-primary" data-crm="contact" data-task-id="' + escapeHtml(t.id) + '" title="תיעוד הפנייה (סוגר את המשימה)">📞 פנייה</button>'
        : '';
      return '<div class="cont-ms-item st-' + st + '">' +
        '<div class="cont-ms-title">חודש ' + m.n + ' <span class="sub">' + escapeHtml(displayDate(m.milestoneDate)) + '</span></div>' +
        '<div class="cont-ms-when">פנייה עד ' + escapeHtml(displayDate(m.contactDate)) + '</div>' +
        '<div class="cont-ms-state"><span class="md-chip st-' + escapeHtml(st) + '">' + escapeHtml(txt) + '</span>' + btn + '</div>' +
      '</div>';
    }).join('') + '</div>';
  }

  function continuationLinkChip(p) {
    var lk = p.link || { state: 'none' };
    if (lk.state === 'linked' && lk.clientId) return '<button type="button" class="chip chip-btn" data-caction="open-client" title="פתיחת כרטיס המטופל">👥 מטופל/ת קיים/ת</button>';
    if (lk.state === 'linked' && lk.leadId) return '<button type="button" class="chip chip-btn" data-caction="open-lead" title="פתיחת הליד">📥 ליד קיים</button>';
    if (lk.state === 'ambiguous') return '<span class="chip status-pause" title="כמה רשומות עם אותו טלפון — לא קושר אוטומטית">⚠ לבדיקה ידנית (' + (lk.matches || 0) + ' התאמות)</span>';
    if (!p.ref) return '<span class="chip status-pause" title="אין מזהה או טלפון תקין ברוסטר — לא ניתן לפתוח משימות">⚠ חסר טלפון/מזהה</span>';
    return '';
  }

  function continuationRowHtml(p, editor) {
    var CA = window.CrmActivity;
    var badge = continuationTenureBadge(p);
    var entryHtml = p.entryDate
      ? '<span class="continuation-entrydate">כניסה ' + escapeHtml(displayDate(p.entryDate)) + '</span>'
      : '';
    var outcomeChip = p.outcome
      ? '<span class="chip continuation-outcome-chip continuation-oc-' + p.outcome + '">' +
          escapeHtml(CONTINUATION_OUTCOME_LABELS[p.outcome]) + '</span>'
      : '';
    var crmStatus = p.crmStatus || 'not_contacted';
    var statusChip = '<span class="chip cont-st cont-st-' + escapeHtml(crmStatus) + '">' + escapeHtml(CONTINUATION_CRM_LABELS[crmStatus] || crmStatus) + '</span>';
    var keyAttr = escapeHtml(p.key);
    var phoneHtml = p.phone
      ? '<a class="continuation-phone" href="tel:' + escapeHtml(p.phone) + '">' + escapeHtml(p.phone) + '</a>'
      : '';
    var head = '<div class="continuation-main">' +
      '<span class="continuation-name">' + escapeHtml(p.name) + '</span>' +
      phoneHtml + badge + entryHtml + statusChip + outcomeChip + continuationLinkChip(p) +
    '</div>';
    var ms = continuationMilestonesHtml(p, editor);

    // CRM line: last contact + outcome, next contact, owner, offer (Tasks / Activity of the subject cont:<ref>)
    var sum = p.summary;
    var last = sum && sum.lastContact ? escapeHtml(sum.lastContact.when) + ' · ' + escapeHtml(sum.lastContact.who || '—') + (sum.lastContact.outcome && CA ? ' · ' + escapeHtml(CA.heOf(CA.OUTCOMES, sum.lastContact.outcome)) : '') + (sum.lastContact.summary ? '<br><span class="sub">' + escapeHtml(sum.lastContact.summary) + '</span>' : '') : '<span class="sub">לא תועד קשר</span>';
    var next = sum && sum.nextAction ? '<b>' + escapeHtml(sum.nextAction.title) + '</b> · ' + escapeHtml(sum.nextAction.assignee || '—') + (sum.nextAction.due ? ' · ' + escapeHtml(sum.nextAction.due) : '') + ' <span class="md-chip st-' + escapeHtml(sum.nextAction.state) + '">' + (CA ? CA.stateText(sum.nextAction.state) : '') + '</span>' : '<span class="sub">אין פנייה מתוכננת</span>';
    var offer = p.offer ? '<button type="button" class="link-btn" data-caction="open-offer">הצעה · ' + escapeHtml(offerStatusHe(p.offer.crmStatus)) + (p.offer.followUpDate ? ' · מעקב ' + escapeHtml(displayDate(p.offer.followUpDate)) : '') + (p.offer.validUntil ? ' · בתוקף עד ' + escapeHtml(displayDate(p.offer.validUntil)) : '') + '</button>' : (p.offerRequestId ? '<span class="sub">הצעה מקושרת (פרטים בלשונית תמחור)</span>' : '<span class="sub">לא ניתנה הצעה</span>');
    var crmLines = '<div class="cont-crm">' +
      '<div class="crm-line"><span class="crm-k">מגע אחרון</span><span>' + last + '</span></div>' +
      '<div class="crm-line"><span class="crm-k">הקשר הבא</span><span>' + next + '</span></div>' +
      '<div class="crm-line"><span class="crm-k">הצעה</span><span>' + offer + '</span></div>' +
      (sum && sum.timeline && sum.timeline.length ? '<details class="crm-history"><summary>היסטוריית פעולות (' + sum.timeline.length + ')</summary><ul class="crm-timeline">' + sum.timeline.slice(0, 30).map(function (e) {
        return '<li><span class="t">' + escapeHtml(e.when) + ' · ' + escapeHtml(e.who || '—') + ' · ' + escapeHtml(e.kindHe) + '</span><br>' + escapeHtml(e.summary) + '</li>';
      }).join('') + '</ul></details>' : '') +
    '</div>';

    var body;
    if (editor) {
      var options = CONTINUATION_OUTCOME_OPTIONS.map(function (o) {
        return '<option value="' + o.v + '"' + (o.v === p.outcome ? ' selected' : '') + '>' +
          escapeHtml(o.he) + '</option>';
      }).join('');
      var stOptions = Object.keys(CONTINUATION_CRM_LABELS).map(function (k) {
        return '<option value="' + k + '"' + (k === crmStatus ? ' selected' : '') + '>' + escapeHtml(CONTINUATION_CRM_LABELS[k]) + '</option>';
      }).join('');
      body = '<div class="continuation-controls">' +
        '<label class="continuation-ctl">סטטוס' +
          '<select data-cfield="crmStatus">' + stOptions + '</select></label>' +
        '<label class="continuation-ctl">אחראי/ת' +
          '<select data-cfield="assignee">' + crmAssigneeOptions(p.assignee || CONTINUATION_DEFAULT_ASSIGNEE) + '</select></label>' +
        '<label class="continuation-ctl">תאריך לפגישה' +
          '<input type="date" data-cfield="meetingDate" value="' + escapeHtml(p.meetingDate) + '"></label>' +
        '<label class="continuation-ctl">תוצאת פגישה' +
          '<select data-cfield="outcome">' + options + '</select></label>' +
        '<label class="continuation-ctl continuation-note-ctl">הערה' +
          '<input type="text" data-cfield="note" value="' + escapeHtml(p.note) + '" placeholder="הערה קצרה"></label>' +
        (Array.isArray(state.offers) ? '<label class="continuation-ctl">הצעת מחיר' +
          '<select data-cfield="offerRequestId"><option value="">— ללא —</option>' + state.offers.filter(function (o) { return o.id === p.offerRequestId || ['approved', 'rejected'].indexOf(o.crmStatus) < 0; }).slice(0, 60).map(function (o) {
            return '<option value="' + escapeHtml(o.id) + '"' + (o.id === p.offerRequestId ? ' selected' : '') + '>' + escapeHtml(o.patientName || '—') + ' · ' + escapeHtml(offerStatusHe(o.crmStatus)) + (o.validUntil ? ' · עד ' + escapeHtml(displayDate(o.validUntil)) : '') + '</option>';
          }).join('') + '</select></label>' : '') +
        '<button type="button" class="btn btn-primary continuation-save" data-caction="save">שמור</button>' +
        (p.ref ? '<button type="button" class="btn continuation-save" data-crm="contact">📞 תיעוד שיחה</button>' +
                 '<button type="button" class="btn continuation-save" data-crm="task">➕ משימה חדשה</button>' : '') +
      '</div>';
    } else {
      var ro = [];
      if (p.meetingDate) ro.push('פגישה: ' + escapeHtml(displayDate(p.meetingDate)));
      if (p.note) ro.push(escapeHtml(p.note));
      body = ro.length ? '<div class="continuation-controls-ro">' + ro.join(' · ') + '</div>' : '';
    }
    // data-crm-* make the shared CRM handlers (📞 / ➕ / ✓) file contacts and tasks under the patient's stable subject
    var crmAttrs = p.ref ? ' data-crm-lead="" data-crm-client="' + escapeHtml(p.subjectId) + '" data-crm-name="' + escapeHtml(p.name) + '"' : '';
    return '<div class="continuation-row cont-card" data-key="' + keyAttr + '"' + crmAttrs + '>' + head + ms + crmLines + body + '</div>';
  }

  function continuationCollapsedGroup(kind, title, rows, editor) {
    return '<details class="continuation-collapsed continuation-grp-' + kind + '">' +
      '<summary>' + escapeHtml(title) + ' (' + rows.length + ')</summary>' +
      '<div class="continuation-rows">' +
        rows.map(function (p) { return continuationRowHtml(p, editor); }).join('') +
      '</div>' +
    '</details>';
  }

  // Longest-tenure first; missing entryDate (months == null) sorts last;
  // Hebrew-alphabetical tiebreak. The comparator is the single source of truth
  // in continuation-logic.js (pure + unit-tested); renderContinuation() has
  // already bailed if the module failed to load, so it is always present here.
  function continuationSort(a, b) {
    return window.ContinuationLogic.compareByTenure(a, b);
  }

  function continuationSection(house, rows, editor) {
    var section = document.createElement('div');
    section.className = 'panel continuation-section';
    var active = [], toLeads = [], stopped = [];
    rows.forEach(function (p) {
      if (p.outcome === 'stopping') stopped.push(p);
      else if (p.outcome === 'to_outpatient') toLeads.push(p);
      else active.push(p);
    });
    active.sort(continuationSort);
    toLeads.sort(continuationSort);
    stopped.sort(continuationSort);

    var html = '<div class="continuation-house-title">' + escapeHtml(continuationHouseLabel(house)) +
      ' <span class="continuation-house-count">(' + active.length + ')</span></div>';
    html += '<div class="continuation-rows">' +
      active.map(function (p) { return continuationRowHtml(p, editor); }).join('') +
    '</div>';
    if (toLeads.length) html += continuationCollapsedGroup('to_outpatient', 'הועברו ללידים', toLeads, editor);
    if (stopped.length) html += continuationCollapsedGroup('stopping', 'הפסיקו טיפול', stopped, editor);
    section.innerHTML = html;
    return section;
  }

  function renderContinuation() {
    var listEl = $('#continuationList');
    if (!listEl) return;
    var CL = (typeof window !== 'undefined' && window.ContinuationLogic) || null;
    if (!CL) {
      listEl.innerHTML = '<div class="panel"><p style="color:#e88;padding:20px">מודול הלוגיקה לא נטען</p></div>';
      return;
    }
    if (state.continuationRoster === null) {
      ensureContinuationLoaded();
      listEl.innerHTML = '<div class="panel"><p style="color:#888;padding:20px">טוען רוסטר…</p></div>';
      return;
    }
    if (state.continuationSyncPreview === null) loadContinuationSyncPreview(); else renderContinuationSyncStatus();
    if (state.continuationError && !state.continuationRoster.length) {
      listEl.innerHTML = '<div class="panel"><p style="color:#e88;padding:20px">שגיאה בטעינת הרוסטר: ' +
        escapeHtml(state.continuationError) + '</p></div>';
      return;
    }

    var editor = state.role === 'editor';
    var q = (state.continuationSearch || '').trim().toLowerCase();
    var todayISO = today();

    var byKey = {};
    state.continuationRows.forEach(function (row) {
      if (row && row.key != null) byKey[String(row.key).trim()] = row;
    });

    continuationVM = {};
    var CA = window.CrmActivity;
    var tasksById = {};
    (state.tasks || []).forEach(function (t) { if (t && t.id) tasksById[String(t.id)] = t; });
    var offersById = {};
    (state.offers || []).forEach(function (o) { if (o && o.id) offersById[String(o.id)] = o; });
    var patients = state.continuationRoster.map(function (p) {
      var name = String(p.name || '').trim();
      var house = String(p.house || '').trim();
      var entryDate = String(p.entryDate || '').trim();
      var key = CL.buildKey(name, house, entryDate);
      var row = byKey[key] || {};
      var months = CL.monthsSince(entryDate, todayISO);
      var ref = CL.patientRef(p);
      var subjectId = CL.subjectId(ref);
      var ms = ref ? CL.milestones(entryDate) : null;
      if (ms) ms.forEach(function (m) { m.id = CL.milestoneTaskId(ref, entryDate, m.n); });
      var vm = {
        key: key, name: name, phone: CL.normalizePhone(p.phone) || String(p.phone || '').trim(),
        house: house, entryDate: entryDate,
        dashboardPatientId: String(p.dashboardPatientId || ''), dashboardPersonId: String(p.dashboardPersonId || ''),
        months: months, bucket: CL.bucketOf(months),
        meetingDate: row.meetingDate || '',
        outcome: CL.isValidOutcome(row.outcome) ? row.outcome : '',
        note: row.note || '',
        crmStatus: CL.isCrmStatus(row.crmStatus) ? row.crmStatus : 'not_contacted',
        assignee: row.assignee || '',
        offerRequestId: row.offerRequestId || '',
        // the workflow row's explicit link first, else a quote created FOR this roster patient (attachedType 'roster')
        offer: (row.offerRequestId ? (offersById[String(row.offerRequestId)] || null) : null) || (ref ? ((state.offers || []).filter(function (o) { return o && o.attachedType === 'roster' && String(o.attachedId) === ref; })[0] || null) : null),
        ref: ref, subjectId: subjectId,
        milestones: (ref && !ms) ? null : (ms || null),
        tasksById: tasksById,
        link: CL.linkPatient(p, state.clients, state.leads),
        summary: (CA && subjectId && (state.tasks || state.activity)) ? CA.summarize(state.tasks || [], state.activity || [], { clientId: subjectId }, todayISO) : null
      };
      continuationVM[key] = vm;
      return vm;
    });

    var target = state.continuationSubjectId;
    // Tasks use cont:<ref>; legacy meeting rows already carry the workflow key.
    // No fallback by name: two people may share a name, and a departed patient's task may remain open.
    if (target) patients = patients.filter(function (p) { return p.subjectId === target || p.key === target; });
    else if (q) patients = patients.filter(function (p) { return p.name.toLowerCase().indexOf(q) !== -1; });
    var focusHtml = target ? '<div class="panel continuation-focus"><span>' +
      (patients.length ? 'מציג את המטופל/ת של המשימה' : 'המטופל/ת של המשימה לא נמצא/ת ברשימת המאושפזים הנוכחית — יש לבדוק לפני טיפול במשימה') +
      '</span> <button type="button" class="link-btn" data-caction="clear-focus">לכל המאושפזים</button></div>' : '';

    if (!patients.length) {
      listEl.innerHTML = focusHtml || '<div class="panel"><p style="color:#888;padding:20px">אין מטופלים מאושפזים להצגה</p></div>';
      return;
    }

    var groups = {};
    var houseOrder = [];
    patients.forEach(function (p) {
      if (!groups[p.house]) { groups[p.house] = []; houseOrder.push(p.house); }
      groups[p.house].push(p);
    });
    houseOrder.sort(function (a, b) {
      return continuationHouseLabel(a).localeCompare(continuationHouseLabel(b), 'he');
    });

    listEl.innerHTML = focusHtml;
    if (state.continuationRowsError) {
      var warn = document.createElement('div');
      warn.className = 'panel data-unavailable';
      warn.setAttribute('role', 'alert');
      warn.textContent = '⚠️ סטטוסי מסלול ההמשך לא זמינים כרגע — הסטטוס המוצג אינו מעיד שלא נוצר קשר. רעננו בעוד רגע.';
      listEl.appendChild(warn);
    }
    houseOrder.forEach(function (house) {
      listEl.appendChild(continuationSection(house, groups[house], editor));
    });
  }

  // Persist one workflow row (optimistic + rollback). outcomeDate is stamped
  // server-relative today whenever an outcome is set.
  function saveContinuationRow(key, patch) {
    var vm = continuationVM[key];
    if (!vm) return;
    var outcome = CONTINUATION_OUTCOME_LABELS[patch.outcome] !== undefined ? patch.outcome : '';
    var CL = window.ContinuationLogic;
    var crmStatus = CL && CL.isCrmStatus(patch.crmStatus) ? patch.crmStatus : (vm.crmStatus || 'not_contacted');
    // a patient moved to outpatient is «converted» unless another terminal status was chosen explicitly
    if (outcome === 'to_outpatient' && !(CL && CL.isTerminalStatus(crmStatus))) crmStatus = 'converted';
    var row = {
      key: key,
      name: vm.name, house: vm.house, entryDate: vm.entryDate,
      meetingDate: patch.meetingDate || '',
      outcome: outcome,
      outcomeDate: outcome ? today() : '',
      note: patch.note || '',
      crmStatus: crmStatus,
      assignee: patch.assignee !== undefined ? patch.assignee : (vm.assignee || CONTINUATION_DEFAULT_ASSIGNEE),
      offerRequestId: patch.offerRequestId !== undefined ? patch.offerRequestId : (vm.offerRequestId || ''),
      patientRef: vm.ref || '',
      phone: vm.phone && /^0\d{9}$/.test(vm.phone) ? vm.phone : ''
    };
    var prevRows = state.continuationRows.slice();
    upsertContinuationLocal(row);
    renderContinuation();
    var wasTerminal = CL && CL.isTerminalStatus(vm.crmStatus), nowTerminal = CL && CL.isTerminalStatus(crmStatus);
    return persistContinuationRow(row)
      .then(function () {
        toast('נשמר');
        // a terminal status closes the open milestone tasks server-side; refresh them
        if (nowTerminal && !wasTerminal) return continuationSync().then(crmReload).catch(function () {});
      })
      .catch(function (err) {
        state.continuationRows = prevRows;
        renderContinuation();
        toast('שמירה נכשלה: ' + err.message, true);
      });
  }

  // to_outpatient: create a lead through the EXACT manual add-lead path (so the
  // duplicate-phone soft warning + _writeAll semantics apply), then — only if the
  // lead was actually created — save the outcome row.
  function continuationCreateLead(vm, meetingDate, done) {
    var phone = normalizePhone(vm.phone || '');
    var CL = (typeof window !== 'undefined' && window.ContinuationLogic) || null;
    // Map the dashboard houseId to the outpatient house_of_origin key. An
    // unmapped id (e.g. 'sde') → house_of_origin '' and the raw id kept in the
    // note so the provenance isn't lost.
    var origin = CL ? CL.houseToOrigin(vm.house) : '';
    var note = 'מקור: מסלול המשך | פגישה: ' + (meetingDate || '—');
    if (!origin && vm.house) note += ' | בית: ' + vm.house;
    var lead = {
      id: uid(), name: vm.name, phone: phone,
      serviceType: '', location: '',
      note: note,
      stage: 'new', sessionsPerWeek: '', pricePerSession: '',
      startDate: '', created: today(), introDateTime: '',
      paymentStatus: '', paymentDate: '', nextBillingDate: '',
      house_of_origin: origin,
      source: 'מסלול המשך',
      assignedTo: '',
      dashboardPatientId: vm.dashboardPatientId || '', dashboardPersonId: vm.dashboardPersonId || ''
    };
    function doAdd() {
      state.leads.push(lead);
      persist()
        .then(function () { toast('נוצר ליד חדש'); done(true); })
        .catch(function (err) {
          state.leads = state.leads.filter(function (l) { return l.id !== lead.id; });
          toast('יצירת הליד נכשלה: ' + err.message, true);
          done(false);
        });
    }
    var existing = phone ? state.leads.find(function (l) {
      if (!l || l.stage === 'removed') return false;
      return normalizePhone(l.phone || '') === phone;
    }) : null;
    if (existing) openDuplicateLeadModal(existing, doAdd);
    else doAdd();
  }

  var pendingContinuationLead = null;
  function openContinuationToOutpatientModal(vm, meetingDate, note) {
    pendingContinuationLead = { key: vm.key, meetingDate: meetingDate, note: note };
    var nameEl = $('#continuationToOutpatientName');
    if (nameEl) nameEl.textContent = vm.name || '';
    var m = $('#continuationToOutpatientModal');
    if (m) m.hidden = false;
  }
  function closeContinuationToOutpatientModal() {
    var m = $('#continuationToOutpatientModal');
    if (m) m.hidden = true;
    pendingContinuationLead = null;
  }

  // POST /api/continuation-sync: open / move / close the milestone tasks from the roster the server holds.
  function continuationSync() {
    return apiFetch('/api/continuation-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (!r.ok || d.ok !== true) throw new Error(d.error || ('HTTP ' + r.status));
          return d;
        });
      });
  }
  function handleContinuationListClick(e) {
    var act = e.target.closest ? e.target.closest('[data-caction]') : null;
    if (!act) return;
    if (act.getAttribute('data-caction') === 'clear-focus') {
      state.continuationSubjectId = '';
      renderContinuation();
      return;
    }
    var rowEl = e.target.closest('.continuation-row');
    if (!rowEl) return;
    var key = rowEl.getAttribute('data-key');
    var vm = continuationVM[key];
    if (!vm) return;
    var what = act.getAttribute('data-caction');
    if (what === 'open-client') { dashOpenInTab({ tab: 'clients', name: vm.name }); return; }
    if (what === 'open-lead') { var l = state.leads.find(function (x) { return String(x.id) === vm.link.leadId; }); if (l) openLeadModal(l); return; }
    if (what === 'open-offer') { setView('packages'); return; }
    if (what !== 'save') return;
    if (state.role !== 'editor') return;
    var mEl = rowEl.querySelector('[data-cfield="meetingDate"]');
    var oEl = rowEl.querySelector('[data-cfield="outcome"]');
    var nEl = rowEl.querySelector('[data-cfield="note"]');
    var sEl = rowEl.querySelector('[data-cfield="crmStatus"]');
    var aEl = rowEl.querySelector('[data-cfield="assignee"]');
    var offEl = rowEl.querySelector('[data-cfield="offerRequestId"]');
    var patch = {
      meetingDate: mEl ? mEl.value : '',
      outcome: oEl ? oEl.value : '',
      note: nEl ? nEl.value : '',
      crmStatus: sEl ? sEl.value : undefined,
      assignee: aEl ? aEl.value : undefined,
      offerRequestId: offEl ? offEl.value : undefined
    };
    // Transition INTO to_outpatient: confirm + create the lead first.
    if (patch.outcome === 'to_outpatient' && vm.outcome !== 'to_outpatient') {
      openContinuationToOutpatientModal(vm, patch.meetingDate, patch.note);
      return;
    }
    busyRun(act, function () { return saveContinuationRow(key, patch); });
  }

  // --- Session correct / add-missing modal -----------------------------------
  function populateSessionDropdowns() {
    var tSel = $('#sessionTherapist');
    if (tSel && !tSel.dataset.filled) {
      var names = [];
      var TPay = window.TherapistPay;
      if (TPay) {
        names = Object.keys(TPay.FLAT_RATES || {}).concat(Object.keys(TPay.PSYCHIATRIST_RATES || {}));
      }
      names.sort(function (a, b) { return a.localeCompare(b, 'he'); });
      tSel.innerHTML = names.map(function (n) {
        return '<option value="' + escapeHtml(n) + '">' + escapeHtml(n) + '</option>';
      }).join('');
      tSel.dataset.filled = '1';
    }
    var cSel = $('#sessionClinicalType');
    if (cSel && !cSel.dataset.filled) {
      var types = [];
      var TMap = window.TreatmentMap;
      if (TMap && TMap.CLINICAL_TO_BILLING) types = Object.keys(TMap.CLINICAL_TO_BILLING);
      cSel.innerHTML = types.map(function (n) {
        return '<option value="' + escapeHtml(n) + '">' + escapeHtml(n) + '</option>';
      }).join('');
      cSel.dataset.filled = '1';
    }
  }

  function updateSessionFreqVisibility() {
    var cSel = $('#sessionClinicalType');
    var wrap = $('#sessionFreqWrap');
    if (!cSel || !wrap) return;
    var TMap = window.TreatmentMap;
    var billing = TMap && TMap.CLINICAL_TO_BILLING ? TMap.CLINICAL_TO_BILLING[cSel.value] : '';
    var isDay = TMap && TMap.isDayCenterBilling ? TMap.isDayCenterBilling(billing) : false;
    wrap.hidden = !isDay;
  }

  // Make sure `value` is selectable (textContent / value only — never markup).
  function sessionSelectEnsure(sel, value) {
    var v = String(value == null ? '' : value);
    if (!sel || !v) return;
    for (var i = 0; i < sel.options.length; i++) { if (sel.options[i].value === v) return; }
    var o = document.createElement('option');
    o.value = v; o.textContent = v;
    sel.appendChild(o);
  }

  // sessionId === null -> add a missing session (server appends a new row).
  // sessionId set       -> correct an existing one (server upserts, recomputes).
  function openSessionModal(prefill) {
    var form = $('#sessionForm');
    if (!form) return;
    populateSessionDropdowns();
    form.reset();
    prefill = prefill || {};
    form.dataset.sessionId = prefill.sessionId || '';
    form.dataset.treatmentId = prefill.treatmentId || '';
    var isCorrect = !!prefill.sessionId;
    $('#sessionModalTitle').textContent = isCorrect ? 'תיקון סשן' : 'הוספת סשן חסר';
    $('#sessionModalSub').textContent = isCorrect
      ? 'התיקון מריץ מחדש את חישוב התשלום והקרדיט'
      : 'יירשם כסשן חדש; תשלום וקרדיט יחושבו לפי הכללים';
    // A correction keeps the session's OWN recorded therapist / type even when the name is not in
    // the built-in list (the list predates the TherapistRates roster): without this the select
    // stayed empty and «תקן» could not be saved for such a row. The server still validates both.
    sessionSelectEnsure(form.therapist, prefill.therapist);
    sessionSelectEnsure(form.clinicalTreatmentType, prefill.clinicalTreatmentType);
    if (prefill.therapist) form.therapist.value = prefill.therapist;
    if (prefill.clinicalTreatmentType) form.clinicalTreatmentType.value = prefill.clinicalTreatmentType;
    form.date.value = fmtDate(prefill.date) || today();
    if (prefill.outcome) form.outcome.value = prefill.outcome;
    form.patientName.value = prefill.patientName || '';
    form.phone.value = prefill.phone || '';
    updateSessionFreqVisibility();
    $('#sessionModal').hidden = false;
  }
  function closeSessionModal() {
    var m = $('#sessionModal');
    if (m) m.hidden = true;
  }

  function handlePayoutListClick(e) {
    var toggle = e.target.closest('[data-action="payout-toggle"]');
    if (toggle) {
      var key = toggle.getAttribute('data-key') || '';
      state.payoutExpanded[key] = !state.payoutExpanded[key];
      renderPayouts();
      return;
    }
    var correct = e.target.closest('[data-action="payout-correct"]');
    if (correct) {
      var raw = correct.getAttribute('data-session') || '{}';
      var data = {};
      try { data = JSON.parse(raw); } catch (_) {}
      openSessionModal(data);
      return;
    }
    var forward = e.target.closest('[data-action="payout-forward"]');
    if (forward) {
      var therapist = forward.getAttribute('data-therapist') || '';
      markTherapistForwarded(therapist, forward);
    }
  }

  function markTherapistForwarded(therapist, btn) {
    if (!therapist) return;
    var month = state.payoutMonth || currentMonthStr();
    if (!window.confirm('לסמן את ' + therapist + ' לחודש ' + month + ' כהועבר לחשבת שכר?\nהסשנים יוסרו מהתצוגה ולא יופיעו שוב.')) return;
    busyStart(btn);
    apiPostAction('markForwarded', { therapist: therapist, month: month })
      .then(function (r) {
        toast('הועבר: ' + (r.forwarded || 0) + ' סשנים');
        reloadSessionLog();
      })
      .catch(function (err) {
        toast('שגיאה: ' + err.message, true);
        busyEnd(btn);
      });
  }

  // Build a UTF-8-BOM CSV (so Excel renders Hebrew correctly) and download it.
  function exportPayoutCsv() {
    var PE = window.PayoutExport;
    if (!PE || !lastPayoutSummary) { toast('אין נתונים לייצוא', true); return; }
    var csv = PE.buildPayoutCsv(lastPayoutSummary);
    var BOM = '﻿';   // so Excel detects UTF-8 and renders Hebrew correctly
    var blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'payout-' + (lastPayoutSummary.month || state.payoutMonth || '') + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // Submit the correct / add-missing form. Both routes POST correctSessionOutcome
  // (the internal dashboard path into the recordSessionOutcome rules engine): a
  // new sessionId appends; an existing one upserts and recomputes pay + credit.
  // No amount field — the server prices it from the rules.
  function submitSessionForm(e) {
    e.preventDefault();
    var submit = $('#sessionSubmit');
    if (busyIs(submit)) return;
    var form = e.target;
    var fd = new FormData(form);
    var therapist = (fd.get('therapist') || '').toString().trim();
    var clinical = (fd.get('clinicalTreatmentType') || '').toString().trim();
    var date = (fd.get('date') || '').toString().trim();
    var outcome = (fd.get('outcome') || '').toString().trim();
    if (!therapist) { toast('יש לבחור מטפל', true); return; }
    if (!clinical) { toast('יש לבחור סוג טיפול', true); return; }
    if (!date) { toast('יש להזין תאריך', true); return; }
    if (!outcome) { toast('יש לבחור תוצאה', true); return; }

    var existingId = (form.dataset.sessionId || '').trim();
    var treatmentId = (form.dataset.treatmentId || '').trim();
    // Never correct one arbitrary attendee using a shared group sessionId.
    if (clinical === 'קבוצה' && !treatmentId) {
      toast(existingId ? 'טיפול קבוצתי ישן ללא מזהה משתתף — נדרש בירור לפני תיקון' :
        'טיפול קבוצתי חדש יש לקבוע דרך שיבוץ המטפלים', true);
      return;
    }
    var payload = {
      action: 'correctSessionOutcome',
      sessionId: existingId || uid(),
      treatmentId: treatmentId,
      therapist: therapist,
      clinicalTreatmentType: clinical,
      date: date,
      outcome: outcome,
      patientName: (fd.get('patientName') || '').toString().trim(),
      phone: (fd.get('phone') || '').toString().trim()
    };
    var freq = (fd.get('freqPerWeek') || '').toString().trim();
    if (freq) payload.freqPerWeek = toNum(freq);

    busyStart(submit);
    apiPostAction('correctSessionOutcome', payload)
      .then(function () {
        toast(existingId ? 'הסשן תוקן' : 'הסשן נוסף');
        closeSessionModal();
        reloadSessionLog();
      })
      .catch(function (err) { toast('שגיאה: ' + err.message, true); })
      .finally(function () { busyEnd(submit); });
  }

  // ---- Leads kanban
  function renderLeads() {
    var kanban = $('#kanban');
    kanban.innerHTML = '';
    var q = state.leadSearch.trim().toLowerCase();
    var filtered = state.leads.filter(function (l) {
      if (l.stage === 'not_relevant') return false;
      if (q && l.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    STAGES.forEach(function (stage) {
      var col = document.createElement('div');
      col.className = 'col';
      var colLeads = filtered.filter(function (l) { return l.stage === stage.id; });
      col.innerHTML =
        '<div class="col-head"><div class="col-title">' + stage.he + '</div>' +
        '<div class="col-count">' + colLeads.length + '</div></div>' +
        '<div class="col-body"></div>';
      var body = $('.col-body', col);
      colLeads.forEach(function (l) { body.appendChild(leadCard(l, stage)); });
      kanban.appendChild(col);
    });
  }

  // ===== CRM tasks / activity / contact history (OP-CRM-3B) =================
  // Server-owned data (Tasks + Activity sheets, Code.gs). Every write carries a
  // browser-minted submissionId so a retry after a lost response never creates
  // twice; the actor is always the session user (proxy-injected).
  async function apiGetTasks() {
    var r = await apiFetch('/api/sheets?action=getTasks', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return Array.isArray(data.tasks) ? data.tasks : [];
  }
  async function apiGetActivity() {
    var r = await apiFetch('/api/sheets?action=getActivity', { cache: 'no-store' });
    var data = await r.json().catch(function () { return {}; });
    if (!r.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + r.status));
    return Array.isArray(data.events) ? data.events : [];
  }
  function crmReload() {
    return Promise.all([
      apiGetTasks().catch(function () { return state.tasks; }),
      apiGetActivity().catch(function () { return state.activity; }),
      offersReload()
    ]).then(function (res) { state.tasks = res[0]; state.activity = res[1]; render(); });
  }
  var CRM_ERROR_HE = {
    bad_submission_id: 'מזהה שליחה לא תקין', missing_subject: 'חסר ליד/מטופל', missing_title: 'חסר כותרת', bad_due: 'תאריך לא תקין',
    bad_assignee: 'אחראי/ת לא מוכר/ת', bad_kind: 'סוג לא תקין', forbidden_money_task: 'משימת גבייה אינה זמינה למשתמש תפעולי',
    not_found: 'המשימה לא נמצאה', not_open: 'המשימה כבר נסגרה', missing_reason: 'נדרשת סיבה (לפחות 2 תווים)',
    missing_next_explanation: 'אין המשך? נדרש הסבר קצר', bad_outcome: 'יש לבחור תוצאה', bad_channel: 'ערוץ לא תקין',
    missing_next: 'יש לבחור מה הצעד הבא', busy: 'המערכת עסוקה — נסו שוב', forbidden_money_action: 'פעולה כספית אינה זמינה',
    bad_direction: 'סוג התיעוד אינו תקין', bad_occurred_at: 'תאריך השיחה אינו תקין', bad_event_id: 'התיעוד אינו תקין — רענני את הדף',
    forbidden_user: 'ביטול תיעוד — לורד בלבד', contact_void_vered_only: 'ביטול תיעוד — לורד בלבד',
    void_not_confirmed: 'הביטול לא אושר על ידי השרת — רענני', recovery_pending: 'המערכת בשחזור — נסו שוב מאוחר יותר'
  };
  function crmErr(err) { var c = err && err.message ? String(err.message) : String(err || ''); return CRM_ERROR_HE[c] || c; }
  function crmSubjectOf(el) {
    var host = el.closest('[data-crm-lead],[data-crm-client]');
    if (!host) return null;
    return { leadId: host.getAttribute('data-crm-lead') || '', clientId: host.getAttribute('data-crm-client') || '', name: host.getAttribute('data-crm-name') || '' };
  }
  function crmSubjectFor(kind, row) {
    // a client carries its lead-era history (fromLead) along
    return kind === 'lead' ? { leadId: row.id, clientId: '' } : { leadId: row.fromLead || '', clientId: row.id };
  }
  // Offer CRM status → Hebrew (render time only; keys from the server's crmStatus)
  var OFFER_STATUS_HE = { draft: 'טיוטה', ready_to_send: 'מוכנה לשליחה', sent: 'נשלחה', awaiting_decision: 'ממתינה להחלטה', approved: 'אושרה', rejected: 'נדחתה', expired: 'פג תוקף' };
  function offerStatusHe(k) { return OFFER_STATUS_HE[k] || String(k || ''); }
  function offersFor(subj) {
    if (!Array.isArray(state.offers) || !subj) return [];
    return state.offers.filter(function (o) {
      return (subj.clientId && o.attachedType === 'client' && String(o.attachedId) === String(subj.clientId)) ||
        (subj.leadId && o.attachedType === 'lead' && String(o.attachedId) === String(subj.leadId));
    });
  }
  // גלית: CHANGELOG-add-user-galit.md (mirrors lib/users.js ASSIGNEE_USERS).
  function crmAssigneeOptions(selected) {
    // דנה left (CHANGELOG-retire-user-dana.md): kept only where the record already names her, never offered.
    var names = ['ורד', 'אורן', 'גלית', 'אוסנת', 'סנדרה'];
    if (selected === 'דנה') names.push(selected);
    return names.filter(function (n) { return assigneeOffered(n, selected); })
      .map(function (n) { return '<option value="' + n + '"' + (n === selected ? ' selected' : '') + '>' + n + '</option>'; }).join('');
  }
  /* Who sees «ביטול תיעוד» (display only — the Node proxy and Apps Script both enforce it:
   * lib/users.js CONTACT_VOID_USERS / Code.gs CONTACT_VOID_USERS). */
  var CONTACT_VOID_USERS = ['ורד', 'סנדרה'];
  // «💰 הצעת מחיר» on a client card: the lib/users.js pricing names (display rule; the server decides).
  var OFFER_FORM_USERS = ['ורד', 'סנדרה'];
  function crmCanVoid() { return state.role === 'editor' && CONTACT_VOID_USERS.indexOf(state.user) >= 0; }
  function crmStateWord(st) { return st === 'late' ? 'באיחור' : st === 'today' || st === 'undated' ? 'להיום' : 'ממתין'; } // no date = today's work
  // a task with no date is today's work: it wears the «היום» colour, not the grey «ללא תאריך»
  function crmChip(st, text) { return '<span class="md-chip st-' + escapeHtml(st === 'undated' ? 'today' : st) + '">' + escapeHtml(text) + '</span>'; }
  function crmDirChip(dir) {
    var CA = window.CrmActivity;
    return '<span class="md-chip crm-dir crm-dir-' + escapeHtml(dir) + '">' + escapeHtml(CA.directionLabel(dir)) + '</span>';
  }
  function crmTaskWhen(t) {
    var CA = window.CrmActivity;
    return t && t.dueDate ? CA.fmtDate(t.dueDate) + (t.dueTime ? ' ' + t.dueTime : '') : 'ללא תאריך — לטיפול היום';
  }
  /* A follow-up saved without a summary carries the outcome as its reason — the same words as its
   * title («לחזור — <outcome>»). Shown once. */
  function crmExtraReason(title, reason) { return reason && String(title || '').indexOf(reason) < 0 ? reason : ''; }
  function crmTaskById(id) {
    return (Array.isArray(state.tasks) ? state.tasks : []).filter(function (t) { return t && String(t.id) === String(id); })[0] || null;
  }
  /* A call is closed only through the contact record («תיעוד שיחה»), never by a bare «סיום». */
  function crmIsCallKind(kind) { return kind === 'call' || kind === 'collection'; }
  /* The task buttons, the same wherever a task is drawn (card, «היום»): a call → «תיעוד שיחה»;
   * any other kind → «סיום» (+ «תיעוד שיחה», which also closes it); then «שינוי מועד». */
  function crmTaskButtons(taskId, kind, withMore) {
    var id = escapeHtml(taskId);
    var contact = '<button type="button" class="btn btn-sm' + (crmIsCallKind(kind) ? ' btn-primary' : '') + '" data-crm="contact" data-task-id="' + id + '" title="תיעוד שיחה שסוגר את המשימה">תיעוד שיחה</button>';
    return (crmIsCallKind(kind) ? contact : '<button type="button" class="btn btn-sm btn-primary" data-crm="complete" data-task-id="' + id + '">סיום</button>' + contact) +
      '<button type="button" class="btn btn-sm" data-crm="defer" data-task-id="' + id + '">שינוי מועד</button>' +
      (withMore ? '<button type="button" class="btn btn-sm" data-crm="more" data-task-id="' + id + '" title="שיוך מחדש / ביטול המשימה">עוד…</button>' : '');
  }
  /* The activity block every lead / client card carries — the Dashboard CRM card, in this app's
   * card (CHANGELOG-crm-dashboard-parity.md): «מה הלאה» (what · when · who), «שיחות אחרונות»
   * (kind chip, «ביטול תיעוד» for ורד), the open tasks with their actions, the two entry buttons
   * and the full history. Null data = «המידע אינו זמין», never an empty list. */
  function crmBlockHtml(kind, row) {
    var CA = window.CrmActivity;
    if (!CA) return '';
    var subj = crmSubjectFor(kind, row);
    var attrs = ' data-crm-lead="' + escapeHtml(subj.leadId) + '" data-crm-client="' + escapeHtml(subj.clientId) + '" data-crm-name="' + escapeHtml(row.name || '') + '"';
    if (state.tasks === null && state.activity === null) {
      return '<div class="crm-block"' + attrs + '><div class="crm-na">פעילות: המידע אינו זמין</div></div>';
    }
    var tasks = state.tasks || [], events = state.activity || [];
    var sum = CA.summarize(tasks, events, subj, today());
    var editor = state.role === 'editor';
    var html = '<div class="crm-block"' + attrs + '>';
    // «מה הלאה»: every open follow-up as WHAT · WHEN · WHO, most urgent first
    var steps = CA.nextSteps(subj, tasks, today());
    if (steps.length) {
      var worst = steps[0].state === 'late' ? 'late' : steps[0].state === 'today' || steps[0].state === 'undated' ? 'today' : 'wait';
      html += '<div class="next-steps ' + worst + '" role="status"><div class="next-steps-h">⏰ מה הלאה</div><ul>' + steps.map(function (x) {
        return '<li data-next-step="' + escapeHtml(x.id) + '"><strong>' + escapeHtml(x.title) + '</strong> — ' + crmChip(x.state, x.rel) + (x.when ? ' ' + escapeHtml(x.when) : '') +
          (x.assignee ? ' · אחראי/ת: ' + escapeHtml(x.assignee) : '') + (crmExtraReason(x.title, x.reason) ? '<br><span class="sub">' + escapeHtml(x.reason) + '</span>' : '') + '</li>';
      }).join('') + '</ul></div>';
    }
    // «שיחות אחרונות»: the last documented contacts with their kind; a voided record is left out
    var rc = CA.recentContacts(events, subj, 3);
    html += '<div class="crm-sec-title">שיחות אחרונות</div>';
    if (!rc.total) html += '<div class="crm-na">אין שיחות מתועדות עדיין.</div>';
    else {
      var canVoid = crmCanVoid();
      html += '<ul class="crm-timeline crm-recent">' + rc.items.map(function (x) {
        var next = x.nextTaskId ? tasks.filter(function (t) { return t && String(t.id) === x.nextTaskId && (t.status === 'open' || t.status === 'deferred'); })[0] : null;
        return '<li data-contact-event="' + escapeHtml(x.eventId) + '"><div class="t">' + escapeHtml(x.when) + (x.actorName ? ' · ' + escapeHtml(x.actorName) : '') + ' · ' + crmDirChip(x.direction) +
          (canVoid && CA.CONTACT_EVENT_ID_RE.test(x.eventId) ? ' <button type="button" class="btn btn-sm btn-ghost crm-void-btn" data-crm="void" data-event-id="' + escapeHtml(x.eventId) + '">ביטול תיעוד</button>' : '') + '</div>' +
          '<div>' + escapeHtml(x.text) + '</div>' +
          (next ? '<div class="sub">המשך: ' + escapeHtml(next.title) + ' · ' + escapeHtml(crmTaskWhen(next)) + (next.assignee ? ' · ' + escapeHtml(next.assignee) : '') + '</div>' : '') + '</li>';
      }).join('') + '</ul>' +
        (rc.total > rc.items.length ? '<div class="crm-na">מוצגות ' + rc.items.length + ' האחרונות מתוך ' + rc.total + ' — כל השיחות ב«היסטוריה» למטה.</div>' : '');
    }
    var offers = offersFor(subj);
    if (offers.length) {
      html += '<div class="crm-line"><span class="crm-k">הצעת מחיר</span><span>' + offers.slice(0, 3).map(function (o) {
        return '<button type="button" class="link-btn" data-offer-open="' + escapeHtml(o.id) + '">' + escapeHtml(offerStatusHe(o.crmStatus)) + '</button>' +
          (o.followUpDate ? ' · מעקב ' + escapeHtml(displayDate(o.followUpDate)) : '') + (o.validUntil ? ' · בתוקף עד ' + escapeHtml(displayDate(o.validUntil)) : '') + (o.assignee ? ' · ' + escapeHtml(o.assignee) : '');
      }).join('<br>') + '</span></div>';
    }
    if (sum.openTasks.length) {
      html += '<div class="crm-sec-title">משימות פתוחות</div><div class="crm-tasks">' + sum.openTasks.map(function (t) {
        return '<div class="crm-task" data-task-id="' + escapeHtml(t.id) + '">' +
          crmChip(t.state, crmStateWord(t.state)) +
          '<span class="crm-task-title"><b>' + escapeHtml(t.title) + '</b><br><span class="sub">' + escapeHtml(t.kindHe) + (t.source === 'contact' ? ' · נקבע בשיחה' : '') + ' · ' + escapeHtml(t.assignee || '—') + ' · ' + escapeHtml(crmTaskWhen(t)) + (crmExtraReason(t.title, t.reason) ? ' · ' + escapeHtml(t.reason) : '') + '</span></span>' +
          (editor ? '<span class="crm-task-actions">' + crmTaskButtons(t.id, t.kind, true) + '</span>' : '') +
        '</div>';
      }).join('') + '</div>';
    }
    if (editor) {
      html += '<div class="crm-actions"><button type="button" class="btn btn-sm btn-primary" data-crm="contact">📞 תיעוד שיחה</button>' +
        '<button type="button" class="btn btn-sm" data-crm="task">➕ משימה חדשה</button></div>';
    }
    html += '<details class="crm-history"><summary>היסטוריה (' + sum.timeline.length + ')</summary>' +
      (sum.timeline.length ? '<ul class="crm-timeline">' + sum.timeline.slice(0, 50).map(function (e) {
        return '<li' + (e.voided ? ' class="voided"' : '') + '><div class="t">' + escapeHtml(e.when) + ' · ' + escapeHtml(e.who || '—') + ' · ' + escapeHtml(e.kindHe) +
          (e.direction ? ' · ' + crmDirChip(e.direction) : '') + (e.voided ? ' ' + crmChip('late', 'בוטל') : '') + '</div><div>' + escapeHtml(e.summary) + '</div>' +
          (e.nextAction && !e.voided ? '<div class="sub">הבא: ' + escapeHtml(e.nextAction) + (e.nextDate ? ' (' + escapeHtml(e.nextDate) + ')' : '') + '</div>' : '') + '</li>';
      }).join('') + '</ul>' : '<div class="sub">אין רישומים</div>') + '</details>';
    html += '</div>';
    return html;
  }
  // ---- modals
  var crmPending = null; // { subject, taskId } | { taskId, task } | { eventId }
  /* A form's values by field name (a radio group gives its checked value, '' when none is). */
  function crmFormValues(f) {
    var v = {};
    Array.prototype.forEach.call(f.elements, function (el) {
      if (!el.name) return;
      if (el.type === 'radio') { if (el.checked) v[el.name] = el.value; else if (!(el.name in v)) v[el.name] = ''; }
      else v[el.name] = el.value;
    });
    return v;
  }
  /* Field errors under their fields (textContent only); `formMsg` goes to the form's own line. */
  function crmShowErrors(f, errs, formMsg) {
    $$('[data-err]', f).forEach(function (el) {
      var k = el.getAttribute('data-err');
      el.textContent = k === '_form' ? (formMsg || '') : ((errs && errs[k]) || '');
    });
  }
  function crmHasErrors(errs) { return Object.keys(errs || {}).length > 0; }
  function crmRadios(name, list, checked) {
    return list.map(function (o) {
      return '<label class="crm-radio"><input type="radio" name="' + name + '" value="' + escapeHtml(o.id) + '"' + (o.id === checked ? ' checked' : '') + '> ' + escapeHtml(o.he) + '</label>';
    }).join('');
  }
  /* The panel's wording per kind, and the outcome list a kind offers. Switching the kind keeps
   * everything typed; an outcome the new kind does not offer is cleared. */
  function crmApplyDirection(f) {
    var CA = window.CrmActivity, v = crmFormValues(f);
    var dir = v.direction === 'out' || v.direction === 'in' ? v.direction : 'note';
    $$('[data-dir-text]', f).forEach(function (el) { var t = CA.DIR_TEXT[el.getAttribute('data-dir-text')]; if (t) el.textContent = t[dir]; });
    var sel = f.elements.outcome, keep = sel.value;
    sel.innerHTML = '<option value="">בחרי…</option>' + CA.outcomesFor(v.direction).map(function (o) {
      return '<option value="' + o.id + '"' + (o.id === keep ? ' selected' : '') + '>' + escapeHtml(o.he) + '</option>';
    }).join('');
  }
  /* «קשר הבא»: show the fields of the picked choice and the ACTUAL date it means. */
  function crmRefreshNext(f) {
    var CA = window.CrmActivity, v = crmFormValues(f);
    var plan = v.next ? CA.contactNextPlan(v, today()) : null;
    $$('[data-next-for]', f).forEach(function (el) {
      var k = el.getAttribute('data-next-for');
      el.hidden = !(k === v.next || (k === 'task' && v.next && v.next !== 'none'));
    });
    var req = $('[data-none-req]', f); if (req) req.hidden = v.outcome === CA.NO_FOLLOW_UP_OUTCOME; // that outcome needs no typed explanation
    var p = $('#contactNextPreview'); if (p) p.textContent = plan ? plan.text : (v.next ? 'השלימי את הפרטים' : 'בחרי מועד — התאריך בפועל יוצג כאן.');
  }
  function onContactFormChange(e) {
    var f = $('#contactForm'), CA = window.CrmActivity; if (!f || !CA) return;
    var name = e && e.target ? e.target.name : '';
    if (name === 'direction') crmApplyDirection(f);
    // «התקיימה שיחה — לא נדרש המשך» is itself the answer to «קשר הבא»
    if (name === 'outcome' && e.target.value === CA.NO_FOLLOW_UP_OUTCOME) {
      var none = $('[name="next"][value="none"]', f); if (none) none.checked = true;
    }
    crmRefreshNext(f);
  }
  function openContactModal(subject, taskId) {
    var CA = window.CrmActivity; if (!CA) return;
    var task = taskId ? crmTaskById(taskId) : null;
    crmPending = { subject: subject, taskId: taskId || '' };
    var f = $('#contactForm'); if (!f) return;
    f.reset();
    // A fresh opening is a NEW submission: drop any idempotency key left by an
    // earlier attempt (e.g. a save that timed out but was written). Reusing it
    // for another patient would make the server answer «replayed» and silently
    // keep that patient's record unsaved. form.reset() does not clear dataset.
    delete f.dataset.sid;
    crmShowErrors(f, {}, '');
    $('#contactModalName').textContent = subject.name || '';
    // The kind is chosen by the user; only a TASK (a contact we planned to make) opens as «שיחה יוצאת».
    $('#contactDirections').innerHTML = crmRadios('direction', CA.DIRECTIONS, taskId ? 'out' : '');
    $('#contactNextChoices').innerHTML = crmRadios('next', CA.NEXT_CHOICES, '');
    $('#contactChannel').innerHTML = CA.CHANNELS.map(function (c) { return '<option value="' + c.id + '"' + (c.id === 'phone' ? ' selected' : '') + '>' + escapeHtml(c.he) + '</option>'; }).join('');
    $('#contactNextAssignee').innerHTML = crmAssigneeOptions(task && task.assignee ? task.assignee : state.user);
    // Who to reach (lead cards): the patient's phone and the contact person — and «עם מי» starts
    // with the contact person's name, as in the Dashboard. textContent only.
    var cLead = subject.leadId && !subject.clientId ? state.leads.filter(function (x) { return x && String(x.id) === String(subject.leadId); })[0] : null;
    var people = $('#contactPeople');
    if (people) {
      var bits = cLead ? [cLead.phone ? 'טלפון: ' + cLead.phone : '', leadContactNote(cLead)].filter(Boolean) : [];
      people.hidden = !bits.length;
      people.textContent = bits.join(' · ');
    }
    f.elements.withWhom.value = cLead && cLead.contactName ? cLead.contactName : '';
    var hint = $('#contactTaskHint');
    hint.hidden = !taskId;
    hint.textContent = taskId ? 'המשימה: ' + (task ? task.title + ' · ' + crmTaskWhen(task) + (task.reason ? ' · ' + task.reason : '') : '') + ' — התיעוד יסגור אותה.' : '';
    var d = new Date();
    f.elements.when.value = today(); f.elements.when.max = today();
    f.elements.time.value = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    f.elements.nextDate.min = today();
    f.elements.who.value = state.user || '';
    f.elements.reason.value = task ? task.title : '';
    crmApplyDirection(f);
    crmRefreshNext(f);
    $('#contactModal').hidden = false;
    var first = $('[name="direction"]', f); if (first) first.focus();
  }
  function closeContactModal() { var m = $('#contactModal'); if (m) m.hidden = true; crmPending = null; }
  function openTaskModal(subject) {
    var CA = window.CrmActivity; if (!CA) return;
    crmPending = { subject: subject };
    var f = $('#taskForm'); if (!f) return;
    f.reset();
    delete f.dataset.sid; // new opening = new submission key (see openContactModal)
    crmShowErrors(f, {}, '');
    $('#taskModalName').textContent = subject.name || '';
    $('#taskKind').innerHTML = CA.TASK_KINDS.filter(function (k) { return !(k.money && isOpsScope()); }).map(function (k) { return '<option value="' + k.id + '">' + k.he + '</option>'; }).join('');
    $('#taskAssignee').innerHTML = crmAssigneeOptions(state.user);
    // a collection task belongs to the collections owner (role) unless the user picks someone else
    var kindSel = $('#taskKind'), asgSel = $('#taskAssignee');
    if (kindSel && asgSel) kindSel.onchange = function () {
      // a holder of the role keeps her own collection task; anyone else's defaults to the first holder
    var want = kindSel.value === 'collection' && state.collectionsOwner
      ? (state.collectionsOwners.indexOf(state.user) >= 0 ? state.user : state.collectionsOwner)
      : state.user;
      if (want && Array.prototype.some.call(asgSel.options, function (o) { return o.value === want; })) asgSel.value = want;
    };
    f.elements.dueDate.value = today(); f.elements.dueDate.min = today();
    $('#taskModal').hidden = false;
    f.elements.title.focus();
  }
  function closeTaskModal() { var m = $('#taskModal'); if (m) m.hidden = true; crmPending = null; }
  function openDeferModal(taskId) {
    var task = crmTaskById(taskId);
    crmPending = { taskId: taskId, task: task };
    var f = $('#deferForm'); if (!f) return;
    f.reset();
    crmShowErrors(f, {}, '');
    $('#deferModalName').textContent = task ? task.title : '';
    f.elements.dueDate.value = task && task.dueDate ? String(task.dueDate).slice(0, 10) : '';
    f.elements.dueTime.value = task && task.dueTime ? task.dueTime : '';
    $('#deferReasonLabel').textContent = 'סיבה' + (task && task.source === 'contact' ? ' * (מועד שהובטח בשיחה)' : '');
    $('#deferModal').hidden = false;
  }
  function closeDeferModal() { var m = $('#deferModal'); if (m) m.hidden = true; crmPending = null; }
  function openTaskDoneModal(taskId) {
    var task = crmTaskById(taskId);
    crmPending = { taskId: taskId, task: task };
    var f = $('#taskDoneForm'); if (!f) return;
    f.reset();
    $('#taskDoneModalName').textContent = task ? task.title : '';
    $('#taskDoneModal').hidden = false;
    f.elements.outcome.focus();
  }
  function closeTaskDoneModal() { var m = $('#taskDoneModal'); if (m) m.hidden = true; crmPending = null; }
  function openTaskMoreModal(taskId) {
    var task = crmTaskById(taskId);
    crmPending = { taskId: taskId, task: task };
    var rf = $('#taskReassignForm'), wf = $('#taskWithdrawForm'); if (!rf || !wf) return;
    rf.reset(); wf.reset();
    crmShowErrors(wf, {}, '');
    $('#taskMoreModalName').textContent = task ? task.title : '';
    $('#taskReassignAssignee').innerHTML = crmAssigneeOptions(task ? task.assignee : state.user);
    $('#taskMoreModal').hidden = false;
  }
  function closeTaskMoreModal() { var m = $('#taskMoreModal'); if (m) m.hidden = true; crmPending = null; }
  function openVoidContactModal(eventId) {
    var CA = window.CrmActivity; if (!CA || !crmCanVoid()) return;
    var ev = (Array.isArray(state.activity) ? state.activity : []).filter(function (e) { return e && String(e.eventId) === String(eventId); })[0] || null;
    var f = $('#voidContactForm'); if (!f || !ev) return;
    crmPending = { eventId: eventId };
    f.reset();
    crmShowErrors(f, {}, '');
    $('#voidContactText').textContent = CA.fmtWhen(ev.occurredAt) + ' · ' + (ev.actorName || '—') + ' · ' + CA.contactEventText(ev) + ' — התיעוד יישאר בהיסטוריה מסומן «בוטל».';
    var d = {};
    try { d = ev.detailsJson ? JSON.parse(ev.detailsJson) : {}; } catch (_) { d = {}; }
    var next = d && d.nextTaskId ? crmTaskById(d.nextTaskId) : null;
    var note = $('#voidContactNextNote');
    var openNext = next && (next.status === 'open' || next.status === 'deferred');
    note.hidden = !openNext;
    note.textContent = openNext ? 'משימת ההמשך שנוצרה מהתיעוד הזה («' + next.title + '») תבוטל יחד איתו.' : '';
    $('#voidContactModal').hidden = false;
    f.elements.reason.focus();
  }
  function closeVoidContactModal() { var m = $('#voidContactModal'); if (m) m.hidden = true; crmPending = null; }
  function crmPost(action, body) {
    return apiPostAction(action, body).then(function (res) {
      if (!res || res.ok === false) throw new Error((res && res.error) || 'unknown');
      return res;
    });
  }
  function handleCrmClick(e) {
    var off = e.target.closest ? e.target.closest('[data-offer-open]') : null;
    if (off) { setView('packages'); return; }
    var btn = e.target.closest ? e.target.closest('[data-crm]') : null;
    if (!btn || state.role !== 'editor') return;
    var subject = crmSubjectOf(btn);
    var taskId = btn.getAttribute('data-task-id') || '';
    var what = btn.getAttribute('data-crm');
    if (what === 'contact') { if (subject) openContactModal(subject, taskId); return; }
    if (what === 'task') { if (subject) openTaskModal(subject); return; }
    if (what === 'defer') { openDeferModal(taskId); return; }
    if (what === 'complete') { openTaskDoneModal(taskId); return; }
    if (what === 'more') { openTaskMoreModal(taskId); return; }
    if (what === 'void') { openVoidContactModal(btn.getAttribute('data-event-id') || ''); return; }
  }
  function submitContactForm(e) {
    e.preventDefault();
    var CA = window.CrmActivity, p = crmPending; if (!CA || !p || !p.subject) return;
    var f = $('#contactForm'), v = crmFormValues(f);
    var errs = CA.contactErrors(v, today());
    crmShowErrors(f, errs, crmHasErrors(errs) ? 'יש לתקן את השדות המסומנים' : '');
    if (crmHasErrors(errs)) return;
    // One key per opening: a failed save keeps it (safe retry, the server replays), a saved one drops it.
    var sid = f.dataset.sid || (f.dataset.sid = CA.newSubmissionId('contact'));
    var body = CA.contactBody(p.subject, v, sid, p.taskId || '', today());
    var btn = $('#contactSubmit'); busyStart(btn);
    crmPost('logContact', body).then(function (res) {
      delete f.dataset.sid; // a NEW contact gets a new key; a failed one keeps it (safe retry)
      closeContactModal();
      toast(res.replayed ? 'השיחה כבר תועדה' : 'השיחה נשמרה ✓' + (res.created ? ' · המשך: ' + res.created.title + ' — ' + crmTaskWhen(res.created) : ''));
      return crmReload();
    }).catch(function (err) {
      crmShowErrors(f, {}, 'השיחה לא נשמרה — הטקסט נשמר, נסי שוב (' + crmErr(err) + ')');
      toast('השיחה לא נשמרה: ' + crmErr(err), true);
    }).finally(function () { busyEnd(btn); });
  }
  function submitTaskForm(e) {
    e.preventDefault();
    var CA = window.CrmActivity, p = crmPending; if (!CA || !p || !p.subject) return;
    var f = $('#taskForm'), v = crmFormValues(f);
    var errs = CA.newTaskErrors(v, today());
    crmShowErrors(f, errs, crmHasErrors(errs) ? 'יש לתקן את השדות המסומנים' : '');
    if (crmHasErrors(errs)) return;
    var body = {
      submissionId: f.dataset.sid || (f.dataset.sid = CA.newSubmissionId('task')),
      task: { kind: v.kind, leadId: p.subject.leadId, clientId: p.subject.clientId, title: String(v.title || '').trim(), assignee: v.assignee, dueDate: v.dueDate, dueTime: v.dueTime }
    };
    var btn = $('#taskSubmit'); busyStart(btn);
    crmPost('createTask', body).then(function (res) {
      delete f.dataset.sid;
      closeTaskModal(); toast(res.replayed ? 'המשימה כבר קיימת' : 'יצירת משימה ✓'); return crmReload();
    }).catch(function (err) {
      crmShowErrors(f, {}, 'לא נשמר — נסי שוב (' + crmErr(err) + ')');
      toast('המשימה לא נשמרה: ' + crmErr(err), true);
    }).finally(function () { busyEnd(btn); });
  }
  function submitDeferForm(e) {
    e.preventDefault();
    var CA = window.CrmActivity, p = crmPending; if (!CA || !p || !p.taskId) return;
    var f = $('#deferForm'), v = crmFormValues(f);
    var errs = CA.rescheduleErrors(v, p.task);
    crmShowErrors(f, errs, '');
    if (crmHasErrors(errs)) return;
    var btn = $('#deferSubmit'); busyStart(btn);
    crmPost('deferTask', { id: p.taskId, dueDate: v.dueDate, dueTime: v.dueTime, reason: String(v.reason || '').trim() })
      .then(function () { closeDeferModal(); toast('שינוי מועד ✓'); return crmReload(); })
      .catch(function (err) { toast('המועד לא נשמר: ' + crmErr(err), true); }).finally(function () { busyEnd(btn); });
  }
  function submitTaskDoneForm(e) {
    e.preventDefault();
    var p = crmPending; if (!p || !p.taskId) return;
    var v = crmFormValues($('#taskDoneForm'));
    var btn = $('#taskDoneSubmit'); busyStart(btn);
    crmPost('completeTask', { id: p.taskId, outcome: String(v.outcome || '').trim() })
      .then(function () { closeTaskDoneModal(); toast('המשימה הושלמה ✓'); return crmReload(); })
      .catch(function (err) { toast('שגיאה: ' + crmErr(err), true); }).finally(function () { busyEnd(btn); });
  }
  function submitTaskReassignForm(e) {
    e.preventDefault();
    var p = crmPending; if (!p || !p.taskId) return;
    var v = crmFormValues($('#taskReassignForm'));
    var btn = $('#taskReassignSubmit'); busyStart(btn);
    crmPost('reassignTask', { id: p.taskId, assignee: v.assignee })
      .then(function () { closeTaskMoreModal(); toast('שיוך ✓'); return crmReload(); })
      .catch(function (err) { toast('שגיאה: ' + crmErr(err), true); }).finally(function () { busyEnd(btn); });
  }
  function submitTaskWithdrawForm(e) {
    e.preventDefault();
    var p = crmPending; if (!p || !p.taskId) return;
    var f = $('#taskWithdrawForm'), reason = String(crmFormValues(f).reason || '').trim();
    var errs = reason.length < 2 ? { reason: 'יש לציין סיבה (2 תווים לפחות)' } : {};
    crmShowErrors(f, errs, '');
    if (crmHasErrors(errs)) return;
    var btn = $('#taskWithdrawSubmit'); busyStart(btn);
    crmPost('withdrawTask', { id: p.taskId, reason: reason })
      .then(function () { closeTaskMoreModal(); toast('המשימה בוטלה'); return crmReload(); })
      .catch(function (err) { toast('שגיאה: ' + crmErr(err), true); }).finally(function () { busyEnd(btn); });
  }
  /* voidContact: ONE post; the lists re-read after it (the follow-up task may have been cancelled with it). */
  function submitVoidContactForm(e) {
    e.preventDefault();
    var CA = window.CrmActivity, p = crmPending; if (!CA || !p || !p.eventId) return;
    var f = $('#voidContactForm'), reason = String(crmFormValues(f).reason || '').trim();
    var bad = CA.voidContactError(p.eventId, reason);
    crmShowErrors(f, bad ? { reason: bad } : {}, '');
    if (bad) return;
    var eventId = p.eventId, btn = $('#voidContactSubmit'); busyStart(btn);
    crmPost('voidContact', { eventId: eventId, reason: reason }).then(function (res) {
      // the voided id must be echoed — a void is never assumed
      if (!res.voided || String(res.voided.eventId) !== String(eventId)) throw new Error('void_not_confirmed');
      closeVoidContactModal();
      toast('התיעוד בוטל ✓' + (res.cancelledTask ? ' · משימת ההמשך בוטלה' : ''));
      return crmReload();
    }).catch(function (err) {
      crmShowErrors(f, { reason: 'לא בוטל — נסי שוב (' + crmErr(err) + ')' }, '');
      toast('התיעוד לא בוטל: ' + crmErr(err), true);
    }).finally(function () { busyEnd(btn); });
  }

  // ===== Lead meetings (פגישה לליד, 2026-12-13, CHANGELOG-lead-meetings.md) =====
  // A meeting for a LEAD with a roster therapist at a clinic address. The source
  // (Apps Script) owns it; the therapists app mirrors it into the therapist's diary.
  // After saving, ready WhatsApp messages (wa.me — never sent automatically) go to
  // the therapist (number from the therapists app) and to the patient / contact person.
  var LM_GAP_LABEL = 'פגישות לידים';
  async function apiGetLeadMeetings() {
    var r = await apiFetch('/api/sheets?action=getLeadMeetings', { cache: 'no-store' });
    var data = null;
    try { data = await r.json(); } catch (_) { data = null; }
    if (!r.ok || !data || typeof data !== 'object' || data.ok !== true || !Array.isArray(data.meetings)) throw new Error('lead_meetings_unavailable');
    return data;
  }
  function applyLeadMeetingsData(d) {
    state.leadMeetings = d && Array.isArray(d.meetings) ? d.meetings : null;
    state.leadMeetingCanReport = !!(d && d.canReport === true); // the source supports reports (Apps Script released)
    state.leadMeetingAddresses = d && d.addresses && typeof d.addresses === 'object' ? d.addresses : null;
    state.therapistPhones = d && d.therapistPhones && typeof d.therapistPhones === 'object' ? d.therapistPhones : {};
  }
  async function lmReload() {
    try {
      applyLeadMeetingsData(await apiGetLeadMeetings());
      state.loadGaps = (state.loadGaps || []).filter(function (g) { return g !== LM_GAP_LABEL; });
    } catch (e) { console.warn('[ezone] lead meetings reload failed:', e.message); }
  }
  function lmAddresses() {
    return state.leadMeetingAddresses || (window.LeadMeeting ? window.LeadMeeting.ADDRESSES : {});
  }
  function lmLeadById(id) {
    return state.leads.find(function (l) { return String(l.id) === String(id); }) || null;
  }
  /* WhatsApp links for one meeting (kind: invite | update | cancel). Built with
   * DOM nodes + textContent, so no value is ever parsed as HTML. */
  function lmWaButtons(m, lead, kind, meetingLabel) {
    var LM = window.LeadMeeting, box = document.createElement('div');
    box.className = 'lead-meeting-wa';
    if (!LM || !m) return box;
    var opts = { kind: kind, addresses: lmAddresses(), meetingLabel: meetingLabel || '' };
    function link(label, phone, text, title) {
      var a = document.createElement('a');
      a.className = 'btn btn-wa';
      a.href = LM.waUrl(phone, text);
      a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = label;
      if (title) a.title = title;
      box.appendChild(a);
    }
    var thPhone = (state.therapistPhones || {})[m.therapist] || '';
    link('📤 וואטסאפ ל' + m.therapist, thPhone, LM.therapistMessage(m, lead, opts),
      thPhone ? '' : 'אין מספר במערכת — וואטסאפ ישאל למי לשלוח');
    if (lead) {
      link('📤 וואטסאפ למטופל/ת (' + (lead.name || '') + ')', lead.phone, LM.patientMessage(m, lead, opts));
      if (lead.contactPhone) {
        var cn = (lead.contactName || '').trim();
        link('📤 וואטסאפ לאיש הקשר' + (cn ? ' (' + cn + ')' : ''), lead.contactPhone,
          LM.patientMessage(m, lead, Object.assign({ recipient: cn || 'שלום' }, opts)));
      }
    }
    return box;
  }
  /* The «פגישה» line on a lead card: the next scheduled meeting + its WhatsApp links. */
  function lmCardSlot(l) {
    var LM = window.LeadMeeting;
    var slot = document.createElement('div');
    slot.className = 'lead-meeting-slot';
    if (!LM) return slot;
    if (!Array.isArray(state.leadMeetings)) {
      slot.innerHTML = '<div class="meta crm-na">פגישות: המידע אינו זמין</div>';
      return slot;
    }
    var m = LM.nextFor(state.leadMeetings, l.id, today());
    if (!m) { if (state.leadMeetingCanReport) lmCardReport(l, slot, null); return slot; }
    var line = document.createElement('div');
    line.className = 'lead-meeting-line';
    var wd = LM.weekday(m.date);
    line.textContent = '📅 פגישה: ' + (wd ? 'יום ' + wd + ' ' : '') + LM.dateHe(m.date) + ' ' + m.time +
      ' · ' + m.therapist + ' · ' + m.location;
    slot.appendChild(line);
    slot.appendChild(lmWaButtons(m, l, 'invite'));
    if (state.role === 'editor') {
      var row = document.createElement('div');
      row.className = 'row lead-meeting-actions';
      var ed = document.createElement('button');
      ed.type = 'button'; ed.className = 'btn btn-ghost'; ed.textContent = 'שינוי מועד';
      ed.onclick = function () { openLeadMeetingModal(l, m, 'edit'); };
      var cx = document.createElement('button');
      cx.type = 'button'; cx.className = 'btn btn-ghost'; cx.textContent = 'ביטול פגישה';
      cx.onclick = function () { openLeadMeetingModal(l, m, 'cancel'); };
      row.appendChild(ed); row.appendChild(cx);
      slot.appendChild(row);
    }
    if (state.leadMeetingCanReport) lmCardReport(l, slot, m);
    return slot;
  }

  var lmCtx = null; // { lead, meeting, mode: 'create' | 'edit' | 'cancel', draftId, opId }
  function openLeadMeetingModal(lead, meeting, mode) {
    var LM = window.LeadMeeting;
    if (!LM || !lead) return;
    mode = mode || (meeting ? 'edit' : 'create');
    lmCtx = { lead: lead, meeting: meeting || null, mode: mode,
      draftId: window.OneTimeSessions ? window.OneTimeSessions.newId() : '',
      opId: window.OneTimeSessions ? window.OneTimeSessions.newId() : '' };
    var f = $('#leadMeetingForm'), cf = $('#leadMeetingCancelForm');
    f.reset(); cf.reset();
    $('#leadMeetingMsg').textContent = '';
    $('#leadMeetingDone').hidden = true;
    $('#leadMeetingTitle').textContent = mode === 'cancel' ? 'ביטול פגישה' : mode === 'edit' ? 'שינוי פגישה' : 'קביעת פגישה';
    $('#leadMeetingFor').textContent = 'ליד: ' + (lead.name || '') + (lead.phone ? ' · ' + lead.phone : '');
    f.hidden = mode === 'cancel';
    cf.hidden = mode !== 'cancel';
    $('#leadMeetingReportForm').hidden = true;
    // Meeting type (2026-12-13): «פגישת היכרות» (no charge) or «אינטייק פסיכיאטרי» — a billed one-time
    // session (money action: hidden for an operational session). Only when creating.
    var typeWrap = $('#leadMeetingTypeWrap');
    if (typeWrap) typeWrap.hidden = mode !== 'create' || isOpsScope() || !window.OneTimeSessions;
    if (f.meetingType) f.meetingType.value = 'intro';
    lmShowType();
    // Therapist menu: the roster (TherapistRates names). A stored name no longer
    // on the roster stays selectable for an edit.
    var sel = $('#leadMeetingTherapist');
    sel.innerHTML = '';
    var names = (state.therapistNames || []).slice();
    if (meeting && meeting.therapist && names.indexOf(meeting.therapist) < 0) names.unshift(meeting.therapist);
    var ph = document.createElement('option'); ph.value = ''; ph.textContent = names.length ? '— בחירת מטפל/ת —' : 'רשימת המטפלים לא נטענה';
    sel.appendChild(ph);
    names.forEach(function (n) {
      var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o);
    });
    var loc = $('#leadMeetingLocation');
    loc.innerHTML = '';
    var ph2 = document.createElement('option'); ph2.value = ''; ph2.textContent = '— בחירת מקום —'; loc.appendChild(ph2);
    var addrs = lmAddresses();
    Object.keys(addrs).forEach(function (k) {
      var o = document.createElement('option'); o.value = k; o.textContent = k + ' — ' + addrs[k]; loc.appendChild(o);
    });
    if (meeting) {
      sel.value = meeting.therapist; f.date.value = meeting.date; f.time.value = meeting.time;
      loc.value = meeting.location; f.note.value = meeting.note || '';
    } else {
      f.date.value = today();
      // the lead's own branch, when it is one of the clinic locations
      if (lead.location && Object.prototype.hasOwnProperty.call(addrs, lead.location)) loc.value = lead.location;
    }
    lmShowAddress();
    $('#leadMeetingModal').hidden = false;
  }
  function closeLeadMeetingModal() { var m = $('#leadMeetingModal'); if (m) m.hidden = true; lmCtx = null; }
  function lmIsIntake() {
    var f = $('#leadMeetingForm'), wrap = $('#leadMeetingTypeWrap');
    return !!(f && f.meetingType && wrap && !wrap.hidden && f.meetingType.value === 'psych_intake');
  }
  function lmShowType() {
    var intake = lmIsIntake(), note = $('#leadMeetingTypeNote'), btn = $('#leadMeetingSubmit');
    if (note) note.hidden = !intake;
    if (btn && lmCtx) btn.textContent = intake ? 'המשך לקביעה וחיוב' : (lmCtx.mode === 'edit' ? 'שמירת שינוי' : 'קביעת פגישה');
  }
  function lmShowAddress() {
    var loc = $('#leadMeetingLocation'), out = $('#leadMeetingAddress');
    if (!loc || !out) return;
    var a = window.LeadMeeting ? window.LeadMeeting.addressOf(loc.value, lmAddresses()) : '';
    out.textContent = a ? '📍 ' + a : '';
  }
  function lmShowDone(meeting, lead, kind, meetingLabel) {
    var LM = window.LeadMeeting;
    $('#leadMeetingForm').hidden = true;
    $('#leadMeetingCancelForm').hidden = true;
    $('#leadMeetingReportForm').hidden = true;
    var wd = LM.weekday(meeting.date);
    $('#leadMeetingTitle').textContent = kind === 'cancel' ? 'הפגישה בוטלה' : kind === 'update' ? 'הפגישה עודכנה' : (meetingLabel ? meetingLabel + ' נקבע ✓' : 'הפגישה נקבעה ✓');
    $('#leadMeetingSummary').textContent = (wd ? 'יום ' + wd + ' ' : '') + LM.dateHe(meeting.date) + ' בשעה ' + meeting.time +
      ' · ' + meeting.therapist + ' · ' + meeting.location + (meeting.address ? ' (' + meeting.address + ')' : '');
    var wa = $('#leadMeetingWa');
    wa.innerHTML = '';
    wa.appendChild(lmWaButtons(meeting, lead, kind, meetingLabel));
    $('#leadMeetingDone').hidden = false;
  }
  /* After «אינטייק פסיכיאטרי» was booked + charged through «טיפול חד פעמי»: the same WhatsApp panel. */
  function lmShowIntakeDone(lead, fields) {
    if (!window.LeadMeeting || !lead) return;
    var m = $('#leadMeetingModal');
    if (!m) return;
    lmCtx = { lead: lead, meeting: null, mode: 'done' };
    $('#leadMeetingMsg').textContent = '';
    $('#leadMeetingFor').textContent = (lead.name || '') + (lead.phone ? ' · ' + lead.phone : '');
    var meeting = { therapist: fields.therapist, date: fields.date, time: fields.time, location: fields.location,
      address: window.LeadMeeting.addressOf(fields.location, lmAddresses()), leadName: lead.name };
    m.hidden = false;
    lmShowDone(meeting, lead, 'invite', PSYCH_INTAKE_LABEL);
  }
  async function submitLeadMeeting(form) {
    var LM = window.LeadMeeting, ctx = lmCtx;
    if (!LM || !ctx) return;
    var submit = $('#leadMeetingSubmit');
    if (busyIs(submit)) return;
    var fd = new FormData(form);
    var fields = {
      therapist: String(fd.get('therapist') || '').trim(), date: String(fd.get('date') || '').trim(),
      time: String(fd.get('time') || '').trim(), location: String(fd.get('location') || '').trim(),
      note: String(fd.get('note') || '').trim()
    };
    var names = (state.therapistNames || []).slice();
    if (ctx.meeting && ctx.meeting.therapist) names.push(ctx.meeting.therapist);
    var bad = LM.validate(fields, names, lmAddresses());
    if (bad) { $('#leadMeetingMsg').textContent = LM.errorText(bad); return; }
    // «אינטייק פסיכיאטרי» (2026-12-13, Sandra: «צריך את זה כפגישה וגם כטיפול לגבייה»): booked and charged
    // through the audited «טיפול חד פעמי» path (lead → «תשלום לפי טיפול» patient, catalog charge, psychiatrist
    // pay, therapists-app diary), prefilled with what was typed here; the WhatsApp panel follows the booking.
    if (ctx.mode === 'create' && lmIsIntake()) {
      var lead = ctx.lead;
      closeLeadMeetingModal();
      // the catalog option is picked by its display name (no catalog key or price ships in this file)
      await openOtsModal(null, null, lead, { fields: fields, serviceName: PSYCH_INTAKE_LABEL, waLead: lead });
      return;
    }
    busyStart(submit);
    try {
      var res, kind;
      if (ctx.mode === 'create') {
        res = await apiPostAction('createLeadMeeting', { meeting: Object.assign({ id: ctx.draftId, leadId: ctx.lead.id }, fields) });
        kind = 'invite';
      } else {
        var changes = {};
        Object.keys(fields).forEach(function (k) { if (String(ctx.meeting[k] || '') !== fields[k]) changes[k] = fields[k]; });
        if (!Object.keys(changes).length) { $('#leadMeetingMsg').textContent = LM.errorText('no_changes'); return; }
        res = await apiPostAction('updateLeadMeeting', { id: ctx.meeting.id, expectedRevision: ctx.meeting.revision, opId: ctx.opId, changes: changes });
        kind = 'update';
      }
      await lmReload();
      render();
      lmShowDone(res.meeting, ctx.lead, kind);
    } catch (e) {
      $('#leadMeetingMsg').textContent = LM.errorText(e && e.message);
    } finally { busyEnd(submit); }
  }
  // ----- Lead-meeting report (2026-12-22, CHANGELOG-lead-meeting-report.md) — the Dashboard's report, here.
  function lmNow() { var d = new Date(); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function lmCanReport() { return state.leadMeetingCanReport === true && state.role === 'editor' && !!window.LeadMeeting; }
  function lmReportButton(m, text) {
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'btn ' + (m.report ? 'btn-ghost' : 'btn-primary') + ' lm-report-btn';
    b.textContent = text || (m.report ? 'תיקון הדיווח' : '📝 דיווח תוצאת פגישה');
    b.onclick = function () { openLeadMeetingReport(m); };
    return b;
  }
  /* The report as text lines (textContent only). */
  function lmReportView(m) {
    var LM = window.LeadMeeting, r = m.report, box = document.createElement('div');
    box.className = 'lm-report-view';
    function line(t, cls) { var d = document.createElement('div'); d.textContent = t; if (cls) d.className = cls; box.appendChild(d); }
    line(LM.label(LM.OUTCOME_HE, r.outcome), 'lm-outcome o-' + (LM.OUTCOME_HE[r.outcome] ? r.outcome : 'other'));
    var why = LM.reasonText(r);
    if (why) line('סיבה: ' + why);
    if (r.companion) line('הגיע/ה עם: ' + LM.label(LM.COMPANION_HE, r.companion));
    if (r.note) line(r.note, 'lm-report-note');
    line('דווח ע"י ' + (r.reportedBy || '—') + (r.reportedAt ? ' · ' + LM.dateHe(String(r.reportedAt).slice(0, 10)) : ''), 'crm-na');
    return box;
  }
  function lmMeetingText(m) {
    var LM = window.LeadMeeting, wd = LM.weekday(m.date);
    return (wd ? 'יום ' + wd + ' ' : '') + LM.dateHe(m.date) + ' ' + m.time + ' · ' + m.therapist + ' · ' + m.location;
  }
  /* On the lead card: the last meeting that waits for a report, or its report. */
  function lmCardReport(l, slot, next) {
    var LM = window.LeadMeeting, m = LM.lastForReport(state.leadMeetings, l.id, today(), lmNow());
    if (!m) return;
    // today's meeting is already on the card as «פגישה» — only the button, not a second line
    if (next && next.id === m.id) { if (lmCanReport()) slot.appendChild(lmReportButton(m)); return; }
    var box = document.createElement('div');
    box.className = 'lm-card-report';
    var t = document.createElement('div');
    t.className = 'lead-meeting-line';
    t.textContent = (m.report ? '📝 דיווח פגישה: ' : '⏳ ממתינה לדיווח: ') + lmMeetingText(m);
    box.appendChild(t);
    if (m.report) box.appendChild(lmReportView(m));
    if (lmCanReport()) box.appendChild(lmReportButton(m));
    slot.appendChild(box);
  }
  /* «פגישות לידים» on «היום»: waiting for a report / coming / reported. */
  function renderLeadMeetingReports() {
    var host = $('#leadMeetingReports'), LM = window.LeadMeeting;
    if (!host) return;
    // the open/closed folds survive a re-render
    var open = {};
    host.querySelectorAll('details').forEach(function (d) { open[d.dataset.lmGroup] = d.open; });
    host.innerHTML = '';
    var g = LM && state.leadMeetingCanReport === true && Array.isArray(state.leadMeetings) ? LM.reportGroups(state.leadMeetings, today(), lmNow()) : null;
    host.hidden = !g || !(g.waiting.length + g.coming.length + g.reported.length);
    if (host.hidden) return;
    var title = document.createElement('div');
    title.className = 'panel-title';
    title.textContent = '📅 פגישות לידים' + (g.waiting.length ? ' — ' + g.waiting.length + ' ממתינות לדיווח' : '');
    host.appendChild(title);
    function rowOf(m, withReport) {
      var row = document.createElement('div');
      row.className = 'lm-row';
      var main = document.createElement('div');
      var lead = lmLeadById(m.leadId);
      var name = document.createElement('b'); name.textContent = (lead && lead.name) || m.leadName || '—';
      var meta = document.createElement('div'); meta.className = 'meta'; meta.textContent = lmMeetingText(m);
      main.appendChild(name); main.appendChild(meta);
      if (m.report) main.appendChild(lmReportView(m));
      row.appendChild(main);
      if (withReport && lmCanReport()) row.appendChild(lmReportButton(m, m.report ? '' : '📝 דיווח'));
      return row;
    }
    g.waiting.forEach(function (m) { host.appendChild(rowOf(m, true)); });
    function fold(id, text, list, withReport) {
      if (!list.length) return;
      var d = document.createElement('details'); d.dataset.lmGroup = id; d.open = open[id] === true;
      var sm = document.createElement('summary'); sm.textContent = text + ' (' + list.length + ')'; d.appendChild(sm);
      list.forEach(function (m) { d.appendChild(rowOf(m, withReport)); });
      host.appendChild(d);
    }
    fold('coming', 'קרובות', g.coming, false);
    fold('reported', 'דווחו ב-30 הימים האחרונים', g.reported, true);
  }
  var lmrState = { outcome: '', reason: '', companion: '' };
  function lmrChips(host, map, key) {
    host.innerHTML = '';
    Object.keys(map).forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'lm-chip'; b.dataset.key = k; b.textContent = map[k];
      b.onclick = function () { lmrState[key] = lmrState[key] === k && key === 'companion' ? '' : k; lmrSync(); };
      host.appendChild(b);
    });
  }
  function lmrSync() {
    var f = $('#leadMeetingReportForm');
    [['#lmrOutcome', 'outcome'], ['#lmrReason', 'reason'], ['#lmrCompanion', 'companion']].forEach(function (p) {
      $(p[0]).querySelectorAll('.lm-chip').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.key === lmrState[p[1]])); });
    });
    var notHeld = lmrState.outcome === 'no_show';
    $('#lmrReasonWrap').hidden = !notHeld;
    $('#lmrCompanionWrap').hidden = !lmrState.outcome || notHeld;
    f.reasonOther.hidden = lmrState.reason !== 'other';
    $('#lmrProposedWrap').hidden = lmrState.reason !== 'postponed';
    f.companionOther.hidden = lmrState.companion !== 'other';
    $('#leadMeetingMsg').textContent = '';
  }
  function openLeadMeetingReport(m) {
    var LM = window.LeadMeeting;
    if (!lmCanReport() || !m) return;
    var lead = lmLeadById(m.leadId), f = $('#leadMeetingReportForm'), r = m.report || {};
    lmCtx = { lead: lead, meeting: m, mode: 'report', opId: window.OneTimeSessions ? window.OneTimeSessions.newId() : '' };
    f.reset();
    lmrChips($('#lmrOutcome'), LM.OUTCOME_HE, 'outcome');
    lmrChips($('#lmrReason'), LM.NOT_HELD_HE, 'reason');
    lmrChips($('#lmrCompanion'), LM.COMPANION_HE, 'companion');
    function key(map, v) { return !v ? '' : Object.prototype.hasOwnProperty.call(map, v) ? v : 'other'; }
    lmrState = { outcome: r.outcome || '', reason: key(LM.NOT_HELD_HE, r.notHeldReason), companion: key(LM.COMPANION_HE, r.companion) };
    if (lmrState.reason === 'other' && r.notHeldReason !== 'other') f.reasonOther.value = r.notHeldReason;
    if (lmrState.companion === 'other' && r.companion !== 'other') f.companionOther.value = r.companion;
    f.proposedDate.min = today(); f.proposedDate.value = r.proposedDate || ''; f.note.value = r.note || '';
    lmrSync();
    $('#leadMeetingForm').hidden = true; $('#leadMeetingCancelForm').hidden = true; $('#leadMeetingDone').hidden = true;
    $('#leadMeetingMsg').textContent = '';
    $('#leadMeetingTitle').textContent = 'דיווח תוצאת פגישה';
    $('#leadMeetingFor').textContent = ((lead && lead.name) || m.leadName || '') + ' · ' + lmMeetingText(m);
    f.hidden = false;
    $('#leadMeetingModal').hidden = false;
  }
  async function submitLeadMeetingReport(form) {
    var LM = window.LeadMeeting, ctx = lmCtx, submit = $('#leadMeetingReportSubmit');
    if (!LM || !ctx || ctx.mode !== 'report' || busyIs(submit)) return;
    var notHeld = lmrState.outcome === 'no_show';
    var report = {
      outcome: lmrState.outcome,
      notHeldReason: notHeld ? LM.chipValue(lmrState.reason, form.reasonOther.value) : '',
      proposedDate: notHeld && lmrState.reason === 'postponed' ? form.proposedDate.value : '',
      companion: notHeld ? '' : LM.chipValue(lmrState.companion, form.companionOther.value),
      note: form.note.value.trim()
    };
    var bad = LM.validateReport(report, today());
    if (bad) { $('#leadMeetingMsg').textContent = LM.errorText(bad); return; }
    $('#leadMeetingMsg').textContent = '';
    busyStart(submit);
    try {
      var res = await apiPostAction('reportLeadMeeting', { id: ctx.meeting.id, expectedRevision: ctx.meeting.revision, opId: ctx.opId, report: report });
      if (!res.meeting || !res.meeting.report) throw new Error('הדיווח לא אושר על ידי השרת — רעננו ובדקו');
      await lmReload();
      if (res.followupTask && !res.followupTask.error) await crmReload().catch(function () {});
      render();
      if (lmCtx !== ctx) return; // the window was closed meanwhile
      lmShowReportDone(res.meeting, ctx.lead, res.followupTask);
    } catch (e) {
      $('#leadMeetingMsg').textContent = LM.errorText(e && e.message);
    } finally { busyEnd(submit); }
  }
  function lmShowReportDone(m, lead, task) {
    var LM = window.LeadMeeting, wa = $('#leadMeetingWa');
    $('#leadMeetingReportForm').hidden = true;
    $('#leadMeetingTitle').textContent = 'הדיווח נשמר ✓';
    $('#leadMeetingSummary').textContent = [LM.label(LM.OUTCOME_HE, m.report.outcome), LM.reasonText(m.report), LM.followupText(task)].filter(Boolean).join(' · ');
    wa.innerHTML = '';
    var a = document.createElement('a');
    a.className = 'btn btn-wa'; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.href = LM.waUrl('', LM.reportMessage(m)); a.textContent = '📤 שליחת הדיווח לקבוצה בוואטסאפ';
    wa.appendChild(a);
    if (m.report.outcome === 'no_show' && lead) {
      var again = document.createElement('button');
      again.type = 'button'; again.className = 'btn btn-primary'; again.textContent = '📅 קביעת פגישה חדשה';
      again.onclick = function () {
        openLeadMeetingModal(lead, null, 'create');
        if (m.report.proposedDate) $('#leadMeetingForm').date.value = m.report.proposedDate;
      };
      wa.appendChild(again);
    }
    $('#leadMeetingDone').hidden = false;
  }
  async function submitLeadMeetingCancel(form) {
    var LM = window.LeadMeeting, ctx = lmCtx;
    if (!LM || !ctx || !ctx.meeting) return;
    var submit = $('#leadMeetingCancelSubmit');
    if (busyIs(submit)) return;
    var reason = String(new FormData(form).get('reason') || '').trim();
    if (reason.length < 2 || reason.length > 200) { $('#leadMeetingMsg').textContent = LM.errorText('bad_reason'); return; }
    busyStart(submit);
    try {
      var res = await apiPostAction('cancelLeadMeeting', { id: ctx.meeting.id, expectedRevision: ctx.meeting.revision, opId: ctx.opId, reason: reason });
      await lmReload();
      render();
      lmShowDone(res.meeting, ctx.lead, 'cancel');
    } catch (e) {
      $('#leadMeetingMsg').textContent = LM.errorText(e && e.message);
    } finally { busyEnd(submit); }
  }

  function leadCard(l, stage) {
    var card = document.createElement('div');
    card.className = 'card';
    var services = parseServices(l.serviceType);
    var chipsHtml = services.map(function (s) { return '<span class="chip">' + escapeHtml(serviceLabel(s)) + '</span>'; }).join('');
    if (l.location) {
      chipsHtml += '<span class="chip">' + escapeHtml(l.location) + '</span>';
    }
    var hooLabel = houseOfOriginLabel(l.house_of_origin);
    if (hooLabel) {
      chipsHtml += '<span class="chip">בית מוצא: ' + escapeHtml(hooLabel) + '</span>';
    }
    if (l.assignedTo) {
      chipsHtml += '<span class="chip">משוייך: ' + escapeHtml(l.assignedTo) + '</span>';
    }
    if (l.preferredHouse) {
      chipsHtml += '<span class="chip">בית מועדף: ' + escapeHtml(l.preferredHouse) + '</span>';
    }
    var agreementFields = '';
    if (stage.id === 'agreement') {
      var breakdown = parseSessionsBreakdown(l.sessionsPerWeek, services);
      var bdUnits = l.sessionsUnit || parseSessionsUnits(l.sessionsPerWeek);
      var bdChips = Object.keys(breakdown).map(function (k) {
        return '<span class="chip">' + escapeHtml(serviceLabel(k)) + ': ' + breakdown[k] + '/' + sessionUnitFor(k, bdUnits) + '</span>';
      }).join('');
      agreementFields =
        '<div class="row">' + (bdChips || '<span class="chip">מפגשים לא נקבעו</span>') + '</div>' +
        '<div class="row"><span class="chip">חבילה חודשית: ' + (l.pricePerSession ? money(l.pricePerSession) : '—') + '</span></div>';
    }

    // Show payment info if lead is active
    var paymentInfoHtml = '';
    if (stage.id === 'active' && l.paymentStatus) {
      var psLabel = l.paymentStatus === 'paid' ? 'שולם' : l.paymentStatus === 'partial' ? 'שולם חלקית' : 'לא שולם';
      var psClass = l.paymentStatus === 'paid' ? 'chip chip-paid' : l.paymentStatus === 'partial' ? 'chip chip-partial' : 'chip chip-unpaid';
      paymentInfoHtml =
        '<div class="row">' +
          '<span class="' + psClass + '">תשלום: ' + psLabel + '</span>' +
          (l.paymentDate ? '<span class="chip">שולם ב: ' + displayDate(l.paymentDate) + '</span>' : '') +
          (l.nextBillingDate ? '<span class="chip chip-next">גבייה הבאה: ' + displayDate(l.nextBillingDate) + '</span>' : '') +
        '</div>';
    }

    var createdLine = l.created ? '<div class="meta">נוצר: ' + displayDate(l.created) + '</div>' : '';
    var startLine = l.startDate ? '<div class="meta">תחילת טיפול: ' + displayDate(l.startDate) + '</div>' : '';

    card.innerHTML =
      '<div class="name">' + escapeHtml(l.name) + '</div>' +
      '<div class="meta">' + escapeHtml(l.phone) + '</div>' +
      (leadContactText(l) ? '<div class="meta lead-contact">איש קשר: ' + escapeHtml(leadContactText(l)) + '</div>' : '') +
      createdLine + startLine +
      (chipsHtml ? '<div class="row">' + chipsHtml + '</div>' : '') +
      (l.note ? '<div class="note">' + escapeHtml(l.note) + '</div>' : '') +
      agreementFields + paymentInfoHtml +
      '<div class="intro-slot"></div>' +
      '<div class="lead-meeting-host"></div>' +
      crmBlockHtml('lead', l) +
      '<div class="actions edit-only"></div>';

    // פגישה לליד (2026-12-13): the next scheduled meeting + its WhatsApp links
    var lmHost = $('.lead-meeting-host', card);
    if (lmHost) lmHost.appendChild(lmCardSlot(l));

    if (stage.id === 'intro') {
      var slot = $('.intro-slot', card);
      var wrap = document.createElement('label');
      wrap.className = 'inline-field';
      wrap.innerHTML = 'תאריך ושעת שיחת היכרות';
      var dt = document.createElement('input');
      dt.type = 'datetime-local';
      dt.value = l.introDateTime || '';
      if (state.role !== 'editor') dt.disabled = true;
      dt.addEventListener('click', function () { try { dt.showPicker && dt.showPicker(); } catch (_) {} });
      dt.addEventListener('focus', function () { try { dt.showPicker && dt.showPicker(); } catch (_) {} });
      dt.addEventListener('change', function () {
        l.introDateTime = dt.value;
        persist().then(function () { toast('נשמר'); }).catch(function (e) { toast('שגיאה: ' + e.message, true); });
      });
      wrap.appendChild(dt);
      slot.appendChild(wrap);
    }

    if (state.role === 'editor') {
      var actions = $('.actions', card);
      var idx = STAGES.findIndex(function (s) { return s.id === stage.id; });
      if (idx > 0) {
        var back = document.createElement('button');
        back.className = 'btn btn-ghost';
        back.textContent = 'שלב קודם →';
        back.onclick = function () { busyRun(back, function () { return moveLead(l.id, STAGES[idx - 1].id); }); };
        actions.appendChild(back);
      }
      if (stage.id === 'agreement') {
        var setAgree = document.createElement('button');
        setAgree.className = 'btn';
        setAgree.textContent = 'עריכת פרטי טיפול';
        setAgree.onclick = function () { openAgreementModal(l); };
        actions.appendChild(setAgree);
      }
    if (idx < STAGES.length - 1) {
        var next = document.createElement('button');
        next.className = 'btn btn-primary';
        var nextStage = STAGES[idx + 1];
        next.textContent = '← שלב הבא: ' + nextStage.he;
        next.onclick = function () {
          if (nextStage.id === 'agreement') { openAgreementModal(l, true); return; }
          busyRun(next, function () { return moveLead(l.id, nextStage.id); });
        };
        actions.appendChild(next);
      }
      // תוכנית טיפול is now the terminal lead stage: converting to an active
      // patient happens here via the activate modal (creates the client record).
      if (stage.id === 'agreement') {
        var convert = document.createElement('button');
        convert.className = 'btn btn-primary';
        convert.textContent = '← הפוך למטופל פעיל';
        convert.onclick = function () { openActivateModal(l); };
        actions.appendChild(convert);
      }
      // פגישה לליד (2026-12-13): schedule a meeting with a roster therapist (no money).
      if (window.LeadMeeting && Array.isArray(state.leadMeetings) && !window.LeadMeeting.nextFor(state.leadMeetings, l.id, today())) {
        var lmBtn = document.createElement('button');
        lmBtn.className = 'btn btn-primary lead-meeting-btn';
        lmBtn.textContent = '📅 קביעת פגישה';
        lmBtn.title = 'פגישה עם מטפל/ת + הודעת וואטסאפ למטפל/ת ולמטופל/ת';
        lmBtn.onclick = function () { openLeadMeetingModal(l, null, 'create'); };
        actions.appendChild(lmBtn);
      }
      // טיפול חד פעמי לליד (2026-11-16, CHANGELOG-one-time-psychiatric.md): a person who is
      // not a patient yet books ONE session (e.g. ייעוץ פסיכיאטרי). Saving moves the lead to
      // the patients list as «תשלום לפי טיפול» (no package, no renewal cycle) and then books
      // the session through the SAME audited path the patient card uses. A money action.
      if (!isOpsScope() && window.OneTimeSessions) {
        var otsLead = document.createElement('button');
        otsLead.className = 'btn btn-ghost lead-ots-btn';
        otsLead.textContent = '+ טיפול חד פעמי';
        otsLead.title = 'קביעת טיפול בודד למי שאינו/ה מטופל/ת — הליד עובר למטופלים כ«תשלום לפי טיפול»';
        otsLead.onclick = function () { busyRun(otsLead, function () { return openOtsModal(null, null, l); }); };
        actions.appendChild(otsLead);
      }
      var edit = document.createElement('button');
      edit.className = 'btn btn-ghost';
      edit.textContent = 'עריכה';
      edit.onclick = function () { openLeadModal(l); };
      actions.appendChild(edit);

      var notRel = document.createElement('button');
      notRel.className = 'btn btn-danger';
      notRel.textContent = 'לא רלוונטי';
      notRel.onclick = function () { openNotRelevantReasonModal(l); };
      actions.appendChild(notRel);

      var remove = document.createElement('button');
      remove.className = 'btn btn-danger';
      remove.textContent = 'הסר';
      remove.onclick = function () { openRemoveLeadModal(l); };
      actions.appendChild(remove);
    }
    return card;
  }

  // ---- Clients
  // The patient-type tabs of «מטופלים» (2026-11-18): «הכול» + the three types of
  // public/patient-type.js, each with its count of ACTIVE patients (search and the
  // service filter below do not change the counts).
  var CLIENT_TYPE_TABS = ['all', 'day_community', 'individual', 'psychiatric'];
  function isListedClient(c) {
    // Both inactive kinds live in the מטופלים לא פעילים tab, not here.
    return !(c.status === 'סיים טיפול' || c.status === 'לא פעיל');
  }
  function renderClientTypeTabs(active) {
    var el = $('#clientTypeTabs');
    if (!el) return;
    el.innerHTML = '';
    var api = patientTypeApi();
    // Module missing: no split is possible, so no tabs are offered (everything is «הכול»).
    el.hidden = !api;
    if (!api) return;
    var counts = api.counts(active, state.oneTimeSessions);
    CLIENT_TYPE_TABS.forEach(function (id) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ctt' + (state.clientType === id ? ' active' : '');
      b.dataset.clientType = id;
      b.setAttribute('aria-pressed', state.clientType === id ? 'true' : 'false');
      var name = id === 'all' ? 'הכול' : api.label(id);
      b.innerHTML = escapeHtml(name) + ' <span class="ctt-count">' + (counts[id] || 0) + '</span>';
      b.onclick = function () {
        state.clientType = id;
        state.clientTab = 'all';   // a service filter from another type would hide everyone
        renderClients();
      };
      el.appendChild(b);
    });
  }
  function matchesClientType(c) {
    if (state.clientType === 'all' || !patientTypeApi()) return true;
    return patientTypeOf(c).type === state.clientType;
  }
  function matchesServiceTab(c, tab) {
    if (tab === 'all') return true;
    // Day-center tab carries the new label; match old "מרכז יום" rows too.
    return tab === DAY_CENTER_LABEL ? hasDayCenter(c.serviceType) : parseServices(c.serviceType).indexOf(tab) !== -1;
  }

  // ---- Clients
  function renderClients() {
    renderDuplicateReport();
    if (CLIENT_TYPE_TABS.indexOf(state.clientType) < 0) state.clientType = 'all';
    var active = state.clients.filter(isListedClient);
    renderClientTypeTabs(active);
    var inType = active.filter(matchesClientType);
    // Service filter: only the treatment types that occur in this tab (all of
    // them under «הכול»); hidden when it could not narrow anything.
    var services = state.clientType === 'all' ? SERVICE_TYPES : SERVICE_TYPES.filter(function (s) {
      return inType.some(function (c) { return matchesServiceTab(c, s); });
    });
    if (state.clientTab !== 'all' && services.indexOf(state.clientTab) < 0) state.clientTab = 'all';
    var tabsEl = $('#clientTabs');
    tabsEl.innerHTML = '';
    tabsEl.hidden = state.clientType !== 'all' && services.length < 2;
    var tabs = [{ id: 'all', label: 'הכול' }].concat(services.map(function (s) { return { id: s, label: s }; }));
    tabs.forEach(function (t) {
      var b = document.createElement('button');
      b.className = 'ct' + (state.clientTab === t.id ? ' active' : '');
      b.textContent = t.label;
      b.onclick = function () { state.clientTab = t.id; renderClients(); };
      tabsEl.appendChild(b);
    });
    var list = $('#clientsList');
    list.innerHTML = '';
    var q = state.clientSearch.trim().toLowerCase();
    var visible = inType.filter(function (c) {
      if (!matchesServiceTab(c, state.clientTab)) return false;
      if (q && c.name.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    // Urgency sort: red (overdue) first, then renewals by soonest, everyone
    // else stable. renewalInfo() is computed ONCE per card here and reused —
    // the sort never recomputes urgency independently of the banner.
    var decorated = visible.map(function (c, i) {
      var info = renewalInfo(c);
      return { client: c, tier: urgencyTier(info.status), daysLeft: info.daysLeft, index: i };
    });
    decorated.sort(compareCardUrgency);
    decorated.forEach(function (d) { list.appendChild(clientCard(d.client)); });
    if (!decorated.length) list.innerHTML = '<div class="panel">אין מטופלים להצגה.</div>';
  }

  // Card chip: the patient's type under «הכול», and «ידני» wherever Vered's override decided.
  function patientTypeChipHtml(c) {
    var api = patientTypeApi();
    if (!api) return '';
    var pt = patientTypeOf(c);
    var showType = state.clientType === 'all';
    if (!showType && !pt.manual) return '';
    var text = (showType ? api.label(pt.type) : '') + (pt.manual ? (showType ? ' · ' : '') + 'ידני' : '');
    return '<span class="chip chip-patient-type" data-patient-type="' + escapeHtml(pt.type) + '"' +
      (pt.manual ? ' title="סוג המטופל נקבע ידנית ב«עריכה»"' : '') + '>' + escapeHtml(text) + '</span>';
  }

  function statusClass(s) {
    if (s === 'פעיל') return 'status-active';
    if (s === 'הפסקה זמנית') return 'status-pause';
    return 'status-done';
  }

  // Amber «חסר טלפון» / «טלפון לא תקין» chip: this client has no canonical
  // mobile on `phone` / treatmentContactPhone, so getTreatmentPlans emits
  // phone:'' + phoneIssue and the E-Zone Therapists roster cannot show them.
  // SAME rule as the feed (public/phone-issue.js, parity-tested against
  // Code.gs). Advisory only: '' if the module failed to load.
  function phoneIssueChipHtml(c) {
    var mod = (typeof self !== 'undefined' && self.EzonePhoneIssue) || null;
    if (!mod || typeof mod.cardPhoneIssue !== 'function') return '';
    var issue = mod.cardPhoneIssue(c);
    if (!issue) return '';
    return '<span class="chip chip-phone-issue" title="' + escapeHtml(mod.PHONE_ISSUE_HINT) + '">⚠ ' +
      escapeHtml(mod.PHONE_ISSUE_LABELS[issue] || '') + '</span>';
  }

  function clientCard(c) {
    var card = document.createElement('div');
    card.className = 'client-card';
    var services = parseServices(c.serviceType);
    var locationChip = c.location ? '<span class="chip">' + escapeHtml(c.location) + '</span>' : '';
    var phoneChip = c.phone ? '<span class="chip">📞 ' + escapeHtml(c.phone) + '</span>' : '';
    var phoneIssueChip = phoneIssueChipHtml(c);
    var assignedChip = c.assignedTo ? '<span class="chip">משוייך: ' + escapeHtml(c.assignedTo) + '</span>' : '';
    var patientTypeChip = patientTypeChipHtml(c);

    // Monthly session-credit balance (server-managed): cancelled-by-therapist
    // sessions bank a credit; a session beyond the monthly quota spends one.
    var credits = toNum(c.creditsOwed) || 0;
    var creditRow = '<div class="cc-line"><span class="cc-k">קרדיט מפגשים</span>' +
      '<span class="cc-v' + (credits > 0 ? ' credit-pos' : '') + '">' + credits + '</span></div>' +
      // 2026-11-16: every reported session of this patient — took place / did not, why, and what
      // it did to the account. SessionLog is a money read, so an operational session has no button.
      (!isOpsScope() && window.SessionOutcome
        ? '<div class="cc-line"><button type="button" class="chip chip-btn cc-sessions-btn" data-action="client-sessions" ' +
            'title="כל מפגש שדווח: התקיים / לא התקיים, הסיבה, וההשפעה על חשבון המטופל/ת">📋 מפגשים שדווחו</button></div>'
        : '');

    // Treatment-type rows (name + frequency). Weekly unit here is corrected to a
    // per-type unit (psychiatric = monthly) in the dedicated unit-fix commit.
    var breakdown = parseSessionsBreakdown(c.sessionsPerWeek, c.serviceType);
    var planUnits = c.sessionsUnit || parseSessionsUnits(c.sessionsPerWeek);
    var planRows = services.map(function (s) {
      var n = breakdown[s];
      var freq = (n || n === 0) ? n + '/' + sessionUnitFor(s, planUnits) : '';
      var label = serviceLabel(s);
      // טיפול משלים carries its subtype label (render-time Hebrew for the stable key).
      if (s === COMPLEMENTARY_LABEL && complementaryLabel(c.complementaryType)) {
        label += ' — ' + complementaryLabel(c.complementaryType);
      }
      return '<div class="cc-line"><span class="cc-k">' + escapeHtml(label) + '</span>' +
             '<span class="cc-v">' + freq + '</span></div>';
    }).join('');
    // שני מטפלים לפרטני — shown when assigned.
    var planTherapists = privateTherapistsArray(c.privateTherapists);
    if (planTherapists.length) {
      planRows += '<div class="cc-line"><span class="cc-k">מטפלים — פרטני</span>' +
        '<span class="cc-v">' + escapeHtml(planTherapists.join(' · ')) + '</span></div>';
    }
    if (!planRows) planRows = '<div class="cc-line cc-muted">לא נקבעו מפגשים</div>';

    var hooLabelClient = houseOfOriginLabel(c.house_of_origin);
    var hooRow = hooLabelClient
      ? '<div class="cc-line"><span class="cc-k">בית מוצא</span><span class="cc-v">' + escapeHtml(hooLabelClient) + '</span></div>'
      : '';
    // תאריך סיום מתוכנן (planned discharge) — shown only when set.
    var plannedExitRow = c.plannedExitDate
      ? '<div class="cc-line"><span class="cc-k">סיום מתוכנן</span><span class="cc-v">' + escapeHtml(displayDate(c.plannedExitDate)) + '</span></div>'
      : '';
    // בית מועדף — shown only when set.
    var preferredHouseRow = c.preferredHouse
      ? '<div class="cc-line"><span class="cc-k">בית מועדף</span><span class="cc-v">' + escapeHtml(c.preferredHouse) + '</span></div>'
      : '';

    // Monthly base-payment status for the CURRENT month. Driven by the same
    // per-month payment row the גבייה tab uses (paymentForClientOn) so both
    // tabs stay consistent. For editors it is a toggle button: unpaid/partial →
    // mark paid, paid → revert to unpaid (both via persistPayment).
    var paidChipHtml = '';
    var paidOnRow = '';
    // OP-CRM-3A: an operational session has no payment data — no paid/unpaid
    // chip, no mark-paid action (the server would refuse it anyway).
    if (c.status !== 'סיים טיפול' && !isOpsScope()) {
      // Paid-up follows the BILLING CYCLE, not the calendar month: a cycle
      // paid on 31/8 that runs to 30/09 has no September calendar-month row,
      // yet the package is fully paid. packagePaidState reads the same
      // nextBillingDate anchor the renewal banner counts to, so the chip and
      // the banner can never disagree again.
      var pkg = packagePaidState(c, today());
      // A future anchor is a schedule, not a payment receipt. In particular a
      // client-first save can advance it before its payment succeeds. Preserve
      // the cycle calculation, but make missing source evidence explicit.
      var cycleRow = pkg.paid
        ? paymentForClientOn(c, prevCycleDueDateBefore(c, pkg.until) || pkg.until)
        : null;
      var cycleId = cycleRow && cycleRow.id;
      if (pkg.paid) cycleRow = confirmedPackagePayment(c, pkg.until, cycleRow);
      var needsPaymentCheck = pkg.paid && !cycleRow;
      // A custom multi-cycle payment can live under another month. Show its
      // confirmation, but edit it in billing: the legacy quick-toggle chooses
      // its own row and must not silently undo a different payment.
      var customPaidCycle = cycleRow && cycleRow.id !== cycleId;
      var untilDM = pkg.until ? pkg.until.slice(8, 10) + '/' + pkg.until.slice(5, 7) : '';
      if (needsPaymentCheck) {
        // Editors can record the missing confirmed payment for THIS cycle in
        // one explicit, confirmed step (payment-verify fix). The anchor is not
        // moved; the row id is the cycle's own base id.
        paidChipHtml = state.role === 'editor' && !!missingCyclePayment(c, today())
          ? '<button type="button" class="chip chip-payment-review month-pay-btn" data-action="confirm-cycle-payment" title="קיים תאריך גבייה עתידי, אך אין רישום תשלום מאושר למחזור זה. לחיצה תרשום את התשלום למחזור הנוכחי (אחרי אישור).">נדרש אימות תשלום — לרישום ✓</button>'
          : '<span class="chip chip-payment-review" role="status" title="קיים תאריך גבייה עתידי, אך אין רישום תשלום מאושר למחזור זה. יש לבדוק בגבייה לפני פעולה נוספת.">נדרש אימות תשלום</span>';
      } else if (customPaidCycle) {
        paidChipHtml = '<span class="chip chip-paid" title="מאושר לפי תקופת הכיסוי הרשומה; לתיקון התשלום יש לפתוח גבייה">שולם עד ' + untilDM + '</span>';
      } else if (state.role === 'editor') {
        paidChipHtml = pkg.paid
          ? '<button type="button" class="chip chip-paid month-pay-btn" data-action="mark-month-unpaid" title="החבילה הנוכחית שולמה; גבייה הבאה ' + displayDate(pkg.until) + '">שולם עד ' + untilDM + ' ✓</button>'
          : '<button type="button" class="chip chip-unpaid month-pay-btn" data-action="mark-month-paid" title="סמן את החבילה כשולמה — יזיז את גבייה הבאה למחזור הבא">לא שולם ✓</button>';
      } else {
        paidChipHtml = pkg.paid
          ? '<span class="chip chip-paid">שולם עד ' + untilDM + '</span>'
          : '<span class="chip chip-unpaid">לא שולם</span>';
      }
      // שולם ב: the payment date of the row covering the CURRENT cycle — the
      // cycle one month before the advanced anchor (that row's due date is the
      // pre-advance anchor). Falls back to the client's own stamped paymentDate.
      var cyclePaidOn = '';
      if (pkg.paid && !needsPaymentCheck) {
        cyclePaidOn = (cycleRow.status === 'paid' && cycleRow.paymentDate) || c.paymentDate || '';
      }
      paidOnRow = cyclePaidOn
        ? '<div class="cc-line"><span class="cc-k">שולם ב</span><span class="cc-v">' + displayDate(cyclePaidOn) + '</span></div>'
        : '';
    }
    var nextBillRow = c.nextBillingDate
      ? '<div class="cc-line cc-line-hot"><span class="cc-k">גבייה הבאה</span><span class="cc-v">' + displayDate(c.nextBillingDate) + '</span></div>'
      : '';
    // OP-BILL-01: NEVER claim that Clients.nextBillingDate proves paid coverage.
    // The ledger's per-receipt period wins; legacy periods auto-stamped from a
    // different billing day cannot distinguish prepay from month-from-payment,
    // so show a review rather than invent verified cash or change the ledger.
    var paidReview = CL && typeof CL.paidThroughReview === 'function'
      ? CL.paidThroughReview(c, state.payments, today()) : null;
    if (paidReview && c.status !== 'סיים טיפול') {
      if (paidReview.state === 'confirmed') {
        // "שולם עד" is INCLUSIVE. גבייה הבאה is the following day, NOT the
        // same displayed date. The quick toggle works by old due-cycle ids;
        // financial corrections must use the existing גבייה editor instead.
        paidChipHtml = '<span class="chip chip-paid" title="תקופת הכיסוי אומתה מול רשומות התשלום">שולם עד ' +
          escapeHtml(displayDate(paidReview.confirmedEnd)) + ' ✓</span>';
        nextBillRow = '<div class="cc-line cc-line-hot"><span class="cc-k">גבייה הבאה</span><span class="cc-v">' +
          escapeHtml(displayDate(paidReview.nextCollection)) + '</span></div>';
      } else if (paidReview.state === 'review') {
        var canConfirmMissingReceipt = paidReview.reason === 'future_anchor_without_receipt' &&
          state.role === 'editor' && !!missingCyclePayment(c, today());
        if (!canConfirmMissingReceipt) paidChipHtml = paidReview.confirmedEnd
          ? '<span class="chip chip-paid">כיסוי מאומת עד ' + escapeHtml(displayDate(paidReview.confirmedEnd)) + '</span>' +
            '<span class="chip chip-payment-review" title="מועד הגבייה הרשום אינו תואם לתקופת הכיסוי המאומתת">נדרשת התאמת גבייה</span>'
          : '<span class="chip chip-payment-review" role="status" title="תאריך התשלום לבדו אינו מאמת תקופת כיסוי כאשר מחזור החיוב שונה או חסר מקור">נדרש בירור תקופת תשלום</span>';
        nextBillRow = paidReview.nextCollection
          ? '<div class="cc-line cc-line-hot"><span class="cc-k">גבייה הבאה לפי כיסוי מאומת</span><span class="cc-v">' +
              escapeHtml(displayDate(paidReview.nextCollection)) + '</span></div>'
          : (paidReview.candidateNext
              ? '<div class="cc-line"><span class="cc-k">חודש מתאריך התשלום (לבירור)</span><span class="cc-v">' +
                  escapeHtml(displayDate(paidReview.candidateNext)) + '</span></div>'
              : '');
        if (paidReview.registeredNext) nextBillRow += '<div class="cc-line"><span class="cc-k">מועד גבייה רשום (לבדיקה)</span><span class="cc-v">' +
          escapeHtml(displayDate(paidReview.registeredNext)) + '</span></div>';
      }
      // For confirmed/reviewed rows the reported paid date is from an actual
      // receipt; never borrow another payment's date from Clients.paymentDate.
      if ((paidReview.state === 'confirmed' || paidReview.state === 'review') && paidReview.paidDate) {
        paidOnRow = '<div class="cc-line"><span class="cc-k">שולם ב</span><span class="cc-v">' +
          escapeHtml(displayDate(paidReview.paidDate)) + '</span></div>';
      }
    }

    var startRow = c.startDate
      ? '<div class="cc-line"><span class="cc-k">תחילת טיפול</span><span class="cc-v">' + displayDate(c.startDate) + '</span></div>'
      : '';

    // Extra charges (active only) — additional treatments layered on the base
    // package. Rendered INSIDE the treatment panel; only present when the patient
    // has active charges, so empty cards stay clean. Carries the × remove control.
    var activeCharges = state.charges.filter(function (ch) {
      return ch.clientId === c.id && ch.active !== false;
    });
    var chargesHtml = '';
    if (activeCharges.length) {
      var items = activeCharges.map(function (ch) {
        var label;
        if (ch.billingType === 'monthly') {
          var day = ch.billingDay || dayOfMonth(ch.chargeDate) || '';
          label = 'חודשי: ' + escapeHtml(ch.description) + ' — ' + money(ch.amount) +
                  (day ? ' (יום ' + day + ')' : '');
        } else {
          label = 'חד-פעמי: ' + escapeHtml(ch.description) + ' — ' + money(ch.amount) +
                  (ch.chargeDate ? ' (' + displayDate(ch.chargeDate) + ')' : '');
        }
        var status = chargeStatusFor(c, ch);
        var statusLabel = status === 'paid' ? 'שולם' : status === 'partial' ? 'שולם חלקית' : 'לא שולם';
        // Editors get a clickable toggle (paid ⇄ unpaid); viewers see a static badge.
        var statusBadge = state.role === 'editor'
          ? '<button type="button" class="charge-status charge-status-' + status + ' charge-status-toggle" data-charge-toggle="' + escapeHtml(ch.id) + '" title="' + (status === 'paid' ? 'בטל סימון תשלום' : 'סמן כשולם') + '">' + statusLabel + '</button>'
          : '<span class="charge-status charge-status-' + status + '">' + statusLabel + '</span>';
        // Editors also get an ✏️ edit action (correct a wrong amount/type/etc.);
        // it opens a small modal and saves via the SAME charge row (stable id).
        var editBtn = state.role === 'editor'
          ? '<button type="button" class="charge-edit edit-only" title="ערוך חיוב" data-charge-edit="' + escapeHtml(ch.id) + '">✏️</button>'
          : '';
        return '<li class="charge-row" data-charge-id="' + escapeHtml(ch.id) + '">' +
          '<span class="charge-label">' + label + '</span>' +
          statusBadge +
          editBtn +
          '<button type="button" class="charge-remove edit-only" title="הסר חיוב" data-charge-remove="' + escapeHtml(ch.id) + '">×</button>' +
          '</li>';
      }).join('');
      chargesHtml = '<ul class="client-charges">' + items + '</ul>';
    }

    // כספים (right, RTL reads first): ALL money/financial content lives here —
    // the monthly package amount + paid chip + dated rows AND the extra-charge
    // rows (חד-פעמי/חודשי chips with paid-toggle + edit/remove). Nothing financial
    // renders in the left plan panel anymore.
    var moneyPanel;
    if (isPerSession(c)) {
      // תשלום לפי טיפול: no package cycle — no paid / unpaid chip, no «גבייה הבאה»,
      // no overdue banner. The amount (if any) is the price of ONE session.
      moneyPanel =
        '<div class="cc-panel cc-money cc-money-per-session">' +
          '<div class="cc-panel-title">כספים</div>' +
          '<div class="cc-chips"><span class="chip chip-per-session" title="משלם/ת לפני כל טיפול — ללא מחזור חידוש, ללא גבייה חודשית">משלם/ת לפי טיפול</span>' +
            (isPsychiatricOnly(c) ? '<span class="chip chip-psy-as-needed" title="מגיע/ה לפי צורך — כל ביקור נרשם ומשולם בנפרד (טיפול חד פעמי)">מעקב פסיכיאטרי לפי צורך</span>' : '') +
          '</div>' +
          (toNum(c.pricePerSession) > 0 ? '<div class="cc-amount">' + money(c.pricePerSession) + '<span class="cc-amount-sub">מחיר לטיפול</span></div>' : '') +
          startRow +
          chargesHtml +
        '</div>';
    } else {
      // One-click SUGGESTION only (never automatic): a פרטני-only client with no paid
      // package cycle may really be paying per visit — Vered decides.
      var suggestChip = state.role === 'editor' && !isOpsScope() && suggestPerSession(c)
        ? (isPsychiatricOnly(c)
          ? '<button type="button" class="chip chip-suggest-per-session chip-suggest-psy" data-action="suggest-per-session" title="מעקב פסיכיאטרי בלבד — אם המטופל/ת מגיע/ה לפי צורך ומשלם/ת על כל ביקור, אין חבילה חודשית ואין «עצור טיפול»">מעקב פסיכיאטרי לפי צורך? לסמן כתשלום לפי טיפול</button>'
          : '<button type="button" class="chip chip-suggest-per-session" data-action="suggest-per-session" title="מטופל/ת פרטני ללא חבילה ששולמה — לסמן כתשלום לפי טיפול?">סמן כתשלום לפי טיפול?</button>')
        : '';
      moneyPanel =
        '<div class="cc-panel cc-money">' +
          '<div class="cc-panel-title">כספים</div>' +
          '<div class="cc-amount">' + money(c.pricePerSession) +
            '<span class="cc-amount-sub">חבילה חודשית</span></div>' +
          ((paidChipHtml || suggestChip) ? '<div class="cc-chips">' + paidChipHtml + suggestChip + '</div>' : '') +
          paidOnRow + nextBillRow + startRow +
          chargesHtml +
        '</div>';
    }

    // תוכנית טיפול (left): treatment-type rows, session credit, בית מוצא. Purely
    // clinical/plan content — money moved out to the right כספים panel.
    var planPanel =
      '<div class="cc-panel cc-plan">' +
        '<div class="cc-panel-title">תוכנית טיפול</div>' +
        planRows +
        creditRow +
        hooRow +
        plannedExitRow +
        preferredHouseRow +
      '</div>';

    // Renewal status banner (overdue / due soon)
    var renewBannerHtml = '';
    var renew = renewalInfo(c);
    if (renew.status === 'overdue') {
      card.classList.add('client-card-stop');
      renewBannerHtml = renew.balance
        ? '<div class="card-banner card-banner-stop">🛑 עצור טיפול — יתרה ' + escapeHtml(money(renew.balance.balance)) + ' לא שולמה (הייתה אמורה להיות משולמת עד ' + escapeHtml(displayDate(renew.balance.until)) + ')</div>'
        : '<div class="card-banner card-banner-stop">🛑 עצור טיפול — לא שולם עבור החודש הנוכחי</div>';
    } else if (renew.status === 'balance_pending') {
      card.classList.add('client-card-warn');
      renewBannerHtml = '<div class="card-banner card-banner-warn card-banner-balance">💳 שולם חלקית — יתרה ' + escapeHtml(money(renew.balance.balance)) +
        ' עד ' + escapeHtml(displayDate(renew.balance.until)) + '</div>';
    } else if (renew.status === 'due_soon') {
      card.classList.add('client-card-warn');
      var dl = renew.daysLeft;
      var txt = dl === 0 ? 'חידוש היום' : dl === 1 ? 'חידוש מחר' : 'חידוש בעוד ' + dl + ' ימים';
      renewBannerHtml = '<div class="card-banner card-banner-warn">⏰ ' + txt + ' (' + displayDate(renew.renewalDate) + ')</div>';
    }

    card.innerHTML =
      renewBannerHtml +
      '<div class="cc-top">' +
        '<div class="client-head">' +
          '<div class="client-name">' + escapeHtml(c.name) + '</div>' +
          '<span class="status-badge ' + statusClass(c.status) + '">' + escapeHtml(c.status) + '</span>' +
        '</div>' +
        ((patientTypeChip || phoneChip || phoneIssueChip || locationChip || assignedChip) ? '<div class="client-meta">' + patientTypeChip + phoneChip + phoneIssueChip + locationChip + assignedChip + '</div>' : '') +
      '</div>' +
      '<div class="cc-body">' + moneyPanel + planPanel + '</div>' +
      otsPanelHtml(c) +
      crmBlockHtml('client', c) +
      '<div class="client-actions edit-only"></div>';

    var sessionsBtn = $('[data-action="client-sessions"]', card);
    if (sessionsBtn) sessionsBtn.addEventListener('click', function () { openClientSessionsModal(c); });

    if (state.role === 'editor') {
      var actions = $('.client-actions', card);

      // Consolidated card actions — exactly three primary buttons, in this order:
      //   עריכה | חידוש ותשלום | + הוסף טיפול
      // The former standalone "שינוי חבילה" button is gone; package changes now live
      // inside the חידוש ותשלום modal (one save = renewal + any package change).
      var editBtn = document.createElement('button');
      editBtn.className = 'btn btn-ghost';
      editBtn.textContent = 'עריכה';
      editBtn.title = 'ערוך פרטי טיפול';
      editBtn.onclick = function () { openEditClientModal(c); };
      actions.appendChild(editBtn);

      var renewBtn = document.createElement('button');
      renewBtn.className = 'btn btn-ghost edit-only';
      renewBtn.textContent = 'חידוש ותשלום';
      renewBtn.title = 'רשום תשלום מראש לחודש הבא, עדכן את הסכום החודשי ואת החבילה';
      renewBtn.onclick = function () { busyRun(renewBtn, function () { return openRenewModal(c); }); };
      actions.appendChild(renewBtn);

      // «זיכוי» (2026-12-03): credits of an active patient — full money scope only (the server's gate decides)
      if (!isOpsScope() && CL && c.status !== 'סיים טיפול' && c.status !== 'לא פעיל') {
        var creditBtn = document.createElement('button');
        creditBtn.className = 'btn btn-ghost edit-only cc-credit-btn';
        creditBtn.textContent = 'זיכוי';
        creditBtn.title = 'זיכוי למטופל/ת — תשלום יתר באשפוז, מפגשים שלא התקיימו או הנחה; קיזוז מהתשלום הבא או החזר כספי';
        creditBtn.onclick = function () { busyRun(creditBtn, function () { return openActiveCreditModal(c); }); };
        actions.appendChild(creditBtn);
      }

      var addChargeBtn = document.createElement('button');
      addChargeBtn.className = 'btn btn-ghost edit-only';
      addChargeBtn.textContent = '+ הוסף טיפול';
      addChargeBtn.title = 'הוסף חיוב חד-פעמי או חודשי';
      addChargeBtn.onclick = function () { busyRun(addChargeBtn, function () { return openAddChargeModal(c); }); };
      actions.appendChild(addChargeBtn);

      // «+ טיפול חד פעמי» (2026-11-11): one scheduled session priced from the catalog,
      // with its own charge. Full money scope only (the server refuses it for ops too).
      if (!isOpsScope() && window.OneTimeSessions) {
        var otsBtn = document.createElement('button');
        otsBtn.className = 'btn btn-ghost edit-only cc-ots-btn';
        otsBtn.textContent = '+ טיפול חד פעמי';
        otsBtn.title = 'קביעת טיפול בודד (מחוץ לחבילה) — מחיר מהקטלוג, חיוב ותיאום מטפל/ת';
        otsBtn.onclick = function () { busyRun(otsBtn, function () { return openOtsModal(c); }); };
        actions.appendChild(otsBtn);
      }
      $$('[data-ots-act]', card).forEach(function (btn) {
        btn.addEventListener('click', function () {
          busyRun(btn, function () { return otsAction(c, btn.getAttribute('data-ots-act'), btn.getAttribute('data-ots-id')); });
        });
      });

      // «💰 הצעת מחיר» — ורד / סנדרה (display rule; the server's catalog privilege decides): the shared new-offer
      // form opens INSIDE the card with this client locked as the target.
      if (OFFER_FORM_USERS.indexOf(state.user) >= 0 && !isOpsScope() && window.PackagePricing) {
        var offerBtn = document.createElement('button');
        offerBtn.className = 'btn btn-ghost edit-only cc-offer-btn';
        offerBtn.textContent = '💰 הצעת מחיר';
        offerBtn.title = 'הצעת מחיר חדשה למטופל/ת זה/זו (נפתחת כאן בכרטיס)';
        offerBtn.setAttribute('aria-expanded', 'false');
        offerBtn.onclick = function () { toggleCardOfferForm(card, c); offerBtn.setAttribute('aria-expanded', $('.cc-offer-host', card).hidden ? 'false' : 'true'); };
        actions.appendChild(offerBtn);
        var offerHost = document.createElement('div');
        offerHost.className = 'cc-offer-host pkg-root';
        offerHost.hidden = true;
        card.appendChild(offerHost);
      }

      // Wire × buttons on the inline charge list.
      $$('[data-charge-remove]', card).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var chargeId = btn.getAttribute('data-charge-remove');
          busyRun(btn, function () { return handleRemoveCharge(chargeId); });
        });
      });

      // Wire the extra-charge status badges as paid ⇄ unpaid toggles (editor only).
      $$('[data-charge-toggle]', card).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var chargeId = btn.getAttribute('data-charge-toggle');
          var ch = state.charges.find(function (x) { return x.id === chargeId; });
          if (ch) busyRun(btn, function () { return setChargePaid(c, ch); });
        });
      });

      // Wire the ✏️ edit action on each charge row (editor only) → prefilled modal.
      $$('[data-charge-edit]', card).forEach(function (btn) {
        btn.addEventListener('click', function () {
          var chargeId = btn.getAttribute('data-charge-edit');
          var ch = state.charges.find(function (x) { return x.id === chargeId; });
          if (ch) busyRun(btn, function () { return openEditChargeModal(c, ch); });
        });
      });

      // Wire the monthly payment toggle button (editor only): paid ⇄ unpaid.
      var payBtn = $('[data-action="mark-month-paid"]', card);
      if (payBtn) payBtn.addEventListener('click', function () { busyRun(payBtn, function () { return setCurrentMonthPaid(c, true); }); });
      var unpayBtn = $('[data-action="mark-month-unpaid"]', card);
      if (unpayBtn) unpayBtn.addEventListener('click', function () { busyRun(unpayBtn, function () { return setCurrentMonthPaid(c, false); }); });
      var verifyBtn = $('[data-action="confirm-cycle-payment"]', card);
      if (verifyBtn) verifyBtn.addEventListener('click', function () { confirmCyclePayment(c, verifyBtn); });
      // «סמן כתשלום לפי טיפול?» — one click flips THIS client only (optimistic, rolled back on failure).
      var suggestBtn = $('[data-action="suggest-per-session"]', card);
      if (suggestBtn) suggestBtn.addEventListener('click', function () { busyRun(suggestBtn, function () { return setBillingMode(c, 'per_session'); }); });

      var statusSel = document.createElement('select');
      ['פעיל', 'הפסקה זמנית'].forEach(function (opt) {
        var o = document.createElement('option');
        o.value = opt; o.textContent = opt;
        if (c.status === opt) o.selected = true;
        statusSel.appendChild(o);
      });
      statusSel.onchange = function () {
        // Optimistic: apply + render now, persist in background, roll back the
        // status (and re-sync the select) on failure.
        var prevStatus = c.status;
        c.status = statusSel.value;
        render();
        busyRun(statusSel, function () {
          return persist()
            .then(function () { toast('עודכן'); })
            .catch(function (e) {
              c.status = prevStatus;
              render();
              toast('שמירה נכשלה: ' + e.message, true);
            });
        });
      };
      statusSel.className = 'btn';
      actions.appendChild(statusSel);

      var endBtn = document.createElement('button');
      endBtn.className = 'btn btn-danger';
      endBtn.textContent = 'סיים טיפול';
      endBtn.onclick = function () { openExitModal(c); };
      actions.appendChild(endBtn);

      var del = document.createElement('button');
      del.className = 'btn btn-danger';
      del.textContent = '✕';
      del.title = 'מחיקה לצמיתות';
      del.onclick = function () {
        if (!confirm('למחוק לצמיתות את ' + c.name + '?')) return;
        var deletedId = c.id;
        state.clients = state.clients.filter(function (x) { return x.id !== deletedId; });
        // Also drop this patient's charge rows so they can't become orphans.
        state.charges = state.charges.filter(function (ch) { return ch.clientId !== deletedId; });
        busyRun(del, function () {
          return persist({ explicitRemovedIds: [deletedId] })
            .then(function () { return persistRemoveChargesForClient(deletedId); })
            .then(function () { return removePaymentsForClient(deletedId); })
            .then(function () { toast('נמחק'); render(); })
            .catch(function (e) { toast('שגיאה: ' + e.message, true); render(); });
        });
      };
      actions.appendChild(del);
    }
    return card;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // --- actions -----------------------------------------------------------
  function moveLead(id, newStage) {
    var lead = state.leads.find(function (l) { return l.id === id; });
    if (!lead) return;
    lead.stage = newStage;
    return persist().then(function () { toast('הועבר'); render(); }).catch(function (e) { toast('שגיאה: ' + e.message, true); });
  }

  // ---- 'Not relevant' reason flow ----
  // When the user clicks "לא רלוונטי" on a lead, a small modal asks her to
  // pick ONE of three fixed reasons before the lead is moved. The reason
  // is stored on the lead as `not_relevant_reason` for later reporting.
  // See docs/SPEC-lead-not-relevant-reason.md for the full design.
  var NOT_RELEVANT_REASON_LABELS = {
    never_relevant:     'לא היה רלוונטי מלכתחילה',
    stopped_from_house: 'המשיך מאחד הבתים והפסיק',
    stopped_new:        'ליד חדש שהתחיל והפסיק'
  };
  function notRelevantReasonLabel(v) {
    var s = String(v == null ? '' : v).trim();
    return NOT_RELEVANT_REASON_LABELS[s] || '';
  }
  var notRelevantLeadId = null;
  var removingLeadId = null;
  function openNotRelevantReasonModal(lead) {
    notRelevantLeadId = lead.id;
    var form = $('#notRelevantReasonForm');
    if (form) form.reset();
    $('#notRelevantReasonModal').hidden = false;
  }
  function closeNotRelevantReasonModal() {
    var m = $('#notRelevantReasonModal');
    if (m) m.hidden = true;
    notRelevantLeadId = null;
  }

  function openRemoveLeadModal(lead) {
    removingLeadId = lead.id;
    $('#removeLeadModal').hidden = false;
  }

  function closeRemoveLeadModal() {
    var m = $('#removeLeadModal');
    if (m) m.hidden = true;
    removingLeadId = null;
  }

  var pendingDuplicateLead = null;
  function openDuplicateLeadModal(existingLead, onConfirm) {
    pendingDuplicateLead = { existing: existingLead, onConfirm: onConfirm };
    var nameEl = $('#duplicateLeadExistingName');
    if (nameEl) nameEl.textContent = (existingLead && existingLead.name) ? existingLead.name : '';
    var m = $('#duplicateLeadModal');
    if (m) m.hidden = false;
  }
  function closeDuplicateLeadModal() {
    var m = $('#duplicateLeadModal');
    if (m) m.hidden = true;
    pendingDuplicateLead = null;
  }

  function readLeadFormFields(form) {
    var fd = new FormData(form);
    var group = $('[data-group="serviceType"]', form);
    var services = readServiceGroup(group);
    return {
      name: (fd.get('name') || '').trim(),
      phone: normalizePhone(fd.get('phone') || ''),
      serviceType: formatServices(services),
      location: (fd.get('location') || ''),
      note: (fd.get('note') || '').trim(),
      created: fd.get('created') || today(),
      house_of_origin: (fd.get('house_of_origin') || '').trim(),
      assignedTo: (fd.get('assignedTo') || '').trim(),
      contactName: (fd.get('contactName') || '').trim().slice(0, 80),
      contactPhone: normalizePhone(fd.get('contactPhone') || ''),
      contactRelation: leadFormRelation(fd)
    };
  }
  /* The relation the form holds: a list value, or the free text typed for «אחר». */
  function leadFormRelation(fd) {
    var rel = (fd.get('contactRelation') || '').trim();
    if (rel !== CONTACT_RELATION_OTHER) return rel;
    return ((fd.get('contactRelationOther') || '').trim() || CONTACT_RELATION_OTHER).slice(0, 40);
  }
  function updateLeadRelationOther(form) {
    var wrap = $('#leadContactRelationOtherWrap');
    if (wrap && form.contactRelation) wrap.hidden = form.contactRelation.value !== CONTACT_RELATION_OTHER;
  }
  function addLeadFromForm(form) {
    var f = readLeadFormFields(form);
    var lead = {
      id: uid(), name: f.name, phone: f.phone,
      serviceType: f.serviceType, location: f.location,
      note: f.note, stage: 'new', sessionsPerWeek: '',
      pricePerSession: '', startDate: '',
      created: f.created, introDateTime: '',
      paymentStatus: '', paymentDate: '', nextBillingDate: '',
      house_of_origin: f.house_of_origin,
      assignedTo: f.assignedTo,
      contactName: f.contactName, contactPhone: f.contactPhone, contactRelation: f.contactRelation
    };
    state.leads.push(lead);
    return lead;
  }
  function updateLeadFromForm(lead, form) {
    var f = readLeadFormFields(form);
    lead.name = f.name; lead.phone = f.phone;
    lead.serviceType = f.serviceType; lead.location = f.location;
    lead.note = f.note; lead.created = f.created;
    if (f.house_of_origin) lead.house_of_origin = f.house_of_origin;
    if (f.assignedTo) lead.assignedTo = f.assignedTo;
    // the contact person may be cleared, so the three are always taken from the form
    lead.contactName = f.contactName; lead.contactPhone = f.contactPhone; lead.contactRelation = f.contactRelation;
  }

  // --- dynamic per-service sessions fields
  function renderSessionsHost(host, services, values, unitValues, planMeta) {
    host.innerHTML = '';
    var list = parseServices(services);
    if (!list.length) {
      var msg = document.createElement('div');
      msg.className = 'empty';
      msg.textContent = 'יש לבחור לפחות סוג טיפול אחד לפני קביעת מפגשים.';
      host.appendChild(msg);
      return;
    }
    var current = parseSessionsBreakdown(values, services);
    var units = unitValues || parseSessionsUnits(values);
    list.forEach(function (svc) {
      var label = document.createElement('label');
      label.textContent = 'תדירות הטיפול — ' + svc;
      var input = document.createElement('input');
      input.type = 'number'; input.min = '0'; input.step = '1'; input.required = true;
      input.dataset.service = svc;
      input.value = current[svc] != null ? current[svc] : '';
      label.appendChild(input);
      // Unit selector (per service). Defaults to the stored override if present,
      // else the by-type default (psychiatric → חודש, all others → שבוע).
      var unitSel = document.createElement('select');
      unitSel.dataset.serviceUnit = svc;
      SESSION_UNITS.forEach(function (unit) {
        var o = document.createElement('option');
        o.value = unit; o.textContent = unit;
        unitSel.appendChild(o);
      });
      unitSel.value = sessionUnitFor(svc, units);
      label.appendChild(unitSel);
      host.appendChild(label);
      // --- Plan metadata (client-backed forms only; planMeta carries the stored
      // values). Not rendered in the agreement / renewal / extra-charge hosts —
      // those flows do not persist these fields.
      if (planMeta && svc === COMPLEMENTARY_LABEL) {
        // טיפול משלים subtype — a closed menu (stable keys, Hebrew labels).
        var compLabel = document.createElement('label');
        compLabel.className = 'plan-meta';
        compLabel.textContent = 'סוג טיפול משלים';
        var compSel = document.createElement('select');
        compSel.dataset.complementaryType = '1';
        var blank = document.createElement('option');
        blank.value = ''; blank.textContent = '— בחרו סוג —';
        compSel.appendChild(blank);
        COMPLEMENTARY_TYPES.forEach(function (key) {
          var o = document.createElement('option');
          o.value = key; o.textContent = COMPLEMENTARY_HE[key];
          compSel.appendChild(o);
        });
        compSel.value = complementaryTypeOrBlank(planMeta.complementaryType);
        compLabel.appendChild(compSel);
        host.appendChild(compLabel);
      }
      if (planMeta && svc === 'פרטני') {
        // Two therapists for weekly טיפול פרטני ×2+: each weekly session has its
        // own therapist. Shown only while the frequency is 2+ a week; the picks
        // are kept (hidden) when the frequency drops, so a slip doesn't erase them.
        var stored = privateTherapistsArray(planMeta.privateTherapists);
        var wrap = document.createElement('div');
        wrap.className = 'plan-meta plan-therapists';
        wrap.dataset.privateTherapistsWrap = '1';
        // חיפוש מטפל/ת (2026-11-09): one search box filters BOTH pickers (a
        // picked name always stays visible). Enter puts a single match into the
        // first empty picker. A name missing from the roster can be added by a
        // full-scope user (names only — the rate cells stay blank). Nothing here
        // has a `name` attribute, so none of it is serialized with the form.
        var searchLabel = document.createElement('label');
        searchLabel.className = 'plan-therapist-search';
        searchLabel.textContent = 'חיפוש מטפל/ת';
        var search = document.createElement('input');
        search.type = 'search';
        search.dataset.therapistSearch = '1';
        search.placeholder = 'הקלידו שם…';
        search.autocomplete = 'off';
        searchLabel.appendChild(search);
        var addBtn = document.createElement('button');
        addBtn.type = 'button';
        addBtn.className = 'btn btn-ghost';
        addBtn.dataset.therapistAdd = '1';
        addBtn.hidden = true;
        searchLabel.appendChild(addBtn);
        wrap.appendChild(searchLabel);
        var therapistSelects = [];
        [0, 1].forEach(function (idx) {
          var tLabel = document.createElement('label');
          tLabel.textContent = 'מטפל/ת ' + (idx + 1) + ' — פרטני';
          var sel = document.createElement('select');
          sel.dataset.privateTherapist = String(idx + 1);
          fillTherapistOptions(sel, stored[idx] || '', '');
          tLabel.appendChild(sel);
          wrap.appendChild(tLabel);
          therapistSelects.push(sel);
        });
        host.appendChild(wrap);
        var refreshTherapistSearch = function () {
          var q = therapistQuery(search.value);
          therapistSelects.forEach(function (sel) { fillTherapistOptions(sel, sel.value, q); });
          var typed = therapistDisplayName(search.value);
          var exists = (state.therapistNames || []).some(function (n) { return therapistQuery(n) === therapistQuery(typed); });
          var canAdd = !isOpsScope() && typed.length >= 2 && !exists;
          addBtn.hidden = !canAdd;
          addBtn.textContent = canAdd ? '+ הוסף את «' + typed + '» לרשימת המטפלים' : '';
        };
        search.addEventListener('input', refreshTherapistSearch);
        search.addEventListener('keydown', function (ev) {
          if (ev.key !== 'Enter') return;
          ev.preventDefault(); // never submit the whole form from the search box
          var q = therapistQuery(search.value);
          var hits = (state.therapistNames || []).filter(function (n) { return q && therapistQuery(n).indexOf(q) >= 0; });
          if (hits.length !== 1) return;
          var target = therapistSelects.filter(function (sel) { return !sel.value; })[0];
          if (!target || therapistSelects.some(function (sel) { return sel.value === hits[0]; })) return;
          fillTherapistOptions(target, hits[0], '');
          target.value = hits[0];
          search.value = '';
          refreshTherapistSearch();
        });
        addBtn.addEventListener('click', function () {
          var typed = therapistDisplayName(search.value);
          if (!typed || addBtn.disabled) return;
          addBtn.disabled = true;
          apiPostAction('addTherapistToRoster', { name: typed })
            .then(function (res) {
              var name = (res && typeof res.name === 'string' && res.name) ? res.name : typed;
              if ((state.therapistNames || []).indexOf(name) < 0) {
                state.therapistNames = (state.therapistNames || []).concat([name])
                  .sort(function (a, b) { return a.localeCompare(b, 'he'); });
              }
              var target = therapistSelects.filter(function (sel) { return !sel.value; })[0];
              search.value = '';
              therapistSelects.forEach(function (sel) { fillTherapistOptions(sel, sel.value, ''); });
              if (target && !therapistSelects.some(function (sel) { return sel.value === name; })) target.value = name;
              refreshTherapistSearch();
              toast(res && res.existed ? 'כבר ברשימה: ' + name : 'נוסף/ה לרשימת המטפלים: ' + name + ' (יש להשלים בגיליון TherapistRates תעריף, «גלובלי» או «סטודנט/ית»)');
            })
            .catch(function (err) { toast('ההוספה לרשימה נכשלה: ' + err.message, true); })
            .finally(function () { addBtn.disabled = false; });
        });
        var syncTherapistVisibility = function () {
          var n = wholeSessions(input.value);
          var weekly = unitSel.value === 'שבוע';
          wrap.hidden = !(weekly && n >= 2);
        };
        input.addEventListener('input', syncTherapistVisibility);
        unitSel.addEventListener('change', syncTherapistVisibility);
        syncTherapistVisibility();
      }
    });
  }
  // Therapist picker helpers (חיפוש מטפל/ת). Matching ignores spaces, quotes
  // and case so «דר ילנה» finds «ד"ר ילנה …».
  function therapistDisplayName(v) {
    return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  function therapistQuery(v) {
    return therapistDisplayName(v).toLowerCase().replace(/["'״׳.\-\s]/g, '');
  }
  // Rebuild one picker: «— ללא —», then the roster filtered by `q`. The
  // currently picked name always stays (also when it left the roster).
  function fillTherapistOptions(sel, picked, q) {
    var roster = (state.therapistNames || []).slice();
    if (picked && roster.indexOf(picked) < 0) roster.push(picked);
    sel.innerHTML = '';
    var none = document.createElement('option');
    none.value = ''; none.textContent = '— ללא —';
    sel.appendChild(none);
    roster.forEach(function (n) {
      if (q && n !== picked && therapistQuery(n).indexOf(q) < 0) return;
      var o = document.createElement('option');
      o.value = n; o.textContent = n; // textContent only — never innerHTML with a name
      sel.appendChild(o);
    });
    sel.value = picked || '';
  }
  // Read the plan metadata out of a sessions host rendered with planMeta.
  // The therapist picks are returned only while the פרטני frequency is 2+ a
  // week (the wrap is hidden otherwise — hidden picks are not persisted).
  function readPlanMeta(host) {
    var compSel = $('select[data-complementary-type]', host);
    var wrap = $('[data-private-therapists-wrap]', host);
    var names = [];
    if (wrap && !wrap.hidden) {
      $$('select[data-private-therapist]', wrap).forEach(function (sel) {
        var v = (sel.value || '').trim();
        if (v) names.push(v);
      });
    }
    return {
      complementaryType: compSel ? complementaryTypeOrBlank(compSel.value) : '',
      privateTherapists: names
    };
  }
  // Validate the plan metadata against the picked services. Returns an error
  // message to toast, or '' when valid.
  function planMetaError(pickedServices, meta) {
    if (pickedServices.indexOf(COMPLEMENTARY_LABEL) >= 0 && !meta.complementaryType) {
      return 'יש לבחור סוג טיפול משלים (יוגה / דיקור / רפלקסולוגיה / אמנות)';
    }
    if (meta.privateTherapists.length === 2 && meta.privateTherapists[0] === meta.privateTherapists[1]) {
      return 'יש לבחור שני מטפלים שונים לטיפול פרטני';
    }
    return '';
  }
  function readSessionsHost(host) {
    var out = {};
    $$('input[data-service]', host).forEach(function (inp) { out[inp.dataset.service] = wholeSessions(inp.value); });
    return out;
  }
  // Read the per-service unit selections from a sessions host. Returns only
  // services whose select carries a valid unit (SESSION_UNITS).
  function readSessionsUnits(host) {
    var out = {};
    $$('select[data-service-unit]', host).forEach(function (sel) {
      if (isSessionUnit(sel.value)) out[sel.dataset.serviceUnit] = sel.value;
    });
    return out;
  }

  // --- service checkbox group
  function populateServiceGroup(group, selected) {
    group.innerHTML = '';
    var picked = parseServices(selected);
    SERVICE_TYPES.forEach(function (s) {
      var lab = document.createElement('label');
      var cb = document.createElement('input');
      cb.type = 'checkbox'; cb.value = s;
      // Day-center option is alias-aware so legacy "מרכז יום" rows render
      // checked (and heal to DAY_CENTER_LABEL on save). Others stay strict.
      cb.checked = (s === DAY_CENTER_LABEL) ? hasDayCenter(picked) : picked.indexOf(s) !== -1;
      cb.addEventListener('change', function () { updateLocationVisibility(group.closest('form')); });
      var span = document.createElement('span');
      span.textContent = serviceLabel(s);
      lab.appendChild(cb); lab.appendChild(span);
      group.appendChild(lab);
    });
  }
  function readServiceGroup(group) {
    return $$('input[type="checkbox"]', group).filter(function (cb) { return cb.checked; }).map(function (cb) { return cb.value; });
  }
  function formLocationWrap(form) {
    if (!form) return null;
    if (form.id === 'leadForm') return $('#leadLocationWrap');
    if (form.id === 'activateForm') return $('#activateLocationWrap');
    return null;
  }
  function updateLocationVisibility(form) {
    if (!form) return;
    // סניף is always visible and selectable, regardless of service type — the
    // branch the user picks is the single source of truth (incl. day-center).
    var wrap = formLocationWrap(form);
    if (wrap) wrap.classList.remove('field-hidden');
    var sel = $('select[name="location"]', form);
    // Quick lead (2026-12-13): סניף is optional on a lead; still required when activating a patient.
    if (sel) sel.required = form.id !== 'leadForm';
  }

  // --- modals ------------------------------------------------------------
  var editingLeadId = null;
  function openLeadModal(lead) {
    editingLeadId = lead ? lead.id : null;
    var m = $('#leadModal');
    $('#leadModalTitle').textContent = lead ? 'עריכת ליד' : 'ליד חדש';
    // Dashboard-CRM look: a new lead says where it lands and its button reads «הוסף ליד»
    var leadMeta = $('#leadModalMeta'); if (leadMeta) leadMeta.hidden = !!lead;
    var leadSubmit = $('#leadFormSubmit'); if (leadSubmit) leadSubmit.textContent = lead ? 'שמירה' : 'הוסף ליד';
    var f = $('#leadForm');
    f.reset();
    var group = $('[data-group="serviceType"]', f);
    populateServiceGroup(group, lead ? lead.serviceType : '');
    // איש קשר: the relation list, then the lead's own values (a stored free-text relation shows under «אחר»)
    if (f.contactRelation) {
      f.contactRelation.innerHTML = '<option value="">— ללא —</option>' + CONTACT_RELATIONS.map(function (r) { return '<option>' + escapeHtml(r) + '</option>'; }).join('');
      var storedRel = lead ? String(lead.contactRelation || '').trim() : '';
      var listed = !storedRel || (CONTACT_RELATIONS.indexOf(storedRel) >= 0 && storedRel !== CONTACT_RELATION_OTHER);
      f.contactRelation.value = listed ? storedRel : CONTACT_RELATION_OTHER;
      f.contactRelationOther.value = listed || storedRel === CONTACT_RELATION_OTHER ? '' : storedRel;
      f.contactName.value = lead ? (lead.contactName || '') : '';
      f.contactPhone.value = lead ? (lead.contactPhone || '') : '';
      updateLeadRelationOther(f);
    }
    if (lead) {
      f.name.value = lead.name;
      f.phone.value = lead.phone;
      f.location.value = lead.location || '';
      f.note.value = lead.note;
      f.created.value = lead.created || today();
      f.house_of_origin.value = lead.house_of_origin || '';
      // Don't force backfill: optional when editing a historical lead that lacks a value.
      f.house_of_origin.required = !!lead.house_of_origin;
      if (f.assignedTo) {
        // A lead assigned to someone who has since left keeps that historical name: offer it as a one-off option
        // (textContent only) so editing the lead neither blanks nor forces a reassignment.
        $$('option[data-legacy]', f.assignedTo).forEach(function (o) { o.remove(); });
        var legacyAssignee = (lead.assignedTo || '').trim();
        if (legacyAssignee && !Array.prototype.some.call(f.assignedTo.options, function (o) { return o.value === legacyAssignee; })) {
          var legacyOpt = document.createElement('option');
          legacyOpt.textContent = legacyAssignee;
          legacyOpt.setAttribute('data-legacy', '1');
          f.assignedTo.appendChild(legacyOpt);
        }
        pruneAssigneeOptions(f.assignedTo, (lead.assignedTo || '').trim());
        f.assignedTo.value = lead.assignedTo || '';
        // Same relax-on-edit rule: a historical lead without an assignee is not
        // blocked, but a new/already-assigned lead must keep one.
        f.assignedTo.required = !!lead.assignedTo;
      }
    } else {
      f.created.value = today();
      f.house_of_origin.value = '';
      // Quick lead (2026-12-13): only name, phone and treatment type are required.
      f.house_of_origin.required = false;
      if (f.assignedTo) {
        $$('option[data-legacy]', f.assignedTo).forEach(function (o) { o.remove(); });
        pruneAssigneeOptions(f.assignedTo, '');
        // Default: the signed-in user when assignable; otherwise optional (never blocks a quick lead).
        var me = state.user || '';
        var assignable = me && Array.prototype.some.call(f.assignedTo.options, function (o) { return o.value === me; });
        f.assignedTo.value = assignable ? me : '';
        f.assignedTo.required = false;
      }
    }
    // the optional block is folded for a new lead, open when editing an existing one
    var more = $('#leadMore'); if (more) more.open = !!lead;
    updateLocationVisibility(f);
    m.hidden = false;
    try { f.name.focus(); } catch (_) {}
  }
  function closeLeadModal() { $('#leadModal').hidden = true; editingLeadId = null; }

  var agreementLeadId = null;
  var agreementAdvance = false;
  function openAgreementModal(lead, advance) {
    agreementLeadId = lead.id;
    agreementAdvance = !!advance;
    var f = $('#agreementForm');
    f.reset();
    renderSessionsHost($('[data-host="agreementSessions"]', f), lead.serviceType, lead.sessionsPerWeek, lead.sessionsUnit);
    f.pricePerSession.value = lead.pricePerSession || '';
    if (f.paymentStatus) f.paymentStatus.value = lead.paymentStatus || 'paid';
    if (f.paymentDate) f.paymentDate.value = lead.paymentDate || today();
    $('#agreementModal').hidden = false;
  }
  function closeAgreementModal() { $('#agreementModal').hidden = true; agreementLeadId = null; }

  var activateLeadId = null;
  function openActivateModal(lead) {
    activateLeadId = lead.id;
    var f = $('#activateForm');
    f.reset();
    var group = $('[data-group="serviceType"]', f);
    populateServiceGroup(group, lead.serviceType);
    if (lead.location) f.location.value = lead.location;
    var host = $('[data-host="activateSessions"]', f);
    renderSessionsHost(host, lead.serviceType, lead.sessionsPerWeek, lead.sessionsUnit,
      { complementaryType: '', privateTherapists: [] });
    $$('input[type="checkbox"]', group).forEach(function (cb) {
      cb.addEventListener('change', function () {
        var picked = readServiceGroup(group);
        var current = readSessionsHost(host);
        renderSessionsHost(host, formatServices(picked), current, readSessionsUnits(host), readPlanMeta(host));
      });
    });
    f.pricePerSession.value = lead.pricePerSession || '';
    f.startDate.value = lead.startDate || today();
    // pre-fill payment date to today
    if (f.paymentDate) f.paymentDate.value = today();
    updateLocationVisibility(f);
    $('#activateModal').hidden = false;
  }
  function closeActivateModal() { $('#activateModal').hidden = true; activateLeadId = null; }

  function openDirectClientModal() {
    var m = $('#directClientModal');
    var f = $('#directClientForm');
    f.reset();
    var group = $('[data-group="serviceType"]', f);
    populateServiceGroup(group, '');
    f.startDate.value = today();
    if (f.billingDay) f.billingDay.value = '';
    if (f.monthlyAmount) f.monthlyAmount.value = '';
    if (f.paymentDate) f.paymentDate.value = today();
    renderSessionsHost($('[data-host="directSessions"]', f), '', {}, {},
      { complementaryType: '', privateTherapists: [] });
    updateLocationVisibilityForDirect(f);
    m.hidden = false;
  }
  function closeDirectClientModal() { $('#directClientModal').hidden = true; }

  function updateLocationVisibilityForDirect(form) {
    // סניף is always visible and selectable, regardless of service type.
    var wrap = $('#directLocationWrap');
    var sel = $('select[name="location"]', form);
    if (!wrap || !sel) return;
    wrap.classList.remove('field-hidden');
    sel.required = true;
  }

  var exitClientId = null;
  function openExitModal(client) {
    exitClientId = client.id;
    $('#exitForm').reset();
    $('#exitForm').exitDate.value = today();
    $('#exitModal').hidden = false;
  }
  function closeExitModal() { $('#exitModal').hidden = true; exitClientId = null; }

  var editClientId = null;
  function openEditClientModal(client) {
    editClientId = client.id;
    var form = $('#editClientForm');
    form.reset();
    $('#editClientName').textContent = client.name;
    form.clientId.value = client.id;
    if (form.name) form.name.value = client.name || '';
    // Location/סניף is always editable (no day-center lock).
    if (form.location) {
      form.location.value = client.location || '';
      form.location.disabled = false;
      var locWrap = $('#editClientLocationWrap');
      if (locWrap) locWrap.style.opacity = '';
    }
    // Patient's primary phone (the populated `phone` column, with fallback +
    // leading-zero recovery). The אחראי-טיפול contact phone is no longer edited
    // here — that role was removed from the product (the legacy sheet column is
    // kept but never written from the UI).
    if (form.phone) form.phone.value = clientPhone(client);
    form.payerName.value = client.payerName || '';
    form.payerPhone.value = client.payerPhone || '';
    form.paymentLink.value = client.paymentLink || '';
    form.paymentStatus.value = client.paymentStatus || 'paid';
    form.paymentDate.value = client.paymentDate || '';
    form.monthlyAmount.value = client.pricePerSession || '';
    if (form.house_of_origin) form.house_of_origin.value = client.house_of_origin || '';
    if (form.notes) form.notes.value = client.notes || '';
    if (form.plannedExitDate) form.plannedExitDate.value = client.plannedExitDate || '';
    if (form.preferredHouse) form.preferredHouse.value = preferredHouseOrBlank(client.preferredHouse);
    if (form.billingMode) form.billingMode.value = billingModeOf(client.billingMode);
    if (form.patientTypeOverride) {
      form.patientTypeOverride.value = patientTypeOverrideOrBlank(client.patientTypeOverride);
      var ptHint = $('#editClientPatientTypeAuto');
      if (ptHint) {
        var ptApi = patientTypeApi();
        ptHint.textContent = ptApi ? 'אוטומטי כרגע: ' + ptApi.label(ptApi.autoType(client, state.oneTimeSessions)) : '';
      }
    }
    // Treatment plan: service types + sessions per week per treatment
    var ecGroup = $('[data-group="serviceType"]', form);
    var ecHost = $('[data-host="editClientSessions"]', form);
    if (ecGroup && ecHost) {
      populateServiceGroup(ecGroup, client.serviceType);
      renderSessionsHost(ecHost, client.serviceType, client.sessionsPerWeek, client.sessionsUnit,
        { complementaryType: client.complementaryType, privateTherapists: client.privateTherapists });
      $$('input[type="checkbox"]', ecGroup).forEach(function (cb) {
        cb.addEventListener('change', function () {
          var picked = readServiceGroup(ecGroup);
          var current = readSessionsHost(ecHost);
          renderSessionsHost(ecHost, formatServices(picked), current, readSessionsUnits(ecHost), readPlanMeta(ecHost));
        });
      });
    }
    $('#editClientModal').hidden = false;
  }
  function closeEditClientModal() { $('#editClientModal').hidden = true; editClientId = null; }

  var addChargeClientId = null;
  var extraSourceState = null;
  var extraLoadToken = 0;
  function extraErrorMessage(err) {
    var message = String(err && err.message);
    if (err && err.code === 'finance_unavailable') return FINANCE_UNAVAILABLE_MSG; // nothing was sent
    if (message.indexOf('renewal_pending') >= 0) return 'יש חידוש פתוח למטופל. יש לחזור אל חידוש ותשלום ולהשלים את הבדיקה לפני הוספת טיפול.';
    if (message.indexOf('extra_recording_day_changed') >= 0) return 'מועד הרישום התחלף מאז פתיחת החלון. יש לבדוק את התאריך המעודכן לפני שמירה חוזרת.';
    if (message.indexOf('review_observation_too_large') >= 0) return 'נמצאו רשומות רבות מדי לסגירת הבדיקה בחלון זה. יש לפנות לאחראית לבירור הרשומות; הבקשה נשארת פתוחה.';
    if (message.indexOf('extra_review_changed') >= 0) return 'מצב הבדיקה השתנה. יש לבדוק את המצב המעודכן לפני המשך.';
    return 'לא ניתן לאמת את החיוב הנוסף. יש לפתוח שוב את החלון ולבדוק מה נשמר לפני הוספת חיוב נוסף.';
  }
  function blockExtraRecovery(err) {
    extraSourceState = null;
    extraFormEnabled(false);
    $('#addChargeClientName').textContent = extraErrorMessage(err);
    $('#extraRecoveryText').textContent = extraErrorMessage(err);
    ['extraResume','extraCancelIntent','extraReviewResolve'].forEach(function (id) { $('#'+id).disabled = true; });
  }
  function extraFormEnabled(enabled) {
    $('#addChargeForm').querySelectorAll('input,textarea,select').forEach(function (el) { el.disabled = !enabled; });
    $('#addChargeSubmit').disabled = !enabled;
  }
  function showExtraOperation(op) {
    if (!op || op.kind !== 'extra_charge' || !op.charge) throw new Error('extra_kind_mismatch');
    extraSourceState = { operation: op };
    // Drop any spinner the recovery buttons still carry before the gating
    // below decides which of them stays disabled.
    busyEnd($('#extraResume'));
    busyEnd($('#extraCancelIntent'));
    busyEnd($('#extraReviewResolve'));
    $('#addChargeClientName').textContent = 'בדיקת החיוב הנוסף המקורי';
    $('#addChargeForm').hidden = true;
    extraFormEnabled(false);
    $('#extraRecovery').hidden = false;
    var text = op.charge.description + ' — ' + money(op.charge.amount) + '. תאריך החיוב: ' + displayDate(op.charge.chargeDate) + '. ';
    text += op.payment ? 'רישום תשלום מקורי: ' + displayDate(op.payment.paymentDate) + '. ' : 'הבקשה אינה כוללת רישום תשלום. ';
    if (op.state === 'done') text += 'החיוב' + (op.payment ? ' והתשלום נשמרו' : ' נשמר') + '. יש לאשר ולסגור את הפעולה.';
    else if (op.state === 'review') text += 'נדרשת בדיקה ידנית מול הגבייה. אין ליצור חיוב נוסף במקום הפעולה הזו.';
    else if (['acknowledged','cancelled','reviewed'].indexOf(op.state) >= 0) text += 'הפעולה כבר נסגרה. לא נוצר חיוב נוסף.';
    else text += 'הפעולה טרם אושרה כהושלמה. המשך מתייחס לאותו חיוב ולתשלום המקורי בלבד.';
    $('#extraRecoveryText').textContent = text;
    $('#extraResume').textContent = op.state === 'done' ? 'אישור וסגירה' : 'בדיקה והמשך החיוב המקורי';
    $('#extraResume').disabled = ['review','reviewed','acknowledged','cancelled'].indexOf(op.state) >= 0;
    $('#extraCancelIntent').hidden = op.state !== 'prepared';
    $('#extraReviewResolve').hidden = op.state !== 'review';
  }
  async function refreshExtraState(cid, token) {
    var data = await apiPostAction('getExtraChargeState', { clientId: cid });
    if (!data || data.ok !== true || data.protocol !== 1) throw new Error('extra_protocol_unavailable');
    if (token !== extraLoadToken || cid !== addChargeClientId) return;
    if (data.operation) { showExtraOperation(data.operation); return; }
    if (!data.client || !data.snapshot || !data.cycleDate) throw new Error('extra_state_missing');
    extraSourceState = data;
    $('#addChargeForm').hidden = false;
    $('#extraRecovery').hidden = true;
    $('#addChargeClientName').textContent = (data.client.name || '') + ' — מועד רישום התשלום, אם סומן שולם: ' + displayDate(data.cycleDate);
    extraFormEnabled(true);
  }
  async function openAddChargeModal(client) {
    addChargeClientId = client.id;
    extraSourceState = null;
    var token = ++extraLoadToken;
    var form = $('#addChargeForm');
    if (!form) return;
    form.reset();
    $('#addChargeClientName').textContent = client.name || '';
    if (form.chargeDate) form.chargeDate.value = today();
    if (form.billingType) form.billingType.value = 'one_time';
    // Populate the treatment-type dropdown from the canonical service list.
    var typeSel = $('#addChargeTreatmentType');
    if (typeSel) {
      typeSel.innerHTML = '<option value="">—</option>' +
        chargeServiceTypes().map(function (s) {
          return '<option value="' + escapeHtml(s) + '">' + escapeHtml(serviceLabel(s)) + '</option>';
        }).join('');
    }
    updateAddChargeBillingDayVisibility(form);
    form.hidden = false;
    extraFormEnabled(false);
    $('#extraRecovery').hidden = true;
    $('#addChargeClientName').textContent = 'בודק את מצב החיוב הנוסף…';
    $('#addChargeModal').hidden = false;
    try { await refreshExtraState(client.id, token); }
    catch (err) { if (token === extraLoadToken) $('#addChargeClientName').textContent = extraErrorMessage(err); }
  }
  function closeAddChargeModal() {
    var m = $('#addChargeModal');
    if (m) m.hidden = true;
    addChargeClientId = null;
    extraSourceState = null;
    extraLoadToken++;
  }

  // ===== One-time sessions (טיפול חד פעמי, CHANGELOG-one-time-session.md) =====
  // ONE scheduled session for a patient: a package patient's extra session OUTSIDE the
  // package, or a per-session payer's session. The source prices it from the catalog;
  // the charge is created right here through the SAME durable extra-charge protocol
  // «+ הוסף טיפול» uses (reserve → apply → acknowledge), with the source's id/amount.
  // A read counts as successful ONLY with the real backend envelope: HTTP 2xx, JSON
  // object, ok === true and an actual array. Anything else (HTML, {}, {ok:true},
  // a non-array list) is «feature unavailable», never an empty list.
  var OTS_GAP_LABEL = 'טיפולים חד פעמיים';
  async function otsReadList(action, listKey) {
    var r = await apiFetch('/api/sheets?action=' + action, { cache: 'no-store' });
    var data = null;
    try { data = await r.json(); } catch (_) { data = null; }
    if (!r.ok || !data || typeof data !== 'object' || data.ok !== true || !Array.isArray(data[listKey])) {
      var e = new Error('ots_unavailable');
      if (data && typeof data === 'object' && data.ok === false && data.error) e.detail = String(data.error);
      throw e;
    }
    return data[listKey];
  }
  function apiGetOneTimeSessions() { return otsReadList('getOneTimeSessions', 'sessions'); }
  function apiGetOneTimeServices() { return otsReadList('getOneTimeServices', 'services'); }
  function otsSessionById(id) {
    return (state.oneTimeSessions || []).find(function (x) { return x.id === id; }) || null;
  }
  function otsChargeStateOf(session) {
    var client = state.clients.find(function (c) { return String(c.id) === String(session.clientId); });
    var loaded = !isOpsScope() && !financeUnavailable();
    return window.OneTimeSessions.chargeState(session, state.charges, loaded, function (ch) {
      return client ? chargeStatusFor(client, ch) : 'unpaid';
    });
  }
  function otsMyDayRows() {
    if (!window.OneTimeSessions || !Array.isArray(state.oneTimeSessions)) return null;
    var decorated = state.oneTimeSessions.map(function (x) { return Object.assign({}, x, { chargeState: otsChargeStateOf(x) }); });
    return window.OneTimeSessions.myDayRows(decorated, today());
  }
  // Re-read the sessions after an ACCEPTED write. Returns true only when the source
  // answered with a valid list. On failure the list is UNKNOWN (null — cards, My Day
  // and every action disappear instead of showing stale actionable rows) and only this
  // feature's load gap is set; a later successful read clears only that gap.
  async function otsReload() {
    var ok = false;
    try {
      state.oneTimeSessions = await apiGetOneTimeSessions();
      state.loadGaps = (state.loadGaps || []).filter(function (g) { return g !== OTS_GAP_LABEL; });
      ok = true;
    } catch (e) {
      state.oneTimeSessions = null;
      state.loadGaps = Array.isArray(state.loadGaps) ? state.loadGaps.slice() : [];
      noteLoadGap(state.loadGaps, OTS_GAP_LABEL, e);
    }
    render();
    renderLoadGaps();
    return ok;
  }
  // Toast for an accepted write: the success wording is only used when the readback
  // confirmed it; otherwise say the change WAS accepted but the list is unconfirmed,
  // without inviting the user to repeat it.
  async function otsAfterWrite(okMsg) {
    var ok = await otsReload();
    if (ok) toast(okMsg);
    else toast(okMsg + ' — אך רענון הרשימה נכשל. אין לבצע את הפעולה שוב; רעננו את המסך לאימות.', true);
  }
  var OTS_ACTION_LABELS = {
    edit: ['✏️ שינוי מועד', 'שינוי תאריך, שעה, מטפל/ת או מיקום'],
    happened: ['✅ התקיים', 'סימון שהטיפול התקיים'],
    patient_no_show: ['🚫 לא הגיע/ה', 'המטופל/ת לא הגיע/ה'],
    therapist_cancelled: ['↩︎ המטפל/ת ביטל/ה', 'המטפל/ת ביטל/ה את הטיפול'],
    cancel: ['✖ ביטול', 'ביטול הטיפול (עם סיבה)'],
    complete_charge: ['💳 השלמת חיוב', 'יצירת החיוב שלא הושלם'],
    remove_charge: ['הסרת החיוב', 'הטיפול בוטל והחיוב לא שולם — הסרת החיוב']
  };
  function otsPanelHtml(c) {
    var OTS = window.OneTimeSessions;
    if (!OTS || !Array.isArray(state.oneTimeSessions)) return '';
    var list = OTS.forClient(state.oneTimeSessions, c.id, 3);
    if (!list.length) return '';
    var full = !isOpsScope(), editor = state.role === 'editor';
    var rows = list.map(function (x) {
      var cs = full ? otsChargeStateOf(x) : 'unknown';
      var acts = editor && full ? OTS.actionsFor(x, today(), cs) : [];
      var chargeNote = x.status === 'cancelled' && cs === 'paid' ? 'שולם — לבדיקת זיכוי' : OTS.chargeLabel(cs);
      return '<li class="ots-row ots-' + escapeHtml(x.status) + '">' +
        '<span class="ots-when">' + escapeHtml(displayDate(x.date) + ' ' + x.time) + '</span>' +
        '<span class="ots-what">' + escapeHtml(OTS.serviceLabel(x.catalogKey, x.clinicalTreatmentType)) + ' · ' + escapeHtml(x.therapist) +
          (x.location ? ' · ' + escapeHtml(x.location) : '') + '</span>' +
        '<span class="chip ots-status ots-st-' + escapeHtml(x.status) + '">' + escapeHtml(OTS.statusLabel(x.status)) + '</span>' +
        (full ? '<span class="ots-money">' + money(x.amount) + ' · <span class="ots-charge ots-charge-' + escapeHtml(cs) + '">' + escapeHtml(chargeNote) + '</span></span>' : '') +
        (x.statusReason ? '<span class="ots-reason">' + escapeHtml(x.statusReason) + '</span>' : '') +
        (acts.length ? '<span class="ots-actions edit-only">' + acts.map(function (a) {
          var l = OTS_ACTION_LABELS[a] || [a, a];
          return '<button type="button" class="btn btn-ghost btn-mini" data-ots-act="' + escapeHtml(a) + '" data-ots-id="' + escapeHtml(x.id) + '" title="' + escapeHtml(l[1]) + '">' + escapeHtml(l[0]) + '</button>';
        }).join('') + '</span>' : '') +
      '</li>';
    }).join('');
    return '<div class="cc-ots"><div class="cc-panel-title">טיפולים חד פעמיים</div><ul class="ots-list">' + rows + '</ul></div>';
  }

  // The charge, through the durable extra-charge protocol. `src` is a fresh
  // getExtraChargeState answer with NO open operation. A 'done' operation is
  // acknowledged here (this window shows the result); anything else is left for
  // «+ הוסף טיפול», which already knows how to resume / review it.
  async function otsRunCharge(src, draft, paid) {
    var day = src.cycleDate, cid = String(draft.clientId);
    var charge = Object.assign({}, draft, { active: true, created: day });
    var payment = paid ? extraInitialPayment(cid, src.client, charge.id, toNum(charge.amount), false, day) : null;
    var request = { opId: 'extra-' + uid(), clientId: cid, snapshot: src.snapshot, cycleDate: day, charge: chargeForSheet(charge), payment: payment };
    var reserved = await apiPostAction('reserveExtraCharge', request);
    if (!reserved || reserved.ok !== true || !reserved.operation) throw new Error('extra_not_reserved');
    var result = await apiPostAction('applyExtraCharge', { opId: reserved.operation.id });
    if (!result || result.ok !== true || !result.operation) throw new Error('extra_not_confirmed');
    if (result.operation.state !== 'done') throw new Error('extra_review');
    var ack = await apiPostAction('acknowledgeExtraCharge', { opId: result.operation.id });
    if (!ack || ack.ok !== true) throw new Error('extra_not_confirmed');
  }
  async function otsFreshExtraState(clientId) {
    var src = await apiPostAction('getExtraChargeState', { clientId: clientId });
    if (!src || src.ok !== true || src.protocol !== 1) throw new Error('extra_protocol_unavailable');
    if (src.operation) throw new Error('extra_pending');
    if (!src.client || !src.snapshot || !src.cycleDate) throw new Error('extra_state_missing');
    return src;
  }
  function otsErrorText(err) {
    var m = String(err && err.message || '');
    if (err && err.code === 'lead_already_converted') return m;
    if (m === 'ots_unavailable') return 'שירות הטיפולים החד פעמיים אינו זמין כרגע — נסו שוב בעוד רגע.';
    if (err && err.code === 'finance_unavailable') return FINANCE_UNAVAILABLE_MSG;
    if (m === 'extra_pending') return window.OneTimeSessions.errorText('extra_pending');
    if (m === 'extra_review') return 'החיוב דורש בדיקה — יש להמשיך ב«+ הוסף טיפול» בכרטיס.';
    if (/^extra_|renewal_pending/.test(m)) return extraErrorMessage(err);
    return window.OneTimeSessions.errorText(m);
  }

  // { clientId, session (edit) | null, draftId (create), lead (booking for a lead, until it is converted) }
  var otsCtx = null;
  /* `lead` (create only, no client yet): the modal books for a LEAD. Nothing is written
   * when it opens — the lead becomes a per-session patient only on «שמירה» (otsConvertLead). */
  async function openOtsModal(client, session, lead, preset) {
    var form = $('#otsForm');
    if (!form || !window.OneTimeSessions) return;
    var forLead = !client && !!lead;
    if (!client && !forLead) return;
    var subject = client || lead;
    form.reset();
    otsCtx = { clientId: client ? client.id : '', lead: forLead ? lead : null, convertedFromLead: false,
      session: session || null, draftId: session ? null : window.OneTimeSessions.newId(),
      preset: !session && preset ? preset : null }; // from «קביעת פגישה» → אינטייק פסיכיאטרי (2026-12-13)
    var token = otsCtx;
    $('#otsTitle').textContent = session ? 'שינוי מועד — טיפול חד פעמי' : (forLead ? 'טיפול חד פעמי — ליד' : 'טיפול חד פעמי');
    $('#otsClientName').textContent = subject.name || '';
    var leadNote = $('#otsLeadNote');
    if (leadNote) leadNote.hidden = !forLead;
    $('#otsMsg').textContent = '';
    var loc = form.location;
    loc.innerHTML = '<option value="">—</option>' + LOCATIONS.map(function (l) { return '<option value="' + escapeHtml(l) + '">' + escapeHtml(l) + '</option>'; }).join('');
    var names = (state.therapistNames || []).slice();
    form.therapist.innerHTML = '<option value="">בחירת מטפל/ת…</option>' + names.map(function (n) { return '<option value="' + escapeHtml(n) + '">' + escapeHtml(n) + '</option>'; }).join('');
    if (!names.length) $('#otsMsg').textContent = 'רשימת המטפלים לא נטענה — רעננו את המסך.';
    $('#otsPaidRow').hidden = !!session;
    form.catalogKey.disabled = !!session;
    if (session) {
      form.catalogKey.innerHTML = '<option value="' + escapeHtml(session.catalogKey) + '">' + escapeHtml(window.OneTimeSessions.serviceLabel(session.catalogKey, session.clinicalTreatmentType)) + '</option>';
      form.therapist.value = session.therapist; form.date.value = session.date; form.time.value = session.time;
      form.location.value = session.location || ''; form.note.value = session.note || '';
    } else {
      form.date.value = today();
      if (LOCATIONS.indexOf(subject.location) >= 0) form.location.value = subject.location;
      if (otsCtx.preset && otsCtx.preset.fields) {
        var pf = otsCtx.preset.fields;
        if (names.indexOf(pf.therapist) >= 0) form.therapist.value = pf.therapist;
        form.date.value = pf.date; form.time.value = pf.time;
        if (LOCATIONS.indexOf(pf.location) >= 0) form.location.value = pf.location;
        form.note.value = pf.note || '';
      }
      form.catalogKey.innerHTML = '<option value="">טוען את הקטלוג…</option>';
    }
    $('#otsSubmit').disabled = !session;
    $('#otsModal').hidden = false;
    if (session) return;
    try {
      var services = await apiGetOneTimeServices();
      if (otsCtx !== token) return;
      if (!services.length) {
        form.catalogKey.innerHTML = '<option value="">—</option>';
        $('#otsMsg').textContent = 'אין בקטלוג טיפול בודד פעיל — יש לייבא / לעדכן את הקטלוג ב«תמחור חבילות».';
        return;
      }
      form.catalogKey.innerHTML = '<option value="">בחירת שירות…</option>' + services.map(function (sv) {
        return '<option value="' + escapeHtml(sv.key) + '">' + escapeHtml(window.OneTimeSessions.serviceLabel(sv.key, sv.clinicalTreatmentType) + ' — ' + money(sv.amount)) + '</option>';
      }).join('');
      var presetSv = otsCtx.preset && otsCtx.preset.serviceName ? services.filter(function (sv) {
        return window.OneTimeSessions.serviceLabel(sv.key, sv.clinicalTreatmentType) === otsCtx.preset.serviceName;
      }) : [];
      if (presetSv.length === 1) form.catalogKey.value = presetSv[0].key; // exactly one match, else the user picks
      $('#otsSubmit').disabled = false;
    } catch (e) {
      if (otsCtx !== token) return;
      form.catalogKey.innerHTML = '<option value="">—</option>';
      $('#otsMsg').textContent = 'הקטלוג לא נטען: ' + otsErrorText(e);
    }
  }
  function closeOtsModal() {
    var m = $('#otsModal');
    if (m) m.hidden = true;
    otsCtx = null;
  }
  async function submitOts(form) {
    var ctx = otsCtx;
    if (!ctx) return;
    var fd = new FormData(form);
    var fields = { therapist: String(fd.get('therapist') || ''), date: String(fd.get('date') || ''), time: String(fd.get('time') || ''),
      location: String(fd.get('location') || ''), note: String(fd.get('note') || '').trim() };
    if (!fields.therapist || !fields.date || !fields.time) { $('#otsMsg').textContent = 'יש לבחור מטפל/ת, תאריך ושעה.'; return; }
    $('#otsMsg').textContent = '';
    if (ctx.session) {
      try {
        await apiPostAction('updateOneTimeSession', { id: ctx.session.id, expectedRevision: ctx.session.revision, opId: window.OneTimeSessions.newId(), changes: fields });
        closeOtsModal();
        await otsAfterWrite('מועד הטיפול עודכן');
      } catch (e) { $('#otsMsg').textContent = otsErrorText(e); }
      return;
    }
    var catalogKey = String(fd.get('catalogKey') || '');
    if (!catalogKey) { $('#otsMsg').textContent = 'יש לבחור שירות מהקטלוג.'; return; }
    // Booking for a LEAD: first move the lead to the patients list as a per-session
    // payer (one confirmed save), then book exactly like any patient. Once converted the
    // context is an ordinary client context, so a retry never converts twice.
    if (ctx.lead && !ctx.clientId) {
      var converted;
      try { converted = await otsConvertLead(ctx.lead, fields); }
      catch (convErr) {
        $('#otsMsg').textContent = convErr && convErr.otsUser ? convErr.message : 'הליד לא הועבר למטופלים — דבר לא נקבע: ' + ((convErr && convErr.message) || 'שגיאה');
        return;
      }
      ctx.clientId = converted.id; ctx.lead = null; ctx.convertedFromLead = true;
      var leadNote = $('#otsLeadNote');
      if (leadNote) leadNote.hidden = true;
      $('#otsTitle').textContent = 'טיפול חד פעמי';
    }
    var created;
    try {
      // An open extra-charge operation for this patient blocks a new charge — check
      // BEFORE scheduling, so nothing is half-created for a known reason.
      var src = await otsFreshExtraState(ctx.clientId);
      created = await apiPostAction('createOneTimeSession', { session: Object.assign({ id: ctx.draftId, clientId: ctx.clientId, catalogKey: catalogKey }, fields) });
      if (!created || created.ok !== true || !created.charge) throw new Error('not_confirmed');
      try {
        await otsRunCharge(src, created.charge, !!fd.get('paid'));
        toast(created.duplicate ? 'הטיפול כבר נקבע — החיוב הושלם' : 'נקבע טיפול חד פעמי ונוצר חיוב');
      } catch (chargeErr) {
        toast('הטיפול נקבע, אך החיוב לא הושלם: ' + otsErrorText(chargeErr) + ' — אפשר להשלים ב«💳 השלמת חיוב» בכרטיס.', true);
      }
      closeOtsModal();
      await loadAll();
      if (ctx.preset && ctx.preset.waLead) lmShowIntakeDone(ctx.preset.waLead, fields);
    } catch (e) {
      // nothing scheduled (or the same id is safely replayable): the form stays as typed
      $('#otsMsg').textContent = ctx.convertedFromLead
        ? 'הליד עבר למטופלים כ«תשלום לפי טיפול», אך הטיפול עדיין לא נקבע: ' + otsErrorText(e) + ' אפשר לתקן ולשמור שוב, או לסגור ולקבוע מכרטיס המטופל/ת.'
        : otsErrorText(e);
    }
  }

  /* A lead books a one-time session (2026-11-16). The lead becomes a patient with
   * billingMode 'per_session': no package, no monthly amount, no billing day, no
   * payment row and no nextBillingDate — so there is no renewal cycle and the person
   * is never «in debt» between sessions (the existing per-session rules). The lead's
   * history follows through fromLead, exactly like «הפוך למטופל פעיל». The session
   * and its charge are NOT created here.
   * Throws {otsUser:true} for a reason the user can fix; a failed save is rolled back. */
  function otsUserError(text) { var e = new Error(text); e.otsUser = true; return e; }
  function otsLeadClient(lead, fields) {
    var location = LOCATIONS.indexOf(fields.location) >= 0 ? fields.location : (LOCATIONS.indexOf(lead.location) >= 0 ? lead.location : '');
    return {
      id: uid(), name: lead.name, phone: recoverPhone(lead.phone),
      serviceType: '', location: location,
      sessionsPerWeek: {}, sessionsUnit: {}, pricePerSession: 0,
      startDate: today(), status: 'פעיל', exitDate: '', fromLead: lead.id,
      source: 'lead', notes: 'נפתח/ה מליד לצורך טיפול חד פעמי' + (leadContactNote(lead) ? ' · ' + leadContactNote(lead) : ''), billingType: 'monthly',
      billingDay: '', paymentStatus: '', paymentDate: '', nextBillingDate: '',
      house_of_origin: lead.house_of_origin || '',
      assignedTo: lead.assignedTo || '',
      preferredHouse: preferredHouseOrBlank(lead.preferredHouse),
      billingMode: 'per_session',
      complementaryType: '', privateTherapists: []
    };
  }
  async function otsConvertLead(lead, fields) {
    var live = state.leads.find(function (x) { return x.id === lead.id; });
    if (!live) throw otsUserError('הליד כבר אינו ברשימת הלידים — רעננו את המסך.');
    var phone = recoverPhone(live.phone);
    // the source checks the therapists diary by the patient's phone and refuses a booking without it
    if (!isValidPayerPhone(phone)) throw otsUserError('בליד אין טלפון תקין — עדכנו את הטלפון ב«עריכה» ונסו שוב.');
    var dup = findClientByPhone(live.phone, null);
    if (dup) throw otsUserError('מטופל/ת עם מספר טלפון זה כבר קיים/ת: «' + (dup.name || 'ללא שם') + '». קבעו את הטיפול מכרטיס המטופל/ת.');
    var client = otsLeadClient(live, fields);
    if (!client.location) throw otsUserError('יש לבחור מיקום (סניף) — הוא נשמר בכרטיס המטופל/ת.');
    var leadIdx = state.leads.findIndex(function (x) { return x.id === live.id; });
    state.clients.push(client);
    state.leads = state.leads.filter(function (x) { return x.id !== live.id; });
    try {
      await persistClientChange(client);
    } catch (err) {
      state.clients = state.clients.filter(function (x) { return x.id !== client.id; });
      if (err.code !== 'lead_already_converted' && leadIdx >= 0 && !state.leads.some(function (x) { return x.id === live.id; })) state.leads.splice(leadIdx, 0, live);
      render();
      throw err;
    }
    render();
    return client;
  }

  var otsCancelTarget = null;
  function openOtsCancelModal(session) {
    otsCancelTarget = session;
    var f = $('#otsCancelForm'); if (f) f.reset();
    $('#otsCancelMsg').textContent = '';
    $('#otsCancelModal').hidden = false;
  }
  function closeOtsCancelModal() { var m = $('#otsCancelModal'); if (m) m.hidden = true; otsCancelTarget = null; }
  async function submitOtsCancel(form) {
    var x = otsCancelTarget;
    if (!x) return;
    var reason = String(new FormData(form).get('reason') || '').trim();
    if (reason.length < 2 || reason.length > 200) { $('#otsCancelMsg').textContent = window.OneTimeSessions.errorText('bad_reason'); return; }
    try {
      await apiPostAction('cancelOneTimeSession', { id: x.id, expectedRevision: x.revision, opId: window.OneTimeSessions.newId(), reason: reason });
      closeOtsCancelModal();
      await otsAfterWrite('הטיפול בוטל');
    } catch (e) { $('#otsCancelMsg').textContent = otsErrorText(e); }
  }

  async function otsAction(client, act, id) {
    var x = otsSessionById(id);
    if (!x || state.role !== 'editor' || isOpsScope()) return;
    if (act === 'edit') return openOtsModal(client, x);
    if (act === 'cancel') return openOtsCancelModal(x);
    if (act === 'remove_charge') return handleRemoveCharge(x.chargeId);
    if (act === 'complete_charge') {
      try {
        var src = await otsFreshExtraState(client.id);
        await otsRunCharge(src, window.OneTimeSessions.chargeDraft(x), false);
        toast('החיוב הושלם');
        await loadAll();
      } catch (e) { toast(otsErrorText(e), true); }
      return;
    }
    if (['happened', 'patient_no_show', 'therapist_cancelled'].indexOf(act) >= 0) {
      if (!confirm('לסמן את הטיפול החד פעמי (' + displayDate(x.date) + ' ' + x.time + ', ' + x.therapist + ') כ«' + window.OneTimeSessions.OUTCOME_HE[act] + '»?')) return;
      try {
        await apiPostAction('markOneTimeSession', { id: x.id, outcome: act, expectedRevision: x.revision, opId: window.OneTimeSessions.newId() });
        await otsAfterWrite('עודכן: ' + window.OneTimeSessions.OUTCOME_HE[act]);
      } catch (e) { toast(otsErrorText(e), true); }
    }
  }

  // The optional paid record created together with a new extra charge (the existing
  // once/month key and recording-day semantics). Shared by «+ הוסף טיפול» and «+ טיפול חד פעמי».
  function extraInitialPayment(cid, client, chargeId, amount, monthly, day) {
    return paymentForSheet({
      id: 'pay::' + cid + '::chg-' + chargeId + '::' + (monthly ? day.slice(0,7) : 'once'),
      clientId: cid, clientName: client.name || '', billingType: 'extra', dueDate: day,
      amountDue: amount, amountPaid: amount, status: 'paid', paymentDate: day,
      method: '', notes: '', bundleSize: 0, sessionsUsed: 0 });
  }

  async function submitDurableExtraCharge(form) {
    if (busyIs($('#addChargeSubmit')) || !addChargeClientId || !extraSourceState || extraSourceState.operation) return;
    var cid = addChargeClientId, token = extraLoadToken, client = extraSourceState.client;
    var fd = new FormData(form), amount = toNum(fd.get('amount')), description = String(fd.get('description') || '').trim();
    if (!description || !amount || amount <= 0 || !fd.get('chargeDate')) { toast('יש להזין תיאור, סכום חיובי ותאריך', true); return; }
    var monthly = fd.get('billingType') === 'monthly', day = extraSourceState.cycleDate;
    var charge = { id: uid(), clientId: cid, description: description, amount: amount,
      billingType: monthly ? 'monthly' : 'one_time', chargeDate: fd.get('chargeDate'),
      billingDay: monthly && fd.get('billingDay') ? toNum(fd.get('billingDay')) : '', active: true,
      notes: String(fd.get('notes') || '').trim(), created: day,
      treatmentType: String(fd.get('treatmentType') || ''),
      frequencyPerWeek: monthly && fd.get('frequencyPerWeek') ? toNum(fd.get('frequencyPerWeek')) : '' };
    // Do not add an optimistic charge merely so paymentId can find its kind.
    // Preserve the existing once/month key and initial recording-day semantics.
    var payment = fd.get('chargePaid') ? extraInitialPayment(cid, client, charge.id, amount, monthly, day) : null;
    var request = { opId: 'extra-' + uid(), clientId: cid, snapshot: extraSourceState.snapshot,
      cycleDate: day, charge: chargeForSheet(charge), payment: payment };
    extraFormEnabled(false);
    try {
      var reserved = await apiPostAction('reserveExtraCharge', request);
      if (!reserved || reserved.ok !== true || !reserved.operation) throw new Error('extra_not_reserved');
      var result = await apiPostAction('applyExtraCharge', { opId: reserved.operation.id });
      if (!result || result.ok !== true || !result.operation) throw new Error('extra_not_confirmed');
      if (token === extraLoadToken) showExtraOperation(result.operation);
      await loadAll();
    } catch (err) {
      toast(extraErrorMessage(err), true);
      if (token === extraLoadToken) {
        extraSourceState = null;
        try { await refreshExtraState(cid, token); } catch (readError) { if (token === extraLoadToken) blockExtraRecovery(readError); }
      }
    }
  }
  async function continueExtraCharge(mode, pressed) {
    var op = extraSourceState && extraSourceState.operation;
    if (!op || busyIs($('#extraCancelIntent')) || busyIs($('#extraReviewResolve')) ||
        (mode !== 'review' && $('#extraResume').disabled)) return;
    var token = extraLoadToken, cid = addChargeClientId;
    busyStart(pressed); // the pressed recovery button shows it is working
    ['extraResume','extraCancelIntent','extraReviewResolve'].forEach(function (id) { $('#'+id).disabled = true; });
    try {
      var payload = { opId: op.id }, action = mode === 'cancel' ? 'cancelExtraCharge' : op.state === 'done' ? 'acknowledgeExtraCharge' : 'applyExtraCharge';
      if (mode === 'review') {
        var fresh = await apiPostAction('getExtraChargeState', { clientId: cid });
        if (token !== extraLoadToken) return;
        if (!fresh.operation || fresh.operation.id !== op.id || !fresh.operation.review) throw new Error('extra_review_changed');
        var view = fresh.operation.review;
        if (!confirm('נמצאו ' + view.chargeCount + ' רשומות חיוב ו־' + view.paymentCount + ' רשומות תשלום. יש לבדוק את הגבייה בפועל. סגירת הבירור מתעדת את הבדיקה בלבד ואינה מתקנת נתונים או מאשרת תשלום. להמשיך?')) return;
        var reason = prompt('מה נבדק ומה נשאר לתיקון? לפחות 10 תווים:');
        if (!reason || reason.trim().length < 10) return;
        action = 'resolveExtraChargeReview';
        payload.reviewToken = view.token; payload.reason = reason.trim(); payload.acceptCurrent = true;
      }
      var result = await apiPostAction(action, payload);
      if (!result || result.ok !== true || !result.operation) throw new Error('extra_not_confirmed');
      if (token !== extraLoadToken) return;
      if (['acknowledged','cancelled','reviewed'].indexOf(result.operation.state) >= 0) {
        closeAddChargeModal();
        toast(result.operation.state === 'acknowledged' ? 'החיוב אושר ונשמר' : result.operation.state === 'reviewed' ? 'הבדיקה תועדה. הנתונים הכספיים לא שונו.' : 'הבקשה בוטלה לפני שינוי הנתונים');
      } else showExtraOperation(result.operation);
      await loadAll();
    } catch (err) {
      toast(extraErrorMessage(err), true);
      if (token === extraLoadToken) {
        try { await refreshExtraState(cid, token); } catch (readError) { if (token === extraLoadToken) blockExtraRecovery(readError); }
      }
    } finally {
      if (token === extraLoadToken && extraSourceState && extraSourceState.operation) showExtraOperation(extraSourceState.operation);
      else if (pressed) {
        // No operation left to render (modal closed, or the readback failed and
        // blockExtraRecovery disabled the recovery actions): put the label back
        // WITHOUT overriding whatever that gating decided.
        var keepDisabled = pressed.disabled;
        busyEnd(pressed);
        pressed.disabled = keepDisabled;
      }
    }
  }

  // --- Edit an existing extra charge (correct wrong amount/type/date/etc.) ----
  // Prefills a small modal from the charge and saves back through the SAME charge
  // row — persistCharge upserts by the charge's stable id (chg-<id> on the card),
  // so an edit updates the row and never creates a duplicate. Optimistic update +
  // rollback; the paid-toggle and × delete on the card are unchanged.
  var editChargeIds = { clientId: null, chargeId: null };
  function updateEditChargeBillingDayVisibility(form) {
    if (!form) return;
    var type = form.billingType && form.billingType.value;
    var wrap = $('#editChargeBillingDayWrap');
    var freqWrap = $('#editChargeFreqWrap');
    if (wrap) wrap.classList.toggle('field-hidden', type !== 'monthly');
    if (freqWrap) freqWrap.classList.toggle('field-hidden', type !== 'monthly');
  }
  function openEditChargeModal(client, charge) {
    if (state.role !== 'editor') return;
    if (!client || !charge) return;
    editChargeIds = { clientId: client.id, chargeId: charge.id };
    var form = $('#editChargeForm');
    if (!form) return;
    form.reset();
    $('#editChargeClientName').textContent = client.name || '';
    form.chargeId.value = charge.id;
    // Populate the treatment-type dropdown from the canonical service list, then
    // select the charge's current value.
    var typeSel = $('#editChargeTreatmentType');
    if (typeSel) {
      typeSel.innerHTML = '<option value="">—</option>' +
        chargeServiceTypes().map(function (s) {
          return '<option value="' + escapeHtml(s) + '">' + escapeHtml(serviceLabel(s)) + '</option>';
        }).join('');
    }
    form.billingType.value = charge.billingType === 'monthly' ? 'monthly' : 'one_time';
    if (form.treatmentType) form.treatmentType.value = charge.treatmentType || '';
    form.amount.value = charge.amount || '';
    form.description.value = charge.description || '';
    form.chargeDate.value = charge.chargeDate || '';
    if (form.billingDay) form.billingDay.value = (charge.billingDay === '' || charge.billingDay == null) ? '' : charge.billingDay;
    if (form.frequencyPerWeek) form.frequencyPerWeek.value = (charge.frequencyPerWeek === '' || charge.frequencyPerWeek == null) ? '' : charge.frequencyPerWeek;
    if (form.notes) form.notes.value = charge.notes || '';
    updateEditChargeBillingDayVisibility(form);
    $('#editChargeModal').hidden = false;
  }
  function closeEditChargeModal() {
    var m = $('#editChargeModal');
    if (m) m.hidden = true;
    editChargeIds = { clientId: null, chargeId: null };
  }

  // --- Edit collection amount (סכום גבייה) on an open-balance row -------------
  // Writes a manual override keyed by payment id (append-only LAYER on the client
  // row) — never rewrites the package price or a charge source row. Optimistic
  // update of the in-memory override map + re-render, single-cell server write,
  // rollback on failure. Mirrors the openEditChargeModal pattern.
  var editAmountCtx = { clientId: null, paymentId: null, computed: 0 };
  function openEditAmountModal(client, payment, currentEffective, computedAmount) {
    if (state.role !== 'editor') return;
    if (!client || !payment) return;
    editAmountCtx = { clientId: client.id, paymentId: payment.id, computed: toNum(computedAmount) };
    var form = $('#editAmountForm');
    if (!form) return;
    form.reset();
    $('#editAmountClientName').textContent = client.name || payment.clientName || '';
    var hint = $('#editAmountComputedHint');
    if (hint) hint.textContent = 'סכום מחושב: ' + money(toNum(computedAmount));
    var isOv = overrideAmountFor(payment) != null;
    var revertBtn = $('#editAmountRevert');
    if (revertBtn) revertBtn.hidden = !isOv;
    if (form.amount) form.amount.value = toNum(currentEffective);
    $('#editAmountModal').hidden = false;
  }
  function closeEditAmountModal() {
    var m = $('#editAmountModal');
    if (m) m.hidden = true;
    editAmountCtx = { clientId: null, paymentId: null, computed: 0 };
  }
  // Apply an override value (a positive number to set, or '' to revert to computed)
  // optimistically and persist it. Shared by the form submit and the revert button.
  function applyAmountOverride(newAmount) {
    var ctx = editAmountCtx;
    if (!ctx.clientId || !ctx.paymentId) return;
    var client = state.clients.find(function (c) { return c.id === ctx.clientId; });
    if (!client) { toast('מטופל לא נמצא', true); return; }
    var submit = $('#editAmountSubmit');
    var revertBtn = $('#editAmountRevert');
    busyStart(submit);
    busyStart(revertBtn);
    if (!client.paymentAmountOverrides || typeof client.paymentAmountOverrides !== 'object') {
      client.paymentAmountOverrides = {};
    }
    var prev = Object.prototype.hasOwnProperty.call(client.paymentAmountOverrides, ctx.paymentId)
      ? client.paymentAmountOverrides[ctx.paymentId] : undefined;
    if (newAmount === '' || newAmount == null) {
      delete client.paymentAmountOverrides[ctx.paymentId];
    } else {
      client.paymentAmountOverrides[ctx.paymentId] = toNum(newAmount);
    }
    renderBilling();
    persistPaymentAmountOverride(ctx.clientId, ctx.paymentId, newAmount)
      .then(function () { toast('סכום הגבייה עודכן'); closeEditAmountModal(); })
      .catch(function (err) {
        if (prev === undefined) delete client.paymentAmountOverrides[ctx.paymentId];
        else client.paymentAmountOverrides[ctx.paymentId] = prev;
        renderBilling();
        toast('שגיאה: ' + err.message, true);
      })
      .finally(function () {
        busyEnd(submit);
        busyEnd(revertBtn);
      });
  }

  // --- Renew & pay modal (חידוש ותשלום) ----------------------------------
  // Records next month's base payment as paid-in-advance with a manual amount,
  // and sets that amount as the client's new going-forward monthly default. Also
  // absorbs the former "שינוי חבילה" flow: the per-service weekly-frequency host
  // is prefilled from the current plan; editing it makes the SAME save apply a
  // package change (new frequency + packageChangeDate re-anchor). One save =
  // renewal + any package change. Service TYPES stay in the עריכה modal.
  var renewClientId = null;
  var renewSourceState = null;
  var renewLoadToken = 0;
  function renewalErrorMessage(err) {
    var message = String(err && err.message || '');
    if (err && err.code === 'finance_unavailable') return FINANCE_UNAVAILABLE_MSG; // nothing was sent
    if (/renewal_coverage_intent_required|renewal_coverage_protocol_unavailable/.test(message)) return 'יש לרענן את היישום לפני רישום תשלום חדש. גרסת המקור טרם אישרה את תקופת התשלום; לא נוצר חיוב.';
    if (/renewal_recorded_coverage_changed|renewal_duplicate_cycle|renewal_cycle_requires_review/.test(message)) return 'קיימת תקופת תשלום או רשומת גבייה שדורשת בדיקה. יש לשמור את הכיסוי הרשום ולבדוק בגבייה לפני חידוש.';
    if (message.indexOf('renewal_coverage_overlap') >= 0) return 'תקופת הכיסוי חופפת לתקופה ששולמה כבר. יש לבחור תקופה שמתחילה אחרי סוף התקופה ששולמה (אפשר לבדוק אותה בגבייה).';
    if (message.indexOf('extra_charge_pending') >= 0) return 'יש חיוב נוסף פתוח למטופל. יש לחזור אל הוסף טיפול ולהשלים את הבדיקה לפני חידוש.';
    if (message.indexOf('renewal_payment_exists') >= 0) return 'כבר קיימת רשומת תשלום לחודש הזה. יש לבדוק אותה בגבייה לפני חידוש.';
    if (message.indexOf('renewal_advance_confirmation_required') >= 0) return 'כבר דווח תשלום באותו תאריך. כדי לרשום מקדמה נוספת לחודש הבא יש לפתוח מחדש ולאשר במפורש שזה תשלום נפרד.';
    if (message.indexOf('renewal_snapshot_changed') >= 0 || message.indexOf('renewal_period_changed') >= 0) return 'פרטי המטופל השתנו. יש לפתוח את החידוש מחדש ולבדוק את החודש והסכום.';
    if (message.indexOf('renewal_credit_changed') >= 0) return 'הזיכוי לקיזוז השתנה בינתיים (בוטל, נוצל או שונה). יש לפתוח את החידוש מחדש.';
    if (message.indexOf('invalid_balance_due_date') >= 0) return 'מועד היתרה לא תקין — לא לפני תאריך התשלום, ועד 180 יום מהיום.';
    if (message.indexOf('duplicate_monthly_cycle') >= 0) return 'כבר קיימת יותר מרשומת תשלום אחת לחודש הזה. יש לבדוק בגבייה.';
    if (message.indexOf('cycle_not_settled') >= 0) return 'מועד הגבייה כבר עודכן או שהתשלום השתנה. יש לפתוח את החלון מחדש.';
    if (message.indexOf('financial_operation_pending') >= 0) return 'יש פעולת תשלום פתוחה למטופל. יש להשלים או לסגור אותה לפני עדכון מועד הגבייה.';
    return 'לא ניתן לאמת את מצב החידוש. יש לפתוח שוב את החלון כדי לבדוק מה נשמר; אין ליצור חידוש נוסף בינתיים.';
  }
  function showRenewalOperation(op) {
    if (op.kind && op.kind !== 'renewal') throw new Error('renewal_kind_mismatch');
    renewSourceState = { operation: op };
    var form = $('#renewForm');
    // Any spinner the submit/mark-paid buttons still carry belongs to the call
    // that got us here; drop it before the recovery gating takes over.
    busyEnd($('#renewSubmit'));
    busyEnd($('#renewMarkPaid'));
    busyEnd($('#renewResume'));
    busyEnd($('#renewReviewResolve'));
    form.hidden = true;
    $('#renewSettled').hidden = true;
    $('#renewPartial').hidden = true;
    $('#renewPriorPartial').hidden = true;
    $('#renewClientName').textContent = 'חידוש לחודש ' + monthLabel(op.cycleDate);
    form.querySelectorAll('input, textarea, select').forEach(function (el) { el.disabled = true; });
    $('#renewSubmit').hidden = true;
    $('#renewMarkPaid').hidden = true;
    $('#renewRecovery').hidden = false;
    var summary = 'חידוש לחודש ' + monthLabel(op.cycleDate) + ' — ' + money(op.payment.amountPaid) + '. ';
    if (op.state === 'done') summary += 'החידוש והתשלום נשמרו. יש לאשר את ההשלמה כדי לסגור את הפעולה.';
    else if (['acknowledged', 'cancelled', 'reviewed'].indexOf(op.state) >= 0) summary += 'הפעולה כבר נסגרה. ניתן לסגור את החלון; לא בוצע חידוש נוסף.';
    else if (op.state === 'review') summary += 'התוצאה דורשת בדיקה ידנית מול הגבייה. אין לחדש שוב או לשנות את החיוב עד להשלמת הבדיקה.';
    else summary += 'נשמרה בקשת חידוש שטרם אושרה כהושלמה. המשך מתייחס לאותו חודש ולא ייצור חידוש לחודש הבא.';
    $('#renewRecoveryText').textContent = summary;
    $('#renewResume').textContent = op.state === 'done' ? 'אישור וסגירה' : 'בדיקה והמשך החידוש המקורי';
    $('#renewResume').disabled = op.state === 'review' || op.state === 'cancelled' || op.state === 'acknowledged' || op.state === 'reviewed';
    $('#renewCancelIntent').hidden = op.state !== 'prepared';
    $('#renewReviewResolve').hidden = op.state !== 'review';
  }
  async function refreshRenewalState(clientId, token) {
    var data = await apiPostAction('getRenewalState', { clientId: clientId });
    if (!data || data.ok !== true || data.protocol !== 1) throw new Error('renewal_protocol_unavailable');
    if (token !== renewLoadToken || renewClientId !== clientId) return;
    if (data.operation) { showRenewalOperation(data.operation); return; }
    if (data.coveragePolicy !== 'payment-date-v2' || !data.paymentId) throw new Error('renewal_coverage_protocol_unavailable');
    if (!data.client || !data.snapshot || !data.cycleDate) throw new Error('renewal_state_missing');
    // The stored billing date names a month that is already PAID: nothing can be renewed for it. Explain and
    // offer the one safe step (move the date forward) instead of a form that can only be refused.
    if (data.cycleSettled && data.cycleSettled.nextBillingDate) { showRenewalSettled(data); return; }
    $('#renewSettled').hidden = true;
    renewSourceState = data;
    var client = normalizeClientFromSheet(data.client), form = $('#renewForm');
    form.hidden = false;
    var clientIndex = state.clients.findIndex(function (c) { return String(c.id) === String(clientId); });
    if (clientIndex >= 0) state.clients[clientIndex] = client;
    form.querySelectorAll('input, textarea, select').forEach(function (el) { el.disabled = false; });
    $('#renewClientName').textContent = 'חידוש עבור: ' + (client.name || '') + ' — ' + monthLabel(data.cycleDate);
    form.renewAmount.value = client.pricePerSession || '';
    form.renewDate.value = today();
    var prior = data.priorPayment, recorded = prior && CL.recordedCoverage(prior);
    form.renewCoverageIntent.value = recorded ? 'advance' : 'ordinary';
    var suggested = CL.paymentDateCoverage(data.cycleDate);
    form.renewCoverageStart.value = recorded ? CL.isoFromLocalDate(recorded.start) : suggested.start;
    form.renewCoverageEnd.value = recorded ? CL.isoFromLocalDate(recorded.end) : suggested.end;
    updateRenewalCoveragePreview(form);
    var host = $('[data-host="renewSessions"]', form);
    if (host) renderSessionsHost(host, client.serviceType, client.sessionsPerWeek, client.sessionsUnit);
    $('#renewRecovery').hidden = true;
    $('#renewSubmit').hidden = false;
    busyEnd($('#renewSubmit'));
    $('#renewMarkPaid').hidden = true;
    busyEnd($('#renewMarkPaid'));
    // What is already paid for this month (a partial payment) — the form below records the REST in full.
    var partialLine = $('#renewPriorPartial');
    if (prior && normalizePaymentStatus(prior.status) === 'partial' && toNum(prior.amountPaid) > 0) {
      var pDue = toNum(prior.amountDue), pPaid = toNum(prior.amountPaid);
      partialLine.textContent = 'שולם עד כה ' + money(pPaid) + ' מתוך ' + money(pDue) + ' · יתרה ' + money(Math.max(0, pDue - pPaid)) +
        (fmtDate(prior.balanceDueDate) ? ' עד ' + displayDate(prior.balanceDueDate) : '') +
        '. «חידוש ותשלום» רושם את החודש כשולם במלואו (הסכום החודשי המלא); «תשלום חלקי» רושם חלק נוסף.';
      partialLine.hidden = false;
    } else partialLine.hidden = true;
    $('#renewPartial').hidden = true;
    $('#renewPartialOpen').hidden = false;
    // An open credit to deduct (2026-12-03) — never on a month that is already partly paid.
    renewCreditCtx = null;
    $('#renewCredit').hidden = true;
    if (!(prior && normalizePaymentStatus(prior.status) === 'partial') && CL) {
      var credToken = token;
      loadCredits().then(function () { if (credToken === renewLoadToken && renewSourceState && !renewSourceState.operation) renderRenewCredit(); });
    }
  }
  /* The renewal's credit line: the OLDEST pending deduct credit not above the monthly sum. Ticked by
   * default; the patient then pays the sum minus the credit, and the credit closes in the same save. */
  var renewCreditCtx = null;
  function renderRenewCredit() {
    var form = $('#renewForm'), box = $('#renewCredit');
    var amount = toNum(form.renewAmount.value);
    var cr = renewClientId ? CL.openDeductCredit(creditRows(), renewClientId, amount) : null;
    renewCreditCtx = cr ? CL.normalizeCredit(cr) : null;
    if (!renewCreditCtx) { box.hidden = true; return; }
    $('#renewCreditText').textContent = 'לקזז זיכוי ' + money(renewCreditCtx.amount) + ' (' + creditTypeLabel(renewCreditCtx.creditType) + ')' +
      ' — לגבות ' + money(Math.max(0, amount - renewCreditCtx.amount)) + ' במקום ' + money(amount);
    box.hidden = false;
  }
  /* «תשלום חלקי» (2026-12-02, CHANGELOG-partial-payment-balance.md): records part of THIS month's payment
   * on the month's own row (the same id the renewal would settle), with the agreed balance date. The
   * billing date does NOT move — the month is not paid yet. When the rest arrives, «חידוש ותשלום»
   * settles the same row in full (B2) and moves the date. Writes through persistPayment (savePayment),
   * the one payment write path; the source re-validates and refuses while a financial operation is open. */
  function renewPartialTotals() {
    var src = renewSourceState, form = $('#renewForm');
    var prior = src && src.priorPayment && normalizePaymentStatus(src.priorPayment.status) === 'partial' ? src.priorPayment : null;
    var due = prior ? toNum(prior.amountDue) : toNum(form.renewAmount.value);
    var before = prior ? toNum(prior.amountPaid) : 0;
    var now = toNum($('#renewPartialAmount').value);
    return { prior: prior, due: due, before: before, now: now, total: before + now };
  }
  function updateRenewPartialPreview() {
    var t = renewPartialTotals(), bd = $('#renewPartialBalanceDate').value;
    $('#renewPartialPreview').textContent = t.now > 0
      ? 'סה״כ ישולם ' + money(t.total) + ' מתוך ' + money(t.due) + ' · יתרה ' + money(Math.max(0, t.due - t.total)) + (bd ? ' עד ' + displayDate(bd) : '')
      : '';
  }
  function openRenewPartial() {
    var src = renewSourceState;
    if (!src || src.operation || src.settled || !src.cycleDate || state.role !== 'editor') return;
    var t = renewPartialTotals();
    if (!(t.due > 0)) { renewNotice('יש להזין סכום חודשי לפני רישום תשלום חלקי'); return; }
    renewNotice('');
    $('#renewPartialHead').textContent = 'תשלום חלקי עבור ' + monthLabel(src.cycleDate) + ' — סכום החודש ' + money(t.due) +
      (t.before ? ', שולם עד כה ' + money(t.before) : '');
    $('#renewPartialAmount').value = '';
    $('#renewPartialDate').value = today();
    $('#renewPartialBalanceDate').value = t.prior && fmtDate(t.prior.balanceDueDate) ? fmtDate(t.prior.balanceDueDate) : '';
    $('#renewPartialError').hidden = true;
    updateRenewPartialPreview();
    $('#renewForm').hidden = true;
    $('#renewPartial').hidden = false;
    busyEnd($('#renewPartialSave'));
    $('#renewPartialAmount').focus();
  }
  function closeRenewPartial() {
    $('#renewPartial').hidden = true;
    if (renewSourceState && !renewSourceState.operation && !renewSourceState.settled) $('#renewForm').hidden = false;
  }
  function saveRenewPartial() {
    var src = renewSourceState, btn = $('#renewPartialSave'), errEl = $('#renewPartialError');
    if (!src || src.operation || src.settled || !renewClientId || busyIs(btn) || state.role !== 'editor') return;
    var cid = renewClientId, token = renewLoadToken;
    var client = state.clients.find(function (c) { return String(c.id) === String(cid); }) || normalizeClientFromSheet(src.client || {});
    var t = renewPartialTotals(), date = $('#renewPartialDate').value, bd = $('#renewPartialBalanceDate').value;
    var prior = t.prior;
    var cov = prior && CL.recordedCoverage(prior) ? { start: CL.isoFromLocalDate(CL.recordedCoverage(prior).start), end: CL.isoFromLocalDate(CL.recordedCoverage(prior).end) }
      : CL.paymentDateCoverage(date);
    var row = {
      id: prior ? prior.id : src.paymentId, clientId: cid, clientName: client.name || '',
      billingType: 'monthly', dueDate: src.cycleDate,
      amountDue: t.due, amountPaid: t.total, status: 'partial', paymentDate: date,
      method: prior ? (prior.method || '') : '',
      notes: ((prior && prior.notes ? prior.notes + '\n' : '') + 'תשלום חלקי ' + money(t.now) + ' ב-' + displayDate(date)).slice(0, 1000),
      bundleSize: 0, sessionsUsed: 0,
      coverageStart: cov ? cov.start : '', coverageEnd: cov ? cov.end : '',
      balanceDueDate: bd
    };
    var why = !(t.now > 0) ? 'יש להזין את הסכום שהתקבל עכשיו' : !cov ? 'יש לבחור תאריך תשלום' : partialPaymentProblem(row, t.due);
    if (why) { errEl.textContent = why; errEl.hidden = false; return; }
    errEl.hidden = true;
    busyStart(btn);
    persistPayment(row)
      .then(function () {
        toast('נרשם תשלום חלקי ' + money(t.now) + ' — יתרה ' + money(t.due - t.total) + ' עד ' + displayDate(bd));
        if (token === renewLoadToken) closeRenewModal();
        return loadAll();
      })
      .catch(function (err) {
        errEl.textContent = 'התשלום החלקי לא נשמר: ' + renewalErrorMessage(err);
        errEl.hidden = false;
      })
      .then(function () { busyEnd(btn); });
  }
  /* The reason the last renewal attempt was not saved, kept ON SCREEN with its code so it can be read and
   * reported (Oren, 01/12/2026: «לא הצלחתי לבצע חידוש תשלום» — the toast was gone and nobody knew why). */
  function renewNotice(text, err) {
    var el = $('#renewNotice');
    if (!el) return;
    var code = String(err && (err.code || err.message) || '').match(/^[a-z][a-z0-9_]{2,60}$/i);
    el.textContent = text ? text + (code ? ' (קוד: ' + code[0] + ')' : '') : '';
    el.hidden = !text;
  }
  function showRenewalSettled(data) {
    var s = data.cycleSettled, form = $('#renewForm');
    renewSourceState = { settled: s };
    form.hidden = true;
    $('#renewPartial').hidden = true;
    $('#renewPriorPartial').hidden = true;
    form.querySelectorAll('input, textarea, select').forEach(function (el) { el.disabled = true; });
    $('#renewSubmit').hidden = true;
    $('#renewMarkPaid').hidden = true;
    $('#renewRecovery').hidden = true;
    var name = data.client && data.client.name ? String(data.client.name) : '';
    $('#renewClientName').textContent = (name ? name + ' — ' : '') + 'התשלום של ' + monthLabel(s.cycleDate) + ' כבר רשום';
    $('#renewSettledText').textContent = 'בכרטיס רשום מועד גבייה ' + displayDate(s.cycleDate) + ', אבל התשלום הזה כבר נרשם: ' + money(s.amountPaid) +
      (s.paymentDate ? ', שולם ב-' + displayDate(s.paymentDate) : '') + (s.coverageEnd ? ', מכסה עד ' + displayDate(s.coverageEnd) : '') +
      '. מועד הגבייה בכרטיס לא התקדם, ולכן אי אפשר לרשום חידוש. הכפתור מעדכן רק את מועד הגבייה ל-' + displayDate(s.nextBillingDate) +
      ' — לא נוצר ולא משתנה שום תשלום. מיד אחר כך אפשר לרשום את החידוש הבא.';
    var btn = $('#renewSettledAdvance');
    busyEnd(btn);
    btn.disabled = state.role !== 'editor';
    $('#renewSettled').hidden = false;
  }
  function advanceSettledCycle() {
    var s = renewSourceState && renewSourceState.settled, btn = $('#renewSettledAdvance');
    if (!s || !renewClientId || busyIs(btn)) return;
    var cid = renewClientId, token = renewLoadToken;
    busyStart(btn);
    renewNotice('');
    apiPostAction('advancePaidCycle', { clientId: cid, expectedCycle: s.cycleDate, expectedPaymentId: s.paymentId, submissionId: 'adv-' + uid() })
      .then(function (res) {
        toast('מועד הגבייה עודכן ל-' + displayDate(res && res.nextBillingDate || s.nextBillingDate));
        return loadAll();
      })
      .catch(function (err) { renewNotice(renewalErrorMessage(err), err); })
      .then(function () {
        busyEnd(btn);
        // a fresh source read decides what the window shows next: the renewal form for the following month
        if (token === renewLoadToken && renewClientId === cid) {
          return refreshRenewalState(cid, token).catch(function (err) { $('#renewClientName').textContent = renewalErrorMessage(err); });
        }
      });
  }
  async function openRenewModal(client) {
    renewClientId = client.id;
    renewSourceState = null;
    var token = ++renewLoadToken, form = $('#renewForm');
    if (!form) return;
    form.reset();
    form.hidden = false;
    form.querySelectorAll('input, textarea, select').forEach(function (el) { el.disabled = true; });
    $('#renewSubmit').hidden = false;
    $('#renewSubmit').disabled = true;
    $('#renewMarkPaid').hidden = true;
    $('#renewRecovery').hidden = true;
    $('#renewPartial').hidden = true;
    $('#renewPriorPartial').hidden = true;
    $('#renewSettled').hidden = true;
    renewNotice('');
    $('#renewClientName').textContent = 'בודק את מצב החידוש עבור ' + (client.name || '') + '…';
    $('#renewModal').hidden = false;
    try { await refreshRenewalState(client.id, token); }
    catch (err) {
      if (token === renewLoadToken) $('#renewClientName').textContent = renewalErrorMessage(err);
    }
  }
  function closeRenewModal() {
    var m = $('#renewModal');
    if (m) m.hidden = true;
    renewClientId = null;
    renewSourceState = null;
    renewLoadToken++;
  }
  /* 2026-12-03 (CHANGELOG-late-payment-coverage.md): ONE rule decides the
   * payment date and the period it pays for — CL.renewalCoverageCheck, mirrored
   * by _finRenewalCoverageError in Code.gs. A late payment (paid after the
   * chosen period started) is valid; every refusal says what to fix.
   * -> { coverage: { start, end, next } } or { error, code }. */
  function renewalCoverageSelection(form) {
    if (!CL) return { error: 'לא ניתן לחשב את תקופת הכיסוי. יש לרענן את היישום.' };
    var prior = renewSourceState && renewSourceState.priorPayment;
    return CL.renewalCoverageCheck({
      intent: form.renewCoverageIntent.value, paymentDate: form.renewDate.value, today: today(),
      start: form.renewCoverageStart.value, end: form.renewCoverageEnd.value, prior: prior || null,
      payments: state.payments, clientId: renewClientId,
      paymentId: renewSourceState && renewSourceState.paymentId
    });
  }
  function updateRenewalCoveragePreview(form) {
    var explicit = form.renewCoverageIntent.value === 'advance';
    $('#renewCoverageFields').hidden = !explicit;
    var check = renewalCoverageSelection(form), coverage = check.coverage;
    var preview = $('#renewCoveragePreview');
    preview.classList.toggle('renew-coverage-error', !coverage);
    preview.textContent = coverage
      ? 'כיסוי: ' + displayDate(coverage.start) + ' עד ' + displayDate(coverage.end) + ' · גבייה הבאה: ' + displayDate(coverage.next)
      : check.error;
  }
  async function submitDurableRenewal(form) {
    var submit = $('#renewSubmit');
    if (busyIs(submit) || !renewClientId || !renewSourceState || renewSourceState.operation || renewSourceState.settled) return;
    var cid = renewClientId, token = renewLoadToken;
    renewNotice(''); // a new attempt: the previous refusal no longer describes what is on screen
    var c = normalizeClientFromSheet(renewSourceState.client);
    var fd = new FormData(form), amount = toNum(fd.get('renewAmount'));
    if (!amount || amount <= 0) { toast('יש להזין סכום', true); return; }
    var paidDate = String(fd.get('renewDate') || ''), notes = (fd.get('renewNotes') || '').trim();
    var pkg = readPackageSessionsFromForm(c, form), changed = packageSessionsChanged(c, pkg);
    // The operator distinguishes an ordinary receipt from an explicit period.
    // Ordinary coverage starts on paidDate; an advance uses the chosen pair.
    var coverageIntent = fd.get('renewCoverageIntent');
    var coverageCheck = renewalCoverageSelection(form), paidCoverage = coverageCheck.coverage;
    if (!paidCoverage) {
      // the precise reason (what to fix) — in the toast AND kept on screen
      toast(coverageCheck.error, true); renewNotice(coverageCheck.error); return;
    }
    // The scheduled cycle date remains the immutable financial item key.
    var patch = { pricePerSession: amount, paymentDate: paidDate,
      nextBillingDate: paidCoverage.next };
    if (changed) {
      c.sessionsPerWeek = pkg.sessions; c.sessionsUnit = pkg.units;
      patch.sessionsPerWeek = clientForSheet(c).sessionsPerWeek;
      patch.packageChangeDate = paidDate;
    }
    var renewRow = basePaymentPaidOn(c, renewSourceState.cycleDate, amount, paidDate, notes);
    renewRow.id = renewSourceState.paymentId;
    // a ticked deduct credit (2026-12-03): the patient pays the sum minus the credit; the source closes the
    // credit in the same locked step and refuses if it changed meanwhile
    var creditOffset = renewCreditCtx && !$('#renewCredit').hidden && $('#renewCreditUse').checked &&
      renewCreditCtx.amount > 0 && renewCreditCtx.amount <= toNum(amount) ? renewCreditCtx : null;
    if (creditOffset) renewRow.amountPaid = Math.round((toNum(amount) - creditOffset.amount) * 100) / 100;
    renewRow.coverageStart = paidCoverage.start; renewRow.coverageEnd = paidCoverage.end;
    // B2: an existing unpaid/partial row of this cycle is SETTLED in place by
    // the source (guarded against the row it pins at reserve), never duplicated.
    var priorRow = renewSourceState.priorPayment;
    if (priorRow && priorRow.status === 'paid') { toast('כבר קיימת רשומת תשלום לחודש הזה. יש לבדוק אותה בגבייה לפני חידוש.', true); return; }
    if (priorRow) { renewRow.notes = notes || priorRow.notes || ''; renewRow.method = priorRow.method || ''; }
    // A new future-cycle payment reusing the last recorded paid date can be a
    // genuine two-month advance OR an accidental retry after a lost response.
    // Require a deliberate second-payment confirmation; the source checks the
    // same condition under lock and refuses old clients without confirmation.
    var sameDateFutureAdvance = !!fmtDate(c.paymentDate) && fmtDate(c.paymentDate) === paidDate &&
      renewSourceState.cycleDate > today() && paidDate < renewSourceState.cycleDate;
    var advanceConfirmed = false;
    if (sameDateFutureAdvance) {
      if (coverageIntent !== 'advance') { toast('תשלום נוסף באותו תאריך דורש בחירה מפורשת במקדמה ובתקופת הכיסוי שלה.', true); return; }
      advanceConfirmed = confirm('בכרטיס כבר מופיע תשלום בתאריך ' + fmtDate(c.paymentDate) +
        '. כעת נפתח חיוב נוסף עבור ' + monthLabel(renewSourceState.cycleDate) +
        '. האם התקבל בפועל תשלום נוסף ונפרד עבור חודש זה? אם מדובר בניסיון חוזר אחרי שמירה שלא אושרה — בחרו ביטול ובדקו את הגבייה.');
      if (!advanceConfirmed) { toast('לא נוצר תשלום נוסף. יש לבדוק את התשלום הקודם בגבייה.', true); return; }
    }
    var request = { opId: 'renew-' + uid(), clientId: cid, snapshot: renewSourceState.snapshot,
      cycleDate: renewSourceState.cycleDate, coverageIntent: coverageIntent, patch: patch,
      payment: paymentForSheet(renewRow) };
    if (priorRow) request.priorPayment = { id: priorRow.id, status: priorRow.status, amountPaid: priorRow.amountPaid };
    if (advanceConfirmed) request.advanceConfirmed = true;
    if (creditOffset) request.creditOffset = { id: creditOffset.id, amount: String(creditOffset.amount) };
    busyStart(submit);
    $('#renewMarkPaid').disabled = true;
    form.querySelectorAll('input, textarea, select').forEach(function (el) { el.disabled = true; });
    try {
      var reserved = await apiPostAction('reserveRenewal', request);
      if (!reserved || reserved.ok !== true || !reserved.operation) throw new Error('renewal_not_reserved');
      var result = await apiPostAction('applyRenewal', { opId: reserved.operation.id });
      if (!result || result.ok !== true || !result.operation) throw new Error('renewal_not_confirmed');
      if (token === renewLoadToken) showRenewalOperation(result.operation);
      if (creditOffset) { try { await reloadCredits(); } catch (_) { /* the ledger is fail-soft */ } }
      await loadAll();
    } catch (err) {
      toast(renewalErrorMessage(err), true);
      if (token === renewLoadToken) {
        renewSourceState = null;
        try { await refreshRenewalState(cid, token); } catch (_) { /* stays disabled until a fresh source read */ }
        if (token === renewLoadToken) renewNotice('החידוש לא נשמר: ' + renewalErrorMessage(err), err);
      }
    } finally {
      if (token === renewLoadToken && renewSourceState && !renewSourceState.operation) busyEnd(submit);
    }
  }
  async function resolveRenewalReview() {
    var op = renewSourceState && renewSourceState.operation;
    if (!op || op.state !== 'review' || busyIs($('#renewReviewResolve'))) return;
    var token = renewLoadToken, cid = renewClientId, btn = $('#renewReviewResolve');
    busyStart(btn);
    try {
      var current = await apiPostAction('getRenewalState', { clientId: cid });
      if (token !== renewLoadToken || !current.operation || !current.operation.review) return;
      var view = current.operation.review;
      var text = 'חודש מקורי: ' + monthLabel(op.cycleDate) + '. סכום מבוקש: ' + money(op.payment.amountPaid) +
        '. מועד הגבייה הרשום כעת: ' + (view.nextBillingDate ? displayDate(view.nextBillingDate) : 'חסר') +
        '. רשומות תשלום שנמצאו: ' + view.paymentCount + '.\n';
      view.payments.forEach(function (p) { text += 'תשלום: ' + money(p.amountPaid) + ' (' + (PAYMENT_STATUSES.find(function (s) { return s.id === normalizePaymentStatus(p.status); }) || {}).he + ')\n'; });
      if (!confirm(text + 'סגירת הבירור לא תיצור תשלום ולא תתקן את הנתונים. יש לבדוק את הגבייה ולתעד מה נשאר לתיקון. האם השלמת את הבדיקה?')) return;
      var reason = prompt('תוצאת הבדיקה ומה נשאר לתיקון (לפחות 10 תווים):');
      if (!reason || reason.trim().length < 10) return;
      var result = await apiPostAction('resolveRenewalReview', { opId: op.id, reviewToken: view.token,
        reason: reason.trim(), acceptCurrent: true });
      if (!result || result.ok !== true || !result.operation || result.operation.state !== 'reviewed') throw new Error('review_not_saved');
      if (token === renewLoadToken) { closeRenewModal(); toast('הבדיקה תועדה. נתוני הכרטיס והתשלומים לא שונו.'); }
      await loadAll();
    } catch (err) { toast(renewalErrorMessage(err), true); }
    finally { busyEnd(btn); }
  }
  async function continueRenewal(cancel) {
    if (!renewSourceState || !renewSourceState.operation) return;
    var op = renewSourceState.operation, token = renewLoadToken, cid = renewClientId;
    var resume = $('#renewResume'), cancelBtn = $('#renewCancelIntent');
    if (busyIs(resume) || busyIs(cancelBtn)) return;
    busyStart(resume); busyStart(cancelBtn);
    try {
      var action = cancel ? 'cancelRenewal' : op.state === 'done' ? 'acknowledgeRenewal' : 'applyRenewal';
      var data = await apiPostAction(action, { opId: op.id });
      if (!data || data.ok !== true || !data.operation) throw new Error('renewal_not_confirmed');
      if (token !== renewLoadToken) return;
      if (data.operation.state === 'acknowledged' || data.operation.state === 'cancelled') {
        closeRenewModal();
        toast(data.operation.state === 'acknowledged' ? 'החידוש והתשלום אושרו' : 'בקשת החידוש בוטלה לפני שינוי הנתונים');
      } else showRenewalOperation(data.operation);
      await loadAll();
    } catch (err) {
      toast(renewalErrorMessage(err), true);
      if (token === renewLoadToken) { try { await refreshRenewalState(cid, token); } catch (_) {} }
    } finally {
      busyEnd(cancelBtn);
      busyEnd(resume); // drop the spinner before the gating value is recomputed
      if (token === renewLoadToken && renewSourceState && renewSourceState.operation) {
        resume.disabled = ['review', 'reviewed', 'acknowledged', 'cancelled'].indexOf(renewSourceState.operation.state) >= 0;
      }
    }
  }

  // --- Shared package-change core (single implementation) ----------------
  // Formerly the body of the standalone שינוי חבילה modal; kept as pure-ish
  // helpers so the חידוש ותשלום modal reuses ONE implementation of the rule
  // (no forked second copy). readPackageSessionsFromForm reads the per-service
  // frequency host keyed by the client's existing services; packageSessionsChanged
  // reports whether that differs from the stored plan (counts or units).
  function readPackageSessionsFromForm(client, form) {
    var services = parseServices(client.serviceType);
    var host = $('[data-host="renewSessions"]', form);
    if (!services.length || !host) return null;
    var raw = readSessionsHost(host);
    var units = readSessionsUnits(host);
    var sessions = {};
    var total = 0;
    services.forEach(function (s) { sessions[s] = wholeSessions(raw[s] || 0); total += sessions[s]; });
    if (!total) return null; // nothing meaningful entered → renew without a package change
    return { sessions: sessions, units: units };
  }
  function packageSessionsChanged(client, pkg) {
    if (!pkg) return false;
    var services = parseServices(client.serviceType);
    var cur = parseSessionsBreakdown(client.sessionsPerWeek, client.serviceType);
    var curUnits = client.sessionsUnit || parseSessionsUnits(client.sessionsPerWeek);
    for (var i = 0; i < services.length; i++) {
      var s = services[i];
      if (wholeSessions(cur[s] || 0) !== wholeSessions(pkg.sessions[s] || 0)) return true;
      if (sessionUnitFor(s, curUnits) !== sessionUnitFor(s, pkg.units)) return true;
    }
    return false;
  }

  function updateAddChargeBillingDayVisibility(form) {
    if (!form) return;
    var type = form.billingType && form.billingType.value;
    var wrap = $('#addChargeBillingDayWrap');
    var freqWrap = $('#addChargeFreqWrap');
    if (wrap) {
      if (type === 'monthly') wrap.classList.remove('field-hidden');
      else wrap.classList.add('field-hidden');
    }
    // Days/week only makes sense for a recurring (monthly) treatment, not a
    // one-time charge.
    if (freqWrap) {
      if (type === 'monthly') freqWrap.classList.remove('field-hidden');
      else freqWrap.classList.add('field-hidden');
    }
  }

  function handleRemoveCharge(chargeId) {
    if (state.role !== 'editor') return;
    var charge = state.charges.find(function (c) { return c.id === chargeId; });
    if (!charge) return;
    if (!confirm('להסיר חיוב זה?\n' + (charge.description || ''))) return;
    var prevCharges = state.charges.slice();
    state.charges = state.charges.filter(function (c) { return c.id !== chargeId; });
    render();
    return persistRemoveCharge(chargeId)
      .then(function () { toast('החיוב הוסר'); })
      .catch(function (e) {
        state.charges = prevCharges;
        render();
        toast('שגיאה: ' + e.message, true);
      });
  }

  function openSettingsModal() {
    var form = $('#settingsForm');
    if (!form) return;
    form.reset();
    var s = state.settings || {};
    form.bankName.value = s.bankName || '';
    form.bankBranch.value = s.bankBranch || '';
    form.bankAccount.value = s.bankAccount || '';
    form.bankHolder.value = s.bankHolder || '';
    if (form.orenWhatsapp) form.orenWhatsapp.value = s.orenWhatsapp || '';
    $('#settingsModal').hidden = false;
  }
  function closeSettingsModal() { $('#settingsModal').hidden = true; }

  // --- auth
  function applyRole() {
    document.body.classList.toggle('viewer', state.role !== 'editor');
  }
  // One-screen sign-in (2026-10-20): the allow-listed names are shown next to the PIN field; the PIN and the chosen name are
  // posted together ({pin, user}), so no second screen is needed. If the names cannot be loaded the old two-step flow
  // (PIN -> name picker) still works as a fallback.
  var pinChosen = '';
  function loadPinNames() {
    var box = $('#pinNames');
    if (!box) return;
    pinChosen = '';
    // plain fetch on purpose: apiFetch's 401 handler calls showPin(), which would call this again (loop)
    fetch('/api/users', { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      var users = Array.isArray(data && data.users) ? data.users.filter(function (u) { return typeof u === 'string' && u; }) : [];
      box.textContent = '';
      users.forEach(function (name) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost user-btn';
        b.textContent = name;
        b.setAttribute('aria-pressed', 'false');
        b.addEventListener('click', function () {
          pinChosen = name;
          $$('#pinNames .user-btn').forEach(function (x) {
            var on = x === b;
            x.className = 'btn ' + (on ? 'btn-primary' : 'btn-ghost') + ' user-btn';
            x.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          var err = $('#pinError'); if (err) err.hidden = true;
          var pi = $('#pinInput'); if (pi) pi.focus();
        });
        box.appendChild(b);
      });
    }).catch(function () { box.textContent = ''; });
  }
  function showPin() {
    loadPinNames();
    var picker = $('#userScreen');
    if (picker) picker.hidden = true;
    $('#pinScreen').hidden = false;
    $('#app').hidden = true;
    $('#pinInput').value = '';
    $('#pinInput').focus();
  }
  function enterApp() {
    var pin = $('#pinScreen');
    var picker = $('#userScreen');
    var app = $('#app');
    if (pin) pin.hidden = true;
    if (picker) picker.hidden = true;
    if (app) app.hidden = false;
    applyRole();
    renderSessionUser();
    setView('dashboard');
  }
  // Header: "מחובר/ת כ: <name> · החלף" — only when the session carries a name.
  // The name is written with textContent (it is allow-listed server-side, but
  // never interpolated into HTML regardless).
  function renderSessionUser() {
    var box = $('#sessionUser');
    var nameEl = $('#sessionUserName');
    if (!box || !nameEl) return;
    if (state.user) { nameEl.textContent = state.user; box.hidden = false; }
    else { nameEl.textContent = ''; box.hidden = true; }
  }
  // After a correct PIN: read the cookie's name; empty -> the picker (the
  // PIN is handed to it in a closure for ONE re-issue call, never stored).
  // Any name -> straight into the app.
  function finishLogin(pin) {
    return apiMe().then(function (user) {
      if (user) { state.user = user; enterEditor(); return; }
      showUserPicker(pin);
    });
  }
  function enterEditor() {
    try { sessionStorage.setItem('ez_role', 'editor'); } catch (_) {}
    // Switching to / from a payment controller on the same tab starts from a clean page: what the
    // previous person loaded must not stay in this tab's memory (the server refuses a controller's
    // reads anyway; this keeps the browser honest too). The session cookie survives the reload.
    if (state.loaded && state.loadedFor !== state.user && (state.controller || state.loadedController)) { location.reload(); return; }
    state.role = 'editor';
    enterApp();
    // The data routes are session-gated: the load fired at init was
    // refused (401) until this PIN minted the cookie, so load now.
    if (!state.loaded) loadAll().catch(function () {});
  }
  // Name picker: one tappable button per allow-listed name (GET /api/users),
  // no free text. Picking re-posts {pin, user} to /api/verify-pin so the
  // cookie is re-issued with the name inside the signed token. `pin` lives
  // only in this closure and is dropped after the single call.
  function showUserPicker(pin) {
    var screen = $('#userScreen');
    var box = $('#userButtons');
    var err = $('#userError');
    if (!screen || !box) { enterEditor(); return; }
    $('#pinScreen').hidden = true;
    $('#app').hidden = true;
    screen.hidden = false;
    if (err) err.hidden = true;
    box.textContent = '';
    apiUsers().then(function (users) {
      if (!users.length) { showPin(); return; } // nothing to pick: a name-less session reaches no data, so start over
      users.forEach(function (name) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-primary user-btn';
        b.textContent = name;
        b.addEventListener('click', function () {
          if (pin == null) return; // already used
          var chosen = pin;
          pin = null;
          if (err) err.hidden = true;
          $$('#userButtons .user-btn').forEach(function (x) { x.disabled = true; });
          busyStart(b); // the chosen name spins while the PIN is re-verified
          apiVerifyPin(chosen, name).then(function (ok) {
            chosen = null;
            if (!ok) throw new Error('verify-pin refused');
            return apiMe();
          }).then(function (user) {
            state.user = user;
            enterEditor();
          }).catch(function () {
            // Re-issue failed (network / PIN changed meanwhile): back to the
            // PIN screen — the PIN is gone from memory, so it must be retyped.
            busyEnd(b);
            if (err) err.hidden = false;
            setTimeout(showPin, 900);
          });
        });
        box.appendChild(b);
      });
    }).catch(function (e) {
      // 401 already flipped to the PIN screen. A name-less session cannot reach data (server
      // refuses it), so any other failure also returns to the PIN screen to retry.
      if (!(e && e.message === 'unauthorized')) showPin();
    });
  }

  // --- init
  // Existing clients predate the Clients `phone` column, so their stored phone
  // is blank. Recover it in memory from the originating lead (Leads keeps its
  // canonical phone) — making them matchable for cross-app flows now, without a
  // destructive migration; it persists on the next normal save.
  function backfillClientPhones() {
    if (!Array.isArray(state.clients) || !Array.isArray(state.leads)) return;
    var leadById = {};
    state.leads.forEach(function (l) { if (l && l.id) leadById[l.id] = l; });
    state.clients.forEach(function (c) {
      if (!c) return;
      var own = recoverPhone(c.phone);
      if (own) { c.phone = own; return; } // already has a stored phone
      var lead = c.fromLead ? leadById[c.fromLead] : null;
      if (lead) c.phone = recoverPhone(lead.phone);
    });
  }

  // Bug B: legacy clients saved before the nextBillingDate column have it blank,
  // so renewalInfo would fall back to startDate (banner counts from תחילת טיפול).
  // Reconstruct it from the latest PAID base payment row on load — the next
  // cycle after the DUE date it settled (anchored on the due date, never the
  // paid date, so the billing day doesn't drift) — without overwriting a
  // populated value. Mirrors deriveNextBillingDate in public/charges-logic.js.
  function deriveNextBillingDates() {
    if (!Array.isArray(state.clients) || !Array.isArray(state.payments)) return;
    state.clients.forEach(function (c) {
      if (!c || c.nextBillingDate) return;
      var latest = '';
      state.payments.forEach(function (p) {
        if (!p || p.clientId !== c.id || p.status !== 'paid') return;
        if (paymentKindFromId(p.id).kind !== 'base') return;
        var anchor = p.dueDate || p.paymentDate || '';
        if (anchor && anchor > latest) latest = anchor;
      });
      if (latest) c.nextBillingDate = nextCycleDueDateAfter(c, latest);
    });
  }

  // R10 (2026-11-07): the sources a load could NOT read. A failed read is shown as
  // «מידע לא זמין», never as «no payments / no debts / no tasks».
  function noteLoadGap(gaps, label, err) {
    if (gaps.indexOf(label) < 0) gaps.push(label);
    console.warn('[ezone] read failed (' + label + '):', err && err.message);
  }
  function renderLoadGaps() {
    var box = $('#dataUnavailableBanner'), txt = $('#dataUnavailableText');
    var gaps = Array.isArray(state.loadGaps) ? state.loadGaps : [];
    if (!box || !txt) return;
    if (!gaps.length) { box.hidden = true; txt.textContent = ''; return; }
    txt.textContent = '⚠️ מידע לא זמין כרגע: ' + gaps.join(', ') +
      '. המסך אינו מציג אותו — אין להסיק שאין תשלומים, חובות או משימות. רעננו בעוד רגע.' +
      (financeUnavailable() ? ' פעולות כספיות חסומות עד שהנתונים ייטענו.' : '');
    box.hidden = false;
  }

  async function loadAll(opts) {
    // A payment controller reads ONE thing (the server refuses the rest): the verification list.
    if (state.controller) {
      state.loadGaps = [];
      await loadVerifications();
      state.loaded = true; state.loadedFor = state.user; state.loadedController = true;
      render();
      return;
    }
    var gaps = [];
    try {
      // All six reads are independent Apps Script round-trips (~1-3s each).
      // Fired in PARALLEL: total load = slowest call, not the sum (was serial,
      // 6-18s worst case). Non-critical reads fall back to empty on failure —
      // same semantics as before; only the main load (apiLoad) is fatal.
      // OP-CRM-3A: an operational session does not even ask for money (the
      // server would answer 403); three fewer round-trips at boot for דנה.
      var ops = isOpsScope();
      var results = await Promise.all([
        apiLoad(!!(opts && opts.fresh)),
        ops ? Promise.resolve({ payments: [] }) : apiGetPayments().catch(function (pe) {
          noteLoadGap(gaps, 'תשלומים', pe);
          return { payments: [] };
        }),
        ops ? Promise.resolve({ charges: [] }) : apiGetCharges().catch(function (ce) {
          noteLoadGap(gaps, 'חיובים', ce);
          return { charges: [] };
        }),
        apiGetStopFlags().catch(function (sfe) {
          noteLoadGap(gaps, 'סימוני עצירת טיפול', sfe);
          return { stopFlags: [] };
        }),
        apiGetExtraRequests().catch(function (ere) {
          noteLoadGap(gaps, 'בקשות לטיפול נוסף', ere);
          return { requests: [] };
        }),
        ops ? Promise.resolve({}) : apiLoadSettings().catch(function (se) { noteLoadGap(gaps, 'הגדרות', se); return {}; }),
        apiGetMyStopAlerts().catch(function (mse) {
          noteLoadGap(gaps, 'התראות עצירה', mse);
          return { myStopAlerts: [] };
        }),
        // CRM (OP-CRM-3B): soft — a failed read shows «המידע אינו זמין», never 0.
        apiGetTasks().catch(function (te) { noteLoadGap(gaps, 'משימות', te); return null; }),
        apiGetActivity().catch(function (ae) { noteLoadGap(gaps, 'היסטוריית פעילות', ae); return null; }),
        // Offers CRM (2026-11-03): price-free summaries for «היום שלי» / cards; an ops session never asks
        ops ? Promise.resolve(null) : apiGetOffers().catch(function (oe) { noteLoadGap(gaps, 'הצעות חבילה', oe); return null; }),
        // Names-only therapist roster for the plan UI (שני מטפלים לפרטני) — no
        // rates ever cross. Fail-soft: the pickers just show no roster options.
        apiGetTherapistNames().catch(function () { return { names: [] }; }),
        // One-time sessions (טיפול חד פעמי): soft — a failed read is a load gap, never «none».
        apiGetOneTimeSessions().catch(function (ote) { noteLoadGap(gaps, OTS_GAP_LABEL, ote); return null; }),
        // Lead meetings (2026-12-13): soft — a failed read is a load gap, never «no meetings».
        apiGetLeadMeetings().catch(function (lme) { noteLoadGap(gaps, LM_GAP_LABEL, lme); return null; })
      ]);
      state.loadGaps = gaps;
      state.tasks = results[7];
      state.activity = results[8];
      state.offers = results[9];
      state.therapistNames = (results[10] && Array.isArray(results[10].names)) ? results[10].names : [];
      state.oneTimeSessions = Array.isArray(results[11]) ? results[11] : null;
      applyLeadMeetingsData(results[12]);
      // The main read succeeded, so the session is valid: only now fetch the price / pay
      // constants (a signed-out page never even requests them). Render below needs them.
      await loadProtectedScripts();
      var data = results[0];
      // Staleness signal: remember the version this tab loaded; persist()
      // echoes it back so the server can flag a save from a stale tab.
      state.dataVersion = (data.dataVersion == null || data.dataVersion === '') ? null : Number(data.dataVersion);
      state.leads = (data.leads || []).map(normalizeLeadFromSheet);
      state.clients = (data.clients || []).map(normalizeClientFromSheet);
      // A converted lead has no further meaning: hide any lead that already has a
      // matching client (linked by fromLead). DISPLAY ONLY (R6, 2026-11-07) — loading
      // the screen never writes. The sheet row is dropped by the source itself on the
      // next deliberate save (_saveAll drops every lead a client's fromLead points to).
      (function hideConvertedLeads() {
        var clientLeadIds = {};
        state.clients.forEach(function (c) { if (c.fromLead) clientLeadIds[c.fromLead] = true; });
        state.leads = state.leads.filter(function (l) { return !clientLeadIds[l.id]; });
      })();
      backfillClientPhones();
      state.payments = (results[1].payments || []).map(normalizePaymentFromSheet).filter(function (p) { return !!p.id; });
      // Derive nextBillingDate for legacy clients now that payments are loaded.
      deriveNextBillingDates();
      snapshotLoadedMoney();
      state.charges = (results[2].charges || []).map(normalizeChargeFromSheet).filter(function (c) { return !!c.id; });
      // Display-time safety net: never surface charges whose patient was deleted
      // (orphans). Root-cause cleanup runs server-side via removeChargesForClient.
      state.charges = excludeOrphanCharges(state.charges, state.clients);
      state.stopFlags = (results[3].stopFlags || []).map(normalizeStopFlagFromSheet).filter(function (f) { return !!f.id; });
      state.extraRequests = (results[4].requests || []).filter(function (r) { return !!r.id; });
      var s = results[5];
      state.settings = {
        bankName: s.bankName || '',
        bankBranch: s.bankBranch || '',
        bankAccount: s.bankAccount || '',
        bankHolder: s.bankHolder || '',
        orenWhatsapp: s.orenWhatsapp || ''
      };
      // This app's own stop/resume alerts (minimal fields) — sent-state source of
      // truth across sessions. Replaces any in-session optimistic entries with the
      // real server rows on each load.
      state.myStopAlerts = (results[6].myStopAlerts || []).filter(function (a) { return a && a.clientId; });
      state.loaded = true; state.loadedFor = state.user; state.loadedController = false;
      render();
      renderLoadGaps();
      // «ממתין לאימות» (2026-12-01): soft and after the main load — a failed read shows «המידע אינו זמין»
      // in the panel and blocks nothing. An operational session never asks (money).
      if (!ops) loadVerifications().then(function () { if (state.view === 'billing') renderVerifyPanel(); });
      // Continuation CRM (2026-11-03): fetch the admitted roster right after boot (cached ≤60s server-side) so
      // «היום שלי» can name the milestone tasks. A READ only (R6): the tasks change only via «עדכון משימות המשך».
      // read-only dry run: pending milestone changes surface in «היום שלי» without visiting the tab
      // (run once the roster read is known; a failed roster → «לא זמין», never silence)
      if (state.continuationRoster === null) ensureContinuationLoaded();
      else if (!state.continuationError) loadContinuationSyncPreview();
    } catch (e) {
      // A 401 already flipped to the PIN screen (apiFetch) — no error toast
      // on top of it; every other failure is surfaced as before.
      if (!(e && e.message === 'unauthorized')) toast('שגיאה בטעינת הנתונים: ' + e.message, true);
      throw e;
    }
  }

  function on(sel, ev, fn) {
    var el = typeof sel === 'string' ? $(sel) : sel;
    if (!el) { console.warn('[ezone] missing element for', sel); return; }
    el.addEventListener(ev, fn);
  }

  function wireEvents() {
    on('#pinSubmit', 'click', function () {
      var input = $('#pinInput');
      var v = (input && input.value || '').trim();
      var btn = $('#pinSubmit');
      var err = $('#pinError');
      if (err) err.hidden = true;
      var haveNames = $$('#pinNames .user-btn').length > 0;
      if (haveNames && !pinChosen) { if (err) { err.textContent = 'בחרו שם'; err.hidden = false; } return; }
      if (err) err.textContent = 'קוד שגוי';
      busyStart(btn);
      if (haveNames) {
        // one screen: the PIN and the chosen name go together; the server still checks both (allow-list + PIN)
        apiVerifyPin(v, pinChosen).then(function (ok) {
          if (!ok) throw new Error('refused');
          return apiMe();
        }).then(function (user) {
          state.user = user;
          enterEditor();
        }).catch(function () {
          if (err) err.hidden = false;
        }).finally(function () {
          busyEnd(btn);
        });
        return;
      }
      apiVerifyPin(v).then(function (ok) {
        if (ok) {
          // Cookie minted. Name picker next unless the session already
          // carries a name (finishLogin); the PIN goes with it in a closure.
          return finishLogin(v).catch(function () { enterEditor(); });
        }
        if (err) err.hidden = false;
      }).catch(function () {
        if (err) err.hidden = false;
      }).finally(function () {
        busyEnd(btn);
      });
    });
    on('#pinInput', 'keydown', function (e) {
      var err = $('#pinError'); if (err) err.hidden = true;
      if (e.key === 'Enter') { e.preventDefault(); var btn = $('#pinSubmit'); if (btn) btn.click(); }
    });
    function logout() {
      // Expire the server session cookie too (fire-and-forget) so a shared
      // device does not keep a live 7-day session after יציאה.
      try { fetch('/api/logout', { method: 'POST' }).catch(function () {}); } catch (_) {}
      try { fetch('/api/catalog-admin/logout', { method: 'POST' }).catch(function () {}); } catch (_) {}
      try { if (window.PackagePricing) window.PackagePricing.reset(); } catch (_) {}
      dropProtectedScripts();
      try { sessionStorage.removeItem('ez_role'); } catch (_) {}
      state.role = 'viewer';
      state.user = '';
      renderSessionUser();
      showPin();
    }
    on('#logoutBtn', 'click', logout);
    // החלף (switch user) = logout -> PIN -> name picker.
    on('#switchUserBtn', 'click', logout);
    on('#conflictBannerClose', 'click', hideConflictBanner);
    on('#financialSaveWarningClose', 'click', function () { $('#financialSaveWarning').hidden = true; });

    $$('.tab').forEach(function (t) { t.addEventListener('click', function () { setView(t.dataset.view); }); });
    var verifyRoot = $('#verifyRoot');
    if (verifyRoot) verifyRoot.addEventListener('click', handleVerifyClick);
    on('#refreshBtn', 'click', function (e) {
      busyRun(e.currentTarget, function () { return loadAll().then(function () { toast('רועננו'); }).catch(function () {}); });
    });
    on('#settingsBtn', 'click', function () { openSettingsModal(); });
    var renewalsBox = $('#renewalsAlerts');
    if (renewalsBox) renewalsBox.addEventListener('click', handleRenewalActionClick);
    var stopFlagsBox = $('#stopFlagsAlerts');
    if (stopFlagsBox) stopFlagsBox.addEventListener('click', handleStopFlagClick);
    var extraBox = $('#extraRequestsAlerts');
    if (extraBox) extraBox.addEventListener('click', handleExtraRequestClick);
    var dupReportBox = $('#duplicateClientsReport');
    if (dupReportBox) dupReportBox.addEventListener('click', handleDuplicateReportClick);
    var mergeConfirmBtn = $('#mergeClientsConfirm');
    if (mergeConfirmBtn) mergeConfirmBtn.addEventListener('click', performMergeClients);
    bindGlobalSearch();
    on('#dashPatientSearch', 'input', function (e) { state.dashSearch = e.target.value; renderDashPatientSearch(); });
    on('#leadsSearch', 'input', function (e) { state.leadSearch = e.target.value; renderLeads(); });
    on('#addLeadBtn', 'click', function () { openLeadModal(null); });
    // Quick lead from every tab (2026-12-13)
    on('#quickLeadBtn', 'click', function () { openLeadModal(null); });
    var lmForm = $('#leadMeetingForm');
    if (lmForm) lmForm.addEventListener('submit', function (e) { e.preventDefault(); submitLeadMeeting(e.target); });
    var lmReportForm = $('#leadMeetingReportForm');
    if (lmReportForm) lmReportForm.addEventListener('submit', function (e) { e.preventDefault(); submitLeadMeetingReport(e.target); });
    var lmCancelForm = $('#leadMeetingCancelForm');
    if (lmCancelForm) lmCancelForm.addEventListener('submit', function (e) { e.preventDefault(); submitLeadMeetingCancel(e.target); });
    on('#leadMeetingLocation', 'change', lmShowAddress);
    on('#leadMeetingType', 'change', lmShowType);
    // A required field inside the folded «פרטים נוספים» opens it instead of failing silently.
    var leadFormEl = $('#leadForm');
    if (leadFormEl) leadFormEl.addEventListener('invalid', function () { var d = $('#leadMore'); if (d) d.open = true; }, true);
    on('#clientsSearch', 'input', function (e) { state.clientSearch = e.target.value; renderClients(); });
    var myDayBox = $('#myDay');
    if (myDayBox) myDayBox.addEventListener('click', function (e) {
      var d = e.target.closest('[data-md-domain]');
      var tabBtn = e.target.closest('[data-md-tab]');
      if (tabBtn) { myDayTaskTab = tabBtn.getAttribute('data-md-tab') || 'all'; renderMyDay(); return; }
      if (d) { myDayDomain = myDayDomain === d.getAttribute('data-md-domain') ? '' : d.getAttribute('data-md-domain'); myDayTaskTab = 'all'; renderMyDay(); return; }
      if (e.target.closest('[data-crm]')) return; // task buttons → handleCrmClick
      var r = e.target.closest('[data-md-open]');
      if (r) myDayOpen(r.getAttribute('data-md-open'), r.getAttribute('data-md-id'), r.getAttribute('data-md-name'));
    });
    on('#retentionSearch', 'input', function (e) { state.retentionSearch = e.target.value; renderRetention(); });
    on('#inactiveSearch', 'input', function (e) { state.inactiveSearch = e.target.value; renderInactive(); });
    on('#billingSearch', 'input', function (e) { state.billingSearch = e.target.value; renderBilling(); });
    on('#continuationSearch', 'input', function (e) { state.continuationSubjectId = ''; state.continuationSearch = e.target.value; renderContinuation(); });
    on('#continuationSyncBtn', 'click', function (e) { runContinuationSyncNow(e.currentTarget); });
    on('#myDayContSyncBtn', 'click', function (e) { runContinuationSyncNow(e.currentTarget); });
    on('#dataUnavailableClose', 'click', function () { var b = $('#dataUnavailableBanner'); if (b) b.hidden = true; });
    var continuationListEl = $('#continuationList');
    if (continuationListEl) continuationListEl.addEventListener('click', handleContinuationListClick);
    on('#continuationToOutpatientConfirm', 'click', function (e) {
      var p = pendingContinuationLead;
      if (!p) return;
      var pressed = e.currentTarget;
      closeContinuationToOutpatientModal();
      var vm = continuationVM[p.key];
      if (!vm) return;
      busyRun(pressed, function () {
        return new Promise(function (resolve) {
          continuationCreateLead(vm, p.meetingDate, function (ok) {
            // lead not created (failed) → do not record the outcome
            resolve(ok ? saveContinuationRow(p.key, { meetingDate: p.meetingDate, outcome: 'to_outpatient', note: p.note }) : null);
          });
        });
      });
    });
    on('#addClientBtn', 'click', function () { openDirectClientModal(); });
    // CRM (OP-CRM-3B): one delegated handler for every card's activity block
    document.addEventListener('click', handleCrmClick);
    on('#contactForm', 'submit', submitContactForm);
    on('#taskForm', 'submit', submitTaskForm);
    on('#deferForm', 'submit', submitDeferForm);
    on('#leadContactRelation', 'change', function () { updateLeadRelationOther($('#leadForm')); });
    on('#taskDoneForm', 'submit', submitTaskDoneForm);
    on('#taskReassignForm', 'submit', submitTaskReassignForm);
    on('#taskWithdrawForm', 'submit', submitTaskWithdrawForm);
    on('#voidContactForm', 'submit', submitVoidContactForm);
    // the contact form re-words itself per kind and shows the real date of «קשר הבא» as it is filled
    on('#contactForm', 'change', onContactFormChange);
    on('#contactForm', 'input', onContactFormChange);
    on('#billingDate', 'change', function (e) { state.billingDate = e.target.value || today(); renderBilling(); });
    /* הכנסות חודשיות — its own month + search state, so switching months or
     * searching here never disturbs the daily גבייה screen's date. */
    on('#revenueMonth', 'change', function (e) {
      state.revenueMonth = e.target.value || currentMonthStr();
      renderRevenue();
    });
    on('#revenueSearch', 'input', function (e) {
      state.revenueSearch = String(e.target.value || '');
      renderRevenue();
    });

    // Therapist payouts: month picker, detail toggle, correct, mark-forwarded,
    // add-missing-session, and Excel export.
    on('#payoutMonth', 'change', function (e) {
      state.payoutMonth = e.target.value || currentMonthStr();
      renderPayouts();
    });
    on('#payoutSearch', 'input', function (e) { state.payoutSearch = e.target.value; renderPayouts(); });
    on('#payoutList', 'click', handlePayoutListClick);
    on('#payoutExportBtn', 'click', exportPayoutCsv);
    on('#payoutAddSessionBtn', 'click', function () { openSessionModal(null); });
    var clinicalSel = $('#sessionClinicalType');
    if (clinicalSel) clinicalSel.addEventListener('change', updateSessionFreqVisibility);
    var sessionForm = $('#sessionForm');
    if (sessionForm) sessionForm.addEventListener('submit', submitSessionForm);

    $$('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        closeLeadModal(); closeAgreementModal(); closeActivateModal(); closeExitModal(); closeDirectClientModal(); closeEditClientModal(); closeSettingsModal(); closeNotRelevantReasonModal(); closeRemoveLeadModal(); closeDuplicateLeadModal(); closeAddChargeModal(); closeEditChargeModal(); closeEditAmountModal(); closeRenewModal(); closeMergeClientsModal(); closeSessionModal(); closeContinuationToOutpatientModal(); closeStopAlertModal(); closeResumeTreatmentModal(); closeRestoreClientModal(); closeCreditsModal(); closeActiveCreditModal(); closeMarkCreditPaidModal(); closeContactModal(); closeTaskModal(); closeDeferModal(); closeTaskDoneModal(); closeTaskMoreModal(); closeVoidContactModal(); closeOtsModal(); closeOtsCancelModal(); closeClientSessionsModal(); closeLeadMeetingModal();
      });
    });

    // Credits ledger (money only) — save the modal's lines, and the explicit
    // mark-paid action from the pending-payout view.
    var creditsSubmitBtn = $('#creditsSubmit');
    if (creditsSubmitBtn) creditsSubmitBtn.addEventListener('click', submitCredits);
    var markPaidForm = $('#markCreditPaidForm');
    if (markPaidForm) markPaidForm.addEventListener('submit', function (e) {
      e.preventDefault();
      submitMarkCreditPaid();
    });

    var acTypeSel = $('#addChargeForm select[name="billingType"]');
    if (acTypeSel) acTypeSel.addEventListener('change', function () {
      updateAddChargeBillingDayVisibility($('#addChargeForm'));
    });

    var ecTypeSel = $('#editChargeForm select[name="billingType"]');
    if (ecTypeSel) ecTypeSel.addEventListener('change', function () {
      updateEditChargeBillingDayVisibility($('#editChargeForm'));
    });

    var editChargeForm = $('#editChargeForm');
    if (editChargeForm) editChargeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#editChargeSubmit');
      if (busyIs(submit)) return;
      var charge = state.charges.find(function (c) { return c.id === editChargeIds.chargeId; });
      if (!charge) { toast('חיוב לא נמצא', true); return; }
      var fd = new FormData(e.target);
      var billingType = (fd.get('billingType') || 'one_time').toString();
      var description = (fd.get('description') || '').trim();
      var amount = toNum(fd.get('amount'));
      var chargeDate = fd.get('chargeDate') || '';
      var billingDay = fd.get('billingDay');
      var notes = (fd.get('notes') || '').trim();
      var treatmentType = (fd.get('treatmentType') || '').toString().trim();
      var frequencyPerWeek = fd.get('frequencyPerWeek');
      if (!description) { toast('חסר תיאור', true); return; }
      if (!amount || amount <= 0) { toast('יש להזין סכום', true); return; }
      if (!chargeDate) { toast('יש להזין תאריך', true); return; }
      busyStart(submit);
      // Snapshot the editable fields for rollback; the row's id/clientId/created
      // (the identity + the paid-row key chg-<id>) are never touched by an edit.
      var prev = {
        description: charge.description, amount: charge.amount,
        billingType: charge.billingType, treatmentType: charge.treatmentType,
        frequencyPerWeek: charge.frequencyPerWeek, chargeDate: charge.chargeDate,
        billingDay: charge.billingDay, notes: charge.notes
      };
      charge.description = description;
      charge.amount = amount;
      charge.billingType = billingType === 'monthly' ? 'monthly' : 'one_time';
      charge.treatmentType = treatmentType;
      charge.frequencyPerWeek = (charge.billingType === 'monthly' && frequencyPerWeek) ? toNum(frequencyPerWeek) : '';
      charge.chargeDate = chargeDate;
      charge.billingDay = charge.billingType === 'monthly' && billingDay ? toNum(billingDay) : '';
      charge.notes = notes;
      render();
      persistCharge(charge)
        .then(function () { toast('החיוב עודכן'); closeEditChargeModal(); })
        .catch(function (err) {
          Object.assign(charge, prev);
          render();
          toast('שגיאה: ' + err.message, true);
        })
        .finally(function () { busyEnd(submit); });
    });

    var editAmountForm = $('#editAmountForm');
    if (editAmountForm) editAmountForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#editAmountSubmit');
      if (busyIs(submit)) return;
      var amount = toNum(new FormData(e.target).get('amount'));
      if (!amount || amount <= 0) { toast('יש להזין סכום חיובי', true); return; }
      applyAmountOverride(amount);
    });
    var editAmountRevert = $('#editAmountRevert');
    if (editAmountRevert) editAmountRevert.addEventListener('click', function () {
      applyAmountOverride('');   // clear the override -> revert to the computed amount
    });

    var otsForm = $('#otsForm');
    if (otsForm) otsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('#otsSubmit');
      if (busyIs(btn)) return;   // a second tap while saving is ignored (one session, one charge)
      busyRun(btn, function () { return submitOts(e.target); });
    });
    var otsCancelForm = $('#otsCancelForm');
    if (otsCancelForm) otsCancelForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var btn = $('#otsCancelSubmit');
      if (busyIs(btn)) return;
      busyRun(btn, function () { return submitOtsCancel(e.target); });
    });

    var addChargeForm = $('#addChargeForm');
    if (addChargeForm) addChargeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      submitDurableExtraCharge(e.target);
    });

    $('#extraResume').addEventListener('click', function (e) { continueExtraCharge('resume', e.currentTarget); });
    $('#extraCancelIntent').addEventListener('click', function (e) { continueExtraCharge('cancel', e.currentTarget); });
    $('#extraReviewResolve').addEventListener('click', function (e) { continueExtraCharge('review', e.currentTarget); });

    var renewForm = $('#renewForm');
    if (renewForm) {
      renewForm.addEventListener('input', function () { if (renewSourceState && !renewSourceState.operation) updateRenewalCoveragePreview(renewForm); });
      renewForm.addEventListener('change', function () { if (renewSourceState && !renewSourceState.operation) updateRenewalCoveragePreview(renewForm); });
    }
    if (renewForm) renewForm.addEventListener('submit', function (e) {
      e.preventDefault();
      submitDurableRenewal(e.target);
    });
    $('#renewReviewResolve').addEventListener('click', resolveRenewalReview);
    $('#renewResume').addEventListener('click', function () { continueRenewal(false); });
    var settledBtn = $('#renewSettledAdvance');
    if (settledBtn) settledBtn.addEventListener('click', advanceSettledCycle);
    $('#renewPartialOpen').addEventListener('click', openRenewPartial);
    $('#activeCreditForm').addEventListener('submit', submitActiveCredit);
    $('#renewForm').renewAmount.addEventListener('input', function () { if (renewSourceState && !renewSourceState.operation && CL) renderRenewCredit(); });
    $('#renewPartialBack').addEventListener('click', closeRenewPartial);
    $('#renewPartialSave').addEventListener('click', saveRenewPartial);
    ['#renewPartialAmount', '#renewPartialBalanceDate'].forEach(function (sel) { $(sel).addEventListener('input', updateRenewPartialPreview); });
    $('#renewCancelIntent').addEventListener('click', function () { continueRenewal(true); });

    // "שולם" quick action inside the חידוש ותשלום modal: mark the CURRENT month
    // paid via the EXACT existing setCurrentMonthPaid path (optimistic + rollback).
    // Distinct from the renewal save, which pays the upcoming renewal month.
    var renewMarkPaid = $('#renewMarkPaid');
    if (renewMarkPaid) renewMarkPaid.addEventListener('click', function () {
      if (!renewClientId) return;
      var c = state.clients.find(function (x) { return x.id === renewClientId; });
      if (!c) { toast('מטופל לא נמצא', true); return; }
      setCurrentMonthPaid(c, true);
    });

    // Direct-add client wiring
    (function wireDirectClient() {
      var f = $('#directClientForm');
      if (!f) return;
      var group = $('[data-group="serviceType"]', f);
      if (group) {
        group.addEventListener('change', function () {
          var picked = readServiceGroup(group);
          var host = $('[data-host="directSessions"]', f);
          var current = readSessionsHost(host);
          renderSessionsHost(host, formatServices(picked), current, readSessionsUnits(host), readPlanMeta(host));
          updateLocationVisibilityForDirect(f);
        });
      }
    })();

    var directForm = $('#directClientForm');
    if (directForm) directForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#directClientSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      try {
        var form = e.target;
        var fd = new FormData(form);
        var group = $('[data-group="serviceType"]', form);
        var services = readServiceGroup(group);
        if (!services.length) { toast('יש לבחור לפחות סוג טיפול אחד', true); busyEnd(submit); return; }
        var name = (fd.get('name') || '').trim();
        if (!name) { toast('חסר שם', true); busyEnd(submit); return; }
        var directPhone = acceptPhone(fd.get('phone') || '', 'טלפון', 'mobile', false);
        if (directPhone === false) { busyEnd(submit); return; }
        if (duplicateClientBlock(directPhone, null)) { busyEnd(submit); return; }
        var startDate = fd.get('startDate') || today();
        var monthlyAmount = toNum(fd.get('monthlyAmount'));
        if (!monthlyAmount) { toast('יש להזין סכום חודשי', true); busyEnd(submit); return; }
        var host = $('[data-host="directSessions"]', form);
        var directMeta = readPlanMeta(host);
        var directMetaErr = planMetaError(services, directMeta);
        if (directMetaErr) { toast(directMetaErr, true); busyEnd(submit); return; }
        var breakdown = readSessionsHost(host);
        var cleanUnits = readSessionsUnits(host);
        var clean = {};
        services.forEach(function (s) { clean[s] = wholeSessions(breakdown[s] || 0); });
        var bd = fd.get('billingDay');
        var bdDay = bd ? dayOfMonth(bd) : null;
        var payStatus = fd.get('paymentStatus') || '';
        var payDate = fd.get('paymentDate') || '';
        if ((payStatus === 'paid' || payStatus === 'partial') && !payDate) {
          toast('יש להזין תאריך תשלום', true);
          busyEnd(submit);
          return;
        }
        // First-payment rule (OP-BILL-01): the client's FIRST payment DEFINES the
        // billing cycle — it covers one calendar month FROM the payment date
        // (25.10 → 25.10-24.11, next collection 25.11), so the cycle is anchored
        // on payDate, never snapped to the startDate day-of-month. Paying in
        // advance BEFORE the treatment start date is the normal pattern and is
        // allowed; only a future or malformed date is refused.
        var intakeCoverage = payStatus === 'paid' && CL && CL.paymentDateCoverage(payDate, payDate);
        if (payStatus === 'paid' && (!intakeCoverage || payDate > today())) {
          toast('תאריך תשלום עתידי או לא תקין דורש בירור בגבייה', true);
          busyEnd(submit);
          return;
        }
        var nextBill = payStatus === 'paid' ? intakeCoverage.next : startDate;
        var client = {
          id: uid(), name: name, phone: directPhone,
          serviceType: formatServices(services),
          location: (fd.get('location') || ''),
          sessionsPerWeek: clean, sessionsUnit: cleanUnits, pricePerSession: monthlyAmount,
          startDate: startDate, status: 'פעיל', exitDate: '',
          fromLead: '', source: 'direct_admin',
          notes: (fd.get('notes') || '').trim(),
          billingType: 'monthly',
          // Billing day: an explicitly chosen day wins; otherwise the FIRST
          // payment's day-of-month defines the cycle day (first-payment rule),
          // falling back to the startDate day only when no payment is recorded.
          billingDay: bdDay ||
            (((payStatus === 'paid' || payStatus === 'partial') && payDate && dayOfMonth(payDate)) ||
             dayOfMonth(startDate)) || '',
          paymentStatus: payStatus,
          paymentDate: payDate,
          nextBillingDate: nextBill,
          house_of_origin: (fd.get('house_of_origin') || '').trim(),
          preferredHouse: preferredHouseOrBlank(fd.get('preferredHouse')),
          billingMode: billingModeStored(fd.get('billingMode')),
          complementaryType: services.indexOf(COMPLEMENTARY_LABEL) >= 0 ? directMeta.complementaryType : '',
          privateTherapists: directMeta.privateTherapists
        };
        state.clients.push(client);
        // Mirror an already-paid/partial intake into a current-month payment ROW
        // so the patient-card badge shows paid automatically (it reads payment
        // rows, not client.paymentStatus). Same shape as setCurrentMonthPaid.
        var directIntakePayment = null;
        if (payStatus === 'paid' || payStatus === 'partial') {
          // First-payment rule: the row's cycle IS the payment date (the month
          // key the id carries follows it), so the next renewal never collides
          // with this cycle's month key. No payDate → the billing-day fallback.
          var dDue = payDate || currentMonthBaseDueDate(client);
          var dAmount = clientAmountDue(client) || 0;
          directIntakePayment = {
            id: paymentId(client, dDue, 'base'),
            clientId: client.id,
            clientName: client.name || '',
            billingType: 'monthly',
            dueDate: dDue,
            amountDue: dAmount,
            amountPaid: payStatus === 'paid' ? dAmount : 0,
            status: payStatus,
            paymentDate: payDate || today(),
            method: '', notes: '',
            bundleSize: 0, sessionsUsed: 0
          };
          // A fully-paid intake records the covered window explicitly (the same
          // window that set nextBillingDate), so the coverage split and the
          // paid-through views read the truth instead of inferring it.
          if (payStatus === 'paid' && intakeCoverage) {
            directIntakePayment.coverageStart = intakeCoverage.start;
            directIntakePayment.coverageEnd = intakeCoverage.end;
          }
        }
        // Keep the client visible while saving; paid remains source-confirmed.
        closeDirectClientModal();
        render();
        var clientSaved = false;
        persistClientChange(client)
          .then(function () {
            clientSaved = true;
            return directIntakePayment ? persistPayment(directIntakePayment) : null;
          })
          .then(function () {
            if (directIntakePayment) rememberConfirmedPayment(directIntakePayment);
            render(); toast('המטופל נוסף');
          })
          .catch(function (err) {
            if (clientSaved) {
              showFinancialSaveWarning('המטופל נשמר', client.name);
            } else {
              state.clients = state.clients.filter(function (x) { return x.id !== client.id; });
              toast('שמירה נכשלה: ' + err.message, true);
            }
            render();
          })
          .finally(function () { busyEnd(submit); });
      } catch (e2) { toast('שגיאה: ' + e2.message, true); busyEnd(submit); }
    });

    $('#leadForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#leadFormSubmit');
      if (busyIs(submit)) return;
      var form = e.target;
      var group = $('[data-group="serviceType"]', form);
      if (!readServiceGroup(group).length) { toast('יש לבחור לפחות סוג טיפול אחד', true); return; }
      if (form.assignedTo && form.assignedTo.required && !(form.assignedTo.value || '').trim()) {
        toast('יש לבחור למי הליד משוייך', true); return;
      }
      if (acceptPhone((form.phone && form.phone.value) || '', 'טלפון', 'mobile', true) === false) return;
      // איש קשר: optional, but a typed phone must be a valid Israeli number (mobile or landline)
      if (form.contactPhone && acceptPhone(form.contactPhone.value || '', 'טלפון איש הקשר', 'payer', false) === false) return;
      if (form.contactRelation && form.contactRelation.value === CONTACT_RELATION_OTHER && !(form.contactRelationOther.value || '').trim()) {
        toast('יש לפרט את הקשר למטופל', true); return;
      }
      busyStart(submit);
      function runAddFlow() {
        busyStart(submit);
        addLeadFromForm(form);
        persist()
          .then(function () { toast(state.view === 'leads' ? 'נשמר' : 'הליד נשמר — נמצא בטאב «לידים»'); closeLeadModal(); render(); })
          .catch(function (err) { toast('שגיאה: ' + err.message, true); })
          .finally(function () { busyEnd(submit); });
      }
      if (editingLeadId) {
        var lead = state.leads.find(function (l) { return l.id === editingLeadId; });
        if (!lead) { busyEnd(submit); return; }
        updateLeadFromForm(lead, form);
        persist()
          .then(function () { toast('נשמר'); closeLeadModal(); render(); })
          .catch(function (err) { toast('שגיאה: ' + err.message, true); })
          .finally(function () { busyEnd(submit); });
      } else {
        var newPhoneNorm = normalizePhone((form.phone && form.phone.value) || '');
        var existing = newPhoneNorm ? state.leads.find(function (l) {
          if (!l || l.stage === 'removed') return false;
          return normalizePhone(l.phone || '') === newPhoneNorm;
        }) : null;
        if (existing) {
          busyEnd(submit);
          openDuplicateLeadModal(existing, runAddFlow);
        } else {
          runAddFlow();
        }
      }
    });

    $('#agreementForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#agreementSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      var lead = state.leads.find(function (l) { return l.id === agreementLeadId; });
      if (!lead) { busyEnd(submit); return; }
      var fd = new FormData(e.target);
      var host = $('[data-host="agreementSessions"]', e.target);
      lead.sessionsPerWeek = readSessionsHost(host);
      lead.sessionsUnit = readSessionsUnits(host);
      lead.pricePerSession = toNum(fd.get('pricePerSession'));
      var agPayStatus = fd.get('paymentStatus') || '';
      var agPayDate = fd.get('paymentDate') || '';
      if ((agPayStatus === 'paid' || agPayStatus === 'partial') && !agPayDate) {
        toast('יש להזין תאריך תשלום', true);
        busyEnd(submit);
        return;
      }
      if (agPayStatus) lead.paymentStatus = agPayStatus;
      if (agPayDate) {
        lead.paymentDate = agPayDate;
        // First-payment rule (OP-BILL-01): the agreement payment DEFINES the
        // cycle — it covers one calendar month FROM the payment date, so the
        // next collection is payDate + 1 month (short-month clamp), never
        // snapped to the lead's startDate day-of-month.
        lead.nextBillingDate = addMonth(agPayDate);
      }
      if (agreementAdvance) lead.stage = 'agreement';
      persist()
        .then(function () { toast('נשמר'); closeAgreementModal(); render(); })
        .catch(function (err) { toast('שגיאה: ' + err.message, true); })
        .finally(function () { busyEnd(submit); });
    });

    // Activate form — now includes payment fields
    $('#activateForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#activateSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      var lead = state.leads.find(function (l) { return l.id === activateLeadId; });
      if (!lead) { submit.disabled = false; return; }
      if (duplicateClientBlock(lead.phone, null)) { busyEnd(submit); return; }
      var fd = new FormData(e.target);
      var group = $('[data-group="serviceType"]', e.target);
      var services = readServiceGroup(group);
      if (!services.length) { busyEnd(submit); toast('יש לבחור לפחות סוג טיפול אחד', true); return; }
      var host = $('[data-host="activateSessions"]', e.target);
      var activateMeta = readPlanMeta(host);
      var activateMetaErr = planMetaError(services, activateMeta);
      if (activateMetaErr) { busyEnd(submit); toast(activateMetaErr, true); return; }
      var breakdown = readSessionsHost(host);
      var cleanUnits = readSessionsUnits(host);
      var cleanBreakdown = {};
      services.forEach(function (s) { cleanBreakdown[s] = wholeSessions(breakdown[s] || 0); });
      var startDate = fd.get('startDate') || today();
      var payStatus = fd.get('paymentStatus') || 'unpaid';
      var payDate = fd.get('paymentDate') || '';
      if ((payStatus === 'paid' || payStatus === 'partial') && !payDate) {
        busyEnd(submit);
        toast('יש להזין תאריך תשלום', true);
        return;
      }
      // First-payment rule (OP-BILL-01): the activation payment DEFINES the
      // billing cycle — one calendar month FROM the payment date (25.10 →
      // 25.10-24.11, next collection 25.11), never snapped to the startDate
      // day-of-month. Paying in advance BEFORE the treatment start date is the
      // normal pattern and is allowed; only a future/malformed date is refused.
      var activateCoverage = payStatus === 'paid' && CL && CL.paymentDateCoverage(payDate, payDate);
      if (payStatus === 'paid' && (!activateCoverage || payDate > today())) {
        toast('תאריך תשלום עתידי או לא תקין דורש בירור בגבייה', true);
        busyEnd(submit);
        return;
      }
      var nextBill = payStatus === 'paid' ? activateCoverage.next : startDate;

      var client = {
        id: uid(), name: lead.name, phone: recoverPhone(lead.phone),
        serviceType: formatServices(services),
        location: (fd.get('location') || lead.location),
        sessionsPerWeek: cleanBreakdown,
        sessionsUnit: cleanUnits,
        pricePerSession: toNum(fd.get('pricePerSession')),
        startDate: startDate,
        status: 'פעיל', exitDate: '', fromLead: lead.id,
        source: 'lead', notes: leadContactNote(lead), billingType: 'monthly',
        // First-payment rule: the first payment's day-of-month defines the
        // billing day; startDate's day is only the no-payment fallback.
        billingDay: (((payStatus === 'paid' || payStatus === 'partial') && payDate && dayOfMonth(payDate)) ||
          dayOfMonth(startDate)) || '',
        paymentStatus: payStatus,
        paymentDate: payDate,
        nextBillingDate: nextBill,
        house_of_origin: lead.house_of_origin || '',
        // משוייך ל: the assignee follows the person from lead to patient.
        assignedTo: lead.assignedTo || '',
        // בית מועדף (createLead handoff) follows the person too.
        preferredHouse: preferredHouseOrBlank(lead.preferredHouse),
        billingMode: billingModeStored(fd.get('billingMode')),
        complementaryType: services.indexOf(COMPLEMENTARY_LABEL) >= 0 ? activateMeta.complementaryType : '',
        privateTherapists: activateMeta.privateTherapists
      };
      state.clients.push(client);
      var intakePaymentToPersist = null;
      // When the patient is added already paid/partial, mirror that into a
      // current-month payment ROW — the paid/unpaid badge on the patient page is
      // computed from payment rows, not from client.paymentStatus. Without this
      // the intake «שולם» didn't surface and Vered had to re-mark it manually.
      // Same row shape as setCurrentMonthPaid; the button stays editable after.
      if (payStatus === 'paid' || payStatus === 'partial') {
        // First-payment rule: the row's cycle IS the payment date (its month
        // key follows it), so the next renewal never collides with this cycle.
        var intakeDue = payDate || currentMonthBaseDueDate(client);
        var intakeAmount = clientAmountDue(client) || 0;
        var intakePayment = {
          id: paymentId(client, intakeDue, 'base'),
          clientId: client.id,
          clientName: client.name || '',
          billingType: 'monthly',
          dueDate: intakeDue,
          amountDue: intakeAmount,
          amountPaid: payStatus === 'paid' ? intakeAmount : 0,
          status: payStatus,
          paymentDate: payDate || today(),
          method: '', notes: '',
          bundleSize: 0, sessionsUsed: 0
        };
        // A fully-paid activation records the covered window explicitly (the
        // same window that set nextBillingDate).
        if (payStatus === 'paid' && activateCoverage) {
          intakePayment.coverageStart = activateCoverage.start;
          intakePayment.coverageEnd = activateCoverage.end;
        }
        intakePaymentToPersist = intakePayment;
      }
      var leadIdx = state.leads.findIndex(function (x) { return x.id === lead.id; });
      state.leads = state.leads.filter(function (x) { return x.id !== lead.id; });
      closeActivateModal();
      setView('clients');
      var clientSaved = false;
      persistClientChange(client)
        .then(function () {
          clientSaved = true;
          return intakePaymentToPersist ? persistPayment(intakePaymentToPersist) : null;
        })
        .then(function () {
          if (intakePaymentToPersist) rememberConfirmedPayment(intakePaymentToPersist);
          render(); toast('המטופל נוסף');
        })
        .catch(function (err) {
          if (clientSaved) {
            showFinancialSaveWarning('המטופל נשמר', client.name);
          } else {
            state.clients = state.clients.filter(function (x) { return x.id !== client.id; });
            if (err.code !== 'lead_already_converted' && leadIdx >= 0 && !state.leads.some(function (x) { return x.id === lead.id; })) {
              state.leads.splice(leadIdx, 0, lead);
            }
            toast('שמירה נכשלה: ' + err.message, true);
          }
          render();
        })
        .finally(function () { busyEnd(submit); });
    });

    $('#exitForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#exitSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      var client = state.clients.find(function (c) { return c.id === exitClientId; });
      if (!client) { busyEnd(submit); return; }
      var fd = new FormData(e.target);
      var dischargedId = client.id;
      var prevExit = { status: client.status, exitDate: client.exitDate };
      var dischargeSaved = false;
      client.status = 'סיים טיפול';
      client.exitDate = fd.get('exitDate') || today();
      // persistClientChange (requireIds): a refused row THROWS instead of
      // resolving, so a discharge the server did not store can never show
      // «סיום נשמר» (it used to: the card came back after the reload).
      persistClientChange(client)
        .then(function () {
          dischargeSaved = true;
          // Vered confirmed the discharge → resolve any pending stop-flags for
          // this client. Best-effort; the discharge itself already succeeded.
          return resolveStopFlagsForClient(dischargedId);
        })
        .then(function () {
          toast('סיום נשמר');
          closeExitModal();
          render();
          // Credits are offered ONLY after BOTH discharge writes succeeded
          // (the Clients save and the stop-flag resolution above). A failed or
          // cancelled credit NEVER rolls the discharge back — the patient is
          // discharged either way, and the ledger is reachable again from the
          // מטופלים לא פעילים tab.
          openCreditsForClient(client, client.exitDate);
        })
        .catch(function (err) {
          if (!dischargeSaved) {
            // Not stored → undo the optimistic change on this object (a
            // conflict reload may already have replaced it) and say so.
            client.status = prevExit.status;
            client.exitDate = prevExit.exitDate;
            render();
            toast('סיום הטיפול לא נשמר: ' + err.message, true);
            return;
          }
          toast('שגיאה: ' + err.message, true);
        })
        .finally(function () { busyEnd(submit); });
    });

    var nrrForm = $('#notRelevantReasonForm');
    if (nrrForm) nrrForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      var reason = (fd.get('not_relevant_reason') || '').trim();
      if (!NOT_RELEVANT_REASON_LABELS[reason]) { toast('יש לבחור סיבה', true); return; }
      var lead = state.leads.find(function (l) { return l.id === notRelevantLeadId; });
      if (!lead) { closeNotRelevantReasonModal(); return; }
      var note = (fd.get('not_relevant_note') || '').trim().slice(0, 500);
      var prev = { stage: lead.stage, not_relevant_reason: lead.not_relevant_reason, not_relevant_note: lead.not_relevant_note };
      lead.stage = 'not_relevant';
      lead.not_relevant_reason = reason;
      lead.not_relevant_note = note;
      persist()
        .then(function () { toast('סומן כלא רלוונטי'); closeNotRelevantReasonModal(); render(); })
        .catch(function (err) {
          // Revert on persist failure so the UI matches what's actually saved.
          lead.stage = prev.stage;
          lead.not_relevant_reason = prev.not_relevant_reason;
          lead.not_relevant_note = prev.not_relevant_note;
          toast('שגיאה: ' + err.message, true);
        });
    });

    // Stop-alert reason select: enable save only when a valid reason is chosen;
    // when 'other' is picked, focus the note and reveal the "please detail" hint.
    var stopReasonSel = $('#stopAlertReason');
    if (stopReasonSel) stopReasonSel.addEventListener('change', function () {
      var reason = stopReasonSel.value;
      var submit = $('#stopAlertSubmit');
      if (submit) submit.disabled = !STOP_ALERT_REASON_LABELS[reason];
      var hint = $('#stopAlertOtherHint');
      if (reason === 'other') {
        if (hint) hint.hidden = false;
        var note = $('#stopAlertNote');
        if (note) note.focus();
      } else if (hint) {
        hint.hidden = true;
      }
    });

    var saForm = $('#stopAlertForm');
    if (saForm) saForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var fd = new FormData(e.target);
      var reason = String(fd.get('stop_reason') || '').trim();
      // Required + fail-closed on the client too (submit is disabled until a
      // reason is picked; this guards direct/programmatic submits as a fallback).
      if (!STOP_ALERT_REASON_LABELS[reason]) { toast('יש לבחור סיבת עצירה', true); return; }
      var note = String(fd.get('stop_note') || '').trim().slice(0, 1000);
      submitStopAlert(reason, note);
      closeStopAlertModal();
    });

    var restoreClientConfirmBtn = $('#restoreClientConfirm');
    if (restoreClientConfirmBtn) restoreClientConfirmBtn.addEventListener('click', function () {
      submitRestoreClient();
    });

    var resumeConfirmBtn = $('#resumeTreatmentConfirm');
    if (resumeConfirmBtn) resumeConfirmBtn.addEventListener('click', function () {
      submitResumeTreatment();
    });

    var rlForm = $('#removeLeadForm');
    if (rlForm) rlForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var lead = state.leads.find(function (l) { return l.id === removingLeadId; });
      if (!lead) { closeRemoveLeadModal(); return; }
      var prevLeads = state.leads.slice();
      state.leads = state.leads.filter(function (l) { return l.id !== lead.id; });
      persistRemoveLead(lead)
        .then(function () {
          toast('הליד הוסר', true);
          closeRemoveLeadModal();
          render();
        })
        .catch(function (err) {
          state.leads = prevLeads;
          toast('שגיאה: ' + err.message, true);
          render();
        });
    });

    var dupForm = $('#duplicateLeadForm');
    if (dupForm) dupForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var pending = pendingDuplicateLead;
      closeDuplicateLeadModal();
      if (pending && typeof pending.onConfirm === 'function') pending.onConfirm();
    });

    var editForm = $('#editClientForm');
    if (editForm) editForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#editClientSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      var client = state.clients.find(function (c) { return c.id === editClientId; });
      if (!client) { busyEnd(submit); return; }
      var fd = new FormData(e.target);
      var ptPhone = acceptPhone(fd.get('phone') || '', 'טלפון מטופל', 'mobile', false);
      if (ptPhone === false) { busyEnd(submit); return; }
      var pyPhone = acceptPhone(fd.get('payerPhone') || '', 'טלפון גורם משלם', 'payer', false);
      if (pyPhone === false) { busyEnd(submit); return; }
      // Duplicate-identity guard (Bug A fix). Only block when the user actually
      // CHANGED the patient's OWN phone to a number another client already owns.
      // The patient phone was re-checked on every save, so an UNCHANGED prefilled
      // number that happened to collide with another row aborted an edit that only
      // touched name/amount. Gating on an actual change fixes that. Direct-add
      // already guards only the patient's own phone — this makes edit consistent
      // with it. (The אחראי-טיפול contact phone is no longer part of identity —
      // that role was removed from the product.)
      var ptPhoneChanged = recoverPhone(ptPhone) !== recoverPhone(client.phone);
      if (ptPhoneChanged && duplicateClientBlock(ptPhone, client.id)) { busyEnd(submit); return; }
      var proposedPaidDate = String(fd.get('paymentDate') || '');
      var proposedPaidStatus = String(fd.get('paymentStatus') || client.paymentStatus || '');
      if (proposedPaidStatus === 'paid' && (proposedPaidDate !== String(client.paymentDate || '') || client.paymentStatus !== 'paid') &&
          state.payments.some(function (p) { return p && String(p.clientId) === String(client.id) && paymentKindFromId(p.id).kind === 'base'; })) {
        toast('רישום או השלמת תשלום קיים נעשים דרך חידוש ותשלום, כדי לשמור את הרשומה ואת תקופת הכיסוי. לא נשמר שינוי כספי.', true);
        busyEnd(submit);
        return;
      }
      if (proposedPaidDate && proposedPaidDate !== String(client.paymentDate || '') &&
          proposedPaidStatus === 'paid') {
        var newWindow = CL && CL.paymentDateCoverage(proposedPaidDate);
        var hasPriorPaidReceipt = state.payments.some(function (p) {
          return p && String(p.clientId) === String(client.id) &&
            p.status === 'paid' && paymentKindFromId(p.id).kind === 'base';
        });
        if (!newWindow || proposedPaidDate > today() ||
            (client.startDate && proposedPaidDate < client.startDate) ||
            hasPriorPaidReceipt) {
          toast('שינוי מועד תשלום מאומת דורש בירור בגבייה; לא נשמר שינוי כספי', true);
          busyEnd(submit);
          return;
        }
      }
      var prev = {
        name: client.name,
        location: client.location,
        phone: client.phone,
        payerName: client.payerName, payerPhone: client.payerPhone,
        paymentLink: client.paymentLink,
        paymentStatus: client.paymentStatus, paymentDate: client.paymentDate,
        pricePerSession: client.pricePerSession,
        serviceType: client.serviceType, sessionsPerWeek: client.sessionsPerWeek,
        sessionsUnit: client.sessionsUnit,
        nextBillingDate: client.nextBillingDate,
        house_of_origin: client.house_of_origin, notes: client.notes,
        preferredHouse: client.preferredHouse,
        plannedExitDate: client.plannedExitDate,
        billingMode: client.billingMode,
        complementaryType: client.complementaryType,
        privateTherapists: client.privateTherapists,
        patientTypeOverride: client.patientTypeOverride
      };
      var newName = (fd.get('name') || '').trim();
      if (newName) client.name = newName;
      client.phone = ptPhone;
      if (fd.has('location')) {
        client.location = (fd.get('location') || '').trim();
      }
      client.payerName = (fd.get('payerName') || '').trim();
      client.payerPhone = pyPhone;
      client.paymentLink = (fd.get('paymentLink') || '').trim();
      var ps = fd.get('paymentStatus') || '';
      if (ps) client.paymentStatus = ps;
      var pd = fd.get('paymentDate') || '';
      var paidDateChanged = pd && pd !== (prev.paymentDate || '');
      if (pd) client.paymentDate = pd;
      var amt = toNum(fd.get('monthlyAmount'));
      if (amt) client.pricePerSession = amt;
      // house_of_origin: allow setting OR clearing (user may correct a wrong value).
      if (fd.has('house_of_origin')) client.house_of_origin = (fd.get('house_of_origin') || '').trim();
      // notes: allow setting OR clearing.
      if (fd.has('notes')) client.notes = (fd.get('notes') || '').trim();
      // תאריך סיום מתוכנן: allow setting OR clearing. Only a well-formed
      // 'yyyy-MM-dd' is kept (the server re-validates).
      if (fd.has('plannedExitDate')) {
        var ped = String(fd.get('plannedExitDate') || '').trim();
        client.plannedExitDate = /^\d{4}-\d{2}-\d{2}$/.test(ped) ? ped : '';
      }
      // בית מועדף: allow setting OR clearing. Saved by its own single-cell
      // action after the client save (the full save keeps the sheet value).
      var prevPreferredHouse = preferredHouseOrBlank(client.preferredHouse);
      if (fd.has('preferredHouse')) client.preferredHouse = preferredHouseOrBlank(fd.get('preferredHouse'));
      var preferredHouseChanged = preferredHouseOrBlank(client.preferredHouse) !== prevPreferredHouse;
      var preferredHouseFailed = false;
      // אופן חיוב: a stable key from the select (an ops session has the field disabled → absent → unchanged).
      // «חבילה / חודשי» on a legacy blank row is NOT an edit — the cell stays blank.
      if (fd.has('billingMode')) {
        var bm = billingModeOf(fd.get('billingMode'));
        if (!(bm === 'package' && !billingModeStored(client.billingMode))) client.billingMode = bm;
      }
      // סוג מטופל: '' = automatic; anything else must be a known key (the server re-validates).
      if (fd.has('patientTypeOverride')) client.patientTypeOverride = patientTypeOverrideOrBlank(fd.get('patientTypeOverride'));
      // Treatment plan: service types + sessions per week
      var ecGroup2 = $('[data-group="serviceType"]', e.target);
      var ecHost2 = $('[data-host="editClientSessions"]', e.target);
      if (ecGroup2 && ecHost2) {
        var pickedSvc = readServiceGroup(ecGroup2);
        if (pickedSvc.length) {
          // Plan metadata (טיפול משלים subtype / שני מטפלים לפרטני) travels with
          // the plan. Invalid picks refuse the save BEFORE anything is changed.
          var editMeta = readPlanMeta(ecHost2);
          var editMetaErr = planMetaError(pickedSvc, editMeta);
          if (editMetaErr) {
            Object.assign(client, prev);
            toast(editMetaErr, true);
            busyEnd(submit);
            return;
          }
          var bd = readSessionsHost(ecHost2);
          var bdUnits = readSessionsUnits(ecHost2);
          var cleanBd = {};
          pickedSvc.forEach(function (s) { cleanBd[s] = wholeSessions(bd[s] || 0); });
          client.serviceType = formatServices(pickedSvc);
          client.sessionsPerWeek = cleanBd;
          client.sessionsUnit = bdUnits;
          client.complementaryType = pickedSvc.indexOf(COMPLEMENTARY_LABEL) >= 0 ? editMeta.complementaryType : '';
          client.privateTherapists = editMeta.privateTherapists;
        }
      }
      // Bug A: a deliberately changed paid-date with status=paid must reach the
      // per-cycle base payment row (the single source the card chip + גבייה read)
      // via persistPayment — otherwise the chip keeps showing the old/today date.
      var propagatePaid = paidDateChanged && client.paymentStatus === 'paid';
      // Payment-verify fix: switching the status to «שולם» while the paid
      // date stays the same used to save the client as paid with NO payment
      // row (card: «נדרש אימות תשלום»). When the anchor is already ahead,
      // record the CURRENT cycle's missing row instead — the anchor does not
      // move (that cycle is the one the anchor already covers).
      var paidStatusChanged = client.paymentStatus === 'paid' && prev.paymentStatus !== 'paid';
      var verifyPlan = null;
      if (client.paymentStatus === 'paid' && (paidStatusChanged || paidDateChanged)) {
        verifyPlan = missingCyclePayment(client, today());
        if (verifyPlan) propagatePaid = false;
      }
      // nextBillingDate is recomputed ONLY on that same deliberate change: an
      // ordinary edit must never touch the stored renewal anchor (it used to
      // unconditionally re-stamp paymentDate + 30 days, silently dragging the
      // billing day around). The row written and the advance are the SAME
      // cycle the chip settles (cyclePaymentDueDate, resolved BEFORE the
      // anchor moves) — one implementation, one row id, never the paid date.
      var cycleDueISO = '';
      if (propagatePaid) {
        cycleDueISO = cyclePaymentDueDate(client, today());
        var editPaidWindow = CL && CL.paymentDateCoverage(client.paymentDate, cycleDueISO);
        if (!editPaidWindow) {
          Object.assign(client, prev);
          toast('תאריך תשלום אינו תקין', true);
          busyEnd(submit);
          return;
        }
        client.nextBillingDate = editPaidWindow.next;
      }
      // Build the replacement but retain the existing confirmed payment until
      // the source acknowledges the new paid date.
      var basePay = null;
      if (verifyPlan) basePay = verifyPlan.row;
      if (propagatePaid) {
        basePay = basePaymentPaidOn(client, cycleDueISO, clientAmountDue(client) || 0, client.paymentDate, '');
        basePay.coverageStart = editPaidWindow.start; basePay.coverageEnd = editPaidWindow.end;
        var pi = state.payments.findIndex(function (p) { return p.id === basePay.id; });
        var existing = pi >= 0 ? state.payments[pi] : null;
        // Keep any existing notes/method when re-stamping the paid date.
        if (existing) { basePay.notes = existing.notes || ''; basePay.method = existing.method || ''; }
      }
      closeEditClientModal();
      render();
      var clientSaved = false;
      persistClientChange(client)
        .then(function () {
          clientSaved = true;
          if (!preferredHouseChanged) return null;
          return persistPreferredHouse(client.id, client.preferredHouse).catch(function (err) {
            preferredHouseFailed = true;
            client.preferredHouse = prevPreferredHouse;
            toast('בית מועדף לא נשמר: ' + err.message, true);
          });
        })
        .then(function () {
          return basePay ? persistPayment(basePay) : null;
        })
        .then(function () {
          if (basePay) rememberConfirmedPayment(basePay);
          render();
          if (!preferredHouseFailed) toast('נשמר');
        })
        .catch(function (err) {
          if (clientSaved) {
            showFinancialSaveWarning('פרטי המטופל נשמרו', client.name);
          } else {
            Object.assign(client, prev);
            toast('שמירה נכשלה: ' + err.message, true);
          }
          render();
        })
        .finally(function () { busyEnd(submit); });
    });

    var settingsForm = $('#settingsForm');
    if (settingsForm) settingsForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var submit = $('#settingsSubmit');
      if (busyIs(submit)) return;
      busyStart(submit);
      var fd = new FormData(e.target);
      var next = {
        bankName: (fd.get('bankName') || '').trim(),
        bankBranch: (fd.get('bankBranch') || '').trim(),
        bankAccount: (fd.get('bankAccount') || '').trim(),
        bankHolder: (fd.get('bankHolder') || '').trim(),
        // Oren's WhatsApp for offer messages — a setting, never a constant in code (CHANGELOG-offer-whatsapp.md)
        orenWhatsapp: (fd.get('orenWhatsapp') || '').trim()
      };
      if (next.orenWhatsapp && !/^0\d{9}$/.test(next.orenWhatsapp.replace(/\D/g, '').replace(/^972/, '0'))) { toast('מספר WhatsApp של אורן לא תקין (05X-XXXXXXX)', true); busyEnd(submit); return; }
      apiSaveSettings(next)
        .then(function () {
          state.settings = next;
          toast('הגדרות נשמרו');
          closeSettingsModal();
        })
        .catch(function (err) { toast('שגיאה: ' + err.message, true); })
        .finally(function () { busyEnd(submit); });
    });
  }

  function init() {
    try { wireEvents(); } catch (e) { console.error('[ezone] wireEvents failed', e); }
    var saved = null;
    try { saved = sessionStorage.getItem('ez_role'); } catch (_) {}
    // "Continue as viewer" was removed (owner decision 2026-10-20): a stale remembered 'viewer' flag is dropped
    // and the PIN screen is shown. The flag never granted access (the cookie is the credential).
    if (saved === 'viewer') { try { sessionStorage.removeItem('ez_role'); } catch (_) {} saved = null; }
    if (saved === 'editor') {
      state.role = saved;
      enterApp();
      // Read the session's name first (a 401 here flips to the PIN screen
      // and the load is skipped). An EDITOR session minted before the name
      // picker existed has no name: send it through PIN -> picker once, so
      // its saves stamp updatedBy from now on. Viewers never pick.
      apiMe().then(function (user) {
        state.user = user;
        renderSessionUser();
        if (state.role === 'editor' && !user) { showPin(); return; }
        loadAll().catch(function () {});
      }).catch(function (e) {
        // The name is a stamping nicety, never a gate: any failure other
        // than a 401 (which already showed the PIN screen) loads user-less.
        if (!(e && e.message === 'unauthorized')) loadAll().catch(function () {});
      });
    } else {
      showPin();
      loadAll().catch(function () {});
    }
  }

  function bootWhenReady() {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
  }
  bootWhenReady();
})();
