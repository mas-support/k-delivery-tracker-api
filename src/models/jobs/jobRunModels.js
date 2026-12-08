const { query, queryOne } = require("../query");

// job_runs: one row per run of a scheduled job (UNIQUE job + scheduled_for),
// and the per-job MariaDB lock taken on a connection of its own.

const RUN_COLUMNS = "j.*, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS triggered_by_name";
const RUN_FROM = "FROM job_runs j LEFT JOIN users u ON u.user_id = j.triggered_by";

async function getLockDB(name, conn) {
  const row = await queryOne("SELECT GET_LOCK(?, 0) AS ok", [name], conn);
  return Number(row.ok) === 1;
}

async function releaseLockDB(name, conn) {
  return query("SELECT RELEASE_LOCK(?)", [name], conn);
}

async function hasRunForSlotDB(job, scheduledFor) {
  return !!(await queryOne("SELECT run_id FROM job_runs WHERE job = ? AND scheduled_for = ? LIMIT 1", [job, scheduledFor]));
}

async function insertJobRunDB({ job, scheduled_for, triggered_by, instance }) {
  const r = await query("INSERT INTO job_runs (job, scheduled_for, triggered_by, instance) VALUES (?, ?, ?, ?)", [job, scheduled_for, triggered_by, instance]);
  return r.insertId;
}

async function finishJobRunDB(runId, status, detail) {
  return query("UPDATE job_runs SET status = ?, finished_at = NOW(), detail = ? WHERE run_id = ?", [status, detail, runId]);
}

async function deleteJobRunDB(runId) {
  return query("DELETE FROM job_runs WHERE run_id = ?", [runId]);
}

async function getJobRunDB(runId) {
  return queryOne(`SELECT ${RUN_COLUMNS} ${RUN_FROM} WHERE j.run_id = ? LIMIT 1`, [runId]);
}

async function getLastJobRunDB(job) {
  return queryOne(`SELECT ${RUN_COLUMNS} ${RUN_FROM} WHERE j.job = ? ORDER BY j.run_id DESC LIMIT 1`, [job]);
}

async function getJobRunsDB({ job, limit }) {
  return job
    ? query(`SELECT ${RUN_COLUMNS} ${RUN_FROM} WHERE j.job = ? ORDER BY j.run_id DESC LIMIT ?`, [job, limit])
    : query(`SELECT ${RUN_COLUMNS} ${RUN_FROM} ORDER BY j.run_id DESC LIMIT ?`, [limit]);
}

module.exports = { getLockDB, releaseLockDB, hasRunForSlotDB, insertJobRunDB, finishJobRunDB, deleteJobRunDB, getJobRunDB, getLastJobRunDB, getJobRunsDB };
