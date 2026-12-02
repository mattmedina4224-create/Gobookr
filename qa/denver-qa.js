// Denver-area launch QA on gobookr.com. Read-only, except two deliberate analytics test events (one profile view,
// one booking click on PRO_ANALYTICS) made with a normal Chrome user agent so they can be found and verified.
const { chromium } = require('playwright');
const BASE = 'https://gobookr.com';
const CHROME_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const IPHONE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const PRO_ANALYTICS = Number(process.env.PRO_ANALYTICS || 1118);
const PRO_BOT = Number(process.env.PRO_BOT || 1122);
const results = [];
const check = (area, name, ok, detail = '') => results.push({ area, name, ok: Boolean(ok), detail: String(detail).slice(0, 400) });
const get = (path, opts = {}) => fetch(path.startsWith('http') ? path : BASE + path, { redirect: 'manual', ...opts });
const CITIES = ['Denver', 'Aurora', 'Lakewood', 'Littleton', 'Boulder', 'Westminster', 'Centennial', 'Castle Rock', 'Arvada', 'Thornton', 'Englewood', 'Highlands Ranch', 'Parker', 'Broomfield', 'Golden', 'Wheat Ridge'];
const CATS = ['barber', 'stylist', 'nail_technician', 'eyelash_technician', 'colorist', 'waxing_specialist', 'eyebrow_technician', 'massage_therapist', 'tattoo_artist', 'esthetician'];
const ZIPS = ['80202', '80205', '80206', '80210', '80211', '80218', '80220', '80123', '80014', '80120', '80226', '80301'];

function shot(page, name) { return page.screenshot({ type: 'jpeg', quality: 60 }).then((buf) => { const b = buf.toString('base64'); console.log(`SHOT-BEGIN ${name}`); for (let i = 0; i < b.length; i += 2000) console.log('SHOT-DATA ' + b.slice(i, i + 2000)); console.log(`SHOT-END ${name}`); }); }

(async () => {
  const browser = await chromium.launch();
  const desktop = await browser.newContext({ viewport: { width: 1366, height: 900 } });
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const jsErrors = [];
  for (const ctx of [desktop, mobile]) ctx.on('page', (p) => p.on('pageerror', (e) => jsErrors.push(`${p.url()} ${e.message}`)));
  // Never leave Tovara during tests: external booking sites are recorded, not loaded.
  for (const ctx of [desktop, mobile]) await ctx.route((url) => !url.href.startsWith(BASE), (route) => route.abort());

  // 1. Phone journey: homepage → tap service tile → results → profile → Book
  for (const [ctx, label] of [[mobile, 'phone'], [desktop, 'desktop']]) {
    const p = await ctx.newPage();
    await p.goto(BASE + '/', { waitUntil: 'networkidle' });
    const overflow0 = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await p.fill('#home-city', 'Denver, CO');
    await p.fill('#home-q', 'barber');
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), p.click('.gb-search-submit')]);
    const h1 = (await p.textContent('h1')) || ''; const cards = await p.locator('a.pro-card').count();
    const overflow1 = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    await shot(p, `journey-results-${label}`);
    check('Journey', `${label}: homepage search "barber" + Denver`, /Denver/.test(h1) && cards > 5 && overflow0 <= 1 && overflow1 <= 1, `"${h1}" · ${cards} cards · overflow ${overflow0}/${overflow1}px`);
    const first = p.locator('a.pro-card').first(); const href = await first.getAttribute('href');
    await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), first.click()]);
    const name = (await p.textContent('h1')) || '';
    const book = p.locator(label === 'phone' ? '.profile-mobile-actions a.btn' : 'a.profile-book-btn').first();
    const bookVisible = await book.isVisible().catch(() => false);
    const bookHref = bookVisible ? await book.getAttribute('href') : null;
    let dest = ''; if (bookHref) { const r = await get(bookHref, { headers: { 'user-agent': 'node-qa' } }); dest = r.headers.get('location') || String(r.status); }
    await shot(p, `journey-profile-${label}`);
    check('Journey', `${label}: open profile and find Book`, /^\/pro\/\d+/.test(href) && name && (bookHref ? /^https:\/\//.test(dest) : await p.locator('text=Online booking').count() > 0), `${href} "${name.trim()}" → ${bookHref || 'no booking link'} → ${dest.slice(0, 90)}`);
    // Category tile path
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    const tile = p.locator('.gb-cat-rail a.gb-cat[data-category="nail_technician"]');
    await tile.scrollIntoViewIfNeeded(); await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), tile.click()]);
    check('Journey', `${label}: Nail Technicians tile opens results`, /category=nail_technician/.test(p.url()) && (await p.locator('h1').count()) === 1, p.url().replace(BASE, ''));
    if (label === 'phone') {
      await p.goto(BASE + '/search?city=Denver%2C%20CO&category=stylist&type=professionals', { waitUntil: 'domcontentloaded' });
      const toggle = p.locator('.mobile-menu-toggle'); await toggle.click(); await p.waitForTimeout(300);
      const links = await p.locator('#site-navigation a:visible').allTextContents();
      await shot(p, 'menu-phone');
      check('Journey', 'phone: menu opens on results page', links.length >= 5, links.map((t) => t.trim()).join(' | '));
      await p.keyboard.press('Escape');
      const sel = p.locator('.distance-control select');
      if (await sel.count()) { await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), sel.selectOption({ label: '15 mi' })]); check('Journey', 'phone: distance filter applies', /radius=15/.test(p.url()), p.url().replace(BASE, '')); }
      const tab = p.locator('.result-type-tabs a:has-text("Businesses")'); await Promise.all([p.waitForNavigation({ waitUntil: 'domcontentloaded' }), tab.click()]);
      check('Journey', 'phone: Businesses tab', /type=businesses/.test(p.url()) && (await p.locator('a[href^="/shop/"]').count()) > 0, `${await p.locator('a[href^="/shop/"]').count()} business links`);
    }
    await p.close();
  }

  for (const [ctx, label] of [[mobile, 'phone'], [desktop, 'desktop']]) { const p = await ctx.newPage(); await p.goto(BASE + '/search?city=Lakewood%2C%20CO&category=barber&type=professionals', { waitUntil: 'networkidle' }); await shot(p, `lakewood-${label}`); await p.close(); }
  // 2. Denver-area city × category searches (server responses), and every profile linked from page 1 opens.
  const profileIds = new Set(); let searchCount = 0;
  for (const city of CITIES) for (const cat of CATS.slice(0, city === 'Denver' ? CATS.length : 4)) {
    const r = await get(`/search?city=${encodeURIComponent(city + ', CO')}&category=${cat}&type=professionals`); const h = await r.text(); searchCount++;
    const ids = [...h.matchAll(/href="\/pro\/(\d+)"/g)].map((m) => Number(m[1]));
    const listed = (h.match(/<p>([^<]*listed in[^<]*|\d+ results?[^<]*)<\/p>/) || [])[1] || '';
    const wrongState = [...h.matchAll(/<span>([^<]+), ([A-Z]{2})<\/span>/g)].filter((m) => m[2] !== 'CO').length;
    ids.forEach((id) => profileIds.add(id));
    const ok = r.status === 200 && wrongState === 0 && ids.length === new Set(ids).size;
    check('Denver search', `${city} · ${cat}`, ok && (ids.length > 0 || cat !== 'barber' && cat !== 'stylist'), `${r.status} · ${ids.length} profiles · ${listed.replace(/<[^>]+>/g, '')}`);
  }
  for (const zip of ZIPS) {
    const r = await get(`/search?city=${zip}&type=professionals`); const h = await r.text();
    const ids = [...h.matchAll(/href="\/pro\/(\d+)"/g)].map((m) => Number(m[1])); ids.forEach((id) => profileIds.add(id));
    const h1 = (h.match(/<h1>(.*?)<\/h1>/) || [])[1] || '';
    check('Denver ZIP', zip, r.status === 200 && ids.length > 0, `"${h1}" · ${ids.length} profiles`);
  }
  // Profiles found in those searches
  const bad = []; let opened = 0; const bookTargets = [];
  for (const id of profileIds) {
    const r = await get(`/pro/${id}`, { headers: { 'user-agent': 'node-qa' } }); opened++;
    if (r.status !== 200) { bad.push(`${id}:${r.status}`); continue; }
    const h = await r.text();
    if (/href="\/book\/\d+"/.test(h)) bookTargets.push(id);
    if (!/<h1>[^<]+<\/h1>/.test(h) || !/report\?type=pro/.test(h)) bad.push(`${id}:content`);
  }
  check('Denver profiles', `${opened} profiles linked from Denver-area searches open`, bad.length === 0, `${bookTargets.length} have a Book button · problems: ${bad.slice(0, 20).join(' ') || 'none'}`);

  // 3. Booking links: every Denver-area profile with a Book button, through Tovara's redirect to the provider.
  const outcomes = [];
  const byHostQueue = {};
  for (const id of bookTargets) {
    const r = await get(`/book/${id}`, { headers: { 'user-agent': 'node-qa' } }); const loc = r.headers.get('location') || '';
    const o = { id, tovara: r.status, host: loc ? new URL(loc).host : '', dest: 0, note: '', url: loc }; outcomes.push(o);
    if (r.status === 302 && /^https:\/\//.test(loc)) (byHostQueue[o.host] = byHostQueue[o.host] || []).push(o);
  }
  const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
  await Promise.all(Object.entries(byHostQueue).map(async ([host, items]) => {
    for (const o of items) {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const d = await fetch(o.url, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'user-agent': CHROME_UA, accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' } });
          o.dest = d.status; const t = await d.text(); const title = ((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').trim();
          if (d.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
          if ([401, 403].includes(d.status)) o.note = 'blocks automated checks';
          else if (/not found|404|doesn.t exist|no longer available/i.test(title) || /\/(404|not-found)\b/i.test(d.url)) o.note = 'not found';
          break;
        } catch (e) { o.note = e.cause?.code || e.name; }
      }
      await sleep(/booksy/.test(host) ? 2500 : 500);
    }
  }));
  const okDest = outcomes.filter((o) => o.dest >= 200 && o.dest < 400 && !o.note);
  const blocked = outcomes.filter((o) => o.note === 'blocks automated checks');
  const byHost = {}; for (const o of outcomes) { const k = o.host.replace(/^www\./, ''); byHost[k] = byHost[k] || { n: 0, ok: 0 }; byHost[k].n++; if (o.dest >= 200 && o.dest < 400 && !o.note) byHost[k].ok++; }
  check('Booking links', `${outcomes.length} Denver-area Book buttons redirect to https`, outcomes.every((o) => o.tovara === 302 && /^https:/.test(o.url)), outcomes.filter((o) => o.tovara !== 302).map((o) => `${o.id}:${o.tovara}`).join(' '));
  check('Booking links', 'provider pages answer (excluding sites that block automated checks)', okDest.length >= (outcomes.length - blocked.length) * 0.97, `${okDest.length}/${outcomes.length - blocked.length} reachable OK, ${blocked.length} blocked automated checks · by host: ${Object.entries(byHost).map(([h, v]) => `${h} ${v.ok}/${v.n}`).join(', ')}`);
  console.log('BOOKING-FAILURES ' + JSON.stringify(outcomes.filter((o) => !(o.dest >= 200 && o.dest < 400 && !o.note)).map(({ id, dest, note, url }) => ({ id, dest, note, url }))));

  // 4. Denver businesses
  { const r = await get('/search?city=Denver%2C%20CO&type=businesses'); const h = await r.text(); const ids = [...new Set([...h.matchAll(/href="\/shop\/(\d+)"/g)].map((m) => m[1]))].slice(0, 12); let ok = 0; for (const id of ids) { const s = await get('/shop/' + id); if (s.status === 200) ok++; } check('Denver businesses', `${ids.length} Denver business pages from search`, ids.length > 0 && ok === ids.length, `${ok}/${ids.length} open`); }

  if (process.env.SKIP_ANALYTICS !== '1') {
  // 5. Analytics: one real-browser profile view + booking click (counted), and a headless one (must not count).
  {
    const human = await browser.newContext({ userAgent: CHROME_UA, viewport: { width: 1366, height: 900 } });
    await human.route((url) => !url.href.startsWith(BASE), (route) => route.abort());
    const p = await human.newPage(); const t0 = new Date().toISOString();
    await p.goto(`${BASE}/pro/${PRO_ANALYTICS}?source=qa-launch-test`, { waitUntil: 'domcontentloaded' });
    const bookHref = await p.locator('a.profile-book-btn').first().getAttribute('href');
    const resp = await p.request.get(BASE + bookHref, { maxRedirects: 0, headers: { 'user-agent': CHROME_UA } });
    console.log(`ANALYTICS-TEST human pro=${PRO_ANALYTICS} at=${t0} book=${bookHref} status=${resp.status()} location=${resp.headers().location}`);
    const bot = await browser.newContext(); const b = await bot.newPage(); const t1 = new Date().toISOString();
    await b.goto(`${BASE}/pro/${PRO_BOT}?source=qa-headless-test`, { waitUntil: 'domcontentloaded' });
    const bh = await b.locator('a.profile-book-btn').first().getAttribute('href').catch(() => null);
    if (bh) await b.request.get(BASE + bh, { maxRedirects: 0 });
    console.log(`ANALYTICS-TEST headless pro=${PRO_BOT} at=${t1} ua=${await b.evaluate(() => navigator.userAgent)}`);
    check('Analytics', 'test visits made (verify in database)', resp.status() === 302, `human pro ${PRO_ANALYTICS} at ${t0}; headless pro ${PRO_BOT} at ${t1}`);
    await human.close(); await bot.close();
  }
  }
  check('Console', 'no JavaScript errors', jsErrors.length === 0, jsErrors.slice(0, 4).join(' · '));
  await browser.close();
  console.log(results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  [${r.area}] ${r.name}${r.detail ? '  — ' + r.detail : ''}`).join('\n'));
  console.log(`\nTOTAL ${results.length} checks · ${results.filter((r) => r.ok).length} passed · ${results.filter((r) => !r.ok).length} failed · ${searchCount} searches`);
})().catch((e) => { console.error('QA crashed:', e); process.exit(1); });
