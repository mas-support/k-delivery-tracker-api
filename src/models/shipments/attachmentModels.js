const { query, queryOne } = require("../query");

// shipment_attachments (main database).

async function insertAttachmentDB({ shipment_id, item_id, event_id = null, kind, file_path, file_name, mime_type, size_bytes, uploaded_by }, conn) {
  const r = await query(
    `INSERT INTO shipment_attachments (shipment_id, item_id, event_id, kind, file_path, file_name, mime_type, size_bytes, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [shipment_id, item_id, event_id, kind, file_path, file_name, mime_type, size_bytes, uploaded_by],
    conn
  );
  return r.insertId;
}

// An attachment with its shipment's route and status (visibility check).
async function getAttachmentWithShipmentDB(attachmentId) {
  return queryOne(
    `SELECT a.*, s.origin_property_code, s.dest_property_code, s.status, s.shipped_at, s.created_by,
            cr.desk_property_code AS creator_desk_property_code, cr.department_id AS creator_department_id
       FROM shipment_attachments a JOIN shipments s ON s.shipment_id = a.shipment_id
       LEFT JOIN users cr ON cr.user_id = s.created_by
      WHERE a.attachment_id = ? LIMIT 1`,
    [attachmentId]
  );
}

// The shipment's PDF rows (kind DOCUMENT; one at most, kept so in code),
// with the uploader's name.
async function getDocumentsDB(shipmentId, conn) {
  return query(
    `SELECT a.*, TRIM(CONCAT(u.first_name, ' ', COALESCE(u.last_name, ''))) AS uploaded_by_name
       FROM shipment_attachments a LEFT JOIN users u ON u.user_id = a.uploaded_by
      WHERE a.shipment_id = ? AND a.kind = 'DOCUMENT'
      ORDER BY a.attachment_id`,
    [shipmentId],
    conn
  );
}

// Rows by id (any shipment, any kind): the caller checks they may go.
async function getAttachmentsByIdsDB(attachmentIds, conn) {
  if (!attachmentIds.length) return [];
  return query("SELECT attachment_id, shipment_id, event_id, kind, file_path FROM shipment_attachments WHERE attachment_id IN (?)", [attachmentIds], conn);
}

async function deleteAttachmentsDB(attachmentIds, conn) {
  if (attachmentIds.length) await query("DELETE FROM shipment_attachments WHERE attachment_id IN (?)", [attachmentIds], conn);
}

module.exports = { insertAttachmentDB, getAttachmentWithShipmentDB, getDocumentsDB, getAttachmentsByIdsDB, deleteAttachmentsDB };
