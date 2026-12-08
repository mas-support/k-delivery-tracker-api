// Light load test against the _test databases only (never production):
//   npm run load:test [-- --seconds=30]
// Rebuilds the _test databases (fixtures), starts the API in a child process
// (scripts/load-server.js, own event loop) and runs autocannon scenarios:
// reads (list, search, track; 50 connections, 30 s each), writes (create +
// ship, 20 parallel), a login burst (20 parallel). Prints one table.
require("../tests/testDbGuard");
const { fork } = require("child_process");
const path = require("path");
const autocannon = require("autocannon");
const bcrypt = require("bcrypt");
const { rebuild } = require("../tests/fixtures/rebuild");
const { SEED_PASSWORD } = require("../tests/fixtures/users-data");

const PORT = 3101;
const BASE = `http://localhost:${PORT}`;
const READ_SECONDS = Number((process.argv.find((a) => a.startsWith("--seconds=")) || "--seconds=30").split("=")[1]);

// autocannon reports p90 / p97.5 but no p95: every response time is kept
// and the percentiles are computed here (ms).
function run(opts) {
  return new Promise((resolve, reject) => {
    const times = [];
    const codes = {};
    const { path: p = "/", ...rest } = opts;
    const inst = autocannon({ url: BASE + p, ...rest }, (err, r) => {
      if (err) return reject(err);
      times.sort((x, y) => x - y);
      const pct = (q) => (times.length ? Math.round(times[Math.min(times.length - 1, Math.ceil(q * times.length) - 1)]) : null);
      resolve({ ...r, codes, pct: { p50: pct(0.5), p95: pct(0.95), p99: pct(0.99) } });
    });
    inst.on("response", (client, status, bytes, ms) => {
      times.push(ms);
      codes[status] = (codes[status] || 0) + 1;
    });
  });
}

async function api(pathname, { method = "GET", token, body } = {}) {
  const res = await fetch(BASE + pathname, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json();
}

const row = (name, r) => ({
  scenario: name,
  "req/s": Math.round(r.requests.average),
  "p50 ms": r.pct.p50,
  "p95 ms": r.pct.p95,
  "p99 ms": r.pct.p99,
  requests: r.requests.total,
  non2xx: r.non2xx,
  "5xx": r["5xx"],
  errors: r.errors + r.timeouts,
  statuses: Object.entries(r.codes).map(([c, n]) => `${c}:${n}`).join(" "),
});

async function main() {
  await rebuild({ log: () => {}, extras: true });
  const server = fork(path.join(__dirname, "load-server.js"), [String(PORT)], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let serverLog = "";
  server.stderr.on("data", (d) => (serverLog += d));
  await new Promise((resolve) => server.on("message", (m) => m.ready && resolve()));
  const stats = () => new Promise((resolve) => {
    server.once("message", (m) => resolve(m.stats));
    server.send("stats");
  });

  try {
    const login = await api("/api/auth/login", { method: "POST", body: { username: "somchai.j", password: SEED_PASSWORD } });
    const token = login.result.accessToken;
    const auth = { authorization: `Bearer ${token}`, "content-type": "application/json" };
    const one = (await api("/api/shipments?direction=outbound&pageSize=1", { token })).result[0];
    const dept = (await api("/api/lookups", { token })).result.departments?.[0]?.id ?? null;

    const results = [];
    const read = async (name, p) => results.push(row(name, await run({ connections: 50, duration: READ_SECONDS, headers: auth, requests: [{ method: "GET", path: p }] })));
    await read("read: list (outbound)", "/api/shipments?direction=outbound&pageSize=20");
    await read("read: search (keyword)", "/api/shipments?keyword=%E0%B8%A1&pageSize=20");
    await read("read: track (detail)", `/api/shipments/${one.id}`);

    const create = { destPropertyCode: "CHM", receiverName: "load test", receiverDepartmentId: dept, boxCount: 1, ship: true, items: [{ itemName: "load", quantity: 1, unit: "ชิ้น" }] };
    results.push(row("write: create + ship (20 parallel)", await run({ path: "/api/shipments", connections: 20, amount: 200, method: "POST", headers: auth, body: JSON.stringify(create) })));

    const loginBody = JSON.stringify({ username: "malee.w", password: SEED_PASSWORD });
    results.push(row("login burst (20 parallel)", await run({ path: "/api/auth/login", connections: 20, amount: 20, method: "POST", headers: { "content-type": "application/json" }, body: loginBody })));

    const s = await stats();
    console.table(results);
    console.log(`API memory at end: rss ${s.rssMb} MB, heap ${s.heapMb} MB; errors logged by the API: ${s.loggedErrors}`);
    const pool = (serverLog.match(/ER_CON_COUNT|Too many connections|Pool is closed|POOL_|ETIMEDOUT|Queue limit/gi) || []).length;
    console.log(`DB pool errors in the API log: ${pool}`);
    // The seeded test users are hashed at cost 4 (config.bcryptRounds under
    // test); production uses 12. One compare at each cost for reference:
    for (const cost of [4, 12]) {
      const hash = await bcrypt.hash("x", cost);
      const t = Date.now();
      await bcrypt.compare("x", hash);
      console.log(`bcrypt compare at cost ${cost}: ${Date.now() - t} ms`);
    }
  } finally {
    server.kill();
  }
}

main().then(() => process.exit(0), (err) => {
  console.error(err);
  process.exit(1);
});
