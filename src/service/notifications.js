// Notifications: one IN_APP row (the bell) per recipient. Rows are written
// with the connection of the transaction that makes the change, so a
// rolled-back transition notifies nobody.
//
// Who is told:
//   SHIPPED                         -> users who can receive at the destination
//                                      (active, inbound.edit, destination = desk property)
//   RECEIVED, PARTIAL_RECEIVED,
//   RETURN_REQUESTED, RETURNED      -> the sender user (shipments.sender_user_id)
//   OVERDUE (daily job)             -> the sender user and the destination receivers
// The user who caused the event is never notified about it.
const notificationModels = require("../models/notifications/notificationModels");
const { bangkokToday } = require("./bangkokTime");

const TYPES = ["SHIPPED", "RECEIVED", "PARTIAL_RECEIVED", "RETURN_REQUESTED", "RETURNED", "OVERDUE"];

// Thai wording for the bell.
function message(type, s, detail = "") {
  const no = s.tracking_no || `ฉบับร่าง #${s.shipment_id}`;
  const route = `${s.origin_property_code} → ${s.dest_property_code}`;
  switch (type) {
    case "SHIPPED":
      return { title: `พัสดุ ${no} กำลังส่งไปที่ ${s.dest_property_code}`, body: `จาก ${s.origin_property_code} — ${s.origin_name} ถึง ${s.receiver_name}${detail ? ` · ${detail}` : ""}` };
    case "RECEIVED":
      return { title: `พัสดุ ${no} ถึงปลายทางแล้ว`, body: `${route} · รับครบตามรายการ${detail ? ` · ${detail}` : ""}` };
    case "PARTIAL_RECEIVED":
      return { title: `พัสดุ ${no} รับไม่ครบ`, body: `${route}${detail ? ` · ${detail}` : ""}` };
    case "RETURN_REQUESTED":
      return { title: `พัสดุ ${no} ถูกตีกลับ`, body: `${route}${detail ? ` · ${detail}` : ""}` };
    case "RETURNED":
      return { title: `พัสดุ ${no} รับคืนที่ต้นทางแล้ว`, body: `${route}${detail ? ` · ${detail}` : ""}` };
    case "OVERDUE":
      return { title: `พัสดุ ${no} เกินกำหนดส่ง`, body: `${route} · กำหนดถึง ${String(s.due_date).slice(0, 10)}` };
    default:
      throw new Error(`Unknown notification type ${type}`);
  }
}

// Writes the IN_APP rows for `userIds` (actor excluded, duplicates
// dropped). Returns the number of recipients.
async function notify(conn, { type, shipmentId, userIds, actorId = null, detail = "" }) {
  if (!TYPES.includes(type)) throw new Error(`Unknown notification type ${type}`);
  const ids = [...new Set(userIds)].filter((id) => id && id !== actorId);
  if (!ids.length) return 0;
  const s = await notificationModels.getShipmentInfoDB(shipmentId, conn);
  const { title, body } = message(type, s, detail);
  const users = await notificationModels.getUserIdsDB(ids, conn);
  for (const userId of users) {
    const row = { user_id: userId, type, shipment_id: shipmentId, title: title.slice(0, 200), body: body ? body.slice(0, 1000) : null };
    await notificationModels.insertNotificationDB({ ...row, channel: "IN_APP", status: "SENT", sent: true }, conn);
  }
  return users.length;
}

const activeUser = async (conn, userId) => {
  const id = await notificationModels.getActiveUserIdDB(userId, conn);
  return id ? [id] : [];
};

// Event -> recipients, called by the shipment transitions.
async function onShipped(conn, shipment, actorId) {
  return notify(conn, { type: "SHIPPED", shipmentId: shipment.shipment_id, userIds: await notificationModels.getReceiversAtDB(shipment.dest_property_code, conn), actorId });
}

async function toSender(conn, type, shipment, actorId, detail = "") {
  return notify(conn, { type, shipmentId: shipment.shipment_id, userIds: await activeUser(conn, shipment.sender_user_id), actorId, detail });
}

// Daily reminder: every moving shipment past its due date, once per day per
// shipment and recipient. Returns { shipments, notified }.
async function overdueReminders(conn = null) {
  const today = bangkokToday();
  const rows = await notificationModels.getOverdueShipmentsDB(today, conn);
  let notified = 0;
  for (const s of rows) {
    const recipients = [...(await activeUser(conn, s.sender_user_id)), ...(await notificationModels.getReceiversAtDB(s.dest_property_code, conn))];
    const already = await notificationModels.getNotifiedTodayDB(s.shipment_id, "OVERDUE", today, conn);
    notified += await notify(conn, { type: "OVERDUE", shipmentId: s.shipment_id, userIds: recipients.filter((id) => !already.includes(id)) });
  }
  return { shipments: rows.length, notified };
}

module.exports = { message, notify, onShipped, toSender, overdueReminders };
