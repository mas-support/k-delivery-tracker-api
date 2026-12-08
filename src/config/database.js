const mysql = require("mysql2");
const config = require("./env");

// The one connection pool (mysql2), as in e-assets-api. The archive database
// is reached through it too, with table names qualified by
// config.db.archiveName. Every connection runs at +07:00 (Asia/Bangkok, no
// DST) so NOW() / CURDATE() match what users see; DATETIME / DATE come back
// as the stored string (dateStrings), so no time zone shift happens in Node.
const connection = mysql.createPool({
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  database: config.db.name,
  charset: "utf8mb4",
  timezone: "+07:00",
  dateStrings: true,
  supportBigNumbers: true,
  connectionLimit: 10,
});

connection.on("connection", (conn) => {
  conn.query("SET time_zone = '+07:00'");
  // Tests cannot close the app's pool (they only close their Knex helper), so
  // under NODE_ENV=test its sockets do not keep the process alive once Jest
  // is done. Supertest and the Jest timers keep it alive while tests run.
  if (config.isTest && conn.stream && conn.stream.unref) conn.stream.unref();
});

module.exports = connection;
