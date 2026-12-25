/**
 * page-security.js — what the browser may run and load in this app's pages.
 *
 * pagePolicy(html) is the Content-Security-Policy of ONE page, built from the page itself:
 * scripts come from this server, plus the page's own inline blocks, each named by the hash of
 * its exact text. Script that got into the page any other way (a <script> or an onclick inside
 * a name or a note) is refused by the browser. Inline styles are allowed: the page sets many,
 * and a style cannot run code. No outside address is allowed.
 *
 * baseHeaders runs on every response. See docs/page-security.md.
 */
'use strict';

const crypto = require('crypto');

function inlineScriptHashes(html) {
  const out = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    if (/\ssrc\s*=/i.test(m[1])) continue;
    // A browser hashes the text after turning CRLF into LF.
    const text = m[2].replace(/\r\n?/g, '\n');
    out.push("'sha256-" + crypto.createHash('sha256').update(text, 'utf8').digest('base64') + "'");
  }
  return out;
}

function pagePolicy(html) {
  return [
    "default-src 'self'",
    ["script-src 'self'"].concat(inlineScriptHashes(html)).join(' '),
    "script-src-attr 'none'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ].join('; ');
}

function baseHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
}

module.exports = { inlineScriptHashes, pagePolicy, baseHeaders };
