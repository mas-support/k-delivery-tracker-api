const { query, queryOne } = require("../query");

// roles and role_permissions.

const ROLE_SELECT = `SELECT r.role_code, r.role_name, r.description, r.is_active, r.created_at, r.updated_at,
    COUNT(u.user_id) AS user_count, COALESCE(SUM(u.is_active = 1), 0) AS active_user_count
  FROM roles r LEFT JOIN users u ON u.role_code = r.role_code`;
const ROLE_GROUP = "GROUP BY r.role_code, r.role_name, r.description, r.is_active, r.created_at, r.updated_at";

// Every role matching `w` (a where() on r), with its user counts.
async function getRolesDB(w, { sortColumn, order } = {}, conn) {
  const orderBy = sortColumn ? `ORDER BY ${sortColumn} ${order === "desc" ? "DESC" : "ASC"}, r.role_code ASC` : "";
  return query(`${ROLE_SELECT} ${w.sql} ${ROLE_GROUP} ${orderBy}`, w.params, conn);
}

async function getRoleWithCountsDB(code, conn) {
  return queryOne(`${ROLE_SELECT} WHERE r.role_code = ? ${ROLE_GROUP} LIMIT 1`, [code], conn);
}

async function getRoleByCodeDB(code, conn) {
  return queryOne("SELECT role_code, is_active FROM roles WHERE role_code = ? LIMIT 1", [code], conn);
}

async function lockRoleDB(code, conn) {
  return queryOne("SELECT role_code FROM roles WHERE role_code = ? LIMIT 1 FOR UPDATE", [code], conn);
}

async function insertRoleDB({ role_code, role_name, description, is_active, created_by }, conn) {
  return query(
    "INSERT INTO roles (role_code, role_name, description, is_active, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?)",
    [role_code, role_name, description, is_active, created_by, created_by],
    conn
  );
}

async function updateRoleDB(code, fields, conn) {
  const cols = ["role_name", "description", "is_active", "updated_by"].filter((c) => fields[c] !== undefined);
  return query(`UPDATE roles SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE role_code = ?`, [...cols.map((c) => fields[c]), code], conn);
}

async function deleteRoleDB(code, conn) {
  return query("DELETE FROM roles WHERE role_code = ?", [code], conn);
}

async function replaceRolePermissionsDB(code, map, conn) {
  await query("DELETE FROM role_permissions WHERE role_code = ?", [code], conn);
  const rows = Object.entries(map).map(([menu, p]) => [code, menu, p.can_view, p.can_edit, p.can_cancel || 0]);
  if (rows.length) await query("INSERT INTO role_permissions (role_code, menu_key, can_view, can_edit, can_cancel) VALUES ?", [rows], conn);
}

module.exports = { getRolesDB, getRoleWithCountsDB, getRoleByCodeDB, lockRoleDB, insertRoleDB, updateRoleDB, deleteRoleDB, replaceRolePermissionsDB };
