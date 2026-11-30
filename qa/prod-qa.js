// Production QA for gobookr.com. Uses Playwright's default headless user agent ("HeadlessChrome"), which the
// site's analytics filter treats as automated traffic, so these checks add no searches, views or clicks.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'https://gobookr.com';
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); };

(async () => {
  fs.mkdirSync('shots', { recursive: true });
  const browser = await chromium.launch();
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const shoot = async (ctx, name, path, fullPage = false) => {
    const p = await ctx.newPage();
    const r = await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 45000 });
    await p.screenshot({ path: `shots/${name}.png`, fullPage });
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    return { p, status: r.status(), overflow };
  };

  // Homepage
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) {
    const { p, status, overflow } = await shoot(ctx, `home-${w}`, '/');
    const html = await p.content();
    check(`home ${w}: loads`, status === 200, status);
    check(`home ${w}: no horizontal scroll`, overflow <= 1, `overflow ${overflow}px`);
    check(`home ${w}: headline kept`, html.includes('Find the pro you’ll keep going back to.'));
    check(`home ${w}: no fake "Booked for" chip`, !html.includes('Booked for'));
    await p.close();
  }

  // Search + pagination
  const searches = [
    ['Denver barbers', '/search?city=Denver%2C%20CO&category=barber&type=professionals', 'Barbers near Denver, CO'],
    ['Colorado Springs stylists', '/search?city=Colorado%20Springs%2C%20CO&category=stylist&type=professionals', 'Hairstylists near Colorado Springs, CO'],
    ['Scottsdale nails', '/search?city=Scottsdale%2C%20AZ&category=nail_technician&type=professionals', 'Nail technicians near Scottsdale, AZ'],
    ['Phoenix lashes', '/search?city=Phoenix%2C%20AZ&category=eyelash_technician&type=professionals', 'Lash technicians near Phoenix, AZ'],
    ['Dallas tattoo', '/search?city=Dallas%2C%20TX&category=tattoo_artist&type=professionals', 'Tattoo artists near Dallas, TX'],
    ['Los Angeles makeup', '/search?city=Los%20Angeles%2C%20CA&category=makeup_artist&type=professionals', 'Makeup artists near Los Angeles, CA'],
    ['ZIP 80202', '/search?city=80202&type=professionals', 'near 80202'],
  ];
  for (const [label, path, heading] of searches) {
    const p = await desktop.newPage();
    const r = await p.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 45000 });
    const h1 = (await p.textContent('h1').catch(() => '')) || '';
    const cards = await p.locator('.pro-card').count();
    const summary = (await p.textContent('.results-toolbar p').catch(() => '')) || '';
    const links = await p.$$eval('a.pro-card', (as) => as.map((a) => a.getAttribute('href')));
    const dupes = links.length - new Set(links).size;
    check(`search ${label}: ${heading}`, r.status() === 200 && h1.includes(heading), `h1="${h1}" · ${summary.trim()} · ${cards} cards`);
    check(`search ${label}: no duplicate cards`, dupes === 0, `${dupes} duplicates`);
    check(`search ${label}: profile links are /pro/<id>`, links.every((h) => /^\/pro\/\d+$/.test(h)), links.slice(0, 3).join(' '));
    await p.close();
  }
  {
    const p = await desktop.newPage();
    await p.goto(BASE + '/search?city=Denver%2C%20CO&category=barber&type=professionals', { waitUntil: 'domcontentloaded' });
    const note1 = await p.textContent('#city-only-heading + .search-location-note').catch(() => '');
    const more = p.locator('a:has-text("Show more in")');
    const hasMore = await more.count();
    let note2 = '';
    if (hasMore) { await more.first().click(); await p.waitForLoadState('domcontentloaded'); note2 = await p.textContent('#city-only-heading + .search-location-note').catch(() => ''); }
    check('pagination: page 1 then Show more', /1–50 of \d+/.test(note1 || '') && /51–\d+ of \d+/.test(note2 || ''), `${(note1 || '').slice(0, 40)} → ${(note2 || '').slice(0, 40)}`);
    await p.close();
  }
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) {
    const { overflow } = await shoot(ctx, `search-${w}`, '/search?city=Denver%2C%20CO&category=barber&type=professionals');
    check(`search ${w}: no horizontal scroll`, overflow <= 1, `overflow ${overflow}px`);
  }

  // Professional profile + booking redirect (not followed, so no external visit)
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) {
    const { p, status, overflow } = await shoot(ctx, `pro-${w}`, '/pro/2');
    check(`pro profile ${w}: loads`, status === 200, status);
    check(`pro profile ${w}: Book button`, await p.locator('a[href="/book/2"]').count() > 0);
    check(`pro profile ${w}: report link`, await p.locator('a[href="/report?type=pro&id=2"]').count() > 0);
    check(`pro profile ${w}: no horizontal scroll`, overflow <= 1, `overflow ${overflow}px`);
    await p.close();
  }
  {
    const r = await fetch(BASE + '/book/2', { redirect: 'manual' });
    check('booking redirect /book/2', r.status === 302 && /^https:\/\//.test(r.headers.get('location') || ''), `${r.status} → ${r.headers.get('location')}`);
    const bad = await fetch(BASE + '/book/999999999', { redirect: 'manual' });
    check('booking redirect unknown id is 404', bad.status === 404, bad.status);
  }

  // Business page
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) {
    const { p, status, overflow } = await shoot(ctx, `shop-${w}`, '/shop/63442');
    check(`business page ${w}: loads`, status === 200, status);
    check(`business page ${w}: marked unclaimed`, (await p.content()).includes('Unclaimed listing'));
    check(`business page ${w}: report link`, await p.locator('a[href="/report?type=shop&id=63442"]').count() > 0);
    check(`business page ${w}: no horizontal scroll`, overflow <= 1, `overflow ${overflow}px`);
    await p.close();
  }

  // Report form: renders and validates; nothing is submitted, so no report is created.
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) {
    const { p, status } = await shoot(ctx, `report-${w}`, '/report?type=pro&id=2');
    check(`report form ${w}: loads`, status === 200 && (await p.locator('input[name="reason"]').count()) === 8, status);
    await p.close();
  }
  {
    const r = await fetch(BASE + '/report?type=pro&id=999999999', { redirect: 'manual' });
    check('report form: unknown listing redirects', r.status === 302, r.status);
  }

  // Admin is not reachable signed out
  {
    const r = await fetch(BASE + '/admin', { redirect: 'manual' });
    const r2 = await fetch(BASE + '/admin/reports', { redirect: 'manual' });
    check('admin overview requires sign-in', r.status === 302 || r.status === 403, `${r.status} → ${r.headers.get('location')}`);
    check('admin reports requires sign-in', r2.status === 302 || r2.status === 403, `${r2.status} → ${r2.headers.get('location')}`);
  }

  // Accounts and permissions, signed out: nothing private is reachable; sign-up and claim entry points work.
  for (const [path, want] of [['/dashboard', 'login'], ['/dashboard/pro', 'login'], ['/dashboard/pro/profile', 'login'], ['/business', 'login'], ['/admin/shop-claims', 'login'], ['/admin/profile-claims', 'login'], ['/admin/reports', 'login']]) {
    const r = await fetch(BASE + path, { redirect: 'manual' });
    const loc = r.headers.get('location') || '';
    check(`signed-out ${path} is protected`, (r.status === 302 && /login|signin|\/$/.test(loc)) || r.status === 401 || r.status === 403 || r.status === 404, `${r.status} → ${loc}`);
  }
  for (const path of ['/join', '/signup', '/login', '/forgot-password', '/pro/2/claim', '/shop/63442/claim', '/specialties']) {
    const r = await fetch(BASE + path, { redirect: 'manual' });
    check(`page ${path} reachable`, r.status === 200 || (r.status === 302 && /login|signup/.test(r.headers.get('location') || '')), `${r.status} ${r.headers.get('location') || ''}`);
  }
  // Customer journey: search → compare → open a profile from the results → follow its Book link.
  {
    const p = await mobile.newPage();
    await p.goto(BASE + '/search?city=Phoenix%2C%20AZ&category=nail_technician&type=professionals', { waitUntil: 'domcontentloaded' });
    const first = p.locator('a.pro-card').first();
    const href = await first.getAttribute('href');
    await first.click(); await p.waitForLoadState('domcontentloaded');
    const book = await p.locator('a.profile-book-btn').first().getAttribute('href').catch(() => null);
    let dest = '';
    if (book) { const r = await fetch(BASE + book, { redirect: 'manual' }); dest = r.headers.get('location') || ''; }
    check('journey: Phoenix nails search → profile → booking page', Boolean(href) && /^https:\/\//.test(dest) && !/booksy\.com\/[a-z-]+\/s\//.test(dest), `${href} → ${book} → ${dest}`);
    await p.close();
  }
  await browser.close();
  fs.writeFileSync('results.json', JSON.stringify(results, null, 1));
  console.log(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  — ' + r.detail : ''}`).join('\n'));
})().catch((e) => { console.error('QA crashed:', e); process.exit(1); });
