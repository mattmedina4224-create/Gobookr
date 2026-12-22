'use strict';

const db = require('../db');
const zipcodes = require('zipcodes');

const RADIUS_VALUES = new Set([1, 2, 3, 4, 5, 7, 9, 11, 13, 15, 17, 19]);
const EARTH_RADIUS_MILES = 3958.7613;

function validCoordinate(value, min, max) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= min && number <= max ? number : null;
}

function parseRadius(value) {
  const radius = Number(value);
  return RADIUS_VALUES.has(radius) ? radius : null;
}

function radians(value) { return (value * Math.PI) / 180; }
function boundingBox(latitudeValue, longitudeValue, radiusValue) {
  const latitude = validCoordinate(latitudeValue, -90, 90); const longitude = validCoordinate(longitudeValue, -180, 180); const radius = parseRadius(radiusValue);
  if (latitude === null || longitude === null || radius === null) return null;
  const latDelta = radius / 69; const cosLat = Math.max(Math.cos(radians(latitude)), 0.01); const lonDelta = radius / (69.172 * cosLat);
  return { minLat: Math.max(-90, latitude - latDelta), maxLat: Math.min(90, latitude + latDelta), minLon: Math.max(-180, longitude - lonDelta), maxLon: Math.min(180, longitude + lonDelta) };
}
function milesBetween(lat1, lon1, lat2, lon2) {
  const dLat = radians(lat2 - lat1);
  const dLon = radians(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLon / 2) ** 2;
  return EARTH_RADIUS_MILES * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// Municipalities that USPS ZIP data files under a neighboring post-office name (so zipcodes.lookupByName finds
// nothing for them), with their approximate centers. Colorado is Tovara's launch market; add others as listings grow.
const EXTRA_PLACES = [
  ['Lakewood', 'CO', 39.7047, -105.0814], ['Centennial', 'CO', 39.5807, -104.8772], ['Edgewater', 'CO', 39.7531, -105.0642],
  ['Glendale', 'CO', 39.7050, -104.9336], ['Greenwood Village', 'CO', 39.6172, -104.9508], ['Highlands Ranch', 'CO', 39.5539, -104.9694],
  ['Northglenn', 'CO', 39.8961, -104.9811], ['Sheridan', 'CO', 39.6472, -105.0253], ['Federal Heights', 'CO', 39.8514, -105.0153],
  ['Cherry Hills Village', 'CO', 39.6417, -104.9594], ['Thornton', 'CO', 39.8680, -104.9719], ['Lone Tree', 'CO', 39.5361, -104.8970],
  ['Superior', 'CO', 39.9528, -105.1686], ['Louisville', 'CO', 39.9778, -105.1319], ['Erie', 'CO', 40.0503, -105.0500],
  ['Castle Pines', 'CO', 39.4717, -104.8961], ['Wheat Ridge', 'CO', 39.7661, -105.0772], ['Englewood', 'CO', 39.6478, -104.9878],
  ['Littleton', 'CO', 39.6133, -105.0166], ['Aurora', 'CO', 39.7294, -104.8319], ['Denver', 'CO', 39.7392, -104.9903],
  ['Westminster', 'CO', 39.8367, -105.0372], ['Arvada', 'CO', 39.8028, -105.0875], ['Commerce City', 'CO', 39.8083, -104.9339],
  ['Broomfield', 'CO', 39.9205, -105.0867], ['Golden', 'CO', 39.7555, -105.2211], ['Parker', 'CO', 39.5186, -104.7614],
  ['Castle Rock', 'CO', 39.3722, -104.8561], ['Boulder', 'CO', 40.0150, -105.2705],
].map(([city, state, latitude, longitude]) => ({ city, state, latitude, longitude, key: city.toLowerCase() + '|' + state }));
const EXTRA_BY_KEY = new Map(EXTRA_PLACES.map((p) => [p.key, p]));

// City centers computed once from the bundled ZIP table: { 'denver|CO' -> {city,state,latitude,longitude,zips} }.
let cityIndex = null;
function cities() {
  if (cityIndex) return cityIndex;
  const acc = new Map();
  for (const code of Object.values(zipcodes.codes)) {
    if (!code || !code.city || !code.state || !Number.isFinite(Number(code.latitude))) continue;
    const key = code.city.toLowerCase() + '|' + code.state;
    const item = acc.get(key) || { city: code.city, state: code.state, lat: 0, lon: 0, zips: 0 };
    item.lat += Number(code.latitude); item.lon += Number(code.longitude); item.zips += 1; acc.set(key, item);
  }
  cityIndex = new Map();
  for (const [key, v] of acc) cityIndex.set(key, { city: v.city, state: v.state, latitude: v.lat / v.zips, longitude: v.lon / v.zips, zips: v.zips });
  // Curated centers win: a ZIP average can sit far from a city's middle.
  for (const p of EXTRA_PLACES) cityIndex.set(p.key, { city: p.city, state: p.state, latitude: p.latitude, longitude: p.longitude, zips: Math.max(12, (cityIndex.get(p.key) || {}).zips || 0) });
  return cityIndex;
}
function cityCenter(city, state) { return cities().get(String(city || '').trim().toLowerCase() + '|' + String(state || '').trim().toUpperCase()) || null; }
function statesForCity(city) {
  const name = String(city || '').trim().toLowerCase(); const found = [];
  if (!name) return found;
  for (const [key, v] of cities()) if (key.startsWith(name + '|')) found.push(v);
  return found;
}
// "Aurora CO" / "aurora, colorado" -> "Aurora, CO" (only when the tail really is a state).
function tidyPlace(value) {
  const text = String(value || '').trim().replace(/\s+/g, ' ');
  if (text.includes(',')) return text;
  const m = text.match(/^(.*\S)\s+([A-Za-z]{2})$/);
  if (m && zipcodes.states.abbr[m[2].toUpperCase()]) return m[1] + ', ' + m[2].toUpperCase();
  const long = text.match(/^(.*\S)\s+(colorado|california|texas|florida|new york|arizona|utah|illinois|washington|oregon|nevada|georgia)$/i);
  if (long) { const abbr = zipcodes.states.normalize(long[2]); if (abbr) return long[1] + ', ' + abbr; }
  return text;
}
// True when the words name a known US city (optionally with a state). Used to split "nails denver".
function isKnownPlace(text) {
  const tidy = tidyPlace(String(text || '').replace(/,/g, ' ').trim());
  if (/^\d{5}$/.test(tidy)) return Boolean(zipcodes.lookup(tidy));
  const [city, state] = tidy.split(',').map((x) => x.trim());
  if (!city || city.length < 3) return false;
  if (state) return Boolean(cityCenter(city, state));
  return statesForCity(city).length > 0;
}

function resolveSearchCenter(value) {
  const text = tidyPlace(value);
  if (!text) return null;
  if (/^\d{5}$/.test(text)) {
    const match = zipcodes.lookup(text);
    return match ? { latitude: Number(match.latitude), longitude: Number(match.longitude), city: match.city, state: match.state, zip: text, label: `${match.city}, ${match.state}` } : null;
  }

  const parts = text.split(',').map((part) => part.trim()).filter(Boolean);
  const city = parts[0];
  let state = parts[1] || '';
  if (!state) {
    const known = db.prepare('SELECT DISTINCT UPPER(state) AS state FROM pro_profiles WHERE LOWER(city) = LOWER(?) AND state IS NOT NULL AND state != ? LIMIT 2').all(city, '');
    // Never silently choose one of two states with the same city name.
    if (known.length > 1) return null;
    state = known.length ? String(known[0].state || '').trim() : '';
  }
  if (!city || !state) return null;
  state = zipcodes.states.normalize(state);
  if (!state || !zipcodes.states.abbr[state]) return null;
  const center = cityCenter(city, state);
  if (!center) return null;
  return { latitude: center.latitude, longitude: center.longitude, city: center.city, state, label: `${center.city}, ${state}` };
}

// ZIP centers bucketed by whole-degree cell so a radius lookup touches a few hundred rows, not 44,000.
let zipGrid = null;
function* zipsInBox(box) {
  if (!zipGrid) {
    zipGrid = new Map();
    for (const code of Object.values(zipcodes.codes)) {
      const la = Number(code.latitude); const lo = Number(code.longitude);
      if (!Number.isFinite(la) || !Number.isFinite(lo)) continue;
      const key = Math.floor(la) + ':' + Math.floor(lo);
      if (!zipGrid.has(key)) zipGrid.set(key, []);
      zipGrid.get(key).push(code);
    }
  }
  for (let la = Math.floor(box.minLat); la <= Math.floor(box.maxLat); la++)
    for (let lo = Math.floor(box.minLon); lo <= Math.floor(box.maxLon); lo++) yield* (zipGrid.get(la + ':' + lo) || []);
}

// Everything a radius search needs to place listings that have no map pin yet, computed from bundled ZIP data
// (no network, no database): ZIP centers and city centers within `radius` miles of the search center.
// Listings with exact coordinates use them; otherwise their ZIP center; otherwise their city center.
function searchArea(latitude, longitude, radius) {
  const lat = validCoordinate(latitude, -90, 90); const lon = validCoordinate(longitude, -180, 180); const miles = parseRadius(radius);
  if (lat === null || lon === null || miles === null) return null;
  const box = boundingBox(lat, lon, miles);
  const zips = [];
  for (const code of zipsInBox(box)) {
    const zLat = Number(code.latitude); const zLon = Number(code.longitude);
    if (!(zLat >= box.minLat && zLat <= box.maxLat && zLon >= box.minLon && zLon <= box.maxLon)) continue;
    const d = milesBetween(lat, lon, zLat, zLon);
    if (d <= miles) zips.push({ zip: code.zip, state: code.state, miles: Math.round(d * 100) / 100 });
  }
  const cityList = [];
  for (const c of cities().values()) {
    if (!(c.latitude >= box.minLat && c.latitude <= box.maxLat && c.longitude >= box.minLon && c.longitude <= box.maxLon)) continue;
    const d = milesBetween(lat, lon, c.latitude, c.longitude);
    if (d <= miles) cityList.push({ city: c.city.toLowerCase(), state: c.state, miles: Math.round(d * 100) / 100 });
  }
  zips.sort((a, b) => a.miles - b.miles); cityList.sort((a, b) => a.miles - b.miles);
  // Bounded so a 19-mile search in a dense metro stays a small parameter list.
  const kept = zips.slice(0, 400);
  return { latitude: lat, longitude: lon, radius: miles, box, zips: kept, zipStates: [...new Set(kept.map((z) => z.state))], cities: cityList.slice(0, 120) };
}

// City and ZIP suggestions for the Where box. Bigger places (more ZIP codes) first; Colorado first while it is the
// launch market. Pure in-memory lookup.
function suggestPlaces(query, limit = 6) {
  const text = String(query || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return [];
  if (/^\d{2,5}$/.test(text)) {
    const out = [];
    for (const code of Object.values(zipcodes.codes)) {
      if (code.zip.startsWith(text)) out.push({ label: code.zip, detail: `${code.city}, ${code.state}`, value: code.zip, state: code.state });
      if (out.length > 200) break;
    }
    return out.sort((a, b) => (b.state === 'CO') - (a.state === 'CO') || a.value.localeCompare(b.value)).slice(0, limit);
  }
  if (text.length < 2) return [];
  const [cityPart, statePart] = text.split(',').map((x) => x.trim());
  const scored = [];
  for (const c of cities().values()) {
    const name = c.city.toLowerCase();
    if (!name.startsWith(cityPart) && !name.includes(' ' + cityPart)) continue;
    if (statePart && !c.state.toLowerCase().startsWith(statePart)) continue;
    const score = (name === cityPart ? 60 : 0) + (name.startsWith(cityPart) ? 200 : 0) + (c.state === 'CO' ? 150 : 0) + Math.min(c.zips, 80);
    scored.push({ score, label: `${c.city}, ${c.state}`, value: `${c.city}, ${c.state}` });
  }
  return scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, limit).map(({ label, value }) => ({ label, value }));
}

function cityOnlyFilter(center) {
  if (!center || !center.city || !center.state) return null;
  // This is a separate city/ZIP match, not an approximate distance match.
  const location = center.zip ? 'zip_code = ?' : 'LOWER(city) = LOWER(?)';
  return {
    sql: `(latitude IS NULL OR longitude IS NULL) AND ${location} AND UPPER(state) = ?`,
    args: [center.zip || center.city, center.state],
    label: center.zip || `${center.city}, ${center.state}`,
  };
}

async function filterByRadius(profiles, latitudeValue, longitudeValue, radiusValue) {
  const latitude = validCoordinate(latitudeValue, -90, 90);
  const longitude = validCoordinate(longitudeValue, -180, 180);
  const radius = parseRadius(radiusValue);
  if (latitude === null || longitude === null || radius === null) return { active: false, profiles };

  // Coordinate enrichment belongs in the backfill job, never in a customer request.
  const filtered = profiles
    .map((profile) => {
      const proLat = validCoordinate(profile.latitude, -90, 90);
      const proLon = validCoordinate(profile.longitude, -180, 180);
      if (proLat === null || proLon === null) return null;
      const distanceMiles = milesBetween(latitude, longitude, proLat, proLon);
      return distanceMiles <= radius ? { ...profile, distanceMiles } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceMiles - b.distanceMiles);
  return { active: true, profiles: filtered, latitude, longitude, radius };
}

async function filterBusinessesByRadius(businesses, latitudeValue, longitudeValue, radiusValue) {
  const latitude = validCoordinate(latitudeValue, -90, 90);
  const longitude = validCoordinate(longitudeValue, -180, 180);
  const radius = parseRadius(radiusValue);
  if (latitude === null || longitude === null || radius === null) return { active: false, businesses };

  const filtered = businesses
    .map((business) => {
      const itemLat = validCoordinate(business.latitude, -90, 90);
      const itemLon = validCoordinate(business.longitude, -180, 180);
      if (itemLat === null || itemLon === null) return null;
      const distanceMiles = milesBetween(latitude, longitude, itemLat, itemLon);
      return distanceMiles <= radius ? { ...business, distanceMiles } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.distanceMiles - b.distanceMiles);
  return { active: true, businesses: filtered, latitude, longitude, radius };
}

module.exports = { RADIUS_VALUES, parseRadius, milesBetween, boundingBox, resolveSearchCenter, cityOnlyFilter, filterByRadius, filterBusinessesByRadius, searchArea, suggestPlaces, isKnownPlace, tidyPlace, cityCenter, statesForCity };
