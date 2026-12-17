'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('homepage gives professionals both claim and create paths', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'home.js'), 'utf8');
  // Homepage section (Dec 2026): one create path and one claim path for professionals.
  assert.match(source, /href="\/join">Get started for free<\/a>/);
  assert.match(source, /href="\/search\?type=professionals">Already listed\? Claim your profile<\/a>/);
  // The price is shown on /join before anyone signs up.
  const join = fs.readFileSync(path.join(__dirname, '..', 'routes', 'business-account.js'), 'utf8');
  assert.match(join, /30 days free, then \$20\/month/);
});

test('new professional signup starts trial and enters onboarding', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'auth.js'), 'utf8');
  assert.match(source, /INSERT OR IGNORE INTO subscriptions[\s\S]*'trialing'[\s\S]*\+30 days/);
  assert.match(source, /role === 'pro' \? '\/dashboard\/pro\/onboarding'/);
});
