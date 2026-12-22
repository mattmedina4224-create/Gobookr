'use strict';
// Public professional profile: server-rendered layout contract (replaces the client-side "V3" tabs).
// Since the Dec 2026 premium profile the page is rendered by lib/profile-page.js; the intent of each check is unchanged.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'public.js'), 'utf8');
const page = fs.readFileSync(path.join(__dirname, '..', 'lib', 'profile-page.js'), 'utf8');
const client = fs.readFileSync(path.join(__dirname, '..', 'public', 'profile.js'), 'utf8');
const nav = fs.readFileSync(path.join(__dirname, '..', 'public', 'site-navigation.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'gobookr-ui.css'), 'utf8');

test('profile is fully server-rendered; no client-side rebuild of the page', () => {
  assert.doesNotMatch(nav, /profile-v3/);
  assert.match(route, /const page = profilePage\.render\(ctx, pro, \{ isOwn: isOwnProfile \}\);/);
  assert.match(page, /class="pp\$\{/);
  assert.doesNotMatch(client, /innerHTML\s*=|fetch\(/, 'the client script enhances (viewer, share); it never rebuilds the page');
});

test('booking hands off truthfully to the professional’s own scheduling site', () => {
  assert.match(page, /You’ll book on \$\{platform \? escapeHtml\(platform\.name\) : 'their own schedul/);
  assert.doesNotMatch(route + page + nav, /Real-time availability/);
  assert.match(page, /const bookingHref = `\/book\/\$\{/);
});

test('visitors never see empty sections; owners get prompts instead', () => {
  for (const placeholder of ['No reviews yet', 'Services coming soon', 'coming soon']) assert.doesNotMatch(page, new RegExp(placeholder));
  assert.match(page, /\$\{isOwn \? ownerPanel\(pro, data, shareUrl\) : ''\}/);
});

test('unclaimed profiles explain booking from public facts and offer a claim path', () => {
  assert.match(page, /Is this your profile\?/);
  assert.match(page, /\/claim" rel="nofollow">Claim this profile/);
  assert.match(page, /Claiming is free; Tovara Professional is \$20\/month after a 30-day free trial\./);
});

test('mobile keeps a booking bar that reserves space instead of covering content', () => {
  assert.match(page, /class="pp-sticky"/);
  assert.match(css, /\.pp\.has-sticky \{ padding-bottom: calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/);
});
