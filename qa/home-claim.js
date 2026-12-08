// Homepage "Get found by clients" claim band: layout at phone widths and desktop, Chromium + WebKit.
// Env: BASE (site origin), SHARE (optional Vercel share URL to open first), OUT (screenshot dir), NODE_PATH with playwright.
const { chromium, webkit, devices } = require('playwright');
const fs = require('fs');
const BASE = process.env.BASE.replace(/\/$/, '');
const OUT = process.env.OUT || '/tmp/shots';
fs.mkdirSync(OUT, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, info = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`); };

const WIDTHS = [320, 375, 390, 430, 1440];
(async () => {
  for (const [engine, type] of [['chromium', chromium], ['webkit', webkit]]) {
    const browser = await type.launch();
    for (const w of WIDTHS) {
      const phone = w < 900;
      const opts = phone
        ? { viewport: { width: w, height: 844 }, deviceScaleFactor: 3, isMobile: engine === 'chromium' ? true : undefined, hasTouch: true, userAgent: devices['iPhone 14'].userAgent }
        : { viewport: { width: w, height: 900 } };
      if (engine === 'webkit') delete opts.isMobile;
      const ctx = await browser.newContext(opts);
      const p = await ctx.newPage();
      if (process.env.SHARE) await p.goto(process.env.SHARE, { waitUntil: 'domcontentloaded' });
      const res = await p.goto(BASE + '/', { waitUntil: 'load' });
      const tag = `[${engine} ${w}px]`;
      check(`${tag} homepage loads`, res.status() === 200, String(res.status()));
      const band = p.locator('.home-pro-claim-entry');
      await band.scrollIntoViewIfNeeded();
      const m = await p.evaluate(() => {
        const band = document.querySelector('.home-pro-claim-entry');
        const card = band.querySelector('.gb-claim-card');
        const cols = getComputedStyle(band).gridTemplateColumns.trim().split(/\s+/).length;
        const c = card.getBoundingClientRect();
        const inside = (el) => { const r = el.getBoundingClientRect(); return r.left >= c.left - 0.5 && r.right <= c.right + 0.5; };
        const els = { input: card.querySelector('.home-claim-input'), find: card.querySelector('.home-claim-button'), create: card.querySelector('.home-create-profile') };
        const out = { cols, docW: document.documentElement.scrollWidth, winW: window.innerWidth, bandRight: band.getBoundingClientRect().right };
        for (const [k, el] of Object.entries(els)) out[k] = { inside: inside(el), textFits: el.scrollWidth <= el.clientWidth + 1, w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) };
        const intro = band.firstElementChild.getBoundingClientRect();
        out.stacked = intro.bottom <= c.top + 1;
        out.css = [...document.styleSheets].map((s) => s.href || '').find((h) => /gobookr-ui\.css/.test(h)) || '';
        out.price = /\$20\/month after your free trial/.test(document.body.innerText);
        out.logo = !!document.querySelector('header img[src*="tovara-mark"], header svg, header .gb-brand, header a[href="/"]');
        return out;
      });
      if (phone) {
        check(`${tag} intro and claim card stack in one column`, m.cols === 1 && m.stacked, `cols=${m.cols}`);
      } else {
        check(`${tag} desktop keeps two columns side by side`, m.cols === 2 && !m.stacked, `cols=${m.cols}`);
      }
      for (const k of ['input', 'find', 'create']) check(`${tag} ${k} stays inside the card`, m[k].inside, JSON.stringify(m[k]));
      for (const k of ['find', 'create']) check(`${tag} ${k} label fits (wraps if needed)`, m[k].textFits, JSON.stringify(m[k]));
      check(`${tag} no horizontal scrolling`, m.docW <= m.winW && m.bandRight <= m.winW + 0.5, `doc ${m.docW} / window ${m.winW}`);
      check(`${tag} trial pricing shown`, m.price);
      check(`${tag} header with brand present`, m.logo);
      check(`${tag} serves the updated stylesheet`, /gobookr-ui\.css\?v=2026-12a/.test(m.css), m.css.replace(/^https?:\/\/[^/]+/, ''));
      await band.screenshot({ path: `${OUT}/claim-${engine}-${w}.jpg`, quality: 80 });
      if (w === 390 || w === 1440) await p.screenshot({ path: `${OUT}/home-${engine}-${w}-top.jpg`, quality: 70 });

      if (engine === 'chromium' && (w === 390 || w === 1440)) {
        await p.fill('.home-claim-input', 'barber');
        await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('.home-claim-button')]);
        const u = new URL(p.url());
        check(`${tag} claim search opens professional results`, u.pathname === '/search' && u.searchParams.get('type') === 'professionals' && u.searchParams.get('q') === 'barber', u.pathname + u.search);
        check(`${tag} results page shows results`, (await p.locator('.gb-pro-card, .pro-card, a[href^="/pro/"]').count()) > 0);
        await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
        await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('.home-create-profile')]);
        // /join is the signup flow's first step: choose individual or business, then the signup form.
        check(`${tag} "Create a new profile" opens the signup flow`, new URL(p.url()).pathname === '/join' && /Join as a professional/.test(await p.locator('h1').first().innerText()), new URL(p.url()).pathname);
        await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('a[href="/join/individual"]')]);
        check(`${tag} signup flow continues to the individual step (find or create)`, new URL(p.url()).pathname === '/join/individual' && (await p.locator('form[action="/join/individual"]').count()) > 0 && (await p.locator('a[href^="/signup?role=pro"], form[action="/join/create"]').count()) > 0, new URL(p.url()).pathname);
      }
      await ctx.close();
    }
    await browser.close();
  }
  console.log(`RESULT ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FAIL  run finished  — ' + e.message); console.log(`RESULT ${pass}/${pass + fail + 1} passed`); process.exit(1); });
