const shipmentModels = require("../../models/shipments/shipmentModels");
const attachmentModels = require("../../models/shipments/attachmentModels");
const historyModels = require("../../models/shipments/historyModels");
const v = require("../../validations/shipmentValidation");
const { validationFailed, parseListQuery, listMeta } = require("../../validations/common");
const { notFound } = require("../../service/appErrors");
const { loadScope } = require("../../service/propertyScope");
const { shipmentKeywordClause, where } = require("../../service/sqlText");
const { sendStoredFile } = require("../../service/storage");
const rules = require("../../service/shipmentRules");
const views = require("../../service/shipmentViews");
const act = require("../../service/shipmentActions");

// "ประวัติของฉัน": every signed-in user's own shipments and events, whatever
// the menu permissions and the current desk / access scope. Read only: the
// one action is actions.canOpen, whether the normal shipment routes would
// answer this user too (the app then links, prints and copies). Active
// database only; the newest first.

async function actionsFor(req) {
  const scope = await loadScope(req);
  return (r) => ({ canOpen: rules.canOpenShipment(req.auth, scope, r) });
}

const parseHistoryQuery = (query, sortable, defaultSort) => parseListQuery(query, { sortable, defaultSort, extra: v.historyListExtra });

// Status and keyword filters, the same matching as the other search boxes.
function addFilters(w, q) {
  if (q.status) w.add("s.status IN (?)", [q.status.split(",")]);
  if (q.keyword) {
    const k = shipmentKeywordClause(q.keyword);
    w.add(k.sql, k.params);
  }
}

function addDates(w, q, column) {
  if (q.dateFrom) w.add(`${column} >= ?`, [`${q.dateFrom} 00:00:00`]);
  if (q.dateTo) w.add(`${column} < DATE_ADD(?, INTERVAL 1 DAY)`, [q.dateTo]);
}

// GET /api/me/history/sent — shipments the user created or shipped (the
// SHIPPED event), every status, drafts and cancelled included. The date
// filter and the order use the shipped time, else the created time.
async function getSentHistory(req, res, next) {
  try {
    const { value: q, errors } = parseHistoryQuery(req.query, { sentAt: historyModels.SENT_AT }, "sentAt");
    if (errors) return next(validationFailed(errors));
    const mine = historyModels.sentClause(req.auth.user.user_id);
    const w = where().add(mine.sql, mine.params);
    addFilters(w, q);
    addDates(w, q, historyModels.SENT_AT);
    const total = await shipmentModels.countShipmentViewsDB(w);
    const rows = await shipmentModels.getShipmentViewsDB(w, { orderBy: `${historyModels.SENT_AT} DESC, s.shipment_id DESC`, limit: q.pageSize, offset: q.offset });
    const result = await views.listRows(rows, await actionsFor(req), null, rules.bangkokToday());
    return res.status(200).json({ result, meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/me/history/received — the user's receive events (full or partial,
// also on behalf from search) and return confirmations (eventType RETURNED).
// The date filter and the order use the event's time.
async function getReceivedHistory(req, res, next) {
  try {
    const { value: q, errors } = parseHistoryQuery(req.query, { eventAt: "he.created_at" }, "eventAt");
    if (errors) return next(validationFailed(errors));
    const w = where().add("he.user_id = ? AND he.event_type IN (?)", [req.auth.user.user_id, historyModels.RECEIVE_EVENTS]);
    addFilters(w, q);
    addDates(w, q, "he.created_at");
    const total = await historyModels.countReceivedDB(w);
    const rows = await historyModels.getReceivedDB(w, { limit: q.pageSize, offset: q.offset });
    const list = await views.listRows(rows, await actionsFor(req), null, rules.bangkokToday());
    const result = list.map((x, i) => ({ ...x, eventId: rows[i].history_event_id, eventType: rows[i].history_event_type, eventAt: rows[i].history_event_at }));
    return res.status(200).json({ result, meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

async function assertInHistory(req, shipmentId) {
  if (!(await historyModels.isInHistoryDB(req.auth.user.user_id, shipmentId))) throw act.NOT_FOUND();
}

// GET /api/me/history/shipments/:id — read-only detail of a shipment in the
// user's own history (404 otherwise). Its files are served by the two routes
// below, since the normal ones follow the current scope.
async function getHistoryShipment(req, res, next) {
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    await assertInHistory(req, shipmentId);
    const d = await views.detail(null, shipmentId, await actionsFor(req));
    if (!d) throw act.NOT_FOUND();
    const result = {
      ...d,
      emails: [],
      attachments: d.attachments.map((a) => ({ ...a, url: `/api/me/history/attachments/${a.id}` })),
      document: d.document ? { ...d.document, url: `/api/me/history/shipments/${d.id}/document` } : null,
    };
    return res.status(200).json({ result });
  } catch (err) {
    return next(err);
  }
}

// GET /api/me/history/shipments/:id/document — the shipment's PDF.
async function getHistoryDocument(req, res, next) {
  try {
    const missing = () => notFound("DOCUMENT_NOT_FOUND", "This shipment has no PDF");
    const shipmentId = act.parseShipmentId(req.params.id);
    await assertInHistory(req, shipmentId);
    const [doc] = await attachmentModels.getDocumentsDB(shipmentId);
    if (!doc) throw missing();
    return await sendStoredFile(res, doc, missing);
  } catch (err) {
    return next(err);
  }
}

// GET /api/me/history/attachments/:id — a photo or signature of a shipment
// in the user's history (404 otherwise).
async function getHistoryAttachment(req, res, next) {
  try {
    const missing = () => notFound("ATTACHMENT_NOT_FOUND", "Attachment not found");
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const a = await attachmentModels.getAttachmentWithShipmentDB(id);
    if (!a || !(await historyModels.isInHistoryDB(req.auth.user.user_id, a.shipment_id))) throw missing();
    return await sendStoredFile(res, a, missing);
  } catch (err) {
    return next(err);
  }
}

module.exports = { getSentHistory, getReceivedHistory, getHistoryShipment, getHistoryDocument, getHistoryAttachment };
