const Joi = require("joi");
const { EMAIL_RE } = require("../config/env");

// Configuration tables (menu "settings", /api/master/<resource>). Codes
// (property_code, reason_code) are immutable after creation: sending one on
// update is an error, not silently ignored.

const sortOrder = Joi.number().integer().min(-100000).max(100000);
const isActive = Joi.boolean();
const immutableCode = Joi.any().forbidden().messages({ "any.unknown": "The code cannot be changed after creation" });
const atLeastOne = (schema) => schema.min(1).messages({ "object.min": "Send at least one field to update" });

// One or more addresses separated by comma or semicolon; each must be valid.
// Stored as "a@x.com, b@y.com" (duplicates dropped, case-insensitive).
const emailList = Joi.string()
  .trim()
  .max(500)
  .allow("", null)
  .custom((value, h) => {
    if (!value) return value;
    const parts = value.split(/[,;]/).map((a) => a.trim()).filter(Boolean);
    const bad = parts.filter((a) => !EMAIL_RE.test(a));
    if (bad.length) return h.message(`อีเมลไม่ถูกต้อง: ${bad.join(", ")}`);
    const seen = new Set();
    return parts.filter((a) => !seen.has(a.toLowerCase()) && seen.add(a.toLowerCase())).join(", ");
  });

// Property codes go into tracking numbers ({ORIGIN}-{DEST}-NNNNN-YY,
// VARCHAR(30)) and Authentication IDs: short, upper-case, hyphen-free.
const propertyCreateSchema = Joi.object({
  code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9]{1,10}$/).required().messages({
    "string.pattern.base": "Property code must be 1-10 characters: A-Z or 0-9",
  }),
  name: Joi.string().trim().min(1).max(100).required(),
  remark: Joi.string().trim().max(255).allow("", null),
  defaultEmail: emailList,
  isActive: isActive.default(true),
  sortOrder: sortOrder.default(0),
});
const propertyUpdateSchema = atLeastOne(
  Joi.object({ code: immutableCode, name: Joi.string().trim().min(1).max(100), remark: Joi.string().trim().max(255).allow("", null), defaultEmail: emailList, isActive, sortOrder })
);

const departmentCreateSchema = Joi.object({ name: Joi.string().trim().min(1).max(100).required(), isActive: isActive.default(true), sortOrder: sortOrder.default(0) });
const departmentUpdateSchema = atLeastOne(Joi.object({ name: Joi.string().trim().min(1).max(100), isActive, sortOrder }));

const unitCreateSchema = Joi.object({ name: Joi.string().trim().min(1).max(30).required(), isActive: isActive.default(true), sortOrder: sortOrder.default(0) });
const unitUpdateSchema = atLeastOne(Joi.object({ name: Joi.string().trim().min(1).max(30), isActive, sortOrder }));

const returnReasonCreateSchema = Joi.object({
  code: Joi.string().trim().uppercase().pattern(/^[A-Z][A-Z0-9_]{1,29}$/).required().messages({
    "string.pattern.base": "Reason code must start with a letter: A-Z, 0-9 or underscore, 2-30 characters",
  }),
  name: Joi.string().trim().min(1).max(150).required(),
  requiresNote: Joi.boolean().default(false),
  isActive: isActive.default(true),
  sortOrder: sortOrder.default(0),
});
const returnReasonUpdateSchema = atLeastOne(Joi.object({ code: immutableCode, name: Joi.string().trim().min(1).max(150), requiresNote: Joi.boolean(), isActive, sortOrder }));

module.exports = {
  propertyCreateSchema,
  propertyUpdateSchema,
  departmentCreateSchema,
  departmentUpdateSchema,
  unitCreateSchema,
  unitUpdateSchema,
  returnReasonCreateSchema,
  returnReasonUpdateSchema,
};
