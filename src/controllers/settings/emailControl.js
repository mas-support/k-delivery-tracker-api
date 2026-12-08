const outbox = require("../../models/email/emailOutboxModels");
const propertyModels = require("../../models/config/propertyModels");
const config = require("../../config/env");
const v = require("../../validations/settingsValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { AppError, notFound, conflict } = require("../../service/appErrors");
const shipmentEmail = require("../../service/shipmentEmail");
const { emailDto } = require("../../service/shipmentViews");

// Shipment email outbox on the settings screen: settings.view lists the
// recent rows; settings.edit sends one again now ("ส่งอีกครั้ง").

// GET /api/emails?status=&limit=
async function getEmails(req, res, next) {
  try {
    const { value: q, errors } = validateBody(v.emailListSchema, req.query);
    if (errors) return next(validationFailed(errors));
    const rows = await outbox.getRecentEmailsDB({ status: q.status, limit: q.limit });
    return res.status(200).json({ result: rows.map((r) => ({ ...emailDto(r), shipmentId: r.shipment_id, trackingNo: r.tracking_no, createdBy: r.created_by ? { id: r.created_by, name: r.created_by_name } : null })) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/emails/:id/resend — one attempt now, whatever the earlier
// attempts (the count starts again); a SENT row is sent again too. Answers
// the row afterwards (SENT, FAILED, or SKIPPED when mail is off / no recipient).
async function resendEmail(req, res, next) {
  try {
    const id = Number(req.params.id);
    const missing = () => notFound("EMAIL_NOT_FOUND", "Email not found");
    if (!Number.isInteger(id) || id <= 0) throw missing();
    const row = await outbox.getEmailDB(id);
    if (!row) throw missing();
    if (row.status === "SENT") await outbox.finishEmailDB(id, { status: "FAILED", error: "resend requested" });
    const after = (await shipmentEmail.send(id, { force: true })) || (await outbox.getEmailDB(id));
    return res.status(200).json({ result: emailDto(after) });
  } catch (err) {
    return next(err);
  }
}

// POST /api/settings/email/test { to } — settings.edit. A sample shipment
// email ("[ทดสอบ]" subject, the real template) to `to`.
// Nothing is written. 409 MAIL_DISABLED when MAIL_ENABLED is false; 502
// MAIL_SEND_FAILED with the SMTP error text when the server refuses.
async function sendTestEmail(req, res, next) {
  try {
    const { value: body, errors } = validateBody(v.testEmailSchema, req.body);
    if (errors) return next(validationFailed(errors));
    if (!config.mail.enabled) throw conflict("MAIL_DISABLED", "Mail is disabled (MAIL_ENABLED=false)");
    const user = req.auth.user;
    const desk = { code: user.desk_property_code, name: await propertyModels.getPropertyNameDB(user.desk_property_code) };
    let result;
    try {
      result = await shipmentEmail.sendTest(user, body.to, desk);
    } catch (err) {
      throw new AppError(502, "MAIL_SEND_FAILED", String(err.message || err).slice(0, 500), { response: err.response || null, code: err.code || null });
    }
    return res.status(200).json({ result });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getEmails, resendEmail, sendTestEmail };
