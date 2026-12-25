# The browser runs only the app's own scripts (2026-12-25)

**Why:** the page told the browser nothing about what may run in it. Script that got in through a name or a note would
have run beside patient details, and another site could have shown the app inside its own page.

- New `lib/page-security.js`: a Content-Security-Policy on the page (own scripts only, inline blocks by hash, no inline
  handlers, no framing), and `nosniff`, `X-Frame-Options` and `Referrer-Policy` on every response. `X-Powered-By` is gone.
- Nothing under `public/` changed: the page has no inline handlers. No SW bump, no Sheet or Apps Script change.
- CI uses Playwright 1.62.1: 1.51.1 waited on a page with `eval`, which the policy refuses.
- Tests: `test/page-security.test.js`. Docs: `docs/page-security.md`.
