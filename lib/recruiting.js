'use strict';
// Recruiting Center: job openings posted by verified business owners, applications from professionals with
// a resume built from their Tovara profile, a private message thread per application, and email alerts.
//
// Rules:
// - Every read and write is scoped in SQL: owners by shop_id (after the route checks ownership), applicants
//   by their own user id. Nobody sees another party's email address; contact happens in the thread.
// - Applicants are listed newest first. Nothing ranks, scores, filters or rejects applicants automatically;
//   status changes are made by the owner only.
// - Resumes contain the professional's own profile facts (marked "from Tovara profile") plus what they choose to
//   add (marked "added by the professional"). Nothing is inferred or invented.

const crypto = require('crypto');
const db = require('../db');
const { PROFESSIONAL_CATEGORIES } = require('./pro-categories');

const FRESH = 'WITH fresh_read AS (SELECT 1) ';
class InputError extends Error {}

const EMPLOYMENT = {
  commission: 'Commission', booth_rental: 'Booth or suite rental', hourly: 'Hourly', salary: 'Salary',
  hourly_plus_commission: 'Hourly plus commission', independent_contractor: 'Independent contractor', apprenticeship: 'Apprenticeship', other: 'Other',
};
const STATUSES = ['new', 'reviewing', 'interviewing', 'offered', 'closed'];
const STATUS_LABEL = { new: 'New', reviewing: 'Reviewing', interviewing: 'Interviewing', offered: 'Offered', closed: 'Closed' };
const SPECIALTIES = Object.fromEntries(PROFESSIONAL_CATEGORIES.map((c) => [c.value, c.label]));
const MESSAGES_PER_HOUR = 30;
const APPLICATIONS_PER_DAY = 20;
const MAX_OPEN_POSTS = 20;

const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const cleanBlock = (v, max) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const tokenHash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// ---- job posts ------------------------------------------------------------------------------------------------
function parsePost(body) {
  const title = clean(body.title, 100);
  if (title.length < 3) throw new InputError('Give the opening a title, like “Barber, full-time”.');
  const raw = Array.isArray(body.specialties) ? body.specialties : String(body.specialties || '').split(',');
  const specialties = [...new Set(raw.map((s) => String(s).trim()).filter((s) => SPECIALTIES[s]))].slice(0, 6);
  if (!specialties.length) throw new InputError('Choose at least one specialty for this opening.');
  const employment_type = EMPLOYMENT[body.employment_type] ? body.employment_type : '';
  if (!employment_type) throw new InputError('Choose how this role is paid or structured.');
  return {
    title, specialties, employment_type,
    compensation: clean(body.compensation, 200), location: clean(body.location, 160), schedule: clean(body.schedule, 200),
    qualifications: cleanBlock(body.qualifications, 2000), description: cleanBlock(body.description, 4000),
    status: body.status === 'draft' ? 'draft' : 'open',
  };
}
const SPEC_SQL = "string_to_array(?, ',')::text[]";

function postsForShop(shopId) {
  return db.prepare(FRESH + `SELECT p.*, COALESCE(c.total, 0)::int AS applicants, COALESCE(c.fresh, 0)::int AS new_applicants
    FROM shop_job_posts p LEFT JOIN (SELECT post_id, COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'new' AND withdrawn_at IS NULL) AS fresh FROM job_applications WHERE shop_id = ? GROUP BY post_id) c ON c.post_id = p.id
    WHERE p.shop_id = ? ORDER BY (p.status = 'open') DESC, p.created_at DESC LIMIT 100`).all(shopId, shopId);
}
function postForShop(shopId, postId) {
  return db.prepare(FRESH + 'SELECT * FROM shop_job_posts WHERE id = ? AND shop_id = ?').get(Number(postId), shopId) || null;
}
function createPost(shopId, userId, body) {
  const f = parsePost(body);
  const open = db.prepare(FRESH + "SELECT COUNT(*)::int AS n FROM shop_job_posts WHERE shop_id = ? AND status = 'open'").get(shopId);
  if (f.status === 'open' && Number(open && open.n) >= MAX_OPEN_POSTS) throw new InputError(`You can have up to ${MAX_OPEN_POSTS} open openings. Close one first.`);
  return db.prepare(`INSERT INTO shop_job_posts (shop_id, title, specialties, employment_type, compensation, location, schedule, qualifications, description, status, created_by)
    VALUES (?, ?, ${SPEC_SQL}, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`).get(shopId, f.title, f.specialties.join(','), f.employment_type, f.compensation, f.location, f.schedule, f.qualifications, f.description, f.status, userId);
}
function updatePost(shopId, postId, body) {
  const f = parsePost(body);
  return db.prepare(`UPDATE shop_job_posts SET title = ?, specialties = ${SPEC_SQL}, employment_type = ?, compensation = ?, location = ?, schedule = ?, qualifications = ?, description = ?, updated_at = now()
    WHERE id = ? AND shop_id = ? RETURNING id`).get(f.title, f.specialties.join(','), f.employment_type, f.compensation, f.location, f.schedule, f.qualifications, f.description, Number(postId), shopId);
}
function setPostStatus(shopId, postId, status) {
  if (!['draft', 'open', 'closed'].includes(status)) throw new InputError('Unknown status.');
  return db.prepare(`UPDATE shop_job_posts SET status = ?, closed_at = CASE WHEN ? = 'closed' THEN now() ELSE NULL END, updated_at = now() WHERE id = ? AND shop_id = ? RETURNING id, title`).get(status, status, Number(postId), shopId);
}

// Public job board: open posts of verified businesses only.
function openPosts({ specialty = '', state = '', page = 1 } = {}) {
  const where = ["p.status = 'open'", "s.claim_status = 'claimed'", require('./shop-approval').publicSql('s')]; const args = [];
  if (SPECIALTIES[specialty]) { where.push('? = ANY(p.specialties)'); args.push(specialty); }
  if (/^[A-Z]{2}$/.test(String(state).toUpperCase())) { where.push('upper(s.state) = ?'); args.push(String(state).toUpperCase()); }
  const per = 20; const offset = (Math.max(1, Math.min(200, Number(page) || 1)) - 1) * per;
  const rows = db.prepare(FRESH + `SELECT p.id, p.title, p.specialties, p.employment_type, p.compensation, p.location, p.schedule, p.created_at,
      s.id AS shop_id, s.name AS shop_name, s.city, s.state, s.logo_url
    FROM shop_job_posts p JOIN shops s ON s.id = p.shop_id WHERE ${where.join(' AND ')} ORDER BY p.created_at DESC LIMIT ${per + 1} OFFSET ${offset}`).all(...args);
  return { rows: rows.slice(0, per), more: rows.length > per };
}
function openPost(postId) {
  return db.prepare(FRESH + `SELECT p.*, s.name AS shop_name, s.city, s.state, s.logo_url, s.owner_user_id, s.claim_status
    FROM shop_job_posts p JOIN shops s ON s.id = p.shop_id WHERE p.id = ? AND p.status = 'open' AND s.claim_status = 'claimed' AND ${require('./shop-approval').publicSql('s')}`).get(Number(postId)) || null;
}

// ---- resumes ------------------------------------------------------------------------------------------------
function parseExperience(body) {
  const out = [];
  for (let i = 0; i < 6; i++) {
    const role = clean(body[`exp_role_${i}`], 80), place = clean(body[`exp_place_${i}`], 100), years = clean(body[`exp_years_${i}`], 40);
    if (role || place) out.push({ role, place, years });
  }
  return out;
}
function getResume(proId) {
  return db.prepare(FRESH + 'SELECT * FROM pro_resumes WHERE pro_id = ?').get(Number(proId)) || null;
}
function saveResume(proId, body) {
  const f = { headline: clean(body.headline, 120), summary: cleanBlock(body.summary, 1500), experience: JSON.stringify(parseExperience(body)),
    education: cleanBlock(body.education, 1000), certifications: cleanBlock(body.certifications, 1000), skills: clean(body.skills, 600) };
  db.prepare(`INSERT INTO pro_resumes (pro_id, headline, summary, experience, education, certifications, skills, updated_at) VALUES (?, ?, ?, ?::jsonb, ?, ?, ?, now())
    ON CONFLICT (pro_id) DO UPDATE SET headline = EXCLUDED.headline, summary = EXCLUDED.summary, experience = EXCLUDED.experience, education = EXCLUDED.education,
      certifications = EXCLUDED.certifications, skills = EXCLUDED.skills, updated_at = now()`).run(Number(proId), f.headline, f.summary, f.experience, f.education, f.certifications, f.skills);
}
// Turn on a private share link (shown once). Turning it off invalidates the link.
function shareResume(proId, on) {
  if (!on) { db.prepare('UPDATE pro_resumes SET share_token_hash = NULL WHERE pro_id = ?').run(Number(proId)); return null; }
  if (!getResume(proId)) saveResume(proId, {});
  const token = crypto.randomBytes(24).toString('base64url');
  db.prepare('UPDATE pro_resumes SET share_token_hash = ? WHERE pro_id = ?').run(tokenHash(token), Number(proId));
  return token;
}
function resumeByToken(token) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(String(token || ''))) return null;
  const row = db.prepare(FRESH + 'SELECT pro_id FROM pro_resumes WHERE share_token_hash = ?').get(tokenHash(token));
  return row ? buildResume(row.pro_id) : null;
}
// The resume itself: profile facts (verified flags come from Tovara's records) + the professional's additions.
function buildResume(proId) {
  const p = db.prepare(FRESH + `SELECT id, business_name, professional_handle, category, city, state, years_experience, license_verified, workplace_name, bio, booking_url
    FROM pro_profiles WHERE id = ?`).get(Number(proId));
  if (!p) return null;
  const cats = db.prepare(FRESH + 'SELECT category FROM pro_categories WHERE pro_id = ? ORDER BY category').all(p.id).map((r) => r.category);
  let services = [];
  try { services = db.prepare(FRESH + 'SELECT name FROM services WHERE pro_id = ? ORDER BY id LIMIT 15').all(p.id).map((r) => r.name); } catch (_) { services = []; }
  let portfolio = 0;
  try { portfolio = Number((db.prepare(FRESH + 'SELECT COUNT(*)::int AS n FROM portfolio_items WHERE pro_id = ?').get(p.id) || {}).n) || 0; } catch (_) { portfolio = 0; }
  const r = getResume(p.id) || {};
  let experience = [];
  try { experience = Array.isArray(r.experience) ? r.experience : JSON.parse(r.experience || '[]'); } catch (_) { experience = []; }
  return {
    pro_id: p.id, name: p.business_name, handle: p.professional_handle || '', profile_url: `/pro/${p.id}`,
    profile: {
      specialties: (cats.length ? cats : [p.category]).filter(Boolean).map((c) => SPECIALTIES[c] || c),
      location: [p.city, p.state].filter(Boolean).join(', '), years_experience: Number(p.years_experience) || 0,
      license_verified: Boolean(Number(p.license_verified)), workplace: p.workplace_name || '', services, portfolio_photos: portfolio,
      bio: String(p.bio || '').slice(0, 1200),
    },
    added: { headline: r.headline || '', summary: r.summary || '', experience, education: r.education || '', certifications: r.certifications || '', skills: r.skills || '' },
    built_at: new Date().toISOString(),
  };
}

// ---- applications ---------------------------------------------------------------------------------------------
function proForUser(user) {
  if (!user || user.role !== 'pro') return null;
  return db.prepare(FRESH + "SELECT id, business_name FROM pro_profiles WHERE user_id = ? AND claim_status = 'claimed' ORDER BY id LIMIT 1").get(user.id) || null;
}
function apply({ post, user, coverNote }) {
  const pro = proForUser(user);
  if (!pro) throw new InputError('You need a claimed Tovara professional profile to apply.');
  if (Number(post.owner_user_id) === Number(user.id)) throw new InputError('You can’t apply to your own business.');
  const today = db.prepare(FRESH + "SELECT COUNT(*)::int AS n FROM job_applications WHERE applicant_user_id = ? AND created_at > now() - interval '1 day'").get(user.id);
  if (Number(today && today.n) >= APPLICATIONS_PER_DAY) throw new InputError('You’ve sent a lot of applications today. Try again tomorrow.');
  const snapshot = buildResume(pro.id);
  const row = db.prepare(`INSERT INTO job_applications (post_id, shop_id, pro_id, applicant_user_id, cover_note, resume_snapshot) VALUES (?, ?, ?, ?, ?, ?::jsonb)
    ON CONFLICT (post_id, pro_id) DO NOTHING RETURNING id`).get(post.id, post.shop_id, pro.id, user.id, cleanBlock(coverNote, 2000), JSON.stringify(snapshot));
  if (!row) throw new InputError('You’ve already applied to this opening. Follow it from Jobs in your dashboard.');
  return { id: row.id, pro };
}
const APP_COLUMNS = `a.id, a.post_id, a.shop_id, a.pro_id, a.status, a.withdrawn_at, a.cover_note, a.resume_snapshot, a.owner_unread, a.applicant_unread, a.created_at, a.updated_at,
  p.title AS post_title, pr.business_name AS pro_name, pr.category AS pro_category, pr.city AS pro_city, pr.state AS pro_state, pr.profile_photo_url, pr.initials`;
function applicationsForShop(shopId, { postId = null, status = '' } = {}) {
  const where = ['a.shop_id = ?']; const args = [shopId];
  if (postId) { where.push('a.post_id = ?'); args.push(Number(postId)); }
  if (STATUSES.includes(status)) { where.push('a.status = ?'); args.push(status); }
  // Newest first. No scoring or ranking of any kind.
  return db.prepare(FRESH + `SELECT ${APP_COLUMNS} FROM job_applications a JOIN shop_job_posts p ON p.id = a.post_id JOIN pro_profiles pr ON pr.id = a.pro_id
    WHERE ${where.join(' AND ')} ORDER BY a.created_at DESC LIMIT 100`).all(...args);
}
function statusCounts(shopId) {
  const out = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of db.prepare(FRESH + 'SELECT status, COUNT(*)::int AS n FROM job_applications WHERE shop_id = ? GROUP BY status').all(shopId)) out[r.status] = Number(r.n);
  return out;
}
function applicationForShop(shopId, appId) {
  return db.prepare(FRESH + `SELECT ${APP_COLUMNS} FROM job_applications a JOIN shop_job_posts p ON p.id = a.post_id JOIN pro_profiles pr ON pr.id = a.pro_id WHERE a.id = ? AND a.shop_id = ?`).get(Number(appId), shopId) || null;
}
function applicationForApplicant(userId, appId) {
  return db.prepare(FRESH + `SELECT ${APP_COLUMNS}, s.name AS shop_name, s.city AS shop_city, s.state AS shop_state FROM job_applications a JOIN shop_job_posts p ON p.id = a.post_id JOIN pro_profiles pr ON pr.id = a.pro_id JOIN shops s ON s.id = a.shop_id
    WHERE a.id = ? AND a.applicant_user_id = ?`).get(Number(appId), userId) || null;
}
function applicationsForApplicant(userId) {
  return db.prepare(FRESH + `SELECT a.id, a.status, a.withdrawn_at, a.applicant_unread, a.created_at, a.updated_at, p.title AS post_title, p.status AS post_status, s.name AS shop_name, s.city AS shop_city, s.state AS shop_state
    FROM job_applications a JOIN shop_job_posts p ON p.id = a.post_id JOIN shops s ON s.id = a.shop_id WHERE a.applicant_user_id = ? ORDER BY a.updated_at DESC LIMIT 50`).all(userId);
}
function setApplicationStatus(shopId, appId, status) {
  if (!STATUSES.includes(status)) throw new InputError('Choose a status.');
  return db.prepare('UPDATE job_applications SET status = ?, updated_at = now(), applicant_unread = true WHERE id = ? AND shop_id = ? RETURNING id').get(status, Number(appId), shopId);
}
function markRead(appId, role) {
  db.prepare(`UPDATE job_applications SET ${role === 'shop' ? 'owner_unread' : 'applicant_unread'} = false WHERE id = ?`).run(Number(appId));
}
function withdraw(userId, appId) {
  return db.prepare('UPDATE job_applications SET withdrawn_at = now(), updated_at = now(), owner_unread = true WHERE id = ? AND applicant_user_id = ? AND withdrawn_at IS NULL RETURNING id').get(Number(appId), userId);
}

// ---- messages -------------------------------------------------------------------------------------------------
function messagesFor(appId) {
  return db.prepare(FRESH + 'SELECT id, sender_role, body, created_at FROM application_messages WHERE application_id = ? ORDER BY created_at, id LIMIT 300').all(Number(appId));
}
// The caller has already loaded the application through applicationForShop or applicationForApplicant.
function sendMessage({ application, userId, role, body }) {
  const text = cleanBlock(body, 4000);
  if (!text) throw new InputError('Write a message first.');
  if (role === 'applicant' && application.withdrawn_at) throw new InputError('You withdrew this application.');
  const recent = db.prepare(FRESH + "SELECT COUNT(*)::int AS n FROM application_messages WHERE sender_user_id = ? AND created_at > now() - interval '1 hour'").get(userId);
  if (Number(recent && recent.n) >= MESSAGES_PER_HOUR) throw new InputError('You’ve sent a lot of messages in the last hour. Try again later.');
  db.prepare('INSERT INTO application_messages (application_id, sender_user_id, sender_role, body) VALUES (?, ?, ?, ?)').run(application.id, userId, role, text);
  db.prepare(`UPDATE job_applications SET updated_at = now(), ${role === 'shop' ? 'applicant_unread' : 'owner_unread'} = true WHERE id = ?`).run(application.id);
}

// ---- email alerts ---------------------------------------------------------------------------------------------
// Notices only: they say something happened and link back to Tovara. They never include the other party's
// address, and replying to them doesn't reach anyone.
function recipientEmail(userId) {
  const row = db.prepare(FRESH + 'SELECT email FROM users WHERE id = ?').get(Number(userId));
  return row ? row.email : '';
}
async function notify({ toUserId, subject, lines, link }) {
  if (!process.env.RESEND_API_KEY || !process.env.PROFILE_EMAIL_FROM) return 'not_configured';
  const to = recipientEmail(toUserId);
  if (!to) return 'no_recipient';
  const text = `${lines.join('\n\n')}\n\nOpen it on Tovara: ${link}\n\nThis is an automatic notice. Replies to this email aren’t read; please answer on Tovara.`;
  try {
    const res = await fetch('https://api.resend.com/emails', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: process.env.PROFILE_EMAIL_FROM, to: [to], subject: subject.slice(0, 140), text }) });
    return res.ok ? 'sent' : 'failed';
  } catch (_) { return 'failed'; }
}

module.exports = {
  InputError, EMPLOYMENT, STATUSES, STATUS_LABEL, SPECIALTIES, MESSAGES_PER_HOUR, APPLICATIONS_PER_DAY,
  parsePost, postsForShop, postForShop, createPost, updatePost, setPostStatus, openPosts, openPost,
  getResume, saveResume, shareResume, resumeByToken, buildResume, proForUser,
  apply, applicationsForShop, statusCounts, applicationForShop, applicationForApplicant, applicationsForApplicant, setApplicationStatus, markRead, withdraw,
  messagesFor, sendMessage, notify,
};
