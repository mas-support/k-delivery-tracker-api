// Migration 015 — shipment_email_recipients: who gets a shipment's email, as
// reviewed on the create / edit form (To and CC, one row per address).
//  1. The table in the main database: FK to shipments ON DELETE CASCADE. No FK
//     to users: user_id only marks an address picked from the users, and a
//     row outlives its user.
//  2. The same table in the archive database (no FKs, plus archived_at and
//     archive_run_id).
//  3. sp_archive_completed_shipments: migration 011's procedure, copying the
//     rows with their shipment (the shipment's delete cascades them away).
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility"). The email is at most
// 191 characters, so the unique key fits utf8mb4 on MySQL 5.6.
const config = require("../../src/config/env");
const { ARCHIVE_PROCEDURE: PROCEDURE_011 } = require("./011_edit_cancel_after_ship");

const A = "`" + config.db.archiveName + "`";
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const COLUMNS = ["recipient_id", "shipment_id", "kind", "email", "display_name", "user_id", "sort_order", "created_at"];

const BEFORE = "    DELETE o FROM email_outbox o JOIN tmp_archive_ids t ON t.shipment_id = o.shipment_id;";
if (!PROCEDURE_011.includes(BEFORE)) throw new Error("Migration 015: unexpected archive procedure text");
const COPY = `    INSERT INTO ${A}.shipment_email_recipients (${COLUMNS.join(", ")}, archived_at, archive_run_id)
    SELECT ${COLUMNS.map((c) => `r.${c}`).join(", ")}, NOW(), v_run_id
      FROM shipment_email_recipients r JOIN tmp_archive_ids t ON t.shipment_id = r.shipment_id;`;
const PROCEDURE_015 = PROCEDURE_011.replace(BEFORE, `${COPY}\n\n${BEFORE}`);

const FIELDS = `
    shipment_id   BIGINT UNSIGNED   NOT NULL,
    kind          ENUM('TO','CC')   NOT NULL,
    email         VARCHAR(191)      NOT NULL,
    display_name  VARCHAR(150)      NULL,
    user_id       INT UNSIGNED      NULL COMMENT 'The user it was picked from; no FK',
    sort_order    SMALLINT UNSIGNED NOT NULL DEFAULT 0,
    created_at    DATETIME          NOT NULL DEFAULT CURRENT_TIMESTAMP,`;

const up = [
  `CREATE TABLE IF NOT EXISTS shipment_email_recipients (
    recipient_id  BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,${FIELDS}
    PRIMARY KEY (recipient_id),
    UNIQUE KEY uq_shipment_email_recipients (shipment_id, email),
    CONSTRAINT fk_shipment_email_recipients_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id) ON DELETE CASCADE
  ) ${T}`,

  `CREATE TABLE IF NOT EXISTS ${A}.shipment_email_recipients (
    recipient_id   BIGINT UNSIGNED  NOT NULL,${FIELDS}
    archived_at    DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    archive_run_id BIGINT UNSIGNED  NULL,
    PRIMARY KEY (recipient_id),
    UNIQUE KEY uq_shipment_email_recipients (shipment_id, email)
  ) ${T}`,

  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_015,
];

const down = [
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_011,
  `DROP TABLE IF EXISTS ${A}.shipment_email_recipients`,
  `DROP TABLE IF EXISTS shipment_email_recipients`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};

// The procedure text, for later migrations that change it.
exports.ARCHIVE_PROCEDURE = PROCEDURE_015;
