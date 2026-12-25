'use strict';
/**
 * page-security.test.js — the browser runs only the app's own scripts (lib/page-security.js).
 * The policy is checked over HTTP, and in a real browser when Playwright is installed: the page
 * opens with nothing refused, and code injected into it does not run.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');

process.env.OUTPATIENT_PROXY_SECRET = 'fixture-proxy-key-with-at-least-32-characters';
process.env.APP_PIN = '424242';
process.env.SHEETS_URL = 'https://script.example.com/macros/s/AKfycbDUMMY/exec';
process.env.SESSION_SECRET = 'test-session-secret-0123456789abcdef';
const localFetch = global.fetch;
global.fetch = async (url, init) => (String(url).startsWith('http://127.0.0.1') ? localFetch(url, init) : { status: 200, text: async () => '{"ok":true}' });
const app = require('../server.js');
const PageSecurity = require('../lib/page-security.js');

function loadChromium() {
  try { return require('playwright').chromium; } catch (_) {}
  try {
    const root = require('node:child_process').execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim();
    return require(path.join(root, 'playwright')).chromium;
  } catch (_) { return null; }
}
const chromium = loadChromium();

let server, base;
test.before(async () => {
  server = await new Promise((r) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => r(s)); });
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => new Promise((r) => { server.closeAllConnections(); server.close(r); }));

const directive = (csp, name) => ((csp || '').split('; ').find((d) => d.startsWith(name + ' ')) || '').slice(name.length + 1);
const sha = (s) => "'sha256-" + crypto.createHash('sha256').update(s, 'utf8').digest('base64') + "'";

test('every page names its own scripts and allows no other inline script', async () => {
  for (const p of ['/', '/index.html', '/any/other/address']) {
    const res = await fetch(base + p);
    const html = await res.text();
    const csp = res.headers.get('content-security-policy');
    const inline = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => sha(m[1]));
    assert.equal(directive(csp, 'script-src'), ["'self'", ...inline].join(' '), p);
    assert.equal(directive(csp, 'script-src-attr'), "'none'", p);
    assert.equal(directive(csp, 'frame-ancestors'), "'none'", p);
    assert.equal(directive(csp, 'object-src'), "'none'", p);
    assert.equal(directive(csp, 'connect-src'), "'self'", p);
  }
});

test('the basic headers are on every response', async () => {
  for (const p of ['/', '/app.js', '/sw.js', '/api/version', '/api/sheets', '/treatment-map.js']) {
    const res = await fetch(base + p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', p);
    assert.equal(res.headers.get('x-frame-options'), 'DENY', p);
    assert.equal(res.headers.get('referrer-policy'), 'same-origin', p);
    assert.equal(res.headers.get('x-powered-by'), null, p);
  }
});

test('no page and no script of ours relies on an inline handler', () => {
  const pub = path.join(__dirname, '..', 'public');
  for (const f of fs.readdirSync(pub).filter((x) => /\.(html|js)$/.test(x))) {
    const src = fs.readFileSync(path.join(pub, f), 'utf8');
    assert.doesNotMatch(src, /[\s'"]on(click|change|input|submit|error|load|keydown|keyup|focus|blur|toggle)=\\?["']/, f);
    assert.doesNotMatch(src, /javascript:|\beval\(|new Function\(|setAttribute\(['"]on/, f);
  }
});

test('the hash is the browser\'s: CRLF counts as LF, a script with src is not hashed', () => {
  assert.deepEqual(PageSecurity.inlineScriptHashes('<script src="a.js"></script><script>a\r\nb</script>'), [sha('a\nb')]);
});

test('in a real browser: the page opens with nothing refused, and injected code does not run',
  chromium ? {} : { skip: 'playwright not installed' }, async () => {
    const browser = await chromium.launch();
    try {
      const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage();
      await page.route((u) => u.origin !== base, (r) => r.fulfill({ status: 200, contentType: 'text/css', body: '' }));
      await page.addInitScript(() => {
        window.__refused = []; window.__ran = [];
        document.addEventListener('securitypolicyviolation', (e) => window.__refused.push(e.violatedDirective + ' ' + e.blockedURI));
      });
      for (const p of ['/']) {
        await page.goto(base + p, { waitUntil: 'load' });
        await page.waitForTimeout(200);
        assert.deepEqual(await page.evaluate(() => window.__refused), [], p);
      }
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.evaluate(() => {
        const d = document.createElement('div');
        d.innerHTML = '<img src="/none.png" onerror="window.__ran.push(1)"><b onclick="window.__ran.push(2)">x</b>';
        document.body.appendChild(d);
        d.querySelector('b').click();
        const s = document.createElement('script'); s.textContent = 'window.__ran.push(3)'; document.body.appendChild(s);
      });
      await page.waitForTimeout(200);
      assert.deepEqual(await page.evaluate(() => window.__ran), []);
      assert.ok((await page.evaluate(() => window.__refused)).length >= 2);
    } finally { await browser.close(); }
  });
