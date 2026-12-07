'use strict';

// Reads one public web page that a professional says is their own website or booking page,
// so the Profile Builder can draft from it. Rules:
// - https only, standard port, no credentials in the URL, at most 3 redirects (each re-checked);
// - every connection resolves DNS itself and refuses private, loopback, link-local and other
//   internal addresses (blocks server-side request forgery, including DNS rebinding);
// - robots.txt is honoured for our user agent; a disallowed page is not read;
// - 8 s timeout and 1.5 MB cap; only HTML or plain text is accepted.

const https = require('node:https');
const dns = require('node:dns');
const net = require('node:net');

const USER_AGENT = 'TovaraProfileBuilder/1.0 (+https://gobookr.com)';
const UA_TOKEN = 'tovaraprofilebuilder';
const MAX_BYTES = 1.5 * 1024 * 1024;
const TIMEOUT_MS = 8000;

class ImportError extends Error { constructor(code, message) { super(message); this.code = code; } }

function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const [a, b] = address.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (net.isIPv6(address)) {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(lower) || lower.startsWith('64:ff9b:') || lower.startsWith('2001:db8');
  }
  return true;
}

function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { all: true, verbatim: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIPv6(addresses) ? 6 : 4 }];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return callback(new ImportError('blocked_address', 'That address can’t be read.'));
    if (options && options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

function checkUrl(raw) {
  let url;
  try { url = new URL(String(raw || '').trim()); } catch (_) { throw new ImportError('invalid_url', 'Enter a full web address that starts with https://'); }
  if (url.protocol !== 'https:') throw new ImportError('invalid_url', 'Only secure https:// pages can be imported.');
  if (url.username || url.password) throw new ImportError('invalid_url', 'That web address can’t be imported.');
  if (url.port && url.port !== '443') throw new ImportError('invalid_url', 'That web address can’t be imported.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host) || !host.includes('.') || /\.(local|internal|localhost|test|invalid)$/i.test(host) || host === 'localhost') throw new ImportError('invalid_url', 'Enter the public web address of your website or booking page.');
  url.hash = '';
  return url;
}

function getOnce(url, { maxBytes = MAX_BYTES, timeoutMs = TIMEOUT_MS, accept = 'text/html,text/plain;q=0.9' } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: 'GET', lookup: safeLookup, timeout: timeoutMs, headers: { 'user-agent': USER_AGENT, accept, 'accept-language': 'en-US,en;q=0.8' } }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (chunk) => { size += chunk.length; if (size > maxBytes) { req.destroy(new ImportError('too_large', 'That page is too large to import.')); return; } chunks.push(chunk); });
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new ImportError('timeout', 'That page took too long to load.')));
    req.on('error', (err) => reject(err instanceof ImportError ? err : new ImportError('unreachable', 'We couldn’t reach that page.')));
    req.end();
  });
}

// Minimal robots.txt reader: groups for our token (or *), longest matching Allow/Disallow wins.
function robotsAllows(robotsText, path) {
  const lines = String(robotsText || '').split(/\r?\n/).map((l) => l.replace(/#.*/, '').trim()).filter(Boolean);
  const groups = []; let current = null; let lastWasAgent = false;
  for (const line of lines) {
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/); if (!m) continue;
    const key = m[1].toLowerCase(); const value = m[2].trim();
    if (key === 'user-agent') { if (!lastWasAgent) { current = { agents: [], rules: [] }; groups.push(current); } current.agents.push(value.toLowerCase()); lastWasAgent = true; continue; }
    lastWasAgent = false;
    if (current && (key === 'allow' || key === 'disallow')) current.rules.push({ allow: key === 'allow', path: value });
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && UA_TOKEN.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  let best = null;
  for (const rule of chosen.flatMap((g) => g.rules)) {
    if (!rule.path) continue;
    const pattern = new RegExp('^' + rule.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (pattern.test(path) && (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow))) best = rule;
  }
  return !best || best.allow;
}

function decodeEntities(s) {
  return s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ' '; })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => { const c = parseInt(n, 16); return c > 31 && c < 0x10ffff ? String.fromCodePoint(c) : ' '; });
}

// Visible text plus schema.org JSON-LD (booking sites often put services and prices there).
function extractText(html, maxChars = 12000) {
  const source = String(html || '');
  const jsonLd = [...source.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1].trim()).join('\n').slice(0, 4000);
  const title = (source.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '';
  const description = (source.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i) || [])[1] || '';
  const body = source
    .replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|br)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  const text = decodeEntities([title, description, body].join('\n')).replace(/[ \t\f\v]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim();
  const combined = (text + (jsonLd ? '\n[structured data]\n' + jsonLd : '')).slice(0, maxChars);
  return combined;
}

async function importPage(rawUrl, { get = getOnce } = {}) {
  let url = checkUrl(rawUrl);
  // robots.txt for the starting host.
  try {
    const robots = await get(new URL('/robots.txt', url.origin), { maxBytes: 256 * 1024, timeoutMs: 4000, accept: 'text/plain' });
    if (robots.status >= 200 && robots.status < 300 && !robotsAllows(robots.body, url.pathname + url.search)) throw new ImportError('robots_disallow', 'This site asks automated tools not to read that page. Paste your details instead.');
  } catch (err) { if (err instanceof ImportError && ['robots_disallow', 'blocked_address'].includes(err.code)) throw err; }
  for (let hop = 0; hop <= 3; hop++) {
    const res = await get(url);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      if (hop === 3) throw new ImportError('redirects', 'That page redirects too many times.');
      url = checkUrl(new URL(res.headers.location, url).toString());
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new ImportError('forbidden', 'That page doesn’t allow automated reading. Paste your details instead.');
    if (res.status < 200 || res.status >= 300) throw new ImportError('http_' + res.status, 'That page couldn’t be loaded.');
    const type = String(res.headers['content-type'] || '').toLowerCase();
    if (type && !/text\/html|text\/plain|application\/xhtml/.test(type)) throw new ImportError('not_html', 'That link isn’t a web page we can read.');
    const text = extractText(res.body);
    if (text.replace(/\s/g, '').length < 80) throw new ImportError('empty', 'We couldn’t find readable text on that page. Many booking pages load their details with scripts — paste your services instead.');
    return { url: url.toString(), host: url.hostname, text };
  }
  throw new ImportError('redirects', 'That page redirects too many times.');
}

module.exports = { importPage, checkUrl, isPrivateAddress, robotsAllows, extractText, ImportError, USER_AGENT };
