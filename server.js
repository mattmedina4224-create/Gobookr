'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const Router = require('./lib/router');
const authModule = require('./lib/auth');
const layoutModule = require('./lib/layout');
const { installBillingBanner } = require('./lib/pro-billing-banner');
const { installSquareDashboardCard } = require('./lib/square-dashboard-card');
const { checkAuthRateLimit } = require('./lib/rate-limit');

installBillingBanner(layoutModule);
installSquareDashboardCard(layoutModule);
require('./lib/ai-guide/install').installAiGuide(layoutModule);

const router = new Router();
require('./routes/public')(router);
require('./routes/auth')(router);
require('./routes/become-pro')(router);
require('./routes/google')(router);
require('./routes/pro')(router);
require('./routes/onboarding')(router);
require('./routes/pro-email-confirmation')(router);
require('./routes/customer')(router);
require('./routes/following')(router);
require('./routes/admin')(router);
require('./routes/admin-expansion')(router);
require('./routes/admin-access')(router);
require('./routes/marketplace-admin')(router);
require('./routes/admin-console')(router);
require('./routes/legal')(router);
require('./routes/claim')(router);
require('./routes/embedded-billing')(router);
require('./routes/billing')(router);
require('./routes/square')(router);
require('./routes/meta-connect')(router);
require('./routes/ai-guide')(router);
require('./routes/shops')(router);
require('./routes/shop-profile-routes')(router);
require('./routes/recruiting')(router);
require('./routes/shop-dashboard')(router);
require('./routes/shop-billing')(router);
require('./routes/business-account')(router);
require('./routes/business-team')(router);
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const CSRF_EXEMPT_POST_PATHS = new Set(['/login', '/signup', '/forgot-password', '/reset-password']);

function getSessionUserSafe(req) {
  if (typeof authModule.getSessionUser !== 'function') {
    console.warn('Session helper unavailable; continuing as signed out.');
    return null;
  }
  return authModule.getSessionUser(req);
}

const MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.heic': 'image/heic', '.heif': 'image/heif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function serveStatic(req, res, pathname) {
  const filePath = path.join(PUBLIC_DIR, pathname);
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('Forbidden'); return true; }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) return false;
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'public, max-age=300' });
  fs.createReadStream(filePath).pipe(res); return true;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > 5 * 1024 * 1024) { reject(new Error('Payload too large')); req.destroy(); return; } chunks.push(chunk); });
    req.on('end', () => resolve(Buffer.concat(chunks))); req.on('error', reject);
  });
}

function parseForm(rawBuffer) { const params = new URLSearchParams(rawBuffer.toString('utf8')); const out = {}; for (const [key, value] of params.entries()) out[key] = value; return out; }
function mimeFromFilename(filename) { const ext = path.extname(String(filename || '')).toLowerCase(); return MIME[ext] ? MIME[ext].split(';')[0] : 'application/octet-stream'; }
function boundaryFromHeader(contentType) { const match = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || ''); return match ? (match[1] || match[2] || '').trim() : ''; }
function boundaryFromBody(rawBuffer) { let lineEnd = rawBuffer.indexOf(Buffer.from('\r\n')); if (lineEnd === -1) lineEnd = rawBuffer.indexOf(Buffer.from('\n')); if (lineEnd < 2) return ''; const firstLine = rawBuffer.subarray(0, lineEnd).toString('latin1').trim(); return firstLine.startsWith('--') ? firstLine.slice(2) : ''; }

function parseMultipart(rawBuffer, contentType) {
  const fields = {}; const files = {}; const bodyBoundary = boundaryFromBody(rawBuffer); const headerBoundary = boundaryFromHeader(contentType); const boundary = bodyBoundary || headerBoundary;
  if (!boundary) throw new Error('Multipart upload is missing a boundary.');
  const delimiter = Buffer.from(`--${boundary}`, 'latin1'); const headerSeparator = Buffer.from('\r\n\r\n', 'latin1'); let cursor = 0;
  while (true) {
    const boundaryStart = rawBuffer.indexOf(delimiter, cursor); if (boundaryStart === -1) break;
    let partStart = boundaryStart + delimiter.length; if (rawBuffer.subarray(partStart, partStart + 2).toString('latin1') === '--') break;
    if (rawBuffer.subarray(partStart, partStart + 2).toString('latin1') === '\r\n') partStart += 2; else if (rawBuffer.subarray(partStart, partStart + 1).toString('latin1') === '\n') partStart += 1;
    const nextBoundary = rawBuffer.indexOf(delimiter, partStart); if (nextBoundary === -1) break;
    let partEnd = nextBoundary; if (rawBuffer.subarray(partEnd - 2, partEnd).toString('latin1') === '\r\n') partEnd -= 2; else if (rawBuffer.subarray(partEnd - 1, partEnd).toString('latin1') === '\n') partEnd -= 1;
    const part = rawBuffer.subarray(partStart, partEnd); let headerEnd = part.indexOf(headerSeparator); let separatorLength = 4;
    if (headerEnd === -1) { headerEnd = part.indexOf(Buffer.from('\n\n', 'latin1')); separatorLength = 2; }
    if (headerEnd === -1) { cursor = nextBoundary; continue; }
    const headers = part.subarray(0, headerEnd).toString('latin1'); const body = part.subarray(headerEnd + separatorLength); const disposition = /content-disposition:\s*form-data;[^\r\n]*/i.exec(headers);
    if (!disposition) { cursor = nextBoundary; continue; }
    const nameMatch = /name="([^"]+)"/i.exec(disposition[0]); if (!nameMatch) { cursor = nextBoundary; continue; }
    const name = nameMatch[1]; const filenameMatch = /filename="([^"]*)"/i.exec(disposition[0]);
    if (filenameMatch && filenameMatch[1]) { const typeMatch = /content-type:\s*([^\r\n]+)/i.exec(headers); files[name] = { filename: filenameMatch[1], contentType: typeMatch ? typeMatch[1].trim().toLowerCase() : 'application/octet-stream', data: Buffer.from(body) }; }
    else fields[name] = body.toString('utf8');
    cursor = nextBoundary;
  }
  return { fields, files, bodyBoundary, headerBoundary };
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/robots.txt') { res.writeHead(200, {'Content-Type':'text/plain; charset=utf-8'}); res.end('User-agent: *\\nAllow: /\\nDisallow: /dashboard/\\nDisallow: /admin\\nDisallow: /login\\nDisallow: /signup\\nSitemap: https://gobookr.com/sitemap.xml\\n'); return; }
  // Sitemap index plus 5,000-URL child sitemaps, so every public-ready listing is discoverable (not just the newest 5,000).
  const sitemapMatch = req.method === 'GET' ? /^\/sitemap(?:-(core|pros|shops)-(\d+))?\.xml$/.exec(req.url.split('?')[0]) : null;
  if (sitemapMatch) { try { const db=require('./db'); const PAGE=5000; const xml=(body)=>{ res.writeHead(200,{'Content-Type':'application/xml; charset=utf-8','Cache-Control':'public, max-age=3600'}); res.end('<?xml version="1.0" encoding="UTF-8"?>'+body); };
    const proWhere="(p.user_id IS NULL AND p.claim_status IN ('unclaimed','claim_pending') AND COALESCE(p.business_name,'') <> '' AND COALESCE(p.city,'') <> '' AND COALESCE(p.state,'') <> '' AND COALESCE(p.source_url,'') <> '' AND COALESCE(p.source_name,'') <> '') OR (p.user_id IS NOT NULL AND p.onboarding_completed = 1 AND (s.status='active' OR (s.status='trialing' AND s.trial_ends_at > CURRENT_TIMESTAMP) OR (s.status IN ('past_due','unpaid') AND s.past_due_since IS NOT NULL AND s.past_due_since > CURRENT_TIMESTAMP - INTERVAL '7 days')))"; const shopWhere="(owner_user_id IS NULL AND claim_status IN ('unclaimed','pending') AND COALESCE(name,'') <> '' AND COALESCE(city,'') <> '' AND COALESCE(state,'') <> '' AND COALESCE(source_url,'') <> '' AND COALESCE(source_name,'') <> '') OR (owner_user_id IS NOT NULL AND claim_status='claimed')";
    const [, kind, pageText] = sitemapMatch; const page = Math.max(1, Number(pageText) || 1);
    if (!kind) { const proCount=Number(db.prepare("SELECT COUNT(*) AS n FROM pro_profiles p LEFT JOIN subscriptions s ON s.pro_id=p.id WHERE "+proWhere).get().n)||0; const shopCount=Number(db.prepare("SELECT COUNT(*) AS n FROM shops WHERE "+shopWhere).get().n)||0; const files=['https://gobookr.com/sitemap-core-1.xml', ...Array.from({length:Math.ceil(proCount/PAGE)},(_,i)=>'https://gobookr.com/sitemap-pros-'+(i+1)+'.xml'), ...Array.from({length:Math.ceil(shopCount/PAGE)},(_,i)=>'https://gobookr.com/sitemap-shops-'+(i+1)+'.xml')]; return xml('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+files.map(u=>'<sitemap><loc>'+u+'</loc></sitemap>').join('')+'</sitemapindex>'); }
    let urls=[];
    if (kind==='core') { const combos=db.prepare("SELECT DISTINCT LOWER(REPLACE(p.city,' ','-')) AS city_slug, pc.category FROM pro_profiles p JOIN pro_categories pc ON pc.pro_id=p.id LEFT JOIN subscriptions s ON s.pro_id=p.id WHERE COALESCE(p.city,'') <> '' AND ((p.user_id IS NULL AND p.claim_status IN ('unclaimed','claim_pending') AND COALESCE(p.business_name,'') <> '' AND COALESCE(p.state,'') <> '' AND COALESCE(p.source_url,'') <> '' AND COALESCE(p.source_name,'') <> '') OR (p.user_id IS NOT NULL AND p.onboarding_completed=1 AND (s.status='active' OR (s.status='trialing' AND s.trial_ends_at > CURRENT_TIMESTAMP) OR (s.status IN ('past_due','unpaid') AND s.past_due_since IS NOT NULL AND s.past_due_since > CURRENT_TIMESTAMP - INTERVAL '7 days')))) ORDER BY city_slug, pc.category LIMIT 5000").all(); urls=['https://gobookr.com/','https://gobookr.com/search','https://gobookr.com/specialties','https://gobookr.com/openings','https://gobookr.com/join','https://gobookr.com/terms','https://gobookr.com/privacy',...combos.map(x=>'https://gobookr.com/discover/'+encodeURIComponent(x.city_slug)+'/'+encodeURIComponent(x.category))]; }
    else if (kind==='pros') { urls=db.prepare("SELECT p.id FROM pro_profiles p LEFT JOIN subscriptions s ON s.pro_id=p.id WHERE "+proWhere+" ORDER BY p.id LIMIT 5000 OFFSET "+((page-1)*PAGE)).all().map(x=>'https://gobookr.com/pro/'+x.id); }
    else { urls=db.prepare("SELECT id FROM shops WHERE "+shopWhere+" ORDER BY id LIMIT 5000 OFFSET "+((page-1)*PAGE)).all().map(x=>'https://gobookr.com/shop/'+x.id); }
    if (!urls.length) { res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}); res.end('Not found'); return; }
    return xml('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>'); } catch(err){ console.error('Sitemap error',err); } }
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`); const pathname = decodeURIComponent(parsedUrl.pathname);
    if (req.method === 'GET' && serveStatic(req, res, pathname)) return;
    const rate = checkAuthRateLimit(req, pathname);
    if (!rate.allowed) { res.writeHead(429, { 'Content-Type': 'text/html; charset=utf-8', 'Retry-After': String(rate.retryAfter) }); res.end('<h1>Too many attempts</h1><p>Please wait a few minutes and try again.</p>'); return; }
    const match = router.match(req.method, pathname);
    if (!match) { let html = '<h1>404 — page not found</h1><p><a href="/">Back to Tovara</a></p>'; try { const s = getSessionUserSafe(req); html = require('./lib/not-found').notFoundHtml('page', { currentUser: s ? s.user : null, session: s ? s.session : null }); } catch (_) {} res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(html); return; }
    const session = getSessionUserSafe(req);
    const ctx = { req, res, params: match.params, query: Object.fromEntries(parsedUrl.searchParams.entries()), currentUser: session ? session.user : null, session: session ? session.session : null, files: {}, rawBody: null };
    let multipartDebug = null;
    if (req.method === 'POST') {
      const raw = await readBody(req); ctx.rawBody = raw; const contentType = req.headers['content-type'] || ''; const lowerContentType = contentType.toLowerCase(); const isMultipart = lowerContentType.startsWith('multipart/form-data'); const isJson = lowerContentType.startsWith('application/json');
      if (isMultipart) { const parsed = parseMultipart(raw, contentType); ctx.body = parsed.fields; ctx.files = parsed.files; multipartDebug = { bodyBoundaryLength: parsed.bodyBoundary.length, headerBoundaryLength: parsed.headerBoundary.length, fileFields: Object.keys(parsed.files) }; }
      else if (isJson) { ctx.body = JSON.parse(raw.toString('utf8') || '{}'); if (pathname === '/dashboard/pro/portfolio' && ctx.body.image_data) { const filename = String(ctx.body.image_name || 'upload'); ctx.files.image = { filename, contentType: String(ctx.body.image_type || mimeFromFilename(filename)).toLowerCase(), data: Buffer.from(String(ctx.body.image_data), 'base64') }; } }
      else ctx.body = parseForm(raw);
      if (ctx.session && !CSRF_EXEMPT_POST_PATHS.has(pathname)) {
        const submitted = typeof ctx.body._csrf === 'string' ? ctx.body._csrf.trim() : ''; const expected = typeof ctx.session.csrf_token === 'string' ? ctx.session.csrf_token.trim() : '';
        if (!submitted || submitted !== expected) { console.error('CSRF mismatch', { path: pathname, multipart: isMultipart, submittedLength: submitted.length, expectedLength: expected.length, bodyFields: Object.keys(ctx.body || {}), ...multipartDebug }); res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1>403 — form expired, please go back and retry</h1>'); return; }
      }
    }
    await match.handler(ctx);
  } catch (err) { console.error(err); if (!res.headersSent) { res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' }); res.end('<h1>500 — something went wrong</h1>'); } }
});

server.listen(PORT, () => { console.log(`Tovara running at http://localhost:${PORT}`); });
