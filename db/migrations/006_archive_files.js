// Migration 006 — archive files (final round, part 4). After
// sp_archive_completed_shipments moves the rows, the API moves the attachment
// files from STORAGE_DIR to ARCHIVE_STORAGE_DIR (copy, verify size, delete)
// and records the result on the run.
exports.up = async (knex) => {
  await knex.raw(`ALTER TABLE archive_runs
    ADD COLUMN files_moved  INT  NOT NULL DEFAULT 0 AFTER shipments_moved,
    ADD COLUMN files_failed INT  NOT NULL DEFAULT 0 AFTER files_moved,
    ADD COLUMN file_errors  TEXT NULL COMMENT 'JSON [{ attachmentId, path, error }]' AFTER files_failed`);
};

exports.down = async (knex) => {
  await knex.raw("ALTER TABLE archive_runs DROP COLUMN file_errors, DROP COLUMN files_failed, DROP COLUMN files_moved");
};
