const { query, queryOne } = require("../query");

// users. password_hash is selected only by the login / password queries
// (getUserForLoginDB, getPasswordHashDB), never by the listing ones.

const BASE_COLUMNS = `u.user_id, u.auth_id, u.username, u.first_name, u.last_name, u.email, u.department_id, d.department_name,
  u.desk_property_code, p.property_name AS desk_property_name, u.role_code, r.role_name,
  u.use_custom_permissions, u.send_scope, u.access_scope, u.is_active, u.must_change_password,
  u.locked_until, u.last_login_at, u.password_changed_at, u.created_at, u.updated_at`;

const BASE_FROM = `FROM users u
  LEFT JOIN departments d ON d.department_id = u.department_id
  JOIN properties p ON p.property_code = u.desk_property_code
  JOIN roles r ON r.role_code = u.role_code`;

// API shape (camelCase); never includes the hash.
function toDto(row) {
  if (!row) return null;
  return {
    id: row.user_id,
    authId: row.auth_id,
    username: row.username,
    firstName: row.first_name,
    lastName: row.last_name,
    email: row.email ?? null,
    departmentId: row.department_id,
    departmentName: row.department_name,
    deskPropertyCode: row.desk_property_code,
    deskPropertyName: row.desk_property_name,
    roleCode: row.role_code,
    roleName: row.role_name,
    useCustomPermissions: Number(row.use_custom_permissions) === 1,
    sendScope: row.send_scope,
    accessScope: row.access_scope,
    isActive: Number(row.is_active) === 1,
    mustChangePassword: Number(row.must_change_password) === 1,
    lockedUntil: row.locked_until,
    lastLoginAt: row.last_login_at,
    passwordChangedAt: row.password_changed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function getUserByIdDB(userId, conn, { forUpdate = false } = {}) {
  return queryOne(`SELECT ${BASE_COLUMNS} ${BASE_FROM} WHERE u.user_id = ? LIMIT 1${forUpdate ? " FOR UPDATE" : ""}`, [userId], conn);
}

// The fields every authenticated request needs (active flag, role, desk).
async function getUserForAuthDB(userId) {
  return queryOne(
    "SELECT user_id, auth_id, username, first_name, last_name, email, department_id, role_code, desk_property_code, use_custom_permissions, access_scope, is_active, must_change_password, UNIX_TIMESTAMP(password_changed_at) AS password_changed_ts FROM users WHERE user_id = ? LIMIT 1",
    [userId]
  );
}

// ---- login / passwords ----------------------------------------------------------

async function getUserForLoginDB(username, conn) {
  return queryOne(
    `SELECT user_id, auth_id, username, password_hash, first_name, last_name, role_code, is_active,
            must_change_password, failed_login_count, (locked_until IS NOT NULL AND locked_until > NOW()) AS is_locked
       FROM users WHERE username = ? LIMIT 1 FOR UPDATE`,
    [username],
    conn
  );
}

async function setFailedLoginCountDB(userId, count, conn) {
  return query("UPDATE users SET failed_login_count = ? WHERE user_id = ?", [count, userId], conn);
}

async function lockUserDB(userId, minutes, conn) {
  return query("UPDATE users SET failed_login_count = 0, locked_until = NOW() + INTERVAL ? MINUTE WHERE user_id = ?", [minutes, userId], conn);
}

async function markLoginSuccessDB(userId, conn) {
  return query("UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = NOW() WHERE user_id = ?", [userId], conn);
}

async function getPasswordHashDB(userId, conn) {
  const row = await queryOne("SELECT password_hash FROM users WHERE user_id = ? LIMIT 1", [userId], conn);
  return row ? row.password_hash : null;
}

// Own change (clears the forced change) or a manager's reset (also clears
// the lockout). password_changed_at comes from this process's clock, the one
// that stamps the access tokens' iat: with the database's NOW(), a database
// clock running ahead would refuse the token issued right after the change.
async function setPasswordDB(userId, hash, actorId, conn, { clearLockout = false } = {}) {
  return query(
    `UPDATE users SET password_hash = ?, password_changed_at = FROM_UNIXTIME(?), must_change_password = 0,
       ${clearLockout ? "failed_login_count = 0, locked_until = NULL," : ""} updated_by = ? WHERE user_id = ?`,
    [hash, Math.floor(Date.now() / 1000), actorId, userId],
    conn
  );
}

// ---- users screen ---------------------------------------------------------------

async function countUsersDB(w) {
  const row = await queryOne(`SELECT COUNT(*) AS total ${BASE_FROM} ${w.sql}`, w.params);
  return Number(row.total);
}

async function getUsersDB(w, { sortColumn, order, limit, offset }) {
  return query(
    `SELECT ${BASE_COLUMNS},
       (SELECT COUNT(*) FROM user_send_properties s WHERE s.user_id = u.user_id) AS send_count,
       (SELECT COUNT(*) FROM user_access_properties a WHERE a.user_id = u.user_id) AS access_count
     ${BASE_FROM} ${w.sql}
     ORDER BY ${sortColumn} ${order === "desc" ? "DESC" : "ASC"}, u.user_id ASC LIMIT ? OFFSET ?`,
    [...w.params, limit, offset]
  );
}

async function getPropertyListsDB(userId, conn) {
  const send = await query("SELECT property_code FROM user_send_properties WHERE user_id = ? ORDER BY property_code", [userId], conn);
  const access = await query("SELECT property_code FROM user_access_properties WHERE user_id = ? ORDER BY property_code", [userId], conn);
  return { sendProperties: send.map((r) => r.property_code), accessProperties: access.map((r) => r.property_code) };
}

// Active ADMIN users other than `exceptUserId`, locked so two concurrent
// demotions cannot both see "one other admin left".
async function countOtherActiveAdminsDB(exceptUserId, conn) {
  const rows = await query("SELECT user_id FROM users WHERE role_code = 'ADMIN' AND is_active = 1 AND user_id <> ? FOR UPDATE", [exceptUserId], conn);
  return rows.length;
}

async function lockActiveAdminsDB(conn) {
  return query("SELECT user_id FROM users WHERE role_code = 'ADMIN' AND is_active = 1 FOR UPDATE", [], conn);
}

async function getUserIdByUsernameDB(username, conn) {
  return queryOne("SELECT user_id FROM users WHERE username = ? LIMIT 1", [username], conn);
}

async function insertUserDB(row, conn) {
  const r = await query(
    `INSERT INTO users (auth_id, username, password_hash, first_name, last_name, email, department_id, desk_property_code,
       role_code, is_active, must_change_password, password_changed_at, created_by, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, ?)`,
    [row.auth_id, row.username, row.password_hash, row.first_name, row.last_name, row.email, row.department_id, row.desk_property_code,
      row.role_code, row.is_active, row.must_change_password, row.created_by, row.updated_by],
    conn
  );
  return r.insertId;
}

const UPDATABLE = ["first_name", "last_name", "email", "department_id", "desk_property_code", "role_code", "is_active", "use_custom_permissions", "send_scope", "access_scope", "updated_by"];

// Partial update of the whitelisted columns present in `fields`.
async function updateUserDB(userId, fields, conn) {
  const cols = UPDATABLE.filter((c) => fields[c] !== undefined);
  if (!cols.length) return null;
  return query(`UPDATE users SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE user_id = ?`, [...cols.map((c) => fields[c]), userId], conn);
}

async function replaceUserPermissionsDB(userId, map, conn) {
  await query("DELETE FROM user_permissions WHERE user_id = ?", [userId], conn);
  const rows = map ? Object.entries(map).map(([menu, p]) => [userId, menu, p.can_view, p.can_edit, p.can_cancel || 0]) : [];
  if (rows.length) await query("INSERT INTO user_permissions (user_id, menu_key, can_view, can_edit, can_cancel) VALUES ?", [rows], conn);
}

async function replacePropertyListDB(table, userId, codes, conn) {
  if (!["user_send_properties", "user_access_properties"].includes(table)) throw new Error(`Unknown list ${table}`);
  await query(`DELETE FROM ${table} WHERE user_id = ?`, [userId], conn);
  if (codes.length) await query(`INSERT INTO ${table} (user_id, property_code) VALUES ?`, [codes.map((c) => [userId, c])], conn);
}

async function deleteAccessPropertyDB(userId, code, conn) {
  return query("DELETE FROM user_access_properties WHERE user_id = ? AND property_code = ?", [userId, code], conn);
}

// Next Authentication ID for a desk property (KJ001, CP001, ...). Must run in
// the transaction that inserts the user: the counter row stays locked until
// it commits, which serialises concurrent creates per property.
async function nextAuthIdDB(propertyCode, conn) {
  await query("CALL sp_next_auth_id(?, @kx_auth_id)", [propertyCode], conn);
  const row = await queryOne("SELECT @kx_auth_id AS auth_id", [], conn);
  return row.auth_id;
}

module.exports = {
  toDto,
  getUserByIdDB,
  getUserForAuthDB,
  getUserForLoginDB,
  setFailedLoginCountDB,
  lockUserDB,
  markLoginSuccessDB,
  getPasswordHashDB,
  setPasswordDB,
  countUsersDB,
  getUsersDB,
  getPropertyListsDB,
  countOtherActiveAdminsDB,
  lockActiveAdminsDB,
  getUserIdByUsernameDB,
  insertUserDB,
  updateUserDB,
  replaceUserPermissionsDB,
  replacePropertyListDB,
  deleteAccessPropertyDB,
  nextAuthIdDB,
};
