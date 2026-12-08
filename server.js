const config = require("./src/config/env");
const app = require("./src/app");
const db = require("./src/config/database");
const scheduler = require("./src/service/jobs");
const { closeHeicWorker } = require("./src/service/heic");
const shipmentEmail = require("./src/service/shipmentEmail");
const maintenance = require("./src/service/maintenance");

const server = app.listen(config.port, () => {
  console.log(`K Delivery Tracker API on ${config.port} (${config.env}, db ${config.db.name})`);
  // Scheduled jobs; the first tick catches up slots missed while the API was down.
  scheduler.start();
  maintenance.startTimer();
});

// pm2 / service stop: no new jobs, let background emails finish, stop the
// HEIC worker, finish requests, close the pool.
function shutdown() {
  scheduler.stop();
  maintenance.stopTimer();
  shipmentEmail
    .settled()
    .then(closeHeicWorker)
    .finally(() => server.close(() => db.end(() => process.exit(0))));
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
