// Migration 014 — user_profile_changes: the change log of first name, last
// name, email, department and desk property (own profile page and the admin
// user edit), and of password changes (values always NULL). Main database
// only; rows are kept forever. No foreign keys: a row must outlive its user.
// One change_group per save; written in the transaction of the update.
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

exports.up = async (knex) => {
  await knex.raw(`CREATE TABLE user_profile_changes (
    change_id     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    change_group  CHAR(36)        NOT NULL COMMENT 'UUID, one per save',
    user_id       INT UNSIGNED    NOT NULL COMMENT 'The user changed',
    changed_by    INT UNSIGNED    NOT NULL COMMENT 'The user who made the change',
    source        ENUM('SELF','ADMIN') NOT NULL,
    field_name    VARCHAR(30)     NOT NULL,
    old_value     VARCHAR(255)    NULL COMMENT 'Always NULL for password',
    new_value     VARCHAR(255)    NULL COMMENT 'Always NULL for password',
    old_label     VARCHAR(255)    NULL COMMENT 'Readable snapshot of a department / desk property',
    new_label     VARCHAR(255)    NULL COMMENT 'Readable snapshot of a department / desk property',
    ip_address    VARCHAR(45)     NULL,
    created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (change_id),
    KEY ix_user_profile_changes_user (user_id, created_at),
    KEY ix_user_profile_changes_created (created_at)
  ) ${T}`);
};

exports.down = async (knex) => {
  await knex.raw("DROP TABLE IF EXISTS user_profile_changes");
};
