'use strict';
// Customer search: one bounded, paginated query for professionals and one for businesses.
//
// Why this exists (audit, Dec 2026): only ~5% of Denver-area listings have map coordinates, but ~70% have a ZIP
// and nearly all have a city. Radius search used to keep only the pinned 5% and dump the rest into an unsorted
// "also listed in <city>" list, and suburbs that USPS files under another post office (Lakewood, Centennial,
// Highlands Ranch...) could not be searched by distance at all. Here every listing gets the best location we
// truthfully have: exact pin, else its ZIP center, else its city center (labelled as approximate in the UI).
// The ZIP/city distance tables are computed in memory from bundled ZIP data and passed as a small VALUES list,
// so Postgres filters, ranks, counts and paginates in one query. No geocoding or writes happen during a search.
const db = require('../db');
const specialtySearch = require('./specialty-search');
const businessTeam = require('./business-team');

const EARTH_DIAMETER_MILES = 7917.5226;
const DIRECT_BOOKING_SQL = "(pro_profiles.booking_url LIKE 'https://%' AND pro_profiles.booking_url NOT LIKE '%booksy.com/__-__/s/%')";
// Only the columns search cards and hydration need. SELECT * also shipped private outreach/contact columns and
// long text on every row, which is egress we pay for and data a results page should never carry.
const PRO_COLUMNS = ['id', 'user_id', 'business_name', 'category', 'city', 'state', 'workplace_name', 'zip_code', 'license_verified', 'latitude', 'longitude', 'booking_url', 'onboarding_completed', 'claimed_at', 'price_min', 'price_max', 'accent', 'initials', 'claim_status', 'source_url', 'source_name', 'profile_photo_url', 'professional_handle']
  .map((c) => 'pro_profiles.' + c).join(', ') + ', LEFT(COALESCE(pro_profiles.bio, \'\'), 600) AS bio';
const SHOP_COLUMNS = ['id', 'name', 'city', 'state', 'zip_code', 'latitude', 'longitude', 'claim_status', 'logo_url', 'tagline', 'description', 'profile_published_at', 'booking_url', 'neighborhood']
  .map((c) => 'shops.' + c).join(', ');

function visibleProsSql() {
  let sql = "((pro_profiles.user_id IS NULL AND pro_profiles.claim_status IN ('unclaimed','claim_pending') AND COALESCE(pro_profiles.business_name,'') <> '' AND COALESCE(pro_profiles.city,'') <> '' AND COALESCE(pro_profiles.state,'') <> '' AND COALESCE(pro_profiles.source_url,'') <> '' AND COALESCE(pro_profiles.source_name,'') <> '') OR (pro_profiles.user_id IS NOT NULL AND (pro_profiles.onboarding_completed=1 OR (pro_profiles.claimed_at IS NOT NULL AND COALESCE(pro_profiles.source_url,'') <> '' AND COALESCE(pro_profiles.business_name,'') <> '' AND COALESCE(pro_profiles.city,'') <> '' AND COALESCE(pro_profiles.state,'') <> '')) AND (search_sub.status='active' OR (search_sub.status='trialing' AND search_sub.trial_ends_at > CURRENT_TIMESTAMP) OR (search_sub.status IN ('past_due','unpaid') AND search_sub.past_due_since IS NOT NULL AND search_sub.past_due_since > CURRENT_TIMESTAMP - INTERVAL '7 days'))))";
  if (businessTeam.enabled()) sql = sql.replace("search_sub.status='active'", `EXISTS(SELECT 1 FROM (${businessTeam.coverageSql}) sponsored WHERE sponsored.pro_id=pro_profiles.id) OR search_sub.status='active'`);
  return sql;
}

function likeValue(value) { return '%' + String(value).replace(/[\\%_]/g, (c) => '\\' + c) + '%'; }
// Location text when no center is known ("Springfield" in two states, an unknown place): match by name.
function textLocationFilter(value, table) {
  const parts = String(value || '').split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 2 && parts[0] && /^[A-Za-z]{2}$/.test(parts[1])) return { sql: ` AND LOWER(${table}.city) = LOWER(?) AND UPPER(${table}.state) = ?`, args: [parts[0], parts[1].toUpperCase()] };
  const like = likeValue(value);
  return { sql: ` AND (${table}.city LIKE ? ESCAPE '\\' OR ${table}.state LIKE ? ESCAPE '\\' OR ${table}.zip_code LIKE ? ESCAPE '\\')`, args: [like, like, like] };
}

// Distance pieces for a table with latitude/longitude/zip_code/city/state columns.
function distanceParts(table, area) {
  if (!area) return null;
  const args = [];
  const zipValues = area.zips.length ? area.zips.map((z) => { args.push(z.zip, z.miles); return '(?::text, ?::float8)'; }).join(', ') : "(''::text, NULL::float8)";
  const zipArgs = args.splice(0);
  const cityValues = area.cities.length ? area.cities.map((c) => { args.push(c.city, c.state, c.miles); return '(?::text, ?::text, ?::float8)'; }).join(', ') : "(''::text, ''::text, NULL::float8)";
  const cityArgs = args.splice(0);
  const joins = ` LEFT JOIN (VALUES ${zipValues}) zd(zip, miles) ON zd.zip = LEFT(COALESCE(${table}.zip_code, ''), 5)` +
    ` LEFT JOIN (VALUES ${cityValues}) cd(city, state, miles) ON cd.city = LOWER(${table}.city) AND cd.state = UPPER(${table}.state) AND LEFT(COALESCE(${table}.zip_code, ''), 5) !~ '^[0-9]{5}$'`;
  const exact = `CASE WHEN ${table}.latitude IS NOT NULL AND ${table}.longitude IS NOT NULL THEN ${EARTH_DIAMETER_MILES} * ASIN(LEAST(1, SQRT(POWER(SIN(RADIANS(${table}.latitude - ?) / 2), 2) + COS(RADIANS(?)) * COS(RADIANS(${table}.latitude)) * POWER(SIN(RADIANS(${table}.longitude - ?) / 2), 2)))) END`;
  const exactArgs = [area.latitude, area.latitude, area.longitude];
  const zipStates = area.zipStates || [];
  const states = [...new Set([...area.cities.map((c) => c.state), ...zipStates, ...(area.centerCity ? [area.centerCity.state] : [])])];
  if (!states.length) states.push('');
  const cityNames = [...new Set([...area.cities.map((c) => c.city), ...(area.centerCity ? [area.centerCity.city.toLowerCase()] : [])])];
  return {
    joins, joinArgs: [...zipArgs, ...cityArgs],
    // A pinned listing is measured from its pin even if its ZIP center is closer.
    select: `COALESCE(${exact}, CASE WHEN ${table}.latitude IS NULL OR ${table}.longitude IS NULL THEN COALESCE(zd.miles, cd.miles) END) AS distance_miles, CASE WHEN ${table}.latitude IS NOT NULL AND ${table}.longitude IS NOT NULL THEN 'exact' WHEN zd.miles IS NOT NULL THEN 'zip' WHEN cd.miles IS NOT NULL THEN 'city' END AS distance_kind`,
    selectArgs: exactArgs,
    // A listing filed under the searched city belongs to "<trade> in <city>" even when its ZIP center sits just past
    // the radius (e.g. a Lakewood address in a ZIP that USPS centers in Golden). A real map pin always wins.
    inCity: area.centerCity ? `((${table}.latitude IS NULL OR ${table}.longitude IS NULL) AND LOWER(${table}.city) = ? AND UPPER(${table}.state) = ?)` : 'FALSE',
    inCityArgs: area.centerCity ? [area.centerCity.city.toLowerCase(), area.centerCity.state] : [],
    // Indexable candidate filter: the area's states (idx on UPPER(state)) and then pin box, ZIP list or city list.
    // Without it Postgres would read every row of a 70k-row table to find a few hundred nearby ones.
    prefilter: ` AND UPPER(${table}.state) IN (${states.map(() => '?').join(',')}) AND ((${table}.latitude BETWEEN ? AND ? AND ${table}.longitude BETWEEN ? AND ?)` +
      (area.zips.length ? ` OR LEFT(COALESCE(${table}.zip_code, ''), 5) IN (${area.zips.map(() => '?').join(',')})` : '') +
      (cityNames.length ? ` OR LOWER(${table}.city) IN (${cityNames.map(() => '?').join(',')})` : '') + ')',
    prefilterArgs: [...states, area.box.minLat, area.box.maxLat, area.box.minLon, area.box.maxLon, ...area.zips.map((z) => z.zip), ...cityNames],
  };
}

// Quality-first browse order with nearby listings first inside each step; claimed (paying) profiles stay on top.
function browseOrder(hasArea, soft) {
  return [
    "(claim_status = 'claimed') DESC",
    hasArea ? "CASE distance_kind WHEN 'city' THEN 1 ELSE 0 END" : '',
    hasArea ? 'FLOOR(distance_miles / 2)' : '',
    soft ? 'soft_score DESC' : '',
    'LEAST(workplace_rank, 3)',
    'bookable DESC', 'has_photo DESC',
    hasArea ? 'distance_miles' : 'has_bio DESC',
    'id DESC',
  ].filter(Boolean).join(', ');
}
// Relevance tiers first (service/About Me evidence > name/handle/workplace > trade only), then nearby.
function textOrder(hasArea, diversify = true) {
  return [
    'CASE WHEN search_score >= 80 THEN 3 WHEN search_score >= 40 THEN 2 ELSE 1 END DESC',
    hasArea ? "CASE distance_kind WHEN 'city' THEN 1 ELSE 0 END" : '',
    hasArea ? 'FLOOR(distance_miles / 3)' : '',
    'search_score DESC',
    diversify ? 'LEAST(workplace_rank, 3)' : '',
    hasArea ? 'distance_miles' : '',
    'id DESC',
  ].filter(Boolean).join(', ');
}

function proSearch({ text = '', softText = '', category = '', area = null, locationText = '', filters = {}, limit = 24, offset = 0, countOnly = false }) {
  const textSearch = text ? specialtySearch.buildSearch(text) : null;
  const soft = !textSearch && softText ? specialtySearch.buildSearch(softText) : null;
  const dist = distanceParts('pro_profiles', area);
  const selectArgs = []; const whereArgs = [];
  const selects = [PRO_COLUMNS,
    `${DIRECT_BOOKING_SQL} AS bookable`,
    "(COALESCE(pro_profiles.profile_photo_url, '') <> '') AS has_photo",
    "(LENGTH(TRIM(COALESCE(pro_profiles.bio, ''))) >= 40) AS has_bio",
    "(COALESCE(pro_profiles.license_verified, 0) <> 0) AS verified",
    // Hashed once per query, not once per row.
    'pro_profiles.id IN (SELECT r.pro_id FROM reviews r GROUP BY r.pro_id HAVING AVG(r.rating) >= 4) AS rated_4',
    "pro_profiles.id IN (SELECT mc.pro_id FROM marketing_campaigns mc WHERE mc.status = 'published' AND mc.campaign_type IN ('openings-today','last-minute') AND mc.created_at >= CURRENT_DATE) AS open_today",
    // 1 for the first listed professional at each workplace, 2 for the next... so one busy shop cannot fill page one.
    "ROW_NUMBER() OVER (PARTITION BY LOWER(COALESCE(NULLIF(TRIM(pro_profiles.workplace_name), ''), 'pro-' || pro_profiles.id::text)) ORDER BY pro_profiles.id DESC) AS workplace_rank"];
  if (dist) { selects.push(dist.select, dist.inCity + ' AS in_center_city'); selectArgs.push(...dist.selectArgs, ...dist.inCityArgs); } else selects.push('NULL::float8 AS distance_miles, NULL::text AS distance_kind, FALSE AS in_center_city');
  if (textSearch) {
    const serviceMatch = specialtySearch.predicate('matched.name', textSearch.variants);
    selects.push(`(SELECT matched.name FROM services matched WHERE matched.pro_id = pro_profiles.id AND ${serviceMatch.sql} ORDER BY matched.id LIMIT 1) AS matched_service`, `(${textSearch.order}) AS search_score`);
    selectArgs.push(...serviceMatch.args, ...textSearch.orderArgs);
  } else if (soft) { selects.push(`(${soft.order}) AS soft_score`); selectArgs.push(...soft.orderArgs); }

  let where = ' WHERE ' + visibleProsSql();
  if (category) { where += ' AND EXISTS (SELECT 1 FROM pro_categories pc WHERE pc.pro_id = pro_profiles.id AND pc.category = ?)'; whereArgs.push(category); }
  if (textSearch) { where += ' AND ' + textSearch.where; whereArgs.push(...textSearch.args); }
  if (!dist && locationText) { const loc = textLocationFilter(locationText, 'pro_profiles'); where += loc.sql; whereArgs.push(...loc.args); }
  if (dist) { where += dist.prefilter; whereArgs.push(...dist.prefilterArgs); }
  if (filters.book) where += ' AND ' + DIRECT_BOOKING_SQL;
  if (filters.verified) where += ' AND COALESCE(pro_profiles.license_verified, 0) <> 0';
  if (filters.rating) where += ' AND pro_profiles.id IN (SELECT r.pro_id FROM reviews r GROUP BY r.pro_id HAVING AVG(r.rating) >= 4)';
  if (filters.open) where += " AND pro_profiles.id IN (SELECT mc.pro_id FROM marketing_campaigns mc WHERE mc.status = 'published' AND mc.campaign_type IN ('openings-today','last-minute') AND mc.created_at >= CURRENT_DATE)";

  const inner = `SELECT ${selects.join(', ')} FROM pro_profiles LEFT JOIN subscriptions search_sub ON search_sub.pro_id = pro_profiles.id${dist ? dist.joins : ''}${where}`;
  const innerArgs = [...selectArgs, ...(dist ? dist.joinArgs : []), ...whereArgs];
  const radiusWhere = dist ? ' WHERE (c.distance_miles <= ? OR c.in_center_city)' : '';
  const radiusArgs = dist ? [area.radius] : [];
  if (countOnly) return { sql: `SELECT COUNT(*) AS n FROM (${inner}) c${radiusWhere}`, args: [...innerArgs, ...radiusArgs] };
  const order = textSearch ? textOrder(Boolean(dist)) : browseOrder(Boolean(dist), Boolean(soft));
  const sql = `SELECT c.*, COUNT(*) OVER () AS total_count, COUNT(*) FILTER (WHERE c.bookable) OVER () AS bookable_count, COUNT(*) FILTER (WHERE c.verified) OVER () AS verified_count, COUNT(*) FILTER (WHERE c.rated_4) OVER () AS rated_count, COUNT(*) FILTER (WHERE c.open_today) OVER () AS open_count FROM (${inner}) c${radiusWhere} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number(offset)}`;
  return { sql, args: [...innerArgs, ...radiusArgs], textSearch };
}

// Shops carry categories in shop_categories; colorists work in hair salons, so a colorist search includes them.
function shopCategories(category) {
  if (!category) return [];
  if (category === 'colorist') return ['colorist', 'stylist'];
  return [category];
}
function shopSearch({ text = '', softText = '', category = '', area = null, locationText = '', filters = {}, limit = 24, offset = 0, countOnly = false }) {
  const dist = distanceParts('shops', area);
  const selectArgs = []; const whereArgs = [];
  const searchable = "shops.name || CASE WHEN shops.profile_published_at IS NOT NULL THEN ' ' || COALESCE(shops.tagline, '') || ' ' || COALESCE(shops.specialties::text, '') ELSE '' END";
  const selects = [SHOP_COLUMNS, "(shops.booking_url LIKE 'https://%') AS bookable"];
  if (dist) { selects.push(dist.select, dist.inCity + ' AS in_center_city'); selectArgs.push(...dist.selectArgs, ...dist.inCityArgs); } else selects.push('NULL::float8 AS distance_miles, NULL::text AS distance_kind, FALSE AS in_center_city');
  let where = " WHERE COALESCE(shops.operational_status, 'uncertain') <> 'closed' AND " + require('./shop-approval').publicSql('shops');
  const cats = shopCategories(category);
  if (cats.length) { where += ` AND EXISTS (SELECT 1 FROM shop_categories sc WHERE sc.shop_id = shops.id AND sc.category IN (${cats.map(() => '?').join(',')}))`; whereArgs.push(...cats); }
  let scored = false;
  const scoreText = text || softText;
  if (scoreText) {
    const variants = specialtySearch.variants(scoreText);
    const name = specialtySearch.predicate('shops.name', variants);
    const page = specialtySearch.predicate(searchable, variants);
    const inferred = text ? shopInferredCategories(text) : [];
    const parts = [`CASE WHEN ${name.sql} THEN 60 ELSE 0 END`, `CASE WHEN ${page.sql} THEN 50 ELSE 0 END`];
    selectArgs.push(...name.args, ...page.args);
    if (inferred.length) { parts.push(`CASE WHEN EXISTS (SELECT 1 FROM shop_categories ic WHERE ic.shop_id = shops.id AND ic.category IN (${inferred.map(() => '?').join(',')})) THEN 20 ELSE 0 END`); selectArgs.push(...inferred); }
    selects.push(`(${parts.join(' + ')}) AS search_score`); scored = true;
    if (text) {
      const conds = [name.sql, page.sql]; whereArgs.push(...name.args, ...page.args);
      if (inferred.length) { conds.push(`EXISTS (SELECT 1 FROM shop_categories ic2 WHERE ic2.shop_id = shops.id AND ic2.category IN (${inferred.map(() => '?').join(',')}))`); whereArgs.push(...inferred); }
      where += ' AND (' + conds.join(' OR ') + ')';
    }
  } else selects.push('0 AS search_score');
  if (!dist && locationText) { const loc = textLocationFilter(locationText, 'shops'); where += loc.sql; whereArgs.push(...loc.args); }
  if (dist) { where += dist.prefilter; whereArgs.push(...dist.prefilterArgs); }
  if (filters.book) where += " AND shops.booking_url LIKE 'https://%'";
  // Ratings, licence checks and same-day openings are professional data; businesses never match those filters.
  if (filters.rating || filters.verified || filters.open) where += ' AND 1=0';
  const inner = `SELECT ${selects.join(', ')} FROM shops${dist ? dist.joins : ''}${where}`;
  const innerArgs = [...selectArgs, ...(dist ? dist.joinArgs : []), ...whereArgs];
  const radiusWhere = dist ? ' WHERE (c.distance_miles <= ? OR c.in_center_city)' : '';
  const radiusArgs = dist ? [area.radius] : [];
  if (countOnly) return { sql: `SELECT COUNT(*) AS n FROM (${inner}) c${radiusWhere}`, args: [...innerArgs, ...radiusArgs] };
  const order = text && scored
    ? textOrder(Boolean(dist), false)
    : ["(claim_status = 'claimed' AND profile_published_at IS NOT NULL) DESC", dist ? "CASE distance_kind WHEN 'city' THEN 1 ELSE 0 END" : '', dist ? 'FLOOR(distance_miles / 2)' : '', 'search_score DESC', 'bookable DESC', dist ? 'distance_miles' : '', 'id DESC'].filter(Boolean).join(', ');
  const sql = `SELECT c.*, COUNT(*) OVER () AS total_count FROM (${inner}) c${radiusWhere} ORDER BY ${order} LIMIT ${Number(limit)} OFFSET ${Number(offset)}`;
  return { sql, args: [...innerArgs, ...radiusArgs] };
}
function shopInferredCategories(text) {
  const cats = specialtySearch.inferredCategories(text);
  return [...new Set(cats.flatMap((c) => shopCategories(c)))];
}

function run(query) { return db.prepare(query.sql).all(...query.args); }
function count(query) { const row = db.prepare(query.sql).get(...query.args); return row ? Number(row.n) || 0 : 0; }

module.exports = { PRO_COLUMNS, SHOP_COLUMNS, proSearch, shopSearch, run, count, textLocationFilter, visibleProsSql, DIRECT_BOOKING_SQL };
