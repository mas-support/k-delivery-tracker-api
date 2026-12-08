// Migration 011 — edit, split and cancel after shipping:
//  1. shipments.cancel_reason, cancelled_by (FK users ON DELETE SET NULL in
//     the main DB only); the archive DB gets the same columns.
//  2. shipment_events.event_type gains UPDATED (an edit after shipping), in
//     both databases.
//  3. sp_archive_completed_shipments: migration 009's procedure with the two
//     new columns in its explicit column lists.
//  4. A third permission level, "cancel" (ยกเลิก): menus.has_cancel /
//     cancel_desc, role_permissions / user_permissions.can_cancel, and
//     v_user_effective_permissions with can_cancel. Only the outbound menu has
//     it; it is granted wherever outbound edit is granted today.
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const config = require("../../src/config/env");
const { ARCHIVE_PROCEDURE: PROCEDURE_009 } = require("./009_shipment_email");

const A = "`" + config.db.archiveName + "`";

const COLS_OLD = "cancelled_at, completed_at";
const SELECT_OLD = "s.cancelled_at, s.completed_at";
if (!PROCEDURE_009.includes(COLS_OLD) || !PROCEDURE_009.includes(SELECT_OLD)) throw new Error("Migration 011: unexpected archive procedure text");
const PROCEDURE_011 = PROCEDURE_009.replace(COLS_OLD, "cancelled_at, cancel_reason, cancelled_by, completed_at").replace(
  SELECT_OLD,
  "s.cancelled_at, s.cancel_reason, s.cancelled_by, s.completed_at"
);

const EVENTS_OLD = "'CREATED','SHIPPED','CHECKPOINT','RECEIVED','PARTIAL_RECEIVED','RETURN_REQUESTED','RETURN_CHECKPOINT','RETURNED','CANCELLED','NOTE'";
const EVENTS_NEW = `${EVENTS_OLD},'UPDATED'`;

const VIEW = (withCancel) => `CREATE OR REPLACE VIEW v_user_effective_permissions AS
  SELECT
    u.user_id,
    m.menu_key,
    CASE WHEN u.use_custom_permissions = 1 THEN COALESCE(up.can_view, 0) ELSE COALESCE(rp.can_view, 0) END AS can_view,
    CASE WHEN u.use_custom_permissions = 1 THEN COALESCE(up.can_edit, 0) ELSE COALESCE(rp.can_edit, 0) END AS can_edit${
      withCancel
        ? `,
    CASE WHEN u.use_custom_permissions = 1 THEN COALESCE(up.can_cancel, 0) ELSE COALESCE(rp.can_cancel, 0) END AS can_cancel`
        : ""
    }
  FROM users u
  CROSS JOIN menus m
  LEFT JOIN role_permissions rp ON rp.role_code = u.role_code AND rp.menu_key = m.menu_key
  LEFT JOIN user_permissions up ON up.user_id = u.user_id AND up.menu_key = m.menu_key`;

const up = [
  // 1. cancel columns
  `ALTER TABLE shipments
    ADD COLUMN cancel_reason VARCHAR(500) NULL COMMENT 'Why it was cancelled (required after shipping)' AFTER cancelled_at,
    ADD COLUMN cancelled_by INT UNSIGNED NULL AFTER cancel_reason,
    ADD KEY ix_shipments_cancelled_by (cancelled_by),
    ADD CONSTRAINT fk_shipments_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (user_id) ON DELETE SET NULL`,
  `ALTER TABLE ${A}.shipments
    ADD COLUMN cancel_reason VARCHAR(500) NULL COMMENT 'Why it was cancelled (required after shipping)' AFTER cancelled_at,
    ADD COLUMN cancelled_by INT UNSIGNED NULL AFTER cancel_reason`,

  // 2. UPDATED events
  `ALTER TABLE shipment_events MODIFY event_type ENUM(${EVENTS_NEW}) NOT NULL`,
  `ALTER TABLE ${A}.shipment_events MODIFY event_type ENUM(${EVENTS_NEW}) NOT NULL`,

  // 3. archive procedure
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_011,

  // 4. the cancel permission level
  `ALTER TABLE menus
    ADD COLUMN has_cancel TINYINT(1) NOT NULL DEFAULT 0 AFTER has_edit,
    ADD COLUMN cancel_desc VARCHAR(255) NULL AFTER edit_desc`,
  `ALTER TABLE role_permissions ADD COLUMN can_cancel TINYINT(1) NOT NULL DEFAULT 0 AFTER can_edit`,
  `ALTER TABLE user_permissions ADD COLUMN can_cancel TINYINT(1) NOT NULL DEFAULT 0 AFTER can_edit`,
  `UPDATE menus SET has_cancel = 1, cancel_desc = 'ยกเลิกรายการที่ส่งออกแล้ว (ต้องใส่เหตุผล)' WHERE menu_key = 'outbound'`,
  `UPDATE role_permissions SET can_cancel = can_edit WHERE menu_key = 'outbound'`,
  `UPDATE user_permissions SET can_cancel = can_edit WHERE menu_key = 'outbound'`,
  VIEW(true),
];

// down() fails while UPDATED events exist (the enum cannot shrink over them).
const down = [
  VIEW(false),
  `ALTER TABLE user_permissions DROP COLUMN can_cancel`,
  `ALTER TABLE role_permissions DROP COLUMN can_cancel`,
  `ALTER TABLE menus DROP COLUMN cancel_desc, DROP COLUMN has_cancel`,
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  PROCEDURE_009,
  `ALTER TABLE ${A}.shipment_events MODIFY event_type ENUM(${EVENTS_OLD}) NOT NULL`,
  `ALTER TABLE shipment_events MODIFY event_type ENUM(${EVENTS_OLD}) NOT NULL`,
  `ALTER TABLE ${A}.shipments DROP COLUMN cancelled_by, DROP COLUMN cancel_reason`,
  `ALTER TABLE shipments DROP FOREIGN KEY fk_shipments_cancelled_by`,
  `ALTER TABLE shipments DROP KEY ix_shipments_cancelled_by, DROP COLUMN cancelled_by, DROP COLUMN cancel_reason`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};

exports.ARCHIVE_PROCEDURE = PROCEDURE_011;
