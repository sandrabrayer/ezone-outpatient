/* Lead meetings (פגישה לליד) — pure helpers for app.js. CHANGELOG-lead-meetings.md.
 *
 * Vered schedules a meeting for a lead with a therapist at one of the clinic
 * addresses, then sends two ready WhatsApp messages (wa.me — nothing is sent
 * automatically): one to the therapist, one to the patient (or the contact
 * person). Each carries the address and a navigation link.
 *
 * PURE: no DOM, no fetch, no clock — `today` (YYYY-MM-DD) is injected. UMD so
 * node --test exercises it directly. Status keys are stable English; the Hebrew
 * labels live here and are applied at render time. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LeadMeeting = api;
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  /* Same labels + addresses as LEAD_MEETING_ADDRESSES in Code.gs (the server
   * list wins when it is loaded; test/lead-meeting-logic.test.js pins parity). */
  var ADDRESSES = {
    'רעננה אשר': 'אשר 17, רעננה',
    'רמות השבים': 'התרנגול 12, רמות השבים',
    'רעננה הפרדס': 'פרדס משותף 65, רעננה'
  };
  var STATUS_HE = { scheduled: 'נקבעה', cancelled: 'בוטלה' };
  var ERROR_HE = {
    bad_id: 'מזהה לא תקין — רעננו ונסו שוב',
    bad_op_id: 'מזהה פעולה לא תקין — רעננו ונסו שוב',
    id_conflict: 'הפגישה כבר נשמרה עם פרטים אחרים — רעננו את המסך',
    lead_not_found: 'הליד לא נמצא — ייתכן שעוד לא נשמר. רעננו ונסו שוב',
    unknown_therapist: 'יש לבחור מטפל/ת מהרשימה',
    bad_date: 'תאריך לא תקין',
    bad_time: 'שעה לא תקינה',
    bad_location: 'יש לבחור מקום מהרשימה',
    note_too_long: 'ההערה ארוכה מדי (עד 300 תווים)',
    duplicate_meeting: 'לליד כבר יש פגישה באותה שעה',
    therapist_busy: 'המטפל/ת תפוס/ה בשעה הזו',
    calendar_unavailable: 'לא ניתן לבדוק את היומן כרגע — נסו שוב',
    revision_conflict: 'הפגישה עודכנה בינתיים — רעננו את המסך',
    no_changes: 'לא שונה דבר',
    not_scheduled: 'אפשר לשנות רק פגישה שנקבעה',
    not_cancellable: 'הפגישה כבר בוטלה',
    bad_reason: 'יש לכתוב סיבת ביטול (2–200 תווים)',
    not_found: 'הפגישה לא נמצאה',
    busy: 'המערכת עסוקה — נסו שוב בעוד רגע',
    therapist_busy_existing: 'למטפל/ת יש כבר מפגש בשעה הזו (ביומן אפליקציית המטפלים)',
    patient_key_missing: 'לליד אין מספר טלפון תקין — יש לתקן בעריכת הליד',
    source_changed: 'פרטי הליד השתנו בינתיים — רעננו ונסו שוב',
    bad_outcome: 'יש לבחור מה הייתה התוצאה',
    bad_not_held_reason: 'יש לבחור למה הפגישה לא התקיימה',
    bad_proposed_date: 'המועד המוצע צריך להיות מהיום והלאה',
    bad_companion: '«הגיע/ה עם» — עד 100 תווים',
    report_too_long: 'הפירוט ארוך מדי (עד 5000 תווים)',
    not_reportable: 'אי אפשר לדווח על פגישה שבוטלה',
    meeting_not_yet: 'אפשר לדווח רק מיום הפגישה',
    already_reported: 'כבר יש דיווח לפגישה — אי אפשר לשנות או לבטל אותה',
    missing_reporter: 'יש להתחבר מחדש עם שם כדי לדווח'
  };
  var WEEKDAYS_HE = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

  function s(v) { return String(v == null ? '' : v).trim(); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }

  function validIso(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
    var t = new Date(d + 'T12:00:00Z');
    return !isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
  }
  // Calendar weekday from the date parts (UTC noon — never shifted by a timezone).
  function weekday(iso) {
    var d = s(iso);
    return validIso(d) ? WEEKDAYS_HE[new Date(d + 'T12:00:00Z').getUTCDay()] : '';
  }
  function dateHe(iso) {
    var d = s(iso);
    return validIso(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : d;
  }
  function addressOf(location, addresses) {
    var loc = s(location), map = addresses && typeof addresses === 'object' ? addresses : ADDRESSES;
    return s(own(map, loc)) || s(own(ADDRESSES, loc));
  }
  function mapsUrl(address) {
    var a = s(address);
    return a ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(a) : '';
  }
  function wazeUrl(address) {
    var a = s(address);
    return a ? 'https://waze.com/ul?q=' + encodeURIComponent(a) + '&navigate=yes' : '';
  }
  /* Israeli 0XXXXXXXXX (mobile or landline) → 972… for wa.me; '' otherwise. */
  function waPhone(raw) {
    var d = s(raw).replace(/[\s\-()]/g, '');
    if (/^\+?972\d{8,9}$/.test(d)) d = '0' + d.replace(/^\+?972/, '');
    return /^0\d{8,9}$/.test(d) ? '972' + d.slice(1) : '';
  }
  /* A wa.me link. No valid number → WhatsApp asks whom to send to. The number
   * is digits only and the text is URL-encoded: nothing can add parameters. */
  function waUrl(phone, text) {
    var p = waPhone(phone);
    return 'https://wa.me/' + (p ? p : '') + '?text=' + encodeURIComponent(String(text == null ? '' : text));
  }

  function whenLine(m) {
    var wd = weekday(m.date);
    return '📅 ' + (wd ? 'יום ' + wd + ', ' : '') + dateHe(m.date) + (s(m.time) ? ' בשעה ' + s(m.time) : '');
  }
  function placeLines(m, addresses) {
    var address = addressOf(m.location, addresses);
    var lines = ['📍 ' + s(m.location) + (address ? ' — ' + address : '')];
    if (address) {
      lines.push('🗺️ Google Maps: ' + mapsUrl(address));
      lines.push('🚗 Waze: ' + wazeUrl(address));
    }
    return lines;
  }

  /* To the patient (or the contact person when `recipient` is given).
   * kind: 'invite' | 'update' | 'cancel'. No clinical detail is ever included. */
  function patientMessage(m, lead, opts) {
    var o = opts || {}, kind = o.kind || 'invite';
    var leadName = s(lead && lead.name), recipient = s(o.recipient) || leadName;
    var forWhom = recipient !== leadName && leadName ? ' עבור ' + leadName : '';
    var hello = 'שלום' + (recipient ? ' ' + recipient : '') + ',';
    // «פגישת אינטייק פסיכיאטרי» when opts.meetingLabel is given (2026-12-13); plain «פגישה» otherwise.
    var what = s(o.meetingLabel) ? 'פגישת ' + s(o.meetingLabel) : 'פגישה';
    if (kind === 'cancel') {
      return [hello, 'ה' + what + forWhom + ' עם ' + s(m.therapist) + ' בוטלה:', whenLine(m), 'נשמח לתאם מועד חדש. E-ZONE'].join('\n');
    }
    var head = kind === 'update'
      ? 'ה' + what + forWhom + ' עם ' + s(m.therapist) + ' עודכנה — המועד החדש:'
      : 'נקבעה ' + what + forWhom + ' ב-E-ZONE עם ' + s(m.therapist) + ':';
    return [hello, head, whenLine(m)].concat(placeLines(m, o.addresses), ['לשינוי או ביטול נא לעדכן אותנו. נתראה!']).join('\n');
  }

  /* To the therapist. Name only — no phone, no clinical detail. */
  function therapistMessage(m, lead, opts) {
    var o = opts || {}, kind = o.kind || 'invite';
    var hello = 'שלום ' + s(m.therapist) + ',';
    var who = s(lead && lead.name) || s(m.leadName);
    if (kind === 'cancel') {
      return [hello, 'הפגישה עם ' + who + ' (טיפולי חוץ) בוטלה:', whenLine(m)].join('\n');
    }
    var head = kind === 'update'
      ? 'הפגישה עם ' + who + ' (טיפולי חוץ) עודכנה — המועד החדש:'
      : s(o.meetingLabel)
        ? 'נקבעה לך פגישת ' + s(o.meetingLabel) + ' עם ' + who + ' (טיפולי חוץ):'
        : 'נקבעה לך פגישה עם ' + who + ' (ליד חדש — טיפולי חוץ):';
    return [hello, head, whenLine(m)].concat(placeLines(m, o.addresses), ['הפגישה מופיעה גם ביומן שלך באפליקציית המטפלים.']).join('\n');
  }

  /* The lead's next scheduled meeting from today on (soonest first), or null. */
  function nextFor(meetings, leadId, today) {
    var id = s(leadId), t = s(today);
    var list = (Array.isArray(meetings) ? meetings : []).filter(function (m) {
      return m && s(m.leadId) === id && s(m.status) === 'scheduled' && !m.report && s(m.date) >= t;
    });
    list.sort(function (a, b) { var x = s(a.date) + s(a.time), y = s(b.date) + s(b.time); return x < y ? -1 : x > y ? 1 : 0; });
    return list[0] || null;
  }

  /* Browser-side check before the request (the server re-validates everything). */
  function validate(f, therapistNames, addresses) {
    var map = addresses && typeof addresses === 'object' ? addresses : ADDRESSES;
    if (!s(f.therapist) || (Array.isArray(therapistNames) && therapistNames.indexOf(s(f.therapist)) < 0)) return 'unknown_therapist';
    if (!validIso(s(f.date))) return 'bad_date';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s(f.time))) return 'bad_time';
    if (own(map, s(f.location)) === undefined) return 'bad_location';
    if (String(f.note == null ? '' : f.note).length > 300) return 'note_too_long';
    return '';
  }
  /* ===== The report (2026-12-22, CHANGELOG-lead-meeting-report.md). Keys and labels are the Dashboard's
   * (/meeting-report); keys are pinned equal to Code.gs by test/lead-meeting-report.test.js. */
  var OUTCOME_HE = { advancing: 'התקיימה — מתקדם לטיפול', undecided: 'התקיימה — מתלבט', not_fit: 'התקיימה — לא מתאים', no_show: 'לא הגיע / בוטל' };
  var NOT_HELD_HE = { no_show: 'לא הגיעו', postponed: 'נדחתה', cancelled_family: 'בוטלה ע"י הפונה/המשפחה', cancelled_us: 'בוטלה על ידינו', other: 'אחר' };
  var COMPANION_HE = { mother: 'אמא', father: 'אבא', parents: 'הורים', partner: 'בן/בת זוג', sibling: 'אח/אחות', friend: 'חבר', alone: 'לבד', other: 'אחר' };
  var REPORT_NOTE_MAX = 5000;
  function label(map, v) { return own(map, s(v)) || s(v); }
  /* A chip key → the value to submit («אחר» submits the typed text). */
  function chipValue(key, freeText) { return key === 'other' ? (s(freeText) || 'other') : s(key); }
  function reasonText(r) {
    if (!r || !s(r.notHeldReason)) return '';
    return label(NOT_HELD_HE, r.notHeldReason) + (s(r.proposedDate) ? ' · מועד חדש מוצע: ' + dateHe(r.proposedDate) : '');
  }
  function isStarted(m, today, now) { return s(m.date) < s(today) || (s(m.date) === s(today) && s(m.time) <= s(now)); }
  /* { waiting, coming, reported }: held-by-now without a report (oldest first), the next 14 days, and the
   * reports of the last 30 days (newest first). Cancelled meetings are in none. */
  function reportGroups(meetings, today, now) {
    var out = { waiting: [], coming: [], reported: [] };
    function shift(n) { var d = new Date(s(today) + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
    var from = shift(-30), to = shift(14);
    (Array.isArray(meetings) ? meetings : []).forEach(function (m) {
      if (!m || s(m.status) !== 'scheduled') return;
      if (m.report) { if (s(m.date) >= from) out.reported.push(m); }
      else if (isStarted(m, today, now)) out.waiting.push(m);
      else if (s(m.date) <= to) out.coming.push(m);
    });
    function by(a, b) { var x = s(a.date) + s(a.time), y = s(b.date) + s(b.time); return x < y ? -1 : x > y ? 1 : 0; }
    out.waiting.sort(by); out.coming.sort(by); out.reported.sort(function (a, b) { return by(b, a); });
    return out;
  }
  /* The lead's latest meeting that is waiting for a report or has one, or null. */
  function lastForReport(meetings, leadId, today, now) {
    var list = (Array.isArray(meetings) ? meetings : []).filter(function (m) {
      return m && s(m.leadId) === s(leadId) && s(m.status) === 'scheduled' && (m.report || isStarted(m, today, now));
    });
    list.sort(function (a, b) { var x = s(a.date) + s(a.time), y = s(b.date) + s(b.time); return x < y ? 1 : x > y ? -1 : 0; });
    return list[0] || null;
  }
  function validateReport(r, today) {
    if (!own(OUTCOME_HE, s(r.outcome))) return 'bad_outcome';
    if (s(r.outcome) === 'no_show' && !s(r.notHeldReason)) return 'bad_not_held_reason';
    if (s(r.proposedDate) && (!validIso(s(r.proposedDate)) || s(r.proposedDate) < s(today))) return 'bad_proposed_date';
    if (String(r.note == null ? '' : r.note).length > REPORT_NOTE_MAX) return 'report_too_long';
    return '';
  }
  /* The WhatsApp group message — the Dashboard's layout. */
  function reportMessage(m) {
    var r = m.report || {}, why = reasonText(r);
    var lines = ['דיווח פגישה — טיפולי חוץ, E-Zone', 'ליד: ' + s(m.leadName), whenLine(m), 'פגישה עם: ' + s(m.therapist), 'תוצאה: ' + label(OUTCOME_HE, r.outcome)];
    if (why) lines.push('סיבה: ' + why);
    if (s(r.companion)) lines.push('הגיע/ה עם: ' + label(COMPANION_HE, r.companion));
    if (s(r.note)) lines.push('פירוט: ' + s(r.note));
    lines.push('דווח ע"י: ' + s(r.reportedBy));
    return lines.join('\n');
  }
  function followupText(t) {
    if (!t) return '';
    if (t.error) return 'לא נוצרה משימת המשך אוטומטית — כדאי ליצור אותה ידנית';
    return '📌 ' + (t.created ? 'נוצרה משימה' : 'המשימה הפתוחה עודכנה') + ' · ' + dateHe(t.dueDate) + ' · ' + s(t.assignee);
  }
  function errorText(code) {
    var c = s(code);
    if (c.indexOf('unauthorized') >= 0) return 'אין הרשאה — התחברו מחדש';
    return own(ERROR_HE, c) || c || 'שגיאה';
  }

  return {
    ADDRESSES: ADDRESSES, STATUS_HE: STATUS_HE, ERROR_HE: ERROR_HE,
    weekday: weekday, dateHe: dateHe, addressOf: addressOf, mapsUrl: mapsUrl, wazeUrl: wazeUrl,
    waPhone: waPhone, waUrl: waUrl, patientMessage: patientMessage, therapistMessage: therapistMessage,
    nextFor: nextFor, validate: validate, errorText: errorText,
    OUTCOME_HE: OUTCOME_HE, NOT_HELD_HE: NOT_HELD_HE, COMPANION_HE: COMPANION_HE, REPORT_NOTE_MAX: REPORT_NOTE_MAX,
    label: label, chipValue: chipValue, reasonText: reasonText, reportGroups: reportGroups, lastForReport: lastForReport,
    validateReport: validateReport, reportMessage: reportMessage, followupText: followupText
  };
}));
