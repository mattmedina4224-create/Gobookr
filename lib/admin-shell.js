'use strict';
// Every admin page renders through adminLayout(key, options). Only call it after requireAdmin(ctx) passed.
// options: { title, currentUser, session, body, query? } — `query` shows ?success= / ?error= messages.
const ui = require('./admin-ui');
const data = require('./admin-data');

function adminLayout(active, opts) {
  return ui.page({
    active,
    title: opts.title || ui.findPage(active).label,
    user: opts.currentUser,
    session: opts.session,
    counts: data.navCounts(),
    body: opts.body,
    query: opts.query,
    searchValue: opts.searchValue || '',
  });
}

module.exports = { adminLayout, ADMIN_NAV: ui.NAV };
