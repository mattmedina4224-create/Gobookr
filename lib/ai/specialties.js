'use strict';

// Tovara's curated specialty list. pro_specialties only accepts these slugs (database CHECK
// constraint), so the AI may only suggest from this list. `terms` decide whether a specialty is
// actually mentioned in a professional's own details (shown as "Mentioned in your details").

const SPECIALTIES = [
  ['black-gray-realism', 'Black and gray realism', ['tattoo_artist'], ['black and gray realism', 'black and grey realism', 'black & gray realism', 'black & grey realism']],
  ['fine-line', 'Fine line tattoos', ['tattoo_artist'], ['fine line', 'fineline', 'fine-line']],
  ['traditional-tattoos', 'Traditional tattoos', ['tattoo_artist'], ['traditional tattoo', 'american traditional', 'old school tattoo']],
  ['color-realism', 'Color realism', ['tattoo_artist'], ['color realism', 'colour realism']],
  ['razor-fade', 'Razor fades', ['barber'], ['razor fade']],
  ['skin-fade', 'Skin fades', ['barber'], ['skin fade', 'bald fade', 'zero fade']],
  ['beard-shaping', 'Beard shaping', ['barber'], ['beard shaping', 'beard shape', 'beard sculpt']],
  ['balayage', 'Balayage', ['colorist', 'stylist'], ['balayage', 'foilyage']],
  ['curly-hair', 'Curly hair', ['stylist'], ['curly hair', 'curly cut', 'curly haircut', 'curl cut', 'deva cut', 'rezo cut']],
  ['hair-extensions', 'Hair extensions', ['stylist'], ['hair extensions', 'extensions', 'tape in', 'tape-in', 'sew in', 'sew-in', 'hand tied', 'hand-tied']],
  ['blonding', 'Blonding', ['colorist', 'stylist'], ['blonding', 'blonde', 'platinum']],
  ['color-correction', 'Color correction', ['colorist'], ['color correction', 'colour correction']],
  ['natural-hair', 'Natural hair', ['stylist'], ['natural hair', 'silk press', 'twist out', 'loc retwist', 'locs']],
  ['braids', 'Braids', ['stylist'], ['braids', 'box braids', 'knotless', 'cornrows']],
  ['russian-manicure', 'Russian manicures', ['nail_technician'], ['russian manicure', 'e-file manicure', 'efile manicure']],
  ['gel-nails', 'Gel nails', ['nail_technician'], ['gel manicure', 'gel nails', 'gel polish', 'gel-x', 'gel x', 'builder gel', 'biab']],
  ['nail-art', 'Nail art', ['nail_technician'], ['nail art', 'nail design']],
  ['acrylic-nails', 'Acrylic nails', ['nail_technician'], ['acrylic nails', 'acrylic full set', 'acrylic fill', 'acrylics']],
  ['lash-extensions', 'Lash extensions', ['eyelash_technician'], ['lash extensions', 'eyelash extensions', 'classic lashes', 'hybrid lashes', 'volume lashes']],
  ['lash-lift', 'Lash lifts', ['eyelash_technician'], ['lash lift', 'eyelash lift']],
  ['brow-lamination', 'Brow lamination', ['eyebrow_technician'], ['brow lamination', 'eyebrow lamination']],
  ['brow-shaping', 'Brow shaping', ['eyebrow_technician', 'waxing_specialist'], ['brow shaping', 'eyebrow shaping', 'brow wax', 'eyebrow wax', 'brow threading']],
  ['brazilian-wax', 'Brazilian waxing', ['waxing_specialist'], ['brazilian wax', 'brazilian waxing']],
  ['sugaring', 'Sugaring', ['waxing_specialist'], ['sugaring', 'sugar wax']],
  ['deep-tissue', 'Deep tissue massage', ['massage_therapist'], ['deep tissue']],
  ['sports-massage', 'Sports massage', ['massage_therapist'], ['sports massage']],
  ['prenatal-massage', 'Prenatal massage', ['massage_therapist'], ['prenatal massage', 'pregnancy massage']],
  ['bridal-makeup', 'Bridal makeup', ['makeup_artist', 'wedding_services'], ['bridal makeup', 'wedding makeup']],
  ['bridal-hair', 'Bridal hair', ['stylist', 'wedding_services'], ['bridal hair', 'wedding hair', 'bridal updo']],
].map(([slug, label, categories, terms]) => ({ slug, label, categories, terms }));

const BY_SLUG = new Map(SPECIALTIES.map((s) => [s.slug, s]));
function labelFor(slug) { const s = BY_SLUG.get(String(slug)); return s ? s.label : ''; }
function forCategories(categories) {
  const cats = new Set((categories || []).map(String));
  return SPECIALTIES.filter((s) => s.categories.some((c) => cats.has(c)));
}

module.exports = { SPECIALTIES, BY_SLUG, labelFor, forCategories };
