const config = require("../../config/env");
const { queryOne } = require("../query");

const ARCH = "`" + config.db.archiveName + "`";

// return_reasons. TABLE: the configuration-table definition (configTableModels).
const TABLE = {
  table: "return_reasons",
  key: "reason_code",
  references: [
    ["shipments", "SELECT COUNT(*) AS n FROM shipments WHERE return_reason_code = ?"],
    ["archivedShipments", `SELECT COUNT(*) AS n FROM ${ARCH}.shipments WHERE return_reason_code = ?`],
  ],
};

async function getReturnReasonDB(code, conn) {
  return queryOne("SELECT * FROM return_reasons WHERE reason_code = ? LIMIT 1", [code], conn);
}

module.exports = { TABLE, getReturnReasonDB };
