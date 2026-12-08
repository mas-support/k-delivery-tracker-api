const { notFound } = require("../../service/appErrors");

// /api/master/<resource> with a resource that does not exist (after the
// same permission checks as the real ones).
function unknownResource(req, res, next) {
  return next(notFound("RESOURCE_NOT_FOUND", "Unknown configuration resource"));
}

module.exports = { unknownResource };
