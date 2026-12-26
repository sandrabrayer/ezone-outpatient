'use strict';
/* דנה left (2026-12-26, CHANGELOG-retire-user-dana.md). The refusal of her login and of an old cookie is
 * tested with the other leavers in user-roster-personal-pins.test.js; this file covers the assignee lists. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const users = require('../lib/users');
const pricing = require('../public/package-pricing.js');
const moneyScope = require('../lib/money-scope');
const APP = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
const DANA = 'דנה';

test('דנה is retired: no session name, no PIN variable, no money', () => {
  assert.ok(users.RETIRED_SESSION_USERS.includes(DANA));
  assert.ok(!users.SESSION_USERS.includes(DANA));
  assert.ok(!Object.values(users.PERSONAL_PIN_ENV).includes('USER_PIN_DANA'));
  assert.ok(!(DANA in users.resolveUserPins({ APP_PIN: '111111', USER_PIN_DANA: '222222' }).pins));
  assert.equal(moneyScope.moneyAllowed(DANA), false);
});

test('task picker: she is not offered, but a record that names her keeps her', () => {
  const src = APP.match(/function crmAssigneeOptions\(selected\) \{([\s\S]*?)\n  \}/)[1];
  const options = new Function('assigneeOffered', 'selected', src);
  const offered = (name, keep) => name === keep || users.ASSIGNEE_USERS.includes(name);
  const names = (selected) => [...options(offered, selected).matchAll(/value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(names('ורד'), users.ASSIGNEE_USERS);
  assert.deepEqual(names(DANA), users.ASSIGNEE_USERS.concat(DANA));
  assert.match(options(offered, DANA), /value="דנה" selected/);
});

test('offer picker: the same rule', () => {
  const U = pricing.assigneeChoices ? pricing : pricing._test;
  assert.deepEqual(U.ASSIGNEES, users.ASSIGNEE_USERS);
  assert.deepEqual(U.assigneeChoices('ורד'), users.ASSIGNEE_USERS);
  assert.deepEqual(U.assigneeChoices(DANA), users.ASSIGNEE_USERS.concat(DANA));
});
