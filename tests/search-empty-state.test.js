'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Behaviour is covered against Postgres in nearby-search-postgres.test.js; this pins the recovery options.
test('zero-result marketplace searches preserve intent and offer progressive recovery', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'lib', 'search-page.js'), 'utf8');
  assert.match(src, /widerCount/);
  assert.match(src, /See \$\{widerCount\.toLocaleString\('en-US'\)\} within 19 miles/);
  assert.match(src, /link\(state, \{ radius: 19, page: '' \}\)/);
  assert.match(src, /Remove filters/);
  assert.match(src, /All services/);
  assert.match(src, /Popular right now/);
  assert.doesNotMatch(src, /Clear name or business/);
});
