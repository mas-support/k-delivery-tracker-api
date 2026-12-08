const config = require("../../config/env");

const ARCH = "`" + config.db.archiveName + "`";

// units. The name is the key; shipment_items.unit is free text, so renaming
// a unit leaves old items with the text they were saved with.
// TABLE: the configuration-table definition (configTableModels).
const TABLE = {
  table: "units",
  key: "unit_name",
  references: [
    ["shipmentItems", "SELECT COUNT(*) AS n FROM shipment_items WHERE unit = ?"],
    ["archivedShipmentItems", `SELECT COUNT(*) AS n FROM ${ARCH}.shipment_items WHERE unit = ?`],
  ],
};

module.exports = { TABLE };
