'use strict';
// Regression: the homepage "Get found by clients" band must stack on phones. Its desktop grid is declared with
// `.home-shell .gb-pro-band.home-pro-claim-entry`, so every breakpoint override has to use that selector too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '../public/gobookr-ui.css'), 'utf8');
const BAND = '.home-shell .gb-pro-band.home-pro-claim-entry';

function mediaBlocks(query) {
  const out = []; let at = 0;
  while ((at = css.indexOf(`@media (${query})`, at)) !== -1) {
    let depth = 0, i = css.indexOf('{', at);
    const start = i;
    for (; i < css.length; i++) { if (css[i] === '{') depth++; else if (css[i] === '}' && --depth === 0) break; }
    out.push(css.slice(start + 1, i)); at = i;
  }
  return out.join('\n');
}
const rulesFor = (block, selector) => (block.match(/[^{}]+\{[^{}]*\}/g) || [])
  .filter((r) => r.split('{')[0].split(',').map((s) => s.replace(/\/\*[\s\S]*?\*\//g, '').trim()).includes(selector))
  .map((r) => r.slice(r.indexOf('{') + 1, -1));

test('desktop keeps the two-column band', () => {
  const desktop = rulesFor(css.replace(/@media[^{]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, ''), BAND).join(';');
  assert.match(desktop, /grid-template-columns:\s*minmax\(0, 1fr\) minmax\(0, 1fr\)/);
});

test('tablets and phones stack the band with the same selector as desktop', () => {
  assert.match(rulesFor(mediaBlocks('max-width: 900px'), BAND).join(';'), /grid-template-columns:\s*minmax\(0, 1fr\)\s*;/);
});

test('phones keep the claim form and both buttons inside the card', () => {
  const phone = mediaBlocks('max-width: 640px');
  assert.match(rulesFor(phone, BAND).join(';'), /margin:\s*0;/, 'no negative margins that could cause sideways scrolling');
  assert.match(rulesFor(phone, '.gb-claim-card .home-claim-form').join(';'), /grid-template-columns:\s*1fr/);
  for (const sel of ['.gb-claim-card .home-claim-button.btn', '.gb-claim-card .home-create-profile.btn']) {
    const r = rulesFor(phone, sel).join(';');
    assert.match(r, /white-space:\s*normal/, `${sel} wraps`);
    assert.match(r, /width:\s*100%/, `${sel} fills the card`);
  }
});

test('pages request the updated stylesheet version', () => {
  const layout = fs.readFileSync(path.join(__dirname, '../lib/layout.js'), 'utf8');
  assert.match(layout, /gobookr-ui\.css\?v=2026-12seo/);
});
