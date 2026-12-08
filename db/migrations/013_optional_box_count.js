// Migration 013 — box count optional: shipments.box_count becomes NULL-able
// (NULL = not entered; the API stores 0 / empty as NULL), and any 0 becomes
// NULL. Both databases (the archive keeps the same columns).
// MySQL 5.6 / MariaDB 11 (CLAUDE.md "DB compatibility").
//
// Run without a wrapping transaction (MySQL DDL commits implicitly anyway),
// re-runnable (MODIFY to the same definition is a no-op), and checked at the
// end: it fails, and so is not recorded, unless both columns are NULL-able.
// On the dev DB a first run once changed only the archive and was not
// recorded; running it again completes it.
const config = require("../../src/config/env");

const A = "`" + config.db.archiveName + "`";
const COMMENT = "COMMENT 'Boxes in the shipment (NULL = not entered)'";

const up = [
  `ALTER TABLE shipments MODIFY box_count SMALLINT UNSIGNED NULL DEFAULT NULL ${COMMENT}`,
  "UPDATE shipments SET box_count = NULL WHERE box_count = 0",
  `ALTER TABLE ${A}.shipments MODIFY box_count SMALLINT UNSIGNED NULL DEFAULT NULL ${COMMENT}`,
  `UPDATE ${A}.shipments SET box_count = NULL WHERE box_count = 0`,
];

// down(): NULL goes back to 1 (the old default).
const down = [
  `UPDATE ${A}.shipments SET box_count = 1 WHERE box_count IS NULL`,
  `ALTER TABLE ${A}.shipments MODIFY box_count SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Boxes in the shipment'`,
  "UPDATE shipments SET box_count = 1 WHERE box_count IS NULL",
  "ALTER TABLE shipments MODIFY box_count SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Boxes in the shipment'",
];

async function nullable(knex, schema) {
  const [rows] = await knex.raw(
    "SELECT is_nullable AS n FROM information_schema.columns WHERE table_schema = ? AND table_name = 'shipments' AND column_name = 'box_count'",
    [schema]
  );
  return rows.length === 1 && rows[0].n === "YES";
}

exports.config = { transaction: false };

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
  for (const schema of [config.db.name, config.db.archiveName]) {
    if (!(await nullable(knex, schema))) throw new Error(`013: ${schema}.shipments.box_count is still NOT NULL`);
  }
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};
