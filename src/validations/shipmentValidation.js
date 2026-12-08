const Joi = require("joi");
const { isoDate } = require("./common");
const { EMAIL_RE } = require("../config/env");
const { STATUSES } = require("../service/shipmentRules");

// Shipments, transitions and checkpoints. Photos come with the action itself
// (multipart, middlewares/uploadMiddleware.js); these schemas check its JSON.

// Positive / non-negative quantities with at most 2 decimals (DECIMAL(12,2)).
const qty = (min) =>
  Joi.number()
    .min(min)
    .max(9999999999.99)
    .custom((v, h) => (Math.abs(v * 100 - Math.round(v * 100)) > 1e-6 ? h.error("number.precision", { limit: 2 }) : v));

const itemSchema = Joi.object({
  itemId: Joi.number().integer().positive(),
  itemName: Joi.string().trim().min(1).max(255).required(),
  quantity: qty(0).greater(0).required(),
  unit: Joi.string().trim().min(1).max(30).required(),
  usageLocation: Joi.string().trim().max(255).allow("", null),
  note: Joi.string().trim().max(500).allow("", null),
});

// The shipment email's list. displayName marks an address picked from the
// users (service/shipmentRecipients.js); duplicates are removed when saving.
const recipientSchema = Joi.object({
  kind: Joi.string().uppercase().valid("TO", "CC").required(),
  email: Joi.string().trim().max(191).pattern(EMAIL_RE).required().messages({ "string.pattern.base": "Not a valid email address" }),
  displayName: Joi.string().trim().max(150).allow("", null),
});

const BOX_MESSAGE = "boxCount must be empty or a whole number from 0 to 9999 (0 = not entered)";

const headerFields = {
  originPropertyCode: Joi.string().trim().uppercase().max(20),
  destPropertyCode: Joi.string().trim().uppercase().max(20).required(),
  senderDepartmentId: Joi.number().integer().positive().allow(null),
  senderName: Joi.string().trim().min(1).max(150),
  receiverDepartmentId: Joi.number().integer().positive().allow(null),
  receiverName: Joi.string().trim().min(1).max(150).required(),
  priority: Joi.string().uppercase().valid("NORMAL", "URGENT").default("NORMAL"),
  isFragile: Joi.boolean().default(false),
  // Optional: null / "" / 0 = not entered (stored NULL); otherwise 1..9999.
  boxCount: Joi.number().integer().min(0).max(9999).allow(null, "").messages({ "number.base": BOX_MESSAGE, "number.integer": BOX_MESSAGE, "number.min": BOX_MESSAGE, "number.max": BOX_MESSAGE }),
  dueDate: isoDate.allow(null, ""),
  note: Joi.string().trim().max(2000).allow("", null),
  items: Joi.array().items(itemSchema).min(1).max(100).required(),
  recipients: Joi.array().items(recipientSchema).max(50),
};

// boxCount: NULL when a new shipment leaves it out; an edit that leaves it out
// keeps the current one, null / "" clears it.
// updatedAt: the detail's updatedAt the edit started from (optimistic lock;
// required after shipping, so an edit never overwrites a receive).
// ship (edit only): save a draft and ship it in the same transaction.
// recipients: the email list; a draft may save it empty. Left out: a new
// shipment has none yet, an edit keeps the saved one.
const shipmentCreateSchema = Joi.object({ ...headerFields, ship: Joi.boolean().default(false) });
const shipmentUpdateSchema = Joi.object({
  ...headerFields,
  updatedAt: Joi.string().pattern(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/),
  ship: Joi.boolean().default(false),
  // Removes the shipment's PDF (a new `document` part replaces it anyway).
  removeDocument: Joi.boolean().default(false),
  // Saved attachments to remove with this edit: this shipment's item photos
  // and its PDF (never receive / return / damage photos or signatures).
  // Sending the list (also empty) applies the photo limit: kept + new item
  // photos at most 3. Older clients send none and keep the old behaviour.
  removeAttachmentIds: Joi.array().items(Joi.number().integer().positive()).max(100).unique(),
  trackingNo: Joi.any().forbidden().messages({ "any.unknown": "The tracking number is assigned on ship and never changes" }),
});

// A draft may be cancelled without a reason; a shipped shipment needs one.
// (`note` is the reason's older name.)
const cancelSchema = Joi.object({ reason: Joi.string().trim().max(500).allow("", null), note: Joi.string().trim().max(500).allow("", null) });

// POST /api/shipments/print: the shipments of one print job.
const printSchema = Joi.object({ ids: Joi.array().items(Joi.number().integer().positive()).min(1).max(100).required() });

const splitSchema = Joi.object({ keepBoxes: Joi.number().integer().min(1).max(9998).required() });

const recipientDefaultsSchema = Joi.object({
  destPropertyCode: Joi.string().trim().uppercase().max(20).required(),
  receiverDepartmentId: Joi.number().integer().positive().allow("", null),
});

const recipientLookupSchema = Joi.object({ keyword: Joi.string().trim().min(1).max(100).required() });

const noteSchema = Joi.object({ note: Joi.string().trim().max(1000).allow("", null) });

// Photos are sent with the action (multipart `file`), never as ids of
// earlier uploads: an older client must not succeed without its photos.
const noSeparateUploads = Joi.any().forbidden().messages({ "any.unknown": "Send the photos with this request (multipart field 'file')" });

const receiveSchema = Joi.object({
  items: Joi.array().items(Joi.object({ itemId: Joi.number().integer().positive().required(), receivedQty: qty(0).required() })).min(1).max(100).required(),
  note: Joi.string().trim().max(800).allow("", null),
  attachmentIds: noSeparateUploads,
});

const returnSchema = Joi.object({
  reasonCode: Joi.string().trim().uppercase().max(30).required(),
  reasonText: Joi.string().trim().max(500).allow("", null),
  attachmentIds: noSeparateUploads,
});

const checkpointFields = {
  location: Joi.string().trim().min(1).max(255).required(),
  note: Joi.string().trim().max(1000).allow("", null),
};
const checkpointSchema = Joi.object(checkpointFields);

// "เริ่มขนส่ง": an optional note (driver, vehicle); the bulk form takes ids.
const dispatchSchema = Joi.object({ note: Joi.string().trim().max(500).allow("", null) });
const bulkDispatchSchema = Joi.object({
  ids: Joi.array().items(Joi.number().integer().positive()).min(1).max(100).required(),
  note: Joi.string().trim().max(500).allow("", null),
});

const bulkCheckpointSchema = Joi.object({
  trackingNos: Joi.array().items(Joi.string().trim().uppercase().min(1).max(30)).min(1).max(100).required(),
  ...checkpointFields,
});

// GET /api/shipments (and its Excel export).
const SHIPMENT_SORTABLE = { createdAt: "s.created_at", shippedAt: "s.shipped_at", dueDate: "s.due_date", trackingNo: "s.tracking_no", status: "s.status" };
const listFilters = {
  status: Joi.string().trim().uppercase().pattern(new RegExp(`^(${STATUSES.join("|")})(,(${STATUSES.join("|")}))*$`)).allow(""),
  dateFrom: isoDate.allow(""),
  dateTo: isoDate.allow(""),
};
const shipmentListExtra = {
  ...listFilters,
  order: Joi.string().lowercase().valid("asc", "desc").default("desc"),
  direction: Joi.string().valid("inbound", "outbound", "all").default("all"),
  property: Joi.string().trim().uppercase().max(20).allow(""),
  overdue: Joi.boolean().truthy("1").falsy("0").default(false),
  // Inbound: receiver department; outbound: sender department. Omitted = all.
  departmentId: Joi.number().integer().positive().allow(""),
};
// GET /api/me/history/*.
const historyListExtra = listFilters;

module.exports = {
  shipmentCreateSchema,
  shipmentUpdateSchema,
  splitSchema,
  recipientDefaultsSchema,
  recipientLookupSchema,
  printSchema,
  cancelSchema,
  noteSchema,
  receiveSchema,
  returnSchema,
  checkpointSchema,
  bulkCheckpointSchema,
  dispatchSchema,
  bulkDispatchSchema,
  SHIPMENT_SORTABLE,
  shipmentListExtra,
  historyListExtra,
};
