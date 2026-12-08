const { query, queryOne } = require("../query");

// shipments, shipment_items, shipment_events. Rows for the API are read with
// the property / department / reason names joined in (VIEW_FROM).

// The creator's current desk property and department (users row), on every
// shipment row read, for propertyScope.canManageShipment. Scalar subqueries,
// so a FOR UPDATE on the shipment does not lock the users row.
const CREATOR_COLUMNS = `(SELECT cr.desk_property_code FROM users cr WHERE cr.user_id = s.created_by) AS creator_desk_property_code,
  (SELECT cr.department_id FROM users cr WHERE cr.user_id = s.created_by) AS creator_department_id`;
const BARE = `SELECT s.*, ${CREATOR_COLUMNS} FROM shipments s`;

const VIEW_COLUMNS = `s.*, ${CREATOR_COLUMNS}, po.property_name AS origin_name, pd.property_name AS dest_name, sp.tracking_no AS split_from_tracking_no,
  ds.department_name AS sender_department_name, dr.department_name AS receiver_department_name,
  rr.reason_name AS return_reason_name, TRIM(CONCAT(ur.first_name, ' ', COALESCE(ur.last_name, ''))) AS received_by_name,
  TRIM(CONCAT(uc.first_name, ' ', COALESCE(uc.last_name, ''))) AS cancelled_by_name,
  EXISTS (SELECT 1 FROM shipment_attachments da WHERE da.shipment_id = s.shipment_id AND da.kind = 'DOCUMENT') AS has_document`;

const VIEW_FROM = `FROM shipments s
  JOIN properties po ON po.property_code = s.origin_property_code
  JOIN properties pd ON pd.property_code = s.dest_property_code
  LEFT JOIN departments ds ON ds.department_id = s.sender_department_id
  LEFT JOIN departments dr ON dr.department_id = s.receiver_department_id
  LEFT JOIN return_reasons rr ON rr.reason_code = s.return_reason_code
  LEFT JOIN users ur ON ur.user_id = s.received_by
  LEFT JOIN users uc ON uc.user_id = s.cancelled_by
  LEFT JOIN shipments sp ON sp.shipment_id = s.split_from_shipment_id`;

// ---- reads -------------------------------------------------------------------------

async function getShipmentDB(shipmentId, conn) {
  return queryOne(`${BARE} WHERE s.shipment_id = ? LIMIT 1`, [shipmentId], conn);
}

// The bare row, locked for the rest of the transaction. Every status change
// starts here, so two transitions of one shipment never interleave.
async function lockShipmentDB(shipmentId, conn) {
  return queryOne(`${BARE} WHERE s.shipment_id = ? LIMIT 1 FOR UPDATE`, [shipmentId], conn);
}

async function getShipmentByTrackingDB(trackingNo) {
  return queryOne(`${BARE} WHERE s.tracking_no = ? LIMIT 1`, [trackingNo]);
}

async function getShipmentViewDB(shipmentId, conn) {
  return queryOne(`SELECT ${VIEW_COLUMNS} ${VIEW_FROM} WHERE s.shipment_id = ? LIMIT 1`, [shipmentId], conn);
}

// List / export / dashboard rows: `w` is a where() on the VIEW_FROM aliases.
async function countShipmentViewsDB(w, conn) {
  const row = await queryOne(`SELECT COUNT(*) AS total ${VIEW_FROM} ${w.sql}`, w.params, conn);
  return Number(row.total);
}

async function getShipmentViewsDB(w, { orderBy, limit, offset = 0 }, conn) {
  return query(`SELECT ${VIEW_COLUMNS} ${VIEW_FROM} ${w.sql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [...w.params, limit, offset], conn);
}

async function getItemsDB(shipmentIds, conn) {
  if (!shipmentIds.length) return [];
  return query("SELECT * FROM shipment_items WHERE shipment_id IN (?) ORDER BY shipment_id, line_no", [shipmentIds], conn);
}

async function getEventsDB(shipmentId, conn) {
  return query("SELECT * FROM shipment_events WHERE shipment_id = ? ORDER BY created_at, event_id", [shipmentId], conn);
}

// The shipments split from this one (with their numbers once shipped),
// without cancelled ones: "มีฉบับแยก" (track page, printed document) lists
// only the boxes still on their way. A cancelled child keeps its own link.
async function getSplitsDB(shipmentId, conn) {
  return query("SELECT shipment_id, tracking_no, status, box_count FROM shipments WHERE split_from_shipment_id = ? AND status <> 'CANCELLED' ORDER BY shipment_id", [shipmentId], conn);
}

// Item photos of a shipment (copied when a draft is split).
async function getItemPhotosDB(shipmentId, conn) {
  return query("SELECT * FROM shipment_attachments WHERE shipment_id = ? AND kind = 'ITEM_PHOTO' ORDER BY attachment_id", [shipmentId], conn);
}

// Attachments shown on the detail: item photos, and receive / return photos
// and signatures once their event links them.
async function getDetailAttachmentsDB(shipmentId, conn) {
  return query(
    `SELECT a.*, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS uploaded_by_name
       FROM shipment_attachments a LEFT JOIN users u ON u.user_id = a.uploaded_by
      WHERE a.shipment_id = ? AND (a.kind = 'ITEM_PHOTO' OR a.event_id IS NOT NULL)
      ORDER BY a.attachment_id`,
    [shipmentId],
    conn
  );
}

// ---- create / edit ---------------------------------------------------------------------

const HEADER_COLUMNS = ["origin_property_code", "dest_property_code", "sender_department_id", "sender_name", "receiver_department_id", "receiver_name", "priority", "is_fragile", "box_count", "due_date", "note"];

// `row`: header columns + sender_user_id, created_by, updated_by, status,
// tracking_no, split_from_shipment_id; shipped_at = NOW() when `shipped`.
async function insertShipmentDB(row, { shipped }, conn) {
  const cols = [...HEADER_COLUMNS, "sender_user_id", "created_by", "updated_by", "status", "tracking_no", "split_from_shipment_id"];
  const r = await query(
    `INSERT INTO shipments (${cols.join(", ")}, shipped_at) VALUES (?, ${shipped ? "NOW()" : "NULL"})`,
    [cols.map((c) => (row[c] === undefined ? null : row[c]))],
    conn
  );
  return r.insertId;
}

async function updateShipmentHeaderDB(shipmentId, row, conn) {
  const cols = [...HEADER_COLUMNS, "updated_by"];
  return query(`UPDATE shipments SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE shipment_id = ?`, [...cols.map((c) => row[c]), shipmentId], conn);
}

const ITEM_COLUMNS = ["line_no", "item_name", "quantity", "unit", "usage_location", "note"];

async function insertItemsDB(shipmentId, items, conn) {
  if (!items.length) return;
  await query(`INSERT INTO shipment_items (shipment_id, ${ITEM_COLUMNS.join(", ")}) VALUES ?`, [items.map((it) => [shipmentId, ...ITEM_COLUMNS.map((c) => it[c])])], conn);
}

async function getItemIdsDB(shipmentId, conn) {
  return (await query("SELECT item_id FROM shipment_items WHERE shipment_id = ?", [shipmentId], conn)).map((r) => r.item_id);
}

async function getItemAttachmentPathsDB(itemIds, conn) {
  if (!itemIds.length) return [];
  return (await query("SELECT file_path FROM shipment_attachments WHERE item_id IN (?)", [itemIds], conn)).map((r) => r.file_path);
}

async function deleteItemsDB(itemIds, conn) {
  if (itemIds.length) await query("DELETE FROM shipment_items WHERE item_id IN (?)", [itemIds], conn);
}

// Moves kept rows out of the way of uq_shipment_items_line before renumbering.
async function shiftItemLinesDB(itemIds, conn) {
  if (itemIds.length) await query("UPDATE shipment_items SET line_no = line_no + 10000 WHERE item_id IN (?)", [itemIds], conn);
}

async function updateItemDB(itemId, it, conn) {
  return query(`UPDATE shipment_items SET ${ITEM_COLUMNS.map((c) => `${c} = ?`).join(", ")} WHERE item_id = ?`, [...ITEM_COLUMNS.map((c) => it[c]), itemId], conn);
}

// A change outside the shipments row (items, the email recipients) still counts
// for the edit's updatedAt check. updated_at has whole seconds, so it moves past
// `previous` (the value the edit started from): a second change in the same
// second must not look unchanged.
async function touchShipmentDB(shipmentId, previous, conn) {
  return query("UPDATE shipments SET updated_at = GREATEST(NOW(), CAST(? AS DATETIME) + INTERVAL 1 SECOND) WHERE shipment_id = ?", [previous, shipmentId], conn);
}

async function setBoxCountDB(shipmentId, boxCount, userId, conn) {
  return query("UPDATE shipments SET box_count = ?, updated_by = ? WHERE shipment_id = ?", [boxCount, userId, shipmentId], conn);
}

// ---- transitions ---------------------------------------------------------------------

// Next {ORIGIN}-{DEST}-{NNNNN}-{YY}. Must run inside the transaction that
// ships the shipment: the counter row stays locked until it commits.
async function nextTrackingNoDB(origin, dest, conn) {
  await query("CALL sp_next_tracking_no(?, ?, @kx_tracking_no)", [origin, dest], conn);
  const row = await queryOne("SELECT @kx_tracking_no AS tracking_no", [], conn);
  return row.tracking_no;
}

async function setShippedDB(shipmentId, trackingNo, userId, conn) {
  return query("UPDATE shipments SET status = 'SHIPPED', tracking_no = ?, shipped_at = NOW(), updated_by = ? WHERE shipment_id = ?", [trackingNo, userId, shipmentId], conn);
}

// Cancelled, never deleted: the tracking number stays used (the counter never goes back).
async function setCancelledDB(shipmentId, reason, userId, conn) {
  return query(
    "UPDATE shipments SET status = 'CANCELLED', cancelled_at = NOW(), cancel_reason = ?, cancelled_by = ?, completed_at = NOW(), updated_by = ? WHERE shipment_id = ?",
    [reason, userId, userId, shipmentId],
    conn
  );
}

async function setReceivedQtyDB(itemId, qty, conn) {
  return query("UPDATE shipment_items SET received_qty = ? WHERE item_id = ?", [qty, itemId], conn);
}

async function setReceivedDB(shipmentId, status, userId, conn) {
  return query(
    "UPDATE shipments SET status = ?, received_at = NOW(), received_by = ?, completed_at = NOW(), updated_by = ? WHERE shipment_id = ?",
    [status, userId, userId, shipmentId],
    conn
  );
}

async function setReturningDB(shipmentId, reasonCode, reasonText, userId, conn) {
  return query(
    "UPDATE shipments SET status = 'RETURNING', return_reason_code = ?, return_reason_text = ?, return_requested_at = NOW(), updated_by = ? WHERE shipment_id = ?",
    [reasonCode, reasonText, userId, shipmentId],
    conn
  );
}

async function setReturnedDB(shipmentId, userId, conn) {
  return query("UPDATE shipments SET status = 'RETURNED', returned_at = NOW(), completed_at = NOW(), updated_by = ? WHERE shipment_id = ?", [userId, shipmentId], conn);
}

// A checkpoint: IN_TRANSIT, or only the touch while RETURNING.
async function setCheckpointStatusDB(shipmentId, { returning }, userId, conn) {
  if (returning) return query("UPDATE shipments SET updated_by = ? WHERE shipment_id = ?", [userId, shipmentId], conn);
  return query("UPDATE shipments SET status = 'IN_TRANSIT', updated_by = ? WHERE shipment_id = ?", [userId, shipmentId], conn);
}

// "เริ่มขนส่ง": SHIPPED -> IN_TRANSIT only if still SHIPPED and not cancelled
// (optimistic: two presses at once change one row; the other gets 0).
async function setDispatchedDB(shipmentId, userId, conn) {
  const r = await query(
    "UPDATE shipments SET status = 'IN_TRANSIT', updated_by = ? WHERE shipment_id = ? AND status = 'SHIPPED' AND cancelled_at IS NULL",
    [userId, shipmentId],
    conn
  );
  return r.affectedRows;
}

async function insertEventDB({ shipment_id, event_type, status_after, property_code, location_text, user_id, actor_name, note }, conn) {
  const r = await query(
    `INSERT INTO shipment_events (shipment_id, event_type, status_after, property_code, location_text, user_id, actor_name, note)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [shipment_id, event_type, status_after, property_code, location_text, user_id, actor_name, note],
    conn
  );
  return r.insertId;
}

// Rows by id, locked in id order (bulk dispatch).
async function lockShipmentsByIdDB(shipmentIds, conn) {
  return query(`${BARE} WHERE s.shipment_id IN (?) ORDER BY s.shipment_id FOR UPDATE`, [shipmentIds.length ? shipmentIds : [0]], conn);
}

// Rows by tracking number, locked in id order (bulk checkpoints).
async function lockShipmentsDB(trackingNos, conn) {
  return query(`${BARE} WHERE s.tracking_no IN (?) ORDER BY s.shipment_id FOR UPDATE`, [trackingNos.length ? trackingNos : [""]], conn);
}

module.exports = {
  VIEW_COLUMNS,
  VIEW_FROM,
  getShipmentDB,
  lockShipmentDB,
  getShipmentByTrackingDB,
  getShipmentViewDB,
  countShipmentViewsDB,
  getShipmentViewsDB,
  getItemsDB,
  getEventsDB,
  getSplitsDB,
  getItemPhotosDB,
  getDetailAttachmentsDB,
  insertShipmentDB,
  updateShipmentHeaderDB,
  insertItemsDB,
  getItemIdsDB,
  getItemAttachmentPathsDB,
  deleteItemsDB,
  shiftItemLinesDB,
  updateItemDB,
  touchShipmentDB,
  setBoxCountDB,
  nextTrackingNoDB,
  setShippedDB,
  setCancelledDB,
  setReceivedQtyDB,
  setReceivedDB,
  setReturningDB,
  setReturnedDB,
  setCheckpointStatusDB,
  setDispatchedDB,
  insertEventDB,
  lockShipmentsDB,
  lockShipmentsByIdDB,
};
