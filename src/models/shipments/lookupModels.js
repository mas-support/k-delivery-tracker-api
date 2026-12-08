const { query } = require("../query");

// The active pick-lists of the shipment screens.

async function getActivePropertiesDB() {
  return query("SELECT property_code, property_name FROM properties WHERE is_active = 1 ORDER BY property_code");
}

async function getActiveDepartmentsDB() {
  return query("SELECT department_id, department_name FROM departments WHERE is_active = 1 ORDER BY sort_order, department_name");
}

async function getActiveUnitNamesDB() {
  return (await query("SELECT unit_name FROM units WHERE is_active = 1 ORDER BY sort_order, unit_name")).map((r) => r.unit_name);
}

async function getActiveReturnReasonsDB() {
  return query("SELECT reason_code, reason_name, requires_note FROM return_reasons WHERE is_active = 1 ORDER BY sort_order, reason_code");
}

module.exports = { getActivePropertiesDB, getActiveDepartmentsDB, getActiveUnitNamesDB, getActiveReturnReasonsDB };
