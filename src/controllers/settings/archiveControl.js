const archiveModels = require("../../models/archive/archiveModels");
const appSettingModels = require("../../models/config/appSettingModels");
const { getConnection } = require("../../models/query");
const v = require("../../validations/settingsValidation");
const { validateBody, validationFailed, parseListQuery, listMeta } = require("../../validations/common");
const { notFound } = require("../../service/appErrors");
const { likePattern, keywordClause, itemKeywordClause, where } = require("../../service/sqlText");
const { withReadOnly } = require("../../service/readOnly");
const { loadScope, isArchiveVisible, archiveVisibleClause } = require("../../service/propertyScope");
const { sendStoredFile } = require("../../service/storage");
const archive = require("../../service/archive");
const views = require("../../service/shipmentViews");

// Archive screen (settings menu). settings.view: summary, run history and the
// read-only archive search; settings.edit: the run time and "run now"
// (POST /api/jobs/archive/run). The search reads kj_express_archive on a
// READ ONLY session (service/readOnly.js) and never writes anywhere. Archived
// shipments follow the property scope (origin or destination in the access
// scope; access_scope ALL sees all); others answer 404, as in the main system.

function runDto(r) {
  let fileErrors = [];
  try {
    fileErrors = r.file_errors ? JSON.parse(r.file_errors) : [];
  } catch {
    fileErrors = [{ error: r.file_errors }];
  }
  return {
    id: r.run_id, startedAt: r.started_at, finishedAt: r.finished_at, status: r.status, retentionDays: r.retention_days,
    shipmentsMoved: r.shipments_moved, filesMoved: r.files_moved, filesFailed: r.files_failed, fileErrors, errorMessage: r.error_message,
    triggeredBy: r.triggered_by ? { id: r.triggered_by, name: r.triggered_by_name } : null,
  };
}

// GET /api/archive/summary
async function getArchiveSummary(req, res, next) {
  try {
    const vis = archiveVisibleClause(await loadScope(req));
    const [eligible, retentionDays, runTime, last, archivedTotal] = await Promise.all([
      archive.eligibleCount(),
      archive.retentionDays(),
      archive.runTime(),
      archiveModels.getLastArchiveRunDB(),
      withReadOnly((conn) => archiveModels.countArchivedDB(vis, conn)),
    ]);
    return res.status(200).json({ result: { eligibleCount: eligible, retentionDays, runTime, archivedTotal, lastRun: last ? runDto(last) : null } });
  } catch (err) {
    return next(err);
  }
}

// GET /api/archive/runs
async function getArchiveRuns(req, res, next) {
  try {
    const { value: q, errors } = validateBody(v.archiveRunsSchema, req.query);
    if (errors) return next(validationFailed(errors));
    const rows = await archiveModels.getArchiveRunsDB(q.limit);
    return res.status(200).json({ result: rows.map(runDto) });
  } catch (err) {
    return next(err);
  }
}

// PUT /api/archive/settings — settings.edit; the scheduler reads the new time
// on its next tick.
async function updateArchiveSettings(req, res, next) {
  let conn;
  try {
    const { value: body, errors } = validateBody(v.archiveSettingsSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const actorId = req.auth.user.user_id;
    conn = await getConnection();
    await conn.beginTransaction();
    await appSettingModels.lockSettingDB("archive_run_time", conn);
    await appSettingModels.updateSettingDB("archive_run_time", body.runTime, actorId, conn);
    await conn.commit();
    return res.status(200).json({ result: { runTime: body.runTime } });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// ---- read-only archive search --------------------------------------------------

function header(r, items) {
  return {
    id: r.shipment_id, trackingNo: r.tracking_no, status: r.status,
    origin: { code: r.origin_property_code, name: r.origin_name }, dest: { code: r.dest_property_code, name: r.dest_name },
    senderName: r.sender_name, senderDepartment: r.sender_department_id ? { id: r.sender_department_id, name: r.sender_department_name } : null,
    receiverName: r.receiver_name, receiverDepartment: r.receiver_department_id ? { id: r.receiver_department_id, name: r.receiver_department_name } : null,
    priority: r.priority, isFragile: Number(r.is_fragile) === 1, boxCount: r.box_count == null ? null : Number(r.box_count), dueDate: r.due_date, createdAt: r.created_at, shippedAt: r.shipped_at,
    completedAt: r.completed_at, archivedAt: r.archived_at, archiveRunId: r.archive_run_id,
    itemCount: items.length, itemSummary: views.summarize(items), itemPreview: views.preview(items),
  };
}

// GET /api/archive/shipments?keyword=&trackingNo=&property=&dateFrom=&dateTo=
// keyword matches part of the number, sender, receiver, their departments
// or an item's name / note (as the tracking search); trackingNo matches part
// of the number; the date range is the shipping /
// creation date (shipped_at, or created_at for cancelled drafts).
async function searchArchivedShipments(req, res, next) {
  try {
    const { value: q, errors } = parseListQuery(req.query, { sortable: v.ARCHIVE_SORTABLE, defaultSort: "createdAt", extra: v.archiveSearchExtra });
    if (errors) return next(validationFailed(errors));
    const vis = archiveVisibleClause(await loadScope(req));
    const w = where().add(vis.sql, vis.params);
    if (q.keyword) {
      const cols = keywordClause(["s.tracking_no", "s.sender_name", "s.receiver_name", "ds.department_name", "dr.department_name"], q.keyword);
      const items = itemKeywordClause(q.keyword, { table: archiveModels.ITEMS_TABLE });
      w.add(`(${cols.sql.slice(1, -1)} OR ${items.sql})`, [...cols.params, ...items.params]);
    }
    if (q.trackingNo) w.add("s.tracking_no LIKE ? ESCAPE '|'", [likePattern(q.trackingNo)]);
    if (q.property) w.add("(s.origin_property_code = ? OR s.dest_property_code = ?)", [q.property, q.property]);
    if (q.dateFrom) w.add("COALESCE(s.shipped_at, s.created_at) >= ?", [`${q.dateFrom} 00:00:00`]);
    if (q.dateTo) w.add("COALESCE(s.shipped_at, s.created_at) < DATE_ADD(?, INTERVAL 1 DAY)", [q.dateTo]);
    const { total, rows, items } = await withReadOnly(async (conn) => {
      const total = await archiveModels.countArchivedShipmentsDB(w, conn);
      const rows = await archiveModels.getArchivedShipmentsDB(w, { sortColumn: q.sortColumn, order: q.order, limit: q.pageSize, offset: q.offset }, conn);
      const items = await archiveModels.getArchivedItemsDB(rows.map((r) => r.shipment_id), conn);
      return { total, rows, items };
    });
    return res.status(200).json({ result: rows.map((r) => header(r, items.filter((i) => i.shipment_id === r.shipment_id))), meta: listMeta(q, total) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/archive/shipments/:id — items, timeline and attachments.
async function getArchivedShipment(req, res, next) {
  try {
    const id = Number(req.params.id);
    const missing = () => notFound("ARCHIVED_SHIPMENT_NOT_FOUND", "Archived shipment not found");
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const scope = await loadScope(req);
    const found = await withReadOnly(async (conn) => {
      const r = await archiveModels.getArchivedShipmentDB(id, conn);
      if (!r || !isArchiveVisible(scope, r)) return null;
      const items = await archiveModels.getArchivedItemsDB([id], conn);
      const events = await archiveModels.getArchivedEventsDB(id, conn);
      const attachments = await archiveModels.getArchivedDetailAttachmentsDB(id, conn);
      return { r, items, events, attachments };
    });
    if (!found) throw missing();
    const { r, items, events, attachments } = found;
    return res.status(200).json({
      result: {
        ...header(r, items),
        note: r.note,
        returnReason: r.return_reason_code ? { code: r.return_reason_code, name: r.return_reason_name, text: r.return_reason_text } : null,
        receivedAt: r.received_at, returnedAt: r.returned_at, cancelledAt: r.cancelled_at,
        items: items.map(views.itemDto),
        events: events.map(views.eventDto),
        attachments: attachments.map((a) => ({ ...views.attachmentDto(a), url: `/api/archive/attachments/${a.attachment_id}` })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

// GET /api/archive/attachments/:id — the file, from either folder.
async function getArchivedAttachment(req, res, next) {
  try {
    const id = Number(req.params.id);
    const missing = () => notFound("ATTACHMENT_NOT_FOUND", "Attachment not found");
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const scope = await loadScope(req);
    const a = await withReadOnly((conn) => archiveModels.getArchivedAttachmentDB(id, conn));
    if (!a || !isArchiveVisible(scope, a)) throw missing();
    await sendStoredFile(res, a, missing);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getArchiveSummary,
  getArchiveRuns,
  updateArchiveSettings,
  searchArchivedShipments,
  getArchivedShipment,
  getArchivedAttachment,
};
