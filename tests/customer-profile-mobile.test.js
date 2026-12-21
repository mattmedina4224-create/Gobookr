'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('public professional profile keeps booking and save actions reachable on mobile', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'profile-page.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'gobookr-ui.css'), 'utf8');
  // A sticky booking bar (with Save) on phones whenever there is somewhere to book, plus in-page actions.
  assert.match(src, /class="pp-sticky"/);
  assert.match(src, /pp-sticky-fav/);
  assert.match(src, /class="pp-actions-inline"/);
  assert.match(css, /\.pp-sticky \{ transition: transform [^}]*position: fixed;[^}]*bottom: 0;/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.pp-gallery/);
});
