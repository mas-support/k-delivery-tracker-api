const Joi = require("joi");
const { EMAIL_RE } = require("../config/env");
const { wallTime } = require("./common");

// The admin pages (ประกาศทางอีเมล, ปิดปรับปรุงระบบ).

const announcementSchema = Joi.object({
  subject: Joi.string().trim().min(1).max(200).pattern(/^[^\r\n]*$/).required(),
  body: Joi.string().trim().min(1).max(20000).required(),
  recipients: Joi.array().items(Joi.string().trim().max(255).pattern(EMAIL_RE).messages({ "string.pattern.base": "Not a valid email address" })).min(1).max(5000).required(),
});

// Bangkok wall time.
const maintenanceStartSchema = Joi.object({
  reason: Joi.string().trim().max(500).allow("", null),
  expectedReopenAt: wallTime.allow("", null),
});

const ANNOUNCEMENT_SORTABLE = { createdAt: "a.created_at" };
const announcementListExtra = { order: Joi.string().lowercase().valid("asc", "desc").default("desc") };

module.exports = { announcementSchema, maintenanceStartSchema, ANNOUNCEMENT_SORTABLE, announcementListExtra };
