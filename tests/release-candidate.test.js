'use strict';
// Guards found while combining the Dec 2026 design branches into one release.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('stylesheets survive merges: balanced braces and no conflict markers', () => {
  for (const file of fs.readdirSync(path.join(root, 'public')).filter((f) => f.endsWith('.css'))) {
    const css = read(path.join('public', file));
    assert.doesNotMatch(css, /^(<<<<<<<|=======|>>>>>>>)( |$)/m, `${file} has a merge conflict marker`);
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    assert.equal((code.match(/\{/g) || []).length, (code.match(/\}/g) || []).length, `${file} has unbalanced braces, which silently disables every later rule`);
  }
});

test('no merge conflict markers anywhere in tracked source', () => {
  let tracked = [];
  try { tracked = execFileSync('git', ['ls-files'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => /\.(js|css|html|sql|json)$/.test(f)); } catch (_) { return; }
  for (const f of tracked) {
    if (!fs.existsSync(path.join(root, f))) continue;
    assert.doesNotMatch(read(f), /^(<<<<<<<|>>>>>>>) /m, `${f} has a merge conflict marker`);
  }
});

test('photo viewers swipe with touch events (phones cancel pointer events while panning)', () => {
  for (const f of ['public/profile.js', 'public/shop-profile.js']) {
    const js = read(f);
    assert.match(js, /addEventListener\('touchstart'/, `${f} listens for touchstart`);
    assert.match(js, /addEventListener\('touchend'/, `${f} completes swipes on touchend`);
    assert.doesNotMatch(js, /pointerType === 'mouse'\) return; tracking = true/, `${f} no longer relies on pointer events for touch swipes`);
  }
});

test('preview-only samples are not shipped', () => {
  assert.equal(fs.existsSync(path.join(root, 'public', 'qa-samples')), false);
  assert.doesNotMatch(read('lib/shop-profile.js') + read('lib/profile-page.js'), /qa-samples/);
});

test('touch screens get comfortable tap targets', () => {
  const css = read('public/gobookr-ui.css');
  const block = css.slice(css.indexOf('@media (pointer: coarse)'));
  assert.match(block, /\.favorite-control \{ min-width: 44px; min-height: 44px;/);
  assert.match(block, /\.tv-chip, \.tv-tab, \.pp-chip, \.bp-chip/);
  assert.match(css, /\.pp-lightbox, \.bp-lightbox \{ overscroll-behavior: contain;/);
});

test('search cards never advertise a free consultation as the starting price', () => {
  assert.match(read('routes/public.js'), /\.filter\(\(n\) => Number\.isFinite\(n\) && n > 0\); \/\/ free consultations are not a starting price/);
});
