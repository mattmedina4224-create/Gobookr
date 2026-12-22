'use strict';
// The one public address search engines should index. Canonical tags, sitemaps, robots.txt and structured data all
// read it from here, so a future move to a Tovara domain is one environment variable (PUBLIC_SITE_ORIGIN) rather
// than a search-and-replace. See docs/seo/domain-migration.md before changing it.
const DEFAULT_ORIGIN = 'https://gobookr.com';

function siteOrigin(env = process.env) {
  const value = String(env.PUBLIC_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+$/i.test(value) ? value.toLowerCase() : DEFAULT_ORIGIN;
}
function siteUrl(path = '/') { return siteOrigin() + (String(path).startsWith('/') ? path : '/' + path); }

module.exports = { siteOrigin, siteUrl, DEFAULT_ORIGIN };
