// Captures real production pages (gobookr.com) at desktop and iPhone widths and prints each JPEG as base64 in
// the job log. Playwright's headless user agent is excluded from Tovara analytics, so no events are recorded.
const { chromium } = require('playwright');
const pages = [
  ['home', '/'],
  ['search', '/search?city=Denver%2C%20CO&category=barber&type=professionals'],
  ['search-phoenix', '/search?city=Phoenix%2C%20AZ&category=eyelash_technician&type=professionals'],
  ['pro', '/pro/2'],
  ['pro-sola', '/pro/13491'],
  ['pro-nobook', '/pro/29'],
  ['shop', '/shop/63442'],
  ['report', '/report?type=pro&id=2'],
  ['join', '/join'],
];
(async () => {
  const b = await chromium.launch();
  for (const [w, vp, mobile] of [['desktop', { width: 1280, height: 900 }, false], ['mobile', { width: 390, height: 844 }, true]]) {
    const ctx = await b.newContext({ viewport: vp, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
    for (const [name, path] of pages) {
      const p = await ctx.newPage();
      await p.goto('https://gobookr.com' + path, { waitUntil: 'networkidle', timeout: 60000 });
      const buf = await p.screenshot({ type: 'jpeg', quality: 60, fullPage: false });
      const b64 = buf.toString('base64');
      console.log(`SHOT-BEGIN ${name}-${w}`);
      for (let i = 0; i < b64.length; i += 2000) console.log('SHOT-DATA ' + b64.slice(i, i + 2000));
      console.log(`SHOT-END ${name}-${w}`);
      await p.close();
    }
  }
  await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
