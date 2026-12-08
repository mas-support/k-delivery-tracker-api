const multer = require("multer");
const config = require("../config/env");
const { AppError, badRequest } = require("../service/appErrors");
const { MAX_PHOTOS } = require("../service/images");

// The JSON body of a multipart action (field `payload`): the same limit as a
// JSON request (app.js).
const PAYLOAD_MAX_BYTES = 1024 * 1024;

const tooLarge = () => new AppError(413, "FILE_TOO_LARGE", "A photo is larger than 10 MB");

// Shipment actions that may carry photos (create, edit / ship a draft,
// receive, return) take either a JSON body, or multipart/form-data with the
// JSON body in the text field `payload`, 0 to 3 `file` parts (photos), at
// most one `signature` (receive) and at most one `document` (the shipment
// PDF: create and edit only). The files stay in memory up to the raw
// per-file limit (photos 10 MB, the PDF 20 MB); the controller converts /
// checks every one of them (service/images.js, service/pdfFiles.js) before
// anything is written, so a bad file refuses the whole action. Sets
// req.photos (array), req.signature and req.document (file or null).
// Multer errors are rendered by errorHandler (413 FILE_TOO_LARGE /
// PAYLOAD_TOO_LARGE, 400 TOO_MANY_FILES / UPLOAD_INVALID).
const actionFiles = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: Math.max(config.uploadMaxBytes, config.documentUploadMaxBytes), files: MAX_PHOTOS + 2, fields: 1, fieldSize: PAYLOAD_MAX_BYTES, parts: MAX_PHOTOS + 3 },
}).fields([
  { name: "file", maxCount: MAX_PHOTOS },
  { name: "signature", maxCount: 1 },
  { name: "document", maxCount: 1 },
]);

function actionForm(req, res, next) {
  req.photos = [];
  req.signature = null;
  req.document = null;
  if (!req.is("multipart/form-data")) return next();
  return actionFiles(req, res, (err) => {
    if (err) return next(err);
    let body;
    try {
      body = req.body && req.body.payload !== undefined ? JSON.parse(req.body.payload) : {};
    } catch {
      body = null;
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return next(badRequest("INVALID_JSON", "The multipart field 'payload' must be a JSON object"));
    req.body = body;
    req.photos = (req.files && req.files.file) || [];
    req.signature = (req.files && req.files.signature && req.files.signature[0]) || null;
    req.document = (req.files && req.files.document && req.files.document[0]) || null;
    if ([...req.photos, req.signature].some((f) => f && f.size > config.uploadMaxBytes)) return next(tooLarge());
    return next();
  });
}

// POST /api/shipments/:id/document: multipart with one `document` part (the
// PDF, at most 20 MB as sent) and nothing else. Sets req.document.
const documentFile = multer({
  storage: multer.memoryStorage(),
  defParamCharset: "utf8",
  limits: { fileSize: config.documentUploadMaxBytes, files: 1, fields: 0, parts: 1 },
}).single("document");

function documentForm(req, res, next) {
  req.document = null;
  if (!req.is("multipart/form-data")) return next(badRequest("UPLOAD_INVALID", "Send the PDF as multipart/form-data in the field 'document'"));
  return documentFile(req, res, (err) => {
    if (err) return next(err);
    req.document = req.file || null;
    return next();
  });
}

module.exports = { actionForm, documentForm };
