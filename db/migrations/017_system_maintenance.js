// Migration 017 — system_maintenance: the maintenance state, one row (id 1),
// in the database so it survives restarts and deploys (service/maintenance.js).
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
const T = "ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";

exports.up = async (knex) => {
  await knex.raw(`CREATE TABLE IF NOT EXISTS system_maintenance (
    id                 TINYINT UNSIGNED NOT NULL,
    status             ENUM('OPEN','COUNTDOWN','ACTIVE') NOT NULL DEFAULT 'OPEN',
    deadline_at        DATETIME         NULL COMMENT 'End of the countdown, set from the database clock',
    reason             VARCHAR(500)     NULL,
    expected_reopen_at DATETIME         NULL,
    changed_by         INT UNSIGNED     NULL COMMENT 'No FK: the row outlives its user',
    changed_at         DATETIME         NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ${T}`);
  await knex.raw("INSERT IGNORE INTO system_maintenance (id, status) VALUES (1, 'OPEN')");
};

exports.down = async (knex) => {
  await knex.raw("DROP TABLE IF EXISTS system_maintenance");
};
