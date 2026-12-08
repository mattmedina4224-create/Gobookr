'use strict';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
};

// Content Security Policy, report-only for now (CSP_REPORT_ONLY=1): browsers report what an enforced policy would
// block to /csp-report and block nothing. Allows: own scripts/styles/fonts, Stripe (Checkout, Elements, portal),
// OpenStreetMap embeds, reverse geocoding used by location.js, https images, and form posts that redirect to
// Stripe, Google, Square and Meta sign-in.
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://js.stripe.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self'",
  "connect-src 'self' https://api.stripe.com https://api.bigdatacloud.net",
  "frame-src https://www.openstreetmap.org https://js.stripe.com https://hooks.stripe.com https://checkout.stripe.com",
  "form-action 'self' https://checkout.stripe.com https://billing.stripe.com https://accounts.google.com https://connect.squareup.com https://connect.squareupsandbox.com https://www.facebook.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
  'report-uri /csp-report',
  'report-to csp',
].join('; ');
function cspHeaders(env = process.env) {
  if (env.CSP_REPORT_ONLY !== '1') return {};
  return { 'Content-Security-Policy-Report-Only': CSP, 'Reporting-Endpoints': 'csp="/csp-report"' };
}

function redirect(res, location) {
  res.writeHead(302, { ...SECURITY_HEADERS, Location: location });
  res.end();
}

function send(res, html, status = 200) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...cspHeaders(), 'Content-Type': 'text/html; charset=utf-8' });
  res.end(html);
}

function flashFromQuery(query) {
  if (query.error) return { type: 'error', message: String(query.error).slice(0, 1000) };
  if (query.success) return { type: 'success', message: String(query.success).slice(0, 1000) };
  return null;
}

module.exports = { redirect, send, flashFromQuery, CSP, cspHeaders };
