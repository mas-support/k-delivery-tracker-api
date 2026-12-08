const shipmentModels = require("../../models/shipments/shipmentModels");
const attachmentModels = require("../../models/shipments/attachmentModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/shipmentValidation");
const { validateBody, validationFailed, parseListQuery, listMeta } = require("../../validations/common");
const { badRequest, forbidden, conflict } = require("../../service/appErrors");
const { loadScope, deskScope, isVisible, visibleClause, manageClause, outboundClause, neverShippedSql } = require("../../service/propertyScope");
const { hasPerm } = require("../../service/roleRules");
const { shipmentKeywordClause, where } = require("../../service/sqlText");
const { copyStoredFile, removeStoredFiles } = require("../../service/storage");
const { convertActionFiles } = require("../../service/images");
const departmentModels = require("../../models/config/departmentModels");
const { describeChanges } = require("../../service/shipmentChanges");
const recipients = require("../../service/shipmentRecipients");
const recipientModels = require("../../models/shipments/recipientModels");
const notifications = require("../../service/notifications");
const shipmentEmail = require("../../service/shipmentEmail");
const excel = require("../../service/excelWorkbooks");
const rules = require("../../service/shipmentRules");
const views = require("../../service/shipmentViews");
const act = require("../../service/shipmentActions");

// Shipments: create (draft or ship at once), edit drafts, the reads and the
// Excel export. The status transitions are in shipmentActionControl.js.

const actionsFor = (req, scope) => (r) => rules.allowedActions(req.auth, scope, r);

// POST /api/shipments — create.edit. ship=false saves a draft (one CREATED
// event, no number); ship=true creates and ships at once (one SHIPPED event,
// tracking number from sp_next_tracking_no and the shipment email's outbox
// row in the same transaction; the email goes out after commit). Item photos
// come in the same request (multipart: payload + file); they are converted
// before anything is written, and the shipment is created with all of them
// or not at all. The same goes for the optional PDF (multipart: document).
// recipients: the email list; shipping without one saves the defaults, and
// needs an address in To (400 EMAIL_TO_REQUIRED).
async function createShipment(req, res, next) {
  let conn;
  const saved = [];
  try {
    const { value: body, errors } = validateBody(v.shipmentCreateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const files = await convertActionFiles(req, { document: true });
    const user = req.auth.user;
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const origin = await act.checkHeader(conn, scope, user, body);
    recipients.assertShipList(body);
    const row = { ...act.headerRow(body, origin, user), sender_user_id: user.user_id, created_by: user.user_id, updated_by: user.user_id, status: "DRAFT", tracking_no: null };
    if (body.ship) {
      row.status = "SHIPPED";
      row.tracking_no = await act.nextTrackingNo(conn, origin, body.destPropertyCode);
    }
    const shipmentId = await shipmentModels.insertShipmentDB(row, { shipped: body.ship }, conn);
    await shipmentModels.insertItemsDB(shipmentId, body.items.map((it, i) => act.itemRow(it, i + 1)), conn);
    if (body.recipients) await recipients.saveRecipients(conn, shipmentId, body.recipients);
    await act.addAttachments(conn, { shipmentId, kind: "ITEM_PHOTO", files: files.photos, user, saved });
    if (files.document) await act.setDocument(conn, { shipmentId, file: files.document, user, saved });
    await act.addEvent(conn, {
      shipmentId,
      type: body.ship ? "SHIPPED" : "CREATED",
      statusAfter: row.status,
      propertyCode: origin,
      locationText: await act.propertyName(conn, origin),
      user,
      note: body.ship ? "สร้างรายการและส่งออก" : "บันทึกฉบับร่าง",
    });
    let email = null;
    if (body.ship) {
      await notifications.onShipped(conn, { shipment_id: shipmentId, dest_property_code: body.destPropertyCode }, user.user_id);
      email = await shipmentEmail.enqueue(conn, shipmentId, user);
    }
    const result = await views.detail(conn, shipmentId, actionsFor(req, scope));
    await conn.commit();
    if (!email) return res.status(201).json({ result });
    shipmentEmail.sendSoon(email.status === "PENDING" ? email.emailId : null);
    return res.status(201).json({ result, meta: { warnings: email.warnings } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    await removeStoredFiles(saved);
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// PUT /api/shipments/:id — replace the header and items of a draft, or of a
// shipment on its way (SHIPPED / IN_TRANSIT). Items sent with their itemId
// keep their row (and photos); rows left out are removed. After shipping:
// tracking number, origin and destination are locked; `updatedAt` must be
// the one the edit started from (409 STALE_SHIPMENT otherwise, so an edit
// never overwrites a concurrent change); one UPDATED event lists the changes.
// New item photos come in the same request (multipart: payload + file) and
// are saved with the edit or not at all; so is a new PDF (multipart:
// document; it replaces the old one) or removeDocument=true.
// removeAttachmentIds: saved item photos / the PDF to remove with the edit
// (act.checkRemovals); rows go in the transaction, files after commit. ship=true (a draft only, outbound
// edit) ships the saved draft in the same transaction. recipients replaces
// the saved email list (service/shipmentRecipients.js applyEdit).
async function updateShipment(req, res, next) {
  let conn;
  const saved = [];
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const { value: body, errors } = validateBody(v.shipmentUpdateSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const files = await convertActionFiles(req, { document: true });
    const user = req.auth.user;
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    rules.assertAction("edit", req.auth, scope, s);
    if (body.ship) rules.assertAction("ship", req.auth, scope, s);
    const shipped = s.status !== "DRAFT";
    if (shipped && !body.updatedAt) throw badRequest("VALIDATION_FAILED", "Validation failed", { updatedAt: "Send the updatedAt the edit started from" });
    if (body.updatedAt && body.updatedAt !== String(s.updated_at)) {
      throw conflict("STALE_SHIPMENT", "The shipment changed since it was loaded; reload and edit again", { updatedAt: s.updated_at, status: s.status });
    }
    const origin = await act.checkHeader(conn, scope, user, body, { shipped: shipped ? s : null, current: s });
    const removal = await act.checkRemovals(conn, { shipmentId, ids: body.removeAttachmentIds, newPhotos: files.photos.length });
    const beforeItems = shipped ? (await shipmentModels.getItemsDB([shipmentId], conn)).sort((a, b) => a.line_no - b.line_no) : [];

    const existing = await shipmentModels.getItemIdsDB(shipmentId, conn);
    const keep = body.items.filter((it) => it.itemId).map((it) => it.itemId);
    const unknown = keep.filter((id) => !existing.includes(id));
    if (unknown.length || new Set(keep).size !== keep.length) {
      throw badRequest("VALIDATION_FAILED", "Validation failed", { items: "An itemId does not belong to this shipment or is repeated" });
    }
    const drop = existing.filter((id) => !keep.includes(id));
    let removedFiles = [];
    if (drop.length) {
      removedFiles = await shipmentModels.getItemAttachmentPathsDB(drop, conn);
      await shipmentModels.deleteItemsDB(drop, conn);
    }
    await shipmentModels.shiftItemLinesDB(keep, conn);
    for (const [i, it] of body.items.entries()) {
      if (it.itemId) await shipmentModels.updateItemDB(it.itemId, act.itemRow(it, i + 1), conn);
      else await shipmentModels.insertItemsDB(shipmentId, [act.itemRow(it, i + 1)], conn);
    }
    const fields = act.headerRow(body, origin, user);
    const header = { ...fields, sender_name: body.senderName || s.sender_name, box_count: body.boxCount === undefined ? s.box_count : fields.box_count, updated_by: user.user_id };
    await shipmentModels.updateShipmentHeaderDB(shipmentId, header, conn);
    const recipientsChanged = await recipients.applyEdit(conn, s, header, body);
    // Removed item photos: rows now, files after commit.
    await attachmentModels.deleteAttachmentsDB(removal.photos.map((a) => a.attachment_id), conn);
    removedFiles = [...removedFiles, ...removal.photos.map((a) => a.file_path)];
    await act.addAttachments(conn, { shipmentId, kind: "ITEM_PHOTO", files: files.photos, user, saved });
    let documentNote = "";
    const removeDocument = body.removeDocument || removal.documents.length > 0;
    if (files.document || removeDocument) {
      const oldDocuments = await act.setDocument(conn, { shipmentId, file: files.document, user, saved });
      removedFiles = [...removedFiles, ...oldDocuments];
      documentNote = act.documentChange({ file: files.document, removed: removeDocument, hadDocument: oldDocuments.length > 0 });
    }
    const photoNote = removal.photos.length ? `ลบรูป ${removal.photos.length} รูป` : "";
    // A removal moves the version on (drafts too): a tab still showing the
    // removed file must reload before it saves.
    if (!shipped && (removal.photos.length || removal.documents.length)) await shipmentModels.touchShipmentDB(shipmentId, s.updated_at, conn);
    let changes = "";
    if (shipped) {
      const ids = [s.sender_department_id, s.receiver_department_id, header.sender_department_id, header.receiver_department_id].filter(Boolean);
      const names = await departmentModels.getDepartmentNamesDB([...new Set(ids)], conn);
      changes = [describeChanges({ before: s, after: header, beforeItems, afterItems: body.items, deptName: (id) => names[id] || `#${id}` }), photoNote, documentNote, recipientsChanged ? "แก้ไขผู้รับอีเมลแจ้งเตือน" : ""].filter(Boolean).join("; ");
      if (changes) {
        await shipmentModels.touchShipmentDB(shipmentId, s.updated_at, conn);
        await act.addEvent(conn, {
          shipmentId, type: "UPDATED", statusAfter: s.status, propertyCode: s.origin_property_code,
          locationText: await act.propertyName(conn, s.origin_property_code), user, note: `แก้ไขรายละเอียด: ${changes}`,
        });
      }
    }
    const shippedNow = body.ship ? await act.shipDraft(conn, { ...s, ...header }, user) : null;
    const result = await views.detail(conn, shipmentId, actionsFor(req, scope));
    await conn.commit();
    await removeStoredFiles(removedFiles);
    if (shippedNow) {
      shipmentEmail.sendSoon(shippedNow.emailId);
      return res.status(200).json({ result, meta: { warnings: shippedNow.warnings } });
    }
    return res.status(200).json(shipped ? { result, meta: { changes } } : { result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    await removeStoredFiles(saved);
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/shipments/:id/split { keepBoxes } — a draft or a shipment on its
// way (SHIPPED / IN_TRANSIT) of 2+ boxes keeps keepBoxes (and its tracking
// number); a new DRAFT gets the rest. The new draft copies every header
// field and item line, the email recipients, and the item photos (files copied to new paths, new
// attachment rows; never the PDF, which stays with the original); split_from_shipment_id links it to the original. Same
// permission and scope as editing the draft. One transaction.
async function splitShipment(req, res, next) {
  let conn;
  const copied = [];
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const { value: body, errors } = validateBody(v.splitSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const user = req.auth.user;
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    rules.assertAction("split", req.auth, scope, s);
    if (s.box_count == null) throw conflict("SPLIT_NOT_POSSIBLE", "Enter the box count before splitting", { boxCount: null });
    const boxes = Number(s.box_count);
    if (boxes < 2) throw conflict("SPLIT_NOT_POSSIBLE", "A shipment needs at least 2 boxes to be split", { boxCount: boxes });
    if (body.keepBoxes >= boxes) {
      throw badRequest("VALIDATION_FAILED", "Validation failed", { keepBoxes: `Must be between 1 and ${boxes - 1}` });
    }
    const rest = boxes - body.keepBoxes;

    const header = Object.fromEntries(
      ["origin_property_code", "dest_property_code", "sender_department_id", "sender_name", "sender_user_id", "receiver_department_id", "receiver_name", "priority", "is_fragile", "due_date", "note"].map((c) => [c, s[c]])
    );
    const newId = await shipmentModels.insertShipmentDB(
      { ...header, box_count: rest, created_by: user.user_id, updated_by: user.user_id, status: "DRAFT", tracking_no: null, split_from_shipment_id: shipmentId },
      { shipped: false },
      conn
    );
    const items = (await shipmentModels.getItemsDB([shipmentId], conn)).sort((a, b) => a.line_no - b.line_no);
    await shipmentModels.insertItemsDB(newId, items, conn);
    const newItemOf = new Map();
    const newItems = await shipmentModels.getItemsDB([newId], conn);
    for (const it of items) newItemOf.set(it.item_id, newItems.find((n) => n.line_no === it.line_no).item_id);
    await recipientModels.copyRecipientsDB(shipmentId, newId, conn);

    for (const a of await shipmentModels.getItemPhotosDB(shipmentId, conn)) {
      const filePath = await copyStoredFile(a.file_path);
      copied.push(filePath);
      await attachmentModels.insertAttachmentDB(
        {
          shipment_id: newId, item_id: a.item_id ? newItemOf.get(a.item_id) : null, kind: a.kind, file_path: filePath,
          file_name: a.file_name, mime_type: a.mime_type, size_bytes: a.size_bytes, uploaded_by: a.uploaded_by,
        },
        conn
      );
    }

    await shipmentModels.setBoxCountDB(shipmentId, body.keepBoxes, user.user_id, conn);
    const place = await act.propertyName(conn, s.origin_property_code);
    await act.addEvent(conn, {
      shipmentId, type: "NOTE", statusAfter: s.status, propertyCode: s.origin_property_code, locationText: place, user,
      note: `แยกฉบับร่าง #${newId} จำนวน ${rest} กล่อง`,
    });
    await act.addEvent(conn, {
      shipmentId: newId, type: "CREATED", statusAfter: "DRAFT", propertyCode: s.origin_property_code, locationText: place, user,
      note: `แยกจาก ${views.refLabel(shipmentId, s.tracking_no)}`,
    });
    const actionsOf = actionsFor(req, scope);
    const result = { shipment: await views.detail(conn, shipmentId, actionsOf), split: await views.detail(conn, newId, actionsOf) };
    await conn.commit();
    return res.status(201).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    await removeStoredFiles(copied);
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/shipments/:id/notify-update — after an edit (or split) of a
// shipped shipment, the user chose to tell the receivers: one email
// (trigger UPDATED, "[แก้ไข]") with the current data, to the saved recipients.
// Same permission and scope as editing.
async function notifyShipmentUpdate(req, res, next) {
  let conn;
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const user = req.auth.user;
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    rules.assertAction("edit", req.auth, scope, s);
    if (s.status === "DRAFT") throw conflict("INVALID_STATUS_TRANSITION", "A draft has no receivers to tell yet", { status: s.status });
    const email = await shipmentEmail.enqueue(conn, shipmentId, user, { trigger: "UPDATED" });
    await conn.commit();
    shipmentEmail.sendSoon(email.status === "PENDING" ? email.emailId : null);
    return res.status(201).json({ result: { emailId: email.emailId, status: email.status }, meta: { warnings: email.warnings } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// GET /api/shipments/:id
async function getShipment(req, res, next) {
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const scope = await loadScope(req);
    const s = await shipmentModels.getShipmentDB(shipmentId);
    if (!s || !isVisible(scope, s)) throw act.NOT_FOUND();
    return res.status(200).json({ result: await views.detail(null, shipmentId, actionsFor(req, scope)) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/shipments/by-tracking/:trackingNo — for the scan page.
async function getShipmentByTracking(req, res, next) {
  try {
    const trackingNo = String(req.params.trackingNo || "").trim().toUpperCase();
    const scope = await loadScope(req);
    const s = trackingNo ? await shipmentModels.getShipmentByTrackingDB(trackingNo) : null;
    if (!s || !isVisible(scope, s)) throw act.NOT_FOUND();
    return res.status(200).json({ result: await views.detail(null, s.shipment_id, actionsFor(req, scope)) });
  } catch (err) {
    return next(err);
  }
}

const DIRECTION_PERMISSION = { inbound: "inbound", outbound: "outbound", all: "track" };

// The filters of the list and its export, as a where() on the view aliases.
async function filtered(req, q) {
  const menu = DIRECTION_PERMISSION[q.direction];
  if (!hasPerm(req.auth, menu, "view")) {
    throw forbidden("PERMISSION_DENIED", `The ${menu} view permission is required`, { menu, level: "view" });
  }
  const scope = await loadScope(req);
  // Inbound: to the desk property; outbound: from the desk property or created
  // by the user, never-shipped ones by canManageShipment without its ADMIN rule;
  // all (tracking): the access scope
  // (+ what the user may manage).
  const desk = req.auth.user.desk_property_code;
  const today = rules.bangkokToday();
  const w = where();
  if (q.direction === "inbound") w.add(`s.dest_property_code = ? AND NOT ${neverShippedSql()}`, [desk]);
  else if (q.direction === "outbound") {
    const out = outboundClause(deskScope(req));
    w.add(out.sql, out.params);
  } else {
    // Tracking / search: the access scope, plus what the user may manage.
    const vis = visibleClause(scope);
    const mine = manageClause(scope);
    w.add(`(${vis.sql} OR ${mine.sql})`, [...vis.params, ...mine.params]);
  }
  if (q.departmentId && q.direction === "inbound") w.add("s.receiver_department_id = ?", [q.departmentId]);
  else if (q.departmentId && q.direction === "outbound") w.add("s.sender_department_id = ?", [q.departmentId]);
  if (q.status) w.add("s.status IN (?)", [q.status.split(",")]);
  // Cancelled shipments only when the status filter asks for them, or (the
  // tracking search) when the keyword is exactly their tracking number.
  else if (q.direction === "all" && q.keyword) w.add("(s.status <> 'CANCELLED' OR s.tracking_no = ?)", [q.keyword.trim().toUpperCase()]);
  else w.add("s.status <> 'CANCELLED'");
  if (q.property) w.add("(s.origin_property_code = ? OR s.dest_property_code = ?)", [q.property, q.property]);
  if (q.dateFrom) w.add("s.created_at >= ?", [`${q.dateFrom} 00:00:00`]);
  if (q.dateTo) w.add("s.created_at < DATE_ADD(?, INTERVAL 1 DAY)", [q.dateTo]);
  if (q.overdue) w.add("s.status IN (?) AND s.due_date < ?", [rules.MOVING, today]);
  if (q.keyword) {
    const k = shipmentKeywordClause(q.keyword);
    w.add(k.sql, k.params);
  }
  return { w, scope, today };
}

function parseShipmentQuery(query) {
  return parseListQuery(query, { sortable: v.SHIPMENT_SORTABLE, defaultSort: "createdAt", extra: v.shipmentListExtra });
}

// GET /api/shipments — direction=inbound (to my desk property, no drafts) |
// outbound (from my desk property or created by me; drafts I may manage) | all
// (everything visible in the access scope).
async function getShipments(req, res, next) {
  try {
    const { value: q, errors } = parseShipmentQuery(req.query);
    if (errors) return next(validationFailed(errors));
    const { w, scope, today } = await filtered(req, q);
    const total = await shipmentModels.countShipmentViewsDB(w);
    const rows = await shipmentModels.getShipmentViewsDB(w, { orderBy: `${q.sortColumn} ${q.order === "desc" ? "DESC" : "ASC"}, s.shipment_id DESC`, limit: q.pageSize, offset: q.offset });
    const result = await views.listRows(rows, actionsFor(req, scope), null, today);
    return res.status(200).json({ result, meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

const EXPORT_LIMIT = 5000;
const STATUS_TH = { DRAFT: "ฉบับร่าง", SHIPPED: "ส่งออกแล้ว", IN_TRANSIT: "อยู่ระหว่างขนส่ง", RECEIVED: "รับของแล้ว", PARTIAL: "รับไม่ครบ", RETURNING: "กำลังตีกลับ", RETURNED: "รับคืนแล้ว", CANCELLED: "ยกเลิก" };

// GET /api/shipments/export — the tracking search results (same filters as
// the list, all pages up to 5000 rows) as .xlsx.
async function exportShipments(req, res, next) {
  try {
    const { value: q, errors } = parseShipmentQuery(req.query);
    if (errors) return next(validationFailed(errors));
    const { w, today } = await filtered(req, q);
    const rows = await shipmentModels.getShipmentViewsDB(w, { orderBy: `${q.sortColumn} ${q.order === "desc" ? "DESC" : "ASC"}, s.shipment_id DESC`, limit: EXPORT_LIMIT });
    const items = await shipmentModels.getItemsDB(rows.map((r) => r.shipment_id));
    const data = rows.map((r) => {
      const its = items.filter((i) => i.shipment_id === r.shipment_id);
      return {
        trackingNo: r.tracking_no || `ฉบับร่าง #${r.shipment_id}`, status: STATUS_TH[r.status], origin: `${r.origin_property_code} — ${r.origin_name}`,
        dest: `${r.dest_property_code} — ${r.dest_name}`, sender: r.sender_name, senderDept: r.sender_department_name || "", receiver: r.receiver_name,
        receiverDept: r.receiver_department_name || "", itemCount: its.length, items: views.summarize(its), urgent: r.priority === "URGENT" ? "ด่วน" : "",
        fragile: Number(r.is_fragile) === 1 ? "ใช่" : "", boxCount: r.box_count == null ? "" : Number(r.box_count), dueDate: r.due_date || "", overdue: rules.isOverdue(r, today) ? "เกินกำหนด" : "",
        createdAt: r.created_at, shippedAt: r.shipped_at || "", completedAt: r.completed_at || "",
      };
    });
    const c = (header, key, width) => ({ header, key, width });
    return await excel.send(res, `kj-shipments-${today}.xlsx`, [{
      name: "ผลการค้นหา",
      title: `ผลการค้นหาพัสดุ ${data.length} รายการ${rows.length === EXPORT_LIMIT ? ` (แสดง ${EXPORT_LIMIT} รายการแรก)` : ""} · ออกรายงาน ${today}`,
      columns: [
        c("เลขพัสดุ", "trackingNo", 20), c("สถานะ", "status", 16), c("ต้นทาง", "origin", 28), c("ปลายทาง", "dest", 28), c("ผู้ส่ง", "sender", 20),
        c("แผนกผู้ส่ง", "senderDept", 18), c("ผู้รับ", "receiver", 20), c("แผนกผู้รับ", "receiverDept", 18), c("จำนวนรายการ", "itemCount", 12), c("จำนวนกล่อง", "boxCount", 12),
        c("สิ่งของ", "items", 40), c("ด่วน", "urgent", 8), c("ของแตกง่าย", "fragile", 10), c("กำหนดถึง", "dueDate", 12), c("เกินกำหนด", "overdue", 11),
        c("สร้างเมื่อ", "createdAt", 20), c("ส่งออกเมื่อ", "shippedAt", 20), c("ปิดงานเมื่อ", "completedAt", 20),
      ],
      rows: data,
    }]);
  } catch (err) {
    return next(err);
  }
}

module.exports = { createShipment, updateShipment, splitShipment, notifyShipmentUpdate, getShipment, getShipmentByTracking, getShipments, exportShipments };
