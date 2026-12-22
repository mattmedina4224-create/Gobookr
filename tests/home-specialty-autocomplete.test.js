'use strict';
// The What/Where suggestion boxes (public/search-suggest.js) on the homepage and results page.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { suggest } = require('../public/specialty-suggestions');
const catalog = require('../lib/service-catalog');

test('homepage suggestions include razor fade and existing catalog specialties', () => {
  assert.ok(suggest(catalog.entries, 'Razor', 8).includes('Razor fade'));
  assert.ok(suggest(catalog.entries, 'balay', 8).includes('Balayage'));
  assert.ok(suggest(catalog.entries, 'Russian', 8).includes('Russian manicure'));
  assert.ok(suggest(catalog.entries, 'fine line', 8).includes('Fine line tattoo'));
});

// A small DOM stand-in: enough for one form with a What and a Where field.
function harness({ apiPros = [] } = {}) {
  const listeners = (target) => { target.handlers = {}; target.addEventListener = (k, fn) => { (target.handlers[k] = target.handlers[k] || []).push(fn); }; target.fire = async (k, e = {}) => { for (const fn of target.handlers[k] || []) await fn({ preventDefault() { this.prevented = true; }, stopPropagation() {}, target: target, ...e }); }; return target; };
  const options = (list) => [...String(list.innerHTML).matchAll(/id="([^"]+)" data-index="(\d+)" data-kind="([^"]+)" aria-selected="([^"]+)"><span class="tv-suggest-icon">[\s\S]*?<span class="tv-suggest-text"><span>([\s\S]*?)<\/span>/g)]
    .map((m) => ({ id: m[1], dataset: { index: m[2] }, kind: m[3], label: m[5].replace(/<[^>]+>/g, ''), setAttribute() {}, scrollIntoView() {} }));
  const submitted = [];
  const form = listeners({ querySelector: (sel) => (sel.includes('name="city"') ? whereInput : null), appendChild() {}, requestSubmit() { submitted.push({ q: whatInput.value, city: whereInput.value }); } });
  const makeField = (mode, id) => {
    const input = listeners({ id, value: '', attrs: {}, form, setAttribute(k, v) { this.attrs[k] = v; }, removeAttribute(k) { delete this.attrs[k]; }, focus() { document.activeElement = this; } });
    const list = listeners({ hidden: true, innerHTML: '', querySelectorAll: () => options(list) });
    const field = { getAttribute: () => mode, appendChild() {}, contains: () => false, querySelector: (sel) => (sel.startsWith('input') ? input : sel.includes('listbox') ? list : null) };
    return { input, list, field };
  };
  const what = makeField('what', 'home-q'); const where = makeField('where', 'home-city');
  const whatInput = what.input; const whereInput = where.input;
  const document = {
    activeElement: null,
    querySelectorAll: (sel) => (sel === '[data-suggest]' ? [what.field, where.field] : []),
    getElementById: (id) => options(what.list).concat(options(where.list)).find((o) => o.id === id) || null,
    createElement: () => ({ setAttribute() {}, set className(v) {}, set textContent(v) {} }),
  };
  const fetches = [];
  const window = { SpecialtySuggestions: { suggest }, location: { href: '' } };
  const context = {
    document, window, navigator: {}, console, setTimeout: (fn) => { fn(); return 0; }, clearTimeout() {}, AbortController: undefined, Event: function Event() {},
    fetch: async (url) => { fetches.push(url); if (url.startsWith('/service-catalog.json')) return { ok: true, json: async () => catalog }; if (url.startsWith('/api/search/places')) return { ok: true, json: async () => ({ places: [{ label: 'Lakewood, CO', value: 'Lakewood, CO' }] }) }; return { ok: true, json: async () => ({ professions: [], services: [], pros: apiPros, businesses: [] }) }; },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/search-suggest.js'), 'utf8'), context);
  const settle = () => new Promise((r) => setImmediate(r));
  return { what, where, submitted, fetches, window, options, settle };
}

test('What box: instant catalog suggestions, then names; keyboard choice submits the search', async () => {
  const h = harness({ apiPros: [{ label: 'Razor Rob', detail: 'Denver, CO', href: '/pro/7' }] });
  h.what.input.value = 'Razor';
  await h.what.input.fire('input'); await h.settle(); await h.settle();
  assert.equal(h.what.list.hidden, false);
  assert.equal(h.what.input.attrs['aria-expanded'], 'true');
  const shown = h.options(h.what.list);
  assert.ok(shown.some((o) => o.label === 'Razor fade' && o.kind === 'service'));
  assert.ok(shown.some((o) => o.label === 'Razor Rob' && o.kind === 'pro'));
  assert.ok(h.fetches.some((u) => u.startsWith('/api/search/suggest?q=Razor')));
  const down = { key: 'ArrowDown' };
  await h.what.input.fire('keydown', down);
  assert.equal(h.what.input.attrs['aria-activedescendant'], 'home-q-opt-0');
  await h.what.input.fire('keydown', { key: 'Enter' });
  assert.equal(h.submitted.length, 1);
  assert.equal(h.what.list.hidden, true);
  // Picking a professional opens their profile.
  h.what.input.value = 'Razor'; await h.what.input.fire('input'); await h.settle(); await h.settle();
  const robIndex = h.options(h.what.list).findIndex((o) => o.label === 'Razor Rob');
  await h.what.list.fire('click', { target: { closest: () => ({ dataset: { index: String(robIndex) } }) } });
  assert.equal(h.window.location.href, '/pro/7');
});

test('Where box: current location first, then matching places; Escape closes', async () => {
  const h = harness();
  await h.where.input.fire('focus'); await h.settle();
  assert.equal(h.options(h.where.list)[0].label, 'Use my current location');
  h.where.input.value = 'lake'; await h.where.input.fire('input'); await h.settle();
  assert.ok(h.options(h.where.list).some((o) => o.label === 'Lakewood, CO' && o.kind === 'place'));
  await h.where.input.fire('keydown', { key: 'Escape' });
  assert.equal(h.where.list.hidden, true);
});

test('homepage and results markup connect fields, lists and scripts accessibly', () => {
  const home = fs.readFileSync(path.join(__dirname, '../routes/home.js'), 'utf8');
  const results = fs.readFileSync(path.join(__dirname, '../lib/search-page.js'), 'utf8');
  for (const [src, q, city] of [[home, 'home-q', 'home-city'], [results, 'refine-q', 'refine-city']]) {
    assert.match(src, new RegExp(`id="${q}"[^\\n]*role="combobox"[^\\n]*aria-controls="${q}-list"`));
    assert.match(src, new RegExp(`id="${q}-list" class="tv-suggest-list" role="listbox"`));
    assert.match(src, new RegExp(`id="${city}"[^\\n]*role="combobox"[^\\n]*aria-controls="${city}-list"`));
    assert.match(src, /data-suggest="what"/);
    assert.match(src, /data-suggest="where"/);
    assert.match(src, /search-suggest\.js/);
    // Our own location control replaces the legacy pin and radius widgets on these two forms.
    assert.match(src, /data-no-radius/);
    assert.match(src, /data-gps-ready="1"/);
  }
});
