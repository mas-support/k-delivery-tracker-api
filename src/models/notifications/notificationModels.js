const { query, queryOne } = require("../query");

// notifications: IN_APP rows (the bell).

// Active users who may receive at `propertyCode` (inbound.edit, the property
// is their desk property; the bell is desk-only like inbound / outbound).
async function getReceiversAtDB(propertyCode, conn) {
  const rows = await query(
    `SELECT DISTINCT u.user_id FROM users u
       JOIN v_user_effective_permissions p ON p.user_id = u.user_id AND p.menu_key = 'inbound' AND p.can_edit = 1
      WHERE u.is_active = 1 AND u.desk_property_code = ?`,
    [propertyCode],
    conn
  );
  return rows.map((r) => r.user_id);
}

async function getActiveUserIdDB(userId, conn) {
  if (!userId) return null;
  const row = await queryOne("SELECT user_id FROM users WHERE user_id = ? AND is_active = 1 LIMIT 1", [userId], conn);
  return row ? row.user_id : null;
}

// The ids that exist, in order.
async function getUserIdsDB(userIds, conn) {
  if (!userIds.length) return [];
  const rows = await query("SELECT user_id FROM users WHERE user_id IN (?) ORDER BY user_id", [userIds], conn);
  return rows.map((r) => r.user_id);
}

// The shipment with both property names, for the message text.
async function getShipmentInfoDB(shipmentId, conn) {
  return queryOne(
    `SELECT s.*, po.property_name AS origin_name, pd.property_name AS dest_name
       FROM shipments s JOIN properties po ON po.property_code = s.origin_property_code
       JOIN properties pd ON pd.property_code = s.dest_property_code
      WHERE s.shipment_id = ? LIMIT 1`,
    [shipmentId],
    conn
  );
}

// One row; sent_at = NOW() when `sent`.
async function insertNotificationDB({ user_id, type, shipment_id, title, body, channel, status, error = null, sent }, conn) {
  return query(
    `INSERT INTO notifications (user_id, type, shipment_id, title, body, channel, status, error, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${sent ? "NOW()" : "NULL"})`,
    [user_id, type, shipment_id, title, body, channel, status, error],
    conn
  );
}

// Moving shipments past their due date (the overdue reminder).
async function getOverdueShipmentsDB(today, conn) {
  return query("SELECT shipment_id, sender_user_id, dest_property_code FROM shipments WHERE status IN ('SHIPPED','IN_TRANSIT') AND due_date < ?", [today], conn);
}

async function getNotifiedTodayDB(shipmentId, type, today, conn) {
  const rows = await query(
    "SELECT user_id FROM notifications WHERE shipment_id = ? AND type = ? AND channel = 'IN_APP' AND created_at >= ?",
    [shipmentId, type, `${today} 00:00:00`],
    conn
  );
  return rows.map((r) => r.user_id);
}

// ---- the bell (a user's IN_APP rows) ---------------------------------------------------

// A user's bell shows only rows whose shipment starts or ends at their desk
// property (`desk`), like inbound / outbound, or that they created; rows about a cancelled
// shipment are not shown (nor counted), rows about a draft only to its creator.
// Other rows stay, hidden.
const VISIBLE = `EXISTS (SELECT 1 FROM shipments x WHERE x.shipment_id = notifications.shipment_id AND x.status <> 'CANCELLED'
  AND (x.created_by = notifications.user_id OR (x.status <> 'DRAFT' AND (x.origin_property_code = ? OR x.dest_property_code = ?))))`;

async function getInboxDB(userId, desk, { unreadOnly, limit }) {
  return query(
    `SELECT * FROM notifications WHERE user_id = ? AND channel = 'IN_APP'${unreadOnly ? " AND read_at IS NULL" : ""} AND ${VISIBLE}
      ORDER BY created_at DESC, notification_id DESC LIMIT ?`,
    [userId, desk, desk, limit]
  );
}

async function countUnreadDB(userId, desk) {
  const row = await queryOne(`SELECT COUNT(*) AS n FROM notifications WHERE user_id = ? AND channel = 'IN_APP' AND read_at IS NULL AND ${VISIBLE}`, [userId, desk, desk]);
  return Number(row.n);
}

async function getInboxItemDB(userId, desk, notificationId) {
  return queryOne(`SELECT * FROM notifications WHERE user_id = ? AND channel = 'IN_APP' AND notification_id = ? AND ${VISIBLE} LIMIT 1`, [userId, notificationId, desk, desk]);
}

async function getNotificationDB(notificationId) {
  return queryOne("SELECT * FROM notifications WHERE notification_id = ? LIMIT 1", [notificationId]);
}

async function markReadDB(notificationId) {
  return query("UPDATE notifications SET read_at = NOW() WHERE notification_id = ?", [notificationId]);
}

async function markAllReadDB(userId, desk) {
  const r = await query(`UPDATE notifications SET read_at = NOW() WHERE user_id = ? AND channel = 'IN_APP' AND read_at IS NULL AND ${VISIBLE}`, [userId, desk, desk]);
  return r.affectedRows;
}

module.exports = {
  getReceiversAtDB,
  getActiveUserIdDB,
  getUserIdsDB,
  getShipmentInfoDB,
  insertNotificationDB,
  getOverdueShipmentsDB,
  getNotifiedTodayDB,
  getInboxDB,
  countUnreadDB,
  getInboxItemDB,
  getNotificationDB,
  markReadDB,
  markAllReadDB,
};
