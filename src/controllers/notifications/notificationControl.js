const notificationModels = require("../../models/notifications/notificationModels");
const { notificationListSchema } = require("../../validations/notificationValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { notFound } = require("../../service/appErrors");

// The signed-in user's bell: their own IN_APP rows about shipments of their
// desk property only (models/notifications VISIBLE). Another user's, or a
// hidden, notification answers 404. The app polls
// GET /api/notifications every 30 seconds.

function dto(n) {
  return { id: n.notification_id, type: n.type, shipmentId: n.shipment_id, title: n.title, body: n.body, readAt: n.read_at, createdAt: n.created_at };
}

// GET /api/notifications — newest first (by time), plus the unread count.
async function getNotifications(req, res, next) {
  try {
    const { value: q, errors } = validateBody(notificationListSchema, req.query);
    if (errors) return next(validationFailed(errors));
    const { user_id: userId, desk_property_code: desk } = req.auth.user;
    const [items, unread] = await Promise.all([notificationModels.getInboxDB(userId, desk, q), notificationModels.countUnreadDB(userId, desk)]);
    return res.status(200).json({ result: items.map(dto), meta: { unreadCount: unread } });
  } catch (err) {
    return next(err);
  }
}

// POST /api/notifications/:id/read
async function markNotificationRead(req, res, next) {
  try {
    const id = Number(req.params.id);
    const missing = () => notFound("NOTIFICATION_NOT_FOUND", "Notification not found");
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const row = await notificationModels.getInboxItemDB(req.auth.user.user_id, req.auth.user.desk_property_code, id);
    if (!row) throw missing();
    if (!row.read_at) await notificationModels.markReadDB(id);
    return res.status(200).json({ result: dto(await notificationModels.getNotificationDB(id)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/notifications/read-all — the visible rows only.
async function markAllNotificationsRead(req, res, next) {
  try {
    const updated = await notificationModels.markAllReadDB(req.auth.user.user_id, req.auth.user.desk_property_code);
    return res.status(200).json({ result: { updated } });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getNotifications, markNotificationRead, markAllNotificationsRead };
