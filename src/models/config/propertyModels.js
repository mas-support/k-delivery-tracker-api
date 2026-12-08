const config = require("../../config/env");
const { query, queryOne } = require("../query");

const ARCH = "`" + config.db.archiveName + "`";

// properties. TABLE: the configuration-table definition (configTableModels).
const TABLE = {
  table: "properties",
  key: "property_code",
  references: [
    ["users", "SELECT COUNT(*) AS n FROM users WHERE desk_property_code = ?"],
    ["userSendProperties", "SELECT COUNT(*) AS n FROM user_send_properties WHERE property_code = ?"],
    ["userAccessProperties", "SELECT COUNT(*) AS n FROM user_access_properties WHERE property_code = ?"],
    ["shipments", "SELECT COUNT(*) AS n FROM shipments WHERE origin_property_code = ? OR dest_property_code = ?", 2],
    ["shipmentEvents", "SELECT COUNT(*) AS n FROM shipment_events WHERE property_code = ?"],
    ["trackingSequences", "SELECT COUNT(*) AS n FROM tracking_sequences WHERE origin_property_code = ? OR dest_property_code = ?", 2],
    ["authIdSequences", "SELECT COUNT(*) AS n FROM auth_id_sequences WHERE property_code = ?"],
    ["archivedShipments", `SELECT COUNT(*) AS n FROM ${ARCH}.shipments WHERE origin_property_code = ? OR dest_property_code = ?`, 2],
    ["archivedShipmentEvents", `SELECT COUNT(*) AS n FROM ${ARCH}.shipment_events WHERE property_code = ?`],
  ],
};

async function getPropertyStatusDB(code, conn) {
  return queryOne("SELECT is_active FROM properties WHERE property_code = ? LIMIT 1", [code], conn);
}

// The codes of `codes` that exist (any state).
async function getExistingPropertyCodesDB(codes, conn) {
  if (!codes.length) return [];
  return (await query("SELECT property_code FROM properties WHERE property_code IN (?)", [codes], conn)).map((r) => r.property_code);
}

async function getPropertyNameDB(code, conn) {
  const row = await queryOne("SELECT property_name FROM properties WHERE property_code = ? LIMIT 1", [code], conn);
  return row ? row.property_name : code;
}

module.exports = { TABLE, getPropertyStatusDB, getExistingPropertyCodesDB, getPropertyNameDB };
