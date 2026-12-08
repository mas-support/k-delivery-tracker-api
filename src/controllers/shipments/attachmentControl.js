const attachmentModels = require("../../models/shipments/attachmentModels");
const { notFound } = require("../../service/appErrors");
const { loadScope, isVisible } = require("../../service/propertyScope");
const storage = require("../../service/storage");

// Photos and signatures are stored with the action that brings them
// (create, edit, receive, return: service/shipmentActions.addAttachments).
// Files are served only through GET /api/attachments/:id, with the same
// visibility check as the shipment.

// GET /api/attachments/:id — the file itself, only when its shipment is
// visible to the caller (404 otherwise, as for the shipment).
async function downloadAttachment(req, res, next) {
  try {
    const id = Number(req.params.id);
    const missing = () => notFound("ATTACHMENT_NOT_FOUND", "Attachment not found");
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const a = await attachmentModels.getAttachmentWithShipmentDB(id);
    const scope = await loadScope(req);
    if (!a || !isVisible(scope, a)) throw missing();
    return await storage.sendStoredFile(res, a, missing);
  } catch (err) {
    return next(err);
  }
}

module.exports = { downloadAttachment };
