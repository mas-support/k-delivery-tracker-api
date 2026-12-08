// Migration 009 — shipment email:
//  1. properties.default_email: the property's shared address(es), one or
//     more separated by comma or semicolon (validated by the API). Not indexed.
//  2. email_outbox: one row per mail to send (written in the ship
//     transaction; sent after commit, retried by the "email" job). Recipients
//     and sender are resolved when the row is written and stored in it.
//     shipment_id is SET NULL on delete; the archive procedure deletes a
//     shipment's rows first (they are not copied to the archive database).
//  3. sp_archive_completed_shipments: migration 008's procedure plus that delete.
// Runs on MySQL 5.6 and MariaDB 11 (CLAUDE.md "DB compatibility").
const { ARCHIVE_PROCEDURE: PROCEDURE_008 } = require("./008_production_round");

const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const BEFORE = "    DELETE s FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;";
if (!PROCEDURE_008.includes(BEFORE)) throw new Error("Migration 009: unexpected archive procedure text");
const PROCEDURE_009 = PROCEDURE_008.replace(
  BEFORE,
  `    DELETE o FROM email_outbox o JOIN tmp_archive_ids t ON t.shipment_id = o.shipment_id;\n\n${BEFORE}`
);

const ADD_DEFAULT_EMAIL = `ALTER TABLE properties ADD COLUMN default_email VARCHAR(500) NULL COMMENT 'Shared address(es), comma or semicolon separated' AFTER remark`;

const up = [
  `CREATE TABLE IF NOT EXISTS email_outbox (
    email_id       BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    shipment_id    BIGINT UNSIGNED NULL,
    trigger_event  VARCHAR(30)     NOT NULL DEFAULT 'SHIPPED',
    from_name      VARCHAR(150)    NULL,
    from_email     VARCHAR(255)    NULL,
    reply_to       VARCHAR(255)    NULL,
    to_emails      TEXT            NULL COMMENT 'Comma separated',
    cc_emails      TEXT            NULL COMMENT 'Comma separated',
    subject        VARCHAR(300)    NOT NULL,
    status         ENUM('PENDING','SENT','FAILED','SKIPPED') NOT NULL DEFAULT 'PENDING',
    attempts       INT             NOT NULL DEFAULT 0,
    last_error     VARCHAR(1000)   NULL,
    created_by     INT UNSIGNED    NULL,
    created_at     DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at        DATETIME        NULL,
    PRIMARY KEY (email_id),
    KEY ix_email_outbox_status (status, created_at),
    KEY ix_email_outbox_shipment (shipment_id),
    KEY ix_email_outbox_created_by (created_by),
    CONSTRAINT fk_email_outbox_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id) ON DELETE SET NULL,
    CONSTRAINT fk_email_outbox_user     FOREIGN KEY (created_by)  REFERENCES users (user_id)         ON DELETE SET NULL
  ) ${T}`,

  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_009,
];

const down = [
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_008,
  `DROP TABLE IF EXISTS email_outbox`,
  `ALTER TABLE properties DROP COLUMN default_email`,
];

// DDL is not transactional: a run that stopped half-way can be run again
// (the column is checked first; ADD COLUMN IF NOT EXISTS is MariaDB-only).
exports.up = async (knex) => {
  const [cols] = await knex.raw("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'properties' AND COLUMN_NAME = 'default_email'");
  if (Number(cols[0].n) === 0) await knex.raw(ADD_DEFAULT_EMAIL);
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};

// The procedure text, for later migrations that change it (011).
exports.ARCHIVE_PROCEDURE = PROCEDURE_009;
