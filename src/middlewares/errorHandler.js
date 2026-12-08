const { AppError } = require("../service/appErrors");

function send(res, status, code, message, details) {
  const error = { code, message };
  if (details !== undefined) error.details = details;
  return res.status(status).json({ error });
}

function notFoundHandler(req, res) {
  return send(res, 404, "ROUTE_NOT_FOUND", "Not found");
}

// Never the error object: a mysql2 error carries the SQL text with its values.
const logError = (req, err) => console.error(`${req.method} ${req.path}:`, (err && err.stack) || String(err));

// Express 5 forwards rejected promises from async handlers here.
function errorHandler(err, req, res, next) {
  // The answer already started (a download cut off): Express ends the connection.
  if (res.headersSent) {
    logError(req, err);
    return next(err);
  }
  if (err instanceof AppError) return send(res, err.status, err.code, err.message, err.details);
  if (err && err.type === "entity.parse.failed") return send(res, 400, "INVALID_JSON", "Invalid JSON body");
  if (err && err.type === "entity.too.large") return send(res, 413, "PAYLOAD_TOO_LARGE", "Request body too large");
  if (err && err.name === "MulterError") {
    if (err.code === "LIMIT_FILE_SIZE") return send(res, 413, "FILE_TOO_LARGE", "A file is larger than the upload limit (photos 10 MB, PDF 20 MB)");
    if (err.code === "LIMIT_FIELD_VALUE") return send(res, 413, "PAYLOAD_TOO_LARGE", "Request body too large");
    if (err.code === "LIMIT_FILE_COUNT" || err.code === "LIMIT_UNEXPECTED_FILE") return send(res, 400, "TOO_MANY_FILES", "Send at most 3 photos as the multipart field 'file' (and one 'signature' or 'document')");
    return send(res, 400, "UPLOAD_INVALID", "Send the JSON body as the field 'payload', at most 3 photos as 'file', one 'signature' and one 'document'", { reason: err.code });
  }
  // Other client errors from Express and the body parser (a malformed URL, an
  // unsupported charset): the client's fault, and their text stays here.
  if (err && err.status >= 400 && err.status < 500) return send(res, err.status, "BAD_REQUEST", "Bad request");
  logError(req, err);
  return send(res, 500, "SERVER_ERROR", "Server error");
}

module.exports = { notFoundHandler, errorHandler, send };
