// Migration 005 — scheduled jobs (final round, part 3): job_runs records
// every run of a job inside the API (backup 01:00, archive at
// app_settings.archive_run_time, overdue reminder 08:00).
//   scheduled_for = the slot a scheduled run belongs to (Asia/Bangkok wall
//   time); NULL for a manual run ("run now"). UNIQUE (job, scheduled_for):
//   one run per slot, even when several API instances tick at once (the
//   MariaDB GET_LOCK in the scheduler is the first guard, this the second).
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

exports.up = async (knex) => {
  await knex.raw(`CREATE TABLE job_runs (
    run_id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    job            VARCHAR(30)     NOT NULL COMMENT 'backup, archive, overdue',
    scheduled_for  DATETIME        NULL COMMENT 'Slot (Asia/Bangkok); NULL = manual run',
    started_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at    DATETIME        NULL,
    status         ENUM('RUNNING','SUCCESS','FAILED') NOT NULL DEFAULT 'RUNNING',
    detail         TEXT            NULL COMMENT 'JSON result or error',
    triggered_by   INT UNSIGNED    NULL COMMENT 'User for a manual run',
    instance       VARCHAR(100)    NULL COMMENT 'host:pid that ran it',
    PRIMARY KEY (run_id),
    UNIQUE KEY uq_job_runs_slot (job, scheduled_for),
    KEY ix_job_runs_started (job, started_at)
  ) ${T}`);
};

exports.down = async (knex) => {
  await knex.raw("DROP TABLE IF EXISTS job_runs");
};
