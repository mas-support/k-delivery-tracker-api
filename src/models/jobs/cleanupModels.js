const { query } = require("../query");

// The nightly clean-up deletes (service/housekeeping.js). Each deletes in
// batches (DELETE … LIMIT) so a large backlog never holds one long lock.
// Returns the number of rows deleted.

const BATCH = 5000;

async function deleteInBatches(sql, params, conn) {
  let total = 0;
  for (;;) {
    const r = await query(`${sql} LIMIT ${BATCH}`, params, conn);
    total += r.affectedRows;
    if (r.affectedRows < BATCH) return total;
  }
}

// Finished runs (a RUNNING row is never removed).
async function deleteOldJobRunsDB(days, conn) {
  return deleteInBatches("DELETE FROM job_runs WHERE status <> 'RUNNING' AND started_at < NOW() - INTERVAL ? DAY", [days], conn);
}

// Sent or skipped emails; FAILED rows stay for the settings list.
async function deleteOldEmailsDB(days, conn) {
  return deleteInBatches("DELETE FROM email_outbox WHERE status IN ('SENT','SKIPPED') AND created_at < NOW() - INTERVAL ? DAY", [days], conn);
}

// Sessions that ended (expired or revoked) more than `days` ago.
async function deleteOldSessionsDB(days, conn) {
  return deleteInBatches(
    "DELETE FROM user_sessions WHERE (revoked_at IS NOT NULL AND revoked_at < NOW() - INTERVAL ? DAY) OR expires_at < NOW() - INTERVAL ? DAY",
    [days, days],
    conn
  );
}

async function deleteOldReadNotificationsDB(days, conn) {
  return deleteInBatches("DELETE FROM notifications WHERE read_at IS NOT NULL AND created_at < NOW() - INTERVAL ? DAY", [days], conn);
}

async function deleteOldAnnouncementsDB(days, conn) {
  return deleteInBatches("DELETE FROM email_announcements WHERE created_at < NOW() - INTERVAL ? DAY", [days], conn);
}

module.exports = { deleteOldJobRunsDB, deleteOldEmailsDB, deleteOldSessionsDB, deleteOldReadNotificationsDB, deleteOldAnnouncementsDB };
