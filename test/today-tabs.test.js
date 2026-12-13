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

test('«אינטייק פסיכיאטרי»: a treatment type (lead / plan pickers), psychiatric, never a charge type', () => {
  assert.match(APP, /var PSYCH_INTAKE_LABEL = 'אינטייק פסיכיאטרי';/);
  assert.equal(APP.split("'אינטייק פסיכיאטרי'").length - 1, 1, 'written once (the constant)');
  assert.match(APP, /DUAL_DIAGNOSIS_LABEL,\s*\n\s*PSYCH_INTAKE_LABEL\s*\n\s*\];/);
  assert.match(APP, /s !== DUAL_DIAGNOSIS_LABEL && s !== PSYCH_INTAKE_LABEL/);
  assert.ok(PatientType.PSYCHIATRIC_SERVICES.includes('אינטייק פסיכיאטרי'));
  assert.equal(PatientType.classify({ id: 'p', serviceType: 'אינטייק פסיכיאטרי' }, []).type, PatientType.classify({ id: 'q', serviceType: 'מעקב פסיכיאטרי' }, []).type);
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
