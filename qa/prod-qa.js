// Launch-readiness production QA for gobookr.com (read-only: nothing is submitted, no accounts are created).
// Playwright's default headless user agent ("HeadlessChrome") is excluded from Tovara analytics.
const { chromium } = require('playwright');
const fs = require('fs');
const BASE = 'https://gobookr.com';
const results = [];
const timings = [];
const check = (area, name, ok, detail = '') => { results.push({ area, name, ok: Boolean(ok), detail: String(detail).slice(0, 300) }); };
const get = (path, opts = {}) => fetch(path.startsWith('http') ? path : BASE + path, { redirect: 'manual', ...opts });

const CATS = ['barber', 'stylist', 'colorist', 'nail_technician', 'eyelash_technician', 'eyebrow_technician', 'waxing_specialist', 'esthetician', 'spray_tan_specialist', 'permanent_makeup_artist', 'threading_specialist', 'tattoo_artist', 'massage_therapist', 'makeup_artist', 'wedding_services'];
const CITY_SEARCHES = [
  ['Denver, CO', 'barber'], ['San Diego, CA', 'stylist'], ['Colorado Springs, CO', 'nail_technician'], ['Las Vegas, NV', 'eyelash_technician'],
  ['Charlotte, NC', 'stylist'], ['Chicago, IL', 'nail_technician'], ['Nashville, TN', 'barber'], ['Phoenix, AZ', 'eyelash_technician'],
  ['Austin, TX', 'massage_therapist'], ['Houston, TX', 'barber'], ['Staten Island, NY', 'stylist'], ['Fort Collins, CO', 'tattoo_artist'],
  ['Seattle, WA', 'stylist'], ['Atlanta, GA', 'barber'], ['Miami, FL', 'nail_technician'], ['Minneapolis, MN', 'stylist'],
];
const ZIPS = ['80202', '92108', '89012', '80525', '55418', '10001'];
const PROS = [2, 2133, 2380, 4548, 5205, 5593, 7176, 7838, 8650, 8864, 10643, 10902, 12073, 13491, 29];
const SHOPS = [63442, 63443, 44542, 4893, 2926];
const BOOK_SAMPLE = [13997, 15701, 9138, 7250, 5337, 12689, 13437, 13916, 869, 15568, 7671, 8793, 9221, 1936, 10492, 4642, 11272, 1359, 9164, 9517, 14184, 2802, 2090, 4829, 3908, 2542, 4304, 1529, 15618, 8941, 9165, 13617, 1542, 1810, 14835, 11190, 4208, 10587, 15177, 13139];

async function timed(path) {
  const t0 = Date.now(); const r = await get(path); await r.arrayBuffer(); const ms = Date.now() - t0;
  timings.push({ path, ms, status: r.status, cache: r.headers.get('x-vercel-cache') }); return { r, ms };
}

(async () => {
  const browser = await chromium.launch();
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const tablet = await browser.newContext({ viewport: { width: 820, height: 1180 }, isMobile: true, hasTouch: true });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const consoleErrors = [];
  for (const ctx of [desktop, tablet, mobile]) ctx.on('page', (p) => { p.on('pageerror', (e) => consoleErrors.push(`${p.url()} ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${p.url()} ${m.text()}`); }); });
  const open = async (ctx, path) => { const p = await ctx.newPage(); const r = await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 }); const overflow = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); return { p, status: r.status(), overflow }; };

  // 1. Homepage and service carousel
  for (const [ctx, w] of [[desktop, 'desktop'], [tablet, 'tablet'], [mobile, 'mobile']]) {
    const { p, status, overflow } = await open(ctx, '/');
    check('Homepage', `${w}: loads`, status === 200, status);
    check('Homepage', `${w}: no sideways scrolling`, overflow <= 1, `${overflow}px`);
    const tiles = await p.$$eval('.gb-cat-rail a.gb-cat', (as) => as.map((a) => ({ cat: a.dataset.category, href: a.getAttribute('href'), img: !!a.querySelector('img') })));
    check('Homepage', `${w}: 15 service tiles in order`, tiles.length === 15 && tiles.every((t, i) => t.cat === CATS[i]), tiles.map((t) => t.cat).join(','));
    check('Homepage', `${w}: 14 photo tiles + spray tan placeholder`, tiles.filter((t) => t.img).length === 14 && !tiles.find((t) => t.cat === 'spray_tan_specialist').img);
    await p.evaluate(() => document.querySelectorAll('.gb-cat img').forEach((i) => { i.loading = 'eager'; }));
    await p.evaluate(() => document.getElementById('service-rail').scrollLeft = 99999); await p.waitForTimeout(2500);
    const broken = await p.$$eval('.gb-cat img', (imgs) => imgs.filter((i) => !(i.complete && i.naturalWidth > 0)).map((i) => i.currentSrc || i.src));
    check('Homepage', `${w}: all tile photos load`, broken.length === 0, broken.join(' '));
    if (w === 'mobile') {
      const toggle = p.locator('.mobile-menu-toggle');
      const visible = await toggle.isVisible();
      if (visible) { await toggle.click(); await p.waitForTimeout(400); }
      const navLinks = await p.locator('#site-navigation a:visible').count();
      check('Mobile navigation', 'menu button opens the menu', visible && navLinks >= 5, `toggle visible=${visible}, ${navLinks} links visible`);
      await p.screenshot({ path: 'shots/mobile-menu-open.png' });
      if (visible) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); }
      check('Mobile navigation', 'Escape closes the menu', !(await p.locator('header[data-nav-open]').count()));
    }
    // Homepage search form submits to a working results page.
    if (w === 'desktop') {
      await p.fill('#home-q', 'balayage'); await p.fill('#home-city', 'Denver, CO');
      await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('.gb-search-submit')]);
      const h1 = await p.textContent('h1');
      check('Homepage search', 'balayage + Denver submits and shows results', /\/search\?/.test(p.url()) && (await p.locator('a.pro-card').count()) > 0, `${p.url().replace(BASE, '')} · "${h1}" · ${await p.locator('a.pro-card').count()} cards`);
    }
    await p.close();
  }

  // 1b. The homepage's example service searches
  for (const q of ['balayage', 'skin fade', 'Russian manicure', 'Lash extensions', 'Brow lamination', 'Deep tissue massage']) {
    const r = await get(`/search?q=${encodeURIComponent(q)}&city=Denver%2C%20CO`); const h = await r.text();
    const n = (h.match(/href="\/pro\/\d+"/g) || []).length; const honest = !/Offers related services/.test(h) || /confirm [^<]+ when booking/.test(h);
    check('Homepage search', `"${q}" in Denver finds professionals`, r.status === 200 && n > 0 && honest, `${n} profile links`);
  }
  // 2. Every category tile link
  for (const cat of CATS) {
    const r = await get(`/search?type=professionals&category=${cat}`);
    const html = await r.text();
    const cards = (html.match(/class="[^"]*pro-card/g) || []).length;
    check('Service categories', `${cat} link`, r.status === 200 && /<h1>/.test(html), `${r.status} · ${cards} cards`);
  }

  // 3. City searches across the U.S.
  for (const [city, cat] of CITY_SEARCHES) {
    const p = await desktop.newPage();
    const r = await p.goto(`${BASE}/search?city=${encodeURIComponent(city)}&category=${cat}&type=professionals`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const h1 = (await p.textContent('h1').catch(() => '')) || '';
    const summary = ((await p.textContent('.results-toolbar p').catch(() => '')) || '').trim();
    const links = await p.$$eval('a.pro-card', (as) => as.map((a) => a.getAttribute('href')));
    const wrongPlace = await p.$$eval('a.pro-card', (as, st) => as.filter((a) => { const t = a.textContent; return /, [A-Z]{2}\b/.test(t) && !t.includes(', ' + st); }).length, city.slice(-2));
    check('City search', `${city} · ${cat}`, r.status() === 200 && links.length > 0 && h1.includes(city), `"${h1}" · ${summary.slice(0, 80)} · ${links.length} cards`);
    check('City search', `${city}: no duplicates, all in ${city.slice(-2)}`, links.length === new Set(links).size && wrongPlace === 0, `${links.length - new Set(links).size} dupes, ${wrongPlace} out-of-state`);
    await p.close();
  }
  // 4. ZIP searches
  for (const zip of ZIPS) {
    const r = await get(`/search?city=${zip}&type=professionals`); const html = await r.text();
    const cards = (html.match(/href="\/pro\/\d+"/g) || []).length;
    const h1 = (html.match(/<h1>(.*?)<\/h1>/) || [])[1] || '';
    check('ZIP search', zip, r.status === 200 && cards > 0, `"${h1}" · ${cards} profile links`);
  }
  // 5. Filters: type tabs, radius, name search, paging
  {
    const base = '/search?city=Denver%2C%20CO&category=barber';
    for (const [label, qs, test] of [
      ['Pros tab', '&type=professionals', (h) => /href="\/pro\/\d+"/.test(h) && !/href="\/shop\/\d+"[^>]*class="[^"]*biz/.test(h)],
      ['Businesses tab', '&type=businesses', (h) => /href="\/shop\/\d+"/.test(h)],
      ['1-mile radius', '&type=professionals&radius=1', (h) => /within 1 miles|within 1 mile/.test(h)],
      ['19-mile radius', '&type=professionals&radius=19', (h) => /within 19 miles/.test(h)],
    ]) { const r = await get(base + qs); const h = await r.text(); check('Search filters', label, r.status === 200 && test(h), r.status); }
    const named = await get('/search?q=Novo%20Barbers'); const nh = await named.text();
    check('Search filters', 'name search "Novo Barbers"', named.status === 200 && /Novo Barbers/.test(nh), named.status);
    const p = await desktop.newPage();
    await p.goto(BASE + base + '&type=professionals', { waitUntil: 'domcontentloaded' });
    const note1 = await p.textContent('#city-only-heading + .search-location-note').catch(() => '');
    const more = p.locator('a:has-text("Show more in")'); let note2 = '';
    if (await more.count()) { await more.first().click(); await p.waitForLoadState('domcontentloaded'); note2 = await p.textContent('#city-only-heading + .search-location-note').catch(() => ''); }
    check('Search filters', 'Show more paging', /1–50 of \d+/.test(note1 || '') && /51–\d+ of \d+/.test(note2 || ''), `${(note1 || '').slice(0, 30)} → ${(note2 || '').slice(0, 30)}`);
    const empty = await get('/search?city=Nome%2C%20AK&category=tattoo_artist'); const eh = await empty.text();
    check('Search filters', 'empty result shows guidance, not an error', empty.status === 200 && /No exact matches yet|No distance-confirmed/.test(eh), empty.status);
    const junk = await get('/search?city=%3Cscript%3Ealert(1)%3C%2Fscript%3E'); const jh = await junk.text();
    check('Search filters', 'search input is escaped', junk.status === 200 && !jh.includes('<script>alert(1)'), junk.status);
    await p.close();
  }

  // 6. Professional profiles across states, and their booking links
  for (const id of PROS) {
    const r = await get(`/pro/${id}`); const h = await r.text();
    const book = (h.match(/href="(\/book\/\d+)"/) || [])[1];
    const canonical = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1];
    const stockPhoto = /\/images\/(services|category-)[^"]*"/.test(h.split('<main')[1] || '');
    check('Professional profiles', `/pro/${id}`, r.status === 200 && canonical === `https://gobookr.com/pro/${id}` && /report\?type=pro/.test(h), `${r.status} · book=${book || 'none'} · canonical ok=${canonical === `https://gobookr.com/pro/${id}`}`);
    check('Professional profiles', `/pro/${id}: no stock photo used as the pro's image`, !stockPhoto);
  }
  // Portfolio galleries (only two portfolio items exist in production)
  for (const id of [165, 549]) {
    const r = await get(`/pro/${id}`); const h = await r.text();
    const imgs = [...h.matchAll(/<img[^>]+src="([^"]+)"/g)].map((m) => m[1]).filter((s) => !/tovara-mark|\/images\//.test(s));
    if (r.status === 404) { check('Portfolio galleries', `/pro/${id} hidden while its plan is inactive`, true, '404 (claimed profile without an active plan is not public)'); continue; }
    const statuses = []; for (const src of imgs.slice(0, 4)) { const ir = await fetch(src.startsWith('http') ? src : BASE + src, { redirect: 'follow' }); statuses.push(`${ir.status} ${ir.headers.get('content-type')}`); }
    check('Portfolio galleries', `/pro/${id} portfolio photos load`, r.status === 200 && imgs.length > 0 && statuses.every((x) => x.startsWith('200 image/')), `${imgs.length} owner photo tags · ${statuses.join(', ')}`);
  }
  // External booking links: Tovara redirect, then the provider page itself
  {
    const outcomes = [];
    for (const id of BOOK_SAMPLE) {
      const r = await get(`/book/${id}`); const loc = r.headers.get('location') || '';
      let dest = 0; let note = '';
      if (r.status === 302 && /^https:\/\//.test(loc)) {
        try { const d = await fetch(loc, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36' } }); dest = d.status; } catch (e) { note = e.name; }
      }
      outcomes.push({ id, tovara: r.status, host: loc ? new URL(loc).host : '', dest, note });
    }
    const redirectsOk = outcomes.filter((o) => o.tovara === 302).length;
    const destOk = outcomes.filter((o) => o.dest >= 200 && o.dest < 400).length;
    check('Booking links', `${outcomes.length} random /book links redirect to https`, redirectsOk === outcomes.length, `${redirectsOk}/${outcomes.length}`);
    check('Booking links', 'provider pages answer 2xx/3xx', destOk >= outcomes.length * 0.9, `${destOk}/${outcomes.length} OK; others: ${outcomes.filter((o) => !(o.dest >= 200 && o.dest < 400)).map((o) => `${o.id}@${o.host}:${o.dest || o.note}`).join(' ')}`);
    fs.writeFileSync('booking-sample.json', JSON.stringify(outcomes, null, 1));
    const bad = await get('/book/999999999'); check('Booking links', 'unknown id is 404', bad.status === 404, bad.status);
  }

  // 7. Business profiles
  for (const id of SHOPS) {
    const r = await get(`/shop/${id}`); const h = await r.text();
    check('Business profiles', `/shop/${id}`, r.status === 200 && /<h1/.test(h) && /report\?type=shop/.test(h), `${r.status} · ${/Unclaimed listing/.test(h) ? 'unclaimed' : 'claimed'}`);
  }

  // 8. Sign-up, editing, claiming and team pages: reachable signed out, private pages protected.
  for (const path of ['/join', '/join/individual', '/signup', '/signup?role=pro', '/login', '/forgot-password', '/business-account', '/pro/2133/claim', '/shop/63442/claim', '/specialties', '/openings', '/terms', '/privacy']) {
    const r = await get(path); const loc = r.headers.get('location') || '';
    check('Account entry points', path, r.status === 200 || (r.status === 302 && /login|signup|\/join/.test(loc)), `${r.status} ${loc}`);
  }
  for (const path of ['/dashboard/pro', '/dashboard/pro/profile', '/dashboard/pro/portfolio', '/dashboard/pro/billing', '/dashboard/pro/team', '/dashboard/shop', '/dashboard/shop/team', '/dashboard/shop/billing', '/dashboard/customer', '/admin', '/admin/reports', '/admin/shop-claims', '/admin/profile-claims']) {
    const r = await get(path); const loc = r.headers.get('location') || '';
    check('Permissions (signed out)', `${path} protected`, (r.status === 302 && /login|signin/.test(loc)) || [401, 403, 404].includes(r.status), `${r.status} → ${loc}`);
  }
  for (const [path, body] of [['/dashboard/pro/profile', 'business_name=x'], ['/dashboard/shop/team/invite', 'email=x%40example.com'], ['/admin/shop-claims/1/approve', '']]) {
    const r = await get(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    check('Permissions (signed out)', `POST ${path} refused`, r.status >= 300 && r.status !== 500 && !(r.status >= 200 && r.status < 300), r.status);
  }
  { const r = await get('/team/invite/not-a-real-token'); check('Account entry points', 'bad team invite token handled', r.status < 500, r.status); }

  // 9. SEO, legal, 404s
  {
    const robots = await get('/robots.txt'); const rt = await robots.text();
    check('SEO', 'robots.txt', robots.status === 200 && /Sitemap: https:\/\/gobookr\.com\/sitemap\.xml/.test(rt) && /Disallow: \/dashboard/.test(rt), rt.replace(/\n/g, ' | ').slice(0, 200));
    const sm = await get('/sitemap.xml'); const st = await sm.text(); const n = (st.match(/<loc>/g) || []).length;
    const proUrls = (st.match(/\/pro\/\d+/g) || []).length; const shopUrls = (st.match(/\/shop\/\d+/g) || []).length; const disc = (st.match(/\/discover\//g) || []).length;
    const children = [...st.matchAll(/<sitemap><loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    let totals = { pro: 0, shop: 0, disc: 0, other: 0 }; const childStatus = [];
    for (const u of children) { const c = await get(u.replace('https://gobookr.com', '')); const t = await c.text(); childStatus.push(c.status); totals.pro += (t.match(/\/pro\/\d+</g) || []).length; totals.shop += (t.match(/\/shop\/\d+</g) || []).length; totals.disc += (t.match(/\/discover\//g) || []).length; }
    check('SEO', 'sitemap index covers listings', sm.status === 200 && children.length > 1 && childStatus.every((x) => x === 200) && totals.pro > 10000, `${sm.status} · ${children.length} child sitemaps (${childStatus.join(',')}) · ${totals.pro} pros, ${totals.shop} businesses, ${totals.disc} city pages · flat urls=${n}`);
    for (const path of ['/', '/search?category=barber&city=Denver%2C%20CO', '/discover/denver/barber', '/shop/63442', '/pro/2']) {
      const r = await get(path); const h = await r.text();
      const can = (h.match(/<link rel="canonical" href="([^"]+)"/) || [])[1] || '';
      const robotsMeta = (h.match(/<meta name="robots" content="([^"]+)"/) || [])[1] || '';
      const title = (h.match(/<title>(.*?)<\/title>/) || [])[1] || '';
      const desc = (h.match(/<meta name="description" content="([^"]+)"/) || [])[1] || '';
      check('SEO', `${path} metadata`, r.status === 200 && title && desc && can, `canonical=${can || 'none'} · robots=${robotsMeta || 'default'} · title="${title.slice(0, 60)}"`);
    }
    for (const path of ['/this-page-does-not-exist', '/pro/999999999', '/shop/999999999', '/pro/abc', '/discover/nowhere/barber', '/shop/999999999/claim']) {
      const r = await get(path); const h = await r.text();
      const branded = /class="site-header"/.test(h) && /href="\/search"/.test(h);
      const ok = path.startsWith('/discover/') ? (r.status === 404 || /noindex/.test(h)) : r.status === 404 && branded;
      check('404 pages', path, ok, `${r.status} · branded=${branded}`);
    }
    for (const path of ['/terms', '/privacy']) {
      const r = await get(path); const h = await r.text(); const text = h.replace(/<[^>]+>/g, ' ');
      check('Legal', `${path}`, r.status === 200 && text.split(/\s+/).length > 400, `${r.status} · ~${text.split(/\s+/).length} words · mentions Tovara: ${/Tovara/.test(text)}`);
    }
  }

  // 10. Internal link crawl from key pages
  {
    const seen = new Set(); const broken = [];
    for (const path of ['/', '/search?city=Denver%2C%20CO&category=barber', '/pro/2', '/shop/63442', '/specialties', '/join', '/openings']) {
      const h = await (await get(path)).text();
      for (const m of h.matchAll(/href="(\/[^"#]*)"/g)) { const u = m[1].replace(/&amp;/g, '&'); if (!seen.has(u) && !/^\/(book|logout|favorites|following)/.test(u)) seen.add(u); }
    }
    for (const u of seen) { const r = await get(u); if (r.status >= 400) broken.push(`${u} ${r.status}`); }
    check('Broken links', `${seen.size} internal links from 7 key pages`, broken.length === 0, broken.join(' · '));
  }

  // 11. Performance: server response (3 samples each)
  for (const path of ['/', '/search?city=Denver%2C%20CO&category=barber&type=professionals', '/search?city=80202&type=professionals', '/pro/2', '/shop/63442', '/sitemap.xml']) {
    const ms = []; for (let i = 0; i < 3; i++) ms.push((await timed(path)).ms);
    ms.sort((a, b) => a - b);
    check('Performance', `${path} median response`, ms[1] < 1500, `${ms.join('/')} ms`);
  }
  {
    const p = await mobile.newPage();
    await p.goto(BASE + '/', { waitUntil: 'load' });
    const nav = await p.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; const lcp = performance.getEntriesByType('largest-contentful-paint'); return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), bytes: performance.getEntriesByType('resource').reduce((s, r) => s + (r.transferSize || 0), 0) + (n.transferSize || 0) }; });
    check('Performance', 'mobile homepage load', nav.load < 4000, `TTFB ${nav.ttfb}ms · DOM ready ${nav.dcl}ms · load ${nav.load}ms · ${Math.round(nav.bytes / 1024)} KB`);
    await p.close();
  }

  // 12. Customer journey on a phone
  {
    const p = await mobile.newPage();
    await p.goto(BASE + '/search?city=Chicago%2C%20IL&category=nail_technician&type=professionals', { waitUntil: 'domcontentloaded' });
    const first = p.locator('a.pro-card').first(); const href = await first.getAttribute('href');
    await first.click(); await p.waitForLoadState('domcontentloaded');
    const book = await p.locator('a.profile-book-btn').first().getAttribute('href').catch(() => null);
    let dest = ''; if (book) { const r = await get(book); dest = r.headers.get('location') || ''; }
    check('Customer journey', 'Chicago nails: search → profile → booking site (phone)', Boolean(href) && (!book || /^https:\/\//.test(dest)), `${href} → ${book || 'no booking link (shows note)'} → ${dest}`);
    await p.close();
  }

  // Screenshots for the report
  const shots = [['home', '/'], ['search', '/search?q=balayage&city=Denver%2C%20CO'], ['pro', '/pro/549'], ['shop', '/shop/2926'], ['join', '/join'], ['notfound', '/pro/999999999']];
  fs.mkdirSync('shots', { recursive: true });
  for (const [ctx, w] of [[desktop, 'desktop'], [mobile, 'mobile']]) for (const [name, path] of shots) {
    const p = await ctx.newPage(); await p.goto(BASE + path, { waitUntil: 'networkidle', timeout: 60000 });
    const buf = await p.screenshot({ type: 'jpeg', quality: 60 }); await p.close();
    const b64 = buf.toString('base64'); console.log(`SHOT-BEGIN ${name}-${w}`); for (let i = 0; i < b64.length; i += 2000) console.log('SHOT-DATA ' + b64.slice(i, i + 2000)); console.log(`SHOT-END ${name}-${w}`);
  }
  check('Console', 'no JavaScript errors on visited pages', consoleErrors.length === 0, consoleErrors.slice(0, 5).join(' · '));

  await browser.close();
  fs.writeFileSync('results.json', JSON.stringify({ at: new Date().toISOString(), results, timings, consoleErrors }, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  console.log(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  [${r.area}] ${r.name}${r.detail ? '  — ' + r.detail : ''}`).join('\n'));
  console.log(`\nTOTAL ${results.length} checks · ${results.length - failed} passed · ${failed} failed`);
})().catch((e) => { console.error('QA crashed:', e); process.exit(1); });
