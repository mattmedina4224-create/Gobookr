'use strict';

// Central registry for public booking sources used to seed Tovara's marketplace.
// We store factual public listing data + source attribution only; never create login accounts.
const PLATFORMS = [
  { id: 'square', name: 'Square Appointments', hosts: ['square.site', 'squareup.com'] },
  { id: 'booksy', name: 'Booksy', hosts: ['booksy.com'] },
  { id: 'squire', name: 'SQUIRE', hosts: ['getsquire.com', 'squire.com'] },
  { id: 'vagaro', name: 'Vagaro', hosts: ['vagaro.com'] },
  { id: 'sola-vagaro', name: 'Sola Salon Studios (Vagaro)', hosts: ['book.solasalonstudios.com'] },
  { id: 'glossgenius', name: 'GlossGenius', hosts: ['glossgenius.com'] },
  { id: 'boulevard', name: 'Boulevard', hosts: ['joinblvd.com', 'boulevard.io'] },
  { id: 'mangomint', name: 'Mangomint', hosts: ['mangomint.com'] },
  { id: 'zenoti', name: 'Zenoti', hosts: ['zenoti.com'] },
  { id: 'booker', name: 'Booker', hosts: ['booker.com'] },
];

function hostFor(value) {
  try { return new URL(String(value || '')).hostname.toLowerCase().replace(/^www\./, ''); }
  catch (_) { return ''; }
}

function identifyBookingPlatform(url) {
  const host = hostFor(url);
  if (!host) return null;
  return PLATFORMS.find((platform) => platform.hosts.some((domain) => host === domain || host.endsWith(`.${domain}`))) || null;
}

function isApprovedBookingSource(url) { return Boolean(identifyBookingPlatform(url)); }

// A marketplace search or category page (for example booksy.com/en-us/s/nail-salon/134761_denver) lists many
// businesses, so it is not a way to book this professional. Such links are never shown as "Book".
function isDirectoryPage(url) {
  try {
    const u = new URL(String(url || ''));
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'booksy.com' && /^\/[a-z]{2}-[a-z]{2}\/s\//i.test(u.pathname)) return true;
    return false;
  } catch (_) { return false; }
}

function normalizeSource(row = {}) {
  const sourceUrl = String(row.source_url || row.booking_url || '').trim();
  const detected = identifyBookingPlatform(sourceUrl) || identifyBookingPlatform(row.booking_url);
  return {
    ...row,
    source_url: sourceUrl,
    source_name: String(row.source_name || detected?.name || 'Public booking page').trim(),
    source_platform: detected?.id || String(row.source_platform || 'other').trim().toLowerCase(),
  };
}

module.exports = { isDirectoryPage, PLATFORMS, identifyBookingPlatform, isApprovedBookingSource, normalizeSource };
