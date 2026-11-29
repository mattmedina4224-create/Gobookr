'use strict';
// One admin workspace frame: desktop sidebar, mobile drawer. Only rendered after requireAdmin() has passed.
const { layout } = require('./layout');
const ui = require('./dashboard-ui');

const GROUPS = [
  { label: 'Marketplace', items: [
    { key: 'overview', label: 'Overview', href: '/admin', icon: 'dashboard' },
    { key: 'reports', label: 'Listing reports', href: '/admin/reports', icon: 'activity' },
  ] },
  { label: 'Claims and moderation', items: [
    { key: 'shop-claims', label: 'Business claims', href: '/admin/shop-claims', icon: 'store' },
    { key: 'profile-claims', label: 'Profile claims', href: '/admin/profile-claims', icon: 'user' },
    { key: 'licenses', label: 'Credentials', href: '/admin/licenses', icon: 'verified' },
    { key: 'new-pros', label: 'New professionals', href: '/admin/new-pros', icon: 'users' },
  ] },
  { label: 'Inventory', items: [
    { key: 'expansion', label: 'Imports by state', href: '/admin/shop-expansion', icon: 'pin' },
    { key: 'outreach', label: 'Business outreach', href: '/admin/outreach', icon: 'mail' },
  ] },
];

function adminLayout(active, opts) {
  const item = GROUPS.flatMap((g) => g.items).find((i) => i.key === active);
  const sidebarHtml = ui.sidebar({ id: 'gbd-admin-nav', label: 'Admin', groups: GROUPS, active });
  const content = `<div class="gbd-admin-content">${opts.body}</div>`;
  return layout({ ...opts, body: ui.shell({ sidebarHtml, navId: 'gbd-admin-nav', mobileTitle: item ? item.label : 'Admin', mobileContext: 'Tovara admin', content }) });
}

module.exports = { adminLayout, ADMIN_GROUPS: GROUPS };
