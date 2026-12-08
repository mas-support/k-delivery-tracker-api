// Migration 008 — production round:
//  1. Driver trips removed: trip_shipments, trips, trip_route_stops,
//     trip_routes, trip_sequences, vehicles, sp_next_trip_no and the "trips"
//     menu (its role / user permissions cascade).
//  2. shipments.box_count (boxes in the shipment, at least 1) and
//     shipments.split_from_shipment_id (the draft this one was split from;
//     self FK ON DELETE SET NULL in the main database only).
//  3. shipment_attachments.kind gains RETURN_PHOTO (photos of a return
//     request, linked to its RETURN_REQUESTED event).
//  4. The archive database (config.db.archiveName) gets the same columns, so
//     its tables stay column-compatible (plus archived_at, archive_run_id).
//  5. sp_archive_completed_shipments copies with explicit column lists (no
//     s.*) and archives a split family (a draft, its splits, their splits …)
//     only when every member qualifies, so split links never point from the
//     main database into the archive or the other way round.
// SQL kept to what MariaDB 11.4 and MySQL 5.6 both run: no recursive CTE (the
// family root is found by a bounded loop) and no temporary table read twice
// in one statement.
const config = require("../../src/config/env");

const A = "`" + config.db.archiveName + "`";

const SHIPMENT_COLUMNS = [
  "shipment_id", "tracking_no", "origin_property_code", "dest_property_code", "sender_department_id", "sender_name", "sender_user_id",
  "receiver_department_id", "receiver_name", "status", "priority", "is_fragile", "box_count", "split_from_shipment_id", "due_date", "note",
  "return_reason_code", "return_reason_text", "shipped_at", "received_at", "received_by", "return_requested_at", "returned_at", "cancelled_at",
  "completed_at", "created_by", "updated_by", "created_at", "updated_at",
];
const ITEM_COLUMNS = ["item_id", "shipment_id", "line_no", "item_name", "quantity", "unit", "usage_location", "note", "received_qty", "created_at", "updated_at"];
const EVENT_COLUMNS = ["event_id", "shipment_id", "event_type", "status_after", "property_code", "location_text", "user_id", "actor_name", "note", "created_at"];
const ATTACHMENT_COLUMNS = ["attachment_id", "shipment_id", "item_id", "event_id", "kind", "file_path", "file_name", "mime_type", "size_bytes", "uploaded_by", "uploaded_at"];

// INSERT INTO archive.<table> (cols, archived_at, archive_run_id) SELECT x.cols, NOW(), v_run_id ...
function copy(table, alias, cols) {
  return `INSERT INTO ${A}.${table} (${cols.join(", ")}, archived_at, archive_run_id)
    SELECT ${cols.map((c) => `${alias}.${c}`).join(", ")}, NOW(), v_run_id
      FROM ${table} ${alias} JOIN tmp_archive_ids t ON t.shipment_id = ${alias}.shipment_id;`;
}

const KINDS_OLD = "'ITEM_PHOTO','DAMAGE_PHOTO','SIGNATURE','DOCUMENT'";
const KINDS_NEW = "'ITEM_PHOTO','DAMAGE_PHOTO','SIGNATURE','RETURN_PHOTO','DOCUMENT'";

const ARCHIVE_PROCEDURE = `CREATE PROCEDURE sp_archive_completed_shipments(IN p_days INT, IN p_triggered_by INT UNSIGNED)
  BEGIN
    DECLARE v_run_id BIGINT UNSIGNED DEFAULT NULL;
    DECLARE v_count INT DEFAULT 0;
    DECLARE v_changed INT DEFAULT 0;
    DECLARE v_steps INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
      ROLLBACK;
      UPDATE archive_runs
         SET status = 'FAILED', finished_at = NOW(), error_message = 'SQL error during archive; see server log'
       WHERE run_id = v_run_id;
      RESIGNAL;
    END;

    INSERT INTO archive_runs (started_at, status, retention_days, triggered_by)
    VALUES (NOW(), 'RUNNING', p_days, p_triggered_by);
    SET v_run_id = LAST_INSERT_ID();

    -- Finished shipments completed more than p_days ago.
    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;
    CREATE TEMPORARY TABLE tmp_archive_ids (shipment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=MEMORY;
    INSERT INTO tmp_archive_ids (shipment_id)
    SELECT shipment_id
      FROM shipments
     WHERE status IN ('RECEIVED','PARTIAL','RETURNED','CANCELLED')
       AND completed_at IS NOT NULL
       AND completed_at < NOW() - INTERVAL p_days DAY;

    -- Split families: every shipment with a split link, with the root of its
    -- family (walk split_from up until it is NULL; depth is bounded).
    DROP TEMPORARY TABLE IF EXISTS tmp_archive_family;
    CREATE TEMPORARY TABLE tmp_archive_family (
      shipment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY,
      root_id     BIGINT UNSIGNED NOT NULL,
      KEY ix_root (root_id)
    ) ENGINE=MEMORY;
    INSERT INTO tmp_archive_family (shipment_id, root_id)
    SELECT shipment_id, shipment_id FROM shipments WHERE split_from_shipment_id IS NOT NULL
    UNION
    SELECT split_from_shipment_id, split_from_shipment_id FROM shipments WHERE split_from_shipment_id IS NOT NULL;
    REPEAT
      UPDATE tmp_archive_family f JOIN shipments s ON s.shipment_id = f.root_id
         SET f.root_id = s.split_from_shipment_id
       WHERE s.split_from_shipment_id IS NOT NULL;
      SET v_changed = ROW_COUNT();
      SET v_steps = v_steps + 1;
    UNTIL v_changed = 0 OR v_steps >= 1000 END REPEAT;

    -- A family with any member that does not qualify stays whole.
    DROP TEMPORARY TABLE IF EXISTS tmp_archive_blocked;
    CREATE TEMPORARY TABLE tmp_archive_blocked (root_id BIGINT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=MEMORY;
    INSERT IGNORE INTO tmp_archive_blocked (root_id)
    SELECT f.root_id FROM tmp_archive_family f LEFT JOIN tmp_archive_ids t ON t.shipment_id = f.shipment_id WHERE t.shipment_id IS NULL;
    DELETE t FROM tmp_archive_ids t
      JOIN tmp_archive_family f ON f.shipment_id = t.shipment_id
      JOIN tmp_archive_blocked b ON b.root_id = f.root_id;

    SELECT COUNT(*) INTO v_count FROM tmp_archive_ids;

    START TRANSACTION;

    ${copy("shipments", "s", SHIPMENT_COLUMNS)}

    ${copy("shipment_items", "i", ITEM_COLUMNS)}

    ${copy("shipment_events", "e", EVENT_COLUMNS)}

    ${copy("shipment_attachments", "a", ATTACHMENT_COLUMNS)}

    DELETE s FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;

    COMMIT;

    UPDATE archive_runs
       SET status = 'SUCCESS', finished_at = NOW(), shipments_moved = v_count
     WHERE run_id = v_run_id;

    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;
    DROP TEMPORARY TABLE IF EXISTS tmp_archive_family;
    DROP TEMPORARY TABLE IF EXISTS tmp_archive_blocked;

    SELECT v_run_id AS run_id, v_count AS shipments_moved;
  END`;

// The procedure as migration 001 created it (for down()).
const ARCHIVE_PROCEDURE_001 = `CREATE PROCEDURE sp_archive_completed_shipments(IN p_days INT, IN p_triggered_by INT UNSIGNED)
  BEGIN
    DECLARE v_run_id BIGINT UNSIGNED DEFAULT NULL;
    DECLARE v_count INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
      ROLLBACK;
      UPDATE archive_runs
         SET status = 'FAILED', finished_at = NOW(), error_message = 'SQL error during archive; see server log'
       WHERE run_id = v_run_id;
      RESIGNAL;
    END;

    INSERT INTO archive_runs (started_at, status, retention_days, triggered_by)
    VALUES (NOW(), 'RUNNING', p_days, p_triggered_by);
    SET v_run_id = LAST_INSERT_ID();

    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;
    CREATE TEMPORARY TABLE tmp_archive_ids (shipment_id BIGINT UNSIGNED NOT NULL PRIMARY KEY) ENGINE=MEMORY;

    INSERT INTO tmp_archive_ids (shipment_id)
    SELECT shipment_id
      FROM shipments
     WHERE status IN ('RECEIVED','PARTIAL','RETURNED','CANCELLED')
       AND completed_at IS NOT NULL
       AND completed_at < NOW() - INTERVAL p_days DAY;

    SELECT COUNT(*) INTO v_count FROM tmp_archive_ids;

    START TRANSACTION;

    INSERT INTO ${A}.shipments
    SELECT s.*, NOW(), v_run_id FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;

    INSERT INTO ${A}.shipment_items
    SELECT i.*, NOW(), v_run_id FROM shipment_items i JOIN tmp_archive_ids t ON t.shipment_id = i.shipment_id;

    INSERT INTO ${A}.shipment_events
    SELECT e.*, NOW(), v_run_id FROM shipment_events e JOIN tmp_archive_ids t ON t.shipment_id = e.shipment_id;

    INSERT INTO ${A}.shipment_attachments
    SELECT a.*, NOW(), v_run_id FROM shipment_attachments a JOIN tmp_archive_ids t ON t.shipment_id = a.shipment_id;

    DELETE s FROM shipments s JOIN tmp_archive_ids t ON t.shipment_id = s.shipment_id;

    COMMIT;

    UPDATE archive_runs
       SET status = 'SUCCESS', finished_at = NOW(), shipments_moved = v_count
     WHERE run_id = v_run_id;

    DROP TEMPORARY TABLE IF EXISTS tmp_archive_ids;

    SELECT v_run_id AS run_id, v_count AS shipments_moved;
  END`;

const up = [
  // 1. driver trips
  `DROP TABLE IF EXISTS trip_shipments`,
  `DROP TABLE IF EXISTS trips`,
  `DROP TABLE IF EXISTS trip_route_stops`,
  `DROP TABLE IF EXISTS trip_routes`,
  `DROP TABLE IF EXISTS trip_sequences`,
  `DROP TABLE IF EXISTS vehicles`,
  `DROP PROCEDURE IF EXISTS sp_next_trip_no`,
  `DELETE FROM menus WHERE menu_key = 'trips'`,

  // 2. box count and split link (main)
  `ALTER TABLE shipments
    ADD COLUMN box_count SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Boxes in the shipment' AFTER is_fragile,
    ADD COLUMN split_from_shipment_id BIGINT UNSIGNED NULL COMMENT 'The draft this one was split from' AFTER box_count,
    ADD KEY ix_shipments_split_from (split_from_shipment_id),
    ADD CONSTRAINT fk_shipments_split_from FOREIGN KEY (split_from_shipment_id) REFERENCES shipments (shipment_id) ON DELETE SET NULL`,

  // 3. return photos (main)
  `ALTER TABLE shipment_attachments MODIFY kind ENUM(${KINDS_NEW}) NOT NULL`,

  // 4. the archive database, same columns (no FKs there)
  `ALTER TABLE ${A}.shipments
    ADD COLUMN box_count SMALLINT UNSIGNED NOT NULL DEFAULT 1 COMMENT 'Boxes in the shipment' AFTER is_fragile,
    ADD COLUMN split_from_shipment_id BIGINT UNSIGNED NULL COMMENT 'The draft this one was split from' AFTER box_count,
    ADD KEY ix_shipments_split_from (split_from_shipment_id)`,
  `ALTER TABLE ${A}.shipment_attachments MODIFY kind ENUM(${KINDS_NEW}) NOT NULL`,

  // 5. the archive procedure
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  ARCHIVE_PROCEDURE,
];

// Irreversible part: the driver trip tables, sp_next_trip_no and the trips
// menu are NOT recreated (their data is gone; migration 004 has their
// definitions). Going down fails while RETURN_PHOTO attachments exist.
const down = [
  `DROP PROCEDURE IF EXISTS sp_archive_completed_shipments`,
  `ALTER TABLE ${A}.shipment_attachments MODIFY kind ENUM(${KINDS_OLD}) NOT NULL`,
  `ALTER TABLE ${A}.shipments DROP KEY ix_shipments_split_from, DROP COLUMN split_from_shipment_id, DROP COLUMN box_count`,
  `ALTER TABLE shipment_attachments MODIFY kind ENUM(${KINDS_OLD}) NOT NULL`,
  `ALTER TABLE shipments DROP FOREIGN KEY fk_shipments_split_from`,
  `ALTER TABLE shipments DROP KEY ix_shipments_split_from, DROP COLUMN split_from_shipment_id, DROP COLUMN box_count`,
  ARCHIVE_PROCEDURE_001,
];

exports.up = async (knex) => {
  for (const sql of up) await knex.raw(sql);
};

exports.down = async (knex) => {
  for (const sql of down) await knex.raw(sql);
};

// The procedure text, for later migrations that change it (009).
exports.ARCHIVE_PROCEDURE = ARCHIVE_PROCEDURE;
