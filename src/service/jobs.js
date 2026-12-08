// The jobs the API runs on a schedule (Asia/Bangkok):
//   backup   01:00                          SQL dumps + zip (service/backup.js)
//   archive  app_settings.archive_run_time  move finished shipments (service/archive.js), then the
//                                           nightly clean-up (service/housekeeping.js)
//   overdue  08:00                          reminder notifications
//   email    every 5 minutes                shipment emails not sent yet (at most 3 attempts);
//                                           a run that found nothing to send keeps no job_runs row
// Registration order is the order of a catch-up pass: back up before archiving.
// Exports the scheduler (service/scheduler.js) with these jobs registered.
const scheduler = require("./scheduler");
const notifications = require("./notifications");
const archive = require("./archive");
const backup = require("./backup");
const shipmentEmail = require("./shipmentEmail");
const housekeeping = require("./housekeeping");

scheduler.register("backup", {
  time: async () => "01:00",
  run: () => backup.runBackup(),
});

scheduler.register("archive", {
  time: () => archive.runTime(),
  run: async ({ triggeredBy }) => ({ ...(await archive.runArchive({ triggeredBy })), cleanup: await housekeeping.cleanup() }),
});

scheduler.register("overdue", {
  time: async () => "08:00",
  run: () => notifications.overdueReminders(),
});

scheduler.register("email", {
  everyMinutes: 5,
  run: () => shipmentEmail.sendDue(),
  isIdle: (d) => !d || (d.tried === 0 && !d.failed),
});

module.exports = scheduler;
