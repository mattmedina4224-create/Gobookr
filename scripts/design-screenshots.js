'use strict';
// Design review screenshots. Runs in .github/workflows/design-preview.yml against a local
// server backed by a throwaway Postgres loaded with tests/fixtures/design (invented sample data).
// Usage: node scripts/design-screenshots.js <baseUrl> <outDir>
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const out = process.argv[3] || 'tmp/design-shots';

const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  iphone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' },
  android: { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' },
};

const PAGES = [
  { name: 'home', path: '/' },
  { name: 'search-pros', path: '/search?category=stylist&city=Denver' },
  { name: 'search-all', path: '/search?city=Denver' },
  { name: 'search-businesses', path: '/search?type=businesses&city=Denver' },
  { name: 'search-empty', path: '/search?q=zzzz&city=Fairbanks' },
  { name: 'pro-unclaimed', path: '/pro/2' },
  { name: 'pro-claimed', path: '/pro/1' },
  { name: 'pro-claim', path: '/pro/2/claim' },
  { name: 'shop-claimed', path: '/shop/1' },
  { name: 'shop-unclaimed', path: '/shop/2' },
  { name: 'shop-claim', path: '/shop/2/claim' },
  { name: 'join', path: '/join' },
  { name: 'dash-pro', path: '/dashboard/pro', session: 'design-pro-session' },
  { name: 'dash-pro-profile', path: '/dashboard/pro/profile', session: 'design-pro-session' },
  { name: 'dash-shop', path: '/dashboard/shop', session: 'design-owner-session' },
  { name: 'dash-shop-team', path: '/dashboard/shop/team', session: 'design-owner-session' },
];

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const report = [];
  for (const [device, opts] of Object.entries(DEVICES)) {
    for (const page of PAGES) {
      if (device === 'android' && !['home', 'search-all', 'pro-unclaimed', 'shop-claimed', 'dash-shop'].includes(page.name)) continue;
      const context = await browser.newContext(opts);
      if (page.session) await context.addCookies([{ name: 'gobookr_session', value: page.session, url: base }]);
      const tab = await context.newPage();
      const errors = [];
      tab.on('pageerror', (e) => errors.push(String(e.message || e)));
      tab.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
      const t0 = Date.now();
      let status = 0;
      try {
        const resp = await tab.goto(base + page.path, { waitUntil: 'networkidle', timeout: 30000 });
        status = resp ? resp.status() : 0;
      } catch (e) { errors.push('navigation: ' + e.message); }
      const ms = Date.now() - t0;
      // Trigger lazy images, then return to the top so fixed bars sit where a visitor sees them.
      await tab.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } window.scrollTo(0, 0); }).catch(() => {});
      await tab.waitForTimeout(400);
      const overflow = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => null);
      if (device !== 'desktop') await tab.screenshot({ path: path.join(out, `${page.name}-${device}-first-screen.png`) }).catch(() => {});
      // Full-page captures would paint fixed bottom bars mid-page; pin them to the end of the page instead.
      await tab.addStyleTag({ content: 'body{position:relative}.tv-book-bar,.sp-actionbar,.specialty-search-launch{position:absolute!important;bottom:0!important}' }).catch(() => {});
      const file = `${page.name}-${device}.png`;
      await tab.screenshot({ path: path.join(out, file), fullPage: true }).catch((e) => errors.push('screenshot: ' + e.message));
      report.push({ page: page.name, device, path: page.path, final_url: tab.url().replace(base, ''), status, ms, horizontal_overflow_px: overflow, errors: errors.filter((e) => !/openstreetmap|bigdatacloud|ERR_NAME_NOT_RESOLVED|net::ERR/.test(e)) });
      await context.close();
    }
  }
  await browser.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.map((r) => [r.page, r.device, r.status, r.ms, r.horizontal_overflow_px, r.errors.length]), null, 0));
})().catch((e) => { console.error(e); process.exit(1); });
