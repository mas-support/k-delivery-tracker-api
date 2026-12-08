const config = require("../../config/env");
const { query, queryOne } = require("../query");

const ARCH = "`" + config.db.archiveName + "`";

// departments. TABLE: the configuration-table definition (configTableModels).
const TABLE = {
  table: "departments",
  key: "department_id",
  references: [
    ["users", "SELECT COUNT(*) AS n FROM users WHERE department_id = ?"],
    ["shipments", "SELECT COUNT(*) AS n FROM shipments WHERE sender_department_id = ? OR receiver_department_id = ?", 2],
    ["archivedShipments", `SELECT COUNT(*) AS n FROM ${ARCH}.shipments WHERE sender_department_id = ? OR receiver_department_id = ?`, 2],
  ],
};

async function getDepartmentStatusDB(id, conn) {
  return queryOne("SELECT is_active FROM departments WHERE department_id = ? LIMIT 1", [id], conn);
}

async function getDepartmentIdByNameDB(name, conn) {
  const row = await queryOne("SELECT department_id FROM departments WHERE department_name = ? LIMIT 1", [name], conn);
  return row ? row.department_id : null;
}

// { id: name } of departments (any state).
async function getDepartmentNamesDB(ids, conn) {
  if (!ids.length) return {};
  const rows = await query("SELECT department_id, department_name FROM departments WHERE department_id IN (?)", [ids], conn);
  return Object.fromEntries(rows.map((r) => [r.department_id, r.department_name]));
}

module.exports = { TABLE, getDepartmentStatusDB, getDepartmentIdByNameDB, getDepartmentNamesDB };
