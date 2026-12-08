const shipmentModels = require("../../models/shipments/shipmentModels");
const v = require("../../validations/shipmentValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { loadScope, isVisible } = require("../../service/propertyScope");
const { withReadOnly } = require("../../service/readOnly");
const views = require("../../service/shipmentViews");
const { documentOf } = require("../../service/shipmentDocument");

// POST /api/shipments/print { ids } — the prefill of "ใบสำคัญส่งของและเอกสาร"
// for one or more shipments (the app edits and prints it; nothing is
// saved). Read only: a POST only so that many ids fit in the body, run on a
// READ ONLY session. Same permission and scope as reading a shipment.
// Answers the documents in the order asked, and `missing`: ids that are not
// found, outside the caller's scope, or drafts (no number, no document).
async function getPrintDocuments(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.printSchema, req.body);
    if (errors) return next(validationFailed(errors));
    const scope = await loadScope(req);
    const result = await withReadOnly(async (conn) => {
      const documents = [];
      const missing = [];
      for (const id of [...new Set(body.ids)]) {
        const s = await shipmentModels.getShipmentDB(id, conn);
        if (!s || !isVisible(scope, s) || !s.tracking_no) missing.push(id);
        else documents.push(documentOf(await views.detail(conn, id, () => ({}))));
      }
      return { documents, missing };
    });
    return res.status(200).json({ result });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getPrintDocuments };
