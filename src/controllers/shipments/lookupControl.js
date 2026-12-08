const lookupModels = require("../../models/shipments/lookupModels");

// GET /api/lookups — the active pick-lists the shipment screens need
// (properties for names and filters, departments, unit suggestions, return
// reasons), readable with any shipment menu. The /master lists stay behind
// settings.view / users.view.
async function getLookups(req, res, next) {
  try {
    const [properties, departments, units, reasons] = await Promise.all([
      lookupModels.getActivePropertiesDB(),
      lookupModels.getActiveDepartmentsDB(),
      lookupModels.getActiveUnitNamesDB(),
      lookupModels.getActiveReturnReasonsDB(),
    ]);
    return res.status(200).json({
      result: {
        properties: properties.map((p) => ({ code: p.property_code, name: p.property_name })),
        departments: departments.map((d) => ({ id: d.department_id, name: d.department_name })),
        units,
        returnReasons: reasons.map((r) => ({ code: r.reason_code, name: r.reason_name, requiresNote: Number(r.requires_note) === 1 })),
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getLookups };
