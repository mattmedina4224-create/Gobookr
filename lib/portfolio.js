'use strict';
// Portfolio ordering and the featured (cover) photo. Order is the professional's; the cover is chosen separately.
// Portfolio ordering and the featured photo. Works before and after db/migrations/20261220_portfolio_order_featured.sql:
// until the columns exist, photos keep the original newest-first order and reorder/feature report "not available".
const db = require('../db');

let ordering = null; // null = unknown, true/false once checked (one cheap query per process)
function orderingSupported() {
  if (ordering !== null) return ordering;
  try { db.prepare('SELECT sort_order, is_featured FROM portfolio_items WHERE 1 = 0').all(); ordering = true; }
  catch (_) { ordering = false; }
  return ordering;
}

const COLUMNS = 'id, pro_id, caption, image_url';
function load(proId) {
  if (orderingSupported()) {
    return db.prepare(`SELECT ${COLUMNS}, sort_order, is_featured FROM portfolio_items WHERE pro_id = ? ORDER BY sort_order ASC NULLS LAST, id DESC`).all(proId)
      .map((row) => ({ ...row, is_featured: row.is_featured === true || row.is_featured === 1 || row.is_featured === 't' }));
  }
  return db.prepare(`SELECT ${COLUMNS} FROM portfolio_items WHERE pro_id = ? ORDER BY id DESC`).all(proId).map((row) => ({ ...row, is_featured: false }));
}

// ids: the professional's photo ids in the new order. Only their own photos are touched; unknown ids are ignored,
// and photos missing from the list keep their relative order after the listed ones.
function setOrder(proId, ids) {
  if (!orderingSupported()) return { ok: false, reason: 'unavailable' };
  const own = db.prepare('SELECT id FROM portfolio_items WHERE pro_id = ? ORDER BY sort_order ASC NULLS LAST, id DESC').all(proId).map((r) => Number(r.id));
  const ownSet = new Set(own);
  const wanted = [...new Set((ids || []).map(Number).filter((id) => ownSet.has(id)))];
  const finalOrder = wanted.concat(own.filter((id) => !wanted.includes(id)));
  if (!finalOrder.length) return { ok: true, order: [] };
  const values = finalOrder.map((id, i) => `(${Number(id)}, ${i + 1})`).join(', ');
  db.prepare(`UPDATE portfolio_items SET sort_order = v.pos FROM (VALUES ${values}) AS v(id, pos) WHERE portfolio_items.id = v.id AND portfolio_items.pro_id = ?`).run(proId);
  return { ok: true, order: finalOrder };
}

function move(proId, itemId, direction) {
  const own = load(proId).map((r) => Number(r.id));
  const at = own.indexOf(Number(itemId));
  if (at < 0) return { ok: false, reason: 'not-found' };
  const to = direction === 'up' ? at - 1 : at + 1;
  if (to < 0 || to >= own.length) return { ok: true, order: own };
  [own[at], own[to]] = [own[to], own[at]];
  return setOrder(proId, own);
}

function setFeatured(proId, itemId) {
  if (!orderingSupported()) return { ok: false, reason: 'unavailable' };
  const item = db.prepare('SELECT id, image_url FROM portfolio_items WHERE id = ? AND pro_id = ?').get(Number(itemId), proId);
  if (!item || !item.image_url) return { ok: false, reason: 'not-found' };
  // Clear first, then set: the one-featured-per-professional index is checked row by row.
  db.prepare('UPDATE portfolio_items SET is_featured = FALSE WHERE pro_id = ? AND is_featured AND id <> ?').run(proId, Number(itemId));
  db.prepare('UPDATE portfolio_items SET is_featured = TRUE WHERE id = ? AND pro_id = ?').run(Number(itemId), proId);
  return { ok: true };
}

function _reset() { ordering = null; }
module.exports = { load, setOrder, move, setFeatured, orderingSupported, _reset };
