const Joi = require("joi");
const { isoDate } = require("./common");

// Settings menu: archive screen and scheduled jobs.

const archiveRunsSchema = Joi.object({ limit: Joi.number().integer().min(1).max(200).default(30) });

const archiveSettingsSchema = Joi.object({
  runTime: Joi.string().pattern(/^([01]\d|2[0-3]):[0-5]\d$/).required().messages({ "string.pattern.base": "Use HH:MM (24-hour)" }),
});

const ARCHIVE_SORTABLE = { createdAt: "s.created_at", completedAt: "s.completed_at", trackingNo: "s.tracking_no" };
const archiveSearchExtra = {
  order: Joi.string().lowercase().valid("asc", "desc").default("desc"),
  trackingNo: Joi.string().trim().uppercase().max(30).allow(""),
  keyword: Joi.string().trim().max(100).allow(""),
  property: Joi.string().trim().uppercase().max(20).allow(""),
  dateFrom: isoDate.allow(""),
  dateTo: isoDate.allow(""),
};

// The job names come from the scheduler's registry.
const jobRunsSchema = (jobNames) => Joi.object({ job: Joi.string().valid(...jobNames), limit: Joi.number().integer().min(1).max(200).default(30) });

const emailListSchema = Joi.object({
  status: Joi.string().trim().uppercase().valid("PENDING", "SENT", "FAILED", "SKIPPED").allow(""),
  limit: Joi.number().integer().min(1).max(200).default(50),
});

const testEmailSchema = Joi.object({ to: Joi.string().trim().email({ tlds: false }).max(255).required() });

module.exports = { testEmailSchema, emailListSchema, archiveRunsSchema, archiveSettingsSchema, ARCHIVE_SORTABLE, archiveSearchExtra, jobRunsSchema };
