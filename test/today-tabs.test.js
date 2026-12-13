'use strict';

/* «היום» clarity pass (2026-12-13, CHANGELOG-today-tabs.md): «אינטייק פסיכיאטרי» treatment type,
 * the plain-words מסלול המשך banner (amber, not an error red), «＋ ליד חדש» at the top of the menu. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const PatientType = require('../public/patient-type.js');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const APP = read('public/app.js'), HTML = read('public/index.html'), CSS = read('public/style.css');

test('«אינטייק פסיכיאטרי»: lead / plan / CHARGE type under the existing priced key «אינטייק» (label at render time)', () => {
  assert.match(APP, /var PSYCH_INTAKE_KEY = 'אינטייק';/);
  assert.match(APP, /var PSYCH_INTAKE_LABEL = 'אינטייק פסיכיאטרי';/);
  assert.equal(APP.split("'אינטייק פסיכיאטרי'").length - 1, 1, 'the label is written once (the constant), never stored');
  assert.match(APP, /DUAL_DIAGNOSIS_LABEL,\s*\n\s*PSYCH_INTAKE_KEY\s*\n\s*\];/);
  assert.match(APP, /function chargeServiceTypes\(\) \{ return SERVICE_TYPES\.filter\(function \(s\) \{ return s !== DUAL_DIAGNOSIS_LABEL; \}\); \}/, 'a charge type');
  assert.match(APP, /function serviceLabel\(s\) \{ return hasDayCenter\(\[s\]\) \? DAY_CENTER_LABEL : \(s === PSYCH_INTAKE_KEY \? PSYCH_INTAKE_LABEL : s\); \}/);
  assert.match(APP, /span\.textContent = serviceLabel\(s\);/, 'checkboxes show the label, keep the key as value');
  // the key is the priced, pay-mapped billing type (2,300 ₪; psychiatrist intake pay) and psychiatric
  const TM = require('../public/treatment-map.js');
  assert.equal(TM.BILLING_PRICES['אינטייק'], 2300);
  assert.equal(TM.CLINICAL_TO_BILLING['אינטייק'], 'אינטייק');
  assert.ok(PatientType.PSYCHIATRIC_SERVICES.includes('אינטייק'));
  assert.ok(!PatientType.PSYCHIATRIC_SERVICES.includes('אינטייק פסיכיאטרי'), 'no second, unpriced key');
});

test('«קביעת פגישה» → «אינטייק פסיכיאטרי» continues into the billed one-time-session path, then WhatsApp', () => {
  assert.match(HTML, /<option value="psych_intake">אינטייק פסיכיאטרי — טיפול חד פעמי לגבייה<\/option>/);
  assert.match(APP, /await openOtsModal\(null, null, lead, \{ fields: fields, serviceName: PSYCH_INTAKE_LABEL, waLead: lead \}\);/);
  assert.doesNotMatch(APP, /psychiatric_intake|2,?300/, 'no catalog key or price in the browser bundle');
  assert.match(APP, /if \(ctx\.preset && ctx\.preset\.waLead\) lmShowIntakeDone\(ctx\.preset\.waLead, fields\);/);
  assert.match(APP, /typeWrap\.hidden = mode !== 'create' \|\| isOpsScope\(\) \|\| !window\.OneTimeSessions;/, 'a money action: never for an operational session');
});

test('מסלול המשך banner: says what is waiting and what the button does; amber, not error red', () => {
  assert.ok(APP.includes("txt.textContent = '📋 מסלול המשך: ' + n + ' שינויים ממתינים ברשימת שיחות הצעת המשך הטיפול (לפי תאריך הכניסה לבית)'"));
  for (const part of ["' שיחות חדשות לפתוח'", "' מועדים להזזה'", "' שיחות לסגירה'", "'. לחצו «עדכון משימות המשך» כדי שיופיעו במשימות לביצוע.'"]) assert.ok(APP.includes(part), part);
  assert.doesNotMatch(APP, /במשימות הפנייה \(פתיחה \/ הזזה \/ סגירה/);
  assert.match(CSS, /\.my-day-cont-sync \{ background: #FFF6DE;/);
});

test('«＋ ליד חדש» sits right after the logo, before the menu tabs', () => {
  const i = HTML.indexOf('<div class="logo">'), b = HTML.indexOf('id="quickLeadBtn"'), n = HTML.indexOf('<nav class="tabs">');
  assert.ok(i >= 0 && i < b && b < n);
  assert.ok(!HTML.slice(HTML.indexOf('<div class="topbar-right">')).includes('id="quickLeadBtn"'));
  assert.match(APP, /var tabBtn = e\.target\.closest\('\[data-md-tab\]'\);/);
});
