// Content Security Policy (report-only) compatibility sweep on a preview: records every violation the browser
// reports on key pages, signed out and signed in. Env: BASE, SHARE, ACCOUNTS (json), NODE_PATH.
const { chromium, webkit } = require('playwright');
const BASE = process.env.BASE.replace(/\/$/, '');
const ACC = JSON.parse(process.env.ACCOUNTS || '{}');
const PAGES = [
  ['visitor', '/'], ['visitor', '/search?type=professionals&q=barber'], ['visitor', '/pro/521'], ['visitor', '/shop/3'],
  ['visitor', '/login'], ['visitor', '/signup?role=pro'], ['visitor', '/join'], ['visitor', '/jobs'], ['visitor', '/for-professionals'],
  ['staff', '/dashboard/pro'], ['staff', '/dashboard/pro/billing'], ['staff', '/dashboard/pro/profile'],
  ['owner2', '/dashboard/shop'], ['owner2', '/dashboard/shop?shop=3&tab=photos'], ['owner2', '/dashboard/shop?shop=3&tab=analytics'],
];
(async () => {
  const all = [];
  for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await type.launch();
    const ctxs = {};
    async function ctxFor(who) {
      if (ctxs[who]) return ctxs[who];
      const ctx = await browser.newContext();
      await ctx.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push({ d: e.effectiveDirective, b: e.blockedURI, s: (e.sample || '').slice(0, 40), f: e.sourceFile, l: e.lineNumber })); });
      const p = await ctx.newPage();
      await p.goto(process.env.SHARE, { waitUntil: 'domcontentloaded' });
      if (who !== 'visitor') {
        await p.goto(BASE + '/login', { waitUntil: 'domcontentloaded' });
        await p.fill('input[name="email"]', ACC[who].email); await p.fill('input[name="password"]', ACC[who].password);
        await Promise.all([p.waitForNavigation(), p.click('form[action="/login"] button[type="submit"]')]);
      }
      return (ctxs[who] = { ctx, p });
    }
    for (const [who, url] of PAGES) {
      const { p } = await ctxFor(who);
      const res = await p.goto(BASE + url, { waitUntil: 'load' }).catch((e) => ({ status: () => 'ERR ' + e.message }));
      await p.waitForTimeout(800);
      const header = res.headers ? (res.headers()['content-security-policy-report-only'] ? 'csp-ro' : 'no-csp') : '-';
      const v = await p.evaluate(() => window.__csp || []).catch(() => []);
      console.log(`PAGE ${name} ${who} ${url} status=${res.status()} ${header} violations=${v.length}`);
      for (const x of v) { all.push({ engine: name, url, ...x }); console.log(`  V ${x.d} blocked=${x.b} src=${String(x.f || '').replace(BASE, '')}:${x.l} sample=${JSON.stringify(x.s)}`); }
    }
    await browser.close();
  }
  const keys = {}; for (const v of all) { const k = `${v.d} ${v.b === 'inline' || v.b === 'eval' ? v.b : (v.b || '').replace(/^(https?:\/\/[^/]+).*/, '$1')}`; keys[k] = (keys[k] || 0) + 1; }
  console.log('SUMMARY ' + JSON.stringify(keys));
})().catch((e) => { console.log('FAIL ' + e.message); process.exit(1); });
