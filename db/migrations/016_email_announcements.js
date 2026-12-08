// Migration 016 — email announcements (admin only):
//  1. email_outbox.bcc_emails: one announcement is one row, every recipient in
//     BCC. MEDIUMTEXT: a list of thousands of addresses outgrows TEXT.
//  2. email_announcements: the history (subject, body, sender, recipients),
//     linked to its outbox row for the status. Rows older than 90 days go in
//     the nightly clean-up (service/housekeeping.js).
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

// DDL is not transactional: a run that stopped half-way can be run again
// (ADD COLUMN IF NOT EXISTS is MariaDB-only).
exports.up = async (knex) => {
  const [cols] = await knex.raw("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'email_outbox' AND COLUMN_NAME = 'bcc_emails'");
  if (Number(cols[0].n) === 0) await knex.raw("ALTER TABLE email_outbox ADD COLUMN bcc_emails MEDIUMTEXT NULL COMMENT 'Comma separated' AFTER cc_emails");
  await knex.raw(`CREATE TABLE IF NOT EXISTS email_announcements (
    announcement_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    subject          VARCHAR(300)    NOT NULL,
    body             TEXT            NOT NULL,
    sent_by          INT UNSIGNED    NULL,
    sent_by_name     VARCHAR(201)    NOT NULL COMMENT 'Snapshot: the row outlives its user',
    recipient_count  INT UNSIGNED    NOT NULL,
    recipient_emails MEDIUMTEXT      NOT NULL COMMENT 'Comma separated',
    email_id         BIGINT UNSIGNED NULL,
    created_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (announcement_id),
    KEY ix_email_announcements_created (created_at),
    KEY ix_email_announcements_email (email_id),
    KEY ix_email_announcements_user (sent_by),
    CONSTRAINT fk_email_announcements_email FOREIGN KEY (email_id) REFERENCES email_outbox (email_id) ON DELETE SET NULL,
    CONSTRAINT fk_email_announcements_user  FOREIGN KEY (sent_by)  REFERENCES users (user_id)         ON DELETE SET NULL
  ) ${T}`);
};

exports.down = async (knex) => {
  await knex.raw("DROP TABLE IF EXISTS email_announcements");
  await knex.raw("ALTER TABLE email_outbox DROP COLUMN bcc_emails");
};
