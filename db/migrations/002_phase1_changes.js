// Migration 002 — the approved Phase 1 changes to the baseline schema:
//  1. Tracking number {ORIGIN}-{DEST}-{NNNNN}-{YY}: one counter per
//     (origin, dest, year), restarting each year, 5 digits, error past 99999.
//  2. Number assigned on ship, so drafts have none: tracking_no NULL,
//     VARCHAR(30), still unique (main and archive); tracking_prefix removed.
//  3. Authentication ID = desk property code + 3-digit counter per property.
//  4. v_user_access_properties always includes the desk, even if inactive.
//  5. FK shipments.received_by -> users.user_id ON DELETE SET NULL.
//  6. users.must_change_password defaults to 0.
//
// Both generators use the same row-lock pattern: INSERT ... ON DUPLICATE KEY
// UPDATE last_no = LAST_INSERT_ID(last_no + 1). The counter row stays locked
// until the caller's transaction ends, so callers must run them inside the
// transaction that also inserts the shipment / user. The procedures never
// COMMIT. The year is today's at +07:00, independent of the session time zone.
const config = require("../../src/config/env");

const A = "`" + config.db.archiveName + "`";
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const up = [
  // 1. tracking sequences per (origin, dest, year)
  `DROP PROCEDURE IF EXISTS sp_next_tracking_no`,
  `DROP TABLE IF EXISTS tracking_sequences`,
  `CREATE TABLE tracking_sequences (
    origin_property_code  VARCHAR(20)       NOT NULL,
    dest_property_code    VARCHAR(20)       NOT NULL,
    seq_year              SMALLINT UNSIGNED NOT NULL COMMENT 'Calendar year at +07:00',
    last_no               INT UNSIGNED      NOT NULL DEFAULT 0,
    PRIMARY KEY (origin_property_code, dest_property_code, seq_year),
    KEY ix_tracking_sequences_dest (dest_property_code),
    CONSTRAINT fk_tracking_seq_origin FOREIGN KEY (origin_property_code) REFERENCES properties (property_code) ON UPDATE CASCADE,
    CONSTRAINT fk_tracking_seq_dest   FOREIGN KEY (dest_property_code)   REFERENCES properties (property_code) ON UPDATE CASCADE
  ) ${T}`,
  `CREATE PROCEDURE sp_next_tracking_no(IN p_origin VARCHAR(20), IN p_dest VARCHAR(20), OUT p_tracking_no VARCHAR(30))
  BEGIN
    DECLARE v_year SMALLINT UNSIGNED;
    DECLARE v_no INT UNSIGNED;

    IF p_origin IS NULL OR p_dest IS NULL OR p_origin = '' OR p_dest = '' OR p_origin = p_dest THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TRACKING_INVALID_ROUTE';
    END IF;

    SET v_year = YEAR(CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '+07:00'));

    INSERT INTO tracking_sequences (origin_property_code, dest_property_code, seq_year, last_no)
    VALUES (p_origin, p_dest, v_year, LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1);
    SET v_no = LAST_INSERT_ID();

    IF v_no > 99999 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'TRACKING_SEQUENCE_EXHAUSTED';
    END IF;

    SET p_tracking_no = CONCAT(p_origin, '-', p_dest, '-', LPAD(v_no, 5, '0'), '-', LPAD(v_year MOD 100, 2, '0'));
  END`,

  // 2. tracking_no NULL until shipped
  `ALTER TABLE shipments MODIFY tracking_no VARCHAR(30) NULL COMMENT '{ORIGIN}-{DEST}-{NNNNN}-{YY}; NULL until shipped'`,
  `ALTER TABLE ${A}.shipments MODIFY tracking_no VARCHAR(30) NULL COMMENT '{ORIGIN}-{DEST}-{NNNNN}-{YY}; NULL until shipped'`,
  `DELETE FROM app_settings WHERE setting_key = 'tracking_prefix'`,

  // 3. Authentication ID sequences
  `CREATE TABLE IF NOT EXISTS auth_id_sequences (
    property_code  VARCHAR(20)  NOT NULL,
    last_no        INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (property_code),
    CONSTRAINT fk_auth_id_seq_property FOREIGN KEY (property_code) REFERENCES properties (property_code) ON UPDATE CASCADE
  ) ${T}`,
  `DROP PROCEDURE IF EXISTS sp_next_auth_id`,
  `CREATE PROCEDURE sp_next_auth_id(IN p_property VARCHAR(20), OUT p_auth_id VARCHAR(20))
  BEGIN
    DECLARE v_no INT UNSIGNED;

    IF p_property IS NULL OR p_property = '' THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_ID_INVALID_PROPERTY';
    END IF;

    INSERT INTO auth_id_sequences (property_code, last_no)
    VALUES (p_property, LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1);
    SET v_no = LAST_INSERT_ID();

    IF v_no > 999 THEN
      SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AUTH_ID_SEQUENCE_EXHAUSTED';
    END IF;

    SET p_auth_id = CONCAT(p_property, LPAD(v_no, 3, '0'));
  END`,

  // 4. desk always in the access scope
  `CREATE OR REPLACE VIEW v_user_access_properties AS
  SELECT u.user_id, p.property_code
  FROM users u
  JOIN properties p
  WHERE p.property_code = u.desk_property_code
     OR (p.is_active = 1 AND (
           u.access_scope = 'ALL'
        OR EXISTS (SELECT 1 FROM user_access_properties a WHERE a.user_id = u.user_id AND a.property_code = p.property_code)))`,

  // 5. received_by -> users
  `ALTER TABLE shipments
    ADD KEY ix_shipments_received_by (received_by),
    ADD CONSTRAINT fk_shipments_receiver FOREIGN KEY (received_by) REFERENCES users (user_id) ON DELETE SET NULL`,

  // 6. no forced password change by default
  `ALTER TABLE users MODIFY must_change_password TINYINT(1) NOT NULL DEFAULT 0`,
];

const down = [
  `ALTER TABLE users MODIFY must_change_password TINYINT(1) NOT NULL DEFAULT 1`,
  `ALTER TABLE shipments DROP FOREIGN KEY fk_shipments_receiver`,
  `ALTER TABLE shipments DROP KEY ix_shipments_received_by`,
  `CREATE OR REPLACE VIEW v_user_access_properties AS
  SELECT u.user_id, p.property_code
  FROM users u
  JOIN properties p ON p.is_active = 1
  WHERE u.access_scope = 'ALL'
     OR p.property_code = u.desk_property_code
     OR EXISTS (SELECT 1 FROM user_access_properties a WHERE a.user_id = u.user_id AND a.property_code = p.property_code)`,
  `DROP PROCEDURE IF EXISTS sp_next_auth_id`,
  `DROP TABLE IF EXISTS auth_id_sequences`,
  `INSERT IGNORE INTO app_settings (setting_key, setting_value, description) VALUES ('tracking_prefix','KJ','Tracking number prefix')`,
  // Fails if shipments without a number exist — they cannot go back to NOT NULL.
  `ALTER TABLE ${A}.shipments MODIFY tracking_no VARCHAR(20) NOT NULL COMMENT 'KJ-YYMMDD-NNNN'`,
  `ALTER TABLE shipments MODIFY tracking_no VARCHAR(20) NOT NULL COMMENT 'KJ-YYMMDD-NNNN'`,
  `DROP PROCEDURE IF EXISTS sp_next_tracking_no`,
  `DROP TABLE IF EXISTS tracking_sequences`,
  `CREATE TABLE tracking_sequences (
    seq_date  DATE         NOT NULL,
    last_no   INT UNSIGNED NOT NULL DEFAULT 0,
    PRIMARY KEY (seq_date)
  ) ${T}`,
  `CREATE PROCEDURE sp_next_tracking_no(OUT p_tracking_no VARCHAR(20))
  BEGIN
    INSERT INTO tracking_sequences (seq_date, last_no)
    VALUES (CURDATE(), LAST_INSERT_ID(1))
    ON DUPLICATE KEY UPDATE last_no = LAST_INSERT_ID(last_no + 1);

    SET p_tracking_no = CONCAT('KJ-', DATE_FORMAT(CURDATE(), '%y%m%d'), '-', LPAD(LAST_INSERT_ID(), 4, '0'));
  END`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
