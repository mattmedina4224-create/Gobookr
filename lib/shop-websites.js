'use strict';
// A shop page links only to the business's own website.
//  * Directories, aggregators and social networks are never the business's website.
//  * Booking / site-builder platforms are, but only as the business's own page there (a subdomain such as
//    shop.square.site or a path such as vagaro.com/shopname), never the platform's bare homepage.
const DIRECTORIES = [
  'facebook.com', 'instagram.com', 'tiktok.com', 'twitter.com', 'x.com', 'youtube.com', 'linkedin.com', 'pinterest.com', 'threads.net',
  'yelp.com', 'google.com', 'goo.gl', 'g.page', 'mapquest.com', 'yellowpages.com', 'bbb.org', 'tripadvisor.com', 'nextdoor.com',
  'map.contact', 'muse.ai', 'manta.com', 'chamberofcommerce.com', 'birdeye.com', 'superpages.com', 'citysearch.com', 'foursquare.com', 'nailsalonfinder.com',
];
const PLATFORMS = [
  'vagaro.com', 'booksy.com', 'squareup.com', 'square.site', 'glossgenius.com', 'getsquire.com', 'joinblvd.com', 'mangomint.com', 'zenoti.com',
  'booker.com', 'schedulicity.com', 'styleseat.com', 'fresha.com', 'acuityscheduling.com', 'setmore.com', 'linktr.ee', 'wixsite.com', 'godaddysites.com',
];
const NOT_OFFICIAL = DIRECTORIES; // kept for callers that list blocked domains
const on = (host, list) => list.find((d) => host === d || host.endsWith('.' + d));
function officialWebsite(value) {
  try {
    const u = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (on(host, DIRECTORIES)) return '';
    const platform = on(host, PLATFORMS);
    if (platform && host === platform && u.pathname.replace(/\/+$/, '') === '') return ''; // bare platform homepage
    return u.toString();
  } catch { return ''; }
}

// Imported links go stale: an expired domain is resold, and the address in a public record then opens a parking page,
// a gambling site or an unrelated company. Nobody at the business checked these links, so an imported listing shows one
// only when the address plausibly belongs to that business. The stored value is never changed; a claimed page's website
// comes from its owner and does not go through this check.
const PARKED = ['expireddomains.com', 'hugedomains.com', 'brandbucket.com', 'afternic.com', 'sedo.com', 'dan.com', 'buydomains.com', 'dynadot.com', 'domainmarket.com', 'web.archive.org', 'kubiti.org'];
const UNSAFE = /togel|sbobet|casino|poker|gacor|judi|pragmatic|slot(?!attoo)|toto\d|\dd\w*qq|\dd\d|bet\d{2,}|teens|porn|xxx/;
const TRADE = /nail|hair|salon|spa|barber|lash|brow|beaut|tatt|\bink|massage|cuts?\b|skin|styl|wax|tan(?:s|ning)|glam|esthet|wellness|locks|braid|groom|shear|razor|fades?|clips|tress|coiff/;
const GENERIC = new Set('nails nail salon salons hair spa spas and the for barber barbers barbershop shop studio studios beauty lash lashes brow brows massage tattoo tattoos skin care cuts cut style styles tan body day llc inc'.split(' '));
const words = (value) => String(value || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').match(/[a-z0-9]+/g) || [];
function websiteForListing(name, value) {
  const official = officialWebsite(value);
  if (!official) return '';
  const u = new URL(official);
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  if (on(host, PARKED) || /suspendedpage|cgi-sys/.test(u.pathname)) return '';
  if (on(host, PLATFORMS)) return official;
  const address = (host + u.pathname).toLowerCase().replace(/[^a-z0-9]/g, '');
  const all = words(name);
  const own = all.filter((w) => !GENERIC.has(w));
  const joined = all.join('');
  const initials = all.map((w) => w[0]).join('');
  if (own.some((w) => w.length >= 4 && address.includes(w)) || (joined.length >= 5 && address.includes(joined.slice(0, 8)))) return official;
  if (UNSAFE.test(host)) return '';
  if (own.some((w) => w.length === 3 && address.includes(w)) || (initials.length >= 3 && host.replace(/[^a-z0-9]/g, '').startsWith(initials))) return official;
  return TRADE.test(host) ? official : '';
}
// A checked link that forwards somewhere else is kept only when it stays on the same site or lands on the business's own page at a booking platform.
function websiteAfterRedirect(from, to) {
  const start = officialWebsite(from); const end = officialWebsite(to || from);
  if (!start || !end) return '';
  const site = (v) => new URL(v).hostname.toLowerCase().split('.').slice(-2).join('.');
  return site(start) === site(end) || on(new URL(end).hostname.toLowerCase().replace(/^www\./, ''), PLATFORMS) ? end : '';
}
module.exports = { officialWebsite, websiteForListing, websiteAfterRedirect, NOT_OFFICIAL, DIRECTORIES, PLATFORMS };
