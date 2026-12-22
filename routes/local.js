'use strict';
// Local landing pages: /discover, /discover/co, /discover/co/denver, /discover/co/denver/barbers (or /facials).
// A page renders only when lib/seo-local.js says it has enough real listings; anything thinner goes to the city page
// or to search, which is never indexed. Older /discover/denver/barber links redirect permanently.
const db = require('../db');
const { layout } = require('../lib/layout');
const { send } = require('../lib/http');
const { escapeHtml: e } = require('../lib/util');
const { sendNotFound } = require('../lib/not-found');
const { hydratePros } = require('../lib/pro-listing-data');
const { favoriteIds } = require('../lib/favorites');
const { PRO_COLUMNS, SHOP_COLUMNS } = require('../lib/search-engine');
const { cityCenter, statesForCity, milesBetween } = require('../lib/geo-search');
const { siteUrl } = require('../lib/site-url');
const seo = require('../lib/seo-local');

const nf = new Intl.NumberFormat('en-US');
const plural = (n, one, many) => `${nf.format(n)} ${n === 1 ? one : many}`;

function moved(res, location, status = 301) {
  res.writeHead(status, { Location: location, 'Cache-Control': status === 301 ? 'public, max-age=3600' : 'no-store' });
  res.end();
}

function breadcrumbs(items) {
  const html = `<nav class="tv-crumbs" aria-label="Breadcrumb"><ol>${items.map((item, i) => `<li>${i < items.length - 1 ? `<a href="${e(item.path)}">${e(item.name)}</a>` : `<span aria-current="page">${e(item.name)}</span>`}</li>`).join('')}</ol></nav>`;
  return { html, data: breadcrumbData(items) };
}
function breadcrumbData(items) {
  return { '@type': 'BreadcrumbList', itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: i + 1, name: item.name, item: siteUrl(item.path) })) };
}
function pageData(items, { title, description, path, crumbs, offset = 0 }) {
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', '@id': siteUrl(path), url: siteUrl(path), name: title, description, isPartOf: { '@type': 'WebSite', name: 'Tovara', url: siteUrl('/') },
      mainEntity: { '@type': 'ItemList', numberOfItems: items.length, itemListElement: items.map((item, i) => ({ '@type': 'ListItem', position: offset + i + 1, name: item.name, url: siteUrl(item.path) })) } },
    crumbs.data,
  ] };
}
const linkBlock = (heading, links) => (links.length ? `<nav class="seo-related" aria-label="${e(heading)}"><h2>${e(heading)}</h2><div class="category-pills">${links.map((l) => `<a href="${e(l.path)}">${e(l.name)}</a>`).join('')}</div></nav>` : '');

// Qualifying cities closest to this one, so Denver links to Lakewood and Aurora rather than to Durango.
function nearbyPlaces(place, limit = 10, miles = 60) {
  const center = cityCenter(place.city, place.state);
  if (!center) return [];
  return seo.statePlaces(place.state).filter((p) => p.slug !== place.slug).map((p) => {
    const c = cityCenter(p.city, p.state);
    return c ? { ...p, miles: milesBetween(center.latitude, center.longitude, c.latitude, c.longitude) } : null;
  }).filter((p) => p && p.miles <= miles).sort((a, b) => a.miles - b.miles).slice(0, limit);
}

// Cards for a mixed page of professionals and businesses, bulk-loaded and put back in ranked order.
function loadCards(rows, ctx, cards) {
  const ids = (kind) => rows.filter((r) => r.kind === kind).map((r) => r.id);
  const marks = (list) => list.map(() => '?').join(',');
  const proIds = ids('pro'); const shopIds = ids('shop');
  const pros = proIds.length ? hydratePros(db.prepare(`SELECT ${PRO_COLUMNS} FROM pro_profiles WHERE id IN (${marks(proIds)})`).all(...proIds)) : [];
  const shops = shopIds.length ? db.prepare(`SELECT ${SHOP_COLUMNS}, shops.street_address FROM shops WHERE id IN (${marks(shopIds)})`).all(...shopIds) : [];
  if (shops.length) {
    const cats = db.prepare(`SELECT shop_id, category FROM shop_categories WHERE shop_id IN (${marks(shopIds)}) ORDER BY category`).all(...shopIds);
    for (const shop of shops) shop.categories = cats.filter((c) => Number(c.shop_id) === Number(shop.id)).map((c) => c.category);
  }
  const saved = favoriteIds(ctx, pros);
  const html = new Map([...pros.map((p) => ['pro' + p.id, cards.proCard(p, ctx, saved)]), ...shops.map((s) => ['shop' + s.id, cards.businessCard(s)])]);
  return rows.map((r) => html.get(r.kind + r.id) || '').join('');
}

function pager(place, slug, page, pages) {
  if (pages < 2) return '';
  const link = (n, label, rel) => `<a class="btn secondary" rel="${rel}" href="${e(slug ? seo.paths.page(place, slug, n) : seo.paths.city(place) + (n > 1 ? '?page=' + n : ''))}">${label}</a>`;
  return `<nav class="tv-pager" aria-label="Pages">${page > 1 ? link(page - 1, 'Previous', 'prev') : ''}<span>Page ${page} of ${pages}</span>${page < pages ? link(page + 1, 'Next', 'next') : ''}</nav>`;
}

// "115 places to book or visit: 90 barbers and 25 barbershops. 104 take bookings online." Facts only, from this page's data.
function facts(list, trade) {
  const shops = list.total - list.pros;
  const parts = [list.pros ? plural(list.pros, trade ? 'independent professional' : 'professional', trade ? trade.pros : 'professionals') : '', shops ? plural(shops, 'business', trade ? trade.shops : 'businesses') : ''].filter(Boolean).join(' and ');
  const booking = list.bookable ? ` ${list.bookable === list.total ? 'All of them link' : plural(list.bookable, 'links', 'link')} to an online booking page.` : '';
  return { parts, booking };
}

module.exports = function registerLocal(router, cards) {
  function render(ctx, { title, description, path, robots = '', items, crumbs, offset, body }) {
    send(ctx.res, layout({ title, description, canonical: siteUrl(path), robots, structuredData: pageData(items, { title, description, path, crumbs, offset }), currentUser: ctx.currentUser, session: ctx.session, body }));
  }

  router.get('/discover', async (ctx) => {
    const states = seo.stateSummaries(); const colorado = seo.statePlaces('CO');
    const crumbs = breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Cities', path: '/discover' }]);
    const items = states.map((s) => ({ name: s.name, path: seo.paths.state(s.state) }));
    const total = states.reduce((n, s) => n + s.total, 0);
    const description = `Browse ${nf.format(total)} barbers, salons, nail techs, lash artists and more by city, in ${states.length} states. Book directly with local professionals on Tovara.`;
    render(ctx, { title: 'Local beauty and grooming pros by city', description, path: '/discover', robots: states.length ? '' : 'noindex,follow', items, crumbs,
      body: `<section class="section container search-results-page">${crumbs.html}<h1>Find local pros by city</h1><p>Every city here has several real professionals or businesses you can book, call or visit.</p>
        ${linkBlock('Colorado', colorado.slice(0, 24).map((p) => ({ name: p.city, path: seo.paths.city(p) })))}
        ${linkBlock('All states', items)}</section>` });
  });

  router.get('/discover/:state', async (ctx) => {
    const raw = String(ctx.params.state || ''); const state = raw.toUpperCase();
    if (!seo.STATES[state]) return sendNotFound(ctx);
    if (raw !== raw.toLowerCase()) return moved(ctx.res, seo.paths.state(state));
    const places = seo.statePlaces(state); if (!places.length) return moved(ctx.res, '/search?city=' + encodeURIComponent(seo.STATES[state]), 302);
    const name = seo.STATES[state];
    const crumbs = breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Cities', path: '/discover' }, { name, path: seo.paths.state(state) }]);
    const total = places.reduce((n, p) => n + p.total, 0);
    const description = `${plural(total, 'barber, salon or beauty pro', 'barbers, salons and beauty pros')} in ${plural(places.length, name + ' city', name + ' cities')}, including ${places.slice(0, 3).map((p) => p.city).join(', ')}. Compare and book on Tovara.`;
    const cities = places.map((p) => `<li><a href="${e(seo.paths.city(p))}">${e(p.city)}<span>${nf.format(p.total)}</span></a></li>`).join('');
    render(ctx, { title: `Barbers, salons and beauty pros in ${name}`, description, path: seo.paths.state(state), items: places.map((p) => ({ name: `${p.city}, ${state}`, path: seo.paths.city(p) })), crumbs,
      body: `<section class="section container search-results-page">${crumbs.html}<h1>Barbers, salons and beauty pros in ${e(name)}</h1><p>${plural(total, 'listing', 'listings')} across ${plural(places.length, 'city', 'cities')}.</p><ul class="gb-city-list tv-city-index">${cities}</ul></section>` });
  });

  async function cityPage(ctx, stateParam, citySlug, slug = '') {
    const state = stateParam.toUpperCase();
    const place = seo.placeBySlug(state, citySlug);
    const trade = slug ? seo.TRADE_BY_SLUG.get(slug) : null; const specialty = slug && !trade ? seo.SPECIALTY_BY_SLUG.get(slug) : null;
    if (slug && !trade && !specialty) return sendNotFound(ctx);
    // Too few listings for a page of its own: send people to live results, which are not indexed.
    const words = citySlug.split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
    const searchPath = '/search?' + new URLSearchParams({ ...(trade ? { category: trade.value } : specialty ? { q: specialty.noun } : {}), city: `${place ? place.city : words}, ${state}` });
    if (!place) return moved(ctx.res, searchPath, 302);
    const specialties = seo.citySpecialties(place);
    if ((trade && !place.trades.some((t) => t.slug === slug)) || (specialty && !specialties.some((s) => s.slug === slug))) return moved(ctx.res, searchPath, 302);

    const rawPage = ctx.query.page; const page = rawPage === undefined ? 1 : Number(rawPage);
    if (!Number.isInteger(page) || page < 1 || page > 200) return sendNotFound(ctx);
    if (rawPage !== undefined && page === 1) return moved(ctx.res, slug ? seo.paths.page(place, slug) : seo.paths.city(place));
    const list = seo.listingPage(place, { trade, specialty, page });
    if (!list.rows.length) return sendNotFound(ctx);

    const where = `${place.city}, ${state}`; const suffix = page > 1 ? ` – page ${page}` : '';
    const topic = trade ? trade.title : specialty ? specialty.title : 'Barbers, salons and beauty pros';
    const title = `${topic} in ${where}${suffix}`;
    const basePath = slug ? seo.paths.page(place, slug) : seo.paths.city(place);
    const path = basePath + (page > 1 ? '?page=' + page : '');
    const { parts, booking } = facts(list, trade);
    const description = (specialty ? `${parts} in ${where} whose name, services or profile mention ${specialty.noun}.` : `Compare ${parts} in ${where}.`) + `${booking} See where they work and book direct${page > 1 ? `. Page ${page} of ${list.pages}` : ''}.`;
    const crumbs = breadcrumbs([{ name: 'Home', path: '/' }, { name: 'Cities', path: '/discover' }, { name: seo.STATES[state], path: seo.paths.state(state) }, { name: place.city, path: seo.paths.city(place) }, ...(slug ? [{ name: topic, path: basePath }] : [])]);
    const near = nearbyPlaces(place);
    const nearLinks = trade
      ? near.filter((p) => p.trades.some((t) => t.slug === slug)).map((p) => ({ name: `${topic} in ${p.city}`, path: seo.paths.page(p, slug) }))
      : near.map((p) => ({ name: `${p.city}, ${p.state}`, path: seo.paths.city(p) }));
    const tradeLinks = place.trades.filter((t) => t.slug !== slug).map((t) => ({ name: `${t.title} (${nf.format(t.total)})`, path: seo.paths.page(place, t.slug) }));
    const specialtyLinks = specialties.filter((s) => s.slug !== slug && (!trade || s.trade === trade.value)).map((s) => ({ name: `${s.title} (${nf.format(s.total)})`, path: seo.paths.page(place, s.slug) }));
    const intro = specialty ? `${parts} in ${place.city} whose name, services or profile mention ${specialty.noun}. Confirm the service when you book.` : `${parts} in ${place.city} you can book, call or visit.${booking}`;
    const lead = slug ? '' : linkBlock(`Browse ${place.city} by service`, tradeLinks) + linkBlock(`Popular in ${place.city}`, specialtyLinks);
    render(ctx, { title, description, path, crumbs, offset: (page - 1) * seo.PAGE_SIZE, items: list.rows.map((r) => ({ name: r.name, path: `/${r.kind}/${r.id}` })),
      body: `<section class="section container search-results-page tv-local">${crumbs.html}<div class="results-toolbar"><div><h1>${e(topic)} in ${e(where)}${suffix}</h1><p>${e(intro)}</p></div><a class="btn secondary" href="${e(searchPath)}">Filter and search</a></div>
        ${lead}${lead ? `<h2 class="tv-local-sub">Listed in ${e(place.city)}</h2>` : ''}<div class="pro-grid">${loadCards(list.rows, ctx, cards)}</div>${pager(place, slug, page, list.pages)}
        ${slug ? linkBlock(`Specialties in ${place.city}`, specialtyLinks) + linkBlock(`More in ${place.city}`, tradeLinks) : ''}${linkBlock(trade ? `${topic} near ${place.city}` : `Near ${place.city}`, nearLinks)}</section>` });
  }

  router.get('/discover/:a/:b', async (ctx) => {
    const a = String(ctx.params.a || ''); const b = String(ctx.params.b || ''); const clean = seo.slugify(a);
    if (seo.STATES[a.toUpperCase()]) {
      const slug = seo.slugify(b); if (!slug) return sendNotFound(ctx);
      if (a !== a.toLowerCase() || b !== slug) return moved(ctx.res, `/discover/${a.toLowerCase()}/${slug}`);
      return cityPage(ctx, a, slug);
    }
    // Links published before states were part of the address: /discover/denver/barber.
    const trade = seo.TRADE_BY_VALUE.get(b); if (!trade || !clean) return sendNotFound(ctx);
    const states = [...new Set(statesForCity(clean.replace(/-/g, ' ')).map((c) => c.state))].filter((s) => seo.STATES[s]).slice(0, 40);
    const best = states.map((s) => seo.placeForCity(s, clean.replace(/-/g, ' '))).filter(Boolean).sort((x, y) => (y.state === 'CO') - (x.state === 'CO') || y.total - x.total)[0];
    if (best) return moved(ctx.res, best.trades.some((t) => t.value === b) ? seo.paths.page(best, trade.slug) : seo.paths.city(best));
    return moved(ctx.res, '/search?' + new URLSearchParams({ category: b, city: clean.replace(/-/g, ' ') }), 302);
  });

  router.get('/discover/:state/:city/:slug', async (ctx) => {
    const { state, city, slug } = ctx.params;
    if (!seo.STATES[String(state).toUpperCase()] || !seo.slugify(city) || !seo.slugify(slug)) return sendNotFound(ctx);
    const canonical = `/discover/${state.toLowerCase()}/${seo.slugify(city)}/${seo.TRADE_BY_VALUE.has(slug) ? seo.TRADE_BY_VALUE.get(slug).slug : seo.slugify(slug)}`;
    if (`/discover/${state}/${city}/${slug}` !== canonical) return moved(ctx.res, canonical);
    return cityPage(ctx, state, city, slug);
  });
};

// "More in Denver" links for professional and business pages. Every link points at a page that qualifies.
function localLinks({ state, city, categories }) {
  let place = null;
  try { place = seo.placeForCity(state, city); } catch (err) { console.error('Local links unavailable', err && err.message); }
  if (!place) return { html: '', crumbs: [] };
  const mine = place.trades.filter((t) => categories.includes(t.value)).slice(0, 3);
  const links = [...mine.map((t) => ({ name: `${t.title} in ${place.city}`, path: seo.paths.page(place, t.slug) })), { name: `All services in ${place.city}`, path: seo.paths.city(place) }, { name: `${seo.STATES[place.state]} cities`, path: seo.paths.state(place.state) }];
  const crumbs = [{ name: 'Home', path: '/' }, { name: seo.STATES[place.state], path: seo.paths.state(place.state) }, { name: place.city, path: seo.paths.city(place) }, ...(mine[0] ? [{ name: mine[0].title, path: seo.paths.page(place, mine[0].slug) }] : [])];
  return { html: `<div class="container">${linkBlock(`More in ${place.city}`, links)}</div>`, crumbs };
}
module.exports.localLinks = localLinks;
module.exports.breadcrumbData = breadcrumbData;
