const v = require("../../validations/reportValidation");
const { validateBody, validationFailed } = require("../../validations/common");
const { badRequest, forbidden } = require("../../service/appErrors");
const { loadScope } = require("../../service/propertyScope");
const { bangkokToday } = require("../../service/bangkokTime");
const reports = require("../../service/reports");
const excel = require("../../service/excelWorkbooks");
const { sheetsOf } = require("../../service/reportWorkbooks");

// Reports (reports.view), within the access scope (or one property of it,
// propertyCode; a property outside it is 403); default range: the last
// 30 days. GET /api/reports returns every section; /api/reports/export
// downloads one section (or all) as .xlsx.

function daysAgo(n) {
  const d = new Date(bangkokToday() + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}

// { value } with value.range, or { error } to pass to next().
function parseRange(schema, query) {
  const { value: q, errors } = validateBody(schema, query);
  if (errors) return { error: validationFailed(errors) };
  const range = { from: q.dateFrom || daysAgo(29), to: q.dateTo || bangkokToday() };
  if (range.from > range.to) return { error: badRequest("VALIDATION_FAILED", "Validation failed", { dateFrom: "The start date is after the end date" }) };
  return { value: { ...q, range } };
}

// The access scope (+ the user's own shipments), narrowed to q.propertyCode
// when one is given (then nothing elsewhere: visibleClause).
async function reportScope(req, q) {
  const scope = await loadScope(req);
  if (!q.propertyCode) return scope;
  if (!scope.access.has(q.propertyCode)) {
    throw forbidden("PROPERTY_OUT_OF_SCOPE", "The property is outside your access scope", { propertyCode: q.propertyCode });
  }
  return { ...scope, narrowTo: q.propertyCode };
}

// GET /api/reports?dateFrom=&dateTo=&propertyCode=
async function getReports(req, res, next) {
  try {
    const { value, error } = parseRange(v.reportRangeSchema, req.query);
    if (error) return next(error);
    return res.status(200).json({ result: await reports.all(await reportScope(req, value), value.range) });
  } catch (err) {
    return next(err);
  }
}

// GET /api/reports/export?report=volume|transit|returns|partial|overdue|status|all&propertyCode=
async function exportReport(req, res, next) {
  try {
    const { value, error } = parseRange(v.reportExportSchema, req.query);
    if (error) return next(error);
    const { report, range } = value;
    const data = await reports.all(await reportScope(req, value), range);
    return await excel.send(res, `kj-report-${report}-${range.from}-${range.to}.xlsx`, sheetsOf(data, report));
  } catch (err) {
    return next(err);
  }
}

module.exports = { getReports, exportReport };
