const { query, queryOne } = require("../query");

// system_maintenance: one row. Every time comes from the database clock.

const TIMES = `(m.status = 'COUNTDOWN' AND m.deadline_at <= NOW()) AS is_due,
  CASE WHEN m.status = 'COUNTDOWN' THEN GREATEST(0, TIMESTAMPDIFF(SECOND, NOW(), m.deadline_at)) ELSE 0 END AS remaining_seconds,
  NOW() AS server_time`;

// Read on every authenticated request: a primary key lookup.
async function getStateDB(conn) {
  return queryOne(
    `SELECT m.*, ${TIMES}, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS changed_by_name
       FROM system_maintenance m LEFT JOIN users u ON u.user_id = m.changed_by
      WHERE m.id = 1 LIMIT 1`,
    [],
    conn
  );
}

async function lockStateDB(conn) {
  return queryOne(`SELECT m.*, ${TIMES} FROM system_maintenance m WHERE m.id = 1 LIMIT 1 FOR UPDATE`, [], conn);
}

// COUNTDOWN past its deadline -> ACTIVE. One row changes for exactly one
// caller, however many race for it: that caller does the revoke.
async function activateIfDueDB(conn) {
  const r = await query("UPDATE system_maintenance SET status = 'ACTIVE' WHERE id = 1 AND status = 'COUNTDOWN' AND deadline_at <= NOW()", [], conn);
  return r.affectedRows === 1;
}

async function setCountdownDB({ minutes, reason, expectedReopenAt, userId }, conn) {
  return query(
    "UPDATE system_maintenance SET status = 'COUNTDOWN', deadline_at = NOW() + INTERVAL ? MINUTE, reason = ?, expected_reopen_at = ?, changed_by = ?, changed_at = NOW() WHERE id = 1",
    [minutes, reason, expectedReopenAt, userId],
    conn
  );
}

async function setOpenDB(userId, conn) {
  return query("UPDATE system_maintenance SET status = 'OPEN', deadline_at = NULL, reason = NULL, expected_reopen_at = NULL, changed_by = ?, changed_at = NOW() WHERE id = 1", [userId], conn);
}

// Whether `at` (Bangkok wall time) lies after a countdown started now.
async function isAfterCountdownDB(at, minutes, conn) {
  const row = await queryOne("SELECT (? > NOW() + INTERVAL ? MINUTE) AS ok", [at, minutes], conn);
  return Number(row.ok) === 1;
}

module.exports = { getStateDB, lockStateDB, activateIfDueDB, setCountdownDB, setOpenDB, isAfterCountdownDB };
