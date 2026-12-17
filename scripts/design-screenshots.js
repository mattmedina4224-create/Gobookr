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
  // Homepage photo wall: confirm the photos really change position over time (not just that the
  // page builds), that Pause stops them, and that reduced motion starts still. Records a short video.
  const motion = [];
  const where = () => [...document.querySelectorAll('.tv-wall-col')].map((c) => {
    const f = c.querySelector('.tv-wall-photo');
    return f ? Math.round((f.getBoundingClientRect().top - c.getBoundingClientRect().top) * 10) / 10 : null;
  });
  const delta = (a, b) => a.map((v, i) => (v == null || b[i] == null ? null : Math.round((b[i] - v) * 10) / 10));
  for (const device of ['desktop', 'iphone']) {
    for (const reduced of [false, true]) {
      const opts = { ...DEVICES[device], reducedMotion: reduced ? 'reduce' : 'no-preference' };
      if (!reduced) opts.recordVideo = { dir: path.join(out, 'video-tmp'), size: device === 'desktop' ? { width: 1280, height: 800 } : DEVICES.iphone.viewport };
      const context = await browser.newContext(opts);
      const tab = await context.newPage();
      const row = { device, reduced_motion: reduced };
      try {
        await tab.goto(base + '/', { waitUntil: 'networkidle', timeout: 30000 });
        await tab.evaluate(() => document.querySelector('.tv-wall').scrollIntoView({ block: 'center' }));
        await tab.waitForTimeout(800);
        const a = await tab.evaluate(where); await tab.waitForTimeout(3000); const b = await tab.evaluate(where);
        row.moved_px_in_3s = delta(a, b);
        const button = tab.locator('.tv-gallery-toggle');
        row.button_label = await button.innerText();
        await tab.waitForTimeout(reduced ? 0 : 2500);
        await button.click();
        const c = await tab.evaluate(where); await tab.waitForTimeout(1500); const d = await tab.evaluate(where);
        row.after_click_label = await button.innerText();
        row.moved_px_after_click = delta(c, d);
        if (!reduced) { await tab.waitForTimeout(1000); await button.click(); await tab.waitForTimeout(2500); }
        const moving = (xs) => xs.every((v) => v != null && Math.abs(v) >= 5);
        const still = (xs) => xs.every((v) => v != null && Math.abs(v) < 1);
        row.ok = reduced ? still(row.moved_px_in_3s) && moving(row.moved_px_after_click) : moving(row.moved_px_in_3s) && still(row.moved_px_after_click);
      } catch (e) { row.error = e.message; row.ok = false; }
      const video = tab.video();
      await context.close();
      if (video) fs.renameSync(await video.path(), path.join(out, `home-photo-wall-${device}.webm`));
      motion.push(row);
    }
  }
  fs.rmSync(path.join(out, 'video-tmp'), { recursive: true, force: true });
  fs.writeFileSync(path.join(out, 'motion.json'), JSON.stringify(motion, null, 2));
  console.log('photo wall motion:', JSON.stringify(motion));
  await browser.close();
  fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.map((r) => [r.page, r.device, r.status, r.ms, r.horizontal_overflow_px, r.errors.length]), null, 0));
})().catch((e) => { console.error(e); process.exit(1); });
