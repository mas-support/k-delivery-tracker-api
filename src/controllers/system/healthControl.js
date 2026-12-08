const { queryOne } = require("../../models/query");

// GET /api/health — no auth; 503 when the database is unreachable (answered
// here, not by the central handler: it is the one expected failure).
async function getHealth(req, res) {
  try {
    const row = await queryOne("SELECT NOW() AS now");
    return res.status(200).json({ result: { status: "ok", database: "ok", time: row.now } });
  } catch (err) {
    console.error("health:", err && err.code);
    return res.status(503).json({ error: { code: "DATABASE_UNAVAILABLE", message: "Database unavailable" } });
  }
}

module.exports = { getHealth };
