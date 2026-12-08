'use strict';
// Content Security Policy: report-only, behind CSP_REPORT_ONLY=1, and allows what the site needs today.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('../lib/http');

test('CSP is report-only, off by default, and covers Stripe, maps, images and sign-in redirects', () => {
  assert.deepEqual(http.cspHeaders({}), {}, 'off unless CSP_REPORT_ONLY=1');
  const h = http.cspHeaders({ CSP_REPORT_ONLY: '1' });
  assert.equal(h['Content-Security-Policy'], undefined, 'never enforced from this switch');
  const p = Object.fromEntries(h['Content-Security-Policy-Report-Only'].split(/;\s*/).map((d) => { const [k, ...v] = d.split(' '); return [k, v]; }));
  assert.deepEqual(p['default-src'], ["'self'"]);
  assert.ok(p['script-src'].includes('https://js.stripe.com') && !p['script-src'].includes("'unsafe-inline'") && !p['script-src'].includes("'unsafe-eval'"));
  for (const s of ['https://www.openstreetmap.org', 'https://js.stripe.com', 'https://checkout.stripe.com']) assert.ok(p['frame-src'].includes(s), s);
  for (const s of ['https://checkout.stripe.com', 'https://billing.stripe.com', 'https://accounts.google.com']) assert.ok(p['form-action'].includes(s), s);
  assert.ok(p['img-src'].includes('https:'));
  assert.deepEqual(p['frame-ancestors'], ["'none'"]); assert.deepEqual(p['object-src'], ["'none'"]); assert.deepEqual(p['base-uri'], ["'self'"]);
  assert.deepEqual(p['report-uri'], ['/csp-report']);
  assert.equal(h['Reporting-Endpoints'], 'csp="/csp-report"');
});

test('CSP reports are logged without query strings and never stored', async () => {
  const handlers = {}; require('../routes/csp-report')({ post: (u, f) => { handlers[u] = f; } });
  const logs = []; const orig = console.log; console.log = (l) => logs.push(l);
  try {
    const res = { writeHead(s) { this.status = s; }, end() {} };
    await handlers['/csp-report']({ res, rawBody: Buffer.from(JSON.stringify({ 'csp-report': { 'document-uri': 'https://gobookr.com/reset-password?token=secret', 'violated-directive': 'script-src-elem', 'blocked-uri': 'inline', 'script-sample': 'x' } })) });
    assert.equal(res.status, 204);
    await handlers['/csp-report']({ res, rawBody: Buffer.from(JSON.stringify([{ type: 'csp-violation', body: { documentURL: 'https://gobookr.com/x#frag', effectiveDirective: 'img-src', blockedURL: 'https://cdn.example/a.png?u=1' } }])) });
    await handlers['/csp-report']({ res, rawBody: Buffer.from('not json') });
  } finally { console.log = orig; }
  assert.equal(logs.length, 2);
  assert.doesNotMatch(logs.join('\n'), /secret|frag|u=1/);
  assert.match(logs[0], /"page":"https:\/\/gobookr.com\/reset-password"/);
});
