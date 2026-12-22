'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Rendering behavior is covered end to end in business-profile.test.js; this guards the mobile essentials.
test('business pages are mobile friendly and connect customers to professionals', () => {
  const view = fs.readFileSync(path.join(__dirname, '..', 'lib', 'shop-profile-view.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'shop-profile.css'), 'utf8');
  assert.match(view, /profile_photo_url/);
  assert.match(view, /const profile = `\/pro\/\$\{Number\(p\.id\)\}\$\{tag\}`/, 'team cards link to each professional profile');
  assert.match(view, /href="\/book\/\$\{Number\(p\.id\)\}\$\{tag\}"/, 'team Book buttons go through the click-recording redirect');
  assert.match(view, /class="bp-sticky"/, 'sticky mobile booking bar');
  assert.match(view, /label: 'Book appointment'/);
  assert.match(css, /@media \(max-width: 900px\)/);
  assert.match(css, /\.bp-sticky \{ position: fixed;/);
  assert.match(css, /\.bp-team \{ grid-template-columns: 1fr; \}/);
  assert.doesNotMatch(view, /coming soon|Not listed|cover-fallback|logo-fallback/i, 'no placeholders or initials tiles');
});
