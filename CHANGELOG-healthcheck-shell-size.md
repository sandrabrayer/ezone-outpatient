# Weekly public healthcheck: shell size cap (2026-12-20)

## Why
- `scripts/public-healthcheck.js` (PR #219, 16.12.2026) refused any response over 32 KB. `GET /` returns the
  app shell, `public/index.html`, about 88 KB. The first scheduled run, 19.12.2026, failed with
  `PUBLIC_HEALTHCHECK_FAIL /: response_too_large`.
- A scheduled run reports on the head of the deployed branch. Its failure turned that commit's check suite
  red, and Railway's «Wait for CI» skipped the next deploy of the commit: the one Sandra started on
  20.12 to apply a new `FINANCE_INCOME_SECRET`. The live app kept the earlier variables.

## Change
- `/` has its own cap, 1 MB; `/api/version` and `/healthz` keep 32 KB.
- Nothing else changes: still only three public GETs, no credentials, bodies never logged.

## Tests
- `test/public-healthcheck.test.js`: an oversized JSON probe and an oversized shell are refused; the real
  `public/index.html` passes the check.

## Deploy
- Merging gives the deployed branch a new head with green CI, so Railway deploys it with the current
  variables. No Railway setting changes. No Apps Script change.
