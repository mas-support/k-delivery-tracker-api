// Scheduled jobs inside the API (node-cron), safe with several instances.
//
// Every minute (and once on start-up) the scheduler works out, for each job,
// its latest scheduled slot at or before now (Asia/Bangkok wall time). If
// job_runs has no row for that slot, the job runs. So a missed slot — the API
// was down at 01:00 — runs as soon as the API is back (catch-up), only the
// latest missed slot runs, and changing archive_run_time needs no restart.
//
// Only one instance runs a job at a time: the run holds a MariaDB GET_LOCK
// named after the database and the job, on its own pooled connection.
// UNIQUE (job, scheduled_for) in job_runs is the second guard. A failed
// scheduled run is not retried; the next slot runs as usual.
// The jobs themselves are registered in service/jobs.js.
const os = require("os");
const cron = require("node-cron");
const config = require("../config/env");
const jobRunModels = require("../models/jobs/jobRunModels");
const { getConnection } = require("../models/query");

// name -> { time: async () => "HH:MM", run } for a daily job, or
// { everyMinutes: n, run } for one that runs every n minutes (slots at :00,
// :05, … for n = 5). run: async (ctx) => detail.
// isIdle(detail) (optional): a scheduled run that did nothing keeps no
// job_runs row (the slot is remembered in memory instead, so it does not run
// again); failures and "run now" are always kept.
const JOBS = new Map();
const INSTANCE = `${os.hostname()}:${process.pid}`.slice(0, 100);

function register(name, def) {
  JOBS.set(name, def);
}

// Bangkok wall time of `now` as "YYYY-MM-DD HH:MM:SS".
function bangkok(now = new Date()) {
  return new Date(now.getTime() + 7 * 3600 * 1000).toISOString().replace("T", " ").slice(0, 19);
}

// The latest "HH:MM" slot at or before `now`: today's, or yesterday's when
// today's has not come yet.
function lastSlot(time, now = new Date()) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error(`Invalid job time ${time}`);
  const wall = bangkok(now);
  let day = wall.slice(0, 10);
  if (wall.slice(11, 16) < time) {
    const d = new Date(day + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() - 1);
    day = d.toISOString().slice(0, 10);
  }
  return `${day} ${time}:00`;
}

// The latest slot of a job at or before `now`.
async function slotFor(job, now = new Date()) {
  if (!job.everyMinutes) return lastSlot(await job.time(), now);
  const wall = bangkok(now);
  const minutes = Number(wall.slice(11, 13)) * 60 + Number(wall.slice(14, 16));
  const m = minutes - (minutes % job.everyMinutes);
  return `${wall.slice(0, 10)} ${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}:00`;
}

const lockName = (job) => `kx:${config.db.name}:job:${job}`.slice(0, 64);

// Runs one job under its lock and records it in job_runs.
// Returns { status: "SUCCESS" | "FAILED" | "IDLE" | "LOCKED" | "ALREADY_RAN", runId?, detail? }.
async function runJob(name, { scheduledFor = null, triggeredBy = null } = {}) {
  const job = JOBS.get(name);
  if (!job) throw new Error(`Unknown job ${name}`);
  const conn = await getConnection();
  let locked = false;
  try {
    locked = await jobRunModels.getLockDB(lockName(name), conn);
    if (!locked) return { status: "LOCKED" };

    if (scheduledFor && (await jobRunModels.hasRunForSlotDB(name, scheduledFor))) return { status: "ALREADY_RAN" };
    let runId;
    try {
      runId = await jobRunModels.insertJobRunDB({ job: name, scheduled_for: scheduledFor, triggered_by: triggeredBy, instance: INSTANCE });
    } catch (err) {
      if (err.code === "ER_DUP_ENTRY") return { status: "ALREADY_RAN" };
      throw err;
    }
    try {
      const detail = (await job.run({ runId, scheduledFor, triggeredBy })) ?? null;
      if (scheduledFor && job.isIdle && job.isIdle(detail)) {
        await jobRunModels.deleteJobRunDB(runId);
        job.idleSlot = scheduledFor;
        return { status: "IDLE", detail };
      }
      await jobRunModels.finishJobRunDB(runId, "SUCCESS", detail == null ? null : JSON.stringify(detail));
      return { status: "SUCCESS", runId, detail };
    } catch (err) {
      const detail = { error: String(err.message || err).slice(0, 2000) };
      await jobRunModels.finishJobRunDB(runId, "FAILED", JSON.stringify(detail));
      console.error(`Job ${name} failed:`, err.message);
      return { status: "FAILED", runId, detail };
    }
  } finally {
    if (locked) await jobRunModels.releaseLockDB(lockName(name), conn).catch(() => {});
    conn.release();
  }
}

// One pass: every job whose latest slot has no run yet runs now.
async function tick(now = new Date()) {
  const results = {};
  for (const [name, job] of JOBS) {
    try {
      const slot = await slotFor(job, now);
      if (job.idleSlot === slot || (await jobRunModels.hasRunForSlotDB(name, slot))) continue;
      results[name] = await runJob(name, { scheduledFor: slot });
    } catch (err) {
      console.error(`Scheduler: ${name}:`, err.message);
      results[name] = { status: "ERROR", error: err.message };
    }
  }
  return results;
}

let task = null;
let ticking = false;

// Started by server.js (never by the tests or scripts). The first tick is
// the catch-up for slots missed while the API was down.
function start() {
  if (task || !config.scheduler.enabled) return;
  const guarded = async () => {
    if (ticking) return; // a long job (backup) is still running in this instance
    ticking = true;
    try {
      await tick();
    } finally {
      ticking = false;
    }
  };
  task = cron.schedule("* * * * *", guarded, { timezone: "Asia/Bangkok" });
  guarded();
}

function stop() {
  if (task) task.stop();
  task = null;
}

module.exports = { register, runJob, tick, start, stop, lastSlot, slotFor, lockName, JOBS };
