// Branded "not found" page so a dead link never shows a bare error and always leads back into Tovara.
const { layout } = require('./layout');
const { send } = require('./http');
const { escapeHtml } = require('./util');

const MESSAGES = {
  page: ['Page not found', 'This page doesn’t exist or has moved.'],
  pro: ['Professional not found', 'This profile isn’t available. It may have been removed or is no longer listed.'],
  shop: ['Business not found', 'This business page isn’t available. It may have been removed or is no longer listed.'],
};

function notFoundHtml(kind = 'page', ctx = {}) {
  const [heading, text] = MESSAGES[kind] || MESSAGES.page;
  const body = `<section class="section container not-found-page" style="max-width:640px;"><h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p><p class="not-found-actions"><a class="btn" href="/search">Search professionals</a> <a class="btn secondary" href="/">Go to the homepage</a></p></section>`;
  return layout({ title: heading, robots: 'noindex,follow', currentUser: ctx.currentUser || null, session: ctx.session || null, body });
}

function sendNotFound(ctx, kind = 'page') {
  return send(ctx.res, notFoundHtml(kind, ctx), 404);
}

module.exports = { notFoundHtml, sendNotFound };
