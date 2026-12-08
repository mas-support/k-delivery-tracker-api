const Joi = require("joi");
const { isoDate } = require("./common");

// Reports (menu "reports"): a date range, an optional property (empty = every
// property in the access scope), and the section for the export.

const REPORT_SECTIONS = ["volume", "transit", "returns", "partial", "overdue", "status"];

const reportRangeSchema = Joi.object({
  dateFrom: isoDate.allow(""),
  dateTo: isoDate.allow(""),
  propertyCode: Joi.string().trim().uppercase().max(20).allow(""),
});

const reportExportSchema = reportRangeSchema.keys({ report: Joi.string().valid(...REPORT_SECTIONS, "all").required() });

module.exports = { reportRangeSchema, reportExportSchema };
