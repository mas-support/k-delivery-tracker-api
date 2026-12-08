// Migration 010 — the audit log is removed: menu "audit" (its role / user
// permissions cascade) and the audit_logs table. Login lockout keeps working
// from users.failed_login_count / locked_until / last_login_at.
// down() recreates the empty table and the menu (ADMIN view, as migration 007).
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

const up = [`DELETE FROM menus WHERE menu_key = 'audit'`, `DROP TABLE IF EXISTS audit_logs`];

const down = [
  `CREATE TABLE IF NOT EXISTS audit_logs (
    audit_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id      INT UNSIGNED NULL,
    action       VARCHAR(50)  NOT NULL COMMENT 'e.g. LOGIN, LOGIN_FAILED, USER_UPDATE, ROLE_UPDATE, PASSWORD_RESET',
    entity_type  VARCHAR(30)  NULL,
    entity_id    VARCHAR(50)  NULL,
    detail       TEXT         NULL COMMENT 'JSON text with before/after values',
    ip_address   VARCHAR(45)  NULL,
    created_at   DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (audit_id),
    KEY ix_audit_logs_user (user_id, created_at),
    KEY ix_audit_logs_entity (entity_type, entity_id),
    KEY ix_audit_logs_created (created_at)
  ) ${T}`,
  `INSERT INTO menus (menu_key, name_en, name_th, has_view, has_edit, view_desc, edit_desc, sort_order)
    VALUES ('audit','Audit log','บันทึกการใช้งาน',1,0,'ดูบันทึกการเปลี่ยนแปลงและการเข้าสู่ระบบ',NULL,10)`,
  `INSERT INTO role_permissions (role_code, menu_key, can_view, can_edit)
    SELECT role_code, 'audit', CASE WHEN role_code = 'ADMIN' THEN 1 ELSE 0 END, 0 FROM roles`,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
