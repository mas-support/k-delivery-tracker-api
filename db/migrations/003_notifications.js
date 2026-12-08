// Migration 003 — notifications (final round, part 1):
//  - users.email (optional; the email channel needs it).
//  - notifications: one row per recipient and channel. IN_APP rows carry the
//    read state (read_at); EMAIL rows carry the delivery state (PENDING,
//    SENT, FAILED, or SKIPPED when email is off or the user has no address).
//    shipment_id is SET NULL on delete, so archiving a shipment keeps the
//    notification history (sp_archive_completed_shipments deletes shipments).
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const up = [
  `ALTER TABLE users ADD COLUMN email VARCHAR(255) NULL AFTER last_name`,
  `CREATE TABLE notifications (
    notification_id  BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id          INT UNSIGNED    NOT NULL,
    type             VARCHAR(30)     NOT NULL COMMENT 'SHIPPED, RECEIVED, PARTIAL_RECEIVED, RETURN_REQUESTED, RETURNED, OVERDUE',
    shipment_id      BIGINT UNSIGNED NULL,
    title            VARCHAR(200)    NOT NULL,
    body             VARCHAR(1000)   NULL,
    channel          ENUM('IN_APP','EMAIL') NOT NULL,
    status           ENUM('SENT','PENDING','FAILED','SKIPPED') NOT NULL,
    error            VARCHAR(500)    NULL,
    read_at          DATETIME        NULL,
    created_at       DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at          DATETIME        NULL,
    PRIMARY KEY (notification_id),
    KEY ix_notifications_inbox (user_id, channel, read_at, created_at),
    KEY ix_notifications_shipment (shipment_id, type),
    KEY ix_notifications_pending (channel, status),
    CONSTRAINT fk_notifications_user     FOREIGN KEY (user_id)     REFERENCES users (user_id)         ON DELETE CASCADE,
    CONSTRAINT fk_notifications_shipment FOREIGN KEY (shipment_id) REFERENCES shipments (shipment_id) ON DELETE SET NULL
  ) ${T}`,
];

const down = [`DROP TABLE IF EXISTS notifications`, `ALTER TABLE users DROP COLUMN email`];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
