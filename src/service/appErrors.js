// Every error response is { error: { code, message, details? } }. Controllers
// and services throw AppError; middlewares/errorHandler.js renders it.
class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const badRequest = (code, message, details) => new AppError(400, code, message, details);
const unauthorized = (code, message, details) => new AppError(401, code, message, details);
const forbidden = (code, message, details) => new AppError(403, code, message, details);
const notFound = (code, message, details) => new AppError(404, code, message, details);
const conflict = (code, message, details) => new AppError(409, code, message, details);

module.exports = { AppError, badRequest, unauthorized, forbidden, notFound, conflict };
