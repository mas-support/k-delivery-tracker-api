const db = require("../config/database");

// The one query helper every model uses (as in e-assets-api). Runs on the
// pool, or on a transaction connection (getConnection()) when one is passed.
// Resolves with the rows (SELECT, CALL) or the result header (INSERT /
// UPDATE / DELETE).
function query(sql, params = [], conn = null) {
  if (conn) return conn.query(sql, params).then(([rows]) => rows);
  return new Promise((resolve, reject) => {
    db.query(sql, params, (error, results) => {
      if (error) return reject(error);
      resolve(results);
    });
  });
}

// First row, or undefined.
async function queryOne(sql, params = [], conn = null) {
  const rows = await query(sql, params, conn);
  return rows[0];
}

// A pooled connection for a transaction. beginTransaction / commit /
// rollback / release are the caller's (the controllers, as in e-assets-api).
function getConnection() {
  return db.promise().getConnection();
}

module.exports = { query, queryOne, getConnection };
