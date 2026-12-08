const { query } = require("../query");

// Menus, permissions and the property-scope views.

async function getMenusDB(conn) {
  return query("SELECT menu_key, name_en, name_th, has_view, has_edit, has_cancel, view_desc, edit_desc, cancel_desc, sort_order FROM menus ORDER BY sort_order", [], conn);
}

const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.menu_key, { can_view: Number(r.can_view), can_edit: Number(r.can_edit), can_cancel: Number(r.can_cancel) }]));

// What a user may do right now, from v_user_effective_permissions.
async function getEffectivePermissionMapDB(userId, conn) {
  return toMap(await query("SELECT menu_key, can_view, can_edit, can_cancel FROM v_user_effective_permissions WHERE user_id = ?", [userId], conn));
}

async function getRolePermissionMapDB(roleCode, conn) {
  return toMap(await query("SELECT menu_key, can_view, can_edit, can_cancel FROM role_permissions WHERE role_code = ?", [roleCode], conn));
}

async function getUserPermissionMapDB(userId, conn) {
  return toMap(await query("SELECT menu_key, can_view, can_edit, can_cancel FROM user_permissions WHERE user_id = ?", [userId], conn));
}

const SCOPE_VIEWS = { access: "v_user_access_properties", send: "v_user_send_properties" };

// Property codes of a user's access or send scope.
async function getScopeCodesDB(kind, userId, conn) {
  const rows = await query(`SELECT property_code FROM ${SCOPE_VIEWS[kind]} WHERE user_id = ?`, [userId], conn);
  return rows.map((r) => r.property_code);
}

// The same with property names, for GET /api/me.
async function getScopePropertiesDB(kind, userId) {
  const rows = await query(
    `SELECT p.property_code AS code, p.property_name AS name, p.is_active AS isActive
       FROM ${SCOPE_VIEWS[kind]} v JOIN properties p ON p.property_code = v.property_code
      WHERE v.user_id = ? ORDER BY p.property_code`,
    [userId]
  );
  return rows.map((r) => ({ ...r, isActive: Number(r.isActive) === 1 }));
}

module.exports = { getMenusDB, getEffectivePermissionMapDB, getRolePermissionMapDB, getUserPermissionMapDB, getScopeCodesDB, getScopePropertiesDB };
