const Joi = require("joi");
const { badRequest } = require("../service/appErrors");

// Validation helpers shared by every module (as in e-assets-api).

// Runs a Joi schema over a request body (or query). Returns { value } (unknown
// keys stripped; with strict, an unknown key is an error) or
// { errors: { field: message } }.
function validateBody(schema, body, { strict = false } = {}) {
  const { value, error } = schema.validate(body === undefined ? {} : body, {
    abortEarly: false,
    stripUnknown: !strict,
    errors: { wrap: { label: false } },
  });
  if (!error) return { value };
  const errors = {};
  for (const d of error.details) {
    const field = d.path.length ? d.path.join(".") : "body";
    if (!errors[field]) errors[field] = d.message;
  }
  return { errors };
}

// The 400 a controller passes to next() when validateBody found errors.
const validationFailed = (errors) => badRequest("VALIDATION_FAILED", "Validation failed", errors);

// A positive integer id from a route param, or null.
function parseId(raw) {
  const id = Number(raw);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// YYYY-MM-DD that is a real calendar date.
const isoDate = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2}$/)
  .custom((v, h) => (Number.isNaN(Date.parse(v + "T00:00:00Z")) || new Date(v + "T00:00:00Z").toISOString().slice(0, 10) !== v ? h.error("date.base") : v))
  .messages({ "string.pattern.base": "Use YYYY-MM-DD", "date.base": "Not a valid date" });

// YYYY-MM-DD HH:MM:SS that is a real moment (Bangkok wall time).
const wallTime = Joi.string()
  .pattern(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
  .custom((v, h) => {
    const t = new Date(`${v.replace(" ", "T")}Z`);
    return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 19).replace("T", " ") !== v ? h.error("date.base") : v;
  })
  .messages({ "string.pattern.base": "Use YYYY-MM-DD HH:MM:SS", "date.base": "Not a valid date and time" });

const MAX_PAGE_SIZE = 200;

// List query convention: pageNumber (1-based), pageSize (default 50, max 200),
// keyword, sort (one of the endpoint's whitelisted names), order (asc|desc),
// includeInactive (default false). `sortable` maps API names to SQL columns,
// so nothing from the query string ever becomes an identifier.
// Returns { value } with offset and sortColumn added, or { errors }.
function parseListQuery(query, { sortable, defaultSort, extra = {} }) {
  const schema = Joi.object({
    pageNumber: Joi.number().integer().min(1).default(1),
    pageSize: Joi.number().integer().min(1).max(MAX_PAGE_SIZE).default(50),
    keyword: Joi.string().trim().max(100).allow("").default(""),
    sort: Joi.string().valid(...Object.keys(sortable)).default(defaultSort),
    order: Joi.string().lowercase().valid("asc", "desc").default("asc"),
    includeInactive: Joi.boolean().truthy("1").falsy("0").default(false),
    ...extra,
  });
  const { value, errors } = validateBody(schema, query);
  if (errors) return { errors };
  return { value: { ...value, offset: (value.pageNumber - 1) * value.pageSize, sortColumn: sortable[value.sort] } };
}

function listMeta({ pageNumber, pageSize }, totalRecords) {
  return { page: pageNumber, pageSize, totalRecords, totalPages: Math.max(1, Math.ceil(totalRecords / pageSize)) };
}

module.exports = { validateBody, validationFailed, parseId, isoDate, wallTime, parseListQuery, listMeta };
