const { query, queryOne } = require("../query");

// user_sessions: one row per refresh token (its SHA-256 only).

async function insertSessionDB({ user_id, token_hash, ip_address, user_agent, ttlDays }, conn) {
  return query(
    `INSERT INTO user_sessions (user_id, token_hash, ip_address, user_agent, expires_at)
     VALUES (?, ?, ?, ?, NOW() + INTERVAL ? DAY)`,
    [user_id, token_hash, ip_address, user_agent, ttlDays],
    conn
  );
}

// The session of a refresh token with its user, locked for the rotation.
async function lockSessionWithUserDB(tokenHash, conn) {
  return queryOne(
    `SELECT s.session_id, s.user_id, s.revoked_at, u.role_code, u.is_active, (s.expires_at <= NOW()) AS is_expired
       FROM user_sessions s JOIN users u ON u.user_id = s.user_id
      WHERE s.token_hash = ? LIMIT 1 FOR UPDATE`,
    [tokenHash],
    conn
  );
}

// Refresh: same session, new token, new expiry.
async function rotateSessionDB(sessionId, { token_hash, ip_address, user_agent, ttlDays }, conn) {
  return query(
    "UPDATE user_sessions SET token_hash = ?, ip_address = ?, user_agent = ?, expires_at = NOW() + INTERVAL ? DAY WHERE session_id = ?",
    [token_hash, ip_address, user_agent, ttlDays, sessionId],
    conn
  );
}

// Whether an access token's session is live (primary key lookup, every request).
async function isSessionLiveDB(sessionId, userId) {
  const row = await queryOne("SELECT 1 AS live FROM user_sessions WHERE session_id = ? AND user_id = ? AND revoked_at IS NULL AND expires_at > NOW() LIMIT 1", [sessionId, userId]);
  return !!row;
}

async function lockSessionDB(tokenHash, conn) {
  return queryOne("SELECT session_id, user_id, revoked_at FROM user_sessions WHERE token_hash = ? LIMIT 1 FOR UPDATE", [tokenHash], conn);
}

async function revokeSessionDB(sessionId, conn) {
  return query("UPDATE user_sessions SET revoked_at = NOW() WHERE session_id = ?", [sessionId], conn);
}

// Revokes every live session of a user; returns how many.
async function revokeAllSessionsDB(userId, conn) {
  const r = await query("UPDATE user_sessions SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL", [userId], conn);
  return r.affectedRows;
}

// Maintenance: every live session of a user outside `adminRole`.
async function revokeNonAdminSessionsDB(adminRole, conn) {
  const r = await query(
    "UPDATE user_sessions s JOIN users u ON u.user_id = s.user_id SET s.revoked_at = NOW() WHERE s.revoked_at IS NULL AND u.role_code <> ?",
    [adminRole],
    conn
  );
  return r.affectedRows;
}

module.exports = { revokeNonAdminSessionsDB, insertSessionDB, lockSessionWithUserDB, rotateSessionDB, isSessionLiveDB, lockSessionDB, revokeSessionDB, revokeAllSessionsDB };
