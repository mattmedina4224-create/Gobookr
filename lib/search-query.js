'use strict';
// Query understanding for customer search. Pure functions, no database access.
//
// A customer types one free-text line. This turns it into:
//   - a profession (category) when the words name a trade ("barbers", "nail salon", "lashes"),
//   - a place when the line carries one ("barber in aurora", "skin fade 80206"),
//   - the remaining service/specialty/name text, and
//   - a spelling correction against Tovara's service vocabulary ("balyage" -> "balayage"),
//     used only when the original words find nothing.
const { entries: catalogEntries, aliasGroups } = require('./service-catalog');
const { PROFESSIONAL_CATEGORIES } = require('./pro-categories');

function normalize(text) {
  return String(text || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/grey/g, 'gray').replace(/colour/g, 'color').replace(/[’']/g, '').replace(/[^a-z0-9@_.\s-]/g, ' ')
    .replace(/[-–—_.]/g, ' ').replace(/\s+/g, ' ').trim();
}
function singular(word) {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}
function words(text) { return normalize(text).split(' ').filter(Boolean); }

// Words that name a trade. Matching any of these phrases (and nothing else besides a place) means the customer
// wants everyone in that profession, not only listings that happen to repeat the word in their name.
const PROFESSION_PHRASES = {
  barber: ['barber', 'barbers', 'barbershop', 'barber shop', 'barbershops', 'mens barber'],
  stylist: ['stylist', 'hair stylist', 'hairstylist', 'hairdresser', 'hair salon', 'salon', 'hair', 'beauty salon'],
  colorist: ['colorist', 'hair colorist', 'hair color', 'color specialist'],
  nail_technician: ['nail', 'nails', 'nail tech', 'nail technician', 'nail salon', 'manicurist', 'nail artist', 'nail spa'],
  eyelash_technician: ['lash', 'lashes', 'eyelash', 'eyelashes', 'lash tech', 'lash artist', 'lash technician', 'lash studio', 'lash extension', 'lash extensions', 'eyelash extension', 'eyelash extensions'],
  eyebrow_technician: ['brow', 'brows', 'eyebrow', 'eyebrows', 'brow artist', 'brow tech', 'brow bar', 'brow studio'],
  waxing_specialist: ['wax', 'waxing', 'waxer', 'wax specialist', 'waxing specialist', 'wax studio', 'wax salon'],
  esthetician: ['esthetician', 'aesthetician', 'facial', 'facials', 'skincare', 'skin care', 'skin', 'esthetics', 'aesthetics', 'skin clinic'],
  spray_tan_specialist: ['spray tan', 'spray tanning', 'tan', 'tanning', 'airbrush tan', 'sunless tan'],
  permanent_makeup_artist: ['pmu', 'permanent makeup', 'permanent make up', 'cosmetic tattoo', 'pmu artist'],
  threading_specialist: ['threading', 'threader', 'eyebrow threading', 'brow threading'],
  tattoo_artist: ['tattoo', 'tattoos', 'tattoo artist', 'tattoo shop', 'tattoo studio', 'tattoo parlor', 'tattooist', 'tattoo parlour'],
  massage_therapist: ['massage', 'massages', 'massage therapist', 'massage therapy', 'lmt', 'masseuse', 'masseur', 'bodywork'],
  makeup_artist: ['makeup', 'make up', 'makeup artist', 'make up artist', 'mua'],
  wedding_services: ['wedding', 'weddings', 'bridal', 'bride', 'wedding beauty'],
};
const CATEGORY_VALUES = new Set(PROFESSIONAL_CATEGORIES.map((c) => c.value));
const phraseIndex = new Map();
for (const [category, phrases] of Object.entries(PROFESSION_PHRASES)) {
  if (!CATEGORY_VALUES.has(category)) continue;
  for (const phrase of phrases) phraseIndex.set(words(phrase).map(singular).join(' '), category);
}
for (const c of PROFESSIONAL_CATEGORIES) {
  phraseIndex.set(words(c.label).map(singular).join(' '), c.value);
  phraseIndex.set(words(c.plural).map(singular).join(' '), c.value);
}
const FILLER = new Set(['a', 'an', 'the', 'best', 'good', 'top', 'local', 'cheap', 'affordable', 'find', 'looking', 'for', 'me', 'my', 'near', 'nearby', 'in', 'around', 'close', 'to', 'by', 'at']);

// The profession a whole phrase names, or '' (e.g. "nail salon" -> nail_technician, "balayage" -> '').
function professionFor(text) {
  const list = words(text).map(singular).filter((w) => !FILLER.has(w));
  if (!list.length) return '';
  return phraseIndex.get(list.join(' ')) || '';
}

// "barber in aurora", "lashes near 80206", "skin fade 80206", "nails denver co" -> place split off the end.
const HERE = /^(me|you|here|my location|current location)$/i;
function splitPlace(text, isPlace) {
  const raw = String(text || '').trim();
  const nearMe = raw.match(/^(.*?)\s+(?:near|around|close to)\s+(me|here|my location)\s*$/i);
  if (nearMe && nearMe[1].trim()) return { text: nearMe[1].trim(), place: '', nearMe: true };
  const zip = raw.match(/(?:^|\s)(\d{5})(?:-\d{4})?\s*$/);
  if (zip) return { text: raw.slice(0, zip.index).replace(/\b(in|near|around|by)\s*$/i, '').trim(), place: zip[1] };
  const marker = raw.match(/^(.*?)\s+(?:in|near|around)\s+([A-Za-z][A-Za-z .'-]{1,40}(?:,\s*[A-Za-z]{2})?)\s*$/i);
  if (marker && marker[1].trim() && !HERE.test(marker[2].trim())) return { text: marker[1].trim(), place: marker[2].trim() };
  // "nails denver", "barber aurora co": a trailing known place name with no "in".
  if (typeof isPlace === 'function') {
    const parts = raw.split(/\s+/);
    for (let take = Math.min(4, parts.length - 1); take >= 1; take--) {
      const tail = parts.slice(-take).join(' ').replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      const head = parts.slice(0, -take).join(' ').trim();
      // Only when the rest is a trade or a catalog service, so names like "Hair by Valorie Rose" stay names.
      if (head && isPlace(tail) && (professionFor(head) || isServicePhrase(head))) return { text: head, place: tail };
    }
  }
  return { text: raw, place: '' };
}

function isServicePhrase(text) {
  const want = words(text).map(singular);
  if (!want.length) return false;
  return catalogEntries.some((e) => [e.label, ...(e.aliases || [])].some((l) => { const have = words(l).map(singular); return want.every((w) => have.includes(w)); }));
}

// ---- Spelling tolerance -------------------------------------------------------------------------------------------
// Vocabulary: every word in the service catalog, its aliases and the profession phrases. Names are never "corrected".
let vocabulary = null;
function vocab() {
  if (vocabulary) return vocabulary;
  const set = new Set();
  const add = (text) => { for (const w of words(text)) if (w.length >= 3 && !/\d/.test(w)) { set.add(w); set.add(singular(w)); } };
  for (const e of catalogEntries) { add(e.label); for (const a of e.aliases || []) add(a); }
  for (const g of aliasGroups) for (const a of g) add(a);
  for (const phrases of Object.values(PROFESSION_PHRASES)) for (const p of phrases) add(p);
  for (const c of PROFESSIONAL_CATEGORIES) { add(c.label); add(c.plural); }
  vocabulary = [...set];
  return vocabulary;
}
// Damerau-Levenshtein (optimal string alignment) with an early exit above `max`.
function editDistance(a, b, max = 2) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows = [];
  for (let i = 0; i <= a.length; i++) { rows.push(new Array(b.length + 1).fill(0)); rows[i][0] = i; }
  for (let j = 0; j <= b.length; j++) rows[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let best = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, rows[i - 2][j - 2] + 1);
      rows[i][j] = v; if (v < best) best = v;
    }
    if (best > max) return max + 1;
  }
  return rows[a.length][b.length];
}
function allowedEdits(word) { return word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0; }
function correctWord(word) {
  const list = vocab();
  if (list.includes(word) || list.includes(singular(word))) return word;
  const max = allowedEdits(word);
  if (!max) return word;
  let best = null; let bestDistance = max + 1;
  for (const candidate of list) {
    if (Math.abs(candidate.length - word.length) > max) continue;
    const d = editDistance(word, candidate, max);
    // Prefer the closer word; on a tie keep the one that shares the first letter (typos rarely start wrong).
    if (d < bestDistance || (d === bestDistance && best && best[0] !== word[0] && candidate[0] === word[0])) { best = candidate; bestDistance = d; }
  }
  return best && bestDistance <= max ? best : word;
}
// Returns the corrected phrase, or '' when nothing changed or the text looks like a name/handle.
function correct(text) {
  const raw = normalize(text);
  if (!raw || raw.startsWith('@') || raw.length > 60) return '';
  const list = raw.split(' ');
  const fixed = list.map((w) => (/\d/.test(w) ? w : correctWord(w)));
  const changed = fixed.some((w, i) => w !== list[i]);
  return changed ? fixed.join(' ') : '';
}

// The full interpretation of one search box submission.
function understand({ q = '', city = '', category = '' } = {}, { isPlace } = {}) {
  let text = String(q || '').trim().slice(0, 100);
  let place = String(city || '').trim().slice(0, 100);
  let placeFromQuery = '';
  let nearMe = false;
  if (!place && text) {
    const split = splitPlace(text, isPlace);
    if (split.place) { placeFromQuery = split.place; place = split.place; text = split.text; }
    else if (split.nearMe) { nearMe = true; text = split.text; }
  }
  let profession = category && CATEGORY_VALUES.has(category) ? category : '';
  let professionFromQuery = '';
  if (text && !text.startsWith('@')) {
    // Typing a trade replaces a previously chosen one ("nails" after browsing barbers).
    const named = professionFor(text);
    if (named) { professionFromQuery = named; profession = named; }
  }
  return {
    text: professionFromQuery ? '' : text, // a pure trade search browses the whole profession
    softText: professionFromQuery ? text : '', // ...but listings that repeat the words still rank first
    category: profession,
    professionFromQuery,
    place,
    placeFromQuery,
    nearMe,
  };
}

module.exports = { normalize, words, singular, professionFor, splitPlace, correct, correctWord, editDistance, understand, PROFESSION_PHRASES };
