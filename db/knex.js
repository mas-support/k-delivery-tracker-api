const knex = require("knex");
const { knexConfig } = require("../knexfile");

// Knex for migrations, scripts and tests only (the API itself uses the
// mysql2 pool in src/config/database.js). Callers db.destroy() when done.
const db = knex(knexConfig());

module.exports = db;
