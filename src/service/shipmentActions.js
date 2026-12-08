// Write steps shared by the shipment controls (create, edit, transitions,
// checkpoints, attachments). Each takes the caller's transaction connection.
const shipmentModels = require("../models/shipments/shipmentModels");
const attachmentModels = require("../models/shipments/attachmentModels");
const departmentModels = require("../models/config/departmentModels");
const propertyModels = require("../models/config/propertyModels");
const { badRequest, notFound, conflict } = require("./appErrors");
const { isVisible } = require("./propertyScope");
const rules = require("./shipmentRules");
const storage = require("./storage");
const notifications = require("./notifications");
const shipmentEmail = require("./shipmentEmail");
const { MAX_PHOTOS } = require("./images");

const NOT_FOUND = () => notFound("SHIPMENT_NOT_FOUND", "Shipment not found");

// A shipment id from the route, or 404 (never a 400: ids reveal nothing).
function parseShipmentId(raw) {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw NOT_FOUND();
  return id;
}

const empty = (v) => (v === "" || v === undefined ? null : v);

// Origin: any active property (not limited by the access or send scope);
// left out it is the user's desk property, or the draft's current origin
// (`current`: the draft being edited). Destination from the send scope minus
// the origin, departments active, due date not in the past.
// After shipping (`shipped`: the current row) origin and destination are
// locked (the tracking number encodes both) and a due date already in the
// past may stay as it is.
async function checkHeader(conn, scope, user, body, { shipped, current } = {}) {
  const details = {};
  const origin = shipped ? shipped.origin_property_code : body.originPropertyCode || (current ? current.origin_property_code : user.desk_property_code);
  if (shipped) {
    const locked = "Locked after shipping (the tracking number encodes origin and destination)";
    if (body.originPropertyCode && body.originPropertyCode !== shipped.origin_property_code) details.originPropertyCode = locked;
    if (body.destPropertyCode !== shipped.dest_property_code) details.destPropertyCode = locked;
  } else {
    const p = await propertyModels.getPropertyStatusDB(origin, conn);
    if (!p) details.originPropertyCode = "Unknown property";
    else if (Number(p.is_active) !== 1) details.originPropertyCode = "Property is inactive";
    if (body.destPropertyCode === origin) details.destPropertyCode = "Destination must differ from the origin";
    else if (!scope.send.has(body.destPropertyCode)) details.destPropertyCode = "You cannot send to this property";
  }
  for (const field of ["senderDepartmentId", "receiverDepartmentId"]) {
    if (body[field] == null) continue;
    const d = await departmentModels.getDepartmentStatusDB(body[field], conn);
    if (!d) details[field] = "Unknown department";
    else if (Number(d.is_active) !== 1) details[field] = "Department is inactive";
  }
  const unchangedDue = shipped && shipped.due_date && String(shipped.due_date).slice(0, 10) === body.dueDate;
  if (body.dueDate && body.dueDate < rules.bangkokToday() && !unchangedDue) details.dueDate = "Due date cannot be in the past";
  if (Object.keys(details).length) throw badRequest("VALIDATION_FAILED", "Validation failed", details);
  return origin;
}

function headerRow(body, origin, user) {
  return {
    origin_property_code: origin,
    dest_property_code: body.destPropertyCode,
    sender_department_id: body.senderDepartmentId ?? null,
    sender_name: body.senderName || rules.fullName(user),
    receiver_department_id: body.receiverDepartmentId ?? null,
    receiver_name: body.receiverName,
    priority: body.priority,
    is_fragile: body.isFragile ? 1 : 0,
    // 0 / empty / null = not entered: stored NULL.
    box_count: body.boxCount == null || body.boxCount === "" || Number(body.boxCount) === 0 ? null : body.boxCount,
    due_date: empty(body.dueDate),
    note: empty(body.note),
  };
}

function itemRow(it, lineNo) {
  return { line_no: lineNo, item_name: it.itemName, quantity: it.quantity, unit: it.unit, usage_location: empty(it.usageLocation), note: empty(it.note) };
}

// Locks the shipment and applies the visibility rule (404 outside the scope).
async function lockVisible(conn, scope, shipmentId) {
  const s = await shipmentModels.lockShipmentDB(shipmentId, conn);
  if (!s || !isVisible(scope, s)) throw NOT_FOUND();
  return s;
}

// Next tracking number, inside the shipping transaction.
async function nextTrackingNo(conn, origin, dest) {
  try {
    return await shipmentModels.nextTrackingNoDB(origin, dest, conn);
  } catch (err) {
    if (err && err.sqlMessage === "TRACKING_SEQUENCE_EXHAUSTED") {
      throw conflict("TRACKING_SEQUENCE_EXHAUSTED", `Tracking numbers for ${origin}-${dest} are used up this year (99999)`);
    }
    if (err && err.sqlMessage === "TRACKING_INVALID_ROUTE") throw conflict("TRACKING_INVALID_ROUTE", "Origin and destination must differ");
    throw err;
  }
}

async function addEvent(conn, { shipmentId, type, statusAfter, propertyCode = null, locationText, user, actor, note = null }) {
  return shipmentModels.insertEventDB(
    {
      shipment_id: shipmentId,
      event_type: type,
      status_after: statusAfter,
      property_code: propertyCode,
      location_text: String(locationText).slice(0, 255),
      user_id: user ? user.user_id : null,
      actor_name: String(actor ?? (user ? rules.fullName(user) : "")).slice(0, 150),
      note: note ? String(note).slice(0, 1000) : null,
    },
    conn
  );
}

const propertyName = (conn, code) => propertyModels.getPropertyNameDB(code, conn);

// SHIPPED/IN_TRANSIT -> CHECKPOINT (IN_TRANSIT); RETURNING -> RETURN_CHECKPOINT
// (stays RETURNING). The status of a returning shipment never flips back.
async function addCheckpoint(conn, user, s, { location, note }) {
  const returning = s.status === "RETURNING";
  await shipmentModels.setCheckpointStatusDB(s.shipment_id, { returning }, user.user_id, conn);
  await addEvent(conn, {
    shipmentId: s.shipment_id,
    type: returning ? "RETURN_CHECKPOINT" : "CHECKPOINT",
    statusAfter: returning ? "RETURNING" : "IN_TRANSIT",
    locationText: location,
    user,
    actor: rules.actorName(user, { checkpoint: true }),
    note: empty(note),
  });
}

// "เริ่มขนส่ง" SHIPPED -> IN_TRANSIT inside the caller's transaction: the
// status changes only if the row is still SHIPPED (two presses at once give
// one DISPATCHED event; the later one gets 409).
async function dispatch(conn, user, s, note) {
  const changed = await shipmentModels.setDispatchedDB(s.shipment_id, user.user_id, conn);
  if (!changed) throw conflict("INVALID_STATUS_TRANSITION", "The shipment is no longer SHIPPED", { allowedFrom: ["SHIPPED"] });
  await addEvent(conn, {
    shipmentId: s.shipment_id, type: "DISPATCHED", statusAfter: "IN_TRANSIT", propertyCode: s.origin_property_code,
    locationText: await propertyName(conn, s.origin_property_code), user, note: empty(note),
  });
}

// The client's file name without control characters or slashes, with the
// extension of what is stored (a .png photo is kept as .jpg).
function cleanFileName(name, ext) {
  const base = String(name || "")
    .replace(/[\u0000-\u001f\u007f"\\/]/g, "")
    .replace(/\.[^.]*$/, "")
    .trim()
    .slice(0, 200);
  return `${base || (ext === "pdf" ? "document" : "image")}.${ext}`;
}

// Stores an action's converted files (images.convertActionFiles) as
// attachments of the shipment, inside the action's transaction. Every
// written path goes into `saved` first, so the caller can delete the files
// when the transaction does not commit.
async function addAttachments(conn, { shipmentId, eventId = null, kind, files, user, saved }) {
  for (const f of files) {
    const filePath = await storage.saveFile(f.buffer, f.ext);
    saved.push(filePath);
    await attachmentModels.insertAttachmentDB(
      {
        shipment_id: shipmentId, item_id: null, event_id: eventId, kind, file_path: filePath,
        file_name: cleanFileName(f.name, f.ext), mime_type: f.mime, size_bytes: f.buffer.length, uploaded_by: user.user_id,
      },
      conn
    );
  }
}

// The shipment's PDF (kind DOCUMENT, one per shipment): `file` (checked by
// pdfFiles.checkPdf) replaces any existing one; null only removes. Inside
// the caller's transaction; returns the removed rows' file paths, to delete
// after commit. The new path goes into `saved` (deleted on rollback).
async function setDocument(conn, { shipmentId, file, user, saved }) {
  const old = await attachmentModels.getDocumentsDB(shipmentId, conn);
  await attachmentModels.deleteAttachmentsDB(old.map((a) => a.attachment_id), conn);
  if (file) await addAttachments(conn, { shipmentId, kind: "DOCUMENT", files: [file], user, saved });
  return old.map((a) => a.file_path);
}

// The removals of an edit (body.removeAttachmentIds; undefined from older
// clients: nothing checked, nothing removed). Every id must be this
// shipment's item photo (no event) or its PDF; anything else (receive /
// return / damage photos, signatures, another shipment's file, an unknown
// id) refuses the whole edit. With the list sent, kept + new item photos
// must stay within MAX_PHOTOS. Deletes nothing: returns { photos, documents }
// (rows) for the caller to remove inside its transaction.
async function checkRemovals(conn, { shipmentId, ids, newPhotos }) {
  if (ids === undefined) return { photos: [], documents: [] };
  const rows = await attachmentModels.getAttachmentsByIdsDB(ids, conn);
  const removable = (a) => !!a && Number(a.shipment_id) === shipmentId && (a.kind === "DOCUMENT" || (a.kind === "ITEM_PHOTO" && a.event_id == null));
  const refused = ids.filter((id) => !removable(rows.find((r) => r.attachment_id === id)));
  if (refused.length) {
    throw badRequest("ATTACHMENT_NOT_REMOVABLE", "Only this shipment's item photos and PDF can be removed", { removeAttachmentIds: refused });
  }
  const photos = rows.filter((a) => a.kind === "ITEM_PHOTO");
  if (newPhotos > 0) {
    const kept = (await shipmentModels.getItemPhotosDB(shipmentId, conn)).length - photos.length;
    if (kept + newPhotos > MAX_PHOTOS) {
      throw badRequest("TOO_MANY_PHOTOS", `At most ${MAX_PHOTOS} item photos per shipment (kept + new)`, { kept, added: newPhotos, max: MAX_PHOTOS });
    }
  }
  return { photos, documents: rows.filter((a) => a.kind === "DOCUMENT") };
}

// The UPDATED-event wording of a PDF change ("" when nothing changed).
function documentChange({ file, removed, hadDocument }) {
  if (file) return `${hadDocument ? "เปลี่ยนเอกสาร PDF เป็น" : "แนบเอกสาร PDF"} ${cleanFileName(file.name, "pdf")}`;
  return removed && hadDocument ? "ลบเอกสาร PDF" : "";
}

// DRAFT -> SHIPPED inside the caller's transaction (`s`: the locked row):
// tracking number, SHIPPED event, bell, and the shipment email's outbox row.
// Returns { warnings, emailId } (emailId: send after commit, or null).
async function shipDraft(conn, s, user) {
  const trackingNo = await nextTrackingNo(conn, s.origin_property_code, s.dest_property_code);
  await shipmentModels.setShippedDB(s.shipment_id, trackingNo, user.user_id, conn);
  await addEvent(conn, {
    shipmentId: s.shipment_id, type: "SHIPPED", statusAfter: "SHIPPED", propertyCode: s.origin_property_code,
    locationText: await propertyName(conn, s.origin_property_code), user, note: "ส่งออกจากฉบับร่าง",
  });
  await notifications.onShipped(conn, s, user.user_id);
  const email = await shipmentEmail.enqueue(conn, s.shipment_id, user);
  return { warnings: email.warnings, emailId: email.status === "PENDING" ? email.emailId : null };
}

module.exports = { NOT_FOUND, parseShipmentId, empty, checkHeader, headerRow, itemRow, lockVisible, nextTrackingNo, addEvent, propertyName, addCheckpoint, dispatch, addAttachments, setDocument, checkRemovals, documentChange, shipDraft };
