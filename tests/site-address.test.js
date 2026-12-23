'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { appOrigin, aliasRedirect } = require('../lib/site-url');

const live = { VERCEL_ENV: 'production', APP_URL: 'https://gobookr.vercel.app' };
const moved = { ...live, PUBLIC_SITE_ORIGIN: 'https://gettovara.com' };
const at = (host, url, env = live, method = 'GET') => aliasRedirect({ method, url, headers: { host } }, env);

test('live links always use the public address, whatever APP_URL says', () => {
  assert.equal(appOrigin(live), 'https://gobookr.com');
  assert.equal(appOrigin(moved), 'https://gettovara.com');
});

test('previews link to themselves and local work uses APP_URL', () => {
  assert.equal(appOrigin({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'gobookr-git-x.vercel.app', APP_URL: 'https://gobookr.vercel.app' }), 'https://gobookr-git-x.vercel.app');
  assert.equal(appOrigin({ APP_URL: 'http://localhost:3000' }), 'http://localhost:3000');
  for (const APP_URL of ['', 'javascript:alert(1)', 'http://evil.example', 'https://a.example/path']) assert.equal(appOrigin({ APP_URL }), 'https://gobookr.com', APP_URL);
});

test('password reset, share and invite code never builds links from the Host header or APP_URL', () => {
  const root = path.join(__dirname, '..');
  for (const dir of ['lib', 'routes']) for (const file of fs.readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js'))) {
    if (['site-url.js', 'stripe.js'].includes(file)) continue;
    const src = fs.readFileSync(path.join(root, dir, file), 'utf8');
    assert.doesNotMatch(src, /env\.APP_URL|https:\/\/\$\{[^}]*headers/, `${dir}/${file}`);
  }
});

test('other addresses of the live site lead to the same page on gobookr.com', () => {
  assert.equal(at('gobookr.vercel.app', '/pro/1-sam?source=x'), 'https://gobookr.com/pro/1-sam?source=x');
  assert.equal(at('www.gobookr.com', '/'), 'https://gobookr.com/');
  assert.equal(at('gobookr.vercel.app', '/dashboard/pro/billing?success=1'), 'https://gobookr.com/dashboard/pro/billing?success=1');
  assert.equal(at('gobookr.vercel.app', '//evil.example/x'), 'https://gobookr.com//evil.example/x');
});

test('the main address, webhooks, form posts, provider callbacks and unknown hosts are never redirected', () => {
  assert.equal(at('gobookr.com', '/pro/1'), '');
  assert.equal(at('gobookr.vercel.app', '/stripe/webhook', live, 'POST'), '');
  assert.equal(at('www.gobookr.com', '/login', live, 'POST'), '');
  assert.equal(at('gobookr.vercel.app', '/integrations/square/callback?code=1'), '');
  assert.equal(at('gobookr-abc123.vercel.app', '/'), '');
  assert.equal(at('gobookr.vercel.app', '/', { VERCEL_ENV: 'preview' }), '');
  assert.equal(at('gettovara.com', '/'), '', 'a new domain is left alone until the move');
});

test('after a move every old address goes straight to the same page on the new domain', () => {
  for (const host of ['gobookr.com', 'www.gobookr.com', 'gobookr.vercel.app', 'www.gettovara.com']) {
    assert.equal(at(host, '/discover/co/denver/barbers?page=2', moved), 'https://gettovara.com/discover/co/denver/barbers?page=2', host);
  }
  assert.equal(at('gettovara.com', '/discover/co/denver', moved), '', 'one hop, no loop');
  assert.equal(at('gobookr.com', '/stripe/webhook', moved, 'POST'), '');
});
