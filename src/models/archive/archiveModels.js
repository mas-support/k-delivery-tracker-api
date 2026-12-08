const config = require("../../config/env");
const { query, queryOne } = require("../query");

// The archive database (config.db.archiveName), reached through the one pool
// with qualified table names, and archive_runs in the main database. The
// search reads run on a READ ONLY connection (service/readOnly.js); the
// archive itself is moved by sp_archive_completed_shipments.

const A = "`" + config.db.archiveName + "`";
const FINISHED = ["RECEIVED", "PARTIAL", "RETURNED", "CANCELLED"];
// The archived items table, for the search's item keyword (sqlText.itemKeywordClause).
const ITEMS_TABLE = `${A}.shipment_items`;

// ---- archive runs (main database) ----------------------------------------------

const RUN_COLUMNS = "r.*, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS triggered_by_name";
const RUN_FROM = "FROM archive_runs r LEFT JOIN users u ON u.user_id = r.triggered_by";

async function getLastArchiveRunDB() {
  return queryOne(`SELECT ${RUN_COLUMNS} ${RUN_FROM} ORDER BY r.run_id DESC LIMIT 1`);
}

async function getArchiveRunsDB(limit) {
  return query(`SELECT ${RUN_COLUMNS} ${RUN_FROM} ORDER BY r.run_id DESC LIMIT ?`, [limit]);
}

const QUALIFIES = "status IN (?) AND completed_at IS NOT NULL AND completed_at < NOW() - INTERVAL ? DAY";

// Finished shipments completed more than `days` ago (before the split-family rule).
async function countEligibleDB(days, conn) {
  const row = await queryOne(`SELECT COUNT(*) AS n FROM shipments WHERE ${QUALIFIES}`, [FINISHED, days], conn);
  return Number(row.n);
}

// Every shipment with a split link: id, parent and whether it qualifies.
async function getSplitFamilyRowsDB(days, conn) {
  return query(
    `SELECT shipment_id, split_from_shipment_id, (${QUALIFIES}) AS qualifies
       FROM shipments
      WHERE split_from_shipment_id IS NOT NULL
         OR shipment_id IN (SELECT split_from_shipment_id FROM (SELECT split_from_shipment_id FROM shipments WHERE split_from_shipment_id IS NOT NULL) p)`,
    [FINISHED, days],
    conn
  );
}

// Moves the rows; returns { run_id, shipments_moved }.
async function callArchiveProcedureDB(days, triggeredBy) {
  const sets = await query("CALL sp_archive_completed_shipments(?, ?)", [days, triggeredBy]);
  return Array.isArray(sets[0]) ? sets[0][0] : sets[0];
}

async function getRunAttachmentFilesDB(runId) {
  return query(`SELECT attachment_id, file_path, size_bytes FROM ${A}.shipment_attachments WHERE archive_run_id = ? ORDER BY attachment_id`, [runId]);
}

async function setRunFileResultDB(runId, { filesMoved, filesFailed, fileErrors }) {
  return query("UPDATE archive_runs SET files_moved = ?, files_failed = ?, file_errors = ? WHERE run_id = ?", [filesMoved, filesFailed, fileErrors, runId]);
}

// ---- read-only search (archive database) --------------------------------------------

// `vis`: the archive visibility clause on s (service/propertyScope.js).
async function countArchivedDB(vis, conn) {
  const row = await queryOne(`SELECT COUNT(*) AS n FROM ${A}.shipments s WHERE ${vis.sql}`, vis.params, conn);
  return Number(row.n);
}

// Main-database lookups (property, department, reason names) by the pool's
// default database.
const SEARCH_COLUMNS = `s.*, po.property_name AS origin_name, pd.property_name AS dest_name, ds.department_name AS sender_department_name,
  dr.department_name AS receiver_department_name, rr.reason_name AS return_reason_name`;
const SEARCH_FROM = `FROM ${A}.shipments s
  LEFT JOIN properties po ON po.property_code = s.origin_property_code
  LEFT JOIN properties pd ON pd.property_code = s.dest_property_code
  LEFT JOIN departments ds ON ds.department_id = s.sender_department_id
  LEFT JOIN departments dr ON dr.department_id = s.receiver_department_id
  LEFT JOIN return_reasons rr ON rr.reason_code = s.return_reason_code`;

async function countArchivedShipmentsDB(w, conn) {
  const row = await queryOne(`SELECT COUNT(*) AS total ${SEARCH_FROM} ${w.sql}`, w.params, conn);
  return Number(row.total);
}

async function getArchivedShipmentsDB(w, { sortColumn, order, limit, offset }, conn) {
  const dir = order === "desc" ? "DESC" : "ASC";
  return query(`SELECT ${SEARCH_COLUMNS} ${SEARCH_FROM} ${w.sql} ORDER BY ${sortColumn} ${dir}, s.shipment_id DESC LIMIT ? OFFSET ?`, [...w.params, limit, offset], conn);
}

async function getArchivedShipmentDB(id, conn) {
  return queryOne(`SELECT ${SEARCH_COLUMNS} ${SEARCH_FROM} WHERE s.shipment_id = ? LIMIT 1`, [id], conn);
}

async function getArchivedItemsDB(shipmentIds, conn) {
  if (!shipmentIds.length) return [];
  return query(`SELECT * FROM ${A}.shipment_items WHERE shipment_id IN (?) ORDER BY shipment_id, line_no`, [shipmentIds], conn);
}

async function getArchivedEventsDB(id, conn) {
  return query(`SELECT * FROM ${A}.shipment_events WHERE shipment_id = ? ORDER BY created_at, event_id`, [id], conn);
}

// Item photos, and photos / signatures linked to an event.
async function getArchivedDetailAttachmentsDB(id, conn) {
  return query(
    `SELECT * FROM ${A}.shipment_attachments WHERE shipment_id = ? AND (kind = 'ITEM_PHOTO' OR event_id IS NOT NULL) ORDER BY attachment_id`,
    [id],
    conn
  );
}

// With the archived shipment's origin, destination and creator, for the scope check.
async function getArchivedAttachmentDB(id, conn) {
  return queryOne(
    `SELECT a.*, s.origin_property_code, s.dest_property_code, s.created_by
       FROM ${A}.shipment_attachments a LEFT JOIN ${A}.shipments s ON s.shipment_id = a.shipment_id
      WHERE a.attachment_id = ? LIMIT 1`,
    [id],
    conn
  );
}

module.exports = {
  ITEMS_TABLE,
  getLastArchiveRunDB,
  getArchiveRunsDB,
  countEligibleDB,
  getSplitFamilyRowsDB,
  callArchiveProcedureDB,
  getRunAttachmentFilesDB,
  setRunFileResultDB,
  countArchivedDB,
  countArchivedShipmentsDB,
  getArchivedShipmentsDB,
  getArchivedShipmentDB,
  getArchivedItemsDB,
  getArchivedEventsDB,
  getArchivedDetailAttachmentsDB,
  getArchivedAttachmentDB,
};
