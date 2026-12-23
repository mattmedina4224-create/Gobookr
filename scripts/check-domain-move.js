'use strict';
// Rehearses a domain move against a server running with VERCEL_ENV=production and PUBLIC_SITE_ORIGIN set to the new
// domain. Read-only. Usage: node scripts/check-domain-move.js http://localhost:3000 [max pages per sitemap]
const http = require('node:http');
const base = new URL(process.argv[2] || 'http://localhost:3000'); const limit = Number(process.argv[3]) || Infinity;
if (!['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('Run this against a local server.');
const get = (host, path) => new Promise((ok, no) => http.get({ host: base.hostname, port: base.port, path, headers: { host, 'user-agent': 'Googlebot domain-check' } }, (res) => { let body = ''; res.setEncoding('utf8'); res.on('data', (d) => { body += d; }); res.on('end', () => ok({ status: res.statusCode, to: res.headers.location, body })); }).on('error', no));
const locs = (xml) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);

(async () => {
  const to = process.env.PUBLIC_SITE_ORIGIN || 'https://gettovara.com'; const host = new URL(to).host; const problems = []; let pages = 0;
  for (const file of locs((await get(host, '/sitemap.xml')).body)) {
    if (!file.startsWith(to + '/')) problems.push('sitemap still on the old address: ' + file);
    for (const loc of locs((await get(host, new URL(file).pathname)).body).slice(0, limit)) {
      const path = loc.slice(to.length); pages++;
      const old = await get('gobookr.com', path); const now = await get(host, path);
      if (old.status !== 301 || old.to !== to + path) problems.push(`${path}: old address answers ${old.status} ${old.to || ''}`);
      if (now.status !== 200) problems.push(`${path}: new address answers ${now.status}`);
      const canonical = (/<link rel="canonical" href="([^"]+)"/.exec(now.body) || [])[1];
      if (canonical !== to + path) problems.push(`${path}: canonical is ${canonical}`);
      if (/<meta name="robots" content="noindex/.test(now.body)) problems.push(`${path}: noindex`);
      if (/https:\/\/(www\.)?gobookr\.(com|vercel\.app)/.test(now.body)) problems.push(`${path}: page still mentions the old address`);
    }
  }
  console.log(`${pages} pages checked, ${problems.length} problems`); problems.slice(0, 40).forEach((p) => console.log(' - ' + p)); process.exitCode = problems.length ? 1 : 0;
})();
