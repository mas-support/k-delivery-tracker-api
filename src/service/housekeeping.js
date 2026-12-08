// Keeps the main database small. Runs every night inside the archive job
// (service/jobs.js), after the archive itself. The retention periods live
// here and only here.
const cleanupModels = require("../models/jobs/cleanupModels");

const RETENTION_DAYS = {
  jobRuns: 90, //            job_runs (any job, finished)
  emailOutbox: 90, //        email_outbox SENT / SKIPPED (FAILED rows are kept)
  sessions: 30, //           user_sessions expired or revoked that long ago
  readNotifications: 90, //  notifications already read
  announcements: 90, //      email_announcements (the history; the row's email follows emailOutbox)
};

// Returns how many rows each step deleted.
async function cleanup() {
  return {
    jobRuns: await cleanupModels.deleteOldJobRunsDB(RETENTION_DAYS.jobRuns),
    emailOutbox: await cleanupModels.deleteOldEmailsDB(RETENTION_DAYS.emailOutbox),
    sessions: await cleanupModels.deleteOldSessionsDB(RETENTION_DAYS.sessions),
    readNotifications: await cleanupModels.deleteOldReadNotificationsDB(RETENTION_DAYS.readNotifications),
    announcements: await cleanupModels.deleteOldAnnouncementsDB(RETENTION_DAYS.announcements),
  };
}

module.exports = { RETENTION_DAYS, cleanup };
