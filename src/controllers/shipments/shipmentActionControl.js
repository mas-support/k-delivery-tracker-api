const shipmentModels = require("../../models/shipments/shipmentModels");
const returnReasonModels = require("../../models/config/returnReasonModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/shipmentValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { badRequest, notFound, conflict } = require("../../service/appErrors");
const { removeStoredFiles } = require("../../service/storage");
const { loadScope, isVisible, isVisibleAsUser } = require("../../service/propertyScope");
const notifications = require("../../service/notifications");
const rules = require("../../service/shipmentRules");
const views = require("../../service/shipmentViews");
const { convertActionFiles } = require("../../service/images");
const shipmentEmail = require("../../service/shipmentEmail");
const act = require("../../service/shipmentActions");

// The shipment transitions. Every one locks the shipment row first (SELECT
// ... FOR UPDATE), then answers 404 when the shipment is outside the user's
// scope, 403 for a missing permission / wrong side, 409 for a status the
// action does not start from.

// Runs `apply(conn, s, scope, saved)` as transition `name` in one
// transaction; answers the detail. apply may return { meta, afterCommit }:
// meta goes into the answer, afterCommit runs once the transaction has
// committed. Files apply stores go into `saved`; they are deleted again when
// the transaction does not commit.
async function transition(req, res, next, name, apply) {
  let conn;
  const saved = [];
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    rules.assertAction(name, req.auth, scope, s);
    const out = (await apply(conn, s, scope, saved)) || {};
    const result = await views.detail(conn, shipmentId, (r) => rules.allowedActions(req.auth, scope, r));
    await conn.commit();
    if (out.afterCommit) out.afterCommit();
    return res.status(200).json(out.meta ? { result, meta: out.meta } : { result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    await removeStoredFiles(saved);
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/shipments/:id/ship — DRAFT -> SHIPPED, number assigned now; the
// shipment email's outbox row in the same transaction, sent after commit.
async function shipShipment(req, res, next) {
  try {
    const user = req.auth.user;
    return await transition(req, res, next, "ship", async (conn, s) => {
      const shipped = await act.shipDraft(conn, s, user);
      return { meta: { warnings: shipped.warnings }, afterCommit: () => shipmentEmail.sendSoon(shipped.emailId) };
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/:id/cancel { reason } — never a delete. A DRAFT needs
// outbound edit (reason optional); SHIPPED / IN_TRANSIT need the outbound
// "cancel" level and a reason (≤ 500), and the receivers get a cancel email
// ("[ยกเลิก]"). The tracking number stays used; split links stay.
async function cancelShipment(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(v.cancelSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const reason = act.empty(body.reason ?? body.note) || null;
    const user = req.auth.user;
    const shipmentId = act.parseShipmentId(req.params.id);
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    const shipped = rules.MOVING.includes(s.status);
    rules.assertAction(shipped ? "cancelShipped" : "cancel", req.auth, scope, s);
    if (shipped && !reason) throw badRequest("VALIDATION_FAILED", "Validation failed", { reason: "A reason is required to cancel a shipped shipment" });
    await shipmentModels.setCancelledDB(s.shipment_id, reason, user.user_id, conn);
    await act.addEvent(conn, {
      shipmentId: s.shipment_id, type: "CANCELLED", statusAfter: "CANCELLED", propertyCode: s.origin_property_code,
      locationText: await act.propertyName(conn, s.origin_property_code), user, note: "ยกเลิกรายการ" + (reason ? ` — ${reason}` : ""),
    });
    const email = shipped ? await shipmentEmail.enqueue(conn, s.shipment_id, user, { trigger: "CANCELLED" }) : null;
    const result = await views.detail(conn, shipmentId, (r) => rules.allowedActions(req.auth, scope, r));
    await conn.commit();
    if (email) shipmentEmail.sendSoon(email.status === "PENDING" ? email.emailId : null);
    return res.status(200).json(email ? { result, meta: { warnings: email.warnings } } : { result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/shipments/:id/receive — SHIPPED/IN_TRANSIT -> RECEIVED, or
// PARTIAL when any item is short. Photos (DAMAGE_PHOTO, ≤ 3) and the
// signature come in the same request (multipart: payload + file +
// signature), are converted before anything is written and are stored with
// the receive event — all or nothing.
async function receiveShipment(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.receiveSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const files = await convertActionFiles(req, { signature: true });
    const user = req.auth.user;
    return await transition(req, res, next, "receive", async (conn, s, scope, saved) => {
      const items = (await shipmentModels.getItemsDB([s.shipment_id], conn)).sort((a, b) => a.line_no - b.line_no);
      const given = new Map(body.items.map((i) => [i.itemId, i.receivedQty]));
      const details = {};
      if (given.size !== body.items.length) details.items = "An item is listed twice";
      else if (given.size !== items.length || items.some((it) => !given.has(it.item_id))) details.items = "Send receivedQty for every item of the shipment, once";
      else {
        items.forEach((it, i) => {
          if (rules.cents(given.get(it.item_id)) > rules.cents(it.quantity)) details[`items.${i}.receivedQty`] = `At most ${rules.formatQty(it.quantity)}`;
        });
      }
      if (Object.keys(details).length) throw badRequest("VALIDATION_FAILED", "Validation failed", details);

      const short = items
        .filter((it) => rules.cents(given.get(it.item_id)) < rules.cents(it.quantity))
        .map((it) => `${it.item_name} ขาด ${rules.formatQty((rules.cents(it.quantity) - rules.cents(given.get(it.item_id))) / 100)} ${it.unit}`);
      const partial = short.length > 0;
      const status = partial ? "PARTIAL" : "RECEIVED";

      for (const it of items) await shipmentModels.setReceivedQtyDB(it.item_id, given.get(it.item_id), conn);
      await shipmentModels.setReceivedDB(s.shipment_id, status, user.user_id, conn);
      const eventId = await act.addEvent(conn, {
        shipmentId: s.shipment_id, type: partial ? "PARTIAL_RECEIVED" : "RECEIVED", statusAfter: status, propertyCode: s.dest_property_code,
        locationText: await act.propertyName(conn, s.dest_property_code), user,
        note: (partial ? `ได้รับไม่ครบ: ${short.join(", ")}` : "รับครบตามรายการ") + (body.note ? ` — ${body.note}` : ""),
      });
      await act.addAttachments(conn, { shipmentId: s.shipment_id, eventId, kind: "DAMAGE_PHOTO", files: files.photos, user, saved });
      if (files.signature) await act.addAttachments(conn, { shipmentId: s.shipment_id, eventId, kind: "SIGNATURE", files: [files.signature], user, saved });
      await notifications.toSender(conn, partial ? "PARTIAL_RECEIVED" : "RECEIVED", s, user.user_id, partial ? `ขาด: ${short.join(", ")}` : "");
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/:id/return — SHIPPED/IN_TRANSIT -> RETURNING at the
// A reason that requires a note (OTHER) needs reasonText. Return photos
// (RETURN_PHOTO, ≤ 3) come in the same request (multipart: payload + file)
// and are stored with the RETURN_REQUESTED event — all or nothing.
async function returnShipment(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.returnSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const files = await convertActionFiles(req);
    const user = req.auth.user;
    return await transition(req, res, next, "return", async (conn, s, scope, saved) => {
      const reason = await returnReasonModels.getReturnReasonDB(body.reasonCode, conn);
      if (!reason || Number(reason.is_active) !== 1) throw badRequest("VALIDATION_FAILED", "Validation failed", { reasonCode: "Unknown or inactive return reason" });
      const text = act.empty(body.reasonText);
      if (Number(reason.requires_note) === 1 && !text) throw badRequest("VALIDATION_FAILED", "Validation failed", { reasonText: "This reason needs a detail text" });
      await shipmentModels.setReturningDB(s.shipment_id, reason.reason_code, text, user.user_id, conn);
      const reasonLabel = Number(reason.requires_note) === 1 ? text : reason.reason_name + (text ? ` — ${text}` : "");
      const eventId = await act.addEvent(conn, {
        shipmentId: s.shipment_id, type: "RETURN_REQUESTED", statusAfter: "RETURNING", propertyCode: s.dest_property_code,
        locationText: await act.propertyName(conn, s.dest_property_code), user,
        note: `ตีกลับไปยัง ${await act.propertyName(conn, s.origin_property_code)}: ${reasonLabel}`,
      });
      await act.addAttachments(conn, { shipmentId: s.shipment_id, eventId, kind: "RETURN_PHOTO", files: files.photos, user, saved });
      await notifications.toSender(conn, "RETURN_REQUESTED", s, user.user_id, `เหตุผล: ${reasonLabel}`);
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/:id/confirm-return — RETURNING -> RETURNED at the origin.
async function confirmReturn(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.noteSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const user = req.auth.user;
    return await transition(req, res, next, "confirmReturn", async (conn, s) => {
      await shipmentModels.setReturnedDB(s.shipment_id, user.user_id, conn);
      await act.addEvent(conn, {
        shipmentId: s.shipment_id, type: "RETURNED", statusAfter: "RETURNED", propertyCode: s.origin_property_code,
        locationText: await act.propertyName(conn, s.origin_property_code), user, note: "ได้รับของคืนที่ต้นทางแล้ว" + (body.note ? ` — ${body.note}` : ""),
      });
      await notifications.toSender(conn, "RETURNED", s, user.user_id);
    });
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/:id/checkpoint — track.edit.
async function checkpointShipment(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.checkpointSchema, req.body);
    if (errors) return next(validationFailed(errors));
    return await transition(req, res, next, "checkpoint", (conn, s) => act.addCheckpoint(conn, req.auth.user, s, body));
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/:id/dispatch { note } — "เริ่มขนส่ง", SHIPPED -> IN_TRANSIT.
async function dispatchShipment(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.dispatchSchema, req.body);
    if (errors) return next(validationFailed(errors));
    return await transition(req, res, next, "dispatch", (conn, s) => act.dispatch(conn, req.auth.user, s, body.note));
  } catch (err) {
    return next(err);
  }
}

// POST /api/shipments/dispatch { ids, note } — "เริ่มขนส่ง (n)" from the
// outbound list. Unlike bulk checkpoints this is not all or nothing: the
// shipments that cannot be dispatched are skipped and reported
// ({ dispatched, skipped: [{ id, trackingNo, code }] }); ids outside the
// scope are skipped as SHIPMENT_NOT_FOUND, shipments that fail
// canDispatchShipment as SCOPE_DENIED.
async function bulkDispatch(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(v.bulkDispatchSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const ids = [...new Set(body.ids)];
    const scope = await loadScope(req);
    const user = req.auth.user;

    conn = await getConnection();
    await conn.beginTransaction();
    const rows = await shipmentModels.lockShipmentsByIdDB(ids, conn);
    const byId = new Map(rows.filter((s) => isVisible(scope, s)).map((s) => [s.shipment_id, s]));
    const dispatched = [];
    const skipped = [];
    for (const id of ids) {
      const s = byId.get(id);
      const err = s ? rules.actionError("dispatch", req.auth, scope, s) : notFound("SHIPMENT_NOT_FOUND", "Shipment not found");
      if (err) {
        skipped.push({ id, trackingNo: s ? s.tracking_no : null, status: s ? s.status : null, code: err.code });
        continue;
      }
      await act.dispatch(conn, user, s, body.note);
      dispatched.push({ id, trackingNo: s.tracking_no, status: "IN_TRANSIT" });
    }
    await conn.commit();
    return res.status(200).json({ result: { dispatched, skipped } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/checkpoints — one location and note for several tracking
// numbers, all or nothing; numbers outside the scope count as not found.
async function bulkCheckpoint(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(v.bulkCheckpointSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const numbers = [...new Set(body.trackingNos)];
    const scope = await loadScope(req);
    const user = req.auth.user;

    conn = await getConnection();
    await conn.beginTransaction();
    const rows = await shipmentModels.lockShipmentsDB(numbers, conn);
    const byNo = new Map(rows.filter((s) => isVisibleAsUser(scope, s)).map((s) => [s.tracking_no, s]));
    const missing = numbers.filter((n) => !byNo.has(n));
    if (missing.length) throw notFound("SHIPMENT_NOT_FOUND", "Some tracking numbers were not found", { notFound: missing });
    const invalid = [];
    for (const s of byNo.values()) {
      const err = rules.actionError("checkpoint", req.auth, scope, s);
      if (err && err.status !== 409) throw err;
      if (err) invalid.push({ trackingNo: s.tracking_no, status: s.status });
    }
    if (invalid.length) throw conflict("INVALID_STATUS_TRANSITION", "Some shipments cannot take a checkpoint in their current status", { invalid });

    const targets = numbers.map((n) => byNo.get(n));
    for (const s of [...targets].sort((x, y) => x.shipment_id - y.shipment_id)) await act.addCheckpoint(conn, user, s, body);
    const recorded = [];
    for (const t of targets) {
      const s = await shipmentModels.getShipmentDB(t.shipment_id, conn);
      recorded.push({ id: s.shipment_id, trackingNo: s.tracking_no, status: s.status });
    }
    await conn.commit();
    return res.status(200).json({ result: recorded });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

module.exports = { shipShipment, cancelShipment, receiveShipment, returnShipment, confirmReturn, checkpointShipment, bulkCheckpoint, dispatchShipment, bulkDispatch };
