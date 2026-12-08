// The API for the load test (scripts/load-test.js starts it): _test
// databases only, no scheduler. Counts logged errors (pool / SQL errors end
// up in the error handler's log) and answers "stats" with memory and that count.
require("../tests/testDbGuard");
const app = require("../src/app");

let errors = 0;
const log = console.error;
console.error = (...args) => {
  errors++;
  log(...args);
};
const port = Number(process.argv[2] || 3101);
app.listen(port, () => process.send && process.send({ ready: port }));
process.on("message", (m) => {
  if (m === "stats") process.send({ stats: { rssMb: Math.round(process.memoryUsage().rss / 1048576), heapMb: Math.round(process.memoryUsage().heapUsed / 1048576), loggedErrors: errors } });
});
