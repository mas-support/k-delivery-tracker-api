const shipmentModels = require("../../models/shipments/shipmentModels");
const attachmentModels = require("../../models/shipments/attachmentModels");
const { getConnection } = require("../../models/query");
const { badRequest, notFound } = require("../../service/appErrors");
const { loadScope, isVisible } = require("../../service/propertyScope");
const { checkPdf } = require("../../service/pdfFiles");
const { removeStoredFiles, sendStoredFile } = require("../../service/storage");
const rules = require("../../service/shipmentRules");
const views = require("../../service/shipmentViews");
const act = require("../../service/shipmentActions");

// The optional PDF of a shipment (one at most; kind DOCUMENT). Create and
// edit can carry it too (multipart `document`); these routes change it on
// its own. Attaching, replacing and removing follow editing: the origin desk
// only, while the shipment is DRAFT / SHIPPED / IN_TRANSIT. After shipping
// every change is one UPDATED event. Never copied to a split.

const DOCUMENT_NOT_FOUND = () => notFound("DOCUMENT_NOT_FOUND", "This shipment has no PDF");

// file: a checked PDF, or null to remove. One transaction; the old file is
// deleted after commit, the new one on rollback.
async function changeDocument(req, res, next, file) {
  let conn;
  const saved = [];
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const user = req.auth.user;
    const scope = await loadScope(req);
    conn = await getConnection();
    await conn.beginTransaction();
    const s = await act.lockVisible(conn, scope, shipmentId);
    rules.assertAction("edit", req.auth, scope, s);
    const removed = await act.setDocument(conn, { shipmentId, file, user, saved });
    if (!file && !removed.length) throw DOCUMENT_NOT_FOUND();
    if (s.status !== "DRAFT") {
      await act.addEvent(conn, {
        shipmentId, type: "UPDATED", statusAfter: s.status, propertyCode: s.origin_property_code,
        locationText: await act.propertyName(conn, s.origin_property_code), user,
        note: `แก้ไขรายละเอียด: ${act.documentChange({ file, removed: !file, hadDocument: removed.length > 0 })}`,
      });
    }
    const result = await views.detail(conn, shipmentId, (r) => rules.allowedActions(req.auth, scope, r));
    await conn.commit();
    await removeStoredFiles(removed);
    return res.status(200).json({ result });
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    await removeStoredFiles(saved);
    return next(err);
  } finally {
    if (conn) conn.release();
  }
}

// POST /api/shipments/:id/document — multipart `document`: attach, or
// replace the existing PDF.
async function putDocument(req, res, next) {
  try {
    if (!req.document) throw badRequest("UPLOAD_INVALID", "Send the PDF in the multipart field 'document'");
    const file = await checkPdf(req.document);
    return await changeDocument(req, res, next, file);
  } catch (err) {
    return next(err);
  }
}

// DELETE /api/shipments/:id/document
async function deleteDocument(req, res, next) {
  return changeDocument(req, res, next, null);
}

// GET /api/shipments/:id/document — the PDF inline, for anyone who may see
// the shipment (404 otherwise, as for the shipment).
async function getDocument(req, res, next) {
  try {
    const shipmentId = act.parseShipmentId(req.params.id);
    const scope = await loadScope(req);
    const s = await shipmentModels.getShipmentDB(shipmentId);
    if (!s || !isVisible(scope, s)) throw act.NOT_FOUND();
    const [doc] = await attachmentModels.getDocumentsDB(shipmentId);
    if (!doc) throw DOCUMENT_NOT_FOUND();
    return await sendStoredFile(res, doc, DOCUMENT_NOT_FOUND);
  } catch (err) {
    return next(err);
  }
}

module.exports = { putDocument, deleteDocument, getDocument };
