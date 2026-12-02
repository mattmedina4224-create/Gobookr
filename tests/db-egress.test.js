'use strict';

// Guards against the egress bug found on Dec 2, 2026: db/index.js answered single-profile
// lookups by downloading whole tables (every pro_categories row) on each profile view.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const adapter = fs.readFileSync(path.join(__dirname, '..', 'db', 'index.js'), 'utf8');

test('database adapter never reads whole tables to answer a lookup', () => {
  assert.doesNotMatch(adapter, /SELECT \* FROM \$\{/);
  assert.doesNotMatch(adapter, /function snapshot\(/);
  assert.doesNotMatch(adapter, /hotPathRead/);
});

test('professional photo uploads are stored with a long cache lifetime', () => {
  const pro = fs.readFileSync(path.join(__dirname, '..', 'routes', 'pro.js'), 'utf8');
  assert.match(pro, /'cache-control': '31536000'/);
});
