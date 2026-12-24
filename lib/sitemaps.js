'use strict';
// robots.txt and the XML sitemaps. Sitemaps list only pages that are indexable (see lib/seo-local.js) and are cached
// at the edge for a day, so crawlers re-reading them do not reach Supabase.
const db = require('../db');
const { siteUrl } = require('./site-url');
const seo = require('./seo-local');

const PAGE = 5000;
const CACHE = 'public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800';
const NS = 'xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"';

function robotsTxt(env = process.env) {
  // Preview deployments must never be indexed.
  if (env.VERCEL_ENV && env.VERCEL_ENV !== 'production') return 'User-agent: *\nDisallow: /\n';
  return ['User-agent: *', 'Allow: /', 'Disallow: /dashboard/', 'Disallow: /admin', 'Disallow: /login', 'Disallow: /signup', 'Disallow: /book/', 'Disallow: /shop/*/book', 'Disallow: /report', '', 'Sitemap: ' + siteUrl('/sitemap.xml'), ''].join('\n');
}

const count = (sql) => Number(db.prepare(sql).get().n) || 0;
const proFrom = () => `FROM pro_profiles p LEFT JOIN subscriptions rs ON rs.pro_id = p.id WHERE ${seo.proIndexableSql()}`;
const shopFrom = () => `FROM shops s WHERE ${seo.shopIndexableSql()}`;

function placeUrls() {
  const places = seo.allPlaces();
  const known = new Map(places.map((p) => [p.state + '|' + p.slug, p]));
  const urls = [...new Set(places.map((p) => p.state))].sort().map((state) => ({ loc: seo.paths.state(state) }));
  for (const place of places) { urls.push({ loc: seo.paths.city(place) }); for (const trade of place.trades) urls.push({ loc: seo.paths.page(place, trade.slug) }); }
  for (const row of seo.allSpecialties()) { const place = known.get(row.state + '|' + row.city_slug); if (place) urls.push({ loc: seo.paths.page(place, row.slug) }); }
  return urls;
}

const KINDS = {
  core: () => ['/', '/discover', '/specialties', '/join', '/terms', '/privacy'].map((loc) => ({ loc })),
  places: (page) => placeUrls().slice((page - 1) * PAGE, page * PAGE),
  pros: (page) => db.prepare(`SELECT p.id ${proFrom()} ORDER BY p.id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).all().map((r) => ({ loc: '/pro/' + r.id })),
  shops: (page) => db.prepare(`SELECT s.id, TO_CHAR(s.updated_at, 'YYYY-MM-DD') AS lastmod ${shopFrom()} ORDER BY s.id LIMIT ${PAGE} OFFSET ${(page - 1) * PAGE}`).all().map((r) => ({ loc: '/shop/' + r.id, lastmod: r.lastmod })),
};

function indexFiles() {
  const pages = (kind, n) => Array.from({ length: Math.ceil(n / PAGE) }, (_, i) => `/sitemap-${kind}-${i + 1}.xml`);
  return ['/sitemap-core-1.xml', ...pages('places', placeUrls().length), ...pages('pros', count(`SELECT COUNT(*) AS n ${proFrom()}`)), ...pages('shops', count(`SELECT COUNT(*) AS n ${shopFrom()}`))];
}

const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;');
function urlset(urls) { return `<?xml version="1.0" encoding="UTF-8"?><urlset ${NS}>${urls.map((u) => `<url><loc>${esc(siteUrl(u.loc))}</loc>${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}</url>`).join('')}</urlset>`; }
function sitemapIndex(files) { return `<?xml version="1.0" encoding="UTF-8"?><sitemapindex ${NS}>${files.map((f) => `<sitemap><loc>${esc(siteUrl(f))}</loc></sitemap>`).join('')}</sitemapindex>`; }

// Returns true when the request was a robots or sitemap request and has been answered.
function handle(req, res, pathname) {
  if (pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }); res.end(robotsTxt()); return true; }
  const match = /^\/sitemap(?:-(core|places|pros|shops)-(\d{1,4}))?\.xml$/.exec(pathname);
  if (!match) return false;
  try {
    const page = Math.max(1, Number(match[2]) || 1);
    const urls = match[1] ? KINDS[match[1]](page) : null;
    if (urls && (!urls.length || (match[1] === 'core' && page > 1))) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return true; }
    const xml = urls ? urlset(urls) : sitemapIndex(indexFiles());
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': CACHE }); res.end(xml);
  } catch (err) {
    // A 503 tells crawlers to retry; a 404 would tell them the sitemap is gone.
    console.error('Sitemap error', err);
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Retry-After': '600', 'Cache-Control': 'no-store' }); res.end('Temporarily unavailable');
  }
  return true;
}

module.exports = { handle, indexFiles, placeUrls, robotsTxt, urlset, sitemapIndex, KINDS, PAGE };
