const jobRunModels = require("../../models/jobs/jobRunModels");
const v = require("../../validations/settingsValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { notFound, conflict } = require("../../service/appErrors");
const scheduler = require("../../service/jobs");

// Scheduled jobs on the settings screen: settings.view lists them and their
// runs; settings.edit runs one now (same lock as the schedule).

function runDto(r) {
  let detail = null;
  try {
    detail = r.detail ? JSON.parse(r.detail) : null;
  } catch {
    detail = r.detail;
  }
  return {
    id: r.run_id, job: r.job, scheduledFor: r.scheduled_for, startedAt: r.started_at, finishedAt: r.finished_at,
    status: r.status, detail, triggeredBy: r.triggered_by ? { id: r.triggered_by, name: r.triggered_by_name } : null,
  };
}

// GET /api/jobs — each job with its time (daily) or everyMinutes, its latest
// slot and last run.
async function getJobs(req, res, next) {
  try {
    const result = [];
    for (const [name, job] of scheduler.JOBS) {
      const last = await jobRunModels.getLastJobRunDB(name);
      result.push({
        job: name, time: job.everyMinutes ? null : await job.time(), everyMinutes: job.everyMinutes || null,
        lastSlot: await scheduler.slotFor(job), lastRun: last ? runDto(last) : null,
      });
    }
    return res.status(200).json({ result });
  } catch (err) {
    return next(err);
  }
}

// GET /api/jobs/runs?job=&limit=
async function getJobRuns(req, res, next) {
  try {
    const { value: q, errors } = validateBody(v.jobRunsSchema([...scheduler.JOBS.keys()]), req.query);
    if (errors) return next(validationFailed(errors));
    const rows = await jobRunModels.getJobRunsDB({ job: q.job, limit: q.limit });
    return res.status(200).json({ result: rows.map(runDto) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/jobs/:job/run — 409 JOB_RUNNING while another run holds the lock.
async function runJobNow(req, res, next) {
  try {
    const name = req.params.job;
    if (!scheduler.JOBS.has(name)) throw notFound("JOB_NOT_FOUND", "Unknown job");
    const out = await scheduler.runJob(name, { triggeredBy: req.auth.user.user_id });
    if (out.status === "LOCKED") throw conflict("JOB_RUNNING", "This job is running now; try again when it has finished");
    const row = await jobRunModels.getJobRunDB(out.runId);
    return res.status(200).json({ result: runDto(row) });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getJobs, getJobRuns, runJobNow };
