const path = require("path");
const config = require("./src/config/env");

// Every pooled connection runs at +07:00 (Asia/Bangkok, no DST), so NOW() /
// CURDATE() match what users see. DATETIME / DATE come back as the stored
// string, as in e-assets-api, so no time zone shift happens in Node.
function connection(database) {
  return {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    database,
    charset: "utf8mb4",
    timezone: "+07:00",
    dateStrings: true,
    supportBigNumbers: true,
  };
}

function knexConfig(database = config.db.name) {
  return {
    client: "mysql2",
    connection: connection(database),
    pool: {
      min: 0,
      max: 10,
      afterCreate(conn, done) {
        conn.query("SET time_zone = '+07:00'", (err) => done(err, conn));
      },
    },
    migrations: {
      directory: path.join(__dirname, "db", "migrations"),
      tableName: "knex_migrations",
    },
  };
}

// The knex CLI reads the default export; code uses knexConfig(). (Helpers
// must not be attached under config keys such as `connection`.)
module.exports = knexConfig();
module.exports.knexConfig = knexConfig;
