'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { websiteForListing, websiteAfterRedirect } = require('../lib/shop-websites');
const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('imported listings never show parked, gambling or unrelated websites', () => {
  for (const [name, url] of [
    ['Clipper Over Comb Barbershop', 'https://expireddomains.com/domain/clipper-over-comb.com?utm_source=redi'],
    ['Julie Nails & Lashes', 'https://thefision.com/pages/secure-checkout-ssl-payments'],
    ['Nails Time Salon', 'https://kubiti.org/nail-trends/?q=nails+time+salon'],
    ['Color Crew Salon', 'https://bandit4dqq.com/'],
    ['LaVida Massage', 'https://kkslot777.com/'],
    ['VIP Nails & Spa', 'https://sbobet88.xyz/'],
    ['Renaissance Custom Tattoo', 'https://oneontagaragedoors.com/contact-us'],
    ['NewStyle Salons', 'https://newstylesalons.com/cgi-sys/suspendedpage.cgi'],
    ['Broken', 'not a link'],
  ]) assert.equal(websiteForListing(name, url), '', name);
});

test('genuine websites, chains and booking pages are still shown', () => {
  for (const [name, url] of [
    ["Stan's Downtown Barbers", 'https://stansdowntownbarbers.com/'],
    ['San Luis Tattoo', 'https://www.slotattoo.com/'],
    ['Unique Hair Designs', 'https://uhddenver.com/'],
    ['Crisp Barber Shop', 'https://www.vagaro.com/cbsgfe'],
    ['Great Clips', 'https://salons.greatclips.com/us/co/englewood/4920-s-yosemite-st'],
  ]) assert.equal(websiteForListing(name, url), url, name);
});

test('the importer does not follow an expired domain to its new owner', () => {
  assert.equal(websiteAfterRedirect('https://javanailspa.com/', 'https://expireddomains.com/domain/javanailspa.com'), '');
  assert.equal(websiteAfterRedirect('http://shop.com/', 'https://www.shop.com/home'), 'https://www.shop.com/home');
  assert.equal(websiteAfterRedirect('https://shop.com/', undefined), 'https://shop.com/');
  assert.equal(websiteAfterRedirect('https://shop.com/', 'https://shop.square.site/'), 'https://shop.square.site/');
});

test('a new business account gets the id of the page it just created', () => {
  const pattern = /INSERT\\s\+INTO\\s\+\(([^)]+)\)/.exec(read('db/postgres-worker.js'))[1].split('|');
  for (const table of ['users', 'shops', 'pro_profiles']) assert.ok(pattern.includes(table), table);
});

test('the business claim survives sign-up and collects proof', () => {
  const shops = read('routes/shops.js');
  assert.doesNotMatch(shops, /claim_shop=/);
  assert.match(shops, /\/signup\?next=\$\{claimPath\}/);
  assert.match(shops, /name="verification_evidence"/);
  assert.match(read('routes/auth.js'), /next \|\| '\/dashboard\/customer'/);
});

test('approving a business claim cannot replace an existing owner', () => {
  const admin = read('routes/admin.js');
  assert.match(admin, /UPDATE shops SET owner_user_id=\?, claim_status='claimed', updated_at=CURRENT_TIMESTAMP WHERE id=\? AND owner_user_id IS NULL/);
});
