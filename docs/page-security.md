# What the browser may run in this app's page (`lib/page-security.js`)

- **Scripts:** the app's own files, and each inline block of the page by the hash of its exact text, computed as the
  page is served. An `onclick="…"` in the markup never runs: use `addEventListener` or `element.onclick = fn`.
- **Outside addresses:** none. A new outside script, picture or address the page calls must be added in `pagePolicy`,
  on purpose. Links (WhatsApp, maps) are not affected.
- **Framing:** no other site can show the app inside its own page.
- **Every response:** `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`.
- **Styles** may still be inline: the page sets many, and a style cannot run code.

Tests: `test/page-security.test.js` (over HTTP and in a real browser).
