'use strict';
// Receives Content Security Policy violation reports (report-only mode, see lib/http.js) and writes a short,
// sanitized line to the server log for review. Nothing is stored in the database. Accepts both the legacy
// application/csp-report body and the Reporting API's application/reports+json list.
const MAX_PER_MINUTE = 120;
let windowStart = 0;
let count = 0;
const clean = (v, n = 200) => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
// Drop query strings and fragments so report URLs never carry tokens or personal data into logs.
const bare = (u) => clean(String(u || '').split(/[?#]/)[0]);

module.exports = function cspReportRoutes(router) {
  router.post('/csp-report', async (ctx) => {
    const now = Date.now();
    if (now - windowStart > 60000) { windowStart = now; count = 0; }
    if (++count <= MAX_PER_MINUTE) {
      let items = [];
      try {
        const parsed = JSON.parse(String(ctx.rawBody || '').slice(0, 64 * 1024) || '{}');
        items = Array.isArray(parsed) ? parsed.map((r) => r && r.body).filter(Boolean) : [parsed['csp-report'] || parsed];
      } catch (_) { items = []; }
      for (const r of items.slice(0, 10)) {
        console.log(JSON.stringify({ evt: 'csp_report',
          directive: clean(r['effective-directive'] || r.effectiveDirective || r['violated-directive'] || r.violatedDirective, 60),
          blocked: bare(r['blocked-uri'] || r.blockedURL), page: bare(r['document-uri'] || r.documentURL),
          source: bare(r['source-file'] || r.sourceFile), line: Number(r['line-number'] || r.lineNumber) || null,
          sample: clean(r['script-sample'] || r.sample, 60) }));
      }
    }
    ctx.res.writeHead(204, { 'Cache-Control': 'no-store' });
    ctx.res.end();
  });
};
