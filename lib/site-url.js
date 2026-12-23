'use strict';
// The site's public address, in one place.
// - siteOrigin()/siteUrl(): the address search engines index and people share. Change it with PUBLIC_SITE_ORIGIN when the
//   move to a Tovara domain is approved. See docs/seo/domain-migration.md first.
// - appOrigin(): links inside emails and shared from the app. Production always uses the public address, whatever
//   APP_URL says; previews link to themselves. It never trusts the request's Host header, which a visitor controls.
// - aliasRedirect(): sends visitors on any other address of the live site to the same page on the public address.
const DEFAULT_ORIGIN = 'https://gobookr.com';
const CURRENT_HOSTS = ['gobookr.com', 'www.gobookr.com', 'gobookr.vercel.app'];

function siteOrigin(env = process.env) {
  const value = String(env.PUBLIC_SITE_ORIGIN || '').trim().replace(/\/+$/, '');
  return /^https:\/\/[a-z0-9.-]+$/i.test(value) ? value.toLowerCase() : DEFAULT_ORIGIN;
}
function siteUrl(path = '/') { return siteOrigin() + (String(path).startsWith('/') ? path : '/' + path); }

function appOrigin(env = process.env) {
  if (env.VERCEL_ENV === 'production') return siteOrigin(env);
  if (env.VERCEL_ENV === 'preview') {
    const host = String(env.VERCEL_BRANCH_URL || env.VERCEL_URL || '').trim();
    if (/^[a-z0-9.-]+$/i.test(host)) return 'https://' + host.toLowerCase();
  }
  const value = String(env.APP_URL || '').trim().replace(/\/+$/, '');
  return /^(?:https:\/\/[a-z0-9.-]+|http:\/\/localhost)(?::\d+)?$/i.test(value) ? value : siteOrigin(env);
}

// Page views only: form posts and the Stripe webhook are answered wherever they arrive, and sign-in callbacks stay on
// the address the provider was given, because the browser's session belongs to that address.
function aliasRedirect(req, env = process.env) {
  if (env.VERCEL_ENV !== 'production' || !['GET', 'HEAD'].includes(req.method)) return '';
  const host = String((req.headers && req.headers.host) || '').toLowerCase().replace(/:\d+$/, '');
  const origin = siteOrigin(env);
  // After a move, the old hosts and the new domain's www form are aliases too. Before it, a new domain that is already
  // attached is left alone: a permanent redirect back to gobookr.com would have to be undone in Google later.
  const aliases = [...CURRENT_HOSTS, 'www.' + origin.replace('https://', '')];
  if (!aliases.includes(host) || 'https://' + host === origin) return '';
  const url = String(req.url || '');
  if (!url.startsWith('/') || url.startsWith('/integrations/')) return '';
  return origin + url;
}

module.exports = { siteOrigin, siteUrl, appOrigin, aliasRedirect, DEFAULT_ORIGIN };
