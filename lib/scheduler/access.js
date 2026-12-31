'use strict';
// Who may do what on a location's calendar. Reuses the existing models: the claimed shop's owner_user_id is the
// owner; accepted shop_team_members (linked to the signed-in account through pro_profiles.user_id) are staff,
// or managers when the owner gives them schedule_role = 'manager'.
//   owner    whole calendar, staff hours/services, who is a manager
//   manager  whole calendar, staff hours/services
//   staff    their own column, read-only

const db = require('../../db');
const S = require('./store');

function roleFor(user, shopId) {
  if (!user) return null;
  const shop = S.shop(shopId);
  if (!shop) return null;
  if (shop.claim_status === 'claimed' && Number(shop.owner_user_id) === Number(user.id)) return { role: 'owner', shop, memberId: null };
  const m = db.prepare(S.FRESH + `SELECT m.id, m.schedule_role FROM shop_team_members m JOIN pro_profiles p ON p.id = m.pro_id
    WHERE m.shop_id = ? AND m.status = 'accepted' AND p.user_id = ? ORDER BY m.id LIMIT 1`).get(shopId, user.id);
  if (!m) return null;
  return { role: m.schedule_role === 'manager' ? 'manager' : 'staff', shop, memberId: Number(m.id) };
}

/** Pilot locations this account can open, for the "Schedule" entry points. */
function calendarsFor(user) {
  if (!user) return [];
  const ids = S.pilotIds();
  if (!ids.length) return [];
  const rows = db.prepare(S.FRESH + `SELECT s.id, s.name, s.city, s.state FROM shops s WHERE s.id = ANY(string_to_array(?, ',')::bigint[]) AND (
      (s.claim_status = 'claimed' AND s.owner_user_id = ?) OR EXISTS (SELECT 1 FROM shop_team_members m JOIN pro_profiles p ON p.id = m.pro_id
        WHERE m.shop_id = s.id AND m.status = 'accepted' AND p.user_id = ?)) ORDER BY s.id`).all(ids.join(','), user.id, user.id);
  return rows.map((r) => ({ ...r, id: Number(r.id) }));
}

const can = {
  view: (a) => Boolean(a),
  manage: (a) => Boolean(a) && (a.role === 'owner' || a.role === 'manager'),
  setRoles: (a) => Boolean(a) && a.role === 'owner',
  seeMember: (a, memberId) => Boolean(a) && (a.role !== 'staff' || a.memberId === Number(memberId)),
};

module.exports = { roleFor, calendarsFor, can };
