const recipientModels = require("../../models/shipments/recipientModels");
const v = require("../../validations/shipmentValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { defaultRecipients } = require("../../service/shipmentRecipients");

// The shipment form's email recipients section (same permission as editing).

const LOOKUP_LIMIT = 10;

// GET /api/shipments/email-recipients/defaults?destPropertyCode=&receiverDepartmentId=
async function getDefaultRecipients(req, res, next) {
  try {
    const { value: q, errors } = validateBody(v.recipientDefaultsSchema, req.query);
    if (errors) return next(validationFailed(errors));
    const result = await defaultRecipients(null, { dest_property_code: q.destPropertyCode, receiver_department_id: q.receiverDepartmentId || null });
    return res.status(200).json({ result });
  } catch (err) {
    return next(err);
  }
}

// GET /api/shipments/email-recipients/users?keyword= — name and email only.
async function getRecipientUsers(req, res, next) {
  try {
    const { value: q, errors } = validateBody(v.recipientLookupSchema, req.query);
    if (errors) return next(validationFailed(errors));
    const rows = await recipientModels.searchUsersWithEmailDB(q.keyword, LOOKUP_LIMIT);
    return res.status(200).json({ result: rows.map((r) => ({ name: r.display_name, email: r.email })) });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getDefaultRecipients, getRecipientUsers };
