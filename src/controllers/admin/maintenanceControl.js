const v = require("../../validations/adminValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const maintenance = require("../../service/maintenance");

// "ปิดปรับปรุงระบบ" (ADMIN only). The public status is below: no auth.

// GET /api/system/maintenance — the app polls it; a passed deadline settles here too.
async function getStatus(req, res, next) {
  try {
    return res.status(200).json({ result: maintenance.statusDto(await maintenance.current()) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/admin/maintenance
async function getMaintenance(req, res, next) {
  try {
    return res.status(200).json({ result: maintenance.adminDto(await maintenance.current()) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/admin/maintenance/start { reason, expectedReopenAt } — OPEN -> COUNTDOWN.
async function startMaintenance(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.maintenanceStartSchema, req.body);
    if (errors) return next(validationFailed(errors));
    return res.status(200).json({ result: maintenance.adminDto(await maintenance.start(req.auth.user, body)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/admin/maintenance/cancel — COUNTDOWN -> OPEN, sessions untouched.
async function cancelMaintenance(req, res, next) {
  try {
    return res.status(200).json({ result: maintenance.adminDto(await maintenance.cancel(req.auth.user)) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/admin/maintenance/reopen — ACTIVE -> OPEN; non-admin sessions end.
async function reopenMaintenance(req, res, next) {
  try {
    return res.status(200).json({ result: maintenance.adminDto(await maintenance.reopen(req.auth.user)) });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getStatus, getMaintenance, startMaintenance, cancelMaintenance, reopenMaintenance };
