const { getConnection } = require("../models/query");

// Runs fn(conn) on a pooled connection whose session is SET SESSION
// TRANSACTION READ ONLY, so any write through it — to the archive or to the
// main database — fails in MariaDB itself. Used by the archive search. The
// session goes back to READ WRITE before the connection returns to the pool;
// if that fails the connection is destroyed instead.
async function withReadOnly(fn) {
  const conn = await getConnection();
  let reset = false;
  try {
    await conn.query("SET SESSION TRANSACTION READ ONLY");
    const out = await fn(conn);
    return out;
  } finally {
    try {
      await conn.query("SET SESSION TRANSACTION READ WRITE");
      reset = true;
    } catch {
      reset = false;
    }
    if (reset) conn.release();
    else conn.destroy();
  }
}

module.exports = { withReadOnly };
